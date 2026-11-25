import {useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {db} from '../../../core/db';
import {PromptStockPanel,type PromptStockPanelProps} from './PromptStockPanel';
import PolishSettings from './PolishSettings';
import NameDiscoverySettings from './NameDiscoverySettings';
import WordLookupSettings from './WordLookupSettings';
import {AiFallbackOrderSettings} from './AiFallbackOrderSettings';
import {AiKeySettings} from './AiKeySettings';
import {queueAiSettings} from '../services/ai-settings';
import {normalizePrewarmCount,type PrewarmChapterCount} from '../services/ai-prewarm-queue';
import {normalizeAiBufferTier,type AiBufferTierConfig} from '../services/ai-buffer-tier';
import {AiModelSelect} from './AiModelSelect';
import type {AiModelId} from '../types/ai-models';
import '../styles/ai-settings-workspace.css';

const sections=['Prompt Dịch','Convert & Name','Model & API keys'] as const;
const PREWARM_OPTIONS:readonly PrewarmChapterCount[]=[1,2,3];

function AiPrewarmCountSettings({notify}:{notify?:(message:string)=>void}){
  const stored=useLiveQuery(()=>db.settings.get('reader-options'),[]);
  const raw=stored?.value as {preloadAiCount?:unknown;aiBufferTier?:unknown}|undefined;
  const count=normalizePrewarmCount(raw?.preloadAiCount);
  const tier=normalizeAiBufferTier(raw?.aiBufferTier);
  const [saving,setSaving]=useState(false);
  async function saveOptions(patch:Record<string,unknown>,message:string){
    if(saving)return;
    setSaving(true);
    try{
      await queueAiSettings('reader-options',async()=>{
        const old=(await db.settings.get('reader-options'))?.value as object|undefined;
        await db.settings.put({key:'reader-options',value:{autoNext:true,preloadAi:true,...old,...patch}});
      });
      notify?.(message);
    }catch{notify?.('Không lưu được cài đặt dịch sẵn.');}
    finally{setSaving(false);}
  }
  const updateTier=(patch:Partial<AiBufferTierConfig>,message:string)=>void saveOptions({aiBufferTier:{...tier,...patch}},message);
  return <section className="panel" aria-labelledby="ai-prewarm-count-title">
    <h3 id="ai-prewarm-count-title">Hàng đợi dịch sẵn chương kế tiếp</h3>
    <p className="muted">Dịch sẵn tuần tự tối đa số chương đã chọn khi bật <strong>Dịch sẵn chương sau</strong> trong khung đọc.</p>
    <div className="segmented" role="group" aria-label="Số chương dịch sẵn kế tiếp">
      {PREWARM_OPTIONS.map(option=><button key={option} type="button" disabled={saving} aria-pressed={count===option} onClick={()=>{if(option!==count)void saveOptions({preloadAiCount:option},`Đã đặt dịch sẵn nối tiếp ${option} chương kế tiếp.`);}}>{option} chương</button>)}
    </div>
    <label className="ai-preload-toggle" style={{marginTop:12}}>
      <span>Tự động nâng/hạ bậc model theo bộ đệm (chế độ Tự động)</span>
      <input type="checkbox" role="switch" aria-label="Tự động nâng hạ bậc model theo bộ đệm" checked={tier.enabled} disabled={saving} onChange={e=>updateTier({enabled:e.target.checked},e.target.checked?'Đã bật tự động chọn bậc model theo bộ đệm.':'Đã tắt tự động chọn bậc model theo bộ đệm.')}/>
    </label>
    {tier.enabled&&<div style={{display:'grid',gap:8,marginTop:8,gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))'}}>
      <label>Đệm đầy (2+ chương sẵn)<AiModelSelect aria-label="Model khi đệm đầy" value={tier.high} disabled={saving} onChange={e=>updateTier({high:e.target.value as AiModelId},'Đã lưu model bậc Đệm đầy.')}/></label>
      <label>Đệm vừa (1 chương sẵn)<AiModelSelect aria-label="Model khi đệm vừa" value={tier.mid} disabled={saving} onChange={e=>updateTier({mid:e.target.value as AiModelId},'Đã lưu model bậc Đệm vừa.')}/></label>
      <label>Đệm cạn (chương đang đọc / N+1)<AiModelSelect aria-label="Model khi đệm cạn" value={tier.fast} disabled={saving} onChange={e=>updateTier({fast:e.target.value as AiModelId},'Đã lưu model bậc Đệm cạn.')}/></label>
    </div>}
    <p className="muted" style={{marginTop:6}}>Ở hàng đợi dịch sẵn, mỗi bậc cố định đúng model đã chọn và tự thử lại liên tục (không dùng model dự phòng); khi bạn chuyển chương làm bộ đệm giảm bậc, hệ thống tự đổi sang model của bậc tương ứng.</p>
  </section>;
}

export function AiSettingsWorkspace(props:PromptStockPanelProps){
  const [section,setSection]=useState<typeof sections[number]>('Prompt Dịch');
  return <div className="ai-settings-workspace">
    <nav className="ai-settings-nav" aria-label="Cấu hình dịch AI">
      {sections.map(label=><button key={label} aria-pressed={section===label} onClick={()=>setSection(label)}>{label}</button>)}
    </nav>
    <div hidden={section!=='Prompt Dịch'}><PromptStockPanel key={props.initialBookId||'global'} {...props}/></div>
    <div hidden={section!=='Convert & Name'} className="ai-tool-settings"><PolishSettings/><NameDiscoverySettings/><WordLookupSettings/></div>
    <div hidden={section!=='Model & API keys'}><AiPrewarmCountSettings notify={props.notify}/><AiFallbackOrderSettings notify={props.notify}/><section className="panel"><AiKeySettings/></section></div>
  </div>;
}
