/** WP-147 acceptance test — the summary diff: what changed since the last read.
 *
 * Plan: WP-147 ("Summary diff: what changed since the last read"), OVR-008 (the module summary —
 * "a compact JSON description of a module that an agent reads instead of the source file"),
 * OVR-009 / token-economy.md ("A 40-line JSON description replaces a 600-line file"), LONG-027 /
 * stale-summary-detector.md ("A module summary is trusted only when its source hash matches the
 * file on disk"). Work package: WP-147 (WP-040 owns the format and the emitter, WP-041 the cache,
 * WP-126 the stale summary detector; this package owns the diff of two summaries of one module).
 *
 * The fixtures live in tests/fixtures/summary-diff/. All four describe the same module
 * (`billing.invoice` at `src/billing/invoice.setu`), so each pair diffs as one module before and
 * after a change:
 *   - `invoice.setu` — the summary an agent read last time: two constants, two type aliases, a
 *     struct, an enum with a payload variant, a trait, a trait impl, a fn with an effect and a
 *     public fn with two effects;
 *   - `invoice-added.setu` — the same module with one export added (`pub fn void`): one added item;
 *   - `invoice-changed.setu` — the same module with `total` returning `Int` from one `LineItem`
 *     (a changed signature) and `issue` without the `net` effect (a change of effects);
 *   - `invoice-removed.setu` — the same module with the `CURRENCY` constant dropped: one removed
 *     item;
 *   - `invoice.summary.json`, `invoice-added.summary.json`, `invoice-changed.summary.json`,
 *     `invoice-removed.summary.json` — the exact summaries `emitModuleSummary` emits for the four
 *     sources, so the files pin what the diff is given.
 *
 * Sections of the acceptance test:
 *   1. "summary diff: what changed since the last read" — the acceptance test itself: an added
 *      export is reported; a changed signature is reported; an unchanged summary reports no change;
 *   2. a removed export, and the details of an added one;
 *   3. the aspects of a changed item;
 *   4. a change of effects, reported on its own;
 *   5. the content hash and the source hash;
 *   6. a first read (no previous summary);
 *   7. the input forms: a text or a record, and a text that is not a summary;
 *   8. order independence, determinism and purity;
 *   9. pairing: two impl blocks of the same trait, and a summary of another module;
 *  10. the rendered diff, and the pieces it is built from (`summaryItemSignature`,
 *      `summaryItemKey`, `summaryItemEffects`, `summaryItemAspects`).
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import {
  SUMMARY_CHANGE_ASPECTS,
  diffSummaries,
  parseSummaryText,
  renderSummaryDiff,
  summaryContentHash,
  summaryItemAspects,
  summaryItemEffects,
  summaryItemKey,
  summaryItemSignature,
  tryParseSummaryText,
  type SummaryDiff,
  type SummaryItemRef,
} from "../../process/summary/diff.js";
import { emitModuleSummary } from "../../process/summary/emit.js";
import {
  renderSummary,
  type Summary,
  type SummaryFn,
  type SummaryImpl,
  type SummaryItem,
} from "../../process/summary/format.js";

/** The compiled test runs from dist/tests/summary, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "summary-diff");

/** Read one fixture summary as the text the agent would hold. */
function text(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.summary.json`), "utf8");
}

/** Read one fixture summary as a record. */
function record(name: string): Summary {
  return JSON.parse(text(name)) as Summary;
}

/** The four fixture summaries: the last read, and the three modules that moved away from it. */
const BASE_TEXT = text("invoice");
const BASE = record("invoice");
const ADDED_TEXT = text("invoice-added");
const CHANGED_TEXT = text("invoice-changed");
const REMOVED_TEXT = text("invoice-removed");

/** A deep copy of a value, so a test can compare against a value it captured before. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A summary record with its items replaced and nothing else changed. */
function withItems(summary: Summary, items: readonly SummaryItem[]): Summary {
  return { ...summary, items };
}

/** The names on a list of items of the diff, in the order the list carries them. */
function names(entries: readonly { kind: string; name: string }[]): string[] {
  return entries.map((entry) => `${entry.kind} ${entry.name}`);
}

/** One function item, for the hand-built summaries. */
function fn(name: string, returns: string, effects?: readonly string[]): SummaryFn {
  return effects === undefined
    ? { kind: "fn", name, params: [], returns }
    : { kind: "fn", name, params: [], returns, effects };
}

/** The module path all four fixtures describe. */
const PATH = "src/billing/invoice.setu";

/** The source text of one fixture module. */
function source(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.setu`), "utf8");
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("summary diff: what changed since the last read", () => {
  // An added export is reported: `void` is in the current summary and not in the previous one.
  const added = diffSummaries(BASE_TEXT, ADDED_TEXT);
  assert.deepEqual(names(added.added), ["fn void"]);
  assert.deepEqual(names(added.removed), []);
  assert.deepEqual(names(added.changed), []);
  assert.equal(added.added[0]?.signature, "pub fn void(id: InvoiceId) -> Result[InvoiceState,Text]");
  assert.deepEqual(
    added.reread.map((entry) => `${entry.reason} ${entry.kind} ${entry.name}`),
    ["added fn void"],
  );
  assert.equal(added.firstRead, false);
  assert.equal(added.unchanged, false);
  assert.equal(added.counts.added, 1);

  // A changed signature is reported: `total` now takes one `LineItem` and returns `Int`.
  const changed = diffSummaries(BASE_TEXT, CHANGED_TEXT);
  const total = changed.changed.find((entry) => entry.name === "total");
  assert.notEqual(total, undefined, "the changed `total` is reported");
  assert.equal(total?.kind, "fn");
  assert.equal(total?.previousSignature, "fn total(items: list[LineItem]) -> Amount [effects: net]");
  assert.equal(total?.currentSignature, "fn total(item: LineItem) -> Int");
  assert.deepEqual(total?.aspects, ["params", "returns", "effects"]);
  assert.deepEqual(names(changed.added), []);
  assert.deepEqual(names(changed.removed), []);
  assert.equal(changed.unchanged, false);
  assert.ok(
    changed.reread.some((entry) => entry.name === "total" && entry.reason === "changed"),
    "the changed `total` is on the re-read list",
  );

  // An unchanged summary reports no change.
  const same = diffSummaries(BASE_TEXT, BASE_TEXT);
  assert.equal(same.unchanged, true);
  assert.deepEqual(same.added, []);
  assert.deepEqual(same.removed, []);
  assert.deepEqual(same.changed, []);
  assert.deepEqual(same.effects, []);
  assert.deepEqual(same.reread, []);
  assert.deepEqual(same.counts, { added: 0, removed: 0, changed: 0, effects: 0, reread: 0 });
  assert.equal(same.hash.changed, false);
  assert.equal(same.hash.previous, same.hash.current);
  assert.equal(same.sourceHash.changed, false);
  assert.equal(renderSummaryDiff(same).split("\n")[3], "no change");
});

