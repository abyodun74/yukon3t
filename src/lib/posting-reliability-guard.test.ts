import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Source guards for the posting-reliability change: composers reach Story / Muse / Collab / multipart through routes
// with their own timeout, never through the tab's Server Action queue; every create carries a per-item key; the
// schema and migration stay additive with the per-author uniques.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("composers do not call the create Server Actions", () => {
  const composers = [
    "src/components/story-upload-modal.tsx",
    "src/components/muse-composer.tsx",
    "src/components/collab-create-form.tsx",
    "src/components/share-target-gate.tsx",
  ];
  for (const file of composers) {
    it(`${file} imports no create action`, () => {
      const src = read(file);
      expect(src).not.toMatch(/import\s*\{[^}]*\bcreateStory\b[^}]*\}\s*from\s*"@\/app\/actions\/stories"/);
      expect(src).not.toMatch(/import\s*\{[^}]*\bcreateMuse\b[^}]*\}\s*from\s*"@\/app\/actions\/muse"/);
      expect(src).not.toMatch(/createCollabPost/);
      expect(src).not.toMatch(/import\s*\{[^}]*\bcreatePost\b[^}]*\}\s*from\s*"@\/app\/actions\/circles"/);
    });
  }

  it("no composer or upload client calls the multipart Server Actions directly", () => {
    for (const file of ["src/lib/upload-client.ts", "src/components/post-composer.tsx"]) {
      const src = read(file);
      for (const name of ["startMultipartUpload", "completeMultipartUpload", "abortMultipartUpload", "startNativeVideoUpload"]) {
        expect(src, `${file} ${name}`).not.toMatch(new RegExp(`import\s*\{[^}]*\b${name}\b[^}]*\}\s*from\s*"@/app/actions/media"`));
      }
    }
  });

  it("share-in sends through submitCreatePost / submitCreateStory / submitCreateMuse", () => {
    const src = read("src/components/share-target-gate.tsx");
    expect(src).toContain("submitCreatePost");
    expect(src).toContain("submitCreateStory");
    expect(src).toContain("submitCreateMuse");
  });
});

describe("routes use the shared same-origin handler", () => {
  const routeFiles = [
    "src/app/api/stories/route.ts",
    "src/app/api/muse/route.ts",
    "src/app/api/collab/route.ts",
    "src/app/api/uploads/multipart/start/route.ts",
    "src/app/api/uploads/multipart/complete/route.ts",
    "src/app/api/uploads/multipart/abort/route.ts",
    "src/app/api/uploads/native-video/route.ts",
  ];
  for (const file of routeFiles) {
    it(`${file} goes through handleCreateRoute`, () => {
      expect(read(file)).toContain("handleCreateRoute");
    });
  }

  it("the handler checks the same-origin guard before reading the body", () => {
    const src = read("src/lib/create-route-handler.ts");
    // The guard now lives in authorizeUploadRoute (background-bearer.ts), which still runs before the body is read.
    expect(src.indexOf("authorizeUploadRoute(request, tag)")).toBeGreaterThan(-1);
    expect(src.indexOf("authorizeUploadRoute(request, tag)")).toBeLessThan(src.indexOf("request.formData()"));
    expect(read("src/lib/background-bearer.ts")).toContain("isSameOriginUploadRequest");
  });
});

describe("every create is keyed and held as work", () => {
  it("story, muse and collab composers set a clientRequestId", () => {
    expect(read("src/components/story-upload-modal.tsx")).toContain("clientRequestId");
    expect(read("src/components/muse-composer.tsx")).toContain("clientRequestId");
    expect(read("src/components/collab-create-form.tsx")).toContain("clientRequestId");
  });

  it("posting-client holds a stale-build reload as work while a create is in flight", () => {
    expect(read("src/lib/posting-client.ts")).toContain('holdReload("work")');
  });

  it("the composers hold reloads while posting (story, muse, collab)", () => {
    expect(read("src/components/story-upload-modal.tsx")).toContain('useReloadHold("work"');
    expect(read("src/components/muse-composer.tsx")).toContain('useReloadHold("work"');
    expect(read("src/components/collab-create-form.tsx")).toContain('useReloadHold("work"');
  });

  it("the send-failure catch no longer calls every throw a network error", () => {
    for (const file of ["src/components/story-upload-modal.tsx", "src/components/muse-composer.tsx"]) {
      expect(read(file)).not.toMatch(/looksLikeStaleServerActionError/);
    }
  });
});

describe("schema and migration", () => {
  const schema = read("prisma/schema.prisma");

  it("Story, Muse and CollabBoardPost have a nullable clientRequestId unique per author", () => {
    for (const model of ["Story", "Muse", "CollabBoardPost"]) {
      const block = schema.slice(schema.indexOf(`model ${model} {`));
      const body = block.slice(0, block.indexOf("\n}\n"));
      expect(body, model).toMatch(/clientRequestId\s+String\?/);
      expect(body, model).toMatch(/@@unique\(\[authorId, clientRequestId\]\)/);
    }
  });

  it("the migration is additive: two columns, two unique indexes, nothing dropped, no HNSW", () => {
    const dirs = readdirSync(join(root, "prisma/migrations")).filter((d) => d.endsWith("_story_collab_client_request_id"));
    expect(dirs).toHaveLength(1);
    const sql = read(`prisma/migrations/${dirs[0]}/migration.sql`);
    expect(sql).toMatch(/ALTER TABLE "Story" ADD COLUMN\s+"clientRequestId" TEXT/);
    expect(sql).toMatch(/ALTER TABLE "CollabBoardPost" ADD COLUMN\s+"clientRequestId" TEXT/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX "Story_authorId_clientRequestId_key" ON "Story"\("authorId", "clientRequestId"\)/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX "CollabBoardPost_authorId_clientRequestId_key" ON "CollabBoardPost"\("authorId", "clientRequestId"\)/);
    expect(sql.replace(/^--.*$/gm, "")).not.toMatch(/DROP|NOT NULL|DELETE|UPDATE/i);
  });
});
