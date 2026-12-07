import { beforeEach, describe, expect, it, vi } from "vitest";

// The leak fix wiring: deleteGroupChat, deleteConversation, the last member leaving (leaveGroup) and deleteCollabPost
// collect the chat's files BEFORE the rows are deleted and hand them to the after-response cleanup only once the delete
// committed (src/lib/chat-media-cleanup.ts has the reference rules and their tests).

const ME = "cme00000000001";
const GROUP = "cgr00000000001";
const order: string[] = [];
const COLLECTED = { publicUrls: ["https://pub/x.jpg"], chatKeys: [], viewOnceKeys: [] };
let caller = { id: ME, isAdmin: false };
let remaining: { userId: string }[] = [];
let deleteFails = false;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ RedirectType: { push: "push", replace: "replace" }, redirect: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: async () => caller }));
vi.mock("@/lib/collab-chat-visibility-server", () => ({
  collabChatHiddenFor: async () => false,
  collabChatsHiddenFor: async () => new Set<string>(),
}));
vi.mock("@/lib/chat-media-cleanup", () => ({
  collectConversationMedia: async (id: string) => {
    order.push(`collect:${id}`);
    return COLLECTED;
  },
  cleanUpDeletedChatMedia: (c: unknown) => order.push(`cleanup:${c === COLLECTED}`),
  deleteChatMediaIfUnreferenced: vi.fn(),
}));
vi.mock("@/lib/prisma", () => {
  const conversationDelete = async ({ where }: { where: { id: string } }) => {
    if (deleteFails) throw new Error("fk");
    order.push(`delete:${where.id}`);
    return {};
  };
  return {
    prisma: {
      conversation: {
        findUnique: async () => ({ id: GROUP, isGroup: true, name: "g", createdById: ME }),
        delete: conversationDelete,
        update: async () => ({}),
      },
      conversationMember: {
        deleteMany: async () => ({ count: 1 }),
        findMany: async () => remaining,
        count: async () => 2,
      },
      auditLog: { create: (a: unknown) => a },
      // The array form: the delete above was already issued as one of its operations.
      $transaction: async (ops: unknown[]) => Promise.all(ops),
      collabBoardPost: {
        findUnique: async () => ({ id: "ccollab000001", authorId: ME, conversationId: GROUP }),
        delete: async () => order.push("collab-delete"),
      },
    },
  };
});

const { deleteGroupChat, deleteConversation, leaveGroup } = await import("./messages");
const { redirect } = await import("next/navigation");
const { deleteCollabPost } = await import("./collab");

beforeEach(() => {
  order.length = 0;
  vi.mocked(redirect).mockClear();
  caller = { id: ME, isAdmin: false };
  remaining = [];
  deleteFails = false;
});

describe("whole-chat deletes clean up the chat's files", () => {
  it("deleteGroupChat (creator): collect, delete, then clean up", async () => {
    // Finishes with an answer for the client (step back to the inbox or replace), never a redirect.
    expect(await deleteGroupChat(GROUP)).toEqual({ finishedAt: "/messages" });
    expect(order).toEqual([`collect:${GROUP}`, `delete:${GROUP}`, "cleanup:true"]);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("deleteGroupChat (admin moderation, in a transaction with the audit row): same order", async () => {
    caller = { id: "cad00000000001", isAdmin: true };
    expect(await deleteGroupChat(GROUP)).toEqual({ finishedAt: "/messages" });
    expect(order).toEqual([`collect:${GROUP}`, `delete:${GROUP}`, "cleanup:true"]);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("deleteConversation (admin): same order", async () => {
    caller = { id: ME, isAdmin: true };
    expect(await deleteConversation(GROUP)).toEqual({ error: null });
    expect(order).toEqual([`collect:${GROUP}`, `delete:${GROUP}`, "cleanup:true"]);
  });

  it("the last member leaving deletes the chat and its files; anyone else leaving deletes nothing", async () => {
    expect(await leaveGroup(GROUP)).toEqual({ finishedAt: "/messages" });
    expect(order).toEqual([`collect:${GROUP}`, `delete:${GROUP}`, "cleanup:true"]);
    order.length = 0;
    remaining = [{ userId: "cbo00000000001" }];
    expect(await leaveGroup(GROUP)).toEqual({ finishedAt: "/messages" });
    expect(order).toEqual([]);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("a failed delete never cleans up (the rows, and so the files, are still there)", async () => {
    deleteFails = true;
    caller = { id: ME, isAdmin: true };
    await expect(deleteConversation(GROUP).catch(() => "threw")).resolves.toBe("threw");
    expect(order).toEqual([`collect:${GROUP}`]);
  });

  it("deleteCollabPost: its chat's files too, only once the chat delete succeeded", async () => {
    await deleteCollabPost("ccollab000001");
    expect(order).toEqual([`collect:${GROUP}`, "collab-delete", `delete:${GROUP}`, "cleanup:true"]);
    order.length = 0;
    deleteFails = true;
    await deleteCollabPost("ccollab000001");
    expect(order).toEqual([`collect:${GROUP}`, "collab-delete"]);
  });
});
