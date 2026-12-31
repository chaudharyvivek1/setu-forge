/** WP-146 acceptance test — the context budget: allocator and the four buckets
 * (`process/contextpack/budget.ts`).
 *
 * WP-146 asks for the context budget allocator with the four buckets the plan names. LONG-023
 * (`docs/setu-plan/11-long-tasks/context-budget.md`) is the page: "The plan allocates it in four
 * buckets: the task statement and constraints (fixed, 5%), the ledger and assumption log (10%),
 * the files the next step touches (up to 60%), and the last two gate results (10%), with 15% left
 * for the model's own reasoning." AGT-0106 (`05-agents/context-budget-agent.md`) "Owns the
 * four-bucket context allocator."
 *
 * So the four buckets are `task`, `ledger`, `files` and `gates`, with the fixed shares 5/10/60/10
 * and a 15% reserve withheld for the model's own reasoning. The allocator takes a total token
 * budget and a request per bucket with a priority, grants each bucket its share, lets the unspent
 * share spill over to the buckets that asked for more (highest priority first), and reports what
 * was granted, what was denied and why. `trimPackToBudget` then applies the allocation to a
 * WP-076 pack: each bucket's slice is trimmed to that bucket's grant with `trimContextPack`, so
 * one bucket can never spend another's tokens.
 *
 * Sections:
 *   1. "context budget: allocator and the four buckets" — the acceptance test itself: the
 *      allocation respects the total budget, a bucket over its share spills or is denied, and the
 *      report is deterministic;
 *   2. the four buckets and the plan's default shares;
 *   3. spillover and denial: on and off, by priority, and the tie-break;
 *   4. the reserve: withheld, never lent, and never exceeded by the grants;
 *   5. rounding, the slack, and a bucket that asks for less than its share;
 *   6. the allocator's options are validated;
 *   7. the rendered report;
 *   8. the per-bucket trim: a bucket is held to its grant, the pinned floor, the bucket map;
 *   9. determinism, purity and a deep-frozen pack;
 *  10. the fixture: tests/fixtures/contextpack-budget/budget.json reproduces allocation for
 *      allocation and hash for hash.
 *
 * The fixture lives in tests/fixtures/contextpack-budget/: `budget.json` — two allocations of a
 * 4000-token window (spillover on and off) with their expected allocation and rendered lines, and
 * one 300-token window with a pack of eight items that the per-bucket trim cuts (one item
 * dropped, two truncated) with the expected report, kept ids and pack hash.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BUCKET_DENIAL_REASONS,
  CONTEXT_BUCKETS,
  ContextBudgetError,
  DEFAULT_BUCKET,
  DEFAULT_BUCKET_PRIORITY,
  DEFAULT_BUCKET_SHARES,
  DEFAULT_REASONING_RESERVE_PERCENT,
  allocateContextBudget,
  renderBudgetReport,
  renderBudgetTrimReport,
  trimPackToBudget,
  type BucketRequest,
  type ContextBudgetAllocation,
  type ContextBudgetOptions,
} from "../../process/contextpack/budget.js";
import {
  ContextPackError,
  createContextItem,
  createContextPack,
  type ContextPack,
} from "../../process/contextpack/pack.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = join(HERE, "..", "..", "..", "tests", "fixtures", "contextpack-budget", "budget.json");

/** One bucket request, with the priority left out when the test does not give one. */
function req(bucket: (typeof CONTEXT_BUCKETS)[number], request: number, priority?: number): BucketRequest {
  return priority === undefined ? { bucket, request } : { bucket, request, priority };
}

/** The buckets of an allocation as `[bucket, granted, denied, reason]`, for compact assertions. */
function summary(allocation: ContextBudgetAllocation) {
  return allocation.buckets.map((b) => [b.bucket, b.granted, b.denied, b.reason]);
}

/** Every token of the allocation accounted for, and the total never overspent. */
function assertWithinTotal(allocation: ContextBudgetAllocation): void {
  assert.ok(allocation.granted <= allocation.allocatable, "granted exceeds the allocatable budget");
  assert.equal(allocation.granted + allocation.reserve <= allocation.total, true);
  assert.equal(allocation.reserve + allocation.allocatable, allocation.total);
  assert.equal(allocation.granted + allocation.unused, allocation.allocatable);
  assert.equal(allocation.requested - allocation.granted, allocation.denied);
  for (const bucket of allocation.buckets) {
    assert.ok(bucket.granted <= bucket.request, `bucket ${bucket.bucket} granted more than it asked for`);
    assert.equal(bucket.request - bucket.granted, bucket.denied);
    assert.equal(bucket.reason === null, bucket.denied === 0);
    if (bucket.reason !== null) assert.ok(BUCKET_DENIAL_REASONS.includes(bucket.reason));
  }
}

