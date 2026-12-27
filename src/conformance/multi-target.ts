/** Setu compiler — the multi-target conformance runner (GAP-4, WP-030 follow-up).
 *
 * `src/conformance/runner.ts` compiles every case to JavaScript only: the only target it
 * registers is `js`. That is honest about what it can do, but it means the corpus says nothing
 * about the other backends the compiler already has. This module closes that gap: it runs the
 * same corpus on several targets and reports, per target, how many cases ran, passed, failed and
 * were skipped — and *why* they were skipped.
 *
 * ## The targets
 *
 *   js   run. The front end plus `emitJsModule`, then the module under `node`.
 *   py   run. The front end plus `emitPyModule`, then the module under `python3` — when a
 *        `python3` exists on this machine. When it does not, every py case is skipped with that
 *        reason; nothing is silently reported as passing.
 *   ts   compile-only. The front end plus `emitTsModule`. Node 20 cannot execute TypeScript:
 *        type stripping arrives in node 22.6 behind a flag and is on by default only in 23.6, so
 *        a `ts` case cannot be run here. The case is compiled and the compile is judged, but it
 *        is never counted as a pass: it is skipped, with the reason spelled out.
 *
 * A target the caller names that has no backend at all (say `rust`, which this module does not
 * register) is not a pass and not a silent skip: every case is skipped with the reason "no
 * backend for target 'rust' in this runner".
 *
 * ## What is judged
 *
 * The judgement of a case is the one `src/conformance/runner.ts` documents, so the two agree on
 * the js target:
 *
 *   - a `run` case: the compile must emit (no error diagnostic from a pass that gates emission:
 *     lex, parse, CST to AST, HIR lowering, the backend), and then the module's stdout, with one
 *     trailing newline removed, and its exit code must equal the expectation;
 *   - a `reject` case: the compile must report an error diagnostic of any kind, every code in
 *     `expectDiagnostics` must be among the codes reported and the first code must be one of
 *     them. A reject case is never executed, so it passes or fails on every target alike.
 *
 * The analysis passes (name resolution, the type checker) run for every target, as they do for
 * js in the runner, so a reject case that pins an E30xx or E40xx code behaves the same on py.
 *
 * ## Which targets a case is run on
 *
 * The corpus format lets a case name the targets it is written for, and every core case names
 * `["js"]` — the corpus was written when js was the only target. This runner therefore ignores
 * the declared list for the purpose of *which targets to run*: the point of GAP-4 is to learn
 * what py and ts do with the corpus that exists. The declared list is still carried on every
 * case result (`declaredTargets`), so a report can show the difference between "the case says
 * js" and "the case ran on py". A case that is genuinely target-specific is a matter for the
 * corpus, not for this runner.
 *
 * ## Determinism
 *
 * The report is a pure function of the cases and the options: cases in id order, targets in the
 * order the caller named them, no clock, no timestamps, no environment lookups except the one
 * `python3 --version` probe. Two runs over the same corpus give the same report, byte for byte.
 * The emitted modules are written to one temporary directory that is removed before the run
 * returns, and the corpus is never mutated.
 *
 * Plan: GAP-4 (conformance across targets), T-038 (cross-target stdout parity), T-039
 * (cross-target error parity), WP-030.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { emitJsModule } from "../backend/js/emit.js";
import { emitPyModule } from "../backend/py/emit.js";
import { emitTsModule } from "../backend/ts/emit.js";
import { lower as lowerCstToAst } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { resolveNames } from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { Diagnostic } from "../frontend/token.js";
import { lowerAst } from "../hir/lower.js";
import type { HirModule } from "../hir/hir.js";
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
import { compileToJs, normalizeStdout, runNodeModule } from "./runner.js";

/** The default time one emitted module may run, in milliseconds. */
export const DEFAULT_MULTI_TIMEOUT_MS = 10_000;

/** The targets this runner knows, in the order a report lists them. */
export const MULTI_TARGETS: readonly string[] = ["js", "py", "ts"];

/** How a target is exercised: run its modules, compile them only, or not at all. */
export type TargetMode = "run" | "compile-only" | "unsupported";

