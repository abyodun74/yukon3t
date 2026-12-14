"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CollabCountriesField } from "@/components/collab-countries-field";
import { CollabFieldError, CollabFormErrorsProvider, collabInvalidProps } from "@/components/collab-form-errors";
import { CollabScheduleField } from "@/components/collab-schedule-field";
import { useCollabText } from "@/components/collab-text";
import { CollabVisibilityField } from "@/components/collab-visibility-field";
import { MultiSelect } from "@/components/multi-select";
import {
  COLLAB_FORM_FIELDS,
  validateCollabFormValues,
  type CollabFormValues,
  type CollabFormField,
} from "@/lib/collab-form-errors";
import { byCode, format } from "@/lib/i18n/locales";
import { newClientRequestId } from "@/lib/client-request-id";
import { submitCreateCollab, type PostingStatus } from "@/lib/posting-client";
import { useReloadHold } from "@/lib/stale-build-client";
import { isQueueableCode } from "@/lib/post-outbox";
import { collabEnqueueInput } from "@/lib/post-outbox-enqueue";
import { isDeviceOffline, sendLater } from "@/lib/post-outbox-client";
import { replaceUnlessOffline } from "@/lib/offline-safe-router";
import { useStoryUploadText } from "@/components/story-upload-text";
import { useNetworkQuality } from "@/lib/network-quality-client";

/** Inputs to try, in order, when taking the person to a failed field; the wrapper div is the last resort (it can only be scrolled to). */
const FOCUS_IDS: Record<CollabFormField, string[]> = {
  title: ["collab-title"],
  type: ["collab-type"],
  countries: ["collab-countries", "collab-worldwide"],
  inviteeIds: ["collab-invitees", "collab-circles", "collab-visibility-private"],
  scheduleDays: ["collab-schedule-days"],
  scheduleTime: ["collab-schedule-time"],
  description: ["collab-description"],
};

/** Editing one of these native inputs clears the matching field's flag until the next submit. */
const FIELD_OF_INPUT: Record<string, CollabFormField> = {
  title: "title",
  description: "description",
  worldwide: "countries",
  visibility: "inviteeIds",
  scheduleDays: "scheduleDays",
  scheduleTime: "scheduleTime",
};

function readValues(form: HTMLFormElement): CollabFormValues & { visibility: "PUBLIC" | "PRIVATE" } {
  const data = new FormData(form);
  const text = (name: string) => (typeof data.get(name) === "string" ? (data.get(name) as string) : "");
  const list = (name: string) => data.getAll(name).filter((v): v is string => typeof v === "string");
  return {
    title: text("title"),
    description: text("description"),
    type: text("type"),
    worldwide: data.get("worldwide") === "on",
    countries: list("countries"),
    visibility: text("visibility") === "PRIVATE" ? "PRIVATE" : "PUBLIC",
    inviteeIds: list("inviteeIds"),
    circleIds: list("circleIds"),
    scheduleDays: list("scheduleDays").map(Number),
    scheduleTime: text("scheduleTime"),
  };
}

/**
 * The create form for /collab/new. A failed submit is shown three ways: a banner naming the fields, a message under
 * each one (aria-invalid + error border) and focus on the first. The list comes from the server (its `invalid` answer
 * names the fields, so the server stays the source of truth) or from the same rules run here before submitting.
 *
 * It posts to POST /api/collab (posting-client.ts) instead of a Server Action: its own timeout per try, quiet retries on
 * network trouble / 5xx / a limiter's "not yet", and one clientRequestId per set of field values, so a repeat after a
 * lost answer returns the Collab already made instead of a second one. The form stays mounted on a failure, so what
 * was typed is simply still there. A success replaces this page with the new Collab.
 */
