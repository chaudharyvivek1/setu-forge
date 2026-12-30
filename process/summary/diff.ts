/** Setu compiler — the summary diff: what changed since the last read (WP-147).
 *
 * Plan: WP-147 ("Summary diff: what changed since the last read"), OVR-008 (the module summary —
 * "a compact JSON description of a module that an agent reads instead of the source file"),
 * OVR-009 / token-economy.md ("A 40-line JSON description replaces a 600-line file"), LONG-027 /
 * stale-summary-detector.md ("A module summary is trusted only when its source hash matches the
 * file on disk").
 *
 * An agent reads a module summary instead of the source. When it comes back to the module, the
 * summary has moved on: an export was added, a signature changed, an effect appeared. This module
 * answers "what changed since the last read" from the two summaries alone — the previous text (or
 * record) the agent read, and the current one for the same module. It never reads the source.
 *
 * The model:
 *
 *   - **Input is a summary text or a summary record.** A text is the JSON `renderSummary` writes
 *     (or any JSON of the same shape); a record is a `Summary`. The two are interchangeable: a
 *     text is parsed with `parseSummaryText` and then treated as a record, so the same summary
 *     gives the same diff whichever form the caller holds.
 *   - **The content hash** is the sha256 of the summary's *canonical* text (`renderSummary`), in
 *     `sha256:` form. It is a hash of the summary, not of the source: it says whether the summary
 *     document itself changed between the two reads. The `source.hash` diff sits beside it and
 *     says whether the source the summary describes changed — a source edit that leaves the
 *     summary's shape alone moves the source hash and not the content hash.
 *   - **An item is keyed by kind and name** — `impl` additionally by its `for` type, so a trait
 *     impl and an inherent impl of the same name stay apart. Two items that share a key (two
 *     `impl` blocks of the same trait for the same type) are paired in the order the format sorts
 *     them (by their JSON), so the pairing is deterministic and does not depend on the order the
 *     file wrote the declarations in.
 *   - **A signature** is one canonical line for the item — `fn total(item: LineItem) -> Amount`,
 *     `struct LineItem { label: Text, quantity: Int }`, `const TAX_RATE = "0.18"`. Effects are
 *     part of the line (` [effects: io, alloc]`), listed in code-point order, so reordering two
 *     effects is not a change. Two items with the same key and the same signature are unchanged.
 *   - **Aspect.** A changed item says which parts of it moved: `visibility`, `async`, `generics`,
 *     `params`, `returns`, `effects`, `fields`, `variants`, `methods`, `type`, `value`, `for`.
 *     The aspects are a fixed list in a fixed order.
 *   - **An effects change** is reported on its own, beside the signature change, for every item
 *     whose effect set moved: the effects before, the effects after, and the ones added and
 *     removed. An `impl` or a `trait` has no effects of its own — the effects of its methods are
 *     gathered into one set for the item, and a method that swaps one effect for another keeps
 *     the set equal (the change still shows as the `methods` aspect).
 *   - **What to re-read** is the short list an agent acts on: one entry per added, removed or
 *     changed item, with the reason and the aspects. It is sorted, like every list in the diff.
 *   - **No previous read.** When the previous summary is `null` or absent, the diff is a first
 *     read: every current item is added, `firstRead` is `true`, and the content hash has no
 *     previous value. A first read is not an error: an agent that has never read the module needs
 *     the same list.
 *
 * Determinism: the diff is a pure function of its two inputs. Every list is sorted (by kind rank,
 * name, `for`, then the entry's own text), no timestamp, path of the process or call count appears
 * in it, and two runs over the same inputs give deep-equal diffs and byte-identical
 * `renderSummaryDiff` text.
 *
 * Purity: this module reads its two arguments and nothing else. It holds no state, does not read
 * the filesystem, and never edits a summary it was given.
 */
import { createHash } from "node:crypto";

