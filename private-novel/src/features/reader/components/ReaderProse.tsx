import {memo,type ComponentProps,type MouseEvent} from 'react';
import {paragraphRanges,type ReaderSettings} from '../../../core/domain';
import type {Token} from '../../names-convert/services/language';
import NameImageText from '../../names-convert/components/NameImageText';
import {findNameImages} from '../../names-convert/services/name-images';
import type {PolishWordPiece} from '../services/polish-word-blocks';
import {readerFonts} from './ReaderTools';

const EMPTY_PIECES:PolishWordPiece[]=[];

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

export interface ReaderParagraphRowProps {
  paragraph:{start:number;text:string};
  index:number;
  pieces:PolishWordPiece[];
  mode:'convert'|'raw'|'ai';
  selectedStart:number;
  selectedEnd:number;
  waitingForConvert?:boolean;
  sentence?:{start:number;end:number};
  imageMatches:ReturnType<typeof findNameImages>;
  highlightColor:string;
  readerClick:(event:MouseEvent<HTMLParagraphElement>,start:number,pieces:PolishWordPiece[])=>void;
  paragraphTabStop:boolean;
  openParagraph?:(start:number,element:HTMLElement)=>void;
}

/** Memoized per-paragraph row so TTS sentence highlights and background updates only re-render touched rows. */
export const ReaderParagraphRow=memo(function ReaderParagraphRow({
  paragraph,
  index,
  pieces,
  mode,
  selectedStart,
  selectedEnd,
  waitingForConvert,
  sentence,
  imageMatches,
  highlightColor,
  readerClick,
  paragraphTabStop,
  openParagraph,
}:ReaderParagraphRowProps){
  const hasSelection=selectedStart>=0&&selectedEnd>selectedStart;
  const speaking=!!(sentence&&sentence.start<paragraph.start+paragraph.text.length&&sentence.end>paragraph.start);
  let textOffset=0;
  return <p
    data-paragraph={index}
    tabIndex={openParagraph&&paragraphTabStop?0:undefined}
    onClick={event=>readerClick(event,paragraph.start,pieces)}
    onKeyDown={e=>{if(e.target===e.currentTarget&&e.key==='Enter'&&(openParagraph!==undefined)){e.preventDefault();openParagraph?.(paragraph.start,e.currentTarget);}}}
    data-empty={!paragraph.text.trim()}
    className={speaking?'speaking':''}>
    {mode==='convert'?pieces.map((x,j)=>{
      const currentOffset=textOffset;
      textOffset+=x.text.length;
      return x.token?<button
        type="button" key={`${x.token.sourceStart}-${x.token.sourceEnd}-${j}`}
        className={'word-token'+(hasSelection&&x.sourceStart<selectedEnd&&x.sourceEnd>selectedStart?' word-selected':'')}
        aria-disabled={waitingForConvert} data-source-start={x.sourceStart} data-source-end={x.sourceEnd}
        data-source-literal={x.literal} data-source-complete={x.literal||x.text===x.token.targetText} data-word-index={j}>
        {x.token.nameImage?<NameImageText text={x.text} matches={findNameImages(x.text,[x.token.nameImage],1)}/>:x.text}
      </button>:<NameImageText key={j} text={x.text} matches={imageMatches} offset={paragraph.start+currentOffset} highlight={sentence} color={highlightColor}/>;
    }):<NameImageText text={paragraph.text} matches={mode==='ai'?imageMatches:[]} offset={paragraph.start} highlight={sentence} color={highlightColor}/>}
    {!paragraph.text.trim()&&'\u00a0'}
  </p>;
});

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
  const activeSelection=selected&&!pickedText&&mode==='convert'?selected:undefined;
  return paragraphs.map((p,i)=>{
    const pieces=blocks[i]??EMPTY_PIECES;
    const pEnd=p.start+p.text.length;
    const localSentence=sentence&&sentence.start<pEnd&&sentence.end>p.start?sentence:undefined;
    const touchesSelection=!!activeSelection&&pieces.some(x=>x.token&&x.sourceStart<activeSelection.sourceEnd&&x.sourceEnd>activeSelection.sourceStart);
    return <ReaderParagraphRow
      key={`${chapterKey}-${mode}-${i}`}
      paragraph={p}
      index={i}
      pieces={pieces}
      mode={mode}
      selectedStart={touchesSelection?activeSelection.sourceStart:-1}
      selectedEnd={touchesSelection?activeSelection.sourceEnd:-1}
      waitingForConvert={waitingForConvert}
      sentence={localSentence}
      imageMatches={imageMatches}
      highlightColor={highlightColor}
      readerClick={readerClick}
      paragraphTabStop={paragraphTabStop}
      openParagraph={openParagraph}
    />;
  });
}

export function readerClickedWord(event:MouseEvent<HTMLParagraphElement>,pieces:PolishWordPiece[]){
  const word=(event.target as HTMLElement).closest<HTMLButtonElement>('.word-token');
  const token=word?pieces[Number(word.dataset.wordIndex)]?.token:undefined;
  return {word,token};
}
