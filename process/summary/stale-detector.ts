/** Setu compiler — the stale summary detector and the forced recompute (WP-126).
 *
 * Plan: LONG-027 / stale-summary-detector.md ("A module summary is trusted only when its source
 * hash matches the file on disk. The detector is a hash comparison: if the file changed, the
 * summary is recomputed, not reused"), LONG-011 / stale-cache.md ("A cache is only as good as its
 * key ... the hash is computed from the content, not from a timestamp or a path"), OVR-008 (the
 * module summary — "a compact JSON description of a module that an agent reads instead of the
 * source file"), OVR-009 / token-economy.md ("A 40-line JSON description replaces a 600-line
 * file").
 *
 * `cache.ts` (WP-041) compares one stored summary with one source text and answers
 * `match | hash-mismatch | no-source-hash | schema-mismatch`. This module is the detector over a
 * *set* of modules: for every `(path, source, cached summary)` entry it decides `fresh`, `stale`
 * or `missing`, turns those verdicts into one recompute plan, runs the plan through the summary
 * cache — recomputing with `emitModuleSummary` (WP-040) — and returns a report whose counts are
 * `fresh`, `stale`, `missing` and `recomputed`.
 *
 * The model:
 *
 *   - **An entry** is `{ path, source, summary? }`: the module path (what the report names the
 *     module by), the source text on disk now, and the summary the cache handed back for that
 *     module — `null` or absent when there is none. Nothing else is consulted: not an mtime, not
 *     a file size, not a previous path. The comparison is on the content hash alone (LONG-011).
 *
 *   - **A verdict** is `fresh | stale | missing`. `missing` is an entry with no cached summary at
 *     all; `fresh` is a cached summary whose `source.hash` is the hash of the source now;
 *     `stale` is a cached summary that exists and may not be trusted — `hash-mismatch` when the
 *     file changed (the case LONG-027 names), `no-source-hash` when the summary was emitted
 *     without a source, `schema-mismatch` when it is of another summary format version. The
 *     verdict's `reason` is the `StaleSummaryReason` from `cache.ts`, so `hash-mismatch` is
 *     still distinguishable from the other two.
 *
 *   - **The plan** names the paths that must be recomputed, in code-point order of the path. A
 *     fresh entry is not in the plan; a stale or a missing entry is. `forced` mode ignores the
 *     cache: every entry goes into the plan, whether it is fresh or not, so the caller can ask
 *     for a rebuild after a compiler change that the source hash cannot see.
 *
 *   - **The report** carries the verdicts (sorted by path), the plan and the counts
 *     `{ total, fresh, stale, missing, recomputed }`. It is deterministic: the same entries in
 *     any order give the same report, and no timestamp, duration or call count appears in it.
 *
 * Wiring to the cache: `createStaleSummaryDetector({ cache, compute })` reads the cache for a
 * fresh entry (and seeds it from the supplied summary when the store has no entry yet), and
 * recomputes a stale, missing or forced entry with `cache.recompute`, whose `compute` is
 * `emitModuleSummary` by default. After `run` the cache covers every entry it was given.
 *
 * A cache of another summary format version (`createSummaryCache({ schemaVersion: 2 })`) needs a
 * `compute` that emits that version: the default computer emits the current one, and the cache
 * refuses a summary of a version it does not store.
 */
import { lex } from "../../src/frontend/lexer.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { parse } from "../../src/frontend/parser.js";
import type { Summary } from "./format.js";
import { SUMMARY_SCHEMA_VERSION } from "./format.js";
import {
  detectStaleSummary,
  summaryHash,
  type StaleSummaryReason,
  type SummaryCache,
} from "./cache.js";
import { emitModuleSummary } from "./emit.js";

// ---------------------------------------------------------------------------------------------
// The entry, the verdict and the plan
// ---------------------------------------------------------------------------------------------

/** One module the detector is asked about: the path the report names it by, the source text on
 * disk now, and the summary the cache handed back for it (`null` or absent when there is none). */
