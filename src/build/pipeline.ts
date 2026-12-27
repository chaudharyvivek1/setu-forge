/** Setu compiler — the front end a build runs once per module (WP-046).
 *
 * Plan: OVR-008 (the pipeline), WP-046 (build driver and target selection).
 *
 * `runFrontEnd(source)` is the part of the pipeline that is the same for every target: lex, parse,
 * CST to AST, name resolution, type check, effect check, and the lowering to HIR. The build
 * driver runs it **once per module** and then emits each selected target from the same HIR, which
 * is the difference between a build of three targets and three separate compiles.
 *
 * The pass order is the one `src/cli.ts` runs for a single target (`emitSource`), and the split
 * into emission and analysis diagnostics is the one `src/cli.ts` documents:
 *
 *   - *emission* — lex, parse, CST to AST, HIR lowering. An error here means there is no module
 *     to emit, so the driver writes no file for the module on any target.
 *   - *analysis* — name resolution (E30xx), the type checker (E40xx), the effect check (E50xx).
 *     They report on a module the backends can already emit, so an analysis error is reported and
 *     counted but does not block the build. The type checker of this build is still incomplete
 *     against the language, so a build that refused to emit on an analysis error would refuse
 *     programs the backends handle.
 *
 * ## Imports (A-11, A-07a)
 *
 * A module may `import "math" as m` and use `m.double(21)`. `runFrontEnd(source, { imports })`
 * takes the item table (PASS-005) and the declarations of each module the file imports, so name
 * resolution binds `m.double` to the imported item and the type checker types it from the
 * imported module's own `fn` signature. The front end itself reads no file: `runFrontEndProgram`
 * is the step that does — it resolves each import path to the module file beside the importing
 * file (`resolveImportFile`), reads it through the caller's `readFile`, parses it once for its
 * item table and its declarations, follows its own imports, and then runs `runFrontEnd` over
 * every module of the program with its imports supplied.
 *
 * The import diagnostics are the import resolver's records (PASS-005): E3005 unknown module,
 * E3006 unknown import item, E3004 private item imported, each reported in the module that
 * writes the import, at the span of the path or of the member. Name resolution leaves those two
 * member diagnostics to this pass (`ResolveOptions.importItemDiagnostics`) so that one mistake
 * gives one diagnostic, with the code the plan gives it.
 *
 * With no `imports` the front end is exactly what it was before this work package: a single
 * module, checked on its own.
 *
 * This module does not import `src/cli.ts`: the driver is below the command surface, and the CLI
 * (WP-047) is free to change without changing what a build means. The pass order is the contract
 * the two share, and `tests/build/driver.test.ts` holds the driver to it.
 */

import { checkEffects } from "../effects/check.js";
import { checkExhaustiveness } from "../exhaustiveness/check.js";
import { checkOwnership } from "../ownership/check.js";
import { buildTraitTable } from "../traits/table.js";
import { checkImpls } from "../traits/resolve.js";
import { checkConcurrency, modelFromSource } from "../concurrency/check.js";
import type { SourceFile } from "../frontend/ast.js";
import { cstLeaves, isCstNode, type CstNode } from "../frontend/cst.js";
import { lower as lowerCstToAst } from "../frontend/cst-to-ast.js";
import {
  DIAGNOSTIC_RECORDS as IMPORT_DIAGNOSTIC_RECORDS,
  itemReferences,
  moduleItems,
  type ItemKind,
} from "../frontend/import-resolver.js";
import { lex } from "../frontend/lexer.js";
import {
  MODULE_EXTENSION,
  importSites,
  resolveImportFile,
  directoryOfFile,
  modulePathOfFile,
} from "../frontend/module-graph.js";
import { resolveNames, type ImportedItem } from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { SymbolKind } from "../frontend/symbols.js";
import type { Diagnostic, Span } from "../frontend/token.js";
import type { HirModule } from "../hir/hir.js";
import { lowerAst } from "../hir/lower.js";
import { checkExpressions } from "../typecheck/check.js";
import { checkDeclarations } from "../typecheck/decls.js";
import { compareTypeCheckDiagnostics } from "../typecheck/diagnostics.js";
import { buildDeclEnv, type DeclEnv } from "../typecheck/env.js";
import { createVarSupply } from "../types/types.js";

