import {isAndroidApp} from '../core/runtime-origin';

export function registerPwaServiceWorker() {
  if (isAndroidApp || !import.meta.env.PROD || typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const register = () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      /* Offline app shell is optional; local IndexedDB reading still works. */
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
