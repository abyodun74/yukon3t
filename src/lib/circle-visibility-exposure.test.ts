import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// A PRIVATE Circle must not exist for anyone but its members (lib/circle-visibility.ts). These guard that from the
// source, in the style of avatar-exposure.test.ts: any query that lists Circles has to apply the visibility filter,
// unless it is on an explicit list of reviewed exceptions (a new unfiltered list is a decision, not an accident), and
// the Circle page has to 404 a non-member before rendering anything.

const SRC = "src";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) return entry === "generated" ? [] : files(p);
    return /\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [p] : [];
  });
}

const rel = (p: string) => relative(SRC, p).split(sep).join("/");

/** The argument text of the call whose opening parenthesis is at `open`, up to its matching close. */
function callArgs(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

const FILTER = /\b(visibleCircleWhere|visibleOrInvitedCircleWhere)\(/;

// Circle list queries that deliberately don't take the viewer filter, with the reason. Keyed by file, the number of
// such calls in it.
const UNFILTERED_CIRCLE_LISTS: Record<string, number> = {
  // createCircle's double-submit check: the caller's own Circles (createdById), never returned to a browser.
  "app/actions/circles.ts": 2, // + updateCircleDetails' own sub-circles when going private (a write, nothing listed)
  // Site-admin duplicate/spam clean-up page: lists every Circle by design (private ones without a link).
  "app/admin/circles/page.tsx": 1,
  // Circles the inviter created (createdById): the owner is always a member.
  "lib/collab-circle-options.ts": 1,
  "lib/collab-invites-server.ts": 1,
  // Account deletion's file clean-up: the deleted person's own Circles' cover URLs (createdById), then which of those
  // URLs any Circle still uses. Only URLs, used server-side to decide what to delete; never returned to a browser.
  "lib/account-media.ts": 2,
  // The moderation queue's preview of reported Circles (by id, from open reports): admin-only, server-rendered on
  // /admin/moderation; a PRIVATE one links to /admin/circles, never to its page.
  "lib/report-content-preview.ts": 1,
  // The media reference check (findReferencedUrls): which of the given URLs a Circle cover still uses; and the upload
  // sweep's self-test (referenceControls): the newest cover URL under the bucket. Only URLs, used server-side to
  // decide what not to delete; never returned to a browser.
  "lib/upload-records.ts": 2,
};

describe("queries that list Circles", () => {
  it("apply visibleCircleWhere, except a reviewed list of owner-only, admin-only and write paths", () => {
    const unfiltered: Record<string, number> = {};
    for (const file of files(SRC)) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/\.circle\.(findMany|findFirst)\(/g)) {
        const args = callArgs(source, match.index! + match[0].length - 1);
        if (!FILTER.test(args)) unfiltered[rel(file)] = (unfiltered[rel(file)] ?? 0) + 1;
      }
    }
    expect(unfiltered).toEqual(UNFILTERED_CIRCLE_LISTS);
  });

  it("filter a main Circle's sub-circles before the page lists them", () => {
    const page = readFileSync(join(SRC, "app", "circles", "[slug]", "page.tsx"), "utf8");
    const include = page.slice(page.indexOf("subCircles: {"));
    expect(include.slice(0, include.indexOf("}"))).toMatch(FILTER);
    // ...and only the ones the viewer may see (a standing invite checked) reach SubCircleList.
    expect(page).toMatch(/subCircles=\{visibleSubCircles\}/);
  });
});

describe("the Circle page", () => {
  const page = readFileSync(join(SRC, "app", "circles", "[slug]", "page.tsx"), "utf8");

  it("answers a non-member of a PRIVATE Circle with notFound() before loading anything inside it", () => {
    const gate = page.indexOf("if (!canSeeCircle(circle, { isMember, hasStandingInvite: !!myInvite })) notFound();");
    expect(gate).toBeGreaterThan(-1);
    for (const inside of ["prisma.post.findMany(", "prisma.circleMembership.findMany(", "prisma.liveStream.findMany(", "loadCircleEventPage(", "loadPollPage("]) {
      expect(page.indexOf(inside), inside).toBeGreaterThan(gate);
    }
  });

  it("shows Challenges (Gift Universe Phase B) to members only, after the 404 gate, and lists them for members only", () => {
    const gate = page.indexOf("if (!canSeeCircle(circle, { isMember, hasStandingInvite: !!myInvite })) notFound();");
    const mount = page.indexOf("{isMember && challengesEnabledFor(me) && <CircleChallengesSection");
    expect(mount).toBeGreaterThan(gate);
    // listCircleChallenges answers "unavailable" without a membership row, site admins included (no isCircleAdmin).
    const actions = readFileSync(join(SRC, "app", "actions", "challenges.ts"), "utf8");
    const list = actions.slice(actions.indexOf("export async function listCircleChallenges"));
    expect(list.slice(0, list.indexOf("\n}\n"))).toMatch(/if \(!circle \|\| !membership\) return \{ error: "unavailable" \};/);
    expect(actions).not.toMatch(/isCircleAdmin\(/);
  });

  it("never lets isCircleAdmin's site-admin shortcut open a PRIVATE Circle", () => {
    expect(page).toContain("const canModerate = !isPrivateNonMember && isCircleAdmin(");
  });

  it("offers invites, and the invite prompt, on PUBLIC Circles too, without opening a PRIVATE one", () => {
    // The owner/co-admin rule alone decides who invites (no PRIVATE-only gate, no site-admin shortcut).
    expect(page).toContain("const canInvite = canInviteToCircle(circle, circle.members[0] ?? null, me.id);");
    // A non-member's standing invite is loaded whatever the privacy, and only a standing one counts for canSeeCircle.
    expect(page).toContain("const myInvite = !isMember ? ((await loadStandingCircleInvites(me.id, [circle])).get(circle.id) ?? null) : null;");
    const actions = readFileSync(join(SRC, "app", "actions", "circles.ts"), "utf8");
    expect(actions).not.toMatch(/not_private/);
  });

  it("has no request-to-join path for a PRIVATE Circle", () => {
    expect(page).not.toMatch(/hasPendingRequest|privateNotice/);
    const actions = readFileSync(join(SRC, "app", "actions", "circles.ts"), "utf8");
    expect(actions).not.toMatch(/circleJoinRequest\.create\(/);
  });
});

describe("notification lists", () => {
  it("apply circleNotificationVisibleWhere wherever notifications are listed or counted", () => {
    const offenders = files(SRC)
      .filter((file) => /prisma\.notification\.(findMany|count)\(/.test(readFileSync(file, "utf8")))
      .filter((file) => !readFileSync(file, "utf8").includes("circleNotificationVisibleWhere("))
      .map(rel)
      .sort();
    // markReadByTarget only marks rows read by their link; it returns nothing about them. announceNewMembers only
    // finds the cron's own open NEW_MEMBER_JOINED rows (no circleId) to coalesce into; nothing is shown from them.
    expect(offenders).toEqual(["app/actions/notifications.ts", "lib/new-member-alerts-data.ts"]);
  });
});
