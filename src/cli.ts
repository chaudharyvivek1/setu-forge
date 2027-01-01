#!/usr/bin/env node
/** setuc — the Setu compiler.
 *
 * One binary, three jobs (plan: `docs/setu-plan/00-overview/architecture.md`): compile, check and
 * explain. This module is the command surface of WP-047, "CLI: check, build, run, doc", and of
 * the `fmt` command of WP-048, "Formatter CLI and editor config":
 *
 *     setuc check <file.setu> [--format text|json|sarif]
 *     setuc build <file.setu> --target <target> [--out <path>]
 *     setuc run   <file.setu>
 *     setuc explain <file.setu>
  setuc duplicates <file.setu>
  setuc targets [--format text|json]
  setuc conformance <corpus-directory> [--targets <a,b,c>] [--format text|json]
 *     setuc fmt   <file.setu> [--check] [--write]
 *     setuc sir   <file.setu> [--passes <a,b,c>] [--verify|--no-verify] [--format text|json]
 *     setuc ledger add <ledger-file> --file <path> --check <name> [--span <span>] [--note <text>] [--id <id>]
 *     setuc ledger verify <ledger-file> <id> --check <name>
 *     setuc ledger status <ledger-file>
 *     setuc --version
 *     setuc --help
 *
 * The `sir` command is GAP-2: it wires the HIR to SIR lowering of `src/sir/lower.ts` (GAP-1) and
 * the SIR passes of `src/passes/` into the command surface. It prints the SIR text of
 * `src/sir/text.ts`, optionally after the named passes, and reports the diagnostics of the
 * front end, the HIR lowering, the SIR lowering and the verifier on stderr.
 *
 * The `ledger` command is WP-112, "Ledger: CLI to add and verify a line". It is the command
 * surface of the progress ledger of WP-111 (`process/ledger/`): `add` writes a planned line before
 * the edit, `verify` moves a line to verified only when the check it names is the check that ran,
 * and `status` prints the counts and whether the task can report done (LONG-016).
 *
 * `run(argv, io)` is pure in the sense the tests need: it takes argv and returns
 * `{ code, stdout, stderr }`, never calls `process.exit`, and never writes to the process streams.
 * Everything that touches the world — reading a source file, writing the `--out` file, making a
 * temporary directory and spawning `node` — goes through the `CliIo` it is given, which defaults
 * to the real filesystem and the real child process. A test can pass a fake `CliIo` and drive the
 * whole command surface with no disk and no process.
 *
 * ## The pipeline
 *
 * `check` runs the whole front end the compiler has today, in the order the passes run:
 *
 *     lex -> parse -> lower (CST to AST) -> resolveNames -> checkDeclarations + checkExpressions
 *         -> checkEffects
 *
 * and prints every diagnostic it collected, in that pass order, through the shared renderers of
 * `src/diagnostics/` (PASS-040): the text renderer by default, the JSON document with
 * `--format json`, the SARIF 2.1.0 log with `--format sarif`.
 *
 * `build` runs the same front end and then `lowerAst` (AST to HIR) and the target's backend:
 * `js` (`src/backend/js/emit.ts`), `py` (`src/backend/py/emit.ts`) or `ts`
 * (`src/backend/ts/emit.ts`). `run` builds JavaScript and runs it with node.
 *
 * `fmt` (WP-048, "Formatter CLI and editor config") is the one command that is not a build: it
 * runs the formatter of `src/frontend/formatter.ts` over the file and lays the source out in the
 * canonical style. It prints the formatted source by default, `--check` reports whether the file
 * is already formatted (a unified diff and exit 1 when it is not) and `--write` rewrites the file
 * in place. A file the parser cannot read is not formatted: the syntax diagnostics are printed
 * and the command exits 1, because a tree the parser recovered from has no canonical layout.
 *
 * ## Emission diagnostics and analysis diagnostics
 *
 * The diagnostics fall in two groups, the split `src/conformance/runner.ts` documents:
 *
 *   - *emission* — the passes that decide whether a module can be emitted: lex, parse, CST to
 *     AST, HIR lowering and the backend. An error here means there is no module.
 *   - *analysis* — name resolution (E30xx), the type checker (E40xx) and the effect check
 *     (E50xx). They report on a module the backend can already emit.
 *
 * The type checker of this build is still incomplete against the language (it does not widen
 * `int` to `float`, iterate a string, or model the prelude's `Some`/`None`/`Ok`/`Err`, for
 * example), so an analysis error must not turn a program the backend can emit into one the CLI
 * refuses to build. Therefore:
 *
 *   - `check` exits 1 when any diagnostic of either group is an error — that is its job.
 *   - `build` and `run` exit 1 only when an *emission* pass reported an error; an analysis error
 *     is printed and counted in the summary, and the output is still produced.
 *
 * ## Exit codes
 *
 *     0  success
 *     1  the command failed: error diagnostics, or a program that exited non-zero
 *     2  usage error: unknown command or option, missing argument, unreadable file
 *
 * Plan: WP-047 (CLI: check, build, run, doc), PASS-040 (diagnostic renderers).
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { emitJsModule } from "./backend/js/emit.js";
import { emitCppModule } from "./backend/cpp/emit.js";
import { emitCsModule } from "./backend/cs/emit.js";
import { emitDartModule } from "./backend/dart/emit.js";
import { emitGoModule } from "./backend/go/emit.js";
import { emitJavaModule } from "./backend/java/emit.js";
import { emitKotlinModule } from "./backend/kotlin/emit.js";
import { emitLuaModule } from "./backend/lua/emit.js";
import { emitPhpModule } from "./backend/php/emit.js";
import { emitPyModule } from "./backend/py/emit.js";
import { emitRubyModule } from "./backend/ruby/emit.js";
import { emitRustModule } from "./backend/rust/emit.js";
import { emitSqlModule } from "./backend/sql/emit.js";
import { emitSwiftModule } from "./backend/swift/emit.js";
import { emitWasmModule } from "./backend/wasm/emit.js";
import { emitZigModule } from "./backend/zig/emit.js";
import { emitTsModule } from "./backend/ts/emit.js";
import { SETUC_TOOL_NAME, buildDiagnosticJson, renderDiagnosticJson } from "./diagnostics/json.js";
import { fromDiagnostic, positionAt, type DiagnosticRecord } from "./diagnostics/record.js";
import { renderSarifLog } from "./diagnostics/sarif.js";
import { renderDiagnostics } from "./diagnostics/text.js";
import { checkEffects } from "./effects/check.js";
import {
  runFrontEnd,
  runFrontEndProgram,
  type FrontEndResult,
  type ProgramFrontEndResult,
  type ProgramModule,
} from "./build/pipeline.js";
import { renderCapabilitiesJson, renderCapabilitiesText } from "./build/capabilities.js";
import { formatMultiTargetReport, runMultiTargetDirectory } from "./conformance/multi-target.js";
import { checkDuplicates } from "./duplicates/check.js";
import { emitJsProgram, jsFilePathOfModuleId } from "./backend/js/modules.js";
import type { GenericParam, Item, Param, SourceFile, Type } from "./frontend/ast.js";
import { lower as lowerCstToAst } from "./frontend/cst-to-ast.js";
import { format } from "./frontend/formatter.js";
import { lex } from "./frontend/lexer.js";
import { resolveImportFile, resolveModuleSpec } from "./frontend/module-graph.js";
import { resolveNames } from "./frontend/name-resolution.js";
import { parse } from "./frontend/parser.js";
import type { Diagnostic } from "./frontend/token.js";
import type { HirModule } from "./hir/hir.js";
import {
  LEDGER_SPAN_WHOLE_FILE,
  LEDGER_STATUSES,
  emptyLedger,
  isValidSpan,
  type LedgerEntry,
  type LedgerStatus,
  type ProgressLedger,
} from "../process/ledger/format.js";
import {
  LedgerError,
  canReportDone,
  markVerified,
  parseLedger,
  validate,
  writeLedger,
  type LedgerIssue,
} from "../process/ledger/writer.js";
import {
  PASS_NAMES,
  lowerAndOptimise,
  lowerHirToSir,
  type LowerDiagnostic,
  type PassName,
} from "./sir/lower.js";
import { printModule } from "./sir/text.js";
import { THREAD_COUNT_ENV, recordedThreadCount, resetThreadCount, resolveThreadCount, setThreadCount } from "./stdlib/sync/threads.js";
import { checkExpressions } from "./typecheck/check.js";
import { checkDeclarations } from "./typecheck/decls.js";
import { compareTypeCheckDiagnostics } from "./typecheck/diagnostics.js";

/** The compiler's version, read from `package.json` (two levels above `dist/src/cli.js`) so a
 *  release bump is one edit, not two — `setuc --version` used to say 0.0.1 while the package
 *  said 0.0.2 (audit finding A-1). The fallback is only for a build with no `package.json`. */
function readVersion(): string {
  try {
    const text = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && "version" in parsed) {
      const version = (parsed as { version?: unknown }).version;
      if (typeof version === "string" && version.length > 0) return version;
    }
  } catch {
    // fall through to the fallback below
  }
  return "0.0.0";
}

export const SETUC_VERSION: string = readVersion();

