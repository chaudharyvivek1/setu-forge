/** WP-102 acceptance test — formal proof obligations for the type checker core.
 *
 * The type soundness claim (VER-001) is "a well-typed program does not get stuck at runtime",
 * argued by progress and preservation. This file checks the obligations that argument rests on
 * over the finite domain `src/proofs/domain.ts` enumerates: 33 types (1089 ordered pairs), the
 * closed well-typed terms of the core calculus, a fixed list of ill-typed terms and a list of
 * small Setu programs.
 *
 * Sections:
 *   1. "proofs: type checker core obligations" — the acceptance test: every obligation holds
 *      over the enumerated domain, and the run agrees with the recorded fixture
 *      `tests/fixtures/proofs/expected-obligations.json` (the ids, the titles, the case
 *      counts and the size of the domain);
 *   2. the domain: what it enumerates, that the enumeration is deterministic, and that it
 *      covers every constructor of the core calculus;
 *   3. the report: one line per obligation, the counterexamples under the failures;
 *   4. a deliberately broken rule: each one fails its obligation and names a counterexample;
 *   5. the fixture programs in `tests/fixtures/proofs/programs.json`, checked in place of the
 *      enumerated programs.
 *
 * The obligations themselves are in `src/proofs/obligations.ts`; the core calculus they
 * quantify over is `src/proofs/terms.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ILL_TYPED_TERMS,
  TYPE_DOMAIN,
  enumeratePrograms,
  enumerateTerms,
  typePairs,
  type ProgramCase,
} from "../../src/proofs/domain.js";
import {
  PRODUCTION_ENGINE,
  brokenEngine,
  obligationIds,
  renderReport,
  runObligations,
  type ObligationResult,
  type ProofEngine,
  type ProofReport,
} from "../../src/proofs/obligations.js";
import { PRODUCTION_OPS, inferTerm, isValue, step, type Term } from "../../src/proofs/terms.js";
import {
  EMPTY_SUBSTITUTION,
  extendSubstitution,
  optionalOf,
  typeKey,
  type Substitution,
  type Type,
} from "../../src/types/types.js";

/** The compiled test runs from dist/tests/proofs, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "proofs");

/** The shape of `tests/fixtures/proofs/expected-obligations.json`. */
interface ExpectedObligation {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly cases: number;
}

interface ExpectedFixture {
  readonly status: string;
  readonly domain: ProofReport["domain"];
  readonly obligations: readonly ExpectedObligation[];
}

/** The shape of `tests/fixtures/proofs/programs.json`. */
interface ProgramsFixture {
  readonly programs: readonly ProgramCase[];
}

function readExpected(): ExpectedFixture {
  return JSON.parse(readFileSync(join(FIXTURES, "expected-obligations.json"), "utf8")) as ExpectedFixture;
}

function readPrograms(): readonly ProgramCase[] {
  const fixture = JSON.parse(readFileSync(join(FIXTURES, "programs.json"), "utf8")) as ProgramsFixture;
  return fixture.programs;
}

function obligationOf(report: ProofReport, id: string): ObligationResult {
  const found = report.obligations.find((obligation) => obligation.id === id);
  assert.ok(found !== undefined, `the report has an obligation ${id}`);
  return found;
}

/** The key of a term, for a structural comparison of two enumerations. */
function termShape(term: Term): string {
  return JSON.stringify(term, (key, value: unknown) => {
    if (key === "paramType" || key === "type") {
      return value !== null && typeof value === "object" && "kind" in value
        ? typeKey(value as never)
        : value;
    }
    return value;
  });
}

