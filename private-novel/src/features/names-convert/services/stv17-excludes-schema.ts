export const STV17_EXCLUDES_KEY='stv17-excludes:v1';
export const STV17_EXCLUDES_MAX=2000;

export interface Stv17ExcludesStore {
  domains:string[];
  updatedAt:number;
}

/** Normalize a host or URL line into a bare lowercase domain without leading www. or wildcard. */
export function normalizeStv17ExcludeDomain(raw:string):string{
  let entry=String(raw||'').trim();
  if(!entry||entry.startsWith('#'))return '';
  if(/^https?:\/\//i.test(entry)){
    try{entry=new URL(entry).hostname||'';}catch{return '';}
  }
  entry=entry
    .replace(/^\*\./,'')
    .replace(/^www\./i,'')
    .replace(/:\d+$/,'')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .trim()
    .toLowerCase()
    .replace(/^www\./,'');
  if(!entry||/[\s\\/?#:]/.test(entry)||entry.length>256)return '';
  return entry;
}

export function parseStv17ExcludesText(raw:string):string[]{
  const seen=new Set<string>();
  const domains:string[]=[];
  for(const line of String(raw||'').split(/\r?\n/)){
    const domain=normalizeStv17ExcludeDomain(line);
    if(!domain||seen.has(domain))continue;
    seen.add(domain);
    domains.push(domain);
    if(domains.length>STV17_EXCLUDES_MAX){
      throw new Error(`Danh sách ngoại lệ STV17 tối đa ${STV17_EXCLUDES_MAX} tên miền.`);
    }
  }
  return domains;
}

export function formatStv17ExcludesText(domains:readonly string[]):string{
  return domains.join('\n');
}

export function validateStv17ExcludesValue(value:unknown):Stv17ExcludesStore{
  if(!value||typeof value!=='object'||Array.isArray(value)){
    throw new Error('Dữ liệu ngoại lệ STV17 không hợp lệ.');
  }
  const row=value as Record<string,unknown>;
  if(!Array.isArray(row.domains)||row.domains.length>STV17_EXCLUDES_MAX){
    throw new Error('Dữ liệu ngoại lệ STV17 không hợp lệ.');
  }
  const seen=new Set<string>();
  const domains:string[]=[];
  for(const item of row.domains){
    if(typeof item!=='string')throw new Error('Dữ liệu ngoại lệ STV17 không hợp lệ.');
    const normalized=normalizeStv17ExcludeDomain(item);
    if(!normalized||normalized!==item||seen.has(normalized)){
      throw new Error('Dữ liệu ngoại lệ STV17 không hợp lệ.');
    }
    seen.add(normalized);
    domains.push(normalized);
  }
  const updatedAt=typeof row.updatedAt==='number'&&Number.isSafeInteger(row.updatedAt)&&row.updatedAt>=0?row.updatedAt:0;
  return {domains,updatedAt};
}
