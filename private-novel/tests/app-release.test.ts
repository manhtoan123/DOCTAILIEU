import {createHash} from 'node:crypto';
import {describe, expect, it} from 'vitest';
import type {R2Bucket} from '@cloudflare/workers-types';
import {ANDROID_APP_ORIGIN, WEB_APP_ORIGIN} from '../src/core/android-app';
import {
  APP_RELEASE_MANIFEST_KEY,
  resolveAvailableUpdate,
  type AppReleaseManifestPublic,
  type AppRuntimeInfo,
} from '../src/core/app-version';
import {withAndroidAppCors} from '../server/android-app-api';
import {handleAppRelease, type AppReleaseEnv} from '../server/app-release';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function makeBucket(files: Record<string, Uint8Array>): R2Bucket {
  const map = new Map<string, Uint8Array>(Object.entries(files));
  return {
    async head(key: string) {
      const data = map.get(key);
      if (!data) return null;
      return {key, size: data.byteLength, checksums: {}};
    },
    async get(key: string) {
      const data = map.get(key);
      if (!data) return null;
      return {
        key,
        size: data.byteLength,
        checksums: {},
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(data);
            controller.close();
          },
        }),
      };
    },
  } as unknown as R2Bucket;
}

const baseInfo: AppRuntimeInfo = {
  nativeVersionCode: 2,
  nativeVersionName: '0.2.0',
  bundleId: '0.2.0-builtin',
  bundleVersion: '0.2.0',
  isOtaActive: false,
  failedBundleId: null,
  canRequestPackageInstalls: true,
  downloadedApkSha256: null,
};

describe('App update release resolution', () => {
  it('prefers APK update when native versionCode increases', () => {
    const manifest: AppReleaseManifestPublic = {
      version: 1,
      updatedAt: '2026-11-25T14:00:00.000Z',
      apk: {
        versionCode: 3,
        versionName: '0.3.0',
        bytes: 45_000_000,
        sha256: 'a'.repeat(64),
        downloadPath: '/api/app/update/apk/' + 'a'.repeat(64),
        notes: 'Cập nhật phần Android',
      },
      ota: {
        bundleId: '0.2.1-ota',
        versionName: '0.2.1',
        minNativeVersionCode: 2,
        bytes: 1_500_000,
        sha256: 'b'.repeat(64),
        downloadPath: '/api/app/update/ota/' + 'b'.repeat(64),
      },
    };
    const update = resolveAvailableUpdate(baseInfo, manifest);
    expect(update.kind).toBe('apk');
    if (update.kind === 'apk') {
      expect(update.versionCode).toBe(3);
      expect(update.versionName).toBe('0.3.0');
    }
  });

  it('selects lightweight OTA when native version matches and bundleId differs', () => {
    const manifest: AppReleaseManifestPublic = {
      version: 1,
      updatedAt: '2026-11-25T14:00:00.000Z',
      apk: {
        versionCode: 2,
        versionName: '0.2.0',
        bytes: 45_000_000,
        sha256: 'a'.repeat(64),
        downloadPath: '/api/app/update/apk/' + 'a'.repeat(64),
      },
      ota: {
        bundleId: '0.2.1-20261125',
        versionName: '0.2.1',
        minNativeVersionCode: 2,
        bytes: 1_400_000,
        sha256: 'b'.repeat(64),
        downloadPath: '/api/app/update/ota/' + 'b'.repeat(64),
        notes: 'Sửa lỗi giao diện Reader',
      },
    };
    const update = resolveAvailableUpdate(baseInfo, manifest);
    expect(update).toMatchObject({
      kind: 'ota',
      bundleId: '0.2.1-20261125',
      previouslyFailed: false,
    });
  });

  it('flags previously rolled-back OTA bundles and ignores incompatible or current bundles', () => {
    const manifest: AppReleaseManifestPublic = {
      version: 1,
      updatedAt: '2026-11-25T14:00:00.000Z',
      apk: null,
      ota: {
        bundleId: '0.2.1-bad',
        versionName: '0.2.1',
        minNativeVersionCode: 2,
        bytes: 1_000_000,
        sha256: 'c'.repeat(64),
        downloadPath: '/api/app/update/ota/' + 'c'.repeat(64),
      },
    };
    expect(resolveAvailableUpdate({...baseInfo, failedBundleId: '0.2.1-bad'}, manifest)).toMatchObject({
      kind: 'ota',
      previouslyFailed: true,
    });
    expect(resolveAvailableUpdate({...baseInfo, bundleId: '0.2.1-bad'}, manifest)).toEqual({kind: 'none'});
    expect(
      resolveAvailableUpdate(
        {...baseInfo, nativeVersionCode: 1},
        manifest,
      ),
    ).toEqual({kind: 'none'});
  });
});

