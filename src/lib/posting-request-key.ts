// One clientRequestId per user-initiated submission. The key is stable across automatic retries and manual retries of
// the SAME unedited attempt (so a lost answer never makes a second item) and is thrown away when the item is posted,
// the composer is reopened or reset, a new file is picked, or the content is edited (so posting the same clip and
// caption again, or after deleting the first, is a new item and never gets the old one back as "success").
export type KeptRequestKey = { fingerprint: string; id: string };

/** The key to send for `fingerprint`: the kept one only if it was made for exactly this content, else a fresh one. */
export function requestKeyFor(kept: KeptRequestKey | null | undefined, fingerprint: string, makeId: () => string): KeptRequestKey {
  return kept && kept.fingerprint === fingerprint ? kept : { fingerprint, id: makeId() };
}