/** Every constructor kind that occurs anywhere in a term. */
function termKinds(term: Term, found: Set<string> = new Set()): Set<string> {
  found.add(term.kind);
  switch (term.kind) {
    case "lam":
      termKinds(term.body, found);
      break;
    case "app":
      termKinds(term.fn, found);
      termKinds(term.arg, found);
      break;
    case "let":
      termKinds(term.value, found);
      termKinds(term.body, found);
      break;
    case "if":
      termKinds(term.cond, found);
      termKinds(term.then, found);
      termKinds(term.otherwise, found);
      break;
    case "pair":
      termKinds(term.left, found);
      termKinds(term.right, found);
      break;
    case "fst":
    case "snd":
      termKinds(term.pair, found);
      break;
    case "some":
      termKinds(term.value, found);
      break;
    case "list":
      for (const element of term.elements) termKinds(element, found);
      break;
    default:
      break;
  }
  return found;
}

// ---- 1. the acceptance test ---------------------------------------------------------------

test("proofs: type checker core obligations", () => {
  const report = runObligations();
  const expected = readExpected();

  // Every obligation holds over the enumerated domain.
  assert.equal(report.status, "pass", `the obligations failed:\n${renderReport(report)}`);
  assert.equal(report.failures, 0, renderReport(report));
  assert.ok(report.obligations.length >= 15, "the report states the obligations of the core");

  // The domain is the one the fixture records.
  assert.deepEqual(report.domain, expected.domain);

  // The obligations are the recorded ones, in the recorded order, each holding every case.
  assert.deepEqual(
    report.obligations.map((obligation) => obligation.id),
    expected.obligations.map((obligation) => obligation.id),
  );
  assert.deepEqual(obligationIds(), expected.obligations.map((obligation) => obligation.id));
  let cases = 0;
  for (const want of expected.obligations) {
    const got = obligationOf(report, want.id);
    assert.equal(got.title, want.title, `${want.id} is the recorded obligation`);
    assert.equal(got.status, want.status, `${want.id} holds`);
    assert.equal(got.failed, 0, `${want.id} has no failing case`);
    assert.equal(got.checked, want.cases, `${want.id} checks the recorded number of cases`);
    assert.ok(got.checked > 0, `${want.id} checks at least one case`);
    assert.deepEqual(got.counterexamples, [], `${want.id} has no counterexample`);
    assert.ok(got.statement.length > 0, `${want.id} states its property`);
    cases += got.checked;
  }
  assert.equal(report.checked, cases, "the total is the sum of the obligations");

  // The report reads as the plan asks: the obligations, the cases checked, the failures.
  const text = renderReport(report);
  for (const want of expected.obligations) {
    assert.ok(text.includes(`PASS ${want.id} ${want.title}`), `the report has a line for ${want.id}`);
  }
  assert.ok(text.includes("0 failures"));
});

// ---- 2. the domain ------------------------------------------------------------------------

