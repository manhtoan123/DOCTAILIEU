import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  BACK_PRIORITY,
  clearBackStackForTest,
  dispatchBack,
  registerBackHandler,
} from '../src/core/back-stack';
import {handleAndroidBackEvent} from '../src/core/android-bridge';

describe('Android Back Stack', () => {
  afterEach(() => {
    clearBackStackForTest();
  });

  it('dispatches handlers by priority descending and LIFO within the same tier', () => {
    const order: string[] = [];
    const u1 = registerBackHandler(BACK_PRIORITY.SELECTION, () => {
      order.push('selection');
      return true;
    });
    const u2 = registerBackHandler(BACK_PRIORITY.PANEL, () => {
      order.push('panel-1');
      return true;
    });
    const u3 = registerBackHandler(BACK_PRIORITY.PANEL, () => {
      order.push('panel-2');
      return true;
    });
    const u4 = registerBackHandler(BACK_PRIORITY.WORD_POPUP, () => {
      order.push('word-popup');
      return true;
    });
    const u5 = registerBackHandler(BACK_PRIORITY.MODAL, () => {
      order.push('modal-1');
      return true;
    });
    const u6 = registerBackHandler(BACK_PRIORITY.MODAL, () => {
      order.push('modal-2');
      return true;
    });

    expect(dispatchBack()).toBe(true);
    u6();
    expect(dispatchBack()).toBe(true);
    u5();
    expect(dispatchBack()).toBe(true);
    u4();
    expect(dispatchBack()).toBe(true);
    u3();
    expect(dispatchBack()).toBe(true);
    u2();
    expect(dispatchBack()).toBe(true);
    u1();
    expect(dispatchBack()).toBe(false);

    expect(order).toEqual(['modal-2', 'modal-1', 'word-popup', 'panel-2', 'panel-1', 'selection']);
  });

  it('continues down stack when a handler returns false, and blocks history when returning true', () => {
    const events: string[] = [];
    registerBackHandler(BACK_PRIORITY.PANEL, () => {
      events.push('panel');
      return true;
    });
    registerBackHandler(BACK_PRIORITY.MODAL, () => {
      events.push('modal-fallthrough');
      return false;
    });

    expect(dispatchBack()).toBe(true);
    expect(events).toEqual(['modal-fallthrough', 'panel']);

    clearBackStackForTest();
    // Busy modal returns true without closing to prevent leaving mid-operation.
    registerBackHandler(BACK_PRIORITY.MODAL, () => true);
    const goBack = vi.fn();
    const minimize = vi.fn();
    expect(handleAndroidBackEvent(true, goBack, minimize)).toBe('overlay');
    expect(goBack).not.toHaveBeenCalled();
    expect(minimize).not.toHaveBeenCalled();
  });

  it('falls back to history.back when canGoBack=true and minimizeApp at root', () => {
    const goBack = vi.fn();
    const minimize = vi.fn();

    expect(handleAndroidBackEvent(true, goBack, minimize)).toBe('history');
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(minimize).not.toHaveBeenCalled();

    expect(handleAndroidBackEvent(false, goBack, minimize)).toBe('minimize');
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(minimize).toHaveBeenCalledTimes(1);
  });
});
