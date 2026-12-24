/** Setu compiler — the contract model and its proof obligations (PASS-015, WP-035).
 *
 * PASS-015: "Turns requires/ensures into proof obligations and discharges what it can." Its checks
 * and failures are "Contract violation" and "unprovable obligation (warning)"; its invariants are
 * that the pass "never accepts a program it should reject", that it "is a pure function of its
 * input" and that "diagnostics carry a stable code, a cause and a fix".
 *
 * This module is the *model*: the clauses a function carries (`requires`, `ensures`), the small
 * expression language a clause is written in, the proof obligation a clause turns into at a call
 * site or a return, and the discharge the checker reaches for it. The checker itself is
 * `src/contracts/check.ts`.
 *
 * The parser gap
 *   Grammar v0.1 has no `requires`/`ensures` production: `grammar/setu.ebnf` does not mention
 *   either keyword, `src/frontend/ast.ts` has no contract node, and the parser reports a syntax
 *   error on the LANG-071 example. So a clause cannot be read from source yet. The clauses enter
 *   through this module's API instead: a caller (today, a test or a future parser) hands the
 *   checker a `ContractProgram` — the functions with their clauses, and the call sites and
 *   returns to check them at. When the parser grows the syntax, it builds the same values and the
 *   checker does not change.
 *
 * What a clause is
 *   A clause is one expression over the function's parameters (`requires`, and both sides of an
 *   `ensures`) and, in an `ensures` clause, the special name `result` (LANG-071:
 *   `ensures result * result ~= x`). The expression language here is deliberately small — the
 *   part the checker can evaluate: literals, variables, unary `not`/`neg`, and the binary
 *   operators of LANG-071 plus `~=`. Anything else (a call, a field access, a match) is
 *   `opaque`: the checker cannot see into it, so an obligation built on it is never discharged
 *   trivially and is reported as needing a proof.
 *
 * Proof obligations and discharge
 *   A proof obligation is one clause at one site: a `requires` clause at a call to the function
 *   (the caller must establish the precondition), or an `ensures` clause at a return inside the
 *   function (the function must establish the postcondition). `dischargeClause` evaluates the
 *   clause in the environment the site supplies and reaches one of three verdicts:
 *
 *     trivial     the clause is always true, or it evaluated to `true` on the values the site
 *                 gives it — nothing is left to prove;
 *     violated    the clause evaluated to `false` on the values the site gives it — the contract
 *                 is broken, and the checker reports an error;
 *     needs-proof the clause names a value the site does not give as a literal, or contains an
 *                 opaque expression — the obligation is recorded and the checker reports a
 *                 warning.
 *
 *   The task's two-valued "trivial / needs-proof" discharge is the first and third verdict;
 *   "violated" is the error case the pass's "Contract violation" check reports, and it is kept as
 *   a third verdict so a broken contract is never merely "needs proof".
 *
 * Purity
 *   Every function here is pure: no module-level mutable state, no mutation of the values passed
 *   in, and the same input gives the same output on every run.
 *
 * Plan: PASS-015 (contract checker), LANG-071 (contracts), WP-035.
 */

import type { Span } from "../frontend/token.js";

/** Which of the two clauses a clause is. */
export type ContractKind = "requires" | "ensures";

/** A value a clause can evaluate to. */
export type ContractValue = boolean | number | string;

/** The unary operators a clause may use. `not` is logical negation, `neg` is arithmetic negation. */
export type UnaryOperator = "not" | "neg";

/** The binary operators a clause may use.
 *
 * The comparison and arithmetic operators are the ones LANG-071's example uses (`>=`, `*`, `~=`).
 * `~=` is the plan's approximate equality; the plan states no tolerance for it, so the checker
 * uses `APPROXIMATE_TOLERANCE` and says so in the obligation's detail text. */
export type BinaryOperator =
  | "and"
  | "or"
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "~="
  | "+"
  | "-"
  | "*"
  | "/"
  | "%";

/** A contract expression: the part of the clause language the checker can evaluate. */
export type ContractExpr =
  | { readonly kind: "literal"; readonly value: ContractValue }
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "unary"; readonly op: UnaryOperator; readonly operand: ContractExpr }
  | {
      readonly kind: "binary";
      readonly op: BinaryOperator;
      readonly left: ContractExpr;
      readonly right: ContractExpr;
    }
  | { readonly kind: "opaque"; readonly text: string };

