import {describe,expect,it,vi} from 'vitest';
import {ANDROID_APP_ORIGIN,WEB_APP_ORIGIN} from '../src/core/android-app';
import {withAndroidAppCors} from '../server/android-app-api';
import {handleCloudDeviceAuth,type CloudDeviceEnv} from '../server/cloud-device-auth';

const env={ANDROID_APP_API:'1'};
const request=(path:string,init:RequestInit)=>new Request(WEB_APP_ORIGIN+path,init);

describe('Pages API for the Android app',()=>{
  it('admits multipart preflight without reaching the application or requesting cookies',async()=>{
    const next=vi.fn();
    const check=request('/api/cloud/books/id/originals/source/parts/1',{method:'OPTIONS',headers:{
      Origin:ANDROID_APP_ORIGIN,
      'Access-Control-Request-Method':'PUT',
      'Access-Control-Request-Headers':'content-type, authorization, x-part-sha256',
    }});
    const response=await withAndroidAppCors(check,env,next);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ANDROID_APP_ORIGIN);
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('PUT');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('x-part-sha256');
    expect(response.headers.has('Access-Control-Allow-Credentials')).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects foreign origins and undeclared request headers',async()=>{
    const next=vi.fn();
    for(const [origin,header] of [['https://foreign.example','content-type'],[ANDROID_APP_ORIGIN,'x-unexpected']]){
      const check=request('/api/state',{method:'OPTIONS',headers:{
        Origin:origin,'Access-Control-Request-Method':'PUT','Access-Control-Request-Headers':header,
      }});
      const response=await withAndroidAppCors(check,env,next);
      expect(response.status).toBe(403);
      expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps the AI response streaming and exposes retry and request metadata',async()=>{
    let output!:ReadableStreamDefaultController<Uint8Array>;
    const body=new ReadableStream<Uint8Array>({start(controller){output=controller;}});
    const response=await withAndroidAppCors(request('/api/ai/translate',{method:'POST',headers:{Origin:ANDROID_APP_ORIGIN}}),env,
      async()=>new Response(body,{headers:{'X-AI-Request-Id':'fixture','Retry-After':'2'}}));
    const reader=response.body!.getReader();
    output.enqueue(new Uint8Array([42]));
    expect((await reader.read()).value).toEqual(new Uint8Array([42]));
    output.close();
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain('X-AI-Request-Id');
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After');
    expect(response.headers.get('Vary')).toContain('Origin');
  });

  it('preserves cloud mode and device authorization while allowing the known app origin',async()=>{
    const appWrite=request('/api/cloud/books/id',{method:'DELETE',headers:{Origin:ANDROID_APP_ORIGIN}});
    const approved=()=>Promise.resolve(new Response('fixture'));
    const publicEnv={...env,DB:{},PUBLIC_LIBRARY:'1'} as CloudDeviceEnv;
    expect((await handleCloudDeviceAuth(appWrite,publicEnv,approved)).status).toBe(200);
    expect((await handleCloudDeviceAuth(appWrite,{...publicEnv,ANDROID_APP_API:'0'},approved)).status).toBe(403);
    const privateEnv={...publicEnv,PUBLIC_LIBRARY:'0',CLOUD_ACCESS_TOKEN_HASH:'a'.repeat(64)};
    expect((await handleCloudDeviceAuth(appWrite,privateEnv,approved)).status).toBe(401);
  });
});