/** Deep-freeze a value so a mutation attempt throws in strict mode. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("context budget: allocator and the four buckets", () => {
  // The plan's four buckets and their default shares, with the 15% reserve for the model.
  assert.deepEqual([...CONTEXT_BUCKETS], ["task", "ledger", "files", "gates"]);
  assert.deepEqual({ ...DEFAULT_BUCKET_SHARES }, { task: 5, ledger: 10, files: 60, gates: 10 });
  assert.equal(DEFAULT_REASONING_RESERVE_PERCENT, 15);
  const shareSum = CONTEXT_BUCKETS.reduce((sum, bucket) => sum + DEFAULT_BUCKET_SHARES[bucket], 0);
  assert.equal(shareSum + DEFAULT_REASONING_RESERVE_PERCENT, 100);

  // A 4000-token window, every bucket asking for more than its share: the allocation respects
  // the total budget and the reserve, and reports what was denied and why.
  const options: ContextBudgetOptions = {
    total: 4000,
    requests: [req("task", 120, 3), req("ledger", 400, 2), req("files", 2600, 1), req("gates", 340, 4)],
  };
  const allocation = allocateContextBudget(options);
  assertWithinTotal(allocation);
  assert.equal(allocation.reserve, 600); // 15% of 4000, withheld for the model's reasoning
  assert.equal(allocation.allocatable, 3400);
  assert.equal(allocation.granted, 3400);
  assert.equal(allocation.total, 4000);
  assert.equal(allocation.granted + allocation.reserve, 4000);

  // `files` asked for 2600 against a 60% share of 2040; it took the whole spillover pool and
  // was still denied the last 60 tokens, with a reason.
  assert.deepEqual(summary(allocation), [
    ["task", 120, 0, null],
    ["ledger", 400, 0, null],
    ["files", 2540, 60, "budget-exhausted"],
    ["gates", 340, 0, null],
  ]);
  assert.equal(allocation.denied, 60);
  assert.equal(allocation.spilloverUsed, 560);
  assert.equal(allocation.unused, 0);

  // With spillover off the same requests are held to the fixed shares: over-share, denied.
  const fixed = allocateContextBudget({ ...options, allowSpillover: false });
  assertWithinTotal(fixed);
  assert.deepEqual(summary(fixed), [
    ["task", 120, 0, null],
    ["ledger", 340, 60, "over-share"],
    ["files", 2040, 560, "over-share"],
    ["gates", 340, 0, null],
  ]);
  assert.equal(fixed.granted, 2840);
  assert.equal(fixed.unused, 560);
  assert.equal(fixed.spilloverUsed, 0);

  // The report is deterministic: the same options give an equal allocation, the same rendered
  // lines, and the order of the requests does not matter.
  const again = allocateContextBudget(options);
  assert.deepEqual(again, allocation);
  assert.equal(renderBudgetReport(again), renderBudgetReport(allocation));
  const shuffled = allocateContextBudget({ ...options, requests: [...options.requests].reverse() });
  assert.deepEqual(shuffled, allocation);
  assert.equal(renderBudgetReport(shuffled), renderBudgetReport(allocation));
});

// ---------------------------------------------------------------------------------------------
// 2. The four buckets and the plan's shares
// ---------------------------------------------------------------------------------------------

test("context budget: the four buckets, their order and the default shares", () => {
  assert.deepEqual([...CONTEXT_BUCKETS], ["task", "ledger", "files", "gates"]);
  assert.equal(DEFAULT_BUCKET, "files");
  assert.equal(DEFAULT_BUCKET_PRIORITY, 0);
  assert.deepEqual([...BUCKET_DENIAL_REASONS], ["over-share", "budget-exhausted"]);

  // A bucket with no request is reported as a request for 0 tokens, in canonical order.
  const allocation = allocateContextBudget({ total: 1000, requests: [req("gates", 50)] });
  assert.deepEqual(allocation.buckets.map((b) => b.bucket), ["task", "ledger", "files", "gates"]);
  assert.deepEqual(summary(allocation), [
    ["task", 0, 0, null],
    ["ledger", 0, 0, null],
    ["files", 0, 0, null],
    ["gates", 50, 0, null],
  ]);
  assert.deepEqual(allocation.buckets.map((b) => b.priority), [0, 0, 0, 0]);
  assert.equal(allocation.granted, 50);
  assert.equal(allocation.unused, 850 - 50);
  assertWithinTotal(allocation);

  // The shares are the plan's percentages of the allocatable budget: 5/10/60/10 of 850.
  assert.deepEqual(allocation.buckets.map((b) => b.share), [42, 85, 510, 85]);
});

// ---------------------------------------------------------------------------------------------
// 3. Spillover, priority and the tie-break
// ---------------------------------------------------------------------------------------------

test("context budget: a bucket over its share spills, or is denied", () => {
  // total 1000 -> reserve 150, allocatable 850; shares 42 / 85 / 510 / 85 (sum 722), slack 128.
  const base: ContextBudgetOptions = {
    total: 1000,
    requests: [req("task", 200), req("ledger", 200), req("files", 800), req("gates", 200)],
  };
  const on = allocateContextBudget(base);
  assertWithinTotal(on);
  assert.deepEqual(on.buckets.map((b) => b.share), [42, 85, 510, 85]);
  // The pool is the unspent shares plus the slack: 850 - 722 = 128. Equal priorities, so the
  // canonical order is the tie-break and `task` takes the whole pool.
  assert.deepEqual(summary(on), [
    ["task", 170, 30, "budget-exhausted"],
    ["ledger", 85, 115, "budget-exhausted"],
    ["files", 510, 290, "budget-exhausted"],
    ["gates", 85, 115, "budget-exhausted"],
  ]);
  assert.deepEqual(on.buckets.map((b) => b.spillover), [128, 0, 0, 0]);
  assert.equal(on.spilloverUsed, 128);
  assert.equal(on.granted, 850);

  // Spillover off: every bucket keeps exactly its share and the excess is an over-share denial.
  const off = allocateContextBudget({ ...base, allowSpillover: false });
  assertWithinTotal(off);
  assert.deepEqual(summary(off), [
    ["task", 42, 158, "over-share"],
    ["ledger", 85, 115, "over-share"],
    ["files", 510, 290, "over-share"],
    ["gates", 85, 115, "over-share"],
  ]);
  assert.equal(off.unused, 128);
  assert.equal(off.spilloverUsed, 0);
  assert.equal(off.denied, 1400 - 722);
});

test("context budget: spillover follows priority, a tie goes to the canonical bucket order", () => {
  // total 1000 -> reserve 150, allocatable 850, shares 42 / 85 / 510 / 85, slack 128.
  const high = allocateContextBudget({
    total: 1000,
    requests: [req("task", 200, 1), req("ledger", 200, 9), req("files", 800, 5), req("gates", 200, 2)],
  });
  // Pool 128: ledger (9) wants 115 and takes it, then files (5) takes the 13 left; task and
  // gates get nothing.
  assert.deepEqual(summary(high), [
    ["task", 42, 158, "budget-exhausted"],
    ["ledger", 200, 0, null],
    ["files", 523, 277, "budget-exhausted"],
    ["gates", 85, 115, "budget-exhausted"],
  ]);
  assert.deepEqual(high.buckets.map((b) => b.spillover), [0, 115, 13, 0]);
  assert.equal(high.spilloverUsed, 128);
  assert.equal(high.granted, 850);
  assertWithinTotal(high);

  // A partial spillover: the pool runs out in the middle of a bucket's request.
  const partial = allocateContextBudget({
    total: 1000,
    requests: [req("task", 200, 3), req("ledger", 100, 1), req("files", 800, 1), req("gates", 10, 1)],
  });
  // Pool: 850 - (42 + 85 + 510 + 10) = 203. task (3) takes 158 -> 45 left; ledger (1) and files
  // (1) tie, ledger comes first and takes 15 -> 30 left; files takes 30.
  assert.deepEqual(summary(partial), [
    ["task", 200, 0, null],
    ["ledger", 100, 0, null],
    ["files", 540, 260, "budget-exhausted"],
    ["gates", 10, 0, null],
  ]);
  assert.equal(partial.spilloverUsed, 203);
  assert.equal(partial.granted, 850);
  assertWithinTotal(partial);

  // A bucket with no unmet demand never takes from the pool, whatever its priority.
  const noNeed = allocateContextBudget({
    total: 1000,
    requests: [req("task", 1, 99), req("files", 800, 1)],
  });
  // Pool: 850 - (1 + 0 + 510 + 0) = 339; files wants 290 and is served in full, so 49 stay
  // unused and no bucket is denied.
  assert.deepEqual(summary(noNeed), [
    ["task", 1, 0, null],
    ["ledger", 0, 0, null],
    ["files", 800, 0, null],
    ["gates", 0, 0, null],
  ]);
  assert.equal(noNeed.unused, 49);
  assert.equal(noNeed.spilloverUsed, 290);
  assert.equal(noNeed.denied, 0);
  assertWithinTotal(noNeed);
});

// ---------------------------------------------------------------------------------------------
// 4. The reserve
// ---------------------------------------------------------------------------------------------

test("context budget: the reserve is withheld and never lent", () => {
  // Even when the buckets ask for the whole window, the 15% reserve stays with the model.
  const allocation = allocateContextBudget({
    total: 1000,
    requests: [req("task", 1000, 1), req("ledger", 1000, 1), req("files", 1000, 1), req("gates", 1000, 1)],
  });
  assert.equal(allocation.reserve, 150);
  assert.equal(allocation.allocatable, 850);
  assert.equal(allocation.granted, 850);
  assert.equal(allocation.granted + allocation.reserve, 1000);
  assert.equal(allocation.denied, 4000 - 850);
  assertWithinTotal(allocation);

  // A reserve of 0 hands the whole window to the buckets.
  const none = allocateContextBudget({ total: 1000, reservePercent: 0, requests: [req("files", 1000)] });
  assert.equal(none.reserve, 0);
  assert.equal(none.allocatable, 1000);
  assert.equal(none.buckets[2]?.share, 600);
  assert.equal(none.granted, 1000);
  assertWithinTotal(none);

  // A reserve of 100% leaves the buckets nothing: the pool is empty, the denial says so.
  const all = allocateContextBudget({
    total: 1000,
    reservePercent: 100,
    shares: { task: 0, ledger: 0, files: 0, gates: 0 },
    requests: [req("files", 50)],
  });
  assert.equal(all.reserve, 1000);
  assert.equal(all.allocatable, 0);
  assert.deepEqual(summary(all), [
    ["task", 0, 0, null],
    ["ledger", 0, 0, null],
    ["files", 0, 50, "budget-exhausted"],
    ["gates", 0, 0, null],
  ]);
  assertWithinTotal(all);

  // The reserve is floored: 15% of 999 is 149.85, so 149, and the allocatable keeps the change.
  const odd = allocateContextBudget({ total: 999, requests: [] });
  assert.equal(odd.reserve, 149);
  assert.equal(odd.allocatable, 850);
  assert.equal(odd.reserve + odd.allocatable, 999);
  assertWithinTotal(odd);

  // A fractional reserve is allowed and still floored.
  const fractional = allocateContextBudget({ total: 101, reservePercent: 12.5, requests: [] });
  assert.equal(fractional.reserve, 12);
  assert.equal(fractional.allocatable, 89);
  assert.equal(fractional.reservePercent, 12.5);
});

// ---------------------------------------------------------------------------------------------
// 5. Rounding, the slack and a bucket that asks for less than its share
// ---------------------------------------------------------------------------------------------

test("context budget: rounding, the slack and a bucket that asks for less", () => {
  // total 1000 -> reserve 150, allocatable 850, shares 42 / 85 / 510 / 85 (sum 722).
  // The buckets ask for less than their shares: they get only what they asked for, and the
  // unspent share is reported as unused when nobody has unmet demand.
  const small = allocateContextBudget({
    total: 1000,
    requests: [req("task", 10), req("ledger", 20), req("files", 40), req("gates", 0)],
  });
  assert.deepEqual(summary(small), [
    ["task", 10, 0, null],
    ["ledger", 20, 0, null],
    ["files", 40, 0, null],
    ["gates", 0, 0, null],
  ]);
  assert.equal(small.granted, 70);
  assert.equal(small.unused, 850 - 70);
  assert.equal(small.spilloverUsed, 0);
  assertWithinTotal(small);

  // The slack from the floors is part of the pool: 3 buckets at 33.3% of 10 tokens round down.
  const slack = allocateContextBudget({
    total: 10,
    reservePercent: 0,
    shares: { task: 33, ledger: 33, files: 33, gates: 0 },
    requests: [req("task", 10), req("ledger", 10), req("files", 10), req("gates", 10)],
  });
  assert.deepEqual(slack.buckets.map((b) => b.share), [3, 3, 3, 0]);
  // Phase 1 grants 9 of 10; the 1 token of slack is spillover, and the canonical order gives it
  // to `task`.
  assert.deepEqual(summary(slack), [
    ["task", 4, 6, "budget-exhausted"],
    ["ledger", 3, 7, "budget-exhausted"],
    ["files", 3, 7, "budget-exhausted"],
    ["gates", 0, 10, "budget-exhausted"],
  ]);
  assert.equal(slack.granted, 10);
  assert.equal(slack.unused, 0);
  assertWithinTotal(slack);

  // A zero total: nothing to give, every request is denied against an empty pool.
  const zero = allocateContextBudget({ total: 0, requests: [req("files", 100, 5)] });
  assert.equal(zero.reserve, 0);
  assert.equal(zero.allocatable, 0);
  assert.deepEqual(summary(zero), [
    ["task", 0, 0, null],
    ["ledger", 0, 0, null],
    ["files", 0, 100, "budget-exhausted"],
    ["gates", 0, 0, null],
  ]);
  assertWithinTotal(zero);

  // Shares may be overridden per bucket, and the override may name only some of the buckets.
  const custom = allocateContextBudget({
    total: 1000,
    shares: { files: 30, gates: 20 },
    requests: [req("task", 100), req("ledger", 100), req("files", 400), req("gates", 400)],
  });
  assert.deepEqual(custom.buckets.map((b) => b.share), [42, 85, 255, 170]);
  assertWithinTotal(custom);
});

// ---------------------------------------------------------------------------------------------
// 6. Validation
// ---------------------------------------------------------------------------------------------

test("context budget: the allocator's options are validated", () => {
  const rejects = (options: unknown, reason: string) => {
    assert.throws(
      () => allocateContextBudget(options as ContextBudgetOptions),
      (error: unknown) => {
        assert.ok(error instanceof ContextBudgetError, `expected a ContextBudgetError, got ${String(error)}`);
        assert.equal(error.name, "ContextBudgetError");
        assert.equal(error.reason, reason);
        return true;
      },
    );
  };

  rejects({ total: -1, requests: [] }, "bad-total");
  rejects({ total: 1.5, requests: [] }, "bad-total");
  rejects({ total: Number.NaN, requests: [] }, "bad-total");
  rejects({ total: Number.POSITIVE_INFINITY, requests: [] }, "bad-total");
  rejects({ total: "100", requests: [] }, "bad-total");

  rejects({ total: 100, reservePercent: -1, requests: [] }, "bad-reserve");
  rejects({ total: 100, reservePercent: 101, requests: [] }, "bad-reserve");
  rejects({ total: 100, reservePercent: Number.NaN, requests: [] }, "bad-reserve");

  rejects({ total: 100, shares: { files: 101 }, requests: [] }, "bad-share");
  rejects({ total: 100, shares: { files: -1 }, requests: [] }, "bad-share");
  rejects({ total: 100, shares: { task: 90, ledger: 20, files: 0, gates: 0 }, requests: [] }, "shares-exceed-total");
  rejects({ total: 100, reservePercent: 20, shares: { task: 90 }, requests: [] }, "shares-exceed-total");

  rejects({ total: 100, requests: [{ bucket: "memory", request: 10 }] }, "unknown-bucket");
  rejects(
    { total: 100, requests: [req("files", 10), req("files", 20)] },
    "duplicate-bucket",
  );
  rejects({ total: 100, requests: [{ bucket: "files", request: -1 }] }, "bad-request");
  rejects({ total: 100, requests: [{ bucket: "files", request: 2.5 }] }, "bad-request");
  rejects({ total: 100, requests: [{ bucket: "files", request: 10, priority: Number.NaN }] }, "bad-priority");
  rejects({ total: 100, requests: [{ bucket: "files", request: 10, priority: "high" }] }, "bad-priority");
  rejects({ total: 100, requests: [], allowSpillover: "yes" }, "bad-spillover");

  // A well-formed call with no requests at all is fine: nothing asked for, nothing granted.
  const empty = allocateContextBudget({ total: 100, requests: [] });
  assert.equal(empty.granted, 0);
  assert.equal(empty.requested, 0);
  assert.equal(empty.unused, 85);
  assertWithinTotal(empty);
});

// ---------------------------------------------------------------------------------------------
// 7. The rendered report
// ---------------------------------------------------------------------------------------------

test("context budget: the report renders the same lines every time", () => {
  const allocation = allocateContextBudget({
    total: 4000,
    requests: [req("task", 120, 3), req("ledger", 400, 2), req("files", 2600, 1), req("gates", 340, 4)],
  });
  const rendered = renderBudgetReport(allocation);
  assert.equal(rendered, renderBudgetReport(allocation));
  assert.deepEqual(rendered.split("\n"), [
    "context budget: 4000 tokens, reserve 600 (15%), allocatable 3400",
    "requested 3460, granted 3400, denied 60, spillover 560, unused 0",
    "  task: requested 120, share 170, granted 120, denied 0, spillover 0",
    "  ledger: requested 400, share 340, granted 400, denied 0, spillover 60",
    "  files: requested 2600, share 2040, granted 2540, denied 60 (budget-exhausted), spillover 500",
    "  gates: requested 340, share 340, granted 340, denied 0, spillover 0",
  ]);
  // A denial carries its reason in the line; a grant with nothing denied carries none.
  assert.match(rendered, /files: .*denied 60 \(budget-exhausted\)/);
  assert.doesNotMatch(rendered, /task: .*denied 0 \(/);

  const off = allocateContextBudget({
    total: 4000,
    allowSpillover: false,
    requests: [req("task", 120, 3), req("ledger", 400, 2), req("files", 2600, 1), req("gates", 340, 4)],
  });
  assert.match(renderBudgetReport(off), /files: .*denied 560 \(over-share\)/);
  assert.equal(renderBudgetReport(off).split("\n").length, 6);
});

// ---------------------------------------------------------------------------------------------
// 8. The per-bucket trim
// ---------------------------------------------------------------------------------------------

/** A pack of six items over the four buckets, about 300 tokens. */
function makePack(): ContextPack {
  return createContextPack({
    name: "budget-turn-1",
    model: "setu-1",
    items: [
      createContextItem({
        id: "task",
        kind: "note",
        label: "task",
        priority: 10,
        pinned: true,
        text: "Fix the failing test in src/order/settle.setu: settle() returns the wrong total.",
      }),
      createContextItem({
        id: "ledger/latest",
        kind: "note",
        priority: 6,
        text: "step 4 of 6: edited src/order/settle.setu; the build gate passed, the test gate failed.",
      }),
      createContextItem({
        id: "ledger/assumption-1",
        kind: "note",
        priority: 4,
        text: "assumption: the discount is a percentage of the invoice subtotal, never of the running total, and it is an integer percent.",
      }),
      createContextItem({
        id: "src/order/settle.setu",
        kind: "source",
        label: "src/order/settle.setu",
        priority: 5,
        text: "module order.settle\n\npub fn settle(invoice: Invoice, discount: Discount) -> Money {\n  var total: Money = invoice.subtotal\n  return total\n}\n",
      }),
      createContextItem({
        id: "src/order/invoice.setu",
        kind: "source",
        label: "src/order/invoice.setu",
        priority: 2,
        text: "module order.invoice\n\npub struct Invoice { subtotal: Money, lines: List<Line>, currency: String }\n\npub fn subtotal(invoice: Invoice) -> Money { invoice.subtotal }\n",
      }),
      createContextItem({
        id: "gate/build",
        kind: "tool-result",
        priority: 1,
        text: "gate build: pass, 1.9s\ngate test: fail, 1 failing (order.settle.discount)\n",
      }),
    ],
  });
}

