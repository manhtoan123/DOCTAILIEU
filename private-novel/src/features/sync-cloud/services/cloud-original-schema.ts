/** Pure STORAGE2 candidate contract. No storage, hashing, or upload is performed here. */
import {ORIGINAL_STAGING_CAPACITY_BYTES} from '../../import-export/services/original-parts';

export const MAX_ORIGINAL_BYTES=40*1024*1024; // Existing batch-import MAX_BATCH_FILE_BYTES.
export const MAX_EPUB_ORIGINAL_BYTES=0xffffffff; // Standard ZIP offsets. ZIP64 is not supported.
const TXT_ORIGINAL_ENCODINGS=['utf-8','gb18030','utf-16le','utf-16be'] as const;
export const isTxtOriginalEncoding=(encoding:string)=>(TXT_ORIGINAL_ENCODINGS as readonly string[]).includes(encoding);
export const originalByteLimit=(encoding:string)=>encoding==='epub'||encoding==='pdf'||encoding==='docx'?MAX_EPUB_ORIGINAL_BYTES:
  isTxtOriginalEncoding(encoding)?ORIGINAL_STAGING_CAPACITY_BYTES:MAX_ORIGINAL_BYTES;
export const MAX_ORIGINAL_DESCRIPTOR_BYTES=16*1024;
export const MAX_ORIGINAL_NAME_CHARS=1024;
export const MAX_ORIGINAL_PATH_CHARS=4096;
export const ORIGINAL_ENCODINGS=[...TXT_ORIGINAL_ENCODINGS,'epub','pdf','docx'] as const;
export type OriginalEncoding=typeof ORIGINAL_ENCODINGS[number];
export interface OriginalDescriptor {
  version:1;sourceId:string;name:string;relativePath:string;encoding:OriginalEncoding;sha256:string;bytes:number;
  sharedEpub?:true;
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256=/^[0-9a-f]{64}$/;
const FIELDS=['version','sourceId','name','relativePath','encoding','sha256','bytes'];
const CONTROL_OR_LONE_SURROGATE=/[\u0000-\u001f\u007f-\u009f\uD800-\uDFFF]/u;
// Provenance remains literal; never decode it into an object key or local filesystem path.
export class InvalidOriginalDescriptor extends Error {
  constructor(readonly field: 'structure'|'sourceId'|'name'|'relativePath'|'encoding'|'sha256'|'bytes'='structure'){
    super('invalid_original_descriptor');
  }
}
function fail(field?:InvalidOriginalDescriptor['field']):never{throw new InvalidOriginalDescriptor(field);}
function uuid(value:unknown):string{if(typeof value!=='string'||!UUID.test(value))fail('sourceId');return value as string;}
function text(value:unknown,max:number,field:'name'|'relativePath'):string{
  if(typeof value!=='string'||!value.trim()||value.length>max||CONTROL_OR_LONE_SURROGATE.test(value))fail(field);
  return value as string;
}
function provenance(fileName:unknown,path:unknown):{name:string;relativePath:string}{
  const name=text(fileName,MAX_ORIGINAL_NAME_CHARS,'name'),relativePath=text(path,MAX_ORIGINAL_PATH_CHARS,'relativePath');
  if(/[\\/:]/.test(name)||name==='.'||name==='..')fail('name');
  if(/[\\:]/.test(relativePath))fail('relativePath');
  const parts=relativePath.split('/');
  if(parts.some(part=>!part.trim()||part==='.'||part==='..')||parts.at(-1)!==name)fail('relativePath');
  return {name,relativePath};
}
/** Exact own data fields: reject extensions instead of silently losing future protocol data. */
export function parseOriginalDescriptor(value:unknown):OriginalDescriptor{
  if(!value||typeof value!=='object'||Array.isArray(value))fail();
  const prototype=Object.getPrototypeOf(value);if(prototype!==Object.prototype&&prototype!==null)fail();
  const fields=Object.hasOwn(value,'sharedEpub')?[...FIELDS,'sharedEpub']:FIELDS;
  const keys=Reflect.ownKeys(value);if(keys.length!==fields.length||keys.some(key=>typeof key!=='string'||!fields.includes(key)))fail();
  const row:Record<string,unknown>={};
  for(const field of fields){const property=Object.getOwnPropertyDescriptor(value,field);if(!property||!('value'in property))fail();row[field]=property!.value;}
  if(row.version!==1)fail();
  if(typeof row.sha256!=='string'||!SHA256.test(row.sha256))fail('sha256');
  if(!ORIGINAL_ENCODINGS.includes(row.encoding as OriginalEncoding))fail('encoding');
  if(typeof row.bytes!=='number'||!Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>originalByteLimit(String(row.encoding)))fail('bytes');
  const encoding=row.encoding as OriginalEncoding;
  if(fields!==FIELDS&&(encoding!=='epub'||row.sharedEpub!==true))fail();
  const descriptor:OriginalDescriptor={version:1,sourceId:uuid(row.sourceId),...provenance(row.name,row.relativePath),encoding,sha256:row.sha256 as string,bytes:row.bytes as number,...(row.sharedEpub===true?{sharedEpub:true as const}:{})};
  if((encoding==='epub'||encoding==='pdf'||encoding==='docx')&&!descriptor.name.toLowerCase().endsWith('.'+encoding))fail('name');
  if(new TextEncoder().encode(JSON.stringify(descriptor)).byteLength>MAX_ORIGINAL_DESCRIPTOR_BYTES)fail();
  return descriptor;
}
/** Bound raw UTF8 JSON as well as parsed fields; no unbounded whitespace/extras payload. */
export function parseOriginalDescriptorJson(json:string):OriginalDescriptor{
  if(typeof json!=='string'||json.length>MAX_ORIGINAL_DESCRIPTOR_BYTES||new TextEncoder().encode(json).byteLength>MAX_ORIGINAL_DESCRIPTOR_BYTES)fail();
  let value:unknown;try{value=JSON.parse(json);}catch{fail();}return parseOriginalDescriptor(value);
}
/** Retry identity is book/source/whole SHA. Names and paths never enter the key. */
export function originalObjectKey(bookUuid:string,value:unknown):string{
  const bookId=uuid(bookUuid),descriptor=parseOriginalDescriptor(value);
  return `originals/v1/${bookId}/${descriptor.sourceId}/${descriptor.sha256}.bin`;
}
