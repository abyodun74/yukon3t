import { describe, expect, it } from "vitest";
import { requestKeyFor, type KeptRequestKey } from "@/lib/posting-request-key";

let n = 0;
const makeId = () => `req-${++n}-xxxxxxxx`;

describe("requestKeyFor", () => {
  it("keeps the key across retries of the same unedited content", () => {
    const first = requestKeyFor(null, "clip|caption", makeId);
    expect(requestKeyFor(first, "clip|caption", makeId)).toBe(first);
  });

  it("an edit (caption, media, overlay) is new content and gets a new key", () => {
    const first = requestKeyFor(null, "clip|caption", makeId);
    const edited = requestKeyFor(first, "clip|caption edited", makeId);
    expect(edited.id).not.toBe(first.id);
  });

  it("the same file and caption posted twice creates two items (the key is cleared after a success)", () => {
    // The composers hold the key in a ref and set it to null once posted, on reopen, and on a new or removed pick.
    let kept: KeptRequestKey | null = null;
    kept = requestKeyFor(kept, "clip|caption", makeId);
    const firstPost = kept.id;
    kept = null;
    kept = requestKeyFor(kept, "clip|caption", makeId);
    expect(kept.id).not.toBe(firstPost);
  });
});
