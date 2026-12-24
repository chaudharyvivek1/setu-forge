/** Setu compiler — the effect checker (PASS-013, WP-033).
 *
 * PASS-013: "Computes the effect set of every function and verifies declared effects." Its
 * checks are "undeclared effect", "effect in a pure function" and "handler mismatch"; its
 * invariants are that the pass "never accepts a program it should reject", that it "is a pure
 * function of its input" and that "diagnostics carry a stable code, a cause and a fix".
 *
 * What the pass does
 *   1. Collect every function of the file: a top-level `fn`, an impl method and an agent `task`.
 *      A `fn` carries its `effect[...]` clause (GRAM-008); a task has none, so it is pure.
 *   2. Collect, for each function, the *sites* its body performs an effect at: a call to a
 *      prelude effect operation (`print` → `io`, LANG-088), the `async` marker on the
 *      declaration (LANG-089: "async marks a function that may suspend"), and a call to another
 *      function of the file.
 *   3. Take the least fixed point over the call graph: a function's inferred effect set is its
 *      own sites plus, for every function it calls, that callee's *effective* set — the effects
 *      its clause promises (LANG-086: "Effects are part of a function's type") together with the
 *      effects its body was computed to perform. Recursion therefore terminates, a caller must
 *      declare what its callee declares, and a callee that performs an effect it forgot to
 *      declare still reaches its callers (the sound direction).
 *   4. Verify the declared clause against the inferred set and report:
 *
 *        E5001  Undeclared effect used        — an effect the clause does not list (a function
 *                                               with a clause that is missing one of its effects);
 *        E5002  Effect in a pure function     — a function with no clause performs an effect
 *                                               directly (a `print`, or `async`);
 *        E5008  pure function calls an impure function — a function with no clause calls a
 *                                               function whose inferred set is not empty;
 *        E5003  Unknown effect in the handler — a handler names an effect that is not declared;
 *        E5004  Handler for an effect that is not used — a handler for an effect no function in
 *                                               the file uses.
 *
 * Pure versus impure
 *   A function with no `effect[...]` clause is pure (LANG-087: "A pure function has no effects").
 *   Grammar v0.1 has no `pure` keyword — `pure fn` is LANG-087's syntax, not a production of
 *   `grammar/setu.ebnf` — so "no clause" is the only spelling of a pure function today, and
 *   E5002 and E5008 are both reported for such a function. They are split by *how* the effect
 *   arrives: E5002 when the pure function performs the effect itself (it calls `print`, or it is
 *   `async`), E5008 when it calls another function that is impure.
 *
 * What the pass reads, and what it does not
 *   It reads the AST (`src/frontend/ast.ts`) and, when the caller has run it, the name resolution
 *   (`src/frontend/name-resolution.ts`, PASS-006), which is what tells a call to the prelude
 *   `print` from a call to a local function the user also called `print`. It reads no types: the
 *   effect of a call is a property of the callee's declaration, not of its arguments.
 *
 *   The plan's PASS-013 takes the typed HIR as its input and emits HIR with effect sets. The
 *   typed HIR exists (`src/hir/hir.ts`) but carries no effect sets yet and its lowering drops
 *   the effect clause, so this pass runs on the AST and the resolution instead, and reports the
 *   per-function sets in its result (`functions`). Wiring the sets into the HIR is the follow-up
 *   work; see summary.md.
 *
 *   `handle` is in the grammar (GRAM-008) but has no AST node — the parser does not build one —
 *   so handlers cannot be read from source. They enter through `EffectCheckOptions.handlers`, a
 *   list of `{ effect, span, label }` the caller supplies (for example from a parsed `handle`
 *   block once the frontend has one), and E5003/E5004 are checked against that list. With no
 *   handlers given the two checks report nothing.
 *
 * Ordering and purity
 *   The pass is a pure function of its input: it never mutates the AST or the resolution, holds
 *   no module-level state, and reports the same diagnostics in the same order on every run
 *   (`compareEffectDiagnostics`: span start, span end, code, detail). Functions are reported in
 *   source order.
 *
 * Plan: PASS-013 ("Checks and failures": undeclared effect, effect in a pure function, handler
 * mismatch), GRAM-008 (effects), LANG-086, LANG-087, LANG-088, LANG-089, LANG-095 (handlers),
 * diagnostics E5001, E5002, E5003, E5004, E5008, WP-033.
 */

