/** Setu compiler — the context budget: allocator and the four buckets (WP-146).
 *
 * Plan: LONG-023 / `11-long-tasks/context-budget.md` — "The context window is a budget like any
 * other. The plan allocates it in four buckets: the task statement and constraints (fixed, 5%),
 * the ledger and assumption log (10%), the files the next step touches (up to 60%), and the last
 * two gate results (10%), with 15% left for the model's own reasoning." and "The rule that
 * follows: the agent reads the files the next step touches, not the files the task has touched.
 * Summaries fill the rest." AGT-0106 / `05-agents/context-budget-agent.md` — "Owns the
 * four-bucket context allocator." Work package: WP-146 (Context budget: allocator and the four
 * buckets). Builds on WP-076 (`process/contextpack/pack.ts`): the pack, its items, hashes and the
 * trim are that package's; this module spends the budget the pack is trimmed to.
 *
 * ## The four buckets
 *
 * The context window is split by the plan into four named buckets and a reserve:
 *
 *   - `task`   — the task statement and constraints   — fixed share,  5% by default;
 *   - `ledger` — the ledger and the assumption log    — fixed share, 10% by default;
 *   - `files`  — the files the next step touches      — up to 60% by default;
 *   - `gates`  — the last two gate results            — fixed share, 10% by default;
 *   - the reserve — 15% withheld for the model's own reasoning, never handed to a bucket.
 *
 * The defaults are `DEFAULT_BUCKET_SHARES` and `DEFAULT_REASONING_RESERVE_PERCENT`; they sum to
 * 100 (5 + 10 + 60 + 10 + 15). A caller may pass other shares (`options.shares`) and another
 * reserve (`options.reservePercent`); shares and reserve together may not exceed 100 — the
 * allocator refuses that with `shares-exceed-total` rather than silently overspending the
 * window.
 *
 * ## The allocation
 *
 * `allocateContextBudget(options)` takes the total token budget and one request per bucket —
 * the tokens the bucket would like to hold and a priority — and returns the allocation. It runs
 * in two phases, both of them integer arithmetic, so the answer is exact and reproducible:
 *
 *   1. **The fixed share.** `reserve = floor(total * reservePercent / 100)` and
 *      `allocatable = total - reserve`. Each bucket's share in tokens is
 *      `floor(allocatable * share / 100)`; the bucket is granted `min(request, share)`. A bucket
 *      that asked for less than its share keeps only what it asked for and its unspent share
 *      joins the pool.
 *   2. **Spillover.** What is left — the unspent shares plus the rounding slack — is the pool:
 *      `pool = allocatable - sum(granted)`. Buckets with unmet demand (`request > granted`) are
 *      served from the pool in descending priority order; a tie is broken by the canonical
 *      bucket order (`CONTEXT_BUCKETS`: task, ledger, files, gates), so the order of the request
 *      list never changes the answer. A bucket takes what is left of the pool and the rest of
 *      its request is denied.
 *
 * `options.allowSpillover = false` turns phase 2 off: a bucket over its share is denied the
 * excess even when the pool has tokens in it. That is the "fixed share" reading of the plan, and
 * it is the mode to use when the caller wants the plan's percentages held literally.
 *
 * What is reported, per bucket, is the request, the priority, the share, the grant, the tokens
 * denied and why (`denied` > 0 carries a reason), and how much of the grant was spillover. A
 * denial is one of two things:
 *
 *   - `over-share`        — the bucket asked for more than its share and spillover is off;
 *   - `budget-exhausted`  — spillover is on, but the pool was empty by the time the bucket's
 *                            turn came (or ran out before the request was met).
 *
 * The report also carries the totals: `requested`, `granted`, `denied`, `spilloverUsed` and
 * `unused` (tokens of the allocatable budget that nobody asked for). `granted` never exceeds
 * `allocatable`, so `granted + reserve <= total` always holds — the invariant the acceptance
 * test checks first. The reserve is never lent to a bucket: the model's own reasoning keeps its
 * 15%.
 *
 * A request list may name a bucket once at most; a bucket with no request is treated as a
 * request for 0 tokens and is still reported, in canonical order. The report always lists the
 * four buckets in canonical order, whatever order the requests came in.
 *
 * ## Combining the allocation with the WP-076 trim
 *
 * `trimPackToBudget(pack, allocation, options)` is the bridge to `process/contextpack/pack.ts`: it
 * sorts the pack's items into the four buckets (`options.bucketOf` maps an item id to a bucket;
 * an unnamed item goes to `options.defaultBucket`, `"files"` by default — the plan's "the files
 * the next step touches" is the bucket a pack is mostly made of), trims each bucket's items to
 * that bucket's **grant** with `trimContextPack`, and reassembles the survivors into one pack in
 * the pack's original order.
 *
 * The consequences of trimming per bucket rather than once against the total are the point of
 * the four buckets: a bucket cannot spend another bucket's tokens, so an over-full `files` bucket
 * is trimmed down to its 60% while the `task` statement survives untouched; the lowest-priority
 * item of the offending bucket goes first, a pinned item never goes, and a bucket whose pinned
 * items alone exceed its grant reports `fits: false` with `overBy` — the same rules and the same
 * report shape as WP-076, applied once per bucket.
 *
 * The returned pack is a new pack over the surviving items (its `budget` is the allocation's
 * total and its hash is recomputed); the input pack is never mutated. Each `DroppedItem` carries
 * the `index` it had **within its bucket's sub-pack**, and the report's `dropped` list is the
 * buckets in canonical order, each bucket's items in the order that bucket gave them up.
 *
 * Errors: a malformed option — a total that is not a non-negative integer, a share or reserve
 * outside 0..100, shares and reserve summing past 100, an unknown or repeated bucket, a request
 * that is not a non-negative integer, a priority that is not a finite number, a bucket map naming
 * an unknown bucket — raises `ContextBudgetError` with a reason. Nothing here reads the
 * environment, touches the filesystem, reads a clock or holds global state: the same inputs
 * always give the same allocation, the same trimmed pack and the same rendered lines.
 */