const PACK_BUCKET_OF: Readonly<Record<string, "task" | "ledger" | "files" | "gates">> = {
  task: "task",
  "ledger/latest": "ledger",
  "ledger/assumption-1": "ledger",
  "src/order/settle.setu": "files",
  "src/order/invoice.setu": "files",
  "gate/build": "gates",
};

test("context budget: the per-bucket trim holds each bucket to its grant", () => {
  const pack = makePack();
  // Grants: task 25, ledger 60, files 55, gates 25 — chosen so only the files bucket is over
  // (its two sources hold 76 tokens against a grant of 55).
  const allocation = allocateContextBudget({
    total: 200,
    reservePercent: 0,
    allowSpillover: false,
    shares: { task: 12.5, ledger: 30, files: 27.5, gates: 12.5 },
    requests: [req("task", 100), req("ledger", 100), req("files", 100), req("gates", 100)],
  });
  assert.deepEqual(allocation.buckets.map((b) => b.granted), [25, 60, 55, 25]);
  assert.deepEqual(allocation.buckets.map((b) => b.reason), [
    "over-share",
    "over-share",
    "over-share",
    "over-share",
  ]);

  const result = trimPackToBudget(pack, allocation, { bucketOf: PACK_BUCKET_OF });
  const report = result.report;

  // Every bucket fits its grant; the whole pack fits the allocation's total.
  for (const bucket of report.buckets) {
    assert.ok(bucket.tokensAfter <= bucket.granted, `bucket ${bucket.bucket} is over its grant`);
    assert.equal(bucket.fits, true);
    assert.equal(bucket.overBy, 0);
    assert.equal(bucket.freed, bucket.tokensBefore - bucket.tokensAfter);
  }
  assert.equal(report.fits, true);
  assert.equal(report.overBy, 0);
  assert.equal(report.tokensAfter, result.pack.tokens);
  assert.ok(report.tokensAfter <= allocation.total);
  assert.equal(report.freed, report.tokensBefore - report.tokensAfter);
  assert.equal(report.tokensBefore, pack.tokens);

  // The trimmed pack keeps the pack's identity and order, and its budget is the allocation total.
  assert.equal(result.pack.name, "budget-turn-1");
  assert.equal(result.pack.model, "setu-1");
  assert.equal(result.pack.budget, 200);
  const keptIds = result.pack.items.map((item) => item.id);
  const originalIds = pack.items.map((item) => item.id);
  assert.deepEqual(keptIds, originalIds.filter((id) => keptIds.includes(id)));
  assert.notEqual(result.pack.hash, pack.hash);

  // Only the files bucket gave anything up — the other three fit their grants untouched.
  const files = report.buckets[2];
  assert.equal(files?.bucket, "files");
  assert.ok((files?.dropped.length ?? 0) > 0);
  assert.deepEqual(
    report.buckets.filter((b) => b.bucket !== "files").map((b) => b.dropped.length),
    [0, 0, 0],
  );
  for (const entry of files?.dropped ?? []) {
    assert.equal(entry.kind, "source");
    assert.ok(entry.tokens > 0);
    assert.ok(entry.reason === "dropped" || entry.reason === "truncated");
  }
  // The lowest-priority item of the bucket goes first.
  assert.equal(files?.dropped[0]?.id, "src/order/invoice.setu");

  // The report's dropped list is the buckets in canonical order, flattened.
  assert.deepEqual(
    report.dropped.map((entry) => entry.id),
    report.buckets.flatMap((bucket) => bucket.dropped.map((entry) => entry.id)),
  );

  // The input pack is untouched, and a second run gives the same pack, hash and report.
  assert.equal(pack.tokens, report.tokensBefore);
  assert.equal(pack.items.length, 6);
  const again = trimPackToBudget(pack, allocation, { bucketOf: PACK_BUCKET_OF });
  assert.deepEqual(again, result);
  assert.equal(again.pack.hash, result.pack.hash);
});

