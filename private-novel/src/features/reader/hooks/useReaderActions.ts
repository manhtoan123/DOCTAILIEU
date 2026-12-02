import {useMemo} from 'react';
import type {AiChapterView} from '../../ai/types/ai-chapter-view';
import type {SpeechState} from '../../tts/services/tts';

export type ReaderToolKind = '' | 'settings' | 'speech' | 'help' | 'ai';
export type ReaderModeKind = 'raw' | 'convert' | 'ai';

export type ReaderActionId =
  | 'toc'
  | 'listen'
  | 'stopListen'
  | 'display'
  | 'ai'
  | 'names'
  | 'prevChapter'
  | 'nextChapter'
  | 'modeRaw'
  | 'modeConvert'
  | 'modeAi'
  | 'polish'
  | 'discoverNames'
  | 'qaCheck'
  | 'editChapter'
  | 'exportTxt'
  | 'help'
  | 'toggleChrome';

export interface ReaderAction {
  id: ReaderActionId;
  label: string;
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  badge?: string;
  onRun: () => void;
}

export interface UseReaderActionsInput {
  mode: ReaderModeKind;
  tool: ReaderToolKind;
  tocOpen: boolean;
  namePanelOpen: boolean;
  chromeVisible: boolean;
  canPrevious: boolean;
  canNext: boolean;
  canListen: boolean;
  pendingAiListen: string;
  speech: SpeechState;
  cursorResumable: boolean;
  nextAi: AiChapterView;
  clearingPolish: boolean;
  waitingForConvert: boolean;
  hasRenderedText: boolean;
  hasChapter: boolean;
  hasChapterText: boolean;
  namesReady: boolean;
  canQa?: boolean;
  onOpenToc: () => void;
  onListen: () => void;
  onStopListen: () => void;
  onToggleDisplay: () => void;
  onToggleAi: () => void;
  onToggleNames: () => void;
  onPreviousChapter: () => void;
  onNextChapter: () => void;
  onModeRaw: () => void;
  onModeConvert: () => void;
  onModeAi: () => void;
  onPolish: () => void;
  onDiscoverNames: () => void;
  onQaCheck?: () => void;
  onEditChapter: () => void;
  onExportTxt: () => void;
  onHelp: () => void;
  onToggleChrome: () => void;
}

