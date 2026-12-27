/** Setu compiler — the JavaScript backend: module layout and imports (WP-028).
 *
 * Plan: BACK-001 (JavaScript backend), PASS-036 (code emitter), LANG-097 (module resolution),
 * LANG-037 (imports and exports), WP-028.
 *
 * `emitJsModule` (WP-026, WP-027) lowers one HIR module to JavaScript. This module is the step
 * above it: it lays a whole *package* out as ES modules.
 *
 * ## The layout rule
 *
 * One Setu module is one `.mjs` file, at the path derived from the module id. The module id is
 * the module path of the source file, its segments joined by "." (`billing.invoice`); the file
 * path is those segments as directories, with the `.mjs` extension:
 *
 *   billing.invoice  ->  billing/invoice.mjs
 *   main             ->  main.mjs
 *
 * The mapping is the inverse of the source layout (`src/billing/invoice.setu` is module
 * `billing.invoice`), so a package that is `src/a/b.setu` in Setu is `a/b.mjs` in the emitted
 * tree. There is no `src/` prefix and no `dist/` prefix: the emitted tree *is* the package.
 * A module id that is not a module path (an empty segment, a segment that is not an identifier)
 * names no file and is reported (E8911).
 *
 * ## Imports
 *
 * A Setu import `import "billing/invoice" as invoice` becomes a JavaScript *named* import from
 * the generated file, with the specifier rewritten to the relative path between the two emitted
 * files (LANG-097: "rewritten to the target's module system by the import rewriter"):
 *
 *   // main.mjs
 *   import { total } from "./billing/invoice.mjs";
 *   // billing/invoice.mjs
 *   import { amount } from "./money.mjs";
 *
 * Only the items the importing module actually names (`invoice.total`) are imported, and only
 * when the target module exports them, so an import never drags in an item the module does not
 * use. The names are the ones the target module exports, in alphabetical order — the emitted
 * import list is a function of the two modules, never of the order the emitter walked them.
 * An import whose items are all unused (or a module with no public item at all) is emitted as a
 * side-effect import, `import "./billing/money.mjs";`, so the target's module initialiser still
 * runs; that is what the Setu import asks for.
 *
 * The local binding is the imported item's name. When the name is already taken in the
 * importing module — by its own declaration, by the runtime shim, or by an earlier import of the
 * same name — the binding is renamed to `<alias>_<name>` (then `_2`, `_3`, ...), and every
 * `alias.name` reference in the module is rewritten to that binding. Two modules may therefore
 * both export `total` and one module may import both.
 *
 * ## Exports
 *
 * A declaration marked `pub` is exported. In the HIR the visibility is carried by
 * `HirFunction.exported` only (the grammar marks `pub` on `fn`), so `pub fn` becomes
 * `export function`; every other declaration is module-private and is not exported. The import
 * lists this module emits are read from the same flag, so an emitted import names exactly the
 * names the target file exports.
 *
 * ## What is reported, never dropped silently
 *
 *   E8909  two modules of the program have the same module id (the later one is skipped)
 *   E8910  an import the backend cannot map: the module id names no module of the program, or
 *          the item an alias names is not exported by the target module
 *   E8911  a module id that names no file (empty or non-identifier segment), or a module given
 *          without an id and without a declared `module` name
 *
 * An import that cannot be mapped keeps the single-module fallback: a comment in the emitted
 * file and an E8906 diagnostic from the emitter. Nothing is silently omitted.
 *
 * ## Determinism
 *
 * The result is a function of the modules alone. The file map is built in module id order, so
 * the order the modules are passed in does not matter (except for two modules with the same id,
 * where the first one given wins); import items are sorted; every emitted file ends in one
 * newline.
 *
 * ## Gaps
 *
 *   - the runtime shim (`src/backend/js/runtime.ts`) is inlined into every emitted file, so a
 *     package of n modules carries n copies of it. A shared `runtime.mjs` needs the shim to
 *     export its bindings, which is a change to WP-026's runtime contract;
 *   - the standard library is not a package of modules yet, so `import "std/json"` is E8910;
 *   - a struct, enum or const has no visibility in the HIR, so it cannot be exported (and
 *     cannot be imported from another module) until the HIR carries the flag;
 *   - the emitted module map is text, not written to disk: the caller chooses the output root.
 */

import type { Diagnostic, Span } from "../../frontend/token.js";
import { resolveModuleSpec, stringLiteralValue } from "../../frontend/module-graph.js";
import { hirChildren, type HirModule, type HirNode } from "../../hir/hir.js";
import {
  emitJsModule,
  JS_BACKEND_DIAGNOSTIC_RECORDS,
  type JsBackendDiagnosticCode,
  type JsImportBinding,
  type JsImportItem,
} from "./emit.js";
import { RUNTIME_NAME } from "./runtime.js";

