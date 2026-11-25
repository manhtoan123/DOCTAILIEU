import {useState,useSyncExternalStore} from 'react';
import {requestWebNotificationPermission,webNotificationPermission} from '../../../core/background-work';
import type {ReaderRoute} from '../../reader/services/reader-route';
import {backgroundAiManager} from '../services/background-ai-manager';
import {offlinePreloadManager} from '../services/offline-preload-runner';
import '../styles/background-activity.css';

interface Props {
  route:ReaderRoute;
  activeReaderBookId?:string;
  activeReaderChapterId?:string;
  floating?:boolean;
  onOpenChapter:(bookId:string,chapterId:string)=>void;
  onOpenOffline:(bookId:string)=>void;
}

export function BackgroundActivityBanner({
  route,
  activeReaderBookId,
  activeReaderChapterId,
  floating=false,
  onOpenChapter,
  onOpenOffline,
}:Props){
  const [webNotif,setWebNotif]=useState(()=>webNotificationPermission());
  const snap=useSyncExternalStore(
    listener=>backgroundAiManager.subscribe(listener),
    ()=>backgroundAiManager.getSnapshot(),
  );
  const canEnableWebNotif=webNotif==='default'&&(snap.running);
  async function enableWebNotif(){
    await requestWebNotificationPermission();
    setWebNotif(webNotificationPermission());
  }

  const chapter=snap.chapter;
  const viewingChapter=!!chapter
    &&(route.kind==='read'||route.kind==='numeric-read')
    &&activeReaderBookId===chapter.bookId
    &&(!activeReaderChapterId||activeReaderChapterId===chapter.chapterId);
  const showChapter=!!chapter
    &&!viewingChapter
    &&(chapter.phase==='running'||chapter.phase==='done'||chapter.phase==='error');

  const offline=snap.offline;
  const viewingOfflineDetail=!!offline&&route.kind==='book'&&route.bookId===offline.bookId;
  const showOffline=!!offline
    &&!viewingOfflineDetail
    &&(offline.phase==='ai'||offline.phase==='audio'||offline.phase==='done'||offline.phase==='error');

  if(!showChapter&&!showOffline)return null;

  return <div
    className={`bg-activity-stack${floating?' bg-activity-floating':''}`}
    aria-label="Tiến độ chạy nền"
  >
    {showChapter&&chapter&&<div
      className="bg-activity-card"
      data-kind="chapter"
      data-tone={chapter.phase==='done'?'done':chapter.phase==='error'?'error':undefined}
      role={chapter.phase==='error'?'alert':'status'}
    >
      <div className="bg-activity-row">
        <div className="bg-activity-info">
          <strong>
            {chapter.phase==='running'
              ?`Đang dịch AI${chapter.bookTitle?` · ${chapter.bookTitle}`:''}`
              :chapter.phase==='done'
                ?`Đã dịch xong${chapter.bookTitle?` · ${chapter.bookTitle}`:''}`
                :`Dịch AI tạm dừng${chapter.bookTitle?` · ${chapter.bookTitle}`:''}`}
          </strong>
          <p>{chapter.detail}</p>
        </div>
        <div className="bg-activity-actions">
          <button type="button" onClick={()=>onOpenChapter(chapter.bookId,chapter.chapterId)}>
            {chapter.phase==='done'?'Đọc ngay':'Mở chương'}
          </button>
          {chapter.phase==='running'
            ?<button type="button" onClick={()=>backgroundAiManager.cancelChapterTask(chapter.key)}>Dừng</button>
            :<button type="button" aria-label="Đóng thông báo dịch AI" onClick={()=>backgroundAiManager.dismissChapterTask()}>×</button>}
        </div>
      </div>
      {chapter.phase==='running'&&<progress
        className="bg-activity-bar"
        value={chapter.totalParts>1?chapter.doneParts:undefined}
        max={chapter.totalParts>1?chapter.totalParts:1}
      />}
    </div>}

    {showOffline&&offline&&<div
      className="bg-activity-card"
      data-kind="offline"
      data-tone={offline.phase==='done'?'done':offline.phase==='error'?'error':undefined}
      role={offline.phase==='error'?'alert':'status'}
    >
      <div className="bg-activity-row">
        <div className="bg-activity-info">
          <strong>
            {offline.phase==='ai'||offline.phase==='audio'
              ?`Tải trước offline${offline.bookTitle?` · ${offline.bookTitle}`:''}`
              :offline.phase==='done'
                ?`Hoàn tất tải offline${offline.bookTitle?` · ${offline.bookTitle}`:''}`
                :`Tải offline tạm dừng${offline.bookTitle?` · ${offline.bookTitle}`:''}`}
          </strong>
          <p>{offline.message}</p>
        </div>
        <div className="bg-activity-actions">
          <button type="button" onClick={()=>{offlinePreloadManager.requestPanelOpen(offline.bookId);onOpenOffline(offline.bookId);}}>
            Xem
          </button>
          {offline.phase==='ai'||offline.phase==='audio'
            ?<button type="button" onClick={()=>offlinePreloadManager.stop(offline.bookId)}>Dừng</button>
            :<button type="button" aria-label="Đóng thông báo tải offline" onClick={()=>backgroundAiManager.dismissOfflineTask()}>×</button>}
        </div>
      </div>
      {(offline.phase==='ai'||offline.phase==='audio')&&<progress
        className="bg-activity-bar"
        value={offline.phase==='audio'?offline.audioChunksDone:offline.aiDone}
        max={Math.max(1,offline.phase==='audio'?offline.audioChunksTotal:offline.totalChapters)}
      />}
    </div>}
    {canEnableWebNotif&&<div className="bg-activity-card" role="status">
      <div className="bg-activity-row">
        <div className="bg-activity-info">
          <p>Bật thông báo trình duyệt để xem tiến độ dịch/tải khi thoát ra ngoài.</p>
        </div>
        <div className="bg-activity-actions">
          <button type="button" onClick={()=>void enableWebNotif()}>Bật thông báo</button>
        </div>
      </div>
    </div>}
  </div>;
}
