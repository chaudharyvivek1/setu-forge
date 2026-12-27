/** Setu compiler — the two backends the differential fuzzer compares (WP-100).
 *
 * A target is one backend plus the way its output is run. `evaluate` takes a Setu source text,
 * compiles it, and (when the backend emitted a module) runs the module and returns what it
 * printed and how it exited. Nothing here decides whether a result is right: that is the
 * fuzzer's job, in `src/fuzz/differential.ts`.
 *
 * ## The JavaScript target
 *
 * `compileToJs` from the conformance runner is the whole front end plus the JavaScript backend —
 * lex, parse, lower to an AST, resolve names, type check, lower to HIR, emit. Only the *emission*
 * diagnostics gate the module: an analysis error (E30xx, E40xx) does not stop the JavaScript
 * backend from emitting, and the fuzzer compares what the module *prints*, not what the type
 * checker said. The module runs under `node`, in the same process the tests run in.
 *
 * ## The Python target
 *
 * The same front end without the two analysis passes — the conformance runner does not run them
 * for a second backend either — and then `emitPyModule`. The module is run with `python3`, which
 * is what the Python backend's own tests do (`tests/backend/py-emit.test.ts`). A `python3` that
 * cannot be spawned is reported as a failed run rather than thrown: the report names it.
 *
 * Both targets write their module into the temporary directory the fuzzer hands them and return
 * the standard output verbatim. The fuzzer normalizes the trailing newline before comparing.
 *
 * Plan: WP-100 (differential fuzzer), T-038, T-039.
 */

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { emitPyModule } from "../backend/py/emit.js";
import { compileToJs, runNodeModule } from "../conformance/runner.js";
import { lower as lowerCstToAst } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { resolveNames } from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import { checkExpressions } from "../typecheck/check.js";
import type { Diagnostic } from "../frontend/token.js";
import { lowerAst } from "../hir/lower.js";

/** The default time one emitted module may run, in milliseconds. */
export const DEFAULT_TARGET_TIMEOUT_MS = 5_000;

/** How far one target got with one program. */
export type TargetOutcome = "ran" | "compile-error";

/** What one target did with one program. */
export interface TargetRun {
  /** The target's name, as a report spells it. */
  readonly target: string;
  /** Whether the module ran, or the backend reported an emission diagnostic. */
  readonly outcome: TargetOutcome;
  /** What the module printed, verbatim. Empty when it did not run. */
  readonly stdout: string;
  /** The exit code of the run, or `null` when the module did not run or did not exit on its own. */
  readonly exitCode: number | null;
  /** The diagnostic codes the compile reported, in pass order. */
  readonly diagnosticCodes: readonly string[];
  /** What the process wrote to standard error; empty when there was none. */
  readonly stderr: string;
  /** True when the process was killed for running past the timeout. */
  readonly timedOut: boolean;
  /** Why the target produced no output, as one sentence, or `null` when the module ran. */
  readonly detail: string | null;
}

/** What a target is given for one program: where to write its module, how long it may run. */
export interface TargetContext {
  /** The temporary directory the module is written into. Removed by the fuzzer afterwards. */
  readonly directory: string;
  /** How long the module may run, in milliseconds. */
  readonly timeoutMs: number;
  /** The program's index in the run, for a unique file name. */
  readonly programIndex: number;
}

/** One backend the fuzzer can compare. */
export interface FuzzTarget {
  /** The target's name: `"js"` or `"py"`. */
  readonly name: string;
  /** Compile one source and run the module, returning what it printed and how it exited. */
  evaluate(source: string, context: TargetContext): TargetRun;
}

/** The codes of the diagnostics that gate emission: every code of a diagnostic with severity
 *  "error". */
function errorCodes(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => diagnostic.code);
}

/** A target run that produced no module. */
function compileError(
  target: string,
  diagnosticCodes: readonly string[],
  detail: string,
): TargetRun {
  return {
    target,
    outcome: "compile-error",
    stdout: "",
    exitCode: null,
    diagnosticCodes,
    stderr: "",
    timedOut: false,
    detail,
  };
}

/** The file name one target writes for one program. The target name and the program index are
 *  both in it, so two targets never collide and neither does a second program. */
function modulePath(context: TargetContext, target: string, extension: string): string {
  return join(context.directory, `fuzz-${String(context.programIndex)}-${target}${extension}`);
}

/** The JavaScript target: the conformance runner's `compileToJs`, then `node` on the module. */
export function jsTarget(): FuzzTarget {
  return {
    name: "js",
    evaluate(source: string, context: TargetContext): TargetRun {
      const compiled = compileToJs(source);
      if (!compiled.emitted) {
        return compileError(
          "js",
          compiled.emissionDiagnosticCodes,
          `the JavaScript backend reported [${compiled.emissionDiagnosticCodes.join(", ")}]`,
        );
      }
      const path = modulePath(context, "js", ".mjs");
      writeFileSync(path, compiled.code, "utf8");
      const result = runNodeModule(path, { timeoutMs: context.timeoutMs });
      return {
        target: "js",
        outcome: "ran",
        stdout: result.stdout,
        exitCode: result.exitCode,
        diagnosticCodes: compiled.diagnosticCodes,
        stderr: result.stderr,
        timedOut: result.timedOut,
        detail: result.error === null ? null : `node: ${result.error}`,
      };
    },
  };
}

/** Compile one source to Python through the front end the Python backend's tests use. */
function compileToPy(source: string): { code: string; errorCodes: string[]; codes: string[] } {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const ast = lowerCstToAst(parsed.tree);
  // The types the expression check computes: the lowering marks `int / int` as integer division
  // (audit finding A-12) — the same as the CLI path, so the two targets stay comparable.
  const resolution = resolveNames(ast.ast);
  const expressions = checkExpressions(resolution.ast, resolution);
  const hir = lowerAst(resolution.ast, { types: expressions.types, resolution });
  const emitted = emitPyModule(hir.hir);
  const emission: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...ast.diagnostics,
    ...hir.diagnostics,
    ...emitted.diagnostics,
  ];
  return {
    code: emitted.code,
    errorCodes: errorCodes(emission),
    codes: emission.map((diagnostic) => diagnostic.code),
  };
}

/** Run one Python module with `python3`. */
function runPythonModule(path: string, timeoutMs: number): {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  error: string | null;
} {
  const spawned = spawnSync("python3", [path], {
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

/** The Python target: the front end plus `emitPyModule`, then `python3` on the module. */
export function pyTarget(): FuzzTarget {
  return {
    name: "py",
    evaluate(source: string, context: TargetContext): TargetRun {
      const compiled = compileToPy(source);
      if (compiled.errorCodes.length > 0) {
        return compileError(
          "py",
          compiled.errorCodes,
          `the Python backend reported [${compiled.errorCodes.join(", ")}]`,
        );
      }
      const path = modulePath(context, "py", ".py");
      writeFileSync(path, compiled.code, "utf8");
      const result = runPythonModule(path, context.timeoutMs);
      return {
        target: "py",
        outcome: "ran",
        stdout: result.stdout,
        exitCode: result.exitCode,
        diagnosticCodes: compiled.codes,
        stderr: result.stderr,
        timedOut: result.timedOut,
        detail: result.error === null ? null : `python3: ${result.error}`,
      };
    },
  };
}

/** The default pair of targets the fuzzer compares: the JavaScript backend and the Python one. */
export function defaultTargets(): FuzzTarget[] {
  return [jsTarget(), pyTarget()];
}
