import {useState} from 'react';
import {uid} from '../../../core/domain';
import {
  TTS_PRONUNCIATION_MAX_ENTRIES,
  TTS_PRONUNCIATION_MAX_SOURCE,
  TTS_PRONUNCIATION_MAX_SPOKEN,
  normalizePronunciationSource,
  type TtsPronunciationEntry,
} from '../services/tts-speech-profile';

interface Props {
  entries:readonly TtsPronunciationEntry[];
  onChange:(next:TtsPronunciationEntry[])=>void;
}

export function TtsPronunciationEditor({entries,onChange}:Props){
  const [source,setSource]=useState('');
  const [spoken,setSpoken]=useState('');
  const [editingId,setEditingId]=useState('');
  const [error,setError]=useState('');

  function resetForm(){
    setSource('');
    setSpoken('');
    setEditingId('');
    setError('');
  }

  function submit(){
    const cleanSource=source.trim();
    const cleanSpoken=spoken.trim();
    if(!cleanSource||!cleanSpoken){
      setError('Nhập đủ từ gốc và cách đọc.');
      return;
    }
    if(/[\r\n]/.test(cleanSource)||/[\r\n]/.test(cleanSpoken)||cleanSource.length>TTS_PRONUNCIATION_MAX_SOURCE||cleanSpoken.length>TTS_PRONUNCIATION_MAX_SPOKEN){
      setError(`Mỗi mục nằm trên một dòng (tối đa ${TTS_PRONUNCIATION_MAX_SOURCE} / ${TTS_PRONUNCIATION_MAX_SPOKEN} ký tự).`);
      return;
    }
    const norm=normalizePronunciationSource(cleanSource);
    const duplicate=entries.find(e=>e.id!==editingId&&normalizePronunciationSource(e.source)===norm);
    if(duplicate){
      setError(`Từ “${duplicate.source}” đã có trong từ điển phát âm.`);
      return;
    }
    if(!editingId&&entries.length>=TTS_PRONUNCIATION_MAX_ENTRIES){
      setError(`Từ điển phát âm tối đa ${TTS_PRONUNCIATION_MAX_ENTRIES} mục.`);
      return;
    }
    const next=editingId
      ?entries.map(e=>e.id===editingId?{...e,source:cleanSource,spoken:cleanSpoken}:e)
      :[...entries,{id:uid(),source:cleanSource,spoken:cleanSpoken}];
    onChange(next);
    resetForm();
  }

  function startEdit(entry:TtsPronunciationEntry){
    setEditingId(entry.id);
    setSource(entry.source);
    setSpoken(entry.spoken);
    setError('');
  }

  function remove(id:string){
    if(editingId===id)resetForm();
    onChange(entries.filter(e=>e.id!==id));
  }

  return <details className="tts-pronunciation-details">
    <summary>Từ điển phát âm ({entries.length})</summary>
    <div className="tts-pronunciation-body">
      <p className="muted tts-pronunciation-hint">Chỉ đổi chuỗi gửi đọc TTS, không sửa chữ hiển thị hay Name.</p>
      <div className="tts-pronunciation-form">
        <input
          type="text"
          aria-label="Từ gốc cần đổi phát âm"
          placeholder="Từ gốc (vd: HP, Lv.1)"
          value={source}
          onChange={e=>{setSource(e.target.value);if(error)setError('');}}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();submit();}}}
        />
        <input
          type="text"
          aria-label="Cách đọc TTS"
          placeholder="Cách đọc (vd: máu, cấp một)"
          value={spoken}
          onChange={e=>{setSpoken(e.target.value);if(error)setError('');}}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();submit();}}}
        />
        <div className="tts-pronunciation-form-actions">
          <button type="button" className="primary" onClick={submit}>{editingId?'Lưu mục':'Thêm'}</button>
          {editingId&&<button type="button" onClick={resetForm}>Hủy</button>}
        </div>
      </div>
      {error&&<p className="tts-pronunciation-error" role="alert">{error}</p>}
      {entries.length>0?<ul className="tts-pronunciation-list" aria-label="Danh sách từ điển phát âm">
        {entries.map(entry=><li key={entry.id} className="tts-pronunciation-row">
          <span className="tts-pronunciation-pair"><strong>{entry.source}</strong><span className="muted" aria-hidden="true">→</span><span>{entry.spoken}</span></span>
          <span className="tts-pronunciation-row-actions">
            <button type="button" aria-label={`Sửa phát âm ${entry.source}`} onClick={()=>startEdit(entry)}>Sửa</button>
            <button type="button" aria-label={`Xóa phát âm ${entry.source}`} onClick={()=>remove(entry.id)}>×</button>
          </span>
        </li>)}
      </ul>:<p className="muted tts-pronunciation-empty">Chưa có mục phát âm nào.</p>}
    </div>
  </details>;
}
