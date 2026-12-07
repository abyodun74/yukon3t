import { getOnboardedUserOrRedirect } from "@/lib/page-guards";
import { prisma } from "@/lib/prisma";
import { ConnectionsTabs } from "@/components/connections-tabs";
import { getInitialAcceptedConnections } from "@/app/actions/connections";
import { ConnectionsFindPeopleFab } from "@/components/connections-find-people-fab";
import { BackButton } from "@/components/back-button";
import { getHiddenPeerIds } from "@/lib/hidden-chats";
import { getDictionary } from "@/lib/i18n/server";
import { GuestGatedScreen } from "@/components/guest-preview";

// Each of the three lists below is its own unbounded query — a long-time
// user with dozens/hundreds of connections would otherwise turn this into
// an ever-growing single page. Paginated independently, same cursor
// pagination as the Home feed, auto-loading further pages as the viewer
// scrolls (see src/lib/use-infinite-scroll.ts) instead of a tap-to-load
// "Load more" link.
const PAGE_SIZE = 20;

export default async function ConnectionsPage() {
  const me = await getOnboardedUserOrRedirect();
  // Members only: a guest preview session (src/lib/guest-preview.ts) sees why, and how to join.
  if (me.isGuestPreview) return <GuestGatedScreen kind="connections" />;
  const t = (await getDictionary()).pages.connections;

  // People whose 1:1 chat I've hidden don't appear in any of my three lists or their counts.
  const hiddenPeerIds = await getHiddenPeerIds(me.id);
  const incomingWhere = { targetId: me.id, status: "PENDING" as const, requesterId: { notIn: hiddenPeerIds } };
  const outgoingWhere = { requesterId: me.id, status: "PENDING" as const, targetId: { notIn: hiddenPeerIds } };

  const [incoming, outgoing, connected, incomingCount, outgoingCount] = await Promise.all([
    prisma.connection.findMany({
      where: incomingWhere,
      include: { requester: { select: { id: true, name: true, username: true, avatarUrl: true, trustBand: true, lastSeenAt: true } } },
      orderBy: { createdAt: "desc" },
      take: PAGE_SIZE,
    }),
    prisma.connection.findMany({
      where: outgoingWhere,
      include: { target: { select: { id: true, name: true, username: true, avatarUrl: true, trustBand: true, lastSeenAt: true } } },
      orderBy: { createdAt: "desc" },
      take: PAGE_SIZE,
    }),
    // Ordered by most recent DM activity (not respondedAt) — see
    // getInitialAcceptedConnections in actions/connections.ts, also used
    // by the "Connected" tab's own auto-load-more.
    getInitialAcceptedConnections(),
    // Exact counts for the tab pills — initialItems.length is capped at
    // PAGE_SIZE and would silently undercount past the first page.
    prisma.connection.count({ where: incomingWhere }),
    prisma.connection.count({ where: outgoingWhere }),
  ]);

  const incomingHasMore = incoming.length === PAGE_SIZE;
  const sentHasMore = outgoing.length === PAGE_SIZE;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 space-y-6">
      <div>
        {/* Always Home, not history-back: Connections is opened from the
            header on any screen, so history could land somewhere unrelated. */}
        <BackButton fallbackHref="/home" />
        <h1 className="text-2xl font-semibold">{t.title}</h1>
      </div>

      <ConnectionsTabs
        connected={connected}
        incoming={{ items: incoming, hasMore: incomingHasMore, count: incomingCount }}
        sent={{ items: outgoing, hasMore: sentHasMore, count: outgoingCount }}
        currentUserId={me.id}
        labels={t}
      />
      <ConnectionsFindPeopleFab label={t.findPeople} />
    </div>
  );
}
