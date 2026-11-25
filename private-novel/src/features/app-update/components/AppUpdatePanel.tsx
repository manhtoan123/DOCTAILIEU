import {useCallback, useEffect, useState} from 'react';
import {
  applyAndroidUpdate,
  checkAndroidAppUpdate,
  formatUpdateBytes,
  getAndroidAppInfo,
  installDownloadedAndroidApk,
  openAndroidInstallPermissionSettings,
  resetAndroidOtaBundle,
  type AppUpdateCheckResult,
  type AppUpdateProgress,
} from '../../../core/app-updater';
import type {AppRuntimeInfo, AvailableAppUpdate} from '../../../core/app-version';
import {errorText} from '../../../shared/components/common';

interface AppUpdatePanelProps {
  initialResult?: AppUpdateCheckResult | null;
  onChecked?: (result: AppUpdateCheckResult) => void;
  notify: (message: string) => void;
}

function progressLabel(progress: AppUpdateProgress): string {
  if (progress.phase === 'verifying') return 'Đang kiểm tra toàn vẹn SHA-256…';
  if (progress.phase === 'extracting') return 'Đang giải nén và áp dụng bản mới…';
  return `Đang tải bản cập nhật… ${progress.percent}% (${formatUpdateBytes(progress.receivedBytes)} / ${formatUpdateBytes(progress.totalBytes)})`;
}

