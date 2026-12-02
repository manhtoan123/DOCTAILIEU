import {useState,type ReactNode} from 'react';
import {NavigationLink} from '../components/NavigationLink';
import {useSurface} from './SurfaceContext';

const RAIL_COLLAPSED_KEY='web-rail-collapsed';

export interface AppShellCloudBadge {
  label:string;
  tone?:'ok'|'busy'|'warn';
}

export interface AppShellLayoutProps {
  tab:'library'|'translate'|'settings';
  darkRoom:boolean;
  detailOpen:boolean;
  hasLibraryBackground:boolean;
  libraryBackgroundUrl?:string;
  cloudBadge?:AppShellCloudBadge;
  onNavigateHomeRoom:()=>void;
  onNavigateLibrary:()=>void;
  onNavigateTranslate:()=>void;
  onNavigateSettings:()=>void;
  children:ReactNode;
}

export function AppShellLayout({
  tab,
  darkRoom,
  detailOpen,
  hasLibraryBackground,
  libraryBackgroundUrl,
  cloudBadge,
  onNavigateHomeRoom,
  onNavigateLibrary,
  onNavigateTranslate,
  onNavigateSettings,
  children,
}:AppShellLayoutProps){
  const {surface}=useSurface();
  const [railCollapsed,setRailCollapsed]=useState(()=>{
    try{return localStorage.getItem(RAIL_COLLAPSED_KEY)==='1';}
    catch{return false;}
  });

  const toggleRail=()=>{
    setRailCollapsed(prev=>{
      const next=!prev;
      try{localStorage.setItem(RAIL_COLLAPSED_KEY,next?'1':'0');}catch{}
      return next;
    });
  };

  return (
    <div
      data-surface={surface}
      data-detail-open={detailOpen?'true':undefined}
      data-rail-collapsed={surface==='web'&&railCollapsed?'true':undefined}
      className={`shell ${hasLibraryBackground?'has-library-background':''}`}
      style={libraryBackgroundUrl?{backgroundImage:`url("${libraryBackgroundUrl}")`}:undefined}
    >
      <header className="sidebar">
        <div className="sidebar-brand-row">
          <NavigationLink
            className="brand"
            href="/"
            aria-label={darkRoom?'Về Thư phòng':'Thư phòng'}
            title={darkRoom?'Về Thư phòng':'Thư phòng'}
            onNavigate={onNavigateHomeRoom}
          >
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <path d="M5 9c7-3 12-2 15 1 3-3 8-4 15-1v23c-7-3-12-2-15 1-3-3-8-4-15-1z"/>
              <path d="M20 10v23"/>
            </svg>
            <span>Thư phòng</span>
          </NavigationLink>
          {surface==='web'&&(
            <button
              type="button"
              className="rail-toggle"
              aria-expanded={!railCollapsed}
              aria-label={railCollapsed?'Mở rộng thanh điều hướng':'Thu gọn thanh điều hướng'}
              title={railCollapsed?'Mở rộng thanh điều hướng':'Thu gọn thanh điều hướng'}
              onClick={toggleRail}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {railCollapsed
                  ?<path d="m9 6 6 6-6 6"/>
                  :<path d="m15 6-6 6 6 6"/>}
              </svg>
            </button>
          )}
        </div>
        <nav aria-label="Điều hướng chính" data-ptr-block="true">
          <button
            type="button"
            className={tab==='library'?'active':''}
            aria-current={tab==='library'?'page':undefined}
            title={darkRoom?'Phòng tối':'Tủ sách'}
            onClick={onNavigateLibrary}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22.5V5.5Z"/>
              <path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>
            </svg>
            <span className="nav-label">Tủ sách</span>
          </button>
          <button
            type="button"
            className={tab==='translate'?'active':''}
            aria-current={tab==='translate'?'page':undefined}
            title="Dịch tạm"
            onClick={onNavigateTranslate}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/>
            </svg>
            <span className="nav-label">Dịch tạm</span>
          </button>
          <button
            type="button"
            className={tab==='settings'?'active':''}
            aria-current={tab==='settings'?'page':undefined}
            title="Cài đặt"
            onClick={onNavigateSettings}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>
            </svg>
            <span className="nav-label">Cài đặt</span>
          </button>
        </nav>
        {surface==='web'&&cloudBadge&&(
          <div className="rail-cloud-status" data-tone={cloudBadge.tone??'ok'} title={cloudBadge.label} role="status" aria-live="polite">
            <span className="rail-cloud-dot" aria-hidden="true"/>
            <span className="rail-cloud-label">{cloudBadge.label}</span>
          </div>
        )}
      </header>
      <div className="shell-body">
        <main className="workspace">{children}</main>
      </div>
    </div>
  );
}
