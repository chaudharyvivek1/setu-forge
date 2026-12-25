/** Setu SIR - the inliner (PASS-025, OPT-005, WP-059).
 *
 * The pass reads a SIR module - the shape `src/sir/text.ts` parses and prints - and replaces a
 * direct `call` (IR-012) with the body of the callee, when the callee is small enough and the
 * budget allows. A call it does not inline is **refused with a reason**, and every refusal is
 * reported (the pass page's "inline budget exceeded (warning only)" is one of them, and it is a
 * warning: the pass never fails, it leaves the call as it was and says why).
 *
 * The pass is a pure function of its input: no IO, no clock, no state between calls, and the
 * input module is never mutated. The same module always gives the same module back, byte for
 * byte - functions stay in order, blocks stay in order, instructions stay in order, and the only
 * names it invents come from a counter that starts at 0 on every call.
 *
 * ## Which calls it inlines
 *
 * Only a direct `call` whose callee is a function of the same module: `call %d = %f(%a, %b) : T`
 * with a `fn f(...)` in the module. `call_indirect`, `closure_call` and `method_call` are left
 * alone (there is no body to splice), and a call whose operand text is not `name(args)` is not a
 * direct call at all and is skipped without a report.
 *
 * ## The checks, in the order they run
 *
 * | Reason | Code | Refused when |
 * |---|---|---|
 * | `no-body` | `SIR-INLINE-NO-BODY` | the module defines no function of the callee's name, or the function has no blocks |
 * | `recursive` | `SIR-INLINE-RECURSIVE` | the callee reaches itself, or reaches the caller, through `call` edges |
 * | `arity` | `SIR-INLINE-ARITY` | the call passes a different number of arguments than the callee declares parameters |
 * | `too-large` | `SIR-INLINE-TOO-LARGE` | the callee has more instructions than `sizeThreshold` and is not named in `alwaysInline` |
 * | `no-return` | `SIR-INLINE-NO-RETURN` | the callee holds no `return`, so the continuation after the call would be unreachable |
 * | `no-result` | `SIR-INLINE-NO-RESULT` | the call writes a destination and one of the callee's `return`s carries no value |
 * | `unterminated` | `SIR-INLINE-UNTERMINATED` | the call is the last instruction of its block (an input that does not verify) |
 * | `budget` | `SIR-INLINE-BUDGET` | the budget cannot pay for the callee, or it is already spent |
 *
 * The first reason that applies is the one reported, so a callee that is both recursive and too
 * large is refused as recursive. The order is fixed and documented: it is part of the report.
 *
 * **The budget is sticky.** `budget` is the total number of instructions the pass may splice into
 * callers over the whole module. Once one candidate cannot be paid for, the budget is closed and
 * every later candidate is refused with `budget` too, even a smaller one that would still fit:
 * "the budget stops further inlining". A run with `budget: 0` therefore inlines nothing and
 * refuses every candidate.
 *
 * **`alwaysInline` is the `@inline` attribute.** The textual SIR form has no attribute syntax, so
 * the names the source marked `@inline` come in as `InlineOptions.alwaysInline`; such a callee is
 * inlined whatever its size (the recursion, arity, return and budget checks still apply).
 *
 * ## What one inline does
 *
 * The call sits in the middle of a block `B`. The pass splits `B` at the call:
 *
 *     B:        instructions before the call, then `jump <callee entry>`
 *     inl<N>.*: the callee's blocks, renamed, spliced in callee order
 *     inl<N>.cont: the instructions after the call (the old terminator of B included)
 *
 * - **Registers are renamed to fresh ones.** A numeric temporary `%5` of the callee becomes the
 *   next free numeric temporary of the caller (`%<max+1>`, `%<max+2>`, ... in callee order), so
 *   the verifier keeps checking it; a named register `%x` becomes `%_inl<N>_x`. A **parameter**
 *   register is replaced by the caller's argument register - no instruction is emitted for the
 *   binding, because a parameter is a name for the value the caller passed.
 * - **Labels are renamed.** The callee's block `body` becomes `inl<N>.body`; the continuation is
 *   `inl<N>.cont`; the merge block (below) is `inl<N>.merge`. Every name is chosen as the first
 *   free one, read off the caller's own registers and labels.
 * - **`return %v` becomes the continuation.** With one `return`, its block ends
 *   `copy %d = %v'` then `jump inl<N>.cont`. With several `return`s, each block ends
 *   `jump inl<N>.merge` and the merge block carries
 *   `phi %d = [inl<N>.b1: %v1, inl<N>.b2: %v2]` then `jump inl<N>.cont` - a phi is what keeps the
 *   destination `%d` defined once (SIR-E009) on every path. A `return` with no value becomes a
 *   plain `jump inl<N>.cont` when the call writes no destination.
 * - **The other terminators stay.** A `throw`, `panic`, `handoff`, `jump`, `branch`, `switch_*`
 *   or `catch_tag` of the callee keeps its meaning with its labels renamed; the path simply never
 *   reaches the continuation.
 * - **The `phi`s that named `B` now name `inl<N>.cont`.** The block `B` no longer ends the old
 *   way - every edge out of it now goes to the callee's entry - so an entry `[B: %v]` in a
 *   successor's `phi` would name a predecessor that is no longer one (SIR-E013). Every `phi` of
 *   the function is rewritten, `B` -> `inl<N>.cont`; a `jump` or `branch` that *targets* `B` is
 *   left alone, because jumping to `B` still runs the block, the inlined body and the rest.
 * - **The call instruction is gone.** Its destination is now defined by the `copy` (or by the
 *   merge `phi`), which is what keeps a verified module verified.
 *
 * An inline consumes `size` of the budget, where `size` is the instruction count of the callee
 * (the same number the size threshold compares against) - the count the pass actually splices.
 *
 * ## Iteration
 *
 * The body spliced in can itself hold a `call` (to a smaller function), so the scan restarts
 * after every inline and runs again until a whole pass over the module finds nothing left to
 * inline. A call is decided once: a refused call keeps its instruction and is never reconsidered,
 * so the report names each refused site exactly once. Every inline costs at least one instruction
 * of budget and a recursive callee is never inlined, so the loop always terminates.
 *
 * ## What the pass assumes and what it promises
 *
 * It assumes the module verifies, and on a verified module the output verifies too: registers
 * are fresh (SIR-E009), the spliced body is dominated by the block it was spliced into
 * (SIR-E010), the callee's labels are renamed (SIR-E012) and the continuation is reachable
 * whenever the callee returns (SIR-E011, which is why a callee without a `return` is refused).
 * A module that does not verify is not repaired here; run `verifyModule` on it instead.
 *
 * ## What the pass does not do
 *
 * - It never removes a function, even when every call to it was inlined.
 * - It does not know about resources. A `return` value the caller discards is dropped from the
 *   inlined body (the `return` becomes a `jump`), and the binding of a parameter is a name, not a
 *   `copy`; the drop pass (PASS-021) owns destructor placement.
 * - It does not inline a callee that is recursive, so a recursive function is never unrolled.
 * - The size is a count of instructions; it is not weighted by the effect of the instructions.
 *
 * Plan: PASS-025 (Inliner), OPT-005 (function inlining), IR-012 (`call`), IR-015 (`return`),
 * IR-020 (`phi`), WP-059.
 */