export const USAGE = `setuc — the Setu compiler

Usage:
  setuc --version
  setuc --help
  setuc check <file.setu> [--format text|json|sarif]
  setuc build <file.setu> --target <target> [--out <path>]
  setuc run <file.setu> [-t <n>]
  setuc explain <file.setu>
  setuc duplicates <file.setu>
  setuc fmt <file.setu> [--check] [--write]
  setuc sir <file.setu> [--passes <a,b,c>] [--verify|--no-verify] [--format text|json]
  setuc ledger add <ledger-file> --file <path> --check <name> [--span <span>] [--note <text>] [--id <id>]
  setuc ledger verify <ledger-file> <id> --check <name>
  setuc ledger status <ledger-file>

Commands:
  check    Run the front end (lex, parse, lower, name resolution, type check, effects) and print
           the diagnostics. The text renderer is the default; --format json prints the diagnostic
           document and --format sarif prints a SARIF 2.1.0 log.
  build    Emit the target source to stdout, or to --out <path>, and print a one-line summary.
           The target is required. Targets: js, py, ts, java, go, rust, cs, cpp, swift,
           kotlin, wasm, sql, php, ruby, lua, dart, zig.
  run      Build JavaScript and run it with node. The program's stdout and stderr are forwarded
           and the command exits with the program's exit code. -t <n> (long form --threads <n>)
           sets the size of the std.sync thread pool: a whole number from 1 to 8; without it the
           pool is sized to the available CPU count. Any other value is a usage error (exit 2).
  explain  Print a compact JSON description of the module: its items and their types.
  conformance  Run the conformance corpus on the targets the runner registers (js and py run,
           ts is compile-only) and print, per target, how many cases ran, passed, failed and
           were skipped, with the skip reason. --targets <a,b,c> narrows the list; --format
           json prints the whole report as one document.
  targets  Print what each build target can do today: its evidence level (runtime-verified,
           compile-only, toolchain-checked, structural-only), the toolchain that runs its
           output and the known limit.
           --format json prints one versioned document (schemaVersion 1).
  duplicates  Print the duplicate-helper report: module-level functions with the same body, or
           the same name shape (parse_a / parse_b). A report, not a diagnostic: exit 0 when the
           file checks clean, 1 when it does not.
  fmt      Lay the file out in the canonical Setu style and print the result. --check prints a
           diff and exits 1 when the file is not formatted; --write rewrites the file in place.
  sir      Lower the file to SIR (HIR to SIR) and print the SIR text. --passes <a,b,c> runs the
           named SIR passes in order (const-fold, cse, dce, drop, match-lower, escape, loop-opt,
           inline); --verify, the default, runs the SIR verifier on the lowered module and
           --no-verify turns that off (a pass always verifies the module it returns). --format
           json prints one JSON document: the SIR text, the passes that ran and the diagnostics.
  ledger   The progress ledger of a long task (LONG-016): one line per intended change, in
           \`id | file | span | check | status | note\`. Three subcommands:
             add     Append a planned line. --file and --check are required; --span defaults to
                     \`*\` (the whole file) and --note to none. --id sets the line id, and the
                     default is the next free \`L<n>\`. A ledger file that does not exist yet is
                     created.
             verify  Move one line to verified. --check is the name of the check that ran; it
                     must be the check the line names, or the command exits 1 and changes
                     nothing. The line must be applied.
             status  Print the count of lines in each status and whether the task can report
                     done. Exits 0 when it can and 1 when it cannot, with the issues on stdout.

Exit codes:
  0  success
  1  the command failed: error diagnostics, a program that exited non-zero, or a ledger that
     cannot make the move asked of it
  2  usage error: unknown command or option, missing argument, unreadable file

Diagnostics:
  An error from an emission pass (lex, parse, CST to AST, HIR, backend) blocks build and run:
  nothing is emitted and the exit code is 1. An error from an analysis pass (name resolution,
  type check, effects) is reported and counted but does not block them, because the type checker
  of this build is incomplete. check exits 1 on an error diagnostic from either group.
`;

/** The result of one command line invocation. */
export interface CliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The output formats `check` can print. */
export type DiagnosticFormat = "text" | "json" | "sarif";

/** Every format `--format` accepts, in the order the usage names them. */
export const DIAGNOSTIC_FORMATS: readonly DiagnosticFormat[] = ["text", "json", "sarif"];

/** The targets `build` can emit. */
export type Target =
  | "js"
  | "py"
  | "ts"
  | "java"
  | "go"
  | "rust"
  | "cs"
  | "cpp"
  | "swift"
  | "kotlin"
  | "wasm"
  | "sql"
  | "php"
  | "ruby"
  | "lua"
  | "dart"
  | "zig";

/** Every target `--target` accepts, in the order the usage names them. */
export const TARGETS: readonly Target[] = [
  "js",
  "py",
  "ts",
  "java",
  "go",
  "rust",
  "cs",
  "cpp",
  "swift",
  "kotlin",
  "wasm",
  "sql",
  "php",
  "ruby",
  "lua",
  "dart",
  "zig",
];

/** The output formats `sir` can print. */
export type SirFormat = "text" | "json";

/** Every format `sir --format` accepts, in the order the usage names them. */
export const SIR_FORMATS: readonly SirFormat[] = ["text", "json"];

/** Every SIR pass `sir --passes` accepts, in the order the usage names them. */
export const SIR_PASSES: readonly PassName[] = PASS_NAMES;

/** How long a `run` program may execute before it is stopped, in milliseconds. */
export const RUN_TIMEOUT_MS = 10_000;

// ---- the world the CLI touches ----------------------------------------------------------------

/** What one `node <module>` run printed and how it exited. */
export interface NodeRunResult {
  readonly stdout: string;
  readonly stderr: string;
  /** The exit code, or `null` when the process did not exit on its own. */
  readonly exitCode: number | null;
  /** True when the program ran past the timeout and was stopped. */
  readonly timedOut: boolean;
  /** The message of a spawn error, or `null`. */
  readonly error: string | null;
}

/** Everything the CLI needs from the world outside the compiler. The default implementation is
 *  `defaultIo`; a test passes its own to run the commands with no disk and no process. */
export interface CliIo {
  /** Read a source file as UTF-8 text. Throws when the file cannot be read. */
  readFile(path: string): string;
  /** Write a file as UTF-8 text, creating its parent directories. */
  writeFile(path: string, content: string): void;
  /** Stable identity for existing files, including aliases. Optional for virtual filesystems. */
  fileIdentity?(path: string): string | undefined;
  /** Make a fresh temporary directory and return its path. */
  makeTempDir(): string;
  /** Remove a directory the CLI made, with its contents. */
  removeDir(path: string): void;
  /** Run one emitted module with node. */
  runNode(modulePath: string): NodeRunResult;
}

/** The real filesystem and the real node binary. */
/** The child environment of `setuc run`: the thread count is exported only when a flag recorded one. */
function envWithThreadCount(): NodeJS.ProcessEnv {
  const recorded = recordedThreadCount();
  return recorded === undefined ? { ...process.env } : { ...process.env, [THREAD_COUNT_ENV]: String(recorded) };
}

export const defaultIo: CliIo = {
  readFile(path: string): string {
    return readFileSync(path, "utf8");
  },
  writeFile(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
  },
  fileIdentity(path: string) {
    const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
    return stat && stat.ino !== 0n ? stat.dev + ":" + stat.ino : undefined;
  },
  makeTempDir(): string {
    return mkdtempSync(join(tmpdir(), "setuc-run-"));
  },
  removeDir(path: string): void {
    rmSync(path, { recursive: true, force: true });
  },
  runNode(modulePath: string): NodeRunResult {
    // The program runs in a child process, so the thread count has to cross the boundary with
    // it (WP-5.2.4): `activeThreadCount()` in the child reads this variable back.
    const spawned = spawnSync(process.execPath, [modulePath], {
      encoding: "utf8",
      timeout: RUN_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      env: envWithThreadCount(),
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
  },
};

// ---- the pipeline -----------------------------------------------------------------------------

/** Count the diagnostics of each severity. */
export interface DiagnosticCounts {
  readonly total: number;
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
}

function countDiagnostics(diagnostics: readonly Diagnostic[]): DiagnosticCounts {
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === "error") errors += 1;
    else if (diagnostic.severity === "warning") warnings += 1;
    else infos += 1;
  }
  return { total: diagnostics.length, errors, warnings, infos };
}

/** The result of the whole front end over one source text: `check` and `explain` work on this. */
export interface AnalysisResult {
  /** The lowered file, the AST every analysis pass ran on. */
  readonly ast: SourceFile;
  /** Every diagnostic, in pass order: lex, parse, lower, name resolution, type check, effects. */
  readonly diagnostics: readonly Diagnostic[];
  /** The diagnostics of the passes that decide whether a module can be emitted: lex, parse and
   *  the CST to AST lowering. */
  readonly emissionDiagnostics: readonly Diagnostic[];
  /** The diagnostics of the analysis passes: name resolution, type check, effects. */
  readonly analysisDiagnostics: readonly Diagnostic[];
  readonly counts: DiagnosticCounts;
  /** True when no diagnostic of either group is an error. */
  readonly ok: boolean;
  /** True when an emission pass reported an error, so there is no module to emit. */
  readonly blocked: boolean;
}

/** Run the front end over one source text: lex, parse, lower, resolve names, type check, check
 *  exhaustiveness and effects. Every pass runs on what the one before it produced, so the result
 *  holds the whole cascade, in pass order.
 *
 *  The cascade itself lives in one place — `runFrontEnd` in `src/build/pipeline.ts` — so the CLI
 *  and the library drivers cannot drift apart (audit finding A-2). */
export function analyzeSource(source: string): AnalysisResult {
  return toAnalysis(runFrontEnd(source));
}

/** Turn one module's front-end result into an `AnalysisResult` (the counts and the two flags). */
function toAnalysis(front: FrontEndResult): AnalysisResult {
  const counts = countDiagnostics(front.diagnostics);
  return {
    ast: front.ast,
    diagnostics: front.diagnostics,
    emissionDiagnostics: front.emissionDiagnostics,
    analysisDiagnostics: front.analysisDiagnostics,
    counts,
    ok: counts.errors === 0,
    blocked: front.blocked,
  };
}

