/** Setu compiler — the context pack: items, content hashes and budget trimming (WP-076).
 *
 * Plan: LANG-116 / context-pack.md ("A context pack is a named, budgeted bundle of inputs passed
 * to a model call"; "The pack is hashed, so two calls with the same hash reuse the cached answer";
 * "the model id is part of the hash"; "The runtime builds the pack and records its hash in the
 * trace"), OVR-009 / token-economy.md ("Pack hash cache — a context pack with the same hash
 * reuses the previous answer — 30% of model calls in a 40-turn task"), the glossary ("Pack hash:
 * the hash of a context pack; the cache key for a model call"), WP-076 (context pack hashing and
 * budget trimming). WP-146 (the allocator and the four buckets) is a later package and builds on
 * this one; it is not part of this module.
 *
 * What a pack is
 * --------------
 * An ordered list of items. An item is one of the five kinds the runtime feeds a model call:
 *
 *   - `source`       — a source file (or a slice of one);
 *   - `summary`      — a module summary (`process/summary/format.ts`);
 *   - `diagnostic`   — one structured diagnostic;
 *   - `tool-result`  — the output of a tool call;
 *   - `note`         — a free note (the task statement, a hint, a reminder).
 *
 * Each item carries its text, a token estimate and a content hash; the pack carries its items in
 * order, its total token count, an optional budget and the pack hash. Order is significant: it is
 * the order the text reaches the model, so two packs that differ only in order are different
 * packs and have different hashes.
 *
 * The token estimate is the compiler's one estimator, `estimateTokens` from
 * `process/benchmark/taskset.ts` — `ceil(codePoints / 4)`, 0 for the empty text — imported rather
 * than re-implemented so the pack, the benchmark and the summary path all count the same way.
 *
 * The hashes
 * ----------
 *   - **Item content hash.** `itemContentHash(text)` is sha256 over the item's exact UTF-8 text,
 *     written as `sha256:` plus 64 lower-case hex digits (the form a summary carries in its
 *     `source.hash`). The hash covers the content and nothing else: no id, no kind, no priority.
 *     Change one byte of the text and the hash changes.
 *   - **Pack hash.** `packHash` is sha256 over the canonical pack text: the format name, the
 *     schema version, the model id and, per item in order, its id, kind, label, token count and
 *     content hash — each field JSON-encoded so no two different packs can serialise to the same
 *     text. What is *not* in it: the pack's `name`, its `budget`, and each item's `priority` and
 *     `pinned`. Those are budget metadata — the model never sees them — so renaming a pack or
 *     re-valuing a priority does not throw away a cached answer, while any change to what the
 *     model is shown (text, identity, kind, label, order) or to the model id does. That is the
 *     LANG-116 rule: "two calls with the same hash reuse the cached answer; the model id is part
 *     of the hash".
 *
 * The pack hash is the cache key a model call is stored under, so it is computed over the pack
 * as it stands: a trimmed pack hashes its surviving items and gets a new hash.
 *
 * Budget trimming
 * ---------------
 * `trimContextPack(pack, options)` takes a token budget and a priority per item (the item's own
 * `priority`, overridable by id through `options.priorities`) and reduces the pack until it fits:
 *
 *   - **Never a pinned item.** A pinned item is dropped by no policy; if the pinned items alone
 *     exceed the budget the pack does not fit and the report says by how much (`fits: false`,
 *     `overBy`). Pinned items are what the caller has decided the call cannot do without.
 *   - **Lowest priority first.** The remaining items are candidates in ascending priority order.
 *     A tie is broken by position: the later item in the pack is given up before the earlier one,
 *     so the head of the pack survives longest. That makes the choice total and deterministic —
 *     no dependence on the order of a map or on the sort algorithm.
 *   - **Drop, or trim.** Under the default `"drop"` policy a candidate is removed whole. Under
 *     `"trim-then-drop"` a candidate that is larger than the excess is cut down to the tokens it
 *     may keep (`truncateToTokens`) instead of being lost, as long as the kept prefix is at least
 *     `minTrimmedTokens`; a smaller remainder is dropped rather than kept as a stub.
 *   - **Reported.** Every removal or cut is a `DroppedItem` in the report — id, kind, effective
 *     priority, the tokens it freed and the reason (`"dropped"` or `"truncated"`) — in the order
 *     the items were given up, alongside the token count before and after, the budget, whether
 *     the pack fits and the excess if it does not.
 *
 * The trimmed pack is a new pack: its items are the survivors, its `tokens` is their sum, its
 * `hash` is recomputed and its `budget` is the budget it was trimmed to. The input pack is not
 * mutated (every value here is frozen or copied), so the caller keeps both the untrimmed pack and
 * its trimmed form.
 *
 * Errors: a malformed item, pack or trim option raises `ContextPackError` with a reason, because
 * a pack is assembled from parts a caller (and, for a `tool-result`, a model) produced.
 *
 * Nothing here reads the environment, touches the filesystem or holds global state: the same
 * inputs always produce the same pack, the same hash and the same report.
 */

