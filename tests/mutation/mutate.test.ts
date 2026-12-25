/** WP-101 acceptance test — mutation testing on the type checker.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-101.md` — "Mutation testing on the type
 * checker"; `docs/setu-plan/10-research/mutation-testing.md` (RES-016), "What faults to inject
 * and what the score means".
 *
 * Sections:
 *   1. "mutation testing: type checker mutants" — the acceptance test: mutants are generated
 *      from a type-checker source text, a fake runner that fails on a mutant has it counted
 *      killed, the survivors are the mutants the runner passed, and the score is killed / total;
 *   2. generation — one edit per mutant, each operator doing what it says, and the sites it must
 *      not touch (strings, templates, comments, type arguments, postfix `!`, the first `case`
 *      label), plus the options, determinism and the recorded fixture;
 *   3. the real type-checker source — every `src/typecheck/*.ts` yields mutants, and every one of
 *      them is a one-edit copy of the text;
 *   4. the runner contract — a synchronous runner, an asynchronous one, a runner that throws, an
 *      empty mutant list, and a runner called once per mutant in order;
 *   5. scoring several sources and the report text.
 *
 * The runner is always a fake: no test here spawns the suite. The fixtures live in
 * tests/fixtures/mutation/: `typecheck-snippet.txt` is the source text the acceptance test
 * mutates, and `expected-mutants.json` is the mutant list the generator must produce for it.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  MUTATION_OPERATORS,
  formatMutant,
  formatMutationReport,
  generateMutants,
  generateMutantsFromSources,
  runMutants,
  scoreMutants,
  scoreSources,
  tokenize,
  type Mutant,
  type MutantRun,
  type MutantRunner,
  type MutationOperator,
} from "../../src/mutation/mutate.js";

/** The compiled test runs from dist/tests/mutation, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "mutation");

const SNIPPET_FILE = "typecheck-snippet.txt";

function snippet(): string {
  return readFileSync(join(FIXTURES, SNIPPET_FILE), "utf8");
}

/** The offset of a 1-based line and column in `text`. */
function offsetOf(text: string, line: number, column: number): number {
  let offset = 0;
  for (let current = 1; current < line; current += 1) {
    const next = text.indexOf("\n", offset);
    assert.ok(next >= 0, `line ${line} is in the text`);
    offset = next + 1;
  }
  return offset + column - 1;
}

/** The mutated text with the edit at the mutant's own line and column applied back out: the
 *  original text, recovered from the mutant. */
function undo(mutant: Mutant, original: string): string {
  const at = offsetOf(original, mutant.line, mutant.column);
  const mutatedAt = offsetOf(mutant.source, mutant.line, mutant.column);
  return (
    mutant.source.slice(0, mutatedAt) + mutant.original + mutant.source.slice(mutatedAt + mutant.replacement.length)
  );
}

/** A fake test-suite runner: it "runs the suite" against the mutant and reports the suite failed
 *  when the mutant is one of `kills`, and passed otherwise. Every mutant it is handed is
 *  recorded, so a test can check the runner saw each mutant once, in order. */
