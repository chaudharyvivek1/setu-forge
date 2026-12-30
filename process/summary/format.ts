/** Setu compiler — the module summary format (WP-040).
 *
 * Plan: OVR-008 / architecture.md ("the module summary — a compact JSON description of a module
 * that an agent reads instead of the source file"), OVR-009 / token-economy.md ("A 40-line JSON
 * description replaces a 600-line file"), LONG-027 / stale-summary-detector.md ("A module summary
 * is trusted only when its source hash matches the file on disk").
 *
 * A summary is the shape of one module, small enough for an agent to read in place of the source:
 * the module's identity, the hash of the source it describes, its imports, and its public items —
 * function signatures with parameter types, return type and effects, structs with their fields,
 * enums with their variants, traits with their signatures, impls with their methods, type aliases
 * and constants. Bodies are not in the summary: that is where the 600 lines are, and the 40 lines
 * are the declarations.
 *
 * The format has three rules, and the emitter (`emit.ts`) is written to keep them:
 *
 *   - **Fixed key order.** Every object is built with the keys in the order this file declares
 *     them, so `renderSummary` is byte-identical for the same summary.
 *   - **Absent means default.** A key that would say "none", "false" or "empty" is left out
 *     (`pub`, `async`, `generics`, `effects`, `alias`, `for`), so a plain function costs one line
 *     and a generic one costs the same line plus `"generics"`. `null` is kept where the absence
 *     is a fact a reader needs: `source` (the summary has no hash) and a constant's `value` (the
 *     value is not a literal).
 *   - **Sorted items.** The item list is sorted by kind, then by name, then by the item's own
 *     JSON, so the order does not depend on the order of the declarations in the file. Members of
 *     an item (fields, variants, methods, parameters) keep their source order, which is the order
 *     a reader expects and, for fields, the order the language fixes.
 *
 * This module is the format: the types, the type renderer and the text renderer. It holds no
 * state and does not read the AST.
 */

import type { Type } from "../../src/frontend/ast.js";

/** The version of this JSON shape. Bumped only for a breaking change to the shape. */
export const SUMMARY_SCHEMA_VERSION = 1;

/** The line budget the plan states for a module summary (OVR-009: "A 40-line JSON description
 *  replaces a 600-line file"). The acceptance test measures the emitter against it. */
export const SUMMARY_TARGET_LINES = 40;

/** The prefix of the source hash: `sha256:` and 64 lower-case hex digits. */
export const SUMMARY_HASH_PREFIX = "sha256:";

/** The item kinds a summary lists, in the order `items` sorts them. */
export const SUMMARY_ITEM_KINDS = [
  "fn",
  "struct",
  "enum",
  "trait",
  "impl",
  "type",
  "const",
] as const;

/** One kind of item the summary lists. */
export type SummaryItemKind = (typeof SUMMARY_ITEM_KINDS)[number];

/** One parameter of a function, trait signature or method: its name and its type. */
export interface SummaryParam {
  readonly name: string;
  /** The type as the source spells it, canonicalised by `typeToString`. */
  readonly type: string;
}

/** One field of a struct. */
export interface SummaryField {
  readonly name: string;
  readonly type: string;
}

/** One variant of an enum: its name and its payload types (empty for a unit variant). */
export interface SummaryVariant {
  readonly name: string;
  readonly payload: readonly string[];
}

/** A function or a method. `pub`, `async`, `generics` and `effects` are present only when they
 *  are not the default. */
export interface SummaryFn {
  readonly kind: "fn";
  readonly name: string;
  readonly pub?: boolean;
  readonly async?: boolean;
  readonly generics?: readonly string[];
  readonly params: readonly SummaryParam[];
  readonly returns: string;
  readonly effects?: readonly string[];
}

/** A signature inside a trait: no body, no visibility, no `async`. */
export interface SummarySignature {
  readonly name: string;
  readonly params: readonly SummaryParam[];
  readonly returns: string;
  readonly effects?: readonly string[];
}