/** The result of the front end over one module's source text. */
export interface FrontEndResult {
  /** The lowered file: the AST every analysis pass ran on. */
  readonly ast: SourceFile;
  /** The HIR the target backends emit from. */
  readonly hir: HirModule;
  /** Every front-end diagnostic, in pass order: lex, parse, CST to AST, name resolution, type
   *  check, effects, HIR lowering. */
  readonly diagnostics: readonly Diagnostic[];
  /** The diagnostics of the passes that decide whether the module can be emitted: lex, parse,
   *  CST to AST and HIR lowering. */
  readonly emissionDiagnostics: readonly Diagnostic[];
  /** The diagnostics of the analysis passes: name resolution, type check, effects. */
  readonly analysisDiagnostics: readonly Diagnostic[];
  /** True when an emission pass reported an error: there is no module to emit. */
  readonly blocked: boolean;
}

/** One import of a module, as the front end receives it: the item table of the imported module
 *  (PASS-005) and its declarations. `runFrontEndProgram` builds these from the module files. */
export interface FrontEndImport {
  /** The import path exactly as the `import` declaration writes it, quotes included (`"math"`). */
  readonly path: string;
  /** The items the imported module declares, public and private. */
  readonly items: readonly ImportedItem[];
  /** The imported module's declarations, or `null` when its file could not be read. */
  readonly env: DeclEnv | null;
  /** The detail of the E3005 diagnostic when the module could not be loaded, else `null`. */
  readonly missing: string | null;
  /** The cycle closed at this import site, if any. */
  readonly cycle?: string;
}

/** The options of `runFrontEnd`. Everything is optional: with no options the front end runs over
 *  one module on its own, exactly as it did before imports were wired in. */
export interface FrontEndOptions {
  /** The imports of the module, in the order its `import` declarations are written. */
  readonly imports?: readonly FrontEndImport[];
}

/** The symbol kind of each kind of module item (PASS-005 item table to PASS-006 symbol table). */
const ITEM_SYMBOL_KIND: Readonly<Record<ItemKind, SymbolKind>> = {
  fn: "fn",
  struct: "struct",
  enum: "enum",
  trait: "trait",
  typeAlias: "typeAlias",
  const: "const",
};

/** The item table of one module, in the shape name resolution takes: the visibility a `pub`
 *  marker gives (LANG-039) and the symbol kind of each item. */
function importedItems(tree: CstNode): ImportedItem[] {
  return moduleItems(tree).map((item) => ({
    name: item.name,
    kind: ITEM_SYMBOL_KIND[item.kind],
    visibility: item.public ? "public" : "private",
  }));
}

/** One diagnostic of the import resolver's records, at a span, with the specific cause as text
 *  (the shape `src/backend/js/modules.ts` reports E89xx in). */
function importDiagnostic(code: "E3004" | "E3005" | "E3006" | "E3007", span: Span, detail: string): Diagnostic {
  const record = IMPORT_DIAGNOSTIC_RECORDS[code];
  if (record === undefined) throw new Error(`unknown diagnostic code ${code}`);
  return {
    code: record.code,
    severity: record.severity,
    title: record.title,
    cause: `${record.cause} (${detail})`,
    fix: record.fix,
    span,
  };
}

/** The import diagnostics of one module (PASS-005): an import whose module file was not found
 *  (E3005), and — for each `alias.item` reference — an item the imported module does not declare
 *  (E3006) or declares without `pub` (E3004). `imports` is in `importSites` order. */
