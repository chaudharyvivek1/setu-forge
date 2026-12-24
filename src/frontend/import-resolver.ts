/** Setu frontend — import resolver (PASS-005).
 *
 * Plan: PASS-005 ("links every import to a module id and builds the package's item table";
 * checks: unknown module, unknown import item, private item imported), LANG-037 (imports and
 * exports: "imports name the items they use", "every public item is exported by default unless
 * marked private", "wildcard imports are not allowed"), LANG-097 (module resolution).
 *
 * The pass is a pure function of its input: the same package gives the same tables, the same
 * resolved imports and the same diagnostics, in the same order. It takes a file map or a loader
 * and never touches the filesystem.
 *
 * What it does
 *   1. builds the module graph (PASS-001, `buildModuleGraph`), which resolves every import path
 *      to a module id;
 *   2. builds the package item table: the public items of every module — fn, struct, enum,
 *      trait, type alias and const, public when marked `pub` (LANG-039: "items are module-private
 *      unless marked pub");
 *   3. links every import to its module id and to the items it names, and reports:
 *        E3005  unknown module        — the path resolves to no module of the package
 *        E3006  unknown import item   — the module has no such public item
 *        E3004  private item imported — the item exists but is not public
 *        E3007  module import cycle   — two or more modules import each other
 *
 * Which items an import names
 *   Grammar v0.1 writes an import as `import "path" [as name]` (grammar/setu.ebnf), so an import
 *   declaration itself carries no item list. An import that binds a module name — `import
 *   "billing/invoice" as invoice` — names the items it uses at its use sites: every `invoice.x`
 *   member reference in the importing module asks for item `x` of that module. `ImportRequest`
 *   also takes an explicit item list, for the item-list form of LANG-037 when the grammar gains
 *   it, and for direct API use. A wildcard request (`items: ["*"]`) is rejected: wildcard imports
 *   are not allowed (LANG-037), and no module has an item named `*`, so it is E3006.
 *
 * Known gaps (see summary.md): the grammar marks only `fn` with `pub`, so a struct, enum, trait,
 * type alias or const is recorded as an item with `public: false`; `pub(crate)` is not in the
 * grammar and is not modelled; the declared `module` name is not compared with the file path
 * here (that is E2029, a source-loader check).
 */

import { isCstNode, cstLeaves, type CstNode } from "./cst.js";
import type { DiagnosticRecord } from "./lexer.js";
import {
  buildModuleGraph,
  compareText,
  resolveModuleSpec,
  type FileMap,
  type ModuleGraph,
  type ModuleGraphOptions,
  type ModuleId,
  type ModuleImport,
  type ModuleNode,
  type SourceLoader,
} from "./module-graph.js";
import type { Diagnostic, Span } from "./token.js";

/** The kinds of item a module exports. */
export type ItemKind = "fn" | "struct" | "enum" | "trait" | "typeAlias" | "const";

/** The CST node kind of each item kind, and the name each one carries in the plan. */
const ITEM_KINDS: ReadonlyArray<readonly [CstNode["kind"], ItemKind]> = [
  ["fnDecl", "fn"],
  ["structDecl", "struct"],
  ["enumDecl", "enum"],
  ["traitDecl", "trait"],
  ["typeAlias", "typeAlias"],
  ["constDecl", "const"],
];

/** Every E30xx diagnostic record this pass reports, verbatim from the plan's "Compiler record"
 *  blocks (docs/setu-plan/02-compiler/diagnostics/E3004.md, E3005.md, E3006.md, E3007.md). */
export const DIAGNOSTIC_RECORDS: Readonly<Record<string, DiagnosticRecord>> = {
  E3004: {
    code: "E3004",
    severity: "error",
    title: "Private item imported",
    cause: "The imported item is not public.",
    fix: "Make it pub in its module, or use the public API.",
  },
  E3005: {
    code: "E3005",
    severity: "error",
    title: "Unknown module",
    cause: "The import path does not resolve to a module in the package or a dependency.",
    fix: "Check the path and add the dependency to setu.toml.",
  },
  E3006: {
    code: "E3006",
    severity: "error",
    title: "Unknown import item",
    cause: "The module exists but has no such public item.",
    fix: "Check the name; list the module's public items with `setu doc`.",
  },
  E3007: {
    code: "E3007",
    severity: "error",
    title: "Module import cycle",
    cause: "Two or more modules import each other.",
    fix: "Move the shared type into a third module.",
  },
};

/** One item a module declares. `public` is true when the declaration is marked `pub`. */
export interface ModuleItem {
  readonly name: string;
  readonly kind: ItemKind;
  readonly public: boolean;
  /** The span of the declaration. */
  readonly span: Span;
}

/** The item table of one module: every item it declares, in source order. */
export interface ModuleTable {
  readonly moduleId: ModuleId;
  readonly file: string;
  readonly items: readonly ModuleItem[];
}

