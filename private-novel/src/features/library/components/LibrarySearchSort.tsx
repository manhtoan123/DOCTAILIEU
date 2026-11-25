import {useId,useState} from 'react';
import type {SortOptionItem} from '../services/library-sort';

interface LibrarySearchSortProps<T extends string> {
  value:string;
  onChange:(value:string)=>void;
  ariaLabel:string;
  placeholder:string;
  inputClassName?:string;
  className?:string;
  sort:T;
  options:readonly SortOptionItem<T>[];
  onSortChange:(value:T)=>void;
  sortLabel?:string;
}

export function LibrarySearchSort<T extends string>({
  value,
  onChange,
  ariaLabel,
  placeholder,
  inputClassName='search',
  className='',
  sort,
  options,
  onSortChange,
  sortLabel='Sắp xếp',
}:LibrarySearchSortProps<T>){
  const [open,setOpen]=useState(false);
  const panelId=useId();
  const activeOption=options.find(option=>option.value===sort);
  const hasCustomSort=sort!=='default';

  return <div className={`library-search-sort${className?` ${className}`:''}`}>
    <div className="library-search-box">
      <input
        className={inputClassName}
        type="search"
        aria-label={ariaLabel}
        value={value}
        onChange={event=>onChange(event.target.value)}
        placeholder={placeholder}
      />
      <button
        type="button"
        className="library-sort-toggle"
        aria-label={open?'Thu gọn cài đặt sắp xếp':'Mở cài đặt sắp xếp'}
        aria-expanded={open}
        aria-controls={panelId}
        data-active={hasCustomSort||undefined}
        title={hasCustomSort&&activeOption?`${sortLabel}: ${activeOption.label}`:'Cài đặt sắp xếp'}
        onClick={()=>setOpen(prev=>!prev)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 5h18l-7 8v5l-4 2v-7L3 5z"/>
        </svg>
      </button>
    </div>
    {open&&<div id={panelId} className="library-sort-panel" role="region" aria-label="Cài đặt sắp xếp">
      <span className="library-sort-heading">{sortLabel}</span>
      <div className="library-sort-options" role="group" aria-label={sortLabel}>
        {options.map(option=><button
          key={option.value}
          type="button"
          aria-pressed={sort===option.value}
          onClick={()=>onSortChange(option.value)}
        >{option.label}</button>)}
      </div>
    </div>}
  </div>;
}
