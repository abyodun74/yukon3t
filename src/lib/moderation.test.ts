import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The only automatic content check left (owner decision 2026-12-07): images and video still frames are checked for
// child sexual abuse material (`sexual/minors`) alone. OpenAI's own "flagged" and every other category are ignored.

vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));

const moderation = await import("@/lib/moderation");
const { CSAM_MODERATION_CATEGORIES, csamMediaChecks, flaggedModerationCategories, moderateImage } = moderation;

function openAiAnswer(categories: Record<string, boolean>) {
  return new Response(
    JSON.stringify({ results: [{ flagged: Object.values(categories).some(Boolean), categories }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the category list", () => {
  it("is exactly sexual/minors", () => {
    expect([...CSAM_MODERATION_CATEGORIES]).toEqual(["sexual/minors"]);
  });

  it("no text check and no other category list is exported any more", () => {
    for (const gone of ["moderateText", "moderateMedia", "moderateMediaChecks", "moderateChatImage", "MODERATION_CATEGORIES", "CHAT_MEDIA_MODERATION_CATEGORIES"]) {
      expect(gone in moderation, gone).toBe(false);
    }
  });

  it("flaggedModerationCategories reads only listed true values, and copes with junk", () => {
    expect(flaggedModerationCategories({ "sexual/minors": true, sexual: true, violence: true }, CSAM_MODERATION_CATEGORIES)).toEqual([
      "sexual/minors",
    ]);
    expect(flaggedModerationCategories({ "sexual/minors": "true" }, CSAM_MODERATION_CATEGORIES)).toEqual([]);
    expect(flaggedModerationCategories(null, CSAM_MODERATION_CATEGORIES)).toEqual([]);
    expect(flaggedModerationCategories("x", CSAM_MODERATION_CATEGORIES)).toEqual([]);
  });
});

describe("moderateImage (CSAM check)", () => {
  it("refuses sexual content involving minors", async () => {
    fetchMock.mockResolvedValueOnce(openAiAnswer({ "sexual/minors": true, sexual: true }));
    expect(await moderateImage("https://media.example/p.jpg")).toEqual({
      allowed: false,
      flaggedCategories: ["sexual/minors"],
    });
  });

  it("lets every other category through, even when OpenAI says flagged", async () => {
    fetchMock.mockResolvedValue(
      openAiAnswer({
        sexual: true,
        violence: true,
        "violence/graphic": true,
        hate: true,
        "hate/threatening": true,
        harassment: true,
        "harassment/threatening": true,
        "self-harm": true,
        illicit: true,
      }),
    );
    expect(await moderateImage("https://media.example/p.jpg")).toEqual({ allowed: true, flaggedCategories: [] });
  });

  it("sends the image, not text, to OpenAI", async () => {
    fetchMock.mockResolvedValue(openAiAnswer({}));
    await moderateImage("https://media.example/c.jpg");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.input).toEqual([{ type: "image_url", image_url: { url: "https://media.example/c.jpg" } }]);
  });

  it("an API failure is never a flag: allowed, with the sentinel and apiError", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    expect(await moderateImage("https://media.example/p.jpg")).toEqual({
      allowed: true,
      flaggedCategories: ["moderation_api_error"],
      apiError: "unavailable",
    });
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 400 }));
    expect((await moderateImage("https://media.example/p.jpg")).apiError).toBe("rejected");
    fetchMock.mockRejectedValueOnce(new Error("down"));
    expect((await moderateImage("https://media.example/p.jpg")).apiError).toBe("unavailable");
  });

  it("without an API key (local dev) nothing is sent", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(await moderateImage("https://media.example/p.jpg")).toEqual({ allowed: true, flaggedCategories: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("csamMediaChecks", () => {
  it("checks each photo and the video frame separately, labelled, and never any text", async () => {
    fetchMock.mockImplementation(async (_url: string, init: { body: string }) => {
      const url = JSON.parse(init.body).input[0].image_url.url as string;
      return openAiAnswer(url.endsWith("bad.jpg") ? { "sexual/minors": true } : {});
    });
    const checks = await csamMediaChecks({
      imageUrls: ["https://media.example/a.jpg", "https://media.example/bad.jpg"],
      thumbnailUrl: "https://media.example/frame.jpg",
    });
    expect(checks.map((c) => c.source)).toEqual(["photo 1", "photo 2", "video frame"]);
    expect(checks.map((c) => c.result.allowed)).toEqual([true, false, true]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("nothing to check means no call", async () => {
    expect(await csamMediaChecks({})).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