/** One module of a program the CLI analysed: the module, its source and its analysis. */
export interface AnalysedModule {
  readonly module: ProgramModule;
  readonly analysis: AnalysisResult;
}

/** The analysis of a program: the entry module and every module it imports, each analysed with
 *  its imports resolved (A-11, A-07a). The entry module is `modules[0]`. */
export interface ProgramAnalysis {
  readonly modules: readonly AnalysedModule[];
  readonly entry: AnalysedModule;
  /** True when no module of the program reported an error. */
  readonly ok: boolean;
}

/** Analyse a program: one source text, the file it was read from, and how to read another file.
 *
 * An import path is resolved to the module file beside the importing file (`import "math"` is
 * `math.setu` in the same directory) and that file is read through `readFile`. A file that
 * cannot be read is not an error of this function: the import is reported as E3005 by the front
 * end of the module that writes it. With no `file` or no `readFile` every import is unresolved
 * in the same way. */
export function analyzeProgram(
  source: string,
  options: { readonly file?: string; readonly readFile?: (path: string) => string | undefined } = {},
): ProgramAnalysis {
  const program = runFrontEndProgram(source, options);
  const modules = program.modules.map((module) => ({
    module,
    analysis: toAnalysis(module.frontEnd),
  }));
  const entry = modules[0];
  if (entry === undefined) throw new Error("analyzeProgram: the program has no modules");
  return { modules, entry, ok: modules.every((one) => one.analysis.ok) };
}

/** Read a file for the import loader: its text, or `undefined` when it cannot be read. */
function optionalReader(io: CliIo): (path: string) => string | undefined {
  return (path) => {
    try {
      return io.readFile(path);
    } catch {
      return undefined;
    }
  };
}

/** The diagnostics of every module of a program, as records, and the source text of each file,
 *  so a diagnostic is rendered against the source it was reported in. */
function programRecords(
  modules: readonly AnalysedModule[],
  entryFile: string,
  entrySource: string,
): { readonly records: DiagnosticRecord[]; readonly sources: Record<string, string> } {
  const records: DiagnosticRecord[] = [];
  const sources: Record<string, string> = {};
  for (const analysed of modules) {
    const file = analysed.module.file ?? entryFile;
    const source = analysed.module.file === null ? entrySource : analysed.module.source;
    records.push(...toRecords(analysed.analysis.diagnostics, file, source));
    sources[file] = source;
  }
  return { records, sources };
}

/** The result of one target's backend over one source text: `build` and `run` work on this. */
export interface EmitResult {
  /** The target that was emitted. */
  readonly target: Target;
  /** The emitted source, verbatim. Empty when the build was blocked. */
  readonly code: string;
  /** Every diagnostic, in pass order: lex, parse, lower, name resolution, type check, effects,
   *  HIR lowering, backend. */
  readonly diagnostics: readonly Diagnostic[];
  /** The diagnostics of the emission passes: lex, parse, CST to AST, HIR, backend. */
  readonly emissionDiagnostics: readonly Diagnostic[];
  readonly counts: DiagnosticCounts;
  /** True when no diagnostic of either group is an error. */
  readonly ok: boolean;
  /** True when an emission pass reported an error: there is no module to emit. */
  readonly blocked: boolean;
}

/** Emit one source text for one target: the front end, then the HIR lowering and the backend. */
export function emitSource(source: string, target: Target): EmitResult {
  return emitFront(runFrontEnd(source), target);
}

/** Emit one module for one target from its front-end result: the HIR lowering is already done, so
 *  this is the backend alone. `emitSource` and the multi-module `build`/`run` share it. */
function emitFront(front: FrontEndResult, target: Target): EmitResult {
  const emitted = emitFor(target, front.hir);

  const emissionDiagnostics: Diagnostic[] = [...front.emissionDiagnostics, ...emitted.diagnostics];
  const diagnostics: Diagnostic[] = [
    ...front.emissionDiagnostics,
    ...front.analysisDiagnostics,
    ...emitted.diagnostics,
  ];
  const counts = countDiagnostics(diagnostics);
  const blocked = countDiagnostics(emissionDiagnostics).errors > 0;
  return {
    target,
    code: blocked ? "" : emitted.code,
    diagnostics,
    emissionDiagnostics,
    counts,
    ok: counts.errors === 0,
    blocked,
  };
}

/** The emitter of every target (audit backlog A-05: `build --target` accepts all 17 emitters,
 *  not just the three the conformance corpus runs). */
const EMITTERS: Readonly<
  Record<Target, (module: HirModule) => { code: string; diagnostics: readonly Diagnostic[] }>
> = {
  js: (m) => emitJsModule(m),
  py: (m) => emitPyModule(m),
  ts: (m) => emitTsModule(m),
  java: (m) => emitJavaModule(m),
  go: (m) => emitGoModule(m),
  rust: (m) => emitRustModule(m),
  cs: (m) => emitCsModule(m),
  cpp: (m) => emitCppModule(m),
  swift: (m) => emitSwiftModule(m),
  kotlin: (m) => emitKotlinModule(m),
  wasm: (m) => emitWasmModule(m),
  sql: (m) => emitSqlModule(m),
  php: (m) => emitPhpModule(m),
  ruby: (m) => emitRubyModule(m),
  lua: (m) => emitLuaModule(m),
  dart: (m) => emitDartModule(m),
  zig: (m) => emitZigModule(m),
};

/** The backend of one target. */
function emitFor(target: Target, module: HirModule): { code: string; diagnostics: readonly Diagnostic[] } {
  return EMITTERS[target](module);
}

/** Lift a pass's diagnostics to the shared record shape, against the file and its source text. */
function toRecords(
  diagnostics: readonly Diagnostic[],
  file: string,
  source: string,
): DiagnosticRecord[] {
  return diagnostics.map((diagnostic) => fromDiagnostic(diagnostic, file, source));
}

// ---- explain: the inline module description ---------------------------------------------------

/** One item of a module description. The summary package of `process/summary/` is the planned source
 *  of this shape; until it lands, `describeModule` builds the description inline from the AST. */
export type ModuleDescriptionItem =
  | { readonly kind: "module"; readonly name: string; readonly line: number }
  | { readonly kind: "import"; readonly path: string; readonly alias: string | null; readonly line: number }
  | {
      readonly kind: "fn";
      readonly name: string;
      readonly exported: boolean;
      readonly async: boolean;
      readonly signature: string;
      readonly effects: readonly string[];
      readonly line: number;
    }
  | { readonly kind: "struct"; readonly name: string; readonly fields: readonly string[]; readonly line: number }
  | { readonly kind: "enum"; readonly name: string; readonly variants: readonly string[]; readonly line: number }
  | { readonly kind: "trait"; readonly name: string; readonly methods: readonly string[]; readonly line: number }
  | {
      readonly kind: "impl";
      readonly name: string;
      readonly forType: string | null;
      readonly methods: readonly string[];
      readonly line: number;
    }
  | { readonly kind: "typeAlias"; readonly name: string; readonly type: string; readonly line: number }
  | { readonly kind: "const"; readonly name: string; readonly line: number }
  | { readonly kind: "agent"; readonly name: string; readonly items: readonly string[]; readonly line: number }
  | { readonly kind: "macro"; readonly name: string; readonly params: readonly string[]; readonly line: number }
  | { readonly kind: "stmt"; readonly text: string; readonly line: number };

/** The compact JSON description `setuc explain` prints. */
export interface ModuleDescription {
  readonly schemaVersion: number;
  readonly tool: { readonly name: string; readonly version: string };
  /** The file the description was built from, as it was given on the command line. */
  readonly file: string;
  /** The name of the `module` declaration, or `null` when the file has none. */
  readonly module: string | null;
  /** One entry per module-level item, in source order. */
  readonly items: readonly ModuleDescriptionItem[];
  /** How many diagnostics the front end reported; `explain` prints no description when one of
   *  them is an error, so this is 0 on a description it printed. */
  readonly diagnostics: number;
}

/** The schema version of the module description document. */
export const MODULE_DESCRIPTION_SCHEMA_VERSION = 1;

/** Render a type expression the way the source spelled it. */
export function renderAstType(type: Type): string {
  if (type.kind === "typeRef") {
    if (type.args.length === 0) return type.name;
    return `${type.name}[${type.args.map(renderAstType).join(", ")}]`;
  }
  if (type.kind === "typeUnion") return `${renderAstType(type.left)} | ${renderAstType(type.right)}`;
  if (type.kind === "typeOptional") return `${renderAstType(type.inner)}?`;
  return `fn(${type.params.map(renderAstType).join(", ")}) -> ${renderAstType(type.result)}`;
}

/** `[T: Bound, U]` for a declaration's generic parameters, or the empty string. */
function renderGenerics(generics: readonly { readonly name: string; readonly bound: string | null }[]): string {
  if (generics.length === 0) return "";
  const names = generics.map((generic) =>
    generic.bound === null ? generic.name : `${generic.name}: ${generic.bound}`,
  );
  return `[${names.join(", ")}]`;
}

/** What a function signature needs: a name, parameters and a return type. A function declaration,
 *  a trait method signature and an agent task all have it. */
interface CallableShape {
  readonly name: string;
  readonly params: readonly Param[];
  readonly returnType: Type;
  readonly generics?: readonly GenericParam[];
}

/** The signature of one callable: `fn name[G](a: int) -> int`. */
function fnSignature(decl: CallableShape): string {
  const generics = decl.generics === undefined ? "" : renderGenerics(decl.generics);
  const params = decl.params.map(
    (param) => `${param.name}: ${param.type === null ? "?" : renderAstType(param.type)}`,
  );
  return `fn ${decl.name}${generics}(${params.join(", ")}) -> ${renderAstType(decl.returnType)}`;
}