/** One public item an import resolved to. */
export interface ResolvedItem {
  readonly name: string;
  readonly kind: ItemKind;
  readonly span: Span;
}

/** One item name an import asks for, with the span it is written at. */
export interface ItemRequest {
  readonly name: string;
  readonly span: Span;
}

/** One import, as the resolver receives it. */
export interface ImportRequest {
  /** The path written in the import, without its quotes. */
  readonly spec: string;
  /** The `as` name, or `null`. */
  readonly alias: string | null;
  /** The items the import names; `[]` when it names none. */
  readonly items: readonly ItemRequest[];
  /** The span of the import declaration. */
  readonly span: Span;
  /** The span of the path string, where an unknown module is reported. */
  readonly specSpan: Span;
}

/** One import of the package, linked to its module id and to the public items it names. */
export interface ResolvedImport {
  /** The importing module. */
  readonly from: ModuleId;
  /** The path as written. */
  readonly spec: string;
  /** The module id the path resolves to. */
  readonly moduleId: ModuleId;
  /** The file of that module. */
  readonly file: string;
  /** The `as` name, or `null`. */
  readonly alias: string | null;
  /** The item names the import asked for, sorted and deduplicated. */
  readonly requested: readonly string[];
  /** The public items the import resolved to, sorted by name. */
  readonly items: readonly ResolvedItem[];
  /** The span of the import declaration. */
  readonly span: Span;
}

/** A diagnostic of this pass: the plan's record, the span, and where it was found. */
export interface ResolutionDiagnostic extends Diagnostic {
  /** The module the diagnostic is reported in: the importer. */
  readonly moduleId: ModuleId;
  /** The specific cause — the path, the item or the cycle — as text. */
  readonly detail: string;
}

/** The result of PASS-005 over one package. Every list is sorted: the output is deterministic. */
export interface PackageResolution {
  readonly graph: ModuleGraph;
  /** The item table of every module, sorted by module id. */
  readonly tables: readonly ModuleTable[];
  /** Every import that resolved to a module id, sorted by importer then source position. */
  readonly imports: readonly ResolvedImport[];
  /** The diagnostics, sorted by module id, then span, then code. */
  readonly diagnostics: readonly ResolutionDiagnostic[];
}

/** Build the diagnostic of a record, at a span, in a module. */
export function diagnosticFor(
  code: string,
  span: Span,
  moduleId: ModuleId,
  detail: string,
): ResolutionDiagnostic {
  const record = DIAGNOSTIC_RECORDS[code];
  if (record === undefined) throw new Error(`unknown diagnostic code ${code}`);
  return {
    code: record.code,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    moduleId,
    detail,
  };
}

/** The first identifier leaf of a node, or `null`. */
function firstIdent(node: CstNode): string | null {
  for (const leaf of cstLeaves(node)) if (leaf.token.kind === "ident") return leaf.token.text;
  return null;
}

/** True when the declaration starts with `pub`. */
function isPublic(node: CstNode): boolean {
  for (const leaf of cstLeaves(node)) {
    if (leaf.token.kind === "keyword") return leaf.token.text === "pub";
    if (leaf.token.kind === "newline") continue;
    return false;
  }
  return false;
}

/** The items one module declares: the top-level declarations of fn, struct, enum, trait, type
 *  alias and const kind (LANG-037, LANG-039). `impl`, `agent` and `macro` are not items. */
export function moduleItems(tree: CstNode): ModuleItem[] {
  const items: ModuleItem[] = [];
  for (const child of tree.children) {
    if (!isCstNode(child)) continue;
    const entry = ITEM_KINDS.find(([kind]) => kind === child.kind);
    if (entry === undefined) continue;
    const name = firstIdent(child);
    if (name === null) continue;
    items.push({ name, kind: entry[1], public: isPublic(child), span: child.span });
  }
  return items;
}

/** The package item table: the items of every module, one table per module (PASS-005). */
export function buildItemTables(graph: ModuleGraph): ModuleTable[] {
  return graph.modules.map((node) => ({
    moduleId: node.id,
    file: node.file,
    items: moduleItems(node.tree),
  }));
}

/** Every `alias.name` member reference of a module: the items an import names at its use sites. */
export function itemReferences(tree: CstNode, alias: string): ItemRequest[] {
  const out: ItemRequest[] = [];
  const walk = (node: CstNode): void => {
    if (node.kind === "member") {
      const base = node.children[0];
      if (base !== undefined && isCstNode(base) && base.kind === "ident") {
        const leaves = cstLeaves(node);
        const baseText = leaves[0]?.token.text;
        const nameLeaf = leaves[leaves.length - 1];
        if (baseText === alias && nameLeaf !== undefined && nameLeaf !== leaves[0]) {
          out.push({ name: nameLeaf.token.text, span: nameLeaf.span });
        }
      }
    }
    for (const child of node.children) if (isCstNode(child)) walk(child);
  };
  walk(tree);
  return out;
}

