import {db} from '../../../core/db';
import {uid} from '../../../core/domain';
import {SHARED_STATE_MAX_ROW_BYTES} from '../../sync-cloud/services/shared-state-schema';
import {canonicalNameKey,formatNameEntry,formatNameList,parseNameEntry} from './name-format';
import {notifyStv17PackChanged} from './stv17-bridge';

export const NAME_PACKS_KEY='name-packs:v1';
export const STV17_NAME_PACK_ID='stv17';
export const STV17_NAME_PACK_TITLE='STV17';
export const NAME_PACK_MAX_TITLE=120;
export const NAME_PACK_MAX_COUNT=200;
export const NAME_PACK_MAX_CHARS=2*1048576;
export const NAME_PACK_SYNC_MAX_BYTES=SHARED_STATE_MAX_ROW_BYTES;

function assertNamePackSyncBytes(pack:NamePack){
  const bytes=new TextEncoder().encode(JSON.stringify({kind:'name-pack',key:pack.id,value:pack})).length;
  if(bytes>NAME_PACK_SYNC_MAX_BYTES){
    throw new Error('Tập Name vượt giới hạn đồng bộ 900 KB. Hãy rút gọn hoặc tách tập.');
  }
}

export function isStv17NamePack(pack:Pick<NamePack,'id'|'title'>|undefined):boolean{
  if(!pack)return false;
  return pack.id===STV17_NAME_PACK_ID||pack.title.trim().toUpperCase()===STV17_NAME_PACK_TITLE;
}

export function findStv17NamePack(packs:readonly NamePack[]|undefined):NamePack|undefined{
  if(!packs?.length)return undefined;
  return packs.find(p=>p.id===STV17_NAME_PACK_ID)||packs.find(p=>isStv17NamePack(p));
}

export interface NamePack {
  id:string;
  title:string;
  content:string;
  updatedAt:number;
}

export interface NamePackStore {
  version:1;
  packs:NamePack[];
}

/** Validate and normalize a Name pack title. */
export function validateNamePackTitle(title:string):string{
  const clean=title.trim();
  if(!clean||/[\r\n]/.test(clean))throw new Error('Tên Tập Name cần nằm trên một dòng và không được để trống.');
  if(clean.length>NAME_PACK_MAX_TITLE)throw new Error(`Tên Tập Name tối đa ${NAME_PACK_MAX_TITLE} ký tự.`);
  return clean;
}

/** Parse and deduplicate Name pack content while rejecting invalid non-empty input. */
export function normalizeNamePackContent(text:string):{content:string;count:number}{
  if(typeof text!=='string')throw new Error('Nội dung Tập Name không hợp lệ.');
  if(text.length>NAME_PACK_MAX_CHARS)throw new Error('Tập Name tối đa 2 MB.');
  if(!text.trim())return {content:'',count:0};
  const entries=new Map<string,string>();
  let hasContentLines=false;
  for(const line of text.split(/\r?\n/)){
    const trimmed=line.trim();
    if(!trimmed||trimmed.startsWith('#'))continue;
    hasContentLines=true;
    const entry=parseNameEntry(line);
    if(!entry)continue;
    const [key,value]=entry;
    if(key.length>256||value.length>4096)throw new Error('Tên hoặc nghĩa quá dài (tối đa 256 / 4.096 ký tự).');
    entries.set(key,value);
  }
  if(hasContentLines&&entries.size===0){
    throw new Error('Chưa có dòng Name hợp lệ dạng $chữ nguồn=tên Việt.');
  }
  const rows=[...entries].map(([key,value])=>({key,value}));
  return {content:formatNameList(rows),count:rows.length};
}

/** Validate persisted Name pack storage without silently dropping corrupted records. */
export function validateNamePackStore(value:unknown):NamePackStore{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Dữ liệu Tập Name đã lưu không hợp lệ.');
  const record=value as Record<string,unknown>;
  if(record.version!==1||!Array.isArray(record.packs)||record.packs.length>NAME_PACK_MAX_COUNT){
    throw new Error('Dữ liệu Tập Name đã lưu không hợp lệ.');
  }
  const ids=new Set<string>();
  const packs:NamePack[]=record.packs.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw new Error('Dữ liệu Tập Name đã lưu không hợp lệ.');
    const row=item as Record<string,unknown>;
    if(typeof row.id!=='string'||!row.id.trim()||ids.has(row.id))throw new Error('Dữ liệu Tập Name có mã định danh không hợp lệ.');
    if(typeof row.title!=='string'||typeof row.content!=='string'||row.content.length>NAME_PACK_MAX_CHARS)throw new Error('Dữ liệu Tập Name đã lưu không hợp lệ.');
    if(typeof row.updatedAt!=='number'||!Number.isFinite(row.updatedAt))throw new Error('Dữ liệu Tập Name đã lưu không hợp lệ.');
    ids.add(row.id);
    return {
      id:row.id,
      title:validateNamePackTitle(row.title),
      content:row.content,
      updatedAt:row.updatedAt,
    };
  });
  return {version:1,packs};
}

