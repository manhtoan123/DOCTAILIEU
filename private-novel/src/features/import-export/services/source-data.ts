import type {SourceFile} from '../../../core/domain';
import {db,sharedEpubKey} from '../../../core/db';
import {originalByteLimit} from '../../sync-cloud/services/cloud-original-schema';

// Older compact restores stored an empty Blob without a missing-data marker.
// Accept legacy real files, but never use metadata-only rows to suppress imports.
export function hasUsableSourceData(source:SourceFile):boolean {
  return (source.dataStatus!=='missing'||source.sharedEpub===true)&&source.blob.size===source.bytes;
}

/** A local original can be downloaded when its complete bytes pass the per-encoding limit. */
export function usableLocalOriginal(source:SourceFile|undefined):source is SourceFile {
  return !!source&&hasUsableSourceData(source)&&source.bytes>0&&source.bytes<=originalByteLimit(source.encoding)&&/^[a-f0-9]{64}$/.test(source.sha256);
}

export function usableSourceHashes(sources:SourceFile[]):Set<string> {
  return new Set(sources.filter(hasUsableSourceData).map(source=>source.sha256));
}

export async function sharedEpubBlob(sha256:string,bytes:number):Promise<Blob|undefined>{
  const value=(await db.settings.get(sharedEpubKey(sha256)))?.value;
  return value instanceof Blob&&value.size===bytes?value:undefined;
}

export async function resolveSourceData(source:SourceFile):Promise<SourceFile>{
  if(!source.sharedEpub)return source;
  const blob=await sharedEpubBlob(source.sha256,source.bytes);
  return blob?{...source,blob}:source;
}

/** The caller holds a source/settings write transaction, and has verified the source SHA. */
export async function storeSharedEpub(source:SourceFile):Promise<SourceFile>{
  if(!source.sharedEpub||source.encoding!=='epub'||source.dataStatus==='missing'||!hasUsableSourceData(source))throw Error('Nguồn EPUB dùng chung không hợp lệ.');
  if(!await sharedEpubBlob(source.sha256,source.bytes))await db.settings.put({key:sharedEpubKey(source.sha256),value:source.blob});
  return {...source,blob:new Blob([])};
}
