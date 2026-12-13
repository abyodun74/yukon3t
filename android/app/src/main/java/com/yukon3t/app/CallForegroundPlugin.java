package com.yukon3t.app;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * JS-facing bridge onto CallForegroundService's active-call mode — see that
 * class's doc comment. Called from src/lib/call-session.tsx on session
 * start/end so the underlying Daily call (which keeps running in the WebView
 * regardless) doesn't get its process killed/deprioritized if the user
 * backgrounds the app or navigates elsewhere inside it mid-call. No-ops on
 * web/iOS since call-session.tsx only invokes it behind
 * Capacitor.getPlatform() === "android".
 */
@CapacitorPlugin(name = "CallForeground")
public class CallForegroundPlugin extends Plugin {

    private static final String EVENT_HANG_UP_REQUESTED = "hangUpRequested";

    // The live plugin instance (one per Activity/Bridge); cleared when its Activity is destroyed, so a Hang up tapped
    // after the app was swiped away finds no page to ask.
    private static volatile CallForegroundPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    /**
     * The ongoing-call notification's Hang up: asks the page to end the active call through its normal hang-up
     * path (call-session.tsx). False when no page is listening, in which case there is nothing to end.
     */
    static boolean requestHangUp(String callKey) {
        CallForegroundPlugin plugin = instance;
        try {
            if (plugin == null || !plugin.hasListeners(EVENT_HANG_UP_REQUESTED)) return false;
            JSObject data = new JSObject();
            data.put("callKey", callKey);
            plugin.notifyListeners(EVENT_HANG_UP_REQUESTED, data);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    @PluginMethod
    public void startActiveCall(PluginCall call) {
        // An uncaught exception on a Capacitor plugin method crashes the
        // whole app (this runs on the bridge's own thread, not inside a try/
        // catch Capacitor provides for you) — call-session.tsx only invokes
        // this to keep the process Doze-exempt mid-call, so failing quietly
        // and still resolving is far better than taking down an active call.
        try {
            String callId = call.getString("callId", "active-call");
            String label = call.getString("label", "Call");
            boolean isVideo = Boolean.TRUE.equals(call.getBoolean("isVideo", false));
            // A session with no microphone (a live viewer) sends usesMic false: no voice audio mode, focus, wake lock or
            // microphone service type. Absent (an older web build) means a call, as before.
            boolean usesMic = !Boolean.FALSE.equals(call.getBoolean("usesMic", true));
            JSObject labels = call.getObject("labels");
            String[] texts = null;
            if (labels != null) {
                texts = new String[] {
                    labels.getString("title"),
                    labels.getString("action"),
                    labels.getString("ending"),
                    labels.getString("stuck"),
                    labels.getString("endedTitle"),
                    labels.getString("endedText"),
                };
            }
            CallForegroundService.startActiveCall(getContext(), callId, label, isVideo, usesMic, texts);
        } catch (Throwable t) {
            // Best-effort — the call itself (WebView/Daily) keeps running regardless.
        }
        call.resolve();
    }

    @PluginMethod
    public void stopActiveCall(PluginCall call) {
        try {
            CallForegroundService.stopActiveCall(getContext());
        } catch (Throwable t) {
            // Best-effort.
        }
        call.resolve();
    }

    /**
     * The page's incoming-call card for this call is on screen
     * (src/lib/call-foreground-native.ts claimIncomingRingInApp): the native
     * ring gives way to it while the app is in the foreground. See
     * IncomingRingState.
     */
    @PluginMethod
    public void claimIncomingRing(PluginCall call) {
        try {
            String callId = call.getString("callId");
            if (callId != null) IncomingRing.claimed(getContext(), callId);
        } catch (Throwable t) {
            // Best-effort: the native ring stays as it was.
        }
        call.resolve();
    }

    /** The page's card for this call is gone (answered, declined, replied to, or no longer ringing). */
    @PluginMethod
    public void releaseIncomingRing(PluginCall call) {
        try {
            String callId = call.getString("callId");
            if (callId != null) IncomingRing.resolved(callId);
        } catch (Throwable t) {
            // Best-effort.
        }
        call.resolve();
    }

    /** Whether the app is already exempt from battery optimisation (no dialog): the page's one-time prompt asks first. */
    @PluginMethod
    public void checkBatteryOptimizations(PluginCall call) {
        boolean ignoring = false;
        try {
            Context context = getContext();
            PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            ignoring = powerManager != null && powerManager.isIgnoringBatteryOptimizations(context.getPackageName());
        } catch (Throwable t) {
            // Best-effort: reported as not exempt, the prompt is still only ever shown once.
        }
        JSObject ret = new JSObject();
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }

    /**
     * Surfaces the system "allow app to ignore battery optimizations?"
     * dialog — the phoneCall foreground service alone isn't always enough on
     * OEMs with their own separate background-process freezer on top of
     * stock Android (Samsung's One UI "sleeping apps" battery manager, in
     * particular — it froze this app's process ~30s into a backgrounded call
     * even with the foreground service running, verified via on-device
     * logcat during development). No-ops (resolves immediately, no dialog)
     * if the app is already exempted, so repeat calls across multiple calls
     * in a session are harmless — call-foreground-native.ts additionally
     * only calls this once ever per install via a localStorage flag, since
     * Play policy expects this prompt not to be repeated once the user's
     * made a choice.
     */
    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        Context context = getContext();
        String packageName = context.getPackageName();
        PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        boolean alreadyIgnoring = powerManager != null && powerManager.isIgnoringBatteryOptimizations(packageName);

        if (!alreadyIgnoring) {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + packageName));
            intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getActivity().startActivity(intent);
            } catch (ActivityNotFoundException e) {
                // Some OEM ROMs strip this intent action entirely — nothing
                // more to do natively; the user falls back to finding their
                // own OEM's equivalent settings screen manually.
            }
        }

        JSObject ret = new JSObject();
        ret.put("alreadyIgnoring", alreadyIgnoring);
        call.resolve(ret);
    }
}
