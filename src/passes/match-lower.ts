/** Setu compiler — match lowering to decision trees (WP-058, PASS-024).
 *
 * PASS-024: "Compiles match expressions into decision trees over tag tests and field reads."
 * This module is that compilation, over the pattern matrix of `src/exhaustiveness/matrix.ts`
 * (PASS-016) — the same table the exhaustiveness checker (PASS-011) reads, so the two passes
 * can never disagree about which arm a value reaches.
 *
 * ## Input
 *
 * A match is a subject (`%s`), the subject's type, and a list of arms, each a pattern
 * (`src/frontend/ast.ts`, GRAM-006) and the body the arm runs. The body is carried as an opaque
 * label — the pass chooses arms, it does not compile them; the pipeline supplies the label
 * (a SIR block label, a test name, ...). The type information the matrix needs comes in through
 * the two hooks of `SignatureEnv` and the one hook of `PatternEnv`
 * (`LowerEnv`), exactly as PASS-011 supplies them.
 *
 * ## Output: the tree
 *
 * A decision tree is three node kinds:
 *
 *   - `test`  — test one column of the matrix. The column is named by the path from the
 *               scrutinee (`%s`, `%s.x`, `%s.0`) and by its index in the matrix at that point.
 *               `cases` holds one branch per constructor the column's rows name, in the order
 *               the constructors first appear (the matrix's own order, `headCtors`); `default`
 *               holds the branch for every other value of the column, `null` when the column's
 *               signature is complete and every constructor is named (then no other value
 *               exists). The `test` field says what kind of test it is: `tag` for an enum,
 *               `value` for a bool or a literal, `shape` for a struct, a tuple or a list (which
 *               need no runtime test — only the field reads that follow);
 *   - `leaf`  — an arm body: the arm's index, its body label, its source pattern, and whether
 *               it is guarded. A guarded leaf carries `otherwise`, the tree for the rest of the
 *               match: the guard may fail, and control then continues below the arm;
 *   - `fail`  — no arm matches this value. Only reachable in a non-exhaustive match (E4031 is
 *               PASS-011's report; this pass only records the witness).
 *
 * ## Arm selection order
 *
 * The tree picks the same arm the matrix picks, and it does so for the same reason: rows stay in
 * source order, `specialize` keeps the rows of the tested constructor and the wildcard rows with
 * the constructor's arguments in front, `defaultMatrix` keeps the wildcard rows. A value
 * therefore reaches the first arm in source order that matches it — the order `useful` uses to
 * decide that an arm is reachable. `firstMatchingArm` is that rule written out directly, and
 * `walkTree` walks the tree the pass produced; the tests check that the two agree on every
 * value of every fixture.
 *
 * ## Determinism and purity
 *
 * The pass is a pure function of its input: nothing is mutated, no state is kept between calls,
 * and every iteration runs over arrays in index order, so the same input gives the same tree,
 * the same rendered text and the same report, byte for byte.
 *
 * ## Checks and failures
 *
 * The one check is the plan's "unhandled pattern row": a row that survives to a node with no
 * columns to test is the arm that row belongs to — it is never dropped silently. The other
 * report is an unreachable arm (W1006, the plan's record, reported through
 * `exhaustivenessDiagnostic` so the code, severity, title, cause and fix are the catalogue's).
 *
 * Plan: PASS-024 (match lowering), PASS-016 (pattern matrix builder), PASS-011 (exhaustiveness),
 * GRAM-006 (patterns), LANG-045 (match expressions), ADR-011 (exhaustive match), WP-058.
 */

import {
  ctorKey,
  ctorArity,
  expandPattern,
  hasGuard,
  headCtors,
  specialize,
  stripGuards,
  useful,
  WILD,
  UNKNOWN_TYPE,
  renderWitness,
  type Ctor,
  type Matrix,
  type MatrixPattern,
  type MatrixRow,
  type PatternEnv,
  type SignatureEnv,
  type Witness,
} from "../exhaustiveness/matrix.js";
import {
  compareExhaustivenessDiagnostics,
  exhaustivenessDiagnostic,
  type ExhaustivenessDiagnostic,
} from "../exhaustiveness/diagnostics.js";
import type { MatchArm, Pattern } from "../frontend/ast.js";
import type { Type } from "../types/types.js";

