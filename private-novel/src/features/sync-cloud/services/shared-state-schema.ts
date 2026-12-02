import {BOOK_METADATA_MAX_CHARS} from '../../../shared/constants/book-metadata';
import {ttsVoiceIds} from '../../../shared/constants/capcut-voices';
import {validateSharedImage} from './shared-image-schema';
import {validateEpubLayout} from '../../import-export/services/epub-layout-schema';
import {validatePromptSettings} from '../../ai/prompt/prompt-schema';
import {AI_MODELS} from '../../ai/types/ai-models';
import {validateAppendValue} from '../../import-export/services/chapter-append-schema';
import {validateChapterState} from './chapter-state-schema';
import {parseAlbumNameKey} from '../../names-convert/services/album-name-schema';
import {formatNameList,parseNameEntry} from '../../names-convert/services/name-format';
import {validateAlbumAvatar,validateAlbumLinks} from '../../library/services/album-links';
import {validateTtsSpeechProfile} from '../../tts/services/tts-speech-profile-schema';

export const SHARED_STATE_MAX_ROW_BYTES=900*1024;
export const SHARED_STATE_MAX_BYTES=64*1024*1024;
export const SHARED_STATE_MAX_ROWS=60000;
export const aiToolSettingKeys=['name-discovery-prompt','convert-polish-prompt','convert-polish-options','word-lookup-settings'] as const;
export type AiToolSettingKey=typeof aiToolSettingKeys[number];
const aiQualityOrder=['gemini-3.8-flash','gemini-3.7-flash','gemini-3.5-flash','gemini-2.5-flash','qwen/qwen3.8-27b','gemini-3.5-flash-lite','gemma-4-26b-a4b-it','gemini-3-flash-preview'] as const;
const aiAllowedModels=new Set<string>(AI_MODELS.map(({id})=>id));
const aiDefaultFallbackOrder=[...aiQualityOrder,...AI_MODELS.map(({id})=>id).filter(id=>!(aiQualityOrder as readonly string[]).includes(id))];
export const sharedKinds=['name','album-name','convert-name','convert-name-ai-keys','common-name','name-pack','local-vietphrase','stv17-excludes','book','book-source','ai-settings','ai-fallback','ai-tool-settings','reader','reader-options','tts-speech','progress','tts-cursor','albums','chapter','dictionary','chapter-append-packet','chapter-append','chapter-state'] as const;
export type SharedKind=typeof sharedKinds[number];
export interface SharedRecord {kind:SharedKind;bookId?:string;key:string;value:unknown}
const utf8Encoder=new TextEncoder();
const sharedKindSet=new Set<string>(sharedKinds);
const bookKindSet=new Set<SharedKind>(['name','book','book-source','progress','tts-cursor','chapter','chapter-append-packet','chapter-append','chapter-state']);
const keyedKindSet=new Set<SharedKind>(['name','album-name','convert-name','common-name','name-pack','ai-tool-settings','chapter','dictionary','chapter-append-packet','chapter-append']);
const nameKeyKindSet=new Set<SharedKind>(['name','convert-name','common-name']);
const nameValueKindSet=new Set<SharedKind>(['name','album-name','convert-name','common-name']);
const MAX_VALID_DESCRIPTOR_CACHE=60_000;
const validDescriptorCache=new Set<string>();
const MAX_RECORD_ID_CACHE=40_000;
const recordIdCache=new Map<string,string>();
function invalid():never{throw new Error('Dữ liệu đồng bộ không hợp lệ; bản trên máy được giữ.');}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))invalid();return value as Record<string,unknown>;}
function string(value:unknown,max:number,empty=false):string{if(typeof value!=='string'||value.length>max||!empty&&!value.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))invalid();return value;}
function number(value:unknown,min:number,max=Number.MAX_SAFE_INTEGER,integer=true):number{if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||integer&&!Number.isSafeInteger(value))invalid();return value;}
function enumValue(value:unknown,values:readonly string[]):string{if(typeof value!=='string'||!values.includes(value))invalid();return value;}
function hash(value:unknown):string{const result=string(value,64);if(!/^[a-f0-9]{64}$/.test(result))invalid();return result;}
function nameValue(value:unknown,allowEmpty:boolean):string{const result=string(value,4096,allowEmpty&&value==='');if(/[\r\n]/.test(result))invalid();return result;}
function album(value:unknown):string|undefined{if(value===undefined)return;const result=string(value,120);if(/[\r\n]/.test(result))invalid();return result;}
export function validateSharedRecord(value:unknown):SharedRecord{return validateRecord(value,false);}
/** Replica base descriptors carry no payload; this is not a publishable tombstone. */
export function validateSharedDescriptor(value:Pick<SharedRecord,'kind'|'bookId'|'key'>){
 if(value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.kind==='string'&&typeof value.key==='string'&&(value.bookId===undefined||typeof value.bookId==='string')){
  const cacheKey=`${value.kind}\0${value.bookId??''}\0${value.key}`;
  if(validDescriptorCache.has(cacheKey))return {kind:value.kind as SharedKind,...(value.bookId?{bookId:value.bookId}:{}),key:value.key};
  const {kind,bookId,key}=validateRecord({...value,value:null},true);
  if(validDescriptorCache.size>=MAX_VALID_DESCRIPTOR_CACHE)validDescriptorCache.clear();
  validDescriptorCache.add(cacheKey);
  return {kind,...(bookId?{bookId}:{}),key};
 }
 const {kind,bookId,key}=validateRecord({...value,value:null},true);
 return {kind,...(bookId?{bookId}:{}),key};
}
function validateRecord(value:unknown,descriptorOnly:boolean):SharedRecord{
 const input=object(value);
 if(typeof input.kind!=='string'||!sharedKindSet.has(input.kind))invalid();
 const kind=input.kind as SharedKind;
 const bookId=input.bookId===undefined?undefined:string(input.bookId,200),key=string(input.key,kind==='album-name'?800:300,true);
 if(bookKindSet.has(kind)&&!bookId||!bookKindSet.has(kind)&&kind!=='ai-settings'&&bookId)invalid();
 if(!keyedKindSet.has(kind)&&key!=='')invalid();
 if(kind==='album-name')parseAlbumNameKey(key);
 if(nameKeyKindSet.has(kind)&&(!key.trim()||key.length>256||/[\r\n=]/.test(key)))invalid();
 if(kind==='name-pack'&&(!key.trim()||key.length>200||/[\r\n]/.test(key)))invalid();
 if(kind==='ai-tool-settings')enumValue(key,aiToolSettingKeys);
 if(kind==='chapter'&&!key.trim())invalid();
 if(kind==='dictionary')enumValue(key,['vp','names','names2','hanviet','rules','chapter','number','pronouns','blacklist','english']);
 const record:SharedRecord={kind,...(bookId?{bookId}:{}),key,value:null};
 if(kind==='convert-name'&&key!==key.trim())invalid();
 if(input.value===null){if(!descriptorOnly&&(kind==='chapter-append'||kind==='chapter-append-packet'||kind==='chapter-state'))invalid();return record;}
 if(kind==='convert-name'&&(typeof input.value!=='string'||input.value.length>2048||input.value!==input.value.trim()))invalid();
 if(kind==='chapter-state')record.value=validateChapterState(input.value);
 else if(kind==='chapter-append'||kind==='chapter-append-packet')record.value=validateAppendValue(kind,bookId!,key,input.value);
 else if(nameValueKindSet.has(kind))record.value=nameValue(input.value,kind!=='common-name');
 else if(kind==='name-pack'){
  const v=object(input.value),id=string(v.id,200),title=string(v.title,120).trim();
  if(id!==key||/[\r\n]/.test(id)||!title||title!==v.title||/[\r\n]/.test(title)||typeof v.content!=='string'||v.content.length>2*1048576||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v.content))invalid();
  const entries=new Map<string,string>();
  if(v.content){
   for(const line of v.content.split(/\r?\n/)){
    const entry=parseNameEntry(line);
    if(!entry||entry[0].length>256||entry[1].length>4096||/[\r\n=]/.test(entry[0])||/[\r\n]/.test(entry[1]))invalid();
    entries.set(entry[0],entry[1]);
   }
  }
  const normalized=entries.size?formatNameList([...entries].map(([k,val])=>({key:k,value:val}))):'';
  if(v.content!==normalized)invalid();
  record.value={id,title,content:normalized,updatedAt:number(v.updatedAt,0)};
 }else if(kind==='local-vietphrase'){
  const v=object(input.value);if(!Array.isArray(v.entries)||!v.entries.length||v.entries.length>4096)invalid();
  const keys=new Set<string>(),entries:{key:string;value:string}[]=[];let size=-1;
  for(const item of v.entries){
   const row=object(item),k=string(row.key,256),val=string(row.value,2048);
   if(val!==val.trim()||!/^\p{Script=Han}+$/u.test(k)||/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(val)||/^\[i\]/i.test(val)||!/[^\s/;]/u.test(val)||keys.has(k))invalid();
   keys.add(k);size+=k.length+val.length+2;if(size>64000)invalid();entries.push({key:k,value:val});
  }
  record.value={entries};
 }else if(kind==='convert-name-ai-keys'){
  if(!Array.isArray(input.value)||input.value.length>4096)invalid();
  const keys=new Set<string>(),result:string[]=[];
  for(const item of input.value){
   const k=string(item,256);if(k!==k.trim()||/[\r\n=]/.test(k)||keys.has(k))invalid();
   keys.add(k);result.push(k);
  }
  record.value=result;
 }else if(kind==='ai-fallback'){
  const v=object(input.value);
  if(!Array.isArray(v.order)||!Array.isArray(v.enabled)||!v.order.length||!v.enabled.length||new Set(v.order).size!==v.order.length||new Set(v.enabled).size!==v.enabled.length)invalid();
  if(v.order.some(id=>typeof id!=='string'||!aiAllowedModels.has(id))||v.enabled.some(id=>typeof id!=='string'||!aiAllowedModels.has(id)))invalid();
  const order=[...new Set([...(v.order as string[]),...aiDefaultFallbackOrder])];
  const enabled=order.filter(id=>(v.enabled as string[]).includes(id));
  if(!enabled.length||enabled.length!==v.enabled.length)invalid();
  record.value={order,enabled};
 }else if(kind==='ai-tool-settings'){
  if(key==='name-discovery-prompt')record.value=string(input.value,8000);
  else if(key==='convert-polish-prompt')record.value=string(input.value,16000);
  else if(key==='word-lookup-settings'){
   const v=object(input.value);
   if(typeof v.includeContext!=='boolean')invalid();
   record.value={target:enumValue(v.target,['google-ai','gemini-web']),googleTemplate:string(v.googleTemplate,8000),geminiTemplate:string(v.geminiTemplate,8000),includeContext:v.includeContext};
  }else{const v=object(input.value);if(typeof v.splitParts!=='boolean')invalid();record.value={splitParts:v.splitParts};}
 }else if(kind==='stv17-excludes'){
  const v=object(input.value);if(!Array.isArray(v.domains)||v.domains.length>2000)invalid();
  const seen=new Set<string>(),domains:string[]=[];
  for(const item of v.domains){
   const d=string(item,256);
   if(d!==d.trim().toLowerCase()||/^www\./.test(d)||/[\s\\/?#:]/.test(d)||seen.has(d))invalid();
   seen.add(d);domains.push(d);
  }
  record.value={domains,updatedAt:number(v.updatedAt,0)};
 }else if(kind==='book-source'){
  const v=object(input.value),rawUrl=string(v.url,1000);
  if(rawUrl!==rawUrl.trim())invalid();
  let parsed:URL;try{parsed=new URL(rawUrl);}catch{invalid();}
  if((parsed.protocol!=='http:'&&parsed.protocol!=='https:')||parsed.username||parsed.password)invalid();
  record.value={
   url:rawUrl,
   updatedAt:number(v.updatedAt,0),
   ...(v.lastCheckedAt===undefined?{}:{lastCheckedAt:number(v.lastCheckedAt,0)}),
   ...(v.lastRemoteCount===undefined?{}:{lastRemoteCount:number(v.lastRemoteCount,0)}),
  };
 }else if(kind==='book'){const v=object(input.value);record.value={title:string(v.title,BOOK_METADATA_MAX_CHARS),author:string(v.author,BOOK_METADATA_MAX_CHARS,true),...(v.displayTitle===undefined?{}:{displayTitle:string(v.displayTitle,BOOK_METADATA_MAX_CHARS)}),...(v.cover===undefined?{}:{cover:validateSharedImage(v.cover)}),...(v.album===undefined?{}:{album:album(v.album)})};}
 else if(kind==='ai-settings'){
  const v=object(input.value),settings=validatePromptSettings(v);
  record.value={...settings,...(v.chosenProfileId===undefined?{}:{chosenProfileId:string(v.chosenProfileId,300),chosenProfileSettings:validatePromptSettings(v.chosenProfileSettings)})};
 }else if(kind==='reader'){
  const v=object(input.value);record.value={...(v.libraryBackground===undefined?{}:{libraryBackground:v.libraryBackground===null?null:validateSharedImage(v.libraryBackground)}),theme:enumValue(v.theme,['light','sepia','dark','gray']),font:enumValue(v.font,['serif','sans','arial','tahoma','times','palatino','literata','lora']),fontSize:number(v.fontSize,8,100),lineHeight:number(v.lineHeight,0.5,5,false),width:number(v.width,200,3000),voiceId:enumValue(v.voiceId,ttsVoiceIds),ttsRate:number(v.ttsRate,0.5,5,false),ttsPitch:number(v.ttsPitch,0.5,2,false),ttsFlex:number(v.ttsFlex,0,1,false),...(v.ttsVolumeBoost===undefined?{}:{ttsVolumeBoost:number(v.ttsVolumeBoost,1,3,false)}),highlightColor:string(v.highlightColor??'',100,true),background:string(v.background??'',100,true),textColor:string(v.textColor??'',100,true),align:enumValue(v.align??'left',['left','center','right','justify']),textShadow:v.textShadow===true,...(v.defaultMode===undefined?{}:{defaultMode:enumValue(v.defaultMode,['raw','convert'])})};
 }else if(kind==='reader-options'){
  const v=object(input.value);if(typeof v.preloadAi!=='boolean'||typeof v.autoNext!=='boolean')invalid();
  let aiBufferTier:Record<string,unknown>|undefined;
  if(v.aiBufferTier!==undefined){
   const t=object(v.aiBufferTier);
   if(typeof t.enabled!=='boolean'||typeof t.high!=='string'||!aiAllowedModels.has(t.high)||typeof t.mid!=='string'||!aiAllowedModels.has(t.mid)||typeof t.fast!=='string'||!aiAllowedModels.has(t.fast))invalid();
   aiBufferTier={enabled:t.enabled,high:t.high,mid:t.mid,fast:t.fast};
  }
  record.value={preloadAi:v.preloadAi,autoNext:v.autoNext,...(v.preloadAiCount===undefined?{}:{preloadAiCount:number(v.preloadAiCount,1,3)}),...(aiBufferTier?{aiBufferTier}:{})};
 }else if(kind==='tts-speech'){
  record.value=validateTtsSpeechProfile(input.value);
 }else if(kind==='progress'){
  const v=object(input.value);if(v.reading!==undefined&&v.reading!==true||v.mode!==undefined&&(v.mode!=='ai'||v.offset!==0||(!v.reading&&v.paragraph!==0)))invalid();record.value={bookId,chapterId:string(v.chapterId,200),paragraph:number(v.paragraph,0,v.mode==='ai'?512000:Number.MAX_SAFE_INTEGER),offset:number(v.offset,0),revision:number(v.revision,1),updatedAt:number(v.updatedAt,0),...(v.mode==='ai'?{mode:'ai'}:{}),...(v.reading===true?{reading:true}:{})};
 }else if(kind==='tts-cursor'){
  const v=object(input.value);if(v.version!==1)invalid();record.value={version:1,bookId,chapterId:string(v.chapterId,200),mode:enumValue(v.mode,['raw','convert','ai']),revision:number(v.revision,1),sourceHash:hash(v.sourceHash),semanticHash:hash(v.semanticHash),renderedHash:hash(v.renderedHash),voiceId:enumValue(v.voiceId,ttsVoiceIds),rate:number(v.rate,0.5,5,false),offset:number(v.offset,0),audioTime:number(v.audioTime,0,86400,false),...(v.grouping===undefined?{}:{grouping:enumValue(v.grouping,['natural','sentence'])}),updatedAt:number(v.updatedAt,0)};
 }else if(kind==='albums'){
  const v=object(input.value);if(v.version!==1||!Array.isArray(v.albums)||v.albums.length>1000)invalid();
  const albums=v.albums.map(a=>{
   const row=object(a),links=row.links===undefined?undefined:validateAlbumLinks(row.links);
   const avatar=row.avatar===undefined?undefined:validateAlbumAvatar(row.avatar,links??[]);
   return {id:string(row.id,200),name:album(string(row.name,120))!,updatedAt:number(row.updatedAt,0),...(links?{links}:{}),...(avatar?{avatar}:{})};
  });
  if(new Set(albums.map(a=>a.id)).size!==albums.length||new Set(albums.map(a=>a.name)).size!==albums.length)invalid();record.value={version:1,albums};
 }else if(kind==='chapter'){
  const v=object(input.value);if(!key.trim()||!Array.isArray(v.chapters)||!v.chapters.length||v.chapters.length>128)invalid();
  const chapters=v.chapters.map(c=>{const row=object(c),epub=row.epub===undefined?undefined:validateEpubLayout(row.epub);if(epub&&row.text!==epub.nodes.join('\n'))invalid();return {id:string(row.id,200),bookId,order:number(row.order,0,Number.MAX_SAFE_INTEGER,false),title:string(row.title,1000,true),text:string(row.text,128000,true),revision:number(row.revision,1),sourceId:'',...(row.displayTitle===undefined?{}:{displayTitle:string(row.displayTitle,1000)}),...(epub?{epub}:{})};});
  const sourceRevision=number(v.sourceRevision,1);
  if(chapters[0].id!==key||chapters[0].revision<=sourceRevision||new Set(chapters.map(c=>c.id)).size!==chapters.length||chapters.reduce((s,c)=>s+c.text.length,0)>524288)invalid();record.value={baseSha256:hash(v.baseSha256),sourceHash:hash(v.sourceHash),sourceRevision,...(v.editRevision===undefined?{}:{editRevision:number(v.editRevision,1)}),...(v.legacy===true?{legacy:true}:{}),chapters};
 }else if(kind==='dictionary'){
  enumValue(key,['vp','names','names2','hanviet','rules','chapter','number','pronouns','blacklist','english']);const v=object(input.value);
  const bytes=number(v.bytes,1,80*1024*1024),parts=number(v.parts,1,80);if(parts!==Math.ceil(bytes/1048576))invalid();record.value={name:string(v.name,300),sha256:hash(v.sha256),bytes,parts};
 }
 if(utf8Encoder.encode(JSON.stringify(record)).length>SHARED_STATE_MAX_ROW_BYTES)invalid();return record;
}
export async function sharedRecordId(record:Pick<SharedRecord,'kind'|'bookId'|'key'>):Promise<string>{
 const tuple=JSON.stringify([record.kind,record.bookId??'',record.key]);
 const cached=recordIdCache.get(tuple);
 if(cached!==undefined)return cached;
 const bytes=utf8Encoder.encode(tuple);
 const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 if(recordIdCache.size>=MAX_RECORD_ID_CACHE){
  const oldest=recordIdCache.keys().next().value;
  if(oldest!==undefined)recordIdCache.delete(oldest);
 }
 recordIdCache.set(tuple,id);
 return id;
}
