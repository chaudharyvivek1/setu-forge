/** WP-126 acceptance test — the stale summary detector and the forced recompute.
 *
 * Plan: LONG-027 / stale-summary-detector.md ("A module summary is trusted only when its source
 * hash matches the file on disk. The detector is a hash comparison: if the file changed, the
 * summary is recomputed, not reused"), LONG-011 / stale-cache.md ("A cache is only as good as its
 * key ... the hash is computed from the content, not from a timestamp or a path"), OVR-008 (the
 * module summary), OVR-009 / token-economy.md ("A 40-line JSON description replaces a 600-line
 * file"). Work package: WP-126 (WP-041 owns the cache and the single-summary comparison; WP-040
 * owns the format and the emitter; this package owns the detector over a set of modules, the
 * recompute plan, the forced recompute and the report).
 *
 * The fixtures live in tests/fixtures/summary-stale/:
 *   - `invoice.setu` — the source text the detector hashes: a const, two type aliases, a struct,
 *     an enum, two fns and an import;
 *   - `invoice-edited.setu` — the same module with one constant changed (`TAX_RATE` "0.18" to
 *     "0.12"): the shape is the same, the content hash is not;
 *   - `invoice.summary.json` — the exact summary `emitModuleSummary` emits for `invoice.setu`
 *     with its source text and module path, so the file pins the summary the detector trusts;
 *   - `invoice.unhashed-summary.json` — the summary emitted without a source text: no
 *     `source.hash`, so the detector cannot trust it (`no-source-hash`).
 *
 * Sections of the acceptance test:
 *   1. "summary: stale summary detector and forced recompute" — the acceptance test itself: a
 *      fresh entry is reused without computing, an edited source is detected stale and recomputed
 *      through `emitModuleSummary`, and a forced recompute ignores a fresh cache;
 *   2. classification: fresh, stale (hash mismatch), missing, and the two other reasons a cached
 *      summary is not trusted (no source hash, another format version);
 *   3. the recompute plan: sorted paths, only what needs recomputing, forced mode names every
 *      entry;
 *   4. the report: counts, order independence, no timestamp or call count;
 *   5. the detector over the cache: reuse, recompute, the cache filled after a run, a directory
 *      store, a fresh entry seeded into an empty store;
 *   6. the refusals: a duplicate path, an empty path, a non-string source;
 *   7. no global state: two detectors over two caches do not see each other.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import {
  contentHash,
  createSummaryCache,
  directorySummaryCacheStore,
  memorySummaryCacheStore,
  summaryHash,
  type SummaryCache,
  type SummaryCacheStore,
} from "../../process/summary/cache.js";
import { emitModuleSummary } from "../../process/summary/emit.js";
import type { Summary } from "../../process/summary/format.js";
import {
  classifyStaleSummary,
  createStaleSummaryDetector,
  defaultSummaryComputer,
  detectStaleSummaries,
  planSummaryRecompute,
  type StaleDetectorEntry,
  type StaleDetectorReport,
  type StaleEntryVerdict,
  type SummaryComputer,
} from "../../process/summary/stale-detector.js";

/** The compiled test runs from dist/tests/summary, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "summary-stale");

/** The module path the fixture summary names. */
const PATH = "src/billing/invoice.setu";

/** The fixture's source text, the edited text and the two cached summaries. */
const SOURCE = readFileSync(join(FIXTURES, "invoice.setu"), "utf8");
const EDITED = readFileSync(join(FIXTURES, "invoice-edited.setu"), "utf8");
const CACHED = JSON.parse(
  readFileSync(join(FIXTURES, "invoice.summary.json"), "utf8"),
) as Summary;
const UNHASHED = JSON.parse(
  readFileSync(join(FIXTURES, "invoice.unhashed-summary.json"), "utf8"),
) as Summary;

/** A second module, so the tests can look at more than one entry at a time. */
const OTHER_PATH = "src/billing/credit_note.setu";
const OTHER_SOURCE = 'module creditNote\n\nconst NOTE = "credit"\n\nfn credit(amount: Int) -> Int {\n  return amount\n}\n';

