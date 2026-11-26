import {apiUrl} from '../../../core/runtime-origin';
import type {paragraphRanges} from '../../../core/domain';
import type {PolishWordPiece} from '../../reader/services/polish-word-blocks';
import type {Stv17IncomingImage} from './stv17-bridge';

export interface TemporaryImage extends Stv17IncomingImage {
  objectUrl?:string;
}

export const TEMPORARY_IMAGE_MAX_COUNT=40;
export const TEMPORARY_IMAGE_MAX_BYTES=8*1024*1024;
export const IMAGE_MARKER_LINE_RE=/^\s*\[\[\s*IMG\s*:\s*([A-Za-z0-9_-]+)\s*\]\]\s*$/i;

export function isAllowedTemporaryImageUrl(rawUrl:string):boolean{
  const trimmed=String(rawUrl||'').trim();
  if(!trimmed||trimmed.length>2000)return false;
  if(/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed))return true;
  if(trimmed.startsWith('blob:'))return true;
  try{
    const parsed=new URL(trimmed);
    return parsed.protocol==='https:'||parsed.protocol==='http:';
  }catch{
    return false;
  }
}

export function normalizeIncomingTemporaryImages(rawImages:readonly Stv17IncomingImage[]|undefined):TemporaryImage[]{
  if(!Array.isArray(rawImages)||!rawImages.length)return [];
  const seen=new Set<string>();
  const out:TemporaryImage[]=[];
  for(const item of rawImages){
    if(!item||typeof item.id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(item.id)||seen.has(item.id))continue;
    const url=typeof item.url==='string'&&isAllowedTemporaryImageUrl(item.url)?item.url.trim():undefined;
    const dataUrl=typeof item.dataUrl==='string'&&isAllowedTemporaryImageUrl(item.dataUrl)?item.dataUrl.trim():undefined;
    if(!url&&!dataUrl)continue;
    seen.add(item.id);
    out.push({
      id:item.id,
      ...(url?{url}:{}),
      ...(dataUrl?{dataUrl}:{}),
      ...(typeof item.alt==='string'&&item.alt.trim()?{alt:item.alt.trim().slice(0,200)}:{}),
      ...(item.kind?{kind:item.kind}:{}),
    });
    if(out.length>=TEMPORARY_IMAGE_MAX_COUNT)break;
  }
  return out;
}

export function resolveTemporaryImageSrc(image:Pick<TemporaryImage,'url'|'dataUrl'|'objectUrl'>):string{
  if(image.objectUrl)return image.objectUrl;
  if(image.dataUrl)return image.dataUrl;
  const raw=(image.url||'').trim();
  if(!raw)return '';
  try{
    const parsed=new URL(raw);
    if(parsed.protocol==='https:'&&parsed.hostname.toLowerCase()==='i.pximg.net'){
      return apiUrl('/api/pixiv-image?url='+encodeURIComponent(parsed.href));
    }
  }catch{
    // Fall through
  }
  return raw;
}

export function stripImageMarkers(text:string):string{
  return String(text||'')
    .replace(/\r\n?/g,'\n')
    .split('\n')
    .filter(line=>!IMAGE_MARKER_LINE_RE.test(line))
    .join('\n')
    .replace(/\n{3,}/g,'\n\n')
    .trim();
}

export function findReferencedImageIds(text:string):Set<string>{
  const referenced=new Set<string>();
  for(const line of String(text||'').split(/\r?\n/)){
    const m=IMAGE_MARKER_LINE_RE.exec(line);
    if(m?.[1])referenced.add(m[1]);
  }
  return referenced;
}

