"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { requestConnection, startDirectMessage } from "@/app/actions/connections";
import { useFeedText } from "@/components/feed-text";
import type { ConnectionStatus } from "@/lib/engagement-status";

/**
 * Starts (or jumps straight to) a DM with someone the caller isn't
 * connected to yet — a "message request", not a full Connect flow. Shown
 * alongside Connect in every non-accepted state so messaging never has to
 * wait on an accepted connection; the recipient gets the usual "wants to
 * connect" prompt inside the conversation itself (see ChatThread).
 */
function MessageRequestButton({ targetId }: { targetId: string }) {
  return (
    <StartDirectMessageButton
      targetId={targetId}
      className="rounded-md border border-line px-3 py-2 text-xs font-medium hover:border-accent hover:text-accent disabled:opacity-50"
    />
  );
}

/**
 * "Message" for someone the caller has no 1:1 chat with yet (findDirectConversationIds found none: there may still be
 * a group chat the two share, which is never what this opens). startDirectMessage reuses a 1:1 that appeared meanwhile,
 * else starts one. Also used for accepted connections without a 1:1 (here and on /connections).
 */
export function StartDirectMessageButton({
  targetId,
  className,
  label,
}: {
  targetId: string;
  className: string;
  label?: string;
}) {
  const { t } = useFeedText();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState(false);

  return (
    <div className="flex items-center gap-2">
      <button data-guest-block
        type="button"
        disabled={isPending}
        onClick={() => {
          setError(false);
          startTransition(async () => {
            const result = await startDirectMessage(targetId);
            if (result.error || !result.conversationId) {
              setError(true);
              return;
            }
            router.push(`/messages/${result.conversationId}`);
          });
        }}
        className={className}
      >
        {label ?? t.people.message}
      </button>
      {error && <span role="alert" className="text-xs text-danger">{t.people.chatFailed}</span>}
    </div>
  );
}

export function ConnectButton({
  targetId,
  openToIntents,
  status,
  isRequester,
  conversationId,
}: {
  targetId: string;
  openToIntents: string[];
  status?: ConnectionStatus;
  isRequester?: boolean;
  conversationId?: string | null;
}) {
  const { t } = useFeedText();
  const [selected, setSelected] = useState(openToIntents[0] ?? "FRIENDSHIP");
  const [localStatus, setLocalStatus] = useState<"idle" | "sent" | "connected" | "error">("idle");
  const [isPending, startTransition] = useTransition();

  if (status === "ACCEPTED" || localStatus === "connected") {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-success">{t.people.connected}</span>
        {conversationId ? (
          <Link
            href={`/messages/${conversationId}`}
            className="rounded-md bg-accent px-3 py-2 text-xs font-medium text-accent-ink"
          >
            {t.people.message}
          </Link>
        ) : (
          <StartDirectMessageButton
            targetId={targetId}
            className="rounded-md bg-accent px-3 py-2 text-xs font-medium text-accent-ink disabled:opacity-50"
          />
        )}
      </div>
    );
  }

  if (status === "PENDING" && isRequester) {
    return (
      <div className="flex items-center gap-2">
        <p className="text-xs text-foreground-soft">{t.people.requestSent}</p>
        <MessageRequestButton targetId={targetId} />
      </div>
    );
  }

  if (status === "PENDING" && !isRequester) {
    return (
      <div className="flex items-center gap-2">
        <Link href="/connections" className="text-xs font-medium text-accent hover:underline">
          {t.people.wantsToConnect}
        </Link>
        <MessageRequestButton targetId={targetId} />
      </div>
    );
  }

  if (localStatus === "sent") {
    return (
      <div className="flex items-center gap-2">
        <p className="text-xs text-success">{t.people.requestSent}</p>
        <MessageRequestButton targetId={targetId} />
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={`connect-intent-${targetId}`} className="sr-only">
        {t.people.connectAs}
      </label>
      <select
        id={`connect-intent-${targetId}`}
        value={selected}
        onChange={(e) => setSelected(e.target.value)}
        className="rounded-md border border-line bg-surface px-2 py-2 text-xs"
      >
        {openToIntents.map((tag) => (
          <option key={tag} value={tag}>
            {(t.intents as Record<string, string>)[tag] ?? tag}
          </option>
        ))}
      </select>
      <button data-guest-block
        type="button"
        disabled={isPending}
        onClick={() => {
          const fd = new FormData();
          fd.set("targetId", targetId);
          fd.set("intentTag", selected);
          startTransition(async () => {
            const result = await requestConnection(fd);
            setLocalStatus(
              result.error === "already_connected" ? "connected" : result.error ? "error" : "sent",
            );
          });
        }}
        className="rounded-md bg-accent px-3 py-2 text-xs font-medium text-accent-ink disabled:opacity-50"
      >
        {t.people.connect}
      </button>
      {localStatus === "error" && <span role="alert" className="text-xs text-danger">{t.people.connectFailed}</span>}
      <MessageRequestButton targetId={targetId} />
    </div>
  );
}