import { astChildren, type AstNode, type Block, type Call, type FnDecl, type SourceFile } from "../frontend/ast.js";
import { lower } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { bindingAt, resolveNames, type ResolveOptions, type ResolveResult } from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { SymbolId } from "../frontend/symbols.js";
import type { Diagnostic, Span } from "../frontend/token.js";
import {
  compareEffectSites,
  difference,
  EFFECT_OPERATIONS,
  effectSetOf,
  EMPTY_EFFECT_SET,
  formatEffectSet,
  isKnownEffect,
  isPure,
  unionEffects,
  type EffectSet,
  type EffectSite,
  type FunctionEffects,
} from "./effects.js";

/** The diagnostic codes the effect checker can report. */
export type EffectDiagnosticCode = "E5001" | "E5002" | "E5003" | "E5004" | "E5008";

/** The fixed fields of one diagnostic record, in the shape the rest of the compiler uses
 *  (`DiagnosticSpec` in `src/diagnostics/record.ts`). */
export interface EffectDiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass, verbatim from the plan's "Compiler record" blocks
 *  (docs/setu-plan/02-compiler/diagnostics/E5001.md, E5002.md, E5003.md, E5004.md, E5008.md).
 *  A record is never reworded here; the specific names the checker saw go in `detail`. */
export const DIAGNOSTIC_RECORDS: Readonly<Record<EffectDiagnosticCode, EffectDiagnosticRecord>> =
  Object.freeze({
    E5001: Object.freeze({
      code: "E5001",
      severity: "error" as const,
      title: "Undeclared effect used",
      cause: "A function calls an effectful operation it does not declare.",
      fix: "Add the effect to the function's effect list.",
    }),
    E5002: Object.freeze({
      code: "E5002",
      severity: "error" as const,
      title: "Effect in a pure function",
      cause: "A pure function performs an effect.",
      fix: "Remove pure, or move the effectful call out.",
    }),
    E5003: Object.freeze({
      code: "E5003",
      severity: "error" as const,
      title: "Unknown effect in the handler",
      cause: "A handle block names an effect that is not declared.",
      fix: "Declare the effect or fix the name.",
    }),
    E5004: Object.freeze({
      code: "E5004",
      severity: "error" as const,
      title: "Handler for an effect that is not used",
      cause: "A handle block installs a handler no call uses.",
      fix: "Remove the handler.",
    }),
    E5008: Object.freeze({
      code: "E5008",
      severity: "error" as const,
      title: "pure function calls an impure function",
      cause: "A call inside a pure function is not pure.",
      fix: "Remove pure or inline the pure part.",
    }),
  });

/** The codes this pass can report, in the order the plan numbers them. */
export const EFFECT_CODES: readonly EffectDiagnosticCode[] = Object.freeze([
  "E5001",
  "E5002",
  "E5003",
  "E5004",
  "E5008",
] as const);

