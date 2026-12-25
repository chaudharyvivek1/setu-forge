/** WP-058 acceptance test — match lowering to decision trees (PASS-024, S-024).
 *
 * PASS-024 says the pass "compiles match expressions into decision trees over tag tests and
 * field reads", that it is a pure function of its input, and that its one internal failure is an
 * unhandled pattern row. This file pins that down.
 *
 * Sections:
 *   1. "match lowering: decision tree" — the acceptance test itself: a two-arm match lowers to a
 *      single test, an enum match tests the tag, the tree picks the same arm as the matrix
 *      usefulness order, and an unreachable arm is reported;
 *   2. the fixtures: every JSON fixture in tests/fixtures/match-lower/ lowers to the tree, the
 *      report and the walk results its `expect` block states;
 *   3. the renderer: `renderTree` output is a pure function of the tree, and the tree prints as
 *      the fixture snapshot says;
 *   4. the model: `renderPattern`, `renderCtor`, `treeStats`, `armsOf`, `uncoveredWitness`;
 *   5. determinism and purity: the same input gives the same tree, and neither the arms nor the
 *      AST patterns are modified.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DIAGNOSTIC_RECORDS } from "../../src/exhaustiveness/diagnostics.js";
import { ctorKey, type Ctor } from "../../src/exhaustiveness/matrix.js";
import type { MatchArm, Pattern } from "../../src/frontend/ast.js";
import type { Span } from "../../src/frontend/token.js";
import {
  armsOf,
  firstMatchingArm,
  lowerMatch,
  matchesValue,
  renderCtor,
  renderPattern,
  renderTree,
  treeStats,
  uncoveredWitness,
  walkTree,
  type DecisionTree,
  type LeafNode,
  type LowerArm,
  type LowerEnv,
  type LoweringReport,
  type MatchToLower,
  type TestNode,
  type TestValue,
} from "../../src/passes/match-lower.js";
import {
  BOOL,
  INT,
  STRING,
  listOf,
  named,
  prim,
  tupleOf,
  type Type,
} from "../../src/types/types.js";

/** The compiled test runs from dist/tests/passes, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "match-lower");

// ---- the small type universe the tests match on ------------------------------------------------

const ENUM_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  Colour: ["Red", "Green", "Blue"],
  Small: ["A", "B"],
};

/** A struct the tests match on: two fields, `x` then `y`, both `int`. */
const POINT_FIELDS: readonly string[] = ["x", "y"];

const COLOUR: Type = named("Colour");
const POINT: Type = named("Point");

/** The hooks the pass needs, over the small type universe the tests use. */
const env: LowerEnv = {
  structFields(structName: string): readonly string[] | null {
    return structName === "Point" ? POINT_FIELDS : null;
  },
  signature(type: Type) {
    if (type.kind === "never") return { constructors: [], complete: true };
    if (type.kind === "prim" && type.name === "bool") {
      return {
        constructors: [
          { kind: "bool", value: true },
          { kind: "bool", value: false },
        ],
        complete: true,
      };
    }
    if (type.kind === "tuple") {
      return { constructors: [{ kind: "tuple", arity: type.elements.length }], complete: true };
    }
    if (type.kind === "named") {
      const variants = ENUM_VARIANTS[type.name];
      if (variants !== undefined) {
        return {
          constructors: variants.map((variant) => ({
            kind: "enum" as const,
            enumName: type.name,
            variant,
          })),
          complete: true,
        };
      }
      if (type.name === "Point") {
        return {
          constructors: [{ kind: "struct", structName: "Point", fields: POINT_FIELDS }],
          complete: true,
        };
      }
    }
    return { constructors: [], complete: false };
  },
  argumentTypes(ctor: Ctor, type: Type): readonly Type[] {
    if (ctor.kind === "struct" && type.kind === "named" && type.name === "Point") {
      return [INT, INT];
    }
    if (ctor.kind === "tuple" && type.kind === "tuple") return type.elements;
    if (ctor.kind === "list" && type.kind === "list") {
      return Array.from({ length: ctor.length }, () => type.element);
    }
    return [];
  },
};

// ---- small constructors for patterns written by hand -------------------------------------------

/** A span for a pattern the test builds by hand. */
function span(start: number): Span {
  return { start, end: start + 1 };
}

function wild(): Pattern {
  return { kind: "wildcardPat", span: span(0) };
}

