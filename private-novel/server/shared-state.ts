import type {D1Database} from '@cloudflare/workers-types';
import {validateSharedRecord,sharedRecordId,SHARED_STATE_MAX_ROW_BYTES,SHARED_STATE_MAX_BYTES,SHARED_STATE_MAX_ROWS,type SharedRecord} from '../src/features/sync-cloud/services/shared-state-schema';
interface Row {id:string;scope:string;kind:string;entity_key:string;record:string;revision:number;deleted:number;bytes:number}
const answer=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const view=(row:Row)=>({id:row.id,revision:row.revision,record:validateSharedRecord(JSON.parse(row.record))});
const utf8Encoder=new TextEncoder();
const BATCH_MAX_ITEMS=25;
const BATCHABLE_KINDS=new Set<SharedRecord['kind']>(['name','album-name','convert-name','common-name','name-pack','ai-tool-settings','book-source']);
async function body(request:Request,maxBytes=SHARED_STATE_MAX_ROW_BYTES+4096){const reader=request.body?.getReader();if(!reader)throw Error('body');let text='',size=0;const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false});try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>maxBytes)throw Error('size');text+=decoder.decode(part.value,{stream:true});}text+=decoder.decode();return JSON.parse(text);}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}}
export async function handleSharedState(request:Request,env:{DB?:D1Database}):Promise<Response>{
 if(!env.DB)return answer({error:'state_sync_unavailable'},503);const db=env.DB;
 try{
  if(request.method==='GET'){
   const params=new URL(request.url).searchParams,scope=params.get('book')??'',after=Number(params.get('after')??0);
   const schemaVersion=Number(params.get('sv')??1);
   const includeTtsSpeech=Number.isSafeInteger(schemaVersion)&&schemaVersion>=2;
   if(scope.length>200||/[\u0000-\u001f]/.test(scope)||!Number.isSafeInteger(after)||after<0)return answer({error:'invalid_cursor'},400);
   const hasHead=params.has('head'),hasChanges=params.has('changes'),hasScopes=params.has('scopes');
   if(hasHead||hasChanges||hasScopes){
    const modeCount=Number(hasHead)+Number(hasChanges)+Number(hasScopes);
    if(scope||modeCount>1||hasHead&&params.get('head')!=='1'||hasChanges&&params.get('changes')!=='1'||hasScopes&&params.get('scopes')!=='1')return answer({error:'invalid_discovery'},400);
    if(hasHead){
     const head=await db.prepare('SELECT revision FROM shared_state_meta WHERE id=1').first<{revision:number}>();
     if(!head)throw Error('state metadata unavailable');
     return answer({changesV1:true,scopesV1:true,batchV1:true,revision:head.revision});
    }
    const until=Number(params.get('until'));
    if(!params.has('until')||!Number.isSafeInteger(until)||until<after)return answer({error:'invalid_cursor'},400);
    if(hasScopes){
     const batch=await db.batch([db.prepare('SELECT revision FROM shared_state_meta WHERE id=1'),db.prepare('SELECT scope, MAX(revision) AS revision FROM shared_state WHERE revision>? AND revision<=? GROUP BY scope ORDER BY revision LIMIT 500').bind(after,until)]);
     const revision=(batch[0].results[0] as {revision:number}).revision;
     if(until>revision)return answer({error:'invalid_cursor'},400);
     const scopes=batch[1].results as {scope:string;revision:number}[],more=scopes.length===500;
     return answer({scopesV1:true,revision:until,scopes,more,cursor:more?scopes[scopes.length-1].revision:until});
    }
    const batch=await db.batch([db.prepare('SELECT revision FROM shared_state_meta WHERE id=1'),db.prepare('SELECT scope,revision FROM shared_state WHERE revision>? AND revision<=? ORDER BY revision LIMIT 100').bind(after,until)]);
    const revision=(batch[0].results[0] as {revision:number}).revision;
    if(until>revision)return answer({error:'invalid_cursor'},400);
    const changes=batch[1].results as {scope:string;revision:number}[],more=changes.length===100;
    return answer({changesV1:true,revision:until,changes,more,cursor:more?changes[changes.length-1].revision:until});
   }
   if(scope&&await db.prepare('SELECT id FROM cloud_book_deletions WHERE id=?').bind(scope).first())return answer({error:'book_deleted'},410);
   const kindFilter=includeTtsSpeech?'':" AND kind<>'tts-speech'";
   const batch=await db.batch([db.prepare('SELECT revision FROM shared_state_meta WHERE id=1'),db.prepare(`SELECT id,revision,bytes FROM shared_state WHERE scope=? AND revision>?${kindFilter} ORDER BY revision LIMIT 99`).bind(scope,after)]);
   const revision=(batch[0].results[0] as {revision:number}).revision,metadata=batch[1].results as Pick<Row,'id'|'revision'|'bytes'>[];
   let size=0;const chosen:typeof metadata=[];for(const item of metadata){if(chosen.length&&size+item.bytes>1048576)break;chosen.push(item);size+=item.bytes;}
   // Read only the bounded page. A row updated between metadata and this read is
   // delivered on the next delta page instead of advancing past a newer change.
   const rows=chosen.length?(await db.prepare(`SELECT * FROM shared_state WHERE id IN (${chosen.map(()=>'?').join(',')}) AND revision<=? ORDER BY revision`).bind(...chosen.map(r=>r.id),revision).all<Row>()).results:[];
   const more=chosen.length<metadata.length||metadata.length===99;
   return answer({cursor:more?(chosen.at(-1)?.revision??after):revision,more,rows:rows.map(view)});
  }
  if(request.method==='POST'){
   if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')??''))return answer({error:'invalid_content_type'},415);
   let items:{id:string;baseRevision:number;record:SharedRecord;scope:string;json:string;size:number}[];
   try{
    const raw=await body(request,SHARED_STATE_MAX_ROW_BYTES+65536) as {batch?:unknown};
    if(!raw||!Array.isArray(raw.batch)||!raw.batch.length||raw.batch.length>BATCH_MAX_ITEMS)throw Error('input');
    const seen=new Set<string>();
    items=[];
    for(const entry of raw.batch){
     const item=entry as {id:string;baseRevision:number;record:SharedRecord};
     if(!item||typeof item.id!=='string'||!/^[a-f0-9]{64}$/.test(item.id)||seen.has(item.id)||!Number.isSafeInteger(item.baseRevision)||item.baseRevision<0)throw Error('input');
     const record=validateSharedRecord(item.record);
     if(!BATCHABLE_KINDS.has(record.kind)||await sharedRecordId(record)!==item.id)throw Error('id');
     seen.add(item.id);
     const json=JSON.stringify(record),size=utf8Encoder.encode(json).length;
     items.push({id:item.id,baseRevision:item.baseRevision,record,scope:record.bookId??'',json,size});
    }
   }catch{return answer({error:'invalid_state'},400);}
   const scopes=[...new Set(items.map(item=>item.scope).filter(Boolean))];
   const deletedScopes=new Set<string>(),readyScopes=new Set<string>();
   if(scopes.length){
    const placeholders=scopes.map(()=>'?').join(',');
    const preflight=await db.batch([
     db.prepare(`SELECT id FROM cloud_book_deletions WHERE id IN (${placeholders})`).bind(...scopes),
     db.prepare(`SELECT id FROM cloud_books WHERE id IN (${placeholders}) AND state='ready'`).bind(...scopes),
    ]);
    for(const row of preflight[0].results as {id:string}[])deletedScopes.add(row.id);
    for(const row of preflight[1].results as {id:string}[])readyScopes.add(row.id);
   }
   const results:{id:string;status:number;row?:ReturnType<typeof view>}[]=new Array(items.length);
   const eligible:{index:number;item:typeof items[number]}[]=[];
   for(let i=0;i<items.length;i++){
    const item=items[i];
    if(item.scope){
     if(deletedScopes.has(item.scope)){results[i]={id:item.id,status:410};continue;}
     if(!readyScopes.has(item.scope)){results[i]={id:item.id,status:425};continue;}
    }
    eligible.push({index:i,item});
   }
   if(eligible.length){
    const quota='(SELECT used_bytes FROM shared_state_meta WHERE id=1)-COALESCE((SELECT bytes FROM shared_state WHERE id=?),0)+?<=?';
    const alive="(?='' OR EXISTS(SELECT 1 FROM cloud_books WHERE id=? AND state='ready') AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=?))";
    const statements=[];
    for(const {item} of eligible){
     statements.push(db.prepare('UPDATE shared_state_meta SET revision=revision+1 WHERE id=1'));
     statements.push(item.baseRevision===0?
      db.prepare(`INSERT INTO shared_state(id,scope,kind,entity_key,record,revision,deleted,bytes) SELECT ?,?,?,?,?,(SELECT revision FROM shared_state_meta WHERE id=1),?,? WHERE NOT EXISTS(SELECT 1 FROM shared_state WHERE id=?) AND (SELECT row_count FROM shared_state_meta WHERE id=1)<? AND ${quota} AND ${alive} RETURNING *`).bind(item.id,item.scope,item.record.kind,item.record.key,item.json,item.record.value===null?1:0,item.size,item.id,SHARED_STATE_MAX_ROWS,item.id,item.size,SHARED_STATE_MAX_BYTES,item.scope,item.scope,item.scope):
      db.prepare(`UPDATE shared_state SET record=?,revision=(SELECT revision FROM shared_state_meta WHERE id=1),deleted=?,bytes=? WHERE id=? AND revision=? AND ${quota} AND ${alive} RETURNING *`).bind(item.json,item.record.value===null?1:0,item.size,item.id,item.baseRevision,item.id,item.size,SHARED_STATE_MAX_BYTES,item.scope,item.scope,item.scope));
     statements.push(db.prepare('SELECT * FROM shared_state WHERE id=?').bind(item.id));
    }
    const batchResults=await db.batch(statements);
    const failedScopes=new Set<string>();
    for(let k=0;k<eligible.length;k++){
     const {index,item}=eligible[k],writeResult=batchResults[k*3+1],readResult=batchResults[k*3+2];
     if(writeResult.results.length){
      results[index]={id:item.id,status:200,row:view(writeResult.results[0] as Row)};
     }else{
      const current=readResult.results[0] as Row|undefined;
      if(item.scope)failedScopes.add(item.scope);
      results[index]=current&&current.revision!==item.baseRevision?{id:item.id,status:409,row:view(current)}:{id:item.id,status:413};
     }
    }
    if(failedScopes.size){
     const scopeList=[...failedScopes];
     const deletedCheck=(await db.prepare(`SELECT id FROM cloud_book_deletions WHERE id IN (${scopeList.map(()=>'?').join(',')})`).bind(...scopeList).all<{id:string}>()).results;
     const lateDeleted=new Set(deletedCheck.map(r=>r.id));
     if(lateDeleted.size){
      for(let k=0;k<eligible.length;k++){
       const {index,item}=eligible[k];
       if(results[index].status!==200&&item.scope&&lateDeleted.has(item.scope))results[index]={id:item.id,status:410};
      }
     }
    }
   }
   return answer({batchV1:true,results});
  }
  if(request.method!=='PUT')return answer({error:'method_not_allowed'},405);
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')??''))return answer({error:'invalid_content_type'},415);
  let data:{id:string;baseRevision:number;record:SharedRecord};try{data=await body(request);if(!data||typeof data.id!=='string'||!/^[a-f0-9]{64}$/.test(data.id)||!Number.isSafeInteger(data.baseRevision)||data.baseRevision<0)throw Error('input');data.record=validateSharedRecord(data.record);if(await sharedRecordId(data.record)!==data.id)throw Error('id');}catch{return answer({error:'invalid_state'},400);}
  if(data.record.kind==='chapter'&&data.record.value===null)return answer({error:'chapter_tombstone_not_supported'},400);
  const scope=data.record.bookId??'';
  if(scope){if(await db.prepare('SELECT id FROM cloud_book_deletions WHERE id=?').bind(scope).first())return answer({error:'book_deleted'},410);if(!await db.prepare("SELECT id FROM cloud_books WHERE id=? AND state='ready'").bind(scope).first())return answer({error:'book_not_ready'},425);}
  if(['chapter','chapter-append','chapter-state'].includes(data.record.kind)&&data.record.value!==null){const original=await db.prepare('SELECT sha256 FROM cloud_books WHERE id=?').bind(scope).first<{sha256:string}>();if(original?.sha256!==(data.record.value as {baseSha256:string}).baseSha256)return answer({error:'source_base_mismatch'},409);}
  const json=JSON.stringify(data.record),size=new TextEncoder().encode(json).length;
  const immutableAppend=['chapter-append','chapter-append-packet'].includes(data.record.kind);
  if(immutableAppend){const previous=await db.prepare('SELECT * FROM shared_state WHERE id=?').bind(data.id).first<Row>();if(previous)return previous.record===json?answer({row:view(previous)}):answer({error:'state_conflict',row:view(previous)},409);}
  const quota='(SELECT used_bytes FROM shared_state_meta WHERE id=1)-COALESCE((SELECT bytes FROM shared_state WHERE id=?),0)+?<=?';
  const alive="(?='' OR EXISTS(SELECT 1 FROM cloud_books WHERE id=? AND state='ready') AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=?))";
  const value=data.record.value as any;
  let guard=['chapter','chapter-append','chapter-state'].includes(data.record.kind)&&value!==null?" AND EXISTS(SELECT 1 FROM cloud_books WHERE id=? AND sha256=? AND state='ready')" :data.record.kind==='dictionary'&&value!==null?" AND EXISTS(SELECT 1 FROM shared_state_blobs WHERE sha256=? AND bytes=? AND state='ready')":'';
  const guardArgs:unknown[]=['chapter','chapter-append','chapter-state'].includes(data.record.kind)&&value!==null?[scope,value.baseSha256]:data.record.kind==='dictionary'&&value!==null?[value.sha256,value.bytes]:[];
  const image=value!==null?(data.record.kind==='book'?value.cover:data.record.kind==='reader'?value.libraryBackground:undefined):undefined;if(image){guard+=" AND EXISTS(SELECT 1 FROM shared_state_blobs WHERE sha256=? AND bytes=? AND state='ready')";guardArgs.push(image.sha256,image.bytes);}
  if(data.record.kind==='albums'&&value?.albums.some((album:{avatar?:unknown})=>album.avatar)){
   guard+=" AND NOT EXISTS(SELECT 1 FROM json_each(?,'$.value.albums') AS album WHERE json_type(album.value,'$.avatar') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM shared_state_blobs WHERE sha256=json_extract(album.value,'$.avatar.image.sha256') AND bytes=json_extract(album.value,'$.avatar.image.bytes') AND state='ready'))";
   guardArgs.push(json);
  }
  const newer=data.record.kind==='chapter'&&value!==null?" AND COALESCE(json_extract(record,'$.value.editRevision'),json_extract(record,'$.value.chapters[0].revision'),0)<? AND json_extract(record,'$.value.sourceHash')=json_extract(?,'$.value.sourceHash') AND json_extract(record,'$.value.sourceRevision')=json_extract(?,'$.value.sourceRevision') AND NOT EXISTS(SELECT 1 FROM json_each(record,'$.value.chapters') old WHERE NOT EXISTS(SELECT 1 FROM json_each(?,'$.value.chapters') next WHERE json_extract(next.value,'$.id')=json_extract(old.value,'$.id') AND json_extract(next.value,'$.revision')>=json_extract(old.value,'$.revision') AND (json_extract(next.value,'$.revision')>json_extract(old.value,'$.revision') OR json_extract(next.value,'$.text')=json_extract(old.value,'$.text') AND json_extract(next.value,'$.title')=json_extract(old.value,'$.title') AND json_extract(next.value,'$.order')=json_extract(old.value,'$.order') AND COALESCE(json_extract(next.value,'$.epub'),'null')=COALESCE(json_extract(old.value,'$.epub'),'null'))))":'';
  const newerArgs=newer?[value.editRevision??value.chapters[0].revision,json,json,json]:[];
  const statement=data.baseRevision===0?
   db.prepare(`INSERT INTO shared_state(id,scope,kind,entity_key,record,revision,deleted,bytes) SELECT ?,?,?,?,?,(SELECT revision FROM shared_state_meta WHERE id=1),?,? WHERE NOT EXISTS(SELECT 1 FROM shared_state WHERE id=?) AND (SELECT row_count FROM shared_state_meta WHERE id=1)<? AND ${quota} AND ${alive}${guard} RETURNING *`).bind(data.id,scope,data.record.kind,data.record.key,json,data.record.value===null?1:0,size,data.id,SHARED_STATE_MAX_ROWS,data.id,size,SHARED_STATE_MAX_BYTES,scope,scope,scope,...guardArgs):
   db.prepare(`UPDATE shared_state SET record=?,revision=(SELECT revision FROM shared_state_meta WHERE id=1),deleted=?,bytes=? WHERE id=? AND revision=? AND ${quota} AND ${alive}${guard}${newer}${immutableAppend?' AND 0':''} RETURNING *`).bind(json,data.record.value===null?1:0,size,data.id,data.baseRevision,data.id,size,SHARED_STATE_MAX_BYTES,scope,scope,scope,...guardArgs,...newerArgs);
  const result=await db.batch([db.prepare('UPDATE shared_state_meta SET revision=revision+1 WHERE id=1'),statement,db.prepare('SELECT * FROM shared_state WHERE id=?').bind(data.id)]);
  if(result[1].results.length)return answer({row:view(result[1].results[0] as Row)});
  if(scope&&await db.prepare('SELECT id FROM cloud_book_deletions WHERE id=?').bind(scope).first())return answer({error:'book_deleted'},410);
  const current=result[2].results[0] as Row|undefined;
  return current&&current.revision!==data.baseRevision?answer({error:'state_conflict',row:view(current)},409):answer({error:'state_limit'},413);
 }catch{return answer({error:'state_sync_unavailable'},503);}
}