/** A struct and its fields, in source order. */
export interface SummaryStruct {
  readonly kind: "struct";
  readonly name: string;
  readonly generics?: readonly string[];
  readonly fields: readonly SummaryField[];
}

/** An enum and its variants, in source order. */
export interface SummaryEnum {
  readonly kind: "enum";
  readonly name: string;
  readonly generics?: readonly string[];
  readonly variants: readonly SummaryVariant[];
}

/** A trait and its signatures, in source order. */
export interface SummaryTrait {
  readonly kind: "trait";
  readonly name: string;
  readonly generics?: readonly string[];
  readonly methods: readonly SummarySignature[];
}

/** An impl block: the name after `impl` and, for a trait impl, the type after `for`. An
 *  inherent impl (`impl Invoice { ... }`) has no `for` key. */
export interface SummaryImpl {
  readonly kind: "impl";
  readonly name: string;
  readonly for?: string;
  readonly methods: readonly SummaryFn[];
}

/** A type alias and the type it names. */
export interface SummaryTypeAlias {
  readonly kind: "type";
  readonly name: string;
  readonly type: string;
}

/** A constant. `value` is the source spelling when the value is a literal (or a literal under a
 *  unary `-` or `+`), and `null` when the value is an expression the summary does not evaluate. */
export interface SummaryConst {
  readonly kind: "const";
  readonly name: string;
  readonly value: string | null;
}

/** One item of a module summary. */
export type SummaryItem =
  | SummaryFn
  | SummaryStruct
  | SummaryEnum
  | SummaryTrait
  | SummaryImpl
  | SummaryTypeAlias
  | SummaryConst;

/** An `import` declaration: the path as written (quotes removed) and the alias when it has one. */
export interface SummaryImport {
  readonly path: string;
  readonly alias?: string;
}

/** What the summary knows about the module it describes.
 *
 * `id` is the module path (`billing.invoice`), `path` the file (`src/billing/invoice.setu`). Both
 * are `null` when the caller passed neither: the summary of an AST that has no file is still a
 * summary, it just does not say which module it is. `declaredName` is the name in the file's
 * `module` declaration, present only when the file has one (the module graph keeps the same
 * field, PASS-001). */
export interface SummaryModule {
  readonly id: string | null;
  readonly path: string | null;
  readonly declaredName?: string;
}

/** The hash of the source text the summary describes (LONG-027). `null` when the emitter was
 *  given no source text: a summary without a hash cannot be checked for staleness. */
export interface SummarySource {
  readonly hash: string;
  readonly bytes: number;
  readonly lines: number;
}

/** A whole module summary: the document the format describes. */
export interface Summary {
  readonly schemaVersion: number;
  readonly module: SummaryModule;
  readonly source: SummarySource | null;
  readonly imports: readonly SummaryImport[];
  readonly items: readonly SummaryItem[];
}

/** The rank of an item kind in the sorted item list: the index of the kind in
 *  `SUMMARY_ITEM_KINDS`, and the length of that list for a kind the format does not know. */
export function itemKindRank(kind: string): number {
  const index = (SUMMARY_ITEM_KINDS as readonly string[]).indexOf(kind);
  return index < 0 ? SUMMARY_ITEM_KINDS.length : index;
}

/** Code-point order, independent of the host locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The sort order of the item list: kind rank, then name, then the item's own JSON.
 *
 * The JSON is the last key so that two items that agree on kind and name — two `impl` blocks for
 * the same trait, two overloads — still have one fixed order, whatever order the file wrote them
 * in. */
export function compareSummaryItems(a: SummaryItem, b: SummaryItem): number {
  const byKind = itemKindRank(a.kind) - itemKindRank(b.kind);
  if (byKind !== 0) return byKind;
  const byName = compareText(itemName(a), itemName(b));
  if (byName !== 0) return byName;
  return compareText(JSON.stringify(a), JSON.stringify(b));
}

