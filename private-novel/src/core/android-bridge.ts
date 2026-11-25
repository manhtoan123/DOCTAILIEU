import {App as AndroidApp} from '@capacitor/app';
import {registerPlugin} from '@capacitor/core';

const readerScreen=registerPlugin<{keepAwake(options:{enabled:boolean}):Promise<void>}>('ReaderScreen');

export function registerAndroidBackButton(){
  void AndroidApp.addListener('backButton',({canGoBack})=>{
    if(canGoBack)window.history.back();
    else void AndroidApp.minimizeApp();
  }).catch(()=>{});
}

export function setAndroidReaderScreenAwake(enabled:boolean){
  void readerScreen.keepAwake({enabled}).catch(()=>{});
}
