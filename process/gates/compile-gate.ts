/** Setu Forge — the compile gate (WP-118, "Gate runner: compile gate").
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — the compile gate is the first of
 * the four gates: "A gate is a check that must pass before the next step starts."
 *
 * The gate runs the compiler's own pipeline over one source text, in the order the passes run:
 *
 *     lex -> parse -> cst-to-ast (lower) -> resolveNames
 *         -> checkDeclarations + checkExpressions -> checkEffects -> lowerAst (HIR)
 *
 * and passes only when no pass reported a diagnostic of severity `"error"`. A warning or an info
 * diagnostic never fails the compile gate: the compiler still produces a module for a program
 * whose only diagnostics are warnings, and the gate passes exactly when the pipeline is clean of
 * errors.
 *
 * The evidence is the diagnostic codes: the distinct error codes, in the order the pipeline
 * reported them, so a failed gate says `["E4001"]` and a reader can look the code up in
 * `docs/diagnostics/`. The gate adds no diagnostic of its own and no new diagnostic code.
 *
 * The gate is built over a source text, so it is a pure function of that text: running it twice
 * gives the same answer, and it touches no file and no process.
 *
 *     const gate = createCompileGate(source);          // { name: "compile", run }
 *     const report = runGates([gate]);
 */

import { checkEffects } from "../../src/effects/check.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import type { Diagnostic } from "../../src/frontend/token.js";
import { lowerAst } from "../../src/hir/lower.js";
import { checkExpressions } from "../../src/typecheck/check.js";
import { checkDeclarations } from "../../src/typecheck/decls.js";
import { compareTypeCheckDiagnostics } from "../../src/typecheck/diagnostics.js";
import type { Gate, GateOutcome } from "./runner.js";

/** The name of the compile gate in a report. */
export const COMPILE_GATE_NAME = "compile";

/** The answer of the compile gate: the pass/fail and evidence of a `GateOutcome`, plus the
 *  diagnostics the pipeline produced, so a caller can print them or count them. */
export interface CompileGateResult extends GateOutcome {
  /** Every diagnostic of the pipeline, in pass order: lex, parse, cst-to-ast, name resolution,
   *  type check, effects, HIR. */
  readonly diagnostics: readonly Diagnostic[];
  /** The error diagnostics alone: the ones that decide the gate. */
  readonly errors: readonly Diagnostic[];
}

/** The distinct codes of the given diagnostics, in the order they first appear. */
function codesOf(diagnostics: readonly Diagnostic[]): readonly string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const diagnostic of diagnostics) {
    if (seen.has(diagnostic.code)) continue;
    seen.add(diagnostic.code);
    codes.push(diagnostic.code);
  }
  return codes;
}

/** Run the compile gate over one source text: the whole pipeline, pass or fail, and the evidence.
 *
 *  The passes run unconditionally, one over the output of the last, so the evidence is the whole
 *  cascade of errors rather than the first pass that stumbled — a source with a syntax error and
 *  a type error reports both codes. Each pass already recovers from the one before it, which is
 *  what the compiler's own front end relies on. */
export function compileGateResult(source: string): CompileGateResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lowerCstToAst(parsed.tree);

  const resolution = resolveNames(lowered.ast);
  const declarations = checkDeclarations(resolution.ast, resolution);
  const expressions = checkExpressions(resolution.ast, resolution);
  const typeCheck = [...declarations.diagnostics, ...expressions.diagnostics].sort(
    compareTypeCheckDiagnostics,
  );
  const effects = checkEffects(resolution.ast, { resolution });
  const hir = lowerAst(resolution.ast, { types: expressions.types, resolution });

  const diagnostics: readonly Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...resolution.diagnostics,
    ...typeCheck,
    ...effects.diagnostics,
    ...hir.diagnostics,
  ];
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");

  return {
    ok: errors.length === 0,
    evidence: codesOf(errors),
    diagnostics,
    errors,
  };
}

/** Build the compile gate over one source text: a gate named `"compile"` whose run answers
 *  `compileGateResult(source)`. */
export function createCompileGate(source: string): Gate {
  return {
    name: COMPILE_GATE_NAME,
    run: (): CompileGateResult => compileGateResult(source),
  };
}