import { estimateTokens } from "../benchmark/taskset.js";
import { contentHash } from "../../src/incremental/graph.js";

/** The format name a pack carries, and the first line of the canonical text the pack hash
 *  covers. Bumped only with the shape. */
export const CONTEXT_PACK_FORMAT_NAME = "setu-context-pack";

/** The version of the pack shape. Bumped only for a breaking change to the shape. */
export const CONTEXT_PACK_SCHEMA_VERSION = 1;

/** The prefix of a hash: `sha256:` and 64 lower-case hex digits (the summary format's form). */
export const CONTEXT_HASH_PREFIX = "sha256:";

/** The item kinds a pack can hold: the inputs a model call is built from. */
export const CONTEXT_ITEM_KINDS = ["source", "summary", "diagnostic", "tool-result", "note"] as const;

/** One kind of item in a pack. */
export type ContextItemKind = (typeof CONTEXT_ITEM_KINDS)[number];

/** The priority an item has when the caller does not give one. */
export const DEFAULT_ITEM_PRIORITY = 0;

/** The smallest remainder `"trim-then-drop"` keeps when it cuts an item: a shorter prefix is
 *  dropped instead, because a stub of a few tokens is not worth a slot in the prompt. */
export const DEFAULT_MIN_TRIMMED_TOKENS = 16;

/** The two trimming policies. `"drop"` removes a whole item; `"trim-then-drop"` cuts an item
 *  that is larger than the excess down to the tokens it may keep, and drops it when even that
 *  remainder would be too small. */
export const TRIM_POLICIES = ["drop", "trim-then-drop"] as const;

/** A trimming policy. */
export type TrimPolicy = (typeof TRIM_POLICIES)[number];

/** The reason a `ContextPackError` was raised. */
export type ContextPackErrorReason =
  | "empty-id"
  | "duplicate-id"
  | "unknown-kind"
  | "bad-text"
  | "bad-label"
  | "bad-priority"
  | "bad-budget"
  | "no-budget"
  | "bad-policy"
  | "bad-min-trimmed"
  | "bad-model";

/** A malformed context pack, item or trim option. A pack is assembled from parts a caller (and,
 *  for a `tool-result`, a model) produced, so this is bad input rather than a compiler bug. */
export class ContextPackError extends Error {
  /** What was wrong with the input. */
  readonly reason: ContextPackErrorReason;