/** A diagnostic of the effect checker: the record, the span, and the specific cause as text. */
export interface EffectDiagnostic extends Diagnostic {
  readonly code: EffectDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  is carried beside them. */
export function effectDiagnostic(
  code: EffectDiagnosticCode,
  span: Span,
  detail: string,
): EffectDiagnostic {
  const record = DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as EffectDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the checker reports its diagnostics in: by span start, then span end, then code,
 *  then detail, so the list is the same on every run (PASS-013: "the pass is a pure function of
 *  its input"). */
export function compareEffectDiagnostics(a: EffectDiagnostic, b: EffectDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}

/** One `handle` block the caller hands the pass: the effect it handles and where it is written.
 *
 * Grammar v0.1 has `handle effectName with expr block` (GRAM-008) but the parser builds no AST
 * node for it, so a handler cannot be read from source yet. The pass takes the list as input. */
export interface EffectHandler {
  /** The effect the handler installs an implementation for. */
  readonly effect: string;
  /** The span of the `handle` block. */
  readonly span: Span;
  /** The handler's label, for the detail text: the `with` expression, or the block's name. */
  readonly label?: string;
}

/** The options of the pass. Everything is optional: with no options the pass checks one file on
 *  its own and reports no handler diagnostics. */
export interface EffectCheckOptions {
  /** The name resolution of the file (PASS-006). With it a call is matched to the symbol it
   *  resolves to, so a local function named `print` is not mistaken for the prelude operation. */
  readonly resolution?: ResolveResult;
  /** The user-declared effect names (`effectDecl`, GRAM-008). A handler naming one of these is
   *  known; a handler naming anything else is E5003. */
  readonly declaredEffects?: readonly string[];
  /** The `handle` blocks of the file, for E5003 and E5004. */
  readonly handlers?: readonly EffectHandler[];
}

/** The result of the effect check of one file. */
export interface EffectCheckResult {
  /** The AST that was checked, unchanged. */
  readonly ast: SourceFile;
  /** One record per function, in source order. */
  readonly functions: readonly FunctionEffects[];
  /** The diagnostics, sorted by span, then code, then detail. */
  readonly diagnostics: readonly EffectDiagnostic[];
}

/** The whole front end and the effect check, for a source text. */
export interface SourceEffectCheckResult extends EffectCheckResult {
  readonly resolution: ResolveResult;
  /** The diagnostics of the passes before the checker (lexer, parser, lowering, name
   *  resolution), so a caller sees the whole picture in one place. */
  readonly frontendDiagnostics: readonly Diagnostic[];
}

/** How a call reaches an effect. */
type CallRef =
  | { readonly kind: "operation"; readonly effect: string; readonly via: string; readonly span: Span }
  | { readonly kind: "call"; readonly targets: readonly string[]; readonly via: string; readonly span: Span }
  | { readonly kind: "async"; readonly span: Span };

/** One function the pass knows about, while it is working. */
interface Target {
  readonly key: string;
  readonly name: string;
  readonly span: Span;
  readonly declared: EffectSet;
  readonly pure: boolean;
  readonly isAsync: boolean;
  readonly body: Block | null;
  refs: readonly CallRef[];
  inferred: EffectSet;
  sites: readonly EffectSite[];
}

const ASYNC_EFFECT = "async";

/** Check one file: compute the effect set of every function and verify the declared clauses. */
export function checkEffects(ast: SourceFile, options: EffectCheckOptions = {}): EffectCheckResult {
  return new Checker(ast, options).run();
}

/** The whole front end, the name resolution and the effect check, for a source text. The
 *  convenience entry point for a caller that has a file rather than an AST. */
export function checkEffectsSource(
  source: string,
  options: EffectCheckOptions & ResolveOptions = {},
): SourceEffectCheckResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const resolution = options.resolution ?? resolveNames(lowered.ast);
  const result = checkEffects(lowered.ast, {
    resolution,
    ...(options.declaredEffects === undefined ? {} : { declaredEffects: options.declaredEffects }),
    ...(options.handlers === undefined ? {} : { handlers: options.handlers }),
  });
  const frontendDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...resolution.diagnostics,
  ];
  return { ...result, resolution, frontendDiagnostics };
}

/** The checker: one instance per file, no state outlives the run. */
class Checker {
  private readonly ast: SourceFile;
  private readonly options: EffectCheckOptions;
  private readonly resolution: ResolveResult | null;
  private readonly targets: Target[] = [];
  private readonly bySymbol = new Map<SymbolId, string[]>();
  private readonly byName = new Map<string, string[]>();
  private readonly methodsByName = new Map<string, string[]>();

  constructor(ast: SourceFile, options: EffectCheckOptions) {
    this.ast = ast;
    this.options = options;
    this.resolution = options.resolution ?? null;
  }

