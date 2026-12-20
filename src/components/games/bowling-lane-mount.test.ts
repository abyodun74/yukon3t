import { createElement, type ReactElement } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  findAll,
  hasClass,
  installMiniDom,
  MiniEvent,
  propOrAttr,
  uninstallMiniDom,
  type MiniDocument,
  type MiniElement,
} from "@/lib/testing/mini-dom";
import {
  bowlingMatchView,
  playBowlingMatch,
  replayBowlingMatch,
  type BowlingMatchServices,
} from "@/lib/games/bowling/match";
import type { BowlingMatchFormat } from "@/lib/games/bowling/format";
import type { MatchView } from "@/lib/games/matches";
import { dealView } from "@/lib/games/deals";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";

// The real Bowling screens MOUNTED with react-dom/client (on src/lib/testing/mini-dom.ts) and played through whole
// games by pressing Roll again and again: every throw sent, answered and played back to its end, in all three modes
// (online "With someone", solo against the computer, two to four players on one device). After every step the page must
// hold exactly ONE lane (one .bowling-stage, one Sound button, one renderer alive) and the controls (four sliders, one
// Roll button) at most once. A static render (renderToStaticMarkup) can't see this: the owner's "the more you press Roll,
// it kept duplicating" (2026-12-20, online, build 11a20ec) came from React RECONCILIATION across re-renders: the lane and
// the Play again panel were siblings with the same key (`key={view.id}`), so on each re-render React lost track of the
// old lane, never removed its DOM (nor disposed its renderer) and mounted a new one next to it.

const fake = vi.hoisted(() => {
  type Renderer = { playing: (() => void) | null; disposed: boolean };
  const renderers: Renderer[] = [];
  /** The reduced-motion flag of every throw handed to a renderer. */
  const reduced: boolean[] = [];
  const server = {
    moves: "",
    key: "mount-test",
    fmt: "full" as "full" | "quick",
    realtime: null as null | (() => void | Promise<void>),
  };
  return { renderers, reduced, server };
});

vi.mock("@/components/games/bowling-flat", () => ({
  createFlatRenderer: () => {
    const r = { playing: null as (() => void) | null, disposed: false };
    fake.renderers.push(r);
    return {
      kind: "2d",
      setScene() {},
      play(
        _frames: unknown,
        _falls: unknown,
        onDone: () => void,
        onStart?: () => void,
        reducedMotion = false,
      ) {
        fake.reduced.push(reducedMotion);
        r.playing = onDone;
        onStart?.();
      },
      stop() {
        r.playing = null;
      },
      toLane: () => null,
      resize() {},
      dispose() {
        r.playing = null;
        r.disposed = true;
      },
    };
  },
}));

vi.mock("@/components/games/bowling-sound", () => ({
  playBowlingThrow: () => {},
  releaseBowlingSound: () => {},
  setBowlingSoundOff: () => {},
  unlockBowlingSound: () => {},
  stopBowlingSound: () => {},
  useBowlingSoundOff: () => false,
}));

const still: BowlingMatchServices = { wobble: () => () => 0.5 };
const MATCH_ID = "cmountmatch01";

function serverView(): MatchView {
  const { moves, key, fmt } = fake.server;
  const game = replayBowlingMatch(
    moves,
    still,
    key,
    fmt as BowlingMatchFormat,
  )!;
  const bowling = bowlingMatchView(game, fmt as BowlingMatchFormat);
  const tokens = moves === "" ? [] : moves.split(" ");
  const over = bowling.over;
  return {
    id: MATCH_ID,
    game: "bowling",
    space: { kind: "CONNECTION", id: null, name: null },
    opponent: { id: "cother000001", name: "Amara", username: "amara" },
    youInvited: true,
    you: 1,
    status: over ? "FINISHED" : "ACTIVE",
    moves,
    moveCount: tokens.length,
    turn:
      over || bowling.turn === null
        ? null
        : bowling.turn === 1
          ? "you"
          : "them",
    result: over ? { endReason: "FINAL_TALLY", winner: "you" } : null,
    inviteExpiresAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    playAgain: null,
    series: null,
    level: null,
    bowling,
    bowlingFormat: fmt,
  };
}

function serverPlay(token: string) {
  const out = playBowlingMatch(
    fake.server.moves,
    token,
    still,
    fake.server.key,
    fake.server.fmt,
  );
  if (!out.ok) throw new Error(out.reason);
  fake.server.moves = out.moves;
}