import {
  SUMMARY_HASH_PREFIX,
  itemKindRank,
  renderSummary,
  type Summary,
  type SummaryConst,
  type SummaryEnum,
  type SummaryFn,
  type SummaryImpl,
  type SummaryItem,
  type SummaryModule,
  type SummaryParam,
  type SummarySignature,
  type SummaryStruct,
  type SummaryTrait,
  type SummaryTypeAlias,
} from "./format.js";

// ---------------------------------------------------------------------------------------------
// The diff
// ---------------------------------------------------------------------------------------------

/** Which part of an item changed. A fixed list, in the order `aspects` reports them. */
export const SUMMARY_CHANGE_ASPECTS = [
  "visibility",
  "async",
  "generics",
  "params",
  "returns",
  "effects",
  "fields",
  "variants",
  "methods",
  "type",
  "value",
  "for",
] as const;

/** One part of an item that changed. */
export type SummaryChangeAspect = (typeof SUMMARY_CHANGE_ASPECTS)[number];

/** Why an item is on the re-read list. */
export type SummaryRereadReason = "added" | "removed" | "changed";

/** A summary text or a summary record: the two forms the diff accepts. */
export type SummaryDiffInput = string | Summary;

/** A hash before and after. `previous` is `null` for a first read; `current` is `null` for a
 *  source hash only, when the current summary carries no source hash. */
export interface SummaryHashDiff {
  readonly previous: string | null;
  readonly current: string | null;
  readonly changed: boolean;
}

/** An item the diff names: its kind, its name, its `for` type for an `impl`, and its signature. */
export interface SummaryItemRef {
  readonly kind: SummaryItem["kind"];
  readonly name: string;
  /** The type after `for` on a trait impl; absent on every other item and on an inherent impl. */
  readonly for?: string;
  /** The canonical one-line signature of the item (see `summaryItemSignature`). */
  readonly signature: string;
}

/** An item present in both summaries whose signature moved. */
export interface SummaryItemChange {
  readonly kind: SummaryItem["kind"];
  readonly name: string;
  readonly for?: string;
  /** The parts of the item that changed, in `SUMMARY_CHANGE_ASPECTS` order. */
  readonly aspects: readonly SummaryChangeAspect[];
  readonly previousSignature: string;
  readonly currentSignature: string;
}

/** An item whose effect set moved: the effects before and after, and the difference. */
export interface SummaryEffectChange {
  readonly kind: SummaryItem["kind"];
  readonly name: string;
  readonly for?: string;
  /** The effects the item had, sorted and unique; empty when it had none. */
  readonly previous: readonly string[];
  /** The effects the item has now, sorted and unique; empty when it has none. */
  readonly current: readonly string[];
  /** The effects it has now and did not have. */
  readonly added: readonly string[];
  /** The effects it had and no longer has. */
  readonly removed: readonly string[];
}

/** One entry of the "what to re-read" list. */
export interface SummaryRereadEntry {
  readonly kind: SummaryItem["kind"];
  readonly name: string;
  readonly for?: string;
  readonly reason: SummaryRereadReason;
  /** The parts that changed; empty for an added or a removed item. */
  readonly aspects: readonly SummaryChangeAspect[];
}

/** How many of each kind of change the diff found. */
export interface SummaryDiffCounts {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly effects: number;
  readonly reread: number;
}

/** The summary diff: what changed since the last read. Deterministic. */
export interface SummaryDiff {
  /** The module the current summary describes. */
  readonly module: SummaryModule;
  /** `true` when there was no previous summary: every current item is in `added`. */
  readonly firstRead: boolean;
  /** `false` when the two summaries name different modules (`module.id` or `module.path`). */
  readonly sameModule: boolean;
  /** The diff of the summary's content hash: whether the summary document itself changed. */
  readonly hash: SummaryHashDiff;
  /** The diff of `source.hash`: whether the source the summary describes changed. */
  readonly sourceHash: SummaryHashDiff;
  readonly added: readonly SummaryItemRef[];
  readonly removed: readonly SummaryItemRef[];
  readonly changed: readonly SummaryItemChange[];
  readonly effects: readonly SummaryEffectChange[];
  /** The short "what to re-read" list: every added, removed and changed item. */
  readonly reread: readonly SummaryRereadEntry[];
  /** `true` when nothing changed: no item added, removed or changed, and the content hash equal. */
  readonly unchanged: boolean;
  readonly counts: SummaryDiffCounts;
}

