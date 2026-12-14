package com.yukon3t.app;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.util.Base64;

import androidx.work.WorkInfo;
import androidx.work.WorkManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.concurrent.ExecutionException;

/**
 * The web layer's door to the native background uploader (src/lib/background-upload-native.ts). The web outbox hands a
 * queued post here when it cannot be sent right now; the post then keeps sending, through WorkManager
 * (BackgroundUploadWorker), after the app was swiped away.
 *
 *   stageChunk({ id, fileId, base64, first })   writes one piece of a file the web holds (files picked in a WebView have
 *                                               no path we can read) into filesDir/outbox/<id>/<fileId>.bin
 *   enqueue({ id, userId, clientRequestId, kind, token, tokenExpiresAt, origin, fields, files, arrayTail })
 *                                               stores the job and schedules it; files = [{ fileId, uploadKind, name, mime,
 *                                               field, asArray, resultUrl? }] where the bytes were staged or `uri` / `path`
 *                                               names a content:// file of another app to copy in
 *   cancel({ id }) / cancelForUser({ userId })  stop jobs and delete their files (sign-out, discard)
 *   list()                                      { jobs: [{ id, userId }] } still queued here
 *   drain({ userId })                           finished results of that user: [{ id, ok, code?, at }]; kept until ack()
 *   ack({ ids })                                forgets results the web layer has applied
 *   getTokenStore() / setTokenStore({ value }) / clearTokenStore()   the web reserved-token JSON, kept ONLY here
 *   kick()                                      restart waiting jobs now (WorkManager's backoff can be hours)
 *   event backgroundUploadResult                the same result, when the app is running as a job ends
 *
 * Files are copied into app-private storage so they survive a swipe-away and the loss of the picker's permission; they
 * are deleted when the job finishes, is cancelled or expires. Every id becomes a path segment only after validName.
 */
@CapacitorPlugin(name = "BackgroundUpload")
public class BackgroundUploadPlugin extends Plugin {
    private static volatile BackgroundUploadPlugin instance;

    @Override
    public void load() {
        instance = this;
        // A stage that was never enqueued (the app died in between) is cleaned up once it is a day old.
        new Thread(() -> new BackgroundUploadStore(getContext()).sweepOrphans(), "bgupload-sweep").start();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        if (instance == this) instance = null;
    }

    /** Called by the worker when a job ends: the event reaches the web layer when the app is running. */
    static void deliver(JSONObject result) {
        BackgroundUploadPlugin plugin = instance;
        if (plugin == null) return;
        try {
            plugin.notifyListeners("backgroundUploadResult", new JSObject(result.toString()));
        } catch (JSONException | RuntimeException e) {
            // The result is persisted; the web layer drains it on its next start or resume.
        }
    }

    private BackgroundUploadStore store() {
        return new BackgroundUploadStore(getContext());
    }

