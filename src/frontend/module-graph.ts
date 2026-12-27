/** Setu frontend — module graph: module ids, module path resolution, import edges, cycles.
 *
 * Plan: PASS-001 (source loader — "reads files, resolves module paths, detects cycles in the
 * import graph", output: module graph), LANG-097 (module resolution — "a module path maps to a
 * file under src/, with one module per file and one package per directory tree", "resolution is
 * deterministic: the same import always names the same file, in every target").
 *
 * The graph is a pure function of its input: it takes a file map (path -> source text) or a
 * loader interface, and never touches the filesystem. Every list it returns is sorted, so two
 * runs over the same package — and two runs over the same files given in a different order —
 * produce the same graph.
 *
 * Module ids are the module path of the file: `src/billing/invoice.setu` has module id
 * `billing.invoice` and import path `billing/invoice`. The declared `module` name is recorded
 * (`declaredName`) but is not used as the id: the file path is the source of truth for
 * resolution (LANG-097), and the declared-name check is E2029 (PASS-001, not this pass).
 *
 * Known gaps (see summary.md):
 *   - grammar v0.1 writes an import as `import "path" [as name]` (string, no item list), so a
 *     module path is written with "/" (or dotted, as the reference page shows) inside a string;
 *   - the declared `module` name can only be a single identifier (a dotted name is E2001 in the
 *     parser), so a nested module declares its last segment and the id comes from the path.
 */

import { isCstNode, cstLeaves, type CstNode } from "./cst.js";
import { lex } from "./lexer.js";
import { parse } from "./parser.js";
import type { Span } from "./token.js";

/** A module id: the module path of the file, segments joined by "." — `billing.invoice`. */
export type ModuleId = string;

/** The package sources: file path -> source text. Paths are package-relative, e.g. `src/a.setu`. */
export type FileMap = Readonly<Record<string, string>>;

/** The file extension of a Setu module. One module per file. */
export const MODULE_EXTENSION = ".setu";

/** The directory a module path is resolved against (LANG-097: "a file under src/"). */
export const DEFAULT_SOURCE_ROOT = "src";

/** A source of module texts. The tests pass a file map; a real build can pass a disk loader. */
export interface SourceLoader {
  /** Every file path the loader can read, in any order (the graph sorts what it needs). */
  list(): readonly string[];
  /** The source text of one file, or `undefined` when there is no such file. */
  read(path: string): string | undefined;
}

/** A loader over an in-memory file map. The map is copied, so later edits to it are not seen. */
export function mapLoader(files: FileMap): SourceLoader {
  const copy: Record<string, string> = { ...files };
  const paths = Object.keys(copy).sort();
  return {
    list: () => paths,
    read: (path) => copy[path],
  };
}

/** A spec that names a module: its module path and the file the path maps to. */
export interface ResolvedModuleSpec {
  readonly modulePath: ModuleId;
  readonly file: string;
}

/** One `import` declaration of a module, with what its path resolves to inside the package. */
export interface ModuleImport {
  /** The path exactly as written in the import, without its quotes. */
  readonly spec: string;
  /** The `as` name, or `null` when the import names no local alias. */
  readonly alias: string | null;
  /** The module path the spec names, or `null` when the spec is not a module path. */
  readonly modulePath: ModuleId | null;
  /** The file the spec names, or `null` when the spec is not a module path. */
  readonly file: string | null;
  /** The module the spec resolves to inside the package, or `null` when no module has that file. */
  readonly to: ModuleId | null;
  /** The span of the `import` declaration. */
  readonly span: Span;
  /** The span of the path string, where an unknown module is reported. */
  readonly specSpan: Span;
}

/** One module of the package: its id, its file, its declarations and its imports. */
export interface ModuleNode {
  readonly id: ModuleId;
  readonly file: string;
  /** The name in the file's `module` declaration, or `null` when the file declares none. */
  readonly declaredName: string | null;
  /** The file's imports, in source order. */
  readonly imports: readonly ModuleImport[];
  /** The parsed CST of the file, kept so the import resolver does not parse the file twice. */
  readonly tree: CstNode;
}

/** One resolved import edge: `from` imports `to`. */
export interface ModuleEdge {
  readonly from: ModuleId;
  readonly to: ModuleId;
  readonly import: ModuleImport;
}

/** One cycle in the import graph. `modules` is the cycle path without repetition: `a` imports
 *  `b` and `b` imports `a` is `["a", "b"]`; `closing` is the import that closes it. */
