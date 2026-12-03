import { describe, expect, it } from "vitest";
import { INPUT_SYMBOLS, RACING_MAX_STREAM_CHARS, decodeInputs, encodeInputs, inputSymbol, symbolInput } from "@/lib/games/racing/inputs";
import { RACING_MAX_TICKS } from "@/lib/games/racing/sim";
import { seededRandom } from "@/lib/games/seeded";

// Ghost Racing input streams (inputs.ts): one letter per steer/pedal combination, run-length encoded, exactly one
// spelling per stream, caps on characters and ticks.

describe("input symbols", () => {
  it("cover steer -3..3 x three pedals, one letter each", () => {
    const seen = new Set<number>();
    for (let steer = -3; steer <= 3; steer++)
      for (const pedal of [0, 1, 2] as const) {
        const sym = inputSymbol(steer, pedal);
        expect(symbolInput(sym)).toEqual({ steer, pedal });
        seen.add(sym);
      }
    expect(seen.size).toBe(INPUT_SYMBOLS);
    expect(Math.min(...seen)).toBe(0);
    expect(Math.max(...seen)).toBe(20);
  });
});

describe("run-length streams", () => {
  it("round-trip any symbols (fuzz)", () => {
    const random = seededRandom(2026);
    for (let round = 0; round < 300; round++) {
      const length = 1 + Math.floor(random() * 4000);
      const symbols = new Uint8Array(length);
      let current = Math.floor(random() * INPUT_SYMBOLS);
      for (let i = 0; i < length; i++) {
        if (random() < 0.15) current = Math.floor(random() * INPUT_SYMBOLS);
        symbols[i] = current;
      }
      const stream = encodeInputs(symbols);
      const back = decodeInputs(stream);
      expect(back).not.toBeNull();
      expect(Array.from(back!)).toEqual(Array.from(symbols));
      // Canonical: encoding what was decoded gives the same text.
      expect(encodeInputs(back!)).toBe(stream);
    }
  });

  it("write runs as a letter and a count of 2 or more", () => {
    expect(encodeInputs([9, 9, 9, 10, 9])).toBe("j3kj");
    expect(Array.from(decodeInputs("j120k3j")!)).toHaveLength(124);
  });

  it("refuse every other spelling", () => {
    for (const bad of ["", "j1", "j0", "j01", "jj", "j3j2", "v", "J3", "j 3", "3j", "j-2", "j3\n", "j99999999"]) {
      expect(decodeInputs(bad), bad).toBeNull();
    }
  });

  it("refuse streams over the caps", () => {
    expect(decodeInputs(`j${RACING_MAX_TICKS}`)).not.toBeNull();
    expect(decodeInputs(`j${RACING_MAX_TICKS + 1}`)).toBeNull();
    expect(decodeInputs(`j${RACING_MAX_TICKS - 1}k`)).not.toBeNull();
    expect(decodeInputs(`j${RACING_MAX_TICKS}k`)).toBeNull();
    const long = "jk".repeat(RACING_MAX_STREAM_CHARS / 2 + 1);
    expect(decodeInputs(long)).toBeNull();
  });
});
