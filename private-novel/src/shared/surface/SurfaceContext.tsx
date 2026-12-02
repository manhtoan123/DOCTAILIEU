import {createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {
  SURFACE_COARSE_QUERY,
  SURFACE_MOBILE_WIDTH_QUERY,
  SURFACE_OVERRIDE_KEY,
  SURFACE_STANDALONE_QUERY,
  applySurface,
  getSurfaceOverride,
  normalizeSurfaceOverride,
  resolvePlatform,
  resolveSurface,
  setSurfaceOverride,
  subscribeSurfaceOverride,
  type Platform,
  type Surface,
  type SurfaceOverride,
} from './surface';

export interface SurfaceContextValue {
  surface: Surface;
  platform: Platform;
  isApp: boolean;
  isWeb: boolean;
  override: SurfaceOverride;
  setOverride: (next: SurfaceOverride) => void;
}

const defaultSurface = resolveSurface();
const defaultPlatform = resolvePlatform();

const SurfaceContext = createContext<SurfaceContextValue>({
  surface: defaultSurface,
  platform: defaultPlatform,
  isApp: defaultSurface === 'app',
  isWeb: defaultSurface === 'web',
  override: getSurfaceOverride(),
  setOverride: next => {
    setSurfaceOverride(next);
  },
});

export function SurfaceProvider({children}: {children: ReactNode}) {
  const [override, setOverrideState] = useState<SurfaceOverride>(() => getSurfaceOverride());
  const [surface, setSurface] = useState<Surface>(() => resolveSurface(override));
  const [platform, setPlatform] = useState<Platform>(() => resolvePlatform());

  const sync = useCallback((nextOverride?: SurfaceOverride) => {
    const activeOverride = nextOverride ?? getSurfaceOverride();
    const applied = applySurface(activeOverride);
    setSurface(applied.surface);
    setPlatform(applied.platform);
  }, []);

  const setOverride = useCallback((next: SurfaceOverride) => {
    const normalized = normalizeSurfaceOverride(next);
    setOverrideState(normalized);
    const applied = setSurfaceOverride(normalized);
    setSurface(applied.surface);
    setPlatform(applied.platform);
  }, []);

  useEffect(() => {
    sync(override);

    if (typeof window === 'undefined') return;

    const queries = [SURFACE_MOBILE_WIDTH_QUERY, SURFACE_COARSE_QUERY, SURFACE_STANDALONE_QUERY];
    const cleanups: (() => void)[] = [];

    const onMediaOrResize = () => sync(override);

    if (typeof window.matchMedia === 'function') {
      for (const query of queries) {
        const mql = window.matchMedia(query);
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', onMediaOrResize);
          cleanups.push(() => mql.removeEventListener('change', onMediaOrResize));
        } else if (typeof mql.addListener === 'function') {
          mql.addListener(onMediaOrResize);
          cleanups.push(() => mql.removeListener(onMediaOrResize));
        }
      }
    }

    window.addEventListener('resize', onMediaOrResize);
    cleanups.push(() => window.removeEventListener('resize', onMediaOrResize));

    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SURFACE_OVERRIDE_KEY) return;
      const next = getSurfaceOverride();
      setOverrideState(next);
      sync(next);
    };
    window.addEventListener('storage', onStorage);
    cleanups.push(() => window.removeEventListener('storage', onStorage));

    const unsubscribeOverride = subscribeSurfaceOverride(next => {
      setOverrideState(next);
      sync(next);
    });
    cleanups.push(unsubscribeOverride);

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [override, sync]);

  const value = useMemo<SurfaceContextValue>(() => ({
    surface,
    platform,
    isApp: surface === 'app',
    isWeb: surface === 'web',
    override,
    setOverride,
  }), [surface, platform, override, setOverride]);

  return <SurfaceContext.Provider value={value}>{children}</SurfaceContext.Provider>;
}

export function useSurface(): SurfaceContextValue {
  return useContext(SurfaceContext);
}
