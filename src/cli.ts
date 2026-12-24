/** setuc — the Setu compiler.
 *
 * One binary, three jobs (plan: `docs/setu-plan/00-overview/architecture.md`): compile, check and
 * explain. This module is the command surface of WP-047, "CLI: check, build, run, doc":
 *
 *     setuc check <file.setu> [--format text|json|sarif]
 *     setuc build <file.setu> --target js|py|ts [--out <path>]
 *     setuc run   <file.setu>
 *     setuc explain <file.setu>
 *     setuc --version
 *     setuc --help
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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { emitJsModule } from "./backend/js/emit.js";
import { emitPyModule } from "./backend/py/emit.js";
import { emitTsModule } from "./backend/ts/emit.js";
import { SETUC_TOOL_NAME, renderDiagnosticJson } from "./diagnostics/json.js";
import { fromDiagnostic, positionAt, type DiagnosticRecord } from "./diagnostics/record.js";
import { renderSarifLog } from "./diagnostics/sarif.js";
import { renderDiagnostics } from "./diagnostics/text.js";
import { checkEffects } from "./effects/check.js";
import type { GenericParam, Item, Param, SourceFile, Type } from "./frontend/ast.js";
import { lower as lowerCstToAst } from "./frontend/cst-to-ast.js";
import { lex } from "./frontend/lexer.js";
import { resolveNames } from "./frontend/name-resolution.js";
import { parse } from "./frontend/parser.js";
import type { Diagnostic } from "./frontend/token.js";
import { lowerAst } from "./hir/lower.js";
import type { HirModule } from "./hir/hir.js";
import { checkExpressions } from "./typecheck/check.js";
import { checkDeclarations } from "./typecheck/decls.js";
import { compareTypeCheckDiagnostics } from "./typecheck/diagnostics.js";

export const SETUC_VERSION = "0.0.1";

export const USAGE = `setuc — the Setu compiler

Usage:
  setuc --version
  setuc --help
  setuc check <file.setu> [--format text|json|sarif]
  setuc build <file.setu> --target js|py|ts [--out <path>]
  setuc run <file.setu>
  setuc explain <file.setu>

Commands:
  check    Run the front end (lex, parse, lower, name resolution, type check, effects) and print
           the diagnostics. The text renderer is the default; --format json prints the diagnostic
           document and --format sarif prints a SARIF 2.1.0 log.
  build    Emit the target source to stdout, or to --out <path>, and print a one-line summary.
           The target is required: js, py or ts.
  run      Build JavaScript and run it with node. The program's stdout and stderr are forwarded
           and the command exits with the program's exit code.
  explain  Print a compact JSON description of the module: its items and their types.

Exit codes:
  0  success
  1  the command failed: error diagnostics, or a program that exited non-zero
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
export type Target = "js" | "py" | "ts";

/** Every target `--target` accepts, in the order the usage names them. */
export const TARGETS: readonly Target[] = ["js", "py", "ts"];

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
  /** Make a fresh temporary directory and return its path. */
  makeTempDir(): string;
  /** Remove a directory the CLI made, with its contents. */
  removeDir(path: string): void;
  /** Run one emitted module with node. */
  runNode(modulePath: string): NodeRunResult;
}