describe('App release API handler', () => {
  it('returns empty manifest when R2 has no release published yet', async () => {
    const env = {
      DB: {},
      PUBLIC_LIBRARY: '1',
      ANDROID_APP_API: '1',
      LIBRARY_BUCKET: makeBucket({}),
    } as unknown as AppReleaseEnv;
    const res = await handleAppRelease(
      new Request(WEB_APP_ORIGIN + '/api/app/update', {headers: {Origin: ANDROID_APP_ORIGIN}}),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(await res.json()).toEqual({version: 1, updatedAt: null, apk: null, ota: null});
  });

  it('serves manifest and streams verified OTA/APK bytes with CORS for Android origin', async () => {
    const otaBytes = new TextEncoder().encode('PK\x03\x04synthetic-ota-zip');
    const apkBytes = new TextEncoder().encode('PK\x03\x04synthetic-apk');
    const otaSha = sha256(otaBytes);
    const apkSha = sha256(apkBytes);
    const manifestBytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        updatedAt: '2026-11-25T14:30:00.000Z',
        apk: {
          versionCode: 2,
          versionName: '0.2.0',
          bytes: apkBytes.byteLength,
          sha256: apkSha,
          objectKey: `app-releases/v1/apk/${apkSha}.apk`,
          notes: 'Bản phát hành 0.2.0',
        },
        ota: {
          bundleId: '0.2.1-test',
          versionName: '0.2.1',
          minNativeVersionCode: 2,
          bytes: otaBytes.byteLength,
          sha256: otaSha,
          objectKey: `app-releases/v1/ota/${otaSha}.zip`,
          notes: 'Gói OTA thử nghiệm',
        },
      }),
    );
    const env = {
      DB: {},
      PUBLIC_LIBRARY: '1',
      ANDROID_APP_API: '1',
      LIBRARY_BUCKET: makeBucket({
        [APP_RELEASE_MANIFEST_KEY]: manifestBytes,
        [`app-releases/v1/ota/${otaSha}.zip`]: otaBytes,
        [`app-releases/v1/apk/${apkSha}.apk`]: apkBytes,
      }),
    } as unknown as AppReleaseEnv;

    const req = new Request(WEB_APP_ORIGIN + '/api/app/update', {headers: {Origin: ANDROID_APP_ORIGIN}});
    const manifestRes = await withAndroidAppCors(req, env, () => handleAppRelease(req, env));
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('Access-Control-Allow-Origin')).toBe(ANDROID_APP_ORIGIN);
    const payload = (await manifestRes.json()) as AppReleaseManifestPublic;
    expect(payload.ota?.downloadPath).toBe(`/api/app/update/ota/${otaSha}`);
    expect(payload.apk?.downloadPath).toBe(`/api/app/update/apk/${apkSha}`);

    const otaReq = new Request(WEB_APP_ORIGIN + payload.ota!.downloadPath, {
      headers: {Origin: ANDROID_APP_ORIGIN},
    });
    const otaRes = await withAndroidAppCors(otaReq, env, () => handleAppRelease(otaReq, env));
    expect(otaRes.status).toBe(200);
    expect(otaRes.headers.get('X-Content-SHA256')).toBe(otaSha);
    expect(otaRes.headers.get('Content-Type')).toBe('application/zip');
    expect(new Uint8Array(await otaRes.arrayBuffer())).toEqual(otaBytes);

    const missing = await handleAppRelease(
      new Request(WEB_APP_ORIGIN + '/api/app/update/ota/' + '0'.repeat(64), {
        headers: {Origin: ANDROID_APP_ORIGIN},
      }),
      env,
    );
    expect(missing.status).toBe(404);
  });

  it('rejects private library access without valid device token', async () => {
    const env = {
      DB: {},
      PUBLIC_LIBRARY: '0',
      CLOUD_ACCESS_TOKEN_HASH: 'a'.repeat(64),
      ANDROID_APP_API: '1',
      LIBRARY_BUCKET: makeBucket({}),
    } as unknown as AppReleaseEnv;
    const res = await handleAppRelease(
      new Request(WEB_APP_ORIGIN + '/api/app/update', {headers: {Origin: ANDROID_APP_ORIGIN}}),
      env,
    );
    expect(res.status).toBe(401);
  });
});