  run(): EffectCheckResult {
    this.collectTargets();
    // The call edges are resolved only once every function is known: a body may call a function
    // declared after it, or a method of an impl further down the file.
    for (const target of this.targets) {
      target.refs = this.refsOf(target.isAsync, target.body, target.span);
    }
    this.solve();
    const diagnostics = this.check();
    diagnostics.sort(compareEffectDiagnostics);
    return {
      ast: this.ast,
      functions: this.targets.map((target) => this.functionEffects(target)),
      diagnostics,
    };
  }

  // ---- 1. the functions of the file ------------------------------------------------------

  private collectTargets(): void {
    for (const item of this.ast.items) {
      if (item.kind === "fnDecl") this.addFn(item, item.name, "fn", null);
      else if (item.kind === "implDecl") {
        for (const method of item.methods) {
          this.addFn(method, `${item.name}.${method.name}`, "method", method.name);
        }
      } else if (item.kind === "agentDecl") {
        for (const member of item.items) {
          if (member.kind === "fnDecl") this.addFn(member, `${item.name}.${member.name}`, "fn", null);
          else if (member.kind === "taskDecl") {
            this.addTarget({
              name: `${item.name}.${member.name}`,
              span: member.span,
              declared: EMPTY_EFFECT_SET,
              isAsync: false,
              body: member.body,
              methodName: null,
              kind: "task",
            });
          }
        }
      }
    }
  }

  private addFn(decl: FnDecl, name: string, kind: "fn" | "method", methodName: string | null): void {
    this.addTarget({
      name,
      span: decl.span,
      declared: effectSetOf(decl.effects),
      isAsync: decl.async,
      body: decl.body,
      methodName,
      kind,
    });
  }

  private addTarget(spec: {
    readonly name: string;
    readonly span: Span;
    readonly declared: EffectSet;
    readonly isAsync: boolean;
    readonly body: Block | null;
    readonly methodName: string | null;
    readonly kind: "fn" | "method" | "task";
  }): void {
    const key = `${spec.name}@${spec.span.start}`;
    const symbolId = this.symbolIdOf(spec.span);
    const target: Target = {
      key,
      name: spec.name,
      span: spec.span,
      declared: spec.declared,
      pure: isPure(spec.declared),
      isAsync: spec.isAsync,
      body: spec.body,
      refs: [],
      inferred: EMPTY_EFFECT_SET,
      sites: [],
    };
    this.targets.push(target);
    if (symbolId !== null) push(this.bySymbol, symbolId, key);
    if (spec.methodName !== null) {
      push(this.methodsByName, spec.methodName, key);
    } else {
      const simple = spec.name.includes(".") ? (spec.name.split(".").pop() ?? spec.name) : spec.name;
      push(this.byName, simple, key);
      if (simple !== spec.name) push(this.byName, spec.name, key);
    }
  }

  /** The symbol the resolver bound to a declaration, or `null` when it did not resolve. */
  private symbolIdOf(span: Span): SymbolId | null {
    if (this.resolution === null) return null;
    const binding = bindingAt(this.resolution, span);
    return binding === null ? null : binding.symbol;
  }

  // ---- 2. the sites of one function ------------------------------------------------------

  private refsOf(isAsync: boolean, body: Block | null, span: Span): readonly CallRef[] {
    const refs: CallRef[] = [];
    if (isAsync) {
      refs.push({ kind: "async", span });
    }
    if (body === null) return refs;
    for (const call of callsIn(body)) {
      const ref = this.refOfCall(call);
      if (ref !== null) refs.push(ref);
    }
    return refs;
  }

  private refOfCall(call: Call): CallRef | null {
    const callee = call.callee;
    if (callee.kind === "ident") {
      return this.refOfIdentCall(call, callee.name, callee.span);
    }
    if (callee.kind === "member") {
      const targets = this.methodsByName.get(callee.name) ?? [];
      if (targets.length === 0) return null;
      return { kind: "call", targets: [...targets], via: callee.name, span: call.span };
    }
    return null;
  }

