import {db} from '../../../core/db';
import {
  STV17_EXCLUDES_KEY,
  STV17_EXCLUDES_MAX,
  formatStv17ExcludesText,
  normalizeStv17ExcludeDomain,
  parseStv17ExcludesText,
  validateStv17ExcludesValue,
  type Stv17ExcludesStore,
} from './stv17-excludes-schema';
import {notifyStv17ExcludesChanged} from './stv17-bridge';

export {
  STV17_EXCLUDES_KEY,
  STV17_EXCLUDES_MAX,
  formatStv17ExcludesText,
  normalizeStv17ExcludeDomain,
  parseStv17ExcludesText,
  validateStv17ExcludesValue,
  type Stv17ExcludesStore,
};

export async function readStv17Excludes():Promise<Stv17ExcludesStore>{
  const row=await db.settings.get(STV17_EXCLUDES_KEY);
  if(!row?.value)return {domains:[],updatedAt:0};
  return validateStv17ExcludesValue(row.value);
}

export async function saveStv17Excludes(input:string|readonly string[]):Promise<Stv17ExcludesStore>{
  const domains=typeof input==='string'
    ?parseStv17ExcludesText(input)
    :parseStv17ExcludesText(input.join('\n'));
  const next:Stv17ExcludesStore={domains,updatedAt:Date.now()};
  await db.settings.put({key:STV17_EXCLUDES_KEY,value:next});
  notifyStv17ExcludesChanged(next.domains,next.updatedAt);
  return next;
}
