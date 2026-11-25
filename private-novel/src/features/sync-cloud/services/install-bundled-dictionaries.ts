import {db} from '../../../core/db';
import type {DictKind,DictionaryFile} from '../../../core/domain';
import {readBundledDictionaryAsset,readBundledDictionaryManifest} from '../../names-convert/services/bundled-dictionaries';
import {SHARED_DICTIONARY_PREFIX} from './shared-dictionaries';

let installing:Promise<number>|undefined;

export function installBundledDictionaries(onStatus:(text:string)=>void=()=>{},kinds?:readonly DictKind[]){
  const job=(installing??Promise.resolve()).catch(()=>0).then(async()=>{
    const manifest=await readBundledDictionaryManifest();
    if(!manifest)return 0;
    const rows:DictionaryFile[]=[];
    for(const {kind,name,sha256,bytes} of manifest.dictionaries){
      if(kinds&&!kinds.includes(kind))continue;
      if(await db.dictionaries.get(kind)||await db.settings.get(SHARED_DICTIONARY_PREFIX+kind))continue;
      onStatus(`Đang chuẩn bị ${name} lần đầu…`);
      const blob=new Blob([await readBundledDictionaryAsset(kind+'.txt',{bytes,sha256})]);
      rows.push({kind,name,sha256,blob,updatedAt:Date.now()});
    }
    if(!rows.length)return 0;
    return db.transaction('rw',db.settings,db.dictionaries,async()=>{
      let count=0;
      for(const row of rows){
        if(await db.dictionaries.get(row.kind)||await db.settings.get(SHARED_DICTIONARY_PREFIX+row.kind))continue;
        await db.dictionaries.add(row);
        count++;
      }
      return count;
    });
  });
  installing=job;
  void job.finally(()=>{if(installing===job)installing=undefined;}).catch(()=>{});
  return job;
}