function linkImports(tree: CstNode, imports: readonly FrontEndImport[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  importSites(tree).forEach((site, index) => {
    const imported = imports[index];
    if (imported === undefined) return;
    if (imported.missing !== null) {
      diagnostics.push(importDiagnostic("E3005", site.specSpan, imported.missing));
      return;
    }
    if (imported.cycle !== undefined) {
      diagnostics.push(importDiagnostic("E3007", site.specSpan, imported.cycle));
    }
    if (site.alias === null) return;
    for (const request of itemReferences(tree, site.alias)) {
      const declared = imported.items.find((item) => item.name === request.name);
      if (declared === undefined) {
        diagnostics.push(
          importDiagnostic("E3006", request.span, `module ${site.spec} has no item named ${request.name}`),
        );
        continue;
      }
      if (declared.visibility !== "public") {
        diagnostics.push(
          importDiagnostic(
            "E3004",
            request.span,
            `item ${request.name} of module ${site.spec} is not pub`,
          ),
        );
      }
    }
  });
  return diagnostics;
}

/** Run the whole front end over one module's source text, once, for every target.
 *
 * Every pass runs on what the one before it produced, so the result holds the whole cascade in
 * pass order. The function is pure: the same source text and the same imports give the same
 * result, every time. */
export function runFrontEnd(source: string, options: FrontEndOptions = {}): FrontEndResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lowerCstToAst(parsed.tree);
  const imports = options.imports ?? [];

  const resolution = resolveNames(
    lowered.ast,
    imports.length === 0
      ? {}
      : {
          imports: imports.map((one) => ({ path: one.path, items: one.items, samePackage: true })),
          importItemDiagnostics: "import-resolver",
        },
  );
  const declarations = checkDeclarations(resolution.ast, resolution);
  // A file the lexer, the parser or the lowering already reported an error for may be a recovery
  // tree, so the checker skips its flow check (audit finding B-02): an unclosed block is the
  // parser's E2004, and reporting a missing `return` on top of it would be a cascade.
  const recoveryTree = [...lexed.diagnostics, ...parsed.diagnostics, ...lowered.diagnostics].some(
    (diagnostic) => diagnostic.severity === "error",
  );
  const expressions = checkExpressions(resolution.ast, resolution, {
    imports: imports.map((one) => ({ path: one.path, env: one.env })),
    recoveryTree,
  });
  const typeCheck = [...declarations.diagnostics, ...expressions.diagnostics].sort(
    compareTypeCheckDiagnostics,
  );
  const effects = checkEffects(resolution.ast, { resolution });
  const exhaustiveness = checkExhaustiveness(resolution.ast, expressions.types);
  const ownership = checkOwnership(resolution.ast, { resolution });
  const concurrency = checkConcurrency(modelFromSource(source, { ast: resolution.ast }));
  // LANG-025: every impl block is checked against the trait it names (E3009 unknown trait,
  // E3026 duplicate impl, E3011 missing method, E3012 method the trait does not declare).
  const traitCheck = checkImpls(buildTraitTable(resolution.ast));
  const importDiagnostics = linkImports(parsed.tree, imports);

  // The types the expression check computed let the lowering mark `int / int` as integer
  // division (audit finding A-12).
  const hir = lowerAst(resolution.ast, { types: expressions.types, resolution });

  const emissionDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...hir.diagnostics,
  ];
  const analysisDiagnostics: Diagnostic[] = [
    ...importDiagnostics,
    ...resolution.diagnostics,
    ...typeCheck,
    ...exhaustiveness.diagnostics,
    ...ownership.diagnostics,
    ...concurrency.diagnostics,
    ...traitCheck.diagnostics,
    ...effects.diagnostics,
  ];
  const diagnostics: Diagnostic[] = [...emissionDiagnostics, ...analysisDiagnostics];
  return {
    ast: lowered.ast,
    hir: hir.hir,
    diagnostics,
    emissionDiagnostics,
    analysisDiagnostics,
    blocked: countErrors(emissionDiagnostics) > 0,
  };
}

/** One module of a program: where it came from and what the front end made of it. */
export interface ProgramModule {
  /** The module id: the module path (`math`, `lib.math`), which is also the emitted file's name. */
  readonly id: string;
  /** The file the module was read from, or `null` for a source text with no file. */
  readonly file: string | null;
  /** The source text the front end ran on. */
  readonly source: string;
  /** The front end's result for this module. */
  readonly frontEnd: FrontEndResult;
}

/** The result of the front end over a program: the entry module and every module it imports. */
export interface ProgramFrontEndResult {
  /** The modules: the entry module first, then the imported modules in the order they were
   *  loaded (each module's imports in source order, breadth first). */
  readonly modules: readonly ProgramModule[];
  /** The entry module (the same object as `modules[0]`). */
  readonly entry: ProgramModule;
}

/** The options of `runFrontEndProgram`: where the entry module lives and how to read a file. */
export interface ProgramOptions {
  /** The path of the entry module's file. An import path is resolved against its directory. */
  readonly file?: string;
  /** Read a file's text by path, or return `undefined` when there is no such file. */
  readonly readFile?: (path: string) => string | undefined;
}

