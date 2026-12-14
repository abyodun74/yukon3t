import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Source guards for the native background uploader: the routes that accept a bearer all go through the ONE shared helper,
// the mint route cannot be reached with a bearer, nothing logs the token, and the native side is registered and declared.

const read = (path: string) => readFileSync(path, "utf8");

const ANDROID_APP_DIR = "android/app/src/main/java/com/yukon3t/app";

// --- Strict allow-list for logcat lines in the native background uploader ---------------------------------------
// The uploader handles bearer tokens, URLs, file paths and ids, so a log line may only carry fixed words (string
// literals), counts / HTTP statuses / booleans, exception CLASS names (x.getClass().getSimpleName()) and result codes
// passed through BackgroundUploadPolicy.logSafeCode(...). Every call must be Log.i / Log.w with the LOG_TAG constant
// and exactly two arguments (a throwable argument would print a stack trace, which can contain URLs).

/** Blank out comments (keeping newlines so line numbers survive); string and char literals are left in place. */
function stripJavaComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) out += src[i++] === "\n" ? "\n" : "";
      i += 2;
    } else if (c === '"' || c === "'") {
      out += c;
      i++;
      while (i < src.length && src[i] !== c && src[i] !== "\n") {
        if (src[i] === "\\") out += src[i++];
        out += src[i++];
      }
      if (i < src.length) out += src[i++];
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** From the index just after an opening parenthesis, the index of its matching closing one (literal-aware). */
function matchParen(src: string, start: number): number {
  let depth = 1;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'") {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === "\\" ? 2 : 1;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

/** Split an argument list on its top-level commas. */
function splitArgs(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < args.length && args[j] !== c) j += args[j] === "\\" ? 2 : 1;
      cur += args.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      parts.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const LOG_TAG_ARG = /^(?:BackgroundUploadWorker\s*\.\s*)?LOG_TAG$/;
const SECRET_IDENTIFIER = /token|bearer|authori[sz]ation|url|uri|path|file_?name|user_?id|job_?id|client_?request_?id|key|body|secret|password|cookie|header/i;
const FREE_TEXT_IDENTIFIER = /(code|message|msg|reason|error|text|name|response|result|json|data|string|str)$/i;
const FORBIDDEN_CALL = /\.\s*(toString|getMessage|getLocalizedMessage|getCause|getStackTrace|printStackTrace|getName|getCanonicalName|getTypeName)\s*\(|\bString\s*\.\s*(valueOf|format|join)\b|\bArrays\s*\./;

/** Every offending log line of one Java source, as "File.java:line: reason: call". Empty when the file is clean. */
function nativeLogViolations(source: string, file: string): string[] {
  const src = stripJavaComments(source);
  const lineOf = (index: number) => src.slice(0, index).split("\n").length;
  const out: string[] = [];
  const report = (index: number, reason: string, text: string) => out.push(`${file}:${lineOf(index)}: ${reason}: ${text.replace(/\s+/g, " ").trim()}`);

  const throwables = new Set<string>();
  for (const m of src.matchAll(/\bcatch\s*\(\s*(?:final\s+)?[\w.|\s]+?\s+(\w+)\s*\)/g)) throwables.add(m[1]);
  for (const m of src.matchAll(/\b(?:Throwable|\w*Exception|\w*Error)\s+(\w+)\s*[=;),]/g)) throwables.add(m[1]);
  const safeAliases = new Set<string>();
  for (const m of src.matchAll(/\bString\s+(\w+)\s*=\s*BackgroundUploadPolicy\s*\.\s*logSafeCode\s*\(/g)) safeAliases.add(m[1]);

  for (const m of src.matchAll(/\bimport\s+static\s+android\.util\.Log\b/g)) report(m.index, "static import of Log hides calls from this guard", m[0]);
  for (const m of src.matchAll(/\bSystem\s*\.\s*(?:out|err)\b|\.\s*printStackTrace\s*\(/g)) report(m.index, "stdout/stderr or stack trace output", m[0]);

  for (const m of src.matchAll(/\bLog\s*\.\s*([A-Za-z_]\w*)\s*\(/g)) {
    const open = m.index + m[0].length;
    const close = matchParen(src, open);
    const call = src.slice(m.index, close + 1);
    if (close < 0) {
      report(m.index, "unparseable Log call", call);
      continue;
    }
    if (m[1] !== "i" && m[1] !== "w") report(m.index, `Log.${m[1]} is not allowed (only Log.i / Log.w)`, call);
    const args = splitArgs(src.slice(open, close));
    if (args.length !== 2) {
      report(m.index, `expected exactly (LOG_TAG, message), got ${args.length} argument(s) (a throwable argument prints a stack trace)`, call);
    }
    if (!LOG_TAG_ARG.test(args[0] ?? "")) report(m.index, "tag must be the LOG_TAG constant", call);
    for (const arg of args.slice(1)) {
      let msg = arg.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)*'/g, "''");
      const identifiers = msg.replace(/""|''/g, " ").match(/[A-Za-z_$][\w$]*/g) ?? [];
      const secret = identifiers.filter((id) => SECRET_IDENTIFIER.test(id));
      if (secret.length) report(m.index, `references ${[...new Set(secret)].join(", ")}`, call);
      if (FORBIDDEN_CALL.test(msg)) report(m.index, "stringifies a value (toString / getMessage / getName / String.valueOf ...)", call);
      // Replace the allowed forms, then whatever is left must be counts, statuses, booleans or enums.
      for (;;) {
        const safe = /\bBackgroundUploadPolicy\s*\.\s*logSafeCode\s*\(/.exec(msg);
        if (!safe) break;
        const end = matchParen(msg, safe.index + safe[0].length);
        msg = msg.slice(0, safe.index) + "0" + (end < 0 ? "" : msg.slice(end + 1));
      }
      msg = msg.replace(/\b[\w$]+(?:\s*\.\s*[\w$]+)*\s*\.\s*getClass\s*\(\s*\)\s*\.\s*getSimpleName\s*\(\s*\)/g, "0");
      if (/\bgetClass\s*\(/.test(msg)) report(m.index, "getClass() is only allowed as getClass().getSimpleName()", call);
      msg = msg.replace(/[\w$.]+\s*[!=]=\s*null\b|\bnull\s*[!=]=\s*[\w$.]+/g, "true");
      for (const chain of msg.replace(/""|''/g, " ").match(/[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*/g) ?? []) {
        const parts = chain.split(/\s*\.\s*/);
        if (throwables.has(parts[0])) report(m.index, `prints throwable ${parts[0]} (only ${parts[0]}.getClass().getSimpleName() is allowed)`, call);
        const freeText = parts.filter((p) => FREE_TEXT_IDENTIFIER.test(p) && !safeAliases.has(p));
        if (freeText.length) report(m.index, `free-text value ${chain} must go through BackgroundUploadPolicy.logSafeCode(...)`, call);
      }
    }
  }
  return out;
}

describe("bearer-capable routes use the one shared helper", () => {
  it("the create / multipart routes pass through handleCreateRoute, which authorizes via authorizeUploadRoute", () => {
    const handler = read("src/lib/create-route-handler.ts");
    expect(handler).toContain("authorizeUploadRoute(request, tag)");
    expect(handler).toContain("runWithBackgroundBearer");
    expect(handler).not.toContain("isSameOriginUploadRequest");
    for (const route of ["stories", "muse", "collab", "uploads/multipart/start", "uploads/multipart/complete", "uploads/multipart/abort", "uploads/native-video"]) {
      expect(read(`src/app/api/${route}/route.ts`), route).toContain("handleCreateRoute");
    }
  });

  it("presign and posts call the helper directly, with their own tag, and no longer the bare same-origin guard", () => {
    expect(read("src/app/api/uploads/presign/route.ts")).toContain('authorizeUploadRoute(request, "uploads/presign")');
    expect(read("src/app/api/posts/route.ts")).toContain('authorizeUploadRoute(request, "api/posts")');
    for (const f of ["src/app/api/uploads/presign/route.ts", "src/app/api/posts/route.ts"]) expect(read(f)).not.toContain("isSameOriginUploadRequest");
  });

  it("only the shared helper reads the Authorization header or the bearer claims", () => {
    expect(read("src/lib/background-bearer.ts")).toContain('headers.get("authorization")');
    for (const f of ["src/lib/auth-guards.ts", "src/lib/device-id.ts"]) expect(read(f)).toContain("getBackgroundBearer");
  });

  it("the mint route refuses a bearer, needs a verified member, the same-origin guard and a recognised device", () => {
    const route = read("src/app/api/uploads/background-token/route.ts");
    expect(route).toContain("bearerTokenFrom(request.headers) !== null");
    expect(route).toContain("isSameOriginUploadRequest");
    expect(route).toContain("requireVerifiedUser");
    expect(route).toContain("evaluateDevice");
    expect(route).toContain('"unrecognized"');
    expect(route).toContain("checkRateLimit(\"backgroundTokenMint\"");
  });

  it("the token never reaches a log call", () => {
    for (const f of ["src/lib/background-bearer.ts", "src/lib/background-upload-token.ts", "src/app/api/uploads/background-token/route.ts", "src/lib/background-token-client.ts"]) {
      const lines = read(f).split("\n").filter((l) => /console\.|captureError|recordBreadcrumb/.test(l));
      for (const line of lines) expect(line.replace(/"\[[^\]]*\]/, '"'), f).not.toMatch(/token|authorization|bearer/i);
    }
  });

  it("the native uploader's logcat lines pass the strict allow-list (tag, Log.i / Log.w, no secrets, no stack traces)", () => {
    expect(read(`${ANDROID_APP_DIR}/BackgroundUploadWorker.java`)).toMatch(/static final String LOG_TAG = "YkBgUpload";/);
    const files = readdirSync(ANDROID_APP_DIR).filter((f) => /^BackgroundUpload\w*\.java$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(5);
    const offending = files.flatMap((f) => nativeLogViolations(read(`${ANDROID_APP_DIR}/${f}`), f));
    expect(offending, `native log lines that break the allow-list:\n${offending.join("\n")}`).toEqual([]);
  });

  it("the native log guard's own rule still catches what it must (self-test on synthetic Java)", () => {
    const java = (body: string) => `class X {\n  void f() {\n    try { run(); } catch (IOException e) {\n${body}\n    }\n  }\n}\n`;
    const good = [
      'Log.i(LOG_TAG, "worker start");',
      'android.util.Log.i(BackgroundUploadWorker.LOG_TAG, "job accepted (" + (files == null ? 0 : files.length()) + " files)");',
      'Log.w(LOG_TAG, "put try " + attempt + "/" + attempts + ": status " + put.status + (put.timedOut ? " (timed out)" : ""));',
      'Log.w(LOG_TAG, "run threw " + e.getClass().getSimpleName());',
      'Log.i(LOG_TAG, "file: " + (code == null ? "uploaded" : "failed, code " + BackgroundUploadPolicy.logSafeCode(code)));',
      'Log.i(LOG_TAG, "token url path key are fine inside a literal");',
      '// Log.e("x", "a comment is not a call " + token);',
    ];
    for (const line of good) expect(nativeLogViolations(java(line), "Good.java"), line).toEqual([]);
    const bad = [
      'Log.d(LOG_TAG, "debug");',
      'Log.e(LOG_TAG, "boom");',
      'Log.v(LOG_TAG, "verbose");',
      'Log.wtf(LOG_TAG, "what");',
      'Log.i("YkBgUpload", "literal tag");',
      'Log.i(OTHER_TAG, "wrong tag");',
      'Log.w(LOG_TAG, "failed", e);',
      'Log.w(LOG_TAG, e);',
      'Log.w(LOG_TAG, "failed " + e);',
      'Log.w(LOG_TAG, "failed " + e.getMessage());',
      'Log.w(LOG_TAG, "failed " + e.toString());',
      'Log.w(LOG_TAG, "class " + e.getClass());',
      'Log.w(LOG_TAG, "class " + e.getClass().getName());',
      'Log.i(LOG_TAG, "token " + token);',
      'Log.i(LOG_TAG, "auth " + bearerToken.length());',
      'Log.i(LOG_TAG, "hdr " + authorization);',
      'Log.i(LOG_TAG, "to " + uploadUrl);',
      'Log.i(LOG_TAG, "to " + uri);',
      'Log.i(LOG_TAG, "from " + file.getPath());',
      'Log.i(LOG_TAG, "name " + fileName);',
      'Log.i(LOG_TAG, "user " + userId);',
      'Log.i(LOG_TAG, "job " + job.getString("jobId"));',
      'Log.i(LOG_TAG, "req " + clientRequestId);',
      'Log.i(LOG_TAG, "key " + objectKey);',
      'Log.i(LOG_TAG, "sent " + body);',
      'Log.i(LOG_TAG, "code " + code);',
      'Log.i(LOG_TAG, "code " + c.code);',
      'Log.i(LOG_TAG, "msg " + message);',
      'Log.i(LOG_TAG, "x " + String.valueOf(n));',
      'Log.i(LOG_TAG, "code " + BackgroundUploadPolicy.logSafeCode(token));',
      'Log.i(LOG_TAG,\n        "multi " + token);',
      'e.printStackTrace();',
      'System.out.println("x");',
    ];
    for (const line of bad) expect(nativeLogViolations(java(line), "Bad.java").length, line).toBeGreaterThan(0);
    // The failure message names the file and line of the offending call.
    expect(nativeLogViolations(java('Log.d(LOG_TAG, "debug");'), "Bad.java")[0]).toMatch(/^Bad\.java:4: /);
  });

  it("sign-out, deactivation and suspension / ban revoke the user's background tokens (and set sessionInvalidatedAt where the account changes state)", () => {
    expect(read("src/app/actions/auth.ts")).toContain("revokeBackgroundTokens");
    const profile = read("src/app/actions/profile.ts");
    expect(profile).toMatch(/status: "DEACTIVATED", deactivatedAt: new Date\(\), sessionInvalidatedAt: new Date\(\)/);
    expect(profile).toContain("revokeBackgroundTokens(user.id)");
    const reports = read("src/app/actions/reports.ts");
    expect(reports).toContain("sessionInvalidatedAt: new Date()");
    expect(reports).toContain("revokeBackgroundTokens(touchedUserId)");
  });

  it("reserved tokens are small and short, live only in the native store, and the client never writes them to web storage", () => {
    const token = read("src/lib/background-upload-token.ts");
    expect(token).toContain("BG_RESERVED_MAX_IDS = 8");
    expect(token).toContain("BG_RESERVED_MAX_AGE_SECONDS = 12 * 60 * 60");
    const client = read("src/lib/background-token-client.ts");
    expect(client.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    expect(read("src/app/api/uploads/background-token/route.ts")).toContain("BG_RESERVED_MAX_IDS");
  });

  it("the Android plugin only accepts the app's own origin, content:// copies from other apps, and acknowledges results", () => {
    const plugin = read("android/app/src/main/java/com/yukon3t/app/BackgroundUploadPlugin.java");
    expect(plugin).toContain("BackgroundUploadPolicy.originAllowed(origin)");
    expect(plugin).toContain('"content".equals(parsed.getScheme())');
    expect(plugin).not.toMatch(/optString\("path"|new File\(path\)|copyIn\([^)]*path/);
    expect(plugin).toContain("super.handleOnDestroy()");
    expect(plugin).toContain("public void ack(PluginCall call)");
    expect(read("android/app/src/main/java/com/yukon3t/app/BackgroundUploadHttp.java")).toContain("HttpRetryException");
    expect(read("ios/App/App/BackgroundUploadPlugin.swift")).toContain("BackgroundUploader.originAllowed(origin)");
  });
});

describe("native Android wiring", () => {
  const manifest = read("android/app/src/main/AndroidManifest.xml");

  it("registers the plugin and declares the dataSync foreground service type and permission", () => {
    expect(read("android/app/src/main/java/com/yukon3t/app/MainActivity.java")).toContain("registerPlugin(BackgroundUploadPlugin.class)");
    expect(manifest).toContain("android.permission.FOREGROUND_SERVICE_DATA_SYNC");
    expect(manifest).toMatch(/SystemForegroundService"[\s\S]{0,120}foregroundServiceType="dataSync"/);
    expect(read("android/app/build.gradle")).toContain("androidx.work:work-runtime");
  });

  it("the worker keeps the web contract: write-once protocol, 32 MB multipart threshold, Bearer header, stored clientRequestId", () => {
    const worker = read("android/app/src/main/java/com/yukon3t/app/BackgroundUploadWorker.java");
    expect(worker).toContain('"write-once-1"');
    expect(read("src/lib/write-once-upload.ts")).toContain('"write-once-1"');
    expect(read("android/app/src/main/java/com/yukon3t/app/BackgroundUploadPolicy.java")).toContain("32L * 1024L * 1024L");
    expect(read("src/lib/upload-client.ts")).toContain("MULTIPART_MIN_BYTES = 32 * 1024 * 1024");
    expect(worker).toContain('job.getString("clientRequestId")');
    expect(read("android/app/src/main/java/com/yukon3t/app/BackgroundUploadHttp.java")).toContain('"Bearer "');
    for (const path of ["/api/stories", "/api/muse", "/api/collab", "/api/posts", "/api/uploads/presign", "/api/uploads/multipart/start", "/api/uploads/multipart/complete", "/api/uploads/multipart/abort"]) {
      expect(worker, path).toContain(path);
    }
  });

  it("every locale of the Android notification strings exists", () => {
    for (const dir of ["values", "values-ar", "values-de", "values-es", "values-fr", "values-hi", "values-it", "values-pt", "values-sw"]) {
      const xml = read(`android/app/src/main/res/${dir}/strings.xml`);
      for (const name of ["upload_channel_name", "upload_channel_description", "upload_notification_title", "upload_notification_text", "upload_done_title", "upload_done_text", "upload_failed_title", "upload_failed_text"]) {
        expect(xml, `${dir} ${name}`).toContain(`name="${name}"`);
      }
    }
  });

  it("the web reconciler treats the same native codes as 'back to the web' as the Java policy", () => {
    const policy = read("android/app/src/main/java/com/yukon3t/app/BackgroundUploadPolicy.java");
    const web = read("src/lib/post-outbox.ts");
    for (const code of ["unauthorized", "forbidden", "stale_deployment", "token_expired", "cancelled"]) {
      expect(policy, code).toContain(`"${code}"`);
      expect(web, code).toContain(`"${code}"`);
    }
  });
});

describe("native iOS wiring (unverified here: written blind, checked by a Mac build)", () => {
  it("the Swift plugin and its Objective-C registration exist, and the sync script lists the class", () => {
    expect(read("ios/App/App/BackgroundUploadPlugin.swift")).toContain("BackgroundUploadPlugin");
    expect(read("ios/App/App/BackgroundUploadPlugin.m")).toContain('CAP_PLUGIN(BackgroundUploadPlugin, "BackgroundUpload"');
    expect(read("scripts/fix-ios-package-class-list.mjs")).toContain("BackgroundUploadPlugin");
  });
});
