import {AiModelSelect} from './AiModelSelect';
import {useId} from 'react';
import type {ReadingAiSettings} from '../types/ai-settings-type';
import '../styles/ai-model-choice.css';
export function AiModelChoice({settings,disabled=false,onChange}:{settings:ReadingAiSettings;disabled?:boolean;onChange:(patch:Partial<ReadingAiSettings>)=>void}){
 const id=useId(),mode=settings.modelMode??'fixed',auto=mode==='auto';
 return <div className="ai-model-choice">
  <span id={id}>Cách chọn model</span>
  <div className="ai-model-modes" role="group" aria-labelledby={id}>
   <button type="button" aria-pressed={auto} disabled={disabled} onClick={()=>onChange({modelMode:'auto',fallbackModels:[]})}>Tự động hạ model</button>
   <button type="button" aria-pressed={!auto} disabled={disabled} onClick={()=>onChange({modelMode:'fixed',fallbackModels:[]})}>Cố định model</button>
  </div>
  <p id={id+'-hint'} className="muted">{auto?(settings.autoModels?'Tự chọn bậc model theo bộ đệm dịch sẵn và hạ theo thứ tự model đang bật trong Cài đặt → Dịch AI.':'Nếu model ưu tiên gặp lỗi có thể phục hồi, tự chuyển sang model dự phòng.'):'Luôn dùng model bạn chọn. Khi lỗi, đổi key hoặc chờ rồi thử lại cùng model.'}</p>
  {(!auto||!settings.autoModels)&&<label>{auto?'Model ưu tiên':'Model cố định'}<AiModelSelect aria-label="Model" aria-describedby={id+'-hint'} value={settings.model} disabled={disabled} onChange={e=>onChange({model:e.target.value,modelMode:mode,fallbackModels:[]})}/></label>}
  <small className="muted">Giữ các chương đã dịch xong; dùng nút “Dịch lại” nếu muốn dịch lại chương hiện tại theo model mới.</small>
 </div>;
}
