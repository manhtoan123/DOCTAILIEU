import type {SettingsGroup} from '../../reader/services/reader-route';

export type SettingsNavGroup=Exclude<SettingsGroup,'prompts'>;

export interface SettingsNavItem {
  id:SettingsNavGroup;
  label:string;
}

export const SETTINGS_NAV_ITEMS:readonly SettingsNavItem[]=[
  {id:'appearance',label:'Giao diện'},
  {id:'dictionary',label:'Từ điển'},
  {id:'names',label:'Name riêng'},
  {id:'ai',label:'Dịch AI & Prompt'},
  {id:'ai-log',label:'Nhật ký'},
  {id:'sync',label:'Đồng bộ'},
  {id:'cloud',label:'Kho & thiết bị'},
  {id:'backup',label:'Sao lưu'},
  {id:'about',label:'Thông tin'},
];

export function normalizeSettingsGroup(group:SettingsGroup):SettingsNavGroup{
  return group==='prompts'?'ai':group;
}

export function settingsGroupLabel(group:SettingsGroup):string{
  const normalized=normalizeSettingsGroup(group);
  return SETTINGS_NAV_ITEMS.find(item=>item.id===normalized)?.label??'Cài đặt';
}

export interface SettingsNavProps {
  activeGroup?:SettingsGroup|null;
  publicMode:boolean;
  variant:'menu'|'rail';
  onSelect:(group:SettingsNavGroup)=>void;
}

export function SettingsNav({activeGroup,publicMode,variant,onSelect}:SettingsNavProps){
  const normalizedActive=activeGroup?normalizeSettingsGroup(activeGroup):null;
  const visibleItems=publicMode
    ?SETTINGS_NAV_ITEMS.filter(item=>item.id!=='cloud'&&item.id!=='backup')
    :SETTINGS_NAV_ITEMS;

  return (
    <nav className={`settings-nav settings-nav-${variant}`} aria-label="Nhóm cài đặt">
      {visibleItems.map(item=>{
        const active=variant==='rail'&&normalizedActive===item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`settings-nav-item${active?' active':''}`}
            aria-current={active?'page':undefined}
            onClick={()=>onSelect(item.id)}
          >
            <span className="settings-nav-label">{item.label}</span>
            {variant==='menu'&&<span className="settings-nav-chevron" aria-hidden="true">›</span>}
          </button>
        );
      })}
    </nav>
  );
}