    @PluginMethod
    public void stageChunk(PluginCall call) {
        String id = call.getString("id");
        String fileId = call.getString("fileId");
        String base64 = call.getString("base64");
        boolean first = Boolean.TRUE.equals(call.getBoolean("first", false));
        if (!BackgroundUploadStore.validName(id) || !BackgroundUploadStore.validName(fileId) || base64 == null) {
            call.reject("invalid");
            return;
        }
        BackgroundUploadStore store = store();
        if (!store.ensureDir(id)) {
            call.reject("storage_unavailable");
            return;
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("invalid");
            return;
        }
        try (FileOutputStream out = new FileOutputStream(store.fileOf(id, fileId), !first)) {
            out.write(bytes);
        } catch (IOException e) {
            call.reject("storage_unavailable");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void enqueue(PluginCall call) {
        final String id = call.getString("id");
        String userId = call.getString("userId");
        String clientRequestId = call.getString("clientRequestId");
        String kind = call.getString("kind");
        String token = call.getString("token");
        String origin = call.getString("origin");
        JSArray fields = call.getArray("fields");
        JSArray files = call.getArray("files");
        if (!BackgroundUploadStore.validName(id) || userId == null || userId.isEmpty() || clientRequestId == null || kind == null
            || token == null || origin == null || !BackgroundUploadPolicy.originAllowed(origin)) {
            call.reject("invalid");
            return;
        }
        BackgroundUploadStore store = store();
        if (store.loadJob(id) != null) { // already handed over: the same call again is a success
            android.util.Log.i(BackgroundUploadWorker.LOG_TAG, "job already held: enqueue again");
            BackgroundUploadWorker.schedule(getContext(), id, false);
            call.resolve();
            return;
        }
        try {
            JSONObject job = new JSONObject();
            job.put("id", id);
            job.put("userId", userId);
            job.put("clientRequestId", clientRequestId);
            job.put("kind", kind);
            job.put("token", token);
            Double expires = call.getDouble("tokenExpiresAt", 0.0);
            job.put("tokenExpiresAt", expires == null ? 0L : expires.longValue());
            job.put("origin", origin);
            job.put("createdAt", System.currentTimeMillis());
            job.put("fields", fields == null ? new JSONArray() : new JSONArray(fields.toString()));
            JSArray tail = call.getArray("arrayTail");
            job.put("arrayTail", tail == null ? new JSONArray() : new JSONArray(tail.toString()));
            JSONArray outFiles = new JSONArray();
            if (files != null) {
                for (int i = 0; i < files.length(); i++) {
                    JSONObject f = files.getJSONObject(i);
                    String fileId = f.optString("fileId", "");
                    if (!BackgroundUploadStore.validName(fileId)) {
                        store.deleteJob(id);
                        call.reject("invalid");
                        return;
                    }
                    JSONObject entry = new JSONObject();
                    entry.put("fileId", fileId);
                    entry.put("uploadKind", f.optString("uploadKind", ""));
                    entry.put("name", f.optString("name", "file"));
                    entry.put("mime", f.optString("mime", "application/octet-stream"));
                    entry.put("field", f.optString("field", ""));
                    entry.put("asArray", f.optBoolean("asArray", false));
                    String resultUrl = f.optString("resultUrl", "");
                    if (!resultUrl.isEmpty()) {
                        entry.put("resultUrl", resultUrl); // already uploaded by the web: nothing to send
                    } else {
                        String uri = f.optString("uri", "");
                        if (!uri.isEmpty()) {
                            if (!store.ensureDir(id) || !copyIn(store.fileOf(id, fileId), uri)) {
                                store.deleteJob(id);
                                call.reject("file_unreadable");
                                return;
                            }
                        }
                        File staged = store.fileOf(id, fileId);
                        if (!staged.isFile() || staged.length() <= 0) {
                            store.deleteJob(id);
                            call.reject("file_unreadable");
                            return;
                        }
                        entry.put("size", staged.length());
                    }
                    outFiles.put(entry);
                }
            }
            job.put("files", outFiles);
            if (!store.saveJob(id, job)) {
                store.deleteJob(id);
                call.reject("storage_unavailable");
                return;
            }
        } catch (JSONException e) {
            store.deleteJob(id);
            call.reject("invalid");
            return;
        }
        android.util.Log.i(BackgroundUploadWorker.LOG_TAG, "job accepted (" + (files == null ? 0 : files.length()) + " files)");
        BackgroundUploadWorker.schedule(getContext(), id, false);
        call.resolve();
    }

    /** Copies a content:// URI from ANOTHER app's provider into the job's own folder. Never a file path (it could name another job's folder, which holds its token). */
    private boolean copyIn(File dst, String uri) {
        try (OutputStream out = new FileOutputStream(dst)) {
            InputStream in;
            {
                Uri parsed = Uri.parse(uri);
                // Only content:// from another app's provider: never file:// (this app's private dir) or this app's own provider.
                if (!"content".equals(parsed.getScheme())) return false;
                String authority = parsed.getAuthority();
                if (authority == null || authority.startsWith(getContext().getPackageName())) return false;
                ContentResolver resolver = getContext().getContentResolver();
                in = resolver.openInputStream(parsed);
            }
            if (in == null) return false;
            try {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            } finally {
                in.close();
            }
            return true;
        } catch (IOException | SecurityException e) {
            return false;
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        if (!BackgroundUploadStore.validName(id)) {
            call.reject("invalid");
            return;
        }
        BackgroundUploadWorker.cancel(getContext(), id);
        store().deleteJob(id);
        call.resolve();
    }

    @PluginMethod
    public void cancelForUser(PluginCall call) {
        String userId = call.getString("userId");
        if (userId == null || userId.isEmpty()) {
            call.reject("invalid");
            return;
        }
        BackgroundUploadStore store = store();
        for (String id : store.jobIds()) {
            JSONObject job = store.loadJob(id);
            if (job != null && userId.equals(job.optString("userId", ""))) {
                BackgroundUploadWorker.cancel(getContext(), id);
                store.deleteJob(id);
            }
        }
        store.dropResultsOf(userId);
        // The reserved-token store is NOT wiped here: the web layer removes just this user's entries, so a late cancel for
        // the previous member can never delete the next member's freshly minted tokens (entries are matched by user id).
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        BackgroundUploadStore store = store();
        JSArray jobs = new JSArray();
        for (String id : store.jobIds()) {
            JSONObject job = store.loadJob(id);
            if (job == null) continue;
            JSObject entry = new JSObject();
            entry.put("id", id);
            entry.put("userId", job.optString("userId", ""));
            jobs.put(entry);
        }
        JSObject out = new JSObject();
        out.put("jobs", jobs);
        call.resolve(out);
    }

    @PluginMethod
    public void drain(PluginCall call) {
        String userId = call.getString("userId");
        JSONArray results = store().drain(userId);
        JSObject out = new JSObject();
        try {
            out.put("results", new JSArray(results.toString()));
        } catch (JSONException e) {
            out.put("results", new JSArray());
        }
        call.resolve(out);
    }

    @PluginMethod
    public void ack(PluginCall call) {
        JSArray ids = call.getArray("ids");
        try {
            store().ack(ids == null ? new JSONArray() : new JSONArray(ids.toString()));
        } catch (JSONException e) {
            call.reject("invalid");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void getTokenStore(PluginCall call) {
        JSObject out = new JSObject();
        String value = store().getTokenStore();
        if (value != null) out.put("value", value);
        call.resolve(out);
    }

    @PluginMethod
    public void setTokenStore(PluginCall call) {
        String value = call.getString("value");
        if (value == null || value.length() > 200000) {
            call.reject("invalid");
            return;
        }
        store().setTokenStore(value);
        call.resolve();
    }

    @PluginMethod
    public void clearTokenStore(PluginCall call) {
        store().setTokenStore(null);
        call.resolve();
    }

    @PluginMethod
    public void kick(PluginCall call) {
        final Context context = getContext();
        new Thread(() -> {
            BackgroundUploadStore store = new BackgroundUploadStore(context);
            WorkManager manager = WorkManager.getInstance(context);
            for (String id : store.jobIds()) {
                boolean running = false;
                try {
                    List<WorkInfo> infos = manager.getWorkInfosForUniqueWork(BackgroundUploadWorker.workName(id)).get();
                    for (WorkInfo info : infos) {
                        if (info.getState() == WorkInfo.State.RUNNING) running = true;
                    }
                } catch (ExecutionException | InterruptedException | RuntimeException e) {
                    // Unknown: restart it, the job is idempotent.
                }
                if (!running) BackgroundUploadWorker.schedule(context, id, true);
            }
        }, "bgupload-kick").start();
        call.resolve();
    }
}
