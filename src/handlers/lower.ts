/** Setu compiler — effect handler lowering (WP-071, PASS-023).
 *
 * PASS-023: "Resolves each effect operation to the innermost installed handler." Its checks are
 * "Missing handler" and "handler type mismatch"; its invariants are that the pass "never accepts
 * a program it should reject", that it "is a pure function of its input", and that "diagnostics
 * carry a stable code, a cause and a fix". LANG-095 adds the rule the resolution follows:
 * "Handlers nest; the innermost handler wins for each operation." This module is that pass.
 *
 * ## The model: a small handler IR, because the frontend has no `handle` node
 *
 * GRAM-008 gives the grammar `handle = 'handle' effectName 'with' expr block`, and LANG-095 gives
 * the example `handle net with FakeNet() { fetch(url) }` — but `src/frontend/parser.ts` builds no
 * node for it (grep the file for `handle`: nothing) and `src/frontend/ast.ts` has no `handle`
 * kind. So the pass cannot take an AST: a handler cannot be read from source yet. The effect
 * checker has the same gap and solves it the same way (`EffectCheckOptions.handlers`, see
 * `src/effects/check.ts`).
 *
 * This pass therefore defines the smallest IR that states what the lowering must decide — the
 * **handler IR** — and lowers it to a **lowered IR**:
 *
 *   - a term is `unit`, `const`, `var`, `call` (a pure call), `perform` (an effect operation:
 *     `perform net.fetch(url)`), `resume` (the handler's continuation call), `let`, `seq` or
 *     `handle` (install `HandlerDef` for `effect` around a body);
 *   - a `HandlerDef` names the handler (`FakeNet`), the effect it handles (`net`) and one case
 *     per operation: the operation's parameter names and the body that runs for it. The body may
 *     call `resume(v)`;
 *   - a `HandlerFunction` is an enclosing function: a name, parameter names, its effect set
 *     (`EffectSet`, from `src/effects/effects.ts`) and a body.
 *
 * The lowered IR keeps the same shape for everything the lowering does not change, and adds the
 * three things the lowering does change:
 *
 *   - `lambda` — a continuation: a named anonymous function over one parameter;
 *   - `handlerCall` — a call into a handler value for one operation, with the continuation as
 *     the last argument: `h1.fetch(url, lambda __k1(x) => ...)`;
 *   - the three function kinds of the output program (`function`, `handler`, `handled`).
 *
 * ## What the lowering does
 *
 * 1. **The handler becomes a function.** A `handle` term builds a *handler function* named
 *    `__handler_<effect>_<HandlerName>` whose body is the operation cases: one `case` per
 *    operation of the `HandlerDef`, in the order the definition lists them, with the operation's
 *    parameters followed by the continuation's parameter `k`. The handler's `resume(v)` lowers
 *    to a call of that continuation — `k(v)` — so `resume` is never a term of the lowered IR.
 *    A handler definition that is structurally identical is lowered once and shared.
 * 2. **The handled body becomes a function too.** The body under `handle` becomes a *handled
 *    function* `__handled_<fn>_<n>` that takes one handler parameter per handler in force —
 *    `h1`, `h2`, ... in the order the `handle` terms nest — and the `handle` term lowers to a
 *    call of it that passes the handler functions: `__handled_main_1(__handler_net_FakeNet)`.
 *    That is LANG-095's "Lowered to dependency injection at the call site", written out.
 * 3. **A `perform` becomes a call into the innermost handler with the continuation.** Inside a
 *    handled function, `perform net.fetch(url)` resolves to the innermost frame whose effect is
 *    `net` and lowers to `handlerCall h1.fetch(url, <continuation>)`. The continuation is the
 *    rest of the computation as a lambda: for `let x = perform net.fetch(url); rest` it is
 *    `lambda __k1(x) => <lowered rest>` (the handler passes the resumed value to `x`), and for a
 *    `perform` in tail position it is the identity `lambda __k1(__v1) => __v1`. `seq(a, b)` with
 *    a `perform` head lowers the same way, with the discard binding `_`.
 * 4. **A `perform` with no handler in force stays a `perform`.** The operation leaves the
 *    function, so it stays in the lowered IR for the caller's handler to resolve — that is the
 *    sound direction: the effect stays in the function's set (see 5). If the function does not
 *    declare the effect either, the operation cannot be lowered at all and E5024 is reported.
 * 5. **The handled effect disappears from the effect set of the enclosing function.** For each
 *    function, an effect `E` of its set is removed when the function performs `E` at least once
 *    and *every* `perform` of `E` in its body is discharged — that is, a handler for `E` is in
 *    force at the site and its case list names the operation. An effect that is declared but
 *    never performed stays; an effect with one `perform` outside every `handle` for it stays.
 *    `LoweredProgram.effects` reports the set of each enclosing function after the lowering.
 *
 * ## Checks and failures
 *
 *   - `E5024` — an effect operation is performed with no handler in force for its effect and the
 *     function does not declare the effect: PASS-023's "missing handler";
 *   - `E5025` — a handler is in force for the effect but its case list does not name the
 *     operation: PASS-023's "handler type mismatch";
 *   - `E5026` — `resume` appears where no handler case encloses it (outside a handler body, or
 *     in the body a `handle` covers, where the continuation is not in scope).
 *
 * The three codes are provisional: the plan's diagnostic catalogue
 * (`docs/setu-plan/02-compiler/diagnostics/`) stops at E5020 in the E50xx family and carries no
 * page for either of PASS-023's two checks. They are declared here as records that follow the
 * wording rules of `docs/diagnostics/style-guide.md`, and they need catalogue pages before
 * anything else in the compiler reads them — see summary.md. Nothing here is added to
 * `TABLE_SOURCES` in `tools/check-diagnostic-style.mjs` (that file is not this work package's).
 *
 * ## Ordering, purity and determinism
 *
 * The pass is a pure function of its input: it never mutates the program it is given, holds no
 * state between calls (every run makes a fresh `Lowerer`), and every iteration runs over arrays
 * in index order, so the same input gives the same program, the same effect map, the same
 * diagnostics and the same rendered text, byte for byte. Generated names come from counters in
 * the order the terms are visited, never from a set's iteration order or a hash.
 *
 * Plan: PASS-023 (effect handler lowering), LANG-095 (effect handlers), LANG-086 (effect
 * declarations), GRAM-008 (effects), WP-071.
 */

