import '../styles/library-management.css';

interface Props {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}

export function LibrarySelectionOverlay({label,checked,disabled,onChange}:Props){
  return <label className="library-select">
    <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={onChange}/>
  </label>;
}
