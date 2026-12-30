/** WP-076 acceptance test — the context pack: items, content hashes and budget trimming
 * (`process/contextpack/pack.ts`).
 *
 * WP-076 asks for a context pack: an ordered list of items (source file, summary, diagnostic,
 * tool result, note), each with its text, a token estimate and a content hash, and a pack hash;
 * plus a budget trim that takes a token budget and a priority per item and drops or cuts items —
 * lowest priority first, never a pinned item — until the pack fits, reporting what it gave up.
 *
 * Plan: LANG-116 / context-pack.md ("A context pack is a named, budgeted bundle of inputs passed
 * to a model call"; "The pack is hashed, so two calls with the same hash reuse the cached
 * answer"; "the model id is part of the hash"), OVR-009 / token-economy.md ("Pack hash cache — a
 * context pack with the same hash reuses the previous answer"), the glossary ("Pack hash: the
 * hash of a context pack; the cache key for a model call").
 *
 * Sections:
 *   1. "context pack: hashing and budget trimming" — the acceptance test itself: the pack hash is
 *      stable, changes when an item changes, trimming brings the pack under the budget and pinned
 *      items are kept;
 *   2. the item kinds and the token estimate (the compiler's one estimator, reused);
 *   3. item content hashes: the form, content only, one byte changes it;
 *   4. pack construction: order is significant, the hash covers the model id, a repeated id and
 *      a malformed item are refused;
 *   5. the trim rules: a pack that already fits, lowest priority first, the position tie-break,
 *      a priority override, the pinned floor, `"trim-then-drop"` and its minimum remainder;
 *   6. the report: what was dropped, the token counts and the rendered lines;
 *   7. determinism and purity: the same inputs give the same hash, the input pack is not mutated
 *      and a deep-frozen pack trims without a throw;
 *   8. the fixture: tests/fixtures/contextpack/pack.json reproduces exactly, hash for hash.
 *
 * The fixtures live in tests/fixtures/contextpack/: `pack.json` — one pack of all five kinds with
 * the expected tokens, item hashes, pack hash and trim result recorded in it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { estimateTokens } from "../../process/benchmark/taskset.js";
import {
  CONTEXT_HASH_PREFIX,
  CONTEXT_ITEM_KINDS,
  CONTEXT_PACK_FORMAT_NAME,
  CONTEXT_PACK_SCHEMA_VERSION,
  ContextPackError,
  DEFAULT_ITEM_PRIORITY,
  DEFAULT_MIN_TRIMMED_TOKENS,
  canonicalPackText,
  createContextItem,
  createContextPack,
  estimateContextItemTokens,
  itemContentHash,
  packHash,
  renderTrimReport,
  trimContextPack,
  truncateToTokens,
  type ContextItem,
  type ContextItemInput,
  type ContextItemKind,
  type ContextPack,
  type TrimPolicy,
} from "../../process/contextpack/pack.js";

/** The compiled test runs from dist/tests/contextpack, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "contextpack");

/** The shape of tests/fixtures/contextpack/pack.json. */
interface PackFixture {
  readonly schemaVersion: number;
  readonly description: string;
  readonly model: string;
  readonly name: string;
  readonly budget: number;
  readonly items: readonly ContextItemInput[];
  readonly expected: {
    readonly tokens: number;
    readonly hash: string;
    readonly itemHashes: Readonly<Record<string, string>>;
    readonly itemTokens: Readonly<Record<string, number>>;
    readonly trim: {
      readonly budget: number;
      readonly tokensBefore: number;
      readonly tokensAfter: number;
      readonly fits: boolean;
      readonly overBy: number;
      readonly freed: number;
      readonly dropped: readonly {
        readonly id: string;
        readonly kind: ContextItemKind;
        readonly priority: number;
        readonly tokens: number;
        readonly reason: string;
        readonly index: number;
      }[];
      readonly keptIds: readonly string[];
      readonly hash: string;
    };
  };
}

/** The fixture, read once. */
const fixture: PackFixture = JSON.parse(
  readFileSync(join(FIXTURES, "pack.json"), "utf8"),
) as PackFixture;

/** The fixture's pack, built fresh for each test that needs one. */
function fixturePack(): ContextPack {
  return createContextPack({
    name: fixture.name,
    model: fixture.model,
    budget: fixture.budget,
    items: fixture.items,
  });
}

