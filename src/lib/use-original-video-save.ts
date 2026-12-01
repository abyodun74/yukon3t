"use client";

import { useEffect, useState } from "react";
import { getOriginalVideoSave, type VideoSaveTarget } from "@/app/actions/video-save";

// One answer per post/message per page session: whether an older video counts as a Muse copy can't change later
// (a copy is never older than its Muse), so it is asked once however often the viewer re-renders or reopens.
const answers = new Map<string, Promise<boolean>>();

/** Server-decided, fail-closed: true only when getOriginalVideoSave said so. Exported for tests. */
export function askOriginalVideoSave(target: VideoSaveTarget): Promise<boolean> {
  const key = `${target.kind}:${target.id}`;
  let answer = answers.get(key);
  if (!answer) {
    answer = getOriginalVideoSave(target).then(
      (r) => r.allowed === true,
      () => false,
    );
    answers.set(key, answer);
    // A failed request (offline, a stale build) is asked again next time rather than remembered.
    void answer.then((allowed) => {
      if (!allowed) answers.delete(key);
    });
  }
  return answer;
}

/**
 * Whether the original file of this video may be saved (the viewer's Save button, the native controls' download).
 * False until the server answers yes, for no target, and on any failure: a Muse copy is never offered unbranded.
 */
export function useOriginalVideoSave(target: VideoSaveTarget | null): boolean {
  const kind = target?.kind;
  const id = target?.id;
  const [allowed, setAllowed] = useState<{ key: string; value: boolean } | null>(null);
  useEffect(() => {
    if (!kind || !id) return;
    let live = true;
    void askOriginalVideoSave({ kind, id }).then((value) => {
      if (live) setAllowed({ key: `${kind}:${id}`, value });
    });
    return () => {
      live = false;
    };
  }, [kind, id]);
  return Boolean(kind && id && allowed?.key === `${kind}:${id}` && allowed.value);
}