/** One module the program loader has read: its text, its parsed tree and its declarations. */
interface LoadedModule {
  readonly id: string;
  readonly file: string | null;
  readonly source: string;
  readonly tree: CstNode;
  readonly items: readonly ImportedItem[];
  readonly env: DeclEnv;
  /** True when the module does not parse: its import declarations are not trusted, so its imports
   *  are not followed and it is checked on its own, as a single module. */
  readonly broken: boolean;
}

/** A module path segment: a Setu identifier. */
const SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The most modules one program may load.
 *
 * An import is followed to the file it names, and that file's own imports are followed in turn, so
 * a reader that answers every path with a text that imports again would grow without a bound (a
 * test's in-memory reader does exactly that: it returns the entry's own text for every path). A
 * program with more distinct modules than this reports the skipped imports. */
const MAX_PROGRAM_MODULES = 128;

/** The key a module is loaded under: its file, or the one source text with no file. */
function moduleKey(file: string | null): string {
  return file === null ? "\u0000source" : file;
}

/** The module id of the entry module: the name its `module` declaration fixes, else its file
 *  name without its extension, else `main`. */
function entryModuleId(tree: CstNode, file: string | null): string {
  for (const child of tree.children) {
    if (!isCstNode(child) || child.kind !== "moduleDecl") continue;
    for (const leaf of cstLeaves(child)) {
      if (leaf.token.kind === "ident") return leaf.token.text;
    }
  }
  if (file === null) return "main";
  const base = file.slice(file.lastIndexOf("/") + 1);
  const stem = base.endsWith(MODULE_EXTENSION) ? base.slice(0, base.length - MODULE_EXTENSION.length) : base;
  return SEGMENT.test(stem) ? stem : "main";
}

/** The detail of the E3005 diagnostic for an import whose module file could not be found. */
function missingDetail(spec: string, file: string | null, from: string | null): string {
  if (file === null) {
    return `import "${spec}" cannot be resolved: the importing module has no file to resolve it against`;
  }
  return from === null
    ? `import "${spec}" resolves to no module file: looked for ${file}`
    : `import "${spec}" resolves to no module file: looked for ${file} beside ${from}`;
}

/** Identify back edges on the actual file-relative graph. The package resolver uses
 *  package-relative specs, so resolving its input a second time would change the graph. */
function cycleSites(byFile: ReadonlyMap<string, LoadedModule>): Map<LoadedModule, Map<number, string>> {
  const closing = new Map<LoadedModule, Map<number, string>>();
  const done = new Set<LoadedModule>();
  const path: LoadedModule[] = [];
  const visit = (module: LoadedModule): void => {
    if (module.broken || module.file === null || done.has(module)) return;
    path.push(module);
    for (const site of importSites(module.tree)) {
      const target = resolveImportFile(site.spec, module.file);
      const child = target === null ? undefined : byFile.get(target);
      if (child === undefined) continue;
      const index = path.indexOf(child);
      if (index < 0) {
        visit(child);
        continue;
      }
      const sites = closing.get(module) ?? new Map<number, string>();
      sites.set(site.span.start, [...path.slice(index), child].map(item => item.id).join(" -> "));
      closing.set(module, sites);
    }
    path.pop();
    done.add(module);
  };
  for (const module of byFile.values()) visit(module);
  return closing;
}

/** Run the front end over a program: the entry module's source text, and every module it imports,
 *  read through `options.readFile` and resolved against the importing module's directory.
 *
 * This is the step that turns the module files a program is made of into the `FrontEndImport`s
 * `runFrontEnd` takes (A-11, A-07a). Each module is parsed once for its item table (PASS-005)
 * and its declarations; an import whose file cannot be read is reported as E3005 by the front
 * end of the module that writes it, and its alias gets an empty item table, so the rest of the
 * module still checks.
 *
 * Pure in the same sense as `runFrontEnd`: the same source, file and `readFile` give the same
 * modules and the same diagnostics, in the same order. */