// ---- the input ---------------------------------------------------------------------------------

/** The type hooks the pass needs: the matrix's `SignatureEnv` and `PatternEnv`, as PASS-011
 *  supplies them. A test supplies its own small universe. */
export type LowerEnv = SignatureEnv & PatternEnv;

/** One arm to lower: the pattern the arm tests and the label of the body it runs. The body is
 *  opaque here — the pass selects arms, it does not compile them. */
export interface LowerArm {
  /** The arm's pattern, as the AST carries it (GRAM-006). A guard is part of the pattern. */
  readonly pattern: Pattern;
  /** The body's label: a SIR block label, a test name, ... carried into the leaf unchanged. */
  readonly body: string;
}

/** The match to lower. */
export interface MatchToLower {
  /** The scrutinee's name, the head of every path in the tree: `%s`. */
  readonly subject: string;
  /** The scrutinee's type; it decides the constructors of the first column. */
  readonly subjectType: Type;
  /** The arms, in source order. That order is the arm selection order. */
  readonly arms: readonly LowerArm[];
}

/** The arms of an AST match expression as lowering input. `bodyLabel` names each arm's body; it
 *  defaults to `arm0`, `arm1`, ... in source order. */
export function armsOf(
  match: { readonly arms: readonly MatchArm[] },
  bodyLabel: (arm: MatchArm, index: number) => string = (_arm, index) => `arm${index}`,
): LowerArm[] {
  return match.arms.map((arm, index) => ({ pattern: arm.pattern, body: bodyLabel(arm, index) }));
}

// ---- the tree ----------------------------------------------------------------------------------

/** What a `test` node tests, by the constructor it branches on. */
export type TestKind =
  /** An enum: the tag (discriminant) decides the branch. */
  | "tag"
  /** A `bool` or a literal: the value decides the branch. */
  | "value"
  /** A struct, a tuple or a list: the shape is known from the type, so the test only opens the
   *  fields the branches read. */
  | "shape";

/** One step from the scrutinee to the value a node tests: the root itself, a struct field, or a
 *  tuple / list element by position. */
export interface PathStep {
  /** `root` for the scrutinee, `field` for a struct field, `index` for an element. */
  readonly kind: "root" | "field" | "index";
  /** The step as written in a path: `""`, `".x"`, `".0"` or `"[0]"`. */
  readonly suffix: string;
  /** Position in the parent constructor's arguments, or `-1` for the root. */
  readonly index: number;
}

/** One branch of a `test` node: the constructor it is taken for and the subtree below it. */
export interface TestCase {
  /** The constructor tested, as the matrix names it. */
  readonly ctor: Ctor;
  /** Its stable key (`ctorKey`), which is also the key a walked value carries. */
  readonly key: string;
  /** Its source-like label: `Colour.Red`, `true`, `1`, `Point { x, y }`. */
  readonly label: string;
  /** The subtree for values of this constructor. */
  readonly tree: DecisionTree;
}

/** A test on one column: branch per constructor, and a default branch for every other value. */
export interface TestNode {
  readonly kind: "test";
  /** The index of the tested column in the matrix at this node. */
  readonly column: number;
  /** The path from the scrutinee, as text: `%s`, `%s.x`, `%s.0`. */
  readonly path: string;
  /** The same path as steps, for a walker. */
  readonly steps: readonly PathStep[];
  /** The kind of test: tag, value or shape. */
  readonly test: TestKind;
  /** One branch per constructor, in the order the constructors first appear in the column. */
  readonly cases: readonly TestCase[];
  /** The branch for a value no case names, or `null` when no such value exists. */
  readonly default: DecisionTree | null;
}

/** A leaf: the arm body this subtree selects. */
export interface LeafNode {
  readonly kind: "leaf";
  /** The zero-based index of the arm in source order. */
  readonly arm: number;
  /** The arm body's label, as the input carried it. */
  readonly body: string;
  /** The arm's pattern as source-like text. */
  readonly pattern: string;
  /** True when the arm's pattern carries a guard. */
  readonly guarded: boolean;
  /** The tree for the rest of the match when a guard fails; `null` for an unguarded leaf. */
  readonly otherwise: DecisionTree | null;
}