function fakeRunner(
  kills: (mutant: Mutant) => boolean,
  seen: Mutant[] = [],
): MutantRunner {
  return (mutant: Mutant): MutantRun => {
    seen.push(mutant);
    return kills(mutant)
      ? { passed: false, detail: "suite failed" }
      : { passed: true };
  };
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("mutation testing: type checker mutants", async () => {
  const source = snippet();
  const mutants = generateMutants(source, { file: SNIPPET_FILE });

  // The source is a slice of type-checker code, and the mutants are its mutation sites.
  assert.equal(mutants.length, 27);
  const operators = new Set(mutants.map((mutant) => mutant.operator));
  assert.deepEqual([...operators].sort(), ["case", "comparison", "equality", "logical", "negation"]);

  // Every mutant is the source text with exactly one operator changed.
  for (const mutant of mutants) {
    assert.notEqual(mutant.source, source);
    assert.equal(mutant.source.length, source.length - mutant.original.length + mutant.replacement.length);
    assert.equal(undo(mutant, source), source);
  }

  // A runner that fails on a mutant kills it. This fake suite catches the equality flips and
  // nothing else, so those are killed and the rest survive.
  const seen: Mutant[] = [];
  const score = await scoreMutants(
    source,
    fakeRunner((mutant) => mutant.operator === "equality", seen),
    { file: SNIPPET_FILE },
  );

  assert.equal(seen.length, mutants.length);
  assert.deepEqual(seen, mutants);
  assert.equal(score.total, 27);
  assert.equal(score.killed, 13);
  assert.equal(score.survived, 14);
  assert.equal(score.score, 13 / 27);
  assert.equal(score.results.length, 27);
  assert.equal(score.survivors.length, 14);
  assert.ok(score.survivors.every((result) => result.status === "survived"));
  assert.ok(score.survivors.every((result) => result.mutant.operator !== "equality"));
  assert.ok(score.survivors.every((result) => result.detail === ""));
  assert.ok(
    score.results
      .filter((result) => result.status === "killed")
      .every((result) => result.mutant.operator === "equality" && result.detail === "suite failed"),
  );

  // The report states the score and lists the surviving mutants.
  const report = formatMutationReport(score);
  const lines = report.split("\n");
  assert.equal(lines[0], "mutation score: 0.4815 (13 killed / 27 total, 14 survived)");
  assert.equal(lines[1], "survivors:");
  assert.equal(lines.length, 2 + 14);
  assert.ok(report.includes(formatMutant(score.survivors[0]!.mutant)));

  // A suite that catches every mutant scores 1 and lists no survivor.
  const perfect = await scoreMutants(source, fakeRunner(() => true), { file: SNIPPET_FILE });
  assert.equal(perfect.score, 1);
  assert.equal(perfect.survived, 0);
  assert.equal(formatMutationReport(perfect).split("\n")[1], "survivors: none");

  // A suite that catches nothing scores 0.
  const blind = await scoreMutants(source, fakeRunner(() => false), { file: SNIPPET_FILE });
  assert.equal(blind.score, 0);
  assert.equal(blind.killed, 0);
  assert.equal(blind.survivors.length, 27);
});

// ---- 2. generation ----------------------------------------------------------------------------

test("generation: the fixture's mutants are the recorded ones", () => {
  const expected = JSON.parse(readFileSync(join(FIXTURES, "expected-mutants.json"), "utf8")) as {
    file: string;
    mutants: { operator: string; line: number; column: number; original: string; replacement: string }[];
  };
  const actual = generateMutants(snippet(), { file: SNIPPET_FILE }).map((mutant) => ({
    operator: mutant.operator,
    line: mutant.line,
    column: mutant.column,
    original: mutant.original,
    replacement: mutant.replacement,
  }));
  assert.deepEqual(actual, expected.mutants);
  assert.equal(actual.length, 27);
});

test("generation: each operator makes the fault it names", () => {
  const cases: {
    source: string;
    operator: MutationOperator;
    original: string;
    replacement: string;
    mutated: string;
    line: number;
  }[] = [
    {
      source: "const ok = count < min;\n",
      operator: "comparison",
      original: "<",
      replacement: "<=",
      mutated: "const ok = count <= min;\n",
      line: 1,
    },
    {
      source: "const ok = count >= min;\n",
      operator: "comparison",
      original: ">=",
      replacement: ">",
      mutated: "const ok = count > min;\n",
      line: 1,
    },
    {
      source: "const same = a.kind === b.kind;\n",
      operator: "equality",
      original: "===",
      replacement: "!==",
      mutated: "const same = a.kind !== b.kind;\n",
      line: 1,
    },
    {
      source: "const both = isNumeric(a) && isNumeric(b);\n",
      operator: "logical",
      original: "&&",
      replacement: "||",
      mutated: "const both = isNumeric(a) || isNumeric(b);\n",
      line: 1,
    },
    {
      source: "const bad = !isBool(type);\n",
      operator: "negation",
      original: "!",
      replacement: "",
      mutated: "const bad = isBool(type);\n",
      line: 1,
    },
    {
      source: 'switch (stmt.kind) {\n  case "letStmt":\n    return a;\n  case "exprStmt":\n    return b;\n}\n',
      operator: "case",
      original: 'case "exprStmt":',
      replacement: "",
      mutated: 'switch (stmt.kind) {\n  case "letStmt":\n    return a;\n  \n    return b;\n}\n',
      line: 4,
    },
  ];
  for (const expected of cases) {
    const mutants = generateMutants(expected.source, { file: "sample.ts" });
    assert.equal(mutants.length, 1, `one site in ${JSON.stringify(expected.source)}`);
    const mutant = mutants[0]!;
    assert.equal(mutant.operator, expected.operator);
    assert.equal(mutant.original, expected.original);
    assert.equal(mutant.replacement, expected.replacement);
    assert.equal(mutant.source, expected.mutated);
    assert.equal(mutant.file, "sample.ts");
    assert.equal(mutant.line, expected.line);
    if (expected.original !== "") assert.ok(mutant.description.includes(expected.original));
    assert.equal(mutant.id, `${mutant.operator}@sample.ts:${mutant.line}:${mutant.column}`);
  }
});

test("generation: the site's line and column point at the mutated text", () => {
  const source = snippet();
  for (const mutant of generateMutants(source, { file: SNIPPET_FILE })) {
    const at = offsetOf(source, mutant.line, mutant.column);
    assert.equal(
      source.slice(at, at + mutant.original.length),
      mutant.original,
      `${mutant.id} points at its own original text`,
    );
    // The mutated text is the original text with that span replaced.
    assert.equal(
      mutant.source,
      source.slice(0, at) + mutant.replacement + source.slice(at + mutant.original.length),
    );
  }
});

test("generation: strings, templates and comments are not mutation sites", () => {
  const source = [
    "// a comment: a === b && c !== d, !x, a < b, case \"x\":",
    "/* a block comment: a === b || c !== d */",
    'const ops = new Set(["===", "&&", "||", "!"]);',
    "const quoted = 'a === b';",
    "const message = `Found ${found}, expected ${expected} && ok`;",
    "const live = a === b;",
    "",
  ].join("\n");
  const mutants = generateMutants(source, { file: "sample.ts" });
  assert.equal(mutants.length, 1);
  assert.equal(mutants[0]!.operator, "equality");
  assert.equal(mutants[0]!.line, 6);
  assert.equal(mutants[0]!.original, "===");
});

test("generation: type arguments and postfix assertions are not mutation sites", () => {
  const source = [
    'const logic: ReadonlySet<string> = new Set(["and", "or"]);',
    "type Maybe = Array<string> | null;",
    "const type = new Map<string, number>();",
    "const same = a.kind < b.kind;",
    "const value = result!;",
    "const ok = !result;",
    "",
  ].join("\n");
  const mutants = generateMutants(source, { file: "sample.ts" });
  const comparisons = mutants.filter((mutant) => mutant.operator === "comparison");
  assert.equal(comparisons.length, 1);
  assert.equal(comparisons[0]!.line, 4);
  assert.equal(comparisons[0]!.original, "<");
  const negations = mutants.filter((mutant) => mutant.operator === "negation");
  assert.equal(negations.length, 1);
  assert.equal(negations[0]!.line, 6);
  assert.equal(negations[0]!.original, "!");
});

test("generation: the first case label of a switch is kept", () => {
  const source = [
    "switch (node.kind) {",
    '  case "letStmt":',
    "    return 1;",
    '  case "exprStmt":',
    "    return 2;",
    "  default:",
    "    return 0;",
    "}",
    "",
  ].join("\n");
  const mutants = generateMutants(source, { file: "sample.ts" });
  const cases = mutants.filter((mutant) => mutant.operator === "case");
  assert.equal(cases.length, 1);
  assert.equal(cases[0]!.original, 'case "exprStmt":');
  assert.equal(cases[0]!.line, 4);
  // The `case` word outside a switch is not a label, and the word in a comment is not code.
  const outside = generateMutants('const label = "case";\n// case "x":\n', { file: "sample.ts" });
  assert.deepEqual(outside, []);
});

test("generation: the operators option filters and maxMutants caps", () => {
  const source = snippet();
  const all = generateMutants(source, { file: SNIPPET_FILE });
  const equalityOnly = generateMutants(source, { file: SNIPPET_FILE, operators: ["equality"] });
  assert.equal(equalityOnly.length, 13);
  assert.ok(equalityOnly.every((mutant) => mutant.operator === "equality"));
  assert.deepEqual(equalityOnly, all.filter((mutant) => mutant.operator === "equality"));

  const none = generateMutants(source, { file: SNIPPET_FILE, operators: [] });
  assert.deepEqual(none, []);

  const capped = generateMutants(source, { file: SNIPPET_FILE, maxMutants: 3 });
  assert.deepEqual(capped, all.slice(0, 3));

  const zero = generateMutants(source, { file: SNIPPET_FILE, maxMutants: 0 });
  assert.deepEqual(zero, []);
});

test("generation: the same source gives the same mutants, and every id is unique", () => {
  const source = snippet();
  const first = generateMutants(source, { file: SNIPPET_FILE });
  const second = generateMutants(source, { file: SNIPPET_FILE });
  assert.deepEqual(second, first);
  const ids = new Set(first.map((mutant) => mutant.id));
  assert.equal(ids.size, first.length);
  for (const mutant of first) {
    assert.ok(MUTATION_OPERATORS.includes(mutant.operator));
    assert.ok(mutant.description.length > 0);
  }
  // The default file label when none is given.
  assert.equal(generateMutants("const x = a === b;\n")[0]!.file, "<source>");
  assert.equal(generateMutants("const x = a === b;\n")[0]!.id, "equality@<source>:1:13");
});

test("generation: a source with no mutation site has no mutants", () => {
  assert.deepEqual(generateMutants("", { file: "empty.ts" }), []);
  assert.deepEqual(generateMutants("export const answer = 42;\n", { file: "const.ts" }), []);
});

test("generation: several sources keep their own file names", () => {
  const mutants = generateMutantsFromSources([
    { name: "a.ts", source: "const ok = a === b;\n" },
    { name: "b.ts", source: "const bad = !flag;\n" },
  ]);
  assert.equal(mutants.length, 2);
  assert.equal(mutants[0]!.file, "a.ts");
  assert.equal(mutants[0]!.id, "equality@a.ts:1:14");
  assert.equal(mutants[1]!.file, "b.ts");
  assert.equal(mutants[1]!.operator, "negation");
  assert.equal(mutants[1]!.id, "negation@b.ts:1:13");
  // The options still filter and cap across the sources.
  const capped = generateMutantsFromSources(
    [
      { name: "a.ts", source: "const ok = a === b;\n" },
      { name: "b.ts", source: "const bad = !flag;\n" },
    ],
    { operators: ["negation"], maxMutants: 1 },
  );
  assert.equal(capped.length, 1);
  assert.equal(capped[0]!.file, "b.ts");
});

test("tokenize: comments and whitespace are dropped and adjacency is recorded", () => {
  const tokens = tokenize("a === b // trailing ===\n/* block */ c!<d\n");
  assert.deepEqual(
    tokens.map((token) => token.text),
    ["a", "===", "b", "c", "!", "<", "d"],
  );
  assert.deepEqual(
    tokens.map((token) => token.spaceBefore),
    [false, true, true, true, false, false, false],
  );
  assert.equal(tokens[1]!.kind, "operator");
  assert.equal(tokens[0]!.kind, "ident");
  assert.deepEqual(tokenize(""), []);
});

// ---- 3. the real type-checker source ----------------------------------------------------------

test("the real type checker: every src/typecheck file yields one-edit mutants", () => {
  const dir = join(ROOT, "src", "typecheck");
  const files = readdirSync(dir).filter((name) => name.endsWith(".ts")).sort();
  assert.ok(files.includes("check.ts"), "the type checker's check.ts is there");
  assert.ok(files.length >= 4, "the type checker has several files");

  const ids = new Set<string>();
  const total = { equality: 0, logical: 0, comparison: 0, negation: 0, case: 0 } as Record<MutationOperator, number>;
  for (const file of files) {
    const source = readFileSync(join(dir, file), "utf8");
    const mutants = generateMutants(source, { file });
    assert.ok(mutants.length > 0, `${file} has mutation sites`);
    for (const mutant of mutants) {
      assert.equal(mutant.file, file);
      assert.equal(undo(mutant, source), source, `${mutant.id} is a one-edit copy`);
      assert.equal(mutant.source.length, source.length - mutant.original.length + mutant.replacement.length);
      assert.ok(!ids.has(mutant.id), `${mutant.id} is unique`);
      ids.add(mutant.id);
      total[mutant.operator] += 1;
    }
  }
  // Every operator has sites in the type checker: the faults are the ones the code can have.
  for (const operator of MUTATION_OPERATORS) assert.ok(total[operator] > 0, `${operator} has sites`);

  // A small set for a quick run: the cap keeps the first mutants in source order.
  const checkSource = readFileSync(join(dir, "check.ts"), "utf8");
  const sample = generateMutants(checkSource, { file: "check.ts", maxMutants: 8 });
  assert.equal(sample.length, 8);
  assert.deepEqual(
    sample,
    generateMutants(checkSource, { file: "check.ts" }).slice(0, 8),
  );
});

// ---- 4. the runner contract -------------------------------------------------------------------

test("runner: a synchronous runner is accepted and kills what it fails on", async () => {
  const mutants = generateMutants("const a = x === y;\nconst b = !z;\n", { file: "s.ts" });
  assert.equal(mutants.length, 2);
  const score = await runMutants(mutants, (mutant) => ({ passed: mutant.operator !== "equality" }));
  assert.equal(score.total, 2);
  assert.equal(score.killed, 1);
  assert.equal(score.survived, 1);
  assert.equal(score.score, 0.5);
  assert.equal(score.results[0]!.status, "killed");
  assert.equal(score.results[1]!.status, "survived");
  assert.equal(score.survivors.length, 1);
  assert.equal(score.survivors[0]!.mutant.operator, "negation");
});

test("runner: an asynchronous runner is awaited", async () => {
  const mutants = generateMutants("const a = x === y;\n", { file: "s.ts" });
  const runner: MutantRunner = async () => {
    await Promise.resolve();
    return { passed: false, detail: "1 test failed" };
  };
  const score = await runMutants(mutants, runner);
  assert.equal(score.killed, 1);
  assert.equal(score.results[0]!.detail, "1 test failed");
});

test("runner: a runner that throws has not passed, and its error is the detail", async () => {
  const mutants = generateMutants("const a = x === y;\nconst b = !z;\n", { file: "s.ts" });
  let calls = 0;
  const score = await runMutants(mutants, () => {
    calls += 1;
    if (calls === 1) throw new Error("suite crashed");
    return { passed: true };
  });
  assert.equal(score.total, 2);
  assert.equal(score.killed, 1);
  assert.equal(score.results[0]!.status, "killed");
  assert.equal(score.results[0]!.detail, "runner threw: suite crashed");
  assert.equal(score.results[1]!.status, "survived");
  assert.equal(score.score, 0.5);
});

test("runner: no mutants is a score of 1 with nothing to kill", async () => {
  const score = await runMutants([], () => ({ passed: true }));
  assert.equal(score.total, 0);
  assert.equal(score.killed, 0);
  assert.equal(score.survived, 0);
  assert.equal(score.score, 1);
  assert.deepEqual(score.results, []);
  assert.deepEqual(score.survivors, []);
  assert.equal(formatMutationReport(score), "mutation score: 1.0000 (0 killed / 0 total, 0 survived)\nsurvivors: none");
});

test("runner: it is called once per mutant, in order, and sees the mutant", async () => {
  const mutants = generateMutants(snippet(), { file: SNIPPET_FILE });
  const seen: string[] = [];
  const score = await scoreMutants(
    snippet(),
    (mutant) => {
      seen.push(mutant.id);
      return { passed: mutant.line % 2 === 0 };
    },
    { file: SNIPPET_FILE },
  );
  assert.deepEqual(seen, mutants.map((mutant) => mutant.id));
  const survivors = mutants.filter((mutant) => mutant.line % 2 === 0);
  assert.equal(score.survived, survivors.length);
  assert.deepEqual(
    score.survivors.map((result) => result.mutant.id),
    survivors.map((mutant) => mutant.id),
  );
  assert.equal(score.score, (mutants.length - survivors.length) / mutants.length);
});

// ---- 5. several sources and the report --------------------------------------------------------

test("scoring: several sources are one run with one score", async () => {
  const score = await scoreSources(
    [
      { name: "a.ts", source: "const ok = a === b;\n" },
      { name: "b.ts", source: "const bad = !flag;\n" },
    ],
    (mutant) => ({ passed: mutant.file === "b.ts" }),
  );
  assert.equal(score.total, 2);
  assert.equal(score.killed, 1);
  assert.equal(score.score, 0.5);
  assert.equal(score.survivors.length, 1);
  assert.equal(score.survivors[0]!.mutant.id, "negation@b.ts:1:13");

  // scoreMutants is generateMutants then runMutants.
  const single = await scoreMutants("const ok = a === b;\n", () => ({ passed: false }), { file: "a.ts" });
  assert.deepEqual(single.results.map((result) => result.mutant.id), ["equality@a.ts:1:14"]);
  assert.equal(single.score, 1);
});

test("report: the score line, the survivors and the no-survivor line", async () => {
  const source = "const ok = a === b;\nconst bad = !flag;\n";
  const mutants = generateMutants(source, { file: "sample.ts" });

  const partial = await runMutants(mutants, fakeRunner((mutant) => mutant.operator === "equality"));
  assert.equal(
    formatMutationReport(partial),
    [
      "mutation score: 0.5000 (1 killed / 2 total, 1 survived)",
      "survivors:",
      '  - negation@sample.ts:2:13: drop the negation "!"',
    ].join("\n"),
  );

  const all = await runMutants(mutants, fakeRunner(() => true));
  assert.equal(
    formatMutationReport(all),
    "mutation score: 1.0000 (2 killed / 2 total, 0 survived)\nsurvivors: none",
  );

  // A survivor's detail, when the runner gave one, rides on its line.
  const withDetail = await runMutants(mutants, () => ({ passed: true, detail: "suite passed in 3s" }));
  assert.equal(
    formatMutationReport(withDetail).split("\n")[2],
    '  - equality@sample.ts:1:14: flip the equality "===" to "!==" (suite passed in 3s)',
  );

  assert.equal(
    formatMutant(mutants[0]!),
    'equality@sample.ts:1:14: flip the equality "===" to "!=="',
  );
});
