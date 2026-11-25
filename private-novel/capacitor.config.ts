import type {CapacitorConfig} from '@capacitor/cli';
import {ANDROID_APP_ORIGIN} from './src/core/android-app';

const config:CapacitorConfig = {
  appId: 'vn.thuphong.reader',
  appName: 'Thư Phòng',
  webDir: '.dsh-tmp/android/web',
  server: {hostname:new URL(ANDROID_APP_ORIGIN).hostname, androidScheme:'https'},
  android: {adjustMarginsForEdgeToEdge:'auto',minWebViewVersion:116},
  plugins: {CapacitorHttp:{enabled:false}},
};

export default config;
