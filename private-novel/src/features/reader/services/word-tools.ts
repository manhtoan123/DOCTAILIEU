import {WORD_LOOKUP_SETTINGS_KEY} from '../../ai/services/ai-tool-keys';
export const GEMINI_APP_URL='https://gemini.google.com/app';
export {WORD_LOOKUP_SETTINGS_KEY};
export const WORD_LOOKUP_TEMPLATE_MAX_CHARS=8000;
const GOOGLE_QUERY_MAX_CHARS=1500;
const DEFAULT_CONTEXT_CHARS=420;
const SENTENCE_BREAK=/[。！？；…!?;]/;

export type WordLookupTarget='google-ai'|'gemini-web';

export interface WordLookupName {
  key:string;
  value:string;
}

export interface WordLookupSettings {
  target:WordLookupTarget;
  googleTemplate:string;
  geminiTemplate:string;
  includeContext:boolean;
}

export interface WordLookupPromptInput {
  source:string;
  hanviet?:string;
  meanings?:readonly string[];
  translated?:string;
  bookTitle?:string;
  context?:string;
  relatedNames?:readonly WordLookupName[];
}

export const DEFAULT_GOOGLE_WORD_LOOKUP_TEMPLATE='"{{word}}" có nghĩa là gì?';

export const DEFAULT_GEMINI_WORD_LOOKUP_TEMPLATE=[
  'Giải thích chi tiết cụm từ tiếng Trung sau trong tiểu thuyết mạng Trung Quốc (tiên hiệp, huyền huyễn, quỷ dị dân gian, cổ phong…):',
  '',
  '- Cụm từ: 「{{word}}」',
  '- Hán-Việt: {{hanviet}}',
  '- Vietphrase hiện có: {{vietphrase}}',
  '- Tên truyện: {{bookTitle}}',
  '- Ngữ cảnh: 「{{context}}」',
  '- Name đã lưu liên quan: {{names}}',
  '',
  'Hãy phân tích ngắn gọn, rõ ràng theo 4 mục:',
  '1. Phân loại & Chiết tự: xác định dạng từ (tên riêng, danh xưng/xưng hô, thuật ngữ tu luyện/huyền học/quỷ dị, thành ngữ hoặc biến thể thành ngữ, câu đối/văn ngôn, chơi chữ đồng âm/cận âm, hay phương ngữ/khẩu ngữ). Giải nghĩa từng chữ, đặc biệt chữ hiếm/cổ tự, lối chơi chữ, điển tích dân gian/kinh kịch/đạo-phật hoặc sắc thái ẩn.',
  '2. Nghĩa trong ngữ cảnh: giải thích đúng ý, vai trò và sắc thái của cụm từ trong đoạn trích; chỉ rõ nếu Hán-Việt hoặc Vietphrase ở trên bị dịch thô, thiếu sắc thái hay lệch nghĩa.',
  '3. Gợi ý cách dịch (2–3 phương án): tách rõ phương án giữ Hán-Việt (cho tên riêng, danh xưng, địa danh, thuật ngữ đặc thù) và phương án thuần Việt tự nhiên (cho thành ngữ, câu đối, khẩu ngữ, phương ngữ), chọn 1 phương án khuyên dùng nhất.',
  '4. Đề xuất lưu bảng Name ($Trung=Việt):',
  '   - Ghi rõ có nên lưu làm Name không (nên lưu với tên riêng, danh xưng, thuật ngữ riêng, chơi chữ cố định, câu đối cần khóa nghĩa; không nên lưu với cụm ngữ pháp hoặc từ thông dụng dễ gây đè nghĩa khi convert).',
  '   - Nếu nên lưu, chốt 1 dòng chuẩn để dán ngay: ${{word}}=<nghĩa khuyên dùng>',
].join('\n');

export const DEFAULT_WORD_LOOKUP_SETTINGS:WordLookupSettings={
  target:'google-ai',
  googleTemplate:DEFAULT_GOOGLE_WORD_LOOKUP_TEMPLATE,
  geminiTemplate:DEFAULT_GEMINI_WORD_LOOKUP_TEMPLATE,
  includeContext:true,
};