export interface StaleDetectorEntry {
  readonly path: string;
  readonly source: string;
  readonly summary?: Summary | null;
}

/** What the detector decided about one entry.
 *
 * `fresh` — the cached summary's source hash is the hash of the source now, so it is reused;
 * `stale` — there is a cached summary and it may not be trusted (see `reason`);
 * `missing` — there is no cached summary. */
export type StaleEntryStatus = "fresh" | "stale" | "missing";

/** The detector's verdict on one entry: the status, the reason behind it, the two hashes it
 * compared, and whether the entry needs recomputing. */
export interface StaleEntryVerdict {
  readonly path: string;
  readonly status: StaleEntryStatus;
  /** `match` for a fresh entry; `hash-mismatch`, `no-source-hash` or `schema-mismatch` otherwise
   * (`no-source-hash` is also what a `missing` entry reports: there is no hash to trust). */
  readonly reason: StaleSummaryReason;
  /** The `source.hash` the cached summary carries, or `null` when it carries none. */
  readonly storedHash: string | null;
  /** The hash of the source text the entry now has (`sha256:` form). */
  readonly currentHash: string;
  /** `true` when the entry must be recomputed: `stale` or `missing`, or any entry in forced mode. */
  readonly recompute: boolean;
}

/** The recompute plan: the paths to recompute, in code-point order, and whether it was forced. */
export interface RecomputePlan {
  /** `true` when the plan ignores the cache and names every entry. */
  readonly forced: boolean;
  /** The paths to recompute, unique and in code-point order of the path. */
  readonly paths: readonly string[];
}

/** What the detector decided about every entry, and what to recompute. */
export interface StaleDetectorCounts {
  readonly total: number;
  readonly fresh: number;
  readonly stale: number;
  readonly missing: number;
  /** How many entries the run actually recomputed; `0` for a detection that computed nothing. */
  readonly recomputed: number;
}

/** One entry as the report carries it: the verdict, and what the run did about it. */
export interface StaleEntryReport extends StaleEntryVerdict {
  /** `true` when the cached summary was kept and no recompute ran for this entry. */
  readonly reused: boolean;
  /** `true` when the entry was recomputed during this run. */
  readonly recomputed: boolean;
}

/** The detector's report: the verdicts by path, the plan and the counts. Deterministic. */
export interface StaleDetectorReport {
  readonly forced: boolean;
  readonly entries: readonly StaleEntryReport[];
  readonly plan: RecomputePlan;
  readonly counts: StaleDetectorCounts;
}

/** What a detection or a run may be told: `force` overrides the detector's own mode. */
export interface StaleDetectorRunOptions {
  /** `true` ignores the cache and recomputes every entry. */
  readonly force?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Classification: one entry
// ---------------------------------------------------------------------------------------------

/** Refuse an entry that cannot be reported: a path must be a non-empty string. */
function assertEntry(entry: StaleDetectorEntry): void {
  if (typeof entry.path !== "string" || entry.path === "") {
    throw new RangeError(
      `a stale-summary entry needs a non-empty path: got ${JSON.stringify(entry.path)}`,
    );
  }
  if (typeof entry.source !== "string") {
    throw new RangeError(
      `the source of ${JSON.stringify(entry.path)} must be a string: got ${typeof entry.source}`,
    );
  }
}

/** Refuse a duplicate path: a report names each module once, and a plan recomputes it once. */
function assertUniquePaths(entries: readonly StaleDetectorEntry[]): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.path)) {
      throw new RangeError(
        `the stale-summary detector was given ${JSON.stringify(entry.path)} twice: an entry is one (path, source, summary)`,
      );
    }
    seen.add(entry.path);
  }
}

/** Classify one entry: `fresh`, `stale` or `missing`, with the reason and the two hashes.
 *
 * This is the hash comparison of LONG-027 and nothing else. No cached summary is `missing`; a
 * cached summary is handed to `detectStaleSummary` from `cache.ts`, and its verdict is the
 * verdict here — `match` is `fresh`, anything else is `stale` with the reason kept. */
