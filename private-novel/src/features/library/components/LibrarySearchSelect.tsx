import {useId,useRef,useState,type KeyboardEvent} from 'react';
import {normalizeLibrarySearch} from '../services/library-search';

interface Option {value:string;label:string;keywords?:string;always?:boolean}
interface Props {
  label:string;
  ariaLabel?:string;
  value:string;
  options:Option[];
  disabled?:boolean;
  onChange:(value:string)=>void;
}

export function LibrarySearchSelect({label,ariaLabel,value,options,disabled,onChange}:Props){
  const id=useId(),listId=id+'-options';
  const input=useRef<HTMLInputElement>(null),list=useRef<HTMLUListElement>(null);
  const [open,setOpen]=useState(false),[query,setQuery]=useState<string>(),[active,setActive]=useState(-1);
  const expanded=open&&!disabled;
  const selected=options.find(option=>option.value===value);
  const needle=normalizeLibrarySearch(query??'');
  const matches=expanded?options.filter(option=>!needle||!option.always&&normalizeLibrarySearch(`${option.label} ${option.keywords??''}`).includes(needle)):[];
  const activeOption=matches[active];
  function close(){setOpen(false);setQuery(undefined);setActive(-1);}
  function choose(option:Option){
    if(input.current?.matches(':disabled'))return;
    close();
    if(option.value!==value)onChange(option.value);
  }
  function keyDown(event:KeyboardEvent<HTMLInputElement>){
    if(event.nativeEvent.isComposing)return;
    if(event.key==='Escape'&&expanded){event.preventDefault();event.stopPropagation();close();return;}
    if(event.key==='Enter'&&expanded){
      event.preventDefault();
      if(activeOption)choose(activeOption);
      else if(matches.length===1)choose(matches[0]);
      return;
    }
    if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
    event.preventDefault();
    const down=event.key==='ArrowDown';
    const last=(expanded?matches:options).length-1;
    const next=active<0?(down?0:last):Math.min(last,Math.max(0,active+(down?1:-1)));
    setOpen(true);setActive(next);
    requestAnimationFrame(()=>list.current?.children[next]?.scrollIntoView({block:'nearest'}));
  }
  return <div className="library-search-select">
    <label htmlFor={id}>{label}</label>
    <div className="library-search-select-control">
      <input ref={input} id={id} role="combobox" aria-label={ariaLabel} aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded?listId:undefined} aria-activedescendant={activeOption?`${listId}-${active}`:undefined}
        value={query??selected?.label??''} disabled={disabled} placeholder="Nhập tên để chọn…" autoComplete="off"
        onFocus={event=>{setOpen(true);event.currentTarget.select();}}
        onClick={()=>setOpen(true)} onBlur={close} onKeyDown={keyDown}
        onChange={event=>{setQuery(event.target.value);setOpen(true);setActive(-1);}}/>
      <span aria-hidden="true" className="library-search-select-arrow">▾</span>
      {expanded&&<div className="library-search-select-popup">
        <ul ref={list} id={listId} role="listbox" aria-label={ariaLabel??label}>
          {matches.map((option,index)=><li key={option.value} id={`${listId}-${index}`} role="option"
            aria-selected={activeOption?index===active:option.value===value}
            onMouseDown={event=>event.preventDefault()} onClick={()=>choose(option)}>{option.label}</li>)}
        </ul>
        {!matches.length&&<p className="muted" role="status">Không tìm thấy mục phù hợp.</p>}
      </div>}
    </div>
  </div>;
}
