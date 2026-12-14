"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { CheckCircle2, Loader2, SkipForward } from "lucide-react";
import { loadJigsawDeal, submitJigsawGame, type GamesError } from "@/app/actions/games";
import { useGamesText } from "@/components/games/games-text";
import { GameLevelPicker } from "@/components/games/game-level-picker";
import { celebrateGameUnlock } from "@/components/games/celebrate-unlock";
import type { DealInitial } from "@/components/games/memory-game";
import { unlockCelebrationSound } from "@/lib/celebration-sound";
import { capturePostHogEvent } from "@/lib/posthog-client";
import { format, plural } from "@/lib/i18n/locales";
import type { GameDifficulty } from "@/lib/games/progress";
import { dealView, waitBeforeCheckMs, type PlayDeal } from "@/lib/games/deals";
import { savedGameKey } from "@/lib/games/device-save";
import {
  formatPlacements,
  isCornerSlot,
  isEdgeSlot,
  isPiecePlaced,
  jigsawDeal,
  newJigsawState,
  placePiece,
  slotPosition,
  type JigsawDeal,
  type JigsawState,
} from "@/lib/games/jigsaw/rules";
import { JIGSAW_PIECE_UNITS, jigsawPicture, type JigsawPicture, type PictureShape } from "@/lib/games/jigsaw/picture";
import { piecePath, pieceViewBox } from "@/lib/games/jigsaw/shapes";
import { createJigsawSaveStore, restoreJigsawGame, withJigsawGame } from "@/lib/games/jigsaw/saved";
import { JIGSAW_COLORS } from "@/lib/games/jigsaw/palette";
import { JIGSAW_LONG_PRESS_MS, jigsawAutoscrollStep, movedBeyondSlop, needsLongPress } from "@/lib/games/jigsaw/drag";

// Jigsaw in the Games hub (Phase 9): put the pieces of a picture back together. Everything about play is local, pure and
// seeded: which piece belongs in which space, the shape of every piece (jigsaw/rules.ts, jigsaw/shapes.ts) and the picture
// itself (jigsaw/picture.ts: an original scene drawn from the deal's seed as inline SVG; no image is downloaded or
// stored). The server hands out numbered deals and decides, by replaying every placement, whether the picture was
// finished (actions/games.ts), which is also where a level unlock comes from.
// Two ways to play, both complete: (1) tap or keyboard: choose a piece in the tray (a toolbar of toggle buttons with ONE
// roving tab stop: Left/Right/Home/End, Enter/Space picks it up or puts it down, Escape lets go), then choose a space on
// the board (a `role="grid"` of buttons, arrow keys move, Enter/Space places); (2) drag a piece from the tray onto the
// board (pointer events; the space under the finger is found with elementFromPoint over `[data-slot]`). A piece put on
// its own space snaps in and stays; anywhere else it doesn't fit and goes back to the tray, which the polite live region
// says (never colour alone: the chosen piece is raised AND outlined, an empty space is dashed). Pieces are told apart by
// what they show, their shape (straight sides = an edge or corner, read out too) and, with "Show numbers" on, the
// number of the space each one belongs in (a matching game that works without seeing the picture). "Edge pieces first"
// sorts the tray; "Peek at the picture" shows it faintly in the empty spaces. Only the personal move count is shown:
// no timer, no score. The game is kept on this device (jigsaw/saved.ts) and sent for checking once the plausibility
// floor has passed (waitBeforeCheckMs). The board is `dir="ltr"` and `data-no-tab-swipe`; only a tray piece turns touch
// panning off (so a drag can start on it); snapping is a short tween, none under reduced motion (globals.css).

type Status = "playing" | "submitting";

/** One press on a tray piece: a tap, a long press that became a drag (finger), or a mouse/pen drag. */
type Press = {
  piece: number;
  pointerId: number;
  target: HTMLButtonElement;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  /** Where the piece was lifted into a drag (a long press let go there keeps it chosen). */
  liftX: number;
  liftY: number;
  dragging: boolean;
  timer: number | null;
  frame: number | null;
  blockTouchMove: (event: TouchEvent) => void;
};

const saveStore = createJigsawSaveStore(() => (typeof window === "undefined" ? null : window.localStorage));