import type { SirBlock, SirFunction, SirInstr, SirModule } from "../sir/text.js";

/* --------------------------------------------------------------- options */

/** The default size threshold, in instructions: a callee of this size or smaller is inlineable. */
export const DEFAULT_INLINE_THRESHOLD = 12;

/** The default budget, in instructions spliced over the whole module. */
export const DEFAULT_INLINE_BUDGET = 64;

/** What the pass needs to know about the program that the SIR text cannot say. */
export interface InlineOptions {
  /** The largest callee, in instructions, that is inlined without being named in `alwaysInline`.
   *  Default: `DEFAULT_INLINE_THRESHOLD` (12). */
  readonly sizeThreshold?: number;
  /** The most instructions the pass may splice into callers over the whole module.
   *  Default: `DEFAULT_INLINE_BUDGET` (64). */
  readonly budget?: number;
  /** The names of the functions the source marked `@inline`: inlined whatever their size.
   *  Default: none. */
  readonly alwaysInline?: readonly string[];
}

/** The options of a run that names no threshold, no budget and no `@inline` function. */
export const DEFAULT_INLINE_OPTIONS: InlineOptions = Object.freeze({
  sizeThreshold: DEFAULT_INLINE_THRESHOLD,
  budget: DEFAULT_INLINE_BUDGET,
  alwaysInline: Object.freeze([] as string[]),
});

/** The options a run actually uses: every field filled in. */
interface ResolvedOptions {
  readonly sizeThreshold: number;
  readonly budget: number;
  readonly alwaysInline: ReadonlySet<string>;
}

/** A count option: a finite non-negative integer, or the default when it is missing or not a
 *  finite number. */