test("proofs: the enumerated domain is deterministic and covers the core", () => {
  // Deterministic: two enumerations give the same types, pairs, terms and programs.
  assert.deepEqual(
    enumerateTerms().map((one) => termShape(one.term)),
    enumerateTerms().map((one) => termShape(one.term)),
    "the term enumeration is deterministic",
  );
  assert.deepEqual(
    enumeratePrograms().map((one) => one.source),
    enumeratePrograms().map((one) => one.source),
    "the program enumeration is deterministic",
  );
  assert.deepEqual(
    typePairs().map((pair) => pair.label),
    typePairs().map((pair) => pair.label),
    "the pair enumeration is deterministic",
  );

  // The type domain is the square of itself, and holds the kinds the core rules mention.
  assert.equal(typePairs().length, TYPE_DOMAIN.length * TYPE_DOMAIN.length);
  const keys = TYPE_DOMAIN.map((type) => typeKey(type));
  assert.equal(new Set(keys).size, TYPE_DOMAIN.length, "no two domain types are the same type");
  const typeKinds = new Set<string>(TYPE_DOMAIN.map((type) => type.kind));
  for (const kind of [
    "prim",
    "never",
    "optional",
    "list",
    "tuple",
    "fn",
    "named",
    "union",
    "var",
    "param",
  ]) {
    assert.ok(typeKinds.has(kind), `the type domain has a ${kind}`);
  }
  const primitives = new Set<string>(
    TYPE_DOMAIN.filter((type) => type.kind === "prim").map((type) => (type.kind === "prim" ? type.name : "")),
  );
  for (const name of ["int", "float", "string", "bool", "bytes", "unit"]) {
    assert.ok(primitives.has(name), `the type domain has the primitive ${name}`);
  }

  // The terms are closed and well typed at the type they were generated at, and the domain
  // covers every constructor of the core calculus.
  const terms = enumerateTerms();
  assert.ok(terms.length >= 50, `the term domain is big enough to mean something (${terms.length})`);
  assert.equal(
    new Set(terms.map((one) => termShape(one.term))).size,
    terms.length,
    "no term is enumerated twice",
  );
  const kinds = new Set<string>();
  for (const { term, type, label } of terms) {
    const typed = inferTerm(term, PRODUCTION_OPS);
    assert.ok(typed.ok, `${label} is well typed: ${typed.ok ? "" : typed.error}`);
    if (typed.ok) assert.equal(typeKey(typed.type), typeKey(type), `${label} has its generated type`);
    termKinds(term, kinds);
  }
  for (const kind of [
    "int",
    "bool",
    "string",
    "unit",
    "var",
    "lam",
    "app",
    "let",
    "if",
    "pair",
    "fst",
    "snd",
    "some",
    "none",
    "list",
  ]) {
    assert.ok(kinds.has(kind), `the term domain covers ${kind}`);
  }

  // The ill-typed terms are rejected by the core rules, each for the reason it is listed with.
  for (const { term, reason } of ILL_TYPED_TERMS) {
    const typed = inferTerm(term, PRODUCTION_OPS);
    assert.equal(typed.ok, false, `${reason}: the term is rejected`);
  }

  // The programs are the enumerated bodies wrapped in a `main` function.
  const programs = enumeratePrograms();
  assert.ok(programs.length >= 10);
  for (const { label, source } of programs) {
    assert.ok(source.includes("fn main() -> int"), `${label} is a program`);
  }
});

// ---- 3. the report ------------------------------------------------------------------------

test("proofs: the report lists the obligations, the cases checked and the failures", () => {
  const report = runObligations();
  const text = renderReport(report);
  const lines = text.split("\n");
  assert.ok(lines[0]?.includes("obligations") && lines[0]?.includes("cases checked"));
  assert.ok(lines[0]?.includes("PASS"), "the summary line carries the status");
  for (const obligation of report.obligations) {
    const mark = obligation.status === "pass" ? "PASS" : "FAIL";
    const line = lines.find((one) => one.startsWith(`${mark} ${obligation.id} `));
    assert.ok(line !== undefined, `the report has a line for ${obligation.id}`);
    assert.ok(line?.includes(`${obligation.checked} cases`));
    assert.ok(line?.includes(`${obligation.failed} failed`));
  }

  // A failing run renders its counterexamples under the obligation that failed.
  const broken = runObligations(brokenEngine({ unify: (_left, _right, substitution) => ({ ok: true, substitution }) }));
  assert.equal(broken.status, "fail");
  const brokenText = renderReport(broken);
  assert.ok(brokenText.includes("FAIL U-04 "), "the failing obligation is marked FAIL");
  assert.ok(brokenText.includes("  counterexample: "), "the counterexample is printed");
  assert.ok(brokenText.includes("FAIL"), "the summary says the run failed");
});

// ---- 4. a deliberately broken rule --------------------------------------------------------

/** One broken rule: the engine, and the obligation that must catch it. */
interface BrokenRule {
  readonly what: string;
  readonly engine: ProofEngine;
  readonly obligation: string;
  /** The obligation's counterexample must name a case the broken rule cannot get right. */
  readonly caseIncludes: string;
}

/** A checker that answers differently every time it is asked. */
function flakyChecker(): ProofEngine["checkSource"] {
  let calls = 0;
  return (source: string) => {
    calls += 1;
    return {
      diagnostics: [
        { code: "E4001", message: `check ${calls} of ${source.length} characters`, start: 0, end: 1 },
      ],
      typedNodes: calls,
    };
  };
}