/** A short, single-line excerpt of the source between two byte offsets. */
function sourceExcerpt(source: string, start: number, end: number): string {
  const bytes = Buffer.from(source, "utf8").subarray(start, end).toString("utf8");
  const flat = bytes.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 57)}...` : flat;
}

/** Describe one module-level item. */
function describeItem(item: Item, source: string): ModuleDescriptionItem {
  const line = positionAt(source, item.span.start).line;
  switch (item.kind) {
    case "moduleDecl":
      return { kind: "module", name: item.name, line };
    case "importDecl":
      return { kind: "import", path: item.path, alias: item.alias, line };
    case "fnDecl":
      return {
        kind: "fn",
        name: item.name,
        exported: item.exported,
        async: item.async,
        signature: fnSignature(item),
        effects: [...item.effects],
        line,
      };
    case "structDecl":
      return {
        kind: "struct",
        name: item.name,
        fields: item.fields.map((field) => `${field.name}: ${renderAstType(field.type)}`),
        line,
      };
    case "enumDecl":
      return {
        kind: "enum",
        name: item.name,
        variants: item.variants.map((variant) =>
          variant.payload.length === 0
            ? variant.name
            : `${variant.name}(${variant.payload.map(renderAstType).join(", ")})`,
        ),
        line,
      };
    case "traitDecl":
      return {
        kind: "trait",
        name: item.name,
        methods: item.signatures.map(fnSignature),
        line,
      };
    case "implDecl":
      return {
        kind: "impl",
        name: item.name,
        forType: item.forType === null ? null : renderAstType(item.forType),
        methods: item.methods.map(fnSignature),
        line,
      };
    case "typeAlias":
      return { kind: "typeAlias", name: item.name, type: renderAstType(item.type), line };
    case "constDecl":
      return { kind: "const", name: item.name, line };
    case "agentDecl":
      return {
        kind: "agent",
        name: item.name,
        items: item.items.map((member) =>
          member.kind === "fnDecl" || member.kind === "taskDecl"
            ? fnSignature(member)
            : `${member.name}: ${member.value.kind}`,
        ),
        line,
      };
    case "macroDecl":
      return { kind: "macro", name: item.name, params: [...item.params], line };
    default:
      return { kind: "stmt", text: sourceExcerpt(source, item.span.start, item.span.end), line };
  }
}

/** Build the compact description of one module from its AST. Pure: same source, same document. */
export function describeModule(ast: SourceFile, source: string, file: string): ModuleDescription {
  const items = ast.items.map((item) => describeItem(item, source));
  const moduleItem = ast.items.find((item) => item.kind === "moduleDecl");
  return {
    schemaVersion: MODULE_DESCRIPTION_SCHEMA_VERSION,
    tool: { name: SETUC_TOOL_NAME, version: SETUC_VERSION },
    file,
    module: moduleItem !== undefined && moduleItem.kind === "moduleDecl" ? moduleItem.name : null,
    items,
    diagnostics: 0,
  };
}

// ---- argument parsing -------------------------------------------------------------------------

/** One option a command accepts. */
interface OptionSpec {
  readonly name: string;
  /** True when the option takes a value: `--name value` or `--name=value`. */
  readonly takesValue: boolean;
  /** The one-letter form, without the dash: `short: "t"` also accepts `-t`. Optional. */
  readonly short?: string;
}

type ParsedArgs =
  | {
      readonly ok: true;
      readonly positional: readonly string[];
      readonly options: ReadonlyMap<string, string>;
    }
  | { readonly ok: false; readonly message: string };

/** Parse argv against the options one command accepts. An unknown option, an option without its
 *  value or a second positional argument is an error. */
function parseArgs(argv: readonly string[], specs: readonly OptionSpec[]): ParsedArgs {
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (!arg.startsWith("-") || arg === "-") {
      positional.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const name = equals === -1 ? arg : arg.slice(0, equals);
    const spec = specs.find(
      (candidate) => `--${candidate.name}` === name || (candidate.short !== undefined && `-${candidate.short}` === name),
    );
    if (spec === undefined) return { ok: false, message: `unknown option '${arg}'` };
    if (!spec.takesValue) {
      if (equals !== -1) return { ok: false, message: `option '${name}' takes no value` };
      options.set(spec.name, "");
      continue;
    }
    if (equals !== -1) {
      const value = arg.slice(equals + 1);
      if (value === "") return { ok: false, message: `option '${name}' needs a value` };
      options.set(spec.name, value);
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value === "" || value.startsWith("--")) {
      return { ok: false, message: `option '${name}' needs a value` };
    }
    options.set(spec.name, value);
    index += 1;
  }
  return { ok: true, positional, options };
}

/** The one `<file>` a command takes, or the usage error to report. */
function singleFile(command: string, positional: readonly string[]): string | { readonly error: string } {
  const file = positional[0];
  if (file === undefined) return { error: `setuc ${command}: missing <file>` };
  if (positional.length > 1) {
    return { error: `setuc ${command}: unexpected argument '${positional[1] ?? ""}'` };
  }
  return file;
}

function usageError(message: string): CliResult {
  return { code: 2, stdout: "", stderr: `${message}\n` };
}

/** Read a source file, or return the usage error for one that cannot be read. */
function readSource(
  command: string,
  file: string,
  io: CliIo,
): string | { readonly error: string } {
  try {
    return io.readFile(file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { error: `setuc ${command}: cannot read '${file}': ${reason}` };
  }
}

function isErrorResult(value: string | { readonly error: string }): value is { readonly error: string } {
  return typeof value !== "string";
}

// ---- the commands -----------------------------------------------------------------------------

function runCheck(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [{ name: "format", takesValue: true }]);
  if (!parsed.ok) return usageError(`setuc check: ${parsed.message}`);
  const file = singleFile("check", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const format = parsed.options.get("format") ?? "text";
  if (!isDiagnosticFormat(format)) {
    return usageError(
      `setuc check: unknown format '${format}' (expected ${DIAGNOSTIC_FORMATS.join(", ")})`,
    );
  }

  const source = readSource("check", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  // The imports of the module are resolved to the files beside it (A-11, A-07a), so `check` sees
  // the same program `run` does. A single-module program is the same analysis it always was.
  const analysis = analyzeProgram(source, { file, readFile: optionalReader(io) });
  const { records, sources } = programRecords(analysis.modules, file, source);
  const stdout = renderCheckOutput(records, format, file, sources);
  return { code: analysis.ok ? 0 : 1, stdout, stderr: "" };
}

function isDiagnosticFormat(value: string): value is DiagnosticFormat {
  return (DIAGNOSTIC_FORMATS as readonly string[]).includes(value);
}

function isTarget(value: string): value is Target {
  return (TARGETS as readonly string[]).includes(value);
}

/** Render the diagnostics of `check` in the requested format. `sources` is the source text of
 *  every file a diagnostic was reported in (the entry module, and the modules it imports). */
function renderCheckOutput(
  records: readonly DiagnosticRecord[],
  format: DiagnosticFormat,
  file: string,
  sources: Readonly<Record<string, string>>,
): string {
  if (format === "json") {
    return renderDiagnosticJson(records, { pretty: true, toolVersion: SETUC_VERSION });
  }
  if (format === "sarif") {
    return renderSarifLog(records, { pretty: true, toolVersion: SETUC_VERSION, sources });
  }
  if (records.length === 0) return `setuc check: ${file}: ok (0 diagnostics)\n`;
  return renderDiagnostics(records, sources);
}

/** The result of emitting a whole program on the JavaScript target: one file per module, keyed by
 *  the package-relative path of the file (`main.mjs`, `lib/math.mjs`). */
export interface ProgramEmitResult {
  readonly files: ReadonlyMap<string, string>;
  readonly diagnostics: readonly Diagnostic[];
  readonly counts: DiagnosticCounts;
  /** True when any module failed an emission pass, including the front end. */
  readonly blocked: boolean;
}

/** Emit a program on the JavaScript target: one `.mjs` per module, with the imports rewritten to
 *  the files the layout gives them (WP-028, `emitJsProgram`). The JavaScript target is the one
 *  target with a multi-module layout; a program of one module is the single-module emit. */
export function emitJsProgramOf(modules: readonly AnalysedModule[]): ProgramEmitResult {
  const fileById = new Map(modules.map(({ module }) => [module.id, module.file]));
  const idByFile = new Map(modules.map(({ module }) => [module.file, module.id]));
  const result = emitJsProgram(
    modules.map((one) => ({ id: one.module.id, module: one.module.frontEnd.hir })),
    {
      runtime: "inline",
      resolveImport(from, spec) {
        const file = fileById.get(from);
        if (file == null) return resolveModuleSpec(spec)?.modulePath ?? null;
        const target = resolveImportFile(spec, file);
        return target === null ? null : idByFile.get(target) ?? null;
      },
    },
  );
  const counts = countDiagnostics(result.diagnostics);
  // Front-end errors are rendered by programDiagnosticText with their original file.
  const blocked = counts.errors > 0 || modules.some(one => one.analysis.blocked);
  return {
    files: blocked ? new Map<string, string>() : result.files,
    diagnostics: result.diagnostics,
    counts,
    blocked,
  };
}

/** The emitted file of a module of the program: the layout path of its module id (`main.mjs`),
 *  or `null` when the id names no file. */
function emittedFileOf(module: ProgramModule): string | null {
  return jsFilePathOfModuleId(module.id);
}

/** The diagnostics of a whole program as rendered text: every module's front-end diagnostics,
 *  against the source they were reported in, then the backend's own. */
function programDiagnosticText(
  program: ProgramAnalysis,
  emitted: ProgramEmitResult,
  file: string,
): string {
  const entryFile = program.entry.module.file ?? file;
  const records: DiagnosticRecord[] = [];
  const sources: Record<string, string> = {};
  for (const analysed of program.modules) {
    const name = analysed.module.file ?? entryFile;
    records.push(...toRecords(analysed.analysis.diagnostics, name, analysed.module.source));
    sources[name] = analysed.module.source;
  }
  // The backend's diagnostics carry the span of the module they were reported in; they are
  // rendered against the entry module's source (the common case is that they are the entry's).
  records.push(...toRecords(emitted.diagnostics, entryFile, program.entry.module.source));
  return records.length === 0 ? "" : renderDiagnostics(records, sources);
}

/** How many errors the front end of a whole program and its backend reported. */
function programErrorCount(program: ProgramAnalysis, emitted: ProgramEmitResult): number {
  let errors = emitted.counts.errors;
  for (const analysed of program.modules) errors += analysed.analysis.counts.errors;
  return errors;
}

/** Check the whole output plan before the first write. Normalize relative paths and
 *  compare existing files by identity so hard links and symlinks to an input are covered. */
function checkOutputPlan(program: ProgramAnalysis, paths: readonly string[], io: CliIo): void {
  const claimed = new Map<string, string>();
  const keys = (path: string): string[] => {
    const absolute = resolve(path);
    const id = io.fileIdentity?.(path);
    const name = process.platform === "win32" ? absolute.toLowerCase() : absolute;
    return id === undefined ? [name] : [name, "file:" + id];
  };
  for (const { module } of program.modules) {
    if (module.file === null) continue;
    for (const key of keys(module.file)) claimed.set(key, "source " + module.file);
  }
  for (const path of paths) {
    for (const key of keys(path)) {
      const previous = claimed.get(key);
      if (previous !== undefined) throw new Error(`output collision: '${path}' would overwrite ${previous}`);
      claimed.set(key, "output " + path);
    }
  }
}

/** `build --target js` for a program of more than one module: one `.mjs` per module, the entry
 *  module at `--out` and every imported module beside it at the path the layout gives it, so the
 *  emitted import specifiers resolve. */
function buildProgram(
  program: ProgramAnalysis,
  file: string,
  out: string | undefined,
  io: CliIo,
): CliResult {
  const emitted = emitJsProgramOf(program.modules);
  const diagnosticText = programDiagnosticText(program, emitted, file);
  const errors = programErrorCount(program, emitted);
  if (emitted.blocked) {
    return {
      code: 1,
      stdout: "",
      stderr: `${diagnosticText}setuc build: ${file}: ${errors} error(s) in the emission passes; no js output written\n`,
    };
  }
  if (out === undefined) {
    return {
      code: 2,
      stdout: "",
      stderr:
        `${diagnosticText}setuc build: ${file}: the program has ${program.modules.length} modules, so it is one file per module; pass --out <file> for the entry module\n`,
    };
  }
  const entryLayout = emittedFileOf(program.entry.module) ?? "main.mjs";
  const plan = [...emitted.files].map(([layout, code]) => ({
    path: layout === entryLayout ? out : join(dirname(out), relative(dirname(entryLayout), layout)),
    code,
  }));
  const written = plan.map(item => item.path);
  try {
    checkOutputPlan(program, written, io);
    for (const { path, code } of plan) io.writeFile(path, code);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      code: 1,
      stdout: "",
      stderr: `${diagnosticText}setuc build: cannot write '${out}': ${reason}\n`,
    };
  }
  const summary = `setuc build: js -> ${out} (${program.modules.length} modules, ${program.modules.length} files)\n`;
  const others = written.filter((path) => path !== out).map((path) => `setuc build: wrote ${path}\n`);
  return { code: 0, stdout: `${summary}${others.join("")}`, stderr: diagnosticText };
}

function runBuild(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [
    { name: "target", takesValue: true },
    { name: "out", takesValue: true },
  ]);
  if (!parsed.ok) return usageError(`setuc build: ${parsed.message}`);
  const file = singleFile("build", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const target = parsed.options.get("target");
  if (target === undefined) {
    return usageError(`setuc build: missing --target (expected ${TARGETS.join(", ")})`);
  }
  if (!isTarget(target)) {
    return usageError(`setuc build: unknown target '${target}' (expected ${TARGETS.join(", ")})`);
  }
  const out = parsed.options.get("out");

  const source = readSource("build", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  // A program of more than one module is emitted as one file per module, on the JavaScript
  // target, which is the target that has a multi-module layout (WP-028, A-07a).
  const program = analyzeProgram(source, { file, readFile: optionalReader(io) });
  if (target === "js" && program.modules.length > 1) return buildProgram(program, file, out, io);

  const emitted = emitFront(program.entry.module.frontEnd, target);
  const records = toRecords(emitted.diagnostics, file, source);
  const diagnosticText = records.length === 0 ? "" : renderDiagnostics(records, { [file]: source });

  if (emitted.blocked) {
    return {
      code: 1,
      stdout: "",
      stderr: `${diagnosticText}setuc build: ${file}: ${emitted.counts.errors} error(s) in the emission passes; no ${target} output written\n`,
    };
  }

  const summary = `setuc build: ${target} -> ${out ?? "stdout"} (${emitted.counts.total} diagnostics: ${emitted.counts.errors} errors, ${emitted.counts.warnings} warnings)\n`;
  if (out === undefined) {
    // The emitted source owns stdout; the summary and the diagnostics go to stderr.
    return { code: 0, stdout: emitted.code, stderr: `${diagnosticText}${summary}` };
  }
  try {
    checkOutputPlan(program, [out], io);
    io.writeFile(out, emitted.code);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      code: 1,
      stdout: "",
      stderr: `${diagnosticText}setuc build: cannot write '${out}': ${reason}\n`,
    };
  }
  return { code: 0, stdout: summary, stderr: diagnosticText };
}

function runProgram(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [{ name: "threads", short: "t", takesValue: true }]);
  if (!parsed.ok) return usageError(`setuc run: ${parsed.message}`);
  const file = singleFile("run", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  // The thread count of the std.sync pool (WP-5.2.4): -t <n> / --threads <n>, a whole number
  // from 1 to 8. A bad value is the usage error (exit 2), never a throw and never a clamp; no
  // flag at all is the CPU-count default of WP-5.2.3 (a logical, available CPU count).
  resetThreadCount();
  const rawThreads = parsed.options.get("threads");
  if (rawThreads !== undefined) {
    const threads = resolveThreadCount(rawThreads);
    if (threads.tag === "err") return usageError(`setuc run: ${threads.error.message}`);
    setThreadCount(threads.value);
  }

  const source = readSource("run", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  const program = analyzeProgram(source, { file, readFile: optionalReader(io) });
  if (program.modules.length > 1) return runProgramOf(program, file, io);

  const emitted = emitFront(program.entry.module.frontEnd, "js");
  const records = toRecords(emitted.diagnostics, file, source);
  const diagnosticText = records.length === 0 ? "" : renderDiagnostics(records, { [file]: source });

  if (emitted.blocked) {
    return {
      code: 1,
      stdout: "",
      stderr: `${diagnosticText}setuc run: ${file}: ${emitted.counts.errors} error(s) in the emission passes; the program was not run\n`,
    };
  }

  const directory = io.makeTempDir();
  try {
    const modulePath = join(directory, "module.mjs");
    io.writeFile(modulePath, emitted.code);
    const result = io.runNode(modulePath);
    if (result.timedOut) {
      return {
        code: 1,
        stdout: result.stdout,
        stderr: `${diagnosticText}${result.stderr}setuc run: the program ran past ${RUN_TIMEOUT_MS} ms and was stopped\n`,
      };
    }
    if (result.error !== null && result.exitCode === null) {
      return {
        code: 1,
        stdout: result.stdout,
        stderr: `${diagnosticText}setuc run: could not start node: ${result.error}\n`,
      };
    }
    return {
      code: result.exitCode ?? 1,
      stdout: result.stdout,
      stderr: `${diagnosticText}${result.stderr}`,
    };
  } finally {
    io.removeDir(directory);
  }
}

function runProgramOf(program: ProgramAnalysis, file: string, io: CliIo): CliResult {
  const emitted = emitJsProgramOf(program.modules);
  const diagnosticText = programDiagnosticText(program, emitted, file);
  const errors = programErrorCount(program, emitted);
  if (emitted.blocked) {
    return {
      code: 1,
      stdout: "",
      stderr: `${diagnosticText}setuc run: ${file}: ${errors} error(s) in the emission passes; the program was not run\n`,
    };
  }
  const entryLayout = emittedFileOf(program.entry.module) ?? "main.mjs";
  const directory = io.makeTempDir();
  try {
    for (const [layout, code] of emitted.files) io.writeFile(join(directory, layout), code);
    const result = io.runNode(join(directory, entryLayout));
    if (result.timedOut) {
      return {
        code: 1,
        stdout: result.stdout,
        stderr: `${diagnosticText}${result.stderr}setuc run: the program ran past ${RUN_TIMEOUT_MS} ms and was stopped\n`,
      };
    }
    if (result.error !== null && result.exitCode === null) {
      return {
        code: 1,
        stdout: result.stdout,
        stderr: `${diagnosticText}setuc run: could not start node: ${result.error}\n`,
      };
    }
    return {
      code: result.exitCode ?? 1,
      stdout: result.stdout,
      stderr: `${diagnosticText}${result.stderr}`,
    };
  } finally {
    io.removeDir(directory);
  }
}

function runExplain(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, []);
  if (!parsed.ok) return usageError(`setuc explain: ${parsed.message}`);
  const file = singleFile("explain", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const source = readSource("explain", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  const program = analyzeProgram(source, { file, readFile: optionalReader(io) });
  if (!program.ok) {
    const { records, sources } = programRecords(program.modules, file, source);
    return { code: 1, stdout: "", stderr: renderDiagnostics(records, sources) };
  }
  const analysis = program.entry.analysis;
  const description = describeModule(analysis.ast, source, file);
  return { code: 0, stdout: `${JSON.stringify(description, null, 2)}\n`, stderr: "" };
}

// ---- duplicates: the AST duplicate helper check -----------------------------------------------

/** `setuc duplicates <file.setu>`: the duplicate-helper report of one file (WP-127).
 *
 * The check is the plan's long-task check of the same name (`src/duplicates/check.ts`): two
 * module-level functions with the same body, or the same name shape (`parse_a` / `parse_b`),
 * are a finding. It is a report, not a diagnostic — a duplicate helper is a smell, not an error
 * — so the command exits 0 when the file checks clean and 1 when it does not. */
function runConformance(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [
    { name: "targets", takesValue: true },
    { name: "format", takesValue: true },
  ]);
  if (!parsed.ok) return usageError(`setuc conformance: ${parsed.message}`);
  if (parsed.positional.length !== 1) {
    return usageError("setuc conformance: expected one <corpus-directory>");
  }
  const directory = parsed.positional[0] as string;
  const format = parsed.options.get("format") ?? "text";
  if (format !== "text" && format !== "json") {
    return usageError(`setuc conformance: unknown format '${format}' (expected text or json)`);
  }
  const targetsOption = parsed.options.get("targets");
  const targets =
    targetsOption === undefined
      ? undefined
      : targetsOption
          .split(",")
          .map((t) => t.trim())
          .filter((t) => t.length > 0);
  if (targets !== undefined && targets.length === 0) {
    return usageError("setuc conformance: --targets names no target");
  }
  void io;
  let report;
  try {
    report = runMultiTargetDirectory(directory, targets === undefined ? {} : { targets });
  } catch (error) {
    return usageError(`setuc conformance: cannot read ${directory}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const stdout = format === "json" ? `${JSON.stringify(report, null, 2)}\n` : formatMultiTargetReport(report);
  return { code: report.ok ? 0 : 1, stdout, stderr: "" };
}