function enumPat(enumName: string, variant: string): Pattern {
  return { kind: "enumPat", enumName, variant, span: span(0) };
}

function litPat(literalKind: "int" | "bool" | "string", text: string): Pattern {
  return { kind: "literalPat", literalKind, text, span: span(0) };
}

function arm(pattern: Pattern, body: string): LowerArm {
  return { pattern, body };
}

/** A value of the enum `Colour`, as a walker sees it. */
function colour(variant: string): TestValue {
  return { kind: "ctor", key: ctorKey({ kind: "enum", enumName: "Colour", variant }), args: [] };
}

function boolValue(value: boolean): TestValue {
  return { kind: "ctor", key: ctorKey({ kind: "bool", value }), args: [] };
}

function intValue(text: string): TestValue {
  return { kind: "ctor", key: ctorKey({ kind: "literal", literalKind: "int", text }), args: [] };
}

/** Every node of a tree, tests, leaves and fails, in render order. */
function nodesOf(tree: DecisionTree): DecisionTree[] {
  const out: DecisionTree[] = [];
  const walk = (node: DecisionTree): void => {
    out.push(node);
    switch (node.kind) {
      case "leaf":
        if (node.otherwise !== null) walk(node.otherwise);
        return;
      case "fail":
        return;
      case "test":
        for (const branch of node.cases) walk(branch.tree);
        if (node.default !== null) walk(node.default);
        return;
    }
  };
  walk(tree);
  return out;
}

/** The root of the tree as a test node: the acceptance test asserts on the shape of a small
 *  match, so the root is always one. */
function rootTest(report: LoweringReport): TestNode {
  const tree = report.tree;
  assert.equal(tree.kind, "test", "the lowered tree starts with a test on the scrutinee");
  return tree as TestNode;
}

function leafOf(tree: DecisionTree): LeafNode {
  assert.equal(tree.kind, "leaf", "expected a leaf");
  return tree as LeafNode;
}

// ---- fixtures ----------------------------------------------------------------------------------

/** The JSON shape of a fixture: a match to lower and what lowering it must produce. */
interface Fixture {
  readonly name: string;
  readonly note: string;
  readonly subject: string;
  readonly subjectType: unknown;
  readonly arms: readonly { readonly pattern: unknown; readonly body: string }[];
  readonly expect: {
    readonly tree: string;
    readonly tests: number;
    readonly leaves: number;
    readonly exhaustive: boolean;
    readonly witness: string | null;
    readonly unreachable: readonly number[];
    readonly diagnostics: readonly { readonly code: string; readonly detail: string }[];
    readonly walks: readonly { readonly value: unknown; readonly arm: number | null }[];
  };
}

/** Add the span every AST node carries: the fixture JSON writes patterns without one. */
function hydrate(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hydrate);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    out[key] = hydrate(inner);
  }
  if (typeof out.kind === "string" && out.span === undefined) out.span = { start: 0, end: 1 };
  return out;
}

/** The type a fixture's `subjectType` names. */
function typeOf(spec: unknown): Type {
  const record = spec as { kind?: string; name?: string; elements?: unknown[]; element?: unknown };
  switch (record.kind) {
    case "named":
      return named(record.name ?? "");
    case "prim":
      return prim(record.name as "int" | "bool" | "string");
    case "tuple":
      return tupleOf((record.elements ?? []).map(typeOf));
    case "list":
      return listOf(typeOf(record.element));
    default:
      throw new Error(`unknown type spec ${JSON.stringify(spec)}`);
  }
}

function loadFixtures(): Fixture[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as Fixture);
}

/** Lower one fixture's match. */
function lowerFixture(fixture: Fixture): LoweringReport {
  return lowerMatch(
    {
      subject: fixture.subject,
      subjectType: typeOf(fixture.subjectType),
      arms: fixture.arms.map((entry) => ({
        pattern: hydrate(entry.pattern) as Pattern,
        body: entry.body,
      })),
    },
    env,
  );
}

// ---- 1. the acceptance test --------------------------------------------------------------------