vi.mock("@/app/actions/game-matches", () => ({
  getGameMatches: async () => ({ matches: [serverView()] }),
  getGameMatch: async () => ({ match: serverView() }),
  playMatchMove: async (input: {
    matchId: string;
    move: string;
    expectedMoveCount: number;
  }) => {
    const view = serverView();
    if (input.expectedMoveCount !== view.moveCount || view.turn !== "you")
      return { error: "stale" };
    serverPlay(input.move);
    return { match: serverView() };
  },
  resignMatch: async () => ({ error: "invalid" }),
  respondToMatchInvite: async () => ({ error: "invalid" }),
  cancelMatchInvite: async () => ({ error: "invalid" }),
  getMatchSpaces: async () => ({ error: "invalid" }),
  inviteToMatch: async () => ({ error: "invalid" }),
  playAgain: async () => ({ error: "invalid" }),
  searchMatchOpponents: async () => ({ error: "invalid" }),
}));

vi.mock("@/lib/realtime-client", () => ({
  useRealtimeEvent: (
    _channel: string,
    _event: string,
    handler: () => void | Promise<void>,
  ) => {
    fake.server.realtime = handler;
  },
}));

vi.mock("@/app/actions/games", () => ({
  loadBowlingDeal: async () => ({ error: "other" }),
  submitBowlingGame: async () => ({ error: "check_failed" }),
}));
vi.mock("@/lib/posthog-client", () => ({ capturePostHogEvent: () => {} }));
vi.mock("@/lib/celebration-sound", () => ({
  unlockCelebrationSound: () => {},
}));
vi.mock("@/components/games/celebrate-unlock", () => ({
  celebrateGameUnlock: () => {},
}));

const en = DICTIONARIES.en.games.bowling;

// Whole games, played throw by throw: slow under a full parallel run.
vi.setConfig({ testTimeout: 60_000 });

let doc: MiniDocument;
let act: typeof import("react").act;
let createRoot: typeof import("react-dom/client").createRoot;
let errors: string[] = [];
const realError = console.error;

beforeAll(async () => {
  doc = installMiniDom();
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  act = (await import("react")).act;
  createRoot = (await import("react-dom/client")).createRoot;
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  };
});

afterAll(() => {
  console.error = realError;
  uninstallMiniDom();
});

afterEach(() => {
  errors = [];
  fake.renderers.length = 0;
  fake.reduced.length = 0;
  delete (window as unknown as Record<string, unknown>).matchMedia;
});