import {
  createContextPack,
  trimContextPack,
  type ContextItem,
  type ContextPack,
  type DroppedItem,
  type TrimPolicy,
} from "./pack.js";

/** The four buckets the plan allocates the context window into, in canonical order. The order is
 *  the tie-break for equal spillover priorities and the order every report lists them in. */
export const CONTEXT_BUCKETS = ["task", "ledger", "files", "gates"] as const;

/** One of the four buckets. */
export type ContextBucketName = (typeof CONTEXT_BUCKETS)[number];

/** The fixed share of the allocatable budget each bucket gets by default, in percent: the task
 *  statement and constraints 5%, the ledger and assumption log 10%, the files the next step
 *  touches up to 60%, the last two gate results 10% (LONG-023). */
export const DEFAULT_BUCKET_SHARES: Readonly<Record<ContextBucketName, number>> = Object.freeze({
  task: 5,
  ledger: 10,
  files: 60,
  gates: 10,
});

/** The percent of the total budget withheld for the model's own reasoning (LONG-023: 15%). It is
 *  never granted to a bucket. */
export const DEFAULT_REASONING_RESERVE_PERCENT = 15;

/** The priority a request has when the caller does not give one. */
export const DEFAULT_BUCKET_PRIORITY = 0;

/** The bucket an item is sorted into when `options.bucketOf` does not name it: the files the
 *  next step touches (LONG-023). */
export const DEFAULT_BUCKET: ContextBucketName = "files";

/** Why a bucket was denied the rest of its request. `over-share`: it asked for more than its
 *  share and spillover is off. `budget-exhausted`: spillover is on but the pool ran out before
 *  the request was met. */
export const BUCKET_DENIAL_REASONS = ["over-share", "budget-exhausted"] as const;

/** One reason a bucket was denied tokens. */
export type BucketDenialReason = (typeof BUCKET_DENIAL_REASONS)[number];

/** The reason a `ContextBudgetError` was raised. */
export type ContextBudgetErrorReason =
  | "bad-total"
  | "bad-reserve"
  | "bad-share"
  | "shares-exceed-total"
  | "unknown-bucket"
  | "duplicate-bucket"
  | "bad-request"
  | "bad-priority"
  | "bad-spillover"
  | "bad-bucket-map"
  | "bad-allocation";