test("match lowering: decision tree", () => {
  // (a) A two-arm match lowers to a single test: one test on the scrutinee, one case, one default
  // leaf. No further test is needed below either branch.
  const twoArm = lowerMatch(
    {
      subject: "%c",
      subjectType: COLOUR,
      arms: [arm(enumPat("Colour", "Red"), "red"), arm(wild(), "other")],
    },
    env,
  );
  const twoArmRoot = rootTest(twoArm);
  assert.equal(twoArmRoot.kind, "test");
  assert.equal(twoArmRoot.column, 0);
  assert.equal(twoArmRoot.path, "%c");
  assert.equal(twoArmRoot.test, "tag");
  assert.equal(twoArmRoot.cases.length, 1);
  assert.equal(twoArmRoot.cases[0]?.label, "Colour.Red");
  assert.equal(twoArmRoot.cases[0]?.tree.kind, "leaf");
  assert.equal(leafOf(twoArmRoot.cases[0]?.tree ?? { kind: "fail", reason: "" }).arm, 0);
  assert.equal(twoArmRoot.default?.kind, "leaf");
  assert.equal(leafOf(twoArmRoot.default ?? { kind: "fail", reason: "" }).arm, 1);
  assert.equal(twoArm.tests, 1, "a two-arm match is one test");
  assert.equal(twoArm.leaves, 2);
  assert.deepEqual(
    twoArm.tree.kind === "test"
      ? twoArm.tree.cases.map((branch) => branch.tree.kind)
      : [],
    ["leaf"],
  );
  assert.equal(
    nodesOf(twoArm.tree).filter((node) => node.kind === "test").length,
    1,
    "exactly one test node in the whole tree",
  );

  // (b) An enum match tests the tag: one branch per variant, in declaration order, and no default
  // branch because the enum's signature is complete and every variant is named.
  const everyVariant = lowerMatch(
    {
      subject: "%c",
      subjectType: COLOUR,
      arms: [
        arm(enumPat("Colour", "Red"), "red"),
        arm(enumPat("Colour", "Green"), "green"),
        arm(enumPat("Colour", "Blue"), "blue"),
      ],
    },
    env,
  );
  const tagRoot = rootTest(everyVariant);
  assert.equal(tagRoot.test, "tag");
  assert.deepEqual(
    tagRoot.cases.map((branch) => branch.label),
    ["Colour.Red", "Colour.Green", "Colour.Blue"],
  );
  assert.deepEqual(
    tagRoot.cases.map((branch) => leafOf(branch.tree).arm),
    [0, 1, 2],
  );
  assert.equal(tagRoot.default, null, "every variant is named: there is no default branch");
  assert.equal(everyVariant.tests, 1);
  assert.equal(everyVariant.exhaustive, true);

  // (c) The tree picks the same arm as the matrix usefulness order: for every value of the
  // subject's type, walking the tree gives the arm `firstMatchingArm` gives, which is the first
  // arm in source order whose pattern matches. The order is the one `useful` uses to decide that
  // an arm is reachable.
  const arms: readonly LowerArm[] = [
    arm({ kind: "orPat", left: enumPat("Colour", "Red"), right: enumPat("Colour", "Blue"), span: span(0) }, "warm"),
    arm(enumPat("Colour", "Blue"), "blue"),
    arm(wild(), "other"),
  ];
  const report = lowerMatch({ subject: "%c", subjectType: COLOUR, arms }, env);
  for (const variant of ["Red", "Green", "Blue"]) {
    const value = colour(variant);
    const walked = walkTree(report.tree, value);
    assert.equal(walked.arm, firstMatchingArm(arms, value, env), `arm for Colour.${variant}`);
  }
  assert.equal(walkTree(report.tree, colour("Blue")).arm, 0, "the first arm wins over a later one");
  assert.equal(walkTree(report.tree, colour("Green")).arm, 2);
  assert.equal(walkTree(report.tree, colour("Red")).body, "warm");

  // The matrix's own answer for a covered arm: the row is not useful above the rows before it.
  assert.deepEqual(report.unreachable, [1], "Colour.Blue is covered by arm 0");

  // (d) An unreachable arm is reported: W1006, the plan's record, and the tree has no leaf for it.
  const unreachable = lowerMatch(
    {
      subject: "%c",
      subjectType: COLOUR,
      arms: [
        arm(enumPat("Colour", "Red"), "red"),
        arm(enumPat("Colour", "Red"), "red-again"),
        arm(wild(), "other"),
      ],
    },
    env,
  );
  assert.deepEqual(unreachable.unreachable, [1]);
  assert.equal(unreachable.diagnostics.length, 1);
  assert.equal(unreachable.diagnostics[0]?.code, "W1006");
  assert.equal(unreachable.diagnostics[0]?.severity, DIAGNOSTIC_RECORDS.W1006.severity);
  assert.equal(unreachable.diagnostics[0]?.title, DIAGNOSTIC_RECORDS.W1006.title);
  assert.equal(unreachable.diagnostics[0]?.cause, DIAGNOSTIC_RECORDS.W1006.cause);
  assert.equal(unreachable.diagnostics[0]?.fix, DIAGNOSTIC_RECORDS.W1006.fix);
  assert.deepEqual(
    nodesOf(unreachable.tree)
      .filter((node) => node.kind === "leaf")
      .map((node) => (node as LeafNode).arm),
    [0, 2],
    "no leaf for the unreachable arm 1",
  );
  assert.equal(walkTree(unreachable.tree, colour("Red")).arm, 0);

  // An exhaustive match reports no unreachable arm and no witness; a match with a missing variant
  // reports the witness, and its default branch is a fail node.
  assert.deepEqual(everyVariant.unreachable, []);
  assert.deepEqual(everyVariant.diagnostics, []);
  assert.equal(everyVariant.witness, null);
  const partial = lowerMatch(
    {
      subject: "%c",
      subjectType: COLOUR,
      arms: [arm(enumPat("Colour", "Red"), "red"), arm(enumPat("Colour", "Green"), "green")],
    },
    env,
  );
  assert.equal(partial.exhaustive, false);
  assert.equal(partial.witness, "Colour.Blue");
  assert.equal(rootTest(partial).default?.kind, "fail");
  assert.equal(walkTree(partial.tree, colour("Blue")).arm, null);
});

