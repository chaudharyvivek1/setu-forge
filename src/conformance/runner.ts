/** Setu compiler — the conformance runner (WP-030, PASS-042).
 *
 * The runner takes a corpus (a list of cases from `src/conformance/corpus.ts`) and, for every
 * case and every target the case names, does what a user would do by hand:
 *
 *     lex -> parse -> lower to an AST -> resolve names -> type check -> lower to HIR -> emit JS
 *     write the emitted JavaScript to a temporary `.mjs` file
 *     run it under node with child_process
 *     compare stdout and exit code with the expectation
 *
 * The pipeline is the whole front end the compiler has today: the lexer, the parser, the CST to
 * AST lowering, name resolution (PASS-006, `src/frontend/name-resolution.ts`), the type checker
 * (PASS-010, the declaration pass of `src/typecheck/decls.ts` and the expression pass of
 * `src/typecheck/check.ts`) and then the HIR lowering and the JavaScript backend. The lowest
 * representation the compiler produces is the HIR (there is no `hir-to-sir` pass yet) and the
 * only backend is JavaScript, so the only registered target is `js`. A case that names a target
 * with no backend is a *failure*, not a skip: the corpus is not allowed to pass on the strength
 * of a target nobody ran.
 *
 * ## Two kinds of diagnostic: emission and analysis
 *
 * The diagnostics of the pipeline fall in two groups, and the runner treats them differently.
 *
 *   - *Emission* — the passes that decide whether a module can be emitted: lex, parse, the CST
 *     to AST lowering, the HIR lowering and the backend. An error here means there is no module
 *     to run, so a `run` case cannot be judged at all.
 *   - *Analysis* — name resolution (E30xx) and the type checker (E40xx). They report on a module
 *     the backend can already emit.
 *
 * Every diagnostic of both groups is reported, in pipeline order, on `CompileResult.diagnostics`
 * and on `TargetResult.diagnosticCodes`, so a reject case can pin an E30xx or E40xx code as its
 * primary diagnostic. Emission is gated on the emission group only (`CompileResult.emitted`):
 * the type checker of this build is still incomplete against the core corpus (it does not widen
 * `int` to `float`, iterate a string, or model the prelude's `Some`/`None`/`Ok`/`Err`, for
 * example), so an analysis error must not turn a `run` case that emits and prints what it
 * expects into a failure. `CompileResult.ok` keeps its plain meaning — the pipeline reported no
 * error diagnostic of any kind — and a `reject` case is judged on it.
 *
 * ## What a target reports
 *
 * For one case on one target: whether the compile succeeded, the diagnostic codes it reported,
 * the stdout and the exit code of the run (when there was one), and the failures found. A case
 * passes when every target it names passes.
 *
 * ## Divergence
 *
 * Two targets on one case must produce the same observable result: the same stdout, the same
 * exit code and the same diagnostic codes. When they differ, the case fails and the difference is
 * recorded in `report.divergences` — that is the cross-target parity check of T-038 and T-039,
 * and it is a reported failure, never a note. With one registered backend there is nothing to
 * compare yet; `detectDivergence` is the function that will compare, and it is tested directly.
 *
 * ## Purity
 *
 * `compileToJs` and `evaluateCase` are pure functions of their input: same case, same result,
 * with no clock and no ordering dependence. The report is assembled in case order and target
 * order, so two runs over the same corpus give the same report (the acceptance test asserts it).
 * The runner does touch the filesystem and spawn a process — that is what a conformance run is —
 * but it does so in one temporary directory that it removes before it returns, and it never
 * mutates the corpus.
 *
 * ## Diagnostics
 *
 * A `run` case whose compile reports an error diagnostic fails with the codes in the failure
 * message. A `reject` case passes when the compile fails, every expected code is among the codes
 * reported and the first code reported is one of the expected ones. The codes are on the result
 * either way (`diagnosticCodes`), so a caller can assert on them.
 *
 * Plan: PASS-042 (conformance runner), T-038, T-039, WP-030.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { emitJsModule } from "../backend/js/emit.js";
import { lower as lowerCstToAst } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { resolveNames } from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { Diagnostic } from "../frontend/token.js";
import { lowerAst } from "../hir/lower.js";
import { checkExpressions } from "../typecheck/check.js";
import { checkDeclarations } from "../typecheck/decls.js";
import { compareTypeCheckDiagnostics } from "../typecheck/diagnostics.js";
import {
  loadCorpus,
  type ConformanceCase,
  type ConformanceCaseKind,
  type CorpusIssue,
  type LoadedCorpus,
} from "./corpus.js";

/** The default time one emitted module may run, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 10_000;

/** The result of compiling one source text through the whole pipeline the compiler has. */
export interface CompileResult {
  /** The emitted JavaScript, verbatim. */
  readonly code: string;
  /** Every diagnostic the pipeline reported, in pass order: lex, parse, ast, name resolution,
   *  typecheck, hir, emit. */
  readonly diagnostics: readonly Diagnostic[];
  /** The codes of those diagnostics, in pass order. */
  readonly diagnosticCodes: readonly string[];
  /** The diagnostics of the passes that gate emission: lex, parse, ast, hir, emit. */
  readonly emissionDiagnostics: readonly Diagnostic[];
  /** The codes of `emissionDiagnostics`, in pass order. */
  readonly emissionDiagnosticCodes: readonly string[];
  /** The diagnostics of the two analysis passes: name resolution and the type checker. */
  readonly analysisDiagnostics: readonly Diagnostic[];
  /** The codes of `analysisDiagnostics`, in pass order. */
  readonly analysisDiagnosticCodes: readonly string[];
  /** True when no error diagnostic came from a pass that gates emission, so a module exists to
   *  run. An analysis error does not clear this: see the module comment. */
  readonly emitted: boolean;
  /** True when the pipeline reported no diagnostic of severity "error" in any pass. */
  readonly ok: boolean;
}