/** Read all locally stored Name packs from db.settings. */
export async function readNamePacks():Promise<NamePack[]>{
  const row=await db.settings.get(NAME_PACKS_KEY);
  if(!row)return [];
  return validateNamePackStore(row.value).packs;
}

/** Create a new Name pack with a stable ID in db.settings. */
export async function createNamePack(title:string,content=''):Promise<NamePack>{
  const cleanTitle=validateNamePackTitle(title);
  const normalized=normalizeNamePackContent(content);
  return db.transaction('rw',db.settings,async()=>{
    const row=await db.settings.get(NAME_PACKS_KEY);
    const store=row?validateNamePackStore(row.value):{version:1 as const,packs:[]};
    if(store.packs.length>=NAME_PACK_MAX_COUNT)throw new Error(`Tối đa ${NAME_PACK_MAX_COUNT} Tập Name.`);
    const created:NamePack={
      id:uid(),
      title:cleanTitle,
      content:normalized.content,
      updatedAt:Date.now(),
    };
    assertNamePackSyncBytes(created);
    await db.settings.put({key:NAME_PACKS_KEY,value:{version:1,packs:[...store.packs,created]}});
    return created;
  });
}

/** Save updated content for an existing Name pack without affecting any book or Album. */
export async function saveNamePackContent(id:string,text:string):Promise<{pack:NamePack;count:number}>{
  const normalized=normalizeNamePackContent(text);
  const saved=await db.transaction('rw',db.settings,async()=>{
    const row=await db.settings.get(NAME_PACKS_KEY);
    const store=row?validateNamePackStore(row.value):{version:1 as const,packs:[]};
    const index=store.packs.findIndex(pack=>pack.id===id);
    if(index<0)throw new Error('Tập Name không còn tồn tại.');
    const updated:NamePack={
      ...store.packs[index],
      content:normalized.content,
      updatedAt:Date.now(),
    };
    assertNamePackSyncBytes(updated);
    const nextPacks=store.packs.map((pack,idx)=>idx===index?updated:pack);
    await db.settings.put({key:NAME_PACKS_KEY,value:{version:1,packs:nextPacks}});
    return {pack:updated,count:normalized.count};
  });
  if(isStv17NamePack(saved.pack)){
    notifyStv17PackChanged(saved.pack,'replace');
  }
  return saved;
}

/** Ensure the default STV17 Name pack exists in db.settings and return it. */
export async function ensureStv17NamePack():Promise<NamePack>{
  return db.transaction('rw',db.settings,async()=>{
    const row=await db.settings.get(NAME_PACKS_KEY);
    const store=row?validateNamePackStore(row.value):{version:1 as const,packs:[]};
    const existing=findStv17NamePack(store.packs);
    if(existing)return existing;
    if(store.packs.length>=NAME_PACK_MAX_COUNT)throw new Error(`Tối đa ${NAME_PACK_MAX_COUNT} Tập Name.`);
    const created:NamePack={
      id:STV17_NAME_PACK_ID,
      title:STV17_NAME_PACK_TITLE,
      content:'',
      updatedAt:Date.now(),
    };
    await db.settings.put({key:NAME_PACKS_KEY,value:{version:1,packs:[...store.packs,created]}});
    return created;
  });
}