export function useReaderActions(input: UseReaderActionsInput): Record<ReaderActionId, ReaderAction> {
  const {
    mode,
    tool,
    tocOpen,
    namePanelOpen,
    chromeVisible,
    canPrevious,
    canNext,
    canListen,
    pendingAiListen,
    speech,
    cursorResumable,
    nextAi,
    clearingPolish,
    waitingForConvert,
    hasRenderedText,
    hasChapter,
    hasChapterText,
    namesReady,
    canQa,
    onOpenToc,
    onListen,
    onStopListen,
    onToggleDisplay,
    onToggleAi,
    onToggleNames,
    onPreviousChapter,
    onNextChapter,
    onModeRaw,
    onModeConvert,
    onModeAi,
    onPolish,
    onDiscoverNames,
    onQaCheck,
    onEditChapter,
    onExportTxt,
    onHelp,
    onToggleChrome,
  } = input;

  return useMemo(() => {
    const listeningActive = Boolean(pendingAiListen) || speech === 'playing' || speech === 'paused' || speech === 'loading';
    const listenTitle = pendingAiListen
      ? 'Dừng chờ bản AI'
      : speech === 'loading'
        ? 'Tạm dừng tải'
        : speech === 'playing'
          ? 'Tạm dừng nghe'
          : speech === 'paused' || cursorResumable
            ? 'Tiếp tục nghe'
            : 'Nghe sách';
    const aiBadge =
      nextAi.content === 'complete' || nextAi.phase !== 'idle'
        ? nextAi.content === 'complete'
          ? '✓'
          : nextAi.phase === 'stopped'
            ? '■'
            : '…'
        : undefined;

    return {
      toc: {
        id: 'toc',
        label: 'Mục lục',
        ariaLabel: 'Mở mục lục nhanh',
        title: 'Mục lục',
        expanded: tocOpen,
        onRun: onOpenToc,
      },
      listen: {
        id: 'listen',
        label: 'Nghe',
        ariaLabel: 'Nghe truyện nhanh',
        title: listenTitle,
        disabled: !canListen,
        pressed: listeningActive,
        onRun: onListen,
      },
      stopListen: {
        id: 'stopListen',
        label: 'Dừng đọc',
        ariaLabel: 'Dừng đọc nhanh',
        title: 'Dừng đọc',
        disabled: !listeningActive,
        onRun: onStopListen,
      },
      display: {
        id: 'display',
        label: 'Aa',
        ariaLabel: 'Cài đặt đọc truyện',
        title: 'Cài đặt hiển thị',
        expanded: tool === 'settings',
        onRun: onToggleDisplay,
      },
      ai: {
        id: 'ai',
        label: 'AI',
        ariaLabel: 'Tùy chỉnh prompt và model',
        title: `Tùy chỉnh prompt và model · ${nextAi.label}`,
        expanded: tool === 'ai',
        badge: aiBadge,
        onRun: onToggleAi,
      },
      names: {
        id: 'names',
        label: 'Name',
        ariaLabel: 'Quản lý Name',
        title: 'Quản lý Name',
        expanded: namePanelOpen,
        onRun: onToggleNames,
      },
      prevChapter: {
        id: 'prevChapter',
        label: 'Chương trước',
        ariaLabel: 'Chương trước nhanh',
        title: 'Chương trước',
        disabled: !canPrevious,
        onRun: onPreviousChapter,
      },
      nextChapter: {
        id: 'nextChapter',
        label: 'Chương sau',
        ariaLabel: 'Chương sau nhanh',
        title: 'Chương sau',
        disabled: !canNext,
        onRun: onNextChapter,
      },
      modeRaw: {
        id: 'modeRaw',
        label: 'Bản gốc',
        ariaLabel: 'Bản gốc',
        pressed: mode === 'raw' && tool !== 'ai',
        onRun: onModeRaw,
      },
      modeConvert: {
        id: 'modeConvert',
        label: 'Convert',
        ariaLabel: 'Convert',
        title: mode === 'convert' ? 'Bấm lần nữa để hủy cache trau chuốt chương này và đọc Convert thuần' : undefined,
        disabled: clearingPolish,
        pressed: mode === 'convert' && tool !== 'ai',
        onRun: onModeConvert,
      },
      modeAi: {
        id: 'modeAi',
        label: 'Dịch AI',
        ariaLabel: 'Dịch AI',
        title: mode === 'convert' ? 'Giữ Convert và dịch sẵn AI chương sau' : undefined,
        pressed: mode === 'ai',
        onRun: onModeAi,
      },
      polish: {
        id: 'polish',
        label: 'Trau chuốt bản Convert',
        ariaLabel: 'Trau chuốt bản Convert',
        title: mode !== 'convert' ? 'Chuyển sang bản Convert để trau chuốt' : undefined,
        disabled: clearingPolish || mode !== 'convert' || waitingForConvert || !hasRenderedText,
        onRun: onPolish,
      },
      discoverNames: {
        id: 'discoverNames',
        label: 'Tìm và dịch Name',
        ariaLabel: 'Tìm và dịch Name',
        disabled: !hasChapterText || !namesReady,
        onRun: onDiscoverNames,
      },
      qaCheck: {
        id: 'qaCheck',
        label: 'Kiểm tra bản dịch (QA)',
        ariaLabel: 'Kiểm tra bản dịch AI cục bộ',
        title: !canQa ? 'Mở bản dịch AI đã hoàn tất để kiểm tra' : undefined,
        disabled: !canQa || !onQaCheck,
        onRun: () => onQaCheck?.(),
      },
      editChapter: {
        id: 'editChapter',
        label: 'Sửa chương',
        ariaLabel: 'Sửa chương',
        disabled: !hasChapter,
        onRun: onEditChapter,
      },
      exportTxt: {
        id: 'exportTxt',
        label: 'Xuất TXT',
        ariaLabel: 'Xuất TXT',
        disabled: !hasChapter,
        onRun: onExportTxt,
      },
      help: {
        id: 'help',
        label: 'Hướng dẫn thao tác',
        ariaLabel: 'Hướng dẫn thao tác',
        title: 'Hướng dẫn thao tác',
        expanded: tool === 'help',
        onRun: onHelp,
      },
      toggleChrome: {
        id: 'toggleChrome',
        label: chromeVisible ? 'Thu gọn thanh công cụ' : 'Hiện thanh công cụ',
        ariaLabel: chromeVisible ? 'Thu gọn thanh công cụ đọc' : 'Hiện thanh công cụ đọc',
        pressed: !chromeVisible,
        onRun: onToggleChrome,
      },
    };
  }, [
    mode,
    tool,
    tocOpen,
    namePanelOpen,
    chromeVisible,
    canPrevious,
    canNext,
    canListen,
    pendingAiListen,
    speech,
    cursorResumable,
    nextAi.content,
    nextAi.phase,
    nextAi.label,
    clearingPolish,
    waitingForConvert,
    hasRenderedText,
    hasChapter,
    hasChapterText,
    namesReady,
    canQa,
    onOpenToc,
    onListen,
    onStopListen,
    onToggleDisplay,
    onToggleAi,
    onToggleNames,
    onPreviousChapter,
    onNextChapter,
    onModeRaw,
    onModeConvert,
    onModeAi,
    onPolish,
    onDiscoverNames,
    onQaCheck,
    onEditChapter,
    onExportTxt,
    onHelp,
    onToggleChrome,
  ]);
}