export function classifyStaleSummary(
  entry: StaleDetectorEntry,
  schemaVersion: number = SUMMARY_SCHEMA_VERSION,
): StaleEntryVerdict {
  assertEntry(entry);
  const stored = entry.summary ?? null;
  if (stored === null) {
    return {
      path: entry.path,
      status: "missing",
      reason: "no-source-hash",
      storedHash: null,
      currentHash: summaryHash(entry.source),
      recompute: true,
    };
  }
  const verdict = detectStaleSummary(stored, entry.source, schemaVersion);
  return {
    path: entry.path,
    status: verdict.stale ? "stale" : "fresh",
    reason: verdict.reason,
    storedHash: verdict.storedHash,
    currentHash: verdict.currentHash,
    recompute: verdict.stale,
  };
}

// ---------------------------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------------------------

/** Code-point order, independent of the host locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The recompute plan of a set of verdicts: the paths with `recompute`, or — in forced mode —
 * every path, each once, in code-point order. */
export function planSummaryRecompute(
  verdicts: readonly StaleEntryVerdict[],
  options: StaleDetectorRunOptions = {},
): RecomputePlan {
  const forced = options.force === true;
  const paths = verdicts
    .filter((verdict) => forced || verdict.recompute)
    .map((verdict) => verdict.path)
    .sort(compareText);
  return { forced, paths };
}

// ---------------------------------------------------------------------------------------------
// Detection: the set of entries, without a cache
// ---------------------------------------------------------------------------------------------

/** Classify a set of entries and build the report and the plan. Nothing is computed and no
 * cache is read or written: this is the detector as a pure function of its entries.
 *
 * The entries come back sorted by path, so the report is the same whatever order they arrived
 * in; a duplicate path is refused. */
export function detectStaleSummaries(
  entries: readonly StaleDetectorEntry[],
  options: StaleDetectorRunOptions & { readonly schemaVersion?: number } = {},
): StaleDetectorReport {
  const schemaVersion = options.schemaVersion ?? SUMMARY_SCHEMA_VERSION;
  assertUniquePaths(entries);
  const verdicts = entries
    .map((entry) => classifyStaleSummary(entry, schemaVersion))
    .sort((a, b) => compareText(a.path, b.path));
  const plan = planSummaryRecompute(verdicts, options);
  const reported: StaleEntryReport[] = verdicts.map((verdict) => ({
    ...verdict,
    reused: verdict.status === "fresh",
    recomputed: false,
  }));
  return { forced: plan.forced, entries: reported, plan, counts: countEntries(reported) };
}

/** Count the entries of a report: `fresh`, `stale`, `missing` are the statuses, `recomputed` is
 * how many of them the run recomputed. A forced run therefore counts a fresh entry as both. */
function countEntries(entries: readonly StaleEntryReport[]): StaleDetectorCounts {
  let fresh = 0;
  let stale = 0;
  let missing = 0;
  let recomputed = 0;
  for (const entry of entries) {
    if (entry.status === "fresh") fresh += 1;
    else if (entry.status === "stale") stale += 1;
    else missing += 1;
    if (entry.recomputed) recomputed += 1;
  }
  return { total: entries.length, fresh, stale, missing, recomputed };
}

// ---------------------------------------------------------------------------------------------
// The summary computer
// ---------------------------------------------------------------------------------------------

/** Build the summary of one module: the source text, and the path the report names it by. */
export type SummaryComputer = (source: string, path: string) => Summary;

/** The summary computer the detector uses by default: lex, parse, lower, then
 * `emitModuleSummary` with the source text and the module path, so the summary carries the
 * `source.hash` the next detection compares (WP-040, WP-126). */
export const defaultSummaryComputer: SummaryComputer = (source, path) => {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  return emitModuleSummary(lowered.ast, { source, modulePath: path }).summary;
};