// ---- 2. the fixtures ---------------------------------------------------------------------------

test("match lowering: every fixture lowers to its recorded tree and report", () => {
  const fixtures = loadFixtures();
  assert.ok(fixtures.length >= 8, `expected the fixture set, found ${fixtures.length}`);

  for (const fixture of fixtures) {
    const report = lowerFixture(fixture);
    const expected = fixture.expect;
    assert.equal(renderTree(report.tree), expected.tree, `${fixture.name}: rendered tree`);
    assert.equal(report.tests, expected.tests, `${fixture.name}: test nodes`);
    assert.equal(report.leaves, expected.leaves, `${fixture.name}: leaf nodes`);
    assert.equal(report.exhaustive, expected.exhaustive, `${fixture.name}: exhaustive`);
    assert.equal(report.witness, expected.witness, `${fixture.name}: witness`);
    assert.deepEqual(report.unreachable, expected.unreachable, `${fixture.name}: unreachable arms`);
    assert.deepEqual(
      report.diagnostics.map((entry) => ({ code: entry.code, detail: entry.detail })),
      expected.diagnostics,
      `${fixture.name}: diagnostics`,
    );
    assert.equal(report.subject, fixture.subject, `${fixture.name}: subject`);
    assert.equal(report.arms, fixture.arms.length, `${fixture.name}: arm count`);

    // Every value the fixture walks selects the arm it records — and the same arm the matrix
    // order gives.
    const arms = fixture.arms.map((entry) => ({
      pattern: hydrate(entry.pattern) as Pattern,
      body: entry.body,
    }));
    for (const entry of expected.walks) {
      const value = entry.value as TestValue;
      const walked = walkTree(report.tree, value);
      assert.equal(walked.arm, entry.arm, `${fixture.name}: arm for ${JSON.stringify(value)}`);
      assert.equal(
        firstMatchingArm(arms, value, env),
        entry.arm,
        `${fixture.name}: matrix order for ${JSON.stringify(value)}`,
      );
      if (entry.arm !== null) assert.equal(walked.body, arms[entry.arm]?.body);
    }
  }
});

test("match lowering: the tree is well formed on every fixture", () => {
  for (const fixture of loadFixtures()) {
    const report = lowerFixture(fixture);
    for (const node of nodesOf(report.tree)) {
      if (node.kind === "leaf") {
        assert.ok(node.arm >= 0 && node.arm < fixture.arms.length, `${fixture.name}: arm in range`);
        assert.equal(node.body, fixture.arms[node.arm]?.body, `${fixture.name}: leaf body`);
        assert.equal(node.guarded, node.otherwise !== null, `${fixture.name}: guarded leaf has else`);
      }
      if (node.kind === "test") {
        assert.ok(node.cases.length > 0, `${fixture.name}: a test names at least one constructor`);
        assert.equal(new Set(node.cases.map((branch) => branch.key)).size, node.cases.length);
        assert.ok(node.steps.length > 0, `${fixture.name}: a test has a path`);
        assert.equal(node.steps[0]?.kind, "root");
        assert.ok(node.path.startsWith(report.subject), `${fixture.name}: path starts at the subject`);
        assert.ok(["tag", "value", "shape"].includes(node.test));
      }
      if (node.kind === "fail") assert.equal(typeof node.reason, "string");
    }
    // The counts in the report are the counts in the tree.
    const stats = treeStats(report.tree);
    assert.equal(stats.tests, report.tests);
    assert.equal(stats.leaves, report.leaves);
    assert.ok(stats.depth >= 1);
  }
});

