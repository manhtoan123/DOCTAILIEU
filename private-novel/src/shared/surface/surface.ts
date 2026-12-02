import {Capacitor} from '@capacitor/core';
import {isAndroidApp} from '../../core/runtime-origin';

export type Surface = 'app' | 'web';
export type Platform = 'android' | 'pwa' | 'web';
export type SurfaceOverride = 'auto' | Surface;

export const SURFACE_OVERRIDE_KEY = 'reader-surface-override';
export const SURFACE_MOBILE_WIDTH_QUERY = '(max-width: 899px)';
export const SURFACE_COARSE_QUERY = '(pointer: coarse) and (max-width: 1024px)';
export const SURFACE_STANDALONE_QUERY = '(display-mode: standalone)';

const overrideListeners = new Set<(override: SurfaceOverride) => void>();

function isCapacitorNative(): boolean {
  try {
    return typeof Capacitor?.isNativePlatform === 'function' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function matchesMedia(query: string): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

export function normalizeSurfaceOverride(value: unknown): SurfaceOverride {
  if (value === 'app' || value === 'web') return value;
  return 'auto';
}

export function getSurfaceOverride(): SurfaceOverride {
  try {
    return normalizeSurfaceOverride(localStorage.getItem(SURFACE_OVERRIDE_KEY));
  } catch {
    return 'auto';
  }
}

export function resolvePlatform(): Platform {
  if (isAndroidApp || isCapacitorNative()) return 'android';
  if (matchesMedia(SURFACE_STANDALONE_QUERY)) return 'pwa';
  try {
    if (typeof window !== 'undefined' && (window.navigator as {standalone?: boolean} | undefined)?.standalone === true) {
      return 'pwa';
    }
  } catch {
    /* ignore */
  }
  return 'web';
}

export function resolveSurface(override?: SurfaceOverride): Surface {
  const activeOverride = override !== undefined ? normalizeSurfaceOverride(override) : getSurfaceOverride();
  if (activeOverride === 'app' || activeOverride === 'web') return activeOverride;
  if (isAndroidApp || isCapacitorNative()) return 'app';
  if (matchesMedia(SURFACE_MOBILE_WIDTH_QUERY)) return 'app';
  if (matchesMedia(SURFACE_COARSE_QUERY)) return 'app';
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function' && typeof window.innerWidth === 'number' && window.innerWidth < 900) {
      return 'app';
    }
  } catch {
    /* ignore */
  }
  return 'web';
}

export function applySurface(override?: SurfaceOverride): {surface: Surface; platform: Platform} {
  const surface = resolveSurface(override);
  const platform = resolvePlatform();
  if (typeof document !== 'undefined' && document.documentElement?.dataset) {
    if (document.documentElement.dataset.surface !== surface) {
      document.documentElement.dataset.surface = surface;
    }
    if (document.documentElement.dataset.platform !== platform) {
      document.documentElement.dataset.platform = platform;
    }
  }
  return {surface, platform};
}

export function setSurfaceOverride(value: SurfaceOverride): {surface: Surface; platform: Platform} {
  const normalized = normalizeSurfaceOverride(value);
  try {
    if (normalized === 'auto') {
      localStorage.removeItem(SURFACE_OVERRIDE_KEY);
    } else {
      localStorage.setItem(SURFACE_OVERRIDE_KEY, normalized);
    }
  } catch {
    /* Storage may be unavailable in restricted contexts. */
  }
  const applied = applySurface(normalized);
  for (const listener of overrideListeners) {
    listener(normalized);
  }
  return applied;
}

export function subscribeSurfaceOverride(listener: (override: SurfaceOverride) => void): () => void {
  overrideListeners.add(listener);
  return () => {
    overrideListeners.delete(listener);
  };
}

export function bootstrapSurface(): {surface: Surface; platform: Platform} {
  return applySurface();
}
