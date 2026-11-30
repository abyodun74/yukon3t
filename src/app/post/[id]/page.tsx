import { notFound } from "next/navigation";
import { getOnboardedUserOrRedirect } from "@/lib/page-guards";
import { prisma } from "@/lib/prisma";
import { PostCard } from "@/components/post-card";
import { CommentComposer } from "@/components/comment-composer";
import { CommentList } from "@/components/comment-list";
import { BackButton } from "@/components/back-button";
import { ScreenshotContextTracker } from "@/components/screenshot-context-tracker";
import { postCardInclude, attachViewerState } from "@/lib/post-card-data";
import { isCircleAdmin, getCircleMembership } from "@/lib/circle-permissions";
import { getVisiblePostsWhere } from "@/lib/post-visibility";
import { canSeeCircleContent } from "@/lib/circle-visibility";
import { loadPostComments } from "@/lib/comments-data";
import { getDictionary } from "@/lib/i18n/server";
import { CircleEventPanel } from "@/components/circle-event-panel";
import { loadCircleEventPanel } from "@/lib/circle-events-data";

export default async function PostDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await getOnboardedUserOrRedirect();
  const { id } = await params;

  const post = await prisma.post.findUnique({
    where: { id },
    // postCardInclude's author select: exactly the fields the card shows, never the whole User row.
    include: postCardInclude,
  });

  if (!post) notFound();

  const isOwnPost = post.authorId === me.id;
  if (post.moderationStatus !== "PUBLISHED" && !isOwnPost && !me.isAdmin) {
    notFound();
  }

  // Reuses the feed's exact visibility rules (Circle membership, blocked
  // users, HIDDEN, postsVisibility) rather than a separate hand-rolled check
  // here — a prior version of this page only checked postsVisibility/
  // connections and never verified Circle membership at all, letting anyone
  // signed in view a private Circle's posts (and their comments) just by
  // knowing the post id, e.g. from a notification or share link.
  // Site admins keep their moderation view of any post (a reported one included). Everyone else, the author included,
  // goes through getVisiblePostsWhere, which also hides a post in (or a repost of one in) a PRIVATE Circle the viewer
  // isn't a member of: to a non-member that Circle and everything in it doesn't exist (lib/circle-visibility.ts). The
  // author still sees their own post while moderation holds it, unless it's in a PRIVATE Circle they have left.
  let canView = me.isAdmin;
  if (!canView) {
    const visible = await prisma.post.findFirst({
      where: { id, ...(await getVisiblePostsWhere(me.id)) },
      select: { id: true },
    });
    canView = Boolean(visible);
  }
  if (!canView && isOwnPost && post.moderationStatus !== "PUBLISHED") {
    canView =
      !post.circleId ||
      canSeeCircleContent(
        { visibility: post.circle?.visibility ?? "PRIVATE" },
        !!(await getCircleMembership(post.circleId, me.id)),
      );
  }
  if (!canView) notFound();

  // Everything below only needs the post itself (already checked visible above), so it is loaded at once.
  const loadCanModerate = async () => {
    if (!post.circleId) return false;
    // Independent of each other — membership doesn't need circle, only
    // isCircleAdmin below does — so fetched together instead of in sequence.
    const [circle, membership] = await Promise.all([
      prisma.circle.findUnique({ where: { id: post.circleId }, select: { createdById: true } }),
      getCircleMembership(post.circleId, me.id),
    ]);
    return circle ? isCircleAdmin(circle, membership, me) : false;
  };
  const [[postWithState], { comments }, canModerate, eventPanel, dictionary] = await Promise.all([
    attachViewerState([post], me.id),
    // Flat, not one level deep — chain comments nest to arbitrary depth, so
    // the tree is built client-side (buildCommentTree) from this list rather
    // than via a fixed-depth Prisma include. REMOVED (hidden) comments are
    // still fetched so their placeholder can hold the thread together; FLAGGED
    // ones (pending automated-moderation review) are excluded, same as before.
    loadPostComments(id, me.id),
    loadCanModerate(),
    // A Circle event: calendar, repeat, nudge and the bring list under the card (null for anything else).
    post.circleId && post.eventAt ? loadCircleEventPanel(id, me) : null,
    getDictionary(),
  ]);
  const commentsText = dictionary.ui.comments;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <BackButton />
      <ScreenshotContextTracker context={{ type: "post", id }} />

      <PostCard
        post={postWithState}
        viewerId={me.id}
        viewerIsAdmin={me.isAdmin}
        hideEventDetails={!!eventPanel}
        fullText
      />
      {eventPanel && <CircleEventPanel data={eventPanel} />}

      <div className="mt-6">
        <h2
          className="text-sm font-semibold uppercase tracking-wide text-foreground-soft rtl:tracking-normal"
        >
          {commentsText.heading}
        </h2>
        <CommentComposer postId={id} keepDraftOnReload />
        <CommentList
          comments={comments}
          postId={id}
          postAuthorId={post.authorId}
          viewerId={me.id}
          viewerIsAdmin={me.isAdmin}
          canModerate={canModerate}
        />
      </div>
    </div>
  );
}
