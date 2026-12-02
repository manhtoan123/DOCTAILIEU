import type {ReactNode} from 'react';
import {useSurface} from '../../../shared/surface/SurfaceContext';
import type {AiChapterView} from '../../ai/types/ai-chapter-view';
import type {SpeechState} from '../../tts/services/tts';
import type {AiPanelContentProps} from '../../ai/components/AiPanelContent';
import type {ReaderAction, ReaderActionId, ReaderModeKind, ReaderToolKind} from '../hooks/useReaderActions';
import type {ReaderTocContentProps, TocChapter} from './ReaderTocContent';
import {ReaderAppChrome} from './ReaderAppChrome';
import {ReaderWebChrome} from './ReaderWebChrome';

export interface ReaderChromeProps {
  bookId: string;
  bookTitle: string;
  bookDisplayTitle?: string;
  chapterId: string;
  chapterTitle: string;
  chapterDisplayTitle?: string;
  chapterIndex: number;
  chapters: TocChapter[];
  skipConvert: boolean;
  backLabel: string;
  backHref: string;
  onBackNavigate: () => void;
  onBookInfoNavigate: () => void;
  actions: Record<ReaderActionId, ReaderAction>;
  mode: ReaderModeKind;
  tool: ReaderToolKind;
  onCloseTool: () => void;
  onSelectTool: (tool: ReaderToolKind) => void;
  focusMode: boolean;
  onExitFocus: () => void;
  chromeVisible: boolean;
  onHideChrome: () => void;
  onShowChrome: () => void;
  scrollProgress: number;
  speech: SpeechState;
  pendingAiListen: string;
  cursorResumable: boolean;
  nextAi: AiChapterView;
  tocOpen: boolean;
  onCloseToc: () => void;
  tocProps: Omit<ReaderTocContentProps, 'onClose' | 'showCloseButton'>;
  namePanelOpen: boolean;
  namePanelTitle: string;
  onCloseNamePanel: () => void;
  renderNamesContent: () => ReactNode;
  renderDisplayContent: () => ReactNode;
  renderSpeechContent: () => ReactNode;
  renderHelpContent: () => ReactNode;
  aiPanelProps: AiPanelContentProps;
  onSelectChapter: (id: string) => void;
  webBarPosition?: 'top' | 'bottom';
  webQuickToolsPosition?: 'bar' | 'right';
}

export function ListenTriggerSvg({
  pendingAiListen,
  speech,
  cursorResumable,
}: {
  pendingAiListen: string;
  speech: SpeechState;
  cursorResumable: boolean;
}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      {pendingAiListen || speech === 'loading' ? (
        <>
          <circle cx="12" cy="12" r="9"/>
          <path d="M12 6v6l4 2"/>
        </>
      ) : speech === 'playing' ? (
        <path d="M8 5v14M16 5v14"/>
      ) : speech === 'paused' || cursorResumable ? (
        <path d="m8 5 11 7-11 7Z"/>
      ) : (
        <>
          <path d="M4 14v-3a8 8 0 0 1 16 0v3"/>
          <rect x="3" y="12" width="5" height="9" rx="2"/>
          <rect x="16" y="12" width="5" height="9" rx="2"/>
        </>
      )}
    </svg>
  );
}

export function SettingsTriggerSvg() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3"/>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
    </svg>
  );
}

export interface ReaderLayoutProps extends ReaderChromeProps {
  proseOrEpub: ReactNode;
}

/**
 * CRITICAL ANTI-UNMOUNT CONTRACT:
 * Always renders one stable `.reader-layout > .reader-canvas` subtree so
 * `<ReaderProse>` / `<EpubFrame>` never unmount on resize, surface swap, or chrome toggles.
 */
export function ReaderLayout({proseOrEpub, ...chromeProps}: ReaderLayoutProps) {
  const {surface} = useSurface();
  const webBar = chromeProps.webBarPosition === 'bottom' ? 'bottom' : 'top';
  const webQuick = chromeProps.webQuickToolsPosition === 'right' ? 'right' : 'bar';
  return (
    <div
      className="reader-layout"
      data-surface={surface}
      data-chrome={chromeProps.chromeVisible && !chromeProps.focusMode ? 'visible' : 'hidden'}
      data-web-bar={webBar}
      data-web-quick={webQuick}
    >
      <div className="reader-canvas">{proseOrEpub}</div>
      {surface === 'app' ? <ReaderAppChrome {...chromeProps}/> : <ReaderWebChrome {...chromeProps}/>}
    </div>
  );
}
