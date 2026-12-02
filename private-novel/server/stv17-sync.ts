import type {D1Database} from '@cloudflare/workers-types';
import {
  SHARED_STATE_MAX_BYTES,
  SHARED_STATE_MAX_ROW_BYTES,
  SHARED_STATE_MAX_ROWS,
  sharedRecordId,
  validateSharedRecord,
  type SharedRecord,
} from '../src/features/sync-cloud/services/shared-state-schema';
import {formatNameList} from '../src/features/names-convert/services/name-format';
import {
  formatStv17ExcludesText,
  parseStv17ExcludesText,
} from '../src/features/names-convert/services/stv17-excludes-schema';
import {authorizeStv17Request, handleStv17Preflight, type Stv17AuthEnv} from './stv17-auth';

export interface Stv17SyncEnv extends Stv17AuthEnv {
  DB?: D1Database;
  SHARED_STATE_ENABLED?: string;
}

interface SharedStateRow {
  id: string;
  scope: string;
  kind: string;
  entity_key: string;
  record: string;
  revision: number;
  deleted: number;
  bytes: number;
}

const DEFAULT_PACK_ID = 'stv17';
const DEFAULT_PACK_TITLE = 'STV17';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ALLOWED_METHODS = ['GET', 'POST', 'OPTIONS'] as const;

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function parseStv17Namedata(rawText: string): Map<string, string> {
  const map = new Map<string, string>();
  const cleanText = String(rawText || '').replace(/^\uFEFF/, '');
  for (const rawLine of cleanText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed === '"' || trimmed === "'" || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const rawKey = trimmed.slice(0, eq).trim();
    const key = rawKey.replace(/^[\$@]+/, '').trim();
    const value = trimmed.slice(eq + 1).trim();
    if (
      !key ||
      key.startsWith('#') ||
      !value ||
      key.length > 256 ||
      value.length > 4096 ||
      /[\r\n=]/.test(key) ||
      /[\r\n]/.test(value) ||
      CONTROL_CHAR_RE.test(key) ||
      CONTROL_CHAR_RE.test(value)
    ) {
      continue;
    }
    map.set(key, value);
  }
  return map;
}

function serializeNameMap(map: ReadonlyMap<string, string>): string {
  if (!map.size) return '';
  return formatNameList([...map].map(([key, value]) => ({key, value})));
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('empty_body');
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: false});
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BODY_BYTES) throw new Error('body_too_large');
      text += decoder.decode(part.value, {stream: true});
    }
    text += decoder.decode();
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid_json');
    return parsed as Record<string, unknown>;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function loadStv17PackRow(db: D1Database): Promise<{
  id: string;
  packId: string;
  title: string;
  content: string;
  revision: number;
  updatedAt: number;
}> {
  const defaultId = await sharedRecordId({kind: 'name-pack', key: DEFAULT_PACK_ID});
  let row = await db.prepare('SELECT * FROM shared_state WHERE id=?').bind(defaultId).first<SharedStateRow>();

  if (!row) {
    const existing = await db
      .prepare("SELECT * FROM shared_state WHERE scope='' AND kind='name-pack' AND deleted=0")
      .all<SharedStateRow>();
    for (const item of existing.results ?? []) {
      try {
        const parsed = validateSharedRecord(JSON.parse(item.record));
        const val = parsed.value as {id: string; title: string; content: string; updatedAt: number} | null;
        if (val && val.title.trim().toUpperCase() === DEFAULT_PACK_TITLE) {
          row = item;
          break;
        }
      } catch {
        // Ignore malformed legacy rows
      }
    }
  }

  if (!row) {
    return {
      id: defaultId,
      packId: DEFAULT_PACK_ID,
      title: DEFAULT_PACK_TITLE,
      content: '',
      revision: 0,
      updatedAt: 0,
    };
  }

  const parsed = validateSharedRecord(JSON.parse(row.record));
  const val = parsed.value as {id: string; title: string; content: string; updatedAt: number} | null;
  if (!val) {
    return {
      id: row.id,
      packId: parsed.key || DEFAULT_PACK_ID,
      title: DEFAULT_PACK_TITLE,
      content: '',
      revision: row.revision,
      updatedAt: 0,
    };
  }
  return {
    id: row.id,
    packId: val.id,
    title: val.title,
    content: val.content,
    revision: row.revision,
    updatedAt: val.updatedAt,
  };
}