// ---------------------------------------------------------------------------------------------
// 2. Added and removed
// ---------------------------------------------------------------------------------------------

test("summary diff: a removed export is reported with the signature it had", () => {
  const diff = diffSummaries(BASE_TEXT, REMOVED_TEXT);
  assert.deepEqual(names(diff.removed), ["const CURRENCY"]);
  assert.equal(diff.removed[0]?.signature, 'const CURRENCY = "INR"');
  assert.deepEqual(names(diff.added), []);
  assert.deepEqual(names(diff.changed), []);
  assert.deepEqual(diff.effects, []);
  assert.deepEqual(
    diff.reread.map((entry) => `${entry.reason} ${entry.kind} ${entry.name}`),
    ["removed const CURRENCY"],
  );
  assert.equal(diff.reread[0]?.aspects.length, 0);
  assert.equal(diff.unchanged, false);
});

test("summary diff: an added export carries its signature and its effects", () => {
  const diff = diffSummaries(record("invoice"), record("invoice-added"));
  assert.equal(diff.counts.added, 1);
  const added = diff.added[0];
  assert.deepEqual(added, {
    kind: "fn",
    name: "void",
    signature: "pub fn void(id: InvoiceId) -> Result[InvoiceState,Text]",
  });
  // An added item has no effects change: it had no effects before, so nothing moved.
  assert.deepEqual(diff.effects, []);
  assert.deepEqual(diff.changed, []);
});

