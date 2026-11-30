"use client";

import { useEffect, useRef } from "react";
import { restoreReloadDraft } from "@/lib/reload-draft-stash";

/**
 * Puts back, once, the text this composer held when the "New version available" banner reloaded the page
 * (reload-draft-stash.ts). `key` must equal the composer field's `data-reload-draft`; `apply` gets the text only for
 * the same signed-in user, on the same page, within the stash's expiry.
 */
export function useReloadDraftRestore(key: string, apply: (text: string) => void) {
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });
  useEffect(() => restoreReloadDraft(key, (text) => applyRef.current(text)), [key]);
}
