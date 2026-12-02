import {db} from '../../../core/db';
import {defaults,type ReaderSettings} from '../../../core/domain';
import type {UiTheme} from '../../../shared/ui-theme';
import {queueAiSettings} from '../../ai/services/ai-settings';

/** Share the existing reader preference and lock; never save a stale settings snapshot. */
export function setReaderTheme(theme:UiTheme):Promise<unknown>{
  if(!['light','sepia','dark'].includes(theme))return Promise.reject(new Error('Màu giao diện không hợp lệ.'));
  return queueAiSettings('reader',()=>db.transaction('rw',db.settings,async()=>{
    const current=(await db.settings.get('reader'))?.value as Partial<ReaderSettings>|undefined;
    return db.settings.put({key:'reader',value:{...defaults,...current,theme,background:'',textColor:''}});
  }));
}

const DEFAULT_MODE_CACHE_KEY='reader-default-mode';

export function cachedDefaultReaderMode():'raw'|'convert'{
  try{
    const saved=localStorage.getItem(DEFAULT_MODE_CACHE_KEY);
    if(saved==='convert'||saved==='raw')return saved;
  }catch{/* Ignore storage restrictions. */}
  return defaults.defaultMode==='convert'?'convert':'raw';
}

export function cacheDefaultReaderMode(mode:'raw'|'convert'){
  try{
    if(localStorage.getItem(DEFAULT_MODE_CACHE_KEY)!==mode)localStorage.setItem(DEFAULT_MODE_CACHE_KEY,mode);
  }catch{/* IndexedDB remains authoritative when localStorage is unavailable. */}
}

/** Set default chapter reading mode: 'convert' or 'raw'. */
export function setDefaultReaderMode(mode:'raw'|'convert'):Promise<unknown>{
  if(mode!=='raw'&&mode!=='convert')return Promise.reject(new Error('Chế độ đọc không hợp lệ.'));
  cacheDefaultReaderMode(mode);
  return queueAiSettings('reader',()=>db.transaction('rw',db.settings,async()=>{
    const current=(await db.settings.get('reader'))?.value as Partial<ReaderSettings>|undefined;
    return db.settings.put({key:'reader',value:{...defaults,...current,defaultMode:mode}});
  }));
}