function countOption(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

/** Fill in the options of a run. */
function resolveOptions(options: InlineOptions | undefined): ResolvedOptions {
  return {
    sizeThreshold: countOption(options?.sizeThreshold, DEFAULT_INLINE_THRESHOLD),
    budget: countOption(options?.budget, DEFAULT_INLINE_BUDGET),
    alwaysInline: new Set<string>(options?.alwaysInline ?? []),
  };
}

/* ----------------------------------------------------------- diagnostics */

/** Why a call was not inlined. One word, so a report can be grouped by it. */
export type InlineRefusalReason =
  /** The module defines no function of the callee's name, or the function has no blocks. */
  | "no-body"
  /** The callee reaches itself, or the caller, through `call` edges. */
  | "recursive"
  /** The call passes a different number of arguments than the callee declares parameters. */
  | "arity"
  /** The callee has more instructions than the size threshold. */
  | "too-large"
  /** The callee holds no `return`, so the continuation after the call would be unreachable. */
  | "no-return"
  /** The call writes a destination and a `return` of the callee carries no value. */
  | "no-result"
  /** The call is the last instruction of its block. */
  | "unterminated"
  /** The inline budget cannot pay for the callee, or it is already spent. */
  | "budget";

/** The stable code of each refusal reason. SIR-layer codes, not E-codes of the plan's catalogue. */
export type InlineDiagnosticCode =
  | "SIR-INLINE-NO-BODY"
  | "SIR-INLINE-RECURSIVE"
  | "SIR-INLINE-ARITY"
  | "SIR-INLINE-TOO-LARGE"
  | "SIR-INLINE-NO-RETURN"
  | "SIR-INLINE-NO-RESULT"
  | "SIR-INLINE-UNTERMINATED"
  | "SIR-INLINE-BUDGET";

/** The code of each reason. */
export const INLINE_REASON_CODES: Readonly<Record<InlineRefusalReason, InlineDiagnosticCode>> = Object.freeze({
  "no-body": "SIR-INLINE-NO-BODY",
  recursive: "SIR-INLINE-RECURSIVE",
  arity: "SIR-INLINE-ARITY",
  "too-large": "SIR-INLINE-TOO-LARGE",
  "no-return": "SIR-INLINE-NO-RETURN",
  "no-result": "SIR-INLINE-NO-RESULT",
  unterminated: "SIR-INLINE-UNTERMINATED",
  budget: "SIR-INLINE-BUDGET",
});

/** The one-line title of each code. */
export const INLINE_DIAGNOSTIC_TITLES: Readonly<Record<InlineDiagnosticCode, string>> = Object.freeze({
  "SIR-INLINE-NO-BODY": "callee has no body in the module",
  "SIR-INLINE-RECURSIVE": "recursive callee",
  "SIR-INLINE-ARITY": "call arguments do not match the parameters",
  "SIR-INLINE-TOO-LARGE": "callee over the inline size threshold",
  "SIR-INLINE-NO-RETURN": "callee never returns",
  "SIR-INLINE-NO-RESULT": "callee returns no value",
  "SIR-INLINE-UNTERMINATED": "call is the last instruction of its block",
  "SIR-INLINE-BUDGET": "inline budget exhausted",
});

/** One refusal: a call the pass left as it was, with a stable code, a cause, a fix and a place. */
export interface InlineRefusal {
  /** The stable code: `SIR-INLINE-RECURSIVE`, `SIR-INLINE-TOO-LARGE`, `SIR-INLINE-BUDGET`, ... */
  readonly code: InlineDiagnosticCode;
  /** The one-word reason. */
  readonly reason: InlineRefusalReason;
  /** The one-line title of the code. */
  readonly title: string;
  /** What was found, in this module. */
  readonly cause: string;
  /** What to do about it. */
  readonly fix: string;
  /** The caller's name, or `null` for an anonymous fragment. */
  readonly fn: string | null;
  /** The label of the block the call sits in, in the module as the pass walked it. */
  readonly block: string;
  /** The 0-based index of the call in that block, in the module as the pass walked it. */
  readonly index: number;
  /** The callee's name, without its `%`. */
  readonly callee: string;
}

/* --------------------------------------------------------------- reports */

/** One call the pass inlined. */
export interface InlineSite {
  /** The caller's name, or `null` for an anonymous fragment. */
  readonly fn: string | null;
  /** The label of the block the call sat in, before the block was split. */
  readonly block: string;
  /** The 0-based index of the call in that block. */
  readonly index: number;
  /** The callee's name, without its `%`. */
  readonly callee: string;
  /** The instruction count of the callee: what the inline cost the budget. */
  readonly size: number;
}

/** What one call of `inlineModule` did. */
export interface InlineResult {
  /** The rewritten module; the input is left untouched. */
  readonly module: SirModule;
  /** How many calls were inlined. */
  readonly inlined: number;
  /** How many calls were refused. */
  readonly refused: number;
  /** How many instructions were spliced, over the whole module: the budget spent. */
  readonly instructionsAdded: number;
  /** The budget the run was given. */
  readonly budget: number;
  /** The budget left when the run ended. */
  readonly budgetRemaining: number;
  /** The inlined sites, in the order the pass inlined them. */
  readonly sites: readonly InlineSite[];
  /** The refusals, in the order the pass met them. */
  readonly refusals: readonly InlineRefusal[];
}

/** The refusal report: one line per refused call, `code: place: cause (fix: fix)`.
 *
 * Empty string when nothing was refused - a run that inlined every call it met reports nothing.
 * The text is a pure function of the result, so two runs on the same module print the same. */
export function refusalReport(result: InlineResult): string {
  if (result.refusals.length === 0) return "";
  return result.refusals
    .map(
      (r) =>
        `${r.code}: ${r.fn ?? "<anonymous>"} ${r.block}[${r.index}]: ${r.cause} (fix: ${r.fix})`,
    )
    .join("\n") + "\n";
}

/* ----------------------------------------------------------- the tokens */

/** A register token: `%0`, `%a`, `%_inl0_x`. */
const REGISTER_TOKEN_RE = /%[A-Za-z0-9_]+/g;

/** A numeric temporary: `%0`, `%12` - the SSA value the verifier tracks. */
const NUMERIC_REGISTER_RE = /^%[0-9]+$/;

/** The opcodes whose first token before `(` is a **name**, not a register: a function called,
 *  spawned or deferred. A `call_indirect` and a `closure_call` name a closure register there and
 *  are renamed like any other operand. */
const CALLEE_IS_A_NAME: ReadonlySet<string> = new Set<string>(["call", "spawn", "defer_push"]);

/** Split operand text into the words `parseInstr` would read: on whitespace, never empty. */
function splitOperands(text: string): string[] {
  const trimmed = text.trim();
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/);
}