export function AppUpdatePanel({initialResult, onChecked, notify}: AppUpdatePanelProps) {
  const [info, setInfo] = useState<AppRuntimeInfo | null>(initialResult?.info ?? null);
  const [update, setUpdate] = useState<AvailableAppUpdate | null>(initialResult?.update ?? null);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<AppUpdateProgress | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const refreshInfo = useCallback(async () => {
    const latest = await getAndroidAppInfo();
    if (latest) {
      setInfo(latest);
      if (latest.canRequestPackageInstalls) setNeedsPermission(false);
    }
  }, []);

  useEffect(() => {
    void refreshInfo();
    const onVisible = () => {
      if (!document.hidden) void refreshInfo();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshInfo]);

  useEffect(() => {
    if (!initialResult) return;
    setInfo(initialResult.info);
    setUpdate(initialResult.update);
  }, [initialResult]);

  async function handleCheck() {
    if (checking || applying) return;
    setChecking(true);
    setErrorMessage('');
    setStatusMessage('');
    setNeedsPermission(false);
    try {
      const result = await checkAndroidAppUpdate();
      setInfo(result.info);
      setUpdate(result.update);
      onChecked?.(result);
      if (result.update.kind === 'none') {
        setStatusMessage('Ứng dụng đang ở phiên bản mới nhất.');
      }
    } catch (error) {
      setErrorMessage(errorText(error));
    } finally {
      setChecking(false);
    }
  }

  async function handleApply() {
    if (!update || update.kind === 'none' || applying) return;
    setApplying(true);
    setErrorMessage('');
    setStatusMessage('');
    setProgress(null);
    try {
      if (
        update.kind === 'apk' &&
        info?.downloadedApkSha256 === update.sha256 &&
        info.canRequestPackageInstalls
      ) {
        const res = await installDownloadedAndroidApk(update.sha256);
        if (res.status === 'permission_required') {
          setNeedsPermission(true);
          setStatusMessage('Cần cấp quyền cài ứng dụng từ Thư Phòng trong Cài đặt Android.');
        } else {
          setStatusMessage('Đã mở trình cài đặt Android. Xác nhận cập nhật để hoàn tất.');
        }
        return;
      }

      const res = await applyAndroidUpdate(update, next => setProgress(next));
      if (res.status === 'applying') {
        setStatusMessage('Đang khởi động lại ứng dụng vào phiên bản mới…');
      } else if (res.status === 'permission_required') {
        setNeedsPermission(true);
        await refreshInfo();
        setStatusMessage('Đã tải và kiểm tra xong APK. Hãy cấp quyền cài đặt cho Thư Phòng rồi bấm Cài đặt ngay.');
      } else {
        await refreshInfo();
        setStatusMessage('Đã mở trình cài đặt Android. Xác nhận cập nhật để hoàn tất.');
      }
    } catch (error) {
      setErrorMessage(errorText(error));
    } finally {
      setApplying(false);
      setProgress(null);
    }
  }

  async function handleOpenPermission() {
    try {
      await openAndroidInstallPermissionSettings();
    } catch (error) {
      notify(errorText(error));
    }
  }

  async function handleResetOta() {
    if (applying || checking) return;
    try {
      setApplying(true);
      await resetAndroidOtaBundle();
    } catch (error) {
      setApplying(false);
      notify(errorText(error));
    }
  }

  const readyToInstallCachedApk =
    update?.kind === 'apk' && info?.downloadedApkSha256 === update.sha256;

  return (
    <div className="panel">
      <h2>Cập nhật ứng dụng</h2>
      {info ? (
        <p className="muted">
          Phiên bản hiện tại: <strong>v{info.bundleVersion}</strong> (APK v{info.nativeVersionName} · mã{' '}
          {info.nativeVersionCode}
          {info.isOtaActive ? ' · Gói cập nhật nhanh' : ''})
        </p>
      ) : (
        <p className="muted">Đang đọc thông tin phiên bản trên thiết bị…</p>
      )}
      {info?.failedBundleId && (
        <p className="notice" role="status">
          Gói cập nhật nhanh <code>{info.failedBundleId}</code> gặp lỗi khi khởi động và ứng dụng đã tự quay về bản ổn định trước đó.
        </p>
      )}
      <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px'}}>
        <button disabled={checking || applying} onClick={() => void handleCheck()}>
          {checking ? 'Đang kiểm tra…' : 'Kiểm tra cập nhật'}
        </button>
        <button disabled={applying} onClick={() => window.location.reload()}>
          ↻ Tải lại ứng dụng
        </button>
        {info?.isOtaActive && (
          <button disabled={checking || applying} onClick={() => void handleResetOta()}>
            Về bản gốc trong APK
          </button>
        )}
      </div>

      {update && update.kind !== 'none' && (
        <div className="notice" style={{marginTop: '12px'}} role="status">
          <p style={{margin: '0 0 6px'}}>
            <strong>
              Có bản mới v{update.versionName}
            </strong>{' '}
            ·{' '}
            {update.kind === 'ota'
              ? `Cập nhật nhanh giao diện/code (${formatUpdateBytes(update.bytes)})`
              : `Bản cài đặt APK mới · mã ${update.versionCode} (${formatUpdateBytes(update.bytes)})`}
          </p>
          {update.notes && <p style={{margin: '0 0 8px', whiteSpace: 'pre-wrap'}}>{update.notes}</p>}
          {update.kind === 'ota' && update.previouslyFailed && (
            <p className="muted" style={{margin: '0 0 8px'}}>
              Gói này từng bị hoàn tác trên máy này. Bạn chỉ nên thử lại nếu bản phát hành đã được sửa.
            </p>
          )}
          <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px'}}>
            <button className="primary" disabled={applying || checking} onClick={() => void handleApply()}>
              {applying
                ? 'Đang cập nhật…'
                : readyToInstallCachedApk && info?.canRequestPackageInstalls
                  ? 'Cài đặt ngay'
                  : update.kind === 'ota'
                    ? 'Cập nhật nhanh ngay'
                    : 'Tải & cài bản mới'}
            </button>
            {needsPermission && (
              <button disabled={applying} onClick={() => void handleOpenPermission()}>
                Mở cài đặt cấp quyền
              </button>
            )}
          </div>
        </div>
      )}

      {progress && (
        <div className="progress" style={{marginTop: '10px'}}>
          <p className="muted" role="status">
            {progressLabel(progress)}
          </p>
          <progress aria-label="Tiến độ cập nhật ứng dụng" max={100} value={progress.percent} />
        </div>
      )}
      {statusMessage && (
        <p className="muted" style={{marginTop: '8px'}} role="status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p className="notice" style={{marginTop: '8px'}} role="alert">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