// ---------------------------------------------------------------------------------------------
// 3. The aspects of a changed item
// ---------------------------------------------------------------------------------------------

test("summary diff: a changed signature names the aspects that moved, in the fixed order", () => {
  const diff = diffSummaries(BASE_TEXT, CHANGED_TEXT);
  const byName = new Map(diff.changed.map((entry) => [entry.name, entry]));

  assert.deepEqual(byName.get("total")?.aspects, ["params", "returns", "effects"]);
  assert.deepEqual(byName.get("issue")?.aspects, ["effects"]);
  assert.equal(
    byName.get("issue")?.previousSignature,
    "pub fn issue(id: InvoiceId, items: list[LineItem]) -> Result[InvoiceState,Text] [effects: io, net]",
  );
  assert.equal(
    byName.get("issue")?.currentSignature,
    "pub fn issue(id: InvoiceId, items: list[LineItem]) -> Result[InvoiceState,Text] [effects: io]",
  );
  // The struct, the enum, the trait, the impl and the constants did not move.
  assert.deepEqual([...byName.keys()].sort(), ["issue", "total"]);

  // Every aspect a diff reports is one of the fixed list, and in the list's order.
  for (const entry of diff.changed) {
    const indexes = entry.aspects.map((aspect) => SUMMARY_CHANGE_ASPECTS.indexOf(aspect));
    assert.ok(indexes.every((index) => index >= 0), "every aspect is a known one");
    assert.deepEqual(indexes, [...indexes].sort((a, b) => a - b), "the aspects are in the list's order");
  }
});

test("summary diff: the aspects of an item are computed from the two items alone", () => {
  const before = fn("total", "Amount");
  const after = { ...fn("total", "Int"), params: [{ name: "item", type: "LineItem" }] };
  assert.deepEqual(summaryItemAspects(before, after), ["params", "returns"]);
  assert.deepEqual(summaryItemAspects(before, before), []);
  assert.deepEqual(
    summaryItemAspects({ ...before, pub: true }, before),
    ["visibility"],
  );
  assert.deepEqual(
    summaryItemAspects({ ...before, async: true }, before),
    ["async"],
  );
  assert.deepEqual(
    summaryItemAspects({ ...before, generics: ["T"] }, before),
    ["generics"],
  );
  assert.deepEqual(summaryItemAspects({ kind: "const", name: "K", value: "1" }, { kind: "const", name: "K", value: "2" }), ["value"]);
  assert.deepEqual(
    summaryItemAspects({ kind: "type", name: "A", type: "Text" }, { kind: "type", name: "A", type: "Int" }),
    ["type"],
  );
  assert.deepEqual(
    summaryItemAspects(
      { kind: "struct", name: "S", fields: [{ name: "a", type: "Int" }] },
      { kind: "struct", name: "S", fields: [{ name: "a", type: "Text" }] },
    ),
    ["fields"],
  );
  assert.deepEqual(
    summaryItemAspects(
      { kind: "enum", name: "E", variants: [{ name: "A", payload: [] }] },
      { kind: "enum", name: "E", variants: [{ name: "A", payload: ["Text"] }] },
    ),
    ["variants"],
  );
  assert.throws(
    () => summaryItemAspects(fn("a", "Int"), { kind: "const", name: "a", value: "1" }),
    RangeError,
    "two items of different kinds cannot be compared",
  );
});