/** A fail node: no arm matches the value. Reachable only in a non-exhaustive match. */
export interface FailNode {
  readonly kind: "fail";
  /** Why control got here: `no arm matches this value`. */
  readonly reason: string;
}

/** A decision tree: a test on a column, a leaf (an arm body), or a fail. */
export type DecisionTree = TestNode | LeafNode | FailNode;

// ---- rendering ---------------------------------------------------------------------------------

/** A constructor as source-like text: `Colour.Red`, `true`, `"a"`, `Point { x, y }`, `(_, _)`. */
export function renderCtor(ctor: Ctor): string {
  switch (ctor.kind) {
    case "enum":
      return `${ctor.enumName}.${ctor.variant}`;
    case "struct":
      return ctor.fields.length === 0
        ? `${ctor.structName} {}`
        : `${ctor.structName} { ${ctor.fields.join(", ")} }`;
    case "tuple":
      return `(${wilds(ctor.arity).join(", ")})`;
    case "list":
      return `[${wilds(ctor.length).join(", ")}]`;
    case "bool":
      return ctor.value ? "true" : "false";
    case "literal":
      return ctor.text;
  }
}

/** `count` underscores. */
function wilds(count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) out.push("_");
  return out;
}

/** An AST pattern as source-like text. A guard's expression is not printed (this module has no
 *  expression printer): it is written `if <guard>`. */
export function renderPattern(pattern: Pattern): string {
  switch (pattern.kind) {
    case "wildcardPat":
      return "_";
    case "identPat":
      return pattern.name;
    case "literalPat":
      return pattern.text;
    case "enumPat":
      return `${pattern.enumName}.${pattern.variant}`;
    case "structPat":
      return pattern.fields.length === 0
        ? `${pattern.structName} {}`
        : `${pattern.structName} { ${pattern.fields
            .map((field) =>
              field.pattern === null ? field.name : `${field.name}: ${renderPattern(field.pattern)}`,
            )
            .join(", ")} }`;
    case "tuplePat":
      return `(${pattern.elements.map(renderPattern).join(", ")})`;
    case "listPat":
      return `[${pattern.elements.map(renderPattern).join(", ")}]`;
    case "orPat":
      return `${renderPattern(pattern.left)} | ${renderPattern(pattern.right)}`;
    case "atPat":
      return `${pattern.name} @ ${renderPattern(pattern.pattern)}`;
    case "guardPat":
      return `${renderPattern(pattern.pattern)} if <guard>`;
  }
}

/** The tree as text, for a test or a snapshot. One node per line, indented two spaces per
 *  level:
 *
 *  ```
 *  test %s : tag
 *    Colour.Red ->
 *      leaf #0 "red"
 *    default ->
 *      leaf #1 "other"
 *  ```
 *
 *  The text is a pure function of the tree: the same tree renders the same text, always.
 */
export function renderTree(tree: DecisionTree): string {
  const lines: string[] = [];
  renderNode(tree, 0, lines);
  return `${lines.join("\n")}\n`;
}

function renderNode(tree: DecisionTree, depth: number, lines: string[]): void {
  const pad = "  ".repeat(depth);
  switch (tree.kind) {
    case "leaf": {
      const guard = tree.guarded ? " (guarded)" : "";
      lines.push(`${pad}leaf #${tree.arm} "${tree.body}" <= ${tree.pattern}${guard}`);
      if (tree.otherwise !== null) {
        lines.push(`${pad}else`);
        renderNode(tree.otherwise, depth + 1, lines);
      }
      return;
    }
    case "fail":
      lines.push(`${pad}fail (${tree.reason})`);
      return;
    case "test": {
      lines.push(`${pad}test ${tree.path} : ${tree.test} [column ${tree.column}]`);
      for (const branch of tree.cases) {
        lines.push(`${pad}  ${branch.label} ->`);
        renderNode(branch.tree, depth + 2, lines);
      }
      if (tree.default !== null) {
        lines.push(`${pad}  default ->`);
        renderNode(tree.default, depth + 2, lines);
      }
      return;
    }
  }
}

// ---- walking the tree --------------------------------------------------------------------------

/** A value to walk the tree with: a constructor and its arguments, or a value no constructor of
 *  the matrix names (`other`, e.g. the `5` of an `int` match). */
