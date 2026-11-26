import {useRef, type ReactNode} from 'react';
import '../styles/name-discovery.css';

export function ReaderAiToolPanel({title, className, closeLabel, closeDisabled, onClose, toolbar, children}: {
  title: string;
  className?: string;
  closeLabel: string;
  closeDisabled: boolean;
  onClose: () => void;
  toolbar: ReactNode;
  children: ReactNode;
}) {
  return <section className={className ? `${className} name-discovery` : 'name-discovery'} aria-label={title}>
    <header>
      <strong>{title}</strong>
      <button className="name-discovery-icon" type="button" aria-label={closeLabel} disabled={closeDisabled} onClick={onClose}>×</button>
    </header>
    <div className="name-discovery-toolbar">{toolbar}</div>
    {children}
  </section>;
}

export function ReaderAiResultFilters({label, placeholder, query, onQuery, selected, onlySelected, onToggle}: {
  label: string;
  placeholder: string;
  query: string;
  onQuery: (value: string) => void;
  selected: number;
  onlySelected: boolean;
  onToggle: () => void;
}) {
  const search = useRef<HTMLInputElement>(null);
  return <div className="name-discovery-filters">
    <div className="name-discovery-search">
      <input ref={search} type="search" aria-label={label} placeholder={placeholder} value={query}
        onChange={event => onQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || !query) return;
          event.preventDefault();
          event.stopPropagation();
          onQuery('');
        }}/>
      {query && <button className="name-discovery-icon" type="button" aria-label="Xóa bộ lọc"
        onMouseDown={event => event.preventDefault()}
        onClick={() => {search.current?.focus(); onQuery('');}}>×</button>}
    </div>
    <button type="button" aria-pressed={onlySelected} onClick={onToggle}>Đã chọn ({selected})</button>
  </div>;
}
