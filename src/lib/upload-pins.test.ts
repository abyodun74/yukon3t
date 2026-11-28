import { beforeEach, describe, expect, it } from "vitest";
import {
  isUploadKeyPinned,
  pinForCreatePost,
  pinUploadKeys,
  resetUploadPinsForTests,
  unpinnedUploadKeys,
} from "@/lib/upload-pins";

beforeEach(() => resetUploadPinsForTests());

describe("upload-pins", () => {
  it("pins a key while a createPost carrying it is in flight", () => {
    const send = pinForCreatePost(["post-image/u1/a.jpg"]);
    expect(isUploadKeyPinned("post-image/u1/a.jpg")).toBe(true);
    send.settle(true);
    expect(isUploadKeyPinned("post-image/u1/a.jpg")).toBe(false);
  });

  it("a send whose answer didn't prove nothing was stored pins for good", () => {
    pinForCreatePost(["k1"]).settle(false);
    expect(isUploadKeyPinned("k1")).toBe(true);
    // A later send of the same key refused outright can't unpin it: the earlier one may have posted.
    pinForCreatePost(["k1"]).settle(true);
    expect(isUploadKeyPinned("k1")).toBe(true);
  });

  it("an unknown outcome pinned by markUploadsOutcomeUnknown stays through a later refusal", () => {
    pinUploadKeys(["k1"]);
    pinForCreatePost(["k1", "k2"]).settle(true);
    expect(unpinnedUploadKeys(["k1", "k2"])).toEqual(["k2"]);
  });

  it("two sends in flight at once (a stale attempt and its retry): one refusal doesn't unpin the other", () => {
    const stale = pinForCreatePost(["k1"]);
    const retry = pinForCreatePost(["k1"]);
    stale.settle(true);
    expect(isUploadKeyPinned("k1")).toBe(true);
    retry.settle(true);
    expect(isUploadKeyPinned("k1")).toBe(false);
  });

  it("a send that never settles keeps its keys pinned; settling twice is a no-op", () => {
    pinForCreatePost(["k1"]);
    expect(isUploadKeyPinned("k1")).toBe(true);
    const s = pinForCreatePost(["k2"]);
    s.settle(false);
    s.settle(true);
    expect(isUploadKeyPinned("k2")).toBe(true);
  });
});