export type TestValue =
  | { readonly kind: "ctor"; readonly key: string; readonly args: readonly TestValue[] }
  | { readonly kind: "other" };

/** The value no constructor names. */
export const OTHER: TestValue = Object.freeze({ kind: "other" });

/** What walking the tree with a value found: the arm it selected (or `null` when the walk fell
 *  into a fail node), the body label, and the decisions it took. */
export interface WalkResult {
  /** The zero-based index of the selected arm, or `null` when no arm matches. */
  readonly arm: number | null;
  /** The selected arm's body label, or `null`. */
  readonly body: string | null;
  /** True when the selected leaf is guarded: the walk stops there, the guard is not evaluated
   *  here. */
  readonly guarded: boolean;
  /** One entry per test taken, in order: `%s: Colour.Red`, `%s: default`. */
  readonly trail: readonly string[];
}

/** Walk the tree with one value and report the arm it selects. */
export function walkTree(tree: DecisionTree, value: TestValue): WalkResult {
  return walkNode(tree, value, []);
}

function walkNode(tree: DecisionTree, value: TestValue, trail: string[]): WalkResult {
  switch (tree.kind) {
    case "leaf":
      return { arm: tree.arm, body: tree.body, guarded: tree.guarded, trail };
    case "fail":
      return { arm: null, body: null, guarded: false, trail };
    case "test": {
      const target = project(value, tree.steps);
      const branch =
        target.kind === "ctor" ? tree.cases.find((entry) => entry.key === target.key) : undefined;
      if (branch !== undefined) {
        trail.push(`${tree.path}: ${branch.label}`);
        return walkNode(branch.tree, value, trail);
      }
      if (tree.default !== null) {
        trail.push(`${tree.path}: default`);
        return walkNode(tree.default, value, trail);
      }
      trail.push(`${tree.path}: none`);
      return { arm: null, body: null, guarded: false, trail };
    }
  }
}

/** The value at `steps` below `value`. A projection off a value that is not a constructor gives
 *  `other`. */
function project(value: TestValue, steps: readonly PathStep[]): TestValue {
  let current = value;
  for (const step of steps) {
    if (step.kind === "root") continue;
    if (current.kind !== "ctor") return OTHER;
    current = current.args[step.index] ?? OTHER;
  }
  return current;
}

/** The arm a value selects, by the matrix's rule: the first arm in source order whose pattern
 *  matches. This is the order `useful` uses to decide that an arm is reachable, written out
 *  directly; `walkTree` over the lowered tree must agree with it. A guarded arm is matched on its
 *  pattern alone — the guard is not evaluated here. */
export function firstMatchingArm(
  arms: readonly LowerArm[],
  value: TestValue,
  env: PatternEnv,
): number | null {
  for (let index = 0; index < arms.length; index += 1) {
    const arm = arms[index];
    if (arm === undefined) continue;
    const alternatives = expandPattern(stripGuards(arm.pattern), env);
    if (alternatives.some((alternative) => matchesValue(alternative, value))) return index;
  }
  return null;
}

/** Does one matrix pattern match a value? A wildcard matches everything; a constructor matches
 *  a value of the same key whose arguments all match. */
export function matchesValue(pattern: MatrixPattern, value: TestValue): boolean {
  if (pattern.kind === "wild") return true;
  if (value.kind !== "ctor") return false;
  if (value.key !== ctorKey(pattern.ctor)) return false;
  return pattern.args.every((arg, index) => matchesValue(arg, value.args[index] ?? OTHER));
}

// ---- the report --------------------------------------------------------------------------------

/** What lowering one match produced. */
export interface LoweringReport {
  /** The decision tree. */
  readonly tree: DecisionTree;
  /** The scrutinee's name, the head of every path in the tree. */
  readonly subject: string;
  /** The number of arms the match has. */
  readonly arms: number;
  /** The zero-based index of each arm no value can reach, in source order. */
  readonly unreachable: readonly number[];
  /** True when the arms cover every value of the subject's type (the matrix's answer). */
  readonly exhaustive: boolean;
  /** The value the match does not cover, as source-like text, or `null` when it is exhaustive. */
  readonly witness: string | null;
  /** One W1006 diagnostic per unreachable arm, in the checker's order. */
  readonly diagnostics: readonly ExhaustivenessDiagnostic[];
  /** The number of `test` nodes in the tree. */
  readonly tests: number;
  /** The number of `leaf` nodes in the tree. */
  readonly leaves: number;
}