export interface ModuleCycle {
  readonly modules: readonly ModuleId[];
  readonly closing: ModuleImport;
}

/** The module graph of one package. Every list is sorted; the graph is deterministic. */
export interface ModuleGraph {
  /** The source root the module paths were resolved against. */
  readonly root: string;
  /** The modules, sorted by module id. */
  readonly modules: readonly ModuleNode[];
  /** The import edges, sorted by `from`, then `to`, then source position. */
  readonly edges: readonly ModuleEdge[];
  /** Every distinct cycle, sorted by its module path. */
  readonly cycles: readonly ModuleCycle[];
  /** Files under the root that are not modules (wrong extension or unusable name), sorted. */
  readonly ignored: readonly string[];
}

/** Options shared by the graph and the resolver. */
export interface ModuleGraphOptions {
  /** The source root the module paths are resolved against. Defaults to `src`. */
  readonly root?: string;
}

/** A module path segment: a Setu identifier. */
const SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Paths are compared with "/" separators on every platform, so resolution is deterministic. */
function normalizeSlashes(path: string): string {
  return path.replace(/\\/g, "/");
}

/** The module id of a file: `src/billing/invoice.setu` -> `billing.invoice`.
 *  Returns `null` when the file is not a module of this source root. */
export function modulePathOfFile(file: string, root: string = DEFAULT_SOURCE_ROOT): ModuleId | null {
  const path = normalizeSlashes(file);
  const prefix = root === "" ? "" : root.endsWith("/") ? root : `${root}/`;
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length);
  if (!rest.endsWith(MODULE_EXTENSION)) return null;
  const stem = rest.slice(0, rest.length - MODULE_EXTENSION.length);
  const segments = stem.split("/");
  for (const segment of segments) if (!SEGMENT.test(segment)) return null;
  return segments.join(".");
}

/** The file of a module path: `billing.invoice` -> `src/billing/invoice.setu`. */
export function fileOfModulePath(modulePath: ModuleId, root: string = DEFAULT_SOURCE_ROOT): string {
  const prefix = root === "" ? "" : root.endsWith("/") ? root : `${root}/`;
  return `${prefix}${modulePath.split(".").join("/")}${MODULE_EXTENSION}`;
}

/** Resolve the path written in an import to a module path and a file (LANG-097).
 *
 * A module path is absolute from the source root and is written with "/" (`billing/invoice`,
 * the form the grammar's string import takes) or dotted (`billing.invoice`, the form the
 * reference page shows). A relative path (`./x`, `../x`), an empty spec, or a segment that is
 * not an identifier resolves to `null`: the import then names no module (E3005).
 */
export function resolveModuleSpec(
  spec: string,
  root: string = DEFAULT_SOURCE_ROOT,
): ResolvedModuleSpec | null {
  const text = spec.trim();
  if (text === "") return null;
  if (text.startsWith(".")) return null; // relative paths are not module paths
  const withoutExt = text.endsWith(MODULE_EXTENSION)
    ? text.slice(0, text.length - MODULE_EXTENSION.length)
    : text;
  if (withoutExt === "") return null;
  const segments = withoutExt.includes("/") ? withoutExt.split("/") : withoutExt.split(".");
  for (const segment of segments) if (!SEGMENT.test(segment)) return null;
  const modulePath = segments.join(".");
  return { modulePath, file: fileOfModulePath(modulePath, root) };
}

/** The first identifier leaf of a node, or `null`. */
function firstIdent(node: CstNode): string | null {
  for (const leaf of cstLeaves(node)) if (leaf.token.kind === "ident") return leaf.token.text;
  return null;
}

/** The value of a string literal token: its quotes removed and its escapes resolved. */
export function stringLiteralValue(text: string): string {
  const raw = text.startsWith('"') && text.endsWith('"') && text.length >= 2 ? text.slice(1, -1) : text;
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    if (ch !== "\\" || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    i += 1;
    const next = raw.charAt(i);
    out += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : next;
  }
  return out;
}

/** The name a `module` declaration fixes, or `null` when the file declares none. */
function declaredModuleName(tree: CstNode): string | null {
  for (const child of tree.children) {
    if (!isCstNode(child) || child.kind !== "moduleDecl") continue;
    return firstIdent(child);
  }
  return null;
}

/** One `import` declaration of a module, exactly as written: the path string, its span and the
 *  `as` name. It is what a caller that resolves imports against the filesystem needs (the CLI
 *  and `src/build/pipeline.ts`), without the module graph's file map. */