/** A small pack of notes with the given priorities, for the trim rules. */
function notePack(
  notes: readonly { id: string; text: string; priority?: number; pinned?: boolean }[],
  extra: { budget?: number; model?: string } = {},
): ContextPack {
  return createContextPack({
    ...(extra.budget !== undefined ? { budget: extra.budget } : {}),
    ...(extra.model !== undefined ? { model: extra.model } : {}),
    items: notes.map((note) => ({
      id: note.id,
      kind: "note" as const,
      text: note.text,
      ...(note.priority !== undefined ? { priority: note.priority } : {}),
      ...(note.pinned !== undefined ? { pinned: note.pinned } : {}),
    })),
  });
}

/** A context-pack error with the given reason is what the call raises. */
function assertPackError(fn: () => unknown, reason: string): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof ContextPackError, "expected a ContextPackError");
    assert.equal(error.reason, reason);
    return true;
  });
}

const HASH_FORM = /^sha256:[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("context pack: hashing and budget trimming", () => {
  // The pack: the fixture's items in the fixture's order, all five kinds present.
  const pack = fixturePack();
  assert.equal(pack.format, CONTEXT_PACK_FORMAT_NAME);
  assert.equal(pack.schemaVersion, CONTEXT_PACK_SCHEMA_VERSION);
  assert.equal(pack.name, fixture.name);
  assert.equal(pack.model, fixture.model);
  assert.equal(pack.budget, fixture.budget);
  assert.deepEqual(
    pack.items.map((item) => item.kind),
    ["note", "source", "summary", "diagnostic", "tool-result", "note"],
  );
  for (const kind of CONTEXT_ITEM_KINDS) {
    assert.ok(
      pack.items.some((item) => item.kind === kind),
      `the fixture pack holds a ${kind} item`,
    );
  }

  // Every item has its text, its token estimate and its content hash.
  let total = 0;
  for (const item of pack.items) {
    assert.equal(item.tokens, estimateTokens(item.text));
    assert.equal(item.tokens, fixture.expected.itemTokens[item.id]);
    assert.match(item.hash, HASH_FORM);
    assert.equal(item.hash, fixture.expected.itemHashes[item.id]);
    total += item.tokens;
  }
  assert.equal(pack.tokens, total);
  assert.equal(pack.tokens, fixture.expected.tokens);

  // The pack hash is stable: the same items built twice hash the same, and the hash is the
  // recorded one. A pack is a value, so its hash is the cache key of the call it describes.
  assert.match(pack.hash, HASH_FORM);
  assert.equal(pack.hash, fixture.expected.hash);
  assert.equal(fixturePack().hash, pack.hash);
  assert.equal(packHash(pack.model, pack.items), pack.hash);
  assert.equal(packHash(fixturePack().model, fixturePack().items), pack.hash);

  // The pack hash changes when an item changes: its text, its id, its kind, its label.
  const changedText = createContextPack({
    name: fixture.name,
    model: fixture.model,
    budget: fixture.budget,
    items: fixture.items.map((item) =>
      item.id === "summary/order.settle" ? { ...item, text: `${item.text} ` } : item,
    ),
  });
  assert.notEqual(changedText.hash, pack.hash);
  const changedItem = changedText.items.find((item) => item.id === "summary/order.settle");
  const originalItem = pack.items.find((item) => item.id === "summary/order.settle");
  assert.ok(changedItem !== undefined && originalItem !== undefined);
  assert.notEqual(changedItem.hash, originalItem.hash, "one byte changes the item hash");

  const renamedId = createContextPack({
    model: fixture.model,
    items: fixture.items.map((item) =>
      item.id === "diag/E4102" ? { ...item, id: "diag/E4103" } : item,
    ),
  });
  assert.notEqual(renamedId.hash, pack.hash, "the item id is part of the pack hash");

  const recastKind = createContextPack({
    model: fixture.model,
    items: fixture.items.map((item) =>
      item.id === "scratch" ? { ...item, kind: "diagnostic" as const } : item,
    ),
  });
  assert.notEqual(recastKind.hash, pack.hash, "the item kind is part of the pack hash");

  const relabelled = createContextPack({
    model: fixture.model,
    items: fixture.items.map((item) =>
      item.id === "tool/ls" ? { ...item, label: "ls" } : item,
    ),
  });
  assert.notEqual(relabelled.hash, pack.hash, "the item label is part of the pack hash");

  // The model id is part of the hash (LANG-116); the pack's name, its budget and an item's
  // priority and pinned flag are budget metadata the model never sees, so they are not.
  const otherModel = createContextPack({
    name: fixture.name,
    model: "setu-2",
    budget: fixture.budget,
    items: fixture.items,
  });
  assert.notEqual(otherModel.hash, pack.hash);
  const renamedPack = createContextPack({
    name: "another-name",
    model: fixture.model,
    budget: fixture.budget,
    items: fixture.items,
  });
  assert.equal(renamedPack.hash, pack.hash);
  const repriced = createContextPack({
    name: fixture.name,
    model: fixture.model,
    budget: 1,
    items: fixture.items.map((item) => ({ ...item, priority: 99, pinned: false })),
  });
  assert.equal(repriced.hash, pack.hash);

  // Trimming brings the pack under the budget: the fixture's pack is 252 tokens against a budget
  // of 200, so the two lowest-priority items go and 178 tokens remain.
  assert.ok(pack.tokens > fixture.budget, "the fixture pack starts over budget");
  const trimmed = trimContextPack(pack);
  assert.equal(trimmed.report.budget, fixture.budget);
  assert.equal(trimmed.report.tokensBefore, pack.tokens);
  assert.ok(
    trimmed.pack.tokens <= fixture.budget,
    `${trimmed.pack.tokens} tokens must fit the ${fixture.budget} budget`,
  );
  assert.equal(trimmed.pack.tokens, trimmed.report.tokensAfter);
  assert.equal(trimmed.report.fits, true);
  assert.equal(trimmed.report.overBy, 0);
  assert.equal(trimmed.report.freed, trimmed.report.tokensBefore - trimmed.report.tokensAfter);

  // What was dropped is reported: lowest priority first, with the tokens each one freed.
  assert.deepEqual(
    trimmed.report.dropped.map((entry) => entry.id),
    ["scratch", "tool/ls"],
  );
  assert.deepEqual(
    trimmed.report.dropped.map((entry) => entry.reason),
    ["dropped", "dropped"],
  );
  assert.deepEqual(
    trimmed.report.dropped.map((entry) => entry.priority),
    [0, 1],
  );
  assert.equal(trimmed.report.dropped[0]?.tokens, fixture.expected.itemTokens.scratch);
  assert.equal(trimmed.report.dropped[1]?.tokens, fixture.expected.itemTokens["tool/ls"]);
  assert.equal(
    trimmed.report.freed,
    (trimmed.report.dropped[0]?.tokens ?? 0) + (trimmed.report.dropped[1]?.tokens ?? 0),
  );

  // The trimmed pack is a new pack: its survivors in their original order, a new total, a new
  // hash and the budget it was trimmed to.
  assert.deepEqual(
    trimmed.pack.items.map((item) => item.id),
    ["task", "src/order/settle.setu", "summary/order.settle", "diag/E4102"],
  );
  assert.notEqual(trimmed.pack.hash, pack.hash);
  assert.equal(trimmed.pack.hash, packHash(trimmed.pack.model, trimmed.pack.items));
  assert.equal(trimmed.pack.budget, fixture.budget);
  assert.equal(trimmed.pack.model, pack.model);
  assert.equal(trimmed.pack.name, pack.name);
  // The survivor hashes are the original hashes: a kept item is not re-hashed into something else.
  for (const item of trimmed.pack.items) {
    assert.equal(item.hash, pack.items.find((before) => before.id === item.id)?.hash);
  }

  // Pinned items are kept: the task note is pinned at priority 10 and survives every trim, even
  // a budget that only the pinned items could not fit.
  const task = pack.items[0];
  assert.ok(task !== undefined);
  assert.equal(task.pinned, true);
  assert.ok(trimmed.pack.items.some((item) => item.id === "task" && item.pinned));
  assert.ok(!trimmed.report.dropped.some((entry) => entry.id === "task"));

  const starved = trimContextPack(pack, { budget: 1 });
  assert.deepEqual(
    starved.pack.items.map((item) => item.id),
    ["task"],
    "a budget of one token leaves only the pinned item",
  );
  assert.ok(!starved.report.dropped.some((entry) => entry.id === "task"));
  assert.equal(starved.report.fits, false);
  assert.equal(starved.report.overBy, task.tokens - 1);
  assert.equal(starved.report.tokensAfter, task.tokens);

  // A pinned item is kept even when its priority is the lowest in the pack.
  const pinnedLow = notePack([
    { id: "pinned-note", text: "keep me", priority: -5, pinned: true },
    { id: "high-note", text: "high priority text that is long enough to matter", priority: 9 },
  ]);
  const kept = trimContextPack(pinnedLow, { budget: 2 });
  assert.deepEqual(
    kept.pack.items.map((item) => item.id),
    ["pinned-note"],
    "a pinned item is never dropped, whatever its priority",
  );
  assert.deepEqual(
    kept.report.dropped.map((entry) => entry.id),
    ["high-note"],
  );
});

// ---------------------------------------------------------------------------------------------
// 2. The item kinds and the token estimate
// ---------------------------------------------------------------------------------------------

test("context pack: the item kinds and the token estimate", () => {
  assert.deepEqual(
    [...CONTEXT_ITEM_KINDS],
    ["source", "summary", "diagnostic", "tool-result", "note"],
  );
  assert.equal(DEFAULT_ITEM_PRIORITY, 0);
  assert.equal(DEFAULT_MIN_TRIMMED_TOKENS, 16);

  // The estimate is the compiler's one estimator, reused — not a second counter.
  for (const text of ["", "a", "abcd", "abcde", "hello world", "नमस्ते", "🜂🜃"]) {
    assert.equal(estimateContextItemTokens(text), estimateTokens(text));
  }
  assert.equal(estimateContextItemTokens(""), 0);
  assert.equal(estimateContextItemTokens("abcd"), 1);
  assert.equal(estimateContextItemTokens("abcde"), 2);
  // Counted by code point: a non-BMP character is one, not two UTF-16 units.
  assert.equal(estimateContextItemTokens("🜂"), 1);
  assert.equal(estimateContextItemTokens("🜂🜂🜂🜂"), 1);
  assert.equal(estimateContextItemTokens("🜂🜂🜂🜂🜂"), 2);

  // An item carries the estimate of its own text and the defaults when the caller is silent.
  const item = createContextItem({ id: "n1", kind: "note", text: "abcd" });
  assert.equal(item.tokens, 1);
  assert.equal(item.priority, DEFAULT_ITEM_PRIORITY);
  assert.equal(item.pinned, false);
  assert.equal(item.label, undefined);
  assert.ok(Object.isFrozen(item));
});

// ---------------------------------------------------------------------------------------------
// 3. Item content hashes
// ---------------------------------------------------------------------------------------------

test("context pack: the item content hash covers the content and nothing else", () => {
  const hash = itemContentHash("module a\n");
  assert.match(hash, HASH_FORM);
  assert.equal(hash.startsWith(CONTEXT_HASH_PREFIX), true);
  assert.equal(itemContentHash("module a\n"), hash, "stable for the same text");

  // Content only: the same text under another id or kind hashes the same.
  const one = createContextItem({ id: "a", kind: "source", text: "module a\n" });
  const two = createContextItem({ id: "b", kind: "note", text: "module a\n", priority: 7 });
  assert.equal(one.hash, two.hash);
  assert.equal(one.hash, hash);

  // One byte changes it, and so does whitespace.
  assert.notEqual(itemContentHash("module a\n "), hash);
  assert.notEqual(itemContentHash("module a"), hash);
  assert.notEqual(itemContentHash("module A\n"), hash);
  assert.notEqual(itemContentHash("module b\n"), hash);
  assert.notEqual(itemContentHash(""), itemContentHash(" "));
});

// ---------------------------------------------------------------------------------------------
// 4. Pack construction
// ---------------------------------------------------------------------------------------------

test("context pack: order, the model id and a malformed pack", () => {
  const a: ContextItemInput = { id: "a", kind: "note", text: "alpha" };
  const b: ContextItemInput = { id: "b", kind: "note", text: "beta!" };
  const forward = createContextPack({ items: [a, b] });
  const reversed = createContextPack({ items: [b, a] });
  assert.notEqual(forward.hash, reversed.hash, "the order is part of the pack hash");
  assert.deepEqual(
    forward.items.map((item) => item.id),
    ["a", "b"],
    "the pack keeps the caller's order",
  );

  // No model id, and the same pack with one, are different packs.
  const bare = createContextPack({ items: [a] });
  const withModel = createContextPack({ model: "setu-1", items: [a] });
  assert.notEqual(bare.hash, withModel.hash);
  assert.equal(bare.model, undefined);
  assert.equal(bare.budget, undefined);
  assert.ok(Object.isFrozen(bare));
  assert.ok(Object.isFrozen(bare.items));

  // The canonical text the hash covers names the format, the version, the model and each item.
  const canonical = canonicalPackText(withModel.model, withModel.items);
  assert.equal(canonical.split("\n")[0], `format=${CONTEXT_PACK_FORMAT_NAME}`);
  assert.equal(canonical.split("\n")[1], `schema=${CONTEXT_PACK_SCHEMA_VERSION}`);
  assert.equal(canonical.split("\n")[2], 'model="setu-1"');
  assert.equal(canonical.split("\n")[3], "items=1");
  assert.ok(canonical.includes('"id":"a"'));
  assert.equal(packHash(withModel.model, withModel.items), withModel.hash);

  // A repeated id, a malformed item and a malformed budget are refused with a reason.
  assertPackError(() => createContextPack({ items: [a, { ...a, text: "other" }] }), "duplicate-id");
  assertPackError(() => createContextPack({ items: [{ id: "", kind: "note", text: "x" }] }), "empty-id");
  assertPackError(
    () => createContextPack({ items: [{ id: "x", kind: "prompt" as ContextItemKind, text: "x" }] }),
    "unknown-kind",
  );
  assertPackError(
    () => createContextPack({ items: [{ id: "x", kind: "note", text: 7 as unknown as string }] }),
    "bad-text",
  );
  assertPackError(
    () => createContextPack({ items: [{ id: "x", kind: "note", text: "x", priority: Number.NaN }] }),
    "bad-priority",
  );
  assertPackError(
    () =>
      createContextPack({
        items: [{ id: "x", kind: "note", text: "x", priority: Number.POSITIVE_INFINITY }],
      }),
    "bad-priority",
  );
  assertPackError(
    () =>
      createContextPack({
        items: [{ id: "x", kind: "note", text: "x", pinned: "yes" as unknown as boolean }],
      }),
    "bad-priority",
  );
  assertPackError(
    () =>
      createContextPack({
        items: [{ id: "x", kind: "note", text: "x", label: 3 as unknown as string }],
      }),
    "bad-label",
  );
  assertPackError(() => createContextPack({ items: [a], budget: -1 }), "bad-budget");
  assertPackError(() => createContextPack({ items: [a], budget: 1.5 }), "bad-budget");
  assertPackError(() => createContextPack({ items: [a], budget: Number.NaN }), "bad-budget");
  assertPackError(() => createContextPack({ items: [a], model: "" }), "bad-model");

  // An empty pack is well formed: no items, no tokens, and its own hash.
  const empty = createContextPack({ items: [] });
  assert.equal(empty.tokens, 0);
  assert.match(empty.hash, HASH_FORM);
  assert.equal(empty.hash, createContextPack({ items: [] }).hash);
});

// ---------------------------------------------------------------------------------------------
// 5. The trim rules
// ---------------------------------------------------------------------------------------------

test("context pack: a pack that already fits is left alone", () => {
  const pack = notePack([{ id: "a", text: "alpha" }, { id: "b", text: "beta" }]);
  const result = trimContextPack(pack, { budget: pack.tokens });
  assert.equal(result.report.tokensBefore, pack.tokens);
  assert.equal(result.report.tokensAfter, pack.tokens);
  assert.equal(result.report.fits, true);
  assert.equal(result.report.overBy, 0);
  assert.equal(result.report.freed, 0);
  assert.deepEqual(result.report.dropped, []);
  assert.equal(result.pack.hash, pack.hash, "an untouched pack keeps its hash");
  assert.deepEqual(result.pack.items, pack.items);

  const roomy = trimContextPack(pack, { budget: 10_000 });
  assert.equal(roomy.pack.hash, pack.hash);
  assert.deepEqual(roomy.report.dropped, []);
});

test("context pack: the lowest priority goes first and a tie goes to the later item", () => {
  const pack = notePack([
    { id: "low", text: "low priority item", priority: 1 },
    { id: "high", text: "high priority item", priority: 9 },
    { id: "mid", text: "middle priority item", priority: 5 },
  ]);
  const trimmed = trimContextPack(pack, { budget: pack.tokens - 1 });
  assert.deepEqual(
    trimmed.report.dropped.map((entry) => entry.id),
    ["low"],
    "one token over budget drops the lowest-priority item whole",
  );
  assert.equal(trimmed.report.fits, true);
  assert.deepEqual(
    trimmed.pack.items.map((item) => item.id),
    ["high", "mid"],
    "the survivors keep their original order",
  );

  // A tie is broken by position: the later item is given up first.
  const tied = notePack([
    { id: "first", text: "aaaa", priority: 0 },
    { id: "second", text: "bbbb", priority: 0 },
    { id: "third", text: "cccc", priority: 0 },
  ]);
  assert.equal(tied.tokens, 3);
  const one = trimContextPack(tied, { budget: 2 });
  assert.deepEqual(one.report.dropped.map((entry) => entry.id), ["third"]);
  const two = trimContextPack(tied, { budget: 1 });
  assert.deepEqual(two.report.dropped.map((entry) => entry.id), ["third", "second"]);
  assert.deepEqual(two.pack.items.map((item) => item.id), ["first"]);
  assert.deepEqual(
    two.report.dropped.map((entry) => entry.index),
    [2, 1],
    "each dropped item reports its position in the original pack",
  );
});

test("context pack: a priority override per item id", () => {
  const pack = notePack([
    { id: "a", text: "alpha", priority: 5 },
    { id: "b", text: "beta", priority: 1 },
  ]);
  const trimmed = trimContextPack(pack, { budget: 1, priorities: { a: -1 } });
  assert.deepEqual(trimmed.report.dropped.map((entry) => entry.id), ["a"]);
  assert.equal(trimmed.report.dropped[0]?.priority, -1, "the report gives the priority used");
  assert.deepEqual(trimmed.pack.items.map((item) => item.id), ["b"]);
  // An id that is not in the pack is ignored, so the items keep their own priorities.
  const ignored = trimContextPack(pack, { budget: 2, priorities: { zzz: 100 } });
  assert.deepEqual(ignored.report.dropped.map((entry) => entry.id), ["b"]);
  assert.deepEqual(ignored.pack.items.map((item) => item.id), ["a"]);
  assertPackError(() => trimContextPack(pack, { budget: 1, priorities: { a: Number.NaN } }), "bad-priority");
});

test("context pack: the pinned floor", () => {
  const pack = notePack([
    { id: "pinned", text: "aaaaaaaa", priority: 0, pinned: true },
    { id: "free", text: "bbbbbbbb", priority: 100 },
  ]);
  assert.equal(pack.tokens, 4);
  const trimmed = trimContextPack(pack, { budget: 1 });
  assert.deepEqual(trimmed.pack.items.map((item) => item.id), ["pinned"]);
  assert.deepEqual(trimmed.report.dropped.map((entry) => entry.id), ["free"]);
  assert.equal(trimmed.report.fits, false);
  assert.equal(trimmed.report.overBy, 1);
  assert.equal(trimmed.report.tokensAfter, 2);
  assert.equal(trimmed.report.freed, 2);

  // Every item pinned and over budget: nothing is given up and the report says by how much.
  const allPinned = notePack([
    { id: "p1", text: "aaaa", pinned: true },
    { id: "p2", text: "bbbb", pinned: true },
  ]);
  const stuck = trimContextPack(allPinned, { budget: 1 });
  assert.deepEqual(stuck.report.dropped, []);
  assert.equal(stuck.pack.hash, allPinned.hash);
  assert.equal(stuck.report.fits, false);
  assert.equal(stuck.report.overBy, 1);
});

test("context pack: trim-then-drop cuts an item to the tokens it may keep", () => {
  // One 50-token note and a pinned 1-token note: 17 tokens over a budget of 34.
  const pack = notePack([
    { id: "pinned", text: "task", pinned: true, priority: 10 },
    { id: "long", text: "x".repeat(200), priority: 0 },
  ]);
  assert.equal(pack.tokens, 1 + 50);

  const policy: TrimPolicy = "trim-then-drop";
  const cut = trimContextPack(pack, { budget: 34, policy });
  assert.equal(cut.report.tokensAfter, 34);
  assert.equal(cut.report.fits, true);
  assert.equal(cut.report.freed, 17);
  assert.deepEqual(
    cut.report.dropped.map((entry) => ({ id: entry.id, reason: entry.reason, tokens: entry.tokens })),
    [{ id: "long", reason: "truncated", tokens: 17 }],
  );
  const kept = cut.pack.items.find((item) => item.id === "long");
  assert.ok(kept !== undefined, "the truncated item stays in the pack");
  assert.equal(kept.tokens, 33);
  assert.equal(kept.text.length, 132, "33 tokens is 132 code points");
  assert.equal(kept.hash, itemContentHash(kept.text), "the cut item is hashed again");
  assert.notEqual(kept.hash, pack.items[1]?.hash);
  assert.equal(kept.priority, 0);
  assert.equal(kept.pinned, false);

  // The default policy drops it whole instead: 50 tokens freed, 4 left.
  const dropped = trimContextPack(pack, { budget: 34 });
  assert.deepEqual(
    dropped.report.dropped.map((entry) => ({ id: entry.id, reason: entry.reason, tokens: entry.tokens })),
    [{ id: "long", reason: "dropped", tokens: 50 }],
  );
  assert.deepEqual(dropped.pack.items.map((item) => item.id), ["pinned"]);
  assert.equal(dropped.report.tokensAfter, 1);

  // A remainder below minTrimmedTokens is dropped rather than kept as a stub.
  const stub = trimContextPack(pack, { budget: 34, policy, minTrimmedTokens: 40 });
  assert.deepEqual(stub.report.dropped.map((entry) => entry.reason), ["dropped"]);
  assert.deepEqual(stub.pack.items.map((item) => item.id), ["pinned"]);

  // With a smaller excess the remainder is large enough to keep.
  const gentle = trimContextPack(pack, { budget: 40, policy });
  assert.equal(gentle.report.tokensAfter, 40);
  assert.deepEqual(gentle.report.dropped.map((entry) => entry.reason), ["truncated"]);
  assert.equal(gentle.pack.items.find((item) => item.id === "long")?.tokens, 39);
});

test("context pack: the trim options are validated", () => {
  const pack = notePack([{ id: "a", text: "alpha" }]);
  assertPackError(() => trimContextPack(pack), "no-budget");
  assertPackError(() => trimContextPack(pack, { budget: -1 }), "bad-budget");
  assertPackError(() => trimContextPack(pack, { budget: 2.5 }), "bad-budget");
  assertPackError(
    () => trimContextPack(pack, { budget: 1, policy: "squeeze" as TrimPolicy }),
    "bad-policy",
  );
  assertPackError(() => trimContextPack(pack, { budget: 1, minTrimmedTokens: -1 }), "bad-min-trimmed");

  // The pack's own budget is the default the trim takes.
  const budgeted = notePack([{ id: "a", text: "alpha" }], { budget: 0 });
  assert.equal(budgeted.budget, 0);
  const trimmed = trimContextPack(budgeted);
  assert.equal(trimmed.report.budget, 0);
  assert.deepEqual(trimmed.pack.items, []);
  assert.equal(trimmed.pack.budget, 0);
  assert.equal(trimmed.report.fits, true);
  // An option budget wins over the pack's.
  const overridden = trimContextPack(budgeted, { budget: 5 });
  assert.equal(overridden.report.budget, 5);
  assert.deepEqual(overridden.pack.items.map((item) => item.id), ["a"]);
});

// ---------------------------------------------------------------------------------------------
// 6. The report
// ---------------------------------------------------------------------------------------------

test("context pack: the trim report and its rendered lines", () => {
  const trimmed = trimContextPack(fixturePack());
  assert.equal(trimmed.report.budget, fixture.expected.trim.budget);
  assert.equal(trimmed.report.tokensBefore, fixture.expected.trim.tokensBefore);
  assert.equal(trimmed.report.tokensAfter, fixture.expected.trim.tokensAfter);
  assert.equal(trimmed.report.fits, fixture.expected.trim.fits);
  assert.equal(trimmed.report.overBy, fixture.expected.trim.overBy);
  assert.equal(trimmed.report.freed, fixture.expected.trim.freed);
  assert.deepEqual(trimmed.report.dropped, fixture.expected.trim.dropped);
  assert.deepEqual(
    trimmed.pack.items.map((item) => item.id),
    fixture.expected.trim.keptIds,
  );
  assert.equal(trimmed.pack.hash, fixture.expected.trim.hash);

  const lines = renderTrimReport(trimmed.report).split("\n");
  assert.equal(
    lines[0],
    `context pack: ${trimmed.report.tokensBefore} -> ${trimmed.report.tokensAfter} tokens, ` +
      `budget ${trimmed.report.budget}, fits`,
  );
  assert.equal(lines[1], "gave up 2 items, 74 tokens freed");
  assert.equal(lines[2], "  - note scratch (priority 0): dropped, 50 tokens");
  assert.equal(lines[3], "  - tool-result tool/ls (priority 1): dropped, 24 tokens");
  assert.equal(lines.length, 4);

  // Nothing given up, and the over-budget pinned case.
  const pack = notePack([{ id: "a", text: "alpha", pinned: true }]);
  const quiet = renderTrimReport(trimContextPack(pack, { budget: 5 }).report);
  assert.equal(quiet.split("\n")[1], "gave up nothing");
  assert.equal(quiet.split("\n").length, 2);
  const over = renderTrimReport(trimContextPack(pack, { budget: 0 }).report);
  assert.equal(over.split("\n")[0], "context pack: 2 -> 2 tokens, budget 0, over by 2");
  assert.equal(over.split("\n")[1], "gave up nothing");

  // Deterministic: the same report renders to the same lines.
  assert.equal(renderTrimReport(trimmed.report), renderTrimReport(trimmed.report));
});

// ---------------------------------------------------------------------------------------------
// 7. Determinism and purity
// ---------------------------------------------------------------------------------------------

test("context pack: determinism, purity and a deep-frozen pack", () => {
  const first = fixturePack();
  const second = fixturePack();
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second), "the same inputs serialise the same");

  // The trim does not mutate the pack it is given, and its result is frozen.
  const before = JSON.stringify(first);
  const trimmed = trimContextPack(first, { budget: 150 });
  assert.equal(JSON.stringify(first), before, "the input pack is untouched");
  assert.ok(Object.isFrozen(trimmed));
  assert.ok(Object.isFrozen(trimmed.report));
  assert.ok(Object.isFrozen(trimmed.report.dropped));
  assert.ok(Object.isFrozen(trimmed.pack));

  // A deep-frozen pack trims without a throw, and to the same answer.
  const frozen = deepFreeze(fixturePack());
  const fromFrozen = trimContextPack(frozen, { budget: 150 });
  assert.equal(fromFrozen.pack.hash, trimmed.pack.hash);
  assert.deepEqual(fromFrozen.report, trimmed.report);
  assert.equal(JSON.stringify(frozen), JSON.stringify(first));

  // Two trims of the same pack give deep-equal reports; the trimmed pack is itself trimmable and
  // a second trim to the same budget changes nothing.
  assert.deepEqual(trimContextPack(first, { budget: 150 }).report, trimmed.report);
  const again = trimContextPack(trimmed.pack, { budget: 150 });
  assert.equal(again.pack.hash, trimmed.pack.hash);
  assert.deepEqual(again.report.dropped, []);
  assert.equal(again.report.freed, 0);
});