/** A malformed budget option, request or bucket map. Bad input rather than a compiler bug. */
export class ContextBudgetError extends Error {
  /** What was wrong with the input. */
  readonly reason: ContextBudgetErrorReason;

  constructor(reason: ContextBudgetErrorReason, message: string) {
    super(message);
    this.name = "ContextBudgetError";
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The allocation
// ---------------------------------------------------------------------------------------------

/** One bucket's request: how many tokens it would like and how important that wish is. */
export interface BucketRequest {
  /** Which bucket is asking. */
  readonly bucket: ContextBucketName;
  /** The tokens the bucket would like to hold: a non-negative integer. */
  readonly request: number;
  /** Higher is served first from the spillover pool. Defaults to `DEFAULT_BUCKET_PRIORITY` (0). */
  readonly priority?: number;
}

/** The options of `allocateContextBudget`. */
export interface ContextBudgetOptions {
  /** The total token budget for the model call: a non-negative integer. */
  readonly total: number;
  /** One request per bucket, in any order; a bucket may appear at most once and a bucket with no
   *  request is treated as a request for 0 tokens. */
  readonly requests: readonly BucketRequest[];
  /** The percent of the total withheld for the model's own reasoning. Defaults to
   *  `DEFAULT_REASONING_RESERVE_PERCENT` (15). */
  readonly reservePercent?: number;
  /** Fixed shares in percent, overriding `DEFAULT_BUCKET_SHARES` per bucket. Shares and reserve
   *  together may not exceed 100. */
  readonly shares?: Partial<Record<ContextBucketName, number>>;
  /** Whether an unspent share spills over to a bucket that asked for more. Defaults to true;
   *  false holds every bucket to its fixed share and denies the excess with `over-share`. */
  readonly allowSpillover?: boolean;
}

/** What one bucket got. */
export interface BucketAllocation {
  readonly bucket: ContextBucketName;
  /** The tokens the bucket asked for. */
  readonly request: number;
  /** The priority the request carried. */
  readonly priority: number;
  /** The bucket's fixed share in tokens: `floor(allocatable * share / 100)`. */
  readonly share: number;
  /** The tokens the bucket was granted: from its share plus any spillover. */
  readonly granted: number;
  /** The tokens it did not get: `request - granted`. */
  readonly denied: number;
  /** Why it was denied, or null when `denied` is 0. */
  readonly reason: BucketDenialReason | null;
  /** How much of the grant came from the spillover pool: `max(0, granted - share)`. */
  readonly spillover: number;
}

/** The allocation: the budget split four ways, with what was denied and why. */
export interface ContextBudgetAllocation {
  /** The total token budget the allocator was given. */
  readonly total: number;
  /** The percent withheld for the model's own reasoning. */
  readonly reservePercent: number;
  /** The tokens withheld: `floor(total * reservePercent / 100)`. Never granted to a bucket. */
  readonly reserve: number;
  /** `total - reserve`: the most the four buckets together may hold. */
  readonly allocatable: number;
  /** The four buckets, in canonical order (`CONTEXT_BUCKETS`). */
  readonly buckets: readonly BucketAllocation[];
  /** The sum of the requests. */
  readonly requested: number;
  /** The sum of the grants: always at most `allocatable`. */
  readonly granted: number;
  /** The sum of the denials: `requested - granted`. */
  readonly denied: number;
  /** The tokens handed out beyond the fixed shares. */
  readonly spilloverUsed: number;
  /** The allocatable tokens nobody asked for: `allocatable - granted`. */
  readonly unused: number;
}

/** Validate a token count: a non-negative integer. */
function checkTokenCount(value: unknown, reason: ContextBudgetErrorReason, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new ContextBudgetError(reason, `context budget: ${what} must be a non-negative integer (a token count)`);
  }
  return value;
}

/** Validate a percentage: a finite number in 0..100. */
function checkPercent(value: unknown, reason: ContextBudgetErrorReason, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new ContextBudgetError(reason, `context budget: ${what} must be a number in 0..100`);
  }
  return value;
}

