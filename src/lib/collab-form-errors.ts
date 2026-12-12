/**
 * Which inputs of the "post a collaboration" form failed, as a short list of field names that travels in the
 * `?fields=` query of the error redirect and is also produced by the browser's own pre-submit check. Pure and
 * client-safe. The names are an allowlist, in the order the inputs appear on the page (that order decides which
 * one gets focus first); anything else in a query string is dropped.
 */
export const COLLAB_FORM_FIELDS = [
  "title",
  "type",
  "countries",
  "inviteeIds",
  "scheduleDays",
  "scheduleTime",
  "description",
] as const;

export type CollabFormField = (typeof COLLAB_FORM_FIELDS)[number];

const FIELD_SET: ReadonlySet<string> = new Set(COLLAB_FORM_FIELDS);

/** Zod paths that belong to a visible input other than the one with the same name (a bad Circle id is the invite pickers' problem). */
const PATH_ALIASES: Record<string, CollabFormField> = {
  circleIds: "inviteeIds",
  visibility: "inviteeIds",
  worldwide: "countries",
};

function sortByFormOrder(fields: Iterable<CollabFormField>): CollabFormField[] {
  const found = new Set(fields);
  return COLLAB_FORM_FIELDS.filter((f) => found.has(f));
}

/** Maps zod issues to the allowlisted field names, deduplicated and in form order. */
export function collabFieldsFromIssues(issues: readonly { path: readonly PropertyKey[] }[]): CollabFormField[] {
  const found = new Set<CollabFormField>();
  for (const issue of issues) {
    const head = issue.path[0];
    if (typeof head !== "string") continue;
    if (FIELD_SET.has(head)) found.add(head as CollabFormField);
    else if (Object.hasOwn(PATH_ALIASES, head)) found.add(PATH_ALIASES[head]);
  }
  return sortByFormOrder(found);
}

export type CollabFormValues = {
  title: string;
  description: string;
  type: string;
  worldwide: boolean;
  countries: readonly string[];
  visibility: string;
  inviteeIds: readonly string[];
  circleIds: readonly string[];
  scheduleDays: readonly unknown[];
  scheduleTime: string;
};

/** The browser-side pre-check: the same rules as collabPostSchema (validations.ts), which stays the source of truth. */
export function validateCollabFormValues(v: CollabFormValues): CollabFormField[] {
  const bad = new Set<CollabFormField>();
  const title = v.title.trim();
  const description = v.description.trim();
  if (title.length < 5 || title.length > 100) bad.add("title");
  if (v.type.trim().length < 2) bad.add("type");
  if (!v.worldwide && v.countries.length === 0) bad.add("countries");
  if (v.visibility === "PRIVATE" && v.inviteeIds.length === 0 && v.circleIds.length === 0) bad.add("inviteeIds");
  const hasDays = v.scheduleDays.length > 0;
  const hasTime = v.scheduleTime !== "";
  if (hasDays && !hasTime) bad.add("scheduleTime");
  if (hasTime && !hasDays) bad.add("scheduleDays");
  if (description.length < 20 || description.length > 2000) bad.add("description");
  return sortByFormOrder(bad);
}
