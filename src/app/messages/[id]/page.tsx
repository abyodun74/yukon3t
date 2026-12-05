import { notFound, redirect } from "next/navigation";
import { getOnboardedUserOrRedirect } from "@/lib/page-guards";
import { prisma } from "@/lib/prisma";
import { ChatThread } from "@/components/chat-thread";
import { giftsEnabledFor } from "@/lib/gifts";
import { BackButton } from "@/components/back-button";
import { CallButton } from "@/components/call-button";
import { ChatOptionsMenu, ChatOptionsProvider } from "@/components/chat-options-menu";
import { CopyInviteLinkButton } from "@/components/copy-invite-link-button";
import { GroupNameEditor } from "@/components/group-name-editor";
import { GroupDiscoverableToggle } from "@/components/group-discoverable-toggle";
import { AddGroupMembersButton } from "@/components/add-group-members-button";
import { GroupMembersButton } from "@/components/group-members-button";
import { LeaveGroupButton } from "@/components/leave-group-button";
import { DeleteGroupButton } from "@/components/delete-group-button";
import { JoinRequestButton } from "@/components/join-request-button";
import { JoinRequestList } from "@/components/join-request-list";
import { UserLink } from "@/components/user-link";
import { ConnectionRequestBanner } from "@/components/connection-request-banner";
import { ScreenshotContextTracker } from "@/components/screenshot-context-tracker";
import { isChatBucketConfigured, isViewOnceConfigured } from "@/lib/storage";
import { chatMediaPrivateMode, newChatMediaGoesPrivate } from "@/lib/chat-media-flag";
import { HiddenRelock } from "@/components/hidden-relock";
import { getHiddenPeerIds, isMembershipLocked } from "@/lib/hidden-chats";
import { hiddenUnlockPath } from "@/lib/hidden-chats-rules";
import { groupJoinRequestRefusal } from "@/lib/group-chat-rules";
import { isBlockedWithAny } from "@/lib/blocks";
import { collabChatHiddenFor } from "@/lib/collab-chat-visibility-server";
import { getDictionary } from "@/lib/i18n/server";
import { GuestGatedScreen } from "@/components/guest-preview";
import { CHECKLIST_SELECT } from "@/lib/shopping-list";
import { LIT_CARD_SELECT } from "@/lib/lost-in-translation";
import { litPairEligible } from "@/lib/lost-in-translation-data";
import { isAccountVerified } from "@/lib/account-verification";
import { toClientMessages } from "@/lib/chat-media-client-message";

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await getOnboardedUserOrRedirect();
  // Members only: a guest preview session (src/lib/guest-preview.ts) sees why, and how to join.
  if (me.isGuestPreview) return <GuestGatedScreen kind="messages" />;
  const { id } = await params;
  const t = (await getDictionary()).messages;

  const [membership, conversation] = await Promise.all([
    prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: me.id } },
    }),
    prisma.conversation.findUnique({
      where: { id },
      include: {
        members: {
          include: { user: { select: { id: true, name: true, username: true, avatarUrl: true } } },
        },
      },
    }),
  ]);
  if (!conversation) notFound();
  // A collab's group chat whose author is blocked either way with me doesn't exist for me (lib/collab-visibility.ts):
  // the same notFound() as a missing chat, before the join-request page and before the hidden-chat PIN redirect, so
  // neither tells it apart. Only groups can be collab chats, so a 1:1 costs no query.
  if (conversation.isGroup && (await collabChatHiddenFor(me.id, id))) notFound();

  // Not a member: only a discoverable group can be joined by request — DMs and non-discoverable groups stay
  // invite-only, and someone blocked either way with anyone in it gets nothing (same rule as requestToJoinGroup).
  if (!membership) {
    const memberIds = conversation.members.map((m) => m.user.id);
    const refusal = groupJoinRequestRefusal({
      isGroup: conversation.isGroup,
      discoverable: conversation.discoverable,
      isMember: false,
      blockedWithAMember: conversation.isGroup ? await isBlockedWithAny(me.id, memberIds) : false,
    });
    if (refusal) notFound();

    const myRequest = await prisma.groupJoinRequest.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: me.id } },
    });

    return (
      <div className="mx-auto max-w-lg px-4 py-14">
        <BackButton fallbackHref="/messages" label={t.back} />
        <h1 dir="auto" className="mt-4 break-words text-2xl font-semibold">{conversation.name ?? t.fallback.group}</h1>
        <p className="mt-1 text-sm text-foreground-soft">
          {t.group.notMember}
        </p>
        <div className="mt-6">
          <JoinRequestButton
            conversationId={id}
            status={
              myRequest?.status === "PENDING" || myRequest?.status === "DECLINED"
                ? myRequest.status
                : "NONE"
            }
          />
        </div>
      </div>
    );
  }

  // Hidden for me and the PIN hasn't been entered: nothing about this chat is rendered, from any entry point (a
  // profile's Message button, an old notification, a typed URL). Unlocking sends the user straight back here.
  if (await isMembershipLocked(membership, me.id)) {
    redirect(hiddenUnlockPath(id));
  }
  const hidden = membership.hiddenAt !== null;

  const other = conversation.members.find((m) => m.user.id !== me.id)?.user;
  // Digital gifts (src/lib/gifts.ts): cards render while gifts are on for me; a gift can be sent from here only in a
  // 1:1 whose other member has gifts on too (createGiftIntent re-checks everything, blocks and age included).
  const giftsOn = giftsEnabledFor(me);
  const giftRecipient =
    giftsOn && !conversation.isGroup && other
      ? await prisma.user.findUnique({ where: { id: other.id }, select: { isAdmin: true, isGuestPreview: true } })
      : null;
  const giftsProp = {
    enabled: giftsOn,
    recipient: other && giftRecipient && giftsEnabledFor(giftRecipient) ? { id: other.id, name: other.name } : null,
  };
  // Lost in Translation (src/lib/lost-in-translation.ts): offered in a 1:1 with an accepted, unblocked connection whose
  // account is active and verified, to a verified member (the composer also hides it in a secret chat). Every action
  // re-checks all of it.
  const lostInTranslation =
    !conversation.isGroup && other && isAccountVerified(me) ? await litPairEligible(me.id, other.id) : false;
  const conversationLabel = conversation.isGroup
    ? (conversation.name ?? t.fallback.group)
    : (other?.name ?? t.fallback.conversation);
  const members = conversation.members.map((m) => ({
    userId: m.user.id,
    name: m.user.name ?? t.fallback.unknown,
    username: m.user.username,
    avatarUrl: m.user.avatarUrl,
    lastReadAt: m.lastReadAt,
  }));

  // DMs opened via startDirectMessage (actions/connections.ts) exist before
  // either side has accepted a connection — surface that as a prompt right
  // in the thread (see ConnectionRequestBanner) rather than only on
  // /connections, since that's where the recipient is actually looking
  // when they open the message that got them here.
  // None of these four depend on each other's result (each only needs
  // `conversation`/`members`, already resolved above) — run them together
  // rather than as four sequential round trips.
  const [pendingConnection, pendingRequests, memberCandidates, recentMessages] = await Promise.all([
    !conversation.isGroup && other
      ? prisma.connection.findFirst({
          where: {
            status: "PENDING",
            OR: [
              { requesterId: me.id, targetId: other.id },
              { requesterId: other.id, targetId: me.id },
            ],
          },
          select: { id: true, requesterId: true },
        })
      : Promise.resolve(null),

    conversation.isGroup && conversation.createdById === me.id
      ? prisma.groupJoinRequest.findMany({
          where: { conversationId: id, status: "PENDING" },
          include: { user: { select: { name: true } } },
          orderBy: { createdAt: "asc" },
        })
      : Promise.resolve([]),

    // Only the creator can add members, and only their accepted connections
    // who aren't already in the group are valid candidates — same rule
    // addGroupMembers enforces server-side.
    conversation.isGroup && conversation.createdById === me.id
      ? (async () => {
          const memberIds = new Set(members.map((m) => m.userId));
          const hiddenPeerIds = new Set(await getHiddenPeerIds(me.id));
          const accepted = await prisma.connection.findMany({
            where: { status: "ACCEPTED", OR: [{ requesterId: me.id }, { targetId: me.id }] },
            include: {
              requester: { select: { id: true, name: true } },
              target: { select: { id: true, name: true } },
            },
          });
          return accepted
            .map((c) => (c.requesterId === me.id ? c.target : c.requester))
            .filter((u) => !memberIds.has(u.id) && !hiddenPeerIds.has(u.id))
            .map((u) => ({ value: u.id, label: u.name ?? t.fallback.unknown }));
        })()
      : Promise.resolve([]),

    // Deliberately a plain read, no delivered/read mutation here: Next.js
    // prefetches <Link> targets that are merely visible in a list (e.g. the
    // conversation link on /messages), which would silently mark messages
    // "read" before the user ever opened the thread. Marking read only
    // happens client-side, in ChatThread, after the component actually
    // mounts in a real browser — never during SSR/prefetch.
    // Newest 200 first (not oldest) then reversed for display — otherwise a
    // conversation past 200 messages would always render the same stuck,
    // oldest slice with no recent messages ever visible.
    prisma.message.findMany({
      where: {
        conversationId: id,
        moderationStatus: { not: "REMOVED" },
        NOT: { deletedForUserIds: { has: me.id } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        // A shared checklist message (src/lib/shopping-list.ts): its rows, in order.
        checklist: CHECKLIST_SELECT,
        // A Lost in Translation card: where the game stands, nothing more.
        lostInTranslationGame: LIT_CARD_SELECT,
        reactions: { select: { emoji: true, userId: true } },
        corrections: { include: { author: { select: { id: true, name: true } } } },
        story: {
          select: {
            id: true,
            mediaType: true,
            mediaUrl: true,
            mediaThumbnailUrl: true,
            embedProvider: true,
            embedId: true,
            caption: true,
          },
        },
        replyTo: {
          select: {
            id: true,
            content: true,
            mediaType: true,
            deletedForEveryoneAt: true,
            sender: { select: { id: true, name: true } },
          },
        },
      },
    }),
  ]);
  // Never a raw chat file URL or key in the page: route paths instead (src/lib/chat-media-client-message.ts).
  const messages = toClientMessages(recentMessages.reverse());

  return (
    <ChatOptionsProvider>
    <div className="mx-auto max-w-2xl px-4 py-6">
      <ScreenshotContextTracker context={{ type: "conversation", id }} />
      {hidden && <HiddenRelock />}
      <BackButton fallbackHref="/messages" label={t.back} />
      {/* Wraps: a group's title takes its own full-width line on phones and the
          action buttons drop below it (never squeezing the name or overflowing
          the viewport); from sm up they share the row when there is room. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
        {conversation.isGroup ? (
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-auto sm:min-w-[12rem]">
            <GroupNameEditor
              conversationId={id}
              name={conversationLabel}
              canEdit={conversation.createdById === me.id}
            />
          </div>
        ) : other ? (
          <UserLink
            userId={other.id}
            name={other.name}
            username={other.username}
            avatarUrl={other.avatarUrl}
            avatarSize={32}
            className="text-lg font-semibold"
          />
        ) : (
          <h1 dir="auto" className="text-lg font-semibold">{conversationLabel}</h1>
        )}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {!conversation.isGroup && other && (
            <CallButton calleeId={other.id} calleeName={other.name} calleeAvatarUrl={other.avatarUrl} currentUserId={me.id} />
          )}
          <ChatOptionsMenu conversationId={id} isGroup={conversation.isGroup} hidden={hidden} />
          {conversation.isGroup && (
            <>
              {conversation.createdById === me.id && (
                <GroupDiscoverableToggle
                  conversationId={id}
                  discoverable={conversation.discoverable}
                />
              )}
              {/* The link lets non-members ask to join, which only a discoverable group allows. */}
              {conversation.discoverable && <CopyInviteLinkButton conversationId={id} />}
              <LeaveGroupButton conversationId={id} />
              {(conversation.createdById === me.id || me.isAdmin) && (
                <DeleteGroupButton conversationId={id} isAdminOverride={conversation.createdById !== me.id} />
              )}
            </>
          )}
        </div>
      </div>
      {conversation.isGroup && (
        <div className="mt-3 flex flex-wrap items-start gap-2">
          <GroupMembersButton members={members} />
          {conversation.createdById === me.id && (
            <AddGroupMembersButton conversationId={id} candidates={memberCandidates} />
          )}
        </div>
      )}
      {pendingRequests.length > 0 && (
        <div className="mt-4">
          <JoinRequestList
            requests={pendingRequests.map((r) => ({ id: r.id, name: r.user.name ?? t.fallback.unknown }))}
          />
        </div>
      )}
      {pendingConnection && other && (
        <div className="mt-4">
          <ConnectionRequestBanner
            connectionId={pendingConnection.id}
            otherName={other.name ?? t.fallback.someone}
            iAmRequester={pendingConnection.requesterId === me.id}
          />
        </div>
      )}
      <div className="mt-4">
        <ChatThread
          conversationId={id}
          initialMessages={messages}
          currentUserId={me.id}
          isGroup={conversation.isGroup}
          conversationLabel={conversationLabel}
          members={members}
          viewOnceAvailable={!conversation.isGroup && isViewOnceConfigured()}
          privateMediaInSecretChats={!conversation.isGroup && newChatMediaGoesPrivate(chatMediaPrivateMode(), { secret: true }, isChatBucketConfigured())}
          gifts={giftsProp}
          lostInTranslation={lostInTranslation}
          draftSurvivesReload={!hidden}
        />
      </div>
    </div>
    </ChatOptionsProvider>
  );
}
