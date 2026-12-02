import {useEffect,useRef} from 'react';
import {useSurface} from '../../../shared/surface/SurfaceContext';
import type {ReaderAction, ReaderActionId} from './useReaderActions';

export interface UseReaderHotkeysOptions {
  actions: Record<ReaderActionId, ReaderAction>;
  hasBlockingOverlay: boolean;
  hasChapterOverlay?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('input,textarea,select,[contenteditable]')) {
    return true;
  }
  return false;
}

/**
 * Web-only keyboard shortcuts for Reader.
 * Escape is intentionally left to `src/core/back-stack.ts`.
 */
export function useReaderHotkeys({actions, hasBlockingOverlay, hasChapterOverlay = false}: UseReaderHotkeysOptions) {
  const {surface} = useSurface();
  const stateRef = useRef({actions, hasBlockingOverlay, hasChapterOverlay});
  stateRef.current = {actions, hasBlockingOverlay, hasChapterOverlay};

  useEffect(() => {
    if (surface !== 'web') return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;

      const {actions: current, hasBlockingOverlay: blocked, hasChapterOverlay: chapterBlocked} = stateRef.current;
      if (blocked || document.querySelector('.overlay, .adaptive-scrim, .adaptive-dock-scrim')) return;

      if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
        event.preventDefault();
        current.help.onRun();
        return;
      }

      if (event.shiftKey) return;

      const lower = event.key.toLowerCase();

      if (event.key === 'ArrowLeft') {
        if (chapterBlocked || current.prevChapter.disabled) return;
        event.preventDefault();
        current.prevChapter.onRun();
        return;
      }
      if (event.key === 'ArrowRight') {
        if (chapterBlocked || current.nextChapter.disabled) return;
        event.preventDefault();
        current.nextChapter.onRun();
        return;
      }
      if (event.key === '[' || lower === 't') {
        event.preventDefault();
        current.toc.onRun();
        return;
      }
      if (event.key === ']' || lower === 'a') {
        event.preventDefault();
        current.ai.onRun();
        return;
      }
      if (lower === 'l') {
        if (current.listen.disabled) return;
        event.preventDefault();
        current.listen.onRun();
        return;
      }
      if (lower === 's') {
        event.preventDefault();
        current.display.onRun();
        return;
      }
      if (lower === 'n') {
        event.preventDefault();
        current.names.onRun();
        return;
      }
      if (event.key === '1') {
        event.preventDefault();
        current.modeRaw.onRun();
        return;
      }
      if (event.key === '2') {
        if (current.modeConvert.disabled) return;
        event.preventDefault();
        current.modeConvert.onRun();
        return;
      }
      if (event.key === '3') {
        event.preventDefault();
        current.modeAi.onRun();
        return;
      }
      if (lower === 'f') {
        event.preventDefault();
        current.toggleChrome.onRun();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [surface]);
}