/** The name an item is sorted and looked up by. Every kind has one. */
export function itemName(item: SummaryItem): string {
  return item.name;
}

/** The sort order of the import list: path, then alias (an alias-less import first). */
export function compareSummaryImports(a: SummaryImport, b: SummaryImport): number {
  const byPath = compareText(a.path, b.path);
  if (byPath !== 0) return byPath;
  return compareText(a.alias ?? "", b.alias ?? "");
}

/** The canonical text of a type: the source spelling with the trivia removed.
 *
 * `Text | Ident` is `Text|Ident`, `int?` is `int?`, `Map[Text, list[int]]` is
 * `Map[Text,list[int]]`, `fn(int, Text) -> bool` is `fn(int,Text)->bool`. The mapping is
 * one-to-one on the AST: no two different types print the same, so a summary can be diffed.
 */
export function typeToString(type: Type): string {
  switch (type.kind) {
    case "typeRef": {
      if (type.args.length === 0) return type.name;
      const args = type.args.map(typeToString).join(",");
      return `${type.name}[${args}]`;
    }
    case "typeUnion":
      return `${typeToString(type.left)}|${typeToString(type.right)}`;
    case "typeOptional":
      return `${typeToString(type.inner)}?`;
    case "fnType": {
      const params = type.params.map(typeToString).join(",");
      return `fn(${params})->${typeToString(type.result)}`;
    }
  }
}

/** The text of a generic parameter: `T`, or `T: Num` when it has a bound. */
export function genericParamToString(name: string, bound: string | null): string {
  return bound === null ? name : `${name}: ${bound}`;
}

/** The item list in the format's order. Returns a new array; the input is not sorted in place. */
export function sortSummaryItems(items: readonly SummaryItem[]): SummaryItem[] {
  return [...items].sort(compareSummaryItems);
}

/** The import list in the format's order. Returns a new array. */
export function sortSummaryImports(imports: readonly SummaryImport[]): SummaryImport[] {
  return [...imports].sort(compareSummaryImports);
}

/** Render a summary as the compact JSON text an agent reads.
 *
 * One line per item and one line per import, with the top-level keys on their own lines, so the
 * document reads as a table and diffs by line. Every object is serialised with the key order the
 * types above declare, so the same summary always gives the same bytes. The text ends with a
 * newline.
 *
 *     {
 *       "schemaVersion": 1,
 *       "module": {"id": "billing.invoice", "path": "src/billing/invoice.setu"},
 *       "source": {"hash": "sha256:...", "bytes": 1234, "lines": 200},
 *       "imports": [
 *         {"path": "std/io", "alias": "io"}
 *       ],
 *       "items": [
 *         {"kind": "fn", "name": "total", "params": [], "returns": "Amount"},
 *         {"kind": "struct", "name": "Line", "fields": [{"name": "id", "type": "Text"}]}
 *       ]
 *     }
 */
export function renderSummary(summary: Summary): string {
  const lines: string[] = ["{"];
  lines.push(`  "schemaVersion": ${JSON.stringify(summary.schemaVersion)},`);
  lines.push(`  "module": ${JSON.stringify(summary.module)},`);
  lines.push(`  "source": ${JSON.stringify(summary.source)},`);
  lines.push(`  "imports": ${renderList(summary.imports)},`);
  lines.push(`  "items": ${renderList(summary.items)}`);
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

/** A list on one line when it is empty, else one entry per line at the given indentation. */
function renderList(entries: readonly unknown[]): string {
  if (entries.length === 0) return "[]";
  const body = entries.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n");
  return `[\n${body}\n  ]`;
}

/** The number of lines `renderSummary` produces for this summary. */
export function summaryLineCount(summary: Summary): number {
  const text = renderSummary(summary);
  return text.split("\n").length - 1;
}