// ---- 3. the renderer ---------------------------------------------------------------------------

test("match lowering: the renderer is a pure function of the tree", () => {
  for (const fixture of loadFixtures()) {
    const report = lowerFixture(fixture);
    assert.equal(renderTree(report.tree), renderTree(report.tree));
    assert.ok(renderTree(report.tree).endsWith("\n"), "the render ends with a newline");
    assert.ok(!renderTree(report.tree).endsWith("\n\n"), "exactly one trailing newline");
  }

  const tree: DecisionTree = {
    kind: "test",
    column: 0,
    path: "%s",
    steps: [{ kind: "root", suffix: "", index: -1 }],
    test: "tag",
    cases: [
      {
        ctor: { kind: "enum", enumName: "Colour", variant: "Red" },
        key: "enum:Colour.Red",
        label: "Colour.Red",
        tree: { kind: "leaf", arm: 0, body: "red", pattern: "Colour.Red", guarded: false, otherwise: null },
      },
    ],
    default: { kind: "fail", reason: "no arm matches this value" },
  };
  assert.equal(
    renderTree(tree),
    [
      "test %s : tag [column 0]",
      "  Colour.Red ->",
      '    leaf #0 "red" <= Colour.Red',
      "  default ->",
      "    fail (no arm matches this value)",
      "",
    ].join("\n"),
  );
});

// ---- 4. the model ------------------------------------------------------------------------------

test("match lowering: patterns, constructors and stats render as source-like text", () => {
  assert.equal(renderPattern(wild()), "_");
  assert.equal(renderPattern({ kind: "identPat", name: "x", span: span(0) }), "x");
  assert.equal(renderPattern(litPat("int", "1")), "1");
  assert.equal(renderPattern(enumPat("Colour", "Red")), "Colour.Red");
  assert.equal(
    renderPattern({
      kind: "structPat",
      structName: "Point",
      fields: [
        { kind: "patField", name: "x", pattern: litPat("int", "0"), span: span(0) },
        { kind: "patField", name: "y", pattern: null, span: span(0) },
      ],
      span: span(0),
    }),
    "Point { x: 0, y }",
  );
  assert.equal(
    renderPattern({ kind: "tuplePat", elements: [wild(), litPat("bool", "true")], span: span(0) }),
    "(_, true)",
  );
  assert.equal(
    renderPattern({ kind: "listPat", elements: [litPat("int", "1")], span: span(0) }),
    "[1]",
  );
  assert.equal(
    renderPattern({ kind: "orPat", left: enumPat("Colour", "Red"), right: enumPat("Colour", "Blue"), span: span(0) }),
    "Colour.Red | Colour.Blue",
  );
  assert.equal(
    renderPattern({ kind: "atPat", name: "c", pattern: enumPat("Colour", "Red"), span: span(0) }),
    "c @ Colour.Red",
  );
  assert.equal(
    renderPattern({
      kind: "guardPat",
      pattern: enumPat("Colour", "Red"),
      guard: { kind: "ident", name: "g", span: span(0) },
      span: span(0),
    }),
    "Colour.Red if <guard>",
  );

  assert.equal(renderCtor({ kind: "enum", enumName: "Colour", variant: "Red" }), "Colour.Red");
  assert.equal(renderCtor({ kind: "bool", value: false }), "false");
  assert.equal(renderCtor({ kind: "literal", literalKind: "string", text: '"a"' }), '"a"');
  assert.equal(renderCtor({ kind: "struct", structName: "Point", fields: ["x", "y"] }), "Point { x, y }");
  assert.equal(renderCtor({ kind: "tuple", arity: 2 }), "(_, _)");
  assert.equal(renderCtor({ kind: "list", length: 2 }), "[_, _]");

  // An arm's own text is the pattern as written, guard included.
  const guarded = lowerMatch(
    {
      subject: "%c",
      subjectType: COLOUR,
      arms: [
        arm(
          {
            kind: "guardPat",
            pattern: enumPat("Colour", "Red"),
            guard: { kind: "ident", name: "g", span: span(0) },
            span: span(0),
          },
          "red",
        ),
        arm(wild(), "other"),
      ],
    },
    env,
  );
  const leaf = leafOf(rootTest(guarded).cases[0]?.tree ?? { kind: "fail", reason: "" });
  assert.equal(leaf.guarded, true);
  assert.equal(leaf.pattern, "Colour.Red if <guard>");
  // A guarded arm covers nothing: the match still needs the wildcard below it.
  assert.equal(guarded.exhaustive, true);
  const guardedOnly = lowerMatch(
    {
      subject: "%c",
      subjectType: COLOUR,
      arms: [
        arm(
          {
            kind: "guardPat",
            pattern: enumPat("Colour", "Red"),
            guard: { kind: "ident", name: "g", span: span(0) },
            span: span(0),
          },
          "red",
        ),
      ],
    },
    env,
  );
  assert.equal(guardedOnly.exhaustive, false, "a guarded arm does not make a match exhaustive");
  assert.equal(guardedOnly.witness, "Colour.Red");

  assert.deepEqual(treeStats({ kind: "fail", reason: "no arm matches this value" }), {
    tests: 0,
    leaves: 0,
    fails: 1,
    depth: 1,
  });
});