// ---------------------------------------------------------------------------------------------
// Reading a summary: a text or a record
// ---------------------------------------------------------------------------------------------

/** Code-point order, independent of the host locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The first characters of a text, for an error message. */
function preview(text: string): string {
  const oneLine = text.length > 60 ? `${text.slice(0, 60)}…` : text;
  return JSON.stringify(oneLine);
}

/** Whether a parsed JSON value has the shape of a summary: the fields the diff reads. */
function isSummaryShape(value: unknown): value is Summary {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const schemaVersion = record["schemaVersion"];
  if (typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion)) return false;
  const module = record["module"];
  if (typeof module !== "object" || module === null || Array.isArray(module)) return false;
  const moduleRecord = module as Record<string, unknown>;
  const id = moduleRecord["id"];
  const path = moduleRecord["path"];
  if (!(id === null || id === undefined || typeof id === "string")) return false;
  if (!(path === null || path === undefined || typeof path === "string")) return false;
  const source = record["source"];
  if (!(source === null || source === undefined)) {
    if (typeof source !== "object" || Array.isArray(source)) return false;
    if (typeof (source as Record<string, unknown>)["hash"] !== "string") return false;
  }
  const imports = record["imports"];
  const items = record["items"];
  if (!Array.isArray(imports) || !Array.isArray(items)) return false;
  for (const item of items) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
    const itemRecord = item as Record<string, unknown>;
    if (typeof itemRecord["kind"] !== "string" || typeof itemRecord["name"] !== "string") {
      return false;
    }
  }
  return true;
}

/** Parse a summary text, or `null` when it is not a summary document.
 *
 * A text that is not JSON, or JSON of another shape, is a `null` here and never a crash: the
 * caller decides whether a summary it cannot read is a refusal or a first read. */