/** The result of compiling one source text for one target. */
export interface TargetCompile {
  /** The emitted source text, verbatim. */
  readonly code: string;
  /** Every diagnostic the pipeline reported, in pass order. */
  readonly diagnostics: readonly Diagnostic[];
  /** The codes of those diagnostics, in pass order. */
  readonly diagnosticCodes: readonly string[];
  /** The codes of the diagnostics that gate emission: lex, parse, ast, hir, the backend. */
  readonly emissionDiagnosticCodes: readonly string[];
  /** True when no error diagnostic came from a pass that gates emission. */
  readonly emitted: boolean;
  /** True when the pipeline reported no error diagnostic of any kind. */
  readonly ok: boolean;
}

/** One target: a backend, the way its module is run, and what it can be judged on. */
export interface MultiTargetBackend {
  /** The target's name, as a report and a case's `targets` list spell it. */
  readonly target: string;
  /** The extension the emitted module is written with. */
  readonly extension: string;
  /** `run` when the module can be executed here, `compile-only` when it cannot. */
  readonly mode: "run" | "compile-only";
  /** The interpreter that runs the module, or `null` when there is none. */
  readonly interpreter: "node" | "python3" | null;
  /** Why the target is not run, when it is not; `null` for a target that runs. */
  readonly modeReason: string | null;
  /** Compile one source text for this target. */
  readonly compile: (source: string) => TargetCompile;
}

/** The codes of `diagnostics`, in order. */
function codesOf(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

/** True when any diagnostic of `diagnostics` has severity "error". */
function hasError(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

/** The backend of one target: the emitter plus the diagnostics it reported. */
type BackendEmit = (module: HirModule) => { code: string; diagnostics: readonly Diagnostic[] };

/** Compile one source text through the whole pipeline, ending in `emit`.
 *
 * The steps are the compiler's own, in the order `compileToJs` runs them: lex, parse, lower the
 * CST to an AST, resolve names, type check (declarations then expressions, sorted by span), lower
 * the AST to HIR, emit. Only a diagnostic from a pass that gates emission stops the module from
 * existing; an analysis diagnostic is reported and kept out of `emitted`, exactly as the
 * conformance runner does for js.
 */
function compileThroughFrontEnd(source: string, emit: BackendEmit): TargetCompile {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const ast = lowerCstToAst(parsed.tree);

  const resolution = resolveNames(ast.ast);
  const declarations = checkDeclarations(resolution.ast, resolution);
  const expressions = checkExpressions(resolution.ast, resolution);
  const typeCheck = [...declarations.diagnostics, ...expressions.diagnostics].sort(
    compareTypeCheckDiagnostics,
  );

  // The types the expression check computed: the lowering marks `int / int` as integer division
  // exactly as the CLI path does (audit finding A-12).
  const hir = lowerAst(resolution.ast, { types: expressions.types, resolution });
  const emitted = emit(hir.hir);

  const emissionDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...ast.diagnostics,
    ...hir.diagnostics,
    ...emitted.diagnostics,
  ];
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
    emissionDiagnosticCodes: codesOf(emissionDiagnostics),
    emitted: !hasError(emissionDiagnostics),
    ok: !hasError(diagnostics),
  };
}

/** Compile one source text for the JavaScript target: the conformance runner's own `compileToJs`,
 *  so the js column of a multi-target report is the single-target report's js column. */
function compileToJsTarget(source: string): TargetCompile {
  const compiled = compileToJs(source);
  return {
    code: compiled.code,
    diagnostics: compiled.diagnostics,
    diagnosticCodes: compiled.diagnosticCodes,
    emissionDiagnosticCodes: compiled.emissionDiagnosticCodes,
    emitted: compiled.emitted,
    ok: compiled.ok,
  };
}

/** Compile one source text for the Python target. */
function compileToPy(source: string): TargetCompile {
  return compileThroughFrontEnd(source, (module) => emitPyModule(module));
}

/** Compile one source text for the TypeScript target. */
function compileToTs(source: string): TargetCompile {
  return compileThroughFrontEnd(source, (module) => emitTsModule(module));
}

