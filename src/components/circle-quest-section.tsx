"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound } from "lucide-react";
import { startCircleQuest, submitCircleQuestAnswer } from "@/app/actions/circle-quest";
import { useCircleQuestText } from "@/components/circle-quest-text";
import { CIRCLE_QUEST_ANSWER_MAX, type CircleQuestSolvedLevel, type CircleQuestView } from "@/lib/circle-quest";
import { aroundPlaceholder, byCode, format, plural } from "@/lib/i18n/locales";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { celebrationSeenKey, questLevelCelebration } from "@/lib/level-celebration";
import { celebrateLevel } from "@/lib/level-celebration-store";

type Feedback = { tone: "good" | "neutral" | "bad"; text: string };

/**
 * A Circle's Cipher Quest (src/lib/circle-quest.ts): the `#quest` anchor, members only. Everything shown comes from the
 * server-built view: the current level's story and the viewer's own shard, never another shard or an unsolved answer.
 * Progress is the Circle's, so there is nothing per person here; every action re-checks membership on the server.
 */
export function CircleQuestSection({
  circleId,
  viewerId,
  view,
}: {
  circleId: string;
  /** The signed-in member: the level celebration's once-only marker. */
  viewerId: string;
  view: CircleQuestView;
}) {
  const { locale, dir, t } = useCircleQuestText();
  // Kept here, above the per-level form, so "Solved together!" stays after the next level replaces the form.
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  // "You unlocked level N together" (src/lib/level-celebration.ts): the quest this section was showing moving on while
  // it is on screen (this member's answer, or someone else's seen through a refresh). The first view this section
  // shows never celebrates (that level was unlocked before it was seen), nor does another Circle's quest.
  const seen = useRef<{ circleId: string; view: CircleQuestView } | null>(null);
  const celebrateRef = useRef({ t, locale, dir, viewerId });
  useEffect(() => {
    celebrateRef.current = { t, locale, dir, viewerId };
  });
  useEffect(() => {
    const prev = seen.current?.circleId === circleId ? seen.current.view : null;
    seen.current = { circleId, view };
    const event = questLevelCelebration(prev, view);
    if (!event) return;
    const { t: words, locale: lang, dir: direction, viewerId: viewer } = celebrateRef.current;
    const c = words.celebration;
    celebrateLevel({
      key: celebrationSeenKey("quest", viewer, circleId, event),
      locale: lang,
      dir: direction,
      title: c.title,
      message:
        event.kind === "complete"
          ? c.complete
          : format(c.unlocked, { level: event.level, count: view.levelCount }),
      closeLabel: c.close,
      muteLabel: c.mute,
      unmuteLabel: c.unmute,
    });
  }, [circleId, view]);

  return (
    <section id="quest" lang={locale} dir={dir} aria-labelledby="quest-heading" className="mt-6 space-y-3">
      <h2 id="quest-heading" className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wide text-foreground-soft">
        <KeyRound size={14} aria-hidden="true" />
        {t.heading}
      </h2>
      <p className="text-xs text-foreground-soft">{t.intro}</p>
      <HowToPlay />
      <div className="rounded-xl border border-line bg-surface p-4">
        <QuestBody circleId={circleId} view={view} onFeedback={setFeedback} />
        <p
          aria-live="polite"
          className={`mt-2 min-h-5 text-sm ${
            feedback?.tone === "good" ? "font-semibold text-accent" : feedback?.tone === "bad" ? "text-danger" : ""
          }`}
        >
          {feedback?.text}
        </p>
      </div>
    </section>
  );
}

function QuestBody({
  circleId,
  view,
  onFeedback,
}: {
  circleId: string;
  view: CircleQuestView;
  onFeedback: (feedback: Feedback | null) => void;
}) {
  const { locale, t } = useCircleQuestText();

  if (view.state === "not_started") {
    return (
      <div className="space-y-3">
        <QuestTitle title={view.questTitle} detail={plural(locale, t.levelsCount, view.levelCount)} />
        {view.canStart ? (
          <StartButton circleId={circleId} />
        ) : (
          <p className="text-sm text-foreground-soft">{plural(locale, t.needsMembers, view.activeMembers)}</p>
        )}
      </div>
    );
  }

  if (view.state === "paused") {
    return (
      <div className="space-y-3">
        <QuestTitle title={view.questTitle} detail={format(t.level, { level: view.level, count: view.levelCount })} />
        <SharedProgress solved={view.level - 1} total={view.levelCount} />
        <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-sm">
          {t.paused}
        </p>
      </div>
    );
  }

  if (view.state === "complete") {
    return (
      <div className="space-y-3">
        <QuestTitle title={view.questTitle} detail={t.complete} />
        <SharedProgress solved={view.levelCount} total={view.levelCount} />
        <SolvedList solved={view.solved} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <QuestTitle title={view.questTitle} detail={format(t.level, { level: view.level, count: view.levelCount })} />
      <SharedProgress solved={view.level - 1} total={view.levelCount} />
      <div className="space-y-1">
        <h3 className="text-base font-semibold">{view.levelTitle}</h3>
        <p className="text-sm leading-relaxed">{view.story}</p>
      </div>
      <div className="rounded-lg border border-accent/40 bg-accent-soft p-3">
        <h4 className="text-xs font-semibold uppercase tracking-wide">
          {format(t.yourShard, { number: view.shardNumber })}
        </h4>
        <div className="mt-2 space-y-1.5 text-sm leading-relaxed">
          {view.shard.map((line, i) =>
            line.grid ? (
              <p key={i} className="font-mono tracking-wide">
                {line.text}
              </p>
            ) : (
              <p key={i}>{line.text}</p>
            ),
          )}
        </div>
        <p className="mt-2 text-xs text-foreground-soft">{t.shardNote}</p>
      </div>
      {/* Keyed by level: a new level starts with an empty field. */}
      <AnswerForm key={view.level} circleId={circleId} level={view.level} onFeedback={onFeedback} />
      {view.solved.length > 0 && <SolvedList solved={view.solved} />}
    </div>
  );
}

function QuestTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <div>
      <p className="text-base font-semibold">{title}</p>
      <p className="text-xs text-foreground-soft">{detail}</p>
    </div>
  );
}