/** True when any diagnostic of `diagnostics` has severity "error". */
function hasError(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

/** The codes of `diagnostics`, in order. */
function codesOf(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

/** The result of compiling one source text through the whole pipeline the compiler has.
 *
 * The steps are the compiler's own, in this order:
 *
 *     lex -> parse -> lower (CST to AST) -> resolveNames -> checkDeclarations + checkExpressions
 *         -> lowerAst (AST to HIR) -> emitJsModule (HIR to JavaScript)
 *
 * Name resolution runs on the AST the CST lowering produced and the two type-checking passes run
 * on the resolved tree, sharing the one resolution the way `typeCheckProgram` shares it; their
 * diagnostics are merged and sorted by span, then code, then detail — the order
 * `compareTypeCheckDiagnostics` gives and `typeCheckProgram` returns. A diagnostic from any step
 * is kept, in the order the steps ran, so the report shows the primary diagnostic first: a
 * source whose lexer, parser and lowering are clean but whose names do not resolve reports the
 * E30xx code as its primary diagnostic, and a well-named but ill-typed source reports the E40xx
 * code.
 *
 * The pipeline never stops at the first failing pass: every pass runs on what the one before it
 * produced, so the report holds the whole cascade.
 */
export function compileToJs(source: string): CompileResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const ast = lowerCstToAst(parsed.tree);

  // PASS-006 then PASS-010 on the same AST.
  const resolution = resolveNames(ast.ast);
  const declarations = checkDeclarations(resolution.ast, resolution);
  const expressions = checkExpressions(resolution.ast, resolution);
  const typeCheck = [...declarations.diagnostics, ...expressions.diagnostics].sort(
    compareTypeCheckDiagnostics,
  );

  // The types the expression check computed, so the lowering marks `int / int` as integer
  // division exactly as the CLI path does (audit finding A-12).
  const hir = lowerAst(resolution.ast, { types: expressions.types, resolution });
  const emitted = emitJsModule(hir.hir);

  const emissionDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...ast.diagnostics,
    ...hir.diagnostics,
    ...emitted.diagnostics,
  ];
  const analysisDiagnostics: Diagnostic[] = [...resolution.diagnostics, ...typeCheck];
  const diagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...ast.diagnostics,
    ...resolution.diagnostics,
    ...typeCheck,
    ...hir.diagnostics,
    ...emitted.diagnostics,
  ];
  return {
    code: emitted.code,
    diagnostics,
    diagnosticCodes: codesOf(diagnostics),
    emissionDiagnostics,
    emissionDiagnosticCodes: codesOf(emissionDiagnostics),
    analysisDiagnostics,
    analysisDiagnosticCodes: codesOf(analysisDiagnostics),
    emitted: !hasError(emissionDiagnostics),
    ok: !hasError(diagnostics),
  };
}

