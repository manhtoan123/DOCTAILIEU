import {useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode} from 'react';
import {BACK_PRIORITY, useBackHandler} from '../../core/back-stack';
import {useSurface} from './SurfaceContext';

export interface AdaptivePanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  id?: string;
  kind?: string;
  className?: string;
  role?: string;
  ariaLabel?: string;
  nonModal?: boolean;
  sheetHeight?: string;
  sheetMaxHeight?: string;
  side?: 'left' | 'right';
  pinned?: boolean;
  onTogglePin?: () => void;
  width?: number;
  onResizeWidth?: (width: number) => void;
  backPriority?: number;
  children: ReactNode;
}

const MIN_DOCK_WIDTH = 280;
const MAX_DOCK_WIDTH = 720;

function clampWidth(width: number): number {
  return Math.min(MAX_DOCK_WIDTH, Math.max(MIN_DOCK_WIDTH, Math.round(width)));
}

export function AdaptivePanel({
  open,
  onClose,
  title,
  id,
  kind = 'panel',
  className = '',
  role = 'dialog',
  ariaLabel,
  nonModal = false,
  sheetHeight,
  sheetMaxHeight,
  side = 'right',
  pinned = false,
  onTogglePin,
  width,
  onResizeWidth,
  backPriority = BACK_PRIORITY.PANEL,
  children,
}: AdaptivePanelProps) {
  const {isApp, surface} = useSurface();
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const resizeRef = useRef(onResizeWidth);
  resizeRef.current = onResizeWidth;
  const [viewportHeight, setViewportHeight] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.visualViewport?.height ?? null;
  });

  const backActive = open && (isApp || !pinned);
  useBackHandler(backActive, backPriority, () => {
    closeRef.current();
    return true;
  });

  useEffect(() => {
    if (!open || !isApp || typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setViewportHeight(Math.round(vv.height));
    update();
    vv.addEventListener('resize', update);
    return () => vv.removeEventListener('resize', update);
  }, [open, isApp]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const firstButton = panelRef.current?.querySelector<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)');
    firstButton?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open || !isApp || !nonModal || typeof document === 'undefined') return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest('.app-top-bar, .app-right-rail, .app-tts-mini-player, [role="dialog"]')) return;
      closeRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, isApp, nonModal]);

  if (!open) return null;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    }
  };

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width ?? panelRef.current?.getBoundingClientRect().width ?? 360;
    const onMove = (moveEvent: PointerEvent) => {
      const delta = side === 'right' ? startX - moveEvent.clientX : moveEvent.clientX - startX;
      resizeRef.current?.(clampWidth(startWidth + delta));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    const current = width ?? panelRef.current?.getBoundingClientRect().width ?? 360;
    const step = 24;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      resizeRef.current(clampWidth(current + (side === 'right' ? step : -step)));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      resizeRef.current(clampWidth(current + (side === 'right' ? -step : step)));
    }
  };

  if (isApp) {
    const viewportCap = viewportHeight ? `${Math.max(240, viewportHeight - 16)}px` : undefined;
    const maxHeight = sheetMaxHeight && viewportCap
      ? `min(${sheetMaxHeight}, ${viewportCap})`
      : (sheetMaxHeight ?? viewportCap);
    const sheetStyle = {
      ...(sheetHeight ? {'--adaptive-sheet-h': sheetHeight, height: sheetHeight} : {}),
      ...(maxHeight ? {maxHeight} : {}),
    } as React.CSSProperties;

    return (
      <>
        {!nonModal && (
          <div
            className="adaptive-scrim"
            data-ptr-block="true"
            aria-hidden="true"
            onClick={() => closeRef.current()}
          />
        )}
        <section
          ref={panelRef}
          id={id}
          data-surface={surface}
          data-kind={kind}
          data-ptr-block="true"
          className={`adaptive-sheet ${nonModal ? 'is-non-modal' : 'is-modal'}${className ? ` ${className}` : ''}`}
          role={role}
          aria-modal={nonModal ? undefined : true}
          aria-label={ariaLabel ?? title}
          style={sheetStyle}
          onKeyDown={handleKeyDown}
        >
          <div className="adaptive-sheet-handle" aria-hidden="true"/>
          <header className="adaptive-sheet-header">
            <strong>{title}</strong>
            <button
              type="button"
              className="adaptive-sheet-close"
              onClick={() => closeRef.current()}
              aria-label={`Ẩn ${title}`}
              title={`Ẩn ${title}`}
            >
              ×
            </button>
          </header>
          <div className="adaptive-sheet-body" data-ptr-block="true">
            {children}
          </div>
        </section>
      </>
    );
  }

  const dockStyle = width ? ({width: `${clampWidth(width)}px`} as React.CSSProperties) : undefined;

  return (
    <>
      {!pinned && !nonModal && (
        <div
          className="adaptive-dock-scrim"
          data-ptr-block="true"
          aria-hidden="true"
          onClick={() => closeRef.current()}
        />
      )}
      <section
        ref={panelRef}
        id={id}
        data-surface={surface}
        data-kind={kind}
        data-ptr-block="true"
        className={`adaptive-dock side-${side} ${pinned ? 'is-pinned' : 'is-unpinned'}${className ? ` ${className}` : ''}`}
        role={role}
        aria-modal={!pinned && !nonModal ? true : undefined}
        aria-label={ariaLabel ?? title}
        style={dockStyle}
        onKeyDown={handleKeyDown}
      >
        {onResizeWidth && (
          <div
            className="adaptive-dock-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label={`Thay đổi chiều rộng ${title}`}
            tabIndex={0}
            onPointerDown={handleResizePointerDown}
            onKeyDown={handleResizeKeyDown}
          />
        )}
        <header className="adaptive-dock-header">
          <strong>{title}</strong>
          <div className="adaptive-dock-actions">
            {onTogglePin && (
              <button
                type="button"
                className="adaptive-dock-pin"
                aria-pressed={pinned}
                aria-label={pinned ? `Bỏ ghim ${title}` : `Ghim ${title}`}
                onClick={onTogglePin}
              >
                {pinned ? 'Bỏ ghim' : 'Ghim'}
              </button>
            )}
            <button
              type="button"
              className="adaptive-dock-close"
              onClick={() => closeRef.current()}
              aria-label={`Ẩn ${title}`}
              title={`Ẩn ${title}`}
            >
              ×
            </button>
          </div>
        </header>
        <div className="adaptive-dock-body">
          {children}
        </div>
      </section>
    </>
  );
}
