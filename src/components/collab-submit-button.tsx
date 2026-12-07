"use client";

import { useFormStatus } from "react-dom";

/**
 * Disables itself the instant the form's server action starts (useFormStatus
 * flips synchronously on submit) so a double-click/double-tap can't fire
 * createCollabPost twice before the redirect navigates away — that race was
 * producing duplicate collaboration posts. `finishing` keeps it disabled once
 * an edit has saved, while the step back to the Collab lands (CollabEditForm).
 */
export function CollabSubmitButton({
  label,
  pendingLabel,
  finishing = false,
}: {
  label: string;
  pendingLabel: string;
  finishing?: boolean;
}) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending || finishing}
      className="w-full rounded-lg bg-accent px-4 py-3 text-sm font-semibold text-accent-ink disabled:opacity-50"
    >
      {pending ? pendingLabel : label}
    </button>
  );
}