/** One segment per level, filled once the Circle has solved it. Decorative: the level line above says the same. */
function SharedProgress({ solved, total }: { solved: number; total: number }) {
  return (
    <div aria-hidden="true" className="flex gap-1">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-1.5 flex-1 rounded-full ${i < solved ? "bg-accent" : "bg-line"}`} />
      ))}
    </div>
  );
}

function SolvedList({ solved }: { solved: CircleQuestSolvedLevel[] }) {
  const { t } = useCircleQuestText();
  const [before, after] = aroundPlaceholder(t.solvedAnswer, "answer");
  return (
    <div>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground-soft">{t.solvedHeading}</h4>
      <ol className="mt-1 space-y-1 text-sm">
        {solved.map((s) => (
          <li key={s.level} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span>{s.title}</span>
            <span className="text-xs text-foreground-soft">
              {before}
              <bdi dir="ltr" className="font-mono font-semibold text-foreground">
                {s.answer}
              </bdi>
              {after}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function StartButton({ circleId }: { circleId: string }) {
  const { t } = useCircleQuestText();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function start() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await startCircleQuest(circleId);
        if (result.error) setError(byCode(t.errors, result.error));
      } catch {
        setError(t.errors.other);
      }
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-sm text-foreground-soft">{t.startNote}</p>
      <button
        type="button"
        onClick={start}
        disabled={pending}
        className="rounded-full bg-accent px-4 py-1.5 text-sm font-semibold text-accent-ink disabled:opacity-50"
      >
        {pending ? t.starting : t.start}
      </button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function AnswerForm({
  circleId,
  level,
  onFeedback: setFeedback,
}: {
  circleId: string;
  level: number;
  onFeedback: (feedback: Feedback | null) => void;
}) {
  const { t } = useCircleQuestText();
  const router = useRouter();
  const [answer, setAnswer] = useState("");
  const [pending, startTransition] = useTransition();
  const hintId = `quest-answer-hint-${level}`;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    // A tap in the quest: if this answer opens the next level, its applause may play (celebration-sound.ts).
    unlockCelebrationSound();
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await submitCircleQuestAnswer({ circleId, level, answer });
        if (result.error) {
          setFeedback({ tone: "bad", text: byCode(t.errors, result.error) });
          // Someone else solved it first (or the quest paused): show where the Circle is now.
          if (result.error === "stale" || result.error === "paused") router.refresh();
          return;
        }
        if (result.outcome === "wrong") {
          setFeedback({ tone: "neutral", text: t.wrong });
          return;
        }
        // The action revalidated the page, so the next level (or the finished quest) replaces this form.
        setAnswer("");
        setFeedback({ tone: "good", text: result.outcome === "completed" ? t.completed : t.solved });
      } catch {
        setFeedback({ tone: "bad", text: t.errors.other });
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor={`quest-answer-${level}`} className="block text-xs font-medium">
        {t.answerLabel}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`quest-answer-${level}`}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          maxLength={CIRCLE_QUEST_ANSWER_MAX}
          required
          dir="ltr"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-describedby={hintId}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 font-mono text-sm uppercase tracking-wide"
        />
        <button
          type="submit"
          disabled={pending || answer.trim() === ""}
          className="rounded-full bg-accent px-4 py-1.5 text-sm font-semibold text-accent-ink disabled:opacity-50"
        >
          {pending ? t.checking : t.submit}
        </button>
      </div>
      <p id={hintId} className="text-xs text-foreground-soft">
        {t.answerHint}
      </p>
    </form>
  );
}

// "How to play together": shown until dismissed on this device (a per-viewer convenience, so localStorage), then
// behind a "How to play" button. Read through useSyncExternalStore: the server and the first paint assume it was
// seen, so nothing jumps for a returning member.
const HOW_TO_KEY = "yukon3t.circleQuest.howToSeen";
const HOW_TO_EVENT = "yukon3t:circle-quest-how-to";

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
  const { t } = useCircleQuestText();
  const seen = useSyncExternalStore(subscribeHowTo, readHowToSeen, () => true);
  const [open, setOpen] = useState(false);

  function dismiss() {
    setOpen(false);
    try {
      localStorage.setItem(HOW_TO_KEY, "1");
    } catch {
      // Storage blocked: it closes for now and shows again next visit.
    }
    window.dispatchEvent(new Event(HOW_TO_EVENT));
  }

  if (seen && !open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:border-accent hover:text-accent"
      >
        {t.howTo.show}
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-line p-4">
      <h3 className="text-sm font-semibold">{t.howTo.heading}</h3>
      <ul className="mt-2 list-disc space-y-1 ps-5 text-sm">
        <li>{t.howTo.clues}</li>
        <li>{t.howTo.share}</li>
        <li>{t.howTo.answer}</li>
        <li>{t.howTo.pace}</li>
      </ul>
      <button
        type="button"
        onClick={dismiss}
        className="mt-3 rounded-full bg-accent px-4 py-1.5 text-sm font-semibold text-accent-ink"
      >
        {t.howTo.dismiss}
      </button>
    </div>
  );
}
