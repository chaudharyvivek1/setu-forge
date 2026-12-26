/** Setu compiler — the build driver (WP-046).
 *
 * Plan: WP-046 (build driver and target selection), AGT-0053 (build driver agent: "owns target
 * selection, parallel build and the deterministic output rules"), OVR-008 (the pipeline),
 * docs/setu-plan/04-backends/INDEX.md (the targets).
 *
 * `build(request)` is the whole build: it selects the targets, runs the front end **once** per
 * module, emits every selected target from that one HIR, and reports what it produced. It is a
 * pure function of its request — no disk, no clock, no order dependence — so a test can call it
 * twice and compare the results byte for byte. `buildFromFiles` is the same build over files on
 * disk, and `writeBuild` is the step that puts the emitted files where the report says they go.
 *
 * ## The output layout
 *
 * One module is one file per target, under the target's directory:
 *
 *     <outDir>/<target>/<module path with the target's extension>
 *
 * `outDir` defaults to `build`. A module's path is its source path relative to the build root,
 * with `/` separators and the `.setu` suffix, so the default layout is:
 *
 *     src/app.setu            ->  build/js/src/app.js
 *                                 build/py/src/app.py
 *                                 build/ts/src/app.ts
 *     nested/helper.setu      ->  build/js/nested/helper.js
 *
 * The target directory comes first so that a build of `js,py,ts` writes three trees that never
 * collide, and each tree mirrors the source layout so an error in `build/py/a/b.py` names the
 * same module as `a/b.setu`.
 *
 * ## What is emitted, and when nothing is
 *
 * The front end runs once per module (`src/build/pipeline.ts`). Its split into emission and
 * analysis diagnostics decides what happens next:
 *
 *   - an *emission* error (lex, parse, CST to AST, HIR lowering) blocks the module: no file is
 *     written for it on any target, and the module's diagnostics are reported once;
 *   - an *analysis* error (name resolution, type check, effects) is reported and counted, and
 *     the module is still emitted — the same rule the CLI's `build` follows, because the type
 *     checker of this build is still incomplete;
 *   - a *backend* error for one target (for example the Python backend's E8971 on a struct)
 *     blocks that module on that target only: the other targets still emit it.
 *
 * A driver error — an unknown target, a target list that names none, a duplicate module path, a
 * module path that is not a `.setu` path relative to the root — blocks the whole build: nothing
 * is emitted and `blocked` is true. A build that half-succeeds is worse than one that fails, and
 * a target typo is a usage mistake, not a compiler result.
 *
 * ## Determinism
 *
 * The result is a function of the modules and the targets alone:
 *
 *   - the targets are the canonical `js, py, ts` order whatever order the request named them in
 *     (`parseTargetList` dedupes and sorts them);
 *   - the modules are emitted in module path order, so the order the request lists them in does
 *     not matter;
 *   - every map in the result is built in that order, and the emitted text comes from the
 *     backends, which are pure functions of the HIR;
 *   - nothing in the result carries a timestamp, an absolute path or a process id.
 *
 * `tests/build/driver.test.ts` asserts it: the same request twice gives byte-identical output,
 * and a request with the modules in the other order gives the same result.
 *
 * ## Gaps
 *
 *   - one module is emitted on its own: the JavaScript package emitter of WP-028
 *     (`emitJsProgram`, `src/backend/js/modules.ts`) rewrites cross-module imports, and the
 *     driver does not use it, so an `import` in a multi-module build keeps the single-module
 *     fallback the JS backend reports (E8906). Python and TypeScript have no program-level
 *     emitter yet, so the driver is uniform across the three targets rather than right for one;
 *   - the build is sequential: "parallel build" in AGT-0053 is not implemented, and the result
 *     does not depend on it;
 *   - there is no incremental engine (WP-046 is a full build every time), no source map and no
 *     module summary written beside the target source;
 *   - the fifteen targets of `docs/setu-plan/04-backends/INDEX.md` that have no backend are
 *     reported as unknown targets rather than "not implemented yet".
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, sep } from "node:path";

import { emitCppModule } from "../backend/cpp/emit.js";
import { emitCsModule } from "../backend/cs/emit.js";
import { emitDartModule } from "../backend/dart/emit.js";
import { emitGoModule } from "../backend/go/emit.js";
import { emitJavaModule } from "../backend/java/emit.js";
import { emitJsModule } from "../backend/js/emit.js";
import { emitKotlinModule } from "../backend/kotlin/emit.js";
import { emitLuaModule } from "../backend/lua/emit.js";
import { emitPhpModule } from "../backend/php/emit.js";
import { emitPyModule } from "../backend/py/emit.js";
import { emitRubyModule } from "../backend/ruby/emit.js";
import { emitRustModule } from "../backend/rust/emit.js";
import { emitSqlModule } from "../backend/sql/emit.js";
import { emitSwiftModule } from "../backend/swift/emit.js";
import { emitTsModule } from "../backend/ts/emit.js";
import { emitWasmModule } from "../backend/wasm/emit.js";
import { emitZigModule } from "../backend/zig/emit.js";
import type { Diagnostic } from "../frontend/token.js";
import type { HirModule } from "../hir/hir.js";
import { countErrors, runFrontEnd, type FrontEndResult } from "./pipeline.js";
import {
  BUILD_TARGETS,
  parseTargetList,
  targetExtension,
  type Target,
  type TargetSelectionError,
} from "./targets.js";

/** The directory a build writes under when the request names none. */
export const DEFAULT_OUT_DIR = "build";