import { effectSetOf, hasEffect, type EffectSet } from "../effects/effects.js";
import type { Diagnostic, Span } from "../frontend/token.js";

// ---- 1. the input: the handler IR ---------------------------------------------------------------

/** A constant value the IR can carry. */
export type ConstValue = number | string | boolean;

/** A term of the handler IR. */
export type Term =
  | UnitTerm
  | ConstTerm
  | VarTerm
  | PerformTerm
  | CallTerm
  | ResumeTerm
  | LetTerm
  | SeqTerm
  | HandleTerm;

/** `()` — the unit value. */
export interface UnitTerm {
  readonly kind: "unit";
}

/** A constant. */
export interface ConstTerm {
  readonly kind: "const";
  readonly value: ConstValue;
}

/** A variable, or a parameter of the enclosing function or handler case. */
export interface VarTerm {
  readonly kind: "var";
  readonly name: string;
}

/** An effect operation: `perform net.fetch(url)`. `span` is the site a diagnostic points at. */
export interface PerformTerm {
  readonly kind: "perform";
  readonly effect: string;
  readonly operation: string;
  readonly args: readonly Term[];
  readonly span: Span;
}

/** A pure call: `helper(x)`. The pass does not look inside a callee. */
export interface CallTerm {
  readonly kind: "call";
  readonly callee: string;
  readonly args: readonly Term[];
}

/** The handler's continuation call: `resume(v)`. Only meaningful inside a handler case body. */
export interface ResumeTerm {
  readonly kind: "resume";
  readonly value: Term;
  readonly span: Span;
}

/** `let name = value; body`. A `perform` as the value makes `body` the continuation. */
export interface LetTerm {
  readonly kind: "let";
  readonly name: string;
  readonly value: Term;
  readonly body: Term;
}

/** `first; then` — evaluate `first` for its effect, then `then`. */
export interface SeqTerm {
  readonly kind: "seq";
  readonly first: Term;
  readonly then: Term;
}

/** `handle effect with handler { body }` — install a handler for the effect around a body. */
export interface HandleTerm {
  readonly kind: "handle";
  readonly effect: string;
  readonly handler: HandlerDef;
  readonly body: Term;
}

/** One operation case of a handler: the operation, its parameter names and the body that runs
 *  for it. The body may call `resume(v)`. */
export interface HandlerCase {
  readonly operation: string;
  readonly params: readonly string[];
  readonly body: Term;
}

/** A handler definition: the name it is written with (`FakeNet`), the effect it handles and its
 *  operation cases. */
