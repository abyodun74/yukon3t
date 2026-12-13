package com.yukon3t.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Where the background uploader keeps what must outlive the process: the queued jobs and their file copies, in the app's
 * private storage (filesDir/outbox/<id>/: job.json plus <fileId>.bin per file, never readable by other apps and never
 * shared through the FileProvider), and the finished results in SharedPreferences until the web layer drains them.
 * A job's files are deleted the moment it finishes (sent, refused, cancelled, expired or dropped for age); the web
 * outbox keeps its own copy of the bytes until the result is reconciled, so nothing is lost by that.
 *
 * Job JSON:  { id, userId, clientRequestId, kind, token, tokenExpiresAt, origin, createdAt,
 *              fields: [[name, value], ...], arrayTail: [url, ...],
 *              files: [{ fileId, uploadKind, name, mime, size, field, asArray, resultUrl?, resultKey? }] }
 * Result:    { id, userId, ok, code?, cancelled?, expired?, at }
 */
final class BackgroundUploadStore {
    private static final String PREFS = "yk_bg_upload";
    private static final String RESULTS = "results";
    private static final long ORPHAN_AGE_MS = 24L * 60L * 60L * 1000L;
    private static final Object RESULT_LOCK = new Object();

    private final Context context;

    BackgroundUploadStore(Context context) {
        this.context = context.getApplicationContext();
    }

    /** Ids and file ids become path segments: a letter or digit first, then letters, digits, dot, dash, underscore; never "..". */
    static boolean validName(String s) {
        return s != null && s.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,79}");
    }

    File root() {
        return new File(context.getFilesDir(), "outbox");
    }

    File dir(String id) {
        return new File(root(), id);
    }

    File fileOf(String id, String fileId) {
        return new File(dir(id), fileId + ".bin");
    }

    boolean ensureDir(String id) {
        File d = dir(id);
        return d.isDirectory() || d.mkdirs();
    }

    JSONObject loadJob(String id) {
        if (!validName(id)) return null;
        File f = new File(dir(id), "job.json");
        if (!f.isFile()) return null;
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            return null;
        }
    }

    /** Writes job.json through a temp file and a rename, so a kill in the middle never leaves half a job. */
    boolean saveJob(String id, JSONObject job) {
        if (!validName(id) || !ensureDir(id)) return false;
        File tmp = new File(dir(id), "job.json.tmp");
        File dst = new File(dir(id), "job.json");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(job.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (IOException e) {
            return false;
        }
        // rename replaces an existing job.json atomically on Android's filesystem: no delete first, so a kill between the
        // two never leaves the job missing.
        return tmp.renameTo(dst);
    }

    boolean jobFileExists(String id) {
        return validName(id) && new File(dir(id), "job.json").isFile();
    }

    /** Like saveJob but only while the job still exists (a cancel deletes the folder and must not be undone by a running worker). */
    boolean saveJobIfExists(String id, JSONObject job) {
        if (!jobFileExists(id)) return false;
        File tmp = new File(dir(id), "job.json.tmp");
        File dst = new File(dir(id), "job.json");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(job.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (IOException e) {
            return false;
        }
        if (!jobFileExists(id)) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            return false;
        }
        return tmp.renameTo(dst);
    }

    List<String> jobIds() {
        List<String> ids = new ArrayList<>();
        File[] dirs = root().listFiles();
        if (dirs == null) return ids;
        for (File d : dirs) {
            if (d.isDirectory() && validName(d.getName()) && new File(d, "job.json").isFile()) ids.add(d.getName());
        }
        return ids;
    }

    void deleteJob(String id) {
        if (!validName(id)) return;
        deleteRecursively(dir(id));
    }

    /** Folders that never became a job (a stage that was never enqueued) and are a day old. */
    void sweepOrphans() {
        File[] dirs = root().listFiles();
        if (dirs == null) return;
        long now = System.currentTimeMillis();
        for (File d : dirs) {
            if (d.isDirectory() && !new File(d, "job.json").isFile() && now - d.lastModified() > ORPHAN_AGE_MS) {
                deleteRecursively(d);
            }
        }
    }

    private static void deleteRecursively(File f) {
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) deleteRecursively(c);
        }
        // Nothing to do if it is already gone.
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    // --- Results ---------------------------------------------------------------------------------------------------

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private JSONObject readResults() {
        try {
            return new JSONObject(prefs().getString(RESULTS, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    void putResult(JSONObject result) {
        synchronized (RESULT_LOCK) {
            JSONObject all = readResults();
            try {
                all.put(result.getString("id"), result);
            } catch (JSONException e) {
                return;
            }
            prefs().edit().putString(RESULTS, all.toString()).commit();
        }
    }

    /**
     * The finished results of this user (all when userId is null; results with no user, from an unreadable job, go to
     * whoever asks). They are KEPT until the web layer acknowledges them with ack(): a result the page never applied
     * (killed mid-reconcile) is simply returned again.
     */
    JSONArray drain(String userId) {
        JSONArray out = new JSONArray();
        synchronized (RESULT_LOCK) {
            JSONObject all = readResults();
            java.util.Iterator<String> keys = all.keys();
            while (keys.hasNext()) {
                JSONObject r = all.optJSONObject(keys.next());
                if (r == null) continue;
                String owner = r.optString("userId", "");
                if (userId == null || owner.isEmpty() || userId.equals(owner)) out.put(r);
            }
        }
        return out;
    }

    /** Forgets results the web layer has applied. */
    void ack(JSONArray ids) {
        synchronized (RESULT_LOCK) {
            JSONObject all = readResults();
            for (int i = 0; i < ids.length(); i++) all.remove(ids.optString(i, ""));
            prefs().edit().putString(RESULTS, all.toString()).commit();
        }
    }

    // --- Reserved-token store (the web keeps reserved tokens here, never in JS storage) ---------------------------

    String getTokenStore() {
        return prefs().getString("tokens", null);
    }

    void setTokenStore(String value) {
        if (value == null) prefs().edit().remove("tokens").commit();
        else prefs().edit().putString("tokens", value).commit();
    }

    /** Forgets the results of one user (sign-out). */
    void dropResultsOf(String userId) {
        synchronized (RESULT_LOCK) {
            JSONObject all = readResults();
            JSONObject keep = new JSONObject();
            java.util.Iterator<String> keys = all.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                JSONObject r = all.optJSONObject(key);
                if (r != null && !userId.equals(r.optString("userId", ""))) {
                    try {
                        keep.put(key, r);
                    } catch (JSONException e) {
                        // dropped
                    }
                }
            }
            prefs().edit().putString(RESULTS, keep.toString()).commit();
        }
    }

    static JSONObject result(String id, String userId, boolean ok, String code) {
        JSONObject r = new JSONObject();
        try {
            r.put("id", id);
            r.put("userId", userId == null ? "" : userId);
            r.put("ok", ok);
            if (code != null) r.put("code", code);
            r.put("at", System.currentTimeMillis());
        } catch (JSONException e) {
            // Keys and values here are plain; cannot happen.
        }
        return r;
    }
}