async function loadStv17ExcludesRow(db: D1Database): Promise<{
  id: string;
  domains: string[];
  revision: number;
  updatedAt: number;
}> {
  const id = await sharedRecordId({kind: 'stv17-excludes', key: ''});
  const row = await db.prepare('SELECT * FROM shared_state WHERE id=?').bind(id).first<SharedStateRow>();
  if (!row) {
    return {id, domains: [], revision: 0, updatedAt: 0};
  }
  const parsed = validateSharedRecord(JSON.parse(row.record));
  const val = parsed.value as {domains: string[]; updatedAt: number} | null;
  if (!val) {
    return {id, domains: [], revision: row.revision, updatedAt: 0};
  }
  return {
    id,
    domains: val.domains,
    revision: row.revision,
    updatedAt: val.updatedAt,
  };
}

async function writeSharedStateRow(
  db: D1Database,
  id: string,
  baseRevision: number,
  record: SharedRecord,
): Promise<{ok: true; row: SharedStateRow} | {ok: false; conflict: SharedStateRow | null; status: number}> {
  const validated = validateSharedRecord(record);
  if ((await sharedRecordId(validated)) !== id) {
    return {ok: false, conflict: null, status: 400};
  }
  const payload = JSON.stringify(validated);
  const size = new TextEncoder().encode(payload).length;
  if (size > SHARED_STATE_MAX_ROW_BYTES) {
    return {ok: false, conflict: null, status: 413};
  }
  const quota = '(SELECT used_bytes FROM shared_state_meta WHERE id=1)-COALESCE((SELECT bytes FROM shared_state WHERE id=?),0)+?<=?';
  const statement =
    baseRevision === 0
      ? db
          .prepare(
            `INSERT INTO shared_state(id,scope,kind,entity_key,record,revision,deleted,bytes) SELECT ?,?,?,?,?,(SELECT revision FROM shared_state_meta WHERE id=1),?,? WHERE NOT EXISTS(SELECT 1 FROM shared_state WHERE id=?) AND (SELECT row_count FROM shared_state_meta WHERE id=1)<? AND ${quota} RETURNING *`,
          )
          .bind(
            id,
            '',
            validated.kind,
            validated.key,
            payload,
            validated.value === null ? 1 : 0,
            size,
            id,
            SHARED_STATE_MAX_ROWS,
            id,
            size,
            SHARED_STATE_MAX_BYTES,
          )
      : db
          .prepare(
            `UPDATE shared_state SET record=?,revision=(SELECT revision FROM shared_state_meta WHERE id=1),deleted=?,bytes=? WHERE id=? AND revision=? AND ${quota} RETURNING *`,
          )
          .bind(
            payload,
            validated.value === null ? 1 : 0,
            size,
            id,
            baseRevision,
            id,
            size,
            SHARED_STATE_MAX_BYTES,
          );

  const result = await db.batch([
    db.prepare('UPDATE shared_state_meta SET revision=revision+1 WHERE id=1'),
    statement,
    db.prepare('SELECT * FROM shared_state WHERE id=?').bind(id),
  ]);
  if (result[1].results.length) {
    return {ok: true, row: result[1].results[0] as SharedStateRow};
  }
  const current = (result[2].results[0] as SharedStateRow | undefined) ?? null;
  if (current && current.revision !== baseRevision) {
    return {ok: false, conflict: current, status: 409};
  }
  return {ok: false, conflict: null, status: 413};
}