export interface HandlerDef {
  readonly name: string;
  readonly effect: string;
  readonly cases: readonly HandlerCase[];
}

/** An enclosing function: the function the `handle` terms appear in. Its `effects` is the effect
 *  set the effect checker computed for it (`EffectSet` in `src/effects/effects.ts`); the pass
 *  removes from it the effects its `handle` terms discharge. */
export interface HandlerFunction {
  readonly name: string;
  readonly params: readonly string[];
  readonly effects: EffectSet;
  readonly body: Term;
}

/** The program to lower: the enclosing functions, in source order. */
export interface HandlerProgram {
  readonly functions: readonly HandlerFunction[];
}

// ---- 2. the output: the lowered IR --------------------------------------------------------------

/** A term of the lowered IR. */
export type LoweredTerm =
  | LoweredUnit
  | LoweredConst
  | LoweredVar
  | LoweredPerform
  | LoweredCall
  | LoweredLet
  | LoweredSeq
  | LoweredLambda
  | LoweredHandlerCall;

/** `()`. */
export interface LoweredUnit {
  readonly kind: "unit";
}

/** A constant. */
export interface LoweredConst {
  readonly kind: "const";
  readonly value: ConstValue;
}

/** A variable, a parameter or a handler parameter. */
export interface LoweredVar {
  readonly kind: "var";
  readonly name: string;
}

/** An effect operation with no handler in force: it stays an operation and leaves the function. */
export interface LoweredPerform {
  readonly kind: "perform";
  readonly effect: string;
  readonly operation: string;
  readonly args: readonly LoweredTerm[];
}

/** A pure call. */
export interface LoweredCall {
  readonly kind: "call";
  readonly callee: string;
  readonly args: readonly LoweredTerm[];
}

/** `let name = value; body`. */
export interface LoweredLet {
  readonly kind: "let";
  readonly name: string;
  readonly value: LoweredTerm;
  readonly body: LoweredTerm;
}

/** `first; then`. */
export interface LoweredSeq {
  readonly kind: "seq";
  readonly first: LoweredTerm;
  readonly then: LoweredTerm;
}

/** A continuation: a named anonymous function over its parameter names. `name` is the name the
 *  handler call passes it under (`__k1`), `params` the value the handler resumes with. */
export interface LoweredLambda {
  readonly kind: "lambda";
  readonly name: string;
  readonly params: readonly string[];
  readonly body: LoweredTerm;
}

/** A call into a handler value for one operation, with the continuation as the last argument.
 *  `handler` is the handler parameter of the handled function (`h1`), `effect` and `operation`
 *  name the operation that resolved to it. */
export interface LoweredHandlerCall {
  readonly kind: "handlerCall";
  readonly handler: string;
  readonly effect: string;
  readonly operation: string;
  readonly args: readonly LoweredTerm[];
  readonly continuation: LoweredLambda;
}

/** One operation case of a lowered handler function: the operation, the parameter names — the
 *  operation's parameters followed by `continuation` — and the lowered body. */
export interface LoweredCase {
  readonly operation: string;
  readonly params: readonly string[];
  /** The name of the continuation parameter: the handler's `resume` is a call of it. */
  readonly continuation: string;
  readonly body: LoweredTerm;
}

/** An enclosing function, lowered. */
export interface LoweredPlainFunction {
  readonly kind: "function";
  readonly name: string;
  readonly params: readonly string[];
  readonly body: LoweredTerm;
}

/** A handler, lowered to a function of its operation cases. */
export interface LoweredHandlerFunction {
  readonly kind: "handler";
  readonly name: string;
  /** The effect the handler handles. */
  readonly effect: string;
  /** The name the handler was written with, `FakeNet`. */
  readonly handlerName: string;
  readonly cases: readonly LoweredCase[];
}

/** The body a `handle` covers, lowered to a function of the handlers in force. */
export interface LoweredHandledFunction {
  readonly kind: "handled";
  readonly name: string;
  /** One parameter per handler in force, in nesting order: the handlers the call site passes. */
  readonly params: readonly string[];
  /** The handler parameter this `handle` term added — the one its operations resolve to. */
  readonly handlerParam: string;
  /** The effect this `handle` term handles. */
  readonly effect: string;
  readonly body: LoweredTerm;
}

/** A function of the lowered program. */
export type LoweredFunction =
  | LoweredPlainFunction
  | LoweredHandlerFunction
  | LoweredHandledFunction;

