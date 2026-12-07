"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { respondToCircleInvite } from "@/app/actions/circles";
import { useCirclesText } from "@/components/circles-text";
import { finishFormAt } from "@/lib/finish-navigation";
import { aroundPlaceholder } from "@/lib/i18n/locales";

/**
 * Shown on a Circle's page to a non-member with a standing CircleInvite to it, PUBLIC or PRIVATE: accept (become a
 * member) or decline.
 */
export function CircleInviteResponse({
  inviteId,
  inviterName,
  visibility,
}: {
  inviteId: string;
  inviterName: string | null;
  visibility: "PUBLIC" | "PRIVATE";
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Set once a PRIVATE decline is done: a second tap must not step back (or replace) a second time.
  const finishedRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const router = useRouter();
  const t = useCirclesText().t.inviteResponse;
  const [before, after] = aroundPlaceholder(t.text, "name");

  function respond(accept: boolean) {
    if (finishedRef.current) return;
    startTransition(async () => {
      setError(null);
      const result = await respondToCircleInvite(inviteId, accept);
      if (result.error) {
        // invite_expired: the inviter can no longer invite, so the invite was withdrawn.
        setError(
          result.error === "unavailable" || result.error === "invite_expired"
            ? t.unavailable
            : result.error === "rate_limited"
              ? t.rateLimited
              : accept
              ? t.acceptError
              : t.declineError,
        );
        // not_found: answered or cancelled meanwhile — the refresh shows the page as it now is (the Circle if they're in,
        // otherwise the 404 a PRIVATE Circle is to a non-member). invite_expired keeps the message on screen instead:
        // a refresh would replace a PRIVATE Circle's page with that 404 and no explanation.
        if (result.error === "not_found") router.refresh();
        return;
      }
      // Declined a PRIVATE Circle's invite: the Circle no longer exists for them (lib/circle-visibility.ts), so back to
      // the Circles list. A PUBLIC one stays open to them (they can still join it any time); only the prompt goes.
      // The list: a step back when the Circle was opened from it (a replace would leave [/circles, /circles]), else a
      // replace (src/lib/back-navigation.ts, decideFinishNavigation).
      if (accept || visibility === "PUBLIC") {
        router.refresh();
        return;
      }
      if (finishedRef.current) return;
      finishedRef.current = true;
      setFinishing(true);
      finishFormAt(router, "/circles");
    });
  }

  return (
    <div className="mt-8 rounded-xl border border-accent/40 bg-accent/5 p-4">
      <p className="text-sm">
        {before}
        <bdi className="font-semibold">{inviterName ?? t.someone}</bdi>
        {after}
      </p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={isPending || finishing}
          onClick={() => respond(true)}
          className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-accent-ink disabled:opacity-50"
        >
          {t.accept}
        </button>
        <button
          type="button"
          disabled={isPending || finishing}
          onClick={() => respond(false)}
          className="rounded-lg border border-line px-4 py-2.5 text-sm disabled:opacity-50"
        >
          {t.decline}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
