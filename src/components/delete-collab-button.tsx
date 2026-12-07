"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteCollabPost } from "@/app/actions/collab";
import { useCollabText } from "@/components/collab-text";
import { finishFormAt } from "@/lib/finish-navigation";

export function DeleteCollabButton({
  collabId,
  isAdminOverride = false,
}: {
  collabId: string;
  isAdminOverride?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();
  // Set once a delete has answered "done": a second answer (double tap) must not step back a second time.
  const finishedRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const router = useRouter();
  const t = useCollabText().t.delete;

  // deleteCollabPost answers `{ finishedAt: "/collab" }`: a Collab opened from the list steps back to it rather than
  // stacking the list twice, anything else replaces (src/lib/back-navigation.ts, decideFinishNavigation). Errors
  // answer nothing here, as before.
  function remove() {
    if (finishedRef.current) return;
    startTransition(async () => {
      const result = await deleteCollabPost(collabId);
      if (!result || !("finishedAt" in result) || finishedRef.current) return;
      finishedRef.current = true;
      setFinishing(true);
      finishFormAt(router, result.finishedAt);
    });
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-danger hover:border-danger"
      >
        {isAdminOverride ? t.openAdmin : t.open}
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-foreground-soft">
        {isAdminOverride ? t.confirmAdmin : t.confirm}
      </span>
      <button
        type="button"
        disabled={isPending || finishing}
        onClick={remove}
        className="rounded-md bg-danger px-2.5 py-1 font-medium text-white disabled:opacity-50"
      >
        {t.action}
      </button>
      <button
        type="button"
        disabled={isPending || finishing}
        onClick={() => setConfirming(false)}
        className="rounded-md border border-line px-2.5 py-1 disabled:opacity-50"
      >
        {t.cancel}
      </button>
    </div>
  );
}