/** Freeze a value and everything it holds, so any write would throw in strict mode. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// 8. The fixture
// ---------------------------------------------------------------------------------------------

test("context pack: the fixture reproduces hash for hash", () => {
  assert.equal(fixture.schemaVersion, CONTEXT_PACK_SCHEMA_VERSION);
  const pack = fixturePack();
  assert.equal(pack.tokens, fixture.expected.tokens);
  assert.equal(pack.hash, fixture.expected.hash);
  assert.equal(pack.items.length, fixture.items.length);
  for (const item of pack.items) {
    assert.equal(item.hash, fixture.expected.itemHashes[item.id]);
    assert.equal(item.tokens, fixture.expected.itemTokens[item.id]);
  }
  const trimmed = trimContextPack(pack);
  assert.equal(trimmed.report.tokensBefore, fixture.expected.trim.tokensBefore);
  assert.equal(trimmed.report.tokensAfter, fixture.expected.trim.tokensAfter);
  assert.equal(trimmed.report.fits, fixture.expected.trim.fits);
  assert.equal(trimmed.report.overBy, fixture.expected.trim.overBy);
  assert.equal(trimmed.report.freed, fixture.expected.trim.freed);
  assert.deepEqual(
    trimmed.report.dropped.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      priority: entry.priority,
      tokens: entry.tokens,
      reason: entry.reason,
      index: entry.index,
    })),
    fixture.expected.trim.dropped,
  );
  assert.equal(trimmed.pack.hash, fixture.expected.trim.hash);

  // The fixture's own item list rebuilds into a pack of the recorded hash, whatever the order of
  // the keys in the JSON file.
  const rebuilt = createContextPack({
    name: fixture.name,
    model: fixture.model,
    budget: fixture.budget,
    items: [...fixture.items].reverse().reverse(),
  });
  assert.equal(rebuilt.hash, fixture.expected.hash);
});

// ---------------------------------------------------------------------------------------------
// 9. truncateToTokens on its own
// ---------------------------------------------------------------------------------------------

test("context pack: truncateToTokens cuts by code point", () => {
  assert.equal(truncateToTokens("abcdefgh", 1), "abcd");
  assert.equal(truncateToTokens("abcdefgh", 2), "abcdefgh");
  assert.equal(truncateToTokens("abcdefgh", 100), "abcdefgh");
  assert.equal(truncateToTokens("abcdefgh", 0), "");
  assert.equal(truncateToTokens("abcdefgh", -3), "");
  assert.equal(truncateToTokens("", 4), "");
  assert.equal(truncateToTokens("🜂🜂🜂🜂🜂", 1), "🜂🜂🜂🜂", "a surrogate pair is never split");
  assert.equal(estimateTokens(truncateToTokens("🜂🜂🜂🜂🜂", 1)), 1);
  // A prefix never estimates above the limit and the whole text is returned when it fits.
  for (let n = 0; n <= 10; n += 1) {
    const text = "the quick brown fox jumps over the lazy dog";
    const cut = truncateToTokens(text, n);
    assert.ok(estimateTokens(cut) <= n, `${n} tokens: ${cut.length} code points`);
    assert.ok(text.startsWith(cut));
  }
});
