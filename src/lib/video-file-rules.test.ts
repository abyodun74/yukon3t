import { describe, expect, it } from "vitest";
import { inheritedFileRefusal, isMuseCopy, uploaderOfKey, type FileSource } from "./video-file-rules";

const day = (d: number) => new Date(Date.UTC(2026, 10, d, 10));
const UPLOADER = "cuploader00001";
const ALICE = "calice00000001";
const BOB = "cbob0000000001";
const CAROL = "ccarol00000001";

const muse = (d: number, authorId: string, opts: Partial<FileSource> = {}): FileSource => ({
  kind: "muse",
  createdAt: day(d),
  authorId,
  hasAudio: false,
  allowsDownloads: true,
  ...opts,
});

describe("inheritedFileRefusal", () => {
  it("B1: replacement audio on an older Muse binds every later copy, for everyone", () => {
    // Day 1: Alice's Muse with its own sound track. Day 10: Bob's Muse made from a Home reshare of it.
    const sources = [muse(1, ALICE, { hasAudio: true }), muse(10, BOB)];
    for (const viewer of [ALICE, BOB, CAROL, UPLOADER]) {
      expect(inheritedFileRefusal(sources, day(10), viewer, UPLOADER), viewer).toBe("audio");
    }
    // A post reposted from the Story Alice's Muse became (day 12): same.
    expect(inheritedFileRefusal(sources, day(12), CAROL, UPLOADER)).toBe("audio");
  });

  it("B1 Story route: a Story carrying a Muse's sound track binds later copies even with the Muse gone", () => {
    const story: FileSource = { kind: "story", createdAt: day(3), authorId: ALICE, hasAudio: true, allowsDownloads: true };
    expect(inheritedFileRefusal([story], day(5), CAROL, UPLOADER)).toBe("audio");
    expect(isMuseCopy([story], day(5))).toBe(true);
  });

  it("nothing newer binds older content (the post a Muse was made from keeps its rules)", () => {
    const sources = [muse(10, ALICE, { hasAudio: true, allowsDownloads: false })];
    expect(inheritedFileRefusal(sources, day(5), CAROL, UPLOADER)).toBeNull();
    expect(isMuseCopy(sources, day(5))).toBe(false);
  });

  it("a creator's off binds others' later copies; never the creator themselves", () => {
    const sources = [muse(1, ALICE, { allowsDownloads: false }), muse(10, BOB)];
    expect(inheritedFileRefusal(sources, day(10), CAROL, UPLOADER)).toBe("not_allowed");
    expect(inheritedFileRefusal(sources, day(10), BOB, UPLOADER)).toBe("not_allowed");
    expect(inheritedFileRefusal(sources, day(1), ALICE, UPLOADER)).toBeNull();
  });

  it("the video's uploader is never stopped by someone else's off, but can't lift audio, and nobody else can claim it", () => {
    // Bob made a Muse of the uploader's video with downloads off; the uploader's own later Muse stays downloadable.
    const sources = [muse(1, BOB, { allowsDownloads: false }), muse(10, UPLOADER)];
    expect(inheritedFileRefusal(sources, day(10), UPLOADER, UPLOADER)).toBeNull();
    expect(inheritedFileRefusal(sources, day(10), CAROL, UPLOADER)).toBe("not_allowed");
    // Unknown uploader (not one of our keys): no exemption for anyone.
    expect(inheritedFileRefusal(sources, day(10), UPLOADER, null)).toBe("not_allowed");
    expect(inheritedFileRefusal([muse(1, BOB, { hasAudio: true })], day(10), UPLOADER, UPLOADER)).toBe("audio");
  });
});

describe("uploaderOfKey", () => {
  it("is the owner segment of a key the server issued", () => {
    expect(uploaderOfKey("video/cuploader00001/abc.mp4")).toBe(UPLOADER);
    expect(uploaderOfKey("video/cuploader00001/abc.mp4.norm.mp4")).toBe(UPLOADER);
    expect(uploaderOfKey(null)).toBeNull();
    expect(uploaderOfKey("loose.mp4")).toBeNull();
  });
});