export interface ImportSite {
  /** The path exactly as written, its quotes removed (`billing/invoice`). */
  readonly spec: string;
  /** The path exactly as written, quotes included. */
  readonly raw: string;
  /** The span of the path string, where an unknown module is reported. */
  readonly specSpan: Span;
  /** The `as` name, or `null` when the import names no local alias. */
  readonly alias: string | null;
  /** The span of the `import` declaration. */
  readonly span: Span;
}

/** The `import` declarations of one parsed module, in source order. */
export function importSites(tree: CstNode): ImportSite[] {
  const sites: ImportSite[] = [];
  for (const child of tree.children) {
    if (!isCstNode(child) || child.kind !== "importDecl") continue;
    const leaves = cstLeaves(child);
    const pathLeaf = leaves.find((leaf) => leaf.token.kind === "string" || leaf.token.kind === "rawString" || leaf.token.kind === "multilineString");
    const spec = pathLeaf === undefined ? "" : stringLiteralValue(pathLeaf.token.text);
    const specSpan = pathLeaf === undefined ? child.span : pathLeaf.span;
    let alias: string | null = null;
    const asIndex = leaves.findIndex((leaf) => leaf.token.kind === "ident" && leaf.token.text === "as");
    if (asIndex >= 0) {
      const nameLeaf = leaves.slice(asIndex + 1).find((leaf) => leaf.token.kind === "ident");
      alias = nameLeaf === undefined ? null : nameLeaf.token.text;
    }
    sites.push({
      spec,
      raw: pathLeaf === undefined ? "" : pathLeaf.token.text,
      specSpan,
      alias,
      span: child.span,
    });
  }
  return sites;
}

/** The imports of one file, in source order, with their paths resolved inside `fileSet`. */
function extractImports(tree: CstNode, root: string, fileSet: ReadonlySet<string>): ModuleImport[] {
  const imports: ModuleImport[] = [];
  for (const site of importSites(tree)) {
    const resolved = resolveModuleSpec(site.spec, root);
    const file = resolved === null ? null : resolved.file;
    imports.push({
      spec: site.spec,
      alias: site.alias,
      modulePath: resolved === null ? null : resolved.modulePath,
      file,
      to: file !== null && fileSet.has(file) && resolved !== null ? resolved.modulePath : null,
      span: site.span,
      specSpan: site.specSpan,
    });
  }
  return imports;
}

/** The directory of a file path, with "/" separators, or `""` when the path has no directory. */
export function directoryOfFile(file: string): string {
  const path = normalizeSlashes(file);
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

/** Resolve the path written in an import to the file of the module it names, beside the module
 *  that writes the import (LANG-097, the resolution the CLI uses).
 *
 * `import "math" as m` in `main.setu` names `math.setu` in the same directory; a path with
 * segments (`"lib/math"`, or the dotted `"lib.math"`) names `lib/math.setu` below it. A path is
 * relative to the importing file, never to the working directory, so the same import always
 * names the same file. A spec that is empty, a segment that is not a module path segment (which
 * is what `..` and `.` are), or a file with no directory to resolve against, resolves to
 * `null`: the import then names no module (E3005).
 */
export function resolveImportFile(spec: string, fromFile: string): string | null {
  const text = spec.trim();
  if (text === "") return null;
  const withoutExt = text.endsWith(MODULE_EXTENSION)
    ? text.slice(0, text.length - MODULE_EXTENSION.length)
    : text;
  if (withoutExt === "") return null;
  const segments = withoutExt.includes("/") ? withoutExt.split("/") : withoutExt.split(".");
  for (const segment of segments) if (!SEGMENT.test(segment)) return null;
  const directory = directoryOfFile(fromFile);
  return directory === "" ? `${segments.join("/")}${MODULE_EXTENSION}` : `${directory}/${segments.join("/")}${MODULE_EXTENSION}`;
}

/** Find every cycle of the import graph: a DFS that keeps a path stack (PASS-001).
 *
 * A cycle is reported once, from the back edge that closes it, and is canonically rotated so
 * that its lexicographically smallest module id comes first: the same cycle found from a
 * different start is the same cycle. */
function findCycles(
  modules: readonly ModuleNode[],
  edges: readonly ModuleEdge[],
): ModuleCycle[] {
  const outgoing = new Map<ModuleId, ModuleEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.from);
    if (list === undefined) outgoing.set(edge.from, [edge]);
    else list.push(edge);
  }
  const state = new Map<ModuleId, "active" | "done">();
  const stack: ModuleId[] = [];
  const found = new Map<string, ModuleCycle>();

  const visit = (id: ModuleId): void => {
    state.set(id, "active");
    stack.push(id);
    for (const edge of outgoing.get(id) ?? []) {
      const target = edge.to;
      if (state.get(target) === "active") {
        const start = stack.indexOf(target);
        const path = stack.slice(start);
        const cycle = canonicalCycle(path, edge.import);
        const key = cycle.modules.join(" -> ");
        if (!found.has(key)) found.set(key, cycle);
        continue;
      }
      if (state.get(target) !== "done") visit(target);
    }
    stack.pop();
    state.set(id, "done");
  };

  for (const node of modules) if (state.get(node.id) === undefined) visit(node.id);
  return [...found.values()].sort((a, b) => compareText(a.modules.join(" -> "), b.modules.join(" -> ")));
}