export function runFrontEndProgram(
  source: string,
  options: ProgramOptions = {},
): ProgramFrontEndResult {
  const readFile = options.readFile;
  const entryFile = options.file ?? null;
  const root = entryFile === null ? "" : directoryOfFile(entryFile);

  // 1. the closure of the program: the entry module and every module it imports, read once and
  //    parsed once, breadth first, so the order does not depend on the file system.
  const loaded: LoadedModule[] = [];
  const byFile = new Map<string, LoadedModule>();
  // Reserve each file at enqueue time. Several parents can name the same pending child.
  const discovered = new Set([moduleKey(entryFile)]);
  /** The files an import named but the loader could not follow, and why. */
  const notFollowed = new Map<string, "unreadable" | "limit">();
  const pending: { readonly id: string | null; readonly file: string | null; readonly text: string }[] = [
    { id: null, file: entryFile, text: source },
  ];
  while (pending.length > 0) {
    const next = pending.shift();
    if (next === undefined) break;
    const key = moduleKey(next.file);
    if (byFile.has(key)) continue;
    const parsed = parse(lex(next.text).tokens);
    const lowered = lowerCstToAst(parsed.tree);
    const tree = parsed.tree;
    // A module that does not parse is checked on its own: its `import` declarations cannot be
    // trusted, so none of them is followed.
    const broken = countErrors(parsed.diagnostics) > 0 || countErrors(lowered.diagnostics) > 0;
    const id = next.id ?? entryModuleId(tree, next.file);
    const module: LoadedModule = {
      id,
      file: next.file,
      source: next.text,
      tree,
      items: importedItems(tree),
      env: buildDeclEnv(lowered.ast, createVarSupply()),
      broken,
    };
    byFile.set(key, module);
    loaded.push(module);
    if (broken || next.file === null || readFile === undefined) continue;
    for (const site of importSites(tree)) {
      const target = resolveImportFile(site.spec, next.file);
      if (target === null || discovered.has(moduleKey(target)) || notFollowed.has(target)) continue;
      if (discovered.size >= MAX_PROGRAM_MODULES) {
        notFollowed.set(target, "limit");
        continue;
      }
      const text = readFile(target);
      if (text === undefined) {
        notFollowed.set(target, "unreadable");
        continue;
      }
      // A local spec such as "util" can resolve to many files. Use the actual
      // package-relative file for the id, independently of discovery order.
      const id = modulePathOfFile(target, root);
      if (id === null) {
        notFollowed.set(target, "unreadable");
        continue;
      }
      discovered.add(moduleKey(target));
      pending.push({ id, file: target, text });
    }
  }

  // 2. each module's imports, then its front end: the item table and the declarations of every
  //    module it names, in the order the `import` declarations are written.
  const closing = cycleSites(byFile);
  const modules: ProgramModule[] = [];
  for (const module of loaded) {
    const imports: FrontEndImport[] = [];
    if (module.broken) {
      modules.push({
        id: module.id,
        file: module.file,
        source: module.source,
        frontEnd: runFrontEnd(module.source),
      });
      continue;
    }
    for (const site of importSites(module.tree)) {
      const target =
        module.file === null || readFile === undefined
          ? null
          : resolveImportFile(site.spec, module.file);
      const imported = target === null ? undefined : byFile.get(moduleKey(target));
      if (imported === undefined) {
        const reason = target === null ? "path" : (notFollowed.get(target) ?? "unreadable");
        imports.push({
          path: site.raw,
          items: [],
          env: null,
          missing: reason === "limit"
            ? `module limit ${MAX_PROGRAM_MODULES} reached before reading ${target}`
            : missingDetail(site.spec, target, module.file),
        });
        continue;
      }
      const cycle = closing.get(module)?.get(site.span.start);
      imports.push({
        path: site.raw, items: imported.items, env: imported.env, missing: null,
        ...(cycle === undefined ? {} : { cycle }),
      });
    }
    modules.push({
      id: module.id,
      file: module.file,
      source: module.source,
      frontEnd: runFrontEnd(module.source, imports.length === 0 ? {} : { imports }),
    });
  }

  const entry = modules[0];
  if (entry === undefined) {
    throw new Error("runFrontEndProgram: the program has no modules");
  }
  return { modules, entry };
}

/** How many of `diagnostics` are errors. */
export function countErrors(diagnostics: readonly Diagnostic[]): number {
  let errors = 0;
  for (const diagnostic of diagnostics) if (diagnostic.severity === "error") errors += 1;
  return errors;
}
