import {WEB_APP_ORIGIN} from './android-app';

export const isAndroidApp = import.meta.env.MODE === 'android';

export function apiUrl(path:string):string {
  return isAndroidApp && path.startsWith('/api/') ? WEB_APP_ORIGIN + path : path;
}

export function syncOrigin():string {
  return isAndroidApp ? WEB_APP_ORIGIN : location.origin;
}
