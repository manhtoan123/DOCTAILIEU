import {ANDROID_APP_ORIGIN} from '../src/core/android-app';

export interface AndroidAppApiEnv { ANDROID_APP_API?:string }

const androidApiRoutes=/^\/api\/(?:app\/update(?:\/|$)|stv17\/(?:sync|release(?:\/|$))|web-fetch\/?$|web-source\/?$|cloud(?:\/|$)|state-files\/|state\/?$|prompts\/?$|reader-route\/?$|tts\/?$|pixiv-(?:avatar|image)\/?$|ai\/(?:translate|keys|logs)\/?$)/;
const stv17ApiRoutes=/^\/api\/stv17\/(?:sync|release(?:\/|$))/;
const methods=new Set(['GET','HEAD','POST','PUT','DELETE']);
const allowedHeaders=new Set([
  'accept','authorization','content-type','x-ai-avoid-key-slot','x-ai-free-keys','x-ai-immediate','x-ai-log-context','x-ai-preview',
  'x-book-album','x-book-display-title','x-book-title','x-catalog-format','x-content-sha256',
  'x-dictionary-bytes','x-part-sha256',
]);
const exposedHeaders=[
  'Retry-After','X-Catalog-Format','X-Content-SHA256','X-Library-Access',
  'X-AI-Request-Id','X-AI-Duration-Ms','X-AI-Execution','X-AI-Failure-Reason','X-AI-Lease-Id-Hash','X-AI-Key-Slot',
  'X-AI-Keys-Available','X-AI-Parallel','X-AI-Thought-Tokens','X-AI-Total-Tokens',
].join(', ');

export function isAndroidAppRequest(request:Request,env:AndroidAppApiEnv):boolean {
  return env.ANDROID_APP_API==='1' && request.headers.get('Origin')===ANDROID_APP_ORIGIN
    && androidApiRoutes.test(new URL(request.url).pathname);
}

export async function withAndroidAppCors(request:Request,env:AndroidAppApiEnv,next:()=>Promise<Response>):Promise<Response>{
  const pathname=new URL(request.url).pathname;
  if(env.ANDROID_APP_API!=='1'||!androidApiRoutes.test(pathname))return next();
  const fromAndroid=isAndroidAppRequest(request,env);
  if(stv17ApiRoutes.test(pathname)&&!fromAndroid)return next();
  const preflightMethod=request.headers.get('Access-Control-Request-Method');
  if(request.method==='OPTIONS'&&preflightMethod){
    const headers=new Headers({'Vary':'Origin, Access-Control-Request-Method, Access-Control-Request-Headers'});
    const names=(request.headers.get('Access-Control-Request-Headers')??'').split(',').map(name=>name.trim().toLowerCase()).filter(Boolean);
    if(!fromAndroid||!methods.has(preflightMethod)||names.some(name=>!allowedHeaders.has(name)))return new Response(null,{status:403,headers});
    headers.set('Access-Control-Allow-Origin',ANDROID_APP_ORIGIN);
    headers.set('Access-Control-Allow-Methods',preflightMethod);
    if(names.length)headers.set('Access-Control-Allow-Headers',names.join(', '));
    headers.set('Access-Control-Max-Age','600');
    return new Response(null,{status:204,headers});
  }
  const response=await next();
  const headers=new Headers(response.headers);
  headers.append('Vary','Origin');
  if(fromAndroid){
    headers.set('Access-Control-Allow-Origin',ANDROID_APP_ORIGIN);
    headers.set('Access-Control-Expose-Headers',exposedHeaders);
  }
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