/** The lowered program. */
export interface LoweredProgram {
  /** The enclosing functions in source order, then the generated handler and handled functions
   *  in the order the lowering created them. */
  readonly functions: readonly LoweredFunction[];
  /** The effect set of each enclosing function after the lowering, by function name. */
  readonly effects: ReadonlyMap<string, EffectSet>;
  /** The diagnostics, sorted by span, then code, then detail. */
  readonly diagnostics: readonly HandlerDiagnostic[];
}

// ---- 3. diagnostics -----------------------------------------------------------------------------

/** The diagnostic codes this pass reports. Provisional: see the module comment. */
export type HandlerDiagnosticCode = "E5024" | "E5025" | "E5026";

/** The fixed fields of one diagnostic record (`DiagnosticSpec` in `src/diagnostics/record.ts`). */
export interface HandlerDiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The records of the three checks, worded by the rules of `docs/diagnostics/style-guide.md`:
 *  a title of at most 60 characters in sentence case with no period, a cause that names what the
 *  compiler saw, and a fix that is an instruction. */
export const HANDLER_DIAGNOSTIC_RECORDS: Readonly<Record<HandlerDiagnosticCode, HandlerDiagnosticRecord>> =
  Object.freeze({
    E5024: Object.freeze({
      code: "E5024",
      severity: "error" as const,
      title: "Effect operation with no handler",
      cause: "An effect operation is performed with no handler in force and no effect declared.",
      fix: "Install a handler for the effect or declare the effect on the function.",
    }),
    E5025: Object.freeze({
      code: "E5025",
      severity: "error" as const,
      title: "Handler has no case for the operation",
      cause: "A handler in force for the effect does not name the operation performed under it.",
      fix: "Add a case for the operation to the handler.",
    }),
    E5026: Object.freeze({
      code: "E5026",
      severity: "error" as const,
      title: "Resume outside a handler case",
      cause: "A resume appears where no handler case encloses it.",
      fix: "Move the resume into a handler case or remove it.",
    }),
  });

/** The codes this pass can report, in plan order. */
export const HANDLER_CODES: readonly HandlerDiagnosticCode[] = Object.freeze([
  "E5024",
  "E5025",
  "E5026",
] as const);

