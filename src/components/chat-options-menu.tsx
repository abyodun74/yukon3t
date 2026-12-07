"use client";

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, MoreHorizontal, ShieldCheck, type LucideIcon } from "lucide-react";
import { hideConversation, unhideConversation } from "@/app/actions/hidden-chats";
import { SetHiddenPinForm } from "@/components/hidden-chats-panel";
import { hiddenUnlockPath } from "@/lib/hidden-chats-rules";
import { finishFormAt } from "@/lib/finish-navigation";
import { forgetChatHidden, markChatHidden } from "@/lib/just-hidden-chats";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { OverlayPortal, useOverlayZ } from "@/components/overlay-root";
import { useMessagesText } from "@/components/messages-text";

type ChatOptions = {
  privacyOpen: boolean;
  setPrivacyOpen: (open: boolean) => void;
};

const ChatOptionsContext = createContext<ChatOptions>({ privacyOpen: false, setPrivacyOpen: () => {} });

/**
 * Connects the "⋯" menu in a chat's header (rendered by the page) to the
 * sheets it opens, which live down in ChatThread because that is where the
 * chat's state is. Wrap both in this.
 */
export function ChatOptionsProvider({ children }: { children: ReactNode }) {
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const value = useMemo(() => ({ privacyOpen, setPrivacyOpen }), [privacyOpen]);
  return <ChatOptionsContext.Provider value={value}>{children}</ChatOptionsContext.Provider>;
}

export function useChatOptions() {
  return useContext(ChatOptionsContext);
}

/** First use of "Hide chat": there is no PIN yet, so choose one (twice), then the chat is hidden. */
function SetPinDialog({ onClose, onPinSet }: { onClose: () => void; onPinSet: () => void }) {
  const titleId = useId();
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose);
  const t = useMessagesText().t.options;
  // Sheet layer (src/lib/overlay-layers.ts), portaled to the root overlay host: the chat header that opens it is
  // sticky and blurred, which would otherwise position this fixed dialog inside the header.
  const sheetZ = useOverlayZ("sheet");

  return (
    <OverlayPortal z={sheetZ}>
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      className="fixed inset-0 flex items-end justify-center bg-black/60 outline-none sm:items-center sm:p-4"
      style={{ zIndex: sheetZ }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-2xl bg-surface p-4 text-foreground sm:rounded-2xl"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="text-lg font-semibold">
          {t.pinTitle}
        </h2>
        <p className="mt-1 text-sm text-foreground-soft">
          {t.pinBody}
        </p>
        <SetHiddenPinForm submitLabel={t.pinSubmit} onDone={onPinSet} />
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-lg px-4 py-2 text-sm text-foreground-soft">
          {t.cancel}
        </button>
      </div>
    </div>
    </OverlayPortal>
  );
}

/**
 * The "⋯" menu on every chat. "Chat privacy" (1:1 only) must look exactly the
 * same whatever the chat's privacy state is: an item that appeared, changed
 * its label or gained a badge only in a secret chat would give the chat away
 * to anyone glancing at the screen. State-dependent content belongs in the
 * sheet an item opens. "Hide chat" / "Unhide chat" is the one label that
 * follows state, and "Unhide" can only ever be seen inside a hidden chat that
 * has already been opened with the PIN.
 */
export function ChatOptionsMenu({
  conversationId,
  isGroup,
  hidden,
}: {
  conversationId: string;
  isGroup: boolean;
  hidden: boolean;
}) {
  const router = useRouter();
  const { setPrivacyOpen } = useChatOptions();
  const [open, setOpen] = useState(false);
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const t = useMessagesText().t.options;

  // One hide at a time: a second tap (or the PIN dialog's onDone racing a tap) must not navigate twice.
  const hidingRef = useRef(false);

  /**
   * Hiding finishes this page: the inbox is shown and the chat's URL leaves history, with nothing stacked twice and
   * nothing ever showing the chat in a list again (owner rule: nothing hidden may be listed after hiding).
   *  1. hideConversation writes hiddenAt and revalidates /messages. Next 16 handles that answer by dropping the tab's
   *     back/forward cache and prefetch cache BEFORE this await resumes, so every older copy of the inbox is gone.
   *  2. markChatHidden: the inbox list leaves the chat out of any list started before the hide, in the same render
   *     (src/lib/just-hidden-chats.ts), whatever cache a list comes from. Done before any navigation.
   *  3. finishFormAt with replaceFirst replaces this thread with /messages in this same tick, exactly as the old code
   *     did (a fresh navigation, dispatched before React renders the action's own re-render of this page, which would
   *     redirect to the PIN prompt now that the chat is hidden; a plain back step would come too late), and only once
   *     that landed, when the entry behind is the inbox it was opened from, steps back onto that entry. Result:
   *     [..., /messages] instead of [..., /messages, /messages]; the thread's URL is in neither Back nor Forward.
   *     Opened any other way (a deep link, a push tap, a profile's Message button): [..., /messages], a replace, as before.
   */
  async function hide() {
    if (hidingRef.current) return;
    hidingRef.current = true;
    let result: Awaited<ReturnType<typeof hideConversation>>;
    try {
      result = await hideConversation(conversationId);
    } catch (err) {
      hidingRef.current = false;
      // Rethrown as before (an unhandled rejection is how stale-build-client.ts notices a page left on an old build).
      throw err;
    }
    if (result.error) {
      hidingRef.current = false;
      if (result.error === "no_pin") setPinDialogOpen(true);
      return;
    }
    setPinDialogOpen(false);
    markChatHidden(conversationId, result.hiddenAt);
    finishFormAt(router, "/messages", window, { replaceFirst: true });
  }

  async function unhide() {
    const result = await unhideConversation(conversationId);
    // The unlock expired while this thread was open: a replace, like every other PIN-lock redirect (chat-thread.tsx),
    // so unlocking (which replaces the prompt with this thread again) leaves [..., thread], not [..., thread, thread].
    if (result.error === "hidden_locked") return router.replace(hiddenUnlockPath(conversationId));
    if (!result.error) forgetChatHidden(conversationId);
    router.refresh();
  }

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  // Items name their action rather than carry it: hide() reads a ref, which must not reach render (react-hooks/refs).
  type Action = "privacy" | "hide" | "unhide";
  const items: { label: string; icon: LucideIcon; action: Action }[] = [
    // Secret chats are 1:1 only.
    ...(isGroup ? [] : [{ label: t.privacy, icon: ShieldCheck, action: "privacy" as const }]),
    hidden ? { label: t.unhide, icon: Eye, action: "unhide" as const } : { label: t.hide, icon: EyeOff, action: "hide" as const },
  ];

  function select(action: Action) {
    if (action === "privacy") setPrivacyOpen(true);
    else if (action === "unhide") void unhide();
    else void hide();
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t.label}
        aria-expanded={open}
        className="rounded-lg p-2 text-foreground-soft hover:bg-line"
      >
        <MoreHorizontal size={18} />
      </button>

      {open && (
        <div className="absolute end-0 z-20 mt-1 w-52 max-w-[calc(100vw-3rem)] overflow-hidden rounded-lg border border-line bg-surface shadow-lg">
          {items.map(({ label, icon: Icon, action }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setOpen(false);
                select(action);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-line"
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      )}

      {pinDialogOpen && <SetPinDialog onClose={() => setPinDialogOpen(false)} onPinSet={() => void hide()} />}
    </div>
  );
}