/** The values a site binds to the names a clause mentions (a parameter, or `result`). A name the
 *  environment does not carry is unknown: the clause cannot be evaluated on it. */
export type ContractEnvironment = Readonly<Record<string, ContractValue>>;

/** The tolerance `~=` compares two numbers with. LANG-071 uses `~=` and states no tolerance;
 *  this is the checker's choice, and every `~=` obligation records it in its detail text. */
export const APPROXIMATE_TOLERANCE = 1e-9;

/** The special name an `ensures` clause uses for the returned value (LANG-071). */
export const RESULT_NAME = "result";

/** The names a clause of `kind` may mention: the parameters, plus `result` for an `ensures`. */
export function clauseNames(kind: ContractKind, params: readonly string[]): readonly string[] {
  return kind === "ensures" ? [...params, RESULT_NAME] : [...params];
}

/** Build a literal expression. */
export function literal(value: ContractValue): ContractExpr {
  return { kind: "literal", value };
}

/** Build a variable expression (a parameter name, or `result` in an `ensures` clause). */
export function variable(name: string): ContractExpr {
  return { kind: "var", name };
}

/** Build an opaque expression: text the checker cannot evaluate. */
export function opaque(text: string): ContractExpr {
  return { kind: "opaque", text };
}

/** Build a unary expression. */
export function unary(op: UnaryOperator, operand: ContractExpr): ContractExpr {
  return { kind: "unary", op, operand };
}

/** Build a binary expression. */
export function binary(op: BinaryOperator, left: ContractExpr, right: ContractExpr): ContractExpr {
  return { kind: "binary", op, left, right };
}

/** Why a clause could not be evaluated to a value.
 *
 *  - `opaque-expression`    the clause contains an expression the checker does not model;
 *  - `unknown-binding`      the clause names a parameter (or `result`) the site gives no value;
 *  - `type-mismatch`        the operators were applied to values of the wrong type;
 *  - `undefined-operation`  the operation has no result (a division by zero). */
export type UnknownReason =
  | "opaque-expression"
  | "unknown-binding"
  | "type-mismatch"
  | "undefined-operation";

/** The result of evaluating a contract expression: a value, or the reason there is none. */
export type Evaluation =
  | { readonly kind: "value"; readonly value: ContractValue }
  | { readonly kind: "unknown"; readonly reason: UnknownReason };

const UNKNOWN = (reason: UnknownReason): Evaluation => ({ kind: "unknown", reason });
const VALUE = (value: ContractValue): Evaluation => ({ kind: "value", value });

/** Look a name up in an environment. `noUncheckedIndexedAccess` gives `undefined` for a name the
 *  environment does not carry, which is exactly "unknown". */
function lookup(env: ContractEnvironment, name: string): Evaluation {
  if (!Object.prototype.hasOwnProperty.call(env, name)) return UNKNOWN("unknown-binding");
  const value = env[name];
  if (value === undefined) return UNKNOWN("unknown-binding");
  return VALUE(value);
}

function isNumber(value: ContractValue): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isString(value: ContractValue): value is string {
  return typeof value === "string";
}

function isBoolean(value: ContractValue): value is boolean {
  return typeof value === "boolean";
}

/** Evaluate an arithmetic binary operator on two known values. */
function evaluateArithmetic(op: BinaryOperator, left: ContractValue, right: ContractValue): Evaluation {
  if (!isNumber(left) || !isNumber(right)) return UNKNOWN("type-mismatch");
  switch (op) {
    case "+":
      return VALUE(left + right);
    case "-":
      return VALUE(left - right);
    case "*":
      return VALUE(left * right);
    case "/":
      return right === 0 ? UNKNOWN("undefined-operation") : VALUE(left / right);
    case "%":
      return right === 0 ? UNKNOWN("undefined-operation") : VALUE(left % right);
    default:
      return UNKNOWN("type-mismatch");
  }
}

/** Evaluate a comparison binary operator on two known values.
 *
 *  `==` and `!=` compare two values of the same type; the ordering operators compare two numbers
 *  or two strings; `~=` compares two numbers within `APPROXIMATE_TOLERANCE`. */
