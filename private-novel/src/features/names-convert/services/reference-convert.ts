import type {ConvertBudget,ConvertOptions,Token} from './language';
import type {DictKind} from '../../../core/domain';
import {nameSourceKey,parseNameValue,NAME_IMAGE_LIMIT,type NameImage} from './name-images';

// Reimplemented from the observed ZXC pipeline; no upstream code/data is bundled.
type DictionaryIndex={readonly isEmpty?:boolean;values:Map<string,string>|{get(key:string):string|undefined;has(key:string):boolean};get(key:string,normalized?:boolean):string|undefined;match(text:string,at:number,normalized?:boolean,minLength?:number):[string,string]|undefined};
type Indexes=Record<DictKind,DictionaryIndex>;
export type StaticNameEntry={value:string;type:string;user:boolean;order:number};
export type StaticNamesCache={entries:Map<string,StaticNameEntry>;lengths:Map<string,number[]>;nextOrder:number};
export type CompiledRule={before:string;after:string;value:string;pattern:RegExp;anchorBefore:number;anchorAfter:number};
type Mapped={text:string;starts:number[];ends:number[]};
const punctuation=new Map<string,string>([
 ['。','.'],['、',','],['．','.'],['，',','],['：',':'],['；',';'],['？','?'],['！','!'],['～','~'],
 ['＂','"'],['＇',"'"],['（','('],['）',')'],['【','['],['】',']'],['〖','['],['〗',']'],['〔','['],['〕',']'],
 ['——','—'],['……','...'],['…','...'],['•','·'],['＃','#'],['＄','$'],['％','%'],['＆','&'],['＋','+'],['＝','='],['＠','@']
]);
const punctuationChars=new Set([...punctuation.keys(),...punctuation.values(),'“','”','‘','’','«','»','『','』','「','」','《','》','〈','〉',...`.,:;?!~"'()[]{}<>*#$%^&+=@-_\x60|/\\`].flatMap(s=>[...s]));
const openings=new Set(['(','[','{','“','‘','«','<','【','〖','〔','《','〈','「','『']);
const closings=new Set([')',']','}','”','’','»','>',',','.','!','?',';',':','~','…','。','：','；','，','、','！','？','……','～','—','」','』']);
const separators=new Set([...openings,...closings,'"',"'"]);
const HAN_RE=/^\p{Script=Han}$/u;
const isHan=(value:string)=>{
 if(value.length===1){
  const c=value.charCodeAt(0);
  if(c<0x2E80)return false;
  if((c>=0x4E00&&c<=0x9FFF)||(c>=0x3400&&c<=0x4DBF))return true;
 }
 return HAN_RE.test(value);
};
const splitMeanings=(s:string)=>{
 if(!s)return [];
 const label=s.indexOf('[i]')>=0?parseNameValue(s).label:s;
 if(label.indexOf('/')<0&&label.indexOf(';')<0){const t=label.trim();return t?[t]:[];}
 return label.split(/[;/]/).map(x=>x.trim()).filter(Boolean);
};
const first=(s:string)=>splitMeanings(s)[0]??'';
const isSpaceCode=(c:number)=>c===32||c===9||c===10||c===13||c===0xA0||c===0x3000;
const endsWithSentencePunct=(s:string)=>{
 let i=s.length-1;
 while(i>=0&&isSpaceCode(s.charCodeAt(i)))i--;
 if(i<0)return false;
 const c=s.charCodeAt(i);
 return c===46||c===33||c===63;
};

// Reusable epoch-stamped char presence table for O(1) LuatNhan rule filtering.
const presentTable=new Uint32Array(65536);
let presentEpoch=0;
function markPresentChars(text:string):number{
 presentEpoch=(presentEpoch+1)>>>0;
 if(presentEpoch===0){presentTable.fill(0);presentEpoch=1;}
 const ep=presentEpoch;
 for(let i=0;i<text.length;i++)presentTable[text.charCodeAt(i)]=ep;
 return ep;
}

