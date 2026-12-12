import { revalidatePath } from "next/cache";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { collabPostSchema } from "@/lib/validations";
import { checkRateLimit, rateLimitRetryAfterMs } from "@/lib/rate-limit";
import { updateCollabEmbedding } from "@/lib/embeddings";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { notifySubscribers } from "@/lib/notify-subscribers";
import { nextOccurrence } from "@/lib/collab-schedule";
import { collabFieldsFromIssues, type CollabFormField } from "@/lib/collab-form-errors";
import { expandCircleInvites, getAcceptedConnectionIds } from "@/lib/collab-invites-server";
import { bestEffort } from "@/lib/best-effort";
import { parseClientRequestId } from "@/lib/client-request-id";

export type CreateCollabResult =
  | { error: null; collabId: string }
  | { error: "rate_limited"; retryAfterMs: number }
  | { error: "invalid"; fields: CollabFormField[] }
  | { error: "too_large"; fields: CollabFormField[] };

async function collabForRequest(authorId: string, clientRequestId: string) {
  return prisma.collabBoardPost.findUnique({
    where: { authorId_clientRequestId: { authorId, clientRequestId } },
    select: { id: true },
  });
}

/**
 * Creates a Collab for POST /api/collab. It replaced the createCollabPost Server Action, which redirected: a redirect
 * can't be told from a failure by a client that has to retry, and the Server Action queue has no timeout. The answer is
 * a plain result; the form decides what to show and where to go.
 *
 * Idempotent on `clientRequestId` (one per form submission, the same for every retry): a key that already has a Collab
 * answers success with its id BEFORE the limiter, the checks and the notifications, so a retry after a lost answer never
 * makes a second Collab, spends the budget or notifies twice.
 */