/** The register tokens of a piece of text, in order. */
function registerTokens(text: string): string[] {
  return text.match(REGISTER_TOKEN_RE) ?? [];
}

/** The number of instructions of a function: the pass's size and cost measure. */
export function inlineSize(fn: SirFunction): number {
  let count = 0;
  for (const block of fn.blocks) count += block.instructions.length;
  return count;
}

/* ------------------------------------------------------- the call shape */

/** A direct call read off a `call` instruction: the callee's name and the argument registers. */
interface DirectCall {
  /** The callee's name, without its `%`. */
  readonly name: string;
  /** The argument registers, in order. */
  readonly args: readonly string[];
}

/** The operand text of a `call` as `%f(%a, %b)`: the callee, then the arguments. */
const CALL_TEXT_RE = /^(%[A-Za-z0-9_]+|[A-Za-z_][A-Za-z0-9_.]*)\s*\((.*)\)$/;

/** Read a `call` instruction as a direct call, or `null` when its operand text is not one. */
function parseDirectCall(instr: SirInstr): DirectCall | null {
  if (instr.opcode !== "call") return null;
  const m = CALL_TEXT_RE.exec(instr.operands.join(" "));
  if (m === null || m[1] === undefined || m[2] === undefined) return null;
  const raw = m[1];
  const name = raw.startsWith("%") ? raw.slice(1) : raw;
  if (name.length === 0) return null;
  const args = m[2]
    .split(",")
    .map((arg) => arg.trim())
    .filter((arg) => arg.length > 0);
  return { name, args };
}

/* ------------------------------------------------------- the call graph */

/** The `call` edges of a module: function name -> the names of the functions it calls. */
function callGraph(functions: readonly SirFunction[]): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const fn of functions) {
    if (fn.name === null) continue;
    const edges = new Set<string>();
    for (const block of fn.blocks) {
      for (const instr of block.instructions) {
        if (instr.opcode !== "call") continue;
        const call = parseDirectCall(instr);
        if (call !== null) edges.add(call.name);
      }
    }
    graph.set(fn.name, edges);
  }
  return graph;
}

/** True when `from` reaches `target` through one or more `call` edges. */
function reaches(graph: ReadonlyMap<string, ReadonlySet<string>>, from: string, target: string): boolean {
  const seen = new Set<string>();
  const work: string[] = [...(graph.get(from) ?? [])];
  while (work.length > 0) {
    const next = work.pop();
    if (next === undefined) break;
    if (next === target) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    for (const edge of graph.get(next) ?? []) work.push(edge);
  }
  return false;
}

/** The first function of a module with a given name, or `undefined` when there is none. */
function findFunction(functions: readonly SirFunction[], name: string): SirFunction | undefined {
  return functions.find((fn) => fn.name === name);
}