/** A diagnostic of this pass: the record, the span, and the names the pass saw. */
export interface HandlerDiagnostic extends Diagnostic {
  readonly code: HandlerDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  names the effect, the operation and the handler. */
export function handlerDiagnostic(
  code: HandlerDiagnosticCode,
  span: Span,
  detail: string,
): HandlerDiagnostic {
  const record = HANDLER_DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as HandlerDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the pass reports its diagnostics in: span start, span end, code, detail. */
export function compareHandlerDiagnostics(a: HandlerDiagnostic, b: HandlerDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}

// ---- 4. the lowering ----------------------------------------------------------------------------

/** One handler in force at the current point: the effect it handles, the handler parameter the
 *  handled function receives it under, the handler function that was built for it, and its
 *  operation cases. */
interface Frame {
  readonly effect: string;
  readonly handlerParam: string;
  readonly handlerFunction: string;
  readonly cases: ReadonlyMap<string, HandlerCase>;
}

/** The per-function bookkeeping: the counters that name generated things, and the `perform` sites
 *  the effect-set computation reads. */
interface FunctionContext {
  /** The enclosing function's name: the `__handled_<fn>_<n>` prefix. */
  readonly name: string;
  /** The effect set the function declares, before the lowering. */
  readonly declared: EffectSet;
  /** How many `handle` terms the function body has: `__handled_<fn>_<n>`. */
  handledCounter: number;
  /** How many continuations the function body has: `__k<n>` and `__v<n>`. */
  continuationCounter: number;
  /** How many handler parameters have been allocated in the whole program: `h<n>`. */
  handlerCounter: { value: number };
  /** `effect -> number of perform sites` in this function's body. */
  readonly performed: Map<string, number>;
  /** `effect -> number of perform sites not discharged` by a handler in force. */
  readonly undischarged: Map<string, number>;
}

/** The handler case a term is being lowered in, when it is one: the name of the continuation
 *  parameter `resume` calls. */
interface CaseContext {
  readonly continuation: string;
}

/** The key a handler definition is shared under: the effect, the name and the cases, rendered. */
function handlerSignature(def: HandlerDef): string {
  const cases = def.cases
    .map((c) => `${c.operation}(${c.params.join(",")}) => ${renderTerm(c.body)}`)
    .join("; ");
  return `${def.effect}\u0000${def.name}\u0000${cases}`;
}

/** Lower an effect handler program: resolve every `perform` to the innermost handler in force,
 *  turn each handler into a function of its operation cases, and report the effect sets that
 *  remain. A pure function of its input; see the module comment. */
export function lowerHandlers(program: HandlerProgram): LoweredProgram {
  return new Lowerer().run(program);
}

/** The lowering itself: one instance per call, so no state outlives a run. */
class Lowerer {
  /** The generated handler and handled functions, in creation order. */
  private readonly generated: LoweredFunction[] = [];
  private readonly diagnostics: HandlerDiagnostic[] = [];
  /** `handlerSignature -> the name of the handler function that was built for it`. */
  private readonly handlerFunctions = new Map<string, string>();
  /** The handler function names already taken, for the `_2`, `_3` suffixes. */
  private readonly handlerNames = new Set<string>();
  /** The handler parameter counter, shared by the whole program: `h1`, `h2`, ... */
  private readonly handlerCounter = { value: 0 };

  run(program: HandlerProgram): LoweredProgram {
    const functions: LoweredFunction[] = [];
    const effects = new Map<string, EffectSet>();
    for (const fn of program.functions) {
      const ctx = this.functionContext(fn);
      const body = this.lowerTerm(fn.body, [], ctx, null);
      functions.push({ kind: "function", name: fn.name, params: [...fn.params], body });
      effects.set(fn.name, this.effectsAfter(fn, ctx));
    }
    this.diagnostics.sort(compareHandlerDiagnostics);
    return {
      functions: [...functions, ...this.generated],
      effects,
      diagnostics: [...this.diagnostics],
    };
  }

  private functionContext(fn: HandlerFunction): FunctionContext {
    return {
      name: fn.name,
      declared: fn.effects,
      handledCounter: 0,
      continuationCounter: 0,
      handlerCounter: this.handlerCounter,
      performed: new Map<string, number>(),
      undischarged: new Map<string, number>(),
    };
  }

  /** `effects \ {E : every perform of E in the body is discharged}`. An effect the body never
   *  performs stays, and so does one with a single perform outside every handler for it. */
  private effectsAfter(fn: HandlerFunction, ctx: FunctionContext): EffectSet {
    const remaining = fn.effects.names.filter((effect) => {
      if ((ctx.performed.get(effect) ?? 0) === 0) return true;
      return (ctx.undischarged.get(effect) ?? 0) > 0;
    });
    return effectSetOf(remaining);
  }

  // ---- the terms ---------------------------------------------------------------------------

  private lowerTerm(
    term: Term,
    stack: readonly Frame[],
    ctx: FunctionContext,
    caseCtx: CaseContext | null,
  ): LoweredTerm {
    switch (term.kind) {
      case "unit":
        return { kind: "unit" };
      case "const":
        return { kind: "const", value: term.value };
      case "var":
        return { kind: "var", name: term.name };
      case "call":
        return {
          kind: "call",
          callee: term.callee,
          args: term.args.map((arg) => this.lowerTerm(arg, stack, ctx, caseCtx)),
        };
      case "resume": {
        const value = this.lowerTerm(term.value, stack, ctx, caseCtx);
        if (caseCtx === null) {
          // No handler case encloses the resume: the continuation it names is not in scope.
          this.diagnostics.push(
            handlerDiagnostic("E5026", term.span, `resume in ${ctx.name}`),
          );
          return { kind: "call", callee: "resume", args: [value] };
        }
        return { kind: "call", callee: caseCtx.continuation, args: [value] };
      }
      case "seq": {
        if (term.first.kind === "perform" && innermostFrame(stack, term.first.effect) !== undefined) {
          // `perform(...); then` is `let _ = perform(...); then`: the continuation is `then`.
          return this.lowerPerform(term.first, stack, ctx, caseCtx, () => {
            const k = this.nextContinuation(ctx);
            return {
              kind: "lambda",
              name: k.name,
              params: ["_"],
              body: this.lowerTerm(term.then, stack, ctx, caseCtx),
            };
          });
        }
        // No handler in force: the operation leaves the function and the sequence keeps its
        // shape, so the rest of the computation is still lowered.
        return {
          kind: "seq",
          first: this.lowerTerm(term.first, stack, ctx, caseCtx),
          then: this.lowerTerm(term.then, stack, ctx, caseCtx),
        };
      }
      case "let": {
        if (term.value.kind === "perform" && innermostFrame(stack, term.value.effect) !== undefined) {
          // The continuation is the rest of the computation, over the bound name: the handler
          // resumes with the value the binding takes.
          return this.lowerPerform(term.value, stack, ctx, caseCtx, () => {
            const k = this.nextContinuation(ctx);
            return {
              kind: "lambda",
              name: k.name,
              params: [term.name],
              body: this.lowerTerm(term.body, stack, ctx, caseCtx),
            };
          });
        }
        // No handler in force for the effect: the binding stays a binding over a `perform` and
        // the body is lowered on its own — the operation returns to its caller.
        return {
          kind: "let",
          name: term.name,
          value: this.lowerTerm(term.value, stack, ctx, caseCtx),
          body: this.lowerTerm(term.body, stack, ctx, caseCtx),
        };
      }
      case "perform":
        // A perform in tail position: the continuation is the identity — the handler's resume
        // supplies the value the operation returns.
        return this.lowerPerform(term, stack, ctx, caseCtx, () => {
          const k = this.nextContinuation(ctx);
          return {
            kind: "lambda",
            name: k.name,
            params: [k.value],
            body: { kind: "var", name: k.value },
          };
        });
      case "handle":
        return this.lowerHandle(term, stack, ctx);
    }
  }

  /** A `perform`: resolve it to the innermost handler in force for its effect, and build the
   *  call into that handler with the continuation the caller supplies. The continuation is built
   *  only when a handler is in force: with none, the operation stays a `perform` and the caller
   *  keeps the surrounding `let` or `seq` (see `lowerTerm`), so no part of the body is dropped. */
  private lowerPerform(
    term: PerformTerm,
    stack: readonly Frame[],
    ctx: FunctionContext,
    caseCtx: CaseContext | null,
    continuation: () => LoweredLambda,
  ): LoweredTerm {
    const args = term.args.map((arg) => this.lowerTerm(arg, stack, ctx, caseCtx));
    this.count(ctx.performed, term.effect);
    const frame = innermostFrame(stack, term.effect);
    if (frame === undefined) {
      // Nothing handles the effect here: the operation leaves the function as it is.
      this.count(ctx.undischarged, term.effect);
      if (!hasEffect(ctx.declared, term.effect)) {
        this.diagnostics.push(
          handlerDiagnostic(
            "E5024",
            term.span,
            `perform ${term.effect}.${term.operation} in ${ctx.name}`,
          ),
        );
      }
      return { kind: "perform", effect: term.effect, operation: term.operation, args };
    }
    if (!frame.cases.has(term.operation)) {
      // The innermost handler is for the effect but does not name the operation.
      this.count(ctx.undischarged, term.effect);
      this.diagnostics.push(
        handlerDiagnostic(
          "E5025",
          term.span,
          `${term.effect}.${term.operation} in ${frame.handlerFunction}`,
        ),
      );
    }
    return {
      kind: "handlerCall",
      handler: frame.handlerParam,
      effect: term.effect,
      operation: term.operation,
      args,
      continuation: continuation(),
    };
  }

  /** A `handle` term: build the handler function for its definition, build the handled function
   *  for the body it covers, and replace the term with a call that passes the handlers in force. */
  private lowerHandle(term: HandleTerm, stack: readonly Frame[], ctx: FunctionContext): LoweredTerm {
    const handlerFunction = this.handlerFunctionFor(term.handler, ctx);
    ctx.handlerCounter.value += 1;
    const handlerParam = `h${ctx.handlerCounter.value}`;
    const frame: Frame = {
      effect: term.effect,
      handlerParam,
      handlerFunction,
      cases: new Map(term.handler.cases.map((c) => [c.operation, c] as const)),
    };
    const inner: readonly Frame[] = [...stack, frame];
    ctx.handledCounter += 1;
    const handledName = `__handled_${ctx.name}_${ctx.handledCounter}`;
    // The handled body is a function of its own: the handler cases' continuations are not in
    // scope in it, so `resume` there is E5026.
    const body = this.lowerTerm(term.body, inner, ctx, null);
    this.generated.push({
      kind: "handled",
      name: handledName,
      params: inner.map((f) => f.handlerParam),
      handlerParam,
      effect: term.effect,
      body,
    });
    // The call site passes the handlers in force: the outer frames' handler parameters — the
    // handled function the call sits in has them — and this handler's own handler function.
    const args: LoweredTerm[] = stack.map((f) => ({ kind: "var", name: f.handlerParam }));
    args.push({ kind: "var", name: handlerFunction });
    return { kind: "call", callee: handledName, args };
  }

  /** The handler function for a definition: one function per distinct definition, named
   *  `__handler_<effect>_<HandlerName>`, with a `_2`, `_3` suffix when two different definitions
   *  share a name. */
  private handlerFunctionFor(def: HandlerDef, ctx: FunctionContext): string {
    const signature = handlerSignature(def);
    const existing = this.handlerFunctions.get(signature);
    if (existing !== undefined) return existing;
    const base = `__handler_${def.effect}_${def.name}`;
    let name = base;
    let suffix = 1;
    while (this.handlerNames.has(name)) {
      suffix += 1;
      name = `${base}_${suffix}`;
    }
    this.handlerNames.add(name);
    this.handlerFunctions.set(signature, name);
    this.generated.push({
      kind: "handler",
      name,
      effect: def.effect,
      handlerName: def.name,
      cases: def.cases.map((c) => this.lowerCase(c, ctx)),
    });
    return name;
  }

  /** One operation case: the operation's parameters followed by the continuation parameter, and
   *  the body with `resume` bound to that parameter. */
  private lowerCase(handlerCase: HandlerCase, ctx: FunctionContext): LoweredCase {
    const continuation = uniqueName("k", handlerCase.params);
    const body = this.lowerTerm(
      handlerCase.body,
      // A handler function is a function of its own: no handler of the enclosing function is in
      // force in it.
      [],
      ctx,
      { continuation },
    );
    return {
      operation: handlerCase.operation,
      params: [...handlerCase.params, continuation],
      continuation,
      body,
    };
  }

  /** Allocate the next continuation: `__k<n>` and the fresh parameter `__v<n>` a tail perform's
   *  identity continuation takes. */
  private nextContinuation(ctx: FunctionContext): { readonly name: string; readonly value: string } {
    ctx.continuationCounter += 1;
    return {
      name: `__k${ctx.continuationCounter}`,
      value: `__v${ctx.continuationCounter}`,
    };
  }

  private count(map: Map<string, number>, effect: string): void {
    map.set(effect, (map.get(effect) ?? 0) + 1);
  }
}

/** The innermost frame that handles `effect`, or `undefined` when none does. LANG-095: "the
 *  innermost handler wins for each operation". */
function innermostFrame(stack: readonly Frame[], effect: string): Frame | undefined {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const frame = stack[index];
    if (frame !== undefined && frame.effect === effect) return frame;
  }
  return undefined;
}

/** `base`, or `base` with the smallest `2`, `3`, ... suffix that is not in `taken`. */
function uniqueName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  let suffix = 1;
  let name = base;
  while (taken.includes(name)) {
    suffix += 1;
    name = `${base}${suffix}`;
  }
  return name;
}