/** Check that a string is one of the four buckets. */
function checkBucket(value: unknown, where: string): ContextBucketName {
  if (typeof value !== "string" || !(CONTEXT_BUCKETS as readonly string[]).includes(value)) {
    throw new ContextBudgetError(
      "unknown-bucket",
      `${where}: unknown bucket ${JSON.stringify(value)}; expected one of ${CONTEXT_BUCKETS.join(", ")}`,
    );
  }
  return value as ContextBucketName;
}

/** Resolve the four shares: the defaults overlaid with the caller's overrides, each checked. */
function resolveShares(
  overrides: Partial<Record<ContextBucketName, number>> | undefined,
): Record<ContextBucketName, number> {
  const shares: Record<ContextBucketName, number> = { ...DEFAULT_BUCKET_SHARES };
  if (overrides === undefined) return shares;
  for (const key of Object.keys(overrides)) {
    const bucket = checkBucket(key, "context budget: shares");
    const value = overrides[bucket];
    if (value !== undefined) {
      shares[bucket] = checkPercent(value, "bad-share", `share of bucket ${JSON.stringify(bucket)}`);
    }
  }
  return shares;
}

/** Allocate a total token budget across the four buckets (LONG-023, WP-146).
 *
 *  Phase 1 gives each bucket `min(request, floor(allocatable * share / 100))`; phase 2 hands what
 *  is left to the buckets with unmet demand in descending priority order, a tie broken by the
 *  canonical bucket order, unless `allowSpillover` is false. The reserve is withheld and never
 *  lent. The result is frozen and depends on nothing but the options. See the module comment for
 *  the full rule. */
export function allocateContextBudget(options: ContextBudgetOptions): ContextBudgetAllocation {
  const total = checkTokenCount(options.total, "bad-total", "total");
  const reservePercent = checkPercent(
    options.reservePercent ?? DEFAULT_REASONING_RESERVE_PERCENT,
    "bad-reserve",
    "reservePercent",
  );
  const shares = resolveShares(options.shares);
  let shareSum = 0;
  for (const bucket of CONTEXT_BUCKETS) shareSum += shares[bucket];
  if (shareSum + reservePercent > 100) {
    throw new ContextBudgetError(
      "shares-exceed-total",
      `context budget: the bucket shares (${shareSum}%) and the reserve (${reservePercent}%) ` +
        "sum to more than 100%; the window cannot hold them",
    );
  }
  const allowSpillover = options.allowSpillover ?? true;
  if (typeof allowSpillover !== "boolean") {
    throw new ContextBudgetError("bad-spillover", "context budget: allowSpillover must be a boolean");
  }

  // One request per bucket; a bucket named twice is an error, a bucket never named asks for 0.
  const requests = new Map<ContextBucketName, { request: number; priority: number }>();
  for (const raw of options.requests) {
    const bucket = checkBucket(raw.bucket, "context budget: request");
    if (requests.has(bucket)) {
      throw new ContextBudgetError(
        "duplicate-bucket",
        `context budget: bucket ${JSON.stringify(bucket)} was requested twice`,
      );
    }
    const request = checkTokenCount(raw.request, "bad-request", `request of bucket ${JSON.stringify(bucket)}`);
    const priority = raw.priority ?? DEFAULT_BUCKET_PRIORITY;
    if (typeof priority !== "number" || !Number.isFinite(priority)) {
      throw new ContextBudgetError(
        "bad-priority",
        `context budget: priority of bucket ${JSON.stringify(bucket)} must be a finite number`,
      );
    }
    requests.set(bucket, { request, priority });
  }

  const reserve = Math.floor((total * reservePercent) / 100);
  const allocatable = total - reserve;

  const share: Record<ContextBucketName, number> = { task: 0, ledger: 0, files: 0, gates: 0 };
  const granted: Record<ContextBucketName, number> = { task: 0, ledger: 0, files: 0, gates: 0 };
  const request: Record<ContextBucketName, number> = { task: 0, ledger: 0, files: 0, gates: 0 };
  const priority: Record<ContextBucketName, number> = { task: 0, ledger: 0, files: 0, gates: 0 };

  for (const bucket of CONTEXT_BUCKETS) {
    const wanted = requests.get(bucket);
    request[bucket] = wanted === undefined ? 0 : wanted.request;
    priority[bucket] = wanted === undefined ? DEFAULT_BUCKET_PRIORITY : wanted.priority;
    share[bucket] = Math.floor((allocatable * shares[bucket]) / 100);
    // Phase 1: the fixed share, capped by the request.
    granted[bucket] = Math.min(request[bucket], share[bucket]);
  }

  let grantedTotal = 0;
  for (const bucket of CONTEXT_BUCKETS) grantedTotal += granted[bucket];
  let pool = allocatable - grantedTotal;

  // Phase 2: the pool goes to unmet demand, highest priority first, a tie to the earlier bucket.
  if (allowSpillover && pool > 0) {
    const unmet = CONTEXT_BUCKETS.filter((bucket) => request[bucket] > granted[bucket]);
    unmet.sort((a, b) => priority[b] - priority[a] || CONTEXT_BUCKETS.indexOf(a) - CONTEXT_BUCKETS.indexOf(b));
    for (const bucket of unmet) {
      if (pool <= 0) break;
      const take = Math.min(pool, request[bucket] - granted[bucket]);
      granted[bucket] += take;
      pool -= take;
    }
  }

  const buckets: BucketAllocation[] = [];
  let requestedTotal = 0;
  let grantedSum = 0;
  let spilloverUsed = 0;
  for (const bucket of CONTEXT_BUCKETS) {
    const denied = request[bucket] - granted[bucket];
    const spillover = Math.max(0, granted[bucket] - share[bucket]);
    const reason: BucketDenialReason | null =
      denied === 0 ? null : allowSpillover ? "budget-exhausted" : "over-share";
    requestedTotal += request[bucket];
    grantedSum += granted[bucket];
    spilloverUsed += spillover;
    buckets.push(
      Object.freeze({
        bucket,
        request: request[bucket],
        priority: priority[bucket],
        share: share[bucket],
        granted: granted[bucket],
        denied,
        reason,
        spillover,
      }),
    );
  }

  return Object.freeze({
    total,
    reservePercent,
    reserve,
    allocatable,
    buckets: Object.freeze(buckets),
    requested: requestedTotal,
    granted: grantedSum,
    denied: requestedTotal - grantedSum,
    spilloverUsed,
    unused: allocatable - grantedSum,
  });
}