function evaluateComparison(op: BinaryOperator, left: ContractValue, right: ContractValue): Evaluation {
  if (op === "==" || op === "!=") {
    const sameType = typeof left === typeof right;
    if (!sameType) return UNKNOWN("type-mismatch");
    const equal = left === right;
    return VALUE(op === "==" ? equal : !equal);
  }
  if (op === "~=") {
    if (!isNumber(left) || !isNumber(right)) return UNKNOWN("type-mismatch");
    return VALUE(Math.abs(left - right) <= APPROXIMATE_TOLERANCE);
  }
  if (isNumber(left) && isNumber(right)) {
    switch (op) {
      case "<":
        return VALUE(left < right);
      case "<=":
        return VALUE(left <= right);
      case ">":
        return VALUE(left > right);
      case ">=":
        return VALUE(left >= right);
      default:
        return UNKNOWN("type-mismatch");
    }
  }
  if (isString(left) && isString(right)) {
    switch (op) {
      case "<":
        return VALUE(left < right);
      case "<=":
        return VALUE(left <= right);
      case ">":
        return VALUE(left > right);
      case ">=":
        return VALUE(left >= right);
      default:
        return UNKNOWN("type-mismatch");
    }
  }
  return UNKNOWN("type-mismatch");
}

/** Evaluate an expression in an environment.
 *
 *  `and` and `or` use three-valued (Kleene) logic, so a clause that is decided by one side is
 *  still decided when the other side is unknown: `false and x > 0` is false, `true or x > 0` is
 *  true. A known side that does not decide the result yields `unknown` carrying the unknown
 *  side's reason. A `var` the environment does not carry is `unknown-binding`.
 */
export function evaluateContractExpr(expr: ContractExpr, env: ContractEnvironment): Evaluation {
  switch (expr.kind) {
    case "literal":
      return VALUE(expr.value);
    case "var":
      return lookup(env, expr.name);
    case "opaque":
      return UNKNOWN("opaque-expression");
    case "unary": {
      const operand = evaluateContractExpr(expr.operand, env);
      if (operand.kind === "unknown") return operand;
      if (expr.op === "not") {
        return isBoolean(operand.value) ? VALUE(!operand.value) : UNKNOWN("type-mismatch");
      }
      return isNumber(operand.value) ? VALUE(-operand.value) : UNKNOWN("type-mismatch");
    }
    case "binary": {
      if (expr.op === "and" || expr.op === "or") {
        const left = evaluateContractExpr(expr.left, env);
        const right = evaluateContractExpr(expr.right, env);
        const deciding = expr.op === "and" ? false : true;
        const decides = (side: Evaluation): boolean =>
          side.kind === "value" && isBoolean(side.value) && side.value === deciding;
        // Kleene logic: `and` is decided by a false side and `or` by a true side, whichever side it
        // is. A side that does not decide leaves the result to the other side, or to the unknown.
        if (decides(left) || decides(right)) return VALUE(deciding);
        if (left.kind === "unknown") return left;
        if (right.kind === "unknown") return right;
        if (!isBoolean(left.value) || !isBoolean(right.value)) return UNKNOWN("type-mismatch");
        return VALUE(expr.op === "and" ? left.value && right.value : left.value || right.value);
      }
      const left = evaluateContractExpr(expr.left, env);
      if (left.kind === "unknown") return left;
      const right = evaluateContractExpr(expr.right, env);
      if (right.kind === "unknown") return right;
      switch (expr.op) {
        case "+":
        case "-":
        case "*":
        case "/":
        case "%":
          return evaluateArithmetic(expr.op, left.value, right.value);
        default:
          return evaluateComparison(expr.op, left.value, right.value);
      }
    }
  }
}

/** True when the expression is true whatever the environment binds: it evaluates to `true` in the
 *  empty environment, where every variable is unknown.
 *
 *  `true`, `5 > 3` and `true or x > 0` are always true; `x >= 0` is not. This is the condition
 *  W1029 ("Contract is trivially true") reports. */
export function isAlwaysTrue(expr: ContractExpr): boolean {
  const result = evaluateContractExpr(expr, {});
  return result.kind === "value" && result.value === true;
}

/** True when the expression is false whatever the environment binds (`false`, `1 > 2`). */
export function isAlwaysFalse(expr: ContractExpr): boolean {
  const result = evaluateContractExpr(expr, {});
  return result.kind === "value" && result.value === false;
}