test("context budget: the pinned floor inside a bucket and the bucket map", () => {
  const pack = makePack();
  // A tight allocation: the task bucket's grant is far below its pinned note.
  const tight = allocateContextBudget({
    total: 10,
    reservePercent: 0,
    allowSpillover: false,
    shares: { task: 10, ledger: 10, files: 10, gates: 10 },
    requests: [req("task", 100), req("ledger", 100), req("files", 100), req("gates", 100)],
  });
  assert.deepEqual(tight.buckets.map((b) => b.granted), [1, 1,1,1]);
  const result = trimPackToBudget(pack, tight, { bucketOf: PACK_BUCKET_OF });
  // The pinned task note cannot be dropped: its bucket does not fit and says by how much.
  const task = result.report.buckets[0];
  assert.equal(task?.bucket, "task");
  assert.equal(task?.fits, false);
  assert.equal(task?.tokensAfter, task?.tokensBefore);
  assert.equal(task?.overBy, (task?.tokensAfter ?? 0) - 1);
  assert.equal(task?.dropped.length, 0);
  // Every unpinned item was given up, so each of those buckets is empty and fits.
  for (const bucket of result.report.buckets.slice(1)) {
    assert.equal(bucket.tokensAfter, 0);
    assert.equal(bucket.fits, true);
  }
  assert.deepEqual(result.pack.items.map((item) => item.id), ["task"]);
  // The whole pack is over the total for the same reason, and the report says by how much.
  assert.equal(result.report.fits, false);
  assert.equal(result.report.overBy, result.pack.tokens - 10);

  // An item the map does not name goes to the default bucket, "files" (or the caller's).
  const unnamed = trimPackToBudget(pack, tight, { bucketOf: {} });
  assert.equal(unnamed.report.buckets[2]?.tokensBefore, pack.tokens);
  assert.equal(unnamed.report.buckets[2]?.bucket, "files");
  assert.equal(unnamed.report.buckets[0]?.tokensBefore, 0);
  const toLedger = trimPackToBudget(pack, tight, { bucketOf: {}, defaultBucket: "ledger" });
  assert.equal(toLedger.report.buckets[1]?.tokensBefore, pack.tokens);
  // Ids in the map that are not in the pack are ignored.
  const extra = trimPackToBudget(pack, tight, {
    bucketOf: { ...PACK_BUCKET_OF, "not/in/pack": "gates" },
  });
  assert.deepEqual(extra.report.buckets.map((b) => b.tokensBefore), result.report.buckets.map((b) => b.tokensBefore));

  // The policy is handed to the WP-076 trim: against the same 55-token files grant, "drop"
  // loses the whole 41-token source while "trim-then-drop" cuts it to the 20 tokens it may keep.
  const shared = allocateContextBudget({
    total: 200,
    reservePercent: 0,
    allowSpillover: false,
    shares: { task: 12.5, ledger: 30, files: 27.5, gates: 12.5 },
    requests: [req("task", 100), req("ledger", 100), req("files", 100), req("gates", 100)],
  });
  const dropOnly = trimPackToBudget(pack, shared, { bucketOf: PACK_BUCKET_OF, policy: "drop" });
  const trimThenDrop = trimPackToBudget(pack, shared, {
    bucketOf: PACK_BUCKET_OF,
    policy: "trim-then-drop",
  });
  assert.equal(dropOnly.report.buckets[2]?.tokensAfter, 35);
  assert.equal(dropOnly.report.buckets[2]?.dropped[0]?.reason, "dropped");
  assert.equal(trimThenDrop.report.buckets[2]?.tokensAfter, 55);
  assert.equal(trimThenDrop.report.buckets[2]?.dropped[0]?.reason, "truncated");
  assert.ok(trimThenDrop.report.tokensAfter > dropOnly.report.tokensAfter);
  for (const bucket of trimThenDrop.report.buckets) {
    assert.ok(bucket.tokensAfter <= bucket.granted);
  }
  // A priority override per item id changes which item of a bucket goes first.
  const overridden = trimPackToBudget(pack, shared, {
    bucketOf: PACK_BUCKET_OF,
    priorities: { "src/order/settle.setu": 0, "src/order/invoice.setu": 9 },
  });
  assert.equal(overridden.report.buckets[2]?.dropped[0]?.id, "src/order/settle.setu");
  assert.equal(overridden.report.buckets[2]?.dropped[0]?.priority, 0);

  // Bad bucket maps and a malformed allocation are refused.
  assert.throws(
    () => trimPackToBudget(pack, tight, { bucketOf: { task: "memory" as "files" } }),
    (error: unknown) => error instanceof ContextBudgetError && error.reason === "unknown-bucket",
  );
  assert.throws(
    () => trimPackToBudget(pack, tight, { bucketOf: {}, defaultBucket: "memory" as "files" }),
    (error: unknown) => error instanceof ContextBudgetError && error.reason === "unknown-bucket",
  );
  const missing: ContextBudgetAllocation = { ...tight, buckets: tight.buckets.slice(0, 3) };
  assert.throws(
    () => trimPackToBudget(pack, missing, { bucketOf: PACK_BUCKET_OF }),
    (error: unknown) => error instanceof ContextBudgetError && error.reason === "bad-allocation",
  );

  // A pack the WP-076 trim itself refuses still raises the pack's own error.
  assert.throws(
    () => createContextPack({ items: [createContextItem({ id: "a", kind: "note", text: "x" }), createContextItem({ id: "a", kind: "note", text: "y" })] }),
    (error: unknown) => error instanceof ContextPackError && error.reason === "duplicate-id",
  );
});