/** Count the nodes of a tree: tests, leaves, fails, and its depth in nodes. */
export function treeStats(tree: DecisionTree): {
  readonly tests: number;
  readonly leaves: number;
  readonly fails: number;
  readonly depth: number;
} {
  const counts = { tests: 0, leaves: 0, fails: 0 };
  const walk = (node: DecisionTree): number => {
    switch (node.kind) {
      case "leaf":
        counts.leaves += 1;
        return node.otherwise === null ? 1 : 1 + walk(node.otherwise);
      case "fail":
        counts.fails += 1;
        return 1;
      case "test": {
        counts.tests += 1;
        let below = 0;
        for (const branch of node.cases) below = Math.max(below, walk(branch.tree));
        if (node.default !== null) below = Math.max(below, walk(node.default));
        return 1 + below;
      }
    }
  };
  const depth = walk(tree);
  return { tests: counts.tests, leaves: counts.leaves, fails: counts.fails, depth };
}

// ---- lowering ----------------------------------------------------------------------------------

/** One row of the working matrix: a matrix row, the arm it came from, and whether it is guarded. */
interface WorkRow {
  readonly patterns: readonly MatrixPattern[];
  readonly arm: number;
  readonly body: string;
  readonly patternText: string;
  readonly guarded: boolean;
}

/** Where a column's value comes from: the path text and its steps. */
interface ColumnPath {
  readonly text: string;
  readonly steps: readonly PathStep[];
}

/** Lower one match to a decision tree (PASS-024).
 *
 * The pass is a pure function of its input: the arms, the AST patterns and the type are read,
 * never modified, and nothing is kept between calls.
 */
export function lowerMatch(match: MatchToLower, env: LowerEnv): LoweringReport {
  const subjectType = match.subjectType;
  const rows: WorkRow[] = [];
  // The coverage matrix: the same bookkeeping PASS-011 does, so the two passes agree.
  const coverage: MatrixRow[] = [];
  const unreachable: number[] = [];
  const diagnostics: ExhaustivenessDiagnostic[] = [];

  match.arms.forEach((arm, index) => {
    const guarded = hasGuard(arm.pattern);
    const alternatives = expandPattern(stripGuards(arm.pattern), env);
    const reachable = alternatives.some(
      (alternative) => useful(coverage, [alternative], [subjectType], env) !== null,
    );
    if (!reachable) {
      unreachable.push(index);
      diagnostics.push(
        exhaustivenessDiagnostic("W1006", arm.pattern.span, "This arm is covered by an earlier arm."),
      );
    }
    // A guarded arm covers nothing: a guard may fail, so the arm neither makes the match
    // exhaustive nor hides the arms below it (LANG-045). It is still lowered: the pattern is
    // tested, and the guard decides between the body and the rest of the match.
    if (!guarded) for (const alternative of alternatives) coverage.push([alternative]);
    for (const alternative of alternatives) {
      rows.push({
        patterns: [alternative],
        arm: index,
        body: arm.body,
        patternText: renderPattern(arm.pattern),
        guarded,
      });
    }
  });

  const witness = useful(coverage, [WILD], [subjectType], env);
  const rootPath: ColumnPath = {
    text: match.subject,
    steps: [{ kind: "root", suffix: "", index: -1 }],
  };
  const tree = compile(rows, [subjectType], [rootPath], env);
  const stats = treeStats(tree);

  return {
    tree,
    subject: match.subject,
    arms: match.arms.length,
    unreachable,
    exhaustive: witness === null,
    witness: witness === null ? null : renderWitness(witness[0] ?? { kind: "wild" as const }),
    diagnostics: [...diagnostics].sort(compareExhaustivenessDiagnostics),
    tests: stats.tests,
    leaves: stats.leaves,
  };
}

