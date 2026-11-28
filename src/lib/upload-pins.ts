// Storage keys of composer uploads that a post may be using, so the composer never deletes them itself
// (discardUpload in upload-client.ts skips them; the abandoned-upload sweep tracks them like any other upload).
//
// Why (2026-11, Sentry "media_upload_failed:post:timeout:timeout"): a post attempt whose outcome is unknown (its lease
// ran out, its createPost answer was lost, a 5xx) may have created the post on the server. The composer then hands
// the files back (releaseUploads) so a retry can reuse them, which also made them discardable again: removing the
// attachment from the restored draft, a newer failed draft replacing it, dismissing the failed card or closing the
// composer called discardUploads, which deleted the files the live post was showing.
//
// Decided from the fact of sending: submitCreatePost pins a request's keys synchronously right before its first try
// is sent. A key is pinned while any createPost request carrying it is in flight, and for good (the rest of the page's
// life) once one such request ended without proving that nothing was stored (anything but a refusal on its first and
// only try). So it sticks: a later attempt of the same draft that is refused outright, or that times out before
// sending, can't unpin what an earlier attempt may have posted. Uploads no createPost was ever sent with (the lease
// ran out while uploading or capturing a frame) stay discardable, so they don't pile up as orphans. Leaving a file
// behind is harmless (the upload sweep tracks it); deleting one a post uses is not.

const permanent = new Set<string>();
const inFlight = new Map<string, number>();

export function isUploadKeyPinned(key: string): boolean {
  return permanent.has(key) || (inFlight.get(key) ?? 0) > 0;
}

/** The keys of `keys` that are not pinned (the only ones a composer may still delete). */
export function unpinnedUploadKeys(keys: readonly string[]): string[] {
  return keys.filter((k) => !isUploadKeyPinned(k));
}

/**
 * Call right before a createPost request carrying `keys` is sent: they are pinned while it is in flight. `settle`
 * with whether its answer proves nothing was stored by it (a definitive refusal on its first try); otherwise they stay
 * pinned for good. A key another send or an earlier unknown outcome pinned stays pinned either way. Settling twice is
 * a no-op. Never throws.
 */
export function pinForCreatePost(keys: readonly string[]): { settle(nothingStored: boolean): void } {
  const list = [...new Set(keys.filter(Boolean))];
  for (const k of list) inFlight.set(k, (inFlight.get(k) ?? 0) + 1);
  let settled = false;
  return {
    settle(nothingStored: boolean) {
      if (settled) return;
      settled = true;
      for (const k of list) {
        const n = (inFlight.get(k) ?? 1) - 1;
        if (n > 0) inFlight.set(k, n);
        else inFlight.delete(k);
        if (!nothingStored) permanent.add(k);
      }
    },
  };
}

/** Tests only. */
export function resetUploadPinsForTests(): void {
  permanent.clear();
  inFlight.clear();
}