/** A third module, so the missing entry has a source of its own and its own cache key. */
const NOTE_PATH = "src/billing/note.setu";
const NOTE_SOURCE = 'module note\n\nconst NOTE = "note"\n\nfn note() -> Int {\n  return 1\n}\n';

/** A scratch directory the directory-store test writes into; removed when the file is done. */
const SCRATCH = mkdtempSync(join(tmpdir(), "setu-summary-stale-"));
after(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

/** Lex, parse and lower one source text. Every pass must be silent for a good fixture. */
function astOf(source: string): ReturnType<typeof lower>["ast"] {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics, [], "the fixture lexes without a diagnostic");
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics, [], "the fixture parses without a diagnostic");
  const lowered = lower(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture lowers without a diagnostic");
  return lowered.ast;
}

/** The summary of a source text under a module path, emitted by `emitModuleSummary`. */
function summarize(source: string, path: string = PATH): Summary {
  return emitModuleSummary(astOf(source), { source, modulePath: path }).summary;
}

/** A deep copy of a value, so a test can compare against a value it captured before. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A computer that records the paths it was asked about, so "reused" can be proved. */
function countingComputer(): { readonly compute: SummaryComputer; readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    compute: (source, path) => {
      calls.push(path);
      return summarize(source, path);
    },
  };
}

/** The report's entry for one path. */
function entryFor(report: StaleDetectorReport, path: string): StaleDetectorReport["entries"][number] {
  const entry = report.entries.find((candidate) => candidate.path === path);
  assert.ok(entry !== undefined, `the report names ${path}`);
  return entry;
}