test("context budget: the budget-trim report renders the same lines every time", () => {
  const pack = makePack();
  // Grants: task 25, ledger 60, files 55, gates 25 — only the files bucket is over.
  const allocation = allocateContextBudget({
    total: 200,
    reservePercent: 0,
    allowSpillover: false,
    shares: { task: 12.5, ledger: 30, files: 27.5, gates: 12.5 },
    requests: [req("task", 100), req("ledger", 100), req("files", 100), req("gates", 100)],
  });
  const result = trimPackToBudget(pack, allocation, {
    bucketOf: PACK_BUCKET_OF,
    policy: "trim-then-drop",
  });
  const rendered = renderBudgetTrimReport(result.report);
  assert.equal(rendered, renderBudgetTrimReport(result.report));
  assert.deepEqual(rendered.split("\n"), [
    "context budget trim: 168 -> 147 tokens, budget 200, fits",
    "  task: 20 -> 20 tokens, granted 25, fits, gave up nothing",
    "  ledger: 53 -> 53 tokens, granted 60, fits, gave up nothing",
    "  files: 76 -> 55 tokens, granted 55, fits, 1 item given up",
    "    - source src/order/invoice.setu (priority 2): truncated, 21 tokens",
    "  gates: 19 -> 19 tokens, granted 25, fits, gave up nothing",
  ]);
  // One headline per bucket, in canonical order.
  const lines = rendered.split("\n");
  assert.match(lines[0] ?? "", /^context budget trim: \d+ -> \d+ tokens, budget 200, fits$/);
  const headlines = lines.filter((line) => /^ {2}[a-z]/.test(line));
  assert.deepEqual(
    headlines.map((line) => line.trim().split(":")[0]),
    ["task", "ledger", "files", "gates"],
  );
  // A bucket that gave up nothing says so; a truncated item says how many tokens it freed.
  assert.match(rendered, /^ {2}task: 20 -> 20 tokens, granted 25, fits, gave up nothing$/m);
  assert.match(
    rendered,
    /^ {4}- source src\/order\/invoice\.setu \(priority 2\): truncated, 21 tokens$/m,
  );
  // A pack that does not fit says by how much, in the headline and in the bucket's line.
  const tight = allocateContextBudget({
    total: 10,
    reservePercent: 0,
    allowSpillover: false,
    shares: { task: 10, ledger: 10, files: 10, gates: 10 },
    requests: [req("task", 100), req("ledger", 100), req("files", 100), req("gates", 100)],
  });
  const over = renderBudgetTrimReport(trimPackToBudget(pack, tight, { bucketOf: PACK_BUCKET_OF }).report);
  assert.match(over, /^context budget trim: 168 -> 20 tokens, budget 10, over by 10$/m);
  assert.match(over, /^ {2}task: 20 -> 20 tokens, granted 1, over by 19, gave up nothing$/m);
});

