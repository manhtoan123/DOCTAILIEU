import {convertRemainingHan} from '../services/reader-ai-convert';
import NameDiscoveryPanel,{type NameDiscoveryInput} from './NameDiscoveryPanel';
import {formatNameList} from '../../names-convert/services/name-format';
import {mergeEntriesIntoNameDraft,parsePackEntries,type NamePack} from '../../names-convert/services/name-packs';
import {clearPolishChapter,adoptLegacyPolish} from '../../ai/services/polish-result-store';
import {untouchedPolishRanges,polishedEpubWords,polishWordBlocks} from '../services/polish-word-blocks';
import {convertPolishKey,polishedEpubNodes,pairPolishSource,rebasePolishResult,type AppliedPolish} from '../../ai/services/convert-polish';
import ConvertPolishDialog,{type ConvertPolishInput} from './ConvertPolishDialog';
import {aiAutoRecoveryPlan} from '../../ai/services/ai-auto-resume';
import {NavigationLink} from '../../../shared/components/NavigationLink';
import {readerRoutePath} from '../services/reader-route';
import {nameAlbumRoot} from '../../names-convert/services/album-name-schema';
import {filterPrivateScopeNames,readCommonNameValueMap,readNameScope,saveScopedBookNames} from '../../names-convert/services/scoped-names';
import {chapterRouteNumber} from '../services/chapter-route-number';
import {ChapterNavigation} from './ChapterNavigation';
import {ReaderToc} from './ReaderToc';
import {ReaderAiProgress} from './ReaderAiProgress';
import {ReaderFloatingTools} from './ReaderFloatingTools';
import {aiResultFacts} from '../../ai/services/ai-result-facts';
import {aiChapterView} from '../../ai/types/ai-chapter-view';
import {aiNameParagraph} from '../services/ai-name-paragraph';
import AiNameSource from './AiNameSource';
import {AiNameSnapshots} from '../services/ai-name-snapshot';

import {readReaderAiPreferences} from '../../ai/types/ai-reader-settings';
import {aiFailureAction} from '../../ai/services/ai-translate';
import {WORD_LOOKUP_SETTINGS_KEY,collectRelatedWordNames,extractWordLookupContext,googleTranslationUrl,normalizeWordLookupSettings,runWordLookup,wordLookupButtonTitle} from '../services/word-tools';
import NameEditDialog from '../../names-convert/components/NameEditDialog';
import EpubFrame from './EpubFrame';
import {findNameImages,nameImagesForSource} from '../../names-convert/services/name-images';
import {convertedEpubNodes,convertedEpubWords} from '../../import-export/services/epub-render';