/** Where play starts: a game saved on this device takes over from the server's deal when its level is open. */
function bootState(initial: DealInitial, storageKey: string) {
  const saved = saveStore.read(storageKey);
  const level = saved?.difficulty;
  const kept = level && initial.progress.unlocked.includes(level) ? saved.levels[level] : undefined;
  const restored = kept && level ? restoreJigsawGame(kept, level) : null;
  const view = restored && level ? dealView("jigsaw", level, restored.game.dealId) : null;
  if (!restored || !view) {
    const deal: PlayDeal = { ...initial.deal, receivedAt: Date.now() };
    return { saved, deal, cleared: initial.cleared, state: newJigsawState(jigsawDeal(deal.difficulty, deal.seed)), restored: false };
  }
  const deal: PlayDeal = { ...view, ticket: restored.game.ticket, receivedAt: restored.game.receivedAt };
  return {
    saved,
    deal,
    cleared: restored.game.dealId === initial.deal.id ? initial.cleared : false,
    state: restored.state,
    restored: restored.state.placements.length > 0,
  };
}

function Shape({ shape }: { shape: PictureShape }) {
  if (shape.k === "rect") return <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.rx} fill={shape.fill} opacity={shape.o} />;
  if (shape.k === "circle") {
    return <circle cx={shape.cx} cy={shape.cy} r={shape.r} fill={shape.fill} opacity={shape.o} stroke={shape.stroke} strokeWidth={shape.sw} />;
  }
  if (shape.k === "ellipse") return <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} fill={shape.fill} opacity={shape.o} />;
  return <polygon points={shape.pts.join(" ")} fill={shape.fill} opacity={shape.o} stroke={shape.stroke} strokeWidth={shape.sw} />;
}

/** The whole picture as SVG content (gradient sky + shapes), drawn once and reused by every piece through <use>. */
function PictureArt({ picture, id }: { picture: JigsawPicture; id: string }) {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" className="absolute">
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={picture.sky[0]} />
          <stop offset="0.55" stopColor={picture.sky[1]} />
          <stop offset="1" stopColor={picture.sky[2]} />
        </linearGradient>
        <g id={`${id}-art`}>
          <rect x="0" y="0" width={picture.width} height={picture.height} fill={`url(#${id}-sky)`} />
          {picture.shapes.map((shape, i) => (
            <Shape key={i} shape={shape} />
          ))}
        </g>
      </defs>
    </svg>
  );
}

/** One piece drawn on its own (the tray, the dragged copy): the picture clipped to its outline, with margin for tabs. */
function PieceDrawing({ deal, slot, artId, clipId, label }: { deal: JigsawDeal; slot: number; artId: string; clipId: string; label?: ReactNode }) {
  const box = pieceViewBox(deal, slot, JIGSAW_PIECE_UNITS);
  const path = piecePath(deal, slot, JIGSAW_PIECE_UNITS);
  return (
    <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true" focusable="false" className="jigsaw-piece-art">
      <clipPath id={clipId}>
        <path d={path} />
      </clipPath>
      <use href={`#${artId}`} clipPath={`url(#${clipId})`} />
      <path d={path} fill="none" stroke={JIGSAW_COLORS.pieceLine} strokeWidth="3" />
      {label}
    </svg>
  );
}