export function normalizeWordLookupSettings(value:unknown):WordLookupSettings{
  if(!value||typeof value!=='object'||Array.isArray(value))return {...DEFAULT_WORD_LOOKUP_SETTINGS};
  const row=value as Record<string,unknown>;
  const target:WordLookupTarget=row.target==='gemini-web'?'gemini-web':'google-ai';
  const googleTemplate=typeof row.googleTemplate==='string'&&row.googleTemplate.trim()&&row.googleTemplate.length<=WORD_LOOKUP_TEMPLATE_MAX_CHARS
    ?row.googleTemplate:DEFAULT_GOOGLE_WORD_LOOKUP_TEMPLATE;
  const geminiTemplate=typeof row.geminiTemplate==='string'&&row.geminiTemplate.trim()&&row.geminiTemplate.length<=WORD_LOOKUP_TEMPLATE_MAX_CHARS
    ?row.geminiTemplate:DEFAULT_GEMINI_WORD_LOOKUP_TEMPLATE;
  const includeContext=typeof row.includeContext==='boolean'?row.includeContext:true;
  return {target,googleTemplate,geminiTemplate,includeContext};
}

export function wordLookupButtonTitle(settings:Pick<WordLookupSettings,'target'>):string{
  return settings.target==='gemini-web'
    ?'Sao chép câu hỏi phân tích từ và mở Gemini'
    :'Hỏi nghĩa bằng Google chế độ AI';
}

export function geminiAppUrl():string{
  return GEMINI_APP_URL;
}

export function googleMeaningUrl(source:string,customQuery?:string){
  const url=new URL('https://www.google.com/search');
  url.searchParams.set('udm','50');
  const query=(customQuery?.trim()||`"${source.trim()}" có nghĩa là gì?`).slice(0,GOOGLE_QUERY_MAX_CHARS).trim();
  url.searchParams.set('q',query);
  return url.href;
}

export function googleTranslationUrl(source:string,target:'vi'|'en'='vi'){
  const url=new URL('https://translate.google.com/');
  url.searchParams.set('sl','zh-CN');
  url.searchParams.set('tl',target);
  url.searchParams.set('text',source.trim());
  url.searchParams.set('op','translate');
  return url.href;
}

function safeSliceStart(text:string,index:number):number{
  let pos=Math.max(0,Math.min(text.length,index));
  if(pos>0&&pos<text.length&&/[\uDC00-\uDFFF]/.test(text[pos])&&/[\uD800-\uDBFF]/.test(text[pos-1]))pos++;
  return pos;
}

function safeSliceEnd(text:string,index:number):number{
  let pos=Math.max(0,Math.min(text.length,index));
  if(pos>0&&pos<text.length&&/[\uD800-\uDBFF]/.test(text[pos-1])&&/[\uDC00-\uDFFF]/.test(text[pos]))pos--;
  return pos;
}

/** Extracts the paragraph or a bounded sentence-aligned window around the selected Chinese phrase. */
export function extractWordLookupContext(fullText:string,source:string,start?:number,end?:number,maxChars=DEFAULT_CONTEXT_CHARS):string{
  const needle=source.trim();
  if(!fullText||!needle||maxChars<1)return '';
  let matchStart=-1,matchEnd=-1;
  if(typeof start==='number'&&typeof end==='number'&&start>=0&&end>=start&&end<=fullText.length&&fullText.slice(start,end).trim()===needle){
    matchStart=start;matchEnd=end;
  }else{
    const found=fullText.indexOf(needle);
    if(found<0)return '';
    matchStart=found;matchEnd=found+needle.length;
  }
  const paraStart=fullText.lastIndexOf('\n',Math.max(0,matchStart-1))+1;
  const rawParaEnd=fullText.indexOf('\n',matchEnd);
  const paraEnd=rawParaEnd<0?fullText.length:rawParaEnd;
  const paragraph=fullText.slice(paraStart,paraEnd).trim();
  if(paragraph.length<=maxChars)return paragraph;
  const matchLen=matchEnd-matchStart;
  if(matchLen>=maxChars)return fullText.slice(matchStart,safeSliceEnd(fullText,matchStart+maxChars)).trim();
  const pad=Math.floor((maxChars-matchLen)/2);
  let winStart=Math.max(paraStart,matchStart-pad);
  let winEnd=Math.min(paraEnd,winStart+maxChars);
  if(winEnd-winStart<maxChars)winStart=Math.max(paraStart,winEnd-maxChars);
  winStart=safeSliceStart(fullText,winStart);
  winEnd=safeSliceEnd(fullText,winEnd);
  if(winStart>paraStart){
    const leadLimit=Math.min(matchStart,winStart+90);
    for(let i=winStart;i<leadLimit;i++){
      if(SENTENCE_BREAK.test(fullText[i])){winStart=safeSliceStart(fullText,i+1);break;}
    }
  }
  if(winEnd<paraEnd){
    const tailLimit=Math.max(matchEnd,winEnd-90);
    for(let i=winEnd-1;i>=tailLimit;i--){
      if(SENTENCE_BREAK.test(fullText[i])){winEnd=safeSliceEnd(fullText,i+1);break;}
    }
  }
  const snippet=fullText.slice(winStart,winEnd).trim();
  if(!snippet)return '';
  return `${winStart>paraStart?'…':''}${snippet}${winEnd<paraEnd?'…':''}`;
}