export function CollabCreateForm({
  typeOptions,
  inviteeCandidates,
  circleCandidates,
}: {
  typeOptions: { value: string; label: string }[];
  inviteeCandidates: { value: string; label: string }[];
  circleCandidates: { value: string; label: string }[];
}) {
  const { locale, t: collab } = useCollabText();
  const t = collab.form;
  const { t: outboxText } = useStoryUploadText();
  const offline = useNetworkQuality() === "offline";
  const router = useRouter();
  const [invalid, setInvalid] = useState<CollabFormField[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [postingNote, setPostingNote] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ field: CollabFormField; n: number } | null>(null);
  // One key per set of field values: changed values are a different submission, the same values a retry of one.
  const requestKeyRef = useRef<{ fingerprint: string; id: string } | null>(null);
  // A stale-build reload waits while the Collab is being posted.
  useReloadHold("work", posting);

  // After a failed submit: scroll to the first failing input and focus it. The effect runs after the flags render,
  // so aria-invalid and the message are already in place when a screen reader lands on it.
  useEffect(() => {
    if (!focusRequest) return;
    const ids = FOCUS_IDS[focusRequest.field];
    const target =
      ids.map((id) => document.getElementById(id)).find((el) => el !== null) ??
      document.getElementById(`collab-field-${focusRequest.field}`);
    if (!target) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
    target.focus({ preventScroll: true });
  }, [focusRequest]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (posting) return;
    setPostingNote(null);
    const form = e.currentTarget;
    const values = readValues(form);
    const bad = validateCollabFormValues(values);
    if (bad.length > 0) {
      // Stay on the page; nothing is sent.
      setInvalid(bad);
      setErrorCode(null);
      setFocusRequest((prev) => ({ field: bad[0], n: (prev?.n ?? 0) + 1 }));
      return;
    }
    setInvalid([]);
    setErrorCode(null);
    setPosting(true);
    try {
      const fingerprint = JSON.stringify(values);
      if (requestKeyRef.current?.fingerprint !== fingerprint) {
        requestKeyRef.current = { fingerprint, id: newClientRequestId() };
      }
      const fd = new FormData(form);
      const clientRequestId = requestKeyRef.current.id;
      fd.set("clientRequestId", clientRequestId);

      // Offline, or a try that failed for the connection: the post is saved on the device (src/lib/post-outbox.ts) and
      // sent by itself when the network is back, with this same clientRequestId (it can never be created twice).
      const saveForLater = async (): Promise<boolean> => {
        const saved = await sendLater(collabEnqueueInput(fd.entries(), String(fd.get("title") ?? ""), clientRequestId));
        if (!saved.ok) {
          setErrorCode(saved.code === "limit" ? "outbox_limit" : saved.code === "signed_out" ? "outbox_signed_out" : "other");
          setPosting(false);
          return false;
        }
        requestKeyRef.current = null;
        if (!replaceUnlessOffline(router, "/collab")) {
          // Offline a navigation's RSC fetch fails and Next falls back to a hard navigation (the offline page), which
          // would kill the outbox's hand-off of this Collab (offline-safe-router.ts). Stay: an empty form, the
          // "saved" line, and the outbox tray showing it waiting.
          form.reset();
          setPosting(false);
          setPostingNote(outboxText.outbox.saved);
        }
        return true;
      };
      if (isDeviceOffline()) {
        await saveForLater();
        return;
      }

      const result = await submitCreateCollab(fd, {
        onStatus: (status: PostingStatus | null) =>
          setPostingNote(status === "retrying" ? t.retrying : status === "waiting" ? t.waiting : null),
      });
      setPostingNote(null);
      if (!result.ok && isQueueableCode(result.code)) {
        await saveForLater();
        return;
      }
      if (result.ok && typeof result.json.collabId === "string") {
        requestKeyRef.current = null; // made: a later form never reuses this key
        // Stays "posting" (button disabled) until the new page replaces this one.
        router.replace(`/collab/${result.json.collabId}`);
        return;
      }
      const fields = result.ok ? [] : fieldsOf(result.json);
      if (!result.ok && result.code === "invalid" && fields.length > 0) {
        setInvalid(fields);
        setFocusRequest((prev) => ({ field: fields[0], n: (prev?.n ?? 0) + 1 }));
      } else {
        setErrorCode(result.ok ? "other" : result.code);
      }
      setPosting(false);
    } catch {
      setPostingNote(null);
      setErrorCode("other");
      setPosting(false);
    }
  }

  function onFieldChange(e: React.FormEvent<HTMLFormElement>) {
    const name = (e.target as HTMLInputElement).name;
    const field = Object.hasOwn(FIELD_OF_INPUT, name) ? FIELD_OF_INPUT[name] : undefined;
    if (field && invalid.includes(field)) setInvalid((prev) => prev.filter((f) => f !== field));
  }

  const flagged = new Set(invalid);
  const names = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(
    COLLAB_FORM_FIELDS.filter((f) => flagged.has(f)).map((f) => t.fieldLabels[f]),
  );
  // A server "invalid" that named fields is fully described by the field list; once those are fixed there is nothing to say.
  const bannerText =
    invalid.length > 0
      ? format(t.fixFields, { fields: names })
      : errorCode === "outbox_limit"
        ? outboxText.outbox.limit
        : errorCode === "outbox_signed_out"
          ? outboxText.outbox.signedOut
          : errorCode
            ? byCode(t.errors, errorCode)
            : null;

  const inputClass = (field: CollabFormField) =>
    `mt-1 w-full rounded-lg border bg-surface px-4 py-2.5 text-sm outline-none focus:border-accent ${
      flagged.has(field) ? "border-danger" : "border-line"
    }`;

  return (
    <CollabFormErrorsProvider value={flagged}>
      {bannerText && (
        <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-4 py-2 text-sm text-danger">
          {bannerText}
        </p>
      )}

      {offline && (
        <p role="status" className="mt-4 text-xs text-foreground-soft">
          {outboxText.outbox.offlineHint}
        </p>
      )}

      {/* noValidate: the checks above replace the browser's bubbles so every failure looks and reads the same. */}
      <form
        noValidate
        onSubmit={onSubmit}
        onChange={onFieldChange}
        className="mt-6 space-y-4"
      >
        <>
          <div id="collab-field-title">
            <label htmlFor="collab-title" className="block text-sm font-medium">
              {t.title}
            </label>
            <input
              id="collab-title"
              name="title"
              dir="auto"
              maxLength={100}
              
              {...collabInvalidProps(flagged.has("title"), "title")}
              className={inputClass("title")}
            />
            <CollabFieldError field="title" />
          </div>
          <div id="collab-field-type">
            <label htmlFor="collab-type" className="block text-sm font-medium">
              {t.type}
            </label>
            <p className="mt-0.5 text-xs text-foreground-soft">{t.typeHint}</p>
            <div className="mt-1">
              <MultiSelect
                name="type"
                id="collab-type"
                options={typeOptions}
                
                placeholder={t.typePlaceholder}
                max={1}
                labels={collab.controls.multiSelect}
                invalid={flagged.has("type")}
                describedBy={flagged.has("type") ? "collab-error-type" : undefined}
              />
            </div>
            <CollabFieldError field="type" />
          </div>
          <CollabCountriesField />
          <CollabVisibilityField
            candidates={inviteeCandidates}
            circleCandidates={circleCandidates}
          />
          <CollabScheduleField />
          <div id="collab-field-description">
            <label htmlFor="collab-description" className="block text-sm font-medium">
              {t.description}
            </label>
            <p className="mt-0.5 text-xs text-foreground-soft">{t.descriptionHint}</p>
            <textarea
              id="collab-description"
              name="description"
              dir="auto"
              maxLength={2000}
              rows={5}
              placeholder={t.descriptionPlaceholder}
              {...collabInvalidProps(flagged.has("description"), "description")}
              className={inputClass("description")}
            />
            <CollabFieldError field="description" />
          </div>
        </>
        {postingNote && (
          <p role="status" className="text-xs text-foreground-soft">
            {postingNote}
          </p>
        )}
        <button
          type="submit"
          disabled={posting}
          className="w-full rounded-lg bg-accent px-4 py-3 text-sm font-semibold text-accent-ink disabled:opacity-50"
        >
          {posting ? t.submitting : t.submit}
        </button>
      </form>
    </CollabFormErrorsProvider>
  );
}

/** The field names a server `invalid` answer carries, kept to the known allowlist. */
function fieldsOf(json: Record<string, unknown> | null): CollabFormField[] {
  const list = json && Array.isArray(json.fields) ? json.fields : [];
  return COLLAB_FORM_FIELDS.filter((f) => list.includes(f));
}
