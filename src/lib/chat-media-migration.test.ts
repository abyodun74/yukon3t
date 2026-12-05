import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 0's migration must be additive only (CLAUDE.md "Private chat media"): no DROP of anything, no rewrite of data,
// every new Message column nullable, the UploadRecord column defaulted, no index touched but its own two.

const SQL = readFileSync("prisma/migrations/20261218120000_chat_media_private_groundwork/migration.sql", "utf8");
const statements = SQL.split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n");

describe("migration 20261218120000_chat_media_private_groundwork", () => {
  it("drops, deletes, updates and renames nothing", () => {
    expect(statements).not.toMatch(/\bDROP\b/i);
    expect(statements).not.toMatch(/\bDELETE\b/i);
    expect(statements).not.toMatch(/\bUPDATE\b/i);
    expect(statements).not.toMatch(/\bRENAME\b/i);
    expect(statements).not.toMatch(/\bTRUNCATE\b/i);
    expect(statements).not.toMatch(/ALTER COLUMN/i);
  });

  it("adds only nullable Message columns and a defaulted UploadRecord column", () => {
    for (const col of ["mediaStorage", "mediaKey", "mediaThumbnailKey", "mediaContentType"]) {
      const line = statements.split("\n").find((l) => l.includes(`"${col}"`) && /ADD COLUMN/.test(l));
      expect(line, col).toBeDefined();
      expect(line!, col).not.toMatch(/NOT NULL/);
    }
    expect(statements).toMatch(/ALTER TABLE "UploadRecord" ADD COLUMN\s+"bucket" TEXT NOT NULL DEFAULT 'public';/);
    const notNull = statements.match(/NOT NULL/g) ?? [];
    expect(notNull).toHaveLength(1);
  });

  it("creates its enum, one audit action value and its two key indexes only", () => {
    expect(statements).toContain(`CREATE TYPE "MessageMediaStorage" AS ENUM ('PUBLIC_LEGACY', 'PUBLIC_REF', 'PRIVATE', 'EXTERNAL');`);
    expect(statements).toContain(`ALTER TYPE "AuditAction" ADD VALUE 'CHAT_MEDIA_ADMIN_VIEWED';`);
    const indexes = statements.match(/CREATE (UNIQUE )?INDEX "[^"]+"/g) ?? [];
    expect(indexes).toEqual(['CREATE INDEX "Message_mediaKey_idx"', 'CREATE INDEX "Message_mediaThumbnailKey_idx"']);
    expect(statements).not.toMatch(/hnsw|embedding/i);
  });

  it("is LF only", () => {
    expect(SQL.includes("\r")).toBe(false);
  });
});