  private refOfIdentCall(call: Call, name: string, calleeSpan: Span): CallRef | null {
    const binding = this.resolution === null ? null : bindingAt(this.resolution, calleeSpan);
    if (binding !== null && this.resolution !== null) {
      const symbol = this.resolution.symbols.symbol(binding.symbol);
      if (symbol.kind === "preludeItem") {
        const effect = EFFECT_OPERATIONS.get(symbol.name);
        if (effect === undefined) return null;
        return { kind: "operation", effect, via: symbol.name, span: call.span };
      }
      if (symbol.kind === "fn" || symbol.kind === "method" || symbol.kind === "task") {
        const targets = this.bySymbol.get(binding.symbol);
        if (targets !== undefined && targets.length > 0) {
          return { kind: "call", targets: [...targets], via: symbol.name, span: call.span };
        }
        const named = this.byName.get(name) ?? [];
        if (named.length > 0) return { kind: "call", targets: [...named], via: name, span: call.span };
        return null;
      }
      // A local, a parameter, a field, a const or an import: not a call to a function of this
      // file. An imported function's effects are not visible to this pass (see summary.md).
      return null;
    }
    // No resolution: fall back to the names the file declares.
    const named = this.byName.get(name);
    if (named !== undefined && named.length > 0) {
      return { kind: "call", targets: [...named], via: name, span: call.span };
    }
    const effect = EFFECT_OPERATIONS.get(name);
    if (effect === undefined) return null;
    return { kind: "operation", effect, via: name, span: call.span };
  }

  // ---- 3. the least fixed point ----------------------------------------------------------

  private solve(): void {
    const limit = 10_000;
    for (let round = 0; round < limit; round += 1) {
      let changed = false;
      for (const target of this.targets) {
        const sites = this.sitesOf(target);
        const inferred = unionEffects(...sites.map((site) => effectSetOf([site.effect])));
        if (!sameNames(inferred, target.inferred) || sites.length !== target.sites.length) {
          changed = true;
        }
        target.inferred = inferred;
        target.sites = sites;
      }
      if (!changed) return;
    }
  }

  private sitesOf(target: Target): readonly EffectSite[] {
    const sites: EffectSite[] = [];
    for (const ref of target.refs) {
      if (ref.kind === "async") {
        sites.push({ effect: ASYNC_EFFECT, kind: "async", span: ref.span, via: ASYNC_EFFECT });
      } else if (ref.kind === "operation") {
        sites.push({ effect: ref.effect, kind: "operation", span: ref.span, via: ref.via });
      } else {
        for (const key of ref.targets) {
          const callee = this.targetByKey(key);
          if (callee === null) continue;
          for (const effect of this.effectiveSetOf(callee).names) {
            sites.push({ effect, kind: "call", span: ref.span, via: ref.via });
          }
        }
      }
    }
    sites.sort(compareEffectSites);
    return sites;
  }

  private targetByKey(key: string): Target | null {
    for (const target of this.targets) if (target.key === key) return target;
    return null;
  }

  /** What a call to this function performs: the effects its clause promises, plus the effects
   *  its body was computed to perform. The promise counts because it is part of the callee's
   *  signature (LANG-086: "Effects are part of a function's type") — a caller must declare what
   *  the callee declares — and the computed set counts too, so a callee that performs an effect
   *  it forgot to declare still reaches its callers (the sound direction). */
  private effectiveSetOf(target: Target): EffectSet {
    return unionEffects(target.declared, target.inferred);
  }

  // ---- 4. the checks ---------------------------------------------------------------------