/** A verdict for a path, built the way `detectStaleSummaries` builds one. */
function verdictOf(entry: StaleDetectorEntry): StaleEntryVerdict {
  return classifyStaleSummary(entry);
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("summary: stale summary detector and forced recompute", () => {
  const cache = createSummaryCache({ store: memorySummaryCacheStore() });
  const { compute, calls } = countingComputer();
  const detector = createStaleSummaryDetector({ cache, compute });

  // The fixture summary is the summary of the fixture source: the cached summary the detector
  // is handed for a module whose file has not changed.
  assert.deepEqual(CACHED, summarize(SOURCE), "the fixture summary is the emitted summary");
  assert.equal(CACHED.source?.hash, summaryHash(SOURCE));
  cache.put(SOURCE, CACHED);

  // 1. A fresh entry is reused: no recompute, no call to the summary computer.
  const fresh = detector.run([{ path: PATH, source: SOURCE, summary: CACHED }]);
  assert.deepEqual(fresh.counts, { total: 1, fresh: 1, stale: 0, missing: 0, recomputed: 0 });
  assert.equal(entryFor(fresh, PATH).status, "fresh");
  assert.equal(entryFor(fresh, PATH).reason, "match");
  assert.equal(entryFor(fresh, PATH).reused, true);
  assert.equal(entryFor(fresh, PATH).recomputed, false);
  assert.deepEqual(fresh.plan, { forced: false, paths: [] });
  assert.deepEqual(calls, [], "a fresh entry costs no compute");

  // 2. An edited source is detected stale and recomputed through emitModuleSummary.
  assert.notEqual(contentHash(EDITED), contentHash(SOURCE), "one changed constant changes the hash");
  const stale = detector.run([{ path: PATH, source: EDITED, summary: CACHED }]);
  assert.deepEqual(stale.counts, { total: 1, fresh: 0, stale: 1, missing: 0, recomputed: 1 });
  const staleEntry = entryFor(stale, PATH);
  assert.equal(staleEntry.status, "stale");
  assert.equal(staleEntry.reason, "hash-mismatch");
  assert.equal(staleEntry.storedHash, summaryHash(SOURCE));
  assert.equal(staleEntry.currentHash, summaryHash(EDITED));
  assert.equal(staleEntry.reused, false);
  assert.equal(staleEntry.recomputed, true);
  assert.deepEqual(stale.plan, { forced: false, paths: [PATH] });
  assert.deepEqual(calls, [PATH], "the stale entry was recomputed once");
  const recomputed = summarize(EDITED);
  const lookup = cache.get(EDITED);
  assert.equal(lookup.hit, true, "the recomputed summary is in the cache under the new key");
  assert.deepEqual(lookup.hit ? lookup.summary : null, recomputed);
  assert.deepEqual(
    recomputed.items.filter((item) => item.kind === "const"),
    [{ kind: "const", name: "TAX_RATE", value: '"0.12"' }],
    "the recomputed summary describes the edited source, not the cached one",
  );
  assert.equal(
    cache.get(SOURCE).hit,
    true,
    "the old entry, keyed by the old hash, is still there and is not the entry of the new text",
  );

  // 3. Forced recompute ignores a fresh cache: the cache would hit, and it is bypassed.
  calls.length = 0;
  assert.equal(cache.get(SOURCE).hit, true, "the cache holds a fresh entry for this source");
  const forced = detector.run([{ path: PATH, source: SOURCE, summary: CACHED }], { force: true });
  assert.deepEqual(forced.counts, { total: 1, fresh: 1, stale: 0, missing: 0, recomputed: 1 });
  const forcedEntry = entryFor(forced, PATH);
  assert.equal(forcedEntry.status, "fresh", "the classification is the same: the source did not change");
  assert.equal(forcedEntry.reason, "match");
  assert.equal(forcedEntry.reused, false, "nothing was reused: the cache was ignored");
  assert.equal(forcedEntry.recomputed, true);
  assert.deepEqual(forced.plan, { forced: true, paths: [PATH] });
  assert.deepEqual(calls, [PATH], "the forced recompute called the summary computer");
  assert.deepEqual(forced.entries, [
    { ...forcedEntry },
  ]);
});

// ---------------------------------------------------------------------------------------------
// 2. Classification
// ---------------------------------------------------------------------------------------------

test("summary stale detector: a fresh, a stale and a missing entry are told apart", () => {
  const entries: StaleDetectorEntry[] = [
    { path: PATH, source: SOURCE, summary: CACHED },
    { path: OTHER_PATH, source: OTHER_SOURCE, summary: CACHED },
    { path: NOTE_PATH, source: NOTE_SOURCE },
  ];
  const report = detectStaleSummaries(entries);
  assert.deepEqual(report.counts, { total: 3, fresh: 1, stale: 1, missing: 1, recomputed: 0 });
  assert.deepEqual(
    report.entries.map((entry) => [entry.path, entry.status]),
    [
      [OTHER_PATH, "stale"],
      [PATH, "fresh"],
      [NOTE_PATH, "missing"],
    ],
    "the entries are sorted by path, whatever order they were given in",
  );
  assert.deepEqual(
    report.plan,
    { forced: false, paths: [OTHER_PATH, NOTE_PATH] },
    "the plan names the stale and the missing entry, in code-point order",
  );
});

test("summary stale detector: a summary without a source hash or of another version is stale", () => {
  const unhashed = classifyStaleSummary({ path: PATH, source: SOURCE, summary: UNHASHED });
  assert.equal(unhashed.status, "stale");
  assert.equal(unhashed.reason, "no-source-hash");
  assert.equal(unhashed.storedHash, null);
  assert.equal(unhashed.currentHash, summaryHash(SOURCE));
  assert.equal(unhashed.recompute, true);

  const otherVersion: Summary = { ...copy(CACHED), schemaVersion: CACHED.schemaVersion + 1 };
  const mismatch = classifyStaleSummary({ path: PATH, source: SOURCE, summary: otherVersion });
  assert.equal(mismatch.status, "stale");
  assert.equal(mismatch.reason, "schema-mismatch");
  assert.equal(mismatch.recompute, true);

  const missing = classifyStaleSummary({ path: PATH, source: SOURCE, summary: null });
  assert.equal(missing.status, "missing");
  assert.equal(missing.reason, "no-source-hash");
  assert.equal(missing.storedHash, null);
  assert.equal(missing.recompute, true);

  const omitted = classifyStaleSummary({ path: PATH, source: SOURCE });
  assert.deepEqual(omitted, missing, "an absent summary is a missing entry");
});

test("summary stale detector: the comparison is on the hash, not on the path", () => {
  const elsewhere = classifyStaleSummary({ path: OTHER_PATH, source: SOURCE, summary: CACHED });
  assert.equal(elsewhere.status, "fresh", "the same text under another path is the same summary");
  const samePath = classifyStaleSummary({ path: PATH, source: EDITED, summary: CACHED });
  assert.equal(samePath.status, "stale", "the same path with other text is a stale summary");
});

// ---------------------------------------------------------------------------------------------
// 3. The recompute plan
// ---------------------------------------------------------------------------------------------

test("summary stale detector: the plan names each path to recompute once, in code-point order", () => {
  const verdicts = [
    verdictOf({ path: "b.setu", source: SOURCE, summary: CACHED }),
    verdictOf({ path: "a.setu", source: EDITED, summary: CACHED }),
    verdictOf({ path: "c.setu", source: OTHER_SOURCE }),
  ];
  assert.deepEqual(planSummaryRecompute(verdicts), { forced: false, paths: ["a.setu", "c.setu"] });
  assert.deepEqual(planSummaryRecompute(verdicts, { force: true }), {
    forced: true,
    paths: ["a.setu", "b.setu", "c.setu"],
  });
  assert.deepEqual(planSummaryRecompute([]), { forced: false, paths: [] });
});

test("summary stale detector: a forced detection names every entry and recomputes nothing yet", () => {
  const report = detectStaleSummaries(
    [
      { path: PATH, source: SOURCE, summary: CACHED },
      { path: OTHER_PATH, source: OTHER_SOURCE },
    ],
    { force: true },
  );
  assert.equal(report.forced, true);
  assert.deepEqual(report.plan, { forced: true, paths: [OTHER_PATH, PATH] });
  assert.deepEqual(report.counts, { total: 2, fresh: 1, stale: 0, missing: 1, recomputed: 0 });
  assert.deepEqual(
    report.entries.map((entry) => entry.recomputed),
    [false, false],
    "a detection computes nothing; only a run does",
  );
});

// ---------------------------------------------------------------------------------------------
// 4. The report
// ---------------------------------------------------------------------------------------------

test("summary stale detector: the report is the same whatever order the entries arrive in", () => {
  const entries: StaleDetectorEntry[] = [
    { path: PATH, source: SOURCE, summary: CACHED },
    { path: OTHER_PATH, source: OTHER_SOURCE, summary: CACHED },
    { path: NOTE_PATH, source: NOTE_SOURCE },
  ];
  const forward = detectStaleSummaries(entries);
  const backward = detectStaleSummaries([...entries].reverse());
  assert.deepEqual(forward, backward);
  assert.deepEqual(JSON.stringify(forward), JSON.stringify(backward));
  assert.deepEqual(
    forward.entries.map((entry) => entry.path),
    [...forward.entries.map((entry) => entry.path)].sort(),
  );
});

test("summary stale detector: the report carries counts and nothing that varies between runs", () => {
  const report = detectStaleSummaries([
    { path: PATH, source: SOURCE, summary: CACHED },
    { path: OTHER_PATH, source: OTHER_SOURCE, summary: CACHED },
    { path: NOTE_PATH, source: NOTE_SOURCE },
  ]);
  assert.deepEqual(report.counts, { total: 3, fresh: 1, stale: 1, missing: 1, recomputed: 0 });
  assert.deepEqual(Object.keys(report).sort(), ["counts", "entries", "forced", "plan"]);
  assert.deepEqual(Object.keys(report.counts).sort(), [
    "fresh",
    "missing",
    "recomputed",
    "stale",
    "total",
  ]);
  for (const entry of report.entries) {
    assert.deepEqual(Object.keys(entry).sort(), [
      "currentHash",
      "path",
      "reason",
      "recompute",
      "recomputed",
      "reused",
      "status",
      "storedHash",
    ]);
  }
  const text = JSON.stringify(report);
  assert.equal(/\d{4}-\d{2}-\d{2}T/.test(text), false, "no timestamp in the report");
  assert.equal(text.includes(String(Date.now()).slice(0, 8)), false, "no clock reading in the report");
});

// ---------------------------------------------------------------------------------------------
// 5. The detector over the cache
// ---------------------------------------------------------------------------------------------

test("summary stale detector: a run leaves the cache covering every entry", () => {
  const cache = createSummaryCache({ store: memorySummaryCacheStore() });
  const { compute, calls } = countingComputer();
  const detector = createStaleSummaryDetector({ cache, compute });

  const report = detector.run([
    { path: PATH, source: SOURCE, summary: CACHED },
    { path: OTHER_PATH, source: OTHER_SOURCE },
    { path: NOTE_PATH, source: NOTE_SOURCE, summary: CACHED },
  ]);
  assert.deepEqual(report.counts, { total: 3, fresh: 1, stale: 1, missing: 1, recomputed: 2 });
  assert.deepEqual(calls, [OTHER_PATH, NOTE_PATH], "only the plan was computed, in plan order");
  assert.equal(cache.get(SOURCE).hit, true, "the fresh summary was seeded into the store");
  assert.equal(cache.get(OTHER_SOURCE).hit, true, "the recomputed summary is in the store");
  const otherLookup = cache.get(OTHER_SOURCE);
  assert.deepEqual(
    otherLookup.hit ? otherLookup.summary : null,
    summarize(OTHER_SOURCE, OTHER_PATH),
    "the recomputed summary is the summary of the source it was computed from",
  );
  assert.equal(cache.get(NOTE_SOURCE).hit, true);
  assert.equal(detector.detect([{ path: PATH, source: SOURCE, summary: CACHED }]).counts.recomputed, 0);
  assert.equal(calls.length, 2, "detect computes nothing");
});

test("summary stale detector: a second run over the recomputed entries recomputes nothing", () => {
  const cache = createSummaryCache({ store: memorySummaryCacheStore() });
  const { compute, calls } = countingComputer();
  const detector = createStaleSummaryDetector({ cache, compute });
  const first = detector.run([{ path: PATH, source: EDITED, summary: CACHED }]);
  assert.equal(first.counts.recomputed, 1);
  const lookup = cache.get(EDITED);
  assert.equal(lookup.hit, true);
  const second = detector.run([
    { path: PATH, source: EDITED, summary: lookup.hit ? lookup.summary : null },
  ]);
  assert.deepEqual(second.counts, { total: 1, fresh: 1, stale: 0, missing: 0, recomputed: 0 });
  assert.equal(calls.length, 1, "the recomputed summary is reused on the next run");
});

test("summary stale detector: a directory store is shared between two caches", () => {
  const directory = join(SCRATCH, "cache");
  const one = createSummaryCache({ store: directorySummaryCacheStore(directory) });
  const two = createSummaryCache({ store: directorySummaryCacheStore(directory) });
  const first = createStaleSummaryDetector({ cache: one, compute: defaultSummaryComputer });
  const second = createStaleSummaryDetector({ cache: two, compute: defaultSummaryComputer });
  const report = first.run([{ path: PATH, source: SOURCE, summary: CACHED }]);
  assert.deepEqual(report.counts, { total: 1, fresh: 1, stale: 0, missing: 0, recomputed: 0 });
  const lookup = two.get(SOURCE);
  assert.equal(lookup.hit, true, "the seeded entry is on disk under the content hash");
  assert.deepEqual(lookup.hit ? lookup.summary : null, CACHED);
  const forced = second.run([{ path: PATH, source: SOURCE, summary: CACHED }], { force: true });
  assert.deepEqual(forced.counts, { total: 1, fresh: 1, stale: 0, missing: 0, recomputed: 1 });
});

test("summary stale detector: a forced detector is forced on every run, and a run can turn it off", () => {
  const cache = createSummaryCache({ store: memorySummaryCacheStore() });
  const { compute, calls } = countingComputer();
  const detector = createStaleSummaryDetector({ cache, compute, force: true });
  assert.equal(detector.force, true);
  const forced = detector.run([{ path: PATH, source: SOURCE, summary: CACHED }]);
  assert.equal(forced.forced, true);
  assert.equal(forced.counts.recomputed, 1);
  const relaxed = detector.run([{ path: PATH, source: SOURCE, summary: CACHED }], { force: false });
  assert.equal(relaxed.forced, false);
  assert.equal(relaxed.counts.recomputed, 0);
  assert.equal(relaxed.entries[0]?.reused, true);
  assert.equal(calls.length, 1);
});

test("summary stale detector: the default computer is emitModuleSummary over the source", () => {
  assert.deepEqual(defaultSummaryComputer(SOURCE, PATH), CACHED);
  assert.deepEqual(defaultSummaryComputer(EDITED, PATH), summarize(EDITED));
  assert.equal(defaultSummaryComputer(SOURCE, PATH).source?.hash, summaryHash(SOURCE));
});

test("summary stale detector: a summary of another format version is stale and recomputed", () => {
  const cache = createSummaryCache({ store: memorySummaryCacheStore(), schemaVersion: 2 });
  const detector = createStaleSummaryDetector({ cache, compute: defaultSummaryComputer });
  assert.equal(detector.schemaVersion, 2);
  const entry = { path: PATH, source: SOURCE, summary: CACHED };
  const detection = detector.detect([entry]);
  assert.equal(detection.entries[0]?.status, "stale", "a v1 summary is stale in a v2 cache");
  assert.equal(detection.entries[0]?.reason, "schema-mismatch");
  assert.deepEqual(detection.plan, { forced: false, paths: [PATH] });
  assert.throws(
    () => detector.run([entry]),
    /format version/,
    "the cache refuses a summary the default computer emitted for the current format version",
  );
  // A computer that emits the cache's own format version is what a v2 cache needs.
  const versioned: SummaryComputer = (source, path) => ({
    ...summarize(source, path),
    schemaVersion: 2,
  });
  const report = createStaleSummaryDetector({ cache, compute: versioned }).run([entry]);
  assert.deepEqual(report.counts, { total: 1, fresh: 0, stale: 1, missing: 0, recomputed: 1 });
  assert.equal(cache.get(SOURCE).hit, true);
});

// ---------------------------------------------------------------------------------------------
// 6. The refusals
// ---------------------------------------------------------------------------------------------

test("summary stale detector: a duplicate path, an empty path and a non-string source are refused", () => {
  assert.throws(
    () =>
      detectStaleSummaries([
        { path: PATH, source: SOURCE, summary: CACHED },
        { path: PATH, source: EDITED, summary: CACHED },
      ]),
    /twice/,
  );
  assert.throws(() => classifyStaleSummary({ path: "", source: SOURCE, summary: CACHED }), /non-empty path/);
  assert.throws(
    () =>
      classifyStaleSummary({
        path: PATH,
        source: 7 as unknown as string,
        summary: CACHED,
      }),
    /must be a string/,
  );
});

// ---------------------------------------------------------------------------------------------
// 7. No global state
// ---------------------------------------------------------------------------------------------

test("summary stale detector: two detectors over two caches do not see each other", () => {
  const storeOne: SummaryCacheStore = memorySummaryCacheStore();
  const storeTwo: SummaryCacheStore = memorySummaryCacheStore();
  const cacheOne: SummaryCache = createSummaryCache({ store: storeOne });
  const cacheTwo: SummaryCache = createSummaryCache({ store: storeTwo });
  const one = createStaleSummaryDetector({ cache: cacheOne, compute: defaultSummaryComputer });
  const two = createStaleSummaryDetector({ cache: cacheTwo, compute: defaultSummaryComputer });
  one.run([{ path: PATH, source: SOURCE, summary: CACHED }]);
  assert.equal(cacheOne.get(SOURCE).hit, true);
  assert.equal(cacheTwo.get(SOURCE).hit, false, "the second cache was not touched");
  assert.equal(two.cache, cacheTwo);
  assert.equal(one.cache, cacheOne);
  assert.equal(storeTwo.keys().length, 0);
});
