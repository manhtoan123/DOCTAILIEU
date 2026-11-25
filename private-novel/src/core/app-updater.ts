import {registerPlugin, type PluginListenerHandle} from '@capacitor/core';
import {apiUrl, isAndroidApp} from './runtime-origin';
import {
  APP_UPDATE_API_PATH,
  resolveAvailableUpdate,
  type AppReleaseManifestPublic,
  type AppRuntimeInfo,
  type AvailableAppUpdate,
} from './app-version';
import {getCloudDeviceToken} from '../features/sync-cloud/services/cloud-device';

export interface AppUpdateProgress {
  phase: 'downloading' | 'verifying' | 'extracting';
  receivedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface AppUpdateActionResult {
  status: 'applying' | 'installer_launched' | 'permission_required';
  bundleId?: string;
  sha256?: string;
}

interface AppUpdaterNativePlugin {
  getAppInfo(): Promise<AppRuntimeInfo>;
  confirmBundleReady(): Promise<{confirmed: boolean; bundleId: string}>;
  resetOtaBundle(): Promise<void>;
  openInstallPermissionSettings(): Promise<void>;
  installDownloadedApk(options: {sha256: string}): Promise<AppUpdateActionResult>;
  downloadAndApplyOta(options: {
    url: string;
    sha256: string;
    bytes: number;
    bundleId: string;
    versionName: string;
    authToken?: string;
  }): Promise<AppUpdateActionResult>;
  downloadAndInstallApk(options: {
    url: string;
    sha256: string;
    bytes: number;
    versionCode: number;
    versionName: string;
    authToken?: string;
  }): Promise<AppUpdateActionResult>;
  addListener(
    eventName: 'updateProgress',
    listenerFunc: (progress: AppUpdateProgress) => void,
  ): Promise<PluginListenerHandle>;
}

const nativeUpdater = registerPlugin<AppUpdaterNativePlugin>('AppUpdater');

export interface AppUpdateCheckResult {
  info: AppRuntimeInfo;
  manifest: AppReleaseManifestPublic;
  update: AvailableAppUpdate;
}

async function readOptionalDeviceToken(): Promise<string | undefined> {
  try {
    return await getCloudDeviceToken();
  } catch {
    return undefined;
  }
}

export async function confirmAndroidBundleReady(): Promise<{confirmed: boolean; bundleId: string} | null> {
  if (!isAndroidApp) return null;
  try {
    return await nativeUpdater.confirmBundleReady();
  } catch {
    return null;
  }
}

export async function getAndroidAppInfo(): Promise<AppRuntimeInfo | null> {
  if (!isAndroidApp) return null;
  try {
    return await nativeUpdater.getAppInfo();
  } catch {
    return null;
  }
}

export async function checkAndroidAppUpdate(): Promise<AppUpdateCheckResult> {
  if (!isAndroidApp) {
    throw new Error('Tính năng kiểm tra cập nhật chỉ chạy trên ứng dụng Android.');
  }
  const [info, token] = await Promise.all([nativeUpdater.getAppInfo(), readOptionalDeviceToken()]);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(apiUrl(APP_UPDATE_API_PATH), {
    method: 'GET',
    cache: 'no-store',
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(
      response.status === 401
        ? 'Thiết bị chưa được cấp quyền kết nối kho để kiểm tra bản cập nhật.'
        : `Không kiểm tra được bản cập nhật (HTTP ${response.status}).`,
    );
  }
  const manifest = (await response.json()) as AppReleaseManifestPublic;
  if (!manifest || manifest.version !== 1) {
    throw new Error('Dữ liệu thông tin phiên bản từ máy chủ không hợp lệ.');
  }
  return {
    info,
    manifest,
    update: resolveAvailableUpdate(info, manifest),
  };
}

export async function applyAndroidUpdate(
  update: Exclude<AvailableAppUpdate, {kind: 'none'}>,
  onProgress?: (progress: AppUpdateProgress) => void,
): Promise<AppUpdateActionResult> {
  if (!isAndroidApp) {
    throw new Error('Tính năng cập nhật chỉ chạy trên ứng dụng Android.');
  }
  const token = await readOptionalDeviceToken();
  let handle: PluginListenerHandle | undefined;
  if (onProgress) {
    handle = await nativeUpdater.addListener('updateProgress', onProgress);
  }
  try {
    const url = apiUrl(update.downloadPath);
    if (update.kind === 'ota') {
      return await nativeUpdater.downloadAndApplyOta({
        url,
        sha256: update.sha256,
        bytes: update.bytes,
        bundleId: update.bundleId,
        versionName: update.versionName,
        ...(token ? {authToken: token} : {}),
      });
    }
    return await nativeUpdater.downloadAndInstallApk({
      url,
      sha256: update.sha256,
      bytes: update.bytes,
      versionCode: update.versionCode,
      versionName: update.versionName,
      ...(token ? {authToken: token} : {}),
    });
  } finally {
    await handle?.remove().catch(() => {});
  }
}

export async function installDownloadedAndroidApk(sha256: string): Promise<AppUpdateActionResult> {
  return nativeUpdater.installDownloadedApk({sha256});
}

export async function openAndroidInstallPermissionSettings(): Promise<void> {
  await nativeUpdater.openInstallPermissionSettings();
}

export async function resetAndroidOtaBundle(): Promise<void> {
  await nativeUpdater.resetOtaBundle();
}

export function formatUpdateBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
