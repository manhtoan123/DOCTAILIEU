import type {PagesFunction} from '@cloudflare/workers-types';

const MAX_BYTES=512*1024;
const imageTypes=new Set(['image/png','image/jpeg','image/webp']);
function failure(status:number,stage?:string,upstreamStatus?:number){
  const headers=new Headers({'Cache-Control':'no-store'});
  if(stage)headers.set('X-Pixiv-Avatar-Stage',stage);
  if(upstreamStatus)headers.set('X-Pixiv-Upstream-Status',String(upstreamStatus));
  return new Response(null,{status,headers});
}

async function readBounded(response:Response){
  const reader=response.body?.getReader();
  if(!reader)throw Error('Missing upstream body');
  const chunks:Uint8Array<ArrayBuffer>[]=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BYTES)throw Error('Upstream body too large');
      chunks.push(new Uint8Array(value));
    }
    return new Blob(chunks);
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export async function handlePixivAvatar(request:Request,upstream:typeof fetch=(input,init)=>globalThis.fetch(input,init)){
  const id=new URL(request.url).searchParams.get('id')??'';
  if(!/^[1-9]\d{0,14}$/.test(id))return failure(400);
  const options={redirect:'manual',signal:AbortSignal.timeout(6500)} as const;
  let stage='profile';
  try{
    const profile=await upstream('https://www.pixiv.net/ajax/user/'+id,{...options,headers:{Accept:'application/json'}});
    if(!profile.ok){
      await profile.body?.cancel().catch(()=>{});
      return failure(profile.status===404?404:502,stage,profile.status);
    }
    stage='metadata';
    const data=JSON.parse(await (await readBounded(profile)).text());
    const url=new URL(data.body?.imageBig);
    const profileAsset=url.origin==='https://i.pximg.net'&&/^\/user-profile\/img\/[\w/.-]+\.(?:png|jpe?g|webp)$/i.test(url.pathname);
    const defaultAsset=url.href==='https://s.pximg.net/common/images/no_profile.png';
    if(url.username||url.password||!(profileAsset||defaultAsset))return failure(404,stage);
    stage='image';
    const image=await upstream(url.href,{...options,headers:{Referer:'https://www.pixiv.net/',Accept:'image/png,image/jpeg,image/webp'}});
    const mime=image.headers.get('Content-Type')?.split(';')[0]??'';
    if(!image.ok||!imageTypes.has(mime)){
      await image.body?.cancel().catch(()=>{});
      return failure(502,stage,image.status);
    }
    const blob=await readBounded(image);
    if(!blob.size)return failure(502,stage);
    return new Response(blob,{headers:{'Content-Type':mime,'Content-Length':String(blob.size),'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'}});
  }catch{return failure(502,stage);}
}

export const onRequestGet:PagesFunction=({request})=>handlePixivAvatar(request);