async function upsertPackNames(
  db: D1Database,
  incomingText: string,
  replaceMode: boolean,
  baseRevision?: number,
  allowClear = false,
): Promise<{
  packId: string;
  title: string;
  namedata: string;
  nameRevision: number;
  nameUpdatedAt: number;
  status?: number;
}> {
  const incomingMap = parseStv17Namedata(incomingText);
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await loadStv17PackRow(db);
    const currentMap = parseStv17Namedata(current.content);
    let nextMap: Map<string, string>;

    if (replaceMode && incomingMap.size === 0 && currentMap.size > 0 && !allowClear) {
      // Never allow an accidental empty replace from an uninitialized/stale extension to wipe non-empty cloud names.
      return {
        packId: current.packId,
        title: current.title,
        namedata: current.content,
        nameRevision: current.revision,
        nameUpdatedAt: current.updatedAt,
      };
    }

    if (replaceMode) {
      if (
        baseRevision !== undefined &&
        (baseRevision === current.revision || (baseRevision === 0 && current.revision === 0))
      ) {
        nextMap = incomingMap;
      } else {
        // Concurrent update since client's base revision: keep entries added on remote and apply client's entries on top.
        nextMap = new Map(currentMap);
        for (const [k, v] of incomingMap) {
          nextMap.set(k, v);
        }
      }
    } else {
      nextMap = new Map(currentMap);
      for (const [k, v] of incomingMap) {
        nextMap.set(k, v);
      }
    }

    const content = serializeNameMap(nextMap);
    const updatedAt = Date.now();
    const record: SharedRecord = {
      kind: 'name-pack',
      key: current.packId,
      value: {
        id: current.packId,
        title: current.title,
        content,
        updatedAt,
      },
    };
    const written = await writeSharedStateRow(db, current.id, current.revision, record);
    if (written.ok) {
      return {
        packId: current.packId,
        title: current.title,
        namedata: content,
        nameRevision: written.row.revision,
        nameUpdatedAt: updatedAt,
      };
    }
    if (written.status !== 409) {
      return {
        packId: current.packId,
        title: current.title,
        namedata: current.content,
        nameRevision: current.revision,
        nameUpdatedAt: current.updatedAt,
        status: written.status,
      };
    }
  }
  const latest = await loadStv17PackRow(db);
  return {
    packId: latest.packId,
    title: latest.title,
    namedata: latest.content,
    nameRevision: latest.revision,
    nameUpdatedAt: latest.updatedAt,
    status: 409,
  };
}

async function replaceExcludes(
  db: D1Database,
  rawExcludes: string,
  baseRevision?: number,
  allowClear = false,
): Promise<{
  domains: string[];
  excludes: string;
  excludesRevision: number;
  excludesUpdatedAt: number;
  status?: number;
}> {
  const incomingDomains = parseStv17ExcludesText(rawExcludes);
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await loadStv17ExcludesRow(db);
    if (incomingDomains.length === 0 && current.domains.length > 0 && !allowClear) {
      return {
        domains: current.domains,
        excludes: formatStv17ExcludesText(current.domains),
        excludesRevision: current.revision,
        excludesUpdatedAt: current.updatedAt,
      };
    }
    let nextDomains: string[];
    if (
      baseRevision !== undefined &&
      (baseRevision === current.revision || (baseRevision === 0 && current.revision === 0))
    ) {
      nextDomains = incomingDomains;
    } else {
      const merged = new Set([...current.domains, ...incomingDomains]);
      nextDomains = [...merged];
    }
    const updatedAt = Date.now();
    const record: SharedRecord = {
      kind: 'stv17-excludes',
      key: '',
      value: {
        domains: nextDomains,
        updatedAt,
      },
    };
    const written = await writeSharedStateRow(db, current.id, current.revision, record);
    if (written.ok) {
      return {
        domains: nextDomains,
        excludes: formatStv17ExcludesText(nextDomains),
        excludesRevision: written.row.revision,
        excludesUpdatedAt: updatedAt,
      };
    }
    if (written.status !== 409) {
      return {
        domains: current.domains,
        excludes: formatStv17ExcludesText(current.domains),
        excludesRevision: current.revision,
        excludesUpdatedAt: current.updatedAt,
        status: written.status,
      };
    }
  }
  const latest = await loadStv17ExcludesRow(db);
  return {
    domains: latest.domains,
    excludes: formatStv17ExcludesText(latest.domains),
    excludesRevision: latest.revision,
    excludesUpdatedAt: latest.updatedAt,
    status: 409,
  };
}