/** The file extension of an emitted JavaScript module. */
export const JS_MODULE_EXTENSION = ".mjs";

/** One module of a program: its module id (the module path, `billing.invoice`) and its HIR. */
export interface JsProgramModule {
  readonly id: string;
  readonly module: HirModule;
}

/** What `emitJsProgram` accepts per module: the module with its id, or a bare `HirModule`,
 *  whose declared `module` name is then used as the id. */
export type JsProgramInput = HirModule | JsProgramModule;

/** Options of one program emit run. */
export interface JsProgramOptions {
  /** A file-based loader may supply the exact edge used by the type checker.
   *  The library default keeps resolving package-relative module specs. */
  readonly resolveImport?: (from: string, spec: string) => string | null;
  /** Passed to the per-module emitter; `"inline"` (the default) puts the runtime shim in every
   *  emitted file, so each file runs on its own. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting a program: the emitted files by path, and the diagnostics. */
export interface JsProgramResult {
  /** Emitted JavaScript, keyed by the package-relative path of the file (`billing/invoice.mjs`).
   *  Inserted in module id order, so iterating the map is deterministic. */
  readonly files: ReadonlyMap<string, string>;
  readonly diagnostics: readonly Diagnostic[];
}

/** The module path segment pattern: the same rule `module-graph.ts` resolves module ids with. */
const SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The emitted file of a module id: `billing.invoice` -> `billing/invoice.mjs`.
 *  `null` when the id is not a module path (an empty id, or a segment that is not an
 *  identifier), because then it names no file. */
export function jsFilePathOfModuleId(moduleId: string): string | null {
  if (moduleId === "") return null;
  const segments = moduleId.split(".");
  for (const segment of segments) if (!SEGMENT.test(segment)) return null;
  return `${segments.join("/")}${JS_MODULE_EXTENSION}`;
}

/** The import specifier from one emitted file to another: the relative path between them,
 *  with "/" separators and a leading `./` (`main.mjs` -> `billing/invoice.mjs` is
 *  `./billing/invoice.mjs`; `billing/invoice.mjs` -> `billing/money.mjs` is `./money.mjs`). */
export function jsImportSpecifier(fromFile: string, toFile: string): string {
  const from = directorySegments(fromFile);
  const to = toFile.split("/");
  let common = 0;
  while (
    common < from.length &&
    common < to.length - 1 &&
    from[common] === to[common]
  ) {
    common += 1;
  }
  const up = from.slice(common).map(() => "..");
  const down = to.slice(common);
  const parts = [...up, ...down];
  const specifier = parts.join("/");
  return specifier.startsWith(".") ? specifier : `./${specifier}`;
}

/** The directory segments of a file path (`billing/invoice.mjs` -> `["billing"]`). */
function directorySegments(file: string): string[] {
  const index = file.lastIndexOf("/");
  if (index < 0) return [];
  return file.slice(0, index).split("/").filter((segment) => segment !== "");
}

/** The names a module exports: its `pub` declarations, sorted. The HIR carries the visibility on
 *  functions only (`HirFunction.exported`), so a `pub fn` is the exported item of a module. */
export function exportedNames(module: HirModule): string[] {
  const names: string[] = [];
  for (const declaration of module.declarations) {
    if (declaration.kind === "function" && declaration.exported) names.push(declaration.name);
  }
  return names.sort(compareText);
}

/** The names a module declares locally, plus the bindings the emitted module already has (the
 *  runtime namespace and `print`). A local import binding may not reuse one of these. */
function localNames(module: HirModule): Set<string> {
  const names = new Set<string>([RUNTIME_NAME, "print"]);
  for (const declaration of module.declarations) names.add(declaration.name);
  // A rewritten alias.member is a bare identifier, even inside a nested function.
  // Reserve every lexical binding before choosing any import's local spelling.
  const visit = (node: HirNode): void => {
    if (node.kind === "param" || node.kind === "letStmt" || node.kind === "identPat" || node.kind === "atPat" ||
        (node.kind === "patField" && node.pattern === null) ||
        (node.kind === "catchClause" && node.name !== null)) {
      if (node.name !== null) names.add(node.name);
    }
    for (const child of hirChildren(node)) visit(child);
  };
  visit(module);
  return names;
}

/** The item names a module reaches through one import alias: every `alias.name` member
 *  expression of the module. Read-only walk over the HIR. */
export function referencedItems(module: HirModule, alias: string): Set<string> {
  const used = new Set<string>();
  const visit = (node: HirNode): void => {
    if (node.kind === "member" && node.object.kind === "ident" && node.object.name === alias) {
      used.add(node.name);
    }
    for (const child of hirChildren(node)) visit(child);
  };
  visit(module);
  return used;
}

/** A text comparison that does not depend on the locale: the ordering the module graph uses. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The module id of one entry: its own `id`, or the module's declared `module` name. */
function moduleIdOf(entry: JsProgramInput): string | null {
  return "id" in entry ? entry.id : entry.name;
}

/** The HIR module of one entry. */
function hirOfEntry(entry: JsProgramInput): HirModule {
  return "id" in entry ? entry.module : entry;
}

/** One module of the program, with what the emitter needs to know about it. */
interface ProgramModule {
  readonly id: string;
  readonly file: string;
  readonly module: HirModule;
  readonly exports: ReadonlySet<string>;
}

/** Emit a whole package as ES modules: one `.mjs` file per Setu module, at the path derived
 *  from the module id, with the import specifiers rewritten to the generated file paths.
 *
 * Pure: the same modules always give the same files and the same diagnostics. See the module
 * comment for the layout rule, the import and export rules, and the diagnostics. */
export function emitJsProgram(
  entries: readonly JsProgramInput[],
  options: JsProgramOptions = {},
): JsProgramResult {
  const diagnostics: Diagnostic[] = [];
  const report = (code: JsBackendDiagnosticCode, span: Span, detail: string): void => {
    const record = JS_BACKEND_DIAGNOSTIC_RECORDS[code];
    diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  };

  // 1. Index the modules by module id: the layout, the ids and the exports of the program.
  const program = new Map<string, ProgramModule>();
  for (const entry of entries) {
    const module = hirOfEntry(entry);
    const id = moduleIdOf(entry);
    if (id === null) {
      report("E8911", module.span, "a module with no module id and no declared module name");
      continue;
    }
    const file = jsFilePathOfModuleId(id);
    if (file === null) {
      report("E8911", module.span, `module id '${id}'`);
      continue;
    }
    if (program.has(id)) {
      report("E8909", module.span, `module id '${id}'`);
      continue;
    }
    program.set(id, {
      id,
      file,
      module,
      exports: new Set(exportedNames(module)),
    });
  }

  // 2. Emit every module, in module id order, so the file map does not depend on input order.
  const files = new Map<string, string>();
  for (const id of [...program.keys()].sort(compareText)) {
    const current = program.get(id);
    if (current === undefined) continue;
    const bindings: (JsImportBinding | null)[] = [];
    // The local names of the module, plus the ones the earlier imports of this module took: a
    // second import of the same item name is renamed, never declared twice.
    const taken = localNames(current.module);
    for (const imported of current.module.imports) {
      const source = stringLiteralValue(imported.path);
      const resolved = options.resolveImport === undefined
        ? resolveModuleSpec(source)?.modulePath ?? null
        : options.resolveImport(current.id, source);
      const target = resolved === null ? undefined : program.get(resolved);
      if (target === undefined) {
        // Not a module of this program: leave it unmapped, so the emitter keeps the comment and
        // reports E8906. One entry is still pushed, to keep the bindings aligned with the
        // module's imports.
        report("E8910", imported.span, `import "${source}"`);
        bindings.push(null);
        continue;
      }
      bindings.push({
        source,
        specifier: jsImportSpecifier(current.file, target.file),
        alias: imported.alias,
        moduleId: target.id,
        items: importItems(current, target, imported.alias, taken),
      });
    }
    const result = emitJsModule(current.module, {
      runtime: options.runtime ?? "inline",
      imports: bindings,
    });
    files.set(current.file, result.code);
    diagnostics.push(...result.diagnostics);
  }

  return { files, diagnostics };
}

/** The items one import brings into a module: the names the module reaches through the alias
 *  that the target module exports, each with its local binding in the importing module. */
function importItems(
  current: ProgramModule,
  target: ProgramModule,
  alias: string | null,
  taken: Set<string>,
): JsImportItem[] {
  if (alias === null) return [];
  const items: JsImportItem[] = [];
  for (const name of [...referencedItems(current.module, alias)].sort(compareText)) {
    if (!target.exports.has(name)) continue;
    let local = name;
    if (taken.has(local)) {
      local = `${alias}_${name}`;
      let n = 2;
      while (taken.has(local)) {
        local = `${alias}_${name}_${n}`;
        n += 1;
      }
    }
    taken.add(local);
    items.push({ name, local });
  }
  return items;
}
