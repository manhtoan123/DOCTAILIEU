import {isAndroidApp,syncOrigin} from './core/runtime-origin';
import {checkAndroidAppUpdate,confirmAndroidBundleReady,type AppUpdateCheckResult} from './core/app-updater';
import {AppUpdatePanel} from './features/app-update/components/AppUpdatePanel';import {Stv17ExtensionPanel} from './features/app-update/components/Stv17ExtensionPanel';import {AndroidPullToRefresh} from './features/app-update/components/AndroidPullToRefresh';import {BackgroundActivityBanner} from './features/ai/components/BackgroundActivityBanner';import {backgroundAiManager} from './features/ai/services/background-ai-manager';
import TemporaryTranslation from './features/names-convert/components/TemporaryTranslation';
import {isStv17NamePack,type NamePack} from './features/names-convert/services/name-packs';
import {notifyStv17ExcludesChanged,notifyStv17PackChanged,subscribeStv17Incoming} from './features/names-convert/services/stv17-bridge';
import type {Stv17ExcludesStore} from './features/names-convert/services/stv17-excludes';
import {NavigationLink} from './shared/components/NavigationLink';
import {EffectiveNamesContext} from './features/names-convert/components/EffectiveNamesContext';
import {readEffectiveNamesByBook} from './features/names-convert/services/scoped-names';
import {bookIdForNumber,ensureBookNumber} from './features/reader/services/numeric-reader-route';
import {chapterIdForNumber} from './features/reader/services/chapter-route-number';
import {useSharedImage} from './shared/components/SharedImage';
import CoverImage from './shared/components/SharedImage';
import {AlbumShelf} from './features/library/components/AlbumShelf';
import {LibraryBookCard} from './features/library/components/LibraryBookCard';
import {LibrarySearchSort} from './features/library/components/LibrarySearchSort';
import {BOOK_SORT_KEY,BOOK_SORT_OPTIONS,readStoredSort,saveStoredSort,sortLibraryBooks,type BookSortOption} from './features/library/services/library-sort';
import {setLibraryBackground} from './features/sync-cloud/services/shared-images';
import {defaults,type ReaderSettings} from './core/domain';
import {applyUiTheme,cachedUiTheme,normalizeUiTheme,type UiTheme} from './shared/ui-theme';
import {UiThemePicker} from './shared/components/UiThemePicker';
import {setDefaultReaderMode,setReaderTheme} from './features/reader/services/reader-theme';
import {startSharedStateSync,syncBookSharedState,syncSharedState} from './features/sync-cloud/services/shared-state-sync';
import type {SharedRecord} from './features/sync-cloud/services/shared-state-schema';
import SharedSyncPanel from './features/sync-cloud/components/SharedSyncPanel';
import {ConvertedTitle,type TitlePresentation} from './features/names-convert/components/ConvertedTitle';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {db,deleteBook} from './core/db';
import {removeBookWithLocalData} from './features/library/services/book-removal';
import {uid,type Book,type NameEntry} from './core/domain';
import {CONVERT_NAMES_KEY} from './features/names-convert/services/convert-names';
import {setLanguageStatus} from './features/names-convert/services/language-client';
import {convertBackend,useConvertBackend} from './features/names-convert/services/convert-server-client';
import ImportDialog from './features/import-export/components/ImportDialog';
import DictionaryPanel from './features/names-convert/components/DictionaryPanel';
import {AiSettingsWorkspace} from './features/ai/components/AiSettingsWorkspace';
import {AiLogPage} from './features/ai/components/AiLogPage';
import {initializeAiLogOutbox} from './features/ai/services/ai-log-client';