function runTargets(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [{ name: "format", takesValue: true }]);
  if (!parsed.ok) return usageError(`setuc targets: ${parsed.message}`);
  if (parsed.positional.length > 0) return usageError("setuc targets: unexpected argument");
  const format = parsed.options.get("format") ?? "text";
  if (format !== "text" && format !== "json") {
    return usageError(`setuc targets: unknown format '${format}' (expected text or json)`);
  }
  void io;
  return { code: 0, stdout: format === "json" ? renderCapabilitiesJson() : renderCapabilitiesText(), stderr: "" };
}

function runDuplicates(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, []);
  if (!parsed.ok) return usageError(`setuc duplicates: ${parsed.message}`);
  const file = singleFile("duplicates", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const source = readSource("duplicates", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  const program = analyzeProgram(source, { file, readFile: optionalReader(io) });
  if (!program.ok) {
    const { records, sources } = programRecords(program.modules, file, source);
    return { code: 1, stdout: "", stderr: renderDiagnostics(records, sources) };
  }
  const analysis = program.entry.analysis;
  const report = checkDuplicates(analysis.ast, source);
  return { code: 0, stdout: report.text.endsWith("\n") ? report.text : `${report.text}\n`, stderr: "" };
}

// ---- fmt: the canonical layout of one file ----------------------------------------------------

/** One line of a line-level diff. */
type DiffLine =
  | { readonly kind: "same"; readonly text: string }
  | { readonly kind: "del"; readonly text: string }
  | { readonly kind: "add"; readonly text: string };

/** How many unchanged lines a `--check` hunk prints around a change. */
const DIFF_CONTEXT = 3;

/** The lines of a file, without the empty string a final newline would leave behind. */
function diffLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** The shortest edit script of two line lists, from the longest common subsequence table. */
function lineDiff(before: readonly string[], after: readonly string[]): DiffLine[] {
  const rows = before.length;
  const columns = after.length;
  const width = columns + 1;
  const table = new Int32Array((rows + 1) * width);
  const at = (row: number, column: number): number => table[row * width + column] ?? 0;
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      const beforeLine = before[row];
      const afterLine = after[column];
      table[row * width + column] =
        beforeLine === afterLine ? at(row + 1, column + 1) + 1 : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const ops: DiffLine[] = [];
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    const beforeLine = before[row] ?? "";
    if (beforeLine === after[column]) {
      ops.push({ kind: "same", text: beforeLine });
      row += 1;
      column += 1;
    } else if (at(row + 1, column) >= at(row, column + 1)) {
      ops.push({ kind: "del", text: beforeLine });
      row += 1;
    } else {
      ops.push({ kind: "add", text: after[column] ?? "" });
      column += 1;
    }
  }
  for (; row < rows; row += 1) ops.push({ kind: "del", text: before[row] ?? "" });
  for (; column < columns; column += 1) ops.push({ kind: "add", text: after[column] ?? "" });
  return ops;
}