export async function handleStv17Sync(request: Request, env: Stv17SyncEnv): Promise<Response> {
  const preflight = handleStv17Preflight(request, env, ALLOWED_METHODS);
  if (preflight) return preflight;

  if (env.SHARED_STATE_ENABLED !== '1') {
    return json({error: 'state_sync_unavailable'}, 503);
  }

  return authorizeStv17Request(request, env, async () => {
    if (!env.DB) return json({error: 'state_sync_unavailable'}, 503);
    const db = env.DB;

    try {
      if (request.method === 'GET') {
        const [pack, excludes] = await Promise.all([
          loadStv17PackRow(db),
          loadStv17ExcludesRow(db),
        ]);
        return json({
          ok: true,
          packId: pack.packId,
          title: pack.title,
          namedata: pack.content,
          nameRevision: pack.revision,
          nameUpdatedAt: pack.updatedAt,
          excludes: formatStv17ExcludesText(excludes.domains),
          excludeDomains: excludes.domains,
          excludesRevision: excludes.revision,
          excludesUpdatedAt: excludes.updatedAt,
        });
      }

      if (request.method !== 'POST') {
        return new Response(null, {status: 405, headers: {Allow: 'GET, POST, OPTIONS'}});
      }

      if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
        return json({error: 'invalid_content_type'}, 415);
      }

      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(request);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'invalid_body';
        return json({error: message}, message === 'body_too_large' ? 413 : 400);
      }

      const action = typeof body.action === 'string' ? body.action : '';
      const baseNameRevision =
        typeof body.baseNameRevision === 'number' && Number.isSafeInteger(body.baseNameRevision) && body.baseNameRevision >= 0
          ? body.baseNameRevision
          : undefined;
      const baseExcludesRevision =
        typeof body.baseExcludesRevision === 'number' && Number.isSafeInteger(body.baseExcludesRevision) && body.baseExcludesRevision >= 0
          ? body.baseExcludesRevision
          : undefined;

      const allowClear = body.allowClear === true;

      if (action === 'upsertNames' || action === 'replaceNames') {
        if (typeof body.namedata !== 'string') return json({error: 'invalid_namedata'}, 400);
        const res = await upsertPackNames(db, body.namedata, action === 'replaceNames', baseNameRevision, allowClear);
        if (res.status) return json({error: 'sync_write_rejected', ...res}, res.status);
        const excludes = await loadStv17ExcludesRow(db);
        return json({
          ok: true,
          ...res,
          excludes: formatStv17ExcludesText(excludes.domains),
          excludeDomains: excludes.domains,
          excludesRevision: excludes.revision,
          excludesUpdatedAt: excludes.updatedAt,
        });
      }

      if (action === 'replaceExcludes') {
        const rawExcludes = Array.isArray(body.domains)
          ? body.domains.filter((item): item is string => typeof item === 'string').join('\n')
          : typeof body.excludes === 'string'
            ? body.excludes
            : null;
        if (rawExcludes === null) return json({error: 'invalid_excludes'}, 400);
        const exRes = await replaceExcludes(db, rawExcludes, baseExcludesRevision, allowClear);
        if (exRes.status) return json({error: 'sync_write_rejected', ...exRes}, exRes.status);
        const pack = await loadStv17PackRow(db);
        return json({
          ok: true,
          packId: pack.packId,
          title: pack.title,
          namedata: pack.content,
          nameRevision: pack.revision,
          nameUpdatedAt: pack.updatedAt,
          excludes: exRes.excludes,
          excludeDomains: exRes.domains,
          excludesRevision: exRes.excludesRevision,
          excludesUpdatedAt: exRes.excludesUpdatedAt,
        });
      }

      if (action === 'syncAll') {
        let packState = await loadStv17PackRow(db);
        let exState = await loadStv17ExcludesRow(db);
        if (typeof body.namedata === 'string') {
          const res = await upsertPackNames(db, body.namedata, body.replaceNames === true, baseNameRevision, allowClear);
          if (res.status) return json({error: 'sync_write_rejected', ...res}, res.status);
          packState = {
            id: packState.id,
            packId: res.packId,
            title: res.title,
            content: res.namedata,
            revision: res.nameRevision,
            updatedAt: res.nameUpdatedAt,
          };
        }
        const rawExcludes = Array.isArray(body.domains)
          ? body.domains.filter((item): item is string => typeof item === 'string').join('\n')
          : typeof body.excludes === 'string'
            ? body.excludes
            : undefined;
        if (rawExcludes !== undefined) {
          const exRes = await replaceExcludes(db, rawExcludes, baseExcludesRevision, allowClear);
          if (exRes.status) return json({error: 'sync_write_rejected', ...exRes}, exRes.status);
          exState = {
            id: exState.id,
            domains: exRes.domains,
            revision: exRes.excludesRevision,
            updatedAt: exRes.excludesUpdatedAt,
          };
        }
        return json({
          ok: true,
          packId: packState.packId,
          title: packState.title,
          namedata: packState.content,
          nameRevision: packState.revision,
          nameUpdatedAt: packState.updatedAt,
          excludes: formatStv17ExcludesText(exState.domains),
          excludeDomains: exState.domains,
          excludesRevision: exState.revision,
          excludesUpdatedAt: exState.updatedAt,
        });
      }

      return json({error: 'invalid_action'}, 400);
    } catch {
      return json({error: 'state_sync_unavailable'}, 503);
    }
  });
}
