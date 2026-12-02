import {App as AndroidApp} from '@capacitor/app';
import {registerPlugin} from '@capacitor/core';
import {dispatchBack} from './back-stack';

const readerScreen=registerPlugin<{keepAwake(options:{enabled:boolean}):Promise<void>}>('ReaderScreen');
let backRegistered=false;

export function handleAndroidBackEvent(canGoBack:boolean,goBack:()=>void,minimizeApp:()=>void):'overlay'|'history'|'minimize'{
  if(dispatchBack())return 'overlay';
  if(canGoBack){goBack();return 'history';}
  minimizeApp();
  return 'minimize';
}

export function registerAndroidBackButton(){
  if(backRegistered)return;
  backRegistered=true;
  void AndroidApp.addListener('backButton',({canGoBack})=>{
    handleAndroidBackEvent(canGoBack,()=>window.history.back(),()=>{void AndroidApp.minimizeApp();});
  }).catch(()=>{backRegistered=false;});
}

export function setAndroidReaderScreenAwake(enabled:boolean){
  void readerScreen.keepAwake({enabled}).catch(()=>{});
}