  private check(): EffectDiagnostic[] {
    const diagnostics: EffectDiagnostic[] = [];
    for (const target of this.targets) {
      for (const site of target.sites) {
        if (target.declared.names.includes(site.effect)) continue;
        if (target.pure) {
          if (site.kind === "call") {
            const calleeSet = this.effectiveSetOfCallee(site.via);
            const shown =
              calleeSet === null ? "" : `, which has the effect set ${formatEffectSet(calleeSet)}`;
            diagnostics.push(
              effectDiagnostic(
                "E5008",
                site.span,
                `The pure function \`${target.name}\` calls \`${site.via}\`${shown}.`,
              ),
            );
          } else if (site.kind === "async") {
            diagnostics.push(
              effectDiagnostic(
                "E5002",
                site.span,
                `The pure function \`${target.name}\` is \`async\`.`,
              ),
            );
          } else {
            diagnostics.push(
              effectDiagnostic(
                "E5002",
                site.span,
                `The pure function \`${target.name}\` performs \`${site.effect}\` through \`${site.via}\`.`,
              ),
            );
          }
        } else if (site.kind === "call") {
          diagnostics.push(
            effectDiagnostic(
              "E5001",
              site.span,
              `\`${target.name}\` uses \`${site.effect}\` through a call to \`${site.via}\`, which its effect clause does not declare.`,
            ),
          );
        } else if (site.kind === "async") {
          diagnostics.push(
            effectDiagnostic(
              "E5001",
              site.span,
              `\`${target.name}\` is \`async\`, which its effect clause does not declare.`,
            ),
          );
        } else {
          diagnostics.push(
            effectDiagnostic(
              "E5001",
              site.span,
              `\`${target.name}\` uses \`${site.effect}\` through \`${site.via}\`, which its effect clause does not declare.`,
            ),
          );
        }
      }
    }
    diagnostics.push(...this.checkHandlers());
    return diagnostics;
  }

  /** The effect set of every function the name `via` can stand for: the function itself, or any
   *  method with that name (a member call carries only the method's name). The union, so the
   *  diagnostic never understates what the call performs. */
  private effectiveSetOfCallee(via: string): EffectSet | null {
    const matching = this.targets.filter(
      (target) => target.name === via || target.name.endsWith(`.${via}`),
    );
    if (matching.length === 0) return null;
    return unionEffects(...matching.map((target) => this.effectiveSetOf(target)));
  }

  private checkHandlers(): EffectDiagnostic[] {
    const handlers = this.options.handlers ?? [];
    if (handlers.length === 0) return [];
    const declaredEffects = this.options.declaredEffects ?? [];
    const used = new Set<string>();
    for (const target of this.targets) for (const name of target.inferred.names) used.add(name);
    const diagnostics: EffectDiagnostic[] = [];
    for (const handler of handlers) {
      if (!isKnownEffect(handler.effect, declaredEffects)) {
        diagnostics.push(
          effectDiagnostic(
            "E5003",
            handler.span,
            `A handler names \`${handler.effect}\`, which is not a declared effect.`,
          ),
        );
      } else if (!used.has(handler.effect)) {
        diagnostics.push(
          effectDiagnostic(
            "E5004",
            handler.span,
            `A handler for \`${handler.effect}\` is installed, but no function in this file uses \`${handler.effect}\`.`,
          ),
        );
      }
    }
    return diagnostics;
  }

  // ---- 5. the report ---------------------------------------------------------------------

  private functionEffects(target: Target): FunctionEffects {
    return {
      name: target.name,
      span: target.span,
      pure: target.pure,
      declared: target.declared,
      inferred: target.inferred,
      missing: difference(target.inferred, target.declared),
      sites: target.sites,
    };
  }
}

/** Every call in a body, in source order. A lambda body is part of the enclosing function: its
 *  calls run when the function runs them, so the enclosing function's effect set includes them
 *  (the conservative direction: the pass never accepts a program it should reject). */
function callsIn(body: Block): readonly Call[] {
  const out: Call[] = [];
  walk(body, out);
  out.sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end);
  return out;
}

function walk(node: AstNode, out: Call[]): void {
  if (node.kind === "call") out.push(node);
  for (const child of astChildren(node)) walk(child, out);
}

function push<K>(map: Map<K, string[]>, key: K, value: string): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else if (!list.includes(value)) list.push(value);
}

function sameNames(a: EffectSet, b: EffectSet): boolean {
  return a.names.length === b.names.length && a.names.every((name, i) => b.names[i] === name);
}
