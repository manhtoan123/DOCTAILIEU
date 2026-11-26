import type {R2Bucket} from '@cloudflare/workers-types';
import {streamR2Body} from './r2-stream';
import {authorizeStv17Request, handleStv17Preflight, type Stv17AuthEnv} from './stv17-auth';

export const STV17_RELEASE_API_PATH = '/api/stv17/release';
export const STV17_RELEASE_MANIFEST_KEY = 'app-releases/v1/stv17-manifest.json';
export const MAX_STV17_MANIFEST_BYTES = 16 * 1024;
export const MAX_STV17_ZIP_BYTES = 10 * 1024 * 1024;

export interface Stv17ReleaseEnv extends Stv17AuthEnv {
  LIBRARY_BUCKET?: R2Bucket;
}

export interface StoredStv17ReleaseEntry {
  version: string;
  buildId: string;
  bytes: number;
  sha256: string;
  objectKey: string;
  notes?: string;
}

export interface StoredStv17ReleaseManifest {
  version: 1;
  updatedAt: string | null;
  release: StoredStv17ReleaseEntry | null;
}

export interface PublicStv17ReleaseManifest {
  version: 1;
  updatedAt: string | null;
  release: (Omit<StoredStv17ReleaseEntry, 'objectKey'> & {downloadPath: string}) | null;
}

const HASH_RE = /^[a-f0-9]{64}$/;
const VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9._-]+)?$/;
const BUILD_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const ALLOWED_METHODS = ['GET', 'HEAD', 'OPTIONS'] as const;

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const error = (status: number, code: string) => Response.json({error: code}, {status});
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parseNotes(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 1000 || CONTROL_CHAR_RE.test(value)) {
    throw new Error('Invalid notes');
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function parseEntry(value: unknown): StoredStv17ReleaseEntry | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) throw new Error('Invalid stv17 release entry');
  if (
    typeof value.version !== 'string' ||
    !VERSION_RE.test(value.version) ||
    typeof value.buildId !== 'string' ||
    !BUILD_ID_RE.test(value.buildId) ||
    typeof value.bytes !== 'number' ||
    !Number.isSafeInteger(value.bytes) ||
    value.bytes <= 0 ||
    value.bytes > MAX_STV17_ZIP_BYTES ||
    typeof value.sha256 !== 'string' ||
    !HASH_RE.test(value.sha256) ||
    value.objectKey !== `app-releases/v1/stv17/${value.sha256}.zip`
  ) {
    throw new Error('Invalid stv17 release entry');
  }
  const notes = parseNotes(value.notes);
  return {
    version: value.version,
    buildId: value.buildId,
    bytes: value.bytes,
    sha256: value.sha256,
    objectKey: value.objectKey,
    ...(notes ? {notes} : {}),
  };
}

export function parseStoredStv17Manifest(value: unknown): StoredStv17ReleaseManifest {
  if (!isRecord(value) || value.version !== 1) throw new Error('Invalid stv17 release manifest');
  let updatedAt: string | null = null;
  if (value.updatedAt !== undefined && value.updatedAt !== null) {
    if (typeof value.updatedAt !== 'string' || value.updatedAt.length > 64 || CONTROL_CHAR_RE.test(value.updatedAt)) {
      throw new Error('Invalid updatedAt');
    }
    updatedAt = value.updatedAt;
  }
  return {
    version: 1,
    updatedAt,
    release: parseEntry(value.release),
  };
}

function toPublicManifest(stored: StoredStv17ReleaseManifest): PublicStv17ReleaseManifest {
  return {
    version: 1,
    updatedAt: stored.updatedAt,
    release: stored.release
      ? {
          version: stored.release.version,
          buildId: stored.release.buildId,
          bytes: stored.release.bytes,
          sha256: stored.release.sha256,
          ...(stored.release.notes ? {notes: stored.release.notes} : {}),
          downloadPath: `${STV17_RELEASE_API_PATH}/${stored.release.sha256}`,
        }
      : null,
  };
}