/** Every `return` instruction of a function, in block and instruction order. */
function returnsOf(fn: SirFunction): SirInstr[] {
  const out: SirInstr[] = [];
  for (const block of fn.blocks) {
    for (const instr of block.instructions) if (instr.opcode === "return") out.push(instr);
  }
  return out;
}

/* ---------------------------------------------------------- the decision */

/** What the pass decided about one call: inline it, or refuse it with a reason. */
type Decision =
  | { readonly kind: "inline"; readonly callee: SirFunction; readonly size: number; readonly args: readonly string[] }
  | { readonly kind: "refuse"; readonly refusal: InlineRefusal };

/** Where a call sits, for a refusal. */
interface CallPlace {
  readonly fn: string | null;
  readonly block: string;
  readonly index: number;
  readonly callee: string;
}

/** Build one refusal, with the code and the title of its reason. */
function refusal(
  reason: InlineRefusalReason,
  place: CallPlace,
  cause: string,
  fix: string,
): InlineRefusal {
  const code = INLINE_REASON_CODES[reason];
  return {
    code,
    reason,
    title: INLINE_DIAGNOSTIC_TITLES[code],
    cause,
    fix,
    fn: place.fn,
    block: place.block,
    index: place.index,
    callee: place.callee,
  };
}

/** The plural of "instruction", for a cause. */
function instructions(count: number): string {
  return count === 1 ? "1 instruction" : `${count} instructions`;
}

/** Decide one call: inline it when every check passes, refuse it with the first reason that
 *  applies otherwise. The order of the checks is documented in the module comment and is part of
 *  the report. */
function decide(
  functions: readonly SirFunction[],
  caller: SirFunction,
  block: SirBlock,
  instr: SirInstr,
  instrIndex: number,
  call: DirectCall,
  options: ResolvedOptions,
  budgetLeft: number,
  budgetClosed: boolean,
): Decision {
  const place: CallPlace = {
    fn: caller.name,
    block: block.label,
    index: instrIndex,
    callee: call.name,
  };
  const no = (reason: InlineRefusalReason, cause: string, fix: string): Decision => ({
    kind: "refuse",
    refusal: refusal(reason, place, cause, fix),
  });

  const callee = findFunction(functions, call.name);
  if (callee === undefined) {
    return no(
      "no-body",
      `The call names \`%${call.name}\`, and the module defines no function of that name.`,
      "Define the callee in the module or leave the call as it is.",
    );
  }
  if (callee.blocks.length === 0) {
    return no(
      "no-body",
      `The function \`${call.name}\` has no blocks to splice.`,
      "Give the callee a body or leave the call as it is.",
    );
  }

  const graph = callGraph(functions);
  if (reaches(graph, call.name, call.name)) {
    return no(
      "recursive",
      `The callee \`${call.name}\` reaches itself through \`call\` edges.`,
      "Leave the recursive call as it is.",
    );
  }
  if (caller.name !== null && reaches(graph, call.name, caller.name)) {
    return no(
      "recursive",
      `The callee \`${call.name}\` reaches the caller \`${caller.name}\` through \`call\` edges.`,
      "Leave the mutually recursive call as it is.",
    );
  }

  if (call.args.length !== callee.params.length) {
    return no(
      "arity",
      `The call passes ${call.args.length === 1 ? "1 argument" : `${call.args.length} arguments`} and the callee \`${call.name}\` declares ${callee.params.length === 1 ? "1 parameter" : `${callee.params.length} parameters`}.`,
      "Pass one argument per parameter.",
    );
  }

  const size = inlineSize(callee);
  if (size > options.sizeThreshold && !options.alwaysInline.has(call.name)) {
    return no(
      "too-large",
      `The callee \`${call.name}\` has ${instructions(size)}, over the size threshold of ${options.sizeThreshold}.`,
      "Raise the size threshold, or name the callee in `alwaysInline`.",
    );
  }

  const returns = returnsOf(callee);
  if (returns.length === 0) {
    return no(
      "no-return",
      `The callee \`${call.name}\` holds no \`return\`, so the continuation after the call is unreachable.`,
      "Leave the call as it is, or give the callee a `return`.",
    );
  }
  if (instr.result !== null && returns.some((ret) => ret.operands.length === 0)) {
    return no(
      "no-result",
      `The call writes \`${instr.result}\` and a \`return\` of the callee \`${call.name}\` carries no value.`,
      "Give the callee a `return` with a value, or drop the destination of the call.",
    );
  }

  if (block.instructions[instrIndex + 1] === undefined) {
    return no(
      "unterminated",
      `The call is the last instruction of block \`${block.label}\`.`,
      "Terminate the block after the call with a terminator instruction.",
    );
  }

  if (budgetClosed) {
    return no(
      "budget",
      `The inline budget of ${instructions(options.budget)} is spent.`,
      "Raise the inline budget, or accept the remaining calls as they are.",
    );
  }
  if (size > budgetLeft) {
    return no(
      "budget",
      `The callee \`${call.name}\` needs ${instructions(size)} and ${instructions(budgetLeft)} of the budget of ${options.budget} remain.`,
      "Raise the inline budget, or accept the remaining calls as they are.",
    );
  }

  return { kind: "inline", callee, size, args: call.args };
}

