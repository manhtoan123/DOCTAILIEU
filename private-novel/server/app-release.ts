import type {R2Bucket} from '@cloudflare/workers-types';
import {streamR2Body} from './r2-stream';
import {handleCloudDeviceAuth, type CloudDeviceEnv} from './cloud-device-auth';
import {
  APP_RELEASE_MANIFEST_KEY,
  APP_UPDATE_API_PATH,
  MAX_APP_APK_BYTES,
  MAX_APP_MANIFEST_BYTES,
  MAX_APP_OTA_BYTES,
  type AppApkRelease,
  type AppOtaRelease,
  type AppReleaseManifestPublic,
} from '../src/core/app-version';

export interface AppReleaseEnv extends CloudDeviceEnv {
  LIBRARY_BUCKET?: R2Bucket;
}

interface StoredApkRelease extends AppApkRelease {
  objectKey: string;
}

interface StoredOtaRelease extends AppOtaRelease {
  objectKey: string;
}

export interface StoredAppReleaseManifest {
  version: 1;
  updatedAt: string | null;
  apk: StoredApkRelease | null;
  ota: StoredOtaRelease | null;
}

const HASH_RE = /^[a-f0-9]{64}$/;
const BUNDLE_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const VERSION_NAME_RE = /^[A-Za-z0-9._+-]{1,40}$/;
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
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

function parseApk(value: unknown): StoredApkRelease | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) throw new Error('Invalid apk entry');
  if (
    typeof value.versionCode !== 'number' ||
    !Number.isSafeInteger(value.versionCode) ||
    value.versionCode < 1 ||
    value.versionCode > 2_000_000_000 ||
    typeof value.versionName !== 'string' ||
    !VERSION_NAME_RE.test(value.versionName) ||
    typeof value.bytes !== 'number' ||
    !Number.isSafeInteger(value.bytes) ||
    value.bytes <= 0 ||
    value.bytes > MAX_APP_APK_BYTES ||
    typeof value.sha256 !== 'string' ||
    !HASH_RE.test(value.sha256) ||
    value.objectKey !== `app-releases/v1/apk/${value.sha256}.apk`
  ) {
    throw new Error('Invalid apk entry');
  }
  const notes = parseNotes(value.notes);
  return {
    versionCode: value.versionCode,
    versionName: value.versionName,
    bytes: value.bytes,
    sha256: value.sha256,
    objectKey: value.objectKey,
    ...(notes ? {notes} : {}),
  };
}

function parseOta(value: unknown): StoredOtaRelease | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) throw new Error('Invalid ota entry');
  if (
    typeof value.bundleId !== 'string' ||
    !BUNDLE_ID_RE.test(value.bundleId) ||
    typeof value.versionName !== 'string' ||
    !VERSION_NAME_RE.test(value.versionName) ||
    typeof value.minNativeVersionCode !== 'number' ||
    !Number.isSafeInteger(value.minNativeVersionCode) ||
    value.minNativeVersionCode < 1 ||
    value.minNativeVersionCode > 2_000_000_000 ||
    typeof value.bytes !== 'number' ||
    !Number.isSafeInteger(value.bytes) ||
    value.bytes <= 0 ||
    value.bytes > MAX_APP_OTA_BYTES ||
    typeof value.sha256 !== 'string' ||
    !HASH_RE.test(value.sha256) ||
    value.objectKey !== `app-releases/v1/ota/${value.sha256}.zip`
  ) {
    throw new Error('Invalid ota entry');
  }
  let maxNativeVersionCode: number | undefined;
  if (value.maxNativeVersionCode !== undefined && value.maxNativeVersionCode !== null) {
    if (
      typeof value.maxNativeVersionCode !== 'number' ||
      !Number.isSafeInteger(value.maxNativeVersionCode) ||
      value.maxNativeVersionCode < value.minNativeVersionCode ||
      value.maxNativeVersionCode > 2_000_000_000
    ) {
      throw new Error('Invalid ota maxNativeVersionCode');
    }
    maxNativeVersionCode = value.maxNativeVersionCode;
  }
  const notes = parseNotes(value.notes);
  return {
    bundleId: value.bundleId,
    versionName: value.versionName,
    minNativeVersionCode: value.minNativeVersionCode,
    ...(maxNativeVersionCode !== undefined ? {maxNativeVersionCode} : {}),
    bytes: value.bytes,
    sha256: value.sha256,
    objectKey: value.objectKey,
    ...(notes ? {notes} : {}),
  };
}

