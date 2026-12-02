import {registerPlugin, type PluginListenerHandle} from '@capacitor/core';
import {isAndroidApp} from './runtime-origin';

export type AndroidMediaAction = 'play' | 'pause' | 'toggle';
export type AndroidMediaState = 'playing' | 'paused' | 'none';

interface MediaControlsPlugin {
  setPlaybackState(options: {
    state: AndroidMediaState;
    title?: string;
    artist?: string;
  }): Promise<void>;
  addListener(
    eventName: 'mediaAction',
    listenerFunc: (event: {action: AndroidMediaAction}) => void,
  ): Promise<PluginListenerHandle>;
}

const MediaControls = registerPlugin<MediaControlsPlugin>('MediaControls');

let boundHandler: ((action: AndroidMediaAction) => void) | null = null;
let listenerReady = false;

function ensureListener() {
  if (!isAndroidApp || listenerReady) return;
  listenerReady = true;
  void MediaControls.addListener('mediaAction', event => {
    if (!event?.action) return;
    boundHandler?.(event.action);
  }).catch(() => {
    listenerReady = false;
  });
}

export function setAndroidMediaActionHandler(handler: ((action: AndroidMediaAction) => void) | null) {
  boundHandler = handler;
  if (handler) ensureListener();
}

export function syncAndroidMediaState(state: AndroidMediaState, title?: string, artist?: string) {
  if (!isAndroidApp) return;
  ensureListener();
  void MediaControls.setPlaybackState({state, title, artist}).catch(() => {
    /* Optional on older APK builds without MediaControls plugin. */
  });
}
