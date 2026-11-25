import type {ComponentProps, MouseEvent} from 'react';
import {paragraphRanges,type ReaderSettings} from '../../../core/domain';
import type {Token} from '../../names-convert/services/language';
import NameImageText from '../../names-convert/components/NameImageText';
import {findNameImages} from '../../names-convert/services/name-images';
import type {PolishWordPiece} from '../services/polish-word-blocks';
import {readerFonts} from './ReaderTools';

export function ReaderProse({settings,...props}:ComponentProps<'article'>&{settings:ReaderSettings}){
  return <article {...props} className="prose" style={{maxWidth:settings.width,fontSize:settings.fontSize,lineHeight:settings.lineHeight,fontFamily:readerFonts[settings.font]||readerFonts.arial,textAlign:settings.align||'left',textShadow:settings.textShadow?'0 0 1px currentColor':'none'}}/>;
}

export function readerTokenBlocks(displayTokens:readonly Token[]){
  const rows:Required<PolishWordPiece>[][]=[[]];
  for(const token of displayTokens){
    let offset=0;
    const literal=token.source===token.targetText;
    const pieces=token.targetText.split('\n');
    pieces.forEach((text,i)=>{
      if(text)rows[rows.length-1].push({token,text,sourceStart:literal?token.sourceStart+offset:token.sourceStart,sourceEnd:literal?token.sourceStart+offset+text.length:token.sourceEnd,literal});
      offset+=text.length+1;
      if(i<pieces.length-1)rows.push([]);
    });
  }
  return rows;
}

interface ReaderParagraphProps {
  paragraphs:ReturnType<typeof paragraphRanges>;
  blocks:PolishWordPiece[][];
  chapterKey:string;
  mode:'convert'|'raw'|'ai';
  selected?:Token;
  pickedText?:unknown;
  waitingForConvert?:boolean;
  sentence?:{start:number;end:number};
  imageMatches:ReturnType<typeof findNameImages>;
  highlightColor:string;
  readerClick:(event:MouseEvent<HTMLParagraphElement>,start:number,pieces:PolishWordPiece[])=>void;
  paragraphTabStop?:boolean;
  openParagraph?:(start:number,element:HTMLElement)=>void;
}

export function ReaderParagraphs({paragraphs,blocks,chapterKey,mode,selected,pickedText,waitingForConvert,sentence,imageMatches,highlightColor,readerClick,openParagraph,paragraphTabStop=true}:ReaderParagraphProps){
  return paragraphs.map((p,i)=><p
    key={`${chapterKey}-${mode}-${i}`} style={{background:'transparent'}}
    data-paragraph={i} tabIndex={openParagraph&&paragraphTabStop?0:undefined}
    onClick={event=>readerClick(event,p.start,blocks[i]??[])}
    onKeyDown={e=>{if(e.target===e.currentTarget&&e.key==='Enter'&&(openParagraph!==undefined)){e.preventDefault();openParagraph?.(p.start,e.currentTarget);}}}
    data-empty={!p.text.trim()}
    className={sentence&&sentence.start<p.start+p.text.length&&sentence.end>p.start?'speaking':''}>
    {mode==='convert'?(blocks[i]||[]).map((x,j)=>x.token?<button
      type="button" key={`${x.token.sourceStart}-${x.token.sourceEnd}-${j}`}
      className={'word-token'+(selected&&!pickedText&&mode==='convert'&&x.sourceStart<selected.sourceEnd&&x.sourceEnd>selected.sourceStart?' word-selected':'')}
      aria-disabled={waitingForConvert} data-source-start={x.sourceStart} data-source-end={x.sourceEnd}
      data-source-literal={x.literal} data-source-complete={x.literal||x.text===x.token.targetText} data-word-index={j}>
      {x.token.nameImage?<NameImageText text={x.text} matches={findNameImages(x.text,[x.token.nameImage],1)}/>:x.text}
    </button>:<NameImageText key={j} text={x.text} matches={imageMatches} offset={p.start+(blocks[i]||[]).slice(0,j).reduce((n,item)=>n+item.text.length,0)} highlight={sentence} color={highlightColor}/>):<NameImageText text={p.text} matches={mode==='ai'?imageMatches:[]} offset={p.start} highlight={sentence} color={highlightColor}/>}
    {!p.text.trim()&&'\u00a0'}
  </p>);
}

export function readerClickedWord(event:MouseEvent<HTMLParagraphElement>,pieces:PolishWordPiece[]){
  const word=(event.target as HTMLElement).closest<HTMLButtonElement>('.word-token');
  const token=word?pieces[Number(word.dataset.wordIndex)]?.token:undefined;
  return {word,token};
}
