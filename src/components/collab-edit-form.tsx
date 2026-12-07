"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { updateCollabPost } from "@/app/actions/collab";
import { CollabSubmitButton } from "@/components/collab-submit-button";
import { finishFormAt } from "@/lib/finish-navigation";

/**
 * The Collab edit form (/collab/<id>/edit). Every refusal and `?error=` return redirects (replace) from
 * updateCollabPost itself; a saved edit answers `{ finishedAt: "/collab/<id>" }`, the Collab this form was opened
 * from, and finishFormAt steps back to it rather than stacking it twice, or replaces when it wasn't opened from there
 * (src/lib/back-navigation.ts, decideFinishNavigation). The fields are rendered by the page.
 */
export function CollabEditForm({
  collabId,
  label,
  pendingLabel,
  children,
}: {
  collabId: string;
  label: string;
  pendingLabel: string;
  children: ReactNode;
}) {
  // Set once a submit has answered "done": a second answer (double submit, retry) must not step back a second time.
  const finishedRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const router = useRouter();

  async function submit(formData: FormData) {
    if (finishedRef.current) return;
    const result = await updateCollabPost(collabId, formData);
    if (!result?.finishedAt || finishedRef.current) return;
    finishedRef.current = true;
    setFinishing(true);
    finishFormAt(router, result.finishedAt);
  }

  return (
    <form action={submit} className="mt-6 space-y-4">
      {children}
      <CollabSubmitButton label={label} pendingLabel={pendingLabel} finishing={finishing} />
    </form>
  );
}
