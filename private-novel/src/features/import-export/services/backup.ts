const HASH_CHUNK_BYTES=262144;
type Sha256Hasher=Awaited<ReturnType<typeof import('hash-wasm')['createSHA256']>>;
const sha256Pool:Sha256Hasher[]=[];

export async function createStreamingSha256():Promise<Sha256Hasher>{
  const {createSHA256}=await import('hash-wasm');
  return createSHA256();
}

export async function hashBlob(blob:Blob):Promise<string>{
  const hash=sha256Pool.pop()??await createStreamingSha256();
  try{
    hash.init();
    if(blob.size>0){
      let nextPromise:Promise<ArrayBuffer>|undefined=blob.slice(0,Math.min(HASH_CHUNK_BYTES,blob.size)).arrayBuffer();
      for(let at=0;at<blob.size;at+=HASH_CHUNK_BYTES){
        const currentPromise=nextPromise!;
        const nextAt=at+HASH_CHUNK_BYTES;
        nextPromise=nextAt<blob.size?blob.slice(nextAt,Math.min(nextAt+HASH_CHUNK_BYTES,blob.size)).arrayBuffer():undefined;
        hash.update(new Uint8Array(await currentPromise));
      }
    }
    return hash.digest('hex');
  }finally{
    if(sha256Pool.length<4)sha256Pool.push(hash);
  }
}

export function download(blob:Blob,name:string){
  const href=URL.createObjectURL(blob);const a=document.createElement('a');
  a.href=href;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(href),60000);
}

export {blobToBase64,base64ToBlob,prepareBackup,stageBackup,restoreInfo,restoreBackup} from './backup-archive';
