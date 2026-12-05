import { beforeEach, describe, expect, it, vi } from "vitest";

// Account deletion and the "last member leaves" rule (src/lib/chat-media-cleanup.ts groupsOnlyMemberOf /
// deleteGroupsLeftEmpty): a plain group whose only member was the deleted account is deleted with its files, by the
// same reference checks as every other chat delete. A Collab's chat and a group someone else is still in are kept.

const ME = "cme00000000001";
const PEER = "cpeer0000000001";
const KEY = "chat/cpeer0000000001/123e4567-e89b-12d3-a456-426614174000.jpg";

type Conv = { id: string; isGroup: boolean; collab: boolean; members: string[] };
let conversations: Conv[] = [];
let messages: { conversationId: string; mediaKey: string | null; mediaThumbnailKey: string | null; mediaUrl: null; mediaThumbnailUrl: null }[] = [];
const chatBucket = new Set<string>();
const conversationFindMany = vi.fn();

vi.mock("next/server", () => ({ after: (cb: () => unknown) => cb() }));
vi.mock("@/lib/error-tracking", () => ({ captureError: async () => {} }));
vi.mock("@/lib/media-cleanup", () => ({ deleteMediaIfUnreferenced: async () => 0 }));
vi.mock("@/lib/storage", () => ({
  isStorageConfigured: () => true,
  isChatBucketConfigured: () => true,
  isViewOnceConfigured: () => true,
  keyFromPublicUrl: () => null,
  deleteChatObject: async (k: string) => chatBucket.delete(k) || true,
  deletePrivateObject: async () => true,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    conversation: {
      findMany: async (args: unknown) => {
        conversationFindMany(args);
        return conversations
          .filter((c) => c.isGroup && !c.collab && c.members.length > 0 && c.members.every((m) => m === ME))
          .map((c) => ({ id: c.id }));
      },
      findFirst: async ({ where }: { where: { id: string } }) => {
        const c = conversations.find((x) => x.id === where.id);
        return c && c.isGroup && !c.collab && c.members.length === 0 ? { id: c.id } : null;
      },
      deleteMany: async ({ where }: { where: { id: string } }) => {
        const before = conversations.length;
        conversations = conversations.filter((c) => !(c.id === where.id && c.members.length === 0));
        messages = messages.filter((m) => conversations.some((c) => c.id === m.conversationId));
        return { count: before - conversations.length };
      },
    },
    message: {
      findMany: async ({ where }: { where: { conversationId?: string; OR: unknown[] } }) => {
        if (where.conversationId) return messages.filter((m) => m.conversationId === where.conversationId);
        // The key reference check: anything still pointing at the key keeps it.
        return messages.filter((m) => m.mediaKey === KEY);
      },
    },
    viewOnceMedia: { findMany: async () => [] },
  },
}));

const { groupsOnlyMemberOf, deleteGroupsLeftEmpty } = await import("./chat-media-cleanup");

beforeEach(() => {
  chatBucket.clear();
  chatBucket.add(KEY);
  conversations = [
    { id: "cgrpalone00001", isGroup: true, collab: false, members: [ME] },
    { id: "cgrpshared0001", isGroup: true, collab: false, members: [ME, PEER] },
    { id: "ccollab000001", isGroup: true, collab: true, members: [ME] },
    { id: "cdirect000001", isGroup: false, collab: false, members: [ME] },
  ];
  messages = [{ conversationId: "cgrpalone00001", mediaKey: KEY, mediaThumbnailKey: null, mediaUrl: null, mediaThumbnailUrl: null }];
});

describe("account deletion leaves no empty group behind", () => {
  it("finds only plain groups whose only member is the account, asking for exactly that", async () => {
    expect(await groupsOnlyMemberOf(ME)).toEqual(["cgrpalone00001"]);
    expect(conversationFindMany.mock.calls[0][0]).toMatchObject({
      where: { isGroup: true, collabBoardPost: { is: null }, members: { some: { userId: ME }, every: { userId: ME } } },
    });
  });

  it("after the account delete, deletes those groups (now empty) and their private files", async () => {
    const ids = await groupsOnlyMemberOf(ME);
    // The account delete cascades its memberships.
    for (const c of conversations) c.members = c.members.filter((m) => m !== ME);
    expect(await deleteGroupsLeftEmpty(ids)).toBe(1);
    expect(conversations.map((c) => c.id)).not.toContain("cgrpalone00001");
    expect(chatBucket.has(KEY)).toBe(false);
    // The Collab chat and the other groups are untouched.
    expect(conversations.map((c) => c.id)).toEqual(["cgrpshared0001", "ccollab000001", "cdirect000001"]);
  });

  it("a group someone joined in between is not deleted (re-checked after the account delete)", async () => {
    const ids = await groupsOnlyMemberOf(ME);
    conversations[0].members = [PEER];
    expect(await deleteGroupsLeftEmpty(ids)).toBe(0);
    expect(chatBucket.has(KEY)).toBe(true);
  });
});