// ---------------------------------------------------------------------------------------------
// 9. Determinism, purity and a deep-frozen pack
// ---------------------------------------------------------------------------------------------

test("context budget: determinism, purity and a deep-frozen pack", () => {
  const options: ContextBudgetOptions = deepFreeze({
    total: 2000,
    requests: [req("task", 400, 2), req("ledger", 500, 1), req("files", 1500, 3), req("gates", 300, 0)],
  });
  const first = allocateContextBudget(options);
  const second = allocateContextBudget(options);
  assert.deepEqual(first, second);
  assert.equal(renderBudgetReport(first), renderBudgetReport(second));
  // The allocation is frozen: a mutation throws rather than changing a shared report.
  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.buckets));
  assert.ok(Object.isFrozen(first.buckets[0]));
  assert.throws(() => {
    (first as { granted: number }).granted = 0;
  }, TypeError);

  const pack = deepFreeze(makePack());
  const result = trimPackToBudget(pack, first, deepFreeze({ bucketOf: PACK_BUCKET_OF }));
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.pack));
  assert.ok(Object.isFrozen(result.report));
  assert.ok(Object.isFrozen(result.report.buckets));
  assert.equal(pack.tokens, result.report.tokensBefore);
  assert.equal(result.pack.tokens, result.report.tokensAfter);

  // Nothing in the module depends on the order of a request list, of the bucket map's keys or
  // of repeated calls: the same inputs give the same bytes.
  const reordered = allocateContextBudget({
    ...options,
    requests: [options.requests[2] as BucketRequest, options.requests[0] as BucketRequest, options.requests[3] as BucketRequest, options.requests[1] as BucketRequest],
  });
  assert.deepEqual(reordered, first);
  assert.equal(renderBudgetReport(reordered), renderBudgetReport(first));
});

