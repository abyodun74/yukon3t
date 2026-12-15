// Ten-pin bowling scoring (Games hub Phase 10), pure and client-safe: the standard ten-frame rules, from one player's
// list of pin counts (how many pins each ball knocked down).
// - Frames 1-9: a strike (all 10 with the first ball) ends the frame and scores 10 + the next two balls; a spare (all 10
//   with two balls) scores 10 + the next ball; otherwise the frame is the pins knocked down.
// - Frame 10: a strike or a spare earns extra balls so the bonus can be counted (strike: two more; spare: one more), with
//   a fresh rack whenever all ten are down. At most three balls.
// - A running total under every frame once its bonus balls are known.
// - Marks: X a strike, / a spare, - a ball that knocked down nothing, else the count.
// The points exist only inside the one game on screen (the owner's scoresheet decision); nothing is added up across
// games. Tests: rules.test.ts (300, all spares, gutter game, textbook examples, legality fuzz).

export const FRAMES = 10;
/** The most balls one player can throw in a game (nine frames of two, then three). */
export const MAX_BALLS = 21;

export type FrameView = {
  /** Pin counts of this frame's balls so far. */
  balls: number[];
  /** What the scoresheet shows for each ball: "X", "/", "-" or a digit. */
  marks: string[];
  /** The running total up to this frame, once it is known; else null. */
  total: number | null;
};

/** The frames of a list of pin counts, or null if it isn't a legal (possibly unfinished) game. */
export function splitFrames(counts: readonly number[]): number[][] | null {
  const frames: number[][] = [];
  let i = 0;
  for (let f = 0; f < FRAMES - 1 && i < counts.length; f++) {
    const a = counts[i];
    if (!Number.isInteger(a) || a < 0 || a > 10) return null;
    if (a === 10) {
      frames.push([10]);
      i++;
      continue;
    }
    if (i + 1 >= counts.length) {
      frames.push([a]);
      i++;
      break;
    }
    const b = counts[i + 1];
    if (!Number.isInteger(b) || b < 0 || a + b > 10) return null;
    frames.push([a, b]);
    i += 2;
  }
  if (i < counts.length) {
    if (frames.length < FRAMES - 1) return null;
    const last = counts.slice(i);
    if (last.length > 3) return null;
    for (const c of last) if (!Number.isInteger(c) || c < 0 || c > 10) return null;
    const [a, b, c] = last;
    if (b !== undefined && a < 10 && a + b > 10) return null;
    if (c !== undefined) {
      if (a < 10 && a + b < 10) return null; // no third ball without a strike or a spare
      if (a === 10 && b < 10 && b + c > 10) return null; // after a strike, balls 2 and 3 share a rack unless 2 was a strike
    }
    frames.push(last);
  }
  return frames;
}

/** Whether a frame (by index) is finished. */
function frameDone(frame: readonly number[], index: number): boolean {
  if (index < FRAMES - 1) return frame[0] === 10 || frame.length === 2;
  if (frame.length === 3) return true;
  if (frame.length === 2) return frame[0] + frame[1] < 10;
  return false;
}

export function isComplete(counts: readonly number[]): boolean {
  const frames = splitFrames(counts);
  return !!frames && frames.length === FRAMES && frameDone(frames[FRAMES - 1], FRAMES - 1);
}

/**
 * The next ball for this list: its frame (0-9), its ball number in the frame (0-2), and whether the rack is a fresh
 * one (all ten standing). Null once the game is complete or the list isn't legal.
 */
export function nextBall(counts: readonly number[]): { frame: number; ball: number; freshRack: boolean } | null {
  const frames = splitFrames(counts);
  if (!frames) return null;
  if (frames.length === 0) return { frame: 0, ball: 0, freshRack: true };
  const f = frames.length - 1;
  const last = frames[f];
  if (frameDone(last, f)) {
    if (f === FRAMES - 1) return null;
    return { frame: f + 1, ball: 0, freshRack: true };
  }
  if (f < FRAMES - 1) return { frame: f, ball: 1, freshRack: false };
  // Tenth frame, unfinished.
  if (last.length === 1) return { frame: f, ball: 1, freshRack: last[0] === 10 };
  // Two balls and a third earned: a fresh rack after a strike + strike, or after a spare.
  const fresh = last[0] === 10 ? last[1] === 10 : last[0] + last[1] === 10;
  return { frame: f, ball: 2, freshRack: fresh };
}

function mark(count: number, previous: number | null, sameRack: boolean): string {
  if (sameRack && previous !== null && previous + count === 10 && previous < 10) return "/";
  if (count === 10) return "X";
  if (count === 0) return "-";
  return String(count);
}

/** The scoresheet for one player: each frame's marks and running total (null until known), and the total so far. */
export function scoreSheet(counts: readonly number[]): { frames: FrameView[]; total: number; complete: boolean } {
  const frames = splitFrames(counts) ?? [];
  const flat = frames.flat();
  const views: FrameView[] = [];
  let running = 0;
  let known = true;
  let pos = 0;
  for (let f = 0; f < frames.length; f++) {
    const balls = frames[f];
    const marks: string[] = [];
    for (let b = 0; b < balls.length; b++) {
      // In the tenth frame a ball shares a rack with the one before unless that one cleared it.
      let sameRack = b > 0;
      if (f === FRAMES - 1 && b > 0) {
        const prev = balls[b - 1];
        if (prev === 10) sameRack = false;
        else if (b === 2 && balls[0] + balls[1] === 10 && balls[0] < 10) sameRack = false;
      }
      marks.push(mark(balls[b], b > 0 ? balls[b - 1] : null, sameRack));
    }
    let frameScore: number | null = null;
    if (f < FRAMES - 1) {
      if (balls[0] === 10) {
        const bonus = flat.slice(pos + 1, pos + 3);
        frameScore = bonus.length === 2 ? 10 + bonus[0] + bonus[1] : null;
      } else if (balls.length === 2 && balls[0] + balls[1] === 10) {
        const bonus = flat[pos + 2];
        frameScore = bonus === undefined ? null : 10 + bonus;
      } else if (balls.length === 2) frameScore = balls[0] + balls[1];
    } else if (frameDone(balls, f)) frameScore = balls.reduce((s, c) => s + c, 0);
    pos += balls.length;
    if (known && frameScore !== null) {
      running += frameScore;
      views.push({ balls: [...balls], marks, total: running });
    } else {
      known = false;
      views.push({ balls: [...balls], marks, total: null });
    }
  }
  return { frames: views, total: running, complete: frames.length === FRAMES && frameDone(frames[FRAMES - 1], FRAMES - 1) };
}

/** The final total of a complete game, or null. */
export function finalTotal(counts: readonly number[]): number | null {
  const sheet = scoreSheet(counts);
  return sheet.complete ? sheet.total : null;
}