/* ------------------------------------------------------ the name choice */

/** The first name of `base`, `base_1`, `base_2`, ... that `used` does not hold; it is added to
 *  `used`. This is the pass's whole naming policy: deterministic and collision-free. */
function uniqueName(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let k = 1; ; k += 1) {
    const candidate = `${base}_${k}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

/* ------------------------------------------------------- the rewriting */

/** Replace the register tokens of a piece of operand text through `regMap`.
 *
 * `skipCalleeName` leaves the token before the first `(` alone: it is the name of the function a
 * nested `call` names, not a value of the callee being inlined. */
function rewriteRegisters(text: string, regMap: ReadonlyMap<string, string>, skipCalleeName: boolean): string {
  let head = "";
  let tail = text;
  if (skipCalleeName) {
    const open = text.indexOf("(");
    head = open === -1 ? text : text.slice(0, open);
    tail = open === -1 ? "" : text.slice(open);
  }
  return head + tail.replace(REGISTER_TOKEN_RE, (token) => regMap.get(token) ?? token);
}

/** Rewrite the labels of one instruction's operand text, in the positions its opcode puts labels
 *  in, and return the new operand text (the type annotation is returned separately). */
function rewriteLabels(
  instr: SirInstr,
  text: string,
  labelMap: ReadonlyMap<string, string>,
): { readonly text: string; readonly type: string | null } {
  const mapLabel = (label: string): string => labelMap.get(label) ?? label;
  switch (instr.opcode) {
    case "jump":
    case "try_start":
      /* The whole operand text is one label. */
      return { text: mapLabel(text.trim()), type: instr.type };
    case "branch": {
      /* `%c ? bb1`, with `bb2` in the type annotation. */
      const q = text.indexOf("?");
      if (q === -1) return { text, type: instr.type };
      const head = text.slice(0, q + 1);
      const target = mapLabel(text.slice(q + 1).trim());
      const type = instr.type === null ? null : mapLabel(instr.type.trim());
      return { text: `${head} ${target}`, type };
    }
    case "switch_tag":
    case "switch_val":
    case "catch_tag": {
      /* `%v { E1 => bb1, _ => bb2 }`: the label follows the `=>` of each arm. */
      const rewritten = text.replace(/(=>\s*)([A-Za-z_][A-Za-z0-9_.]*)/g, (_all, arrow: string, label: string) =>
        `${arrow}${mapLabel(label)}`,
      );
      return { text: rewritten, type: instr.type };
    }
    case "phi": {
      /* `[bb1: %a, bb2: %b]`: the label is the word before the `:`. */
      const rewritten = text.replace(
        /([A-Za-z_][A-Za-z0-9_.]*)(\s*:\s*%[A-Za-z0-9_]+)/g,
        (_all, label: string, rest: string) => `${mapLabel(label)}${rest}`,
      );
      return { text: rewritten, type: instr.type };
    }
    default:
      return { text, type: instr.type };
  }
}

/** One instruction of the callee with its registers and labels renamed. `return` is not handled
 *  here: the splice turns it into the continuation. */
function renameInstr(
  instr: SirInstr,
  regMap: ReadonlyMap<string, string>,
  labelMap: ReadonlyMap<string, string>,
): SirInstr {
  const result = instr.result === null ? null : (regMap.get(instr.result) ?? instr.result);
  const text = rewriteRegisters(instr.operands.join(" "), regMap, CALLEE_IS_A_NAME.has(instr.opcode));
  const labels = rewriteLabels(instr, text, labelMap);
  return { opcode: instr.opcode, result, operands: splitOperands(labels.text), type: labels.type };
}

/** Rewrite the `phi` entries of a block's instructions that name `from` as a predecessor so they
 *  name `to` instead; every other instruction is returned unchanged (the same object). */
function rewritePhiPredecessor(instrs: readonly SirInstr[], from: string, to: string): readonly SirInstr[] {
  const labelMap = new Map<string, string>([[from, to]]);
  return instrs.map((instr) => {
    if (instr.opcode !== "phi") return instr;
    const labels = rewriteLabels(instr, instr.operands.join(" "), labelMap);
    if (labels.text === instr.operands.join(" ")) return instr;
    return { opcode: instr.opcode, result: instr.result, operands: splitOperands(labels.text), type: instr.type };
  });
}

/* --------------------------------------------------------- the splice */

/** The result of inlining one call: the rewritten caller and the site. */
interface InlineOutcome {
  readonly function: SirFunction;
  readonly site: InlineSite;
}

/** The names the pass invents for one inline: the registers and labels the callee's own become,
 *  the entry label of the spliced body, and the continuation (and merge) label. */
interface InlinePlan {
  readonly regMap: ReadonlyMap<string, string>;
  readonly labelMap: ReadonlyMap<string, string>;
  readonly entryLabel: string;
  readonly contLabel: string;
  readonly mergeLabel: string | null;
  readonly needsMerge: boolean;
}

/** Plan the fresh names of one inline, deterministically: the callee's registers in block and
 *  instruction order, then its labels, then the continuation and the merge block. */
function planInline(caller: SirFunction, callee: SirFunction, call: SirInstr, args: readonly string[], index: number): InlinePlan {
  const usedRegisters = new Set<string>();
  let maxTemp = -1;
  for (const block of caller.blocks) {
    for (const instr of block.instructions) {
      if (instr.result !== null) usedRegisters.add(instr.result);
      for (const token of registerTokens(instr.operands.join(" "))) usedRegisters.add(token);
    }
  }
  for (const token of usedRegisters) {
    if (!NUMERIC_REGISTER_RE.test(token)) continue;
    const value = Number(token.slice(1));
    if (value > maxTemp) maxTemp = value;
  }
  let nextTemp = maxTemp + 1;

  const regMap = new Map<string, string>();
  for (let i = 0; i < callee.params.length; i += 1) {
    const param = callee.params[i];
    const arg = args[i];
    if (param !== undefined && arg !== undefined) regMap.set(param.name, arg);
  }

  const calleeRegisters: string[] = [];
  for (const block of callee.blocks) {
    for (const instr of block.instructions) {
      if (instr.result !== null && !calleeRegisters.includes(instr.result)) calleeRegisters.push(instr.result);
      for (const token of registerTokens(instr.operands.join(" "))) {
        if (!calleeRegisters.includes(token)) calleeRegisters.push(token);
      }
    }
  }
  for (const register of calleeRegisters) {
    if (regMap.has(register)) continue;
    let fresh: string;
    if (NUMERIC_REGISTER_RE.test(register)) {
      while (usedRegisters.has(`%${nextTemp}`)) nextTemp += 1;
      fresh = `%${nextTemp}`;
      nextTemp += 1;
      usedRegisters.add(fresh);
    } else {
      fresh = uniqueName(`%_inl${index}_${register.slice(1)}`, usedRegisters);
    }
    regMap.set(register, fresh);
  }

  const usedLabels = new Set<string>();
  for (const block of caller.blocks) usedLabels.add(block.label);
  const labelMap = new Map<string, string>();
  for (const block of callee.blocks) {
    if (!labelMap.has(block.label)) labelMap.set(block.label, uniqueName(`inl${index}.${block.label}`, usedLabels));
  }
  const entryLabel = labelMap.get(callee.blocks[0]?.label ?? "") ?? `inl${index}.entry`;
  const contLabel = uniqueName(`inl${index}.cont`, usedLabels);

  const returns = returnsOf(callee);
  const needsMerge = call.result !== null && returns.length > 1;
  const mergeLabel = needsMerge ? uniqueName(`inl${index}.merge`, usedLabels) : null;

  return { regMap, labelMap, entryLabel, contLabel, mergeLabel, needsMerge };
}

/** Inline one call into its caller: split the caller's block at the call, rename and splice the
 *  callee's blocks, and route every `return` to the continuation. The input is never mutated. */
function inlineAt(
  caller: SirFunction,
  blockIndex: number,
  instrIndex: number,
  callee: SirFunction,
  calleeName: string,
  args: readonly string[],
  index: number,
): InlineOutcome {
  const block = caller.blocks[blockIndex];
  const call = block?.instructions[instrIndex];
  if (block === undefined || call === undefined) {
    throw new RangeError("inlineAt: the call site is not in the caller");
  }

  const plan = planInline(caller, callee, call, args, index);
  const jump = (label: string): SirInstr => ({ opcode: "jump", result: null, operands: [label], type: null });

  /* The callee's blocks, renamed, with every `return` turned into the way out. */
  const spliced: SirBlock[] = [];
  const phiEntries: string[] = [];
  for (const calleeBlock of callee.blocks) {
    const label = plan.labelMap.get(calleeBlock.label) ?? calleeBlock.label;
    const out: SirInstr[] = [];
    for (const instr of calleeBlock.instructions) {
      if (instr.opcode !== "return") {
        out.push(renameInstr(instr, plan.regMap, plan.labelMap));
        continue;
      }
      const value = renameInstr(instr, plan.regMap, plan.labelMap).operands.join(" ");
      if (call.result === null) {
        out.push(jump(plan.contLabel));
        continue;
      }
      if (plan.needsMerge && plan.mergeLabel !== null) {
        phiEntries.push(`${label}: ${value}`);
        out.push(jump(plan.mergeLabel));
        continue;
      }
      out.push({ opcode: "copy", result: call.result, operands: [value], type: call.type });
      out.push(jump(plan.contLabel));
    }
    spliced.push({ label, instructions: out });
  }

  /* The merge block: the one place the destination is defined when the callee returns from more
   * than one block (a phi is what keeps `%d` defined once, SIR-E009). */
  if (plan.needsMerge && plan.mergeLabel !== null && call.result !== null) {
    spliced.push({
      label: plan.mergeLabel,
      instructions: [
        { opcode: "phi", result: call.result, operands: splitOperands(`[${phiEntries.join(", ")}]`), type: call.type },
        jump(plan.contLabel),
      ],
    });
  }

  /* The caller's block, split at the call: the prefix, then a jump into the spliced body. */
  const head: SirBlock = {
    label: block.label,
    instructions: [...block.instructions.slice(0, instrIndex), jump(plan.entryLabel)],
  };
  const cont: SirBlock = { label: plan.contLabel, instructions: block.instructions.slice(instrIndex + 1) };

  const blocks: SirBlock[] = [
    ...caller.blocks.slice(0, blockIndex),
    head,
    ...spliced,
    cont,
    ...caller.blocks.slice(blockIndex + 1),
  ];

  /* Every edge out of the split block now leaves the continuation, so a `phi` entry that named
   * the old block names the continuation instead (SIR-E013). */
  const rewritten = blocks.map((b) => ({
    label: b.label,
    instructions: rewritePhiPredecessor(b.instructions, block.label, plan.contLabel),
  }));

  return {
    function: { name: caller.name, params: caller.params, result: caller.result, blocks: rewritten },
    site: { fn: caller.name, block: block.label, index: instrIndex, callee: calleeName, size: inlineSize(callee) },
  };
}

/* --------------------------------------------------------- the pass */

/** Run the inliner over every function of a module. The input module is never mutated.
 *
 * The scan restarts after every inline, so a call inside a spliced body is inlined too; a call is
 * decided exactly once, so each refused site appears once in `refusals`. See the module comment
 * for the checks, the budget and the rewriting. */
export function inlineModule(module: SirModule, options?: InlineOptions): InlineResult {
  const opts = resolveOptions(options);
  const functions: SirFunction[] = [...module.functions];
  const considered = new Set<SirInstr>();
  const sites: InlineSite[] = [];
  const refusals: InlineRefusal[] = [];
  let budgetLeft = opts.budget;
  let budgetClosed = false;
  let instructionsAdded = 0;
  let inlineIndex = 0;

  /* One pass over the module: inline the first candidate and return true, or record the
   * refusals of every call it meets and return false. */
  const step = (): boolean => {
    for (let fi = 0; fi < functions.length; fi += 1) {
      const caller = functions[fi];
      if (caller === undefined) continue;
      for (let bi = 0; bi < caller.blocks.length; bi += 1) {
        const block = caller.blocks[bi];
        if (block === undefined) continue;
        for (let ii = 0; ii < block.instructions.length; ii += 1) {
          const instr = block.instructions[ii];
          if (instr === undefined || instr.opcode !== "call") continue;
          if (considered.has(instr)) continue;
          considered.add(instr);
          const call = parseDirectCall(instr);
          if (call === null) continue;
          const decision = decide(functions, caller, block, instr, ii, call, opts, budgetLeft, budgetClosed);
          if (decision.kind === "refuse") {
            refusals.push(decision.refusal);
            if (decision.refusal.reason === "budget") budgetClosed = true;
            continue;
          }
          const outcome = inlineAt(caller, bi, ii, decision.callee, call.name, decision.args, inlineIndex);
          functions[fi] = outcome.function;
          sites.push(outcome.site);
          instructionsAdded += decision.size;
          budgetLeft -= decision.size;
          inlineIndex += 1;
          return true;
        }
      }
    }
    return false;
  };

  while (step()) {
    /* Each round inlines exactly one call; the scan restarts because the blocks moved. */
  }

  return {
    module: { functions },
    inlined: sites.length,
    refused: refusals.length,
    instructionsAdded,
    budget: opts.budget,
    budgetRemaining: Math.max(0, budgetLeft),
    sites,
    refusals,
  };
}