// ---------------------------------------------------------------------------------------------
// 10. The fixture
// ---------------------------------------------------------------------------------------------

interface BudgetFixture {
  readonly schemaVersion: number;
  readonly allocation: {
    readonly options: ContextBudgetOptions;
    readonly expected: ContextBudgetAllocation & { readonly rendered: readonly string[] };
  };
  readonly allocationNoSpillover: {
    readonly options: ContextBudgetOptions;
    readonly expected: ContextBudgetAllocation & { readonly rendered: readonly string[] };
  };
  readonly trim: {
    readonly pack: { readonly name: string; readonly model: string; readonly items: readonly Parameters<typeof createContextItem>[0][] };
    readonly bucketOf: Readonly<Record<string, (typeof CONTEXT_BUCKETS)[number]>>;
    readonly allocationOptions: ContextBudgetOptions;
    readonly policy: "trim-then-drop";
    readonly expected: {
      readonly tokensBefore: number;
      readonly tokensAfter: number;
      readonly freed: number;
      readonly fits: boolean;
      readonly overBy: number;
      readonly hash: string;
      readonly keptIds: readonly string[];
      readonly buckets: readonly unknown[];
      readonly rendered: readonly string[];
    };
  };
}

test("context budget: the fixture reproduces allocation for allocation and hash for hash", () => {
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as BudgetFixture;
  assert.equal(fixture.schemaVersion, 1);

  for (const key of ["allocation", "allocationNoSpillover"] as const) {
    const { options, expected } = fixture[key];
    const allocation = allocateContextBudget(options);
    const { rendered, ...rest } = expected;
    assert.deepEqual({ ...allocation }, rest, `${key}: the allocation does not match the fixture`);
    assert.deepEqual(renderBudgetReport(allocation).split("\n"), [...rendered]);
    assertWithinTotal(allocation);
  }

  // The two fixture allocations differ only in whether spillover is allowed.
  assert.equal(fixture.allocation.options.allowSpillover, true);
  assert.equal(fixture.allocationNoSpillover.options.allowSpillover, false);
  assert.equal(fixture.allocation.expected.reserve, 600);
  assert.equal(fixture.allocation.expected.granted, 3400);
  assert.equal(fixture.allocationNoSpillover.expected.granted, 2840);

  // The trim case: eight items, one dropped, two truncated, each bucket held to its grant.
  const { pack: packSpec, bucketOf, allocationOptions, policy, expected } = fixture.trim;
  const pack = createContextPack({
    name: packSpec.name,
    model: packSpec.model,
    items: packSpec.items,
  });
  const allocation = allocateContextBudget(allocationOptions);
  assert.deepEqual(allocation.buckets.map((b) => b.granted), [45, 60, 120, 21]);
  assert.deepEqual(allocation.buckets.map((b) => b.reason), [
    "over-share",
    "over-share",
    "over-share",
    "over-share",
  ]);

  const result = trimPackToBudget(pack, allocation, { bucketOf, policy });
  assert.equal(result.report.tokensBefore, expected.tokensBefore);
  assert.equal(result.report.tokensBefore, 309);
  assert.equal(result.report.tokensAfter, expected.tokensAfter);
  assert.equal(result.report.tokensAfter, 242);
  assert.equal(result.report.freed, expected.freed);
  assert.equal(result.report.fits, expected.fits);
  assert.equal(result.report.overBy, expected.overBy);
  assert.equal(result.pack.hash, expected.hash);
  assert.match(result.pack.hash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(result.pack.items.map((item) => item.id), [...expected.keptIds]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.report.buckets)), JSON.parse(JSON.stringify(expected.buckets)));
  assert.deepEqual(renderBudgetTrimReport(result.report).split("\n"), [...expected.rendered]);

  // A second run of the fixture reproduces byte for byte.
  const again = trimPackToBudget(pack, allocation, { bucketOf, policy });
  assert.equal(again.pack.hash, result.pack.hash);
  assert.equal(renderBudgetTrimReport(again.report), renderBudgetTrimReport(result.report));
});
