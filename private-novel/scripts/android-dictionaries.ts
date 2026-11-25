import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {Plugin} from 'vite';
import {WEB_APP_ORIGIN} from '../src/core/android-app';
import {BUNDLED_DICTIONARY_PATH,STOCK_DICTIONARY_KINDS,type BundledDictionaryManifest} from '../src/features/names-convert/services/bundled-dictionary-manifest';
import {readDictionary} from '../src/features/names-convert/services/dictionary-reader';
import {compilePackedDictionary} from '../src/features/names-convert/services/load-language-engine';
import {encodePackedIndex} from '../src/features/names-convert/services/packed-binary';
import {PACKED_KINDS,type PackedKind} from '../src/features/names-convert/services/packed-index';
import {normalizeKey} from '../src/features/names-convert/services/reference-convert';

const api=WEB_APP_ORIGIN+'/api/cloud/dictionaries';
const cache='.dsh-tmp/android/dictionary-source';
const maxFileBytes=80*1024*1024;
const sha256=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

async function fetchBytes(url:string,limit:number){
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(120_000)});
  if(!response.ok||!response.body)throw Error(`Không tải được từ điển chuẩn (${response.status}).`);
  const chunks:Uint8Array[]=[];
  let received=0;
  const reader=response.body.getReader();
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      received+=value.byteLength;
      if(received>limit)throw Error('Từ điển chuẩn vượt kích thước khai báo.');
      chunks.push(value);
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return Buffer.concat(chunks,received);
}

export function androidDictionaries():Plugin {
  return {
    name:'android-dictionaries',
    async generateBundle(){
      const origin=JSON.parse((await fetchBytes(api,16*1024)).toString('utf8')) as BundledDictionaryManifest;
      const entries=origin.dictionaries;
      if(origin.version!==1||!Array.isArray(entries)||entries.length!==STOCK_DICTIONARY_KINDS.length)
        throw Error('Kho chung thiếu bộ từ điển chuẩn cho APK.');
      const manifest:BundledDictionaryManifest={version:1,dictionaries:[]};
      const directory=BUNDLED_DICTIONARY_PATH.slice(1);
      await mkdir(cache,{recursive:true});
      for(const kind of STOCK_DICTIONARY_KINDS){
        const source=entries.find(entry=>entry.kind===kind);
        if(!source||!/^[-\p{L}\p{N}_ ]+\.txt$/iu.test(source.name)||!/^[a-f0-9]{64}$/.test(source.sha256)
          ||!Number.isSafeInteger(source.bytes)||source.bytes<=0||source.bytes>maxFileBytes)throw Error(`Từ điển chuẩn không hợp lệ: ${kind}.`);
        const entry={kind,name:source.name,bytes:source.bytes,sha256:source.sha256};
        const path=join(cache,`${kind}-${entry.sha256}.txt`);
        const matches=(bytes:Uint8Array)=>bytes.byteLength===entry.bytes&&sha256(bytes)===entry.sha256;
        const cached=await readFile(path).catch(()=>undefined);
        const raw=cached&&matches(cached)?cached:await fetchBytes(`${api}/${kind}/${entry.sha256}`,entry.bytes);
        if(!matches(raw))throw Error(`Checksum từ điển không khớp: ${kind}.`);
        if(raw!==cached)await writeFile(path,raw);
        const blob=new Blob([raw]);
        const record:BundledDictionaryManifest['dictionaries'][number]=entry;
        if(PACKED_KINDS.includes(kind as PackedKind)){
          const {data,stats}=await compilePackedDictionary({...entry,blob},normalizeKey);
          if(!stats.valid||!data.base.count)throw Error(`Từ điển chuẩn rỗng: ${kind}.`);
          const packed=new Uint8Array(encodePackedIndex(data));
          record.packed={bytes:packed.byteLength,sha256:sha256(packed),stats};
          this.emitFile({type:'asset',fileName:`${directory}${kind}.packed`,source:packed});
        }else if(!(await readDictionary(kind,blob,entry.name)).valid){
          throw Error(`Từ điển chuẩn rỗng: ${kind}.`);
        }
        this.emitFile({type:'asset',fileName:`${directory}${kind}.txt`,source:raw});
        manifest.dictionaries.push(record);
      }
      this.emitFile({type:'asset',fileName:`${directory}manifest.json`,source:JSON.stringify(manifest)});
    },
  };
}