// ---- 5. rendering -------------------------------------------------------------------------------

/** Render a constant: a string is quoted with `"`, a boolean and a number as written. */
export function renderConst(value: ConstValue): string {
  if (typeof value === "string") return JSON.stringify(value);
  return String(value);
}

/** Render a term of the handler IR. Deterministic and total. */
export function renderTerm(term: Term): string {
  switch (term.kind) {
    case "unit":
      return "()";
    case "const":
      return renderConst(term.value);
    case "var":
      return term.name;
    case "call":
      return `${term.callee}(${term.args.map(renderTerm).join(", ")})`;
    case "perform":
      return `perform ${term.effect}.${term.operation}(${term.args.map(renderTerm).join(", ")})`;
    case "resume":
      return `resume(${renderTerm(term.value)})`;
    case "let":
      return `let ${term.name} = ${renderTerm(term.value)}; ${renderTerm(term.body)}`;
    case "seq":
      return `${renderTerm(term.first)}; ${renderTerm(term.then)}`;
    case "handle": {
      const cases = term.handler.cases
        .map((c) => `${c.operation}(${c.params.join(", ")}) => ${renderTerm(c.body)}`)
        .join(" | ");
      return `handle ${term.effect} with ${term.handler.name}[${cases}] { ${renderTerm(term.body)} }`;
    }
  }
}