/** Compile one matrix to a decision tree.
 *
 * The recursion is Maranget's, over the matrix of `src/exhaustiveness/matrix.ts`:
 *
 *   - no rows: `fail` — no arm matches;
 *   - rows with no columns left: the first row's arm is the answer, a leaf. A guarded row's leaf
 *     carries the tree of the rest of the match as its `otherwise`;
 *   - otherwise test the leftmost column that names a constructor. One branch per constructor
 *     (`specialize`), one default branch (`defaultMatrix`), and the columns the constructor
 *     opens take its place in the row.
 */
function compile(
  rows: readonly WorkRow[],
  types: readonly Type[],
  paths: readonly ColumnPath[],
  env: LowerEnv,
): DecisionTree {
  const head = rows[0];
  if (head === undefined) return { kind: "fail", reason: "no arm matches this value" };

  if (head.patterns.length === 0) return leafOf(head, rows, types, paths, env);

  const column = firstConstructorColumn(rows);
  if (column === -1) return leafOf(head, rows, types, paths, env);

  const columnType = types[column] ?? UNKNOWN_TYPE;
  const columnPath = paths[column] ?? { text: "?", steps: [] };
  const signature = env.signature(columnType);
  const ctors = headCtorsAt(rows, column);

  const cases: TestCase[] = [];
  for (const ctor of ctors) {
    const arity = ctorArity(ctor);
    const argTypes = env.argumentTypes(ctor, columnType);
    const argPaths = projectionPaths(columnPath, ctor);
    const specialized = specializeAt(rows, column, ctor);
    const subTypes = [...types.slice(0, column), ...argTypes, ...types.slice(column + 1)];
    const subPaths = [...paths.slice(0, column), ...argPaths, ...paths.slice(column + 1)];
    cases.push({
      ctor,
      key: ctorKey(ctor),
      label: renderCtor(ctor),
      tree: compile(specialized, subTypes, subPaths, env),
    });
  }

  const fallbackRows = defaultAt(rows, column);
  const subTypes = [...types.slice(0, column), ...types.slice(column + 1)];
  const subPaths = [...paths.slice(0, column), ...paths.slice(column + 1)];
  let fallback: DecisionTree | null;
  if (fallbackRows.length > 0) {
    fallback = compile(fallbackRows, subTypes, subPaths, env);
  } else if (signature.complete && signature.constructors.every((ctor) => namesCtor(ctors, ctor))) {
    // Every constructor of a complete signature is named: no value is left for a default branch.
    fallback = null;
  } else {
    fallback = { kind: "fail", reason: "no arm matches this value" };
  }

  return {
    kind: "test",
    column,
    path: columnPath.text,
    steps: columnPath.steps,
    test: testKind(ctors),
    cases,
    default: fallback,
  };
}

/** The leaf for a row with no columns left. A guarded row's leaf carries the rest of the match as
 *  its `otherwise`, with every row of the same arm dropped: a guard that fails does not send
 *  control back into the same arm. */
function leafOf(
  row: WorkRow,
  rows: readonly WorkRow[],
  types: readonly Type[],
  paths: readonly ColumnPath[],
  env: LowerEnv,
): LeafNode {
  const rest = rows.slice(1).filter((other) => other.arm !== row.arm);
  return {
    kind: "leaf",
    arm: row.arm,
    body: row.body,
    pattern: row.patternText,
    guarded: row.guarded,
    otherwise: row.guarded ? compile(rest, types, paths, env) : null,
  };
}

/** The leftmost column that names a constructor, or `-1` when every column of every row is a
 *  wildcard (then the first row covers everything below it). */
function firstConstructorColumn(rows: readonly WorkRow[]): number {
  const width = rows[0]?.patterns.length ?? 0;
  for (let column = 0; column < width; column += 1) {
    for (const row of rows) {
      if (row.patterns[column]?.kind === "ctor") return column;
    }
  }
  return -1;
}

/** The distinct constructors at the head of `column`, in the order they first appear: the
 *  matrix's `headCtors`, read at a column other than the first by rotating the rows. */
function headCtorsAt(rows: readonly WorkRow[], column: number): readonly Ctor[] {
  const matrix: Matrix = rows.map((row) => rotateRow(row.patterns, column));
  return headCtors(matrix);
}

/** The matrix specialised for `ctor` at `column`: `specialize` over the rotated rows, then the
 *  constructor's arguments put back in the column's place. */
