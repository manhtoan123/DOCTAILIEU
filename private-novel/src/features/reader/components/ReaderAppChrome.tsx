import {BACK_PRIORITY,useBackHandler} from '../../../core/back-stack';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import {AdaptivePanel} from '../../../shared/surface/AdaptivePanel';
import {AiPanelContent} from '../../ai/components/AiPanelContent';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
import {readerRoutePath} from '../services/reader-route';
import {ListenTriggerSvg, SettingsTriggerSvg, type ReaderChromeProps} from './ReaderLayout';
import {ReaderTocContent} from './ReaderTocContent';

export function ReaderAppChrome({
  bookId,
  chapterTitle,
  chapterDisplayTitle,
  chapterIndex,
  chapters,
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
  onExitFocus,
  chromeVisible,
  onHideChrome,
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
  useBackHandler(chromeVisible || focusMode, BACK_PRIORITY.CHROME, () => {
    if (focusMode) {
      onExitFocus();
      return true;
    }
    if (chromeVisible) {
      onHideChrome();
      return true;
    }
    return false;
  });

  const maxIndex = Math.max(0, chapters.length - 1);
  const currentPos = Math.min(maxIndex, Math.max(0, chapterIndex));

  const listeningActive =
    Boolean(pendingAiListen) || speech === 'playing' || speech === 'paused' || speech === 'loading';
  const showChrome = chromeVisible && !focusMode;
  const isBottomBar = webBarPosition === 'bottom';
  const isRightRail = webQuickToolsPosition === 'right';
  const overlayOpen = Boolean(tool || tocOpen || namePanelOpen);
  const rightRailRetracted = isRightRail && (focusMode || overlayOpen || (!chromeVisible && !listeningActive));
  const prewarmState =
    nextAi.content === 'complete'
      ? 'ready'
      : nextAi.phase === 'running'
        ? 'loading'
        : nextAi.phase === 'needs_config'
          ? 'waiting'
          : nextAi.phase;

  return (
    <>
      <header
        data-ptr-block="true"
        data-position={webBarPosition}
        data-right-rail={isRightRail ? 'true' : undefined}
        className={`reader-header app-top-bar${showChrome ? '' : ' is-hidden'}`}
      >
        <NavigationLink
          className="app-back-link"
          href={backHref}
          aria-label={backLabel}
          title={backLabel}
          onNavigate={onBackNavigate}
        >
          ←
        </NavigationLink>
        <NavigationLink
          className="app-top-title"
          href={readerRoutePath({kind: 'book', bookId})}
          title="Mở thông tin truyện"
          onNavigate={onBookInfoNavigate}
        >
          <ConvertedTitle
            text={chapterTitle || 'Đang mở…'}
            bookId={bookId}
            displayTitle={chapterDisplayTitle}
            skipConvert={skipConvert}
          />
        </NavigationLink>
        <div className="app-bar-actions">
          <button
            type="button"
            className="names-trigger"
            aria-label={actions.names.ariaLabel}
            aria-expanded={actions.names.expanded}
            title="Name riêng"
            onClick={actions.names.onRun}
          >
            ✎
          </button>
          <button
            type="button"
            className="toc-quick-trigger"
            aria-label={actions.toc.ariaLabel}
            aria-expanded={actions.toc.expanded}
            title={actions.toc.title}
            onClick={actions.toc.onRun}
          >
            ☰
          </button>
          {!isRightRail && (
            <>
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
                title="Cài đặt hiển thị"
                onClick={actions.display.onRun}
              >
                <SettingsTriggerSvg/>
              </button>
            </>
          )}
        </div>
        <div className="reader-scroll-progress" aria-hidden="true">
          <span style={{width: `${Math.min(100, Math.max(0, scrollProgress))}%`}}/>
        </div>
      </header>

      {listeningActive && tool !== 'speech' && (
        <div
          data-ptr-block="true"
          className={`app-tts-mini-player${isBottomBar && showChrome ? ' with-chrome' : ''}`}
          role="region"
          aria-label="Trình phát audio thu gọn"
        >
          <button
            type="button"
            className="app-tts-mini-play"
            aria-label={speech === 'playing' ? 'Tạm dừng mini-player' : 'Tiếp tục mini-player'}
            onClick={actions.listen.onRun}
          >
            {speech === 'playing' ? 'Ⅱ' : speech === 'loading' || pendingAiListen ? '…' : '▶'}
          </button>
          <button
            type="button"
            className="app-tts-mini-label"
            aria-label="Mở bảng Nghe sách"
            onClick={() => onSelectTool('speech')}
          >
            <span>
              {pendingAiListen || speech === 'loading'
                ? 'Đang tải giọng đọc…'
                : speech === 'playing'
                  ? `Đang nghe · Ch. ${currentPos + 1}`
                  : `Tạm dừng · Ch. ${currentPos + 1}`}
            </span>
          </button>
          <button
            type="button"
            className="app-tts-mini-stop"
            aria-label={actions.stopListen.ariaLabel}
            title="Dừng đọc"
            onClick={actions.stopListen.onRun}
          >
            ■
          </button>
        </div>
      )}

      {isRightRail && (
        <div
          data-ptr-block="true"
          data-active={listeningActive ? 'true' : undefined}
          data-bar-shown={isBottomBar && showChrome ? 'true' : undefined}
          className={`floating-tools web-quick-tools web-right-rail app-right-rail${rightRailRetracted ? ' is-retracted' : ''}`}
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
            title="Cài đặt hiển thị"
            onClick={actions.display.onRun}
          >
            <SettingsTriggerSvg/>
          </button>
        </div>
      )}

      <AdaptivePanel
        open={tocOpen}
        onClose={onCloseToc}
        title="Mục lục"
        kind="toc"
        sheetHeight="85dvh"
        nonModal={false}
      >
        <ReaderTocContent {...tocProps} onClose={onCloseToc} showCloseButton/>
      </AdaptivePanel>

      <AdaptivePanel
        open={tool === 'settings'}
        onClose={onCloseTool}
        title="Cài đặt hiển thị"
        id="reader-settings"
        kind="settings"
        className="reader-panel reader-panel-settings"
        sheetMaxHeight="min(46dvh, 380px)"
        nonModal={true}
      >
        <div className="reader-panel-body">{renderDisplayContent()}</div>
      </AdaptivePanel>

      <AdaptivePanel
        open={tool === 'ai'}
        onClose={onCloseTool}
        title="Dịch AI"
        id="reader-ai"
        kind="ai"
        className="reader-panel reader-panel-ai ai-compact"
        nonModal={false}
      >
        <AiPanelContent {...aiPanelProps}/>
      </AdaptivePanel>

      <AdaptivePanel
        open={tool === 'speech'}
        onClose={onCloseTool}
        title="Nghe sách"
        id="reader-speech"
        kind="speech"
        className="reader-panel reader-panel-speech"
        nonModal={true}
      >
        <div className="reader-panel-body">{renderSpeechContent()}</div>
      </AdaptivePanel>

      <AdaptivePanel
        open={tool === 'help'}
        onClose={onCloseTool}
        title="Hướng dẫn thao tác"
        id="reader-help"
        kind="help"
        className="reader-panel reader-panel-help"
        sheetHeight="70dvh"
        nonModal={false}
      >
        <div className="reader-panel-body">{renderHelpContent()}</div>
      </AdaptivePanel>

      <AdaptivePanel
        open={namePanelOpen}
        onClose={onCloseNamePanel}
        title={namePanelTitle}
        id="reader-names"
        kind="names"
        className="reader-panel reader-panel-names"
        sheetHeight="92dvh"
        nonModal={false}
      >
        <div className="reader-panel-body">{renderNamesContent()}</div>
      </AdaptivePanel>
    </>
  );
}