/** The reason a `ts` case is compile-only: node cannot execute TypeScript here. */
export function tsCompileOnlyReason(): string {
  return (
    `node ${process.version} cannot execute TypeScript (type stripping needs node >= 22.6), ` +
    "so the ts target is compile-only: the module is emitted and the compile is judged, the run is not"
  );
}

/** Every target that has a backend in this runner, keyed by target name. */
export const MULTI_TARGET_BACKENDS: Readonly<Record<string, MultiTargetBackend>> = Object.freeze({
  js: {
    target: "js",
    extension: ".mjs",
    mode: "run",
    interpreter: "node",
    modeReason: null,
    compile: compileToJsTarget,
  },
  py: {
    target: "py",
    extension: ".py",
    mode: "run",
    interpreter: "python3",
    modeReason: null,
    compile: compileToPy,
  },
  ts: {
    target: "ts",
    extension: ".ts",
    mode: "compile-only",
    interpreter: null,
    modeReason: tsCompileOnlyReason(),
    compile: compileToTs,
  },
});

/** How far one target got with one case. */
export type MultiTargetOutcome =
  | "ran"
  | "compile-error"
  | "compile-only"
  | "unavailable"
  | "unsupported-target";

/** The result of one case on one target. */
export interface MultiTargetCaseResult {
  /** The case id. */
  readonly id: string;
  /** The case kind. */
  readonly kind: ConformanceCaseKind;
  /** The target name. */
  readonly target: string;
  /** Whether the module ran, the compile failed, the target is compile-only, or there is no
   *  backend for it. */
  readonly outcome: MultiTargetOutcome;
  /** `pass` when the target met the expectation, `fail` when it did not, `skipped` when the
   *  target could not be judged on this case. A skip is never a pass. */
  readonly status: "pass" | "fail" | "skipped";
  /** Why the case was skipped, or `null` when it was judged. */
  readonly reason: string | null;
  /** What went wrong, one sentence each. Empty unless `status` is `fail`. */
  readonly failures: readonly string[];
  /** The standard output of the run, with one trailing newline removed; empty when it did not
   *  run. */
  readonly stdout: string;
  /** The exit code of the run, or `null` when it did not run. */
  readonly exitCode: number | null;
  /** The diagnostic codes the compile reported, emission and analysis together. */
  readonly diagnosticCodes: readonly string[];
  /** The codes of the diagnostics that gated emission. */
  readonly emissionDiagnosticCodes: readonly string[];
  /** The targets the case names in its expectation file. */
  readonly declaredTargets: readonly string[];
}

/** One skip reason and how many cases it accounts for. */
export interface SkipReasonCount {
  /** The reason, as one sentence. */
  readonly reason: string;
  /** How many cases of the target were skipped for it. */
  readonly cases: number;
}

/** What one target did over the whole corpus. */
export interface TargetSummary {
  /** The target name. */
  readonly target: string;
  /** `run`, `compile-only`, or `unsupported` (no backend at all). */
  readonly mode: TargetMode;
  /** Why the target is not judged on every case, or `null` when it is. */
  readonly modeReason: string | null;
  /** How many cases the target was given. */
  readonly cases: number;
  /** How many cases produced an observable result: `passed + failed`. */
  readonly ran: number;
  /** How many cases met the expectation. */
  readonly passed: number;
  /** How many cases did not. */
  readonly failed: number;
  /** How many cases were skipped: never a pass, always with a reason. */
  readonly skipped: number;
  /** The distinct skip reasons, in first-seen case order, with a count each. */
  readonly skipReasons: readonly SkipReasonCount[];
  /** The distinct emission diagnostic codes seen on this target, in first-seen case order. */
  readonly diagnostics: readonly string[];
  /** True when no case failed on this target. */
  readonly ok: boolean;
}

/** The report of one multi-target run. */
export interface MultiTargetReport {
  /** The corpus directory, or `null` when the runner was given cases directly. */
  readonly directory: string | null;
  /** One summary per target, in the order the targets were named. */
  readonly targets: readonly TargetSummary[];
  /** One result per case and target, in case order then target order. */
  readonly results: readonly MultiTargetCaseResult[];
  /** How many cases were loaded. */
  readonly total: number;
  /** Every problem with the corpus itself, in file-name order. */
  readonly issues: readonly CorpusIssue[];
  /** True when the corpus loaded clean and no case failed on any target. */
  readonly ok: boolean;
}