function specializeAt(rows: readonly WorkRow[], column: number, ctor: Ctor): WorkRow[] {
  const arity = ctorArity(ctor);
  const out: WorkRow[] = [];
  for (const row of rows) {
    const specialized = specialize([rotateRow(row.patterns, column)], ctor)[0];
    if (specialized === undefined) continue; // a row of another constructor: dropped
    out.push({ ...row, patterns: unrotateRow(specialized, column, arity) });
  }
  return out;
}

/** The rows whose pattern at `column` is a wildcard, with that column dropped: `defaultMatrix`
 *  at a column other than the first. */
function defaultAt(rows: readonly WorkRow[], column: number): WorkRow[] {
  const out: WorkRow[] = [];
  for (const row of rows) {
    if (row.patterns[column]?.kind !== "wild") continue;
    out.push({
      ...row,
      patterns: [...row.patterns.slice(0, column), ...row.patterns.slice(column + 1)],
    });
  }
  return out;
}

/** `row` with `column` moved to the front. */
function rotateRow(row: readonly MatrixPattern[], column: number): MatrixRow {
  if (column === 0) return [...row];
  return [...row.slice(column, column + 1), ...row.slice(0, column), ...row.slice(column + 1)];
}

/** `row` with the `arity` arguments in front put back at `column`: the inverse of `rotateRow`
 *  after a specialisation. */
function unrotateRow(
  row: readonly MatrixPattern[],
  column: number,
  arity: number,
): readonly MatrixPattern[] {
  if (column === 0) return [...row];
  const args = row.slice(0, arity);
  const rest = row.slice(arity);
  return [...rest.slice(0, column), ...args, ...rest.slice(column)];
}

/** The paths of a constructor's arguments: a struct's fields by name, a tuple's and a list's
 *  elements by position. An enum, a bool and a literal open no columns. */
function projectionPaths(parent: ColumnPath, ctor: Ctor): readonly ColumnPath[] {
  switch (ctor.kind) {
    case "struct":
      return ctor.fields.map((field, index) => ({
        text: `${parent.text}.${field}`,
        steps: [...parent.steps, { kind: "field" as const, suffix: `.${field}`, index }],
      }));
    case "tuple":
      return range(ctor.arity).map((index) => ({
        text: `${parent.text}.${index}`,
        steps: [...parent.steps, { kind: "index" as const, suffix: `.${index}`, index }],
      }));
    case "list":
      return range(ctor.length).map((index) => ({
        text: `${parent.text}[${index}]`,
        steps: [...parent.steps, { kind: "index" as const, suffix: `[${index}]`, index }],
      }));
    case "enum":
    case "bool":
    case "literal":
      return [];
  }
}

/** `0 .. count-1`. */
function range(count: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) out.push(i);
  return out;
}

/** The kind of test a set of branch constructors is: a tag test for an enum, a value test for a
 *  bool or a literal, a shape test for a struct, a tuple or a list. */
function testKind(ctors: readonly Ctor[]): TestKind {
  const first = ctors[0];
  if (first === undefined) return "shape";
  switch (first.kind) {
    case "enum":
      return "tag";
    case "bool":
    case "literal":
      return "value";
    case "struct":
    case "tuple":
    case "list":
      return "shape";
  }
}

/** True when `ctors` holds a constructor with the same key as `ctor`. */
function namesCtor(ctors: readonly Ctor[], ctor: Ctor): boolean {
  const key = ctorKey(ctor);
  return ctors.some((entry) => ctorKey(entry) === key);
}

/** The witness a match leaves uncovered, as source-like text, or `null` when it covers every
 *  value. The convenience a caller wants when it holds arms but not a report. */
export function uncoveredWitness(
  match: MatchToLower,
  env: LowerEnv,
): { readonly exhaustive: boolean; readonly witness: string | null } {
  const coverage: MatrixRow[] = [];
  for (const arm of match.arms) {
    if (hasGuard(arm.pattern)) continue;
    for (const alternative of expandPattern(stripGuards(arm.pattern), env)) {
      coverage.push([alternative]);
    }
  }
  const witness: readonly Witness[] | null = useful(coverage, [WILD], [match.subjectType], env);
  return {
    exhaustive: witness === null,
    witness: witness === null ? null : renderWitness(witness[0] ?? { kind: "wild" as const }),
  };
}
