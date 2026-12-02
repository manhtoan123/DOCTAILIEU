import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import {initializeCloudDevice} from './features/sync-cloud/services/cloud-device';
import './shared/styles/reader-fonts.css';
import './shared/styles/tokens.css';
import './shared/styles/style.css';
import './features/reader/styles/stv-layout.css';
import './features/names-convert/styles/convert-panel.css';
import './features/library/styles/library.css';
import './shared/styles/ui-theme.css';
import './shared/styles/surface-shell.css';
import './shared/styles/surface-reader.css';
import {bootstrapUiTheme} from './shared/ui-theme';
import {bootstrapSurface} from './shared/surface/surface';
import {SurfaceProvider} from './shared/surface/SurfaceContext';
import {registerPwaServiceWorker} from './shared/pwa';
import {isAndroidApp} from './core/runtime-origin';
// Strip connection fragments and share the pending storage transaction before
// React mounts its database queries or StrictMode replays startup effects.
void initializeCloudDevice().catch(() => {});
bootstrapUiTheme();
bootstrapSurface();
registerPwaServiceWorker();
if(isAndroidApp)void import('./core/android-bridge').then(bridge=>bridge.registerAndroidBackButton());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SurfaceProvider>
      <App/>
    </SurfaceProvider>
  </React.StrictMode>,
);