import {EpubAiSession,epubAiStorageSettings} from '../../import-export/services/epub-ai';
import {saveSharedChapter} from '../../sync-cloud/services/shared-chapters';
import {ConvertedTitle} from '../../names-convert/components/ConvertedTitle';
import {formatNameCase,nameCaseOptions} from '../../names-convert/services/name-case';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {db,activeChapter} from '../../../core/db';
import {defaults,paragraphRanges,type ReaderSettings,type Chapter,type Progress} from '../../../core/domain';
import {convert,convertAndLookup,localDictionarySignature,lookup} from '../../names-convert/services/language-client';
import {prioritizeLocalVietphrase} from '../../names-convert/services/local-vietphrase';
import {useConvertBackend} from '../../names-convert/services/convert-server-client';
import type {Token} from '../../names-convert/services/language';
import {TikTokPlayer,tiktokVoices,ttsSentenceDraft,type SpeechState,type Sentence,type TikTokVoice} from '../../tts/services/tts';
import {aiSpeechEndAction,canStartPartialListen} from '../../ai/services/ai-listen';
import {download} from '../../import-export/services/backup';
import {installDefaultDictionaries} from '../../sync-cloud/services/cloud-dictionaries';
import NameBatchEditor from '../../names-convert/components/NameBatchEditor';
import NamePacksPanel from '../../names-convert/components/NamePacksPanel';
import {captureReadingAnchor,restoreReadingAnchor,type ReadingAnchor} from '../services/reader-scroll-anchor';
import {CONVERT_NAMES_KEY,readConvertNames} from '../../names-convert/services/convert-names';
import {applyCompatibleReaderWordEdits,applyReaderWordEdits,expandReaderSelection,saveReaderName,deleteReaderName} from '../services/reader-word-edit';
import WordPopup from './WordPopup';
import {readerRangeSource,readerTextRange} from '../services/reader-text-selection';
import {Modal,errorText} from '../../../shared/components/common';
import {paperBackground,readPaperAppearance,savePaperAppearance,type PaperAppearance} from '../services/paper-appearance';
import {DisplaySettings,ReaderPanel,ReaderHelp} from './ReaderTools';
import {isAndroidApp} from '../../../core/runtime-origin';
import {ReaderParagraphs,ReaderProse,readerTokenBlocks,readerClickedWord} from './ReaderProse';
import {AiPanel,type AiPrewarmChapterView} from '../../ai/components/AiPanel';import {offlinePreloadManager} from '../../ai/services/offline-preload-runner';import {backgroundAiManager} from '../../ai/services/background-ai-manager';
import {aiModelLabel,aiResultModelLabel} from '../../ai/services/ai-hybrid-prompt';
import {AiReadingSession,aiReadingKey,AI_DEFAULTS,aiBookSettingsKey,queueAiSettings,type ReadingAiSettings,type AiReadingSource} from '../../ai/services/ai-reading';
import {runAiPrewarmQueue,normalizePrewarmCount,DEFAULT_PREWARM_CHAPTER_COUNT,type PrewarmChapterCount,type AiPrewarmQueueStatus} from '../../ai/services/ai-prewarm-queue';
import {DEFAULT_AI_BUFFER_TIER,normalizeAiBufferTier,resolveBufferTierModels,selectBufferTierLevel,selectBufferTierModel,type AiBufferTierConfig} from '../../ai/services/ai-buffer-tier';
import {readingAiModels} from '../../ai/services/ai-fallback';
import {readCompletedAiReadingCache,readAiReadingCache,writeAiReadingCache,readAiParts,writeAiPart} from '../../ai/services/ai-reading-cache';
import type {AiPartsProgress,AiPartsControl} from '../../ai/services/ai-parts';
import type {AiTranslateClientResponse} from '../../ai/services/ai-translate';
import {saveAiReadingProgress,saveReadingProgress,readingObservationTime} from '../services/reading-progress';
import {flushBookProgress} from '../../sync-cloud/services/shared-state-sync';
import {usesCapcutTts} from '../../tts/services/tts-gateway';
import {readTtsCursor,writeTtsCursor,clearTtsCursor,matchingTtsCursor,ttsHash,type TtsCursor} from '../../tts/services/tts-cursor';
// Reads and writes share one queue across Reader mounts. Pending edits from a
// previous reader finish before the next reader hydrates or persists changes.
const queueReaderSettings=<T,>(operation:()=>PromiseLike<T>)=>queueAiSettings('reader',operation);
type ForegroundAiAttempt={key:string;promise?:Promise<AiTranslateClientResponse>;onModel:(model:string)=>void;onProgress:(progress:AiPartsProgress)=>void;errorHandled?:boolean};
type PrewarmSlotRuntime={key?:string;status:'idle'|'loading'|'ready'|'retrying'|'error'|'stopped';model?:string;progress?:AiPartsProgress;division?:AiTranslateClientResponse['division'];error?:string;errorCode?:string;retryAt?:number};
export default function Reader({bookId,initialChapterId,backLabel='← Tủ sách',backHref='/',onBack,onBookInfo,onAiSettings,onChapterChange,notify}:{bookId:string;initialChapterId?:string;backLabel?:string;backHref?:string;onBack:()=>void;onBookInfo:()=>void;onAiSettings?:()=>void;onChapterChange?:(id:string,chapterNumber?:number)=>void;notify:(s:string)=>void}){
  const book=useLiveQuery(()=>db.books.get(bookId),[bookId]);
  const list=useLiveQuery(async()=>{const hidden=new Set((await db.books.get(bookId))?.hiddenChapterIds??[]);const items:Pick<Chapter,'id'|'title'|'order'|'displayTitle'>[]=[];await db.chapters.where('bookId').equals(bookId).each(c=>{if(hidden.has(c.id))return;items.push({id:c.id,title:c.title,order:c.order,displayTitle:c.displayTitle});});return items.sort((a,b)=>a.order-b.order);},[bookId]);
  const [chapterId,setChapterId]=useState('');const chapter=useLiveQuery(()=>chapterId?activeChapter(bookId,chapterId):undefined,[bookId,chapterId]);
  const nameScope=useLiveQuery(()=>readNameScope(bookId),[bookId]);
  const names=nameScope?.album===nameAlbumRoot(book?.album)?nameScope?.rows:undefined;
  const globalNamesRevision=useLiveQuery(async()=>JSON.stringify((await db.settings.get(CONVERT_NAMES_KEY))?.value??[]),[]);
  const aiGlobalNames=useLiveQuery(()=>readConvertNames(),[]);
  const wordLookupRow=useLiveQuery(()=>db.settings.get(WORD_LOOKUP_SETTINGS_KEY),[]);
  const wordLookupSettings=useMemo(()=>normalizeWordLookupSettings(wordLookupRow?.value),[wordLookupRow]);
  const liveAiNames=names;
  const[conversionRun,setConversionRun]=useState(0);const[mode,setMode]=useState<'raw'|'convert'|'ai'>(defaults.defaultMode||'raw');
  const backend=useConvertBackend();
  const localDictionaryRevision=useLiveQuery(()=>mode==='convert'&&backend==='local'?localDictionarySignature():undefined,[mode,backend]);
  const dictionaryRevision=backend!=='local'?backend:mode==='convert'?localDictionaryRevision:'[]';
  const [paper,setPaper]=useState(readPaperAppearance);
  const changePaper=(next:PaperAppearance)=>{setPaper(next);savePaperAppearance(next);};
  const [settings,setSettingsState]=useState<ReaderSettings>(defaults);const[tool,setTool]=useState<''|'settings'|'speech'|'help'|'ai'>('');const[focusMode,setFocusMode]=useState(false);const[toc,setToc]=useState(false);const[tocFilter,setTocFilter]=useState('');const[tocPage,setTocPage]=useState(0);
  const [chromeToggleCount,setChromeToggleCount]=useState(0);
  const [ttsSleepMode,setTtsSleepMode]=useState<0|15|30|60|-1>(0);
  const [ttsSleepDeadline,setTtsSleepDeadline]=useState<number|null>(null);
  const chooseTtsSleep=(modeValue:0|15|30|60|-1)=>{
    setTtsSleepMode(modeValue);
    setTtsSleepDeadline(modeValue>0?Date.now()+modeValue*60000:null);
  };
  const [keepScreenAwake,setKeepScreenAwake]=useState(()=>isAndroidApp&&localStorage.getItem('android-reader-keep-awake')==='1');
  useEffect(()=>{
    if(!isAndroidApp||!keepScreenAwake)return;
    let active=true;
    const bridge=import('../../../core/android-bridge');
    void bridge.then(module=>{if(active)module.setAndroidReaderScreenAwake(true);});
    return()=>{active=false;void bridge.then(module=>module.setAndroidReaderScreenAwake(false));};
  },[keepScreenAwake]);
  const settingsValue=useRef<ReaderSettings>(defaults);const settingsEdited=useRef(false);const settingsHydratedRef=useRef(false);
  const pendingSettings=useRef<(ReaderSettings|((old:ReaderSettings)=>ReaderSettings))[]>([]);
  const[settingsHydrated,setSettingsHydrated]=useState(false);const settingsAlive=useRef(false);const settingsNotify=useRef(notify);settingsNotify.current=notify;
  const setSettings=useCallback((update:ReaderSettings|((old:ReaderSettings)=>ReaderSettings))=>{
    const previous=settingsValue.current;const next=typeof update==='function'?update(previous):update;
    settingsEdited.current=true;if(!settingsHydratedRef.current)pendingSettings.current.push(update);
    if(next.defaultMode&&next.defaultMode!==previous.defaultMode&&!modeTouched.current&&resumedReading.current?.mode!=='ai')setMode(next.defaultMode);
    captureAnchor();settingsValue.current=next;setSettingsState(next);
  },[]);
  const persistSettings=useCallback((value:ReaderSettings)=>{
    void queueReaderSettings(()=>db.transaction('rw',db.settings,async()=>{const current=(await db.settings.get('reader'))?.value as ReaderSettings|undefined;return db.settings.put({key:'reader',value:{...value,libraryBackground:current?.libraryBackground}});})).catch(error=>{
      if(settingsAlive.current)settingsNotify.current(`Không lưu được cài đặt: ${errorText(error)}`);
    });
  },[]);
  const observedReaderSettings=useLiveQuery(()=>queueReaderSettings(()=>db.settings.get('reader')),[]);
  useEffect(()=>{if(!settingsHydrated||!observedReaderSettings)return;const next={...defaults,...observedReaderSettings.value as ReaderSettings};if(JSON.stringify(next)!==JSON.stringify(settingsValue.current)){captureAnchor();settingsEdited.current=false;settingsValue.current=next;setSettingsState(next);}},[observedReaderSettings,settingsHydrated]);
  // Cursor restore may only choose the mode while the reader has not been touched.
  const modeTouched=useRef(false);
  const [progressLoadedBook,setProgressLoadedBook]=useState('');
  const resumedReading=useRef<{chapterId:string;mode:'raw'|'ai'}|undefined>(undefined);
  const [aiActiveModel,setAiActiveModel]=useState('');
  const [aiModelNotice,setAiModelNotice]=useState<{key:string;text:string}>();
  useEffect(()=>{if(!aiModelNotice)return;const timer=setTimeout(()=>setAiModelNotice(undefined),3500);return()=>clearTimeout(timer);},[aiModelNotice]);

  const [aiParts,setAiParts]=useState<{key:string;state:AiPartsProgress}>();
  const [aiSettings,setAiSettings]=useState<ReadingAiSettings>(AI_DEFAULTS);
  const [aiLoaded,setAiLoaded]=useState(false);const [aiError,setAiError]=useState('');const [aiLoadError,setAiLoadError]=useState('');const [aiHydrateRetry,setAiHydrateRetry]=useState(0);
  const [aiRetry,setAiRetry]=useState(0);const [aiRetranslateNonce,setAiRetranslateNonce]=useState(0);const forceRetranslateRef=useRef(0);const retranslateBackupRef=useRef<{chapterId:string;revision:number;value:{key:string;text:string;nodes?:string[];modelsSummary?:string;textMap?:AiTranslateClientResponse['textMap'];execution?:AiTranslateClientResponse['execution'];division?:AiTranslateClientResponse['division']}}|undefined>(undefined);const [aiPrewarmRetry,setAiPrewarmRetry]=useState(0);const aiRetryIsPrewarm=useRef(false);const [aiRetryAt,setAiRetryAt]=useState(0);const [aiRetryIn,setAiRetryIn]=useState(0);const aiAutoAttempt=useRef(0);const [aiText,setAiText]=useState<{key:string;text:string;nodes?:string[];modelsSummary?:string;textMap?:AiTranslateClientResponse['textMap'];execution?:AiTranslateClientResponse['execution'];division?:AiTranslateClientResponse['division']}>();
  const aiAutomaticRetry=useRef(false);
  const aiRecoveryPlan=useRef<{key:string;owner:string;prewarm:boolean;renewBudget:boolean}|undefined>(undefined);
  const aiRenewTarget=useRef('');
  const aiStoppedTargets=useRef(new Set<string>());
  const aiNextStopGeneration=useRef(0);
  const aiPausedNextOwner=useRef('');
  const [aiFailureCode,setAiFailureCode]=useState('');
  const [aiPreloadCode,setAiPreloadCode]=useState('');
  const [aiHistory,setAiHistory]=useState<string[]>([]),[aiNextHistory,setAiNextHistory]=useState<string[]>([]);
  const [aiFailureId,setAiFailureId]=useState(''),[aiPreloadId,setAiPreloadId]=useState('');
  const [aiNextProgress,setAiNextProgress]=useState<AiPartsProgress>();
  const [aiNextModel,setAiNextModel]=useState('');
  const [aiOnline,setAiOnline]=useState(()=>navigator.onLine!==false);
  useEffect(()=>{const update=()=>setAiOnline(navigator.onLine!==false);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
  // Saving a draft leaves the current translation/listening session intact.
  // Navigation, re-entering AI or an explicit retry starts the next request.
  const [savedPromptSession,setSavedPromptSession]=useState<{chapterId:string;retry:number;settings:ReadingAiSettings}>();
  const savedRequestSettings=savedPromptSession?.chapterId===chapterId&&savedPromptSession.retry===aiRetry&&mode==='ai'?savedPromptSession.settings:aiSettings;
  const requestAiSettings=useMemo(()=>({...savedRequestSettings,fallbackModels:[]}),[savedRequestSettings]);
  const nextRequestAiSettings=useMemo(()=>({...aiSettings,fallbackModels:[]}),[aiSettings]);
  const savedAiSettings=useLiveQuery(async()=>{if(!aiLoaded)return undefined;try{return await queueAiSettings(aiBookSettingsKey(bookId),()=>readReaderAiPreferences(bookId));}catch{return undefined;}},[bookId,aiLoaded]);
  useEffect(()=>{if(!aiLoaded||!savedAiSettings)return;const next=savedAiSettings.settings;if(JSON.stringify(aiSettings)!==JSON.stringify(next)){if(mode==='ai')setSavedPromptSession({chapterId,retry:aiRetry,settings:requestAiSettings});setAiSettings(next);}},[aiLoaded,savedAiSettings,aiSettings,mode,chapterId,aiRetry,requestAiSettings]);
  const [preloadAi,setPreloadAi]=useState(true);const [preloadAiCount,setPreloadAiCount]=useState<PrewarmChapterCount>(DEFAULT_PREWARM_CHAPTER_COUNT);const [aiBufferTier,setAiBufferTier]=useState<AiBufferTierConfig>(DEFAULT_AI_BUFFER_TIER);const [prewarmQueue,setPrewarmQueue]=useState<{key:string;status:AiPrewarmQueueStatus}>();const lookaheadKeys=useRef<string[]>([]);const [preloadError,setPreloadError]=useState('');
  const [nextAiState,setNextAiState]=useState<{key:string;status:'idle'|'loading'|'ready'|'error';execution?:AiTranslateClientResponse['execution'];division?:AiTranslateClientResponse['division']}>({key:'',status:'idle'});
  const [prewarmSlots,setPrewarmSlots]=useState<{owner:string;items:Record<number,PrewarmSlotRuntime>}>({owner:'',items:{}});
  const [convertAiNext,setConvertAiNext]=useState<{bookId:string;chapterId:string;nextId:string}>();
  const convertPrewarm=useRef<{context:string;key:string;source:AiReadingSource}|undefined>(undefined);
  const foregroundPrewarm=useRef<{context:string;key:string;source:AiReadingSource}|undefined>(undefined);
  const foregroundAttempt=useRef<ForegroundAiAttempt|undefined>(undefined);
  const sharedAiControl=useRef<AiPartsControl|null>(null);if(!sharedAiControl.current)sharedAiControl.current=backgroundAiManager.getReaderSessions().sharedAiControl;
  const epubSession=useRef<EpubAiSession|null>(null);if(!epubSession.current)epubSession.current=backgroundAiManager.getReaderSessions().epubSession;
  const aiSession=useRef<AiReadingSession|null>(null);if(!aiSession.current)aiSession.current=backgroundAiManager.getReaderSessions().aiSession;
  useEffect(()=>{let alive=true;void queueAiSettings(aiBookSettingsKey(bookId),()=>readReaderAiPreferences(bookId)).then(row=>{if(alive){setAiSettings(row.settings);setAiLoadError('');setAiLoaded(true);}}).catch(e=>{if(alive)setAiLoadError('Không đọc được prompt: '+errorText(e));});return()=>{alive=false;backgroundAiManager.onReaderLeave();};},[bookId,aiHydrateRetry]);
  const readerOptions=useLiveQuery(()=>db.settings.get('reader-options'),[]);
  useEffect(()=>{if(readerOptions){const value=readerOptions.value as {autoNext?:boolean;preloadAi?:boolean;preloadAiCount?:unknown;aiBufferTier?:unknown};if(typeof value.autoNext==='boolean')setAutoNext(value.autoNext);if(typeof value.preloadAi==='boolean')setPreloadAi(value.preloadAi);setPreloadAiCount(normalizePrewarmCount(value.preloadAiCount));const nextTier=normalizeAiBufferTier(value.aiBufferTier);setAiBufferTier(old=>old.enabled===nextTier.enabled&&old.high===nextTier.high&&old.mid===nextTier.mid&&old.fast===nextTier.fast?old:nextTier);}},[readerOptions]);
  const changeReaderOptions=(patch:Partial<{autoNext:boolean;preloadAi:boolean}>)=>{if(patch.autoNext!==undefined)setAutoNext(patch.autoNext);if(patch.preloadAi!==undefined)setPreloadAi(patch.preloadAi);void queueAiSettings('reader-options',async()=>{const old=(await db.settings.get('reader-options'))?.value as object|undefined;await db.settings.put({key:'reader-options',value:{autoNext:true,preloadAi:true,...old,...patch}});}).catch(e=>notify(errorText(e)));};
  const[snapshot,setSnapshot]=useState<{id:string;revision:number;text:string;signature:string;tokens:Token[];backend:typeof backend}>();
  const[conversionError,setConversionError]=useState('');const[converting,setConverting]=useState(false);const[tempWordEdits,setTempWordEdits]=useState<{chapterId:string;revision:number;sourceStart:number;sourceEnd:number;value:string}[]>([]);const[ttsTextOverride,setTtsTextOverride]=useState('');const[ttsEditor,setTtsEditor]=useState(false);const[ttsDraft,setTtsDraft]=useState<string[]>([]);
  const[edit,setEdit]=useState<string|null>(null);const editRef=useRef<HTMLTextAreaElement>(null);const[selected,setSelected]=useState<Token>();const[nameKey,setNameKey]=useState('');const[nameValue,setNameValue]=useState('');const[meaning,setMeaning]=useState<{meanings:string[];hanviet:string;english?:string[];names?:string[]}>({meanings:[],hanviet:''});const[namePanel,setNamePanel]=useState(false);
  const[selectionTranslation,setSelectionTranslation]=useState('');const[lookupLoading,setLookupLoading]=useState(false);const[wordBusy,setWordBusy]=useState(false);const[wordError,setWordError]=useState('');const[wordModal,setWordModal]=useState<''|'add'|'meaning'>('');const[popupAnchor,setPopupAnchor]=useState({left:20,top:20,right:20,bottom:20});
  const selection=useRef<{chapterId:string;revision:number;token:Token;album:string|null;names:import('../../../core/domain').NameEntry[]}|undefined>(undefined);const lookupReqId=useRef(0);const readerAlive=useRef(false);const currentChapter=useRef(chapter);currentChapter.current=chapter;
  const[autoNext,setAutoNext]=useState(true);const[speech,setSpeech]=useState<SpeechState>('idle');const[playerSentence,setSentence]=useState<Sentence>();const[speechNotice,setSpeechNotice]=useState('');const[nameDraft,setNameDraft]=useState('');const[nameSaving,setNameSaving]=useState(false);
  const[packNotice,setPackNotice]=useState('');
  const[packError,setPackError]=useState('');
  const[privateNames,setPrivateNames]=useState<import('../../../core/domain').NameEntry[]>();
  const openNamesReq=useRef(0);
  const nameDraftScope=useRef<string|null>(null);const nameDirty=useRef(false);const nameDraftRevision=useRef(0);
  const semanticSignature=JSON.stringify([names?.map(n=>[n.key,n.value]),globalNamesRevision,dictionaryRevision,conversionRun]);
  const sameSource=!!chapter&&chapter.id===chapterId&&snapshot?.id===chapter.id&&snapshot.revision===chapter.revision&&snapshot.text===chapter.text&&snapshot.backend===backend;
  const tokens=sameSource?snapshot!.tokens:[];
  const polishedConvertActive=useRef(false);
  const restoredCursor=useRef(readTtsCursor(bookId));const activeCursor=useRef<TtsCursor|undefined>(undefined);const cursorRestoreDone=useRef(false);const lastCheckpoint=useRef('');
  const checkpointRef=useRef<()=>void>(()=>{});

  const endedRef=useRef<()=>void>(()=>{});const continueRef=useRef(false);const playerRef=useRef<TikTokPlayer|null>(null);
  const listenEpoch=useRef(0),continuationTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  function cancelScheduledSpeech(){listenEpoch.current++;if(continuationTimer.current!==undefined)clearTimeout(continuationTimer.current);continuationTimer.current=undefined;}
  const lastSpokenEnd=useRef(0);const partialListen=useRef(false);const partialEnded=useRef(false);const startedPartial=useRef(false);const[partialWait,setPartialWait]=useState(false);
  const listeningSource=useRef<{owner:string;text:string;voiceId:string;rate:number}|undefined>(undefined);
  const[,refreshSharedCursor]=useState(0);
  useEffect(()=>{const changed=(event:Event)=>{const r=(event as CustomEvent).detail;if(r?.kind!=='tts-cursor'||r.bookId!==bookId||activeCursor.current)return;restoredCursor.current=readTtsCursor(bookId);refreshSharedCursor(n=>n+1);};window.addEventListener('shared-state-applied',changed);return()=>window.removeEventListener('shared-state-applied',changed);},[bookId]);
  if(!playerRef.current)playerRef.current=new TikTokPlayer((state,s,msg)=>{setSpeech(state);setSentence(s);if(s)lastSpokenEnd.current=s.end;setSpeechNotice(msg??'');if(state==='ended'){activeCursor.current=undefined;restoredCursor.current=undefined;clearTtsCursor(bookId);}if(s&&activeCursor.current){activeCursor.current={...activeCursor.current,offset:s.start,audioTime:0,updatedAt:Date.now()};checkpointRef.current();}if(msg)notify(msg);},()=>endedRef.current(),()=>stopReading());
  useEffect(()=>{playerRef.current?.setMediaKeepAlive(true);},[]);
  useEffect(()=>{playerRef.current?.setVolumeBoost(settings.ttsVolumeBoost??1);},[settings.ttsVolumeBoost]);

  const progressTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);const position=useRef({paragraph:0,offset:0});const article=useRef<HTMLElement>(null);
  const explicitStartPending=useRef(!!initialChapterId);
  // Do not replace saved progress with the initial zero while restoration is pending.
  const positionChapter=useRef<string|undefined>(undefined);
  const positionRevision=useRef<number|undefined>(undefined);
  const positionObservedAt=useRef(0);const positionDirty=useRef(false);const lastSavedProgress=useRef<Progress|undefined>(undefined);const remoteSupersedesAt=useRef(0);const readingScrollEpoch=useRef(0);
  const [syncedProgressPrompt,setSyncedProgressPrompt]=useState<{progress:Progress;chapterTitle:string}|undefined>(undefined);
  const [progressRestoreNonce,setProgressRestoreNonce]=useState(0);
  useEffect(()=>{positionDirty.current=false;lastSavedProgress.current=undefined;remoteSupersedesAt.current=0;setSyncedProgressPrompt(undefined);},[bookId]);
  const progressOwner=JSON.stringify([bookId,chapterId,chapter?.revision,mode]);
  const liveProgressOwner=useRef(progressOwner);liveProgressOwner.current=progressOwner;
  const restoreEpoch=useRef({owner:progressOwner,epoch:readingScrollEpoch.current});if(restoreEpoch.current.owner!==progressOwner)restoreEpoch.current={owner:progressOwner,epoch:readingScrollEpoch.current};
  const pendingAnchor=useRef<({id:string;revision:number}&ReadingAnchor)|undefined>(undefined);
  const anchorContext=useRef({chapter,chapterId,sameSource,mode});anchorContext.current={chapter,chapterId,sameSource,mode};
  function captureAnchor(){
    if(anchorContext.current.mode==='ai')return;
    const context=anchorContext.current,c=context.chapter;
    if(!c||c.id!==context.chapterId||positionChapter.current!==c.id||positionRevision.current!==c.revision)return;
    const anchor=article.current&&captureReadingAnchor(article.current,c.text);
    if(anchor)pendingAnchor.current={id:c.id,revision:c.revision,...anchor};
  }
  useLayoutEffect(()=>{
    const anchor=pendingAnchor.current;pendingAnchor.current=undefined;
    if(!anchor||chapter?.id!==anchor.id||chapter.revision!==anchor.revision||chapter.id!==chapterId)return;
    if(article.current)restoreReadingAnchor(article.current,chapter.text,anchor);
  },[snapshot,settings,mode]);
  const save=useCallback((flush=false)=>{
    if(positionDirty.current&&positionObservedAt.current>0&&positionObservedAt.current>=remoteSupersedesAt.current&&chapter&&chapter.id===chapterId&&positionChapter.current===chapter.id&&positionRevision.current===chapter.revision){
      const maxParagraph=mode==='ai'?512000:Math.max(0,paragraphRanges(chapter.text).length-1);
      const actual:Progress={bookId,chapterId:chapter.id,paragraph:Math.min(Math.max(0,position.current.paragraph),maxParagraph),offset:position.current.offset,revision:chapter.revision,...(mode==='ai'?{mode:'ai' as const}:{}),reading:true,updatedAt:positionObservedAt.current};
      positionDirty.current=false;
      lastSavedProgress.current=actual;
      void saveReadingProgress(actual,()=>liveProgressOwner.current===progressOwner).then(saved=>{if(saved&&flush)void flushBookProgress(bookId,actual);}).catch(e=>notify(errorText(e)));
      return;
    }
    if(flush&&lastSavedProgress.current&&lastSavedProgress.current.updatedAt>=remoteSupersedesAt.current){
      void flushBookProgress(bookId,lastSavedProgress.current);
    }
  },[bookId,chapter,chapterId,mode,notify,progressOwner]);
  useEffect(()=>{
    let alive=true;settingsAlive.current=true;
    void queueReaderSettings(()=>db.settings.get('reader')).then(row=>{
      if(!alive)return;
      let merged={...defaults,...row?.value as ReaderSettings};
      // Replay explicit edits over saved values, including intentional resets to
      // defaults. Value-diff merging would miss clears of custom colors.
      for(const update of pendingSettings.current)merged=typeof update==='function'?update(merged):update;
      pendingSettings.current=[];settingsHydratedRef.current=true;
      settingsValue.current=merged;setSettingsState(merged);setSettingsHydrated(true);
      if(!modeTouched.current&&resumedReading.current?.mode!=='ai')setMode(merged.defaultMode||'raw');
    }).catch(error=>{if(alive)settingsNotify.current(`Không tải được cài đặt: ${errorText(error)}`);});
    return()=>{alive=false;settingsAlive.current=false;};
  },[]);
  useEffect(()=>{if(settingsHydrated&&settingsEdited.current)persistSettings(settings);},[settings,settingsHydrated,persistSettings]);
  useEffect(()=>{if(list&&!list.length){stopReading();setChapterId('');setProgressLoadedBook(bookId);return;}let alive=true;void db.progress.get(bookId).then(p=>{if(alive&&list?.length){const targetId=list.some(c=>c.id===initialChapterId)?initialChapterId!:(p?.reading||p?.mode==='ai')&&list.some(c=>c.id===p?.chapterId)?p!.chapterId:list.some(c=>c.id===restoredCursor.current?.chapterId)?restoredCursor.current!.chapterId:list.some(c=>c.id===p?.chapterId)?p!.chapterId:list[0].id;const openBgAi=backgroundAiManager.shouldOpenInAiMode(bookId,targetId);if(openBgAi)resumedReading.current={chapterId:targetId,mode:'ai'};else if(p?.reading&&list.some(c=>c.id===p.chapterId)&&(!initialChapterId||initialChapterId===p.chapterId))resumedReading.current={chapterId:p.chapterId,mode:p.mode==='ai'?'ai':'raw'};if(!modeTouched.current&&(openBgAi||((!initialChapterId||initialChapterId===p?.chapterId)&&p?.mode==='ai'&&list.some(c=>c.id===p.chapterId))))setMode('ai');else if(!modeTouched.current&&resumedReading.current?.mode!=='ai')setMode(settingsValue.current.defaultMode||'raw');setChapterId(old=>list.some(c=>c.id===old)?old:targetId);}}).catch(e=>{if(alive)notify(errorText(e));}).finally(()=>{if(alive&&list?.length)setProgressLoadedBook(bookId);});return()=>{alive=false;};},[bookId,list,initialChapterId,notify]);
  useEffect(()=>{readerAlive.current=true;return()=>{readerAlive.current=false;cancelScheduledSpeech();lookupReqId.current++;selection.current=undefined;checkpointRef.current();playerRef.current?.stop();};},[]);
  useEffect(()=>{closeSelection();},[chapterId,chapter?.revision,mode]);
  const previousSource=useRef<{id:string;revision:number;text:string}|undefined>(undefined);
  useEffect(()=>{
    const previous=previousSource.current;
    if(previous?.id===chapterId&&(!chapter||chapter.revision!==previous.revision||chapter.text!==previous.text))stopReading();
    if(chapter?.id===chapterId)previousSource.current={id:chapter.id,revision:chapter.revision,text:chapter.text};
  },[chapterId,chapter?.id,chapter?.revision,chapter?.text]);
  useEffect(()=>{
    let alive=true;if(mode!=='ai')closeSelection();setConversionError('');
    if(mode!=='convert'||!chapter||chapter.id!==chapterId||names===undefined||globalNamesRevision===undefined||dictionaryRevision===undefined){setConverting(false);return;}
    if(sameSource&&snapshot?.signature!==semanticSignature&&!polishedConvertActive.current)stopReading();
    setConverting(true);
    const controller=new AbortController();
    void convert(chapter.text,names,{standardizePunctuation:true,capitalize:true},controller.signal).then(t=>{
      if(alive){captureAnchor();setSnapshot({id:chapter.id,revision:chapter.revision,text:chapter.text,signature:semanticSignature,tokens:t,backend});}
    }).catch(e=>{if(alive){setConversionError(errorText(e));notify(errorText(e));}}).finally(()=>{if(alive)setConverting(false);});
    return()=>{alive=false;controller.abort();};
  },[chapterId,chapter?.id,chapter?.revision,chapter?.text,mode,semanticSignature]);
  const conversionReady=sameSource&&snapshot?.signature===semanticSignature;
  const nameSnapshots=useRef(new AiNameSnapshots());
  const snapshotNames=(source:AiReadingSource,settings:ReadingAiSettings)=>nameSnapshots.current.get(source,settings,liveAiNames??[]);
  const aiNames=(mode==='ai'||mode==='convert'&&convertAiNext?.bookId===bookId&&convertAiNext.chapterId===chapterId)&&aiLoaded&&chapter?.id===chapterId&&liveAiNames!==undefined?snapshotNames({bookId,id:mode==='ai'?chapter.id:'background:'+chapter.id,revision:chapter.revision,text:chapter.text},requestAiSettings):liveAiNames??[];
  const aiSemantic=JSON.stringify([requestAiSettings,aiNames]);
  const aiSemanticOwner=JSON.stringify([bookId,chapterId]);
  const lastAiSemantic=useRef<{owner:string;value:string}|undefined>(undefined);
  useLayoutEffect(()=>{
    // A chapter hydration gap uses live Names before its source snapshot is ready.
    // Only compare stable semantics within the same chapter, never across a handoff.
    if(mode!=='ai'||chapter?.id!==chapterId||!aiLoaded||liveAiNames===undefined)return;
    const previous=lastAiSemantic.current;
    if(previous?.owner===aiSemanticOwner&&previous.value!==aiSemantic)stopReading();
    lastAiSemantic.current={owner:aiSemanticOwner,value:aiSemantic};
  },[aiSemantic,aiSemanticOwner,mode,chapter?.id,aiLoaded,liveAiNames===undefined]);
  const currentAiSource=chapter?.id===chapterId?{bookId,id:chapter.id,revision:chapter.revision,text:chapter.text}:undefined;

  const aiNamesSnapshot=useRef({bookId,names:aiNames});aiNamesSnapshot.current={bookId,names:liveAiNames??[]};
  const [pendingAiListen,setPendingAiListen]=useState('');
  const [showNamePacks,setShowNamePacks]=useState(false);
  const aiKey=currentAiSource?aiReadingKey(currentAiSource,requestAiSettings,aiNames):'';
  const backgroundAi=mode==='convert'&&convertAiNext?.bookId===bookId&&convertAiNext.chapterId===chapterId&&list?.[list.findIndex(c=>c.id===chapterId)+1]?.id===convertAiNext.nextId;
  const backgroundContext=backgroundAi?JSON.stringify([aiKey,convertAiNext!.nextId,nextRequestAiSettings]):'';
  const nextListedId=list?.[1+(list?.findIndex(c=>c.id===chapterId)??-1)]?.id;
  const foregroundPrewarmContext=JSON.stringify([aiKey,nextListedId,nextRequestAiSettings]);
  useEffect(()=>{setConvertAiNext(old=>old&&(old.bookId!==bookId||old.chapterId!==chapterId)?undefined:old);},[bookId,chapterId]);useEffect(()=>backgroundAiManager.onChapterStopped(key=>{aiStoppedTargets.current.add(key);if(key===aiKey){setAiError('Đã dừng dịch. Các phần đã hoàn thành sẽ được dùng khi thử lại.');}}),[aiKey]);
  const aiReady=!!aiKey&&aiText?.key===aiKey;
  const upcomingChapters=useMemo(()=>{
    if(!list?.length)return [];
    if(backgroundAi){
      const startIdx=list.findIndex(c=>c.id===convertAiNext!.nextId);
      return startIdx>=0?list.slice(startIdx,startIdx+preloadAiCount):[];
    }
    const idx=list.findIndex(c=>c.id===chapterId);
    return idx>=0?list.slice(idx+1,idx+1+preloadAiCount):[];
  },[list,backgroundAi,convertAiNext,chapterId,preloadAiCount]);
  const upcomingListedIds=useMemo(()=>upcomingChapters.map(c=>c.id),[upcomingChapters]);
  const modelLookupKey=JSON.stringify([aiKey,upcomingListedIds,nextRequestAiSettings]);
  const [modelCache,setModelCache]=useState<{key:string;current?:string;next?:string;currentDivision?:AiTranslateClientResponse['division'];nextDivision?:AiTranslateClientResponse['division'];currentExecution?:AiTranslateClientResponse['execution'];nextExecution?:AiTranslateClientResponse['execution'];upcoming?:Record<number,{model:string;division?:AiTranslateClientResponse['division'];key:string}>}>();
  useEffect(()=>{
    if(tool!=='ai'||!currentAiSource||!aiLoaded||liveAiNames===undefined)return;const stop=new AbortController();let alive=true;setModelCache({key:modelLookupKey});const timer=setTimeout(()=>stop.abort(),2000);
    const readCurrent=async()=>{const hit=await readCompletedAiReadingCache(currentAiSource,chapter?.epub?epubAiStorageSettings(requestAiSettings):requestAiSettings,nameSnapshots.current.peek(currentAiSource,requestAiSettings,liveAiNames??[]),stop.signal);if(alive&&!stop.signal.aborted&&hit)setModelCache(old=>({...old,key:modelLookupKey,current:aiResultModelLabel(hit),currentDivision:aiResultFacts(hit).division,currentExecution:hit.execution}));};
    const readUpcoming=upcomingListedIds.map((id,offset)=>activeChapter(bookId,id).then(async c=>{
      if(!c||c.bookId!==bookId||!alive||stop.signal.aborted)return;
      const source={bookId,id:c.id,revision:c.revision,text:c.text};
      const peekedNames=nameSnapshots.current.peek(source,nextRequestAiSettings,liveAiNames??[]);
      const key=aiReadingKey(source,nextRequestAiSettings,peekedNames);
      const sessionForChapter=c.epub?epubSession.current:aiSession.current;
      const ramHit=sessionForChapter?.get(key);
      const hit=ramHit??await readCompletedAiReadingCache(source,c.epub?epubAiStorageSettings(nextRequestAiSettings):nextRequestAiSettings,peekedNames,stop.signal);
      if(!alive||stop.signal.aborted||!hit)return;
      const division=sessionForChapter?.facts(key)?.division??aiResultFacts(hit).division;
      const model=aiResultModelLabel(hit);
      setModelCache(old=>({...old,key:modelLookupKey,...(offset===0?{next:model,nextDivision:division,nextExecution:hit.execution}:{}),upcoming:{...old?.upcoming,[offset]:{model,division,key}}}));
    }));
    void Promise.allSettled([readCurrent(),...readUpcoming]).finally(()=>clearTimeout(timer));
    return()=>{alive=false;clearTimeout(timer);stop.abort();};
  },[tool,modelLookupKey,aiLoaded,liveAiNames===undefined]);
  const aiPreview=aiParts?.key===aiKey?aiParts.state:undefined;
  const waitingForConvert=mode==='convert'&&(!conversionReady||converting)||mode==='ai'&&!aiReady;
  // Each exhausted round cools down before renewal. Stop/navigation invalidate its countdown.
  useEffect(()=>{aiAutoAttempt.current=0;aiAutomaticRetry.current=false;aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);},[aiKey,mode]);
  useEffect(()=>{
    if(!aiRetryAt)return;
    const plan=aiRecoveryPlan.current;let fired=false;
    const tick=()=>{
      if(fired||!plan||aiRecoveryPlan.current!==plan||plan.owner!==aiKey||aiStoppedTargets.current.has(plan.key))return;
      const left=Math.max(0,Math.ceil((aiRetryAt-Date.now())/1000));setAiRetryIn(left);
      if(left<=0&&navigator.onLine!==false){fired=true;aiAutomaticRetry.current=true;aiRenewTarget.current=plan.renewBudget?plan.key:'';aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiError('');setPreloadError('');if(plan.prewarm)setAiPrewarmRetry(n=>n+1);else setAiRetry(n=>n+1);}
    };
    tick();const timer=setInterval(tick,250);
    return()=>clearInterval(timer);
  },[aiRetryAt,aiKey,mode]);
  // Only input changes invalidate a next target. Assigning a new target must not retry an error.
  useEffect(()=>{
    if(mode!=='ai'&&!backgroundAi)return;const ref=backgroundAi?convertPrewarm:foregroundPrewarm,context=backgroundAi?backgroundContext:foregroundPrewarmContext,target=ref.current;
    if(!target||target.context!==context||target.key===aiReadingKey(target.source,nextRequestAiSettings,snapshotNames(target.source,nextRequestAiSettings)))return;
    aiSession.current!.cancel(target.key);epubSession.current!.cancel(target.key);ref.current=undefined;aiAutomaticRetry.current=false;aiAutoAttempt.current=0;aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);setAiPrewarmRetry(n=>n+1);
  },[mode,backgroundAi,backgroundContext,foregroundPrewarmContext,nextRequestAiSettings,names]);
  useEffect(()=>{retranslateBackupRef.current=undefined;forceRetranslateRef.current=0;},[chapterId,chapter?.revision]);
  useEffect(()=>{
    if(mode==='ai'||backgroundAi||!chapterId)return;
    if(progressLoadedBook===bookId||modeTouched.current)backgroundAiManager.onReaderNonAiMode(bookId,chapterId);
  },[mode,backgroundAi,bookId,chapterId,progressLoadedBook]);
  useEffect(()=>{
    const attemptKey=JSON.stringify([aiKey,aiRetry,aiRetranslateNonce]);
    const continuing=mode==='ai'&&foregroundAttempt.current?.key===attemptKey;
    const nextGeneration=aiNextStopGeneration.current;
    let alive=true;const prewarmAbort=new AbortController();if(!continuing){setAiError('');setAiFailureCode('');setAiFailureId('');setAiHistory([]);setAiActiveModel('');setAiParts(undefined);}setPreloadError('');setAiPreloadCode('');setNextAiState({key:aiKey,status:'idle'});
    if(mode!=='ai')foregroundAttempt.current=undefined;
    if(mode!=='ai'&&!backgroundAi)return;if(!currentAiSource)return; /* Keep pending prewarm through the live chapter lookup gap. */if(!aiLoaded||liveAiNames===undefined)return;
    const session=chapter?.epub?epubSession.current!:aiSession.current!,source=currentAiSource;let requestedNextKey:string|undefined;
    const failed=(e:unknown,isPrewarm:boolean)=>{
      const error=e as {name?:string;code?:string;requestId?:string};
      if(!alive||aiStoppedTargets.current.has(isPrewarm?requestedNextKey??'':aiKey)||isPrewarm&&nextGeneration!==aiNextStopGeneration.current||error?.name==='AbortError'
        ||isPrewarm&&requestedNextKey&&(backgroundAi?convertPrewarm.current?.key:foregroundPrewarm.current?.key)!==requestedNextKey)return;
      const retryKey=isPrewarm?requestedNextKey:aiKey;
      if(retryKey){const deadline=Math.max(aiSession.current?.retryDeadline(retryKey)??0,epubSession.current?.retryDeadline(retryKey)??0),plan=aiAutoRecoveryPlan(e,aiAutoAttempt.current,deadline);
        if(plan){aiAutoAttempt.current++;aiRetryIsPrewarm.current=isPrewarm;aiRecoveryPlan.current={key:retryKey,owner:aiKey,prewarm:isPrewarm,renewBudget:plan.renewBudget};setAiRetryIn(Math.ceil(plan.delay/1000));setAiRetryAt(Date.now()+plan.delay);}else{aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);}
      }
      if(isPrewarm){setAiPreloadCode(error.code??'');setAiPreloadId(error.requestId??'');setPreloadError(errorText(e));setNextAiState({key:aiKey,status:'error'});}
      else{setAiFailureCode(error.code??'');setAiFailureId(error.requestId??'');setAiError(errorText(e));}

    };
    const preferredModelsFor=(settingsForRun:ReadingAiSettings,readyCount:number,isPrewarm:boolean):string[]|undefined=>{
      if(settingsForRun.modelMode!=='auto'||!aiBufferTier.enabled)return undefined;
      const level=selectBufferTierLevel(readyCount,preloadAiCount,isPrewarm);
      if(isPrewarm)return [selectBufferTierModel(level,aiBufferTier)];
      const base=readingAiModels(settingsForRun);
      const listModels=resolveBufferTierModels(level,aiBufferTier,base,m=>aiSession.current?.isModelSoftCooling(m)??false);
      return listModels.length?listModels:undefined;
    };
    const runPrewarm=(upcomingIds:string[],isConvertBg:boolean)=>{
      setPrewarmSlots({owner:aiKey,items:{}});
      if(!upcomingIds.length){setPrewarmQueue({key:aiKey,status:{readyCount:0,totalCount:0}});return Promise.resolve();}
      const patchPrewarmSlot=(offset:number,patch:Partial<PrewarmSlotRuntime>)=>{
        if(!alive)return;
        setPrewarmSlots(old=>{
          const items=old.owner===aiKey?old.items:{};
          const prev=items[offset]??{status:'idle' as const};
          return {owner:aiKey,items:{...items,[offset]:{...prev,...patch}}};
        });
      };
      setNextAiState({key:aiKey,status:'loading'});setAiNextProgress(undefined);setAiNextModel('');setAiNextHistory([]);setAiPreloadId('');
      const prewarmRef=isConvertBg?convertPrewarm:foregroundPrewarm;
      const prewarmCtx=isConvertBg?backgroundContext:foregroundPrewarmContext;
      return runAiPrewarmQueue({
        currentKey:aiKey,
        upcomingIds,
        initialRetainedKeys:lookaheadKeys.current,
        signal:prewarmAbort.signal,
        isAlive:()=>alive&&nextGeneration===aiNextStopGeneration.current&&aiNamesSnapshot.current.bookId===bookId,
        isStopped:key=>aiStoppedTargets.current.has(key),
        loadChapter:async id=>{const next=await activeChapter(bookId,id);return next&&next.bookId===bookId?next:undefined;},
        computeKey:next=>{const nextSource={bookId,id:next.id,revision:next.revision,text:next.text};const nextNames=nameSnapshots.current.get(nextSource,nextRequestAiSettings,aiNamesSnapshot.current.names);return aiReadingKey(nextSource,nextRequestAiSettings,nextNames);},
        retain:keys=>{aiSession.current!.retain(keys);epubSession.current!.retain(keys);},
        onRetainedChange:keys=>{lookaheadKeys.current=keys.filter(k=>k!==aiKey);},
        onTarget:(offset,_ch,key)=>patchPrewarmSlot(offset,{key,status:'loading',error:undefined,errorCode:undefined,retryAt:undefined}),
        onItemStopped:(offset,key)=>patchPrewarmSlot(offset,{key,status:'stopped',retryAt:undefined}),
        onItemModel:(offset,key,model)=>patchPrewarmSlot(offset,{key,model:aiModelLabel(model),status:'loading',retryAt:undefined}),
        onItemProgress:(offset,key,progress)=>patchPrewarmSlot(offset,{key,progress,division:progress.division,status:'loading'}),
        onItemReady:(offset,ch,key,result)=>patchPrewarmSlot(offset,{key,status:'ready',model:aiResultModelLabel(result),division:(ch.epub?epubSession.current:aiSession.current)?.facts(key)?.division??result.division,progress:undefined,error:undefined,errorCode:undefined,retryAt:undefined}),
        onItemRetry:(offset,key,error,delayMs)=>patchPrewarmSlot(offset,{key,status:'retrying',error:errorText(error),errorCode:(error as {code?:string})?.code??'',retryAt:Date.now()+delayMs}),
        onItemError:(offset,key,error)=>patchPrewarmSlot(offset,{...(key?{key}:{}),status:'error',error:errorText(error),errorCode:(error as {code?:string})?.code??'',retryAt:undefined}),
        onFirstTarget:(next,nextKey)=>{requestedNextKey=nextKey;prewarmRef.current={context:prewarmCtx,key:nextKey,source:{bookId,id:next.id,revision:next.revision,text:next.text}};},
        onFirstStopped:()=>{setPreloadError('Đã dừng dịch sẵn. Nhấn tiếp tục khi muốn dịch phần còn thiếu.');setNextAiState({key:aiKey,status:'error'});},
        requestChapter:async(next,nextKey,{onModel,onProgress},ctx)=>{
          const nextSource={bookId,id:next.id,revision:next.revision,text:next.text};
          const nextNames=nameSnapshots.current.get(nextSource,nextRequestAiSettings,aiNamesSnapshot.current.names);
          const preferredModels=preferredModelsFor(nextRequestAiSettings,ctx.readyCount,true);
          const automatic=ctx.offset===0?aiAutomaticRetry.current:ctx.attempt>0;
          const renewBudget=ctx.offset===0?aiRenewTarget.current===nextKey:ctx.renewBudget;
          const reqOpts={immediate:true,automatic,renewBudget,isPrewarm:true,...(preferredModels?{preferredModels}:{})};
          return next.epub?epubSession.current!.request(nextSource,nextRequestAiSettings,nextNames,next.epub,onModel,onProgress,reqOpts):aiSession.current!.request(nextSource,nextRequestAiSettings,nextNames,undefined,onModel,onProgress,reqOpts);
        },
        retryPlan:(error,attempt,key)=>{
          const deadline=Math.max(aiSession.current?.retryDeadline(key)??0,epubSession.current?.retryDeadline(key)??0);
          return aiAutoRecoveryPlan(error,attempt,deadline);
        },
        onFirstModel:m=>{setAiNextModel(aiModelLabel(m));setAiNextHistory(old=>old.at(-1)===aiModelLabel(m)?old:[...old.slice(-7),aiModelLabel(m)]);},
        onFirstProgress:p=>{setAiNextProgress(p);},
        onFirstReady:(next,nextKey,nextResult)=>{
          if(prewarmRef.current?.key!==nextKey)return;
          setNextAiState({key:aiKey,status:'ready',execution:nextResult.execution,division:(next.epub?epubSession.current:aiSession.current)?.facts(nextKey)?.division});
          if(aiAutomaticRetry.current&&aiAutoAttempt.current>0){aiAutoAttempt.current=0;notify('Đã phục hồi bản AI chương sau.');}
          setAiNextModel(aiResultModelLabel(nextResult));setAiModelNotice({key:aiKey,text:'Chương sau: '+aiResultModelLabel(nextResult)});
        },
        onFirstError:e=>{failed(e,true);},
        onQueueChange:status=>{setPrewarmQueue({key:aiKey,status});},
      });
    };
    if(backgroundAi){
      if(aiPausedNextOwner.current===aiKey){setPreloadError('Đã dừng dịch sẵn.');setNextAiState({key:aiKey,status:'error'});return;}
      const retained=[aiKey,...(convertPrewarm.current?.context===backgroundContext?[convertPrewarm.current.key]:[]),...lookaheadKeys.current];aiSession.current!.retain(retained);epubSession.current!.retain(retained);
      const startIdx=list?.findIndex(c=>c.id===convertAiNext!.nextId)??-1;
      const upcoming=startIdx>=0?list!.slice(startIdx,startIdx+preloadAiCount).map(c=>c.id):[convertAiNext!.nextId];
      void runPrewarm(upcoming,true);return()=>{alive=false;prewarmAbort.abort();};
    }
    const retained=[aiKey,...(foregroundPrewarm.current?.context===foregroundPrewarmContext?[foregroundPrewarm.current.key]:[]),...lookaheadKeys.current];aiSession.current!.retain(retained);epubSession.current!.retain(retained);
    const onModel=(model:string)=>{backgroundAiManager.updateChapterModel(aiKey,model);if(alive){setAiActiveModel(aiModelLabel(model));setAiHistory(old=>old.at(-1)===aiModelLabel(model)?old:[...old.slice(-7),aiModelLabel(model)]);}},onProgress=(state:AiPartsProgress)=>{backgroundAiManager.updateChapterProgress(aiKey,state);if(alive)setAiParts({key:aiKey,state});};
    // A change to the next chapter's settings must not retry this foreground job.
    // Rebind observers so a retained in-flight job still publishes to this effect.
    const attempt=continuing?foregroundAttempt.current!:{key:attemptKey,onModel,onProgress} as ForegroundAiAttempt;
    attempt.onModel=onModel;attempt.onProgress=onProgress;foregroundAttempt.current=attempt;
    if(aiStoppedTargets.current.has(aiKey)){setAiError('Đã dừng dịch. Nhấn tiếp tục khi muốn dịch phần còn thiếu.');return()=>{alive=false;prewarmAbort.abort();};}
    const bypassCache=!continuing&&aiRetranslateNonce>0&&forceRetranslateRef.current===aiRetranslateNonce;
    if(bypassCache)forceRetranslateRef.current=0;
    const fgPreferred=preferredModelsFor(requestAiSettings,0,false);
    const fgOpts={immediate:true,automatic:aiAutomaticRetry.current,renewBudget:aiRenewTarget.current===aiKey,bypassCache,...(fgPreferred?{preferredModels:fgPreferred}:{})};
    const request=attempt.promise??(attempt.promise=chapter?.epub?epubSession.current!.request(source,requestAiSettings,aiNames,chapter.epub,m=>attempt.onModel(m),p=>attempt.onProgress(p),fgOpts):aiSession.current!.request(source,requestAiSettings,aiNames,undefined,m=>attempt.onModel(m),p=>attempt.onProgress(p),fgOpts));if(!session.get(aiKey)&&chapter)backgroundAiManager.trackChapterTask({key:aiKey,bookId,chapterId:chapter.id,bookTitle:book?.displayTitle||book?.title||'',chapterTitle:chapter.displayTitle||chapter.title||'',model:requestAiSettings.model,promise:request});
    void request.then(async result=>{
      if(!alive||aiStoppedTargets.current.has(aiKey))return;retranslateBackupRef.current=undefined;if(aiAutomaticRetry.current&&aiAutoAttempt.current>0){aiAutoAttempt.current=0;notify('Đã phục hồi dịch AI, tiếp tục đọc/nghe.');}setAiText({key:aiKey,text:result.result,textMap:result.textMap,execution:result.execution,division:(chapter?.epub?epubSession.current:aiSession.current)?.facts(aiKey)?.division,modelsSummary:aiResultModelLabel(result),...('nodes' in result?{nodes:result.nodes as string[]}: {})});setAiModelNotice({key:aiKey,text:'Bản dịch: '+aiResultModelLabel(result)});
      if(!preloadAi||aiPausedNextOwner.current===aiKey)return;
      const index=list?.findIndex(c=>c.id===source.id)??-1;
      const upcoming=index>=0?list!.slice(index+1,index+1+preloadAiCount).map(c=>c.id):[];
      if(!upcoming.length)return;
      await runPrewarm(upcoming,false);
    }).catch(e=>{const isPrewarm=!!session.get(aiKey);if(isPrewarm||!attempt.errorHandled){if(alive&&!isPrewarm&&e?.name!=='AbortError')attempt.errorHandled=true;failed(e,isPrewarm);}});
    return()=>{alive=false;prewarmAbort.abort();};
  },[mode,aiKey,aiLoaded,liveAiNames===undefined,preloadAi,preloadAiCount,aiBufferTier,aiRetry,aiRetranslateNonce,aiPrewarmRetry,list,backgroundAi,backgroundContext,nextRequestAiSettings,foregroundPrewarmContext]);
  const displayTokens=useMemo(()=>{if(!chapter)return tokens;const edits=tempWordEdits.filter(e=>e.chapterId===chapter.id&&e.revision===chapter.revision);return applyCompatibleReaderWordEdits(chapter.text,tokens,edits).tokens;},[chapter?.id,chapter?.revision,tokens,tempWordEdits]);
  const [convertedAi,setConvertedAi]=useState<{source:typeof aiText;text:string;nodes?:string[];signature:string}>();
  const completedAi=mode==='ai'&&aiReady?aiText:undefined;
  const aiConversion=completedAi&&convertedAi?.source===completedAi&&convertedAi.signature===semanticSignature?convertedAi:undefined;
  useEffect(()=>{
    if(!completedAi||aiConversion||backend==='unset'||!names||speech!=='idle')return;
    const input=completedAi.nodes??[completedAi.text];
    if(!input.some(text=>/\p{Script=Han}/u.test(text)))return;
    const controller=new AbortController();
    void (async()=>{
      if(backend==='local'&&!await db.dictionaries.count())await installDefaultDictionaries();
      controller.signal.throwIfAborted();
      const result=await convertRemainingHan(input,(liveAiNames??names).map(row=>row.value),async text=>
        (await convert(text,names,{standardizePunctuation:false,capitalize:false},controller.signal)).map(token=>token.targetText).join('').trim(),controller.signal);
      if(!controller.signal.aborted)setConvertedAi({source:completedAi,text:result.join('\n'),nodes:completedAi.nodes?result:undefined,signature:semanticSignature});
    })().catch(()=>{/* Keep the completed translation available if Convert is unavailable. */});
    return()=>controller.abort();
  },[completedAi,aiConversion,backend,names,liveAiNames,semanticSignature,speech]);
  const retranslateBackup=mode==='ai'&&!aiReady&&chapter&&retranslateBackupRef.current?.chapterId===chapter.id&&retranslateBackupRef.current.revision===chapter.revision?retranslateBackupRef.current.value:undefined;
  const baseEpubNodes=useMemo(()=>chapter?.epub?(mode==='raw'?chapter.epub.nodes:mode==='ai'?(aiReady?(aiConversion?.nodes??aiText!.nodes):aiPreview?.text?aiPreview.nodes:retranslateBackup?.nodes):sameSource?convertedEpubNodes(chapter.epub,displayTokens,dictionaryRevision==='[]'):undefined):undefined,[chapter?.epub,mode,aiReady,aiConversion?.nodes,aiText?.nodes,aiPreview?.text,aiPreview?.nodes,retranslateBackup?.nodes,sameSource,displayTokens,dictionaryRevision]);
  const polishCancel=useRef<(()=>void)|undefined>(undefined);
  const [clearingPolish,setClearingPolish]=useState(false),[suppressedPolish,setSuppressedPolish]=useState('');
  const [polishInput,setPolishInput]=useState<ConvertPolishInput>();
  const [nameDiscovery,setNameDiscovery]=useState<NameDiscoveryInput>();
  useEffect(()=>setNameDiscovery(undefined),[chapterId,chapter?.revision,chapter?.text]);
  useEffect(()=>setPolishInput(undefined),[chapterId,chapter?.revision,chapter?.text]);
  const baseConvert=useMemo(()=>sameSource?(baseEpubNodes?baseEpubNodes.join('\n'):displayTokens.map(t=>t.targetText).join('')):'',[sameSource,baseEpubNodes,displayTokens]);
  const polishIdentity=JSON.stringify([chapterId,chapter?.revision,chapter?.text]);
  const [polishKey,setPolishKey]=useState<{identity:string;key:string}>();
  useEffect(()=>{let alive=true;if(chapter&&baseConvert)void convertPolishKey(chapterId,chapter.revision,baseConvert,chapter.text).then(key=>{if(alive)setPolishKey({identity:polishIdentity,key});});return()=>{alive=false;};},[polishIdentity,!!baseConvert]);
  const replacementRow=useLiveQuery(async()=>polishKey?.identity===polishIdentity?{key:polishKey.key,value:(await db.settings.get(polishKey.key))?.value as AppliedPolish|undefined}:undefined,[polishKey?.key,polishIdentity]);
  const storedReplacement=suppressedPolish!==polishIdentity&&polishKey?.identity===polishIdentity&&replacementRow?.key===polishKey?.key?replacementRow?.value:undefined;
  const livePolishPairs=useMemo(()=>chapter&&baseConvert?pairPolishSource(chapter.text,baseConvert,displayTokens,chapter.epub?.nodes,baseEpubNodes):[],[chapter?.text,baseConvert,displayTokens,baseEpubNodes]);
  useEffect(()=>{if(!chapter||!baseConvert||polishKey?.identity!==polishIdentity)return;const controller=new AbortController();void convertPolishKey(chapterId,chapter.revision,baseConvert).then(legacy=>adoptLegacyPolish(polishKey.key,legacy,baseConvert,livePolishPairs,controller.signal)).catch(error=>{if(!controller.signal.aborted)notify(errorText(error));});return()=>controller.abort();},[polishKey?.key,polishIdentity,baseConvert]);
  const replacement=useMemo(()=>rebasePolishResult(baseConvert,livePolishPairs,storedReplacement),[baseConvert,livePolishPairs,storedReplacement]);
  const epubNodeResult=useMemo(()=>{let polishedText=mode==='convert'&&replacement?.applied===true&&typeof replacement.text==='string'?replacement.text:undefined;let epubNodes=baseEpubNodes;if(polishedText!==undefined&&baseEpubNodes){try{epubNodes=polishedEpubNodes(baseEpubNodes,polishedText);}catch{polishedText=undefined;}}return {polishedText,epubNodes};},[mode,replacement?.applied,replacement?.text,baseEpubNodes]);
  const {polishedText,epubNodes}=epubNodeResult;
  polishedConvertActive.current=polishedText!==undefined;
  const renderedText=mode==='ai'?(aiReady?(aiConversion?.text??aiText!.text):aiPreview?.text||aiPreview?.previewText||retranslateBackup?.text||''):mode==='convert'?(polishedText??baseConvert):chapter?.id===chapterId?chapter.text:'';
  const untouchedRanges=useMemo(()=>polishedText===undefined?[]:untouchedPolishRanges(baseConvert,polishedText,replacement),[baseConvert,polishedText,replacement]);
  const convertEpubWords=useMemo(()=>{
    if(mode!=='convert'||!chapter?.epub)return undefined;
    const words=convertedEpubWords(chapter.epub,displayTokens,dictionaryRevision==='[]');
    if(polishedText===undefined)return words;
    return baseEpubNodes&&epubNodes?polishedEpubWords(words,baseEpubNodes,epubNodes,untouchedRanges):[];
  },[mode,chapter?.epub,displayTokens,dictionaryRevision,polishedText,baseEpubNodes,epubNodes,untouchedRanges]);
  const chapterImages=useMemo(()=>mode==='ai'?nameImagesForSource(chapter?.text||'',aiNames):mode==='convert'?displayTokens.flatMap(t=>t.nameImage?[t.nameImage]:[]):[],[mode,chapter?.text,aiNames,displayTokens]);
  const imageMatches=useMemo(()=>findNameImages(renderedText,chapterImages),[renderedText,chapterImages]);
  const [epubVisibleKey,setEpubVisibleKey]=useState('');
  const [epubFallbackChapter,setEpubFallbackChapter]=useState('');
  const epubTextFallback=!!chapter?.epub&&epubFallbackChapter===chapterId;
  const epubRenderKey=useMemo(()=>JSON.stringify([bookId,JSON.stringify(book?.epub?.source)??'',chapter?.epub,epubNodes]),[bookId,book?.epub?.source,chapter?.epub,epubNodes]);
  // Observe committed reader content only; background progress and hidden tabs are not visible.
  useEffect(()=>{if(mode!=='ai'||!aiKey)return;const visible=()=>{if(document.visibilityState==='hidden')return;const frameReady=!chapter?.epub||epubTextFallback||epubVisibleKey===epubRenderKey;(chapter?.epub?epubSession.current:aiSession.current)?.visible(aiKey,frameReady&&!!aiPreview?.previewText,frameReady&&(aiReady||!!aiPreview?.text));};visible();document.addEventListener('visibilitychange',visible);return()=>document.removeEventListener('visibilitychange',visible);},[mode,aiKey,chapter?.epub,aiReady,aiPreview?.previewText,aiPreview?.text,epubVisibleKey,epubRenderKey,epubTextFallback]);
  // TXT stream previews contain only closed paragraphs, not the unfinished tail.
  // EPUB previews remain structured: listen only after node validation.
  const speechText=ttsTextOverride||(mode==='ai'&&!aiReady?(aiPreview?.text||(!chapter?.epub?aiPreview?.previewText:'')||''):renderedText);
  const paragraphs=useMemo(()=>paragraphRanges(renderedText),[renderedText]);
  const cursorSemantic=mode==='ai'?aiKey:mode==='convert'?JSON.stringify([semanticSignature,polishedText===undefined?'':polishKey?.key,polishedText===undefined?'':replacement?.updatedAt]):'raw';
  const cursorOwner=JSON.stringify([bookId,chapterId,chapter?.revision,chapter?.text,mode,cursorSemantic]);
  // Old audio may finish while a replacement draft is shown. Its offsets do
  // not highlight/scroll the new prose until playback joins the new draft.
  const playingSource=listeningSource.current;
  const sentence=(mode==='ai'||polishedText!==undefined)&&playingSource&&(playingSource.owner!==cursorOwner||!renderedText.startsWith(playingSource.text))?undefined:playerSentence;
  const [ttsIdentity,setTtsIdentity]=useState<{key:string;value:Pick<TtsCursor,'bookId'|'chapterId'|'revision'|'mode'|'sourceHash'|'semanticHash'|'renderedHash'>}>();
  const identityKey=JSON.stringify([bookId,chapterId,chapter?.revision,chapter?.text,mode,cursorSemantic,speechText,waitingForConvert]);
  // One explicit continue affordance after reload; playback still needs a user gesture.
  const cursorResumable=speech!=='playing'&&speech!=='loading'&&!!ttsIdentity&&ttsIdentity.key===identityKey&&!ttsTextOverride&&matchingTtsCursor(restoredCursor.current,ttsIdentity.value);
  useEffect(()=>{let alive=true;if(!chapter||chapter.id!==chapterId||waitingForConvert||!speechText)return;
    void Promise.all([ttsHash(chapter.text),ttsHash(cursorSemantic),ttsHash(speechText)]).then(([sourceHash,semanticHash,renderedHash])=>{if(alive)setTtsIdentity({key:identityKey,value:{bookId,chapterId,revision:chapter.revision,mode,sourceHash,semanticHash,renderedHash}});}).catch(()=>{});
    return()=>{alive=false;};
  },[identityKey]);
  useEffect(()=>{if(cursorRestoreDone.current||!chapter||chapter.id!==chapterId||!settingsHydrated||!aiLoaded||liveAiNames===undefined||aiGlobalNames===undefined||dictionaryRevision===undefined)return;
    let alive=true;const cursor=restoredCursor.current;
    if(!cursor||cursor.chapterId!==chapterId){cursorRestoreDone.current=true;return;}
    void ttsHash(chapter.text).then(hash=>{if(!alive)return;cursorRestoreDone.current=true;if(cursor.revision!==chapter.revision||cursor.sourceHash!==hash){restoredCursor.current=undefined;clearTtsCursor(bookId);return;}if(!modeTouched.current&&cursor.mode!=='convert'&&resumedReading.current?.chapterId!==chapterId)setMode(cursor.mode);settingsValue.current={...settingsValue.current,voiceId:cursor.voiceId,ttsRate:cursor.rate};setSettingsState(settingsValue.current);}).catch(()=>{});
    return()=>{alive=false;};
  },[chapterId,chapter?.id,chapter?.revision,chapter?.text,settingsHydrated,aiLoaded,liveAiNames,aiGlobalNames,dictionaryRevision]);
  checkpointRef.current=()=>{const cursor=activeCursor.current;if(!cursor)return;const position=playerRef.current!.position();const marker=`${position.offset}:${position.audioTime}`;if(marker===lastCheckpoint.current)return;lastCheckpoint.current=marker;const updated={...cursor,...position,grouping:playerRef.current!.chunking(),updatedAt:Date.now()};activeCursor.current=updated;restoredCursor.current=updated;writeTtsCursor(updated);};
  useEffect(()=>{
    const started=listeningSource.current;
    // A preview has no durable identity. Adopt the final identity only while the
    // same source/prompt is still playing and the spoken prefix is unchanged.
    if(mode!=='ai'||!aiReady||ttsTextOverride||ttsIdentity?.key!==identityKey||activeCursor.current||!partialListen.current||!['loading','playing','paused','error'].includes(speech)||!started||started.owner!==cursorOwner||!speechText.startsWith(started.text))return;
    activeCursor.current={version:1,...ttsIdentity.value,voiceId:started.voiceId,rate:started.rate,...playerRef.current!.position(),grouping:playerRef.current!.chunking(),updatedAt:Date.now()};
    lastCheckpoint.current='';checkpointRef.current();
  },[mode,aiReady,ttsIdentity,identityKey,cursorOwner,speechText,speech,ttsTextOverride]);
  useEffect(()=>{const checkpoint=()=>checkpointRef.current();const timer=setInterval(checkpoint,1000);window.addEventListener('pagehide',checkpoint);document.addEventListener('visibilitychange',checkpoint);return()=>{clearInterval(timer);window.removeEventListener('pagehide',checkpoint);document.removeEventListener('visibilitychange',checkpoint);};},[]);
  const manualScrollUntil=useRef(0);
  useEffect(()=>{const manual=(event:Event)=>{if(event instanceof KeyboardEvent&&!['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))return;readingScrollEpoch.current++;manualScrollUntil.current=Date.now()+3000;};window.addEventListener('wheel',manual,{passive:true});window.addEventListener('touchmove',manual,{passive:true});window.addEventListener('pointerdown',manual,{passive:true});window.addEventListener('keydown',manual);return()=>{window.removeEventListener('wheel',manual);window.removeEventListener('touchmove',manual);window.removeEventListener('pointerdown',manual);window.removeEventListener('keydown',manual);};},[]);
  useEffect(()=>{
    if(!sentence||ttsTextOverride||speech!=='playing')return;
    const follow=()=>{if(document.hidden||Date.now()<manualScrollUntil.current)return;const target=article.current?.querySelector('.speaking');if(!target)return;const rect=target.getBoundingClientRect();if(rect.bottom<80||rect.top>window.innerHeight-100)target.scrollIntoView({block:'center',behavior:'smooth'});};
    let timer:ReturnType<typeof setInterval>|undefined;
    const visibility=()=>{clearInterval(timer);timer=undefined;if(!document.hidden){follow();timer=setInterval(follow,500);}};
    visibility();document.addEventListener('visibilitychange',visibility);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',visibility);};
  },[sentence,speech,ttsTextOverride]);

  useEffect(()=>{
    if(mode!=='ai'||!chapter||chapter.id!==chapterId)return;
    let alive=true;
    void saveAiReadingProgress({bookId,id:chapter.id,revision:chapter.revision,text:chapter.text},()=>alive).then(async saved=>{
      if(!alive||!saved)return;
      const latest=await db.progress.get(bookId);
      if(alive&&latest){lastSavedProgress.current=latest;positionObservedAt.current=Math.max(positionObservedAt.current,latest.updatedAt);}
    }).catch(e=>{if(alive)notify(errorText(e));});
    return()=>{alive=false;};
  },[bookId,chapterId,chapter?.id,chapter?.revision,mode]);
  useEffect(()=>{
    const onSharedProgress=(event:Event)=>{
      const record=(event as CustomEvent).detail as {kind?:string;bookId?:string;value?:Progress|null}|undefined;
      if(record?.kind!=='progress'||record.bookId!==bookId||!record.value||!record.value.reading)return;
      const incoming=record.value;
      const activeChapterId=currentChapter.current?.id||chapterId;
      const sameChapter=incoming.chapterId===activeChapterId;
      const sameMode=(incoming.mode==='ai')===(mode==='ai');
      const nearParagraph=Math.abs(incoming.paragraph-position.current.paragraph)<3;
      if(sameChapter&&sameMode&&nearParagraph){
        lastSavedProgress.current=incoming;
        positionObservedAt.current=Math.max(positionObservedAt.current,incoming.updatedAt);
        return;
      }
      remoteSupersedesAt.current=Math.max(remoteSupersedesAt.current,incoming.updatedAt);
      const target=list?.find(c=>c.id===incoming.chapterId);
      setSyncedProgressPrompt({progress:incoming,chapterTitle:target?.displayTitle||target?.title||'chương khác'});
    };
    window.addEventListener('shared-state-applied',onSharedProgress);
    return()=>window.removeEventListener('shared-state-applied',onSharedProgress);
  },[bookId,chapterId,mode,list]);
  function jumpToSyncedProgress(){
    const target=syncedProgressPrompt?.progress;if(!target)return;
    setSyncedProgressPrompt(undefined);remoteSupersedesAt.current=0;positionDirty.current=false;lastSavedProgress.current=target;
    stopReading();setConvertAiNext(undefined);setTtsTextOverride('');setSavedPromptSession(undefined);closeSelection();setToc(false);
    positionChapter.current=undefined;positionRevision.current=undefined;
    if(target.mode==='ai'){modeTouched.current=true;setMode('ai');}
    else if(mode==='ai'){modeTouched.current=true;setMode(settingsValue.current.defaultMode||'raw');}
    if(target.chapterId!==chapterId)setChapterId(target.chapterId);else setProgressRestoreNonce(n=>n+1);
  }
  function dismissSyncedProgress(){
    const floor=syncedProgressPrompt?.progress.updatedAt??remoteSupersedesAt.current;
    setSyncedProgressPrompt(undefined);remoteSupersedesAt.current=0;
    positionObservedAt.current=readingObservationTime(Math.max(positionObservedAt.current,floor));
    positionDirty.current=true;save(true);
  }
  const blocks=useMemo(()=>{
    if(mode!=='convert')return [];
    if(polishedText!==undefined)return polishWordBlocks(renderedText,displayTokens,untouchedRanges);
    return readerTokenBlocks(displayTokens);
  },[displayTokens,mode,polishedText,renderedText,untouchedRanges]);
  useEffect(()=>{if(mode==='ai'&&!aiReady&&(!!chapter?.epub||!aiPreview?.text?.trim())||!chapter||chapter.id!==chapterId||!paragraphs.length)return;let alive=true;let ready=false;let timeout:ReturnType<typeof setTimeout>;let observer:IntersectionObserver|undefined;const manualEpoch=restoreEpoch.current.epoch;
    const alreadyRestored=positionChapter.current===chapter.id&&positionRevision.current===chapter.revision;
    void (alreadyRestored?Promise.resolve(undefined):db.progress.get(bookId)).then(p=>{if(!alive)return;if(mode==='ai'&&!aiReady&&p?.reading&&p.mode==='ai'&&p.chapterId===chapter.id&&p.revision===chapter.revision&&p.paragraph>=paragraphs.length)return;if(alreadyRestored)ready=true;else{const target=p?.chapterId===chapter.id&&p.revision===chapter.revision&&(p.mode==='ai')===(mode==='ai')?Math.min(p.paragraph,paragraphs.length-1):0;position.current={paragraph:target,offset:0};timeout=setTimeout(()=>{if(!alive)return;const interrupted=readingScrollEpoch.current!==manualEpoch;if(!interrupted)article.current?.querySelector(`[data-paragraph="${target}"]`)?.scrollIntoView({block:'start'});explicitStartPending.current=false;positionChapter.current=chapter.id;positionRevision.current=chapter.revision;ready=true;const unchanged=!!p?.reading&&p.chapterId===chapter.id&&p.revision===chapter.revision&&(p.mode==='ai')===(mode==='ai')&&p.paragraph===target&&p.offset===0;if(interrupted){positionObservedAt.current=0;positionDirty.current=false;observer?.disconnect();article.current?.querySelectorAll('[data-paragraph]').forEach(row=>observer?.observe(row));}else if(unchanged){positionObservedAt.current=p.updatedAt;positionDirty.current=false;lastSavedProgress.current=p;}else{if(document.visibilityState==='visible')positionObservedAt.current=readingObservationTime(Math.max(p?.reading?p.updatedAt:0,remoteSupersedesAt.current));else positionObservedAt.current=p?.updatedAt??0;positionDirty.current=positionObservedAt.current>0;save();}},80);}
      observer=new IntersectionObserver(entries=>{if(!alive||!ready||document.visibilityState!=='visible')return;const visible=entries.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top);if(visible[0]){const nextParagraph=Number((visible[0].target as HTMLElement).dataset.paragraph);if(nextParagraph!==position.current.paragraph||positionObservedAt.current===0){positionObservedAt.current=readingObservationTime(Math.max(positionObservedAt.current,remoteSupersedesAt.current));position.current.paragraph=nextParagraph;positionDirty.current=true;remoteSupersedesAt.current=0;setSyncedProgressPrompt(undefined);clearTimeout(progressTimer.current);progressTimer.current=setTimeout(()=>save(),600);}}}, {rootMargin:'-15% 0px -60% 0px'});
      article.current?.querySelectorAll('[data-paragraph]').forEach(p=>observer!.observe(p));
    }).catch(e=>{if(alive)notify(errorText(e));});const visibility=()=>{if(ready)save(document.hidden);};const pagehide=()=>{if(ready)save(true);};document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pagehide);return()=>{alive=false;clearTimeout(timeout);clearTimeout(progressTimer.current);observer?.disconnect();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pagehide);if(ready)save(true);};
  },[chapterId,chapter?.id,chapter?.revision,paragraphs.length,mode,aiReady,!!aiPreview?.text,epubTextFallback,progressRestoreNonce]);
  const currentIndex=list?.findIndex(c=>c.id===chapterId)??0;
  const nextAiStatus=(mode==='ai'&&preloadAi||backgroundAi)&&list?.[currentIndex+1]&&nextAiState.key===aiKey?nextAiState.status:'idle';
  const retryAi=(next=false,value?:ReadingAiSettings)=>{
    if(next)aiPausedNextOwner.current='';
    aiStoppedTargets.current.delete(next?(backgroundAi?convertPrewarm.current?.key:foregroundPrewarm.current?.key)??'':aiKey);aiRenewTarget.current='';aiAutomaticRetry.current=false;aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);
    if(value){if(next&&mode==='ai')setSavedPromptSession({chapterId,retry:aiRetry,settings:requestAiSettings});else setSavedPromptSession(undefined);setAiSettings(value);}
    if(aiLoadError)setAiHydrateRetry(n=>n+1);else if(next)setAiPrewarmRetry(n=>n+1);else setAiRetry(n=>n+1);
  };
  const panelNext=backgroundAi||mode==='ai'&&aiReady;
  const panelProgress=panelNext?aiNextProgress:aiPreview;
  const panelError=aiLoadError||(panelNext?preloadError:aiError);
  const panelAction=aiFailureAction(panelNext?aiPreloadCode:aiFailureCode);
  const panelRunning=panelNext?nextAiStatus==='loading':mode==='ai'&&!aiReady&&!aiError&&!aiLoadError;

  const retranslateChapter=()=>{
    if(!chapter||!currentAiSource)return;
    stopReading();
    closeSelection();
    setConvertAiNext(undefined);
    setSavedPromptSession(undefined);
    if(aiText&&aiReady)retranslateBackupRef.current={chapterId:chapter.id,revision:chapter.revision,value:aiText};
    setAiText(undefined);
    setAiModelNotice(undefined);
    aiStoppedTargets.current.clear();
    aiRenewTarget.current='';aiAutomaticRetry.current=false;aiAutoAttempt.current=0;aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);
    foregroundAttempt.current=undefined;
    modeTouched.current=true;
    if(mode!=='ai')setMode('ai');
    setTool('');
    const nextNonce=aiRetranslateNonce+1;
    forceRetranslateRef.current=nextNonce;
    setAiRetranslateNonce(nextNonce);
  };
  const restoreRetranslateBackup=()=>{
    const backup=retranslateBackup;
    if(!backup)return;
    retranslateBackupRef.current=undefined;
    backgroundAiManager.cancelChapterTask(aiKey);
    aiStoppedTargets.current.delete(aiKey);
    aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);
    setAiError('');setAiFailureCode('');setAiFailureId('');
    setAiText({...backup,key:aiKey});
  };
  const stopAi=()=>{aiStoppedTargets.current.add(aiKey);aiAutomaticRetry.current=false;aiRenewTarget.current='';setPendingAiListen('');aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);backgroundAiManager.cancelChapterTask(aiKey);setAiError('Đã dừng dịch. Các phần đã hoàn thành sẽ được dùng khi thử lại.');};
  const pauseAiRecovery=()=>{
    if(!panelNext){stopAi();return;}
    aiPausedNextOwner.current=aiKey;setPreloadError('Đã dừng dịch sẵn. Các phần hoàn tất được giữ.');setNextAiState({key:aiKey,status:'error'});
    const target=aiRecoveryPlan.current?.key??(panelNext?(backgroundAi?convertPrewarm.current?.key:foregroundPrewarm.current?.key):aiKey);
    if(target){aiStoppedTargets.current.add(target);aiSession.current?.cancel(target);epubSession.current?.cancel(target);}
    if(panelNext)aiNextStopGeneration.current++;
    aiRecoveryPlan.current=undefined;aiAutomaticRetry.current=false;aiRenewTarget.current='';setAiRetryAt(0);setAiRetryIn(0);
  };
  function stopReading(clear=true){cancelScheduledSpeech();listeningSource.current=undefined;setPendingAiListen('');continueRef.current=false;partialListen.current=false;partialEnded.current=false;startedPartial.current=false;lastSpokenEnd.current=0;setPartialWait(false);if(clear){activeCursor.current=undefined;restoredCursor.current=undefined;lastCheckpoint.current='';clearTtsCursor(bookId);}else checkpointRef.current();playerRef.current?.stop(!clear);}
  function handleListen(){
    closeSelection();if(pendingAiListen||partialWait){stopReading();return;}cancelScheduledSpeech();
    // Pause/resume belongs to the current audio even while a new Name/progress
    // rendering is computing its identity. Hash readiness gates new playback only.
    if(speech==='loading'||speech==='playing'){playerRef.current?.pause();return;}
    if(speech==='paused'||speech==='error'){playerRef.current?.resume();return;}
    if(mode!=='ai'&&!(mode==='convert'&&polishedText!==undefined)){selectReaderMode('ai');setPendingAiListen(chapterId);return;}
    if((mode==='ai'&&!aiReady&&!canStartPartialListen({text:speechText}))||(mode==='convert'&&ttsIdentity?.key!==identityKey)){setPendingAiListen(chapterId);return;}
    play();
  }
  useEffect(()=>{if(continueRef.current&&!autoNext){continueRef.current=false;setPendingAiListen('');playerRef.current?.prepareNext();return;}const readyToPlay=mode==='convert'?polishedText!==undefined&&ttsIdentity?.key===identityKey:aiReady?ttsIdentity?.key===identityKey:canStartPartialListen({text:speechText});if(pendingAiListen===chapterId&&(mode==='ai'||mode==='convert')&&readyToPlay){const automatic=continueRef.current;continueRef.current=false;setPendingAiListen('');play(!automatic);}},[pendingAiListen,chapterId,mode,aiReady,ttsIdentity,identityKey,autoNext,speechText]);
  async function chooseConvert(){
    if(clearingPolish)return;if(mode!=='convert'||tool==='ai'){selectReaderMode('convert');return;}
    const target=chapterId,identity=polishIdentity;polishCancel.current?.();setPolishInput(undefined);setSuppressedPolish(identity);setClearingPolish(true);selectReaderMode('convert');
    try{await clearPolishChapter(target);if(readerAlive.current)notify('Đã hủy cache trau chuốt chương này. Đang đọc Convert thuần.');}
    catch(e){if(readerAlive.current){setSuppressedPolish(old=>old===identity?'':old);notify(errorText(e));}}
    finally{if(readerAlive.current)setClearingPolish(false);}
  }
  function selectReaderMode(next:typeof mode){if(next==='ai'&&aiStoppedTargets.current.delete(aiKey))setAiRetry(n=>n+1);setConvertAiNext(undefined);if(next==='convert'&&backend==='local')void installDefaultDictionaries().catch(e=>setConversionError(errorText(e)));modeTouched.current=true;if(next!==mode){save();remoteSupersedesAt.current=0;setSyncedProgressPrompt(undefined);positionChapter.current=undefined;positionRevision.current=undefined;setSavedPromptSession(undefined);}closeSelection();stopReading();setTool(old=>old==='ai'?'':old);setMode(next);}
  function clickAiMode(){aiPausedNextOwner.current='';if(mode!=='convert'){selectReaderMode('ai');return;}const nextId=list?.[currentIndex+1]?.id;if(!currentAiSource)return;if(!nextId){notify('Không còn chương sau để dịch sẵn AI.');return;}if(backgroundAi&&nextAiState.key===aiKey&&nextAiState.status==='loading')return;if(convertPrewarm.current)aiStoppedTargets.current.delete(convertPrewarm.current.key);modeTouched.current=true;aiAutomaticRetry.current=false;aiRecoveryPlan.current=undefined;setAiRetryAt(0);setAiRetryIn(0);setConvertAiNext({bookId,chapterId,nextId});setAiPrewarmRetry(n=>n+1);notify('Giữ bản Convert. Đang chuẩn bị AI cho chương sau.');}
  function toggleAi(){closeSelection();toggleTool('ai');}
  function openToc(){setTool('');setNamePanel(false);setTocFilter('');setTocPage(Math.max(0,Math.floor(currentIndex/60)));setToc(true);}
  function changeChapter(id:string,keepPlaying=false){save();remoteSupersedesAt.current=0;setSyncedProgressPrompt(undefined);positionChapter.current=undefined;positionRevision.current=undefined;if(backgroundAi&&convertAiNext?.nextId===id)setMode('ai');setConvertAiNext(undefined);stopReading(!keepPlaying);activeCursor.current=undefined;continueRef.current=keepPlaying;if(keepPlaying)setPendingAiListen(id);setTtsTextOverride('');setSavedPromptSession(undefined);closeSelection();setChapterId(id);setToc(false);}
  useEffect(()=>{if(chapterId)onChapterChange?.(chapterId,chapterRouteNumber(list??[],chapterId));},[chapterId,list,onChapterChange]);
  useEffect(()=>{const keys=(event:KeyboardEvent)=>{const target=event.target as HTMLElement;if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.repeat||target.closest('input,textarea,select,[contenteditable="true"]')||tool||namePanel||toc||selected||edit!==null||ttsEditor)return;const index=list?.findIndex(c=>c.id===chapterId)??-1;const next=event.key==='ArrowRight'?list?.[index+1]:event.key==='ArrowLeft'?list?.[index-1]:undefined;if(next){event.preventDefault();changeChapter(next.id);}};document.addEventListener('keydown',keys);return()=>document.removeEventListener('keydown',keys);},[list,chapterId,tool,namePanel,toc,selected,edit,ttsEditor,save,backgroundAi,convertAiNext]);
  async function openNames(){if(!names){notify('Đang tải kho Name…');return;}setTool('');setPackNotice('');setPackError('');if(nameDirty.current){setNamePanel(true);return;}const req=++openNamesReq.current;const scopeAlbum=nameAlbumRoot(book?.album)??null,snapshot=names||[];const commonMap=await readCommonNameValueMap();if(!readerAlive.current||req!==openNamesReq.current||nameDirty.current)return;const filtered=filterPrivateScopeNames(snapshot,commonMap);nameDraftScope.current=scopeAlbum;setPrivateNames(filtered.rows);setNameDraft(formatNameList(filtered.rows));setNamePanel(true);}
  function toggleTool(next:typeof tool){setNamePanel(false);setTool(old=>old===next?'':next);}
  useEffect(()=>{const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!tool&&!namePanel&&!toc&&!selected&&edit===null&&!ttsEditor)setFocusMode(false);};document.addEventListener('keydown',escape);return()=>document.removeEventListener('keydown',escape);},[tool,namePanel,toc,selected,edit,ttsEditor]);
  async function applyNames(text:string){
    if(nameSaving)throw new Error('Name đang được lưu.');setNameSaving(true);const draftRevision=nameDraftRevision.current;
    try{const count=await saveScopedBookNames(bookId,text,nameDraftScope.current);if(readerAlive.current){setPackNotice('');setPackError('');if(text===nameDraft&&draftRevision===nameDraftRevision.current)nameDirty.current=false;if(mode!=='ai'&&!polishedConvertActive.current)stopReading();notify(`Đã cập nhật ${count} dòng Name.`);}}
    finally{if(readerAlive.current)setNameSaving(false);}
  }
  const updateNameDraft:import('react').Dispatch<import('react').SetStateAction<string>>=update=>{nameDirty.current=true;nameDraftRevision.current++;setNameDraft(update);};
  function loadPackIntoDraft(pack:NamePack){
    const entries=parsePackEntries(pack.content);
    if(!entries.length){setPackError('');setPackNotice(`Tập “${pack.title}” chưa có dòng Name hợp lệ.`);setShowNamePacks(false);return;}
    try{
      const merged=mergeEntriesIntoNameDraft(nameDraft,entries,privateNames??names??[],2*1048576);
      if(merged.added>0)updateNameDraft(merged.draft);
      setPackError('');
      setPackNotice(`Đã nạp ${merged.added} dòng từ “${pack.title}”, bỏ qua ${merged.skipped} dòng trùng. Bấm Lưu nhiều dòng để áp dụng.`);
      setShowNamePacks(false);
    }catch(reason){
      setPackError(errorText(reason));
      setPackNotice('');
      setShowNamePacks(false);
    }
  }
  function openTtsEditor(){setTool('');setTtsDraft(ttsSentenceDraft(speechText));setTtsEditor(true);}
  function saveTtsDraft(){const text=ttsDraft.map(item=>item.trim()).filter(Boolean).join('\n');setTtsTextOverride(text);setTtsEditor(false);stopReading();notify('Đã áp dụng văn bản nghe cho phiên này.');}
  function startTtsFrom(offset:number){
    if((mode!=='ai'&&mode!=='convert')||!speechText.trim())return;
    const option=tiktokVoices.find(v=>v.available&&v.id===settings.voiceId)||tiktokVoices[0];
    if(!option?.available||option.provider!=='tiktok'){notify('Gateway của giọng này chưa được cấu hình; hiện TikTok TTS là giọng được hỗ trợ.');return;}
    partialListen.current=true;partialEnded.current=false;startedPartial.current=true;setPartialWait(false);lastSpokenEnd.current=offset;
    listeningSource.current={owner:cursorOwner,text:speechText,voiceId:option.id,rate:settings.ttsRate};
    playerRef.current!.start(speechText,option as TikTokVoice,{rate:settings.ttsRate,pitch:settings.ttsPitch,flex:1},{offset,audioTime:0,grouping:'sentence'});
  }
  function scheduleTtsContinuation(offset:number){
    cancelScheduledSpeech();const epoch=listenEpoch.current;
    continuationTimer.current=setTimeout(()=>{continuationTimer.current=undefined;if(readerAlive.current&&listenEpoch.current===epoch&&partialListen.current)startTtsFrom(offset);},0);
  }
  function play(resume=true){
    if((mode!=='ai'&&mode!=='convert')||!speechText.trim())return;
    const identity=ttsIdentity?.key===identityKey?ttsIdentity.value:undefined;
    const needsIdentity=mode!=='ai'||aiReady;
    if(needsIdentity&&!identity)return;
    const option=tiktokVoices.find(v=>v.available&&v.id===settings.voiceId)||tiktokVoices[0];
    if(!option?.available||option.provider!=='tiktok'){notify('Gateway của giọng này chưa được cấu hình; hiện TikTok TTS là giọng được hỗ trợ.');return;}
    partialListen.current=true;partialEnded.current=false;startedPartial.current=mode==='ai'&&!aiReady;setPartialWait(false);
    if(mode==='ai'&&!aiReady&&!aiPreview?.text)notify('Đang nghe bản streaming; AI vẫn tiếp tục dịch. Hết phần hiện có sẽ tự chờ và nghe tiếp.');
    listeningSource.current={owner:cursorOwner,text:speechText,voiceId:option.id,rate:settings.ttsRate};
    const saved=resume&&identity&&matchingTtsCursor(restoredCursor.current,identity)?restoredCursor.current:undefined;
    lastSpokenEnd.current=saved?.offset??0;
    if(!identity){playerRef.current!.start(speechText,option as TikTokVoice,{rate:settings.ttsRate,pitch:settings.ttsPitch,flex:1},saved?{...saved,grouping:saved.grouping??'natural'}:undefined);return;}
    const cursor:TtsCursor={version:1,...identity,voiceId:option.id,rate:settings.ttsRate,offset:saved?.offset??0,audioTime:saved?.audioTime??0,grouping:saved?saved.grouping??(settings.ttsFlex>0?'natural':'sentence'):'natural',updatedAt:Date.now()};activeCursor.current=cursor;lastCheckpoint.current=`${cursor.offset}:${cursor.audioTime}`;playerRef.current!.start(speechText,option as TikTokVoice,{rate:settings.ttsRate,pitch:settings.ttsPitch,flex:1},saved?{...saved,grouping:cursor.grouping}:undefined);
  }
  useEffect(()=>{
    if(!ttsSleepDeadline)return;
    const ms=Math.max(0,ttsSleepDeadline-Date.now());
    const timer=setTimeout(()=>{
      stopReading();
      setTtsSleepMode(0);
      setTtsSleepDeadline(null);
      notify('Đã dừng đọc theo hẹn giờ.');
    },ms);
    return()=>clearTimeout(timer);
  },[ttsSleepDeadline,notify]);
  endedRef.current=()=>{
    const available=mode==='convert'&&polishedText!==undefined&&listeningSource.current?.owner!==cursorOwner?(listeningSource.current?.text??speechText):mode!=='ai'?speechText:(ttsTextOverride?speechText:((aiReady?aiConversion?.text??aiText?.text??'':aiPreview?.text??'')||speechText));
    const started=listeningSource.current;
    const action=aiSpeechEndAction({aiReady:mode!=='ai'?true:aiReady,availableLength:available.length,availableText:available,...(mode==='ai'&&!ttsTextOverride&&started?.owner===cursorOwner?{previousText:started.text}:{}),spokenEnd:lastSpokenEnd.current,autoNext:ttsSleepMode===-1?false:autoNext,hasNext:!!list?.[currentIndex+1]});
    partialEnded.current=false;setPartialWait(false);
    if(action.action==='advance'){changeChapter(list![currentIndex+1].id,true);return;}
    if(action.action==='continue'){
      if(startedPartial.current){scheduleTtsContinuation(action.from);return;}
      if(ttsSleepMode===-1){setTtsSleepMode(0);notify('Đã dừng đọc khi hết chương.');return;}
      // A full-chapter playback already covered its own list; preserve the old end behaviour.
      if(autoNext&&list?.[currentIndex+1])changeChapter(list[currentIndex+1].id,true);
      return;
    }
    if(mode==='ai'&&partialListen.current&&!aiReady){partialEnded.current=true;setPartialWait(true);return;}
    if(ttsSleepMode===-1){setTtsSleepMode(0);notify('Đã dừng đọc khi hết chương.');}
  };
  useEffect(()=>{
    if(!partialEnded.current||mode!=='ai'||!partialListen.current)return;
    // Completion may arrive with the exact same prefix that has already been heard.
    // Re-evaluate both continuation and advance, rather than waiting for extra chars.
    endedRef.current();
  },[speechText,aiReady,mode,autoNext,chapterId,list,currentIndex]);
  useEffect(()=>{playerRef.current?.setMediaTitle(chapter?.displayTitle||chapter?.title||'',book?.displayTitle||book?.title||'');},[speech,chapter?.title,chapter?.displayTitle,book?.title,book?.displayTitle]);
  useEffect(()=>{
    let alive=true;const player=playerRef.current!;if(continueRef.current)return;player.prepareNext();
    if(mode!=='ai'||!autoNext||nextAiState.key!==aiKey||nextAiState.status!=='ready')return;
    const nextId=list?.[currentIndex+1]?.id;if(!nextId)return;
    void activeChapter(bookId,nextId).then(next=>{if(!alive||!next||next.bookId!==bookId)return;const source={bookId,id:next.id,revision:next.revision,text:next.text},key=aiReadingKey(source,nextRequestAiSettings,nameSnapshots.current.peek(source,nextRequestAiSettings,liveAiNames??[]));const cached=next.epub?epubSession.current!.get(key):aiSession.current!.get(key);if(cached)player.prepareNext('nodes' in cached?(cached.nodes as string[]).join('\n'):cached.result);}).catch(()=>{});
    return()=>{alive=false;};
  },[mode,autoNext,aiKey,nextAiState,chapterId,list,nextRequestAiSettings,speech==='playing'||speech==='loading'||speech==='paused']);
  useEffect(()=>{setTtsTextOverride('');},[chapter?.id,mode]);
  useEffect(()=>{if(continueRef.current&&autoNext&&chapter?.id===chapterId&&!waitingForConvert&&speechText&&ttsIdentity?.key===identityKey){continueRef.current=false;setPendingAiListen('');play(false);}},[chapterId,chapter?.id,speechText,waitingForConvert,autoNext,ttsIdentity,identityKey]);
  const [aiNameExcerpt,setAiNameExcerpt]=useState<{start:number;text:string}>();
  const aiWordTokens=useRef<Token[]>([]);
  const aiLookupAbort=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>{aiLookupAbort.current?.abort();},[chapterId,chapter?.revision,mode]);
  const aiNameOrigin=useRef<HTMLElement|null>(null);
  const lastNameTap=useRef<{element:HTMLElement;at:number;x:number;y:number;count:number}|undefined>(undefined);
  const expandOrigin=useRef<{word:HTMLElement;fragment:number;lineRatio:number;start:number}|undefined>(undefined);
  const pointerStart=useRef<{x:number;y:number}|undefined>(undefined);
  const [pickedText,setPickedText]=useState<{text:string;start:number;element:HTMLElement;range:Range}>();
  function clearPickedText(){
    if(!pickedText)return;
    const selection=pickedText.element.ownerDocument.getSelection();
    if(selection?.rangeCount&&selection.getRangeAt(0)===pickedText.range)selection.removeAllRanges();
    setPickedText(undefined);
  }
  useEffect(()=>{setAiNameExcerpt(undefined);},[chapterId,chapter?.revision,mode]);
  useEffect(()=>{clearPickedText();lastNameTap.current=undefined;},[chapterId,chapter?.revision,mode,renderedText]);
  useEffect(()=>{
    if(!pickedText)return;
    if(CSS.highlights)CSS.highlights.set('reader-picked',new Highlight(pickedText.range));
    const dismiss=(event:PointerEvent)=>{if(!(event.target as Element).closest?.('.reader-text-actions,.stv-word-popup'))clearPickedText();};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')clearPickedText();};
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('keydown',escape);
    return()=>{CSS.highlights?.delete('reader-picked');document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape);};
  },[pickedText]);
  function readerClick(event:React.MouseEvent<HTMLParagraphElement>,start:number,pieces:typeof blocks[number]){
    const paragraph=event.currentTarget;
    const {clientX:x,clientY:y,detail}=event;
    let count=detail;
    const touch=(event.nativeEvent as PointerEvent).pointerType==='touch';
    if(touch){
      const last=lastNameTap.current,at=performance.now();
      count=last?.element===paragraph&&at-last.at<450&&Math.hypot(x-last.x,y-last.y)<24?last.count%3+1:1;
      lastNameTap.current={element:paragraph,at,x,y,count};
    }
    if(mode==='ai'){if(count===2)openAiName(start,paragraph);return;}
    if(mode!=='convert'||waitingForConvert)return;
    const {word,token}=readerClickedWord(event,pieces);
    if(token&&word){
      const textSelection=paragraph.ownerDocument.getSelection();
      const gestureStart=pointerStart.current;
      if(detail>0&&gestureStart&&Math.hypot(x-gestureStart.x,y-gestureStart.y)>4&&textSelection&&!textSelection.isCollapsed&&textSelection.containsNode(paragraph,true))return;
      const rects=[...word.getClientRects()],fragment=rects.findIndex(rect=>y>=rect.top&&y<rect.bottom);
      const lineRatio=fragment>=0?(y-rects[fragment].top)/rects[fragment].height:.5;
      expandOrigin.current={word,fragment:Math.max(0,fragment),lineRatio,start};
      setTool('');setNamePanel(false);selectToken(token,word);
    }else if(!word&&count===2&&polishedText!==undefined)openAiName(start,paragraph);
  }
  function openAiName(start:number,element:HTMLElement){
    if(!chapter||(mode==='ai'?!aiReady:!(mode==='convert'&&polishedText!==undefined)))return;
    let ratio=0.5;const selected=window.getSelection();
    if(selected?.anchorNode&&element.contains(selected.anchorNode)){try{const range=document.createRange();range.selectNodeContents(element);range.setEnd(selected.anchorNode,selected.anchorOffset);ratio=range.toString().length/Math.max(1,element.textContent?.length??1);}catch{}}
    let paragraph=aiNameParagraph(chapter.text,renderedText,start,mode==='ai'&&aiText?.key===aiKey?aiText.textMap:undefined,ratio);
    if(!paragraph)return;
    if(paragraph.text.length>256){
      let offset=Math.max(0,Math.min(paragraph.text.length-256,Math.round(paragraph.focus??paragraph.text.length*ratio)-128));
      if(offset>0&&/[\uDC00-\uDFFF]/.test(paragraph.text[offset])&&/[\uD800-\uDBFF]/.test(paragraph.text[offset-1]))offset--;
      let end=Math.min(paragraph.text.length,offset+256);if(/[\uD800-\uDBFF]/.test(paragraph.text[end-1]??''))end--;
      paragraph={start:paragraph.start+offset,text:paragraph.text.slice(offset,end)};
    }
    closeSelection();setTool('');setNamePanel(false);aiNameOrigin.current=element;setAiNameExcerpt(paragraph);
  }
  function closeAiName(){if(wordBusy)return;closeSelection();setAiNameExcerpt(undefined);aiNameOrigin.current?.focus({preventScroll:true});}
  function closeSelection(){expandOrigin.current=undefined;clearPickedText();aiLookupAbort.current?.abort();lookupReqId.current++;selection.current=undefined;setSelected(undefined);setMeaning({meanings:[],hanviet:''});setLookupLoading(false);setWordModal('');setWordBusy(false);setWordError('');}
  async function lookupSelection(source:string,context=selection.current){
    const req=++lookupReqId.current;setSelectionTranslation('');setMeaning({meanings:[],hanviet:''});setLookupLoading(true);setWordError('');
    try{aiLookupAbort.current?.abort();const controller=new AbortController();aiLookupAbort.current=controller;
      const [result,converted]=await convertAndLookup(source,names||[],controller.signal);
      if(readerAlive.current&&req===lookupReqId.current&&selection.current===context){setMeaning(result);setSelectionTranslation(converted.map(token=>token.targetText).join('').trim());}}
    catch(e){if(readerAlive.current&&req===lookupReqId.current&&selection.current===context)setWordError(errorText(e));}
    finally{if(readerAlive.current&&req===lookupReqId.current&&selection.current===context)setLookupLoading(false);}
  }
  function selectToken(token:Token,element?:HTMLElement){
    if(!chapter||names===undefined||waitingForConvert&&mode!=='ai')return;
    const context={chapterId:chapter.id,revision:chapter.revision,token,album:nameAlbumRoot(book?.album)??null,names:names??[]};selection.current=context;
    if(element){const rect=element.getBoundingClientRect();setPopupAnchor({left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom});}
    setSelected(token);setNameKey(token.source);setNameValue('');setWordModal('');setWordError('');void lookupSelection(token.source,context);
  }
  function expandSelection(direction:'left'|'right',count:number){
    if(!chapter||!selected||wordBusy||waitingForConvert&&mode!=='ai')return;
    clearPickedText();
    if(count>1&&mode==='convert'){
      const origin=expandOrigin.current;
      if(!origin?.word.isConnected)return;
      const paragraph=origin.word.closest<HTMLElement>('[data-paragraph]');
      const rects=origin.word.getClientRects();
      const rect=rects[origin.fragment]??rects[0];
      if(!paragraph||!rect)return;
      const range=readerTextRange(paragraph,count>=3,(rect.left+rect.right)/2,rect.top+rect.height*origin.lineRatio);
      const text=range?.toString();
      if(!range||!text?.trim())return;
      const source=readerRangeSource(paragraph,range,chapter.text);
      if(source){
        selectToken({...selected,sourceStart:source.start,sourceEnd:source.end,source:chapter.text.slice(source.start,source.end)});
      }else{
        const selection=paragraph.ownerDocument.getSelection();
        selection?.removeAllRanges();selection?.addRange(range);
        setPickedText({text,start:origin.start,element:paragraph,range});
      }
      return;
    }
    try{const next=expandReaderSelection(chapter.text,mode==='ai'?aiWordTokens.current:tokens,selected.sourceStart,selected.sourceEnd,direction);selectToken({...selected,...next});}
    catch(e){setWordError(errorText(e));}
  }
  async function applyWord(value:string,persistent:boolean,scope:'book'|'global'='book'){
    const context=selection.current,active=currentChapter.current,key=nameKey.trim(),replacement=value.trim();
    if(mode==='ai'&&(!persistent||scope!=='book'))return;
    if(wordBusy||waitingForConvert&&mode!=='ai'||!context||!active||active.id!==context.chapterId||active.revision!==context.revision)return;
    if(!key||(!replacement&&(!persistent||mode!=='convert'))||/[\r\n=]/.test(key)||/[\r\n]/.test(replacement)||key.length>256||replacement.length>2048){setWordError('Chữ Trung và nghĩa cần nằm trên một dòng, tối đa 256 / 2.048 ký tự.');return;}
    setWordBusy(true);setWordError('');
    try{
      if(persistent){
        await saveReaderName(bookId,context.chapterId,context.revision,key,replacement,scope,context.album);
        setTempWordEdits(items=>items.filter(edit=>edit.chapterId!==context.chapterId||edit.revision!==context.revision||edit.sourceEnd<=context.token.sourceStart||edit.sourceStart>=context.token.sourceEnd));
      }
      else{
        const edit={chapterId:context.chapterId,revision:context.revision,sourceStart:context.token.sourceStart,sourceEnd:context.token.sourceEnd,value:replacement};
        const otherContexts=tempWordEdits.filter(e=>e.chapterId!==edit.chapterId||e.revision!==edit.revision);
        const sameContext=tempWordEdits.filter(e=>e.chapterId===edit.chapterId&&e.revision===edit.revision&&(e.sourceEnd<=edit.sourceStart||e.sourceStart>=edit.sourceEnd));
        const compatible=applyCompatibleReaderWordEdits(active.text,tokens,sameContext);
        applyReaderWordEdits(active.text,compatible.tokens,[edit]);
        setTempWordEdits([...otherContexts,...compatible.accepted.map(item=>({...item,chapterId:edit.chapterId,revision:edit.revision})),edit]);
      }
      if(readerAlive.current&&selection.current===context){closeSelection();notify(mode==='ai'?'Đã lưu Name cho lần dịch sau.':!replacement?'Đã lưu Name rỗng để ẩn trong Convert.':persistent?(scope==='global'?'Đã lưu Name chung.':'Đã lưu Name cố định cho truyện này.'):'Đã áp dụng tạm cho cụm đang chọn.');}
    }catch(e){if(readerAlive.current&&selection.current===context)setWordError(errorText(e));}
    finally{if(readerAlive.current&&selection.current===context)setWordBusy(false);}
  }
  async function savePreferredMeaning(value:string){
    const context=selection.current,active=currentChapter.current,key=nameKey.trim();
    if(wordBusy||waitingForConvert||mode!=='convert'||backend!=='local'||!context||active?.id!==context.chapterId||active.revision!==context.revision)return;
    setWordBusy(true);setWordError('');
    try{
      const found=await lookup(key);
      if(!readerAlive.current||selection.current!==context)return;
      await prioritizeLocalVietphrase(key,value,found.baseMeanings??found.meanings);
      if(readerAlive.current&&selection.current===context){closeSelection();notify('Đã lưu nghĩa Vietphrase lên đầu.');}
    }catch(e){if(readerAlive.current&&selection.current===context)setWordError(errorText(e));}
    finally{if(readerAlive.current&&selection.current===context)setWordBusy(false);}
  }
  function externalWordTool(kind:'translate'|'search'){
    if(!nameKey.trim())return;
    if(kind==='translate'){
      window.open(googleTranslationUrl(nameKey),'_blank','noopener,noreferrer');
      return;
    }
    const contextText=chapter?extractWordLookupContext(chapter.text,nameKey,selected?.sourceStart,selected?.sourceEnd):'';
    runWordLookup({
      source:nameKey,
      hanviet:meaning.hanviet,
      meanings:meaning.meanings,
      translated:selectionTranslation,
      bookTitle:book?.displayTitle||book?.title,
      context:contextText,
      relatedNames:collectRelatedWordNames(names??[],nameKey,contextText),
    },wordLookupSettings,{
      onCopied:()=>notify('Đã sao chép câu hỏi phân tích từ và mở Gemini. Dán vào ô chat để xem giải thích.'),
      onCopyError:()=>notify('Đã mở Gemini nhưng chưa sao chép được câu hỏi tự động.'),
    });
  }
  async function removeSelectedName(){const context=selection.current,active=currentChapter.current;if(wordBusy||!context||!active||active.id!==context.chapterId||active.revision!==context.revision)return;setWordBusy(true);setWordError('');try{await deleteReaderName(bookId,context.chapterId,context.revision,nameKey.trim(),context.album,context.names.find(n=>n.key===nameKey.trim()));if(readerAlive.current&&selection.current===context){closeSelection();notify('Đã xóa Name riêng của truyện.');}}catch(error){if(readerAlive.current&&selection.current===context)setWordError(errorText(error));}finally{if(readerAlive.current&&selection.current===context)setWordBusy(false);}}
  const wordExpansion=useMemo(()=>{if(!chapter||!selected)return {left:false,right:false};const result={left:false,right:false};for(const direction of ['left','right'] as const){try{const next=expandReaderSelection(chapter.text,mode==='ai'?aiWordTokens.current:tokens,selected.sourceStart,selected.sourceEnd,direction);result[direction]=(next.sourceStart!==selected.sourceStart||next.sourceEnd!==selected.sourceEnd);}catch{}}return result;},[chapter?.text,tokens,selected,mode]);
  function openWordModal(kind:'add'|'meaning'){setNameValue(kind==='meaning'?(meaning.meanings[0]||selected?.targetText.trim()||''):(meaning.hanviet||selected?.targetText.trim()||''));setWordModal(kind);}
  const editBefore=useRef<Chapter|undefined>(undefined);
  async function saveEdit(splitAt?:number){if(!editBefore.current||edit===null)return;try{await saveSharedChapter(editBefore.current,edit,splitAt);setEdit(null);stopReading();}catch(error){notify(errorText(error));}}
  const tocListRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(toc)tocListRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest'});},[toc,tocPage,tocFilter,chapterId,list?.length]);
  const filtered=list?.filter(c=>c.title.toLocaleLowerCase().includes(tocFilter.toLocaleLowerCase())||(c.displayTitle&&c.displayTitle.toLocaleLowerCase().includes(tocFilter.toLocaleLowerCase())))||[];
  const cachedModels=modelCache?.key===modelLookupKey?modelCache:undefined;
  const nextOwned=nextAiState.key===aiKey;
  const currentWorkId=(chapter?.epub?epubSession.current:aiSession.current)?.workId(aiKey);
  const nextAttemptKey=nextOwned?(backgroundAi?convertPrewarm.current:foregroundPrewarm.current)?.key:undefined;
  const nextSlotKey=nextAttemptKey??(prewarmSlots.owner===aiKey?prewarmSlots.items[0]?.key:undefined)??cachedModels?.upcoming?.[0]?.key;
  const nextWorkId=nextSlotKey?(epubSession.current?.workId(nextSlotKey)??aiSession.current?.workId(nextSlotKey)):undefined;
  const currentAiView=aiChapterView({workId:currentWorkId,model:aiReady?aiText.modelsSummary:cachedModels?.current||(mode==='ai'?aiActiveModel:undefined),facts:aiReady?{division:aiText.division,execution:aiText.execution}:mode==='ai'&&aiPreview?{division:aiPreview.division}:{division:cachedModels?.currentDivision,execution:cachedModels?.currentExecution},progress:mode==='ai'?aiPreview:undefined,complete:aiReady||!!cachedModels?.current,running:mode==='ai'&&!aiReady&&!aiError&&!aiLoadError,stopped:aiStoppedTargets.current.has(aiKey),online:aiOnline,error:aiLoadError||aiError,configuration:aiFailureAction(aiFailureCode),retryAt:!aiRetryIsPrewarm.current?aiRetryAt:undefined,now:Date.now()});
  const nextAiView=aiChapterView({workId:nextWorkId,model:nextOwned&&aiNextModel?aiNextModel:cachedModels?.next,facts:nextOwned&&nextAiState.status==='ready'?{division:nextAiState.division,execution:nextAiState.execution}:nextOwned&&nextAiState.status==='loading'?{division:aiNextProgress?.division}:{division:cachedModels?.nextDivision,execution:cachedModels?.nextExecution},progress:nextOwned?aiNextProgress:undefined,complete:nextOwned&&nextAiState.status==='ready'||!!cachedModels?.next,running:nextOwned&&nextAiStatus==='loading',stopped:nextOwned&&aiPausedNextOwner.current===aiKey,online:aiOnline,error:nextOwned?preloadError:undefined,configuration:nextOwned?aiFailureAction(aiPreloadCode):undefined,retryAt:nextOwned&&aiRetryIsPrewarm.current?aiRetryAt:undefined,now:Date.now(),off:!preloadAi&&!backgroundAi,unavailable:!list?.[currentIndex+1]});
  const prewarmViews:AiPrewarmChapterView[]=upcomingChapters.map((ch,offset)=>{
    const label=upcomingChapters.length===1?'Chương sau':`Chương sau (+${offset+1})`;
    const chapterTitle=ch.displayTitle||ch.title;
    if(offset===0){
      const firstRetry=prewarmSlots.owner===aiKey?prewarmSlots.items[0]?.retryAt:undefined;
      return {offset,label,chapterTitle,view:nextAiView,retryAt:firstRetry??(nextOwned&&aiRetryIsPrewarm.current&&aiRetryAt?aiRetryAt:undefined)};
    }
    const slot=prewarmSlots.owner===aiKey?prewarmSlots.items[offset]:undefined;
    const cached=cachedModels?.upcoming?.[offset];
    const slotKey=slot?.key??cached?.key;
    const slotWorkId=slotKey?(epubSession.current?.workId(slotKey)??aiSession.current?.workId(slotKey)):undefined;
    const ramHit=slotKey?(epubSession.current?.get(slotKey)??aiSession.current?.get(slotKey)):undefined;
    const ramFacts=slotKey?(epubSession.current?.facts(slotKey)??aiSession.current?.facts(slotKey)):undefined;
    const view=aiChapterView({
      workId:slotWorkId,
      model:slot?.model||(ramHit?aiResultModelLabel(ramHit):undefined)||cached?.model,
      facts:slot?.status==='ready'?{division:slot.division??ramFacts?.division}:slot?.status==='loading'?{division:slot.progress?.division}:{division:ramFacts?.division??cached?.division},
      progress:slot?.status==='loading'?slot.progress:undefined,
      complete:slot?.status==='ready'||!!ramHit||!!cached?.model,
      running:slot?.status==='loading',
      stopped:slot?.status==='stopped'||(slotKey?aiStoppedTargets.current.has(slotKey):false),
      online:aiOnline,
      error:slot?.status==='retrying'||slot?.status==='error'?slot.error:undefined,
      configuration:slot?.errorCode?aiFailureAction(slot.errorCode):undefined,
      retryAt:slot?.status==='retrying'?slot.retryAt:undefined,
      now:Date.now(),
      off:!preloadAi&&!backgroundAi,
    });
    return {offset,label,chapterTitle,view,retryAt:slot?.status==='retrying'?slot.retryAt:undefined};
  });
  const activeAiView=panelNext?nextAiView:currentAiView;
  const paperGrain=settings.theme==='sepia'&&!settings.background;
  const bgLower=(settings.background??'').trim().toLowerCase();
  const canvasPreset=bgLower==='#d5e8d4'?'sage':bgLower==='#000000'?'oled':undefined;
  const overlayActiveOnDown=useRef(false);
  function onReaderSurfaceClick(event:React.MouseEvent<HTMLDivElement>){
    if(window.innerWidth>768)return;
    if(overlayActiveOnDown.current||tool||namePanel||toc||edit!==null||ttsEditor||selected||pickedText||aiNameExcerpt!==undefined||polishInput||nameDiscovery)return;
    const start=pointerStart.current;
    if(start&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>8)return;
    const sel=window.getSelection();
    if(sel&&!sel.isCollapsed)return;
    const target=event.target as Element|null;
    if(!target)return;
    if(target.closest('a,button,input,select,textarea,summary,label,details,.word-token,.stv-word-popup,.reader-panel,.reader-text-actions,.dialog,.overlay,.floating-tools,.reader-header,.reader-book-heading,.reader-actions,.chapter-navigation,.reader-status-stack,.epub-frame,.notice,.ai-stream-banner'))return;
    if(mode!=='raw'&&target.closest('[data-paragraph]'))return;
    setChromeToggleCount(count=>count+1);
  }
  return <div data-paper-grain={paperGrain||undefined} data-canvas-preset={canvasPreset} onPointerDownCapture={()=>{overlayActiveOnDown.current=!!(tool||namePanel||toc||edit!==null||ttsEditor||selected||pickedText||aiNameExcerpt!==undefined||polishInput||nameDiscovery);}} onClick={onReaderSurfaceClick} className={`reader theme-${settings.theme} ${focusMode?'reader-focus':''}`} style={{'--tts-highlight':settings.highlightColor,...(paperGrain?{'--paper-tone':paperBackground(paper.warmth),'--paper-cover':(100-paper.grain)+'%'}:{}),...(settings.background?{'--paper':settings.background}:{}),...(settings.textColor?{'--ink':settings.textColor}:{})} as CSSProperties}>
    <header className="reader-header"><NavigationLink href={backHref} onNavigate={()=>{save(true);onBack();}}>{backLabel}</NavigationLink></header>
    <div className="reader-book-heading"><h1><ConvertedTitle text={book?.title||''} bookId={bookId} displayTitle={book?.displayTitle} skipConvert={mode==='raw'}/></h1><NavigationLink className="chapter-title-menu" href={readerRoutePath({kind:'book',bookId})} aria-label="Mở thông tin và mục lục truyện" onNavigate={()=>{save(true);onBookInfo();}}><ConvertedTitle text={chapter?.title||'Đang mở…'} bookId={bookId} displayTitle={chapter?.displayTitle} skipConvert={mode==='raw'}/></NavigationLink></div>
    <ChapterNavigation bookId={bookId} top previousId={currentIndex>0?list?.[currentIndex-1]?.id:undefined} nextId={list?.[currentIndex+1]?.id} onChapterChange={changeChapter} onOpenToc={openToc}/>
    <div className="reader-actions">
      <div className="segmented reader-modes" role="group" aria-label="Bản đọc và dịch">
        <button aria-pressed={mode==='convert'&&tool!=='ai'} disabled={clearingPolish} title={mode==='convert'?'Bấm lần nữa để hủy cache trau chuốt chương này và đọc Convert thuần':undefined} onClick={()=>void chooseConvert()}>Convert</button>
        <button aria-pressed={mode==='raw'&&tool!=='ai'} onClick={()=>selectReaderMode('raw')}>Bản gốc</button>
        <button aria-pressed={mode==='ai'} title={mode==='convert'?'Giữ Convert và dịch sẵn AI chương sau':undefined} onClick={clickAiMode}>Dịch AI</button>
      </div><details className="reader-more"><summary>Công cụ ▾</summary><div><button disabled={clearingPolish||mode!=='convert'||waitingForConvert||!renderedText.trim()} title={mode!=='convert'?'Chuyển sang bản Convert để trau chuốt':undefined} onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');setSuppressedPolish('');setNameDiscovery(undefined);if(chapter&&!polishInput)setPolishInput({bookId,chapterId,revision:chapter.revision,text:baseConvert,original:chapter.text,pairs:pairPolishSource(chapter.text,baseConvert,displayTokens,chapter.epub?.nodes,baseEpubNodes),model:requestAiSettings.model,splitParts:requestAiSettings.splitParts,nodes:baseEpubNodes});}}>Trau chuốt bản Convert</button><button disabled={!chapter?.text.trim()||names===undefined} onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');polishCancel.current?.();setPolishInput(undefined);if(chapter&&names)setNameDiscovery({bookId,chapterId,revision:chapter.revision,source:chapter.text,title:book?.title||'',model:requestAiSettings.model,album:nameAlbumRoot(book?.album)??null,names:names.map(n=>({...n}))});}}>Tìm và dịch Name</button><button onClick={()=>{closeSelection();setTool('');setNamePanel(false);editBefore.current=chapter?{...chapter}:undefined;setEdit(chapter?.text||'');}}>Sửa chương</button><button onClick={()=>{if(chapter)download(new Blob([chapter.text],{type:'text/plain;charset=utf-8'}),`${chapter.title.replace(/[<>:"/\\|?*]/g,'_')}.txt`);}}>Xuất TXT</button><button onClick={()=>toggleTool('help')}>Hướng dẫn thao tác</button></div></details>
    </div>
    {nameDiscovery&&nameDiscovery.chapterId===chapterId&&<NameDiscoveryPanel key={JSON.stringify([chapterId,nameDiscovery.revision])} input={nameDiscovery} control={sharedAiControl.current!} onClose={()=>setNameDiscovery(undefined)}/>}
    {polishInput&&polishInput.chapterId===chapterId&&polishInput.revision===chapter?.revision&&polishInput.original===chapter?.text&&<ConvertPolishDialog key={polishIdentity} input={polishInput} cancelRef={polishCancel} onClose={()=>setPolishInput(undefined)}/>}
    {mode==='ai'&&!aiReady&&!!aiPreview?.previewText&&<p className="ai-stream-banner" role="status"><span className="ai-stream-dot" aria-hidden="true"/>Đang dịch · Bản xem trước</p>}
    {mode==='ai'&&!aiReady&&aiPreview&&(aiPreview.total>1||(aiPreview.leafProgress?.total??0)>1||aiPreview.half)&&<ReaderAiProgress progress={aiPreview} error={aiError} waitingForSpeech={partialWait} onStop={stopAi}/>}
    <div className={`reader-prose-wrap${retranslateBackup&&!aiPreview?.text&&!aiPreview?.previewText?' prose-retranslating':''}`}>
    <ReaderProse ref={article} settings={settings} onPointerDown={event=>{pointerStart.current={x:event.clientX,y:event.clientY};}}>
      <div className="chapter-kicker">CHƯƠNG / PHẦN {Math.max(0,currentIndex)+1} TRÊN {list?.length||0}</div>
      {epubTextFallback&&<p className="notice" role="status">Không mở được bố cục EPUB. Đang đọc dạng văn bản. <button type="button" onClick={()=>setEpubFallbackChapter('')}>Thử lại bố cục</button></p>}
      {chapter?.epub&&epubNodes&&!epubTextFallback?<EpubFrame onReady={setEpubVisibleKey} onBridgeUnavailable={()=>setEpubFallbackChapter(chapterId)} bookId={bookId} sourceKey={JSON.stringify(book?.epub?.source)??''} layout={chapter.epub} nodes={epubNodes} nameImages={chapterImages} sentence={!ttsTextOverride?sentence:undefined} highlightColor={settings.highlightColor} selectedRange={mode==='convert'&&selected?{start:selected.sourceStart,end:selected.sourceEnd}:undefined} words={convertEpubWords} onNavigate={(key,shift)=>{if(tool||namePanel||toc||selected||edit!==null||ttsEditor)return;readingScrollEpoch.current++;manualScrollUntil.current=Date.now()+3000;const amount=Math.max(80,window.innerHeight*.85);if(key==='Home'||key==='End')window.scrollTo({top:key==='Home'?0:document.documentElement.scrollHeight,behavior:'smooth'});else window.scrollBy({top:(key==='PageUp'||key===' '&&shift?-1:1)*amount,behavior:'smooth'});}} appearance={{paperGrain,paper:settings.background||({light:'#ffffff',sepia:'#eae4d3',dark:'#161b19',gray:'#2b3030'}[settings.theme]),ink:settings.textColor||({light:'#26332c',sepia:'#26332c',dark:'#cbd1c8',gray:'#dde0d8'}[settings.theme]),font:settings.font,fontSize:settings.fontSize,lineHeight:settings.lineHeight,align:settings.align||'left',textShadow:!!settings.textShadow}} onWordSelect={(start,end,anchor)=>{if(mode!=='convert'||waitingForConvert)return;const token=displayTokens.find(token=>token.sourceStart===start);if(token&&chapter){setTool('');setNamePanel(false);selectToken({...token,sourceStart:start,sourceEnd:end,source:chapter.text.slice(start,end)});setPopupAnchor(anchor);}}}/>:!renderedText&&waitingForConvert?<p className="notice">{mode==='ai'?currentAiView.label:conversionError?'Không cập nhật được bản Convert.':'Đang Convert trong Worker…'}</p>:<ReaderParagraphs paragraphs={paragraphs} blocks={blocks} chapterKey={chapterId} mode={mode} selected={selected} pickedText={pickedText} waitingForConvert={waitingForConvert} sentence={!ttsTextOverride?sentence:undefined} imageMatches={imageMatches} highlightColor={settings.highlightColor} readerClick={readerClick} paragraphTabStop={!chapter?.epub} openParagraph={(mode==='ai'||polishedText!==undefined)?openAiName:undefined}/>}
    <ChapterNavigation bookId={bookId} previousId={currentIndex>0?list?.[currentIndex-1]?.id:undefined} nextId={list?.[currentIndex+1]?.id} onChapterChange={changeChapter} onOpenToc={openToc}/>
    </ReaderProse>
    </div>
    {tool==='speech'&&<ReaderPanel title="Nghe sách" kind="speech" onClose={()=>setTool('')}><p className="muted">Câu đang đọc được gửi đến {usesCapcutTts(import.meta.env.VITE_TTS_GATEWAY)?'CapCut qua máy chủ của thư phòng':'gateway TikTok cộng đồng'}. Có {tiktokVoices.filter(v=>v.available).length} giọng tiếng Việt.</p><div className="tts-bar"><button className="primary" disabled={!chapter||speech==='loading'||(mode==='ai'&&!speechText.trim())} onClick={()=>speech==='playing'?playerRef.current?.pause():speech==='paused'?playerRef.current?.resume():handleListen()}>{speech==='playing'?'Ⅱ Tạm dừng':speech==='paused'?'▶ Tiếp tục':speech==='loading'?`Đang tải ${usesCapcutTts(import.meta.env.VITE_TTS_GATEWAY)?'CapCut':'TikTok'}…`:`▶ Nghe ${usesCapcutTts(import.meta.env.VITE_TTS_GATEWAY)?'CapCut':'TikTok'}`}</button><button aria-label="Dừng đọc" onClick={()=>stopReading()}>■</button><button onClick={openTtsEditor}>Câu ({ttsSentenceDraft(speechText).length})</button><label>Giọng<select aria-label="Giọng đọc" value={tiktokVoices.some(v=>v.available&&v.id===settings.voiceId)?settings.voiceId:tiktokVoices[0].id} onChange={e=>{stopReading();setSettings(s=>({...s,voiceId:e.target.value}));}}>{tiktokVoices.filter(v=>v.available).map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label><label>Tốc độ<input aria-label="Tốc độ đọc" type="range" min="0.5" max="5" step="0.1" value={settings.ttsRate} onChange={e=>{stopReading();setSettings(s=>({...s,ttsRate:+e.target.value}));}}/></label><output>{settings.ttsRate}</output><div className="tts-sleep-row" role="group" aria-label="Hẹn giờ tắt đọc"><span>Hẹn giờ</span>{([[0,'Tắt'],[15,'15p'],[30,'30p'],[60,'60p'],[-1,'Hết chương']] as const).map(([val,label])=><button key={val} type="button" aria-pressed={ttsSleepMode===val} onClick={()=>chooseTtsSleep(val)}>{label}</button>)}</div><label>Màu highlight<input aria-label="Màu làm nổi bật văn bản" type="color" value={settings.highlightColor} onChange={e=>setSettings(s=>({...s,highlightColor:e.target.value}))}/></label><button disabled={!settingsHydrated} onClick={()=>persistSettings(settings)}>Lưu cài đặt</button><label className="check"><input type="checkbox" checked={autoNext} onChange={e=>{changeReaderOptions({autoNext:e.target.checked});}}/>Qua chương</label><details className="reader-display-advanced" style={{gridColumn:'1 / -1'}}><summary>Nâng cao</summary><button type="button" className={(settings.ttsVolumeBoost??1)>1?'primary':undefined} aria-pressed={(settings.ttsVolumeBoost??1)>1} onClick={()=>setSettings(s=>({...s,ttsVolumeBoost:(s.ttsVolumeBoost??1)>1?1:2}))}>Volume Booster (200%): {(settings.ttsVolumeBoost??1)>1?'Bật':'Tắt'}</button></details><small>{usesCapcutTts(import.meta.env.VITE_TTS_GATEWAY)?'CapCut':'TikTok TTS'} · tiếng Việt. Audio giữ phiên được tạo trên máy, không tải qua mạng.</small></div><p className="muted">Tốc độ được điều chỉnh trên thiết bị. Khi sửa câu đọc, highlight trên bản gốc tạm tắt để tránh tô sai đoạn.</p></ReaderPanel>}
    {toc&&<ReaderToc bookId={bookId} chapterId={chapterId} currentChapter={chapter} skipConvert={mode==='raw'} filtered={filtered} filter={tocFilter} page={tocPage} listRef={tocListRef} onClose={()=>setToc(false)} onFilterChange={value=>{setTocFilter(value);setTocPage(0);}} onPageChange={setTocPage} onChapterChange={changeChapter}/>}
    {edit!==null&&<Modal title="Sửa nội dung chương" onClose={()=>setEdit(null)} wide><p className="muted">Sửa bản lưu trong ứng dụng. File nguồn giữ nguyên. EPUB giữ các đoạn và mục lục gốc; TXT có thể đặt con trỏ để tách chương.</p><textarea ref={editRef} aria-label="Nội dung chương" rows={18} value={edit} onChange={e=>setEdit(e.target.value)}/><footer><button disabled={!!chapter?.epub} onClick={()=>void saveEdit(editRef.current?.selectionStart)}>Tách tại con trỏ</button><button className="primary" onClick={()=>void saveEdit()}>Lưu thay đổi</button></footer></Modal>}
    {pickedText&&<div className="reader-text-actions" role="group" aria-label="Văn bản đã chọn">
      <button type="button" onClick={()=>void navigator.clipboard.writeText(pickedText.text).then(()=>notify('Đã sao chép.')).catch(e=>notify(errorText(e)))}>Sao chép</button>
      {polishedText!==undefined&&<button type="button" onClick={()=>{openAiName(pickedText.start,pickedText.element);clearPickedText();}}>Chọn cụm từ</button>}
    </div>}
    {aiNameExcerpt!==undefined&&chapter&&<AiNameSource key={`${chapter.id}-${chapter.revision}-${aiNameExcerpt.start}`} source={aiNameExcerpt.text} sourceStart={aiNameExcerpt.start} names={aiNames} editing={!!selected} selectedRange={selected?{start:selected.sourceStart,end:selected.sourceEnd}:undefined} onClose={closeAiName} onSelect={(token,wordTokens,element)=>{aiWordTokens.current=wordTokens;selectToken(token,element);}}/>}
    {selected&&!wordModal&&<WordPopup saveOnly={mode==='ai'} source={nameKey} hanviet={meaning.hanviet} meanings={meaning.meanings} translated={selectionTranslation} custom={nameValue} loading={lookupLoading} busy={wordBusy} error={wordError} anchor={popupAnchor} canExpandLeft={wordExpansion.left} canExpandRight={wordExpansion.right} canSelectRange={mode==='convert'&&!!expandOrigin.current?.word.isConnected} onSourceChange={value=>{setNameKey(value);void lookupSelection(value);}} onCustomChange={setNameValue} onExpand={expandSelection} onApply={(value,persistent)=>void applyWord(value,persistent)} onClose={closeSelection} onManage={()=>{closeSelection();if(mode==='ai')closeAiName();openNames();}} onRun={()=>{closeSelection();setTempWordEdits([]);modeTouched.current=true;setMode('convert');setConversionRun(n=>n+1);}} onAddName={()=>openWordModal('add')} onEditMeaning={()=>mode==='ai'?setNameValue(meaning.meanings[0]||selectionTranslation):openWordModal('meaning')} onCopy={()=>{void navigator.clipboard.writeText(nameKey).then(()=>notify('Đã sao chép chữ Trung.')).catch(e=>notify(errorText(e)));}} onTranslate={()=>externalWordTool('translate')} onSearch={()=>externalWordTool('search')} searchTitle={wordLookupButtonTitle(wordLookupSettings)}/>}
    {selected&&wordModal==='add'&&<NameEditDialog bookScopeLabel={nameAlbumRoot(book?.album)?`Album ${nameAlbumRoot(book?.album)}`:undefined} bookOnly={mode==='ai'} source={nameKey} hanviet={meaning.hanviet} meanings={meaning.meanings} stored={[...new Set([...(names||[]).filter(row=>row.key===nameKey.trim()).map(row=>row.value),...(aiGlobalNames||[]).filter(row=>row.key===nameKey.trim()).map(row=>row.value),...(meaning.names||[])])]} loading={lookupLoading} busy={wordBusy} error={wordError} canDelete={(names||[]).some(row=>row.key===nameKey.trim())} onSourceChange={value=>{setNameKey(value);void lookupSelection(value);}} onApply={(value,scope)=>void applyWord(value,true,scope)} onPrioritizeVietphrase={mode==='convert'&&backend==='local'?value=>void savePreferredMeaning(value):undefined} onDelete={()=>void removeSelectedName()} onClose={closeSelection}/> }
    {selected&&wordModal==='meaning'&&<Modal title="Sửa nghĩa Vietphrase" onClose={()=>{if(!wordBusy)closeSelection();}}><label>Chữ Trung<input aria-label="Chữ Trung để lưu" disabled={wordBusy} value={nameKey} onChange={e=>setNameKey(e.target.value)}/></label><label>Nghĩa / tên Việt<input aria-label="Tên Việt để lưu" disabled={wordBusy} value={nameValue} onChange={e=>setNameValue(e.target.value)}/></label><div className="choices">{meaning.meanings.map((value,i)=><button key={i} disabled={wordBusy} onClick={()=>setNameValue(value)}>{value}</button>)}</div><div className="choices">{nameCaseOptions.map(option=><button key={option.id} disabled={wordBusy} onClick={()=>setNameValue(value=>formatNameCase(value,option.id))}>{option.label}</button>)}</div><p className="muted">Lưu nghĩa tùy chỉnh trên thiết bị. File Vietphrase gốc giữ nguyên.</p>{wordError&&<p role="alert">{wordError}</p>}<footer><button disabled={wordBusy} onClick={()=>void applyWord(nameValue,false)}>Áp dụng tạm</button><button className="primary" disabled={wordBusy} onClick={()=>void applyWord(nameValue,true,'book')}>Lưu cho truyện</button><button disabled={wordBusy} onClick={()=>void applyWord(nameValue,true,'global')}>Lưu Name chung</button></footer></Modal>}
    {namePanel&&<ReaderPanel title={nameAlbumRoot(book?.album)?`Name Album: ${nameAlbumRoot(book?.album)}`:"Name riêng của truyện"} kind="names" onClose={()=>setNamePanel(false)}>
      <div className="ai-actions"><button aria-pressed={!showNamePacks} onClick={()=>setShowNamePacks(false)}>Name riêng</button><button aria-pressed={showNamePacks} onClick={()=>setShowNamePacks(true)}>Tập Name</button></div>
      {showNamePacks?<NamePacksPanel onApplyPack={loadPackIntoDraft} applyDisabled={nameSaving} onNotify={notify}/>:<>
        {packError&&<p className="name-manager-feedback" role="alert">{packError}</p>}
        {packNotice&&<p className="name-manager-feedback" role="status">{packNotice}</p>}
        <NameBatchEditor draft={nameDraft} setDraft={updateNameDraft} onSave={applyNames} saving={nameSaving} exportFilename="NameList.txt" ariaLabel="Nội dung Name List" importInputLabel="Nhập Name List" maxFileBytes={2*1048576} onNotify={notify} savedMessage={count=>nameAlbumRoot(book?.album)?`Đã lưu gộp ${count} Name vào Album ${nameAlbumRoot(book?.album)}.`:`Đã lưu gộp ${count} Name cho truyện này.`}/>
      </>}
    </ReaderPanel>}
    {tool==='settings'&&<ReaderPanel title="Cài đặt hiển thị" onClose={()=>setTool('')}><DisplaySettings settings={settings} setSettings={setSettings} paper={paper} onPaperChange={changePaper} onNames={openNames} onSpeech={()=>setTool('speech')} onHelp={()=>setTool('help')}/>{isAndroidApp&&<label className="check"><input type="checkbox" checked={keepScreenAwake} onChange={event=>{const enabled=event.target.checked;setKeepScreenAwake(enabled);localStorage.setItem('android-reader-keep-awake',enabled?'1':'0');}}/>Giữ sáng màn hình khi đọc</label>}</ReaderPanel>}
    {tool==='help'&&<ReaderPanel title="Hướng dẫn thao tác" kind="help" onClose={()=>setTool('')}><ReaderHelp/></ReaderPanel>}
    {preloadError&&mode==='ai'&&<p role="status" className="notice">Chương sau: {nextAiView.label}</p>}
    {tool==='ai'&&<AiPanel job={{target:panelNext?'Chương sau':'Chương đang đọc',status:activeAiView.label,model:panelNext?aiNextModel:aiActiveModel,progress:panelProgress,error:panelError,configuration:panelAction,history:panelNext?aiNextHistory:aiHistory,errorCode:panelNext?aiPreloadCode:aiFailureCode,requestId:panelNext?aiPreloadId:aiFailureId,retryIn:aiRetryAt&&aiRetryIsPrewarm.current===panelNext?Math.max(1,aiRetryIn):undefined}} onStop={panelRunning?pauseAiRecovery:undefined} onRetry={panelError&&panelAction!=='settings'?()=>retryAi(panelNext):undefined} onPauseRetry={aiRetryAt?pauseAiRecovery:undefined} onRetranslate={retranslateChapter} canRetranslate={!!currentAiSource&&(aiReady||!!cachedModels?.current||mode==='ai')} onOpenOfflinePreload={()=>{save(true);offlinePreloadManager.requestPanelOpen(bookId);onBookInfo();}} current={currentAiView} next={nextAiView} prewarmViews={prewarmViews} prewarmQueue={prewarmQueue?.key===aiKey?prewarmQueue.status:undefined} onOpenSettings={()=>{save(true);onAiSettings?.();}} preload={preloadAi} onPreloadChange={value=>{if(!value&&panelNext)pauseAiRecovery();if(value){aiPausedNextOwner.current='';if(foregroundPrewarm.current)aiStoppedTargets.current.delete(foregroundPrewarm.current.key);}changeReaderOptions({preloadAi:value});}} bookId={bookId} onSettingsChange={(value,defer)=>{if(readerAlive.current){if(defer&&mode==='ai')setSavedPromptSession({chapterId,retry:aiRetry,settings:requestAiSettings});else{setSavedPromptSession(undefined);stopReading();}setAiSettings(value);}}} onClose={()=>setTool('')} notify={notify}/>}
    {ttsEditor&&<Modal title="Sửa câu đọc trong phiên" onClose={()=>setTtsEditor(false)} wide><p className="muted">Chỉ thay nội dung gửi đến TTS trong chương hiện tại. Bản truyện đã lưu không thay đổi.</p><div className="sentence-editor">{ttsDraft.map((text,i)=><label key={i}>Câu {i+1}<textarea rows={2} value={text} onChange={e=>setTtsDraft(old=>old.map((value,index)=>index===i?e.target.value:value))}/></label>)}</div><footer><button onClick={()=>{setTtsTextOverride('');setTtsEditor(false);stopReading();}}>Dùng bản truyện</button><button onClick={saveTtsDraft}>Áp dụng cho phiên</button></footer></Modal>}
    {(waitingForConvert||(!waitingForConvert&&aiModelNotice?.key===aiKey&&(mode==='ai'||backgroundAi))||(backgroundAi&&!waitingForConvert&&nextAiStatus!=='ready')||!!speechNotice||!!syncedProgressPrompt)&&<div className="reader-status-stack">
      {syncedProgressPrompt&&<div className="reader-convert-status" role="status"><span>Mốc đọc mới từ thiết bị khác: {syncedProgressPrompt.chapterTitle}</span><div className="reader-status-actions"><button type="button" onClick={jumpToSyncedProgress}>Chuyển đến</button><button type="button" onClick={dismissSyncedProgress}>Giữ trang này</button></div></div>}
      {waitingForConvert&&<div className="reader-convert-status" role="status"><span>{mode==='ai'?(retranslateBackup&&!aiError&&!aiLoadError?'Đang dịch lại… · ':'')+currentAiView.label:conversionError?'Chưa cập nhật: '+conversionError:renderedText?'Đang cập nhật bản Convert…':'Đang chuẩn bị bản Convert…'}</span><div className="reader-status-actions">{mode==='ai'&&!aiReady&&!aiError&&!aiLoadError&&<button onClick={stopAi}>Dừng chương này</button>}{mode==='ai'&&(aiLoadError||aiError)&&<button onClick={()=>{if(aiFailureAction(aiFailureCode)==='settings'){setTool('ai');return;}retryAi();}}>{aiFailureAction(aiFailureCode)==='settings'?'Sửa cấu hình AI':aiPreview?.done||aiPreview?.half===2?'Tiếp tục phần còn thiếu':'Thử lại AI'}</button>}{mode==='ai'&&retranslateBackup&&(aiError||aiLoadError||aiStoppedTargets.current.has(aiKey))&&<button onClick={restoreRetranslateBackup}>Giữ bản cũ</button>}{mode!=='ai'&&conversionError&&<button onClick={()=>setConversionRun(n=>n+1)}>Thử lại Convert</button>}</div></div>}
      {!waitingForConvert&&aiModelNotice?.key===aiKey&&(mode==='ai'||backgroundAi)&&<div className="reader-convert-status ai-model-notice" role="status">{aiModelNotice.text}</div>}
      {backgroundAi&&!waitingForConvert&&nextAiStatus!=='ready'&&<div className="reader-convert-status" role="status"><span>Chương sau: {nextAiView.label}</span><div className="reader-status-actions">{aiLoadError||preloadError?<button onClick={()=>retryAi(true)}>Thử lại chương sau</button>:nextAiStatus==='loading'&&<button onClick={()=>{pauseAiRecovery();setConvertAiNext(undefined);}}>Dừng chương sau</button>}</div></div>}
      {speechNotice&&<div className="reader-convert-status" role="status">{speechNotice}</div>}
    </div>}
    <ReaderFloatingTools resetKey={chapterId} focusMode={focusMode} canPrevious={currentIndex>0} canNext={!!list?.[currentIndex+1]} canListen={!!chapter&&settingsHydrated} pendingAiListen={pendingAiListen||(partialWait?chapterId:'')} speech={speech} cursorResumable={cursorResumable} nextAi={nextAiView} aiOpen={tool==='ai'} settingsOpen={tool==='settings'} toggleCount={chromeToggleCount} onPrevious={()=>changeChapter(list![currentIndex-1].id)} onNext={()=>changeChapter(list![currentIndex+1].id)} onStopReading={()=>stopReading()} onToggleAi={toggleAi} onListen={handleListen} onToggleSettings={()=>toggleTool('settings')} onOpenToc={openToc}/>
  </div>;
}
