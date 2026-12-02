"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Languages } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { useLostInTranslationText } from "@/components/lost-in-translation-text";
import {
  endLostInTranslationGame,
  getLostInTranslationGame,
  startLostInTranslation,
  submitLostInTranslationAnswer,
} from "@/app/actions/lost-in-translation";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { byCode, format } from "@/lib/i18n/locales";
import { LIT_ANSWER_MAX, LIT_LEVELS, LIT_ROUNDS, type LitCardData, type LitGameView } from "@/lib/lost-in-translation";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import {
  celebrationSeenKey,
  litLevelCelebration,
  type LevelCelebrationEvent,
  type LitGameSnapshot,
} from "@/lib/level-celebration";
import { celebrateLevel } from "@/lib/level-celebration-store";
import { cn } from "@/lib/utils";

// Lost in Translation in a 1:1 chat (src/lib/lost-in-translation.ts): the card a game's message shows, and the game
// sheet it opens. Everything shown comes from the server: the card only where the game stands, the sheet only the
// viewer's own three clues in their own language. Progress is the pair's, so nothing here is per person.

type Feedback = { tone: "good" | "neutral" | "bad"; text: string };

type LitText = ReturnType<typeof useLostInTranslationText>;

/**
 * "You unlocked level N together" (src/lib/level-celebration.ts), once per player, chat and level. Both the card and
 * the sheet can see the same game finish; the seen marker makes it one celebration.
 */
function celebrateLit(text: LitText, viewerId: string, conversationId: string, event: LevelCelebrationEvent) {
  const { t, locale, dir } = text;
  const c = t.celebration;
  const message =
    event.kind === "complete"
      ? c.complete
      : format(c.unlocked, {
          level: event.level,
          levelName: t.levels[`l${Math.min(Math.max(event.level, 1), LIT_LEVELS)}` as keyof typeof t.levels],
        });
  celebrateLevel({
    key: celebrationSeenKey("lit", viewerId, conversationId, event),
    locale,
    dir,
    title: c.title,
    message,
    closeLabel: c.close,
    muteLabel: c.mute,
    unmuteLabel: c.unmute,
  });
}

function viewSnapshot(view: LitGameView): LitGameSnapshot;
function viewSnapshot(view: LitGameView | null): LitGameSnapshot | null;
function viewSnapshot(view: LitGameView | null): LitGameSnapshot | null {
  return view && { id: view.gameId, status: view.status, level: view.level };
}

/** Rounds of this game already found, for the decorative progress segments. */
function roundsDone(status: LitCardData["status"], round: number): number {
  return status === "COMPLETED" ? LIT_ROUNDS : round - 1;
}

function RoundSegments({ done, className }: { done: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex gap-1", className)}>
      {Array.from({ length: LIT_ROUNDS }, (_, i) => (
        <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < done ? "bg-current" : "bg-current/25")} />
      ))}
    </div>
  );
}

/** The game card inside the message bubble: where the game stands, and the way into it. */
export function LostInTranslationCard({
  card,
  mine,
  viewerId,
  conversationId,
  onOpen,
}: {
  card: LitCardData;
  mine: boolean;
  /** The signed-in person and their chat: the celebration's once-only marker. */
  viewerId: string;
  conversationId: string;
  onOpen: (gameId: string) => void;
}) {
  const text = useLostInTranslationText();
  const { locale, dir, t } = text;

  // The game finishing while this card is on screen (the chat's realtime refresh) celebrates the level it opened. The
  // first state this card shows never does: that is a game already finished before it was seen.
  const seen = useRef<LitGameSnapshot | null>(null);
  const celebrateRef = useRef({ text, viewerId, conversationId });
  useEffect(() => {
    celebrateRef.current = { text, viewerId, conversationId };
  });
  useEffect(() => {
    const next: LitGameSnapshot = { id: card.id, status: card.status, level: card.level };
    const event = litLevelCelebration(seen.current, next);
    seen.current = next;
    if (event) {
      const { text: words, viewerId: viewer, conversationId: chat } = celebrateRef.current;
      celebrateLit(words, viewer, chat, event);
    }
  }, [card.id, card.status, card.level]);

  return (
    <div lang={locale} dir={dir} className="w-60 max-w-full space-y-2">
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <Languages size={16} aria-hidden="true" className="shrink-0" />
        {t.name}
      </p>
      <p className="text-xs">{format(t.card.status[card.status], { level: card.level, round: card.round })}</p>
      <RoundSegments done={roundsDone(card.status, card.round)} />
      <button
        type="button"
        onClick={() => {
          // A tap in the game: a celebration later in it may be heard (celebration-sound.ts).
          unlockCelebrationSound();
          onOpen(card.id);
        }}
        className={cn(
          "min-h-11 w-full rounded-full px-4 text-sm font-semibold",
          mine ? "border border-current" : "bg-accent text-accent-ink",
        )}
      >
        {t.card.open}
      </button>
    </div>
  );
}