/** Render a term of the lowered IR. Deterministic and total. */
export function renderLoweredTerm(term: LoweredTerm): string {
  switch (term.kind) {
    case "unit":
      return "()";
    case "const":
      return renderConst(term.value);
    case "var":
      return term.name;
    case "call":
      return `${term.callee}(${term.args.map(renderLoweredTerm).join(", ")})`;
    case "perform":
      return `perform ${term.effect}.${term.operation}(${term.args.map(renderLoweredTerm).join(", ")})`;
    case "let":
      return `let ${term.name} = ${renderLoweredTerm(term.value)}; ${renderLoweredTerm(term.body)}`;
    case "seq":
      return `${renderLoweredTerm(term.first)}; ${renderLoweredTerm(term.then)}`;
    case "lambda":
      return `lambda ${term.name}(${term.params.join(", ")}) => ${renderLoweredTerm(term.body)}`;
    case "handlerCall": {
      const args = [...term.args.map(renderLoweredTerm), renderLoweredTerm(term.continuation)];
      return `${term.handler}.${term.operation}(${args.join(", ")})`;
    }
  }
}

/** Render one function of the lowered program. */
export function renderLoweredFunction(fn: LoweredFunction): string {
  switch (fn.kind) {
    case "function":
      return `fn ${fn.name}(${fn.params.join(", ")}) = ${renderLoweredTerm(fn.body)}`;
    case "handler": {
      const cases = fn.cases
        .map((c) => `case ${c.operation}(${c.params.join(", ")}) => ${renderLoweredTerm(c.body)}`)
        .join(" | ");
      return `handler ${fn.name} : ${fn.effect} ${fn.handlerName} { ${cases} }`;
    }
    case "handled":
      return `handled ${fn.name}(${fn.params.join(", ")}) [${fn.handlerParam}: ${fn.effect}] = ${renderLoweredTerm(fn.body)}`;
  }
}

