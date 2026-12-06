import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// "Take a photo" in the Android app (every <input type="file" capture>: chat, post, Story, avatar, Circle cover, ads,
// announcements) only opens the camera when BOTH of these hold; otherwise Capacitor's BridgeWebChromeClient silently
// opens the file/gallery picker instead, with no error anywhere a person can see:
//  1. the input's accept list contains the literal "image/*" (or "video/*") - Capacitor's exact-string check;
//  2. Capacitor can get a FileProvider URI for the photo file it creates in getExternalFilesDir(Pictures), i.e. the
//     app's file_paths.xml covers that folder. Narrowing file_paths.xml to two cache folders (Android 1.28) broke this
//     for every composer at once (FileProvider.getUriForFile threw, Capacitor fell back to the picker);
//  3. the camera app is visible to this app (Android 11+ package visibility): the manifest's <queries> lists
//     ACTION_IMAGE_CAPTURE / ACTION_VIDEO_CAPTURE, or Capacitor's resolveActivity check gets null and falls back to the
//     picker ("Media capture intent could not be launched", seen on an API 34 emulator 2026-12-06).

const FILE_PATHS = "android/app/src/main/res/xml/file_paths.xml";
const CAPACITOR_CHROME_CLIENT =
  "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/BridgeWebChromeClient.java";

/** file_paths.xml without its comments (the explanation mentions element names in prose). */
function providerPaths(): string {
  return readFileSync(FILE_PATHS, "utf8").replace(/<!--[\s\S]*?-->/g, "");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

describe("Android camera capture (FileProvider)", () => {
  it("file_paths.xml exposes the app's own external Pictures folder, where Capacitor writes the camera photo", () => {
    expect(providerPaths()).toMatch(/<external-files-path\s+name="camera_capture"\s+path="Pictures\/"\s*\/>/);
  });

  it("Capacitor still creates the photo there and asks <package>.fileprovider for its URI", () => {
    // If a Capacitor upgrade moves the capture file, this fails so file_paths.xml is updated with it.
    if (!existsSync(CAPACITOR_CHROME_CLIENT)) return;
    const src = readFileSync(CAPACITOR_CHROME_CLIENT, "utf8");
    expect(src).toContain("activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES)");
    expect(src).toContain('getPackageName() + ".fileprovider"');
    expect(src).toContain('acceptTypes.contains("image/*")');
  });

  it("the provider stays narrow: no root, whole-cache, whole-files or whole-external-storage entries", () => {
    const paths = providerPaths();
    expect(paths).not.toMatch(/<root-path/);
    expect(paths).not.toMatch(/<external-path/);
    expect(paths).not.toMatch(/path="\.?\/?"/);
    const entries = paths.match(/<[a-z-]+-path\b[^>]*>/g) ?? [];
    expect(entries).toHaveLength(3);
  });

  it("the manifest makes the camera apps visible to Capacitor's resolveActivity check (package visibility)", () => {
    const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8").replace(/<!--[\s\S]*?-->/g, "");
    const queries = manifest.match(/<queries>[\s\S]*?<\/queries>/)?.[0] ?? "";
    expect(queries).toContain('<action android:name="android.media.action.IMAGE_CAPTURE" />');
    expect(queries).toContain('<action android:name="android.media.action.VIDEO_CAPTURE" />');
    if (!existsSync(CAPACITOR_CHROME_CLIENT)) return;
    // Why it matters: Capacitor only launches the camera when this resolves.
    expect(readFileSync(CAPACITOR_CHROME_CLIENT, "utf8")).toContain(
      "takePictureIntent.resolveActivity(bridge.getActivity().getPackageManager()) == null",
    );
  });

  it("the provider's authority is <applicationId>.fileprovider, the name Capacitor asks for", () => {
    const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
    expect(manifest).toContain('android:authorities="${applicationId}.fileprovider"');
    expect(manifest).toContain('android:resource="@xml/file_paths"');
  });
});

describe("capture inputs", () => {
  const files = walk("src/components").map((f) => ({ rel: relative(process.cwd(), f), src: readFileSync(f, "utf8") }));
  const captureInputs = files.flatMap((f) =>
    [...f.src.matchAll(/<input\b[^>]*?\bcapture=[\s\S]*?\/>/g)].map((m) => ({ rel: f.rel, tag: m[0] })),
  );

  it("are found (chat, post, Story and the others)", () => {
    const where = new Set(captureInputs.map((c) => c.rel.replace(/\\/g, "/")));
    for (const f of ["src/components/chat-thread.tsx", "src/components/post-composer.tsx", "src/components/story-upload-modal.tsx"]) {
      expect(where.has(f)).toBe(true);
    }
  });

  it("every one keeps the literal image/* (or video/*) in its accept list", () => {
    const offenders = captureInputs
      .filter((c) => {
        const accept = c.tag.match(/accept=\{?([^\n]*)/)?.[1] ?? "";
        return !/image\/\*|video\/\*/.test(accept);
      })
      .map((c) => c.rel);
    expect(offenders).toEqual([]);
  });

  it("the chat composer's Take a photo opens its capture input, not the gallery input", () => {
    const thread = readFileSync("src/components/chat-thread.tsx", "utf8");
    const take = thread.indexOf("label: t.composer.takePhoto,");
    expect(take).toBeGreaterThan(0);
    expect(thread.slice(take, take + 200)).toContain("openFilePicker(cameraInputRef.current);");
    expect(thread).toMatch(/ref=\{cameraInputRef\}\s*type="file"\s*accept=\{`\$\{IMAGE_TYPES\.join\(","\)\},image\/\*`\}\s*capture="environment"/);
  });
});
