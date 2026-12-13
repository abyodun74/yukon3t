package com.yukon3t.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;

/**
 * What the device does for an active call so both people keep hearing each other with the app in the background, the
 * screen off or another app in front: voice-communication audio mode, audio focus held for the call, and a partial
 * wake lock so the CPU keeps running the WebView's audio. Owned by CallForegroundService: start() on the call's start,
 * stop() when it ends (or the service is destroyed).
 *
 * Deliberately NOT touched: speaker / earpiece / Bluetooth routing. That stays with the page and the WebView, as
 * before; only the mode and focus that routing sits on top of are held here.
 *
 * Every step is best-effort and swallows its own failure: a call that cannot get one of these still runs in the
 * WebView as it did before this class existed.
 */
final class CallAudioSession {

    private static final String TAG = "YuKon3tCall";
    private static final String WAKE_LOCK_TAG = "yukon3t:active-call";

    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private PowerManager.WakeLock wakeLock;
    private int previousMode = AudioManager.MODE_NORMAL;
    private boolean modeChanged;
    private boolean active;

    /**
     * Losing focus (another app starts playing, a phone call comes in) never drops the call: the page's Daily call
     * keeps its microphone and speaker, and the system itself mutes or ducks the stream for a real phone call. It is
     * only logged, so a report of "went quiet" can be matched to a focus loss.
     */
    private final AudioManager.OnAudioFocusChangeListener focusListener = change ->
        Log.i(TAG, "call audio focus change: " + change);

    synchronized void start(Context context) {
        if (active) return;
        active = true;
        Context app = context.getApplicationContext();
        try {
            audioManager = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
            if (audioManager != null) {
                int current = audioManager.getMode();
                // Another layer (the WebView's own WebRTC audio) may already have set the mode: restore to normal then.
                previousMode = current == AudioManager.MODE_IN_COMMUNICATION ? AudioManager.MODE_NORMAL : current;
                if (current != AudioManager.MODE_IN_COMMUNICATION) {
                    audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                    modeChanged = true;
                }
                requestFocus();
            }
        } catch (Throwable t) {
            Log.e(TAG, "call audio mode/focus failed", t);
        }
        try {
            PowerManager power = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
            if (power != null) {
                wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG);
                wakeLock.setReferenceCounted(false);
                // Bounded: released by the platform even if stop() is somehow never reached.
                wakeLock.acquire(ActiveCallPolicy.WAKE_LOCK_MAX_MS);
            }
        } catch (Throwable t) {
            Log.e(TAG, "call wake lock failed", t);
            wakeLock = null;
        }
    }

    private void requestFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setOnAudioFocusChangeListener(focusListener)
                .build();
            audioManager.requestAudioFocus(focusRequest);
        } else {
            audioManager.requestAudioFocus(
                focusListener,
                AudioManager.STREAM_VOICE_CALL,
                AudioManager.AUDIOFOCUS_GAIN
            );
        }
    }

    synchronized void stop() {
        if (!active) return;
        active = false;
        try {
            if (audioManager != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
                } else {
                    audioManager.abandonAudioFocus(focusListener);
                }
                // Only undo what this class did, and only if nothing else has changed the mode since.
                if (modeChanged && audioManager.getMode() == AudioManager.MODE_IN_COMMUNICATION) {
                    audioManager.setMode(previousMode);
                }
            }
        } catch (Throwable t) {
            Log.e(TAG, "call audio restore failed", t);
        }
        focusRequest = null;
        modeChanged = false;
        audioManager = null;
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Throwable t) {
            Log.e(TAG, "call wake lock release failed", t);
        }
        wakeLock = null;
    }
}