/** Options of one multi-target run. */
export interface MultiTargetOptions {
  /** The targets to run, in report order. `MULTI_TARGETS` by default. */
  readonly targets?: readonly string[];
  /** The node binary that runs a js module. `process.execPath` by default. */
  readonly nodePath?: string;
  /** The python3 binary that runs a py module. `"python3"` by default. */
  readonly pythonPath?: string;
  /** How long one module may run, in milliseconds. `DEFAULT_MULTI_TIMEOUT_MS` by default. */
  readonly timeoutMs?: number;
  /** The parent of the temporary directory the modules are written to. */
  readonly tempParent?: string;
}

/** The result of running one emitted module under an interpreter. */
interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly error: string | null;
}

/** Run one emitted module under `python3`. */
function runPythonModule(
  path: string,
  pythonPath: string,
  timeoutMs: number,
): RunResult {
  const spawned = spawnSync(pythonPath, [path], {
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  const error = spawned.error;
  const timedOut = error !== undefined && (error as NodeJS.ErrnoException).code === "ETIMEDOUT";
  return {
    stdout: spawned.stdout ?? "",
    stderr: spawned.stderr ?? "",
    exitCode: timedOut ? null : spawned.status,
    timedOut,
    error: error === undefined ? null : error.message,
  };
}

/** Whether a `python3` can be spawned, and the reason it cannot when it cannot. */
export interface PythonProbe {
  /** True when `python3 --version` ran and exited 0. */
  readonly available: boolean;
  /** The python3 binary that was probed. */
  readonly path: string;
  /** Why python3 is not available, or `null` when it is. */
  readonly reason: string | null;
}

/** Probe for a `python3`: the py target runs only when one exists. Deterministic: the probe reads
 *  no clock and no environment beyond what the spawn does. */
export function probePython(pythonPath = "python3", timeoutMs = 5_000): PythonProbe {
  const spawned = spawnSync(pythonPath, ["--version"], {
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
  });
  if (spawned.error !== undefined) {
    return {
      available: false,
      path: pythonPath,
      reason: `python3 is not available on this machine: ${spawned.error.message}`,
    };
  }
  if (spawned.status !== 0) {
    const detail = (spawned.stderr ?? "").trim() || `exit code ${String(spawned.status)}`;
    return {
      available: false,
      path: pythonPath,
      reason: `python3 is not available on this machine: ${pythonPath} --version gave ${detail}`,
    };
  }
  return { available: true, path: pythonPath, reason: null };
}

/** The failures of a `reject` case against the diagnostic codes the compile reported. The same
 *  rule as the single-target runner: at least one diagnostic, every expected code among them, and
 *  the first code one of the expected ones. */
function checkRejectDiagnostics(entry: ConformanceCase, codes: readonly string[]): string[] {
  const failures: string[] = [];
  const first = codes[0];
  if (first === undefined) {
    failures.push("expected the compile to fail, but it reported no diagnostic");
    return failures;
  }
  if (!entry.expectDiagnostics.includes(first)) {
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

/** A result that is a skip, never a pass. */
function skipped(
  entry: ConformanceCase,
  target: string,
  outcome: "compile-only" | "unavailable" | "unsupported-target",
  reason: string,
  extra: { diagnosticCodes?: readonly string[]; emissionDiagnosticCodes?: readonly string[] } = {},
): MultiTargetCaseResult {
  return {
    id: entry.id,
    kind: entry.kind,
    target,
    outcome,
    status: "skipped",
    reason,
    failures: [],
    stdout: "",
    exitCode: null,
    diagnosticCodes: extra.diagnosticCodes ?? [],
    emissionDiagnosticCodes: extra.emissionDiagnosticCodes ?? [],
    declaredTargets: entry.targets,
  };
}

/** The run-and-compare half of one case on one target, shared by js and py. */
function judgeByRunning(
  entry: ConformanceCase,
  target: string,
  backend: MultiTargetBackend,
  compiled: TargetCompile,
  workDirectory: string,
  options: MultiTargetOptions,
): MultiTargetCaseResult {
  const codes = compiled.diagnosticCodes;
  const emissionCodes = compiled.emissionDiagnosticCodes;

  // A `reject` case is judged on whether the compile reported an error of any kind.
  if (entry.kind === "reject") {
    if (!compiled.ok) {
      const failures = checkRejectDiagnostics(entry, codes);
      return {
        id: entry.id,
        kind: entry.kind,
        target,
        outcome: "compile-error",
        status: failures.length === 0 ? "pass" : "fail",
        reason: null,
        failures,
        stdout: "",
        exitCode: null,
        diagnosticCodes: codes,
        emissionDiagnosticCodes: emissionCodes,
        declaredTargets: entry.targets,
      };
    }
    return {
      id: entry.id,
      kind: entry.kind,
      target,
      outcome: "ran",
      status: "fail",
      reason: null,
      failures: ["expected the compile to fail, but it compiled clean"],
      stdout: "",
      exitCode: null,
      diagnosticCodes: codes,
      emissionDiagnosticCodes: emissionCodes,
      declaredTargets: entry.targets,
    };
  }

  if (!compiled.emitted) {
    return {
      id: entry.id,
      kind: entry.kind,
      target,
      outcome: "compile-error",
      status: "fail",
      reason: null,
      failures: [`the compile failed with diagnostics [${emissionCodes.join(", ")}]`],
      stdout: "",
      exitCode: null,
      diagnosticCodes: codes,
      emissionDiagnosticCodes: emissionCodes,
      declaredTargets: entry.targets,
    };
  }

  const path = join(workDirectory, `${entry.id}.${target}${backend.extension}`);
  writeFileSync(path, compiled.code, "utf8");

  const timeoutMs = options.timeoutMs ?? DEFAULT_MULTI_TIMEOUT_MS;
  const execution: RunResult =
    backend.interpreter === "python3"
      ? runPythonModule(path, options.pythonPath ?? "python3", timeoutMs)
      : runNodeModule(path, {
          timeoutMs,
          ...(options.nodePath === undefined ? {} : { nodePath: options.nodePath }),
        });

  const failures: string[] = [];
  if (execution.timedOut) {
    failures.push(`the module did not finish within ${String(timeoutMs)} ms`);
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
    id: entry.id,
    kind: entry.kind,
    target,
    outcome: "ran",
    status: failures.length === 0 ? "pass" : "fail",
    reason: null,
    failures,
    stdout: normalizeStdout(execution.stdout),
    exitCode: execution.exitCode,
    diagnosticCodes: codes,
    emissionDiagnosticCodes: emissionCodes,
    declaredTargets: entry.targets,
  };
}

/** Evaluate one case on one target.
 *
 * `modeReason` is the reason the target is not judged on this case at all (the target has no
 * backend, or its interpreter is missing); `null` when the target is judged. Pure: it reads
 * nothing outside `workDirectory`.
 */
function evaluateTarget(
  entry: ConformanceCase,
  target: string,
  workDirectory: string,
  options: MultiTargetOptions,
  modeReason: string | null,
): MultiTargetCaseResult {
  const backend = MULTI_TARGET_BACKENDS[target];
  if (backend === undefined) {
    return skipped(
      entry,
      target,
      "unsupported-target",
      `no backend for target '${target}' in this runner (known targets: ${MULTI_TARGETS.join(", ")})`,
    );
  }
  if (modeReason !== null) {
    // The target cannot be judged on this case: compile-only by construction, or a run target
    // whose interpreter is not on this machine.
    const outcome = backend.mode === "compile-only" ? "compile-only" : "unavailable";
    return skipped(entry, target, outcome, modeReason);
  }

  const compiled = backend.compile(entry.source);

  if (backend.mode === "compile-only") {
    // Compile-only: the compile is judged, the run is not, and the case is never a pass.
    if (compiled.emitted) {
      return skipped(
        entry,
        target,
        "compile-only",
        backend.modeReason ?? "compile-only target",
        { diagnosticCodes: compiled.diagnosticCodes, emissionDiagnosticCodes: compiled.emissionDiagnosticCodes },
      );
    }
    return {
      id: entry.id,
      kind: entry.kind,
      target,
      outcome: "compile-error",
      status: "fail",
      reason: null,
      failures: [`the compile failed with diagnostics [${compiled.emissionDiagnosticCodes.join(", ")}]`],
      stdout: "",
      exitCode: null,
      diagnosticCodes: compiled.diagnosticCodes,
      emissionDiagnosticCodes: compiled.emissionDiagnosticCodes,
      declaredTargets: entry.targets,
    };
  }

  return judgeByRunning(entry, target, backend, compiled, workDirectory, options);
}

/** The distinct emission diagnostic codes of one target's results, in first-seen order. */
function distinctCodes(results: readonly MultiTargetCaseResult[]): string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const result of results) {
    for (const code of result.emissionDiagnosticCodes) {
      if (seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

/** Summarise one target over its results, in the order the results are given. */
function summarize(
  target: string,
  results: readonly MultiTargetCaseResult[],
  modeReason: string | null,
): TargetSummary {
  const backend = MULTI_TARGET_BACKENDS[target];
  const mode: TargetMode = backend === undefined ? "unsupported" : backend.mode;

  let passed = 0;
  let failed = 0;
  let skippedCount = 0;
  const reasons = new Map<string, number>();
  for (const result of results) {
    if (result.status === "pass") passed += 1;
    else if (result.status === "fail") failed += 1;
    else {
      skippedCount += 1;
      const reason = result.reason ?? "skipped";
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
  }

  const skipReasons: SkipReasonCount[] = [...reasons].map(([reason, cases]) => ({ reason, cases }));
  return {
    target,
    mode,
    modeReason: modeReason ?? backend?.modeReason ?? null,
    cases: results.length,
    ran: passed + failed,
    passed,
    failed,
    skipped: skippedCount,
    skipReasons,
    diagnostics: distinctCodes(results),
    ok: failed === 0,
  };
}

/** The reason a target is not judged on every case, or `null` when it is. */
function modeReasonFor(target: string, options: MultiTargetOptions): string | null {
  const backend = MULTI_TARGET_BACKENDS[target];
  if (backend === undefined) return null; // an unknown target is reported as unsupported
  if (backend.mode === "compile-only") return backend.modeReason ?? "compile-only target";
  if (backend.interpreter === "python3") {
    return probePython(options.pythonPath ?? "python3").reason;
  }
  return null;
}

/** Run a list of cases on every named target and build the report. */
export function runMultiTargetCases(
  cases: readonly ConformanceCase[],
  options: MultiTargetOptions = {},
  base: { directory: string | null; issues: readonly CorpusIssue[] } = {
    directory: null,
    issues: [],
  },
): MultiTargetReport {
  const targets = options.targets ?? MULTI_TARGETS;
  const reasons = new Map<string, string | null>();
  for (const target of targets) reasons.set(target, modeReasonFor(target, options));

  const parent = options.tempParent ?? tmpdir();
  const workDirectory = mkdtempSync(join(parent, "setu-multi-target-"));
  const results: MultiTargetCaseResult[] = [];

  try {
    for (const entry of cases) {
      for (const target of targets) {
        results.push(
          evaluateTarget(entry, target, workDirectory, options, reasons.get(target) ?? null),
        );
      }
    }
  } finally {
    rmSync(workDirectory, { recursive: true, force: true });
  }

  const summaries: TargetSummary[] = targets.map((target) =>
    summarize(
      target,
      results.filter((result) => result.target === target),
      reasons.get(target) ?? null,
    ),
  );

  return {
    directory: base.directory,
    targets: summaries,
    results,
    total: cases.length,
    issues: base.issues,
    ok: summaries.every((summary) => summary.ok) && base.issues.length === 0,
  };
}

/** Load a corpus directory and run it on every target. */
export function runMultiTargetDirectory(
  directory: string,
  options: MultiTargetOptions = {},
): MultiTargetReport {
  return runMultiTargetLoaded(loadCorpus(directory), options);
}

/** Run an already-loaded corpus on every target. */
export function runMultiTargetLoaded(
  corpus: LoadedCorpus,
  options: MultiTargetOptions = {},
): MultiTargetReport {
  return runMultiTargetCases(corpus.cases, options, {
    directory: corpus.directory,
    issues: corpus.issues,
  });
}

/** One line per target: the numbers a reader wants first. */
function summaryLine(summary: TargetSummary): string {
  const noun = summary.cases === 1 ? "case" : "cases";
  const reason =
    summary.modeReason === null ? "" : ` — ${summary.mode} (${summary.modeReason})`;
  return (
    `target ${summary.target.padEnd(4)} ${summary.mode.padEnd(12)} ` +
    `${String(summary.cases)} ${noun}: ${String(summary.ran)} ran, ` +
    `${String(summary.passed)} passed, ${String(summary.failed)} failed, ` +
    `${String(summary.skipped)} skipped${reason}`
  );
}

/** The report as text: a summary line per target, then one line per failure, then the skip
 *  reasons and the total. No timestamps, so it is stable. */
export function formatMultiTargetReport(report: MultiTargetReport): string {
  const lines: string[] = [];
  for (const issue of report.issues) {
    lines.push(`ISSUE ${issue.file}: ${issue.message}`);
  }
  for (const summary of report.targets) lines.push(summaryLine(summary));

  const failures = report.results.filter((result) => result.status === "fail");
  for (const failure of failures) {
    lines.push(`FAIL ${failure.id} [${failure.target}]: ${failure.failures.join("; ")}`);
  }

  for (const summary of report.targets) {
    for (const skip of summary.skipReasons) {
      lines.push(
        `skip ${summary.target}: ${String(skip.cases)} case(s): ${skip.reason}`,
      );
    }
  }

  const noun = report.total === 1 ? "case" : "cases";
  lines.push(
    `multi-target conformance: ${String(report.total)} ${noun}, ` +
      `${String(report.targets.length)} targets, ${String(failures.length)} target failures, ` +
      `${String(report.issues.length)} corpus issues`,
  );
  return lines.join("\n") + "\n";
}

/** The report as markdown: one table of the numbers per target, then the failures, then the
 *  skips. No timestamps, so it is stable. */
export function formatMultiTargetMarkdown(report: MultiTargetReport): string {
  const lines: string[] = [];
  lines.push("# Multi-target conformance report");
  lines.push("");
  if (report.directory !== null) {
    lines.push(`Corpus: \`${report.directory}\` — ${String(report.total)} cases.`);
    lines.push("");
  }
  lines.push("| target | mode | cases | ran | passed | failed | skipped | diagnostics |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |");
  for (const summary of report.targets) {
    lines.push(
      `| ${summary.target} | ${summary.mode} | ${String(summary.cases)} | ${String(summary.ran)} | ` +
        `${String(summary.passed)} | ${String(summary.failed)} | ${String(summary.skipped)} | ` +
        `${summary.diagnostics.length === 0 ? "—" : summary.diagnostics.join(", ")} |`,
    );
  }
  lines.push("");

  const failures = report.results.filter((result) => result.status === "fail");
  if (failures.length > 0) {
    lines.push(`## Failures (${String(failures.length)})`);
    lines.push("");
    for (const failure of failures) {
      lines.push(`- \`${failure.id}\` [${failure.target}]: ${failure.failures.join("; ")}`);
    }
    lines.push("");
  }

  const skips = report.targets.filter((summary) => summary.skipped > 0);
  if (skips.length > 0) {
    lines.push("## Skips");
    lines.push("");
    for (const summary of skips) {
      for (const skip of summary.skipReasons) {
        lines.push(`- ${summary.target}: ${String(skip.cases)} case(s) — ${skip.reason}`);
      }
    }
    lines.push("");
  }

  if (report.issues.length > 0) {
    lines.push(`## Corpus issues (${String(report.issues.length)})`);
    lines.push("");
    for (const issue of report.issues) {
      lines.push(`- \`${issue.file}\`: ${issue.message}`);
    }
    lines.push("");
  }

  lines.push(
    `Result: ${report.ok ? "ok" : "not ok"} — ${String(report.total)} cases, ` +
      `${String(report.targets.length)} targets, ${String(failures.length)} target failures, ` +
      `${String(report.issues.length)} corpus issues.`,
  );
  return lines.join("\n") + "\n";
}