/** The marker a unified diff puts after a line that has no newline after it. */
const NO_NEWLINE_MARKER = "\\ No newline at end of file";

/** The diff of a file whose lines are all equal and whose bytes are not: the last line ends
 *  without a newline on one side and with one on the other, which a line diff cannot see.
 *  `git diff` writes that hunk as the last line removed and added again, each with the
 *  no-newline marker after the side that lacks it. */
function renderFinalNewlineDiff(
  file: string,
  lines: readonly string[],
  beforeEndsWithNewline: boolean,
): string {
  const count = lines.length;
  const last = lines[count - 1] ?? "";
  const removed = `-${last}`;
  const added = `+${last}`;
  const body = beforeEndsWithNewline
    ? [removed, added, NO_NEWLINE_MARKER]
    : [removed, NO_NEWLINE_MARKER, added];
  const header = [`--- ${file}`, `+++ ${file} (formatted)`, `@@ -${count},1 +${count},1 @@`];
  return `${[...header, ...body].join("\n")}\n`;
}

/** A unified diff of the formatted source against the file as it stands, with three lines of
 *  context per hunk. The empty string when the two are the same. */
export function renderFormatDiff(file: string, before: string, after: string): string {
  const beforeLines = diffLines(before);
  const afterLines = diffLines(after);
  const ops = lineDiff(beforeLines, afterLines);
  const changed: number[] = [];
  ops.forEach((op, index) => {
    if (op.kind !== "same") changed.push(index);
  });
  if (changed.length === 0) {
    // No line changed. The two texts are still allowed to differ: a file that ends without a
    // newline against the same file that ends with one (`setuc fmt --check` on a file whose only
    // defect is its last byte). That difference has a hunk of its own, so `--check` never exits
    // 1 with nothing to show.
    if (before === after || beforeLines.length === 0) return "";
    return renderFinalNewlineDiff(file, beforeLines, before.endsWith("\n"));
  }

  const hunks: { start: number; end: number }[] = [];
  for (const index of changed) {
    const start = Math.max(0, index - DIFF_CONTEXT);
    const end = Math.min(ops.length - 1, index + DIFF_CONTEXT);
    const last = hunks[hunks.length - 1];
    if (last !== undefined && start <= last.end + 1) last.end = Math.max(last.end, end);
    else hunks.push({ start, end });
  }

  const out: string[] = [`--- ${file}`, `+++ ${file} (formatted)`];
  for (const hunk of hunks) {
    let beforeLine = 1;
    let afterLine = 1;
    for (let index = 0; index < hunk.start; index += 1) {
      const op = ops[index];
      if (op === undefined) continue;
      if (op.kind !== "add") beforeLine += 1;
      if (op.kind !== "del") afterLine += 1;
    }
    let beforeCount = 0;
    let afterCount = 0;
    const body: string[] = [];
    for (let index = hunk.start; index <= hunk.end; index += 1) {
      const op = ops[index];
      if (op === undefined) continue;
      if (op.kind === "same") {
        body.push(` ${op.text}`);
        beforeCount += 1;
        afterCount += 1;
      } else if (op.kind === "del") {
        body.push(`-${op.text}`);
        beforeCount += 1;
      } else {
        body.push(`+${op.text}`);
        afterCount += 1;
      }
    }
    out.push(`@@ -${beforeLine},${beforeCount} +${afterLine},${afterCount} @@`, ...body);
  }
  return `${out.join("\n")}\n`;
}

/** `setuc fmt <file.setu> [--check] [--write]`. Prints the canonical layout of the file, reports
 *  whether it is already formatted, or rewrites it in place. A file with a syntax error is left
 *  alone: the parser recovered from the error, so the tree has no canonical layout. */