// ---------------------------------------------------------------------------------------------
// 4. A change of effects
// ---------------------------------------------------------------------------------------------

test("summary diff: a change of effects is reported on its own, with what was added and removed", () => {
  const diff = diffSummaries(BASE_TEXT, CHANGED_TEXT);
  assert.deepEqual(
    diff.effects.map((entry) => `${entry.kind} ${entry.name}`),
    ["fn issue", "fn total"],
  );
  const issue = diff.effects.find((entry) => entry.name === "issue");
  assert.deepEqual(issue?.previous, ["io", "net"]);
  assert.deepEqual(issue?.current, ["io"]);
  assert.deepEqual(issue?.added, []);
  assert.deepEqual(issue?.removed, ["net"]);
  const total = diff.effects.find((entry) => entry.name === "total");
  assert.deepEqual(total?.previous, ["net"]);
  assert.deepEqual(total?.current, []);
  assert.deepEqual(total?.removed, ["net"]);

  // An effect added: the summary is the same but for one effect.
  const before = withItems(BASE, BASE.items);
  const after = withItems(
    BASE,
    BASE.items.map((item) =>
      item.kind === "fn" && item.name === "total"
        ? { ...item, effects: ["net", "io"] }
        : item,
    ),
  );
  const one = diffSummaries(before, after);
  assert.deepEqual(names(one.changed), ["fn total"]);
  assert.deepEqual(one.changed[0]?.aspects, ["effects"]);
  assert.deepEqual(one.effects.map((entry) => [entry.name, entry.added, entry.removed]), [
    ["total", ["io"], []],
  ]);
  assert.deepEqual(one.effects[0]?.previous, ["net"]);
  assert.deepEqual(one.effects[0]?.current, ["io", "net"]);

  // Reordering the effects of a function is not a change.
  const reordered = withItems(
    BASE,
    BASE.items.map((item) =>
      item.kind === "fn" && item.name === "issue"
        ? { ...item, effects: ["net", "io"] }
        : item,
    ),
  );
  const same = diffSummaries(BASE, reordered);
  assert.deepEqual(same.changed, []);
  assert.deepEqual(same.effects, []);
  assert.deepEqual(same.reread, []);
  // The summary text moved (the effects are stored in source order), so the content hash moved.
  assert.equal(same.hash.changed, true);
  assert.equal(same.unchanged, false);
});

test("summary diff: the effects of an impl are the effects of its methods", () => {
  const impl: SummaryImpl = {
    kind: "impl",
    name: "Total",
    for: "LineItem",
    methods: [fn("total", "Amount", ["net"]), fn("isSettled", "bool")],
  };
  assert.deepEqual(summaryItemEffects(impl), ["net"]);
  assert.deepEqual(summaryItemEffects(fn("total", "Amount")), []);
  assert.deepEqual(summaryItemEffects({ kind: "const", name: "K", value: "1" }), []);
  // A method that gains an effect moves the block's effect set.
  const changed: SummaryImpl = {
    ...impl,
    methods: [fn("total", "Amount", ["net", "io"]), fn("isSettled", "bool")],
  };
  assert.deepEqual(summaryItemEffects(changed), ["io", "net"]);
});

// ---------------------------------------------------------------------------------------------
// 5. The content hash and the source hash
// ---------------------------------------------------------------------------------------------

