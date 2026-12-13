package com.yukon3t.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.UUID;

/**
 * The three kinds of request the background uploader makes, on plain HttpURLConnection (no dependency): a JSON POST
 * (presign), a multipart/form-data POST (multipart start/complete/abort and the create routes, the same FormData the
 * web sends) and a streamed PUT of a file or a byte range of it to a presigned storage URL. Never throws: a failed
 * connection is a Response with status -1. The bearer token is only ever put in the Authorization header and is never
 * logged (nothing here logs a header or a body).
 */
final class BackgroundUploadHttp {
    private BackgroundUploadHttp() {}

    static final class Response {
        final int status;
        final String body;
        final long retryAfterMs;
        final boolean timedOut;

        Response(int status, String body, long retryAfterMs, boolean timedOut) {
            this.status = status;
            this.body = body == null ? "" : body;
            this.retryAfterMs = retryAfterMs;
            this.timedOut = timedOut;
        }
    }

    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int MAX_BODY_BYTES = 256 * 1024;

    static Response postJson(String url, String token, String json, int readTimeoutMs) {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        return send("POST", url, token, "application/json", body, readTimeoutMs);
    }

    /** `fields` are {name, value} pairs, sent as multipart/form-data like a browser's FormData. */
    static Response postForm(String url, String token, List<String[]> fields, int readTimeoutMs) {
        String boundary = "----yk" + UUID.randomUUID().toString().replace("-", "");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try {
            for (String[] f : fields) {
                String name = f[0].replace("\"", "%22").replace("\r", "").replace("\n", "");
                out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                out.write(f[1].getBytes(StandardCharsets.UTF_8));
                out.write("\r\n".getBytes(StandardCharsets.UTF_8));
            }
            out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            return new Response(-1, null, -1, false);
        }
        return send("POST", url, token, "multipart/form-data; boundary=" + boundary, out.toByteArray(), readTimeoutMs);
    }

    private static Response send(String method, String url, String token, String contentType, byte[] body, int readTimeoutMs) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(readTimeoutMs);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(body.length);
            conn.setRequestProperty("Content-Type", contentType);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Authorization", "Bearer " + token);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body);
            }
            return read(conn);
        } catch (SocketTimeoutException e) {
            return new Response(-1, null, -1, true);
        } catch (java.net.HttpRetryException e) {
            // A fixed-length streamed body cannot be re-sent after a 401/407: the status is the answer, not a network error.
            return new Response(e.responseCode(), "", -1, false);
        } catch (IOException e) {
            return new Response(-1, null, -1, false);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /**
     * PUTs bytes [offset, offset + length) of `file` to a presigned URL with exactly the headers the server signed
     * (write-once uploads send If-None-Match: *), plus Content-Type when `mime` is given.
     */
    static Response put(String url, JSONObject headers, String mime, File file, long offset, long length, int readTimeoutMs) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("PUT");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(readTimeoutMs);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(length);
            if (headers != null) {
                Iterator<String> names = headers.keys();
                while (names.hasNext()) {
                    String name = names.next();
                    conn.setRequestProperty(name, headers.optString(name, ""));
                }
            }
            if (mime != null && !mime.isEmpty()) conn.setRequestProperty("Content-Type", mime);
            try (InputStream in = new FileInputStream(file); OutputStream os = conn.getOutputStream()) {
                long skipped = 0;
                while (skipped < offset) {
                    long s = in.skip(offset - skipped);
                    if (s <= 0) throw new IOException("short file");
                    skipped += s;
                }
                byte[] buf = new byte[64 * 1024];
                long left = length;
                while (left > 0) {
                    int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                    if (n < 0) throw new IOException("file ended early");
                    os.write(buf, 0, n);
                    left -= n;
                }
            }
            return read(conn);
        } catch (SocketTimeoutException e) {
            return new Response(-1, null, -1, true);
        } catch (java.net.HttpRetryException e) {
            // A fixed-length streamed body cannot be re-sent after a 401/407: the status is the answer, not a network error.
            return new Response(e.responseCode(), "", -1, false);
        } catch (IOException e) {
            return new Response(-1, null, -1, false);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static Response read(HttpURLConnection conn) throws IOException {
        int status = conn.getResponseCode();
        long retryAfterMs = -1;
        String retryAfter = conn.getHeaderField("Retry-After");
        if (retryAfter != null) {
            try {
                long seconds = Long.parseLong(retryAfter.trim());
                if (seconds > 0) retryAfterMs = seconds * 1000L;
            } catch (NumberFormatException e) {
                // Our own routes send seconds only; anything else is ignored.
            }
        }
        InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
        String body = "";
        if (in != null) {
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0 && out.size() < MAX_BODY_BYTES) out.write(buf, 0, n);
                body = new String(out.toByteArray(), StandardCharsets.UTF_8);
            } finally {
                in.close();
            }
        }
        return new Response(status, body, retryAfterMs, false);
    }
}