const BROKEN_RULES: readonly BrokenRule[] = [
  {
    what: "unify says yes to everything",
    engine: brokenEngine({ unify: (_left, _right, substitution) => ({ ok: true, substitution }) }),
    obligation: "U-04",
    caseIncludes: "int ~ string",
  },
  {
    what: "unify says no to everything",
    engine: brokenEngine({
      unify: (left, right) => ({
        ok: false,
        error: {
          kind: "mismatch",
          left,
          right,
          path: [],
          pathText: "(root)",
          reason: "always no",
          message: "always no",
        },
      }),
    }),
    obligation: "U-05",
    caseIncludes: "never",
  },
  {
    what: "unify skips the occurs check",
    engine: brokenEngine({
      unify: (left, right, substitution) =>
        left.kind === "var" && right.kind === "list"
          ? { ok: true, substitution: extendSubstitution(substitution, left.id, right) }
          : PRODUCTION_ENGINE.unify(left, right, substitution),
    }),
    obligation: "U-06",
    caseIncludes: "?0 ~ list[?0]",
  },
  {
    what: "unify does not return a unifier",
    engine: brokenEngine({
      unify: (left, right, substitution) =>
        left.kind === "var" || right.kind === "var"
          ? { ok: true, substitution }
          : PRODUCTION_ENGINE.unify(left, right, substitution),
    }),
    obligation: "U-04",
    caseIncludes: "?0",
  },
  {
    what: "normalize wraps every type in an optional",
    engine: brokenEngine({ normalize: (type) => optionalOf(type) }),
    obligation: "S-01",
    caseIncludes: "int",
  },
  {
    what: "substitute does nothing",
    engine: brokenEngine({ substitute: (type) => type }),
    obligation: "S-04",
    caseIncludes: "?0 := int",
  },
  {
    what: "step never steps",
    engine: brokenEngine({ step: () => null }),
    obligation: "T-03",
    caseIncludes: " : ",
  },
  {
    what: "stepping a let returns the bound value, not the body",
    engine: brokenEngine({
      step: (term) => (term.kind === "let" ? term.value : step(term)),
    }),
    obligation: "T-04",
    caseIncludes: " : ",
  },
  {
    what: "the term rules use a unify that says yes to everything",
    engine: brokenEngine({
      ops: Object.freeze({
        unify: (_left: Type, _right: Type, substitution: Substitution) => ({
          ok: true as const,
          substitution,
        }),
        normalize: PRODUCTION_ENGINE.normalize,
      }),
    }),
    obligation: "T-02",
    caseIncludes: 'fn(z: int) { z }("a")',
  },
  {
    what: "the checker throws at the unify step",
    engine: brokenEngine({
      checkSource: () => {
        throw new Error("unify crashed");
      },
    }),
    obligation: "C-01",
    caseIncludes: "program-00",
  },
  {
    what: "the checker is not deterministic",
    engine: brokenEngine({ checkSource: flakyChecker() }),
    obligation: "C-02",
    caseIncludes: "program-00",
  },
];

test("proofs: a deliberately broken rule fails its obligation with a counterexample", () => {
  for (const rule of BROKEN_RULES) {
    const report = runObligations(rule.engine);
    assert.equal(report.status, "fail", `${rule.what}: the run must fail`);
    const obligation = obligationOf(report, rule.obligation);
    assert.equal(
      obligation.status,
      "fail",
      `${rule.what}: ${rule.obligation} (${obligation.title}) must fail`,
    );
    assert.ok(obligation.failed >= 1, `${rule.what}: at least one case fails`);
    assert.ok(
      obligation.counterexamples.length >= 1,
      `${rule.what}: the failure carries a counterexample`,
    );
    const counterexample = obligation.counterexamples[0];
    assert.ok(counterexample !== undefined);
    assert.ok(counterexample.case.length > 0, `${rule.what}: the counterexample names its case`);
    assert.ok(counterexample.detail.length > 0, `${rule.what}: the counterexample says what failed`);
    assert.ok(
      counterexample.case.includes(rule.caseIncludes),
      `${rule.what}: the counterexample names ${JSON.stringify(rule.caseIncludes)}, got ${JSON.stringify(counterexample.case)}`,
    );
    // At most three counterexamples are kept, and never more than the failures.
    assert.ok(obligation.counterexamples.length <= 3);
    assert.ok(obligation.counterexamples.length <= obligation.failed);
  }
});