/** One clause of a function's contract.
 *
 *  `text` is the clause as the user wrote it, for the diagnostic detail; `line` and `column` are
 *  1-based, and `span` is the frontend's UTF-8 byte span when the caller has one. */
export interface ContractClause {
  readonly kind: ContractKind;
  readonly expr: ContractExpr;
  readonly text: string;
  readonly line: number;
  readonly column: number;
  readonly span?: Span;
}

/** Build a clause. `span` is left out of the value when the caller has none (the tsconfig forbids
 *  an explicit `undefined` for an optional property). */
export function contractClause(
  kind: ContractKind,
  expr: ContractExpr,
  text: string,
  line: number,
  column: number,
  span?: Span,
): ContractClause {
  const base = { kind, expr, text, line, column };
  return span === undefined ? base : { ...base, span };
}

/** A function with its contract, as the checker's input describes it. */
export interface ContractFunction {
  /** The function's name. A call site names its callee by this name. */
  readonly name: string;
  /** The parameter names, in declaration order. An `ensures` clause may also name `result`. */
  readonly params: readonly string[];
  /** The preconditions. */
  readonly requires: readonly ContractClause[];
  /** The postconditions. */
  readonly ensures: readonly ContractClause[];
}

/** One argument a call site passes: the parameter it binds and, when it is a literal, its value. */
export interface ContractArgument {
  /** The parameter name the argument binds. */
  readonly name: string;
  /** The literal value, or absent when the argument is not a literal. */
  readonly value?: ContractValue;
}

/** Where an obligation arises: a call site, or a return inside the function. */
export type ObligationSiteKind = "call" | "return";

/** The site an obligation is checked at. */
export interface ObligationSite {
  readonly kind: ObligationSiteKind;
  /** The function the site is in: the caller for a call, the contract's own function for a return. */
  readonly inFunction: string;
  readonly line: number;
  readonly column: number;
  readonly span?: Span;
}

/** Build an obligation site, leaving `span` out when the caller has none. */
export function obligationSite(
  kind: ObligationSiteKind,
  inFunction: string,
  line: number,
  column: number,
  span?: Span,
): ObligationSite {
  const base = { kind, inFunction, line, column };
  return span === undefined ? base : { ...base, span };
}

/** One call the checker checks: the callee, the caller, and the arguments as literals or not. */
export interface ContractCallSite {
  /** The callee's name; a call to a name with no contract makes no obligation. */
  readonly callee: string;
  /** The function the call is in. */
  readonly inFunction: string;
  /** The arguments, by parameter name. A parameter left out is unknown at the site. */
  readonly args: readonly ContractArgument[];
  readonly line: number;
  readonly column: number;
  readonly span?: Span;
}

/** One return the checker checks: the value returned, as a literal or not. */
export interface ContractReturnSite {
  /** The function the return is in; its `ensures` clauses are the obligations. */
  readonly function: string;
  /** The literal value returned, or absent when the returned expression is not a literal. It is
   *  bound to `result` (LANG-071). */
  readonly value?: ContractValue;
  /** The parameter values the return site knows, by name. An `ensures` clause may mention the
   *  parameters as well as `result`, so a parameter left out here is unknown at the return. */
  readonly params?: readonly ContractArgument[];
  readonly line: number;
  readonly column: number;
  readonly span?: Span;
}

/** The checker's whole input: the functions with their contracts, the calls and the returns. */
export interface ContractProgram {
  readonly functions: readonly ContractFunction[];
  readonly calls: readonly ContractCallSite[];
  readonly returns: readonly ContractReturnSite[];
}

/** What an obligation is: a precondition (a `requires` at a call) or a postcondition (an `ensures`
 *  at a return). */
export type ObligationKind = "precondition" | "postcondition";

/** The verdict on an obligation.
 *
 *  - `trivial`      discharged: nothing is left to prove;
 *  - `violated`     the site breaks the clause;
 *  - `needs-proof`  the checker cannot decide it statically. */
export type DischargeStatus = "trivial" | "violated" | "needs-proof";

/** Why the checker reached the verdict it reached. */
export type DischargeReason =
  | "clause-tautology"
  | "literal-satisfied"
  | "literal-violated"
  | UnknownReason
  | "not-boolean";

