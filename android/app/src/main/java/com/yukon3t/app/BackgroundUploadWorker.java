package com.yukon3t.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.ForegroundInfo;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Sends one queued post while the app is closed: the same HTTP contract as the web outbox's executor
 * (src/lib/post-outbox-exec.ts), with the short-lived bearer token (src/lib/background-upload-token.ts) instead of the
 * WebView's cookie. Per file: presign (POST /api/uploads/presign), then one PUT to the presigned URL, or for a video of
 * 32 MB or more a multipart upload (start, 16 MB parts as the server splits them, complete); then the create call
 * (/api/stories | muse | collab | posts) with the stored clientRequestId, which the server answers with success when
 * that key already exists, so a retry, or the web also sending it, never makes a second post. Finished uploads are saved
 * in job.json so a later run skips them.
 *
 * WorkManager runs it as expedited work (a short foreground-service notification, type dataSync) once the network is
 * connected, and backs off exponentially after a Result.retry(). What is a retry and what is final comes from
 * BackgroundUploadPolicy (the web's own classification). The run ends in one of:
 *   - sent: result {ok:true}, files deleted;
 *   - a final refusal (moderation, too large, invalid ...): result {ok:false, code}, files deleted: the web outbox
 *     still has its own copy and shows Retry / Discard;
 *   - the token expired / the job is older than 7 days / the server refused the token (unauthorized, forbidden,
 *     stale_deployment): result with that code, files deleted: the web takes the item back into its own queue.
 * Results are kept in SharedPreferences until the web layer drains them (surviving process death) and are also pushed
 * to the plugin's event when the app is running.
 */
public class BackgroundUploadWorker extends Worker {
    static final String KEY_ID = "id";
    static final String CHANNEL_ID = "yk_upload";
    static final int FOREGROUND_NOTIFICATION_ID = 7421;
    private static final int DONE_NOTIFICATION_ID = 7422;
    private static final String WORK_PREFIX = "bgupload-";
    private static final String PROTOCOL = "write-once-1";
    private static final String MULTIPART_FALLBACK = "__single_put__";
    /**
     * logcat tag. Log lines carry only counts, HTTP statuses and result codes (through BackgroundUploadPolicy.logSafeCode):
     * never the token, a URL, a file name or path, a user id, a job id or a clientRequestId.
     */
    static final String LOG_TAG = "YkBgUpload";

    public BackgroundUploadWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** Queues (or, with replace, restarts) the job's work. The unique name keeps one run per job. */
    static void schedule(Context context, String id, boolean replace) {
        Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(BackgroundUploadWorker.class)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setInputData(new Data.Builder().putString(KEY_ID, id).build())
            .build();
        WorkManager.getInstance(context.getApplicationContext())
            .enqueueUniqueWork(WORK_PREFIX + id, replace ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP, request);
        Log.i(LOG_TAG, "work enqueued (expedited, replace=" + replace + ")");
    }

    static void cancel(Context context, String id) {
        WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(WORK_PREFIX + id);
    }

    static String workName(String id) {
        return WORK_PREFIX + id;
    }

    // --- Foreground notification ---------------------------------------------------------------------------------

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, context.getString(R.string.upload_channel_name), NotificationManager.IMPORTANCE_LOW);
        channel.setDescription(context.getString(R.string.upload_channel_description));
        manager.createNotificationChannel(channel);
    }

    private static PendingIntent openAppIntent(Context context) {
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch == null) launch = new Intent();
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private ForegroundInfo buildForegroundInfo() {
        Context context = getApplicationContext();
        ensureChannel(context);
        Notification notification = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(context.getString(R.string.upload_notification_title))
            .setContentText(context.getString(R.string.upload_notification_text))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(0, 0, true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setContentIntent(openAppIntent(context))
            // Android 12+ otherwise holds a foreground service's notification back for up to ~10 s, so a short upload
            // finished before it ever showed. Same as CallForegroundService.
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
        if (Build.VERSION.SDK_INT >= 29) {
            return new ForegroundInfo(FOREGROUND_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        }
        return new ForegroundInfo(FOREGROUND_NOTIFICATION_ID, notification);
    }

    /** Required for expedited work below Android 12 (WorkManager runs it as a foreground service). */
    @NonNull
    @Override
    public ForegroundInfo getForegroundInfo() {
        return buildForegroundInfo();
    }

    private void notifyDone(boolean ok) {
        try {
            Context context = getApplicationContext();
            ensureChannel(context);
            NotificationManagerCompat manager = NotificationManagerCompat.from(context);
            if (!manager.areNotificationsEnabled()) return;
            Notification notification = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setContentTitle(context.getString(ok ? R.string.upload_done_title : R.string.upload_failed_title))
                .setContentText(context.getString(ok ? R.string.upload_done_text : R.string.upload_failed_text))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(openAppIntent(context))
                .build();
            manager.notify(DONE_NOTIFICATION_ID, notification);
        } catch (SecurityException | IllegalStateException e) {
            // Notifications refused: the result still reaches the app when it opens.
        }
    }

    // --- The run ---------------------------------------------------------------------------------------------------

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        String id = getInputData().getString(KEY_ID);
        BackgroundUploadStore store = new BackgroundUploadStore(context);
        JSONObject job = store.loadJob(id);
        Log.i(LOG_TAG, "worker start (run attempt " + getRunAttemptCount() + ", job " + (job == null ? "missing" : "loaded") + ")");
        if (job == null) {
            // Cancelled or already finished, unless the folder is still there with a job file we cannot read: say so
            // (userId unknown, so the result goes to whoever drains), instead of dropping the post silently.
            if (BackgroundUploadStore.validName(id) && store.jobFileExists(id)) {
                JSONObject bad = BackgroundUploadStore.result(id, "", false, "invalid");
                store.putResult(bad);
                store.deleteJob(id);
                BackgroundUploadPlugin.deliver(bad);
            }
            return Result.success();
        }
        String userId = job.optString("userId", "");
        long now = System.currentTimeMillis();
        if (BackgroundUploadPolicy.tooOld(job.optLong("createdAt", 0), now)) return finish(store, id, userId, false, "token_expired", false);
        if (BackgroundUploadPolicy.tokenExpired(job.optLong("tokenExpiresAt", 0), now)) return finish(store, id, userId, false, "token_expired", false);
        promoteToForeground();
        String code;
        try {
            code = run(store, id, job);
        } catch (JSONException | RuntimeException e) {
            Log.w(LOG_TAG, "run threw " + e.getClass().getSimpleName());
            code = "server_error";
        }
        String logCode = BackgroundUploadPolicy.logSafeCode(code);
        if (isStopped()) {
            Log.w(LOG_TAG, "worker stopped by the system (last code " + logCode + "): retry");
            return Result.retry();
        }
        if ("cancelled".equals(code) && !store.jobFileExists(id)) { // discarded by the person: no result
            Log.i(LOG_TAG, "worker end: cancelled");
            return Result.success();
        }
        if (code == null) return finish(store, id, userId, true, null, true);
        if (BackgroundUploadPolicy.returnsToWeb(code)) return finish(store, id, userId, false, code, false);
        if (BackgroundUploadPolicy.shouldRetryRun(code)) {
            Log.w(LOG_TAG, "worker end: retry later (code " + logCode + ")");
            return Result.retry();
        }
        return finish(store, id, userId, false, code, true);
    }

    /**
     * Runs the work as a foreground service (dataSync) with its notification shown at once. Waits up to 5 s for the
     * service to start only to log the outcome; a refusal (Android 12+ may refuse a foreground start from the
     * background) is not an error: the work still runs, just without the notice.
     */
    private void promoteToForeground() {
        try {
            Future<Void> started = setForegroundAsync(buildForegroundInfo());
            started.get(5, TimeUnit.SECONDS);
            Log.i(LOG_TAG, "foreground promoted (notification shown)");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            Log.w(LOG_TAG, "foreground promotion interrupted");
        } catch (Exception e) {
            Throwable cause = e.getCause() != null ? e.getCause() : e;
            Log.w(LOG_TAG, "foreground promotion refused or slow: " + cause.getClass().getSimpleName());
        }
    }

    private Result finish(BackgroundUploadStore store, String id, String userId, boolean ok, String code, boolean tellPerson) {
        if (ok) {
            Log.i(LOG_TAG, "worker end: success (post created)");
        } else {
            Log.w(LOG_TAG, "worker end: failure, code " + BackgroundUploadPolicy.logSafeCode(code) + (tellPerson ? "" : " (returned to the web queue)"));
        }
        JSONObject result = BackgroundUploadStore.result(id, userId, ok, code);
        store.putResult(result);
        store.deleteJob(id);
        BackgroundUploadPlugin.deliver(result);
        if (tellPerson) notifyDone(ok);
        return Result.success();
    }

    /** Uploads what is left, then creates the post. Returns null when the post is created, else the failure code. */
    private String run(BackgroundUploadStore store, String id, JSONObject job) throws JSONException {
        String origin = job.getString("origin");
        String token = job.getString("token");
        JSONArray files = job.optJSONArray("files");
        if (files == null) files = new JSONArray();
        int total = files.length();
        for (int i = 0; i < files.length(); i++) {
            JSONObject f = files.getJSONObject(i);
            if (f.has("resultUrl")) {
                Log.i(LOG_TAG, "file " + (i + 1) + "/" + total + ": already uploaded, skipped");
                continue;
            }
            if (isStopped()) return "aborted";
            if (!store.jobFileExists(id)) return "cancelled"; // cancel() deleted the job while this run was going
            String code = uploadOne(store, id, f, origin, token);
            Log.i(LOG_TAG, "file " + (i + 1) + "/" + total + ": " + (code == null ? "uploaded" : "failed, code " + BackgroundUploadPolicy.logSafeCode(code)));
            if (code != null) return code;
            // `f` is part of `job`: its resultUrl is kept for a later run. Never recreates a cancelled job's folder.
            if (!store.saveJobIfExists(id, job)) return "cancelled";
        }
        if (!store.jobFileExists(id)) return "cancelled";
        return create(job, origin, token);
    }

    // --- One file ------------------------------------------------------------------------------------------------

    private static boolean isVideoKind(String kind) {
        return "post-video".equals(kind) || "story-video".equals(kind) || "muse-video".equals(kind);
    }

    private String uploadOne(BackgroundUploadStore store, String id, JSONObject f, String origin, String token) throws JSONException {
        File file = store.fileOf(id, f.getString("fileId"));
        if (!file.isFile() || file.length() <= 0) return "file_unreadable";
        long size = file.length();
        String uploadKind = f.getString("uploadKind");
        String mime = f.getString("mime");
        if (isVideoKind(uploadKind) && size >= BackgroundUploadPolicy.MULTIPART_MIN_BYTES) {
            String code = uploadMultipart(f, file, size, uploadKind, mime, origin, token);
            if (!MULTIPART_FALLBACK.equals(code)) return code;
            Log.w(LOG_TAG, "multipart could not start: single PUT instead");
        }
        return uploadSingle(f, file, size, uploadKind, mime, origin, token);
    }

    /** One POST with in-run tries on a dropped connection / 5xx, and quiet waits when a limiter says not yet. */
    private BackgroundUploadHttp.Response requestWithRetries(RequestCall call) {
        BackgroundUploadHttp.Response last = null;
        int waits = 0;
        for (int attempt = 1; attempt <= BackgroundUploadPolicy.REQUEST_ATTEMPTS; attempt++) {
            if (isStopped()) break;
            last = call.run();
            if (last.status == 429 && waits < 3) {
                waits++;
                attempt--; // a limiter's "not yet" is waited out, not counted as a failed try
                if (!sleep(BackgroundUploadPolicy.clampRateWaitMs(last.retryAfterMs))) break;
                continue;
            }
            if (last.status >= 0 && !BackgroundUploadPolicy.isRetryableStatus(last.status)) return last;
            if (attempt < BackgroundUploadPolicy.REQUEST_ATTEMPTS && !sleep(BackgroundUploadPolicy.backoffMs(attempt))) break;
        }
        return last == null ? new BackgroundUploadHttp.Response(-1, null, -1, false) : last;
    }

    private interface RequestCall {
        BackgroundUploadHttp.Response run();
    }

    private boolean sleep(long ms) {
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) {
            if (isStopped()) return false;
            try {
                Thread.sleep(Math.min(500L, Math.max(1L, end - System.currentTimeMillis())));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return true;
    }

    private static JSONObject parseObject(String body) {
        try {
            return new JSONObject(body);
        } catch (JSONException e) {
            return null;
        }
    }

    /** The code a route's non-2xx / failed answer stands for (null = it answered 2xx). */
    private static String routeFailureCode(BackgroundUploadHttp.Response r) {
        if (r.status < 0) return r.timedOut ? "upload_timeout" : "network";
        if (r.status >= 200 && r.status <= 299) return null;
        if (BackgroundUploadPolicy.isRetryableStatus(r.status) && r.status != 429) return "presign_failed";
        return BackgroundUploadPolicy.presignFailureCode(r.status);
    }

    private String uploadSingle(JSONObject f, File file, long size, String uploadKind, String mime, String origin, String token)
        throws JSONException {
        JSONObject item = new JSONObject().put("kind", uploadKind).put("contentType", mime);
        final String body = new JSONObject().put("items", new JSONArray().put(item)).put("protocol", PROTOCOL).toString();
        BackgroundUploadHttp.Response r = requestWithRetries(() -> BackgroundUploadHttp.postJson(
            origin + "/api/uploads/presign", token, body, (int) BackgroundUploadPolicy.MIN_ATTEMPT_TIMEOUT_MS));
        String routeCode = routeFailureCode(r);
        Log.i(LOG_TAG, "presign: status " + r.status + (routeCode == null ? "" : ", code " + BackgroundUploadPolicy.logSafeCode(routeCode)));
        if (routeCode != null) return routeCode;
        JSONObject json = parseObject(r.body);
        if (json == null) return "presign_failed";
        if (!json.isNull("error")) return json.optString("error", "invalid");
        JSONArray items = json.optJSONArray("items");
        JSONObject first = items == null ? null : items.optJSONObject(0);
        if (first == null) return "invalid";
        if (!first.isNull("error")) return first.optString("error", "invalid");
        String uploadUrl = first.optString("uploadUrl", "");
        String publicUrl = first.optString("publicUrl", "");
        String key = first.optString("key", "");
        JSONObject headers = first.optJSONObject("headers");
        if (uploadUrl.isEmpty() || publicUrl.isEmpty() || key.isEmpty() || headers == null) return "invalid";

        int attempts = isVideoKind(uploadKind) ? BackgroundUploadPolicy.PUT_ATTEMPTS_VIDEO : BackgroundUploadPolicy.PUT_ATTEMPTS_DEFAULT;
        int lastStatus = -1;
        boolean lastTimedOut = false;
        for (int attempt = 1; attempt <= attempts; attempt++) {
            if (isStopped()) return "aborted";
            BackgroundUploadHttp.Response put = BackgroundUploadHttp.put(
                uploadUrl, headers, mime, file, 0, size, (int) BackgroundUploadPolicy.attemptTimeoutMs(size));
            lastStatus = put.status;
            lastTimedOut = put.timedOut;
            Log.i(LOG_TAG, "put try " + attempt + "/" + attempts + ": status " + put.status + (put.timedOut ? " (timed out)" : ""));
            if (put.status < 0) {
                if (attempt < attempts && !sleep(BackgroundUploadPolicy.backoffMs(attempt))) return "aborted";
                continue;
            }
            BackgroundUploadPolicy.PutOutcome outcome = BackgroundUploadPolicy.putOutcome(put.status, attempt);
            if (outcome == BackgroundUploadPolicy.PutOutcome.OK) {
                f.put("resultUrl", publicUrl);
                f.put("resultKey", key);
                return null;
            }
            if (outcome == BackgroundUploadPolicy.PutOutcome.FAILED) {
                return BackgroundUploadPolicy.uploadFailureCode(put.status, false);
            }
            if (attempt < attempts && !sleep(BackgroundUploadPolicy.backoffMs(attempt))) return "aborted";
        }
        return BackgroundUploadPolicy.uploadFailureCode(lastStatus, lastTimedOut);
    }

    /** Returns null when stored, MULTIPART_FALLBACK when it could not even be started (the single PUT is tried), else a code. */
    private String uploadMultipart(JSONObject f, File file, long size, String uploadKind, String mime, String origin, String token)
        throws JSONException {
        final List<String[]> startFields = new ArrayList<>();
        startFields.add(new String[] {"kind", uploadKind});
        startFields.add(new String[] {"contentType", mime});
        startFields.add(new String[] {"size", String.valueOf(size)});
        BackgroundUploadHttp.Response r = requestWithRetries(() -> BackgroundUploadHttp.postForm(
            origin + "/api/uploads/multipart/start", token, startFields, 15_000));
        if (r.status < 0 || BackgroundUploadPolicy.isRetryableStatus(r.status) && r.status != 429) return MULTIPART_FALLBACK;
        if (r.status == 404 || r.status == 401 || r.status == 403 || r.status == 429) return BackgroundUploadPolicy.presignFailureCode(r.status);
        JSONObject json = parseObject(r.body);
        if (json == null) return MULTIPART_FALLBACK;
        if (!json.isNull("error")) {
            String error = json.optString("error", "");
            if ("stale_deployment".equals(error) || "unauthorized".equals(error) || "forbidden".equals(error) || "rate_limited".equals(error)) return error;
            return MULTIPART_FALLBACK;
        }
        String key = json.optString("key", "");
        String uploadId = json.optString("uploadId", "");
        long partSize = json.optLong("partSize", 0);
        JSONArray partUrls = json.optJSONArray("partUrls");
        String publicUrl = json.isNull("publicUrl") ? "" : json.optString("publicUrl", "");
        if (key.isEmpty() || uploadId.isEmpty() || partSize <= 0 || partUrls == null || partUrls.length() == 0) return MULTIPART_FALLBACK;
        final int partCount = partUrls.length();
        Log.i(LOG_TAG, "multipart started: " + partCount + " parts");

        final List<String[]> refFields = new ArrayList<>();
        refFields.add(new String[] {"key", key});
        refFields.add(new String[] {"uploadId", uploadId});
        for (int i = 0; i < partUrls.length(); i++) {
            long offset = (long) i * partSize;
            long length = Math.min(partSize, size - offset);
            if (length <= 0) break;
            String code = putPart(partUrls.getString(i), file, offset, length);
            final int totalParts = partUrls.length();
            Log.i(LOG_TAG, "part " + (i + 1) + "/" + totalParts + ": " + (code == null ? "stored" : "failed, code " + BackgroundUploadPolicy.logSafeCode(code)));
            if (code != null) {
                abortMultipart(origin, token, refFields);
                return code;
            }
        }
        final List<String[]> doneFields = new ArrayList<>(refFields);
        doneFields.add(new String[] {"partCount", String.valueOf(partUrls.length())});
        BackgroundUploadHttp.Response done = requestWithRetries(() -> BackgroundUploadHttp.postForm(
            origin + "/api/uploads/multipart/complete", token, doneFields, 60_000));
        String doneCode = routeFailureCode(done);
        Log.i(LOG_TAG, "multipart complete: status " + done.status);
        JSONObject doneJson = doneCode == null ? parseObject(done.body) : null;
        if (doneCode != null || doneJson == null || !doneJson.isNull("error")) {
            abortMultipart(origin, token, refFields);
            if (doneCode != null) return doneCode;
            String error = doneJson == null ? "" : doneJson.optString("error", "");
            if ("stale_deployment".equals(error) || "unauthorized".equals(error) || "forbidden".equals(error) || "rate_limited".equals(error)) return error;
            return "upload_failed";
        }
        f.put("resultUrl", publicUrl);
        f.put("resultKey", key);
        return null;
    }

    private String putPart(String url, File file, long offset, long length) {
        int lastStatus = -1;
        boolean lastTimedOut = false;
        for (int attempt = 1; attempt <= BackgroundUploadPolicy.PART_ATTEMPTS; attempt++) {
            if (isStopped()) return "aborted";
            BackgroundUploadHttp.Response put = BackgroundUploadHttp.put(
                url, null, null, file, offset, length, (int) BackgroundUploadPolicy.partTimeoutMs(length));
            lastStatus = put.status;
            lastTimedOut = put.timedOut;
            if (put.status >= 200 && put.status <= 299) return null;
            if (put.status >= 0 && !BackgroundUploadPolicy.isRetryableStatus(put.status)) {
                return BackgroundUploadPolicy.uploadFailureCode(put.status, false);
            }
            if (attempt < BackgroundUploadPolicy.PART_ATTEMPTS && !sleep(BackgroundUploadPolicy.backoffMs(attempt))) return "aborted";
        }
        return BackgroundUploadPolicy.uploadFailureCode(lastStatus, lastTimedOut);
    }

    private void abortMultipart(String origin, String token, List<String[]> refFields) {
        // Best effort: an upload left open is aborted by the bucket's lifecycle rule after a day.
        BackgroundUploadHttp.postForm(origin + "/api/uploads/multipart/abort", token, refFields, 15_000);
    }

    // --- The create call -------------------------------------------------------------------------------------------

    private static String createPath(String kind) {
        switch (kind) {
            case "story": return "/api/stories";
            case "muse": return "/api/muse";
            case "collab": return "/api/collab";
            case "post": return "/api/posts";
            default: return null;
        }
    }

    /** The FormData the web's buildOutboxFormData would send: stored fields, the uploads' URLs under their own names, the key. */
    static List<String[]> buildCreateFields(JSONObject job) throws JSONException {
        JSONArray files = job.optJSONArray("files");
        if (files == null) files = new JSONArray();
        JSONArray tail = job.optJSONArray("arrayTail");
        List<String> overridden = new ArrayList<>();
        overridden.add("clientRequestId");
        List<String[]> set = new ArrayList<>();
        JSONArray array = new JSONArray();
        String arrayField = null;
        for (int i = 0; i < files.length(); i++) {
            JSONObject f = files.getJSONObject(i);
            String field = f.optString("field", "");
            String url = f.optString("resultUrl", "");
            if (field.isEmpty() || url.isEmpty()) continue;
            if (f.optBoolean("asArray", false)) {
                array.put(url);
                arrayField = field;
            } else {
                set.add(new String[] {field, url});
                overridden.add(field);
            }
        }
        if (arrayField != null || (tail != null && tail.length() > 0)) {
            if (arrayField == null) arrayField = "mediaUrls";
            if (tail != null) {
                for (int i = 0; i < tail.length(); i++) array.put(tail.getString(i));
            }
            set.add(new String[] {arrayField, array.toString()});
            overridden.add(arrayField);
        }
        List<String[]> out = new ArrayList<>();
        JSONArray fields = job.optJSONArray("fields");
        if (fields != null) {
            for (int i = 0; i < fields.length(); i++) {
                JSONArray pair = fields.getJSONArray(i);
                String name = pair.getString(0);
                if (!overridden.contains(name)) out.add(new String[] {name, pair.getString(1)});
            }
        }
        out.addAll(set);
        out.add(new String[] {"clientRequestId", job.getString("clientRequestId")});
        return out;
    }

    private String create(JSONObject job, String origin, String token) throws JSONException {
        String path = createPath(job.getString("kind"));
        if (path == null) return "invalid";
        final List<String[]> fields = buildCreateFields(job);
        final String url = origin + path;
        for (int attempt = 1; attempt <= BackgroundUploadPolicy.REQUEST_ATTEMPTS + 2; attempt++) {
            if (isStopped()) return "aborted";
            BackgroundUploadHttp.Response r = BackgroundUploadHttp.postForm(url, token, fields, 30_000);
            if (r.status < 0) {
                Log.i(LOG_TAG, "create try " + attempt + ": no answer" + (r.timedOut ? " (timed out)" : ""));
                if (attempt >= BackgroundUploadPolicy.REQUEST_ATTEMPTS) return r.timedOut ? "timeout" : "network";
                if (!sleep(BackgroundUploadPolicy.backoffMs(attempt))) return "aborted";
                continue;
            }
            JSONObject json = parseObject(r.body);
            boolean hasError = json != null && json.has("error");
            String error = json == null || json.isNull("error") ? null : json.optString("error", "other");
            long retryAfter = json != null && json.has("retryAfterMs") ? json.optLong("retryAfterMs", -1) : r.retryAfterMs;
            BackgroundUploadPolicy.Classified c = BackgroundUploadPolicy.classifyPosting(r.status, json != null, hasError, error, retryAfter);
            Log.i(LOG_TAG, "create try " + attempt + ": status " + r.status + ", " + c.verdict
                + (c.code == null ? "" : ", code " + BackgroundUploadPolicy.logSafeCode(c.code)));
            switch (c.verdict) {
                case OK:
                    return null;
                case STOP:
                    return c.code;
                case WAIT:
                    if (!sleep(c.waitMs)) return "aborted";
                    break;
                case RETRY:
                default:
                    if (attempt >= BackgroundUploadPolicy.REQUEST_ATTEMPTS) return c.code;
                    if (!sleep(BackgroundUploadPolicy.backoffMs(attempt))) return "aborted";
                    break;
            }
        }
        return "rate_limited";
    }
}