  constructor(reason: ContextPackErrorReason, message: string) {
    super(message);
    this.name = "ContextPackError";
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------

/** The input of one item: what a caller supplies. `priority` defaults to
 *  `DEFAULT_ITEM_PRIORITY` (0, higher is more important) and `pinned` to false. */
export interface ContextItemInput {
  /** The item's id, unique within its pack. It is the name the trim report uses. */
  readonly id: string;
  /** Which of the five kinds of input the item is. */
  readonly kind: ContextItemKind;
  /** The text the model is shown. */
  readonly text: string;
  /** The item's priority: higher survives longer. Defaults to 0. */
  readonly priority?: number;
  /** True when no trim may drop or cut the item. Defaults to false. */
  readonly pinned?: boolean;
  /** An optional human label — the file path of a `source`, the module of a `summary`. */
  readonly label?: string;
}

/** One item of a pack, with the token estimate and the content hash the pack is built from. */
export interface ContextItem {
  readonly id: string;
  readonly kind: ContextItemKind;
  /** Present only when the caller gave one (`exactOptionalPropertyTypes`). */
  readonly label?: string;
  readonly text: string;
  /** `estimateTokens(text)`: code points over four, rounded up. */
  readonly tokens: number;
  /** `itemContentHash(text)`: `sha256:` plus 64 hex digits over the exact text. */
  readonly hash: string;
  /** The effective priority, always present. */
  readonly priority: number;
  readonly pinned: boolean;
}

/** The estimated tokens of a text, using the compiler's one estimator
 *  (`process/benchmark/taskset.ts`): `ceil(codePoints / 4)`, 0 for the empty text. */
export function estimateContextItemTokens(text: string): number {
  return estimateTokens(text);
}

/** The content hash of an item's text: `sha256:` plus 64 lower-case hex digits over the exact
 *  UTF-8 text. Content only — no id, kind, label or priority. */
export function itemContentHash(text: string): string {
  return `${CONTEXT_HASH_PREFIX}${contentHash(text)}`;
}

/** The longest prefix of `text` whose token estimate is at most `maxTokens`.
 *
 *  `estimateTokens` counts code points over four, rounded up, so a prefix of `4 * maxTokens`
 *  code points estimates to exactly `maxTokens` and any longer prefix exceeds it. The text is
 *  walked by code point, never by UTF-16 unit, so a surrogate pair is not split. Returns the
 *  whole text when it already fits and `""` when `maxTokens` is not a positive integer. */
export function truncateToTokens(text: string, maxTokens: number): string {
  if (!Number.isFinite(maxTokens) || maxTokens <= 0) return "";
  const limit = Math.floor(maxTokens) * 4;
  let out = "";
  let codePoints = 0;
  for (const ch of text) {
    if (codePoints >= limit) break;
    out += ch;
    codePoints += 1;
  }
  return out;
}

/** Build one item: validate it, estimate its tokens and hash its text.
 *
 *  Refuses an empty id, an unknown kind, a priority that is not a finite number, a pinned flag
 *  that is not a boolean and a label that is present but not a string — each with a
 *  `ContextPackError`. Re-normalising an item is idempotent: the tokens and the hash are
 *  recomputed from the text, never copied from the input. */
export function createContextItem(input: ContextItemInput): ContextItem {
  if (typeof input.id !== "string" || input.id.length === 0) {
    throw new ContextPackError("empty-id", "a context item needs a non-empty id");
  }
  if (!CONTEXT_ITEM_KINDS.includes(input.kind)) {
    throw new ContextPackError(
      "unknown-kind",
      `context item ${JSON.stringify(input.id)}: unknown kind ${JSON.stringify(input.kind)}; ` +
        `expected one of ${CONTEXT_ITEM_KINDS.join(", ")}`,
    );
  }
  if (typeof input.text !== "string") {
    throw new ContextPackError(
      "bad-text",
      `context item ${JSON.stringify(input.id)}: text must be a string`,
    );
  }
  const priority = input.priority ?? DEFAULT_ITEM_PRIORITY;
  if (typeof priority !== "number" || !Number.isFinite(priority)) {
    throw new ContextPackError(
      "bad-priority",
      `context item ${JSON.stringify(input.id)}: priority must be a finite number`,
    );
  }
  const pinned = input.pinned ?? false;
  if (typeof pinned !== "boolean") {
    throw new ContextPackError(
      "bad-priority",
      `context item ${JSON.stringify(input.id)}: pinned must be a boolean`,
    );
  }
  if (input.label !== undefined && typeof input.label !== "string") {
    throw new ContextPackError(
      "bad-label",
      `context item ${JSON.stringify(input.id)}: label must be a string when present`,
    );
  }
  return Object.freeze({
    id: input.id,
    kind: input.kind,
    ...(input.label !== undefined ? { label: input.label } : {}),
    text: input.text,
    tokens: estimateContextItemTokens(input.text),
    hash: itemContentHash(input.text),
    priority,
    pinned,
  });
}

// ---------------------------------------------------------------------------------------------
// The pack and its hash
// ---------------------------------------------------------------------------------------------

/** The input of a pack: a name, a model id, an optional budget and the items in prompt order. */
export interface ContextPackInput {
  /** The pack's name, e.g. `repair-turn-3`. Metadata: it is not hashed. */
  readonly name?: string;
  /** The model the pack is for. Part of the hash (LANG-116: "the model id is part of the
   *  hash"): the same inputs sent to a different model are a different call. */
  readonly model?: string;
  /** The pack's token budget, when it has one. A trim may also take its budget as an option. */
  readonly budget?: number;
  /** The items, in the order the model is shown them. */
  readonly items: readonly ContextItemInput[];
}

/** A context pack: its items in order, their total token count and the pack hash. */
export interface ContextPack {
  readonly format: typeof CONTEXT_PACK_FORMAT_NAME;
  readonly schemaVersion: number;
  /** Present only when the caller gave one. Not hashed. */
  readonly name?: string;
  /** Present only when the caller gave one. Hashed. */
  readonly model?: string;
  /** Present only when the caller gave one (or a trim set it). Not hashed. */
  readonly budget?: number;
  readonly items: readonly ContextItem[];
  /** The sum of the item token estimates. */
  readonly tokens: number;
  /** `packHash`: the cache key of a model call, `sha256:` plus 64 hex digits. */
  readonly hash: string;
}

/** The canonical text the pack hash covers: the format, the schema version, the model id and one
 *  line per item in order. Every variable field is JSON-encoded, so two different packs can never
 *  produce the same text. The pack's name, its budget and each item's priority and pinned flag
 *  are deliberately left out: the model never sees them. */
export function canonicalPackText(
  model: string | undefined,
  items: readonly ContextItem[],
): string {
  const lines: string[] = [];
  lines.push(`format=${CONTEXT_PACK_FORMAT_NAME}`);
  lines.push(`schema=${CONTEXT_PACK_SCHEMA_VERSION}`);
  lines.push(`model=${model === undefined ? "null" : JSON.stringify(model)}`);
  lines.push(`items=${items.length}`);
  let index = 0;
  for (const item of items) {
    lines.push(
      `item[${index}]=${JSON.stringify({
        id: item.id,
        kind: item.kind,
        label: item.label ?? null,
        tokens: item.tokens,
        hash: item.hash,
      })}`,
    );
    index += 1;
  }
  return lines.join("\n");
}

/** The hash of a pack: sha256 over `canonicalPackText`, written as `sha256:` plus 64 lower-case
 *  hex digits. Stable for the same model id and the same items in the same order; it changes when
 *  any item's text, id, kind or label changes, when items are added, removed or reordered, and
 *  when the model id changes. */
export function packHash(model: string | undefined, items: readonly ContextItem[]): string {
  return `${CONTEXT_HASH_PREFIX}${contentHash(canonicalPackText(model, items))}`;
}

/** Validate a token budget: a non-negative integer. Returns it. */
function checkBudget(budget: unknown): number {
  if (
    typeof budget !== "number" ||
    !Number.isFinite(budget) ||
    !Number.isInteger(budget) ||
    budget < 0
  ) {
    throw new ContextPackError(
      "bad-budget",
      "context pack: budget must be a non-negative integer (a token count)",
    );
  }
  return budget;
}

/** Build a pack from its items: normalise each item, refuse a repeated id, sum the token
 *  estimates and compute the pack hash. The pack is frozen; `items` keeps the caller's order. */
export function createContextPack(input: ContextPackInput): ContextPack {
  if (input.model !== undefined && (typeof input.model !== "string" || input.model.length === 0)) {
    throw new ContextPackError("bad-model", "context pack: model must be a non-empty string when present");
  }
  const budget = input.budget === undefined ? undefined : checkBudget(input.budget);
  const items: ContextItem[] = [];
  const seen = new Set<string>();
  for (const raw of input.items) {
    const item = createContextItem(raw);
    if (seen.has(item.id)) {
      throw new ContextPackError("duplicate-id", `context pack: duplicate item id ${JSON.stringify(item.id)}`);
    }
    seen.add(item.id);
    items.push(item);
  }
  let tokens = 0;
  for (const item of items) tokens += item.tokens;
  return Object.freeze({
    format: CONTEXT_PACK_FORMAT_NAME,
    schemaVersion: CONTEXT_PACK_SCHEMA_VERSION,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(budget !== undefined ? { budget } : {}),
    items: Object.freeze(items),
    tokens,
    hash: packHash(input.model, items),
  });
}

// ---------------------------------------------------------------------------------------------
// Budget trimming
// ---------------------------------------------------------------------------------------------

/** The options of `trimContextPack`. */
export interface TrimOptions {
  /** The token budget. Defaults to the pack's own `budget`; one of the two must be present. */
  readonly budget?: number;
  /** A priority per item id, overriding the item's own `priority`. Ids not named here keep their
   *  item's priority; ids not in the pack are ignored. */
  readonly priorities?: Readonly<Record<string, number>>;
  /** `"drop"` (default) removes a whole item; `"trim-then-drop"` cuts an item larger than the
   *  excess down to the tokens it may keep. */
  readonly policy?: TrimPolicy;
  /** The smallest remainder `"trim-then-drop"` keeps (default `DEFAULT_MIN_TRIMMED_TOKENS`). */
  readonly minTrimmedTokens?: number;
}

/** Why an item left the pack: removed whole, or cut down to a prefix. */
export type TrimReason = "dropped" | "truncated";

/** One item the trim gave up, in the order it was given up. */
export interface DroppedItem {
  readonly id: string;
  readonly kind: ContextItemKind;
  /** The priority the trim used — the override when there was one, else the item's own. */
  readonly priority: number;
  /** The tokens it freed: the whole estimate for `"dropped"`, the cut part for `"truncated"`. */
  readonly tokens: number;
  readonly reason: TrimReason;
  /** Its position in the pack before the trim. */
  readonly index: number;
}

/** What a trim did. */
export interface TrimReport {
  readonly budget: number;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  /** True when the trimmed pack fits the budget. False only when the pinned items alone do not
   *  fit — every non-pinned item was given up and the pack is still over. */
  readonly fits: boolean;
  /** `tokensAfter - budget` when it does not fit, else 0. */
  readonly overBy: number;
  /** The items the trim gave up, in the order it gave them up. */
  readonly dropped: readonly DroppedItem[];
  /** The tokens the trim freed: `tokensBefore - tokensAfter`. */
  readonly freed: number;
}

/** A trim: the trimmed pack and what it did. */
export interface TrimResult {
  readonly pack: ContextPack;
  readonly report: TrimReport;
}

/** One candidate for removal: an item, its position and the priority the trim uses. */
interface Candidate {
  readonly index: number;
  readonly item: ContextItem;
  readonly priority: number;
}

/** Trim a pack to a token budget.
 *
 *  The candidates are the pack's non-pinned items, in ascending priority order, a tie broken by
 *  position (the later item is given up first). Each candidate in turn is removed whole, or — under
 *  `"trim-then-drop"`, when it is larger than the excess and the remainder would be at least
 *  `minTrimmedTokens` — cut to the tokens it may keep. The loop stops as soon as the pack fits.
 *  Pinned items are never candidates: when they alone exceed the budget the result does not fit
 *  and the report says by how much. See the module comment for the full rule. */
export function trimContextPack(pack: ContextPack, options: TrimOptions = {}): TrimResult {
  const budgetInput = options.budget ?? pack.budget;
  if (budgetInput === undefined) {
    throw new ContextPackError(
      "no-budget",
      "context pack: a trim needs a budget — pass options.budget or set one on the pack",
    );
  }
  const budget = checkBudget(budgetInput);
  const policy = options.policy ?? "drop";
  if (!TRIM_POLICIES.includes(policy)) {
    throw new ContextPackError(
      "bad-policy",
      `context pack: unknown trim policy ${JSON.stringify(policy)}; expected ${TRIM_POLICIES.join(" or ")}`,
    );
  }
  const minTrimmed = options.minTrimmedTokens ?? DEFAULT_MIN_TRIMMED_TOKENS;
  if (typeof minTrimmed !== "number" || !Number.isFinite(minTrimmed) || minTrimmed < 0) {
    throw new ContextPackError(
      "bad-min-trimmed",
      "context pack: minTrimmedTokens must be a non-negative number",
    );
  }
  const overrides = options.priorities ?? {};
  const tokensBefore = pack.tokens;
  let excess = tokensBefore - budget;

  const dropped: DroppedItem[] = [];
  const removed = new Set<number>();
  const trimmed = new Map<number, string>();

  if (excess > 0) {
    const candidates: Candidate[] = [];
    let index = 0;
    for (const item of pack.items) {
      if (!item.pinned) {
        const override = overrides[item.id];
        const priority = override === undefined ? item.priority : override;
        if (typeof priority !== "number" || !Number.isFinite(priority)) {
          throw new ContextPackError(
            "bad-priority",
            `context pack: priority of item ${JSON.stringify(item.id)} must be a finite number`,
          );
        }
        candidates.push({ index, item, priority });
      }
      index += 1;
    }
    // Ascending priority; a tie goes to the later item, so the head of the pack survives longest.
    candidates.sort((a, b) => a.priority - b.priority || b.index - a.index);

    for (const candidate of candidates) {
      if (excess <= 0) break;
      const { index: at, item, priority } = candidate;
      if (policy === "trim-then-drop" && item.tokens > excess) {
        const keepTokens = item.tokens - excess;
        if (keepTokens >= minTrimmed) {
          const text = truncateToTokens(item.text, keepTokens);
          const kept = estimateContextItemTokens(text);
          if (kept > 0 && kept < item.tokens) {
            trimmed.set(at, text);
            dropped.push(
              Object.freeze({
                id: item.id,
                kind: item.kind,
                priority,
                tokens: item.tokens - kept,
                reason: "truncated" as const,
                index: at,
              }),
            );
            excess -= item.tokens - kept;
            continue;
          }
        }
      }
      removed.add(at);
      dropped.push(
        Object.freeze({
          id: item.id,
          kind: item.kind,
          priority,
          tokens: item.tokens,
          reason: "dropped" as const,
          index: at,
        }),
      );
      excess -= item.tokens;
    }
  }

  const survivors: ContextItem[] = [];
  let cursor = 0;
  for (const item of pack.items) {
    const at = cursor;
    cursor += 1;
    if (removed.has(at)) continue;
    const text = trimmed.get(at);
    if (text === undefined) {
      survivors.push(item);
    } else {
      survivors.push(
        createContextItem({
          id: item.id,
          kind: item.kind,
          text,
          priority: item.priority,
          pinned: item.pinned,
          ...(item.label !== undefined ? { label: item.label } : {}),
        }),
      );
    }
  }

  const trimmedPack = createContextPack({
    ...(pack.name !== undefined ? { name: pack.name } : {}),
    ...(pack.model !== undefined ? { model: pack.model } : {}),
    budget,
    items: survivors,
  });

  const report: TrimReport = Object.freeze({
    budget,
    tokensBefore,
    tokensAfter: trimmedPack.tokens,
    fits: trimmedPack.tokens <= budget,
    overBy: Math.max(0, trimmedPack.tokens - budget),
    dropped: Object.freeze(dropped),
    freed: tokensBefore - trimmedPack.tokens,
  });
  return Object.freeze({ pack: trimmedPack, report });
}

/** The trim report as text: a headline, a count of what was given up, then one line per item.
 *
 *  ```
 *  context pack: 1200 -> 980 tokens, budget 1000, fits
 *  gave up 1 item, 220 tokens freed
 *    - note scratch (priority 0): dropped, 220 tokens
 *  ```
 *
 *  Deterministic: the same report always renders to the same lines. */
export function renderTrimReport(report: TrimReport): string {
  const lines: string[] = [];
  lines.push(
    `context pack: ${report.tokensBefore} -> ${report.tokensAfter} tokens, budget ${report.budget}, ` +
      (report.fits ? "fits" : `over by ${report.overBy}`),
  );
  lines.push(
    report.dropped.length === 0
      ? "gave up nothing"
      : `gave up ${report.dropped.length} item${report.dropped.length === 1 ? "" : "s"}, ` +
          `${report.freed} tokens freed`,
  );
  for (const entry of report.dropped) {
    lines.push(
      `  - ${entry.kind} ${entry.id} (priority ${entry.priority}): ${entry.reason}, ${entry.tokens} tokens`,
    );
  }
  return lines.join("\n");
}