/** The discharge of one obligation: the verdict, why, and a sentence naming the clause and the
 *  site. `detail` is appended to the diagnostic's cause, the same way the parser appends its own
 *  detail (see `buildDiagnostic` in `src/diagnostics/record.ts`). */
export interface Discharge {
  readonly status: DischargeStatus;
  readonly reason: DischargeReason;
  readonly detail: string;
}

/** One proof obligation: one clause of one function at one site. */
export interface ProofObligation {
  /** A stable id: `<site kind>:<function the site is in>:<line>:<column>#<clause kind>[<index>]`.
   *  The same input gives the same id. */
  readonly id: string;
  /** `precondition` for a `requires` at a call, `postcondition` for an `ensures` at a return. */
  readonly obligation: ObligationKind;
  /** The function whose contract the clause belongs to. */
  readonly function: string;
  /** The clause's index in the function's `requires` or `ensures` list. */
  readonly clauseIndex: number;
  readonly clause: ContractClause;
  readonly site: ObligationSite;
  readonly discharge: Discharge;
}

/** The id of an obligation. */
export function obligationId(
  obligation: ObligationKind,
  clauseIndex: number,
  site: ObligationSite,
): string {
  return `${site.kind}:${site.inFunction}:${site.line}:${site.column}#${obligation}[${clauseIndex}]`;
}

/** How a site reads in a detail sentence: "the call in `main`" / "the return in `sqrt`". */
export function describeSite(site: ObligationSite): string {
  return `the ${site.kind} in \`${site.inFunction}\``;
}

/** The bindings of an environment as text, in name order: "x = 4, y = -1". Empty when the
 *  environment binds nothing. */
export function describeEnvironment(env: ContractEnvironment): string {
  const names = Object.keys(env).sort();
  const parts: string[] = [];
  for (const name of names) {
    const value = env[name];
    if (value === undefined) continue;
    parts.push(`${name} = ${formatValue(value)}`);
  }
  return parts.join(", ");
}

/** A value as the detail text shows it. */
export function formatValue(value: ContractValue): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** The environment a call site binds: each argument that names a parameter of the callee and
 *  carries a literal value. An argument with no value, or one naming no parameter, binds nothing. */
export function callEnvironment(
  callee: ContractFunction,
  args: readonly ContractArgument[],
): ContractEnvironment {
  const env: Record<string, ContractValue> = {};
  for (const arg of args) {
    if (arg.value === undefined) continue;
    if (!callee.params.includes(arg.name)) continue;
    env[arg.name] = arg.value;
  }
  return env;
}

/** The environment a return site binds: `result`, when the returned expression is a literal, and
 *  any parameters the caller knows a value for. */
export function returnEnvironment(
  value: ContractValue | undefined,
  params: ContractEnvironment = {},
): ContractEnvironment {
  const env: Record<string, ContractValue> = { ...params };
  if (value !== undefined) env[RESULT_NAME] = value;
  return env;
}

/** The names a clause mentions, in the order they appear. Used to name the first unknown value in
 *  a detail sentence. */
export function namesIn(expr: ContractExpr): readonly string[] {
  const seen: string[] = [];
  const walk = (e: ContractExpr): void => {
    switch (e.kind) {
      case "literal":
      case "opaque":
        return;
      case "var":
        if (!seen.includes(e.name)) seen.push(e.name);
        return;
      case "unary":
        walk(e.operand);
        return;
      case "binary":
        walk(e.left);
        walk(e.right);
        return;
    }
  };
  walk(expr);
  return seen;
}

/** The first name a clause mentions that the environment does not bind, or `undefined` when it
 *  binds them all. */
export function firstUnboundName(
  expr: ContractExpr,
  env: ContractEnvironment,
): string | undefined {
  for (const name of namesIn(expr)) {
    if (!Object.prototype.hasOwnProperty.call(env, name)) return name;
  }
  return undefined;
}

