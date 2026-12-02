import {afterEach, describe, expect, it, vi} from 'vitest';
import {Capacitor} from '@capacitor/core';
import {
  SURFACE_COARSE_QUERY,
  SURFACE_MOBILE_WIDTH_QUERY,
  SURFACE_OVERRIDE_KEY,
  SURFACE_STANDALONE_QUERY,
  bootstrapSurface,
  getSurfaceOverride,
  resolvePlatform,
  resolveSurface,
  setSurfaceOverride,
} from '../src/shared/surface/surface';

function stubBrowser({
  matches = {},
  standalone = false,
  storageInitial = {},
}: {
  matches?: Record<string, boolean>;
  standalone?: boolean;
  storageInitial?: Record<string, string>;
} = {}) {
  const store = new Map<string, string>(Object.entries(storageInitial));
  const dataset: Record<string, string> = {};
  vi.stubGlobal('document', {documentElement: {dataset}});
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  vi.stubGlobal('window', {
    navigator: {standalone},
    matchMedia: (query: string) => ({matches: Boolean(matches[query])}),
  });
  return {store, dataset};
}

describe('surface detection and bootstrap', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolves web by default on desktop viewport with fine pointer', () => {
    const {dataset} = stubBrowser();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    expect(resolveSurface()).toBe('web');
    expect(resolvePlatform()).toBe('web');
    expect(bootstrapSurface()).toEqual({surface: 'web', platform: 'web'});
    expect(dataset.surface).toBe('web');
    expect(dataset.platform).toBe('web');
  });

  it('resolves app on narrow viewport (< 900px), coarse tablet (<= 1024px), or Capacitor native', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    stubBrowser({matches: {[SURFACE_MOBILE_WIDTH_QUERY]: true}});
    expect(resolveSurface()).toBe('app');

    stubBrowser({matches: {[SURFACE_COARSE_QUERY]: true, [SURFACE_STANDALONE_QUERY]: true}});
    expect(resolveSurface()).toBe('app');
    expect(resolvePlatform()).toBe('pwa');

    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    stubBrowser();
    expect(resolveSurface()).toBe('app');
    expect(resolvePlatform()).toBe('android');
  });

  it('respects explicit localStorage override and survives unavailable storage', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const {dataset, store} = stubBrowser();
    expect(getSurfaceOverride()).toBe('auto');
    expect(setSurfaceOverride('web')).toEqual({surface: 'web', platform: 'android'});
    expect(store.get(SURFACE_OVERRIDE_KEY)).toBe('web');
    expect(dataset.surface).toBe('web');
    expect(resolveSurface()).toBe('web');

    expect(setSurfaceOverride('auto')).toEqual({surface: 'app', platform: 'android'});
    expect(store.has(SURFACE_OVERRIDE_KEY)).toBe(false);
    expect(dataset.surface).toBe('app');

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(getSurfaceOverride()).toBe('auto');
    expect(() => setSurfaceOverride('web')).not.toThrow();
  });
});