/** The source suffix of a module the driver accepts. */
export const MODULE_SUFFIX = ".setu";

/** One module to build: its path relative to the build root, and its source text. */
export interface BuildModule {
  /** The module path: relative to the build root, `/`-separated, ending in `.setu`
   *  (`src/app.setu`). It is what the output path mirrors. */
  readonly path: string;
  /** The source text of the module. */
  readonly source: string;
}

/** What a build is asked to do. */
export interface BuildRequest {
  /** The modules to build. Any order; the driver emits them in module path order. */
  readonly modules: readonly BuildModule[];
  /** The targets to emit: the parsed list, or the raw `--target` value (`"js,py"`) which the
   *  driver parses with `parseTargetList`. */
  readonly targets: readonly Target[] | string;
  /** The directory the target trees are written under. Default `build`. */
  readonly outDir?: string;
}

/** One reason the driver refused the request before compiling anything. */
export interface DriverError {
  readonly kind: "duplicate-module" | "invalid-module-path" | "unreadable-module" | "no-modules";
  /** The module path the error is about. */
  readonly value: string;
  /** One line a person can read. */
  readonly message: string;
}

/** Every error a build can report before it compiles anything: a target selection error or a
 *  driver error. Both carry a `kind` and a one-line `message`. */
export type BuildError = TargetSelectionError | DriverError;

/** The diagnostics of one module's front end, reported once however many targets are built. */
export interface ModuleBuild {
  /** The module path the request gave. */
  readonly module: string;
  /** Every front-end diagnostic of the module, in pass order. */
  readonly diagnostics: readonly Diagnostic[];
  /** True when an emission pass reported an error: the module was emitted for no target. */
  readonly blocked: boolean;
}

/** What one target produced. */
export interface TargetOutput {
  /** The target. */
  readonly target: Target;
  /** The emitted file of each module this target could emit: output path -> emitted source,
   *  in module path order. A module the target could not emit has no entry. */
  readonly files: ReadonlyMap<string, string>;
  /** The diagnostics of this target's backend, in module path order. */
  readonly diagnostics: readonly Diagnostic[];
  /** True when the backend reported no error for any module of this target. */
  readonly ok: boolean;
  /** True when the backend reported an error for at least one module: that module has no file
   *  on this target. */
  readonly blocked: boolean;
}

/** How many diagnostics of each severity a build reported. */
export interface BuildCounts {
  readonly total: number;
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
}

/** The result of one build. */
export interface BuildResult {
  /** The targets the build emitted for, in canonical order `js, py, ts`. */
  readonly targets: readonly Target[];
  /** The module paths the build was given, deduped and in module path order. */
  readonly modules: readonly string[];
  /** The front-end diagnostics of each module, in module path order. */
  readonly moduleBuilds: readonly ModuleBuild[];
  /** What each target produced, in canonical target order. */
  readonly outputs: readonly TargetOutput[];
  /** Every compiler diagnostic: each module's front-end diagnostics in module path order, then
   *  each target's backend diagnostics in target order. */
  readonly diagnostics: readonly Diagnostic[];
  /** The driver and selection errors. Non-empty means nothing was emitted. */
  readonly errors: readonly BuildError[];
  /** The diagnostics of every target's backend, in target order. */
  readonly counts: BuildCounts;
  /** True when there is no build error and no error diagnostic anywhere. */
  readonly ok: boolean;
  /** True when nothing could be emitted for the build as a whole: a build error blocked it, or
   *  every selected module was blocked on every target. */
  readonly blocked: boolean;
  /** Every emitted file of every target, by output path, in target order then module order. */
  readonly files: ReadonlyMap<string, string>;
}

