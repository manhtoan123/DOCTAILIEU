import {useEffect,useRef} from 'react';
import {BACK_PRIORITY,useBackHandler} from '../../../core/back-stack';
import {
  AiPanelContent,
  type AiJobView,
  type AiPanelContentProps,
  type AiPrewarmChapterView,
  type ChapterModelView,
} from './AiPanelContent';

export type {ChapterModelView, AiPrewarmChapterView, AiJobView};

interface Props extends AiPanelContentProps {
  onClose: () => void;
}

export function AiPanel({onClose, ...contentProps}: Props) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useBackHandler(true, BACK_PRIORITY.PANEL, () => {
    closeRef.current();
    return true;
  });
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('header button')?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [contentProps.bookId]);

  return (
    <section
      ref={panel}
      id="reader-ai"
      data-ptr-block="true"
      className="reader-panel reader-panel-ai ai-compact"
      role="dialog"
      aria-label="Dịch AI"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header>
        <strong>Dịch AI</strong>
        <button aria-label="Ẩn Dịch AI" onClick={onClose}>
          ×
        </button>
      </header>
      <AiPanelContent {...contentProps}/>
    </section>
  );
}
