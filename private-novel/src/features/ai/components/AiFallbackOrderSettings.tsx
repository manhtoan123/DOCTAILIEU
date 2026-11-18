import {useEffect,useRef,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {db} from '../../../core/db';
import {AI_MODELS} from '../types/ai-models';
import {AI_COMMON_SETTINGS_KEY} from '../types/ai-reader-settings';
import {AI_FALLBACK_SETTINGS_KEY,DEFAULT_AI_FALLBACK_ORDER,REQUESTED_AI_MODELS,normalizeAiFallbackOrder,readAiFallbackSettings,type AiFallbackSettings} from '../services/ai-fallback';
import {queueAiSettings} from '../services/ai-settings';
import '../styles/ai-fallback-order.css';

export function AiFallbackOrderSettings({notify}:{notify?:(message:string)=>void}){
 const stored=useLiveQuery(async()=>{
  const saved=readAiFallbackSettings((await db.settings.get(AI_FALLBACK_SETTINGS_KEY))?.value);
  if(saved)return saved;
  const common=(await db.settings.get(AI_COMMON_SETTINGS_KEY))?.value as {fallbackOrder?:unknown}|undefined;
  const order=normalizeAiFallbackOrder(common?.fallbackOrder);
  return {order,enabled:order.filter(id=>id!=='gemini-4-hydrogen')};
 });
 const [order,setOrder]=useState<string[]>([...DEFAULT_AI_FALLBACK_ORDER]),[dragging,setDragging]=useState(''),[dropTarget,setDropTarget]=useState('');
 const [saving,setSaving]=useState(false);
 const [enabled,setEnabled]=useState<string[]>([]);
 const orderRef=useRef(order);orderRef.current=order;
 const dragRef=useRef<{id:string;pointerId:number}|undefined>(undefined);
 useEffect(()=>{if(stored&&!dragRef.current){setOrder(stored.order);setEnabled(stored.enabled);}},[stored]);
 async function save(next:AiFallbackSettings){
  setSaving(true);setOrder(next.order);setEnabled(next.enabled);
  try{
   await queueAiSettings(AI_FALLBACK_SETTINGS_KEY,()=>db.settings.put({key:AI_FALLBACK_SETTINGS_KEY,value:next}));
   notify?.('Đã lưu danh sách model tự động.');
  }catch{if(stored){setOrder(stored.order);setEnabled(stored.enabled);}notify?.('Không lưu được danh sách model.');}
  finally{setSaving(false);}
 }
 function move(id:string,targetIndex:number){
  const next=[...orderRef.current],from=next.indexOf(id);if(from<0)return;
  next.splice(from,1);const to=from<targetIndex?targetIndex-1:targetIndex;next.splice(Math.max(0,Math.min(to,next.length)),0,id);orderRef.current=next;setOrder(next);
 }
 useEffect(()=>{
  if(!dragging)return;
  const onMove=(event:PointerEvent)=>{if(dragRef.current?.pointerId!==event.pointerId)return;const element=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-ai-model-id]'),target=element?.dataset.aiModelId;if(target&&target!==dragRef.current.id){const rect=element!.getBoundingClientRect(),after=event.clientY>rect.top+rect.height/2,index=orderRef.current.indexOf(target)+(after?1:0);setDropTarget(`${target}:${after?'after':'before'}`);move(dragRef.current.id,index);}};
  const onEnd=(event:PointerEvent)=>{
   if(dragRef.current?.pointerId!==event.pointerId)return;
   dragRef.current=undefined;setDragging('');setDropTarget('');
   if(!stored)return;
   if(event.type==='pointercancel')setOrder(stored.order);
   else if(orderRef.current.some((id,index)=>id!==stored.order[index]))void save({order:orderRef.current,enabled:stored.enabled});
  };
  window.addEventListener('pointermove',onMove);window.addEventListener('pointerup',onEnd);window.addEventListener('pointercancel',onEnd);
  return()=>{window.removeEventListener('pointermove',onMove);window.removeEventListener('pointerup',onEnd);window.removeEventListener('pointercancel',onEnd);};
 },[dragging]);
 const disabled=saving||!stored||!!dragging;
 function moveBy(index:number,offset:number){
  const next=[...order];
  const [id]=next.splice(index,1);
  next.splice(index+offset,0,id);
  void save({order:next,enabled});
 }
 return <section className="ai-fallback-order panel" aria-labelledby="ai-fallback-order-title">
  <header className="ai-fallback-order-heading"><div><h3 id="ai-fallback-order-title">Thứ tự model dự phòng</h3>
   <p className="muted">Giữ nút <strong>Kéo</strong> hoặc dùng mũi tên để đổi vị trí.</p></div><span className="ai-fallback-order-count">{enabled.length}/{order.length} bật</span></header>
  <p className="ai-fallback-order-usage">Sau khi lưu danh sách, chế độ Tự động hạ model sẽ thử các model đang bật từ trên xuống. Giữ ít nhất một model bật.</p>
  <button type="button" className="ai-fallback-order-preset" disabled={disabled} onClick={()=>void save({order:normalizeAiFallbackOrder(REQUESTED_AI_MODELS),enabled:[...REQUESTED_AI_MODELS]})}>Dùng dãy ưu tiên Hydrogen</button>
  <ol aria-label="Thứ tự model dự phòng">{order.map((id,index)=>{
   const model=AI_MODELS.find(item=>item.id===id);if(!model)return null;
   const checked=enabled.includes(id);
   const targetClass=dropTarget.startsWith(`${id}:`)?`drop-${dropTarget.split(':')[1]}`:'';
   return <li key={id} data-ai-model-id={id} className={[dragging===id?'is-dragging':'',targetClass].filter(Boolean).join(' ')}>
    <span className="ai-fallback-order-index">{index+1}.</span>
    <button type="button" className="ai-fallback-order-grip" disabled={saving||!stored} aria-label={`Giữ và kéo để sắp xếp ${model.label}`} title="Giữ nút này và kéo model đến vị trí mới" onPointerDown={event=>{if(event.button!==0||dragRef.current)return;event.preventDefault();dragRef.current={id,pointerId:event.pointerId};setDropTarget('');setDragging(id);event.currentTarget.setPointerCapture(event.pointerId);}}><span aria-hidden="true">⠿</span><span>Kéo</span></button>
    <span className="ai-fallback-order-label">{model.label}</span>
    <label className="ai-fallback-order-switch">
     <input type="checkbox" role="switch" aria-label={`Dùng ${model.label} trong chế độ tự động`} checked={checked} disabled={disabled||checked&&enabled.length===1} onChange={event=>void save({order,enabled:event.target.checked?[...enabled,id]:enabled.filter(modelId=>modelId!==id)})}/>
     <span aria-hidden="true">{checked?'Bật':'Tắt'}</span>
    </label>
    <span className="ai-fallback-order-controls"><button type="button" aria-label={`Đưa ${model.label} lên`} title="Đưa lên một vị trí" disabled={disabled||index===0} onClick={()=>moveBy(index,-1)}>↑</button><button type="button" aria-label={`Đưa ${model.label} xuống`} title="Đưa xuống một vị trí" disabled={disabled||index===order.length-1} onClick={()=>moveBy(index,1)}>↓</button></span>
   </li>;
  })}</ol>
 </section>;
}
