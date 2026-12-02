import type {CloudLibraryEnv} from './cloud-library';

export async function budgetReclaimInstalled(env:CloudLibraryEnv):Promise<boolean>{
  return !!await env.DB.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cloud_storage_budget_reclaims'").first();
}

export async function recordBookBudgetReclaim(env:CloudLibraryEnv,bookId:string,bytes:number):Promise<void>{
  if(!Number.isSafeInteger(bytes)||bytes<1)return;
  if(!await budgetReclaimInstalled(env))return;
  await env.DB.prepare(
    `INSERT INTO cloud_storage_budget_reclaims(kind,book_id,source_id,bytes,recorded_at)
     VALUES('book',?,'',?,?)
     ON CONFLICT(kind,book_id,source_id) DO NOTHING`,
  ).bind(bookId,bytes,Date.now()).run();
}

export async function recordOriginalBudgetReclaim(env:CloudLibraryEnv,bookId:string,sourceId:string,bytes:number):Promise<void>{
  if(!Number.isSafeInteger(bytes)||bytes<1)return;
  if(!await budgetReclaimInstalled(env))return;
  await env.DB.prepare(
    `INSERT INTO cloud_storage_budget_reclaims(kind,book_id,source_id,bytes,recorded_at)
     VALUES('original',?,?,?,?)
     ON CONFLICT(kind,book_id,source_id) DO NOTHING`,
  ).bind(bookId,sourceId,bytes,Date.now()).run();
}
