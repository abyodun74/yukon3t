import { afterEach, describe, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";
import {
  BG_MAX_REQUEST_IDS,
  BG_RESERVED_MAX_IDS,
  BG_TOKEN_MAX_AGE_SECONDS,
  BG_TOKEN_PREFIX,
  BG_TOKEN_SALT,
  mintBackgroundToken,
  normalizeMintRequest,
  scopeAllows,
  uploadKindAllowed,
  verifyBackgroundToken,
} from "@/lib/background-upload-token";

const SECRET = "test-secret-for-background-upload-token-0123456789";
const IDS = ["req-aaaaaaaa", "req-bbbbbbbb"];

afterEach(() => {
  vi.useRealTimers();
});

describe("background upload token", () => {
  it("round-trips its claims and lives 36 hours", async () => {
    // A frozen clock: iat and exp are read from the clock separately, so a real second boundary between them made this flaky.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-13T12:00:00.000Z"));
    const token = await mintBackgroundToken({ userId: "u1", requestIds: IDS, kinds: ["story", "post"], deviceId: "dev-1" }, SECRET);
    expect(token.startsWith(BG_TOKEN_PREFIX)).toBe(true);
    const claims = await verifyBackgroundToken(token, SECRET);
    expect(claims).toMatchObject({ userId: "u1", requestIds: IDS, kinds: ["story", "post"], deviceId: "dev-1" });
    expect(claims!.expiresAt - claims!.issuedAt).toBe(BG_TOKEN_MAX_AGE_SECONDS);
    expect(BG_TOKEN_MAX_AGE_SECONDS).toBe(36 * 3600);
  });

  it("is refused once expired", async () => {
    const token = await mintBackgroundToken({ userId: "u1", requestIds: IDS, kinds: ["story"] }, SECRET);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + (BG_TOKEN_MAX_AGE_SECONDS + 60) * 1000);
    expect(await verifyBackgroundToken(token, SECRET)).toBeNull();
  });

  it("is refused when tampered with, truncated, or signed with another secret", async () => {
    const token = await mintBackgroundToken({ userId: "u1", requestIds: IDS, kinds: ["story"] }, SECRET);
    const flipped = token.slice(0, -4) + (token.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect(await verifyBackgroundToken(flipped, SECRET)).toBeNull();
    expect(await verifyBackgroundToken(token.slice(0, 40), SECRET)).toBeNull();
    expect(await verifyBackgroundToken(token, SECRET + "x")).toBeNull();
    expect(await verifyBackgroundToken("", SECRET)).toBeNull();
    expect(await verifyBackgroundToken("not-a-token", SECRET)).toBeNull();
  });

  it("is not accepted from a value signed for another purpose (a session cookie, the hidden-unlock token)", async () => {
    const session = await encode({ token: { sub: "u1", rid: IDS, ck: ["story"], purpose: "bg-upload" }, secret: SECRET, salt: "__Secure-authjs.session-token" });
    expect(await verifyBackgroundToken(`${BG_TOKEN_PREFIX}${session}`, SECRET)).toBeNull();
    expect(await verifyBackgroundToken(session, SECRET)).toBeNull();
    const noPurpose = await encode({ token: { sub: "u1", rid: IDS, ck: ["story"] }, secret: SECRET, salt: BG_TOKEN_SALT });
    expect(await verifyBackgroundToken(`${BG_TOKEN_PREFIX}${noPurpose}`, SECRET)).toBeNull();
  });

  it("is refused when its claims are malformed", async () => {
    const bad = async (claims: Record<string, unknown>) =>
      verifyBackgroundToken(`${BG_TOKEN_PREFIX}${await encode({ token: { purpose: "bg-upload", ...claims }, secret: SECRET, salt: BG_TOKEN_SALT })}`, SECRET);
    expect(await bad({ sub: "u1", rid: [], ck: ["story"] })).toBeNull();
    expect(await bad({ sub: "u1", rid: ["x"], ck: ["story"] })).toBeNull();
    expect(await bad({ sub: "u1", rid: IDS, ck: ["admin"] })).toBeNull();
    expect(await bad({ rid: IDS, ck: ["story"] })).toBeNull();
    expect(await bad({ sub: "u1", rid: Array.from({ length: BG_MAX_REQUEST_IDS + 1 }, (_, i) => `req-${String(i).padStart(8, "0")}`), ck: ["story"] })).toBeNull();
  });
});

describe("what a token may do", () => {
  it("scopes routes by the create kinds of the token", () => {
    const story = { kinds: ["story" as const] };
    expect(scopeAllows(story, "presign")).toBe(true);
    expect(scopeAllows(story, "multipart")).toBe(true);
    expect(scopeAllows(story, "create:story")).toBe(true);
    expect(scopeAllows(story, "create:muse")).toBe(false);
    expect(scopeAllows(story, "create:post")).toBe(false);
    expect(scopeAllows(story, "create:collab")).toBe(false);
    // A collab-only token queues no files: no upload routes.
    const collab = { kinds: ["collab" as const] };
    expect(scopeAllows(collab, "presign")).toBe(false);
    expect(scopeAllows(collab, "multipart")).toBe(false);
    expect(scopeAllows(collab, "create:collab")).toBe(true);
  });

  it("limits upload kinds to those of its own create kinds", () => {
    const muse = { kinds: ["muse" as const] };
    expect(uploadKindAllowed(muse, "muse-video")).toBe(true);
    expect(uploadKindAllowed(muse, "video-thumb")).toBe(true);
    expect(uploadKindAllowed(muse, "post-video")).toBe(false);
    expect(uploadKindAllowed(muse, "chat-image")).toBe(false);
    expect(uploadKindAllowed(muse, "circle-cover")).toBe(false);
  });

  it("normalizes a reserved mint request: valid ids and kinds only, at most BG_RESERVED_MAX_IDS, de-duplicated", () => {
    expect(normalizeMintRequest(["req-aaaaaaaa", "req-aaaaaaaa"], ["story", "story"], true)).toEqual({ requestIds: ["req-aaaaaaaa"], kinds: ["story"] });
    expect(normalizeMintRequest([], ["story"], true)).toBeNull();
    expect(normalizeMintRequest(["req-aaaaaaaa"], [], true)).toBeNull();
    expect(normalizeMintRequest("req-aaaaaaaa", ["story"], true)).toBeNull();
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `req-${String(i).padStart(8, "0")}`);
    expect(normalizeMintRequest(ids(BG_RESERVED_MAX_IDS), ["story", "post"], true)?.requestIds).toHaveLength(BG_RESERVED_MAX_IDS);
    expect(normalizeMintRequest(ids(BG_RESERVED_MAX_IDS + 1), ["story"], true)).toBeNull();
    expect(normalizeMintRequest(ids(31), ["story"], true)).toBeNull();
  });

  it("a per-item (not reserved) mint request is exactly one key and one kind", () => {
    expect(normalizeMintRequest(["req-aaaaaaaa"], ["story"])).toEqual({ requestIds: ["req-aaaaaaaa"], kinds: ["story"] });
    expect(normalizeMintRequest(["req-aaaaaaaa", "req-bbbbbbbb"], ["story"])).toBeNull();
    expect(normalizeMintRequest(["req-aaaaaaaa"], ["story", "post"])).toBeNull();
    expect(normalizeMintRequest(["req-aaaaaaaa", "bad id"], ["story"])).toBeNull();
    expect(normalizeMintRequest(["req-aaaaaaaa"], ["story", "hax"])).toBeNull();
    expect(normalizeMintRequest(Array.from({ length: 30 }, (_, i) => `req-${String(i).padStart(8, "0")}`), ["story", "muse", "post", "collab"])).toBeNull();
  });
});
