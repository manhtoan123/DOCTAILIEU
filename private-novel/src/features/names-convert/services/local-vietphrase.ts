import {db} from '../../../core/db';
import {uid} from '../../../core/domain';
import {convertBackend} from './convert-server-client';
import {meanings} from './name-images';

export const LOCAL_VIETPHRASE_KEY='local-vietphrase-overrides';
const settingKey=LOCAL_VIETPHRASE_KEY;
const entryLimit=4096;
const sizeLimit=64000;
type Entry={key:string;value:string};
type Overrides={revision:string;entries:Entry[]};
const emptyOverrides:Overrides={revision:'',entries:[]};

function validEntry(key:string,value:string) {
  return key.length<=256&&/^\p{Script=Han}+$/u.test(key)&&value.length<=2048&&
    !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value)&&!/^\[i\]/i.test(value)&&/[^\s/;]/u.test(value);
}
function withinLimit(entries:Entry[]) {
  if(entries.length>entryLimit)return false;
  // Count the same UTF-16 text as one key=value record per line.
  return entries.reduce((size,{key,value})=>size+key.length+value.length+2,-1)<=sizeLimit;
}

export function validateLocalVietphraseEntries(entries:unknown):Entry[] {
  const error='Vietphrase đã lưu trên thiết bị không hợp lệ.';
  if(!Array.isArray(entries)||!entries.length||entries.length>entryLimit)throw new Error(error);
  const keys=new Set<string>(),result:Entry[]=[];
  for(const entry of entries){
    if(typeof entry?.key!=='string'||typeof entry?.value!=='string'||entry.value!==entry.value.trim()||!validEntry(entry.key,entry.value)||keys.has(entry.key))
      throw new Error(error);
    keys.add(entry.key);
    result.push({key:entry.key,value:entry.value});
  }
  if(!withinLimit(result))throw new Error(error);
  return result;
}

export async function readLocalVietphrase():Promise<Overrides> {
  const row=await db.settings.get(settingKey);
  if(!row)return emptyOverrides;
  const stored=row.value as Partial<Overrides>|null;
  const error='Vietphrase đã lưu trên thiết bị không hợp lệ.';
  if(typeof stored?.revision!=='string'||!stored.revision)throw new Error(error);
  return {revision:stored.revision,entries:validateLocalVietphraseEntries(stored.entries)};
}

export async function saveLocalVietphrases(selected:readonly Entry[]):Promise<void> {
  return updateLocalVietphrases(selected);
}

async function updateLocalVietphrases(selected:readonly Entry[],baseMeanings?:readonly string[]):Promise<void> {
  if(!selected.length)return;
  if(convertBackend()!=='local')throw new Error('Hãy chọn Convert trên thiết bị này để lưu Vietphrase.');
  if(selected.length>entryLimit)throw new Error('Vietphrase đã chọn vượt 4.096 mục.');
  const updates=new Map<string,string>();
  for(const row of selected){
    const key=row.key.trim(),value=row.value.trim();
    if(/[\r\n\u2028\u2029]/u.test(row.key+row.value)||!validEntry(key,value))
      throw new Error('Vietphrase cần một cụm chữ Hán tối đa 256 ký tự và nghĩa tối đa 2.048 ký tự trên một dòng.');
    if(updates.has(key)&&updates.get(key)!==value)throw new Error('Mỗi cụm chữ Trung chỉ chọn một nghĩa Vietphrase.');
    updates.set(key,value);
  }
  await db.transaction('rw',db.settings,async()=>{
    const {entries}=await readLocalVietphrase();
    if(convertBackend()!=='local')throw new Error('Đích Convert đã thay đổi.');
    const pairs=new Map(entries.map(entry=>[entry.key,entry.value]));
    let changed=false;
    for(const [key,value] of updates){
      const current=pairs.get(key);
      const next=baseMeanings?[...new Set([value,...meanings(current??''),...baseMeanings])].join('/'):value;
      if(!validEntry(key,next))throw new Error('Tổng nghĩa Vietphrase vượt 2.048 ký tự.');
      if(current!==next){pairs.set(key,next);changed=true;}
    }
    if(!changed)return;
    const merged=[...pairs].map(([key,value])=>({key,value}));
    if(!withinLimit(merged))throw new Error('Vietphrase đã lưu vượt 4.096 mục hoặc 64.000 ký tự UTF-16.');
    await db.settings.put({key:settingKey,value:{revision:uid(),entries:merged}});
  });
}

export function saveLocalVietphrase(source:string,meaning:string):Promise<void>{
  return saveLocalVietphrases([{key:source,value:meaning}]);
}

export async function prioritizeLocalVietphrase(source:string,meaning:string,baseMeanings:readonly string[]):Promise<void>{
  if(/[\/;]/.test(meaning))throw new Error('Chỉ nhập một nghĩa Vietphrase để đưa lên đầu.');
  await updateLocalVietphrases([{key:source,value:meaning}],baseMeanings);
}