function normalize(source:string,enabled:boolean):Mapped {
 const len=source.length;
 const parts:string[]=[];
 const starts:number[]=[];
 const ends:number[]=[];
 for(let at=0;at<len;){
  const start=at;
  const c=source.charCodeAt(at);
  let key:string;
  if(c===13&&at+1<len&&source.charCodeAt(at+1)===10){key='\r\n';at+=2;}
  else if(enabled&&((c===0x2014&&at+1<len&&source.charCodeAt(at+1)===0x2014)||(c===0x2026&&at+1<len&&source.charCodeAt(at+1)===0x2026))){key=source.slice(at,at+2);at+=2;}
  else if(c>=0xD800&&c<=0xDBFF&&at+1<len){key=String.fromCodePoint(source.codePointAt(at)!);at+=key.length;}
  else{key=source[at++];}
  if(enabled&&(c===32||c===9)){
   while(at<len){const nc=source.charCodeAt(at);if(nc!==32&&nc!==9)break;at++;}
   if(!punctuationChars.has(source[start-1])&&!punctuationChars.has(source[at])){
    parts.push(source.slice(start,at));
    for(let i=start;i<at;i++){starts.push(i);ends.push(i+1);}
   }
   continue;
  }
  const value=c===13?'\n':enabled?(punctuation.get(key)??key):key;
  parts.push(value);
  for(let i=0;i<value.length;i++){starts.push(start);ends.push(at);}
 }
 return {text:parts.join(''),starts,ends};
}
const PLAIN_KEY=/^[\u4e00-\u9fa5A-Za-z0-9]+$/;
export function normalizeKey(key:string){return PLAIN_KEY.test(key)?key:normalize(key,true).text;}
function replaceRanges(input:Mapped,replacements:{start:number;end:number;text:string}[]):Mapped {
 if(!replacements.length)return input;
 const length=replacements.reduce((size,row)=>size+row.text.length-(row.end-row.start),input.text.length);
 if(length>2000000)throw new Error('Kết quả Luật Nhân quá lớn; hãy chia đoạn nhỏ hơn.');
 const output:Mapped={text:'',starts:[],ends:[]};let at=0;
 for(const replacement of replacements){
  output.text+=input.text.slice(at,replacement.start);
  for(let i=at;i<replacement.start;i++){output.starts.push(input.starts[i]);output.ends.push(input.ends[i]);}
  output.text+=replacement.text;
  for(let i=0;i<replacement.text.length;i++){output.starts.push(input.starts[replacement.start]);output.ends.push(input.ends[replacement.end-1]);}
  at=replacement.end;
 }
 output.text+=input.text.slice(at);
 for(let i=at;i<input.text.length;i++){output.starts.push(input.starts[i]);output.ends.push(input.ends[i]);}
 return output;
}
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

function omitUntranslatedTrailingDe(source:string,target:string){
 if(source!==target||!source.endsWith('的'))return target;
 const previous=Array.from(source.slice(0,-1)).at(-1);
 // A literal dictionary echo after a Latin name or a closing quote/bracket is
 // residue, while Han-to-Han possessives such as 老人的 remain untouched.
 return previous&&(/[\p{Script=Latin}\p{P}]$/u.test(previous))?target.slice(0,-1):target;
}

export function buildStaticNamesCache(indexes:Indexes,normalized:boolean):StaticNamesCache {
 const entries=new Map<string,StaticNameEntry>();let order=0;
 for(const kind of ['names','names2'] as const){
  const values=indexes[kind].values;
  if(values instanceof Map)for(const [rawKey,rawValue] of values){
   const key=normalized?normalizeKey(rawKey):rawKey,value=indexes[kind].get(key,normalized)??rawValue;
   const old=entries.get(key);entries.set(key,{value,type:kind,user:false,order:old?.order??order++});
  }
 }
 const lengthSets=new Map<string,Set<number>>();
 for(const key of entries.keys()){const set=lengthSets.get(key[0])??new Set<number>();set.add(key.length);lengthSets.set(key[0],set);}
 const lengths=new Map<string,number[]>();
 for(const [ch,set] of lengthSets)lengths.set(ch,[...set]);
 return {entries,lengths,nextOrder:order};
}
export function buildCompiledRules(rules:Map<string,string>):CompiledRule[] {
 const out:CompiledRule[]=[];
 for(const [key,value] of [...rules].sort((a,b)=>b[0].length-a[0].length)){
  const [before,after]=key.split('{0}');
  out.push({before,after,value,pattern:new RegExp(`${escape(before)}([\u4e00-\u9fa5]+)${escape(after)}`,'g'),anchorBefore:before.length?before.charCodeAt(0):-1,anchorAfter:after.length?after.charCodeAt(0):-1});
 }
 return out;
}