// ---------------------------------------------------------------------------------------------
// The detector over the cache
// ---------------------------------------------------------------------------------------------

/** What a detector needs: the summary cache to reuse and to fill, and the computer to fill it
 * with. `compute` defaults to `defaultSummaryComputer` (that is, to `emitModuleSummary`). */
export interface StaleSummaryDetectorOptions {
  readonly cache: SummaryCache;
  /** How a recomputed summary is built; `emitModuleSummary` over the source when omitted. */
  readonly compute?: SummaryComputer;
  /** `true` to ignore the cache on every run unless the run says otherwise. */
  readonly force?: boolean;
}

/** The stale summary detector over one cache. Every method is a function of its entries, the
 * cache and the computer: there is no global state and no clock. */
export interface StaleSummaryDetector {
  readonly cache: SummaryCache;
  readonly schemaVersion: number;
  /** `true` when the detector ignores the cache by default. */
  readonly force: boolean;
  /** Classify the entries and plan the recompute; nothing is computed, the cache is untouched. */
  detect(
    entries: readonly StaleDetectorEntry[],
    options?: StaleDetectorRunOptions,
  ): StaleDetectorReport;
  /** Classify, then run the plan: a stale, missing or forced entry is recomputed through the
   * cache with the summary computer, and a fresh entry is reused and its summary seeded into the
   * cache when the store has no entry for it yet. */
  run(
    entries: readonly StaleDetectorEntry[],
    options?: StaleDetectorRunOptions,
  ): StaleDetectorReport;
}

/** Build the stale summary detector over a cache (WP-041's `createSummaryCache`).
 *
 * `run` recomputes every path in the plan with `cache.recompute`, so the recomputed summary is
 * written under the key of the source it describes and the old entry — keyed by the hash of the
 * text that is gone — is simply no longer the key of anything. A fresh entry costs no compute:
 * the detector reads the cache for it, and when the store has no entry yet it puts the supplied
 * summary there, which is sound because a fresh summary is the summary of this source. */
export function createStaleSummaryDetector(
  options: StaleSummaryDetectorOptions,
): StaleSummaryDetector {
  const { cache } = options;
  const compute = options.compute ?? defaultSummaryComputer;
  const schemaVersion = cache.schemaVersion;
  const force = options.force === true;

  const detect = (
    entries: readonly StaleDetectorEntry[],
    runOptions: StaleDetectorRunOptions = {},
  ): StaleDetectorReport =>
    detectStaleSummaries(entries, {
      schemaVersion,
      ...(runOptions.force === undefined ? {} : { force: runOptions.force }),
    });

  const run = (
    entries: readonly StaleDetectorEntry[],
    runOptions: StaleDetectorRunOptions = {},
  ): StaleDetectorReport => {
    const forced = runOptions.force ?? force;
    const detection = detectStaleSummaries(entries, { schemaVersion, force: forced });
    const byPath = new Map(entries.map((entry) => [entry.path, entry]));
    const planned = new Set(detection.plan.paths);
    const reported: StaleEntryReport[] = detection.entries.map((entry) => {
      const input = byPath.get(entry.path);
      if (input === undefined) {
        // The report is built from these entries, so this cannot happen; refuse rather than guess.
        throw new RangeError(`no entry for the reported path ${JSON.stringify(entry.path)}`);
      }
      if (planned.has(entry.path)) {
        cache.recompute(input.source, (source) => compute(source, input.path));
        return { ...entry, reused: false, recomputed: true };
      }
      const stored = input.summary ?? null;
      const lookup = cache.get(input.source);
      if (!lookup.hit && stored !== null) cache.put(input.source, stored);
      return { ...entry, reused: true, recomputed: false };
    });
    return {
      forced: detection.forced,
      entries: reported,
      plan: detection.plan,
      counts: countEntries(reported),
    };
  };

  return { cache, schemaVersion, force, detect, run };
}