/** Render the whole lowered program: one line per function, one per enclosing function's effect
 *  set, one per diagnostic. */
export function renderLoweredProgram(program: LoweredProgram): string {
  const lines: string[] = [];
  for (const fn of program.functions) lines.push(renderLoweredFunction(fn));
  for (const [name, effects] of program.effects) {
    lines.push(`effects ${name} = [${effects.names.join(", ")}]`);
  }
  for (const diagnostic of program.diagnostics) {
    lines.push(`${diagnostic.code} ${diagnostic.title}: ${diagnostic.detail}`);
  }
  return lines.join("\n");
}

// ---- 6. builders --------------------------------------------------------------------------------
//
// The IR is plain data, so a caller can write a term by hand. The builders are the short spelling
// the tests and the fixture decoder use.

/** The unit term. */
export const UNIT: UnitTerm = Object.freeze({ kind: "unit" });

/** A constant term. */
export function constTerm(value: ConstValue): ConstTerm {
  return { kind: "const", value };
}

/** A variable term. */
export function varTerm(name: string): VarTerm {
  return { kind: "var", name };
}

/** A `perform` term. `span` defaults to the empty span. */
export function performTerm(
  effect: string,
  operation: string,
  args: readonly Term[] = [],
  span: Span = { start: 0, end: 0 },
): PerformTerm {
  return { kind: "perform", effect, operation, args, span };
}

/** A pure call term. */
export function callTerm(callee: string, args: readonly Term[] = []): CallTerm {
  return { kind: "call", callee, args };
}

/** A `resume` term. `span` defaults to the empty span. */
export function resumeTerm(value: Term = UNIT, span: Span = { start: 0, end: 0 }): ResumeTerm {
  return { kind: "resume", value, span };
}

/** A `let` term. */
export function letTerm(name: string, value: Term, body: Term): LetTerm {
  return { kind: "let", name, value, body };
}

/** A `seq` term. */
export function seqTerm(first: Term, then: Term): SeqTerm {
  return { kind: "seq", first, then };
}

/** A `handle` term. */
export function handleTerm(effect: string, handler: HandlerDef, body: Term): HandleTerm {
  return { kind: "handle", effect, handler, body };
}

/** A handler definition. */
export function handlerDef(
  name: string,
  effect: string,
  cases: readonly HandlerCase[],
): HandlerDef {
  return { name, effect, cases };
}

/** One handler case. */
export function handlerCase(
  operation: string,
  params: readonly string[],
  body: Term,
): HandlerCase {
  return { operation, params, body };
}

/** An enclosing function. */
export function handlerFunction(
  name: string,
  params: readonly string[],
  effects: EffectSet,
  body: Term,
): HandlerFunction {
  return { name, params, effects, body };
}

/** A program of enclosing functions. */
export function handlerProgram(functions: readonly HandlerFunction[]): HandlerProgram {
  return { functions };
}