/** Collects saved book Names appearing in the queried phrase or its surrounding context. */
export function collectRelatedWordNames(names:readonly WordLookupName[],source:string,context='',limit=12):WordLookupName[]{
  const needle=source.trim();
  if(!needle||!names.length||limit<1)return [];
  const haystack=context?`${needle}\n${context}`:needle;
  const seen=new Map<string,string>();
  for(const row of names){
    const cleanKey=row.key.trim().replace(/^\$/,'').trim();
    const cleanValue=row.value.trim();
    if(!cleanKey||!cleanValue||seen.has(cleanKey))continue;
    if(haystack.includes(cleanKey)||cleanKey.includes(needle))seen.set(cleanKey,cleanValue);
  }
  return [...seen.entries()]
    .map(([key,value])=>({key,value}))
    .sort((a,b)=>{
      const aDirect=Number(a.key===needle||a.key.includes(needle)||needle.includes(a.key));
      const bDirect=Number(b.key===needle||b.key.includes(needle)||needle.includes(b.key));
      return bDirect-aDirect||b.key.length-a.key.length||a.key.localeCompare(b.key);
    })
    .slice(0,limit);
}

const OPTIONAL_VARS=new Set(['hanviet','vietphrase','bookTitle','context','names']);

/** Renders a user-editable lookup template, dropping lines whose optional variables are empty. */
export function renderWordLookupTemplate(template:string,input:WordLookupPromptInput,includeContext=true):string{
  const word=input.source.trim();
  if(!word)return '';
  const hanviet=input.hanviet?.trim()??'';
  const meanings=(input.meanings??[]).map(item=>item.trim()).filter(Boolean);
  const rawVp=meanings.length?meanings.join(' / '):(input.translated?.trim()??'');
  const vietphrase=rawVp&&rawVp!==word?rawVp:'';
  const bookTitle=input.bookTitle?.trim()??'';
  const context=includeContext?(input.context?.trim()??''):'';
  const related=(includeContext?(input.relatedNames??[]):[])
    .map(item=>({key:item.key.trim().replace(/^\$/,'').trim(),value:item.value.trim()}))
    .filter(item=>item.key&&item.value);
  const names=related.length?'\n'+related.map(item=>`  $${item.key}=${item.value}`).join('\n'):'';
  const vars:Record<string,string>={word,hanviet,vietphrase,bookTitle,context,names};
  const renderedLines:string[]=[];
  for(const line of template.split(/\r?\n/)){
    const tokens=[...line.matchAll(/\{\{(\w+)\}\}/g)].map(m=>m[1]);
    if(tokens.length&&tokens.every(key=>OPTIONAL_VARS.has(key)&&!vars[key]))continue;
    renderedLines.push(line.replace(/\{\{(\w+)\}\}/g,(match,key:string)=>Object.prototype.hasOwnProperty.call(vars,key)?vars[key]:match));
  }
  return renderedLines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
}

export function runWordLookup(
  input:WordLookupPromptInput,
  settings:WordLookupSettings=DEFAULT_WORD_LOOKUP_SETTINGS,
  callbacks?:{onCopied?:()=>void;onCopyError?:(error:unknown)=>void},
):{url:string;text:string}|undefined{
  const word=input.source.trim();
  if(!word)return undefined;
  const resolved=normalizeWordLookupSettings(settings);
  if(resolved.target==='gemini-web'){
    const text=renderWordLookupTemplate(resolved.geminiTemplate,input,resolved.includeContext)||`"${word}" có nghĩa là gì?`;
    if(typeof navigator!=='undefined'&&navigator.clipboard?.writeText){
      void navigator.clipboard.writeText(text).then(
        ()=>callbacks?.onCopied?.(),
        error=>callbacks?.onCopyError?.(error),
      );
    }
    window.open(GEMINI_APP_URL,'_blank','noopener,noreferrer');
    return {url:GEMINI_APP_URL,text};
  }
  const text=renderWordLookupTemplate(resolved.googleTemplate,input,resolved.includeContext)||`"${word}" có nghĩa là gì?`;
  const url=googleMeaningUrl(word,text);
  window.open(url,'_blank','noopener,noreferrer');
  return {url,text};
}