export function parseStoredReleaseManifest(value: unknown): StoredAppReleaseManifest {
  if (!isRecord(value) || value.version !== 1) throw new Error('Invalid release manifest');
  let updatedAt: string | null = null;
  if (value.updatedAt !== undefined && value.updatedAt !== null) {
    if (typeof value.updatedAt !== 'string' || value.updatedAt.length > 64 || CONTROL_CHAR_RE.test(value.updatedAt)) {
      throw new Error('Invalid release updatedAt');
    }
    updatedAt = value.updatedAt;
  }
  return {
    version: 1,
    updatedAt,
    apk: parseApk(value.apk),
    ota: parseOta(value.ota),
  };
}

function toPublicManifest(stored: StoredAppReleaseManifest): AppReleaseManifestPublic {
  return {
    version: 1,
    updatedAt: stored.updatedAt,
    apk: stored.apk
      ? {
          versionCode: stored.apk.versionCode,
          versionName: stored.apk.versionName,
          bytes: stored.apk.bytes,
          sha256: stored.apk.sha256,
          ...(stored.apk.notes ? {notes: stored.apk.notes} : {}),
          downloadPath: `${APP_UPDATE_API_PATH}/apk/${stored.apk.sha256}`,
        }
      : null,
    ota: stored.ota
      ? {
          bundleId: stored.ota.bundleId,
          versionName: stored.ota.versionName,
          minNativeVersionCode: stored.ota.minNativeVersionCode,
          ...(stored.ota.maxNativeVersionCode !== undefined
            ? {maxNativeVersionCode: stored.ota.maxNativeVersionCode}
            : {}),
          bytes: stored.ota.bytes,
          sha256: stored.ota.sha256,
          ...(stored.ota.notes ? {notes: stored.ota.notes} : {}),
          downloadPath: `${APP_UPDATE_API_PATH}/ota/${stored.ota.sha256}`,
        }
      : null,
  };
}

async function readManifest(bucket: R2Bucket): Promise<StoredAppReleaseManifest> {
  const object = await bucket.get(APP_RELEASE_MANIFEST_KEY);
  if (!object) return {version: 1, updatedAt: null, apk: null, ota: null};
  if (
    object.key !== APP_RELEASE_MANIFEST_KEY ||
    !Number.isSafeInteger(object.size) ||
    object.size <= 0 ||
    object.size > MAX_APP_MANIFEST_BYTES
  ) {
    await object.body.cancel().catch(() => undefined);
    throw new Error('Invalid release manifest size');
  }
  const reader = object.body.getReader();
  const bytes = new Uint8Array(MAX_APP_MANIFEST_BYTES);
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (length + chunk.value.byteLength > object.size) throw new Error('Manifest size mismatch');
      bytes.set(chunk.value, length);
      length += chunk.value.byteLength;
    }
    if (length !== object.size) throw new Error('Manifest size mismatch');
    return parseStoredReleaseManifest(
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
  env: AppReleaseEnv,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  if (!env.LIBRARY_BUCKET) return error(503, 'cloud_not_configured');
  const match = /^\/api\/app\/update(?:\/(apk|ota)\/([^/]+))?\/?$/.exec(new URL(request.url).pathname);
  if (!match) return error(404, 'not_found');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD'}});
  }
  const [, kind, sha256] = match;
  if (kind !== undefined && !HASH_RE.test(sha256)) return error(400, 'invalid_release');
  const manifest = await readManifest(env.LIBRARY_BUCKET);
  if (kind === undefined) {
    const body = JSON.stringify(toPublicManifest(manifest));
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
  const entry = kind === 'apk' ? manifest.apk : manifest.ota;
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
        'Content-Type': kind === 'apk' ? 'application/vnd.android.package-archive' : 'application/zip',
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
      'Content-Type': kind === 'apk' ? 'application/vnd.android.package-archive' : 'application/zip',
      'Content-Length': String(entry.bytes),
      'X-Content-SHA256': entry.sha256,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Disposition':
        kind === 'apk'
          ? `attachment; filename="Thu-Phong-${entry.versionName}.apk"`
          : `attachment; filename="Thu-Phong-ota-${entry.versionName}.zip"`,
    },
  });
}

export function handleAppRelease(
  request: Request,
  env: AppReleaseEnv,
  waitUntil: (promise: Promise<unknown>) => void = promise => {
    void promise.catch(() => {});
  },
): Promise<Response> {
  return handleCloudDeviceAuth(request, env, async () => {
    try {
      return await route(request, env, waitUntil);
    } catch {
      return error(503, 'release_unavailable');
    }
  });
}