/** Upsert Name entries into a Name pack and notify STV17 bridge when editing the STV17 pack. */
export async function upsertNamePackEntries(
  id:string,
  incoming:readonly {key:string;value:string}[],
  options:{overwrite?:boolean}={},
):Promise<{pack:NamePack;added:number;updated:number}>{
  const overwrite=options.overwrite!==false;
  const cleanIncoming:{key:string;value:string}[]=[];
  for(const item of incoming){
    const key=canonicalNameKey(item.key);
    const value=item.value.trim();
    if(!key||!value||key.length>256||value.length>4096||/[\r\n=]/.test(key)||/[\r\n]/.test(value)){
      throw new Error('Tên hoặc nghĩa không hợp lệ (tối đa 256 / 4.096 ký tự trên một dòng).');
    }
    cleanIncoming.push({key,value});
  }
  const result=await db.transaction('rw',db.settings,async()=>{
    const row=await db.settings.get(NAME_PACKS_KEY);
    const store=row?validateNamePackStore(row.value):{version:1 as const,packs:[]};
    let index=store.packs.findIndex(pack=>pack.id===id);
    if(index<0&&id===STV17_NAME_PACK_ID){
      index=store.packs.findIndex(pack=>isStv17NamePack(pack));
    }
    const targetPack=index>=0?store.packs[index]:id===STV17_NAME_PACK_ID?{
      id:STV17_NAME_PACK_ID,
      title:STV17_NAME_PACK_TITLE,
      content:'',
      updatedAt:Date.now(),
    }:undefined;
    if(!targetPack)throw new Error('Tập Name không còn tồn tại.');
    const map=new Map<string,string>();
    for(const entry of parsePackEntries(targetPack.content)){
      map.set(canonicalNameKey(entry.key),entry.value);
    }
    let added=0;
    let updated=0;
    for(const item of cleanIncoming){
      const existed=map.has(item.key);
      if(!existed){
        map.set(item.key,item.value);
        added++;
      }else if(overwrite&&map.get(item.key)!==item.value){
        map.set(item.key,item.value);
        updated++;
      }
    }
    const rows=[...map].map(([key,value])=>({key,value}));
    const nextContent=rows.length?formatNameList(rows):'';
    if(nextContent.length>NAME_PACK_MAX_CHARS)throw new Error('Tập Name tối đa 2 MB.');
    const nextPack:NamePack={...targetPack,content:nextContent,updatedAt:Date.now()};
    assertNamePackSyncBytes(nextPack);
    const nextPacks=index>=0
      ?store.packs.map((pack,idx)=>idx===index?nextPack:pack)
      :[...store.packs,nextPack];
    await db.settings.put({key:NAME_PACKS_KEY,value:{version:1,packs:nextPacks}});
    return {pack:nextPack,added,updated};
  });
  if(isStv17NamePack(result.pack)){
    notifyStv17PackChanged(result.pack,overwrite?'upsert':'replace',cleanIncoming);
  }
  return result;
}

/** Delete a Name entry from a Name pack and notify STV17 bridge when editing the STV17 pack. */
export async function deleteNamePackEntry(id:string,key:string):Promise<NamePack>{
  const cleanKey=canonicalNameKey(key);
  if(!cleanKey)throw new Error('Khóa Name không hợp lệ.');
  const updatedPack=await db.transaction('rw',db.settings,async()=>{
    const row=await db.settings.get(NAME_PACKS_KEY);
    const store=row?validateNamePackStore(row.value):{version:1 as const,packs:[]};
    const index=store.packs.findIndex(pack=>pack.id===id);
    if(index<0)throw new Error('Tập Name không còn tồn tại.');
    const current=store.packs[index];
    const remaining=parsePackEntries(current.content).filter(entry=>canonicalNameKey(entry.key)!==cleanKey);
    const nextPack:NamePack={
      ...current,
      content:remaining.length?formatNameList(remaining):'',
      updatedAt:Date.now(),
    };
    const nextPacks=store.packs.map((pack,idx)=>idx===index?nextPack:pack);
    await db.settings.put({key:NAME_PACKS_KEY,value:{version:1,packs:nextPacks}});
    return nextPack;
  });
  if(isStv17NamePack(updatedPack)){
    notifyStv17PackChanged(updatedPack,'replace');
  }
  return updatedPack;
}

/** Parse valid, deduplicated Name entries from a pack's text content. */
export function parsePackEntries(content:string):{key:string;value:string}[]{
  const entries=new Map<string,string>();
  for(const line of content.split(/\r?\n/)){
    const entry=parseNameEntry(line);
    if(entry)entries.set(entry[0],entry[1]);
  }
  return [...entries].map(([key,value])=>({key,value}));
}

/** Merge incoming Name entries into a draft without overwriting existing draft or saved keys. */
export function mergeEntriesIntoNameDraft(
  draft:string,
  incoming:readonly {key:string;value:string}[],
  existingSaved:readonly {key:string;value:string}[]=[],
  maxLength=NAME_PACK_MAX_CHARS,
):{draft:string;added:number;skipped:number}{
  const knownKeys=new Set<string>();
  for(const line of draft.split(/\r?\n/)){
    const entry=parseNameEntry(line);
    if(entry)knownKeys.add(canonicalNameKey(entry[0]));
  }
  for(const row of existingSaved){
    const key=canonicalNameKey(row.key);
    if(key)knownKeys.add(key);
  }
  const additions:string[]=[];
  let added=0;
  let skipped=0;
  for(const item of incoming){
    const key=canonicalNameKey(item.key);
    const value=item.value.trim();
    if(!key||!value)continue;
    if(knownKeys.has(key)){
      skipped++;
      continue;
    }
    knownKeys.add(key);
    additions.push(formatNameEntry(key,value));
    added++;
  }
  if(!additions.length)return {draft,added:0,skipped};
  const appended=additions.join('\n');
  const nextDraft=draft?(draft.endsWith('\n')?draft+appended:draft+'\n'+appended):appended;
  if(nextDraft.length>maxLength){
    throw new Error(maxLength===NAME_PACK_MAX_CHARS?'Bản nháp sau nạp vượt 2 MB.':'Danh sách Name tạm đã đầy.');
  }
  return {draft:nextDraft,added,skipped};
}
