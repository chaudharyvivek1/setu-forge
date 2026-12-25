/** Setu compiler — the await-aware IR (AIR) that async lowering (WP-070, PASS-022) consumes.
 *
 * ## Why a small IR instead of the HIR
 *
 * The plan page for this pass (PASS-022, `docs/setu-plan/02-compiler/passes/async-lowering.md`)
 * says the pass converts async functions into state machines with resume points. The input it
 * names is "SIR with drop points" and the output "SIR with state machines", but neither
 * representation carries a suspension point yet: the HIR node set (`HIR_NODE_KINDS` in
 * `src/hir/hir.ts`) has no `await` node — the frontend's grammar has an `await` form (LANG-083,
 * `docs/setu-plan/01-language/reference/await.md`) and `src/sir/instructions.ts` lists an
 * `await` opcode (IR-069), but no AST-to-HIR lowering builds one, so a pass over the HIR could
 * not see a single await. Lowering the SIR instead would need the drop inserter's output
 * (PASS-021) and the SIR text form, which is another work package's surface.
 *
 * WP-070 therefore owns a small await-aware IR and lowers *that*: the AIR below. It is a
 * subset of the HIR's statement and expression shapes — the same `kind` discriminants, the
 * same `null` for an absent part — with one addition the HIR does not have, `await`. When a
 * later work package gives the HIR an `await` node, this module is the only file that
 * changes: the lowering in `src/async/lower.ts` reads nothing else.
 *
 * ## What the AIR holds
 *
 *   - a function: a name, whether it is `async` (the HIR's `HirFunction.async`), its
 *     parameters, its return type as written, and its body;
 *   - statements: `let`, `assign`, `exprStmt`, `if`, `while`, `return`, and a nested `block`.
 *     There is no block value: a function returns through `return`, and falling off the end
 *     of the body returns `null` (unit). `for`, `match`, `try`, `defer` and `guard` are not
 *     part of the AIR (see the gaps in `src/async/lower.ts`);
 *   - expressions: literals (number, string, boolean, null), a local name, a call to a named
 *     function, a binary operator, and `await`.
 *
 * ## What the AIR assumes
 *
 * The AIR is the input of a *middle* pass, so it is name-resolved already: every `ident`
 * names a parameter or a `let` of the same function, and a name is declared once. The
 * lowering checks both rather than trusting them — a name it has not seen declared, and a
 * name declared twice, are each rejected with a diagnostic (`src/async/lower.ts`) — because
 * a pass that silently accepts a malformed input would be the false acceptance PASS-022
 * forbids.
 *
 * The module is types plus a handful of constructors. It holds no state.
 *
 * Plan: PASS-022 (async lowering), LANG-064 (async functions), LANG-083 (await), WP-070.
 */

/** A value the AIR can name directly: the literal kinds the state machine can store. */
export type AirLiteralValue = number | string | boolean | null;

/** The binary operators the AIR carries. `and` and `or` are the language's short-circuit
 *  connectives, kept as binary operators because the AIR has no lazy evaluation of its own:
 *  the lowering evaluates both sides (documented gap: short-circuit evaluation). */
export type AirBinaryOperator =
  | "+"
  | "-"
  | "*"
  | "/"
  | "%"
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "and"
  | "or";

/** A function to lower: an `async fn` (LANG-064) or a plain `fn`. */
export interface AirFunction {
  readonly name: string;
  readonly async: boolean;
  readonly params: readonly AirParam[];
  readonly returnType: string | null;
  readonly body: AirBlock;
}

/** One parameter. `type` is the annotation as written, or `null` when the source left it out. */
export interface AirParam {
  readonly name: string;
  readonly type: string | null;
}

/** A block: its statements, in source order. There is no block value — see the module note. */
export interface AirBlock {
  readonly statements: readonly AirStmt[];
}

/** `let [name] [: type] = initializer`, or without the initializer (bound to `null`). */
export interface AirLet {
  readonly kind: "let";
  readonly name: string;
  readonly type: string | null;
  readonly initializer: AirExpr | null;
}

/** `name = value`. */
export interface AirAssign {
  readonly kind: "assign";
  readonly name: string;
  readonly value: AirExpr;
}

/** An expression evaluated for its effects and its value discarded. */
export interface AirExprStmt {
  readonly kind: "exprStmt";
  readonly expression: AirExpr;
}

/** `if condition { then } else { otherwise }`; `otherwise` is `null` when there is no else. */
export interface AirIf {
  readonly kind: "if";
  readonly condition: AirExpr;
  readonly then: AirBlock;
  readonly otherwise: AirBlock | null;
}

/** `while condition { body }`. */
export interface AirWhile {
  readonly kind: "while";
  readonly condition: AirExpr;
  readonly body: AirBlock;
}

/** `return [value]`; `value` is `null` for a bare `return`. */
export interface AirReturn {
  readonly kind: "return";
  readonly value: AirExpr | null;
}

/** A nested block, `{ ... }`, as a statement. */
export interface AirNestedBlock {
  readonly kind: "block";
  readonly block: AirBlock;
}

