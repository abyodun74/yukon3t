import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { flaggedContentActionSchema } from "@/lib/validations";

// Private messages and calls are never shown to admins or moderators except one message a participant reports. These
// are source guards: they fail if an admin view of message content comes back.

const root = process.cwd();
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("private messages stay out of admin views", () => {
  it("the admin moderation page has no flagged-message query or display", () => {
    const page = read("src/app/admin/moderation/page.tsx");
    expect(page).not.toContain("prisma.message");
    expect(page).not.toContain("flaggedMessages");
    expect(page).not.toContain('contentType="MESSAGE"');
  });

  it("no admin page reads message rows or message content", () => {
    for (const file of sourceFiles(path.join(root, "src/app/admin"))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/prisma\.message\b/);
    }
  });

  it("approveFlaggedContent has no message branch and the flagged-content schema refuses MESSAGE", () => {
    const reports = read("src/app/actions/reports.ts");
    expect(reports).not.toContain("prisma.message.update");
    expect(
      flaggedContentActionSchema.safeParse({ contentType: "MESSAGE", contentId: "ckxxxxxxxxxxxxxxxxxxxxxxx", decision: "APPROVE" })
        .success,
    ).toBe(false);
    expect(read("src/components/flagged-content-actions.tsx")).not.toContain('"MESSAGE"');
  });

  it("the report flow still previews a reported message", () => {
    expect(read("src/lib/report-content-preview.ts")).toContain('targetType: "MESSAGE"');
  });

  it("chat text is not sent to text moderation; only the CSAM image check runs", () => {
    const messages = read("src/app/actions/messages.ts");
    expect(messages).toContain("moderateImage");
    expect(messages).not.toMatch(/moderateText/);
  });
});
