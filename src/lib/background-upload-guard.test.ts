import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Source guards for the native background uploader: the routes that accept a bearer all go through the ONE shared helper,
// the mint route cannot be reached with a bearer, nothing logs the token, and the native side is registered and declared.

const read = (path: string) => readFileSync(path, "utf8");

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
    for (const f of ["BackgroundUploadWorker", "BackgroundUploadHttp", "BackgroundUploadPlugin", "BackgroundUploadStore"]) {
      expect(read(`android/app/src/main/java/com/yukon3t/app/${f}.java`), f).not.toMatch(/Log\.[a-z]\(/);
    }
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