export function parsePastedHtmlWithImages(
  html:string,
  makeId:()=>string,
):{text:string;images:TemporaryImage[]}{
  if(!html||!/<img\b/i.test(html))return {text:'',images:[]};
  const doc=new DOMParser().parseFromString(html,'text/html');
  const images:TemporaryImage[]=[];
  const lines:string[]=[];
  let inline='';

  const flushInline=()=>{
    const trimmed=inline.replace(/[ \t]+/g,' ').trim();
    if(trimmed)lines.push(trimmed);
    inline='';
  };

  const visit=(node:Node)=>{
    if(node.nodeType===3){
      inline+=(node.textContent||'').replace(/\r\n?/g,'\n');
      return;
    }
    if(node.nodeType!==1)return;
    const el=node as Element;
    const tag=el.tagName.toLowerCase();
    if(['script','style','noscript'].includes(tag))return;
    if(tag==='br'){flushInline();return;}
    if(tag==='img'){
      const raw=(el.getAttribute('data-original')||el.getAttribute('data-src')||el.getAttribute('src')||'').trim();
      if(raw&&isAllowedTemporaryImageUrl(raw)&&images.length<TEMPORARY_IMAGE_MAX_COUNT){
        flushInline();
        const id=makeId();
        const alt=(el.getAttribute('alt')||'').trim().slice(0,200);
        const isData=raw.startsWith('data:');
        images.push({
          id,
          ...(isData?{dataUrl:raw}:{url:raw}),
          ...(alt?{alt}:{}),
          kind:'pasted',
        });
        lines.push(`[[IMG:${id}]]`);
      }
      return;
    }
    const block=/^(?:p|div|li|h[1-6]|section|article|figure|figcaption|blockquote|tr)$/.test(tag);
    if(block)flushInline();
    for(const child of Array.from(el.childNodes))visit(child);
    if(block)flushInline();
  };

  if(doc.body)for(const child of Array.from(doc.body.childNodes))visit(child);
  flushInline();
  return {text:lines.join('\n\n'),images};
}

export type PreviewRenderChunk =
  | {
      kind:'paragraphs';
      paragraphs:ReturnType<typeof paragraphRanges>;
      blocks:PolishWordPiece[][];
      startIndex:number;
    }
  | {
      kind:'image';
      image:TemporaryImage;
      key:string;
    };

export function buildTemporaryPreviewChunks(
  paragraphs:ReturnType<typeof paragraphRanges>,
  blocks:PolishWordPiece[][],
  images:readonly TemporaryImage[],
):{leadingCovers:TemporaryImage[];chunks:PreviewRenderChunk[];trailingImages:TemporaryImage[]}{
  const byId=new Map(images.map(img=>[img.id.toLowerCase(),img]));
  const renderedIds=new Set<string>();
  const chunks:PreviewRenderChunk[]=[];
  let curParagraphs:ReturnType<typeof paragraphRanges>=[];
  let curBlocks:PolishWordPiece[][]=[];
  let chunkStart=0;

  const flushParagraphs=()=>{
    if(!curParagraphs.length)return;
    chunks.push({kind:'paragraphs',paragraphs:curParagraphs,blocks:curBlocks,startIndex:chunkStart});
    curParagraphs=[];
    curBlocks=[];
  };

  for(let i=0;i<paragraphs.length;i++){
    const p=paragraphs[i];
    const match=IMAGE_MARKER_LINE_RE.exec(p.text);
    const img=match?.[1]?byId.get(match[1].toLowerCase()):undefined;
    if(img){
      flushParagraphs();
      renderedIds.add(img.id);
      chunks.push({kind:'image',image:img,key:`inline-${img.id}-${i}`});
      continue;
    }
    if(!curParagraphs.length)chunkStart=i;
    curParagraphs.push(p);
    curBlocks.push(blocks[i]??[]);
  }
  flushParagraphs();

  const leadingCovers=images.filter(img=>img.kind==='cover'&&!renderedIds.has(img.id));
  for(const c of leadingCovers)renderedIds.add(c.id);
  const trailingImages=images.filter(img=>!renderedIds.has(img.id));

  return {leadingCovers,chunks,trailingImages};
}