test("summary diff: the content hash is of the summary and the source hash is of the source", () => {
  assert.equal(summaryContentHash(BASE_TEXT), summaryContentHash(BASE));
  assert.match(summaryContentHash(BASE), /^sha256:[0-9a-f]{64}$/);
  // The content hash is a hash of the summary document: another summary, another hash.
  assert.notEqual(summaryContentHash(BASE_TEXT), summaryContentHash(ADDED_TEXT));
  // The same summary rendered by `renderSummary` has the same content hash as the pinned text.
  assert.equal(summaryContentHash(renderSummary(BASE)), summaryContentHash(BASE_TEXT));

  const diff = diffSummaries(BASE_TEXT, ADDED_TEXT);
  assert.equal(diff.hash.previous, summaryContentHash(BASE));
  assert.equal(diff.hash.current, summaryContentHash(ADDED_TEXT));
  assert.equal(diff.hash.changed, true);
  assert.equal(diff.sourceHash.previous, BASE.source?.hash);
  assert.equal(diff.sourceHash.current, record("invoice-added").source?.hash);
  assert.equal(diff.sourceHash.changed, true);

  // A source edit that leaves the summary's items alone: the source hash moves, the item lists
  // stay empty, and the diff says so.
  const edited: Summary = {
    ...BASE,
    source: { hash: `sha256:${"0".repeat(64)}`, bytes: 1, lines: 1 },
  };
  const shapeOnly = diffSummaries(BASE, edited);
  assert.equal(shapeOnly.sourceHash.changed, true);
  assert.equal(shapeOnly.hash.changed, true);
  assert.equal(shapeOnly.unchanged, false);
  assert.deepEqual(shapeOnly.added, []);
  assert.deepEqual(shapeOnly.removed, []);
  assert.deepEqual(shapeOnly.changed, []);
  assert.deepEqual(shapeOnly.effects, []);
  assert.deepEqual(shapeOnly.reread, []);
  assert.equal(shapeOnly.counts.reread, 0);

  // A summary with no source block: no source hash to compare.
  const unhashed: Summary = { ...BASE, source: null };
  const noHash = diffSummaries(BASE, unhashed);
  assert.equal(noHash.sourceHash.previous, BASE.source?.hash);
  assert.equal(noHash.sourceHash.current, null);
  assert.equal(noHash.sourceHash.changed, true);
});

// ---------------------------------------------------------------------------------------------
// 6. A first read
// ---------------------------------------------------------------------------------------------

test("summary diff: a first read reports every item as added", () => {
  for (const previous of [null, undefined]) {
    const diff = diffSummaries(previous, BASE_TEXT);
    assert.equal(diff.firstRead, true);
    assert.equal(diff.sameModule, true);
    assert.equal(diff.hash.previous, null);
    assert.equal(diff.hash.current, summaryContentHash(BASE));
    assert.equal(diff.hash.changed, true);
    assert.equal(diff.sourceHash.previous, null);
    assert.deepEqual(names(diff.added).sort(), names(record("invoice").items.map((item) => ({
      kind: item.kind,
      name: item.name,
      signature: summaryItemSignature(item),
    }))).sort());
    assert.deepEqual(diff.removed, []);
    assert.deepEqual(diff.changed, []);
    assert.deepEqual(diff.effects, []);
    assert.equal(diff.counts.added, BASE.items.length);
    assert.equal(diff.counts.reread, BASE.items.length);
    assert.ok(diff.reread.every((entry) => entry.reason === "added"));
    assert.equal(diff.unchanged, false);
  }
});

// ---------------------------------------------------------------------------------------------
// 7. The input forms
// ---------------------------------------------------------------------------------------------

test("summary diff: a summary text and a summary record give the same diff", () => {
  const fromText = diffSummaries(BASE_TEXT, CHANGED_TEXT);
  const fromRecord = diffSummaries(BASE, record("invoice-changed"));
  const mixed = diffSummaries(BASE_TEXT, record("invoice-changed"));
  assert.deepEqual(fromText, fromRecord);
  assert.deepEqual(fromText, mixed);
  assert.equal(renderSummaryDiff(fromText), renderSummaryDiff(fromRecord));

  // The compact text `renderSummary` writes is a summary text too.
  const rendered = renderSummary(record("invoice-changed"));
  assert.deepEqual(diffSummaries(renderSummary(BASE), rendered), fromText);
});

