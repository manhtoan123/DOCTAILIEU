import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  BACK_PRIORITY,
  clearBackStackForTest,
  dispatchBack,
  installEscapeBackHandler,
  registerBackHandler,
} from '../src/core/back-stack';

type Listener = (event: {
  key: string;
  defaultPrevented: boolean;
  isComposing: boolean;
  target: unknown;
  preventDefault: () => void;
}) => void;

function createMockDocument(surface: 'web' | 'app' = 'web') {
  const listeners = new Set<Listener>();
  const mockDocument = {
    documentElement: {dataset: {surface}},
    activeElement: null as unknown,
    addEventListener(type: string, fn: Listener) {
      if (type === 'keydown') listeners.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      if (type === 'keydown') listeners.delete(fn);
    },
    fireEscape(overrides: Partial<{defaultPrevented: boolean; isComposing: boolean; target: unknown; key: string}> = {}) {
      let prevented = Boolean(overrides.defaultPrevented);
      const event = {
        key: overrides.key ?? 'Escape',
        get defaultPrevented() {
          return prevented;
        },
        isComposing: Boolean(overrides.isComposing),
        target: overrides.target ?? null,
        preventDefault() {
          prevented = true;
        },
      };
      for (const listener of [...listeners]) {
        listener(event);
      }
      return {defaultPrevented: prevented};
    },
  };
  return mockDocument;
}

describe('back-stack priority, LIFO, and Desktop Escape dispatch', () => {
  beforeEach(() => {
    clearBackStackForTest();
  });

  afterEach(() => {
    clearBackStackForTest();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('orders priorities including CHROME and SETTINGS_SUBPAGE and resolves ties LIFO', () => {
    expect(BACK_PRIORITY.CHROME).toBe(5);
    expect(BACK_PRIORITY.SELECTION).toBe(10);
    expect(BACK_PRIORITY.SETTINGS_SUBPAGE).toBe(15);
    expect(BACK_PRIORITY.PANEL).toBe(20);
    expect(BACK_PRIORITY.WORD_POPUP).toBe(30);
    expect(BACK_PRIORITY.MODAL).toBe(40);

    const calls: string[] = [];
    registerBackHandler(BACK_PRIORITY.CHROME, () => {
      calls.push('chrome');
      return true;
    });
    registerBackHandler(BACK_PRIORITY.SETTINGS_SUBPAGE, () => {
      calls.push('settings-1');
      return true;
    });
    registerBackHandler(BACK_PRIORITY.SETTINGS_SUBPAGE, () => {
      calls.push('settings-2');
      return true;
    });
    registerBackHandler(BACK_PRIORITY.PANEL, () => {
      calls.push('panel-ignored');
      return false;
    });

    expect(dispatchBack()).toBe(true);
    expect(calls).toEqual(['panel-ignored', 'settings-2']);
  });

  it('dispatches Escape on web surface and calls preventDefault when handled', () => {
    const doc = createMockDocument('web');
    vi.stubGlobal('document', doc);
    installEscapeBackHandler();

    const onClose = vi.fn(() => true);
    registerBackHandler(BACK_PRIORITY.PANEL, onClose);

    const result = doc.fireEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(result.defaultPrevented).toBe(true);
  });

  it('does not double-fire Escape when defaultPrevented or isComposing is true, or on app surface', () => {
    const doc = createMockDocument('web');
    vi.stubGlobal('document', doc);
    installEscapeBackHandler();

    const onClose = vi.fn(() => true);
    registerBackHandler(BACK_PRIORITY.PANEL, onClose);

    doc.fireEscape({defaultPrevented: true});
    doc.fireEscape({isComposing: true});
    doc.fireEscape({key: 'Enter'});
    expect(onClose).not.toHaveBeenCalled();

    doc.documentElement.dataset.surface = 'app';
    const appResult = doc.fireEscape();
    expect(onClose).not.toHaveBeenCalled();
    expect(appResult.defaultPrevented).toBe(false);
  });

  it('skips CHROME when focus is inside an editable input/textarea/select, while still dispatching PANEL/MODAL', () => {
    const doc = createMockDocument('web');
    vi.stubGlobal('document', doc);
    installEscapeBackHandler();

    const chromeClose = vi.fn(() => true);
    registerBackHandler(BACK_PRIORITY.CHROME, chromeClose);

    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      doc.activeElement = {tagName, isContentEditable: false};
      const result = doc.fireEscape();
      expect(chromeClose).not.toHaveBeenCalled();
      expect(result.defaultPrevented).toBe(false);
    }

    const panelClose = vi.fn(() => true);
    registerBackHandler(BACK_PRIORITY.PANEL, panelClose);
    doc.activeElement = {tagName: 'INPUT', isContentEditable: false};
    const panelResult = doc.fireEscape();
    expect(panelClose).toHaveBeenCalledTimes(1);
    expect(chromeClose).not.toHaveBeenCalled();
    expect(panelResult.defaultPrevented).toBe(true);
  });
});