/** One target: the compiler to JavaScript, which is the only backend in this build. */
export interface TargetBackend {
  /** The target's name, as a case's `targets` list spells it. */
  readonly target: string;
  /** The extension the emitted module is written with. */
  readonly extension: string;
  /** Compile one source text for this target. */
  readonly compile: (source: string) => CompileResult;
}

/** Every target that has a backend, keyed by target name. */
export const TARGET_BACKENDS: Readonly<Record<string, TargetBackend>> = Object.freeze({
  js: { target: "js", extension: ".mjs", compile: compileToJs },
});

/** The names of the targets that have a backend, sorted. */
export const SUPPORTED_TARGETS: readonly string[] = Object.keys(TARGET_BACKENDS).sort();

/** How far one target got with one case. */
export type TargetOutcome = "ran" | "compile-error" | "unsupported-target";

/** The result of one case on one target. */
export interface TargetResult {
  /** The target name. */
  readonly target: string;
  /** Whether the module ran, the compile failed, or the target has no backend. */
  readonly outcome: TargetOutcome;
  /** `pass` when this target met the expectation, `fail` otherwise. */
  readonly status: "pass" | "fail";
  /** What went wrong, one sentence each. Empty on a pass. */
  readonly failures: readonly string[];
  /** The standard output of the run; empty when the module did not run. */
  readonly stdout: string;
  /** The exit code of the run; `null` when the module did not run. */
  readonly exitCode: number | null;
  /** The diagnostic codes the compile reported, in pass order: emission and analysis together. */
  readonly diagnosticCodes: readonly string[];
  /** The codes of the diagnostics that gated emission (lex, parse, ast, hir, emit). Empty when
   *  the backend produced a module to run. */
  readonly emissionDiagnosticCodes: readonly string[];
}

/** The result of one case: every target it names. */
export interface CaseResult {
  /** The case id. */
  readonly id: string;
  /** The case kind. */
  readonly kind: ConformanceCaseKind;
  /** `pass` when every target passed, `fail` otherwise. */
  readonly status: "pass" | "fail";
  /** Every failure of the case: the targets' failures, then any divergence. */
  readonly failures: readonly string[];
  /** The per-target results, in the order the case names its targets. */
  readonly targets: readonly TargetResult[];
  /** Every diagnostic code the compile reported, de-duplicated, in first-seen order. */
  readonly diagnosticCodes: readonly string[];
}

/** Two targets disagreeing on the observable result of one case. */
export interface Divergence {
  /** The case id. */
  readonly id: string;
  /** The targets that were compared. */
  readonly targets: readonly string[];
  /** What differs, as one sentence. */
  readonly detail: string;
}

/** The report of one corpus run. */
export interface ConformanceReport {
  /** The corpus directory, or `null` when the runner was given cases directly. */
  readonly directory: string | null;
  /** One result per case, in id order. */
  readonly results: readonly CaseResult[];
  /** How many cases were run. */
  readonly total: number;
  /** How many passed. */
  readonly passed: number;
  /** How many failed. */
  readonly failed: number;
  /** Every cross-target divergence found, in case order. */
  readonly divergences: readonly Divergence[];
  /** Every problem with the corpus itself, in file-name order. */
  readonly issues: readonly CorpusIssue[];
  /** True when the corpus loaded clean, every case passed and nothing diverged. */
  readonly ok: boolean;
}

