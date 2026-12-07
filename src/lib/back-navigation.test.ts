import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  decideBackControl,
  decideFinishNavigation,
  decideHardwareBack,
  footerTabRoots,
  isFlowPath,
  isFooterTabRoot,
  normalizePath,
  parentPathFor,
} from "./back-navigation";

const ME = "me123";
const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "generated" || name === "node_modules") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("footer tabs", () => {
  it("match nav.tsx's bottom tab bar, in order", () => {
    const src = read("src/components/nav.tsx");
    const block = src.slice(src.indexOf("function bottomTabs"), src.indexOf("export function Nav"));
    const hrefs = [...block.matchAll(/href: (?:"([^"]+)"|`([^`]+)`)/g)].map((m) => (m[1] ?? m[2]).replace("${userId}", ME));
    expect(hrefs).toEqual(footerTabRoots(ME));
  });

  it("recognises roots with a query, fragment or trailing slash", () => {
    expect(isFooterTabRoot("/home?onboarded=1", ME)).toBe(true);
    expect(isFooterTabRoot("/messages/", ME)).toBe(true);
    expect(isFooterTabRoot(`/u/${ME}#posts`, ME)).toBe(true);
    expect(isFooterTabRoot("/u/someone-else", ME)).toBe(false);
    expect(isFooterTabRoot("/discover", ME)).toBe(false);
  });
});

describe("normalizePath", () => {
  it("strips query, fragment and trailing slashes", () => {
    expect(normalizePath("/a/b/?x=1#y")).toBe("/a/b");
    expect(normalizePath("/")).toBe("/");
    expect(normalizePath("")).toBe("/");
    expect(normalizePath("?x")).toBe("/");
  });
});

describe("parentPathFor", () => {
  const cases: Array<[string, string]> = [
    ["/messages/abc", "/messages"],
    ["/messages/hidden", "/messages"],
    ["/messages/new", "/messages"],
    ["/circles/my-circle", "/circles"],
    ["/circles/new", "/circles"],
    ["/collab/c1", "/collab"],
    ["/collab/c1/edit", "/collab/c1"],
    ["/collab/new", "/collab"],
    ["/muse/m1", "/muse"],
    [`/u/${ME}/subscribers`, `/u/${ME}`],
    ["/u/other", "/home"],
    ["/u/other/subscribing", "/u/other"],
    ["/settings/ambient", "/settings"],
    ["/settings", "/home"],
    ["/gift-marketplace/flowers", "/gift-marketplace"],
    ["/gift-marketplace", "/home"],
    ["/post/p1", "/home"],
    ["/live/l1", "/home"],
    ["/discover", "/home"],
    ["/connections", "/home"],
    ["/notifications", "/home"],
    ["/legal/privacy", "/home"],
  ];
  it.each(cases)("%s -> %s", (from, to) => {
    expect(parentPathFor(from, ME)).toBe(to);
  });

  it("repeated steps always reach a footer tab, never looping", () => {
    const starts = [
      ...cases.map(([from]) => from),
      "/a/b/c/d",
      "/collab/x/y/z",
      "/u/other/x/y",
      "/messages/x/y",
      "/settings/a/b",
      "/search?q=1",
      "/whats-new",
    ];
    for (const start of starts) {
      let at = start;
      const seen = new Set<string>();
      for (let i = 0; i < 10 && !isFooterTabRoot(at, ME); i++) {
        expect(seen.has(at), `${start} loops at ${at}`).toBe(false);
        seen.add(at);
        const next = parentPathFor(at, ME);
        expect(normalizePath(next), `${start}: ${at} -> itself`).not.toBe(normalizePath(at));
        at = next;
      }
      expect(isFooterTabRoot(at, ME), `${start} ended at ${at}`).toBe(true);
    }
  });
});

describe("decideHardwareBack", () => {
  const base = { canGoBack: false, path: "/messages/abc", userId: ME, overlayOpen: false };

  it("uses history whenever the WebView can go back (unchanged behaviour)", () => {
    expect(decideHardwareBack({ ...base, canGoBack: true })).toEqual({ kind: "history" });
    expect(decideHardwareBack({ ...base, canGoBack: true, path: "/home" })).toEqual({ kind: "history" });
    expect(decideHardwareBack({ ...base, canGoBack: true, userId: null })).toEqual({ kind: "history" });
    expect(decideHardwareBack({ ...base, canGoBack: true, overlayOpen: true })).toEqual({ kind: "history" });
  });

  it("with nothing behind a deep page, steps up to its parent with a replace", () => {
    expect(decideHardwareBack(base)).toEqual({ kind: "replace", path: "/messages" });
    expect(decideHardwareBack({ ...base, path: "/post/p1" })).toEqual({ kind: "replace", path: "/home" });
    expect(decideHardwareBack({ ...base, path: "/collab/c1/edit" })).toEqual({ kind: "replace", path: "/collab/c1" });
  });

  it("does nothing on a footer tab root with nothing behind it (as before)", () => {
    for (const tab of footerTabRoots(ME)) {
      expect(decideHardwareBack({ ...base, path: tab })).toEqual({ kind: "none" });
    }
  });

  it("leaves signed-out visitors, flows and open overlays alone", () => {
    expect(decideHardwareBack({ ...base, userId: null })).toEqual({ kind: "none" });
    expect(decideHardwareBack({ ...base, overlayOpen: true })).toEqual({ kind: "none" });
    for (const flow of ["/sign-in", "/sign-up", "/onboarding", "/verify-email", "/reset-password", "/forgot-password", "/try", "/"]) {
      expect(isFlowPath(flow)).toBe(true);
      expect(decideHardwareBack({ ...base, path: flow })).toEqual({ kind: "none" });
    }
    expect(isFlowPath("/sign-in-elsewhere")).toBe(false);
  });
});

describe("decideBackControl", () => {
  it("goes back through in-app history when there is any", () => {
    expect(decideBackControl({ inAppDepth: 1, fallbackHref: "/messages" })).toEqual({ kind: "history" });
    expect(decideBackControl({ inAppDepth: 7, fallbackHref: "/home" })).toEqual({ kind: "history" });
  });
  it("otherwise replaces with the page's parent", () => {
    expect(decideBackControl({ inAppDepth: 0, fallbackHref: "/messages" })).toEqual({ kind: "replace", path: "/messages" });
  });
});

describe("decideFinishNavigation (a finished form showing the page it was opened from)", () => {
  const target = "/circles/book-club";
  it("steps back when the entry behind the form is the target (sub-circle created from its main Circle)", () => {
    expect(decideFinishNavigation({ inAppDepth: 3, previousPath: "/circles/book-club", target })).toEqual({ kind: "history" });
    // Query / fragment / trailing slash on either side don't matter.
    expect(decideFinishNavigation({ inAppDepth: 1, previousPath: "/circles/book-club?tab=members", target })).toEqual({ kind: "history" });
    expect(decideFinishNavigation({ inAppDepth: 1, previousPath: "/circles/book-club/#sub-circles", target })).toEqual({ kind: "history" });
    expect(decideFinishNavigation({ inAppDepth: 1, previousPath: "/circles/caf%C3%A9", target: "/circles/café" })).toEqual({ kind: "history" });
  });
  it("replaces when nothing in-app is behind the form (deep link, fresh load)", () => {
    expect(decideFinishNavigation({ inAppDepth: 0, previousPath: null, target })).toEqual({ kind: "replace", path: target });
    // A stale origin on a depth-0 entry is never trusted.
    expect(decideFinishNavigation({ inAppDepth: 0, previousPath: target, target })).toEqual({ kind: "replace", path: target });
  });
  it("replaces when the form was opened from somewhere else", () => {
    expect(decideFinishNavigation({ inAppDepth: 2, previousPath: "/circles", target })).toEqual({ kind: "replace", path: target });
    expect(decideFinishNavigation({ inAppDepth: 2, previousPath: "/circles/book-club-2", target })).toEqual({ kind: "replace", path: target });
    expect(decideFinishNavigation({ inAppDepth: 2, previousPath: null, target })).toEqual({ kind: "replace", path: target });
    // A malformed escape doesn't throw.
    expect(decideFinishNavigation({ inAppDepth: 2, previousPath: "/circles/%E0%A4%A", target })).toEqual({ kind: "replace", path: target });
  });
});

// App code only (src/generated is Prisma's client, huge and irrelevant here). Read once for both guards.
let appSources: Array<{ file: string; src: string }> | null = null;
function sources() {
  appSources ??= ["src/app", "src/components", "src/lib"].flatMap((dir) =>
    walk(path.join(root, dir)).map((file) => ({ file, src: readFileSync(file, "utf8") })),
  );
  return appSources;
}

describe("source guards", () => {
  it("no BackButton pins a fixed destination any more (it must step back through history first)", () => {
    for (const { file, src } of sources()) {
      expect(/<BackButton\s[^>]*\bhref=/.test(src), path.relative(root, file)).toBe(false);
    }
  });

  it("BackButton decides through the shared rule and replaces on fallback", () => {
    const src = read("src/components/back-button.tsx");
    expect(src).toContain("decideBackControl(");
    expect(src).toContain("currentNavDepth()");
    expect(src).toContain("router.replace(decision.path)");
    expect(src).not.toContain("window.history.length");
  });

  // A redirect() in a Server Action PUSHES by default (Next 16). One that finishes, creates or deletes something, or
  // sends an error back to the same form, must replace, or Back returns to the filled-in form / a deleted page.
  // Deliberate pushes are listed here: the sign-in / sign-up / verify flows, the guest /try flow, onboarding, the
  // external checkout, and the step from Settings into the password-change device check.
  it("Server Action redirects replace unless they are a listed deliberate push", () => {
    const keepPushFiles = new Set(["password-auth.ts", "apple-auth.ts", "guest-preview.ts"]);
    const keepPushCalls: Record<string, string[]> = {
      "ads.ts": ["redirect(checkoutUrl)"],
      "profile.ts": [
        'redirect("/discover")',
        "redirect(onboardingErrorPath(",
        "redirect(postOnboardingDestination(",
        "redirect(`/settings/verify-device?challengeId=${challenge.id}`)",
      ],
    };
    const dir = path.join(root, "src/app/actions");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const offenders: string[] = [];
    let replaced = 0;
    for (const name of files) {
      if (keepPushFiles.has(name)) continue;
      const lines = readFileSync(path.join(dir, name), "utf8").split("\n");
      lines.forEach((line, i) => {
        const code = line.trim();
        if (!/\bredirect\(/.test(code) || code.startsWith("import ") || code.startsWith("//") || code.startsWith("*")) return;
        if (code.includes("RedirectType.replace")) {
          replaced += 1;
          return;
        }
        if ((keepPushCalls[name] ?? []).some((call) => code.includes(call))) return;
        offenders.push(`${name}:${i + 1}: ${code}`);
      });
    }
    expect(offenders).toEqual([]);
    // The guard is reading the files it should (Circle / Collab / group chat / Settings forms).
    expect(replaced).toBeGreaterThan(50);
    for (const name of ["circles.ts", "collab.ts", "messages.ts"]) {
      const src = readFileSync(path.join(dir, name), "utf8");
      expect(src, name).toContain('import { redirect, RedirectType } from "next/navigation";');
      expect(src, name).not.toMatch(/redirect\([^;]*,\s*"replace"\)/);
    }
  });

  it("a sub-circle create returns to its main Circle by stepping back, never by a redirect", () => {
    const action = read("src/app/actions/circles.ts");
    const start = action.indexOf("export async function createCircle(");
    const body = action.slice(start, action.indexOf("\n}\n", start));
    // The only parent-page destination is the answer the client acts on; no redirect to the parent page.
    expect(body).toContain("return { finishedAt: `/circles/${parent.slug}` };");
    expect(body).not.toMatch(/redirect\(`\/circles\/\$\{parent\.slug\}`/);
    const wizard = read("src/components/new-circle-wizard.tsx");
    expect(wizard).toContain("action={submit}");
    expect(wizard).toContain("finishFormAt(router, result.finishedAt)");
    expect(wizard).not.toContain("action={createCircle}");
    const finish = read("src/lib/finish-navigation.ts");
    expect(finish).toContain("decideFinishNavigation(");
  });

  // Same duplicate as the sub-circle create: a page that finishes on the page it was usually opened from.
  const body = (file: string, fn: string) => {
    const src = read(file);
    const start = src.indexOf(`export async function ${fn}(`);
    expect(start, `${file}#${fn}`).toBeGreaterThan(-1);
    return src.slice(start, src.indexOf("\n}\n", start));
  };

  it("deleteCircle, updateCollabPost and deleteCollabPost answer where they finished instead of redirecting there", () => {
    const delCircle = body("src/app/actions/circles.ts", "deleteCircle");
    expect(delCircle).toContain("return { finishedAt: `/circles/${circle.parent.slug}` };");
    expect(delCircle).toContain('return { finishedAt: "/circles" };');
    expect(delCircle).not.toMatch(/\bredirect\(/);
    // Authorization untouched: owner or site admin only, before anything is deleted.
    expect(delCircle.indexOf('return { error: "forbidden" as const };')).toBeLessThan(delCircle.indexOf("prisma.circle.delete("));

    const update = body("src/app/actions/collab.ts", "updateCollabPost");
    expect(update).toContain("return { finishedAt: `/collab/${id}` };");
    expect(update.trimEnd().endsWith("return { finishedAt: `/collab/${id}` };")).toBe(true);
    // Refusals and ?error= returns still redirect with a replace (a new page or the same form, never a duplicate).
    for (const kept of [
      'redirect("/collab", RedirectType.replace);',
      "redirect(`/collab/${id}`, RedirectType.replace);",
      "redirect(`/collab/${id}/edit?error=rate_limited`, RedirectType.replace);",
      "redirect(`/collab/${id}/edit?error=invalid`, RedirectType.replace);",
    ]) {
      expect(update).toContain(kept);
    }
    expect(update.indexOf("isCollabAdmin(")).toBeLessThan(update.indexOf("prisma.collabBoardPost.update("));

    const delCollab = body("src/app/actions/collab.ts", "deleteCollabPost");
    expect(delCollab).toContain('return { finishedAt: "/collab" };');
    expect(delCollab).not.toMatch(/\bredirect\(/);
    expect(delCollab.indexOf('return { error: "forbidden" as const };')).toBeLessThan(delCollab.indexOf("prisma.collabBoardPost.delete("));
  });

  it("leaveGroup and deleteGroupChat answer /messages instead of redirecting; checks and media cleanup unchanged", () => {
    const leave = body("src/app/actions/messages.ts", "leaveGroup");
    expect(leave).not.toMatch(/\bredirect\(/);
    expect(leave.trimEnd().endsWith('return { finishedAt: "/messages" as const };')).toBe(true);
    expect(leave).toContain('return { error: "not_found" as const };');
    // Only the caller's own membership goes; the chat (and then its files) only once nobody is left.
    expect(leave.indexOf("prisma.conversationMember.deleteMany(")).toBeLessThan(leave.indexOf("remainingMembers.length === 0"));
    expect(leave.indexOf("collectConversationMedia(")).toBeLessThan(leave.indexOf("prisma.conversation.delete("));
    expect(leave.indexOf("prisma.conversation.delete(")).toBeLessThan(leave.indexOf("cleanUpDeletedChatMedia(media)"));

    const del = body("src/app/actions/messages.ts", "deleteGroupChat");
    expect(del).not.toMatch(/\bredirect\(/);
    expect(del.trimEnd().endsWith('return { finishedAt: "/messages" as const };')).toBe(true);
    // Creator or site admin, then the collab-chat block check, all before the files are collected and the rows go.
    const forbidden = del.indexOf('return { error: "forbidden" as const };');
    const hidden = del.indexOf("collabChatHiddenFor(user.id, conversationId)");
    const collect = del.indexOf("collectConversationMedia(");
    expect(forbidden).toBeGreaterThan(-1);
    expect(forbidden).toBeLessThan(hidden);
    expect(hidden).toBeLessThan(collect);
    expect(collect).toBeLessThan(del.indexOf("prisma.conversation.delete("));
    expect(del.lastIndexOf("prisma.conversation.delete(")).toBeLessThan(del.indexOf("cleanUpDeletedChatMedia(media)"));
  });

  it("their clients step back through finishFormAt, once, and stay disabled meanwhile", () => {
    const clients: Array<[string, string]> = [
      ["src/components/delete-circle-button.tsx", "finishFormAt(router, result.finishedAt)"],
      ["src/components/delete-collab-button.tsx", "finishFormAt(router, result.finishedAt)"],
      ["src/components/collab-edit-form.tsx", "finishFormAt(router, result.finishedAt)"],
      ["src/components/leave-group-button.tsx", "finishFormAt(router, result.finishedAt)"],
      ["src/components/delete-group-button.tsx", "finishFormAt(router, result.finishedAt)"],
      // Client-only finishes of the same shape (no Server Action redirect involved).
      ["src/components/circle-membership-button.tsx", 'finishFormAt(router, "/circles")'],
      ["src/components/circle-invite-response.tsx", 'finishFormAt(router, "/circles")'],
      ["src/components/collab-invite-response.tsx", 'finishFormAt(router, "/collab")'],
    ];
    for (const [file, call] of clients) {
      const src = read(file);
      expect(src, file).toContain(call);
      expect(src, file).toContain("finishedRef.current = true;");
      expect(/\|\| finishing\}|finishing=\{finishing\}/.test(src), file).toBe(true);
      expect(src, file).not.toMatch(/router\.replace\("\/(circles|collab|messages)"\)/);
    }
    const edit = read("src/app/collab/[id]/edit/page.tsx");
    expect(edit).toContain("<CollabEditForm collabId={id}");
    expect(edit).not.toContain("updateCollabPost.bind(");
    expect(read("src/components/collab-edit-form.tsx")).toContain("action={submit}");
    expect(read("src/components/collab-submit-button.tsx")).toContain("disabled={pending || finishing}");
  });

  it("the Android back listener is attached web-side and uses the shared rule", () => {
    const src = read("src/components/capacitor-bridge.tsx");
    expect(src).toContain('App.addListener("backButton"');
    expect(src).toContain("decideHardwareBack(");
    expect(src).toContain('import "@/lib/nav-depth";');
    // Only one listener app-wide: two would each act on one press.
    const all = sources().filter(({ src: s }) => s.includes('addListener("backButton"'));
    expect(all.map(({ file }) => path.relative(root, file).replaceAll("\\", "/"))).toEqual(["src/components/capacitor-bridge.tsx"]);
  });
});