/** The output path of one module for one target: `<outDir>/<target>/<module path><ext>`.
 *
 * `src/app.setu` with the default outDir and target `js` is `build/js/src/app.js`. The module
 * path must end in `.setu`; the suffix is replaced by the target's extension. */
export function outputPathOf(modulePath: string, target: Target, outDir: string = DEFAULT_OUT_DIR): string {
  const stem = modulePath.endsWith(MODULE_SUFFIX)
    ? modulePath.slice(0, -MODULE_SUFFIX.length)
    : modulePath;
  return `${normalizeOutDir(outDir)}/${target}/${stem}${targetExtension(target)}`;
}

/** The outDir a request asks for: the default when it names none, with trailing slashes removed. */
function normalizeOutDir(outDir: string | undefined): string {
  if (outDir === undefined) return DEFAULT_OUT_DIR;
  const trimmed = outDir.replace(/\/+$/, "");
  return trimmed === "" ? DEFAULT_OUT_DIR : trimmed;
}

/** Why `modulePath` is not a module path the driver can lay out, or `null` when it is one.
 *
 * A module path is relative to the build root, `/`-separated and ends in `.setu`: no leading
 * `/`, no backslash, no `.` or `..` segment, no empty segment. The rule exists because the
 * output path is built from the module path, so a `..` there would write outside the target
 * tree. */
export function modulePathError(modulePath: string): string | null {
  if (modulePath === "") return "a module path is empty";
  if (modulePath.startsWith("/")) return `module path '${modulePath}' is absolute`;
  if (modulePath.includes("\\")) return `module path '${modulePath}' contains a backslash`;
  if (!modulePath.endsWith(MODULE_SUFFIX)) return `module path '${modulePath}' does not end in ${MODULE_SUFFIX}`;
  for (const segment of modulePath.split("/")) {
    if (segment === "") return `module path '${modulePath}' has an empty segment`;
    if (segment === "." || segment === "..") return `module path '${modulePath}' has a '${segment}' segment`;
  }
  return null;
}

/** The backend of one target over one HIR module. */
function emitFor(
  target: Target,
  module: HirModule,
): { code: string; diagnostics: readonly Diagnostic[] } {
  const emit = EMITTERS[target];
  return emit(module);
}

/** The emitter of every target a build can emit (audit backlog A-05). */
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