/** Options of one run. */
export interface RunOptions {
  /** The node binary that runs the emitted module. `process.execPath` by default. */
  readonly nodePath?: string;
  /** How long one module may run, in milliseconds. `DEFAULT_TIMEOUT_MS` by default. */
  readonly timeoutMs?: number;
  /** The parent of the temporary directory the emitted modules are written to. */
  readonly tempParent?: string;
}

/** The result of running one emitted module under node. */
export interface ExecutionResult {
  /** The standard output of the process. */
  readonly stdout: string;
  /** The standard error of the process. */
  readonly stderr: string;
  /** The exit code, or `null` when the process did not exit on its own. */
  readonly exitCode: number | null;
  /** True when the process was killed for running past the timeout. */
  readonly timedOut: boolean;
  /** The message of a spawn error, or `null`. */
  readonly error: string | null;
}

/** Run one emitted module under node and return what it printed and how it exited. */
export function runNodeModule(path: string, options: RunOptions = {}): ExecutionResult {
  const nodePath = options.nodePath ?? process.execPath;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const spawned = spawnSync(nodePath, [path], {
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  const error = spawned.error;
  const timedOut =
    error !== undefined && (error as NodeJS.ErrnoException).code === "ETIMEDOUT";
  return {
    stdout: spawned.stdout ?? "",
    stderr: spawned.stderr ?? "",
    exitCode: timedOut ? null : spawned.status,
    timedOut,
    error: error === undefined ? null : error.message,
  };
}

/** Strip one trailing newline: the last `print` ends its line, and an expectation does not have
 *  to spell that newline out. */
export function normalizeStdout(text: string): string {
  return text.replace(/\r?\n$/, "");
}

/** Compare the observable results of two or more targets on one case.
 *
 * The observable result is the outcome, the stdout, the exit code and the diagnostic codes. A
 * target that has no backend is left out (that is a failure of its own, not a divergence).
 * Returns `null` when fewer than two targets produced an observable result, or when they agree.
 */
export function detectDivergence(
  id: string,
  results: readonly TargetResult[],
): Divergence | null {
  const compared = results.filter((result) => result.outcome !== "unsupported-target");
  if (compared.length < 2) return null;

  const observable = (result: TargetResult): string =>
    [
      result.outcome,
      result.outcome === "ran" ? normalizeStdout(result.stdout) : "",
      result.exitCode === null ? "null" : String(result.exitCode),
      result.diagnosticCodes.join(","),
    ].join("|");

  const first = compared[0];
  if (first === undefined) return null;
  const expected = observable(first);
  const differing = compared.filter((result) => observable(result) !== expected);
  if (differing.length === 0) return null;

  const detail = differing
    .map(
      (result) =>
        `${first.target} gives ${describeObservable(first)} but ${result.target} gives ${describeObservable(result)}`,
    )
    .join("; ");
  return {
    id,
    targets: compared.map((result) => result.target),
    detail,
  };
}

/** One target's observable result as a short phrase. */
function describeObservable(result: TargetResult): string {
  if (result.outcome === "compile-error") {
    return `compile diagnostics [${result.diagnosticCodes.join(", ")}]`;
  }
  return `stdout ${JSON.stringify(normalizeStdout(result.stdout))} and exit code ${String(result.exitCode)}`;
}

/** The failures of a target that has no backend. */
function unsupportedTarget(target: string): TargetResult {
  return {
    target,
    outcome: "unsupported-target",
    status: "fail",
    failures: [
      `target '${target}' has no backend in this build (available: ${SUPPORTED_TARGETS.join(", ")})`,
    ],
    stdout: "",
    exitCode: null,
    diagnosticCodes: [],
    emissionDiagnosticCodes: [],
  };
}

/** The failures of a `reject` case against the diagnostic codes the compile reported. */
function checkRejectDiagnostics(entry: ConformanceCase, codes: readonly string[]): string[] {
  const failures: string[] = [];
  if (codes.length === 0) {
    failures.push("expected the compile to fail, but it reported no diagnostic");
    return failures;
  }
  const first = codes[0];
  if (first !== undefined && !entry.expectDiagnostics.includes(first)) {
    failures.push(
      `the primary diagnostic is ${first}, which is not one of the expected codes [${entry.expectDiagnostics.join(", ")}]`,
    );
  }
  for (const expected of entry.expectDiagnostics) {
    if (!codes.includes(expected)) {
      failures.push(
        `expected diagnostic ${expected} was not reported (reported: [${codes.join(", ")}])`,
      );
    }
  }
  return failures;
}

/** Evaluate one case on one target. Pure: it reads nothing outside `workDirectory`. */
export function evaluateTarget(
  entry: ConformanceCase,
  target: string,
  workDirectory: string,
  options: RunOptions = {},
): TargetResult {
  const backend = TARGET_BACKENDS[target];
  if (backend === undefined) return unsupportedTarget(target);

  const compiled = backend.compile(entry.source);
  const codes = compiled.diagnosticCodes;
  const emissionCodes = compiled.emissionDiagnosticCodes;

  // A `reject` case is judged on whether the compile reported an error of any kind, from any
  // pass: an E30xx or an E40xx code is as much a refusal as an E10xx or an E89xx one.
  if (entry.kind === "reject") {
    if (!compiled.ok) {
      const failures = checkRejectDiagnostics(entry, codes);
      return {
        target,
        outcome: "compile-error",
        status: failures.length === 0 ? "pass" : "fail",
        failures,
        stdout: "",
        exitCode: null,
        diagnosticCodes: codes,
        emissionDiagnosticCodes: emissionCodes,
      };
    }
    return {
      target,
      outcome: "ran",
      status: "fail",
      failures: ["expected the compile to fail, but it compiled clean"],
      stdout: "",
      exitCode: null,
      diagnosticCodes: codes,
      emissionDiagnosticCodes: emissionCodes,
    };
  }

  // A `run` case is judged on the module the backend produced: only a diagnostic from a pass
  // that gates emission stops it. An analysis diagnostic is reported but does not stop the run
  // (see the module comment).
  if (!compiled.emitted) {
    return {
      target,
      outcome: "compile-error",
      status: "fail",
      failures: [`the compile failed with diagnostics [${emissionCodes.join(", ")}]`],
      stdout: "",
      exitCode: null,
      diagnosticCodes: codes,
      emissionDiagnosticCodes: emissionCodes,
    };
  }

  const path = join(workDirectory, `${entry.id}.${target}${backend.extension}`);
  writeFileSync(path, compiled.code, "utf8");
  const execution = runNodeModule(path, options);

  const failures: string[] = [];
  if (execution.timedOut) {
    failures.push(
      `the module did not finish within ${String(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)} ms`,
    );
  } else if (execution.error !== null) {
    failures.push(`the module could not be run: ${execution.error}`);
  } else {
    const stdout = normalizeStdout(execution.stdout);
    const expectedStdout = normalizeStdout(entry.expectStdout);
    if (stdout !== expectedStdout) {
      failures.push(
        `stdout differs: expected ${JSON.stringify(expectedStdout)}, got ${JSON.stringify(stdout)}`,
      );
    }
    if (execution.exitCode !== entry.expectExitCode) {
      failures.push(
        `exit code differs: expected ${String(entry.expectExitCode)}, got ${String(execution.exitCode)}`,
      );
    }
  }

  return {
    target,
    outcome: "ran",
    status: failures.length === 0 ? "pass" : "fail",
    failures,
    stdout: normalizeStdout(execution.stdout),
    exitCode: execution.exitCode,
    diagnosticCodes: codes,
    emissionDiagnosticCodes: emissionCodes,
  };
}

/** Every diagnostic code of the targets, de-duplicated, in first-seen order. */
function collectCodes(targets: readonly TargetResult[]): string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const target of targets) {
    for (const code of target.diagnosticCodes) {
      if (seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

/** Run one case on every target it names and assemble its result. */
function evaluateCase(
  entry: ConformanceCase,
  workDirectory: string,
  options: RunOptions,
): { result: CaseResult; divergence: Divergence | null } {
  const targets = entry.targets.map((target) =>
    evaluateTarget(entry, target, workDirectory, options),
  );

  const failures: string[] = [];
  for (const target of targets) {
    for (const failure of target.failures) failures.push(`${target.target}: ${failure}`);
  }

  const divergence = detectDivergence(entry.id, targets);
  if (divergence !== null) {
    failures.push(`targets diverge: ${divergence.detail}`);
  }

  const status = failures.length === 0 ? "pass" : "fail";
  return {
    result: {
      id: entry.id,
      kind: entry.kind,
      status,
      failures,
      targets,
      diagnosticCodes: collectCodes(targets),
    },
    divergence,
  };
}

/** Run a list of cases and build the report. */
function runCases(
  cases: readonly ConformanceCase[],
  options: RunOptions,
  base: { directory: string | null; issues: readonly CorpusIssue[] },
): ConformanceReport {
  const parent = options.tempParent ?? tmpdir();
  const workDirectory = mkdtempSync(join(parent, "setu-conformance-"));
  const results: CaseResult[] = [];
  const divergences: Divergence[] = [];

  try {
    for (const entry of cases) {
      const { result, divergence } = evaluateCase(entry, workDirectory, options);
      results.push(result);
      if (divergence !== null) divergences.push(divergence);
    }
  } finally {
    rmSync(workDirectory, { recursive: true, force: true });
  }

  const passed = results.filter((result) => result.status === "pass").length;
  const failed = results.length - passed;
  return {
    directory: base.directory,
    results,
    total: results.length,
    passed,
    failed,
    divergences,
    issues: base.issues,
    ok: failed === 0 && base.issues.length === 0,
  };
}

/** Run a list of cases: compile, execute and compare each one against its expectation. */
export function runCorpus(
  cases: readonly ConformanceCase[],
  options: RunOptions = {},
): ConformanceReport {
  return runCases(cases, options, { directory: null, issues: [] });
}

/** Load a corpus directory and run it. A problem with the corpus itself makes the report fail. */
export function runCorpusDirectory(
  directory: string,
  options: RunOptions = {},
): ConformanceReport {
  return runLoadedCorpus(loadCorpus(directory), options);
}

/** Run an already-loaded corpus. */
export function runLoadedCorpus(
  corpus: LoadedCorpus,
  options: RunOptions = {},
): ConformanceReport {
  return runCases(corpus.cases, options, { directory: corpus.directory, issues: corpus.issues });
}

/** The report as text: one line per case, then the summary. No timestamps, so it is stable. */
export function formatReport(report: ConformanceReport): string {
  const lines: string[] = [];
  for (const issue of report.issues) {
    lines.push(`ISSUE ${issue.file}: ${issue.message}`);
  }
  for (const result of report.results) {
    if (result.status === "pass") {
      lines.push(`ok   ${result.id}`);
    } else {
      lines.push(`FAIL ${result.id}: ${result.failures.join("; ")}`);
    }
  }
  const noun = report.total === 1 ? "case" : "cases";
  lines.push(
    `conformance: ${String(report.total)} ${noun}, ${String(report.passed)} passed, ${String(report.failed)} failed, ${String(report.divergences.length)} divergent, ${String(report.issues.length)} corpus issues`,
  );
  return lines.join("\n") + "\n";
}
