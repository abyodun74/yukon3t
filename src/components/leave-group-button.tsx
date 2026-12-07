"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { leaveGroup } from "@/app/actions/messages";
import { useMessagesText } from "@/components/messages-text";
import { finishFormAt } from "@/lib/finish-navigation";

export function LeaveGroupButton({ conversationId }: { conversationId: string }) {
  const [isPending, startTransition] = useTransition();
  // Set once a leave has answered "done": a second answer (double tap) must not step back a second time.
  const finishedRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const router = useRouter();
  const t = useMessagesText().t.group;

  // leaveGroup answers `{ finishedAt: "/messages" }`: a group opened from the inbox steps back to it rather than
  // stacking the inbox twice, anything else replaces (src/lib/back-navigation.ts, decideFinishNavigation). An error
  // answers nothing here, as before.
  function leave() {
    if (finishedRef.current) return;
    startTransition(async () => {
      const result = await leaveGroup(conversationId);
      if (!result || !("finishedAt" in result) || finishedRef.current) return;
      finishedRef.current = true;
      setFinishing(true);
      finishFormAt(router, result.finishedAt);
    });
  }

  return (
    <button
      type="button"
      disabled={isPending || finishing}
      onClick={leave}
      className="flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-danger hover:border-danger disabled:opacity-50"
    >
      <LogOut size={13} />
      {t.leave}
    </button>
  );
}