/** Rotate a cycle so its smallest module id comes first. */
function canonicalCycle(path: readonly ModuleId[], closing: ModuleImport): ModuleCycle {
  let best = 0;
  for (let i = 1; i < path.length; i += 1) {
    const candidate = path[i];
    const current = path[best];
    if (candidate !== undefined && current !== undefined && candidate < current) best = i;
  }
  const rotated = [...path.slice(best), ...path.slice(0, best)];
  return { modules: rotated, closing };
}

/** Code-point order, independent of the host locale, so ordering is deterministic. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Build the module graph of a package from its sources (PASS-001).
 *
 * The input is a file map or a loader. Files outside the source root, files with another
 * extension and files whose path is not a module path are listed in `ignored`; they are not
 * modules. One module per file: a second file with the same module path is not possible because
 * the module id is the file path.
 */
export function buildModuleGraph(
  source: FileMap | SourceLoader,
  options: ModuleGraphOptions = {},
): ModuleGraph {
  const root = options.root ?? DEFAULT_SOURCE_ROOT;
  const loader = typeof (source as SourceLoader).read === "function" ? (source as SourceLoader) : mapLoader(source as FileMap);
  const paths = [...loader.list()].map(normalizeSlashes).sort(compareText);

  const modulePaths = new Map<ModuleId, string>();
  const ignored: string[] = [];
  for (const path of paths) {
    const id = modulePathOfFile(path, root);
    if (id === null) ignored.push(path);
    else modulePaths.set(id, path);
  }
  const fileSet = new Set(modulePaths.values());

  const modules: ModuleNode[] = [];
  for (const id of [...modulePaths.keys()].sort(compareText)) {
    const file = modulePaths.get(id);
    if (file === undefined) continue;
    const text = loader.read(file);
    if (text === undefined) continue;
    const tree = parse(lex(text).tokens).tree;
    modules.push({
      id,
      file,
      declaredName: declaredModuleName(tree),
      imports: extractImports(tree, root, fileSet),
      tree,
    });
  }

  const edges: ModuleEdge[] = [];
  for (const node of modules) {
    for (const imp of node.imports) {
      if (imp.to === null) continue;
      edges.push({ from: node.id, to: imp.to, import: imp });
    }
  }
  edges.sort(
    (a, b) =>
      compareText(a.from, b.from) || compareText(a.to, b.to) || a.import.span.start - b.import.span.start,
  );

  return { root, modules, edges, cycles: findCycles(modules, edges), ignored: [...ignored].sort(compareText) };
}

/** The imports of one module that point at another module: the direct dependencies, sorted. */
export function dependenciesOf(graph: ModuleGraph, id: ModuleId): ModuleId[] {
  const out: ModuleId[] = [];
  for (const edge of graph.edges) if (edge.from === id && !out.includes(edge.to)) out.push(edge.to);
  return out.sort(compareText);
}

/** The modules that import `id`, sorted. */
export function dependentsOf(graph: ModuleGraph, id: ModuleId): ModuleId[] {
  const out: ModuleId[] = [];
  for (const edge of graph.edges) if (edge.to === id && !out.includes(edge.from)) out.push(edge.from);
  return out.sort(compareText);
}

/** The module node with this id, or `undefined`. */
export function moduleById(graph: ModuleGraph, id: ModuleId): ModuleNode | undefined {
  return graph.modules.find((node) => node.id === id);
}