/** Count the diagnostics of each severity. */
function countDiagnostics(diagnostics: readonly Diagnostic[]): BuildCounts {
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

/** A text comparison that does not depend on the locale: the module path order. */
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** The result of a build that was refused before it compiled anything. */
function refused(
  targets: readonly Target[],
  modules: readonly string[],
  errors: readonly BuildError[],
): BuildResult {
  const outputs: TargetOutput[] = targets.map((target) => ({
    target,
    files: new Map<string, string>(),
    diagnostics: [],
    ok: false,
    blocked: true,
  }));
  return {
    targets,
    modules,
    moduleBuilds: modules.map((module) => ({ module, diagnostics: [], blocked: true })),
    outputs,
    diagnostics: [],
    errors,
    counts: { total: 0, errors: 0, warnings: 0, infos: 0 },
    ok: false,
    blocked: true,
    files: new Map<string, string>(),
  };
}

/** Run one build: select the targets, run the front end once per module, emit each target.
 *
 * See the module header for the layout, the blocking rules and the determinism rule. */
export function build(request: BuildRequest): BuildResult {
  const selection = parseTargetList(request.targets);

  const errors: BuildError[] = [...selection.errors];
  if (request.modules.length === 0) {
    errors.push({ kind: "no-modules", value: "", message: "no module to build" });
  }
  const byPath = new Map<string, BuildModule>();
  for (const module of request.modules) {
    const pathProblem = modulePathError(module.path);
    if (pathProblem !== null) {
      errors.push({ kind: "invalid-module-path", value: module.path, message: pathProblem });
      continue;
    }
    if (byPath.has(module.path)) {
      errors.push({
        kind: "duplicate-module",
        value: module.path,
        message: `module '${module.path}' is given more than once`,
      });
      continue;
    }
    byPath.set(module.path, module);
  }

  const modules = [...byPath.keys()].sort(compareText);
  if (errors.length > 0) return refused(selection.targets, modules, errors);

  const targets = selection.targets;
  const outDir = normalizeOutDir(request.outDir);

  // The front end runs once per module, however many targets the build emits.
  const frontEnds = new Map<string, FrontEndResult>();
  const moduleBuilds: ModuleBuild[] = [];
  for (const modulePath of modules) {
    const module = byPath.get(modulePath);
    if (module === undefined) continue;
    const frontEnd = runFrontEnd(module.source);
    frontEnds.set(modulePath, frontEnd);
    moduleBuilds.push({
      module: modulePath,
      diagnostics: frontEnd.diagnostics,
      blocked: frontEnd.blocked,
    });
  }

  const outputs: TargetOutput[] = [];
  const allDiagnostics: Diagnostic[] = [];
  for (const moduleBuild of moduleBuilds) allDiagnostics.push(...moduleBuild.diagnostics);

  for (const target of targets) {
    const files = new Map<string, string>();
    const diagnostics: Diagnostic[] = [];
    let targetBlocked = false;
    for (const modulePath of modules) {
      const frontEnd = frontEnds.get(modulePath);
      if (frontEnd === undefined || frontEnd.blocked) continue;
      const emitted = emitFor(target, frontEnd.hir);
      diagnostics.push(...emitted.diagnostics);
      if (countErrors(emitted.diagnostics) > 0) {
        targetBlocked = true;
        continue;
      }
      files.set(outputPathOf(modulePath, target, outDir), emitted.code);
    }
    allDiagnostics.push(...diagnostics);
    outputs.push({
      target,
      files,
      diagnostics,
      ok: !targetBlocked,
      blocked: targetBlocked,
    });
  }

  const allFiles = new Map<string, string>();
  for (const output of outputs) {
    for (const [path, code] of output.files) allFiles.set(path, code);
  }

  const counts = countDiagnostics(allDiagnostics);
  const everyModuleBlocked = moduleBuilds.every((moduleBuild) => moduleBuild.blocked);
  return {
    targets,
    modules,
    moduleBuilds,
    outputs,
    diagnostics: allDiagnostics,
    errors: [],
    counts,
    ok: counts.errors === 0,
    blocked: everyModuleBlocked,
    files: allFiles,
  };
}

/** What `buildFromFiles` accepts: the same build, over files on disk. */
export interface BuildFilesRequest {
  /** The directory the module paths are relative to. */
  readonly root: string;
  /** The source files to build: absolute, or relative to the current directory. */
  readonly paths: readonly string[];
  /** The targets to emit: the parsed list, or the raw `--target` value (`"js,py"`). */
  readonly targets: readonly Target[] | string;
  /** The directory the target trees are written under. Default `build`. */
  readonly outDir?: string;
  /** Read a file as UTF-8 text. Defaults to the real filesystem. */
  readonly readFile?: (path: string) => string;
}

/** Build source files on disk: read each file, then run `build` over the modules.
 *
 * The module path of a file is its path relative to `root`, with `/` separators, so a file at
 * `<root>/src/app.setu` is module `src/app.setu` and is emitted to `build/js/src/app.js`. A file
 * that cannot be read is reported as an `unreadable-module` error and blocks the build. */
export function buildFromFiles(request: BuildFilesRequest): BuildResult {
  const readFile = request.readFile ?? ((path: string) => readFileSync(path, "utf8"));
  const modules: BuildModule[] = [];
  const errors: BuildError[] = [];
  for (const path of request.paths) {
    const modulePath = relative(request.root, path).split(sep).join("/");
    try {
      modules.push({ path: modulePath, source: readFile(path) });
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      errors.push({
        kind: "unreadable-module",
        value: modulePath,
        message: `cannot read module '${modulePath}': ${cause}`,
      });
    }
  }
  if (errors.length > 0) {
    const selection = parseTargetList(request.targets);
    return refused(
      selection.targets,
      modules.map((module) => module.path).sort(compareText),
      [...selection.errors, ...errors],
    );
  }
  return build({
    modules,
    targets: request.targets,
    ...(request.outDir === undefined ? {} : { outDir: request.outDir }),
  });
}

/** What `writeBuild` needs from the world outside the compiler. */
export interface BuildIo {
  /** Write a file as UTF-8 text, creating its parent directories. */
  writeFile(path: string, content: string): void;
}

/** The real filesystem. */
export const defaultBuildIo: BuildIo = {
  writeFile(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
  },
};

/** Write every emitted file of a build where the result says it goes, and return the paths
 *  written, in the order of the result's file map. A blocked build has no files, so this writes
 *  nothing and returns an empty list. */
export function writeBuild(result: BuildResult, io: BuildIo = defaultBuildIo): readonly string[] {
  const written: string[] = [];
  for (const [path, code] of result.files) {
    io.writeFile(path, code);
    written.push(path);
  }
  return written;
}

/** The targets a build can emit, re-exported for callers that only import the driver. */
export { BUILD_TARGETS };
export type { Target };