function runFormat(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [
    { name: "check", takesValue: false },
    { name: "write", takesValue: false },
  ]);
  if (!parsed.ok) return usageError(`setuc fmt: ${parsed.message}`);
  const file = singleFile("fmt", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const check = parsed.options.has("check");
  const write = parsed.options.has("write");
  if (check && write) {
    return usageError("setuc fmt: --check and --write cannot be combined");
  }

  const source = readSource("fmt", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  const lexed = lex(source);
  const parsedSource = parse(lexed.tokens);
  const syntaxErrors = [...lexed.diagnostics, ...parsedSource.diagnostics].filter(
    (diagnostic) => diagnostic.severity === "error",
  );
  if (syntaxErrors.length > 0) {
    const records = toRecords(syntaxErrors, file, source);
    return {
      code: 1,
      stdout: "",
      stderr: `${renderDiagnostics(records, { [file]: source })}setuc fmt: ${file}: ${syntaxErrors.length} syntax error(s); the file was not formatted\n`,
    };
  }

  const formatted = format(source);

  if (check) {
    if (formatted === source) {
      return { code: 0, stdout: `setuc fmt: ${file}: ok (formatted)\n`, stderr: "" };
    }
    return {
      code: 1,
      stdout: renderFormatDiff(file, source, formatted),
      stderr: `setuc fmt: ${file}: not formatted (run 'setuc fmt --write ${file}' to fix it)\n`,
    };
  }

  if (write) {
    if (formatted === source) {
      return { code: 0, stdout: `setuc fmt: ${file}: unchanged\n`, stderr: "" };
    }
    try {
      io.writeFile(file, formatted);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { code: 1, stdout: "", stderr: `setuc fmt: cannot write '${file}': ${reason}\n` };
    }
    return { code: 0, stdout: `setuc fmt: ${file}: written\n`, stderr: "" };
  }

  return { code: 0, stdout: formatted, stderr: "" };
}

// ---- sir: the HIR to SIR lowering and the SIR passes (GAP-2) ----------------------------------

/** The schema version of the `sir --format json` document. */
export const SIR_JSON_SCHEMA_VERSION = 1;

/** One pass run in the `sir --format json` document. */
export interface SirPassJson {
  readonly pass: string;
  readonly changed: boolean;
  readonly verified: boolean;
  readonly detail: string;
}

function isSirFormat(value: string): value is SirFormat {
  return (SIR_FORMATS as readonly string[]).includes(value);
}

/** The `--passes` list of one `sir` run, or the usage error to report. */
function parsePassList(value: string): PassName[] | { readonly error: string } {
  const passes: PassName[] = [];
  for (const raw of value.split(",")) {
    const name = raw.trim();
    if (name === "") {
      return { error: `setuc sir: --passes has an empty pass name (expected ${PASS_NAMES.join(", ")})` };
    }
    if (!(PASS_NAMES as readonly string[]).includes(name)) {
      return { error: `setuc sir: unknown pass '${name}' (expected ${PASS_NAMES.join(", ")})` };
    }
    passes.push(name as PassName);
  }
  return passes;
}

/** One diagnostic of the SIR lowering as the shared record shape the renderers print. A
 *  lowering diagnostic has no severity of its own: every `SIR-LOWER-*` code is an error, because
 *  it reports a construct the lowering could not lower or a module that does not verify. A
 *  diagnostic with no span is placed at the start of the file. */
function sirDiagnosticRecord(
  diagnostic: LowerDiagnostic,
  file: string,
  source: string,
): DiagnosticRecord {
  return fromDiagnostic(
    {
      code: diagnostic.code,
      severity: "error",
      title: diagnostic.title,
      cause: diagnostic.cause,
      fix: diagnostic.fix,
      span: diagnostic.span ?? { start: 0, end: 0 },
    },
    file,
    source,
  );
}

/** `setuc sir <file.setu> [--passes <a,b,c>] [--verify|--no-verify] [--format text|json]`.
 *
 * Checks the import graph with `analyzeProgram`, lowers the entry HIR to SIR
 * (`lowerHirToSir`, or `lowerAndOptimise` when `--passes` names the passes to run) and prints the
 * SIR text. The SIR owns stdout; every diagnostic goes to stderr, as in `build`. A front-end
 * error blocks the lowering (exit 1, nothing on stdout); a diagnostic of the SIR lowering or a
 * module the verifier rejects is reported and exits 1, with the SIR that was produced still on
 * stdout. A diagnostic of an analysis pass (name resolution, type check, effects) is reported
 * and counted but does not block, the rule `build` and `run` follow. */
function runSir(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [
    { name: "passes", takesValue: true },
    { name: "verify", takesValue: false },
    { name: "no-verify", takesValue: false },
    { name: "format", takesValue: true },
  ]);
  if (!parsed.ok) return usageError(`setuc sir: ${parsed.message}`);
  const file = singleFile("sir", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const format = parsed.options.get("format") ?? "text";
  if (!isSirFormat(format)) {
    return usageError(`setuc sir: unknown format '${format}' (expected ${SIR_FORMATS.join(", ")})`);
  }
  const wantsVerify = parsed.options.has("verify");
  const wantsNoVerify = parsed.options.has("no-verify");
  if (wantsVerify && wantsNoVerify) {
    return usageError("setuc sir: --verify and --no-verify cannot be combined");
  }
  const verify = !wantsNoVerify;

  const passesOption = parsed.options.get("passes");
  let passes: readonly PassName[] = [];
  if (passesOption !== undefined) {
    const named = parsePassList(passesOption);
    if (!Array.isArray(named)) return usageError(named.error);
    passes = named;
  }

  const source = readSource("sir", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  const program = analyzeProgram(source, { file, readFile: optionalReader(io) });
  const hir = program.entry.module.frontEnd.hir;
  const { records: frontRecords, sources } = programRecords(program.modules, file, source);
  const frontErrors = program.modules.reduce(
    (sum, one) => sum + countDiagnostics(one.analysis.emissionDiagnostics).errors, 0,
  );
  if (frontErrors > 0) {
    return {
      code: 1,
      stdout: "",
      stderr: `${renderDiagnostics(frontRecords, sources)}setuc sir: ${file}: ${frontErrors} error(s) in the emission passes; no SIR output written\n`,
    };
  }

  const optimised = passes.length > 0 ? lowerAndOptimise(hir, { passes, lower: { verify } }) : null;
  const lowered = optimised ?? lowerHirToSir(hir, { verify });
  const sirText = printModule(lowered.sir);
  const loweringRecords = lowered.diagnostics.map((diagnostic) => sirDiagnosticRecord(diagnostic, file, source));
  const records = [...frontRecords, ...loweringRecords];
  const passRuns = optimised?.passes ?? [];
  const failed = loweringRecords.length > 0 || !lowered.verified;

  if (format === "json") {
    const document = {
      schemaVersion: SIR_JSON_SCHEMA_VERSION,
      file,
      verified: lowered.verified,
      passes: passRuns.map((run): SirPassJson => ({
        pass: run.pass,
        changed: run.changed,
        verified: run.verified,
        detail: run.detail,
      })),
      sir: sirText,
      diagnostics: buildDiagnosticJson(records, { toolVersion: SETUC_VERSION }),
    };
    return { code: failed ? 1 : 0, stdout: `${JSON.stringify(document, null, 2)}\n`, stderr: "" };
  }

  const diagnosticText = records.length === 0 ? "" : renderDiagnostics(records, sources);
  const failureText = failed
    ? `setuc sir: ${file}: the SIR lowering reported ${loweringRecords.length} error(s)${
        lowered.verified ? "" : "; the module did not verify"
      }\n`
    : "";
  return { code: failed ? 1 : 0, stdout: sirText, stderr: `${diagnosticText}${failureText}` };
}

// ---- ledger: the progress ledger command (WP-112) --------------------------------------------

/** The subcommands `setuc ledger` takes, in the order the usage names them. */
export const LEDGER_SUBCOMMANDS: readonly string[] = ["add", "verify", "status"];

/** A `LedgerError` or any other failure of a ledger command, as the result that reports it: exit
 *  1, nothing on stdout, the code, the cause and the fix on stderr. */
function ledgerFailure(command: string, error: unknown): CliResult {
  if (error instanceof LedgerError) {
    // The error's own message is its code, the line when there is one, the cause and the fix.
    return { code: 1, stdout: "", stderr: `setuc ${command}: ${error.message}\n` };
  }
  const reason = error instanceof Error ? error.message : String(error);
  return { code: 1, stdout: "", stderr: `setuc ${command}: ${reason}\n` };
}

/** A ledger command's issues as the result that reports them: exit 1, the code, the cause and the
 *  fix of each issue, one per line, in entry order. */
function ledgerIssuesFailure(command: string, issues: readonly LedgerIssue[]): CliResult {
  const lines = issues.map((issue) => `  ${issue.code}: ${issue.message} (fix: ${issue.fix})`);
  return {
    code: 1,
    stdout: "",
    stderr: `setuc ${command}: ${issues.length} issue(s)\n${lines.join("\n")}\n`,
  };
}

/** The text of a ledger file, `null` when the file does not exist yet, or the usage error for one
 *  that cannot be read. `add` is the one command that may create a ledger, so it is the one that
 *  asks for `null`. */
function readLedgerText(
  command: string,
  file: string,
  io: CliIo,
): string | null | { readonly error: string } {
  try {
    return io.readFile(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") return null;
    const reason = error instanceof Error ? error.message : String(error);
    return { error: `setuc ${command}: cannot read '${file}': ${reason}` };
  }
}

/** The ledger a command reads: the parsed file, or the result that reports why it could not be
 *  read. A missing file is the usage error `missingError`, since only `add` creates one. */
function loadLedger(
  command: string,
  file: string,
  io: CliIo,
  missingError: string | null,
): ProgressLedger | CliResult {
  const text = readLedgerText(command, file, io);
  if (text === null) return usageError(missingError ?? `setuc ${command}: cannot read '${file}': no such file`);
  if (typeof text !== "string") return usageError(text.error);
  try {
    return parseLedger(text);
  } catch (error) {
    return ledgerFailure(command, error);
  }
}

function isCliResult(value: ProgressLedger | CliResult): value is CliResult {
  return "code" in value;
}

/** The next free `L<n>` id: the smallest n from 1 up that no line of the ledger uses. */
function nextLedgerId(ledger: ProgressLedger): string {
  const used = new Set(ledger.entries.map((entry) => entry.id));
  let n = 1;
  while (used.has(`L${n}`)) n += 1;
  return `L${n}`;
}

/** Write a ledger back to its file as the text form, or the result that reports the failure. */
function writeLedgerFile(command: string, file: string, ledger: ProgressLedger, io: CliIo): CliResult | null {
  let text: string;
  try {
    text = writeLedger(ledger);
  } catch (error) {
    return ledgerFailure(command, error);
  }
  try {
    io.writeFile(file, text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { code: 1, stdout: "", stderr: `setuc ${command}: cannot write '${file}': ${reason}\n` };
  }
  return null;
}

/** `setuc ledger add <ledger-file> --file <path> --check <name> [--span <span>] [--note <text>]
 *  [--id <id>]`. Appends one planned line: the change written down before the edit. A ledger file
 *  that does not exist yet is created. */
function runLedgerAdd(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [
    { name: "file", takesValue: true },
    { name: "check", takesValue: true },
    { name: "span", takesValue: true },
    { name: "note", takesValue: true },
    { name: "id", takesValue: true },
  ]);
  if (!parsed.ok) return usageError(`setuc ledger add: ${parsed.message}`);
  const ledgerFile = singleFile("ledger add", parsed.positional);
  if (typeof ledgerFile !== "string") return usageError(ledgerFile.error);

  const file = parsed.options.get("file");
  if (file === undefined) return usageError("setuc ledger add: missing --file <path>");
  const check = parsed.options.get("check");
  if (check === undefined) return usageError("setuc ledger add: missing --check <name>");
  const span = parsed.options.get("span") ?? LEDGER_SPAN_WHOLE_FILE;
  if (!isValidSpan(span)) {
    return usageError(`setuc ledger add: bad span '${span}' (expected *, <line> or <start>-<end>)`);
  }
  const note = parsed.options.get("note") ?? "";

  const existing = readLedgerText("ledger add", ledgerFile, io);
  if (typeof existing !== "string" && existing !== null) return usageError(existing.error);
  let ledger: ProgressLedger;
  if (existing === null) {
    ledger = emptyLedger();
  } else {
    try {
      ledger = parseLedger(existing);
    } catch (error) {
      return ledgerFailure("ledger add", error);
    }
  }

  const id = parsed.options.get("id") ?? nextLedgerId(ledger);
  if (ledger.entries.some((entry) => entry.id === id)) {
    return usageError(`setuc ledger add: the id '${id}' is already a line of '${ledgerFile}'`);
  }

  const entry: LedgerEntry = { id, file, span, expectedCheck: check, status: "planned", note };
  const issues = validate({ entries: [entry] }).issues;
  if (issues.length > 0) return ledgerIssuesFailure("ledger add", issues);

  const written = writeLedgerFile("ledger add", ledgerFile, { entries: [...ledger.entries, entry] }, io);
  if (written !== null) return written;
  return { code: 0, stdout: `setuc ledger add: ${ledgerFile}: added ${id} (planned)\n`, stderr: "" };
}

/** `setuc ledger verify <ledger-file> <id> --check <name>`. Moves one line to verified, and only
 *  when the check that ran is the check the line names. */
function runLedgerVerify(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, [
    { name: "check", takesValue: true },
    { name: "note", takesValue: true },
  ]);
  if (!parsed.ok) return usageError(`setuc ledger verify: ${parsed.message}`);
  const [ledgerFile, id, extra] = parsed.positional;
  if (ledgerFile === undefined) return usageError("setuc ledger verify: missing <ledger-file>");
  if (id === undefined) return usageError("setuc ledger verify: missing <id>");
  if (extra !== undefined) return usageError(`setuc ledger verify: unexpected argument '${extra}'`);
  const checkName = parsed.options.get("check");
  if (checkName === undefined) return usageError("setuc ledger verify: missing --check <name>");

  const ledger = loadLedger("ledger verify", ledgerFile, io, null);
  if (isCliResult(ledger)) return ledger;

  const index = ledger.entries.findIndex((entry) => entry.id === id);
  if (index === -1) {
    return ledgerFailure(
      "ledger verify",
      new LedgerError(
        "LEDGER-UNKNOWN-ID",
        `no line of '${ledgerFile}' has the id '${id}'`,
        "run 'setuc ledger status <ledger-file>' to list the lines.",
      ),
    );
  }
  const entry = ledger.entries[index];
  if (entry === undefined) return usageError(`setuc ledger verify: missing <id>`);

  let verified: LedgerEntry;
  try {
    verified = markVerified(entry, checkName, parsed.options.get("note"));
  } catch (error) {
    return ledgerFailure("ledger verify", error);
  }
  const entries = ledger.entries.map((candidate, at) => (at === index ? verified : candidate));
  const written = writeLedgerFile("ledger verify", ledgerFile, { entries }, io);
  if (written !== null) return written;
  return {
    code: 0,
    stdout: `setuc ledger verify: ${ledgerFile}: ${id} verified (${verified.expectedCheck})\n`,
    stderr: "",
  };
}

/** `setuc ledger status <ledger-file>`. Prints the count of lines in each status, then whether
 *  the task can report done and, when it cannot, every issue that stands in the way. Exits 0 when
 *  it can report done and 1 when it cannot. */
function runLedgerStatus(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, []);
  if (!parsed.ok) return usageError(`setuc ledger status: ${parsed.message}`);
  const ledgerFile = singleFile("ledger status", parsed.positional);
  if (typeof ledgerFile !== "string") return usageError(ledgerFile.error);

  const ledger = loadLedger("ledger status", ledgerFile, io, null);
  if (isCliResult(ledger)) return ledger;

  const counts = new Map<LedgerStatus, number>(LEDGER_STATUSES.map((status) => [status, 0]));
  for (const entry of ledger.entries) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
  const breakdown = LEDGER_STATUSES.map((status) => `${status} ${counts.get(status) ?? 0}`).join(", ");
  const validation = validate(ledger);
  const done = canReportDone(ledger);

  const lines = [
    `setuc ledger status: ${ledgerFile}: ${ledger.entries.length} line(s) (${breakdown})`,
    done
      ? `setuc ledger status: ${ledgerFile}: can report done`
      : `setuc ledger status: ${ledgerFile}: cannot report done (${validation.issues.length} issue(s))`,
  ];
  for (const issue of validation.issues) {
    lines.push(`  ${issue.code}: ${issue.message} (fix: ${issue.fix})`);
  }
  return { code: done ? 0 : 1, stdout: `${lines.join("\n")}\n`, stderr: "" };
}

/** `setuc ledger <add|verify|status> ...` — the command dispatcher. */
function runLedger(argv: readonly string[], io: CliIo): CliResult {
  const [subcommand, ...rest] = argv;
  if (subcommand === undefined) {
    return usageError(`setuc ledger: missing subcommand (expected ${LEDGER_SUBCOMMANDS.join(", ")})`);
  }
  if (subcommand === "add") return runLedgerAdd(rest, io);
  if (subcommand === "verify") return runLedgerVerify(rest, io);
  if (subcommand === "status") return runLedgerStatus(rest, io);
  return usageError(
    `setuc ledger: unknown subcommand '${subcommand}' (expected ${LEDGER_SUBCOMMANDS.join(", ")})`,
  );
}

// ---- the entry point --------------------------------------------------------------------------

/** Run the CLI over argv (without the node binary and script name). Pure: no process exit, no
 *  write to the process streams; the world is reached only through `io`. */
export function run(argv: readonly string[], io: CliIo = defaultIo): CliResult {
  const [command, ...rest] = argv;

  if (command === undefined || command === "--help" || command === "-h") {
    return { code: 0, stdout: USAGE, stderr: "" };
  }
  if (command === "--version" || command === "-v") {
    return { code: 0, stdout: `setuc ${SETUC_VERSION}\n`, stderr: "" };
  }
  if (
    command === "check" ||
    command === "build" ||
    command === "run" ||
    command === "explain" ||
    command === "fmt" ||
    command === "sir" ||
    command === "ledger" ||
    command === "duplicates" ||
    command === "targets" ||
    command === "conformance"
  ) {
    if (rest.includes("--help") || rest.includes("-h")) {
      return { code: 0, stdout: USAGE, stderr: "" };
    }
    if (command === "check") return runCheck(rest, io);
    if (command === "build") return runBuild(rest, io);
    if (command === "run") return runProgram(rest, io);
    if (command === "fmt") return runFormat(rest, io);
    if (command === "sir") return runSir(rest, io);
    if (command === "ledger") return runLedger(rest, io);
    if (command === "duplicates") return runDuplicates(rest, io);
    if (command === "targets") return runTargets(rest, io);
    if (command === "conformance") return runConformance(rest, io);
    return runExplain(rest, io);
  }
  return usageError(`setuc: unknown command '${command}'`);
}

/** True when this module is the script node was started with. `dist/src/cli.js` is the `bin`
 *  entry `package.json` names, so it has to be runnable on its own; `src/main.ts` is the other
 *  entry, and the guard keeps the two from running the command twice. */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  // npm installs the `bin` entry as a symlink, so process.argv[1] is the link and
  // import.meta.url is the real file. Compare the resolved path first, otherwise
  // `setuc` exits silently when it is run through the link.
  try {
    if (pathToFileURL(realpathSync(entry)).href === import.meta.url) return true;
  } catch {
    // entry may not exist as a path (e.g. a test harness); fall back to the raw compare
  }
  return pathToFileURL(entry).href === import.meta.url;
}

if (invokedDirectly()) {
  const result = run(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
