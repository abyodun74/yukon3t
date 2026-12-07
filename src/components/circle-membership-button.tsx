"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { joinCircle, leaveCircle } from "@/app/actions/circles";
import { useCirclesText } from "@/components/circles-text";
import { finishFormAt } from "@/lib/finish-navigation";

/**
 * Join / Leave / Accept invite. With a standing invite (PUBLIC or PRIVATE Circle) the button reads "Accept invite" and
 * joinCircle accepts it, so its inviter hears it as an accepted invite. A PRIVATE Circle is invite-only
 * (lib/circle-visibility.ts): a non-member only ever sees one with a standing invite. There is no "request to join" any
 * more, so a private non-member without an invite gets no button at all (the page itself is a 404 for them), and
 * leaving one goes back to the Circles list.
 */
export function CircleMembershipButton({
  circleId,
  isMember,
  isOwner,
  visibility,
  hasPendingInvite = false,
}: {
  circleId: string;
  isMember: boolean;
  isOwner: boolean;
  visibility: "PUBLIC" | "PRIVATE";
  /** A standing invite to this Circle (loadStandingCircleInvites): joinCircle then accepts it. */
  hasPendingInvite?: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Set once leaving a PRIVATE Circle is done: a second tap must not step back (or replace) a second time.
  const finishedRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const router = useRouter();
  const t = useCirclesText().t.membership;

  if (isOwner) {
    return (
      <span className="rounded-lg border border-line px-4 py-1.5 text-sm text-foreground-soft">
        {t.owner}
      </span>
    );
  }

  if (!isMember && visibility === "PRIVATE" && !hasPendingInvite) return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <button data-guest-block
        type="button"
        disabled={isPending || finishing}
        onClick={() => {
          if (finishedRef.current) return;
          startTransition(async () => {
            setError(null);
            if (isMember) {
              await leaveCircle(circleId);
              // A PRIVATE Circle no longer exists for someone who just left it: its page would now be a 404. Back to the
              // Circles list: a step back when the Circle was opened from it (a replace would leave [/circles, /circles]),
              // else a replace (src/lib/back-navigation.ts, decideFinishNavigation).
              if (visibility === "PRIVATE") {
                if (finishedRef.current) return;
                finishedRef.current = true;
                setFinishing(true);
                finishFormAt(router, "/circles");
                return;
              }
            } else {
              const result = await joinCircle(circleId);
              if (result.error === "rate_limited") {
                setError(t.rateLimited);
                return;
              }
              // invite_expired / unavailable: the invite can't be used any more. Said here rather than refreshed: for a
              // PRIVATE Circle a refresh would replace the page with its 404 and no explanation.
              if (result.error === "invite_expired" || result.error === "unavailable") {
                setError(t.unavailable);
                return;
              }
              if (result.error && result.error !== "not_found") {
                setError(t.error);
                return;
              }
            }
            router.refresh();
          });
        }}
        className="rounded-lg border border-line px-4 py-1.5 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
      >
        {isMember ? t.leave : hasPendingInvite ? t.acceptInvite : t.join}
      </button>
      {error && <p role="alert" className="max-w-60 text-end text-xs text-danger">{error}</p>}
    </div>
  );
}