test("summary diff: a text that is not a summary is refused, and never a crash", () => {
  assert.equal(tryParseSummaryText("not json at all"), null);
  assert.equal(tryParseSummaryText("{}"), null);
  assert.equal(tryParseSummaryText('{"schemaVersion":1,"module":{"id":null,"path":null},"imports":[],"items":[]}') !== null, true);
  assert.throws(() => parseSummaryText("not json at all"), (error: unknown) => {
    assert.ok(error instanceof RangeError);
    assert.match(error.message, /a summary text must be the JSON of a summary document/);
    assert.match(error.message, /got "not json at all"/);
    return true;
  });
  assert.throws(() => diffSummaries("{}", BASE_TEXT), RangeError);
  assert.throws(() => diffSummaries(BASE_TEXT, '{"schemaVersion":1}'), RangeError);
  // The parsed record is the summary the text describes.
  assert.deepEqual(parseSummaryText(BASE_TEXT), BASE);
});

// ---------------------------------------------------------------------------------------------
// 8. Order independence, determinism and purity
// ---------------------------------------------------------------------------------------------

test("summary diff: the order the items arrive in does not change the diff", () => {
  const forward = diffSummaries(BASE, record("invoice-changed"));
  const backward = diffSummaries(
    withItems(BASE, [...BASE.items].reverse()),
    withItems(record("invoice-changed"), [...record("invoice-changed").items].reverse()),
  );
  assert.deepEqual(forward.added, backward.added);
  assert.deepEqual(forward.removed, backward.removed);
  assert.deepEqual(forward.changed, backward.changed);
  assert.deepEqual(forward.effects, backward.effects);
  assert.deepEqual(forward.reread, backward.reread);
  // Only the content hash is of the text, and the item order is part of the text.
  assert.equal(forward.hash.changed, true);
});

test("summary diff: the same two summaries give the same diff on every run", () => {
  const first = diffSummaries(BASE_TEXT, CHANGED_TEXT);
  const second = diffSummaries(BASE_TEXT, CHANGED_TEXT);
  assert.deepEqual(first, second);
  assert.equal(renderSummaryDiff(first), renderSummaryDiff(second));
  // Nothing in the diff varies between runs: no timestamp, no path of the process, no count of
  // anything but the changes.
  const text = renderSummaryDiff(first);
  assert.equal(text.endsWith("\n"), true);
  assert.equal(/\d{4}-\d{2}-\d{2}T\d{2}:/.test(text), false, "no timestamp in the rendered diff");
  assert.deepEqual(Object.keys(first.counts).sort(), [
    "added",
    "changed",
    "effects",
    "removed",
    "reread",
  ]);
  // Every list is sorted by kind rank, then name.
  const order = ["fn", "struct", "enum", "trait", "impl", "type", "const"];
  for (const list of [first.added, first.removed, first.changed, first.effects, first.reread]) {
    const ranks = list.map((entry) => order.indexOf(entry.kind));
    assert.ok(ranks.every((rank) => rank >= 0));
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), "the list is in kind order");
  }
});

test("summary diff: the two summaries it is given are not modified", () => {
  const before = copy(BASE);
  const after = copy(record("invoice-changed"));
  const diff = diffSummaries(before, after);
  assert.deepEqual(before, BASE);
  assert.deepEqual(after, record("invoice-changed"));
  // And the diff holds its own lists: changing a returned list does not reach back into it.
  (diff.added as SummaryItemRef[]).push({ kind: "fn", name: "ghost", signature: "fn ghost() -> Int" });
  assert.equal(diffSummaries(BASE, record("invoice-changed")).counts.added, 0);
});

// ---------------------------------------------------------------------------------------------
// 9. Pairing, and a summary of another module
// ---------------------------------------------------------------------------------------------