/** The allocation as text: a headline, the totals, then one line per bucket.
 *
 *  ```
 *  context budget: 4000 tokens, reserve 600 (15%), allocatable 3400
 *  requested 3460, granted 3400, denied 60, spillover 560, unused 0
 *    task: requested 120, share 170, granted 120, denied 0, spillover 0
 *    files: requested 2600, share 2040, granted 2540, denied 60 (budget-exhausted), spillover 500
 *  ```
 *
 *  Deterministic: the same allocation always renders to the same lines. */
export function renderBudgetReport(allocation: ContextBudgetAllocation): string {
  const lines: string[] = [];
  lines.push(
    `context budget: ${allocation.total} tokens, reserve ${allocation.reserve} ` +
      `(${allocation.reservePercent}%), allocatable ${allocation.allocatable}`,
  );
  lines.push(
    `requested ${allocation.requested}, granted ${allocation.granted}, denied ${allocation.denied}, ` +
      `spillover ${allocation.spilloverUsed}, unused ${allocation.unused}`,
  );
  for (const entry of allocation.buckets) {
    const denial = entry.reason === null ? "" : ` (${entry.reason})`;
    lines.push(
      `  ${entry.bucket}: requested ${entry.request}, share ${entry.share}, granted ${entry.granted}, ` +
        `denied ${entry.denied}${denial}, spillover ${entry.spillover}`,
    );
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// The allocation applied to a pack (the WP-076 trim, per bucket)
// ---------------------------------------------------------------------------------------------

/** The options of `trimPackToBudget`. */
export interface BucketPackOptions {
  /** Which bucket each item id belongs to. Ids not named here go to `defaultBucket`; ids not in
   *  the pack are ignored. */
  readonly bucketOf: Readonly<Record<string, ContextBucketName>>;
  /** The bucket an unnamed item goes to. Defaults to `DEFAULT_BUCKET` (`"files"`). */
  readonly defaultBucket?: ContextBucketName;
  /** The trim policy handed to `trimContextPack`: `"drop"` (default) or `"trim-then-drop"`. */
  readonly policy?: TrimPolicy;
  /** A priority per item id, handed to `trimContextPack` as its override. */
  readonly priorities?: Readonly<Record<string, number>>;
  /** The smallest remainder `"trim-then-drop"` keeps, handed to `trimContextPack`. */
  readonly minTrimmedTokens?: number;
}

/** What the trim did to one bucket's slice of the pack. */
export interface BucketTrimReport {
  readonly bucket: ContextBucketName;
  /** The bucket's grant from the allocation: the budget its slice was trimmed to. */
  readonly granted: number;
  /** The tokens the bucket's items held before the trim. */
  readonly tokensBefore: number;
  /** The tokens they hold after it. */
  readonly tokensAfter: number;
  /** True when the slice fits the grant. False only when its pinned items alone do not. */
  readonly fits: boolean;
  /** `tokensAfter - granted` when it does not fit, else 0. */
  readonly overBy: number;
  /** The tokens the trim freed: `tokensBefore - tokensAfter`. */
  readonly freed: number;
  /** The items this bucket gave up, in the order it gave them up. Each `index` is the item's
   *  position **within this bucket's sub-pack**, not within the whole pack. */
  readonly dropped: readonly DroppedItem[];
}

/** What trimming a pack to an allocation did. */
export interface BudgetTrimReport {
  /** The allocation the pack was trimmed to. */
  readonly allocation: ContextBudgetAllocation;
  /** The whole pack's tokens before the trim. */
  readonly tokensBefore: number;
  /** The whole pack's tokens after it. */
  readonly tokensAfter: number;
  /** True when the trimmed pack fits the allocation's total budget. */
  readonly fits: boolean;
  /** `tokensAfter - total` when it does not fit, else 0. */
  readonly overBy: number;
  /** The tokens the trim freed. */
  readonly freed: number;
  /** The four buckets in canonical order. */
  readonly buckets: readonly BucketTrimReport[];
  /** Every item given up, the buckets in canonical order, each bucket's items in the order that
   *  bucket gave them up. */
  readonly dropped: readonly DroppedItem[];
}

/** A trimmed pack and what the trim did. */
export interface BudgetTrimResult {
  readonly pack: ContextPack;
  readonly report: BudgetTrimReport;
}

/** Trim a pack to an allocation: sort the items into the four buckets, trim each bucket's slice
 *  to that bucket's grant with `trimContextPack`, and reassemble the survivors in the pack's
 *  original order.
 *
 *  The bucket a slice is trimmed to is its `granted` tokens — the share plus any spillover — so
 *  one bucket can never spend another's tokens and the reserve is never touched. The trimmed
 *  pack's `budget` is the allocation's `total` and its hash is recomputed; the input pack is not
 *  mutated. A bucket with no items trims to nothing and reports zeroes. */
export function trimPackToBudget(
  pack: ContextPack,
  allocation: ContextBudgetAllocation,
  options: BucketPackOptions,
): BudgetTrimResult {
  const defaultBucket = options.defaultBucket ?? DEFAULT_BUCKET;
  if (!(CONTEXT_BUCKETS as readonly string[]).includes(defaultBucket)) {
    throw new ContextBudgetError(
      "unknown-bucket",
      `context budget: unknown default bucket ${JSON.stringify(defaultBucket)}; ` +
        `expected one of ${CONTEXT_BUCKETS.join(", ")}`,
    );
  }
  const bucketOf = options.bucketOf;
  for (const id of Object.keys(bucketOf)) {
    checkBucket(bucketOf[id], `context budget: bucket of item ${JSON.stringify(id)}`);
  }

  const grantByBucket = new Map<ContextBucketName, number>();
  for (const entry of allocation.buckets) {
    grantByBucket.set(entry.bucket, entry.granted);
  }
  for (const bucket of CONTEXT_BUCKETS) {
    if (!grantByBucket.has(bucket)) {
      throw new ContextBudgetError(
        "bad-allocation",
        `context budget: the allocation does not name bucket ${JSON.stringify(bucket)}`,
      );
    }
  }

  const grouped: Record<ContextBucketName, ContextItem[]> = { task: [], ledger: [], files: [], gates: [] };
  for (const item of pack.items) {
    const named = bucketOf[item.id];
    const bucket = named === undefined ? defaultBucket : named;
    grouped[bucket].push(item);
  }

  const bucketReports: BucketTrimReport[] = [];
  const droppedAll: DroppedItem[] = [];
  const keptById = new Map<string, ContextItem>();

  for (const bucket of CONTEXT_BUCKETS) {
    const granted = grantByBucket.get(bucket) ?? 0;
    const slice = createContextPack({
      ...(pack.model !== undefined ? { model: pack.model } : {}),
      items: grouped[bucket],
    });
    const trimmed = trimContextPack(slice, {
      budget: granted,
      ...(options.policy !== undefined ? { policy: options.policy } : {}),
      ...(options.priorities !== undefined ? { priorities: options.priorities } : {}),
      ...(options.minTrimmedTokens !== undefined ? { minTrimmedTokens: options.minTrimmedTokens } : {}),
    });
    for (const item of trimmed.pack.items) keptById.set(item.id, item);
    bucketReports.push(
      Object.freeze({
        bucket,
        granted,
        tokensBefore: slice.tokens,
        tokensAfter: trimmed.pack.tokens,
        fits: trimmed.report.fits,
        overBy: trimmed.report.overBy,
        freed: trimmed.report.freed,
        dropped: trimmed.report.dropped,
      }),
    );
    for (const entry of trimmed.report.dropped) droppedAll.push(entry);
  }

  const survivors: ContextItem[] = [];
  for (const item of pack.items) {
    const kept = keptById.get(item.id);
    if (kept !== undefined) survivors.push(kept);
  }

  const trimmedPack = createContextPack({
    ...(pack.name !== undefined ? { name: pack.name } : {}),
    ...(pack.model !== undefined ? { model: pack.model } : {}),
    budget: allocation.total,
    items: survivors,
  });

  const report: BudgetTrimReport = Object.freeze({
    allocation,
    tokensBefore: pack.tokens,
    tokensAfter: trimmedPack.tokens,
    fits: trimmedPack.tokens <= allocation.total,
    overBy: Math.max(0, trimmedPack.tokens - allocation.total),
    freed: pack.tokens - trimmedPack.tokens,
    buckets: Object.freeze(bucketReports),
    dropped: Object.freeze(droppedAll),
  });
  return Object.freeze({ pack: trimmedPack, report });
}

/** The budget-trim report as text: a headline, then one line per bucket with the items that
 *  bucket gave up under it.
 *
 *  ```
 *  context budget trim: 900 -> 640 tokens, budget 800, fits
 *    task: 60 -> 40 tokens, granted 40, fits, 1 item given up
 *      - note task-hint (priority 0): dropped, 20 tokens
 *  ```
 *
 *  Deterministic: the same report always renders to the same lines. */
export function renderBudgetTrimReport(report: BudgetTrimReport): string {
  const lines: string[] = [];
  lines.push(
    `context budget trim: ${report.tokensBefore} -> ${report.tokensAfter} tokens, ` +
      `budget ${report.allocation.total}, ` + (report.fits ? "fits" : `over by ${report.overBy}`),
  );
  for (const bucket of report.buckets) {
    const gave =
      bucket.dropped.length === 0
        ? "gave up nothing"
        : `${bucket.dropped.length} item${bucket.dropped.length === 1 ? "" : "s"} given up`;
    lines.push(
      `  ${bucket.bucket}: ${bucket.tokensBefore} -> ${bucket.tokensAfter} tokens, granted ${bucket.granted}, ` +
        (bucket.fits ? "fits" : `over by ${bucket.overBy}`) +
        `, ${gave}`,
    );
    for (const entry of bucket.dropped) {
      lines.push(
        `    - ${entry.kind} ${entry.id} (priority ${entry.priority}): ${entry.reason}, ${entry.tokens} tokens`,
      );
    }
  }
  return lines.join("\n");
}
