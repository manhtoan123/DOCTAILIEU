import type {AbortSignal as WorkerAbortSignal,Crypto as WorkerCrypto,ReadableStream as WorkerReadableStream} from '@cloudflare/workers-types';

/** Native Workers hashing for the R2 and DigestStream capability probes. */
export async function verifyMultipartDigest(
  body:WorkerReadableStream<Uint8Array>,
  expected:{bytes:number;sha256:string},
  signal?:AbortSignal,
):Promise<{bytes:number;sha256:string}>{
  const digest=new (crypto as unknown as WorkerCrypto).DigestStream('SHA-256');
  const pump=body.pipeTo(digest,signal?{signal:signal as unknown as WorkerAbortSignal}:undefined);
  const [,buffer]=await Promise.all([pump,digest.digest]);
  if(digest.bytesWritten!==BigInt(expected.bytes))throw Error('multipart_size_mismatch');
  const sha256=Array.from(new Uint8Array(buffer),byte=>byte.toString(16).padStart(2,'0')).join('');
  if(sha256!==expected.sha256)throw Error('multipart_checksum_mismatch');
  return {bytes:expected.bytes,sha256};
}