export function JigsawGame({ viewerId, initial }: { viewerId: string; initial: DealInitial }) {
  const { t: words, locale, dir } = useGamesText();
  const t = words.jigsaw;
  const storageKey = savedGameKey("jigsaw", viewerId);
  const [boot] = useState(() => bootState(initial, storageKey));
  const uid = `jg${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  const [progress, setProgress] = useState(initial.progress);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(boot.deal.difficulty);
  const [deal, setDeal] = useState<PlayDeal>(boot.deal);
  const [dealCleared, setDealCleared] = useState(boot.cleared);
  const [state, setState] = useState<JigsawState>(boot.state);
  const [selected, setSelected] = useState<number | null>(null);
  const [focusPiece, setFocusPiece] = useState<number | null>(null);
  const [focusSlot, setFocusSlot] = useState(0);
  const [showNumbers, setShowNumbers] = useState(false);
  const [edgesFirst, setEdgesFirst] = useState(false);
  const [peek, setPeek] = useState(false);
  const [justPlaced, setJustPlaced] = useState<number | null>(null);
  const [missedSlot, setMissedSlot] = useState<number | null>(null);
  const [verified, setVerified] = useState(false);
  const [unverifiable, setUnverifiable] = useState(false);
  const [solvedAgain, setSolvedAgain] = useState(false);
  const [status, setStatus] = useState<Status>("playing");
  const [restored, setRestored] = useState(boot.restored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [drag, setDrag] = useState<{ piece: number; x: number; y: number } | null>(null);

  const requestId = useRef(0);
  const flip = useRef(false);
  const started = useRef(new Set<string>(boot.restored ? [boot.deal.id] : []));
  const savedRef = useRef(boot.saved);
  const autoSubmitted = useRef(false);
  const trayButtons = useRef(new Map<number, HTMLButtonElement>());
  const slotButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const newGameButton = useRef<HTMLButtonElement | null>(null);
  const pressed = useRef<Press | null>(null);
  const missTimer = useRef<number | null>(null);

  const cut = useMemo(() => jigsawDeal(deal.difficulty, deal.seed), [deal.difficulty, deal.seed]);
  const picture = useMemo(() => jigsawPicture(deal.difficulty, deal.seed), [deal.difficulty, deal.seed]);
  const total = cut.slotOfPiece.length;
  const done = state.done;

  const announce = useCallback((text: string) => {
    flip.current = !flip.current;
    setAnnouncement(flip.current ? text : `${text} `);
  }, []);

  const errorText = useCallback(
    (code: GamesError | "other") => {
      if (code === "invalid" || code === "not_solved") return t.errors[code];
      return code in words.errors ? words.errors[code] : words.errors.other;
    },
    [t.errors, words.errors],
  );

  // Keep the game on this device as it changes; a verified finish is forgotten.
  useEffect(() => {
    const keep =
      verified || unverifiable
        ? null
        : { dealId: deal.id, ticket: deal.ticket, receivedAt: deal.receivedAt, placements: formatPlacements(state.placements) };
    savedRef.current = withJigsawGame(savedRef.current, deal.difficulty, keep);
    saveStore.write(storageKey, savedRef.current);
  }, [storageKey, deal, state.placements, verified, unverifiable]);

  useEffect(
    () => () => {
      if (missTimer.current !== null) window.clearTimeout(missTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (done) newGameButton.current?.focus();
  }, [done]);

  const submit = useCallback(
    async (played: JigsawState, forDeal: PlayDeal) => {
      setStatus("submitting");
      setError(null);
      announce(t.announce.checking);
      const id = requestId.current;
      try {
        const wait = waitBeforeCheckMs("jigsaw", played.placements.length, forDeal.receivedAt, Date.now());
        if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (id !== requestId.current) return;
        const res = await submitJigsawGame({ dealId: forDeal.id, placements: formatPlacements(played.placements), ticket: forDeal.ticket });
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
        announce(`${t.clearedTitle} ${res.newlyCleared ? t.clearedBody : t.clearedAgainBody}`);
        capturePostHogEvent("game_completed", { game: "jigsaw", difficulty: forDeal.difficulty });
        if (res.unlocked) celebrateGameUnlock({ viewerId, game: "jigsaw", level: res.unlocked, words, locale, dir });
      } catch {
        if (id !== requestId.current) return;
        setStatus("playing");
        setError(errorText("other"));
      }
    },
    [announce, dir, errorText, locale, t, viewerId, words],
  );

  // A picture restored from this device that was already finished (its check never got through): check it now.
  useEffect(() => {
    if (autoSubmitted.current || !boot.state.done) return;
    autoSubmitted.current = true;
    void submit(boot.state, boot.deal);
  }, [boot, submit]);

  const showDeal = useCallback((next: PlayDeal, cleared: boolean, nextState?: JigsawState) => {
    setDeal(next);
    setDealCleared(cleared);
    setState(nextState ?? newJigsawState(jigsawDeal(next.difficulty, next.seed)));
    setSelected(null);
    setFocusPiece(null);
    setFocusSlot(0);
    setJustPlaced(null);
    setMissedSlot(null);
    setVerified(false);
    setUnverifiable(false);
    setSolvedAgain(false);
    setStatus("playing");
    setRestored(false);
    setConfirm(false);
  }, []);

  const loadDeal = useCallback(
    async (lvl: GameDifficulty, afterId: string | null) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadJigsawDeal({ difficulty: lvl, afterId });
        if (id !== requestId.current) return;
        if (res.error) {
          setError(errorText(res.error));
          setDifficulty(deal.difficulty);
          return;
        }
        setProgress(res.progress);
        setDifficulty(lvl);
        showDeal({ ...res.deal, receivedAt: Date.now() }, res.cleared);
      } catch {
        if (id !== requestId.current) return;
        setError(errorText("other"));
        setDifficulty(deal.difficulty);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [deal.difficulty, errorText, showDeal],
  );

  const chooseDifficulty = (lvl: GameDifficulty) => {
    if (lvl === difficulty || !progress.unlocked.includes(lvl) || status === "submitting") return;
    setDifficulty(lvl);
    const saved = savedRef.current?.levels[lvl];
    const restoredGame = saved ? restoreJigsawGame(saved, lvl) : null;
    const found = restoredGame ? dealView("jigsaw", lvl, restoredGame.game.dealId) : null;
    if (restoredGame && found) {
      requestId.current++; // a deal still loading for another level is no longer wanted
      setLoading(false);
      setError(null);
      const view: PlayDeal = { ...found, ticket: restoredGame.game.ticket, receivedAt: restoredGame.game.receivedAt };
      showDeal(view, false, restoredGame.state);
      setRestored(restoredGame.state.placements.length > 0);
      if (restoredGame.state.done) void submit(restoredGame.state, view);
      return;
    }
    void loadDeal(lvl, null);
  };

  const playing = status === "playing" && !loading && !done;

  const trayPieces = useMemo(() => {
    const left = Array.from({ length: total }, (_, piece) => piece).filter((piece) => !isPiecePlaced(state, cut, piece));
    if (!edgesFirst) return left;
    const rank = (piece: number) => (isCornerSlot(cut, cut.slotOfPiece[piece]) ? 0 : isEdgeSlot(cut, cut.slotOfPiece[piece]) ? 1 : 2);
    return [...left].sort((a, b) => rank(a) - rank(b) || a - b);
  }, [cut, edgesFirst, state, total]);

  const trayFocus = focusPiece !== null && trayPieces.includes(focusPiece) ? focusPiece : (trayPieces[0] ?? null);

  const shapeText = (piece: number) => {
    const slot = cut.slotOfPiece[piece];
    return isCornerSlot(cut, slot) ? t.shapes.corner : isEdgeSlot(cut, slot) ? t.shapes.edge : t.shapes.middle;
  };

  const pieceLabel = (piece: number) => {
    const base = `${format(t.piece, { n: piece + 1 })}, ${shapeText(piece)}`;
    return showNumbers ? `${base}, ${format(t.pieceBelongs, { n: cut.slotOfPiece[piece] + 1 })}` : base;
  };

  const slotLabel = (slot: number) => {
    const { row, col } = slotPosition(cut, slot);
    const where = format(t.slot, { n: slot + 1, row: row + 1, col: col + 1 });
    return `${where}, ${state.pieceAt[slot] === -1 ? t.slotEmpty : t.slotFilled}`;
  };

  const pick = (piece: number) => {
    if (!playing) return;
    if (selected === piece) {
      setSelected(null);
      announce(t.announce.letGo);
      return;
    }
    setSelected(piece);
    setFocusPiece(piece);
    announce(format(t.announce.picked, { label: pieceLabel(piece) }));
  };

  const place = (piece: number, slot: number) => {
    if (!playing) return;
    if (state.pieceAt[slot] !== -1) {
      announce(t.announce.slotTaken);
      return;
    }
    const result = placePiece(state, cut, piece, slot);
    if (!result) return;
    if (!started.current.has(deal.id)) {
      started.current.add(deal.id);
      capturePostHogEvent("game_started", { game: "jigsaw", difficulty: deal.difficulty });
    }
    setError(null);
    setConfirm(false);
    setRestored(false);
    setState(result.state);
    const { row, col } = slotPosition(cut, slot);
    const at = { n: piece + 1, row: row + 1, col: col + 1 };
    if (!result.fits) {
      setMissedSlot(slot);
      if (missTimer.current !== null) window.clearTimeout(missTimer.current);
      missTimer.current = window.setTimeout(() => setMissedSlot(null), 700);
      announce(format(t.announce.misses, at));
      return;
    }
    setSelected(null);
    setJustPlaced(slot);
    const count = format(t.placedCount, { placed: result.state.placed, total });
    if (result.state.done) {
      // Complete is said only once the server has confirmed it (submit announces "checking", then the result).
      announce(`${format(t.announce.fits, at)} ${count}`);
      // This piece may open a level: let its applause play (celebration-sound.ts needs a tap or key press).
      unlockCelebrationSound();
      void submit(result.state, deal);
      return;
    }
    announce(`${format(t.announce.fits, at)} ${count}`);
    // Keep the keyboard in the tray: the next piece there.
    const next = trayPieces.filter((p) => p !== piece);
    if (next.length > 0) setFocusPiece(next[Math.min(next.length - 1, Math.max(0, trayPieces.indexOf(piece)))]);
  };

  const onTrayKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || trayFocus === null) return;
    const i = trayPieces.indexOf(trayFocus);
    let next: number | undefined;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = trayPieces[Math.max(0, i - 1)];
    else if (e.key === "ArrowRight" || e.key === "ArrowDown") next = trayPieces[Math.min(trayPieces.length - 1, i + 1)];
    else if (e.key === "Home") next = trayPieces[0];
    else if (e.key === "End") next = trayPieces[trayPieces.length - 1];
    else if (e.key === "Escape" && selected !== null) {
      setSelected(null);
      announce(t.announce.letGo);
      e.preventDefault();
      return;
    } else return;
    e.preventDefault();
    if (next === undefined) return;
    setFocusPiece(next);
    trayButtons.current.get(next)?.focus();
  };

  const onBoardKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const { row, col } = slotPosition(cut, focusSlot);
    let next = focusSlot;
    if (e.key === "ArrowLeft") next = row * cut.cols + Math.max(0, col - 1);
    else if (e.key === "ArrowRight") next = row * cut.cols + Math.min(cut.cols - 1, col + 1);
    else if (e.key === "ArrowUp") next = Math.max(0, row - 1) * cut.cols + col;
    else if (e.key === "ArrowDown") next = Math.min(cut.rows - 1, row + 1) * cut.cols + col;
    else if (e.key === "Home") next = row * cut.cols;
    else if (e.key === "End") next = row * cut.cols + cut.cols - 1;
    else if (e.key === "Escape" && selected !== null) {
      setSelected(null);
      announce(t.announce.letGo);
      e.preventDefault();
      return;
    } else return;
    e.preventDefault();
    setFocusSlot(next);
    slotButtons.current[next]?.focus();
  };

  const chooseSlot = (slot: number) => {
    setFocusSlot(slot);
    if (selected === null) {
      if (playing) announce(state.pieceAt[slot] === -1 ? t.announce.pickFirst : slotLabel(slot));
      return;
    }
    place(selected, slot);
  };

  // Dragging (drag.ts): a finger lifts a tray piece into a drag only after a long press, so a finger that moves first
  // scrolls the page as usual (the tray never traps scrolling) and a quick tap still selects the piece; a mouse or pen
  // drags once it moves a few pixels. While a drag is on, a non-passive touchmove listener keeps the page from panning
  // under the finger, and the page scrolls by itself near the top and bottom edges (jigsawAutoscrollStep) so an
  // off-screen space stays reachable. Letting go over a space places the piece there.
  const endPress = useCallback(() => {
    const press = pressed.current;
    pressed.current = null;
    if (!press) return;
    if (press.timer !== null) window.clearTimeout(press.timer);
    if (press.frame !== null) window.cancelAnimationFrame(press.frame);
    window.removeEventListener("touchmove", press.blockTouchMove);
    setDrag(null);
  }, []);
  useEffect(() => endPress, [endPress]);

  const startDrag = (press: Press) => {
    press.dragging = true;
    press.timer = null;
    press.liftX = press.lastX;
    press.liftY = press.lastY;
    try {
      press.target.setPointerCapture(press.pointerId);
    } catch {
      // The pointer may already be gone; the drag then ends on the next event.
    }
    setSelected(press.piece);
    setFocusPiece(press.piece);
    setDrag({ piece: press.piece, x: press.lastX, y: press.lastY });
    announce(format(t.announce.picked, { label: pieceLabel(press.piece) }));
    const scroll = () => {
      if (pressed.current !== press || !press.dragging) return;
      const step = jigsawAutoscrollStep(press.lastY, window.innerHeight);
      if (step !== 0) window.scrollBy(0, step);
      press.frame = window.requestAnimationFrame(scroll);
    };
    press.frame = window.requestAnimationFrame(scroll);
  };

  const onPiecePointerDown = (piece: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (!playing || e.button !== 0) return;
    endPress();
    const press: Press = {
      piece,
      pointerId: e.pointerId,
      target: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      liftX: e.clientX,
      liftY: e.clientY,
      dragging: false,
      timer: null,
      frame: null,
      blockTouchMove: (event: TouchEvent) => {
        if (press.dragging && event.cancelable) event.preventDefault();
      },
    };
    pressed.current = press;
    if (needsLongPress(e.pointerType)) {
      // Registered before the first touchmove, so it can still stop the pan once the long press lifts the piece.
      window.addEventListener("touchmove", press.blockTouchMove, { passive: false });
      press.timer = window.setTimeout(() => {
        if (pressed.current === press && !press.dragging) startDrag(press);
      }, JIGSAW_LONG_PRESS_MS);
    }
  };
  const onPiecePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const press = pressed.current;
    if (!press || press.pointerId !== e.pointerId) return;
    press.lastX = e.clientX;
    press.lastY = e.clientY;
    if (press.dragging) {
      setDrag({ piece: press.piece, x: e.clientX, y: e.clientY });
      return;
    }
    if (!movedBeyondSlop(press.startX, press.startY, e.clientX, e.clientY)) return;
    // A finger that moves before the long press is a scroll: let the page have it.
    if (needsLongPress(e.pointerType)) endPress();
    else startDrag(press);
  };
  const onPiecePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const press = pressed.current;
    if (!press || press.pointerId !== e.pointerId) return;
    const dragged = press.dragging;
    const heldInPlace = !movedBeyondSlop(press.liftX, press.liftY, e.clientX, e.clientY);
    endPress();
    if (!dragged) return; // a tap: the click that follows selects the piece
    // The click that may follow a drag must not toggle the piece (a time stamp, so a click that never comes can't
    // swallow the next real tap).
    e.currentTarget.dataset.dragged = String(Date.now());
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-slot]");
    const slot = under ? Number(under.dataset.slot) : NaN;
    if (Number.isInteger(slot)) place(press.piece, slot);
    else if (heldInPlace) announce(t.placeHint); // a long press let go where it started: the piece stays chosen
    else {
      setSelected(null);
      announce(t.announce.letGo);
    }
  };
  const onPiecePointerCancel = () => endPress();

  const askNewGame = () => {
    if (loading || status === "submitting") return;
    if (state.placements.length > 0 && !done && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    void loadDeal(deal.difficulty, deal.id);
  };

  const pictureWidth = picture.width;
  const pictureHeight = picture.height;
  const unit = JIGSAW_PIECE_UNITS;
  const boardStyle = {
    aspectRatio: `${pictureWidth} / ${pictureHeight}`,
    gridTemplateColumns: `repeat(${cut.cols}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${cut.rows}, minmax(0, 1fr))`,
    "--jigsaw-focus": JIGSAW_COLORS.focus,
    "--jigsaw-slot-line": JIGSAW_COLORS.slotLine,
  } as CSSProperties;
  const badge = (n: number, x: number, y: number) => (
    <g>
      <circle cx={x} cy={y} r={unit * 0.17} fill={JIGSAW_COLORS.badge} />
      <text x={x} y={y} dy="0.35em" textAnchor="middle" fontSize={unit * 0.2} fontWeight="700" fill={JIGSAW_COLORS.badgeText}>
        {n}
      </text>
    </g>
  );

  return (
    <div className="space-y-5">
      <GameLevelPicker
        game="jigsaw"
        difficulty={difficulty}
        progress={progress}
        disabled={status === "submitting"}
        onChoose={chooseDifficulty}
        lockReasonText={t.lockReason}
        clearedCountText={t.clearedCount}
      />

      <div className="space-y-1">
        <p className="text-sm">{t.howTo}</p>
        <p className="text-xs text-foreground-soft">{t.keyboardHint}</p>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {(
          [
            [showNumbers, setShowNumbers, t.showNumbers],
            [edgesFirst, setEdgesFirst, t.edgesFirst],
            [peek, setPeek, t.peek],
          ] as const
        ).map(([on, set, label]) => (
          <label key={label} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="h-5 w-5 accent-[var(--color-accent)]" />
            {label}
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">{format(t.placedCount, { placed: state.placed, total })}</span>
        <span className="text-foreground-soft">{plural(locale, t.moves, state.placements.length)}</span>
      </div>

      {restored && !done && <p className="text-xs text-foreground-soft">{t.restored}</p>}
      {dealCleared && !verified && state.placements.length === 0 && <p className="text-xs text-foreground-soft">{t.alreadyCleared}</p>}

      <PictureArt picture={picture} id={uid} />

      <div className="relative mx-auto w-full max-w-[26rem]" dir="ltr" data-no-tab-swipe="">
        <svg
          viewBox={`0 0 ${pictureWidth} ${pictureHeight}`}
          role="img"
          aria-label={format(t.pictureLabel, { picture: t.themes[picture.theme] })}
          className="jigsaw-board-art absolute inset-0 h-full w-full rounded-xl"
          style={{ background: JIGSAW_COLORS.board }}
        >
          {peek && <use href={`#${uid}-art`} opacity="0.28" />}
          {state.pieceAt.map((piece, slot) => {
            const { row, col } = slotPosition(cut, slot);
            if (piece === -1) {
              return (
                <g key={slot}>
                  <rect
                    x={col * unit + 3}
                    y={row * unit + 3}
                    width={unit - 6}
                    height={unit - 6}
                    rx="6"
                    fill="none"
                    stroke={JIGSAW_COLORS.slotLine}
                    strokeWidth="2.5"
                    strokeDasharray="8 6"
                  />
                  {showNumbers && badge(slot + 1, col * unit + unit / 2, row * unit + unit / 2)}
                </g>
              );
            }
            const path = piecePath(cut, slot, unit);
            return (
              <g key={slot} className={justPlaced === slot ? "jigsaw-snap" : undefined}>
                <clipPath id={`${uid}-b${slot}`}>
                  <path d={path} />
                </clipPath>
                <use href={`#${uid}-art`} clipPath={`url(#${uid}-b${slot})`} />
                {!done && <path d={path} fill="none" stroke={JIGSAW_COLORS.pieceLine} strokeOpacity="0.35" strokeWidth="1.5" />}
              </g>
            );
          })}
        </svg>
        <div role="grid" aria-label={format(t.board, { cols: cut.cols, rows: cut.rows })} onKeyDown={onBoardKey} className="jigsaw-board relative grid w-full" style={boardStyle}>
          {Array.from({ length: cut.rows }, (_, row) => (
            <div role="row" key={row} className="contents">
              {Array.from({ length: cut.cols }, (_, col) => {
                const slot = row * cut.cols + col;
                return (
                  <div role="gridcell" key={col} className="relative">
                    <button
                      ref={(el) => {
                        slotButtons.current[slot] = el;
                      }}
                      type="button"
                      data-slot={slot}
                      tabIndex={slot === focusSlot ? 0 : -1}
                      aria-label={slotLabel(slot)}
                      aria-disabled={!playing || state.pieceAt[slot] !== -1 || undefined}
                      onFocus={() => setFocusSlot(slot)}
                      onClick={() => chooseSlot(slot)}
                      className={`jigsaw-slot absolute inset-0${missedSlot === slot ? " jigsaw-slot-miss" : ""}`}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {done && (
        // Below the board, in the page's flow, so the finished picture stays in view. It is shown as complete only once
        // the server confirmed it: until then a neutral "checking" line; on a refusal only the error and Retry.
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-center">
          {verified ? (
            <>
              <CheckCircle2 size={36} aria-hidden="true" style={{ color: "#15803d" }} />
              <p className="text-lg font-bold">{t.clearedTitle}</p>
              <p className="max-w-[20rem] text-sm">{solvedAgain ? t.clearedAgainBody : t.clearedBody}</p>
            </>
          ) : status === "submitting" ? (
            <p className="inline-flex items-center gap-2 text-sm text-foreground-soft">
              <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              {t.announce.checking}
            </p>
          ) : null}
          <button
            ref={newGameButton}
            type="button"
            onClick={askNewGame}
            disabled={loading || status === "submitting"}
            className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-50"
            style={{ background: "#172554", color: "#ffffff" }}
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        </div>
      )}

      {!done && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{t.tray}</p>
          {trayPieces.length === 0 ? null : (
            <div
              role="toolbar"
              aria-label={t.tray}
              aria-orientation="horizontal"
              onKeyDown={onTrayKey}
              dir="ltr"
              data-no-tab-swipe=""
              className="jigsaw-tray flex flex-wrap gap-2 rounded-xl p-2"
              style={{ background: JIGSAW_COLORS.tray, "--jigsaw-focus": JIGSAW_COLORS.focus } as CSSProperties}
            >
              {trayPieces.map((piece) => {
                const slot = cut.slotOfPiece[piece];
                const box = pieceViewBox(cut, slot, unit);
                return (
                  <button
                    key={piece}
                    ref={(el) => {
                      if (el) trayButtons.current.set(piece, el);
                      else trayButtons.current.delete(piece);
                    }}
                    type="button"
                    tabIndex={piece === trayFocus ? 0 : -1}
                    aria-pressed={selected === piece}
                    aria-label={pieceLabel(piece)}
                    aria-disabled={!playing || undefined}
                    onFocus={() => setFocusPiece(piece)}
                    onClick={(e) => {
                      const draggedAt = Number(e.currentTarget.dataset.dragged ?? 0);
                      delete e.currentTarget.dataset.dragged;
                      if (Date.now() - draggedAt < 600) return;
                      pick(piece);
                    }}
                    onPointerDown={onPiecePointerDown(piece)}
                    onPointerMove={onPiecePointerMove}
                    onPointerUp={onPiecePointerUp}
                    onPointerCancel={onPiecePointerCancel}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`jigsaw-tray-piece${selected === piece ? " jigsaw-tray-piece-selected" : ""}${drag?.piece === piece ? " jigsaw-tray-piece-dragging" : ""}`}
                  >
                    <PieceDrawing
                      deal={cut}
                      slot={slot}
                      artId={`${uid}-art`}
                      clipId={`${uid}-t${piece}`}
                      label={showNumbers ? badge(slot + 1, box.x + box.w / 2, box.y + box.h / 2) : undefined}
                    />
                  </button>
                );
              })}
            </div>
          )}
          {selected !== null && <p className="text-xs text-foreground-soft">{t.placeHint}</p>}
        </div>
      )}

      {drag && (
        <div
          aria-hidden="true"
          className="jigsaw-drag pointer-events-none fixed z-30"
          style={{ left: drag.x, top: drag.y } as CSSProperties}
        >
          <PieceDrawing deal={cut} slot={cut.slotOfPiece[drag.piece]} artId={`${uid}-art`} clipId={`${uid}-d${drag.piece}`} />
        </div>
      )}

      {!done && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={loading || status === "submitting"}
            onClick={askNewGame}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-50"
          >
            <SkipForward size={16} aria-hidden="true" />
            {t.newGame}
          </button>
        </div>
      )}

      {done && !verified && !unverifiable && status === "playing" && error && (
        // Finished, but the check didn't go through (offline, a refusal): try it again.
        <button
          type="button"
          onClick={() => {
            unlockCelebrationSound();
            void submit(state, deal);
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
              onClick={askNewGame}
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
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
