"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { deleteGroupChat } from "@/app/actions/messages";
import { useMessagesText } from "@/components/messages-text";
import { finishFormAt } from "@/lib/finish-navigation";

/**
 * Creator or site admin: deletes the whole group, for every member —
 * distinct from LeaveGroupButton, which only removes the caller (and
 * reassigns ownership rather than deleting, unless they're the last one
 * left). Tap-to-confirm inline rather than a browser confirm() dialog,
 * matching this app's other destructive-action patterns (e.g. StoryViewer's
 * own delete confirm). `isAdminOverride` is the same flag delete-circle-
 * button.tsx uses: same action either way (deleteGroupChat now allows an
 * admin regardless of who created the group), just clearer copy so an
 * admin acting on someone else's group from /admin/groups knows what
 * they're about to do.
 */
export function DeleteGroupButton({
  conversationId,
  isAdminOverride = false,
}: {
  conversationId: string;
  isAdminOverride?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();
  // Set once a delete has answered "done": a second answer (double tap) must not step back a second time.
  const finishedRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const router = useRouter();
  // English on /admin/groups, which has no MessagesTextProvider above it.
  const t = useMessagesText().t.group;

  // deleteGroupChat answers `{ finishedAt: "/messages" }`: a group opened from the inbox steps back to it rather than
  // stacking the inbox twice; anything else (/admin/groups, a deep link) replaces with /messages, as the old redirect
  // did (src/lib/back-navigation.ts, decideFinishNavigation). Errors answer nothing here, as before.
  function remove() {
    if (finishedRef.current) return;
    startTransition(async () => {
      const result = await deleteGroupChat(conversationId);
      if (!result || !("finishedAt" in result) || finishedRef.current) return;
      finishedRef.current = true;
      setFinishing(true);
      finishFormAt(router, result.finishedAt);
    });
  }

  if (confirming) {
    return (
      <div className="flex items-center gap-1.5 rounded-lg border border-danger/40 bg-danger/5 px-2 py-1.5 text-xs">
        <span className="text-danger">
          {isAdminOverride ? t.deleteConfirmAdmin : t.deleteConfirm}
        </span>
        <button
          type="button"
          disabled={isPending || finishing}
          onClick={() => setConfirming(false)}
          className="rounded px-1.5 py-0.5 font-medium hover:bg-line disabled:opacity-50"
        >
          {t.cancel}
        </button>
        <button
          type="button"
          disabled={isPending || finishing}
          onClick={remove}
          className="rounded bg-danger px-1.5 py-0.5 font-medium text-white transition-transform active:scale-95 disabled:opacity-50"
        >
          {t.deleteAction}
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      className="flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-danger transition-transform hover:border-danger active:scale-95"
    >
      <Trash2 size={13} />
      {isAdminOverride ? t.deleteAdmin : t.delete}
    </button>
  );
}