/**
 * The game sheet, mounted once by the chat thread. `gameId` is the game to show (a card's, or the one just started);
 * `onGameChange` swaps it when "Start a new game" starts (or finds) another. While open it follows the chat's realtime
 * signal, so the partner's right answer shows here too.
 */
export function LostInTranslationSheet({
  conversationId,
  viewerId,
  gameId,
  open,
  onClose,
  onGameChange,
  onHiddenLocked,
}: {
  conversationId: string;
  /** The signed-in person: the celebration's once-only marker. */
  viewerId: string;
  gameId: string | null;
  open: boolean;
  onClose: () => void;
  onGameChange: (gameId: string) => void;
  onHiddenLocked: () => void;
}) {
  const text = useLostInTranslationText();
  const { locale, dir, t } = text;
  const [view, setView] = useState<LitGameView | null>(null);

  // Every view the sheet shows goes through here: the game it was showing finishing (this player's answer, or the
  // partner's seen through the realtime refresh) celebrates the level it opened (src/lib/level-celebration.ts).
  // `shownRef` is the last view shown since the sheet opened, so a game that finished while the sheet was closed, or a
  // different game, never counts as seen live.
  const shownRef = useRef<LitGameView | null>(null);
  const celebrateRef = useRef({ text, viewerId, conversationId });
  useEffect(() => {
    celebrateRef.current = { text, viewerId, conversationId };
  });
  const applyView = useCallback((next: LitGameView) => {
    const event = litLevelCelebration(viewSnapshot(shownRef.current), viewSnapshot(next));
    shownRef.current = next;
    setView(next);
    if (event) {
      const { text: words, viewerId: viewer, conversationId: chat } = celebrateRef.current;
      celebrateLit(words, viewer, chat, event);
    }
  }, []);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Kept here, above the per-round form, so "Found it together" stays after the next round replaces the form.
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  // Fetches the game; every state update lands in the promise's callbacks, after the server answered.
  const load = useCallback((): Promise<void> => {
    if (!gameId) return Promise.resolve();
    return getLostInTranslationGame(gameId).then(
      (result) => {
        if (result.error) {
          if (result.error === "hidden_locked") onHiddenLocked();
          setLoadError(byCode(t.errors, result.error));
          setView(null);
          return;
        }
        setLoadError(null);
        applyView(result.view);
      },
      () => setLoadError(t.errors.other),
    );
  }, [gameId, onHiddenLocked, t.errors, applyView]);

  // A newly shown game starts from a clean slate, then loads.
  const [shownGameId, setShownGameId] = useState<string | null>(null);
  if (open && gameId !== shownGameId) {
    setShownGameId(gameId);
    setView(null);
    setLoadError(null);
    setFeedback(null);
  }
  // Opening the sheet starts from nothing seen: only what changes while it is open is "live".
  useEffect(() => {
    if (open) shownRef.current = null;
  }, [open]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  useRealtimeEvent(open ? REALTIME_CHANNELS.conversation(conversationId) : null, "changed", () => {
    if (document.visibilityState === "hidden") return;
    return load();
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      variant="bottom-sheet"
      responsive
      title={t.name}
      lang={locale}
      dir={dir}
      dragFromHandle
      bodyClassName="px-4 pb-4"
    >
      <div className="max-h-[75dvh] space-y-4 overflow-y-auto">
        <HowToPlay />
        {view ? (
          <GameBody
            view={view}
            conversationId={conversationId}
            onView={applyView}
            onFeedback={setFeedback}
            onGameChange={onGameChange}
            onHiddenLocked={onHiddenLocked}
            onStale={load}
          />
        ) : (
          <p role="status" className="text-sm text-foreground-soft">
            {loadError ?? t.sheet.loading}
          </p>
        )}
        <p
          aria-live="polite"
          className={cn(
            "min-h-5 text-sm",
            feedback?.tone === "good" && "font-semibold text-accent",
            feedback?.tone === "bad" && "text-danger",
          )}
        >
          {feedback?.text}
        </p>
      </div>
    </Sheet>
  );
}

function GameBody({
  view,
  conversationId,
  onView,
  onFeedback,
  onGameChange,
  onHiddenLocked,
  onStale,
}: {
  view: LitGameView;
  conversationId: string;
  onView: (view: LitGameView) => void;
  onFeedback: (feedback: Feedback | null) => void;
  onGameChange: (gameId: string) => void;
  onHiddenLocked: () => void;
  onStale: () => Promise<void>;
}) {
  const { t } = useLostInTranslationText();
  const levelName = t.levels[`l${Math.min(Math.max(view.level, 1), LIT_LEVELS)}` as keyof typeof t.levels];

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm font-medium">
          {format(t.sheet.progress, { level: view.level, levelName, round: view.round })}
        </p>
        <RoundSegments done={roundsDone(view.status, view.round)} className="text-accent" />
      </div>

      {view.status === "OPEN" && (
        <>
          <section aria-labelledby="lit-clues" className="rounded-xl border border-accent/40 bg-accent-soft p-3">
            <h3 id="lit-clues" className="text-xs font-semibold uppercase tracking-wide">
              {t.sheet.yourClues}
            </h3>
            <ol className="mt-2 list-decimal space-y-1.5 ps-5 text-sm leading-relaxed">
              {view.clues.map((clue, i) => (
                <li key={i}>{clue}</li>
              ))}
            </ol>
            <p className="mt-2 text-xs text-foreground-soft">{t.sheet.cluesNote}</p>
          </section>
          {/* Keyed by game and round: a new round starts with an empty field. */}
          <AnswerForm
            key={`${view.gameId}:${view.round}`}
            view={view}
            onView={onView}
            onFeedback={onFeedback}
            onHiddenLocked={onHiddenLocked}
            onStale={onStale}
          />
        </>
      )}

      {view.solved.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground-soft">{t.sheet.foundHeading}</h3>
          <ul className="mt-1 flex flex-wrap gap-2 text-sm">
            {view.solved.map((word, i) => (
              <li key={i} dir="auto" className="rounded-full border border-line px-3 py-1">
                {word}
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.status === "COMPLETED" && (
        <p className="text-sm">
          {view.level === LIT_LEVELS && view.pairLevel === LIT_LEVELS
            ? t.sheet.lastLevel
            : format(t.sheet.nextLevel, { level: view.pairLevel })}
        </p>
      )}
      {view.status === "ENDED" && <p className="text-sm">{t.sheet.ended}</p>}

      {view.status === "OPEN" ? (
        <EndGame gameId={view.gameId} onView={onView} onFeedback={onFeedback} onHiddenLocked={onHiddenLocked} />
      ) : (
        <PlayAgain conversationId={conversationId} onGameChange={onGameChange} onFeedback={onFeedback} onHiddenLocked={onHiddenLocked} />
      )}
    </div>
  );
}

function AnswerForm({
  view,
  onView,
  onFeedback,
  onHiddenLocked,
  onStale,
}: {
  view: LitGameView;
  onView: (view: LitGameView) => void;
  onFeedback: (feedback: Feedback | null) => void;
  onHiddenLocked: () => void;
  onStale: () => Promise<void>;
}) {
  const { t } = useLostInTranslationText();
  const [answer, setAnswer] = useState("");
  const [pending, startTransition] = useTransition();
  const inputId = `lit-answer-${view.gameId}-${view.round}`;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    // A tap in the game: if this answer finishes the level, its applause may play (celebration-sound.ts).
    unlockCelebrationSound();
    onFeedback(null);
    startTransition(async () => {
      try {
        const result = await submitLostInTranslationAnswer({ gameId: view.gameId, round: view.round, answer });
        if (result.error) {
          onFeedback({ tone: "bad", text: byCode(t.errors, result.error) });
          if (result.error === "hidden_locked") onHiddenLocked();
          // The partner solved it first (or the game ended): show where the game is now.
          if (result.error === "stale") await onStale();
          return;
        }
        if (result.outcome === "wrong") {
          onFeedback({ tone: "neutral", text: t.sheet.wrong });
          return;
        }
        const word = result.word ?? "";
        onFeedback({
          tone: "good",
          text:
            result.outcome === "completed"
              ? format(t.sheet.completed, { word, level: view.level })
              : format(t.sheet.solved, { word }),
        });
        onView(result.view);
      } catch {
        onFeedback({ tone: "bad", text: t.errors.other });
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor={inputId} className="block text-xs font-medium">
        {t.sheet.answerLabel}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={inputId}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          maxLength={LIT_ANSWER_MAX}
          required
          // Any of the app's languages: the field follows whatever direction is typed into it.
          dir="auto"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          aria-describedby={`${inputId}-hint`}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-base"
        />
        <button
          type="submit"
          disabled={pending || answer.trim() === ""}
          className="min-h-11 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
        >
          {pending ? t.sheet.checking : t.sheet.submit}
        </button>
      </div>
      <p id={`${inputId}-hint`} className="text-xs text-foreground-soft">
        {t.sheet.answerHint}
      </p>
    </form>
  );
}

function EndGame({
  gameId,
  onView,
  onFeedback,
  onHiddenLocked,
}: {
  gameId: string;
  onView: (view: LitGameView) => void;
  onFeedback: (feedback: Feedback | null) => void;
  onHiddenLocked: () => void;
}) {
  const { t } = useLostInTranslationText();
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  function end() {
    startTransition(async () => {
      try {
        const result = await endLostInTranslationGame(gameId);
        if (result.error) {
          onFeedback({ tone: "bad", text: byCode(t.errors, result.error) });
          if (result.error === "hidden_locked") onHiddenLocked();
          return;
        }
        setConfirming(false);
        onFeedback(null);
        onView(result.view);
      } catch {
        onFeedback({ tone: "bad", text: t.errors.other });
      }
    });
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="min-h-11 rounded-lg px-3 text-sm text-foreground-soft underline-offset-2 hover:underline"
      >
        {t.sheet.endGame}
      </button>
    );
  }
  return (
    <div role="group" aria-label={t.sheet.endGame} className="space-y-2 rounded-xl border border-line p-3">
      <p className="text-sm">{t.sheet.endConfirm}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={end}
          disabled={pending}
          className="min-h-11 rounded-full border border-danger px-4 text-sm font-semibold text-danger disabled:opacity-50"
        >
          {t.sheet.endYes}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={pending}
          className="min-h-11 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
        >
          {t.sheet.endNo}
        </button>
      </div>
    </div>
  );
}

function PlayAgain({
  conversationId,
  onGameChange,
  onFeedback,
  onHiddenLocked,
}: {
  conversationId: string;
  onGameChange: (gameId: string) => void;
  onFeedback: (feedback: Feedback | null) => void;
  onHiddenLocked: () => void;
}) {
  const { t } = useLostInTranslationText();
  const [pending, startTransition] = useTransition();

  function start() {
    startTransition(async () => {
      try {
        const result = await startLostInTranslation({ conversationId });
        if (result.gameId) {
          onFeedback(result.error === "already_open" ? { tone: "neutral", text: t.errors.already_open } : null);
          onGameChange(result.gameId);
          return;
        }
        if (result.error === "hidden_locked") onHiddenLocked();
        if (result.error) onFeedback({ tone: "bad", text: byCode(t.errors, result.error) });
      } catch {
        onFeedback({ tone: "bad", text: t.errors.other });
      }
    });
  }

  return (
    <button
      type="button"
      onClick={start}
      disabled={pending}
      className="min-h-11 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
    >
      {pending ? t.sheet.starting : t.sheet.playAgain}
    </button>
  );
}

// "How to play": open until dismissed on this device (a per-viewer convenience, so localStorage), then behind a
// "How to play" button. Read through useSyncExternalStore: the server and the first paint assume it was seen, so
// nothing jumps for a returning player.
const HOW_TO_KEY = "yukon3t.lostInTranslation.howToSeen";
const HOW_TO_EVENT = "yukon3t:lost-in-translation-how-to";

function readHowToSeen(): boolean {
  try {
    return localStorage.getItem(HOW_TO_KEY) === "1";
  } catch {
    return true;
  }
}

function subscribeHowTo(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(HOW_TO_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(HOW_TO_EVENT, onChange);
  };
}

function HowToPlay() {
  const { t } = useLostInTranslationText();
  const seen = useSyncExternalStore(subscribeHowTo, readHowToSeen, () => true);
  const [open, setOpen] = useState(false);

  function dismiss() {
    setOpen(false);
    try {
      localStorage.setItem(HOW_TO_KEY, "1");
    } catch {
      // Storage blocked: it closes for now and shows again next time.
    }
    window.dispatchEvent(new Event(HOW_TO_EVENT));
  }

  if (seen && !open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 rounded-lg border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent"
      >
        {t.howTo.show}
      </button>
    );
  }

  return (
    <section aria-labelledby="lit-how-to" className="rounded-xl border border-line p-4">
      <h3 id="lit-how-to" className="text-sm font-semibold">
        {t.howTo.heading}
      </h3>
      <ul className="mt-2 list-disc space-y-1 ps-5 text-sm">
        <li>{t.howTo.clues}</li>
        <li>{t.howTo.talk}</li>
        <li>{t.howTo.answer}</li>
        <li>{t.howTo.pace}</li>
      </ul>
      <button
        type="button"
        onClick={dismiss}
        className="mt-3 min-h-11 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink"
      >
        {t.howTo.dismiss}
      </button>
    </section>
  );
}