test("match lowering: the arms of an AST match expression are read in source order", () => {
  const matchArms: readonly MatchArm[] = [
    { kind: "matchArm", pattern: enumPat("Colour", "Red"), body: { kind: "literal", literalKind: "int", text: "1", span: span(0) }, span: span(0) },
    { kind: "matchArm", pattern: wild(), body: { kind: "literal", literalKind: "int", text: "0", span: span(0) }, span: span(0) },
  ];
  const arms = armsOf({ arms: matchArms });
  assert.deepEqual(
    arms.map((entry) => entry.body),
    ["arm0", "arm1"],
  );
  assert.deepEqual(
    armsOf({ arms: matchArms }, (_, index) => `bb${index}`).map((entry) => entry.body),
    ["bb0", "bb1"],
  );
  const report = lowerMatch({ subject: "%c", subjectType: COLOUR, arms }, env);
  assert.equal(report.tests, 1);
  assert.equal(leafOf(rootTest(report).cases[0]?.tree ?? { kind: "fail", reason: "" }).body, "arm0");
});

test("match lowering: a match with no arms has no leaf and reports the witness", () => {
  const empty = lowerMatch({ subject: "%c", subjectType: COLOUR, arms: [] }, env);
  assert.equal(empty.tree.kind, "fail");
  assert.equal(empty.leaves, 0);
  assert.equal(empty.exhaustive, false);
  assert.equal(empty.witness, "Colour.Red");
  assert.equal(walkTree(empty.tree, colour("Red")).arm, null);
  assert.deepEqual(empty.unreachable, []);
});

test("match lowering: uncoveredWitness agrees with the report", () => {
  const cases: MatchToLower[] = [
    { subject: "%c", subjectType: COLOUR, arms: [arm(enumPat("Colour", "Red"), "red")] },
    {
      subject: "%c",
      subjectType: COLOUR,
      arms: [
        arm(enumPat("Colour", "Red"), "red"),
        arm(enumPat("Colour", "Green"), "green"),
        arm(enumPat("Colour", "Blue"), "blue"),
      ],
    },
    { subject: "%n", subjectType: INT, arms: [arm(litPat("int", "1"), "one")] },
    { subject: "%s", subjectType: STRING, arms: [arm(wild(), "any")] },
    {
      subject: "%p",
      subjectType: POINT,
      arms: [
        arm(
          {
            kind: "structPat",
            structName: "Point",
            fields: [
              { kind: "patField", name: "x", pattern: litPat("int", "0"), span: span(0) },
              { kind: "patField", name: "y", pattern: litPat("int", "0"), span: span(0) },
            ],
            span: span(0),
          },
          "origin",
        ),
      ],
    },
    {
      subject: "%pair",
      subjectType: tupleOf([BOOL, BOOL]),
      arms: [
        arm({ kind: "tuplePat", elements: [boolPat(true), boolPat(false)], span: span(0) }, "tf"),
        arm(wild(), "rest"),
      ],
    },
  ];
  for (const match of cases) {
    const report = lowerMatch(match, env);
    const witness = uncoveredWitness(match, env);
    assert.equal(witness.exhaustive, report.exhaustive, JSON.stringify(match.subjectType));
    assert.equal(witness.witness, report.witness, JSON.stringify(match.subjectType));
  }
});