import BookNamesSettings from './features/names-convert/components/BookNamesSettings';
import {startPromptSync} from './features/ai/prompt/prompt-sync';
import {LibraryManagement} from './features/library/components/LibraryManagement';
import {createAlbum} from './features/library/services/album-registry';
import {albumLinks} from './features/library/services/album-links';
import {AlbumLinksEditor,AlbumProfileImage,AlbumSourceLinks} from './features/library/components/AlbumLinks';
import {readStoredAlbumRegistry} from './features/library/services/album-registry';
import BackupPanel from './features/import-export/components/BackupPanel';
import Reader from './features/reader/components/Reader';
import {StoryDetail} from './features/library/components/StoryDetail';
import CloudPanel from './features/sync-cloud/components/CloudPanel';
import {CloudRequestError,type CloudSyncIssue} from './features/sync-cloud/services/cloud-sync-status';
import {syncLocalBooksReport,readCachedCloudCatalog,refreshCloudCatalog,clearCachedCloudCatalog,listDeletedCloudBooks,downloadCloudBook,type CloudBook} from './features/sync-cloud/services/cloud-client';
import {createCloudSnapshotWithMetadata,contentHash} from './features/sync-cloud/services/cloud-snapshot';
import {download} from './features/import-export/services/backup';
import {initializeCloudDevice,connectCloudDeviceFromLocation} from './features/sync-cloud/services/cloud-device';
import {errorText} from './shared/components/common';
import {hasChinese} from './features/library/services/title-resolver';
import {matchesLibraryBook,normalizeLibrarySearch} from './features/library/services/library-search';
import {useChapterSearch} from './features/library/components/useChapterSearch';
import {albumContains,buildAlbumTree,type AlbumNode} from './features/library/services/album-tree';
import {parseReaderRoute,readerRoutePath,type ReaderRoute} from './features/reader/services/reader-route';
const sample=`Chương 1: Một chỗ ngồi bên cửa sổ\n\nBuổi sáng, nắng ghé qua khung cửa gỗ. Trên bàn có một cuốn sách chưa đọc hết và tách trà vừa pha.\n\nBạn mở trang sách, chỉnh cỡ chữ vừa mắt, rồi để câu chuyện dẫn mình đi. Không có thông báo, không có vội vàng. Chỉ có những trang chữ và một chút thời gian dành riêng cho mình.\n\nChương 2: Lối mòn trong vườn\n\nSau cơn mưa, khu vườn trở nên yên tĩnh. Tiếng lá xào xạc như một lời nhắc: đôi khi điều cần làm chỉ là chậm lại.\n\nBạn có thể thử nút Nghe truyện, đổi nền Sepia, hoặc quay về tủ sách để nhập TXT của mình.\n\nChương 3: Trang sách tiếp theo\n\nThư phòng ghi nhớ nơi bạn dừng lại. Khi trở về, câu chuyện vẫn chờ ở đó.\n\nĐây là văn bản mẫu tự viết để kiểm tra trình đọc và giọng nói.\n`;
export default function App(){
  const appearance=useLiveQuery(()=>db.settings.get('reader'),[],null);const libraryBackground=useSharedImage((appearance?.value as ReaderSettings|undefined)?.libraryBackground);
  const [initialUiTheme]=useState(cachedUiTheme),[themeSaving,setThemeSaving]=useState(false);
  const uiTheme=appearance===null?initialUiTheme:normalizeUiTheme((appearance?.value as ReaderSettings|undefined)?.theme??defaults.theme);
  useLayoutEffect(()=>{if(appearance!==null)applyUiTheme(uiTheme);},[appearance,uiTheme]);
  async function chooseUiTheme(theme:UiTheme){if(themeSaving)return;setThemeSaving(true);try{await setReaderTheme(theme);}catch(error){notify(errorText(error));}finally{setThemeSaving(false);}}
  useEffect(()=>startPromptSync(),[]);
  useEffect(()=>{initializeAiLogOutbox();},[]);
  useEffect(()=>{
    if(isAndroidApp||window.matchMedia?.('(display-mode: standalone)').matches){
      void navigator.storage?.persist?.().catch(()=>{});
    }
  },[]);
  useEffect(()=>{
    const vv=window.visualViewport;
    if(!vv)return;
    const syncIme=()=>{
      const ime=window.innerHeight-vv.height>150;
      if(ime)document.documentElement.dataset.imeOpen='true';
      else delete document.documentElement.dataset.imeOpen;
    };
    vv.addEventListener('resize',syncIme);
    return()=>{vv.removeEventListener('resize',syncIme);delete document.documentElement.dataset.imeOpen;};
  },[]);
  const books=useLiveQuery(()=>db.books.where('status').equals('ready').reverse().sortBy('updatedAt'),[]);const staged=useLiveQuery(async()=>(await db.books.toArray()).filter(book=>book.status==='staging'),[]);
  const[tab,setTab]=useState<'library'|'appearance'|'dictionary'|'names'|'prompts'|'ai'|'ai-log'|'sync'|'backup'|'cloud'|'about'>('library');const[active,setActive]=useState('');const[importing,setImporting]=useState(false);const[search,setSearch]=useState('');const[toast,setToast]=useState('');const[languageStatus,setStatus]=useState('');
  const [route,setRoute]=useState<ReaderRoute>(()=>parseReaderRoute(location.pathname,location.search));const routeRef=useRef(route);const routeGeneration=useRef(0);const appliedRoute=useRef<ReaderRoute|null>(null);const [readerNavigation,setReaderNavigation]=useState(0);
  const readingRoute=route.kind==='read'||route.kind==='numeric-read';
  const backend=useConvertBackend();
  useEffect(()=>startSharedStateSync(()=>convertBackend()==='local'&&!['read','numeric-read'].includes(routeRef.current.kind)),[]);
  useEffect(()=>{
    const onApplied=(event:Event)=>{
      const record=(event as CustomEvent<SharedRecord|undefined>).detail;
      if(!record?.value)return;
      if(record.kind==='name-pack'){
        const pack=record.value as NamePack;
        if(isStv17NamePack(pack))notifyStv17PackChanged(pack,'replace',undefined,{dispatchSharedChange:false});
      }else if(record.kind==='stv17-excludes'){
        const ex=record.value as Stv17ExcludesStore;
        notifyStv17ExcludesChanged(ex.domains,ex.updatedAt,{dispatchSharedChange:false});
      }
    };
    window.addEventListener('shared-state-applied',onApplied);
    const unsub=subscribeStv17Incoming({onSyncPullNeeded:()=>{void syncSharedState().catch(()=>{});}});
    return()=>{window.removeEventListener('shared-state-applied',onApplied);unsub();};
  },[]);
  const navigate=useCallback((next:ReaderRoute)=>{routeRef.current=next;routeGeneration.current++;history.pushState(null,'',readerRoutePath(next));setRoute(next);if(next.kind==='read'||next.kind==='numeric-read')setOpening(true);},[]);
  useEffect(()=>{const pop=()=>{const next=parseReaderRoute(location.pathname,location.search);routeRef.current=next;routeGeneration.current++;setRoute(next);setOpening(next.kind==='read'||next.kind==='numeric-read');};window.addEventListener('popstate',pop);return()=>window.removeEventListener('popstate',pop);},[]);
  const [cloudStatus,setCloudStatus]=useState('');
  const [batchProgress,setBatchProgress]=useState<{processed:number;total:number}>();
  const [originalProgress,setOriginalProgress]=useState<{confirmedBytes:number;totalBytes:number}>();
  const [cloudSyncError,setCloudSyncError]=useState('');
  const [syncFeedback,setSyncFeedback]=useState('');
  const [manualSyncPhase,setManualSyncPhase]=useState<'queued'|'running'>();
  const [syncIssues,setSyncIssues]=useState<CloudSyncIssue[]>([]);
  const syncIssueState=useRef(new Map<string,{issue:CloudSyncIssue;retryAt:number}>());
  const [selectedAlbum,setSelectedAlbum]=useState<string|null>(()=>location.pathname==='/phong-toi'?new URLSearchParams(location.search).get('album'):null);
  const [darkRoom,setDarkRoom]=useState(()=>parseReaderRoute(location.pathname,location.search).kind==='library'&&location.pathname==='/phong-toi');
  const roomRef=useRef(darkRoom);
  const libraryDestination:ReaderRoute=darkRoom?{kind:'library',room:'dark',...(selectedAlbum?{album:selectedAlbum}:{})}:{kind:'library'};
  useEffect(()=>{
    if(route.kind!=='library')return;
    const next=route.room==='dark';
    setSelectedAlbum(next?route.album??null:null);roomRef.current=next;
    setDarkRoom(next);
  },[route]);
  const [libraryView,setLibraryView]=useState<'grid'|'list'|'compact'>(()=>{try{const value=localStorage.getItem('library-view');return value==='list'||value==='compact'?value:'grid';}catch{return 'grid';}});
  useEffect(()=>{try{localStorage.setItem('library-view',libraryView);}catch{}},[libraryView]);
  const [bookSort,setBookSort]=useState<BookSortOption>(()=>readStoredSort(BOOK_SORT_KEY,BOOK_SORT_OPTIONS,'default'));
  const changeBookSort=(next:BookSortOption)=>{setBookSort(next);saveStoredSort(BOOK_SORT_KEY,next);};
  const [titleIndex,setTitleIndex]=useState<Record<string,TitlePresentation>>({});
  const recordTitle=useCallback((result:TitlePresentation)=>setTitleIndex(old=>old[result.bookId]?.signature===result.signature&&old[result.bookId]?.text===result.text&&old[result.bookId]?.value===result.value?old:{...old,[result.bookId]:result}),[]);
  const titleContext=useLiveQuery(async()=>{
    if(readingRoute||backend!=='local')return undefined;
    const [namesByBook,global,files]=await Promise.all([readEffectiveNamesByBook(),db.settings.get(CONVERT_NAMES_KEY),db.dictionaries.toArray()]);
    return {namesByBook,global:global?.value,dictionaries:files.map(d=>[d.kind,d.sha256,d.updatedAt])};
  },[readingRoute,backend]);
  const [publicMode,setPublicMode]=useState(false);
  const [cloudBooks,setCloudBooks]=useState<CloudBook[]>([]),[cloudLoaded,setCloudLoaded]=useState(false),[cloudError,setCloudError]=useState(''),[opening,setOpening]=useState(()=>{const initial=parseReaderRoute(location.pathname,location.search);return initial.kind==='read'||initial.kind==='numeric-read';});
  const [catalogRefreshing,setCatalogRefreshing]=useState(false);
  const [catalogCached,setCatalogCached]=useState(false);
  const catalogGeneration=useRef(0);
  const catalogSequence=useRef(0);
  const catalogFlight=useRef<Promise<void>|undefined>(undefined),catalogAgain=useRef(false);
  const catalogFetchedAt=useRef(0);
  const refreshCloud=useCallback((afterWrite=false)=>{
    if(catalogFlight.current){
      catalogAgain.current||=afterWrite;
      return catalogFlight.current;
    }
    const generation=catalogGeneration.current;
    catalogSequence.current++;
    setCatalogRefreshing(true);
    const clearCloudCatalog=()=>{
      if(catalogGeneration.current!==generation)return;
      setCloudBooks([]);setCloudLoaded(false);setCatalogCached(false);setPublicMode(false);
      void clearCachedCloudCatalog();
    };
    const flight=(async()=>{
      do{
        catalogAgain.current=false;
        try{
          const catalog=await refreshCloudCatalog(clearCloudCatalog,visibleIds=>{
            if(catalogGeneration.current===generation)setCloudBooks(books=>books.filter(book=>visibleIds.has(book.id)));
          });
          if(catalogGeneration.current!==generation||catalogAgain.current)continue;
          setCloudBooks(catalog.books);setPublicMode(catalog.publicAccess);setCloudLoaded(true);setCatalogCached(false);setCloudError('');
          catalogFetchedAt.current=Date.now();
        }catch(error){
          if(catalogGeneration.current!==generation||catalogAgain.current)continue;
          if(error instanceof CloudRequestError&&error.kind==='access'){
            clearCloudCatalog();
          }
          setCloudError(errorText(error));
        }
      }while(catalogGeneration.current===generation&&catalogAgain.current);
    })().finally(()=>{
      if(catalogFlight.current===flight){catalogFlight.current=undefined;setCatalogRefreshing(false);}
    });
    catalogFlight.current=flight;
    return flight;
  },[]);
  const[lastSetting,setLastSetting]=useState<'appearance'|'dictionary'|'names'|'prompts'|'ai'|'ai-log'|'sync'|'backup'|'cloud'|'about'>('dictionary');
  useEffect(()=>{if(publicMode&&(tab==='cloud'||tab==='backup')){setTab('dictionary');setLastSetting('dictionary');if(routeRef.current.kind==='settings'){const next:ReaderRoute={kind:'settings',group:'dictionary'};routeRef.current=next;history.replaceState(null,'',readerRoutePath(next));setRoute(next);}}},[publicMode,tab]);
  const [deviceReady,setDeviceReady]=useState(false);
  const [deviceEpoch,setDeviceEpoch]=useState(0);
  const syncFlight=useRef<Promise<void>|undefined>(undefined),syncRequested=useRef<'auto'|'retry'|'recheck'|undefined>(undefined);
  const syncCloud=useCallback((mode:'auto'|'retry'|'recheck'='auto')=>{
    if(mode==='recheck'||!syncRequested.current||(mode==='retry'&&syncRequested.current==='auto'))syncRequested.current=mode;
    if(mode!=='auto'&&syncFlight.current){
      setManualSyncPhase('queued');
      setSyncFeedback('Đã xếp lượt kiểm tra. Sẽ chạy khi lượt đồng bộ hiện tại kết thúc.');
    }
    if(syncFlight.current)return syncFlight.current;
    const generation=catalogGeneration.current;
    const flight=(async()=>{
      while(syncRequested.current&&catalogGeneration.current===generation){
        const mode=syncRequested.current;
        syncRequested.current=undefined;
        if(mode!=='auto'){
          setManualSyncPhase('running');
          setSyncFeedback('Đang kiểm tra lại đồng bộ với Kho chung…');
        }
        try{
          const deleted=new Set(await listDeletedCloudBooks());
          if(catalogGeneration.current!==generation)return;
          const skip=new Set<string>();
          let waiting=0;
          const now=Date.now();
          const only=mode==='retry'&&syncIssueState.current.size
            ?new Set([...syncIssueState.current].filter(([,entry])=>entry.issue.kind==='temporary').map(([id])=>id))
            :undefined;
          for(const [id,{issue,retryAt}] of syncIssueState.current){
            if(deleted.has(id)){syncIssueState.current.delete(id);continue;}
            if(retryAt>now&&(!only||only.has(id)))waiting++;
            if((mode!=='recheck'&&issue.kind!=='temporary')||retryAt>now)skip.add(id);
          }
          const report=await syncLocalBooksReport((message,progress)=>{
            if(catalogGeneration.current===generation){setCloudStatus(message);setOriginalProgress(progress);}
          },{retry:true,skip,only,onBatchProgress:(processed,total)=>{
            if(catalogGeneration.current===generation){
              setBatchProgress({processed,total});
              setOriginalProgress(undefined);
              setCloudStatus('');
            }
          }});
          if(catalogGeneration.current!==generation)return;
          setBatchProgress(undefined);
          const foundConflict=report.issues.some(issue=>issue.stage==='snapshot'&&issue.kind==='conflict'&&syncIssueState.current.get(issue.bookId)?.issue.kind!=='conflict');
          for(const id of syncIssueState.current.keys())if(!skip.has(id)&&(!only||only.has(id)))syncIssueState.current.delete(id);
          for(const issue of report.issues)syncIssueState.current.set(issue.bookId,{issue,retryAt:Date.now()+issue.retryAfterMs});
          setSyncIssues([...syncIssueState.current.values()].map(({issue})=>issue));
          setCloudSyncError('');
          setCloudStatus([report.snapshots&&`Đã đưa ${report.snapshots} bản đọc lên Kho chung.`,report.originals&&`Đã lưu ${report.originals} tệp gốc.`].filter(Boolean).join(' '));
          if(mode!=='auto'){
            const remaining=syncIssueState.current.size;
            setSyncFeedback(remaining
              ?`Đã kiểm tra lại. Còn ${remaining} truyện chưa đồng bộ xong.${waiting?` ${waiting} truyện đang chờ Kho chung cho thử lại.`:''}`
              :'Đã kiểm tra lại. Không còn truyện báo lỗi đồng bộ.');
          }
          if(report.snapshots||report.originals||foundConflict)await refreshCloud(true);
        }catch(error){
          if(catalogGeneration.current===generation){
            setCloudStatus('');setCloudSyncError(errorText(error));
            if(mode!=='auto')setSyncFeedback('Chưa hoàn tất kiểm tra lại. Xem lỗi đồng bộ bên dưới.');
          }
        }finally{
          if(catalogGeneration.current===generation)setBatchProgress(undefined);
          if(mode!=='auto'&&catalogGeneration.current===generation){
            const next=syncRequested.current;
            setManualSyncPhase(next&&next!=='auto'?'queued':undefined);
          }
        }
      }
    })().finally(()=>{if(syncFlight.current===flight)syncFlight.current=undefined;});
    syncFlight.current=flight;
    return flight;
  },[refreshCloud]);
  const readyBookIds=books?.map(book=>book.id).sort().join('|');
  const sourceRevisions=useLiveQuery(async()=>JSON.stringify(await db.sources.orderBy('[bookId+syncRevision]').keys()),[]);
  useEffect(()=>{if(!deviceReady||!readyBookIds)return;const timer=setTimeout(()=>void syncCloud(),300);return()=>clearTimeout(timer);},[readyBookIds,sourceRevisions,syncCloud,deviceReady,deviceEpoch]);
  useEffect(()=>{if(!deviceReady)return;const retry=()=>{void syncCloud();};window.addEventListener('online',retry);return()=>window.removeEventListener('online',retry);},[syncCloud,deviceReady]);
  const notify=useCallback((message:string)=>setToast(message),[]);
  const [appUpdateCheck,setAppUpdateCheck]=useState<AppUpdateCheckResult|null>(null);
  const [dismissedUpdateBanner,setDismissedUpdateBanner]=useState(false);
  useEffect(()=>{
    if(!isAndroidApp)return;
    let alive=true;
    void confirmAndroidBundleReady().then(result=>{
      if(alive&&result?.confirmed)notify('Đã hoàn tất cập nhật ứng dụng sang phiên bản mới.');
    });
    const timer=setTimeout(()=>{
      void checkAndroidAppUpdate().then(result=>{if(alive)setAppUpdateCheck(result);}).catch(()=>{});
    },2500);
    return()=>{alive=false;clearTimeout(timer);};
  },[notify]);
  const conflictExport=useRef(false);
  async function exportConflictingBook(bookId:string,remote?:CloudBook){
    if(conflictExport.current)return;
    conflictExport.current=true;
    try{
      const {bytes}=await createCloudSnapshotWithMetadata(bookId);
      const sha256=await contentHash(bytes);
      if(sha256===remote?.sha256){notify('Bản đọc đã trùng với Kho chung. Hãy kiểm tra lại đồng bộ.');return;}
      download(new Blob([new Uint8Array(bytes)],{type:'application/octet-stream'}),`thuphong-${bookId}-${remote?.sha256??'chua-co-sha-kho'}-${sha256}.snapshot`);
      notify('Đã xuất bản đọc trên thiết bị.');
    }catch(error){notify(errorText(error));}
    finally{conflictExport.current=false;}
  }
  useEffect(()=>{
    let alive=true,generation=0;
    function settle(promise:Promise<boolean>){const current=++generation;
      catalogGeneration.current++;catalogFlight.current=undefined;catalogAgain.current=false;
      syncFlight.current=undefined;syncRequested.current=undefined;syncIssueState.current.clear();
      setCloudBooks([]);setCloudLoaded(false);setCatalogCached(false);setCatalogRefreshing(false);setPublicMode(false);setCloudError('');
      setSyncIssues([]);setCloudStatus('');setBatchProgress(undefined);setCloudSyncError('');setSyncFeedback('');setManualSyncPhase(undefined);setDeviceReady(false);setDeviceEpoch(epoch=>epoch+1);void promise.then(connected=>{if(alive&&current===generation&&connected)notify('Đã kết nối thiết bị với kho cloud.');}).catch(error=>{if(alive&&current===generation)notify(errorText(error));}).finally(()=>{if(alive&&current===generation)setDeviceReady(true);});}
    const hashChange=()=>{if(location.hash.startsWith('#cloud-connect'))settle(connectCloudDeviceFromLocation());};
    const disconnected=()=>settle(Promise.resolve(false));
    const connected=()=>settle(Promise.resolve(true));
    settle(initializeCloudDevice());window.addEventListener('hashchange',hashChange);window.addEventListener('cloud-device-disconnected',disconnected);
    window.addEventListener('cloud-device-connected',connected);
    return()=>{alive=false;window.removeEventListener('hashchange',hashChange);window.removeEventListener('cloud-device-disconnected',disconnected);window.removeEventListener('cloud-device-connected',connected);};
  },[notify]);
  useEffect(()=>{
    if(!deviceReady)return;
    let alive=true;
    const sequence=catalogSequence.current;
    void readCachedCloudCatalog().then(cached=>{
      if(alive&&cached&&sequence===catalogSequence.current){setCloudBooks(cached);setCatalogCached(true);}
    }).finally(()=>{if(alive)void refreshCloud();});
    const refresh=()=>{if(!document.hidden&&Date.now()-catalogFetchedAt.current>=300000)void refreshCloud();};
    const timer=setInterval(refresh,300000);window.addEventListener('focus',refresh);
    return()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[deviceReady,deviceEpoch,refreshCloud]);
  const[detail,setDetail]=useState('');const[entryChapter,setEntryChapter]=useState<string>();const[readerOwnerGeneration,setReaderOwnerGeneration]=useState(0);const libraryScroll=useRef(0);
  function openDetail(id:string){libraryScroll.current=window.scrollY;navigate({kind:'book',bookId:id});}
  function openReader(id:string,chapterId?:string){navigate({kind:'read',bookId:id,chapterId});}
  const chapterChanged=useCallback((owner:number,ownerBook:string,chapterId:string,chapterNumber?:number)=>{
    const current=routeRef.current;if(owner!==routeGeneration.current||current.kind!=='read'||current.bookId!==ownerBook)return;
    const next:ReaderRoute={...current,chapterId,chapterNumber},path=readerRoutePath(next);
    if(current.chapterId===chapterId){
      if(location.pathname!==path)history.replaceState(null,'',path+location.search+location.hash);
    }else history[current.chapterId?'pushState':'replaceState'](null,'',path);
    routeRef.current=next;
    const generation=routeGeneration.current;
    void ensureBookNumber(next.bookId).then(bookCode=>{
      if(!bookCode||routeGeneration.current!==generation||routeRef.current!==next)return;
      const numbered:ReaderRoute={...next,bookCode};routeRef.current=numbered;
      const canonical=readerRoutePath(numbered);
      if(location.pathname!==canonical)history.replaceState(null,'',canonical+location.search+location.hash);
    });
  },[]);
  const ownedChapterChanged=useCallback((chapterId:string,number?:number)=>chapterChanged(readerOwnerGeneration,active,chapterId,number),[chapterChanged,readerOwnerGeneration,active]);
  useEffect(()=>{if(active)return;const frame=requestAnimationFrame(()=>window.scrollTo({top:detail?0:libraryScroll.current,behavior:'instant'}));return()=>cancelAnimationFrame(frame);},[active,detail]);
  useEffect(()=>{setLanguageStatus(setStatus);},[]);
  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),9000);return()=>clearTimeout(timer);},[toast]);
  const demoOpening=useRef(false);
  async function demo(){
    if(demoOpening.current)return;
    demoOpening.current=true;
    try{
      const id=uid(),textParts=sample.split(/(?=Chương \d+:)/).filter(Boolean);
      await db.transaction('rw',[db.books,db.chapters],async()=>{
        await db.books.add({id,title:'Một khoảng bình yên',author:'Thư Phòng · truyện mẫu',status:'ready',chapterCount:textParts.length,charCount:sample.length,createdAt:Date.now(),updatedAt:Date.now()});
        await db.chapters.bulkAdd(textParts.map((text,order)=>({id:uid(),bookId:id,order,title:text.split('\n')[0],text,revision:1,sourceId:''})));
      });
      openReader(id);
    }catch(error){notify(errorText(error));}
    finally{demoOpening.current=false;}
  }
  const cloudDeletions=useLiveQuery(()=>db.transaction('r',db.settings,async()=>{
    const deletedPrefix=`cloud-deleted:${syncOrigin()}:`,protectedPrefix=`cloud-delete-review:${syncOrigin()}:`;
    const deleted=await db.settings.where('key').startsWith(deletedPrefix).toArray(),protectedRows=await db.settings.where('key').startsWith(protectedPrefix).toArray();
    const protectedIds=new Set(protectedRows.map(row=>row.key.slice(protectedPrefix.length)));
    const ids=new Set(deleted.map(row=>row.key.slice(deletedPrefix.length)));
    return {ids,purge:new Set([...ids].filter(id=>!protectedIds.has(id)))};
  }),[]);
  const deletedOnCloud=cloudDeletions?.purge;
  const localIds=new Set(books?.map(book=>book.id));
  const shelf=[...(books||[]),...cloudBooks.filter(book=>!localIds.has(book.id)&&!cloudDeletions?.ids.has(book.id)).map(book=>({...book,author:book.author??'',createdAt:book.updatedAt,status:'ready' as const,chapterCount:0,charCount:0}))];
  const readerAlbum=active?shelf.find(book=>book.id===active)?.album:undefined;
  const readerDestination:ReaderRoute=readerAlbum?{kind:'library',room:'dark',album:readerAlbum}
    :detail?{kind:'book',bookId:active}:libraryDestination;
  const readerBackLabel=readerAlbum?'← Về Album':detail?'← Thông tin truyện':darkRoom?'← Phòng tối':'← Tủ sách';
  const detailDestination:ReaderRoute=!darkRoom&&detail&&shelf.find(book=>book.id===detail)?.album
    ?{kind:'library',room:'dark'}:libraryDestination;
  const albumRegistry=useLiveQuery(async()=>{try{return await readStoredAlbumRegistry();}catch{return undefined;}},[]);
  const albumEntries=useMemo(()=>new Map(albumRegistry?.albums.map(album=>[album.name,album])),[albumRegistry]);
  const albumEntry=selectedAlbum?albumEntries.get(selectedAlbum):undefined;
  const currentAlbumLinks=selectedAlbum?albumLinks(selectedAlbum,albumEntry?.links):[];
  const progressBundle=useLiveQuery(async()=>{
    if(tab!=='library')return {rows:[],chapters:new Map<string,{order:number;title:string}>()};
    return db.transaction('r',[db.progress,db.chapters],async()=>{
      const rows=await db.progress.toArray();
      const chapters=new Map<string,{order:number;title:string}>();
      await Promise.all(rows.filter(p=>p.reading&&p.chapterId).map(async p=>{
        const ch=await db.chapters.get(p.chapterId);
        if(ch&&ch.bookId===p.bookId)chapters.set(p.bookId,{order:ch.order,title:ch.displayTitle||ch.title});
      }));
      return {rows,chapters};
    });
  },[tab]);
  const albumProgress=progressBundle?.rows;
  const readingMap=useMemo(()=>new Map((albumProgress??[]).filter(p=>p.reading).map(p=>[p.bookId,p])),[albumProgress]);
  const readingChapterMeta=progressBundle?.chapters;
  const shelfTitles:Record<string,string>={};
  for(const book of shelf){const entry=titleIndex[book.id],signature=titleContext?JSON.stringify({names:titleContext.namesByBook.get(book.id)||[],global:titleContext.global,dictionaries:titleContext.dictionaries}):'';shelfTitles[book.id]=book.displayTitle||(entry?.text===book.title&&(entry.signature===signature||entry.signature.includes('"server"'))?entry.value:book.title);}
  const albums=[...new Set([...shelf.map(book=>book.album).filter((album):album is string=>!!album),...(albumRegistry?.albums.map(album=>album.name)??[])])].sort((a,b)=>a.localeCompare(b,'vi'));
  const albumTree=buildAlbumTree(albums,shelf.map(book=>({
    album:book.album,
    format:'format' in book?book.format:localIds.has(book.id)?('epub' in book&&book.epub?'epub':'txt'):null,
  })));
  const currentAlbum=selectedAlbum?albumTree.nodes.get(selectedAlbum):undefined;
  const childAlbums=selectedAlbum?currentAlbum?.children||[]:albumTree.roots;
  const albumTrail:AlbumNode[]=[];
  for(let node=currentAlbum;node;node=node.parent?albumTree.nodes.get(node.parent):undefined)albumTrail.unshift(node);
  const directBooks=selectedAlbum?shelf.filter(b=>b.album===selectedAlbum):darkRoom?[]:shelf.filter(b=>!b.album);
  const currentBooks=search.trim()?(selectedAlbum?shelf.filter(book=>albumContains(selectedAlbum,book.album)):darkRoom?shelf.filter(book=>!!book.album):directBooks):directBooks;
  const searchChapters=!readingRoute&&tab==='library'&&!detail&&(!darkRoom||!!selectedAlbum);
  const chapterSearch=useChapterSearch(searchChapters?currentBooks.filter(book=>localIds.has(book.id)).map(book=>book.id):[],searchChapters?search:'',titleContext?.namesByBook,JSON.stringify(titleContext?{names:[...titleContext.namesByBook],global:titleContext.global,dictionaries:titleContext.dictionaries}:null));
  const searchNeedle=normalizeLibrarySearch(search);
  const filtered=sortLibraryBooks(currentBooks.filter(b=>{
    const entry=titleIndex[b.id],signature=titleContext?JSON.stringify({names:titleContext.namesByBook.get(b.id)||[],global:titleContext.global,dictionaries:titleContext.dictionaries}):'';
    const converted=b.displayTitle||(entry?.text===b.title&&(entry.signature===signature||entry.signature.includes('"server"'))?entry.value:'');
    return matchesLibraryBook([b.title,converted],b.author,b.album,searchNeedle)||Boolean(chapterSearch.matches[b.id]);
  }),bookSort,readingMap,b=>shelfTitles[b.id]||b.displayTitle||b.title);
  const emptyView=darkRoom&&!selectedAlbum?!childAlbums.length:!filtered.length;
  const catalogLoading=books===undefined||(!cloudLoaded&&!catalogCached&&!cloudError);
  const catalogCurrent=cloudLoaded&&!cloudError&&!catalogRefreshing;
  const showRoomEntry=!darkRoom&&!selectedAlbum&&!search.trim()&&!directBooks.length&&albums.length>0;
  async function openShelf(id:string,detailMode=false){
    if(opening)return;const generation=routeGeneration.current;setOpening(true);
    try{
      let freshlyDownloaded=false;
      if(!localIds.has(id)){const book=cloudBooks.find(book=>book.id===id);if(!book)throw new Error('Truyện không còn trong danh sách kho.');await downloadCloudBook(book);freshlyDownloaded=true;}
      await syncBookSharedState(id,{timeoutMs:freshlyDownloaded?5000:2500,force:freshlyDownloaded});
      if(generation===routeGeneration.current){if(detailMode)openDetail(id);else openReader(id);}
    }catch(error){notify(errorText(error));}finally{setOpening(false);}
  }
  useEffect(()=>{
    if(routeRef.current!==route)return;
    const generation=++routeGeneration.current;let alive=true;
    if(route.kind==='library'||route.kind==='settings'||route.kind==='translate'){
      setOpening(false);setActive('');setDetail('');setTab(route.kind==='settings'?route.group:'library');
      if(route.kind==='settings')setLastSetting(route.group);
      return;
    }
    setOpening(true);
    void (async()=>{
      if(route.kind==='numeric-read'){
        const bookId=await bookIdForNumber(route.bookCode);
        if(!alive||generation!==routeGeneration.current||routeRef.current!==route)return;
        const resolved:ReaderRoute={kind:'read',bookId,bookCode:route.bookCode,chapterNumber:route.chapterNumber};
        routeRef.current=resolved;setRoute(resolved);return;
      }
      const local=await db.books.get(route.bookId);
      let freshlyDownloaded=false;
      if(!local||local.status!=='ready'){
        if(!deviceReady||!cloudLoaded)return;
        const remote=cloudBooks.find(book=>book.id===route.bookId);
        if(!remote)throw new Error('Truyện không còn trong danh sách kho.');
        await downloadCloudBook(remote);
        freshlyDownloaded=true;
      }
      const needsBookSync=freshlyDownloaded||route.kind==='book'||(route.kind==='read'&&!route.chapterId&&route.chapterNumber===undefined);
      if(needsBookSync){
        await syncBookSharedState(route.bookId,{timeoutMs:freshlyDownloaded?5000:2500,force:freshlyDownloaded});
        if(!alive||generation!==routeGeneration.current||routeRef.current!==route)return;
      }
      let selectedChapter=route.kind==='read'?route.chapterId:undefined;
      if(route.kind==='read'&&route.chapterNumber!==undefined){
        const book=await db.books.get(route.bookId),hidden=new Set(book?.hiddenChapterIds??[]);
        const chapters=(await db.chapters.where('bookId').equals(route.bookId).toArray()).filter(c=>!hidden.has(c.id));
        selectedChapter=chapterIdForNumber(chapters,route.chapterNumber);
        if(!selectedChapter)throw Error('Không tìm thấy vị trí chương trong mục lục.');
      }
      if(!alive||generation!==routeGeneration.current||routeRef.current!==route)return;
      setTab('library');
      if(route.kind==='book'){setActive('');setDetail(route.bookId);}
      else{setReaderOwnerGeneration(generation);setDetail(current=>current===route.bookId?current:'');if(appliedRoute.current!==route){appliedRoute.current=route;setReaderNavigation(n=>n+1);setEntryChapter(selectedChapter);}setActive(route.bookId);}
    })().catch(error=>{if(alive&&generation===routeGeneration.current){setActive('');setDetail('');notify(errorText(error));}}).finally(()=>{if(alive&&generation===routeGeneration.current)setOpening(false);});
    return()=>{alive=false;};
  },[route,deviceReady,cloudLoaded,cloudBooks,notify]);
  useEffect(()=>{
    if(!deletedOnCloud||deletedOnCloud.size===0)return;
    const toPurge=(books||[]).filter(b=>deletedOnCloud.has(b.id));
    if(toPurge.length>0){
      void (async()=>{
        let purged=0;
        for(const b of toPurge){
          try{
            await removeBookWithLocalData(b.id,async()=>{
              if(await db.settings.get(`cloud-delete-review:${syncOrigin()}:${b.id}`))throw Error('delete_review_pending');
            });purged++;
          }catch(error){if(!(error instanceof Error&&error.message==='delete_review_pending'))notify(errorText(error));}
        }
        if(purged)notify(`Đã dọn sạch ${purged} truyện đã xóa khỏi kho.`);
      })();
    }
  },[deletedOnCloud,books,notify]);

  const [selectedBooks,setSelectedBooks]=useState<string[]>([]),[selectedAlbums,setSelectedAlbums]=useState<string[]>([]);
  const [librarySelecting,setLibrarySelecting]=useState(false);
  const [managingLibrary,setManagingLibrary]=useState<{action:'rename'|'delete';bookIds:string[];albumPaths:string[]}>();
  const clearSelection=()=>{setSelectedBooks([]);setSelectedAlbums([]);};
  useEffect(()=>{clearSelection();setManagingLibrary(undefined);},[darkRoom,selectedAlbum,tab,detail,search]);
  useEffect(()=>{setLibrarySelecting(false);},[darkRoom,selectedAlbum,tab,detail]);
  function toggleLibrarySelection(){clearSelection();setLibrarySelecting(value=>!value);}
  const toggleSelected=(kind:'book'|'album',id:string)=>{const set=kind==='book'?setSelectedBooks:setSelectedAlbums;set(old=>old.includes(id)?old.filter(value=>value!==id):[...old,id]);};
  const selectedCount=selectedBooks.length+selectedAlbums.length;
  const [newAlbumName,setNewAlbumName]=useState(''),[creatingAlbum,setCreatingAlbum]=useState(false);
  function selectAlbum(name:string|null){setSelectedAlbum(name);setSearch('');setNewAlbumName('');setCreatingAlbum(false);navigate({kind:'library',room:'dark',...(name?{album:name}:{})});}
  function enterRoom(dark:boolean){setSelectedAlbum(null);setSearch('');navigate(dark?{kind:'library',room:'dark'}:{kind:'library'});}
  const darkRoomLink=<NavigationLink className="text-button" href="/phong-toi" aria-label="Mở Phòng tối" onNavigate={()=>enterRoom(true)}>Phòng tối</NavigationLink>;
  async function addAlbum(){if(!newAlbumName.trim())return;try{const album=await createAlbum(selectedAlbum?`${selectedAlbum}/${newAlbumName.trim()}`:newAlbumName);selectAlbum(album.name);}catch(e){notify(errorText(e));}}

  const directReaderPending=opening&&readingRoute&&!active;
  const temporaryRoute=route.kind==='translate';
  const recentCandidate=useMemo(()=>{
    if(tab!=='library'||detail||search.trim()||librarySelecting)return undefined;
    const scopeBooks=selectedAlbum?shelf.filter(b=>albumContains(selectedAlbum,b.album)):darkRoom?shelf.filter(b=>!!b.album):shelf.filter(b=>!b.album);
    if(scopeBooks.length<2&&!(darkRoom&&!selectedAlbum))return undefined;
    let bestBook:typeof shelf[number]|undefined;
    let bestAt=-1;
    for(const b of scopeBooks){
      if(!localIds.has(b.id))continue;
      const p=readingMap.get(b.id);
      if(p&&p.updatedAt>bestAt){bestAt=p.updatedAt;bestBook=b;}
    }
    if(!bestBook)return undefined;
    const ch=readingChapterMeta?.get(bestBook.id);
    const pct=bestBook.chapterCount>0&&ch?Math.min(100,Math.max(1,Math.round(((ch.order+1)/bestBook.chapterCount)*100))):0;
    return {book:bestBook,chapterTitle:ch?.title,chapterOrder:ch?.order,pct};
  },[tab,detail,search,librarySelecting,selectedAlbum,darkRoom,shelf,localIds,readingMap,readingChapterMeta]);
  return <EffectiveNamesContext.Provider value={readingRoute?(active?undefined:null):titleContext?.namesByBook??null}>{directReaderPending?<main className="reader-route-loading" role="status" aria-live="polite">Đang mở chương…</main>:active?<><Reader key={`${active}:${entryChapter||'resume'}:${readerNavigation}`} bookId={active} initialChapterId={entryChapter} backHref={readerRoutePath(readerDestination)} backLabel={readerBackLabel} onChapterChange={ownedChapterChanged} onBack={()=>navigate(readerDestination)} onBookInfo={()=>navigate({kind:'book',bookId:active})} onAiSettings={()=>navigate({kind:'settings',group:'ai',bookId:active})} notify={notify}/><BackgroundActivityBanner floating route={route} activeReaderBookId={active} activeReaderChapterId={route.kind==='read'?route.chapterId:entryChapter} onOpenChapter={(b,c)=>{backgroundAiManager.requestOpenAiChapter(b,c);openReader(b,c);}} onOpenOffline={b=>navigate({kind:'book',bookId:b})}/></>:<div data-detail-open={tab==='library'&&!!detail?'true':undefined} className={`shell ${libraryBackground?'has-library-background':''}`} style={libraryBackground?{backgroundImage:`url("${libraryBackground}")`}:undefined}>
    <header className="sidebar"><NavigationLink className="brand" href="/" onNavigate={()=>enterRoom(false)}><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M5 9c7-3 12-2 15 1 3-3 8-4 15-1v23c-7-3-12-2-15 1-3-3-8-4-15-1z"/><path d="M20 10v23"/></svg><span>Thư phòng</span></NavigationLink>
    <nav aria-label="Điều hướng chính" data-ptr-block="true"><button className={!temporaryRoute&&tab==='library'?'active':''} aria-current={!temporaryRoute&&tab==='library'&&!darkRoom?'page':undefined} onClick={()=>enterRoom(false)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22.5V5.5Z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/></svg>Tủ sách</button><button className={temporaryRoute?'active':''} aria-current={temporaryRoute?'page':undefined} onClick={()=>{if(!temporaryRoute)navigate({kind:'translate'});}}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/></svg>Dịch tạm</button><button className={!temporaryRoute&&tab!=='library'?'active':''} aria-current={!temporaryRoute&&tab!=='library'?'page':undefined} onClick={()=>{navigate({kind:'settings',group:lastSetting});}}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>Cài đặt</button></nav>
    </header>
    <main className="workspace">
    <BackgroundActivityBanner route={route} onOpenChapter={(b,c)=>{backgroundAiManager.requestOpenAiChapter(b,c);openReader(b,c);}} onOpenOffline={b=>navigate({kind:'book',bookId:b})}/>
    {temporaryRoute?<TemporaryTranslation
      onDictionary={()=>navigate({kind:'settings',group:'dictionary'})}
      onAbout={()=>navigate({kind:'settings',group:'about'})}
      onOpenBook={id=>openReader(id)}
      onOpenAlbum={album=>selectAlbum(album)}
      onBookSaved={()=>{void syncCloud('auto');}}
    />:<>
    {tab!=='library'&&<header className="settings-heading"><h1>Cài đặt</h1><select aria-label="Nhóm cài đặt" value={tab} onChange={event=>{const group=event.target.value as typeof lastSetting;navigate({kind:'settings',group});}}><option value="appearance">Giao diện</option><option value="dictionary">Từ điển</option><option value="names">Name riêng</option><option value="ai">Dịch AI &amp; Prompt</option><option value="ai-log">Nhật ký</option><option value="sync">Đồng bộ chỉnh sửa</option>{!publicMode&&<><option value="cloud">Kho & thiết bị</option><option value="backup">Sao lưu & khôi phục</option></>}<option value="about">Thông tin</option></select></header>}
    {batchProgress&&<div className="progress">
      <p className="muted">{`Đồng bộ lên Kho chung · ${batchProgress.processed}/${batchProgress.total} truyện đã xử lý`}</p>
      <p className="muted" role="status">{cloudStatus||'Đang chuẩn bị truyện tiếp theo…'}{originalProgress&&` · ${Math.floor(originalProgress.confirmedBytes/originalProgress.totalBytes*100)}% tệp gốc`}</p>
      <progress aria-label={originalProgress?'Tiến độ tệp gốc':'Tiến độ đồng bộ Kho chung'} max={originalProgress?originalProgress.totalBytes:1} value={originalProgress?.confirmedBytes}/>
    </div>}
    {tab==='library'&&detail&&<StoryDetail key={detail} bookId={detail} backHref={readerRoutePath(detailDestination)} backLabel={detailDestination.room==='dark'?'← Phòng tối':'← Tủ sách'} onBack={()=>navigate(detailDestination)} onRead={chapterId=>openReader(detail,chapterId)}/>}
    {tab==='library'&&!detail&&<>
      {selectedAlbum&&<nav className="album-breadcrumbs" aria-label="Đường dẫn Album">
        <NavigationLink href="/phong-toi" onNavigate={()=>selectAlbum(null)}>Phòng tối</NavigationLink>
        {albumTrail.filter(node=>node.path!==selectedAlbum).map(node=><span key={node.path}><span aria-hidden="true">/</span><NavigationLink aria-label={`Về Album ${node.path}`} href={readerRoutePath({kind:'library',room:'dark',album:node.path})} onNavigate={()=>selectAlbum(node.path)}><ConvertedTitle text={node.name} bookId=""/></NavigationLink></span>)}
      </nav>}
      <header className="library-title">
        <div className="album-title-group"><AlbumProfileImage key={albumEntry?.avatar?.userId} links={currentAlbumLinks} avatar={albumEntry?.avatar}/><h1>{selectedAlbum?<ConvertedTitle text={currentAlbum?.name||selectedAlbum} bookId="" showOriginal/>:darkRoom?'Phòng tối':'Tủ sách'}</h1></div>
        <div className="library-actions">
          {darkRoom&&<button aria-expanded={creatingAlbum} onClick={()=>setCreatingAlbum(old=>!old)}>{selectedAlbum?'Tạo Album con / Series':'Tạo Album'}</button>}
          {darkRoom&&<button disabled={opening||(!catalogCurrent&&!librarySelecting)} aria-pressed={librarySelecting} onClick={toggleLibrarySelection}>{librarySelecting?'Xong':'Quản lý'}</button>}
          <button className="primary" onClick={()=>setImporting(true)}>Thêm truyện</button>
        </div>
      </header>
      {darkRoom&&selectedAlbum&&currentAlbum&&<div className="album-link-settings">
        <AlbumSourceLinks links={currentAlbumLinks}/>
        <AlbumLinksEditor key={selectedAlbum} path={selectedAlbum} links={currentAlbumLinks} avatar={albumEntry?.avatar}/>
      </div>}
      {darkRoom&&creatingAlbum&&<div className="album-create">
        <input aria-label={selectedAlbum?'Tên Album con mới':'Tên Album mới'} value={newAlbumName} onChange={e=>setNewAlbumName(e.target.value)} maxLength={120}/>
        <button onClick={()=>void addAlbum()}>Tạo</button>
      </div>}
      {darkRoom&&librarySelecting&&selectedCount>0&&<div className="library-selection-actions" role="group" aria-label="Thao tác đã chọn"><span>{selectedCount} đã chọn</span><button disabled={opening||!catalogCurrent||selectedCount!==1} onClick={()=>setManagingLibrary({action:'rename',bookIds:[...selectedBooks],albumPaths:[...selectedAlbums]})}>{selectedAlbums.length?'Sửa tên Album':'Sửa thông tin'}</button><button className="btn-danger" disabled={opening||!catalogCurrent} onClick={()=>setManagingLibrary({action:'delete',bookIds:[...selectedBooks],albumPaths:[...selectedAlbums]})}>Xóa</button></div>}
      <section className="library-section">
        {isAndroidApp&&!dismissedUpdateBanner&&appUpdateCheck?.update&&appUpdateCheck.update.kind!=='none'&&!(appUpdateCheck.update.kind==='ota'&&appUpdateCheck.update.previouslyFailed)&&(
          <p className="notice" role="status">
            Có bản cập nhật mới <strong>v{appUpdateCheck.update.versionName}</strong> ({appUpdateCheck.update.kind==='ota'?'cập nhật nhanh':'APK mới'}).{' '}
            <button onClick={()=>navigate({kind:'settings',group:'about'})}>Xem &amp; cập nhật</button>{' '}
            <button aria-label="Ẩn thông báo cập nhật" onClick={()=>setDismissedUpdateBanner(true)}>×</button>
          </p>
        )}
        {shelf.map(b=>!b.displayTitle&&<ConvertedTitle key={b.id} text={b.title} bookId={b.id} onReady={recordTitle} render={false}/>)}
        {!batchProgress&&cloudStatus&&<p className="muted" role="status">{cloudStatus}</p>}
        {syncFeedback&&!syncIssues.length&&<p className="notice" role="status">{syncFeedback}</p>}
        {cloudError&&<p className="notice" role="status">{cloudLoaded||catalogCached?'Kho chung chưa cập nhật. ':''}{cloudError} <button disabled={catalogRefreshing} onClick={()=>void refreshCloud().then(()=>syncCloud('auto'))}>Thử lại kho</button></p>}
        {cloudSyncError&&cloudSyncError!==cloudError&&<p className="notice" role="status">{cloudSyncError} <button disabled={!!manualSyncPhase} onClick={()=>void syncCloud('recheck')}>Thử lại đồng bộ</button></p>}
        {syncIssues.length>0&&<details className="notice">
          <summary>{syncIssues.length} truyện chưa đồng bộ xong</summary>
          <ul>{syncIssues.map(issue=>{
            const remote=issue.local&&cloudLoaded&&!cloudError?cloudBooks.find(book=>book.id===issue.bookId):undefined;
            return <li key={issue.bookId}><strong>{issue.title}</strong> · {issue.stage==='snapshot'?'Bản đọc':'Tệp gốc'} · {issue.message}
              {issue.local&&remote&&<div>Bản gửi từ thiết bị {issue.local.bytes.toLocaleString('vi')} byte, SHA-256 <code>{issue.local.sha256.slice(0,12)}…</code><br/>Bản Kho chung {remote.bytes.toLocaleString('vi')} byte, SHA-256 <code>{remote.sha256.slice(0,12)}…</code></div>}
              {issue.stage==='snapshot'&&issue.kind==='conflict'&&<button onClick={()=>void exportConflictingBook(issue.bookId,remote)}>Tải bản đọc trên thiết bị</button>}
            </li>;
          })}</ul>
          {syncIssues.some(issue=>issue.kind==='temporary')&&<button disabled={!!manualSyncPhase} onClick={()=>void syncCloud('retry')}>Thử lại mục có lỗi tạm thời</button>}
          {syncIssues.some(issue=>issue.kind!=='temporary')&&<button disabled={!!manualSyncPhase} onClick={()=>void syncCloud('recheck')}>{manualSyncPhase==='queued'?'Đã xếp hàng kiểm tra':manualSyncPhase==='running'?'Đang kiểm tra lại…':'Kiểm tra lại sau khi xử lý'}</button>}
          {syncFeedback&&<p className="muted" role="status">{syncFeedback}</p>}
        </details>}

        {recentCandidate&&(()=>{
          const rTitle=shelfTitles[recentCandidate.book.id]||recentCandidate.book.displayTitle||recentCandidate.book.title;
          return <NavigationLink
            className="recent-read-card"
            href={readerRoutePath({kind:'read',bookId:recentCandidate.book.id})}
            disabled={opening}
            aria-label={`Đọc tiếp: ${rTitle}`}
            onNavigate={()=>void openShelf(recentCandidate.book.id)}
          >
            <span className="recent-read-cover" aria-hidden="true">
              {recentCandidate.book.cover?<CoverImage value={recentCandidate.book.cover} title={rTitle}/>:<span>{(('epub' in recentCandidate.book&&recentCandidate.book.epub)||('format' in recentCandidate.book&&recentCandidate.book.format==='epub'))?'EPUB':'TXT'}</span>}
              {recentCandidate.pct>0&&<span className="cover-progress-bar"><i style={{width:`${recentCandidate.pct}%`}}/></span>}
            </span>
            <span className="recent-read-body">
              <span className="recent-read-pill">Đọc tiếp gần đây</span>
              <strong className="recent-read-title">{rTitle}</strong>
              {recentCandidate.chapterTitle&&<span className="recent-read-chapter">{recentCandidate.chapterOrder!==undefined?`Ch. ${recentCandidate.chapterOrder+1} · `:''}{recentCandidate.chapterTitle}</span>}
              {recentCandidate.pct>0&&<span className="recent-read-meter" aria-hidden="true"><span className="recent-read-track"><i style={{width:`${recentCandidate.pct}%`}}/></span><span className="recent-read-pct">{recentCandidate.pct}%</span></span>}
            </span>
            <span className="recent-read-cta" aria-hidden="true">Đọc →</span>
          </NavigationLink>;
        })()}
        {darkRoom&&childAlbums.length > 0 && (
          <AlbumShelf
            key={selectedAlbum??'root'} books={shelf} titles={shelfTitles} progress={albumProgress??[]} showSearch={!selectedAlbum}
            search={search} onSearch={setSearch} opening={opening} onRead={id=>void openShelf(id)}
            albums={childAlbums}
            heading={selectedAlbum?undefined:'Album tác giả'}
            catalogStatus={!cloudLoaded&&!catalogCached&&!cloudError?'Đang tải Kho chung…':catalogRefreshing?'Đang cập nhật Kho chung…':undefined}
            onSelect={selectAlbum}
            selected={selectedAlbums} albumEntries={albumEntries}
            onToggle={librarySelecting?path=>toggleSelected('album',path):undefined}
          />
        )}

        <div className="library-toolbar" hidden={darkRoom&&childAlbums.length>0&&(!selectedAlbum||(!directBooks.length&&!search.trim()))}>
          <LibrarySearchSort
            value={search}
            onChange={setSearch}
            ariaLabel={selectedAlbum ? `Tìm truyện trong ${selectedAlbum}` : 'Tìm truyện'}
            placeholder="Tìm truyện, tác giả hoặc chương…"
            sort={bookSort}
            options={BOOK_SORT_OPTIONS}
            onSortChange={changeBookSort}
          />
          <div className="segmented library-view" role="group" aria-label="Cách xem tủ sách">
            <button className={libraryView==='grid'?'active':''} aria-pressed={libraryView==='grid'} onClick={()=>setLibraryView('grid')}>Lưới</button>
            <button className={libraryView==='list'?'active':''} aria-pressed={libraryView==='list'} onClick={()=>setLibraryView('list')}>Danh sách</button>
            <button className={libraryView==='compact'?'active':''} aria-pressed={libraryView==='compact'} onClick={()=>setLibraryView('compact')}>Thu gọn</button>
          </div>
        </div>
        {search.trim()&&(!darkRoom||!!selectedAlbum)&&<p className="muted" role="status">{chapterSearch.pending?'Đang tìm tên chương…':chapterSearch.error?'Không thể tìm theo tên chương.':`${filtered.length} kết quả`}{currentBooks.some(book=>!localIds.has(book.id))&&' Chỉ tìm tên chương trong truyện đã tải.'}</p>}

        {selectedAlbum&&childAlbums.length>0&&directBooks.length>0&&!search.trim()&&<div className="section-heading"><h2>Truyện ngoài Series ({directBooks.length})</h2></div>}

        {showRoomEntry ? (
          <div className="library-empty"><p>Chưa có truyện ngoài Album</p>{darkRoomLink}</div>
        ) : emptyView&&catalogLoading ? (
          <p className="library-empty" role="status">Đang tải tủ sách…</p>
        ) : emptyView&&!cloudLoaded&&cloudError ? null : darkRoom&&!selectedAlbum ? (
          !childAlbums.length&&<p className="library-empty">Chưa có Album</p>
        ) : !selectedAlbum&&!shelf.length&&cloudLoaded&&!cloudError ? (
          <div className="library-empty">
            <p>Chưa có truyện</p>
            <button onClick={()=>void demo()}>Đọc truyện mẫu →</button>
          </div>
        ) : selectedAlbum && childAlbums.length>0&&!search.trim()&&!directBooks.length ? (
          null
        ) : !currentBooks.length && !search.trim() ? (
          <p className="library-empty">Chưa có truyện</p>
        ) : !filtered.length ? (
          <p className="notice">{chapterSearch.pending?'Đang tìm truyện và tên chương…':'Không có truyện hoặc tên chương khớp từ khóa tìm kiếm.'}</p>
        ) : (
          <div className={`book-grid ${libraryView==='grid'?'cover-shelf':libraryView==='compact'?'compact-shelf':'list-shelf'}`}>
            {filtered.map((book, index) => {
              const chMeta=readingChapterMeta?.get(book.id);
              const progressPct=book.chapterCount>0&&chMeta?Math.min(100,Math.max(1,Math.round(((chMeta.order+1)/book.chapterCount)*100))):undefined;
              return (
              <LibraryBookCard
                key={book.id}
                book={book}
                index={index}
                compact={libraryView==='compact'}
                hideAlbum={!!selectedAlbum && book.album === selectedAlbum}
                displayTitle={book.displayTitle || (titleIndex[book.id]?.text === book.title ? titleIndex[book.id].value : book.title)}
                isLocal={localIds.has(book.id)}
                canEdit={localIds.has(book.id)||catalogCurrent}
                deletedOnCloud={deletedOnCloud?.has(book.id) ?? false}
                opening={opening}
                selected={selectedBooks.includes(book.id)}
                hideActions={darkRoom}
                progressPercent={progressPct}
                onToggle={darkRoom&&selectedAlbum&&librarySelecting?()=>toggleSelected('book',book.id):undefined}
                onOpenDetails={() => void openShelf(book.id, true)}
                onRead={() => void openShelf(book.id)}
                chapterMatch={chapterSearch.matches[book.id]}
                onReadChapter={chapterId=>openReader(book.id,chapterId)}
                onEdit={() => setManagingLibrary({action:'rename',bookIds:[book.id],albumPaths:[]})}
                onRemove={() => {
                  if (!catalogCurrent) {notify('Cần cập nhật Kho chung trước khi xóa truyện.'); return;}
                  setManagingLibrary({action:'delete',bookIds:[book.id],albumPaths:[]});
                }}
              />
            );})}
          </div>
        )}
      </section>
      {!darkRoom&&!showRoomEntry&&<footer className="room-footer">{darkRoomLink}</footer>}
    </>}
    {tab==='appearance'&&<section className="appearance-page"><h2>Giao diện</h2><div className="appearance-theme-panel"><h3>Màu giao diện</h3><UiThemePicker value={uiTheme} onChange={theme=>void chooseUiTheme(theme)} disabled={themeSaving}/></div><div className="appearance-theme-panel"><h3>Chế độ đọc sách</h3><label className="setting-line" style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'12px',margin:'8px 0'}}><span>Mặc định mở chương</span><select aria-label="Mặc định mở chương" value={(appearance?.value as ReaderSettings|undefined)?.defaultMode||defaults.defaultMode||'raw'} onChange={e=>void setDefaultReaderMode(e.target.value as 'raw'|'convert').catch(error=>notify(errorText(error)))} style={{padding:'6px 10px',borderRadius:'4px'}}><option value="raw">Bản gốc</option><option value="convert">Bản Convert</option></select></label></div><h3>Ảnh nền tủ truyện</h3><div className="shelf-background-tools"><label className="image-picker">Ảnh nền<input aria-label="Chọn ảnh nền tủ truyện" type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void setLibraryBackground(file).catch(error=>notify(errorText(error)));e.target.value='';}}/></label>{(appearance?.value as ReaderSettings|undefined)?.libraryBackground&&<button onClick={()=>void setLibraryBackground().catch(error=>notify(errorText(error)))}>Bỏ ảnh nền</button>}</div></section>}
{tab==='names'&&<BookNamesSettings books={books} bookId={route.kind==='settings'&&route.group==='names'?route.bookId:undefined} onSelect={bookId=>navigate({kind:'settings',group:'names',bookId})}/>}{tab==='sync'&&<SharedSyncPanel/>}{tab==='dictionary'&&<DictionaryPanel/>}{(tab==='ai'||tab==='prompts')&&<AiSettingsWorkspace initialBookId={route.kind==='settings'?route.bookId:undefined} books={books||[]} notify={notify}/>}
    {tab==='ai-log'&&<AiLogPage/>}{tab==='backup'&&<BackupPanel/>}{tab==='cloud'&&<CloudPanel status={cloudSyncError||(!batchProgress?cloudStatus:'')} onSync={()=>syncCloud('recheck')} onRead={id=>openReader(id)}/>}{tab==='about'&&<section><h2>Thông tin</h2>{isAndroidApp&&<AppUpdatePanel initialResult={appUpdateCheck} onChecked={result=>{setAppUpdateCheck(result);setDismissedUpdateBanner(false);}} notify={notify}/>}<Stv17ExtensionPanel onOpenNames={()=>navigate({kind:'settings',group:'names'})} notify={notify}/><div className="panel"><p>Truyện lưu trên thiết bị và tự đồng bộ khi có kho chung. Người có đường dẫn kho chung có thể đọc truyện đã đồng bộ.</p><p>Dịch AI, Nghe sách và đồng bộ Kho chung cần mạng. Sau khi trình duyệt cài xong khung ứng dụng (PWA), bạn có thể mở lại và đọc truyện đã lưu trên thiết bị khi mất mạng.</p><button onClick={async()=>{const ok=await navigator.storage?.persist();notify(ok?'Trình duyệt đã cho phép lưu trữ bền vững. Vẫn cần sao lưu.':'Trình duyệt chưa cấp lưu trữ bền vững. Hãy sao lưu thường xuyên.');}}>Xin lưu trữ bền vững</button><button onClick={async()=>{await navigator.clipboard.writeText(syncOrigin());notify('Đã sao chép địa chỉ ứng dụng.');}}>Sao chép địa chỉ</button></div>
    <div className="panel"><h2>Bản nhập chưa hoàn tất ({staged?.length??0})</h2>{staged?.length?<><p>Những tác vụ này bị gián đoạn trước khi nhập xong. Có thể xóa phần tạm và nhập lại từ file gốc.</p>{staged.map(b=><div className="restore-row" key={b.id}><span>{b.displayTitle||b.title}</span><button onClick={()=>void deleteBook(b.id,book=>{if(book&&book.status!=='staging')throw Error('Chỉ xóa được bản tạm chưa hoàn tất.');}).catch(error=>notify(errorText(error)))}>Xóa bản tạm</button></div>)}</>:<p className="muted">Hiện không có bản nhập chưa hoàn tất.</p>}</div>
    </section>}
    </>}
    </main>
  </div>}
  {managingLibrary&&tab==='library'&&!detail&&<LibraryManagement books={books||[]} cloudBooks={cloudBooks} {...managingLibrary} shared={cloudLoaded} onClose={()=>setManagingLibrary(undefined)} onChanged={()=>{clearSelection();void refreshCloud(true);}}/>}
  {importing&&<ImportDialog initialAlbum={selectedAlbum||''} onClose={()=>setImporting(false)} onDone={id=>{setImporting(false);setDetail('');openReader(id);notify('Đã thêm truyện vào thư viện.');}}/>}
  {languageStatus&&<div className="worker-status" role="status">◌ {languageStatus}</div>}
  {toast&&<div className="toast" role="status"><span>{toast}</span><button onClick={()=>setToast('')} aria-label="Đóng thông báo">×</button></div>}
  {isAndroidApp&&<AndroidPullToRefresh enabled={isAndroidApp&&!active} notify={notify}/>}
  </EffectiveNamesContext.Provider>;
}
