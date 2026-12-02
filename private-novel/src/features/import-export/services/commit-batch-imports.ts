import Dexie from 'dexie';
import {db,commitImport} from '../../../core/db';

function throwIfAborted(signal?:AbortSignal){
  if(signal?.aborted)throw new Error('Đã hủy nhập.');
}

/** A later invalid preview rolls back earlier ready transitions in the same tx. */
export async function commitBatchImports(ids:string[],signal?:AbortSignal):Promise<void>{
  if(!ids.length||new Set(ids).size!==ids.length)throw new Error('Danh sách bản nhập không hợp lệ.');
  throwIfAborted(signal);
  await db.transaction('rw',[db.books,db.importJobs],async()=>{
    const transaction=Dexie.currentTransaction!;
    const abort=()=>transaction.abort();
    signal?.addEventListener('abort',abort,{once:true});
    transaction.on('complete',()=>signal?.removeEventListener('abort',abort));
    transaction.on('abort',()=>signal?.removeEventListener('abort',abort));
    for(const id of ids){throwIfAborted(signal);await commitImport(id);}
    throwIfAborted(signal);
  }).catch(error=>{throwIfAborted(signal);throw error;});
  // The committed transaction is the success boundary: a subsequent abort must
  // never turn saved books into a reported failure.
}