export function tryParseSummaryText(text: string): Summary | null {
  if (typeof text !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  return isSummaryShape(value) ? value : null;
}

/** Parse a summary text, refusing one that is not a summary document.
 *
 * The refusal names what the shape must carry (`schemaVersion`, `module`, `imports`, `items`), the
 * way the compiler's other refusals do, and quotes the first characters of the text. */
export function parseSummaryText(text: string): Summary {
  const parsed = tryParseSummaryText(text);
  if (parsed === null) {
    throw new RangeError(
      `a summary text must be the JSON of a summary document (schemaVersion, module, source, imports, items): got ${preview(typeof text === "string" ? text : String(text))}`,
    );
  }
  return parsed;
}

/** A summary as a record: a record is used as it is, a text is parsed. */
function asSummary(input: SummaryDiffInput): Summary {
  return typeof input === "string" ? parseSummaryText(input) : input;
}

// ---------------------------------------------------------------------------------------------
// The content hash of a summary
// ---------------------------------------------------------------------------------------------

/** The content hash of a summary: the sha256 of its canonical text (`renderSummary`), in the
 * `sha256:` form the summaries use.
 *
 * A hash of the summary document, not of the source: the same summary record and the same summary
 * text (whatever the text's whitespace) give the same hash, and one changed field gives another.
 * The source's own hash is `summary.source.hash`, and the diff reports its change separately. */
export function summaryContentHash(input: SummaryDiffInput): string {
  const summary = asSummary(input);
  const hex = createHash("sha256").update(renderSummary(summary), "utf8").digest("hex");
  return `${SUMMARY_HASH_PREFIX}${hex}`;
}

// ---------------------------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------------------------

/** The generic parameters of an item: `<T, U: Num>`, or nothing when there are none. */
function genericsText(generics: readonly string[] | undefined): string {
  if (generics === undefined || generics.length === 0) return "";
  return `<${generics.join(", ")}>`;
}

/** The parameters of a function or a signature: `id: InvoiceId, items: list[LineItem]`. */
function paramsText(params: readonly SummaryParam[]): string {
  return params.map((param) => `${param.name}: ${param.type}`).join(", ");
}

/** The effect set of a list of effects: sorted, unique, empty when there are none. */
function effectSet(effects: readonly string[] | undefined): readonly string[] {
  if (effects === undefined || effects.length === 0) return [];
  return [...new Set(effects)].sort(compareText);
}

/** The effects on a signature line: ` [effects: io, alloc]`, or nothing when there are none. */
function effectsText(effects: readonly string[] | undefined): string {
  const set = effectSet(effects);
  if (set.length === 0) return "";
  return ` [effects: ${set.join(", ")}]`;
}

/** The signature of a function or a method. */
function fnSignature(fn: SummaryFn): string {
  const head = `${fn.pub === true ? "pub " : ""}${fn.async === true ? "async " : ""}fn ${fn.name}${genericsText(fn.generics)}(${paramsText(fn.params)}) -> ${fn.returns}`;
  return `${head}${effectsText(fn.effects)}`;
}

/** The signature of a trait method: no visibility, no `async`. */
function signatureSignature(signature: SummarySignature): string {
  const head = `fn ${signature.name}(${paramsText(signature.params)}) -> ${signature.returns}`;
  return `${head}${effectsText(signature.effects)}`;
}

/** The signature of a struct: `struct LineItem { label: Text, quantity: Int }`. */
function structSignature(struct: SummaryStruct): string {
  const fields = struct.fields.map((field) => `${field.name}: ${field.type}`).join(", ");
  return `struct ${struct.name}${genericsText(struct.generics)} { ${fields} }`;
}

/** The signature of an enum: `enum InvoiceState { Draft, Issued, Paid }`. */
function enumSignature(enumItem: SummaryEnum): string {
  const variants = enumItem.variants
    .map((variant) =>
      variant.payload.length === 0
        ? variant.name
        : `${variant.name}(${variant.payload.join(", ")})`,
    )
    .join(", ");
  return `enum ${enumItem.name}${genericsText(enumItem.generics)} { ${variants} }`;
}

/** The signature of a trait: `trait Shape { fn area(self) -> Int }`. */
function traitSignature(trait: SummaryTrait): string {
  const methods = trait.methods.map(signatureSignature).join("; ");
  return `trait ${trait.name}${genericsText(trait.generics)} { ${methods} }`;
}

/** The signature of an impl block: `impl Shape for LineItem { fn area(self) -> Int }`. */
function implSignature(impl: SummaryImpl): string {
  const head = impl.for === undefined ? impl.name : `${impl.name} for ${impl.for}`;
  const methods = impl.methods.map(fnSignature).join("; ");
  return `impl ${head} { ${methods} }`;
}

/** The signature of a type alias: `type Amount = money.Money`. */
function typeSignature(alias: SummaryTypeAlias): string {
  return `type ${alias.name} = ${alias.type}`;
}

/** The signature of a constant: `const TAX_RATE = "0.18"`, or `<expression>` when the value is not
 * a literal the summary records. */
function constSignature(constant: SummaryConst): string {
  const value = constant.value === null ? "<expression>" : constant.value;
  return `const ${constant.name} = ${value}`;
}

/** The canonical one-line signature of an item.
 *
 * One line per item, so a summary reads as a table and two summaries diff by line: the name, the
 * generics, the parameters with their types, the return type, the effects in code-point order,
 * the fields of a struct, the variants of an enum, the methods of a trait or an impl, the aliased
 * type, the constant's value. Two items of the same kind and name with the same signature differ
 * in nothing the summary records. */
export function summaryItemSignature(item: SummaryItem): string {
  switch (item.kind) {
    case "fn":
      return fnSignature(item);
    case "struct":
      return structSignature(item);
    case "enum":
      return enumSignature(item);
    case "trait":
      return traitSignature(item);
    case "impl":
      return implSignature(item);
    case "type":
      return typeSignature(item);
    case "const":
      return constSignature(item);
  }
}

/** The key an item is paired by: its kind and name, and for an `impl` the type after `for`. */
export function summaryItemKey(item: SummaryItem): string {
  const base = `${item.kind}:${item.name}`;
  return item.kind === "impl" && item.for !== undefined ? `${base} for ${item.for}` : base;
}

// ---------------------------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------------------------

/** The effect set of an item.
 *
 * A function carries its own effects. An `impl` or a `trait` has none of its own: the effects of
 * its methods are gathered into one set, so a method that gained an effect shows on the block. */
export function summaryItemEffects(item: SummaryItem): readonly string[] {
  switch (item.kind) {
    case "fn":
      return effectSet(item.effects);
    case "impl":
      return effectSet(item.methods.flatMap((method) => method.effects ?? []));
    case "trait":
      return effectSet(item.methods.flatMap((method) => method.effects ?? []));
    default:
      return [];
  }
}

/** The effects an item has now and did not have, and the ones it had and no longer has. */
function effectDifference(
  previous: readonly string[],
  current: readonly string[],
): { added: readonly string[]; removed: readonly string[] } {
  const before = new Set(previous);
  const after = new Set(current);
  return {
    added: current.filter((effect) => !before.has(effect)),
    removed: previous.filter((effect) => !after.has(effect)),
  };
}

// ---------------------------------------------------------------------------------------------
// Aspects: which part of an item moved
// ---------------------------------------------------------------------------------------------

/** Two values are the same when their JSON is: a field list, a variant list, a method list. */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The aspects of an item that changed between two items of the same kind and name.
 *
 * The result is in `SUMMARY_CHANGE_ASPECTS` order and holds only the parts that moved, so an item
 * whose signature changed has at least one aspect and an item with no aspect is unchanged. */
export function summaryItemAspects(
  previous: SummaryItem,
  current: SummaryItem,
): readonly SummaryChangeAspect[] {
  if (previous.kind !== current.kind) {
    throw new RangeError(
      `two items of different kinds cannot be compared: ${previous.kind} and ${current.kind}`,
    );
  }
  const moved = new Set<SummaryChangeAspect>();
  switch (previous.kind) {
    case "fn": {
      const before = previous;
      const after = current as SummaryFn;
      if ((before.pub === true) !== (after.pub === true)) moved.add("visibility");
      if ((before.async === true) !== (after.async === true)) moved.add("async");
      if (!sameJson(before.generics ?? [], after.generics ?? [])) moved.add("generics");
      if (!sameJson(before.params, after.params)) moved.add("params");
      if (before.returns !== after.returns) moved.add("returns");
      if (!sameJson(effectSet(before.effects), effectSet(after.effects))) moved.add("effects");
      break;
    }
    case "struct": {
      const before = previous;
      const after = current as SummaryStruct;
      if (!sameJson(before.generics ?? [], after.generics ?? [])) moved.add("generics");
      if (!sameJson(before.fields, after.fields)) moved.add("fields");
      break;
    }
    case "enum": {
      const before = previous;
      const after = current as SummaryEnum;
      if (!sameJson(before.generics ?? [], after.generics ?? [])) moved.add("generics");
      if (!sameJson(before.variants, after.variants)) moved.add("variants");
      break;
    }
    case "trait": {
      const before = previous;
      const after = current as SummaryTrait;
      if (!sameJson(before.generics ?? [], after.generics ?? [])) moved.add("generics");
      if (!sameJson(before.methods, after.methods)) moved.add("methods");
      if (!sameJson(summaryItemEffects(before), summaryItemEffects(after))) moved.add("effects");
      break;
    }
    case "impl": {
      const before = previous;
      const after = current as SummaryImpl;
      if (before.for !== after.for) moved.add("for");
      if (!sameJson(before.methods, after.methods)) moved.add("methods");
      if (!sameJson(summaryItemEffects(before), summaryItemEffects(after))) moved.add("effects");
      break;
    }
    case "type": {
      const before = previous;
      const after = current as SummaryTypeAlias;
      if (before.type !== after.type) moved.add("type");
      break;
    }
    case "const": {
      const before = previous;
      const after = current as SummaryConst;
      if (before.value !== after.value) moved.add("value");
      break;
    }
  }
  return SUMMARY_CHANGE_ASPECTS.filter((aspect) => moved.has(aspect));
}

// ---------------------------------------------------------------------------------------------
// Pairing and ordering
// ---------------------------------------------------------------------------------------------

/** A summary's items grouped by `summaryItemKey`, each group sorted by the item's JSON.
 *
 * The sort is what makes the pairing deterministic when two items share a key: the format sorts
 * the item list by kind, name, then the item's own JSON (`compareSummaryItems`), and the group
 * follows the same order. */
function groupItems(items: readonly SummaryItem[]): Map<string, SummaryItem[]> {
  const groups = new Map<string, SummaryItem[]>();
  for (const item of items) {
    const key = summaryItemKey(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => compareText(JSON.stringify(a), JSON.stringify(b)));
  }
  return groups;
}

/** The order of every list in the diff: kind rank, name, `for`, then the entry's own text. */
interface OrderedEntry {
  readonly kind: SummaryItem["kind"];
  readonly name: string;
  readonly for?: string;
  readonly text: string;
}

function compareEntries(a: OrderedEntry, b: OrderedEntry): number {
  const byKind = itemKindRank(a.kind) - itemKindRank(b.kind);
  if (byKind !== 0) return byKind;
  const byName = compareText(a.name, b.name);
  if (byName !== 0) return byName;
  const byFor = compareText(a.for ?? "", b.for ?? "");
  if (byFor !== 0) return byFor;
  return compareText(a.text, b.text);
}

function sortEntries<T extends OrderedEntry>(entries: readonly T[]): T[] {
  return [...entries].sort(compareEntries);
}

/** The kind, name and `for` of an item as the diff names it. */
function refOf(item: {
  readonly kind: SummaryItem["kind"];
  readonly name: string;
  readonly for?: string;
}): { kind: SummaryItem["kind"]; name: string; for?: string } {
  const kind = item.kind;
  const name = item.name;
  if (item.kind === "impl" && item.for !== undefined) return { kind, name, for: item.for };
  return { kind, name };
}

/** An added or removed item: the ref plus its signature. */
function itemRef(item: SummaryItem): SummaryItemRef & OrderedEntry {
  return { ...refOf(item), signature: summaryItemSignature(item), text: summaryItemSignature(item) };
}

// ---------------------------------------------------------------------------------------------
// The diff
// ---------------------------------------------------------------------------------------------

/** The diff of two summaries of one module: what changed since the last read.
 *
 * `previous` is the summary the agent read last time — its text or its record — and `null` or
 * `undefined` when the module has never been read. `current` is the summary now. Both may be a
 * text (`renderSummary` output, or any JSON of the summary shape) or a `Summary` record; a text is
 * parsed with `parseSummaryText`, which refuses a text that is not a summary document.
 *
 * The diff reports, in sorted order:
 *
 *   - `added` — items in the current summary with no counterpart before;
 *   - `removed` — items the previous summary had and the current one does not;
 *   - `changed` — items present in both whose signature moved, with the aspects that moved;
 *   - `effects` — the items whose effect set moved, with the effects added and removed;
 *   - `reread` — the short "what to re-read" list: every added, removed and changed item;
 *   - `hash` — the content hash of the summary before and after;
 *   - `sourceHash` — the `source.hash` before and after: whether the source itself changed.
 *
 * Nothing is mutated; the two summaries are read and left as they were. */
export function diffSummaries(
  previous: SummaryDiffInput | null | undefined,
  current: SummaryDiffInput,
): SummaryDiff {
  const after = asSummary(current);
  const before = previous === null || previous === undefined ? null : asSummary(previous);

  const currentHash = summaryContentHash(after);
  const previousHash = before === null ? null : summaryContentHash(before);
  const hash: SummaryHashDiff = {
    previous: previousHash,
    current: currentHash,
    changed: previousHash !== currentHash,
  };

  const currentSourceHash = after.source?.hash ?? null;
  const previousSourceHash = before === null ? null : (before.source?.hash ?? null);
  const sourceHash: SummaryHashDiff = {
    previous: previousSourceHash,
    current: currentSourceHash,
    changed: previousSourceHash !== currentSourceHash,
  };

  const sameModule =
    before === null
      ? true
      : before.module.id === after.module.id && before.module.path === after.module.path;

  const beforeGroups = groupItems(before === null ? [] : before.items);
  const afterGroups = groupItems(after.items);
  const keys = [...new Set([...beforeGroups.keys(), ...afterGroups.keys()])].sort(compareText);

  const added: (SummaryItemRef & OrderedEntry)[] = [];
  const removed: (SummaryItemRef & OrderedEntry)[] = [];
  const changed: (SummaryItemChange & OrderedEntry)[] = [];
  const effects: (SummaryEffectChange & OrderedEntry)[] = [];

  for (const key of keys) {
    const oldGroup = beforeGroups.get(key) ?? [];
    const newGroup = afterGroups.get(key) ?? [];
    const pairs = Math.min(oldGroup.length, newGroup.length);
    for (let index = 0; index < pairs; index += 1) {
      const oldItem = oldGroup[index];
      const newItem = newGroup[index];
      if (oldItem === undefined || newItem === undefined) continue;
      const previousSignature = summaryItemSignature(oldItem);
      const currentSignature = summaryItemSignature(newItem);
      if (previousSignature !== currentSignature) {
        const aspects = summaryItemAspects(oldItem, newItem);
        changed.push({
          ...refOf(newItem),
          aspects,
          previousSignature,
          currentSignature,
          text: `${currentSignature} [${aspects.join(",")}]`,
        });
      }
      const previousEffects = summaryItemEffects(oldItem);
      const currentEffects = summaryItemEffects(newItem);
      if (!sameJson(previousEffects, currentEffects)) {
        const difference = effectDifference(previousEffects, currentEffects);
        effects.push({
          ...refOf(newItem),
          previous: previousEffects,
          current: currentEffects,
          added: difference.added,
          removed: difference.removed,
          text: `+${difference.added.join(",")} -${difference.removed.join(",")}`,
        });
      }
    }
    for (let index = pairs; index < newGroup.length; index += 1) {
      const item = newGroup[index];
      if (item !== undefined) added.push(itemRef(item));
    }
    for (let index = pairs; index < oldGroup.length; index += 1) {
      const item = oldGroup[index];
      if (item !== undefined) removed.push(itemRef(item));
    }
  }

  const reread: (SummaryRereadEntry & OrderedEntry)[] = [
    ...sortEntries(added).map((entry) => ({
      ...refOf(entry),
      reason: "added" as const,
      aspects: [] as readonly SummaryChangeAspect[],
      text: "added",
    })),
    ...sortEntries(removed).map((entry) => ({
      ...refOf(entry),
      reason: "removed" as const,
      aspects: [] as readonly SummaryChangeAspect[],
      text: "removed",
    })),
    ...sortEntries(changed).map((entry) => ({
      ...refOf(entry),
      reason: "changed" as const,
      aspects: entry.aspects,
      text: `changed [${entry.aspects.join(",")}]`,
    })),
  ];

  const sortedAdded: SummaryItemRef[] = sortEntries(added).map((entry) => ({
    ...refOf(entry),
    signature: entry.signature,
  }));
  const sortedRemoved: SummaryItemRef[] = sortEntries(removed).map((entry) => ({
    ...refOf(entry),
    signature: entry.signature,
  }));
  const sortedChanged: SummaryItemChange[] = sortEntries(changed).map((entry) => ({
    ...refOf(entry),
    aspects: entry.aspects,
    previousSignature: entry.previousSignature,
    currentSignature: entry.currentSignature,
  }));
  const sortedEffects: SummaryEffectChange[] = sortEntries(effects).map((entry) => ({
    ...refOf(entry),
    previous: entry.previous,
    current: entry.current,
    added: entry.added,
    removed: entry.removed,
  }));
  const sortedReread: SummaryRereadEntry[] = sortEntries(reread).map((entry) => ({
    ...refOf(entry),
    reason: entry.reason,
    aspects: entry.aspects,
  }));

  const unchanged =
    sortedAdded.length === 0 &&
    sortedRemoved.length === 0 &&
    sortedChanged.length === 0 &&
    sortedEffects.length === 0 &&
    !hash.changed;

  return {
    module: after.module,
    firstRead: before === null,
    sameModule,
    hash,
    sourceHash,
    added: sortedAdded,
    removed: sortedRemoved,
    changed: sortedChanged,
    effects: sortedEffects,
    reread: sortedReread,
    unchanged,
    counts: {
      added: sortedAdded.length,
      removed: sortedRemoved.length,
      changed: sortedChanged.length,
      effects: sortedEffects.length,
      reread: sortedReread.length,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

/** The label of an item in the rendered diff: `fn total`, `impl Shape for LineItem`. */
function renderLabel(entry: { kind: SummaryItem["kind"]; name: string; for?: string }): string {
  if (entry.kind === "impl" && entry.for !== undefined) {
    return `impl ${entry.name} for ${entry.for}`;
  }
  return `${entry.kind} ${entry.name}`;
}

/** Render a summary diff as a short text report: one line per change, then the re-read list.
 *
 * The text is for a reader, not a parser: it names the module, the two content hashes and the two
 * source hashes, then one line per added (`+`), removed (`-`) and changed (`~`) item, the effects
 * that moved, and the "re-read" list. It ends with a newline and is byte-identical for the same
 * diff. */
export function renderSummaryDiff(diff: SummaryDiff): string {
  const lines: string[] = [];
  const moduleName = diff.module.id ?? diff.module.path ?? "<module>";
  const modulePath = diff.module.path === null ? "" : ` (${diff.module.path})`;
  lines.push(`summary diff: ${moduleName}${modulePath}`);
  lines.push(
    diff.firstRead
      ? `first read: ${diff.hash.current}`
      : `content hash: ${diff.hash.previous ?? "<none>"} -> ${diff.hash.current}${diff.hash.changed ? " (changed)" : " (same)"}`,
  );
  lines.push(
    `source hash: ${diff.sourceHash.previous ?? "<none>"} -> ${diff.sourceHash.current ?? "<none>"}${diff.sourceHash.changed ? " (changed)" : " (same)"}`,
  );
  if (!diff.sameModule) lines.push("note: the two summaries name different modules");
  if (diff.unchanged) {
    lines.push("no change");
    return `${lines.join("\n")}\n`;
  }
  if (diff.added.length + diff.removed.length + diff.changed.length === 0) {
    lines.push("no item changed: the summary's shape is the same");
  }
  for (const entry of diff.added) lines.push(`+ ${entry.signature}`);
  for (const entry of diff.removed) lines.push(`- ${entry.signature}`);
  for (const entry of diff.changed) {
    lines.push(`~ ${entry.currentSignature}  [${entry.aspects.join(", ")}]`);
  }
  for (const entry of diff.effects) {
    const parts: string[] = [];
    if (entry.added.length > 0) parts.push(`+${entry.added.join(", ")}`);
    if (entry.removed.length > 0) parts.push(`-${entry.removed.join(", ")}`);
    lines.push(`effects ${renderLabel(entry)}: ${parts.join(" ")}`);
  }
  if (diff.reread.length === 0) {
    lines.push("re-read: nothing");
  } else {
    lines.push("re-read:");
    for (const entry of diff.reread) {
      const label = renderLabel(entry);
      const aspects = entry.aspects.length === 0 ? "" : ` (${entry.aspects.join(", ")})`;
      lines.push(`  - ${label}: ${entry.reason}${aspects}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