/** The detail sentence for a needs-proof discharge: the clause, the site, and what is missing. */
function needsProofDetail(
  clause: ContractClause,
  env: ContractEnvironment,
  site: ObligationSite,
  reason: UnknownReason,
): string {
  const where = describeSite(site);
  const clauseText = `${clause.kind} \`${clause.text}\``;
  const bound = describeEnvironment(env);
  const bindings = bound === "" ? "" : ` with ${bound}`;
  switch (reason) {
    case "opaque-expression":
      return `The ${clauseText} at ${where} contains an expression the checker cannot evaluate${bindings}.`;
    case "unknown-binding": {
      const name = firstUnboundName(clause.expr, env);
      const which = name === undefined ? "a value" : `\`${name}\``;
      return `The ${clauseText} at ${where} cannot be evaluated${bindings}: no literal value is known for ${which}.`;
    }
    case "type-mismatch":
      return `The ${clauseText} at ${where} applies an operator to values of the wrong type${bindings}.`;
    case "undefined-operation":
      return `The ${clauseText} at ${where} divides by zero${bindings}.`;
  }
}

/** Discharge one clause at one site: evaluate it in `env` and reach a verdict.
 *
 *  The order is fixed and the same on every run: a clause that is always true is discharged as a
 *  tautology before the environment is consulted; then a `true` result is `literal-satisfied`, a
 *  `false` result is `literal-violated`, a non-boolean result is `needs-proof` (`not-boolean`),
 *  and an unknown result is `needs-proof` with the reason evaluation gave. */
export function dischargeClause(
  clause: ContractClause,
  env: ContractEnvironment,
  site: ObligationSite,
): Discharge {
  if (isAlwaysTrue(clause.expr)) {
    return {
      status: "trivial",
      reason: "clause-tautology",
      detail: `The ${clause.kind} \`${clause.text}\` at ${describeSite(site)} is always true.`,
    };
  }
  const evaluation = evaluateContractExpr(clause.expr, env);
  if (evaluation.kind === "unknown") {
    return {
      status: "needs-proof",
      reason: evaluation.reason,
      detail: needsProofDetail(clause, env, site, evaluation.reason),
    };
  }
  if (evaluation.value === true) {
    const bound = describeEnvironment(env);
    const bindings = bound === "" ? "" : ` with ${bound}`;
    return {
      status: "trivial",
      reason: "literal-satisfied",
      detail: `The ${clause.kind} \`${clause.text}\` at ${describeSite(site)} holds${bindings}.`,
    };
  }
  if (evaluation.value === false) {
    const bound = describeEnvironment(env);
    const bindings = bound === "" ? "" : ` with ${bound}`;
    return {
      status: "violated",
      reason: "literal-violated",
      detail: `The ${clause.kind} \`${clause.text}\` at ${describeSite(site)} is false${bindings}.`,
    };
  }
  return {
    status: "needs-proof",
    reason: "not-boolean",
    detail: `The ${clause.kind} \`${clause.text}\` at ${describeSite(site)} does not evaluate to a boolean.`,
  };
}

/** Build the obligation for one clause at one site, and discharge it in `env`. */
export function proofObligation(
  obligation: ObligationKind,
  fn: ContractFunction,
  clauseIndex: number,
  clause: ContractClause,
  site: ObligationSite,
  env: ContractEnvironment,
): ProofObligation {
  return {
    id: obligationId(obligation, clauseIndex, site),
    obligation,
    function: fn.name,
    clauseIndex,
    clause,
    site,
    discharge: dischargeClause(clause, env, site),
  };
}

/** The order obligations are reported in: by site line, site column, site kind, the function the
 *  site is in, the contract's function, the clause index, then the obligation kind. The list is
 *  therefore the same whatever order the sites were given in. */
export function compareObligations(a: ProofObligation, b: ProofObligation): number {
  if (a.site.line !== b.site.line) return a.site.line - b.site.line;
  if (a.site.column !== b.site.column) return a.site.column - b.site.column;
  const bySiteKind = compareText(a.site.kind, b.site.kind);
  if (bySiteKind !== 0) return bySiteKind;
  const bySiteFunction = compareText(a.site.inFunction, b.site.inFunction);
  if (bySiteFunction !== 0) return bySiteFunction;
  const byFunction = compareText(a.function, b.function);
  if (byFunction !== 0) return byFunction;
  if (a.clauseIndex !== b.clauseIndex) return a.clauseIndex - b.clauseIndex;
  const byKind = compareText(a.obligation, b.obligation);
  if (byKind !== 0) return byKind;
  return compareText(a.id, b.id);
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
