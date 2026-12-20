import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BowlingMatchBoard, type BowlingMatchBoardProps } from "@/components/games/bowling-match-board";
import { BowlingLane, type BowlingPlayback } from "@/components/games/bowling-lane";
import { ballColorOf } from "@/components/games/bowling-match-view";
import { bowlingMatchView, playBowlingMatch, replayBowlingMatch, type BowlingMatchServices } from "@/lib/games/bowling/match";
import type { BowlingMatchFormat } from "@/lib/games/bowling/format";
import type { MatchSeries, MatchView } from "@/lib/games/matches";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { format } from "@/lib/i18n/locales";

// The online Bowling board (bowling-match-board.tsx) rendered for real, in every state (invited, your turn, the other
// player's turn, a throw playing back, finished) and every format (a Quick game, the full ten frames, a game of a best
// of three): always ONE lane (with its one Sound button) from the shared BowlingLane, and the controls (one aiming
// hint, one Stand / Aim / Power / Curve slider each, one Roll button) exactly once on your turn and never otherwise.
// The lane part of the markup is byte for byte what BowlingLane renders on its own with the same props (the component
// solo and one-device play render), so its limits, labels and behaviour are the solo screen's.

const en = DICTIONARIES.en.games;
const still: BowlingMatchServices = { wobble: () => () => 0.5 };
const GUTTER = "x400a600p50h3";
let seq = 0;

function bowlingAfter(tokens: string[], fmt: BowlingMatchFormat) {
  const key = `board-test-${++seq}`;
  let moves = "";
  for (const token of tokens) {
    const out = playBowlingMatch(moves, token, still, key, fmt);
    if (!out.ok) throw new Error(out.reason);
    moves = out.moves;
  }
  return bowlingMatchView(replayBowlingMatch(moves, still, key, fmt)!, fmt);
}

const SERIES: MatchSeries = { game: 2, you: 1, them: 0, over: false, outcome: null, bestOf: 3 };

function matchView(over: { fmt: BowlingMatchFormat; tokens?: string[]; status?: MatchView["status"]; you?: 1 | 2; series?: MatchSeries | null }): MatchView {
  const bowling = bowlingAfter(over.tokens ?? [], over.fmt);
  const you = over.you ?? 1;
  const status = over.status ?? "ACTIVE";
  return {
    id: `cmatchboard${seq}`,
    game: "bowling",
    space: { kind: "CONNECTION", id: null, name: null },
    opponent: { id: "cother000001", name: "Amara", username: "amara" },
    youInvited: false,
    you,
    status,
    moves: (over.tokens ?? []).join(" "),
    moveCount: (over.tokens ?? []).length,
    turn: status !== "ACTIVE" || bowling.turn === null ? null : bowling.turn === you ? "you" : "them",
    result: null,
    inviteExpiresAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    playAgain: null,
    series: over.series ?? null,
    level: null,
    bowling,
    bowlingFormat: over.fmt,
  };
}

function props(view: MatchView, extra: Partial<BowlingMatchBoardProps> = {}): BowlingMatchBoardProps {
  const active = view.status === "ACTIVE";
  return {
    view,
    name: "Amara",
    active,
    canRoll: active && view.turn === "you",
    queued: 0,
    sending: false,
    playback: null,
    onPlaybackDone: () => {},
    onRoll: () => {},
    ...extra,
  };
}

/** useId differs with the tree position; everything else must match. */
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(node)
    .replace(/<!-- -->/g, "")
    .replace(/(id|for)="[^"]*"/g, '$1="_"');
const count = (text: string, part: string) => text.split(part).length - 1;

const CONTROLS = {
  stage: 'class="bowling-stage ',
  sound: `${en.bowling.sound.label}</button>`,
  hint: en.bowling.controls.pointerHint,
  range: 'type="range"',
  stand: `${en.bowling.controls.positionLabel}: `,
  aim: `${en.bowling.controls.aimLabel}: `,
  power: `${en.bowling.controls.powerLabel}: `,
  curve: `${en.bowling.controls.curveLabel}: `,
  roll: `>${en.bowling.controls.roll}</button>`,
} as const;

function expectOneLane(out: string, controls: boolean, label: string) {
  expect(count(out, CONTROLS.stage), `${label} lane`).toBe(1);
  expect(count(out, CONTROLS.sound), `${label} sound`).toBe(1);
  const n = controls ? 1 : 0;
  for (const key of ["hint", "stand", "aim", "power", "curve", "roll"] as const) expect(count(out, CONTROLS[key]), `${label} ${key}`).toBe(n);
  expect(count(out, CONTROLS.range), `${label} sliders`).toBe(controls ? 4 : 0);
}

const FORMATS: { label: string; fmt: BowlingMatchFormat; series: MatchSeries | null }[] = [
  { label: "Quick game", fmt: "quick", series: null },
  { label: "full ten frames", fmt: "full", series: null },
  { label: "full game of a best of three", fmt: "full", series: SERIES },
];

describe("the online Bowling board: one lane, one set of controls", () => {
  for (const { label, fmt, series } of FORMATS) {
    describe(label, () => {
      it("shows the controls exactly once on your turn, with the solo screen's turn line", () => {
        const view = matchView({ fmt, series });
        expect(view.turn).toBe("you");
        const out = html(createElement(BowlingMatchBoard, props(view)));
        expectOneLane(out, true, `${label} your turn`);
        expect(out).toContain(en.bowling.turn.you);
      });

      it("shows the one lane and no controls while invited, on the other player's turn, during a playback and once finished", () => {
        const states: [string, MatchView, Partial<BowlingMatchBoardProps>][] = [
          ["invited", matchView({ fmt, series, status: "INVITED" }), {}],
          ["their turn", matchView({ fmt, series, you: 2 }), {}],
          ["sending", matchView({ fmt, series }), { canRoll: false, sending: true }],
          ["playback", matchView({ fmt, series, tokens: [GUTTER], you: 2 }), { canRoll: false, queued: 1, playback: {} as BowlingPlayback }],
          ["finished", matchView({ fmt, series, status: "FINISHED" }), {}],
        ];
        for (const [state, view, extra] of states) expectOneLane(html(createElement(BowlingMatchBoard, props(view, extra))), false, `${label} ${state}`);
      });

      it("renders the lane exactly as BowlingLane does with the same props (the component solo and one-device play use)", () => {
        const view = matchView({ fmt, series });
        const board = html(createElement(BowlingMatchBoard, props(view)));
        const lane = html(
          createElement(BowlingLane, {
            standing: view.bowling!.standing,
            ballColor: ballColorOf(1),
            who: en.bowling.turn.you,
            canRoll: true,
            turnKey: view.id,
            playback: null,
            onPlaybackDone: () => {},
            onRoll: () => {},
          }),
        );
        expect(board).toContain(lane);
      });

      it("shows one scoreboard with each player as a bowler, whose turn it is named", () => {
        const out = html(createElement(BowlingMatchBoard, props(matchView({ fmt, series }))));
        expect(count(out, "<table")).toBe(1);
        expect(out).toContain(`>${en.bowling.you}<`);
        expect(out).toContain("Amara");
        expect(out).toContain(`(${en.bowling.sheet.up})`);
        if (fmt === "quick") {
          expect(out).toContain(format(en.bowling.together.throwHeader, { n: 3 }));
          expect(out).not.toContain("bowling-sheet");
        } else {
          expect(out).toContain("bowling-sheet");
          expect(out).toContain(format(en.bowling.sheet.frame, { n: 10 }));
        }
      });
    });
  }
});
