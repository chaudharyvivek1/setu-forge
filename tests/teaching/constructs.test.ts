/** GAP-19 — the teaching set and the pitfalls guide teach the constructs the compiler now has.
 *
 * Three gaps closed after `docs/guides/pitfalls.md` and `docs/teaching/examples.jsonl` were
 * written: a list literal parses (`[1, 2, 3]`), `match` is emitted by the JavaScript backend and
 * runs, and an enum case is an ordinary expression (`Colour.Red`). The guide and the set said
 * otherwise. This test is the one that fails before that refresh and passes after it:
 *
 *   1. every `match`-topic example of the teaching set writes a real `match` expression, and the
 *      compiler emits and runs it;
 *   2. every `lists`-topic example writes a real list literal, and the compiler emits and runs it;
 *   3. the pitfalls guide no longer describes a closed gap as a gap.
 *
 * The set's own acceptance test (`tests/teaching/set.test.ts`) already compiles and runs all 200
 * examples; what it does not say is that the `match` and `lists` examples must use the construct
 * they are named for. That is what this file adds.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { compileToJs } from "../../src/conformance/runner.js";

/** The compiled test runs from `dist/tests/teaching`, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..", "..");

const EXAMPLES = join(ROOT, "docs", "teaching", "examples.jsonl");
const GUIDE = join(ROOT, "docs", "guides", "pitfalls.md");

/** One record of the set, as the JSONL file stores it. */
interface Example {
  readonly id: string;
  readonly topic: string;
  readonly prompt: string;
  readonly code: string;
  readonly expectedOutput: string;
  readonly diagnostics: readonly string[];
}

const SET: readonly Example[] = readFileSync(EXAMPLES, "utf8")
  .slice(0, -1)
  .split("\n")
  .map((line) => JSON.parse(line) as Example);

/** The examples of one topic. */
function topic(name: string): readonly Example[] {
  return SET.filter((example) => example.topic === name);
}

/** The guide with its fenced code blocks removed, so a sentence quoted inside an example is not
 *  read as prose. */
function guideProse(): string {
  return readFileSync(GUIDE, "utf8").replace(/```[\s\S]*?```/g, "");
}

test("GAP-19: the match examples write match, and it compiles and runs", () => {
  const examples = topic("match");
  assert.equal(examples.length, 12, `the set holds ${examples.length} match examples, not 12`);
  for (const example of examples) {
    assert.match(
      example.code,
      /\bmatch\b/,
      `${example.id}: the example does not contain a match expression`,
    );
    const compiled = compileToJs(example.code);
    assert.equal(
      compiled.emitted,
      true,
      `${example.id}: the compiler emits no module for it (${compiled.emissionDiagnosticCodes.join(", ")})`,
    );
    assert.deepEqual(
      [...compiled.diagnosticCodes],
      [...example.diagnostics],
      `${example.id}: setuc check reports [${compiled.diagnosticCodes.join(", ")}], the record lists [${example.diagnostics.join(", ")}]`,
    );
    // A model that has read the older guides was told match is E8902; the prompt says it is not.
    assert.equal(
      example.prompt.includes("E8902"),
      true,
      `${example.id}: the prompt does not name the E8902 the old guides gave for match`,
    );
  }
});

test("GAP-19: the lists examples write a list literal, and it compiles and runs", () => {
  const examples = topic("lists");
  assert.equal(examples.length, 10, `the set holds ${examples.length} lists examples, not 10`);
  for (const example of examples) {
    // A list literal is a bracketed value: `[]`, or a bracketed, comma-separated list of
    // elements (`[1, 2]`, `["a", "b"]`). A `list[int]` type annotation is neither.
    assert.match(
      example.code,
      /\[\s*\]|\[[^[\]]*,[^[\]]*\]/,
      `${example.id}: the example writes no list literal`,
    );
    const compiled = compileToJs(example.code);
    assert.equal(
      compiled.emitted,
      true,
      `${example.id}: the compiler emits no module for it (${compiled.emissionDiagnosticCodes.join(", ")})`,
    );
    assert.deepEqual(
      [...compiled.diagnosticCodes],
      [...example.diagnostics],
      `${example.id}: setuc check reports [${compiled.diagnosticCodes.join(", ")}], the record lists [${example.diagnostics.join(", ")}]`,
    );
    assert.equal(
      example.prompt.includes("E2001"),
      true,
      `${example.id}: the prompt does not name the E2001 the old guides gave for a list literal`,
    );
  }
});

test("GAP-19: the pitfalls guide no longer calls a closed gap a gap", () => {
  assert.equal(existsSync(GUIDE), true, `the guide is missing: ${GUIDE}`);
  const prose = guideProse();

  // The three sentences the guide carried while the gaps were open. Each one was true of the
  // compiler of the day and is false of this one.
  const closed: readonly (readonly [string, RegExp])[] = [
    ["a list literal does not parse", /list\s+literal[^.]{0,60}does not parse/i],
    ["match is refused by the JavaScript backend", /Construct not emitted by the JavaScript backend/i],
    ["a match statement is refused by build", /A `match` used as a statement passes `check` and is refused by `build`/i],
    ["an enum case is E4019", /`let c = Colour\.Red` is `E4019`/i],
    ["rebinding a let is silent", /A `const` reassigned\s+the same way is silent too/i],
  ];
  for (const [what, pattern] of closed) {
    assert.doesNotMatch(prose, pattern, `the guide still says ${what}`);
  }

  // And the three behaviours it must now state.
  assert.match(prose, /`match` works/, "the guide does not say that match works");
  assert.match(prose, /list literal parses/i, "the guide does not say that a list literal parses");
  assert.match(prose, /Enum values work now/i, "the guide does not say that an enum value works");
});
