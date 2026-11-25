export const APP_UPDATE_API_PATH = '/api/app/update';
export const APP_RELEASE_MANIFEST_KEY = 'app-releases/v1/manifest.json';
export const MAX_APP_MANIFEST_BYTES = 16 * 1024;
export const MAX_APP_OTA_BYTES = 25 * 1024 * 1024;
export const MAX_APP_APK_BYTES = 120 * 1024 * 1024;

export interface AppApkRelease {
  versionCode: number;
  versionName: string;
  bytes: number;
  sha256: string;
  notes?: string;
}

export interface AppOtaRelease {
  bundleId: string;
  versionName: string;
  minNativeVersionCode: number;
  maxNativeVersionCode?: number;
  bytes: number;
  sha256: string;
  notes?: string;
}

export interface AppReleaseManifestPublic {
  version: 1;
  updatedAt: string | null;
  apk: (AppApkRelease & { downloadPath: string }) | null;
  ota: (AppOtaRelease & { downloadPath: string }) | null;
}

export interface AppRuntimeInfo {
  nativeVersionCode: number;
  nativeVersionName: string;
  bundleId: string;
  bundleVersion: string;
  isOtaActive: boolean;
  failedBundleId: string | null;
  canRequestPackageInstalls: boolean;
  downloadedApkSha256: string | null;
}

export type AvailableAppUpdate =
  | { kind: 'none'; failedBundleId?: string }
  | {
      kind: 'ota';
      bundleId: string;
      versionName: string;
      bytes: number;
      sha256: string;
      downloadPath: string;
      notes?: string;
      previouslyFailed: boolean;
    }
  | {
      kind: 'apk';
      versionCode: number;
      versionName: string;
      bytes: number;
      sha256: string;
      downloadPath: string;
      notes?: string;
    };

export function resolveAvailableUpdate(
  info: AppRuntimeInfo,
  manifest: AppReleaseManifestPublic,
): AvailableAppUpdate {
  if (manifest.apk && manifest.apk.versionCode > info.nativeVersionCode) {
    return {
      kind: 'apk',
      versionCode: manifest.apk.versionCode,
      versionName: manifest.apk.versionName,
      bytes: manifest.apk.bytes,
      sha256: manifest.apk.sha256,
      downloadPath: manifest.apk.downloadPath,
      notes: manifest.apk.notes,
    };
  }

  if (manifest.ota) {
    const nativeCompatible =
      info.nativeVersionCode >= manifest.ota.minNativeVersionCode &&
      (manifest.ota.maxNativeVersionCode === undefined ||
        info.nativeVersionCode <= manifest.ota.maxNativeVersionCode);
    if (nativeCompatible && manifest.ota.bundleId !== info.bundleId) {
      return {
        kind: 'ota',
        bundleId: manifest.ota.bundleId,
        versionName: manifest.ota.versionName,
        bytes: manifest.ota.bytes,
        sha256: manifest.ota.sha256,
        downloadPath: manifest.ota.downloadPath,
        notes: manifest.ota.notes,
        previouslyFailed: info.failedBundleId === manifest.ota.bundleId,
      };
    }
  }

  return info.failedBundleId ? { kind: 'none', failedBundleId: info.failedBundleId } : { kind: 'none' };
}