export function referenceConvert(source:string,names:{key:string;value:string}[],indexes:Indexes,rules:Map<string,string>,options:ConvertOptions,budget?:ConvertBudget,precomputed?:{staticNames?:StaticNamesCache;compiledRules?:CompiledRule[]}):Token[]{
 const normalized=options.standardizePunctuation!==false;
 const capitalize=options.capitalize!==false;
 let mapped=normalize(source,normalized);
 const baseNames=precomputed?.staticNames??buildStaticNamesCache(indexes,normalized);
 const userCombined=new Map<string,StaticNameEntry>();let order=baseNames.nextOrder;
 const userLengths=new Map<string,Set<number>>();
 for(const {key,value}of names){
  const sourceKey=nameSourceKey(key),normalizedKey=normalized?normalizeKey(sourceKey):sourceKey;
  if(!normalizedKey)continue;
  const old=userCombined.get(normalizedKey)??baseNames.entries.get(normalizedKey);
  userCombined.set(normalizedKey,{value,type:'name',user:true,order:old?.order??order++});
  const ch=normalizedKey[0];
  let set=userLengths.get(ch);if(!set){set=new Set<number>();userLengths.set(ch,set);}
  set.add(normalizedKey.length);
 }
 // Pre-merge static + user lengths per first char once (avoid per-character Set allocations).
 const userLengthArrays=new Map<string,number[]>();
 const mergedLengthArrays=new Map<string,number[]>();
 for(const [ch,uSet] of userLengths){
  const sLens=baseNames.lengths.get(ch);
  if(sLens){
   const merged=new Set<number>(sLens);
   for(const l of uSet)merged.add(l);
   mergedLengthArrays.set(ch,[...merged]);
  }else{
   userLengthArrays.set(ch,[...uSet]);
  }
 }
 const getName=(key:string)=>userCombined.get(key)??baseNames.entries.get(key);
 // Gather only keys present in the paragraph, then protect globally longest names.
 // This also protects names that start inside a longer ordinary phrase or rule.
 const candidates:{start:number;end:number;key:string}[]=[];
 const hasAnyNames=baseNames.lengths.size>0||userLengths.size>0;
 if(hasAnyNames){
  const text=mapped.text,textLen=text.length;
  for(let at=0;at<textLen;at++){
   const ch=text[at];
   const mLens=mergedLengthArrays.get(ch);
   if(mLens){
    budget?.(mLens.length);
    for(let i=0;i<mLens.length;i++){
     const end=at+mLens[i];if(end>textLen)continue;
     const key=text.slice(at,end);
     if(userCombined.has(key)||baseNames.entries.has(key)){budget?.(64);candidates.push({start:at,end,key});}
    }
    continue;
   }
   const uLens=userLengthArrays.get(ch);
   if(uLens){
    budget?.(uLens.length);
    for(let i=0;i<uLens.length;i++){
     const end=at+uLens[i];if(end>textLen)continue;
     const key=text.slice(at,end);
     if(userCombined.has(key)){budget?.(64);candidates.push({start:at,end,key});}
    }
    continue;
   }
   const sLens=baseNames.lengths.get(ch);
   if(sLens){
    budget?.(sLens.length);
    for(let i=0;i<sLens.length;i++){
     const end=at+sLens[i];if(end>textLen)continue;
     const key=text.slice(at,end);
     if(baseNames.entries.has(key)){budget?.(64);candidates.push({start:at,end,key});}
    }
   }
  }
 }
 candidates.sort((a,b)=>b.key.length-a.key.length||Number(getName(b.key)!.user)-Number(getName(a.key)!.user)||getName(a.key)!.order-getName(b.key)!.order||a.start-b.start);
 const occupied=new Uint8Array(mapped.text.length);const selected:typeof candidates=[];
 for(const match of candidates){let overlap=false;for(let i=match.start;i<match.end;i++)if(occupied[i]){overlap=true;break;}if(overlap)continue;occupied.fill(1,match.start,match.end);selected.push(match);}
 let markerTail=0;
 for(let at=source.indexOf('\uE000');at!==-1;at=source.indexOf('\uE000',at)){
  const start=++at;
  while(source[at]==='\uE001')at++;
  markerTail=Math.max(markerTail,at-start+1);
 }
 const marker='\uE000'+'\uE001'.repeat(markerTail);
 budget?.(24*marker.length*selected.length);
 const protectedWords=new Map<string,{value:string;type:string;sourceKey:string}>();
 if(selected.length){
  mapped=replaceRanges(mapped,selected.sort((a,b)=>a.start-b.start).map((match,i)=>{const id=`${marker}${i}\uE002`;const info=getName(match.key)!;protectedWords.set(id,{...info,sourceKey:match.key});return {...match,text:id};}));
 }
 const priority:DictKind[]=['names2','names','vp','chapter','number','pronouns','hanviet','english','blacklist'];
 const activePriority=priority.filter(kind=>!indexes[kind].isEmpty);
 const exact=(key:string)=>{const own=getName(key);if(own)return first(own.value);for(let i=0;i<activePriority.length;i++){const value=indexes[activePriority[i]].get(key,normalized);if(value!==undefined)return first(value);}return key;};
 const compiledRules=precomputed?.compiledRules??buildCompiledRules(rules);
 if(compiledRules.length){
  let epoch=markPresentChars(mapped.text);
  for(let r=0;r<compiledRules.length;r++){
   const rule=compiledRules[r];
   budget?.(Math.ceil(mapped.text.length/16));
   if((rule.anchorBefore>=0&&presentTable[rule.anchorBefore]!==epoch)||(rule.anchorAfter>=0&&presentTable[rule.anchorAfter]!==epoch))continue;
   if((rule.before.length>1&&!mapped.text.includes(rule.before))||(rule.after.length>1&&!mapped.text.includes(rule.after)))continue;
   // The greedy capture can backtrack from multiple starts in one Han run.
   if(budget)for(const run of mapped.text.matchAll(/[\u4e00-\u9fa5]+/g))budget(run[0].length**2);
   rule.pattern.lastIndex=0;
   const replacements:{start:number;end:number;text:string}[]=[];
   for(const match of mapped.text.matchAll(rule.pattern)){
    const text=rule.value.replace('{0}',()=>exact(match[1]));
    budget?.(64+24*text.length);
    replacements.push({start:match.index!,end:match.index!+match[0].length,text});
   }
   if(replacements.length){
    mapped=replaceRanges(mapped,replacements);
    epoch=markPresentChars(mapped.text);
   }
  }
 }
 const ordinary:DictKind[]=['vp','chapter','number','pronouns','hanviet','english','blacklist'];
 const activeOrdinary=ordinary.filter(kind=>!indexes[kind].isEmpty);
 const ordinaryIndexes=activeOrdinary.map(kind=>indexes[kind]);
 const ordinaryCount=activeOrdinary.length;
 function matchAt(at:number){
  let result:{key:string;value:string;type:string}|undefined;
  for(let i=0;i<ordinaryCount;i++){
   const minLen=result?result.key.length+1:1;
   const match=ordinaryIndexes[i].match(mapped.text,at,normalized,minLen);
   if(match)result={key:match[0],value:match[1],type:activeOrdinary[i]};
  }
  return result;
 }
 const raw:Token[]=[];let at=0,imageCount=0;let last='';let lineStart=true;let sentenceStart=false;let doubleQuote=false;let singleQuote=false;
 const hasProtected=protectedWords.size>0;
 const markerFirst=marker.charCodeAt(0);
 const mappedText=mapped.text,mappedLen=mappedText.length;
 while(at<mappedLen){
  const start=at;let key='';let target='';let type='original';let choices:string[]=[];let nameImage:NameImage|undefined;
  if(hasProtected&&mappedText.charCodeAt(at)===markerFirst&&mappedText.startsWith(marker,at)){
   const end=mappedText.indexOf('\uE002',at)+1;key=mappedText.slice(at,end);const item=protectedWords.get(key);
   if(item){target=item.value===""?"":first(item.value)||item.sourceKey;choices=splitMeanings(item.value);type=item.type;if(item.value.indexOf('[i]')>=0){const image=parseNameValue(item.value).image;if(image&&imageCount++<NAME_IMAGE_LIMIT)nameImage=image;}}
  }
  if(!key){const match=matchAt(at);if(match){key=match.key;choices=splitMeanings(match.value);type=match.type;target=type==='blacklist'?'':options.multipleMeanings?`(${choices.join('/')})`:choices[0]??'';}}
  if(!key){
   const c0=mappedText.charCodeAt(at);
   key=(c0>=0xD800&&c0<=0xDBFF&&at+1<mappedLen)?String.fromCodePoint(mappedText.codePointAt(at)!):mappedText[at];
   const han=isHan(key);
   if(key!=='\n'&&!separators.has(key)){
    let end=at+key.length;
    while(end<mappedLen){
     const nc=mappedText.charCodeAt(end);
     const next=(nc>=0xD800&&nc<=0xDBFF&&end+1<mappedLen)?String.fromCodePoint(mappedText.codePointAt(end)!):mappedText[end];
     if(next==='\n'||separators.has(next)||isHan(next)!==han||(hasProtected&&nc===markerFirst&&mappedText.startsWith(marker,end))||matchAt(end))break;
     end+=next.length;
    }
    key=mappedText.slice(at,end);
   }
   target=han?'':key;type=han?'untranslated':'original';
  }
  at+=key.length;
  const isNewline=key==='\n';
  const quote=key==='"'||key==="'";const openingQuote=quote&&(key==='"'?!doubleQuote:!singleQuote);
  const hasVisibleTarget=target.length>0&&(target.length>1||!isSpaceCode(target.charCodeAt(0)))&&target.trim().length>0;
  if(capitalize&&hasVisibleTarget){
   if(lineStart||sentenceStart){
    const k0=key.trim().charCodeAt(0);
    if(k0>=48&&k0<=57)sentenceStart=false;
    else if(/\p{L}/u.test(target)){target=target.replace(/\p{L}/u,c=>c.toLocaleUpperCase('vi'));sentenceStart=false;}
   }
  }
  let space='';
  if(target&&!isNewline&&!lineStart&&!(last.length>0&&isSpaceCode(last.charCodeAt(last.length-1)))&&!isSpaceCode(target.charCodeAt(0))){
   if(!openings.has(last)&&!(doubleQuote&&last==='"')&&!(singleQuote&&last==="'")&&!closings.has(key[0])&&!(quote&&!openingQuote))space=' ';
  }
  if(hasVisibleTarget){lineStart=false;if(endsWithSentencePunct(target)||openings.has(key)||openingQuote)sentenceStart=true;}
  if(quote){if(!openingQuote)sentenceStart=false;if(key==='"')doubleQuote=!doubleQuote;else singleQuote=!singleQuote;}
  if(isNewline){lineStart=true;sentenceStart=false;doubleQuote=false;singleQuote=false;}
  if(budget)budget(160+6*(key.length+target.length+choices.reduce((sum,choice)=>sum+choice.length,0))+32*choices.length);
  const original=source.slice(mapped.starts[start],mapped.ends[at-1]);
  target=omitUntranslatedTrailingDe(original,target);
  raw.push({sourceStart:mapped.starts[start],sourceEnd:mapped.ends[at-1],source:original,targetText:space+target,type,meanings:choices,hanviet:'',...(nameImage?{nameImage}:{})});
  if(type!=='name'||target)last=isNewline?'':key.slice(-1);
 }
 // Rule replacements may span several output words: merge overlapping origins so
 // every editing token still refers to a single exact range in the raw source.
 const result:Token[]=[];
 for(let i=0;i<raw.length;i++){
  const token=raw[i],previous=result.length?result[result.length-1]:undefined;
  if(previous&&token.sourceStart<previous.sourceEnd){
   previous.sourceEnd=Math.max(previous.sourceEnd,token.sourceEnd);
   previous.source=source.slice(previous.sourceStart,previous.sourceEnd);
   previous.targetText+=token.targetText;
   previous.type='rule';
   delete previous.nameImage;
  }else result.push(token);
 }
 let covered=0;
 for(const token of result){token.sourceStart=covered;token.source=source.slice(covered,token.sourceEnd);covered=token.sourceEnd;}
 if(covered<source.length)result.push({sourceStart:covered,sourceEnd:source.length,source:source.slice(covered),targetText:'',type:'original',meanings:[],hanviet:''});
 return result;
}
