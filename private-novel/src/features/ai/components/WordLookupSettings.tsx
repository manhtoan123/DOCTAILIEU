import {useEffect,useRef,useState} from 'react';
import {db} from '../../../core/db';
import {errorText} from '../../../shared/components/common';
import {
  DEFAULT_GEMINI_WORD_LOOKUP_TEMPLATE,
  DEFAULT_GOOGLE_WORD_LOOKUP_TEMPLATE,
  DEFAULT_WORD_LOOKUP_SETTINGS,
  WORD_LOOKUP_SETTINGS_KEY,
  WORD_LOOKUP_TEMPLATE_MAX_CHARS,
  normalizeWordLookupSettings,
  type WordLookupSettings as WordLookupConfig,
  type WordLookupTarget,
} from '../../reader/services/word-tools';

export default function WordLookupSettings(){
  const [config,setConfig]=useState<WordLookupConfig>(DEFAULT_WORD_LOOKUP_SETTINGS);
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const baseline=useRef<unknown>(undefined);
  const draftRef=useRef<WordLookupConfig>(DEFAULT_WORD_LOOKUP_SETTINGS);
  draftRef.current=config;

  useEffect(()=>{
    let alive=true;
    const load=()=>void db.settings.get(WORD_LOOKUP_SETTINGS_KEY).then(row=>{
      if(!alive)return;
      const prev=normalizeWordLookupSettings(baseline.current);
      const dirty=loaded&&JSON.stringify(draftRef.current)!==JSON.stringify(prev);
      baseline.current=row?.value;
      if(!dirty)setConfig(normalizeWordLookupSettings(row?.value));
      setLoaded(true);
    }).catch(e=>{if(alive)setStatus(errorText(e));});
    load();
    const onSync=(event:Event)=>{
      const r=(event as CustomEvent).detail;
      if(r?.kind==='ai-tool-settings'&&r?.key==='word-lookup-settings')load();
    };
    window.addEventListener('shared-state-applied',onSync);
    return()=>{alive=false;window.removeEventListener('shared-state-applied',onSync);};
  },[loaded]);

  const activeTemplate=config.target==='gemini-web'?config.geminiTemplate:config.googleTemplate;

  function setTarget(target:WordLookupTarget){
    setConfig(old=>({...old,target}));
    setStatus('');
  }

  function setActiveTemplate(value:string){
    setConfig(old=>old.target==='gemini-web'?{...old,geminiTemplate:value}:{...old,googleTemplate:value});
    setStatus('');
  }

  function resetCurrentTemplate(){
    setConfig(old=>old.target==='gemini-web'
      ?{...old,geminiTemplate:DEFAULT_GEMINI_WORD_LOOKUP_TEMPLATE}
      :{...old,googleTemplate:DEFAULT_GOOGLE_WORD_LOOKUP_TEMPLATE});
    setStatus('Đã khôi phục mẫu mặc định vào bản nháp. Bấm Lưu để áp dụng.');
  }

  async function save(){
    if(!loaded||busy||!activeTemplate.trim())return;
    setBusy(true);
    setStatus('');
    try{
      if(config.googleTemplate.length>WORD_LOOKUP_TEMPLATE_MAX_CHARS||config.geminiTemplate.length>WORD_LOOKUP_TEMPLATE_MAX_CHARS){
        throw Error('Mẫu câu hỏi tra từ tối đa 8.000 ký tự.');
      }
      if(!config.googleTemplate.trim()||!config.geminiTemplate.trim()){
        throw Error('Mẫu câu hỏi tra từ không được để trống.');
      }
      const next:WordLookupConfig={
        target:config.target,
        googleTemplate:config.googleTemplate,
        geminiTemplate:config.geminiTemplate,
        includeContext:config.includeContext,
      };
      await db.transaction('rw',db.settings,async()=>{
        const current=(await db.settings.get(WORD_LOOKUP_SETTINGS_KEY))?.value;
        if(JSON.stringify(current)!==JSON.stringify(baseline.current)){
          throw Error('Cài đặt tra từ đã đổi ở cửa sổ khác. Tải lại trang trước khi lưu; bản đang soạn vẫn được giữ.');
        }
        await db.settings.put({key:WORD_LOOKUP_SETTINGS_KEY,value:next});
      });
      baseline.current=next;
      setStatus(next.target==='gemini-web'
        ?'Đã lưu cài đặt tra từ: nút ⌕ sẽ sao chép câu hỏi và mở Gemini web.'
        :'Đã lưu cài đặt tra từ: nút ⌕ sẽ mở thẳng Google chế độ AI.');
    }catch(e){
      setStatus(errorText(e));
    }finally{
      setBusy(false);
    }
  }

  return <section className="panel word-lookup-settings" aria-label="Cài đặt tra nghĩa cụm từ" id="word-lookup-settings">
    <h2>Tra nghĩa cụm từ (nút ⌕)</h2>
    <p>Áp dụng cho nút <strong>⌕</strong> trong khung Chỉnh Name của <strong>Reader</strong> và <strong>Dịch tạm</strong>. Giữ <strong>Google chế độ AI</strong> để mở tìm ngay, hoặc chọn <strong>Gemini web</strong> để tự sao chép câu hỏi chi tiết rồi mở Gemini.</p>
    <fieldset disabled={!loaded||busy}>
      <legend>Đích mở và mẫu câu hỏi</legend>
      <label>Đích mở khi bấm nút ⌕
        <select aria-label="Đích mở nút tra nghĩa" value={config.target} onChange={e=>setTarget(e.target.value as WordLookupTarget)}>
          <option value="google-ai">Google chế độ AI (mở tìm ngay)</option>
          <option value="gemini-web">Gemini web (sao chép &amp; mở Gemini)</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={config.includeContext} onChange={e=>{setConfig(old=>({...old,includeContext:e.target.checked}));setStatus('');}}/>
        Tự đính kèm đoạn ngữ cảnh &amp; Name đã lưu liên quan
      </label>
      <label>{config.target==='gemini-web'?'Mẫu câu hỏi Gemini web':'Mẫu câu hỏi Google chế độ AI'}
        <textarea
          aria-label="Mẫu câu hỏi tra nghĩa cụm từ"
          value={activeTemplate}
          onChange={e=>setActiveTemplate(e.target.value)}
          rows={config.target==='gemini-web'?12:3}
          maxLength={WORD_LOOKUP_TEMPLATE_MAX_CHARS}
          style={{width:'100%',boxSizing:'border-box'}}
        />
      </label>
      <p className="muted">Biến hỗ trợ: <code>{'{{word}}'}</code>, <code>{'{{hanviet}}'}</code>, <code>{'{{vietphrase}}'}</code>, <code>{'{{bookTitle}}'}</code>, <code>{'{{context}}'}</code>, <code>{'{{names}}'}</code>. Dòng chỉ chứa biến rỗng sẽ tự động bỏ qua.</p>
      <div className="word-lookup-actions">
        <button type="button" onClick={resetCurrentTemplate}>Khôi phục mặc định</button>
        <button type="button" className="primary" disabled={!activeTemplate.trim()} onClick={()=>void save()}>Lưu cài đặt tra từ</button>
      </div>
    </fieldset>
    {status&&<p role="status">{status}</p>}
  </section>;
}
