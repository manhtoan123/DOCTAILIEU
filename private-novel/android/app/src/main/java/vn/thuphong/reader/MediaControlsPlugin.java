package vn.thuphong.reader;

import android.content.Intent;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.view.KeyEvent;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native Android MediaSession bridge so Bluetooth headphone play/pause buttons
 * control TTS playback inside Capacitor WebView.
 */
@CapacitorPlugin(name = "MediaControls")
public class MediaControlsPlugin extends Plugin {
    private static final long SUPPORTED_ACTIONS =
        PlaybackState.ACTION_PLAY |
        PlaybackState.ACTION_PAUSE |
        PlaybackState.ACTION_PLAY_PAUSE;

    @Nullable
    private MediaSession mediaSession;

    private void dispatchAction(String action) {
        JSObject payload = new JSObject();
        payload.put("action", action);
        notifyListeners("mediaAction", payload, true);
    }

    private MediaSession ensureSession() {
        if (mediaSession != null) return mediaSession;
        MediaSession session = new MediaSession(getContext(), "ThuPhongTTS");
        session.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                dispatchAction("play");
            }

            @Override
            public void onPause() {
                dispatchAction("pause");
            }

            @Override
            public void onStop() {
                dispatchAction("pause");
            }

            @Override
            public boolean onMediaButtonEvent(@NonNull Intent mediaButtonIntent) {
                KeyEvent event = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class)
                    : mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                if (event != null && event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    int code = event.getKeyCode();
                    if (code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || code == KeyEvent.KEYCODE_HEADSETHOOK) {
                        dispatchAction("toggle");
                        return true;
                    }
                    if (code == KeyEvent.KEYCODE_MEDIA_PLAY) {
                        dispatchAction("play");
                        return true;
                    }
                    if (code == KeyEvent.KEYCODE_MEDIA_PAUSE || code == KeyEvent.KEYCODE_MEDIA_STOP) {
                        dispatchAction("pause");
                        return true;
                    }
                }
                return super.onMediaButtonEvent(mediaButtonIntent);
            }
        });
        mediaSession = session;
        return session;
    }

    @PluginMethod
    public void setPlaybackState(PluginCall call) {
        String state = call.getString("state", "none");
        String title = call.getString("title", null);
        String artist = call.getString("artist", null);

        getActivity().runOnUiThread(() -> {
            if ("playing".equals(state) || "paused".equals(state)) {
                MediaSession session = ensureSession();
                if (title != null || artist != null) {
                    MediaMetadata.Builder meta = new MediaMetadata.Builder();
                    if (title != null) meta.putString(MediaMetadata.METADATA_KEY_TITLE, title);
                    if (artist != null) meta.putString(MediaMetadata.METADATA_KEY_ARTIST, artist);
                    session.setMetadata(meta.build());
                }
                int pbState = "playing".equals(state)
                    ? PlaybackState.STATE_PLAYING
                    : PlaybackState.STATE_PAUSED;
                float speed = "playing".equals(state) ? 1.0f : 0.0f;
                PlaybackState playbackState = new PlaybackState.Builder()
                    .setActions(SUPPORTED_ACTIONS)
                    .setState(pbState, PlaybackState.PLAYBACK_POSITION_UNKNOWN, speed)
                    .build();
                session.setPlaybackState(playbackState);
                session.setActive(true);
            } else if (mediaSession != null) {
                PlaybackState playbackState = new PlaybackState.Builder()
                    .setActions(0L)
                    .setState(PlaybackState.STATE_NONE, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 0.0f)
                    .build();
                mediaSession.setPlaybackState(playbackState);
                mediaSession.setActive(false);
            }
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (RuntimeException ignored) {
            }
            mediaSession = null;
        }
        super.handleOnDestroy();
    }
}