/** The items one import of a module names: its alias's member references, or the explicit list. */
function requestedItems(node: ModuleNode, imp: ModuleImport): ItemRequest[] {
  if (imp.alias === null) return [];
  return itemReferences(node.tree, imp.alias);
}

/** The sorted, deduplicated names of an item request list. */
function requestedNames(items: readonly ItemRequest[]): string[] {
  const names = new Set<string>();
  for (const item of items) names.add(item.name);
  return [...names].sort(compareText);
}

/** Resolve one import against the package item table (PASS-005).
 *
 * `tables` is the package item table by module id. The result is `{ resolved, diagnostics }`:
 * `resolved` is `null` when the path names no module of the package (E3005), and holds the
 * public items the import names otherwise. An item that the module declares but does not mark
 * `pub` is E3004; an item it does not declare at all is E3006.
 */
export function resolveImport(
  from: ModuleId,
  request: ImportRequest,
  graph: ModuleGraph,
  tables: ReadonlyMap<ModuleId, ModuleTable>,
): { resolved: ResolvedImport | null; diagnostics: ResolutionDiagnostic[] } {
  const diagnostics: ResolutionDiagnostic[] = [];
  const file = resolveModuleSpec(request.spec, graph.root)?.file ?? null;
  const target = graph.modules.find((node) => node.file === file);
  if (target === undefined) {
    diagnostics.push(
      diagnosticFor(
        "E3005",
        request.specSpan,
        from,
        `import "${request.spec}" resolves to no module in the package`,
      ),
    );
    return { resolved: null, diagnostics };
  }

  const table = tables.get(target.id);
  const items: ResolvedItem[] = [];
  for (const name of requestedNames(request.items)) {
    const declared = table?.items.find((item) => item.name === name);
    if (declared === undefined) {
      diagnostics.push(
        diagnosticFor(
          "E3006",
          spanOfItem(request.items, name),
          from,
          `module ${target.id} has no item named ${name}`,
        ),
      );
      continue;
    }
    if (!declared.public) {
      diagnostics.push(
        diagnosticFor(
          "E3004",
          spanOfItem(request.items, name),
          from,
          `item ${name} of module ${target.id} is not pub`,
        ),
      );
      continue;
    }
    items.push({ name: declared.name, kind: declared.kind, span: declared.span });
  }

  const resolved: ResolvedImport = {
    from,
    spec: request.spec,
    moduleId: target.id,
    file: target.file,
    alias: request.alias,
    requested: requestedNames(request.items),
    items,
    span: request.span,
  };
  return { resolved, diagnostics };
}

/** The span of the first request for an item name. */
function spanOfItem(items: readonly ItemRequest[], name: string): Span {
  for (const item of items) if (item.name === name) return item.span;
  return { start: 0, end: 0 };
}

/** Resolve a whole package: module graph, item table, resolved imports and diagnostics (PASS-005). */
export function resolvePackage(
  source: FileMap | SourceLoader,
  options: ModuleGraphOptions = {},
): PackageResolution {
  const graph = buildModuleGraph(source, options);
  const tables = buildItemTables(graph);
  const byId = new Map<ModuleId, ModuleTable>(tables.map((table) => [table.moduleId, table]));
  const imports: ResolvedImport[] = [];
  const diagnostics: ResolutionDiagnostic[] = [];

  for (const node of graph.modules) {
    for (const imp of node.imports) {
      const request: ImportRequest = {
        spec: imp.spec,
        alias: imp.alias,
        items: requestedItems(node, imp),
        span: imp.span,
        specSpan: imp.specSpan,
      };
      const result = resolveImport(node.id, request, graph, byId);
      if (result.resolved !== null) imports.push(result.resolved);
      for (const diagnostic of result.diagnostics) diagnostics.push(diagnostic);
    }
  }

  for (const cycle of graph.cycles) {
    const path = [...cycle.modules, cycle.modules[0]].join(" -> ");
    diagnostics.push(
      diagnosticFor(
        "E3007",
        cycle.closing.span,
        cycle.modules[0] ?? cycle.closing.to ?? "",
        `import cycle: ${path}`,
      ),
    );
  }

  diagnostics.sort(
    (a, b) =>
      compareText(a.moduleId, b.moduleId) ||
      a.span.start - b.span.start ||
      compareText(a.code, b.code) ||
      compareText(a.detail, b.detail),
  );
  imports.sort(
    (a, b) => compareText(a.from, b.from) || a.span.start - b.span.start || compareText(a.moduleId, b.moduleId),
  );

  return { graph, tables, imports, diagnostics };
}

/** The diagnostics of one code, in the order the resolver reports them. */
export function diagnosticsOfCode(
  resolution: PackageResolution,
  code: string,
): ResolutionDiagnostic[] {
  return resolution.diagnostics.filter((diagnostic) => diagnostic.code === code);
}