async function mount(el: ReactElement) {
  const host = doc.createElement("div");
  doc.body.appendChild(host);
  const root = createRoot(host as unknown as Element);
  await act(async () => {
    root.render(el);
  });
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const buttons = (root: MiniElement) =>
  findAll(root, (el) => el.localName === "button");
const buttonByText = (root: MiniElement, text: string) =>
  buttons(root).find((b) => b.textContent.trim() === text) ?? null;

/** What the page holds right now: lanes, Sound buttons, sliders, Roll buttons, renderers still alive. */
function census(root: MiniElement) {
  return {
    lanes: findAll(root, (el) => hasClass(el, "bowling-stage")).length,
    sound: buttons(root).filter(
      (b) =>
        b.hasAttribute("aria-pressed") &&
        b.textContent.includes(en.sound.label),
    ).length,
    sliders: findAll(
      root,
      (el) => el.localName === "input" && propOrAttr(el, "type") === "range",
    ).length,
    roll: buttons(root).filter((b) => b.textContent.trim() === en.controls.roll)
      .length,
    renderers: fake.renderers.filter((r) => !r.disposed).length,
  };
}

/** Exactly one lane (and one renderer), with the controls once or not at all; `lanes` 0 only where the screen hides it. */
function expectOneLane(root: MiniElement, where: string, lanes: 0 | 1 = 1) {
  const c = census(root);
  expect({
    where,
    ...c,
    controlsOk: c.sliders === 0 || c.sliders === 4,
  }).toEqual({
    where,
    lanes,
    sound: lanes,
    sliders: c.sliders === 4 ? 4 : 0,
    roll: c.sliders === 4 ? 1 : 0,
    renderers: lanes,
    controlsOk: true,
  });
}

async function click(el: MiniElement) {
  await act(async () => {
    el.dispatchEvent(new MiniEvent("click"));
  });
}

/** Plays every throw handed to the lane to its end (the renderer reports each done), one after another. */
async function finishPlayback(
  root: MiniElement,
  where: string,
  lanesNow: () => 0 | 1 = () => 1,
) {
  for (let guard = 0; guard < 100; guard++) {
    const busy = fake.renderers.filter((r) => !r.disposed && r.playing);
    if (busy.length === 0) return;
    expect(busy.length).toBe(1);
    const done = busy[0].playing!;
    busy[0].playing = null;
    await act(async () => done());
    expectOneLane(root, `${where} (playback)`, lanesNow());
  }
  throw new Error("playback never ended");
}

function duplicateKeyWarnings() {
  return errors.filter((e) => e.includes("same key"));
}

describe("online Bowling (With someone): one lane however many times Roll is pressed", () => {
  for (const fmt of ["quick", "full"] as const) {
    it(`a whole ${fmt} game, Roll pressed for every throw and the other player's throws arriving live`, async () => {
      fake.server.moves = "";
      fake.server.key = `mount-${fmt}`;
      fake.server.fmt = fmt;
      const { BowlingMatches } =
        await import("@/components/games/bowling-matches");
      const { host, unmount } = await mount(
        createElement(BowlingMatches, {
          viewerId: "cviewer00001",
          openMatchId: MATCH_ID,
        }),
      );
      expectOneLane(host, "opened");
      let rolls = 0;
      for (
        let guard = 0;
        guard < 60 && serverView().status === "ACTIVE";
        guard++
      ) {
        if (serverView().turn === "you") {
          const roll = buttonByText(host, en.controls.roll);
          expect(
            roll,
            `Roll shows on your turn (throw ${rolls + 1})`,
          ).not.toBeNull();
          await click(roll!);
          rolls++;
          expectOneLane(host, `after Roll ${rolls}`);
          // A second press while the throw is out must do nothing.
          const again = buttonByText(host, en.controls.roll);
          if (again) await click(again);
          expectOneLane(host, `after a second press ${rolls}`);
          await finishPlayback(host, `roll ${rolls}`);
        } else {
          serverPlay("x400a600p50h3");
          await act(async () => {
            await fake.server.realtime?.();
          });
          expectOneLane(host, `their throw after roll ${rolls}`);
          await finishPlayback(host, `their throw after roll ${rolls}`);
        }
        expectOneLane(host, `settled after roll ${rolls}`);
      }
      expect(serverView().status).toBe("FINISHED");
      expect(rolls).toBeGreaterThanOrEqual(fmt === "quick" ? 3 : 10);
      expectOneLane(host, "game over");
      expect(duplicateKeyWarnings()).toEqual([]);
      await unmount();
      expect(census(doc.body)).toMatchObject({ lanes: 0, renderers: 0 });
    });
  }
});

describe("solo Bowling against the computer: one lane however many times Roll is pressed", () => {
  for (const reducedMotion of [false, true]) {
    it(`a whole game, Roll pressed for every throw, the computer's throws played back too${reducedMotion ? " (Remove animations on: every throw still plays and ends)" : ""}`, async () => {
      if (reducedMotion)
        (window as unknown as Record<string, unknown>).matchMedia = (
          q: string,
        ) => ({ matches: q.includes("reduce"), media: q });
      const { BowlingSolo } = await import("@/components/games/bowling-solo");
      const deal = {
        ...dealView("bowling", "beginner", "b01")!,
        ticket: "ticket",
      };
      const initial = {
        progress: {
          cleared: { beginner: 0, intermediate: 0, expert: 0 },
          unlocked: ["beginner" as const],
        },
        deal,
        cleared: false,
      };
      const { host, unmount } = await mount(
        createElement(BowlingSolo, { viewerId: "cviewer00002", initial }),
      );
      expectOneLane(host, "opened");
      let rolls = 0;
      for (let guard = 0; guard < 40; guard++) {
        const roll = buttonByText(host, en.controls.roll);
        if (!roll) break;
        await click(roll);
        rolls++;
        expectOneLane(host, `after Roll ${rolls}`);
        const again = buttonByText(host, en.controls.roll);
        if (again) await click(again);
        await finishPlayback(host, `roll ${rolls}`);
        expectOneLane(host, `settled after roll ${rolls}`);
      }
      expect(rolls).toBeGreaterThanOrEqual(10);
      expect(buttonByText(host, en.controls.roll)).toBeNull();
      expectOneLane(host, "game over");
      expect(fake.reduced.length).toBeGreaterThanOrEqual(rolls);
      expect(new Set(fake.reduced)).toEqual(new Set([reducedMotion]));
      expect(duplicateKeyWarnings()).toEqual([]);
      await unmount();
      expect(census(doc.body)).toMatchObject({ lanes: 0, renderers: 0 });
    });
  }
});

describe("two to four players on one device: one lane however many times Roll is pressed", () => {
  for (const players of [2, 4]) {
    it(`${players} players, a whole game, hand-over screens in between`, async () => {
      const { BowlingPass } = await import("@/components/games/bowling-pass");
      const { format } = await import("@/lib/i18n/locales");
      const { host, unmount } = await mount(createElement(BowlingPass));
      const count = buttons(host).length;
      expect(count).toBeGreaterThan(0);
      const radio = findAll(
        host,
        (el) =>
          el.localName === "input" &&
          propOrAttr(el, "type") === "radio" &&
          propOrAttr(el, "value") === String(players),
      );
      expect(radio).toHaveLength(1);
      await act(async () => {
        radio[0].checked = true;
        radio[0].dispatchEvent(new MiniEvent("click"));
      });
      await click(buttonByText(host, en.pass.start)!);
      expectOneLane(host, "started");
      const readyTexts = Array.from({ length: players }, (_, i) =>
        format(en.pass.ready, { name: format(en.pass.player, { n: i + 1 }) }),
      );
      const readyButton = () =>
        buttons(host).find((b) => readyTexts.includes(b.textContent.trim()));
      let rolls = 0;
      for (let guard = 0; guard < 120; guard++) {
        const ready = readyButton();
        if (ready) {
          expectOneLane(host, `hand-over after roll ${rolls}`, 0);
          await click(ready);
          expectOneLane(host, `took the phone after roll ${rolls}`);
          continue;
        }
        const roll = buttonByText(host, en.controls.roll);
        if (!roll) break;
        await click(roll);
        rolls++;
        expectOneLane(host, `after Roll ${rolls}`);
        const again = buttonByText(host, en.controls.roll);
        if (again) await click(again);
        await finishPlayback(host, `roll ${rolls}`, () =>
          readyButton() ? 0 : 1,
        );
      }
      expect(rolls).toBeGreaterThanOrEqual(players * 10);
      expect(buttonByText(host, en.pass.again)).not.toBeNull();
      expectOneLane(host, "game over");
      expect(duplicateKeyWarnings()).toEqual([]);
      await unmount();
      expect(census(doc.body)).toMatchObject({ lanes: 0, renderers: 0 });
    });
  }
});

describe("the cause: two siblings with the same key", () => {
  it("React leaves the first one's DOM behind on every re-render and mounts another (why the lane stacked up)", async () => {
    const { Fragment, useState } = await import("react");
    let bump = () => {};
    const Board = () => createElement("div", { className: "probe-board" });
    const Panel = () => null;
    function Screen() {
      const [n, setN] = useState(0);
      bump = () => setN((x) => x + 1);
      // A falsy child before the keyed pair (like the hidden invite answer above the lane) sends React to its keyed map.
      return createElement(
        Fragment,
        null,
        createElement("p", null, String(n)),
        false,
        createElement(Board, { key: "m1" }),
        createElement(Panel, { key: "m1" }),
      );
    }
    const { host, unmount } = await mount(createElement(Screen));
    const boards = () =>
      findAll(host, (el) => hasClass(el, "probe-board")).length;
    expect(boards()).toBe(1);
    await act(async () => bump());
    await act(async () => bump());
    expect(boards()).toBe(3);
    expect(duplicateKeyWarnings().length).toBeGreaterThan(0);
    await unmount();
  });

  it("no games screen gives two siblings the match id as their key (Play again's key is its own)", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = `${process.cwd()}/src/components/games`;
    const offenders: string[] = [];
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".tsx"))) {
      const source = readFileSync(`${dir}/${file}`, "utf8");
      if ((source.match(/key=\{view\.id\}/g) ?? []).length > 1)
        offenders.push(`${file}: key={view.id} more than once`);
      if (/<PlayAgainPanel key=\{view\.id\}/.test(source))
        offenders.push(`${file}: PlayAgainPanel keyed by the bare match id`);
    }
    expect(offenders).toEqual([]);
    const screens = readdirSync(dir).filter((f) => /-matches\.tsx$/.test(f));
    expect(screens.length).toBeGreaterThanOrEqual(6);
    for (const file of screens) {
      const source = readFileSync(`${dir}/${file}`, "utf8");
      if (source.includes("<PlayAgainPanel"))
        expect(source, file).toContain(
          "<PlayAgainPanel key={`play-again-${view.id}`}",
        );
    }
  });
});