test("summary diff: two impl blocks of the same trait are keyed and paired by their for type", () => {
  const base = withItems(BASE, []);
  const one: SummaryImpl = { kind: "impl", name: "Total", for: "LineItem", methods: [fn("total", "Amount")] };
  const two: SummaryImpl = { kind: "impl", name: "Total", for: "Invoice", methods: [fn("total", "Amount")] };
  const inherent: SummaryImpl = { kind: "impl", name: "Invoice", methods: [fn("isEmpty", "bool")] };
  assert.equal(summaryItemKey(one), "impl:Total for LineItem");
  assert.equal(summaryItemKey(two), "impl:Total for Invoice");
  assert.equal(summaryItemKey(inherent), "impl:Invoice");
  assert.equal(summaryItemKey(fn("total", "Amount")), "fn:total");

  // `LineItem`'s impl moves; `Invoice`'s impl and the inherent impl do not.
  const moved: SummaryImpl = { ...one, methods: [fn("total", "Int")] };
  const diff = diffSummaries(withItems(base, [one, two, inherent]), withItems(base, [moved, two, inherent]));
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0]?.kind, "impl");
  assert.equal(diff.changed[0]?.name, "Total");
  assert.equal(diff.changed[0]?.for, "LineItem");
  assert.deepEqual(diff.changed[0]?.aspects, ["methods"]);
  assert.equal(diff.changed[0]?.currentSignature, "impl Total for LineItem { fn total() -> Int }");

  // A trait impl renamed to another type is one impl removed and one added, never a pairing.
  const other: SummaryImpl = { ...one, for: "Invoice" };
  const renamed = diffSummaries(withItems(base, [one]), withItems(base, [other]));
  assert.deepEqual(names(renamed.added), ["impl Total"]);
  assert.deepEqual(names(renamed.removed), ["impl Total"]);
  assert.deepEqual(renamed.added[0]?.for, "Invoice");
  assert.deepEqual(renamed.removed[0]?.for, "LineItem");
  assert.deepEqual(renamed.changed, []);
});

test("summary diff: two summaries of different modules are flagged, and still diffed", () => {
  const other: Summary = {
    ...BASE,
    module: { id: "billing.credit_note", path: "src/billing/credit_note.setu", declaredName: "creditNote" },
  };
  const diff = diffSummaries(BASE, other);
  assert.equal(diff.sameModule, false);
  assert.deepEqual(diff.module, other.module);
  assert.equal(diff.changed.length + diff.added.length + diff.removed.length, 0);
  assert.equal(renderSummaryDiff(diff).includes("the two summaries name different modules"), true);
  // The module the diff names is the current one.
  assert.equal(renderSummaryDiff(diff).split("\n")[0], "summary diff: billing.credit_note (src/billing/credit_note.setu)");
});

// ---------------------------------------------------------------------------------------------
// 10. The rendered diff, and the pieces it is built from
// ---------------------------------------------------------------------------------------------

test("summary diff: the rendered diff names the module, the hashes and the re-read list", () => {
  const diff: SummaryDiff = diffSummaries(BASE_TEXT, CHANGED_TEXT);
  const lines = renderSummaryDiff(diff).split("\n");
  assert.equal(lines[0], "summary diff: billing.invoice (src/billing/invoice.setu)");
  assert.match(lines[1] ?? "", /^content hash: sha256:[0-9a-f]{64} -> sha256:[0-9a-f]{64} \(changed\)$/);
  assert.match(lines[2] ?? "", /^source hash: sha256:[0-9a-f]{64} -> sha256:[0-9a-f]{64} \(changed\)$/);
  assert.ok(lines.includes("~ fn total(item: LineItem) -> Int  [params, returns, effects]"));
  assert.ok(lines.includes("effects fn issue: -net"));
  assert.ok(lines.includes("effects fn total: -net"));
  assert.ok(lines.includes("re-read:"));
  assert.ok(lines.includes("  - fn total: changed (params, returns, effects)"));
  assert.ok(lines.includes("  - fn issue: changed (effects)"));

  // An added item renders with `+`, a removed one with `-`, and the re-read list is last.
  const added = renderSummaryDiff(diffSummaries(BASE_TEXT, ADDED_TEXT)).split("\n");
  assert.ok(added.includes("+ pub fn void(id: InvoiceId) -> Result[InvoiceState,Text]"));
  assert.equal(added.at(-2), "  - fn void: added");
  assert.equal(added.at(-1), "");
  const removed = renderSummaryDiff(diffSummaries(BASE_TEXT, REMOVED_TEXT)).split("\n");
  assert.ok(removed.includes('- const CURRENCY = "INR"'));

  // A first read says so.
  const first = renderSummaryDiff(diffSummaries(null, BASE_TEXT)).split("\n");
  assert.match(first[1] ?? "", /^first read: sha256:[0-9a-f]{64}$/);
  assert.ok(first.includes("re-read:"));
});