/** `true` / `false` as a literal pattern. */
function boolPat(value: boolean): Pattern {
  return litPat("bool", value ? "true" : "false");
}

test("match lowering: matchesValue is the pattern test the matrix rows mean", () => {
  assert.equal(matchesValue({ kind: "wild" }, { kind: "other" }), true);
  assert.equal(
    matchesValue({ kind: "wild" }, { kind: "ctor", key: "bool:true", args: [] }),
    true,
  );
  assert.equal(
    matchesValue(
      { kind: "ctor", ctor: { kind: "bool", value: true }, args: [] },
      boolValue(true),
    ),
    true,
  );
  assert.equal(
    matchesValue(
      { kind: "ctor", ctor: { kind: "bool", value: true }, args: [] },
      boolValue(false),
    ),
    false,
  );
  assert.equal(
    matchesValue(
      { kind: "ctor", ctor: { kind: "tuple", arity: 2 }, args: [{ kind: "wild" }, { kind: "wild" }] },
      { kind: "ctor", key: "tuple:2", args: [boolValue(true), boolValue(false)] },
    ),
    true,
  );
  assert.equal(
    matchesValue(
      { kind: "ctor", ctor: { kind: "tuple", arity: 2 }, args: [{ kind: "wild" }, { kind: "wild" }] },
      intValue("1"),
    ),
    false,
  );
  assert.equal(
    matchesValue({ kind: "ctor", ctor: { kind: "literal", literalKind: "int", text: "1" }, args: [] }, {
      kind: "other",
    }),
    false,
  );
});

// ---- 5. determinism and purity -----------------------------------------------------------------

test("match lowering: the same input gives the same tree, and the input is untouched", () => {
  for (const fixture of loadFixtures()) {
    const arms = fixture.arms.map((entry) => ({
      pattern: hydrate(entry.pattern) as Pattern,
      body: entry.body,
    }));
    const before = JSON.stringify(arms);
    const input: MatchToLower = {
      subject: fixture.subject,
      subjectType: typeOf(fixture.subjectType),
      arms,
    };
    const first = lowerMatch(input, env);
    const second = lowerMatch(input, env);
    assert.deepEqual(second, first, `${fixture.name}: two lowerings agree`);
    assert.equal(renderTree(second.tree), renderTree(first.tree), `${fixture.name}: rendered`);
    assert.equal(JSON.stringify(arms), before, `${fixture.name}: the arms were not modified`);
  }

  // The tree is a fresh value each time: two lowerings do not share a node object.
  const input: MatchToLower = {
    subject: "%c",
    subjectType: COLOUR,
    arms: [arm(enumPat("Colour", "Red"), "red"), arm(wild(), "other")],
  };
  const a = lowerMatch(input, env);
  const b = lowerMatch(input, env);
  assert.notEqual(a.tree, b.tree);
  assert.deepEqual(a.tree, b.tree);
});

test("match lowering: a walk reports the decisions it took", () => {
  const report = lowerMatch(
    {
      subject: "%pair",
      subjectType: tupleOf([BOOL, BOOL]),
      arms: [
        arm({ kind: "tuplePat", elements: [boolPat(true), boolPat(true)], span: span(0) }, "both"),
        arm(wild(), "rest"),
      ],
    },
    env,
  );
  const value: TestValue = {
    kind: "ctor",
    key: "tuple:2",
    args: [boolValue(true), boolValue(true)],
  };
  const walked = walkTree(report.tree, value);
  assert.equal(walked.arm, 0);
  assert.equal(walked.body, "both");
  assert.deepEqual(walked.trail, ["%pair: (_, _)", "%pair.0: true", "%pair.1: true"]);

  const other = walkTree(report.tree, {
    kind: "ctor",
    key: "tuple:2",
    args: [boolValue(false), boolValue(true)],
  });
  assert.equal(other.arm, 1);
  assert.deepEqual(other.trail, ["%pair: (_, _)", "%pair.0: default"]);
});
