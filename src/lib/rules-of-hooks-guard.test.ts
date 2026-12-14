import { readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// A hook called after an early return (or conditionally) changes the hook count between renders, and React throws
// "Rendered more hooks than during the previous render" (#310). share-target-gate.tsx shipped exactly that in
// 1b9ac27: mounted in the root layout, every share-in crashed to global-error. This runs ONLY that rule over src.

const ROOT = path.resolve(__dirname, "..", "..");
const RULE = "react-hooks/rules-of-hooks";

describe("react-hooks/rules-of-hooks guard", () => {
  it(
    "no rules-of-hooks violation anywhere under src",
    async () => {
      const eslint = new ESLint({
        cwd: ROOT,
        overrideConfig: { rules: { [RULE]: "error" } },
        ruleFilter: ({ ruleId }) => ruleId === RULE,
        errorOnUnmatchedPattern: false,
        warnIgnored: false,
        // Generated Prisma client: no React, and the largest files in src.
        ignorePatterns: ["src/generated/**"],
      });
      const results = await eslint.lintFiles(["src/**/*.{ts,tsx}"]);
      const problems = results.flatMap((r) =>
        r.messages
          .filter((m) => m.ruleId === RULE || m.fatal)
          .map((m) => `${path.relative(ROOT, r.filePath)}:${m.line}:${m.column} ${m.ruleId ?? "fatal"} ${m.message}`),
      );
      expect(results.length).toBeGreaterThan(100);
      expect(problems, problems.join("\n")).toEqual([]);
    },
    180_000,
  );
});

describe("share-target-gate.tsx hook order (source guard)", () => {
  it("calls no hook after the `if (!share) return null;` early return", () => {
    const src = readFileSync(path.join(ROOT, "src/components/share-target-gate.tsx"), "utf8");
    const lines = src.split("\n");
    const earlyReturn = lines.findIndex((l) => l.trim() === "if (!share) return null;");
    expect(earlyReturn).toBeGreaterThan(0);
    const offenders = lines
      .map((l, i) => ({ l, n: i + 1 }))
      .slice(earlyReturn + 1)
      .filter(({ l }) => /(^|[^A-Za-z0-9_.$])use[A-Z][A-Za-z0-9_]*\s*[(<]/.test(l));
    expect(offenders.map(({ l, n }) => `${n}: ${l.trim()}`)).toEqual([]);
    // The two hooks moved out of the render body must still exist above the return.
    const head = lines.slice(0, earlyReturn).join("\n");
    expect(head).toMatch(/const requestKeysRef = useRef\(/);
    expect(head).toMatch(/const \[postingNote, setPostingNote\] = useState</);
  });
});