/** The real filesystem and the real node binary. */
export const defaultIo: CliIo = {
  readFile(path: string): string {
    return readFileSync(path, "utf8");
  },
  writeFile(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
  },
  makeTempDir(): string {
    return mkdtempSync(join(tmpdir(), "setuc-run-"));
  },
  removeDir(path: string): void {
    rmSync(path, { recursive: true, force: true });
  },
  runNode(modulePath: string): NodeRunResult {
    const spawned = spawnSync(process.execPath, [modulePath], {
      encoding: "utf8",
      timeout: RUN_TIMEOUT_MS,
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
 *  effects. Every pass runs on what the one before it produced, so the result holds the whole
 *  cascade, in pass order. */
export function analyzeSource(source: string): AnalysisResult {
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

  const emissionDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
  ];
  const analysisDiagnostics: Diagnostic[] = [
    ...resolution.diagnostics,
    ...typeCheck,
    ...effects.diagnostics,
  ];
  const diagnostics: Diagnostic[] = [...emissionDiagnostics, ...analysisDiagnostics];
  const counts = countDiagnostics(diagnostics);
  return {
    ast: lowered.ast,
    diagnostics,
    emissionDiagnostics,
    analysisDiagnostics,
    counts,
    ok: counts.errors === 0,
    blocked: countDiagnostics(emissionDiagnostics).errors > 0,
  };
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

  const hir = lowerAst(lowered.ast);
  const emitted = emitFor(target, hir.hir);

  const emissionDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...hir.diagnostics,
    ...emitted.diagnostics,
  ];
  const diagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...resolution.diagnostics,
    ...typeCheck,
    ...effects.diagnostics,
    ...hir.diagnostics,
    ...emitted.diagnostics,
  ];
  const counts = countDiagnostics(diagnostics);
  return {
    target,
    code: emitted.code,
    diagnostics,
    emissionDiagnostics,
    counts,
    ok: counts.errors === 0,
    blocked: countDiagnostics(emissionDiagnostics).errors > 0,
  };
}

/** The backend of one target. */
function emitFor(target: Target, module: HirModule): { code: string; diagnostics: readonly Diagnostic[] } {
  if (target === "js") return emitJsModule(module);
  if (target === "py") return emitPyModule(module);
  return emitTsModule(module);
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

/** One item of a module description. The summary package of `src/summary/` is the planned source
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
    const spec = specs.find((candidate) => `--${candidate.name}` === name);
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
    if (value === undefined) return { ok: false, message: `option '${name}' needs a value` };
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

  const analysis = analyzeSource(source);
  const records = toRecords(analysis.diagnostics, file, source);
  const stdout = renderCheckOutput(records, format, file, source);
  return { code: analysis.ok ? 0 : 1, stdout, stderr: "" };
}

function isDiagnosticFormat(value: string): value is DiagnosticFormat {
  return (DIAGNOSTIC_FORMATS as readonly string[]).includes(value);
}

function isTarget(value: string): value is Target {
  return (TARGETS as readonly string[]).includes(value);
}

/** Render the diagnostics of `check` in the requested format. */
function renderCheckOutput(
  records: readonly DiagnosticRecord[],
  format: DiagnosticFormat,
  file: string,
  source: string,
): string {
  if (format === "json") {
    return renderDiagnosticJson(records, { pretty: true, toolVersion: SETUC_VERSION });
  }
  if (format === "sarif") {
    return renderSarifLog(records, { pretty: true, toolVersion: SETUC_VERSION, sources: { [file]: source } });
  }
  if (records.length === 0) return `setuc check: ${file}: ok (0 diagnostics)\n`;
  return renderDiagnostics(records, { [file]: source });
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

  const emitted = emitSource(source, target);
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
  const parsed = parseArgs(argv, []);
  if (!parsed.ok) return usageError(`setuc run: ${parsed.message}`);
  const file = singleFile("run", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const source = readSource("run", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  const emitted = emitSource(source, "js");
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

function runExplain(argv: readonly string[], io: CliIo): CliResult {
  const parsed = parseArgs(argv, []);
  if (!parsed.ok) return usageError(`setuc explain: ${parsed.message}`);
  const file = singleFile("explain", parsed.positional);
  if (typeof file !== "string") return usageError(file.error);

  const source = readSource("explain", file, io);
  if (isErrorResult(source)) return usageError(source.error);

  const analysis = analyzeSource(source);
  if (!analysis.ok) {
    const records = toRecords(analysis.diagnostics, file, source);
    return { code: 1, stdout: "", stderr: renderDiagnostics(records, { [file]: source }) };
  }
  const description = describeModule(analysis.ast, source, file);
  return { code: 0, stdout: `${JSON.stringify(description, null, 2)}\n`, stderr: "" };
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
  if (command === "check" || command === "build" || command === "run" || command === "explain") {
    if (rest.includes("--help") || rest.includes("-h")) {
      return { code: 0, stdout: USAGE, stderr: "" };
    }
    if (command === "check") return runCheck(rest, io);
    if (command === "build") return runBuild(rest, io);
    if (command === "run") return runProgram(rest, io);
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
  return pathToFileURL(entry).href === import.meta.url;
}

if (invokedDirectly()) {
  const result = run(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