export async function createCollab(formData: FormData): Promise<CreateCollabResult> {
  const user = await requireVerifiedUser();

  const clientRequestId = parseClientRequestId(formData.get("clientRequestId"));
  if (clientRequestId) {
    const existing = await collabForRequest(user.id, clientRequestId);
    if (existing) return { error: null, collabId: existing.id };
  }

  if (!(await checkRateLimit("collabCreate", user.id))) {
    return { error: "rate_limited", retryAfterMs: rateLimitRetryAfterMs("collabCreate") };
  }

  const parsed = collabPostSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description"),
    type: formData.get("type"),
    worldwide: formData.get("worldwide") === "on",
    countries: formData.getAll("countries"),
    visibility: formData.get("visibility"),
    inviteeIds: formData.getAll("inviteeIds"),
    circleIds: formData.getAll("circleIds"),
    scheduleDays: formData.getAll("scheduleDays"),
    scheduleTime: formData.get("scheduleTime") || undefined,
  });
  if (!parsed.success) {
    // Names which inputs failed (allowlisted) so the form can take the person straight to them.
    return { error: "invalid", fields: collabFieldsFromIssues(parsed.error.issues) };
  }
  const { title, description, type, worldwide, countries, visibility, inviteeIds, circleIds, scheduleDays, scheduleTime } =
    parsed.data;
  const nextSessionAt = scheduleTime ? nextOccurrence(scheduleDays, scheduleTime, new Date()) : null;

  // Invitees must be one of the organizer's accepted connections (same trust boundary addGroupMembers enforces for
  // group-chat invites). Anything else is silently dropped rather than erroring, since a stale client-side selection
  // (a connection removed mid-form) shouldn't block posting. Members of a chosen Circle are the exception: see
  // expandCircleInvites.
  let validInviteeIds: string[] = [];
  if (visibility === "PRIVATE") {
    const acceptedConnectionIds = await getAcceptedConnectionIds(user.id);
    validInviteeIds = [...new Set(inviteeIds.filter((id) => acceptedConnectionIds.has(id)))];
    if (circleIds.length > 0) {
      if (!(await checkRateLimit("collabCircleInvite", user.id))) {
        return { error: "rate_limited", retryAfterMs: rateLimitRetryAfterMs("collabCircleInvite") };
      }
      const expanded = await expandCircleInvites(user.id, circleIds, {
        participantIds: [],
        existingInviteeIds: [],
        alsoInvitingIds: validInviteeIds,
      });
      if (expanded.error) {
        return expanded.error === "too_large"
          ? { error: "too_large", fields: [] }
          : { error: "invalid", fields: ["inviteeIds"] };
      }
      validInviteeIds = [...validInviteeIds, ...expanded.inviteeIds];
    }
    if (validInviteeIds.length === 0) {
      return { error: "invalid", fields: ["inviteeIds"] };
    }
  }

  // Every collab gets a group chat from the start (for in-session text/photo/video posting via the existing Message
  // pipeline), not lazily created on first join. Created as a separate step rather than a nested
  // `conversation: { create: {...} }`: mixing that with the `authorId` scalar FK forces Prisma's "unchecked" create-input
  // variant, which only accepts `conversationId` directly.
  const conversation = await prisma.conversation.create({
    data: {
      isGroup: true,
      name: title,
      createdById: user.id,
      members: { create: { userId: user.id } },
    },
  });

  let post;
  try {
    post = await prisma.collabBoardPost.create({
      data: {
        title,
        description,
        type,
        worldwide,
        // Ignore any leftover selections if the client sent both: worldwide always wins and the stored data stays
        // unambiguous.
        countries: worldwide ? [] : countries,
        visibility,
        scheduleDays,
        scheduleTime: scheduleTime ?? null,
        nextSessionAt,
        authorId: user.id,
        conversationId: conversation.id,
        clientRequestId,
        // The author is automatically the collab's OWNER participant, same as a Circle's creator getting an OWNER
        // CircleMembership at creation.
        participants: {
          create: { userId: user.id, role: "OWNER" },
        },
      },
    });
  } catch (err) {
    // The conversation made above belongs to no Collab now: remove it (best effort) whatever the reason.
    await prisma.conversation.delete({ where: { id: conversation.id } }).catch(() => {});
    // A concurrent try of the same submission won the (authorId, clientRequestId) unique: that one is the Collab.
    if (clientRequestId && isUniqueConstraintError(err)) {
      const existing = await collabForRequest(user.id, clientRequestId);
      if (existing) return { error: null, collabId: existing.id };
    }
    throw err;
  }

  // From here the Collab exists, so the answer is success whatever these do: a repeat of this key returns success from
  // the early return and would never run them again (best-effort, reported, never failing the request).
  if (validInviteeIds.length > 0) {
    await bestEffort("createCollab", async () => {
      await prisma.collabInvite.createMany({
        data: validInviteeIds.map((inviteeId) => ({
          collabId: post.id,
          inviterId: user.id,
          inviteeId,
        })),
        skipDuplicates: true,
      });
      await prisma.notification.createMany({
        data: validInviteeIds.map((inviteeId) => ({
          recipientId: inviteeId,
          actorId: user.id,
          type: "COLLAB_INVITE" as const,
          collabId: post.id,
        })),
        skipDuplicates: true,
      });
    }, { userId: user.id, collabId: post.id });
  }

  await bestEffort("createCollab", () => updateCollabEmbedding(post.id, { title, description }), { userId: user.id, collabId: post.id });

  // PRIVATE collabs already notify their specific invitees above (COLLAB_INVITE): broadcasting to every
  // subscriber/connection regardless of whether they were invited would leak a supposedly invite-only collab. This
  // already reaches every accepted connection too, not just declared subscribers (accepting a connection request
  // auto-subscribes both sides, see respondToConnectionRequest in actions/connections.ts).
  if (visibility === "PUBLIC") {
    await bestEffort("createCollab", () => notifySubscribers(user.id, "SUBSCRIPTION_COLLAB", { collabId: post.id }), { userId: user.id, collabId: post.id });
  }

  await bestEffort("createCollab", () => revalidatePath("/collab"));
  return { error: null, collabId: post.id };
}
