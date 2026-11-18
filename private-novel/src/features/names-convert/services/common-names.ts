import {db} from '../../../core/db';
import {sharedCommonNames,SHARED_COMMON_PREFIX} from '../../sync-cloud/services/shared-common-names';
import {markSharedDictionary,removeSharedDictionary,SHARED_DICTIONARY_PREFIX} from '../../sync-cloud/services/shared-dictionaries';
import {dictionaryEntry,readDictionary} from './dictionary-reader';
import {hashBlob} from '../../import-export/services/backup';
import {readConvertNames,deleteConvertName,CONVERT_NAMES_KEY,type ConvertName} from './convert-names';
import {canonicalNameKey,parseNameEntry,resolveNameKey} from './name-format';
import {resetLanguage} from './language-client';

type CommonNameKind='names'|'names2';
const legacyPronouns=(kind:CommonNameKind,name:string)=>kind==='names2'&&/^(DaiTuNhanXung|Pronouns|DaiTu)\.txt$/i.test(name);

export async function readCommonNames(kind:CommonNameKind='names'):Promise<ConvertName[]>{
  const entries=new Map<string,string>();const row=await db.dictionaries.get(kind);
  if(row&&!legacyPronouns(kind,row.name))await readDictionary(kind,row.blob,row.name,line=>{const p=dictionaryEntry(kind,line);if(p)entries.set(...p);});
  if(kind==='names2')return [...entries].map(([key,value])=>({key,value}));
  for(const record of await sharedCommonNames())if(record.value===null)entries.delete(record.key);else entries.set(record.key,record.value as string);
  for(const entry of await readConvertNames())entries.set(entry.key,entry.value);
  return [...entries].map(([key,value])=>({key,value}));
}
/** Hash outside the transaction, then compare-and-swap. Keep comments/unrelated lines. */
export async function editCommonName(key:string,value:string|null,kind:CommonNameKind='names'):Promise<void>{
  // Deletion always uses the exact stored key supplied by the selected row.
  const original=await db.dictionaries.get(kind);
  if(original&&legacyPronouns(kind,original.name))throw new Error('Ô Names2 đang chứa file Đại từ cũ. Hãy chuyển file sang mục Đại từ trong Cài đặt → Từ điển.');
  const sharedBefore=kind==='names'?await sharedCommonNames():undefined,convertBefore=kind==='names'?await db.settings.get(CONVERT_NAMES_KEY):undefined;
  if(value!==null)key=resolveNameKey(canonicalNameKey(key),await readCommonNames(kind));
  if(!key.trim()||key!==key.trim()||key.length>256||/[\r\n=]/.test(key)||key.startsWith('#')||value!==null&&(!value.trim()||value.length>4096||/[\r\n]/.test(value)))throw new Error('Name cần dạng chữ nguồn=tên Việt trên một dòng.');
  const lines=original?(await original.blob.text()).split(/\r?\n/):[];let written=false;
  const next=lines.flatMap(line=>{
    if(dictionaryEntry(kind,line)?.[0]!==key)return [line];
    if(written||value===null)return [];
    written=true;return [`${key}=${value.trim()}`];
  });
  if(value!==null&&!written)next.push(`${key}=${value.trim()}`);
  const blob=new Blob([next.join('\n')],{type:'text/plain;charset=utf-8'});
  if(blob.size>80*1048576)throw new Error('Names chung vượt 80 MiB.');
  const sha256=await hashBlob(blob);
  await db.transaction('rw',[db.dictionaries,db.settings],async()=>{
    const current=await db.dictionaries.get(kind);
    if(current?.sha256!==original?.sha256||current?.updatedAt!==original?.updatedAt)throw new Error('Names chung đã thay đổi ở tab khác; thử lại.');
    if(kind==='names2'){
      if(!blob.size){if(original)await removeSharedDictionary(kind);return;}
      const row={kind,name:original?.name||'Names2.txt',blob,sha256,updatedAt:Date.now()};
      await db.dictionaries.put(row);
      await markSharedDictionary(row);
      return;
    }
    if(JSON.stringify(await sharedCommonNames())!==JSON.stringify(sharedBefore)||JSON.stringify(await db.settings.get(CONVERT_NAMES_KEY))!==JSON.stringify(convertBefore))throw new Error('Names chung đã thay đổi ở tab khác; thử lại.');
    if(original&&!await db.settings.get(SHARED_DICTIONARY_PREFIX+'names'))await markSharedDictionary(original);
    await db.settings.put({key:SHARED_COMMON_PREFIX+encodeURIComponent(key),value:{kind:'common-name',key,value:value===null?null:value.trim()}});
    if(original||value!==null)await db.dictionaries.put({kind:'names',name:original?.name||'Names.txt',blob,sha256,updatedAt:Date.now()});
    await deleteConvertName(key);
  });
}

export async function saveCommonNames2(text:string):Promise<number>{
  if(text.length>80*1048576)throw new Error('Name List tối đa 80 MB.');
  const entries=text.split(/\r?\n/).map(parseNameEntry).filter((v):v is [string,string]=>!!v);
  if(!entries.length)throw new Error('Chưa có dòng Name hợp lệ dạng $chữ nguồn=tên Việt.');
  if(entries.some(([key,value])=>key.length>256||value.length>4096))throw new Error('Tên hoặc nghĩa quá dài (tối đa 256 / 4.096 ký tự).');
  const original=await db.dictionaries.get('names2');
  if(original&&legacyPronouns('names2',original.name))throw new Error('Ô Names2 đang chứa file Đại từ cũ. Hãy chuyển file sang mục Đại từ trong Cài đặt → Từ điển.');
  const originalLines=original?(await original.blob.text()).split(/\r?\n/):[];
  const incomingMap=new Map<string,string>();
  for(const[k,v]of entries)incomingMap.set(canonicalNameKey(k),v.trim());
  const updatedKeys=new Set<string>();
  const nextLines=originalLines.flatMap(line=>{
    const parsed=dictionaryEntry('names2',line);
    if(!parsed)return [line];
    const cleanKey=canonicalNameKey(parsed[0]);
    if(incomingMap.has(cleanKey)){
      if(updatedKeys.has(cleanKey))return [];
      updatedKeys.add(cleanKey);
      return [`${cleanKey}=${incomingMap.get(cleanKey)}`];
    }
    return [line];
  });
  for(const[key,value]of incomingMap){
    if(!updatedKeys.has(key)){
      nextLines.push(`${key}=${value}`);
      updatedKeys.add(key);
    }
  }
  const blob=new Blob([nextLines.join('\n')],{type:'text/plain;charset=utf-8'});
  if(blob.size>80*1048576)throw new Error('Names chung vượt 80 MiB.');
  const sha256=await hashBlob(blob);
  await db.transaction('rw',[db.dictionaries,db.settings],async()=>{
    const current=await db.dictionaries.get('names2');
    if(current?.sha256!==original?.sha256||current?.updatedAt!==original?.updatedAt)throw new Error('Names chung đã thay đổi ở tab khác; thử lại.');
    const row={kind:'names2' as const,name:original?.name||'Names2.txt',blob,sha256,updatedAt:Date.now()};
    await db.dictionaries.put(row);
    await markSharedDictionary(row);
  });
  resetLanguage();
  return entries.length;
}