/** A statement of the AIR. */
export type AirStmt = AirLet | AirAssign | AirExprStmt | AirIf | AirWhile | AirReturn | AirNestedBlock;

/** A literal value. */
export interface AirLiteral {
  readonly kind: "literal";
  readonly value: AirLiteralValue;
}

/** A local: a parameter or a `let` of the same function. */
export interface AirIdent {
  readonly kind: "ident";
  readonly name: string;
}

/** A call to a named function. `callee` is a plain name, not an expression: the AIR has no
 *  first-class function values (a gap, not an accident). */
export interface AirCall {
  readonly kind: "call";
  readonly callee: string;
  readonly args: readonly AirExpr[];
}

/** `left operator right`. */
export interface AirBinary {
  readonly kind: "binary";
  readonly operator: AirBinaryOperator;
  readonly left: AirExpr;
  readonly right: AirExpr;
}

/** `await expression` — the suspension point (LANG-083). */
export interface AirAwait {
  readonly kind: "await";
  readonly expression: AirExpr;
}

/** An expression of the AIR. */
export type AirExpr = AirLiteral | AirIdent | AirCall | AirBinary | AirAwait;

/* -------------------------------------------------------------------------- */
/* Constructors: the shape the tests and the fixtures are written in.          */
/* -------------------------------------------------------------------------- */

/** A literal expression. */
export function lit(value: AirLiteralValue): AirLiteral {
  return { kind: "literal", value };
}

/** A local used as an expression. */
export function ident(name: string): AirIdent {
  return { kind: "ident", name };
}

/** A call to a named function. */
export function call(callee: string, ...args: readonly AirExpr[]): AirCall {
  return { kind: "call", callee, args };
}

/** A binary expression. */
export function binary(operator: AirBinaryOperator, left: AirExpr, right: AirExpr): AirBinary {
  return { kind: "binary", operator, left, right };
}

/** An await expression. */
export function awaitExpr(expression: AirExpr): AirAwait {
  return { kind: "await", expression };
}

/** A `let` statement; `type` defaults to `null` and a missing initializer to `null`. */
export function letStmt(name: string, initializer: AirExpr | null, type: string | null = null): AirLet {
  return { kind: "let", name, type, initializer };
}

/** An assignment statement. */
export function assign(name: string, value: AirExpr): AirAssign {
  return { kind: "assign", name, value };
}

/** A `return` statement. */
export function returnStmt(value: AirExpr | null): AirReturn {
  return { kind: "return", value };
}

/** A block over the given statements. */
export function block(...statements: readonly AirStmt[]): AirBlock {
  return { statements };
}

/* -------------------------------------------------------------------------- */
/* Read-only helpers.                                                          */
/* -------------------------------------------------------------------------- */

/** The statements of a block, in source order. */
export function statementsOf(b: AirBlock): readonly AirStmt[] {
  return b.statements;
}

/** Every expression directly inside a statement, in source order (conditions, values, …).
 *  `if` and `while` bodies are statements, so they are reached through `childBlocks`. */
export function exprsOf(stmt: AirStmt): AirExpr[] {
  switch (stmt.kind) {
    case "let":
      return stmt.initializer === null ? [] : [stmt.initializer];
    case "assign":
      return [stmt.value];
    case "exprStmt":
      return [stmt.expression];
    case "if":
      return [stmt.condition];
    case "while":
      return [stmt.condition];
    case "return":
      return stmt.value === null ? [] : [stmt.value];
    case "block":
      return [];
  }
}

/** The sub-blocks of a statement, in source order. */
export function childBlocks(stmt: AirStmt): AirBlock[] {
  switch (stmt.kind) {
    case "if":
      return stmt.otherwise === null ? [stmt.then] : [stmt.then, stmt.otherwise];
    case "while":
      return [stmt.body];
    case "block":
      return [stmt.block];
    case "let":
    case "assign":
    case "exprStmt":
    case "return":
      return [];
  }
}

/** The direct sub-expressions of an expression, in source order. */
export function subExprs(expr: AirExpr): AirExpr[] {
  switch (expr.kind) {
    case "literal":
    case "ident":
      return [];
    case "call":
      return [...expr.args];
    case "binary":
      return [expr.left, expr.right];
    case "await":
      return [expr.expression];
  }
}

/** Whether an expression contains an `await`, at any depth. */
export function containsAwait(expr: AirExpr): boolean {
  if (expr.kind === "await") return true;
  return subExprs(expr).some(containsAwait);
}

/** How many `await` expressions a statement or block contains, at any depth. */
export function countAwaits(block: AirBlock): number {
  let total = 0;
  const walkExpr = (expr: AirExpr): void => {
    if (expr.kind === "await") total += 1;
    for (const sub of subExprs(expr)) walkExpr(sub);
  };
  const walkBlock = (b: AirBlock): void => {
    for (const stmt of b.statements) {
      for (const expr of exprsOf(stmt)) walkExpr(expr);
      for (const child of childBlocks(stmt)) walkBlock(child);
    }
  };
  walkBlock(block);
  return total;
}
