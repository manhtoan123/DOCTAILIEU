import {BUNDLED_DICTIONARY_PATH,type BundledDictionaryManifest} from './bundled-dictionary-manifest';
import {decodePackedIndex} from './packed-binary';
import type {EngineDictionary} from './load-language-engine';
import {isAndroidApp} from '../../../core/runtime-origin';

let manifest:Promise<BundledDictionaryManifest>|undefined;

async function asset(name:string):Promise<Response>{
  const response=await fetch(BUNDLED_DICTIONARY_PATH+name);
  if(!response.ok)throw Error('Thiếu tệp từ điển đi kèm ứng dụng.');
  return response;
}

export function readBundledDictionaryManifest(){
  if(!isAndroidApp)return Promise.resolve(undefined);
  return manifest??=asset('manifest.json').then(response=>response.json() as Promise<BundledDictionaryManifest>).catch(error=>{
    manifest=undefined;
    throw error;
  });
}

export async function readBundledDictionaryAsset(name:string,expected:{bytes:number;sha256:string}){
  const content=await (await asset(name)).arrayBuffer();
  if(content.byteLength!==expected.bytes)throw Error('Kích thước từ điển đi kèm không khớp.');
  const hash=await crypto.subtle.digest('SHA-256',content);
  const hex=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
  if(hex!==expected.sha256)throw Error('Checksum từ điển đi kèm không khớp.');
  return content;
}

export async function readBundledPackedIndex(file:EngineDictionary){
  try{
    const entry=(await readBundledDictionaryManifest())?.dictionaries.find(row=>row.kind===file.kind&&row.sha256===file.sha256);
    if(!entry?.packed)return;
    const data=decodePackedIndex(await readBundledDictionaryAsset(entry.kind+'.packed',entry.packed));
    return {stats:{...entry.packed.stats,name:file.name},data};
  }catch{
    // The verified TXT copy can still be compiled by the existing loader.
    return undefined;
  }
}
