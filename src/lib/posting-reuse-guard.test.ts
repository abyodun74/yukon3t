import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A clientRequestId must not outlive the submission it was made for: the same clip and caption posted again, after the
// first was posted or deleted, is a new item. Each composer clears its kept key when it posts and when it resets.

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("keys are not reused after a success", () => {
  it("Muse composer clears its key on success, on reopen and on a new or removed pick", () => {
    const src = read("src/components/muse-composer.tsx");
    expect(src.match(/requestKeyRef\.current = null/g)?.length).toBeGreaterThanOrEqual(4);
    const success = src.indexOf('setStatus("done")');
    expect(src.lastIndexOf("requestKeyRef.current = null", success)).toBeGreaterThan(src.indexOf("submitCreateMuse"));
  });

  it("share-in clears every kept key when a post succeeds and when the sheet closes", () => {
    const src = read("src/components/share-target-gate.tsx");
    expect(src.match(/requestKeysRef\.current\.clear\(\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("the Collab form clears its key once the Collab is made", () => {
    const src = read("src/components/collab-create-form.tsx");
    expect(src.indexOf("requestKeyRef.current = null")).toBeGreaterThan(src.indexOf("submitCreateCollab"));
  });

  it("the Story modal re-keys a picture item whose caption was edited", () => {
    const src = read("src/components/story-upload-modal.tsx");
    expect(src).toContain("itemKeyRef");
    expect(src).toContain("requestKeyFor(kept, cleanCaption");
    expect(src).toContain("itemKeyRef.current.delete(item.id)");
  });
});
