"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, SkipForward } from "lucide-react";
import { loadBlackjackDeal, submitBlackjackGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import { BlackjackCard } from "@/components/games/blackjack-card";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { RANKS, cardRank, cardSuit, handTotal } from "@/lib/games/blackjack/cards";
import { BJ_COLORS } from "@/lib/games/blackjack/palette";
import { BLACKJACK_LEVELS, applyDecision, canDouble, newBlackjackRound, type BjDecision, type BjHand, type BjState } from "@/lib/games/blackjack/rules";
import { suggestedDecision } from "@/lib/games/blackjack/strategy";

// Blackjack in the Games hub (Phase 10): a card game against the dealer, solo only. NOTHING IS STAKED: there is no
// money, nothing standing for value and nothing kept; a hand is simply yours, the dealer's or a tie, and a round is a
// race of hands (BLACKJACK_LEVELS: Beginner 3 before the dealer's 4 with a suggested move shown, Intermediate 3 before 3,
// Expert 4 before 3 from a six-deck shoe with the dealer drawing on a soft 17). The cards come from the deal's seed
// (blackjack/rules.ts), so a round is its decisions: once the player takes the round they are sent with the deal's
// ticket after the plausibility floor (waitBeforeCheckMs) and the server deals the same round again
// (submitBlackjackGame). A level it opens is celebrated like every other game's (N = 3, progress.ts).
// Accessibility: every card is a labelled image (rank and suit in words; on the face, the suit's symbol AND letter), each
// card dealt and each total is announced in the polite live region ("You drew 7 of hearts. Total 17."), the three
// actions are buttons at least 44px tall with H / S / D keys, and each finished hand stays on the table with its result
// until "Next hand". No clock, no device save (a round takes a minute or two).

type Status = "playing" | "submitting";

const DECISION_KEYS: Record<string, BjDecision> = { h: "h", s: "s", d: "d" };

export function BlackjackGame({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.blackjack;
  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(initial.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(() => ({ ...initial.deal, receivedAt: Date.now() }));
  const [dealCleared, setDealCleared] = useState(initial.cleared);
  const [round, setRound] = useState<BjState>(() => newBlackjackRound(initial.deal.difficulty, initial.deal.seed));
  /** Finished hands already looked at (each finished hand stays on the table until "Next hand"). */
  const [seen, setSeen] = useState(0);
  const [status, setStatus] = useState<Status>("playing");
  const [verified, setVerified] = useState(false);
  const [unverifiable, setUnverifiable] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const requestId = useRef(0);
  const flip = useRef(false);
  const started = useRef(new Set<string>());
  const nextButton = useRef<HTMLButtonElement | null>(null);
  const hitButton = useRef<HTMLButtonElement | null>(null);

  const level = BLACKJACK_LEVELS[deal.difficulty];

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  const cardName = useCallback(
    (card: number) => format(t.card, { value: t.ranks[RANKS[cardRank(card)]], suit: t.suits[cardSuit(card)] }),
    [t],
  );
  const totalText = useCallback(
    (cards: readonly number[]) => {
      const { total, soft } = handTotal(cards);
      return format(soft ? t.softTotal : t.totalLabel, { total });
    },
    [t],
  );

  const errorText = useCallback(
    (code: GamesError | "other") => {
      if (code === "invalid" || code === "not_solved") return t.errors[code];
      return code in words.errors ? words.errors[code] : words.errors.other;
    },
    [t.errors, words.errors],
  );

  // The hand on the table: a finished hand not yet looked at, else the one waiting for a decision.
  const showing: BjHand | null = seen < round.hands.length ? round.hands[seen] : null;
  const waiting = !showing && round.current ? round.current : null;
  const roundOver = !showing && round.outcome !== "playing";

  /** What happened in a finished hand, in words (the dealer's turn card by card, then the result). */
  const handStory = useCallback(
    (hand: BjHand): string => {
      const parts: string[] = [];
      if (hand.how === "natural") {
        const p = hand.player.length === 2 && handTotal(hand.player).total === 21;
        const d = hand.dealer.length === 2 && handTotal(hand.dealer).total === 21;
        parts.push(format(t.announce.newHand, { first: cardName(hand.player[0]), second: cardName(hand.player[1]), total: handTotal(hand.player).total, up: cardName(hand.dealer[0]) }));
        parts.push(format(t.announce.dealerReveals, { card: cardName(hand.dealer[1]), total: handTotal(hand.dealer).total }));
        parts.push(p && d ? t.how.bothNatural : p ? t.how.playerNatural : t.how.dealerNatural);
      } else if (hand.how === "playerBust") {
        parts.push(t.how.playerBust);
      } else {
        parts.push(format(t.announce.dealerReveals, { card: cardName(hand.dealer[1]), total: handTotal(hand.dealer.slice(0, 2)).total }));
        for (let i = 2; i < hand.dealer.length; i++) {
          parts.push(format(t.announce.dealerDrew, { card: cardName(hand.dealer[i]), total: handTotal(hand.dealer.slice(0, i + 1)).total }));
        }
        parts.push(hand.how === "dealerBust" ? t.how.dealerBust : format(t.how.compare, { you: handTotal(hand.player).total, dealer: handTotal(hand.dealer).total }));
      }
      parts.push(t.handResult[hand.result]);
      if (hand.doubled && hand.result !== "tie") parts.push(t.doubledNote);
      return parts.join(" ");
    },
    [cardName, t],
  );

  const newHandText = useCallback(
    (hand: { player: number[]; dealer: number[] }) =>
      format(t.announce.newHand, { first: cardName(hand.player[0]), second: cardName(hand.player[1]), total: handTotal(hand.player).total, up: cardName(hand.dealer[0]) }),
    [cardName, t],
  );

  /** A round's opening in words: its first hand if naturals already ended it, else the hand waiting for a decision. */
  const openingText = useCallback(
    (r: BjState): string | null => (r.hands.length > 0 ? handStory(r.hands[0]) : r.current ? newHandText(r.current) : null),
    [handStory, newHandText],
  );

  // The first round on this screen is announced too (a later one is announced by loadDeal), a moment after the live
  // region is in the page so screen readers hear the change. Once per mount (a Strict Mode re-run cancels the first).
  useEffect(() => {
    const text = openingText(round);
    if (!text) return;
    const timer = window.setTimeout(() => announce(text), 250);
    return () => window.clearTimeout(timer);
    // Only the round this screen opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = useCallback(
    async (played: BjState, forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      const id = requestId.current;
      try {
        const wait = waitBeforeCheckMs("blackjack", played.decisions.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitBlackjackGame({ dealId: forDeal.id, decisions: played.decisions, ticket: forDeal.ticket });
        if (id !== requestId.current) return;
        setStatus("playing");
        if (res.error) {
          if (res.error === "check_failed") setUnverifiable(true);
          setError(errorText(res.error));
          announce(errorText(res.error));
          return;
        }
        setProgress(res.progress);
        setVerified(true);
        setSolvedAgain(!res.newlyCleared);
        setDealCleared(true);
        capturePostHogEvent("game_completed", { game: "blackjack", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "blackjack", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, viewerId, words],
  );

  const showDeal = useCallback((next: PlayDeal, cleared: boolean) => {
    const fresh = newBlackjackRound(next.difficulty, next.seed);
    setDeal(next);
    setDealCleared(cleared);
    setRound(fresh);
    setSeen(0);
    setStatus("playing");
    setVerified(false);
    setUnverifiable(false);
    setSolvedAgain(false);
    setConfirm(false);
    return fresh;
  }, []);

  const loadDeal = useCallback(
    async (lvl: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadBlackjackDeal({ difficulty: lvl, afterId });
        if (id !== requestId.current) return;
        if (res.error) {
          setError(errorText(res.error));
          setDifficulty(deal.difficulty);
          return;
        }
        setProgress(res.progress);
        setDifficulty(lvl);
        const fresh = showDeal({ ...res.deal, receivedAt: Date.now() }, res.cleared);
        const opening = openingText(fresh);
        if (opening) announce(opening);
      } catch {
        if (id !== requestId.current) return;
        setError(errorText("other"));
        setDifficulty(deal.difficulty);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [announce, deal.difficulty, errorText, openingText, showDeal],
  );

  const chooseDifficulty = (lvl: GameDifficulty) => {
    if (lvl === difficulty || !progress.unlocked.includes(lvl) || status === "submitting") return;
    setDifficulty(lvl);
    void loadDeal(lvl, null);
  };

  const decide = useCallback(
    (decision: BjDecision) => {
      if (!waiting || loading || status !== "playing") return;
      const next = applyDecision(round, decision);
      if (!next) return;
      if (!started.current.has(deal.id)) {
        started.current.add(deal.id);
        capturePostHogEvent("game_started", { game: "blackjack", difficulty: deal.difficulty });
      }
      setError(null);
      setConfirm(false);
      setRound(next);
      // What the player sees first: their new card (or the hand's end, which "Next hand" then steps past).
      const parts: string[] = [];
      if (decision !== "s") {
        const handAfter = next.hands.length > round.hands.length ? next.hands[round.hands.length].player : next.current?.player;
        if (handAfter) {
          const drawn = handAfter[handAfter.length - 1];
          parts.push(format(t.announce.youDrew, { card: cardName(drawn), total: handTotal(handAfter).total }));
        }
      }
      if (next.hands.length > round.hands.length) parts.push(handStory(next.hands[round.hands.length]));
      announce(parts.join(" "));
      if (next.outcome === "cleared") {
        unlockCelebrationSound();
        void submit(next, deal);
      }
    },
    [announce, cardName, deal, handStory, loading, round, status, submit, t.announce.youDrew, waiting],
  );

  const nextHand = () => {
    const to = seen + 1;
    setSeen(to);
    if (to < round.hands.length) announce(handStory(round.hands[to]));
    else if (round.current) announce(newHandText(round.current));
  };

  // Focus follows the table: "Next hand" while a finished hand shows, Hit when a decision waits.
  useEffect(() => {
    if (showing) nextButton.current?.focus();
  }, [showing]);
  useEffect(() => {
    if (seen > 0 && waiting) hitButton.current?.focus();
    // Only when "Next hand" moved on to a hand waiting for a decision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen]);

  // H / S / D on a keyboard, while nothing that takes typing has the focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.closest("input, select, textarea, [contenteditable='true']") || target.isContentEditable)) return;
      const decision = DECISION_KEYS[e.key.toLowerCase()];
      if (!decision) return;
      if (decision === "d" && !canDouble(round)) return;
      e.preventDefault();
      decide(decision);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [decide, round]);

  const askNewRound = () => {
    if (loading || status === "submitting") return;
    if (round.decisions.length > 0 && round.outcome === "playing" && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  const suitLetter = (card: number) => t.suitLetters[cardSuit(card)];
  const hint = level.hints && waiting ? suggestedDecision(round) : null;
  const handOnTable = showing ?? (waiting ? { player: waiting.player, dealer: waiting.dealer } : round.hands[round.hands.length - 1] ?? null);
  const dealerHidden = !!waiting;
  // Tally as of the hand on the table (a finished hand not yet looked at isn't counted yet).
  const counted = showing ? round.hands.slice(0, seen + 1) : round.hands;
  const weight = (h: BjHand) => (h.doubled ? 2 : 1);
  const youCount = counted.filter((h) => h.result === "player").reduce((s, h) => s + weight(h), 0);
  const dealerCount = counted.filter((h) => h.result === "dealer").reduce((s, h) => s + weight(h), 0);

  const actionButton = "inline-flex min-h-11 min-w-[6.5rem] items-center justify-center rounded-full px-5 text-sm font-semibold disabled:opacity-50";

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="blackjack"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.howTo}</p>
        <p className="text-sm">{format(t.roundRule, { need: level.winsNeeded, dealer: level.dealerWinsToEnd })}</p>
        <p className="text-sm">{t.levelRules[deal.difficulty]}</p>
        <p className="text-sm">{t.actionsHelp}</p>
        <p className="text-xs text-foreground-soft">{t.keyboardHint}</p>
      </div>

      {dealCleared && !verified && round.hands.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}

      <section
        aria-label={t.table}
        data-no-tab-swipe=""
        className="bj-table space-y-4 rounded-2xl p-4"
        style={{ background: BJ_COLORS.table, color: BJ_COLORS.tableInk }}
      >
        <p className="text-sm font-semibold">
          {format(t.tally, { you: youCount, dealer: dealerCount, need: level.winsNeeded, dealerNeed: level.dealerWinsToEnd })}
        </p>
        {handOnTable && (
          <>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">
                {t.dealerHand}
                {!dealerHidden && <span className="ms-2 font-normal">{totalText(handOnTable.dealer)}</span>}
              </p>
              <div className="flex flex-wrap gap-2" dir="ltr">
                {handOnTable.dealer.map((card, i) => (
                  <BlackjackCard
                    key={`${seen}-${round.hands.length}-d${i}`}
                    card={card}
                    label={cardName(card)}
                    suitLetter={suitLetter(card)}
                    hidden={dealerHidden && i === 1}
                    hiddenLabel={t.hiddenCard}
                  />
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">
                {t.yourHand}
                <span className="ms-2 font-normal">{totalText(handOnTable.player)}</span>
              </p>
              <div className="flex flex-wrap gap-2" dir="ltr">
                {handOnTable.player.map((card, i) => (
                  <BlackjackCard key={`${seen}-${round.hands.length}-p${i}`} card={card} label={cardName(card)} suitLetter={suitLetter(card)} hiddenLabel={t.hiddenCard} />
                ))}
              </div>
            </div>
          </>
        )}

        {showing && (
          <div className="space-y-2">
            <p className="text-base font-bold">{t.handResult[showing.result]}</p>
            {showing.doubled && showing.result !== "tie" && <p className="text-sm">{t.doubledNote}</p>}
            <button
              ref={nextButton}
              type="button"
              onClick={nextHand}
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-white px-5 text-sm font-semibold"
              style={{ color: BJ_COLORS.table }}
            >
              {seen + 1 < round.hands.length || round.current ? t.nextHand : t.seeRound}
            </button>
          </div>
        )}

        {waiting && (
          <div className="space-y-3">
            {hint && (
              <p className="inline-block rounded-full px-3 py-1 text-sm font-semibold" style={{ background: BJ_COLORS.hint, color: BJ_COLORS.hintInk }}>
                {format(t.hint, { move: t.moves[hint] })}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button ref={hitButton} type="button" disabled={loading} onClick={() => decide("h")} aria-keyshortcuts="H" className={`${actionButton} bg-white`} style={{ color: BJ_COLORS.table }}>
                {t.moves.h}
              </button>
              <button type="button" disabled={loading} onClick={() => decide("s")} aria-keyshortcuts="S" className={`${actionButton} bg-white`} style={{ color: BJ_COLORS.table }}>
                {t.moves.s}
              </button>
              {canDouble(round) && (
                <button type="button" disabled={loading} onClick={() => decide("d")} aria-keyshortcuts="D" className={`${actionButton} border border-white`}>
                  {t.moves.d}
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {roundOver && (
        // Below the table, in the page's flow. A round is shown as cleared only after the server confirmed it.
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          {round.outcome === "cleared" ? (
            verified ? (
              <>
                <CheckCircle2 size={36} aria-hidden="true" style={{ color: "#15803d" }} />
                <p className="text-lg font-bold">{t.clearedTitle}</p>
                <p className="max-w-[22rem] text-sm">{solvedAgain ? t.clearedAgainBody : format(t.clearedBody, { need: level.winsNeeded })}</p>
              </>
            ) : status === "submitting" ? (
              <p className="inline-flex items-center gap-2 text-sm text-foreground-soft">
                <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                {t.announce.checking}
              </p>
            ) : null
          ) : (
            <>
              <p className="text-lg font-bold">{round.outcome === "dealer" ? t.dealerTitle : t.unfinishedTitle}</p>
              <p className="max-w-[22rem] text-sm">{round.outcome === "dealer" ? format(t.dealerBody, { dealer: level.dealerWinsToEnd }) : t.unfinishedBody}</p>
            </>
          )}
          <button
            type="button"
            onClick={askNewRound}
            disabled={loading || status === "submitting"}
            className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-50"
            style={{ background: BJ_COLORS.table, color: BJ_COLORS.tableInk }}
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        </div>
      )}

      {!roundOver && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={loading || status === "submitting"}
            onClick={askNewRound}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        </div>
      )}

      {round.outcome === "cleared" && !verified && !unverifiable && status === "playing" && error && (
        <button
          type="button"
          onClick={() => {
            unlockCelebrationSound();
            void submit(round, deal);
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink"
        >
          {t.retry}
        </button>
      )}

      {confirm && (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <p className="text-sm">{t.skipConfirm}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={askNewRound}
              disabled={loading}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
            >
              {t.newGame}
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium">
              {t.keepPlaying}
            </button>
          </div>
        </div>
      )}

      {loading && <p className="text-sm text-foreground-soft">{t.loading}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <p className="text-xs text-foreground-soft">{t.nothingStaked}</p>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