async function readManifest(bucket: R2Bucket): Promise<StoredStv17ReleaseManifest> {
  const object = await bucket.get(STV17_RELEASE_MANIFEST_KEY);
  if (!object) return {version: 1, updatedAt: null, release: null};
  if (
    object.key !== STV17_RELEASE_MANIFEST_KEY ||
    !Number.isSafeInteger(object.size) ||
    object.size <= 0 ||
    object.size > MAX_STV17_MANIFEST_BYTES
  ) {
    await object.body.cancel().catch(() => undefined);
    throw new Error('Invalid release manifest size');
  }
  const reader = object.body.getReader();
  const bytes = new Uint8Array(MAX_STV17_MANIFEST_BYTES);
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (length + chunk.value.byteLength > object.size) throw new Error('Manifest size mismatch');
      bytes.set(chunk.value, length);
      length += chunk.value.byteLength;
    }
    if (length !== object.size) throw new Error('Manifest size mismatch');
    return parseStoredStv17Manifest(
      JSON.parse(new TextDecoder('utf-8', {fatal: true, ignoreBOM: false}).decode(bytes.subarray(0, length))),
    );
  } catch (cause) {
    await reader.cancel().catch(() => undefined);
    throw cause;
  } finally {
    reader.releaseLock();
  }
}

async function route(
  request: Request,
  env: Stv17ReleaseEnv,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  if (!env.LIBRARY_BUCKET) return error(503, 'cloud_not_configured');
  const match = /^\/api\/stv17\/release(?:\/([^/]+))?\/?$/.exec(new URL(request.url).pathname);
  if (!match) return error(404, 'not_found');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD, OPTIONS'}});
  }
  const sha256 = match[1];
  if (sha256 !== undefined && !HASH_RE.test(sha256)) return error(400, 'invalid_release');
  const manifest = await readManifest(env.LIBRARY_BUCKET);
  if (sha256 === undefined) {
    const body = JSON.stringify(toPublicManifest(manifest));
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
  const entry = manifest.release;
  if (!entry || entry.sha256 !== sha256) return error(404, 'not_found');
  if (request.method === 'HEAD') {
    const head = await env.LIBRARY_BUCKET.head(entry.objectKey);
    if (
      !head ||
      head.key !== entry.objectKey ||
      head.size !== entry.bytes ||
      (head.checksums.sha256 !== undefined && hex(head.checksums.sha256) !== entry.sha256)
    ) {
      return error(503, 'release_unavailable');
    }
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Length': String(entry.bytes),
        'X-Content-SHA256': entry.sha256,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  }
  const object = await env.LIBRARY_BUCKET.get(entry.objectKey);
  if (
    !object ||
    object.key !== entry.objectKey ||
    object.size !== entry.bytes ||
    (object.checksums.sha256 !== undefined && hex(object.checksums.sha256) !== entry.sha256)
  ) {
    if (object) await object.body.cancel().catch(() => undefined);
    return error(503, 'release_unavailable');
  }
  return new Response(streamR2Body(object, entry.bytes, waitUntil), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(entry.bytes),
      'X-Content-SHA256': entry.sha256,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Disposition': `attachment; filename="stv17-${entry.version}.zip"`,
    },
  });
}

export function handleStv17Release(
  request: Request,
  env: Stv17ReleaseEnv,
  waitUntil: (promise: Promise<unknown>) => void = promise => {
    void promise.catch(() => {});
  },
): Promise<Response> {
  const preflight = handleStv17Preflight(request, env, ALLOWED_METHODS);
  if (preflight) return Promise.resolve(preflight);
  return authorizeStv17Request(
    request,
    env,
    async () => {
      try {
        return await route(request, env, waitUntil);
      } catch {
        return error(503, 'release_unavailable');
      }
    },
    {requireDb: false},
  );
}
