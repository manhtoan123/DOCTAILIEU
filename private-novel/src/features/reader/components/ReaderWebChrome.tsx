import {useEffect,useRef,useState} from 'react';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import {AdaptivePanel} from '../../../shared/surface/AdaptivePanel';
import {AiPanelContent} from '../../ai/components/AiPanelContent';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
import {readerRoutePath} from '../services/reader-route';
import type {ReaderToolKind} from '../hooks/useReaderActions';
import {ListenTriggerSvg, SettingsTriggerSvg, type ReaderChromeProps} from './ReaderLayout';
import {ReaderTocContent} from './ReaderTocContent';

const TOC_PIN_KEY = 'reader-web-toc-pin';
const TOC_WIDTH_KEY = 'reader-web-toc-width';
const TOOLS_PIN_KEY = 'reader-web-tools-pin';
const TOOLS_WIDTH_KEY = 'reader-web-tools-width';

function readBoolPref(key: string, fallback = false): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return fallback;
  }
}

function readWidthPref(key: string, fallback: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    return Number.isFinite(raw) && raw >= 280 && raw <= 720 ? raw : fallback;
  } catch {
    return fallback;
  }
}

export function ReaderWebChrome({
  bookId,
  bookTitle,
  bookDisplayTitle,
  chapterId,
  chapterTitle,
  chapterDisplayTitle,
  skipConvert,
  backLabel,
  backHref,
  onBackNavigate,
  onBookInfoNavigate,
  actions,
  tool,
  onCloseTool,
  onSelectTool,
  focusMode,
  chromeVisible,
  scrollProgress,
  speech,
  pendingAiListen,
  cursorResumable,
  nextAi,
  tocOpen,
  onCloseToc,
  tocProps,
  namePanelOpen,
  namePanelTitle,
  onCloseNamePanel,
  renderNamesContent,
  renderDisplayContent,
  renderSpeechContent,
  renderHelpContent,
  aiPanelProps,
  webBarPosition = 'top',
  webQuickToolsPosition = 'bar',
}: ReaderChromeProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [hoverBarEdge, setHoverBarEdge] = useState(false);
  const [hoverRightEdge, setHoverRightEdge] = useState(false);
  const [tocPinned, setTocPinned] = useState(() => readBoolPref(TOC_PIN_KEY, false));
  const [tocWidth, setTocWidth] = useState(() => readWidthPref(TOC_WIDTH_KEY, 320));
  const [rightPinned, setRightPinned] = useState(() => readBoolPref(TOOLS_PIN_KEY, false));
  const [rightWidth, setRightWidth] = useState(() => readWidthPref(TOOLS_WIDTH_KEY, 370));
  const moreRef = useRef<HTMLDetailsElement>(null);

  const isBottomBar = webBarPosition === 'bottom';
  const isRightRail = webQuickToolsPosition === 'right';

  const listeningActive =
    Boolean(pendingAiListen) || speech === 'playing' || speech === 'paused' || speech === 'loading';
  const rightOpen = tool !== '' || namePanelOpen;
  const activeRightTab: Exclude<ReaderToolKind, ''> | 'names' = namePanelOpen
    ? 'names'
    : tool || 'ai';

  const barLocked =
    tocOpen || rightOpen || moreOpen || hoverBarEdge || listeningActive || chromeVisible;
  const barShown = !focusMode && (chromeVisible || tocOpen || rightOpen || moreOpen || hoverBarEdge || listeningActive);
  const rightRailRetracted =
    isRightRail && (focusMode || rightOpen || (!chromeVisible && !hoverRightEdge && !listeningActive));

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const distBarEdge = isBottomBar ? window.innerHeight - event.clientY : event.clientY;
      if (distBarEdge <= 52) {
        setHoverBarEdge(true);
      } else if (distBarEdge > 88) {
        setHoverBarEdge(false);
      }
      if (isRightRail) {
        const distRight = window.innerWidth - event.clientX;
        const distBottom = window.innerHeight - event.clientY;
        if (distRight <= 110 && distBottom <= 280) {
          setHoverRightEdge(true);
        } else if (distRight > 160 || distBottom > 340) {
          setHoverRightEdge(false);
        }
      }
    };
    window.addEventListener('pointermove', onMove, {passive: true});
    return () => window.removeEventListener('pointermove', onMove);
  }, [isBottomBar, isRightRail]);

  useEffect(() => {
    if (!isRightRail) setHoverRightEdge(false);
  }, [isRightRail]);

  useEffect(() => {
    if (!chromeVisible) {
      setHoverBarEdge(false);
      setHoverRightEdge(false);
    }
  }, [chromeVisible]);

  const toggleTocPin = () => {
    setTocPinned(prev => {
      const next = !prev;
      try {
        localStorage.setItem(TOC_PIN_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const updateTocWidth = (next: number) => {
    setTocWidth(next);
    try {
      localStorage.setItem(TOC_WIDTH_KEY, String(next));
    } catch {
      /* ignore */
    }
  };

  const toggleRightPin = () => {
    setRightPinned(prev => {
      const next = !prev;
      try {
        localStorage.setItem(TOOLS_PIN_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const updateRightWidth = (next: number) => {
    setRightWidth(next);
    try {
      localStorage.setItem(TOOLS_WIDTH_KEY, String(next));
    } catch {
      /* ignore */
    }
  };

  const closeMore = () => {
    moreRef.current?.removeAttribute('open');
    setMoreOpen(false);
  };

  const prewarmState =
    nextAi.content === 'complete'
      ? 'ready'
      : nextAi.phase === 'running'
        ? 'loading'
        : nextAi.phase === 'needs_config'
          ? 'waiting'
          : nextAi.phase;

  const rightTitle =
    activeRightTab === 'ai'
      ? 'Dịch AI'
      : activeRightTab === 'settings'
        ? 'Cài đặt hiển thị'
        : activeRightTab === 'speech'
          ? 'Nghe sách'
          : activeRightTab === 'names'
            ? namePanelTitle
            : 'Hướng dẫn thao tác';

  const closeRight = () => {
    if (namePanelOpen) onCloseNamePanel();
    if (tool) onCloseTool();
  };

  const switchRightTab = (next: Exclude<ReaderToolKind, ''> | 'names') => {
    if (next === 'names') {
      if (!namePanelOpen) actions.names.onRun();
      return;
    }
    if (namePanelOpen) onCloseNamePanel();
    onSelectTool(next);
  };

  return (
    <>
      <AdaptivePanel
        open={tocOpen}
        onClose={onCloseToc}
        title="Mục lục"
        kind="toc"
        className="reader-dock-toc"
        side="left"
        pinned={tocPinned}
        onTogglePin={toggleTocPin}
        width={tocWidth}
        onResizeWidth={updateTocWidth}
      >
        <ReaderTocContent {...tocProps} onClose={onCloseToc} showCloseButton/>
      </AdaptivePanel>

      <header
        data-ptr-block="true"
        data-position={webBarPosition}
        data-locked={barLocked ? 'true' : undefined}
        className={`reader-header web-reader-topbar${barShown ? '' : ' is-autohidden'}`}
        onMouseEnter={() => setHoverBarEdge(true)}
        onMouseLeave={() => setHoverBarEdge(false)}
      >
        <div className="reader-book-heading web-book-heading">
          <h1>
            <NavigationLink
              className="web-book-title-link"
              href={backHref}
              title={backLabel || 'Về tủ truyện'}
              aria-label="Về tủ truyện"
              onNavigate={onBackNavigate}
            >
              <ConvertedTitle
                text={bookTitle}
                bookId={bookId}
                displayTitle={bookDisplayTitle}
                skipConvert={skipConvert}
              />
            </NavigationLink>
          </h1>
          <NavigationLink
            className="chapter-title-menu"
            href={readerRoutePath({kind: 'book', bookId})}
            aria-label="Mở thông tin và mục lục truyện"
            onNavigate={onBookInfoNavigate}
          >
            <ConvertedTitle
              text={chapterTitle || 'Đang mở…'}
              bookId={bookId}
              displayTitle={chapterDisplayTitle}
              skipConvert={skipConvert}
            />
          </NavigationLink>
        </div>

        <div className="reader-actions web-reader-actions">
          <div className="segmented reader-modes" role="group" aria-label="Bản đọc và dịch">
            <button
              aria-pressed={actions.modeConvert.pressed}
              disabled={actions.modeConvert.disabled}
              title={actions.modeConvert.title}
              onClick={actions.modeConvert.onRun}
            >
              {actions.modeConvert.label}
            </button>
            <button aria-pressed={actions.modeRaw.pressed} onClick={actions.modeRaw.onRun}>
              {actions.modeRaw.label}
            </button>
            <button
              aria-pressed={actions.modeAi.pressed}
              title={actions.modeAi.title}
              onClick={actions.modeAi.onRun}
            >
              {actions.modeAi.label}
            </button>
          </div>
          <details
            ref={moreRef}
            className="reader-more"
            onToggle={e => setMoreOpen(e.currentTarget.open)}
          >
            <summary>Công cụ ▾</summary>
            <div>
              <button
                disabled={actions.polish.disabled}
                title={actions.polish.title}
                onClick={() => {
                  closeMore();
                  actions.polish.onRun();
                }}
              >
                {actions.polish.label}
              </button>
              <button
                disabled={actions.discoverNames.disabled}
                onClick={() => {
                  closeMore();
                  actions.discoverNames.onRun();
                }}
              >
                {actions.discoverNames.label}
              </button>
              <button
                disabled={actions.qaCheck.disabled}
                title={actions.qaCheck.title}
                onClick={() => {
                  closeMore();
                  actions.qaCheck.onRun();
                }}
              >
                {actions.qaCheck.label}
              </button>
              <button
                disabled={actions.editChapter.disabled}
                onClick={() => {
                  closeMore();
                  actions.editChapter.onRun();
                }}
              >
                {actions.editChapter.label}
              </button>
              <button
                disabled={actions.exportTxt.disabled}
                onClick={() => {
                  closeMore();
                  actions.exportTxt.onRun();
                }}
              >
                {actions.exportTxt.label}
              </button>
              <button
                onClick={() => {
                  closeMore();
                  actions.help.onRun();
                }}
              >
                {actions.help.label}
              </button>
            </div>
          </details>
        </div>

        {isRightRail ? (
          <div className="web-bar-utility-tools" data-ptr-block="true">
            <button
              type="button"
              className="toc-quick-trigger"
              aria-label={actions.toc.ariaLabel}
              aria-expanded={actions.toc.expanded}
              title="Mục lục ([ / T)"
              onClick={actions.toc.onRun}
            >
              ☰
            </button>
            <button
              type="button"
              className="help-quick-trigger"
              aria-label="Phím tắt đọc truyện"
              aria-expanded={actions.help.expanded}
              title="Phím tắt & hướng dẫn (?)"
              onClick={actions.help.onRun}
            >
              ?
            </button>
          </div>
        ) : (
          <div className="floating-tools web-quick-tools" data-ptr-block="true">
            <button
              type="button"
              className="toc-quick-trigger"
              aria-label={actions.toc.ariaLabel}
              aria-expanded={actions.toc.expanded}
              title="Mục lục ([ / T)"
              onClick={actions.toc.onRun}
            >
              ☰
            </button>
            {listeningActive && (
              <button
                type="button"
                className="stop-listen-trigger"
                aria-label={actions.stopListen.ariaLabel}
                title="Dừng đọc"
                onClick={actions.stopListen.onRun}
              >
                ■
              </button>
            )}
            <button
              type="button"
              className="ai-trigger"
              data-prewarm={prewarmState}
              aria-describedby="reader-prewarm-status"
              aria-label={actions.ai.ariaLabel}
              aria-expanded={actions.ai.expanded}
              title={actions.ai.title}
              onClick={actions.ai.onRun}
            >
              ⚙ AI
              {actions.ai.badge && (
                <span className="prewarm-badge" aria-hidden="true">
                  {actions.ai.badge}
                </span>
              )}
            </button>
            <span id="reader-prewarm-status" className="prewarm-description" role="status">
              {nextAi.label}
            </span>
            <button
              type="button"
              className="listen-trigger"
              aria-label={actions.listen.ariaLabel}
              aria-pressed={actions.listen.pressed}
              data-state={pendingAiListen ? 'waiting' : speech}
              title={actions.listen.title}
              data-resume={cursorResumable ? 'true' : undefined}
              disabled={actions.listen.disabled}
              onClick={actions.listen.onRun}
            >
              <ListenTriggerSvg
                pendingAiListen={pendingAiListen}
                speech={speech}
                cursorResumable={cursorResumable}
              />
            </button>
            <button
              type="button"
              className="settings-trigger"
              aria-label={actions.display.ariaLabel}
              aria-expanded={actions.display.expanded}
              aria-controls="reader-settings"
              title="Cài đặt hiển thị (S)"
              onClick={actions.display.onRun}
            >
              <SettingsTriggerSvg/>
            </button>
            <button
              type="button"
              className="help-quick-trigger"
              aria-label="Phím tắt đọc truyện"
              aria-expanded={actions.help.expanded}
              title="Phím tắt & hướng dẫn (?)"
              onClick={actions.help.onRun}
            >
              ?
            </button>
          </div>
        )}

        <div className="reader-scroll-progress" aria-hidden="true">
          <span style={{width: `${Math.min(100, Math.max(0, scrollProgress))}%`}}/>
        </div>
      </header>

      {isRightRail && (
        <div
          className={`floating-tools web-quick-tools web-right-rail${rightRailRetracted ? ' is-retracted' : ''}`}
          data-ptr-block="true"
          data-active={listeningActive ? 'true' : undefined}
          data-bar-shown={isBottomBar && barShown ? 'true' : undefined}
          onMouseEnter={() => setHoverRightEdge(true)}
          onMouseLeave={() => setHoverRightEdge(false)}
        >
          {listeningActive && (
            <button
              type="button"
              className="stop-listen-trigger"
              aria-label={actions.stopListen.ariaLabel}
              title="Dừng đọc"
              onClick={actions.stopListen.onRun}
            >
              ■
            </button>
          )}
          <button
            type="button"
            className="ai-trigger"
            data-prewarm={prewarmState}
            aria-describedby="reader-prewarm-status"
            aria-label={actions.ai.ariaLabel}
            aria-expanded={actions.ai.expanded}
            title={actions.ai.title}
            onClick={actions.ai.onRun}
          >
            ⚙ AI
            {actions.ai.badge && (
              <span className="prewarm-badge" aria-hidden="true">
                {actions.ai.badge}
              </span>
            )}
          </button>
          <span id="reader-prewarm-status" className="prewarm-description" role="status">
            {nextAi.label}
          </span>
          <button
            type="button"
            className="listen-trigger"
            aria-label={actions.listen.ariaLabel}
            aria-pressed={actions.listen.pressed}
            data-state={pendingAiListen ? 'waiting' : speech}
            title={actions.listen.title}
            data-resume={cursorResumable ? 'true' : undefined}
            disabled={actions.listen.disabled}
            onClick={actions.listen.onRun}
          >
            <ListenTriggerSvg
              pendingAiListen={pendingAiListen}
              speech={speech}
              cursorResumable={cursorResumable}
            />
          </button>
          <button
            type="button"
            className="settings-trigger"
            aria-label={actions.display.ariaLabel}
            aria-expanded={actions.display.expanded}
            aria-controls="reader-settings"
            title="Cài đặt hiển thị (S)"
            onClick={actions.display.onRun}
          >
            <SettingsTriggerSvg/>
          </button>
        </div>
      )}

      <AdaptivePanel
        open={rightOpen}
        onClose={closeRight}
        title={rightTitle}
        id={`reader-${activeRightTab}`}
        kind={activeRightTab}
        className={`reader-panel reader-panel-${activeRightTab}${activeRightTab === 'ai' ? ' ai-compact' : ''}`}
        nonModal={activeRightTab === 'settings' || activeRightTab === 'speech'}
        side="right"
        pinned={rightPinned}
        onTogglePin={toggleRightPin}
        width={rightWidth}
        onResizeWidth={updateRightWidth}
      >
        <div className="web-dock-tabs" role="tablist" aria-label="Bảng công cụ đọc">
          {(
            [
              ['ai', 'Dịch AI'],
              ['speech', 'Nghe TTS'],
              ['settings', 'Hiển thị Aa'],
              ['names', 'Name'],
              ['help', 'Hướng dẫn'],
            ] as const
          ).map(([tabId, label]) => (
            <button
              key={tabId}
              type="button"
              role="tab"
              aria-selected={activeRightTab === tabId}
              onClick={() => switchRightTab(tabId)}
            >
              {label}
            </button>
          ))}
        </div>
        {activeRightTab === 'ai' ? (
          <AiPanelContent {...aiPanelProps}/>
        ) : (
          <div className="reader-panel-body">
            {activeRightTab === 'settings' && renderDisplayContent()}
            {activeRightTab === 'speech' && renderSpeechContent()}
            {activeRightTab === 'names' && renderNamesContent()}
            {activeRightTab === 'help' && renderHelpContent()}
          </div>
        )}
      </AdaptivePanel>
    </>
  );
}