test("proofs: the production engine is the compiler's own rules", () => {
  // The production engine is `src/types/unify.ts`, `src/types/types.ts` and the core rules.
  const int = { kind: "prim", name: "int" } as const;
  const string = { kind: "prim", name: "string" } as const;
  assert.equal(PRODUCTION_ENGINE.unify(int, string, EMPTY_SUBSTITUTION).ok, false);
  assert.equal(PRODUCTION_ENGINE.unify(optionalOf(int), optionalOf(int), EMPTY_SUBSTITUTION).ok, true);
  assert.equal(PRODUCTION_ENGINE.normalize({ kind: "named", name: "Option", args: [int] }).kind, "optional");
  assert.equal(PRODUCTION_OPS.normalize({ kind: "named", name: "list", args: [int] }).kind, "list");

  // The term rules of the production engine reject an ill-typed term and type a well-typed one.
  assert.equal(PRODUCTION_ENGINE.inferTerm({ kind: "fst", pair: { kind: "int", value: 0 } }).ok, false);
  const applied: Term = {
    kind: "app",
    fn: { kind: "lam", param: "x", paramType: int, body: { kind: "var", name: "x" } },
    arg: { kind: "int", value: 1 },
  };
  const typed = PRODUCTION_ENGINE.inferTerm(applied);
  assert.equal(typed.ok, true);
  assert.equal(typed.ok ? typeKey(typed.type) : "", typeKey(int));

  // A value has no next step; an application of a lambda does.
  const value: Term = { kind: "int", value: 1 };
  assert.equal(isValue(value), true);
  assert.equal(step(value), null);
  assert.equal(isValue(applied), false);
  assert.deepEqual(step(applied), { kind: "int", value: 1 });

  // A broken engine leaves the production engine alone.
  const broken = brokenEngine({ unify: (_left, _right, substitution) => ({ ok: true, substitution }) });
  assert.notEqual(broken.unify, PRODUCTION_ENGINE.unify);
  assert.equal(PRODUCTION_ENGINE.unify(int, string, EMPTY_SUBSTITUTION).ok, false);
  assert.equal(broken.unify(int, string, EMPTY_SUBSTITUTION).ok, true);
});

// ---- 5. the fixture programs --------------------------------------------------------------

test("proofs: the fixture programs pass the compiler-level obligations", () => {
  const programs = readPrograms();
  assert.ok(programs.length >= 10, "the fixture holds a corpus");
  for (const { label, source } of programs) {
    assert.ok(source.length > 0, `${label} has a source`);
  }
  const report = runObligations(PRODUCTION_ENGINE, { programs });
  assert.equal(report.status, "pass", renderReport(report));
  assert.equal(report.domain.programs, programs.length);
  for (const id of ["C-01", "C-02"]) {
    const obligation = obligationOf(report, id);
    assert.equal(obligation.checked, programs.length, `${id} checks every fixture program`);
    assert.equal(obligation.failed, 0, `${id} holds over the fixture programs`);
  }

  // The same broken checker fails the obligation over the fixture corpus too.
  const broken = runObligations(
    brokenEngine({
      checkSource: () => {
        throw new Error("unify crashed");
      },
    }),
    { programs },
  );
  const crashed = obligationOf(broken, "C-01");
  assert.equal(crashed.status, "fail");
  assert.equal(crashed.failed, programs.length);
  assert.ok(crashed.counterexamples[0]?.detail.includes("unify crashed"));
});