test("summary diff: an item's signature is one canonical line", () => {
  const byKey = new Map(BASE.items.map((item) => [summaryItemKey(item), summaryItemSignature(item)]));
  assert.equal(byKey.get("fn:issue"), "pub fn issue(id: InvoiceId, items: list[LineItem]) -> Result[InvoiceState,Text] [effects: io, net]");
  assert.equal(byKey.get("fn:total"), "fn total(items: list[LineItem]) -> Amount [effects: net]");
  assert.equal(byKey.get("struct:LineItem"), "struct LineItem { label: Text, quantity: int, unit: Amount }");
  assert.equal(byKey.get("enum:InvoiceState"), "enum InvoiceState { Draft, Issued(Text), Paid }");
  assert.equal(byKey.get("trait:Total"), "trait Total { fn total(self: Self) -> Amount }");
  assert.equal(byKey.get("impl:Total for LineItem"), "impl Total for LineItem { fn total(self: Self) -> Amount }");
  assert.equal(byKey.get("type:Amount"), "type Amount = money.Money");
  assert.equal(byKey.get("const:CURRENCY"), 'const CURRENCY = "INR"');

  // Generics, an inherent impl, a constant whose value is not a literal, and a fn with no effects.
  assert.equal(
    summaryItemSignature({ kind: "struct", name: "Page", generics: ["T"], fields: [{ name: "items", type: "list[T]" }] }),
    "struct Page<T> { items: list[T] }",
  );
  assert.equal(
    summaryItemSignature({ kind: "impl", name: "Invoice", methods: [fn("isEmpty", "bool")] }),
    "impl Invoice { fn isEmpty() -> bool }",
  );
  assert.equal(
    summaryItemSignature({ kind: "const", name: "MAX", value: null }),
    "const MAX = <expression>",
  );
  assert.equal(
    summaryItemSignature({ kind: "fn", name: "total", params: [], returns: "Amount", effects: ["net", "io"] }),
    "fn total() -> Amount [effects: io, net]",
  );
});

test("summary diff: each pinned summary is the one emitModuleSummary emits for its source", () => {
  for (const name of ["invoice", "invoice-added", "invoice-changed", "invoice-removed"]) {
    const text = source(name);
    const lexed = lex(text);
    assert.deepEqual(lexed.diagnostics, [], `${name} lexes without a diagnostic`);
    const parsed = parse(lexed.tokens);
    assert.deepEqual(parsed.diagnostics, [], `${name} parses without a diagnostic`);
    const lowered = lower(parsed.tree);
    assert.deepEqual(lowered.diagnostics, [], `${name} lowers without a diagnostic`);
    const emitted = emitModuleSummary(lowered.ast, { source: text, modulePath: PATH });
    assert.deepEqual(emitted.diagnostics, [], `${name} emits without a diagnostic`);
    assert.deepEqual(record(name), emitted.summary, `${name}.summary.json pins the emitted summary`);
    assert.equal(emitted.summary.module.id, "billing.invoice");
    assert.equal(emitted.summary.module.path, PATH);
  }
});
