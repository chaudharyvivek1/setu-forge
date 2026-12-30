/** WP-041 acceptance test — the module summary cache, the content hash and the stale-summary
 * detector.
 *
 * Plan: OVR-008 (the module summary, "a compact JSON description of a module that an agent reads
 * instead of the source file"), OVR-009 ("A 40-line JSON description replaces a 600-line file"),
 * LONG-011 / stale-cache.md ("A cache is only as good as its key ... the hash is computed from the
 * content, not from a timestamp or a path ... change one byte, the hash must change"), LONG-027 /
 * stale-summary-detector.md ("A module summary is trusted only when its source hash matches the
 * file on disk ... if the file changed, the summary is recomputed, not reused").
 * Work package: WP-041 (WP-040 owns the format and the emitter; this package owns the cache, the
 * content hash and the stale-summary detector).
 *
 * The fixtures live in tests/fixtures/summary-cache/:
 *   - `billing-ledger.setu` — the source text the cache keys on: two fns, a struct, an enum, two
 *     type aliases, a constant and an import;
 *   - `billing-ledger.cache-entry.json` — the exact bytes the cache must store for that source:
 *     the schema version, the key `v1-<hash>`, the `sha256:` source hash and the summary, so the
 *     file pins the key derivation, the hash and the entry shape together.
 *
 * Sections of the acceptance test:
 *   1. "summary: cache and content hash" — the acceptance test itself: a hit returns the cached
 *      summary without recomputing, a changed source invalidates it and the stale detector fires,
 *      and the hash is deterministic and matches `emitModuleSummary`'s `source` hash;
 *   2. the content hash and the cache key: hex, determinism, one-byte mutation, the key's two
 *      halves, the refusals;
 *   3. the stale-summary detector: match, hash-mismatch, no-source-hash, schema-mismatch, and the
 *      fact that the comparison is on the hash and not on a path;
 *   4. the stores: the Map and the directory, the refusals, a corrupt file;
 *   5. the entry format: fixed key order, round trip, no timestamp, what parses and what does not;
 *   6. the cache API: put, get, invalidate, clear, recompute, getOrCompute, schema versions;
 *   7. no global state and deterministic bytes.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import {
  SUMMARY_CACHE_FILE_SUFFIX,
  cacheKeyForSource,
  contentHash,
  createSummaryCache,
  detectStaleSummary,
  directorySummaryCacheStore,
  isStaleSummary,
  memorySummaryCacheStore,
  parseSummaryCacheEntry,
  serializeSummaryCacheEntry,
  summaryCacheKey,
  summaryHash,
  type SummaryCacheEntry,
  type SummaryCacheStore,
  type StaleSummaryVerdict,
} from "../../process/summary/cache.js";
import { emitModuleSummary, hashSource } from "../../process/summary/emit.js";
import {
  SUMMARY_HASH_PREFIX,
  SUMMARY_SCHEMA_VERSION,
  type Summary,
} from "../../process/summary/format.js";

/** The compiled test runs from dist/tests/summary, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "summary-cache");

/** The module path the fixture summary names. */
const MODULE_PATH = "src/billing/ledger.setu";

/** The fixture's source text and the cache entry it must produce. */
const fixtureSource = readFileSync(join(FIXTURES, "billing-ledger.setu"), "utf8");
const fixtureEntryText = readFileSync(join(FIXTURES, "billing-ledger.cache-entry.json"), "utf8");
const fixtureEntry = JSON.parse(fixtureEntryText) as SummaryCacheEntry;

/** The same fixture source with one constant changed: the shape is the same, the hash is not. */
const changedSource = fixtureSource.replace('const CURRENCY = "INR"', 'const CURRENCY = "USD"');

/** A scratch directory the directory-store tests write into; removed when the file is done. */
const SCRATCH = mkdtempSync(join(tmpdir(), "setu-summary-cache-"));
let scratchCount = 0;

/** A fresh, empty directory under the scratch root, one per test that writes files. */
function scratchDirectory(): string {
  scratchCount += 1;
  return join(SCRATCH, `cache-${scratchCount}`);
}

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

/** The summary of a source text, emitted with the text and the module path. */
function summarize(source: string): Summary {
  return emitModuleSummary(astOf(source), { source, modulePath: MODULE_PATH }).summary;
}

/** A deep copy of a value, so a test can compare against a value it captured before. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A compute function that counts how often the cache called it. */
function countingCompute(): { compute: (source: string) => Summary; calls: () => number } {
  let calls = 0;
  return {
    compute: (source: string): Summary => {
      calls += 1;
      return summarize(source);
    },
    calls: () => calls,
  };
}

/** A store that refuses nothing and can be inspected, so a test can seed an entry by hand. */
function seededStore(entries: readonly (readonly [string, string])[]): SummaryCacheStore {
  return memorySummaryCacheStore(entries);
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("summary: cache and content hash", () => {
  // The hash is deterministic, and it is the hash the summary carries.
  assert.equal(contentHash(fixtureSource), contentHash(fixtureSource), "the hash is deterministic");
  assert.equal(summaryHash(fixtureSource), hashSource(fixtureSource), "the hash is the emitter's");
  assert.equal(
    summaryHash(fixtureSource),
    `${SUMMARY_HASH_PREFIX}${contentHash(fixtureSource)}`,
    "the summary hash is the content hash with the sha256: prefix",
  );
  assert.equal(
    fixtureEntry.summary.source?.hash,
    summaryHash(fixtureSource),
    "the summary's source.hash is the content hash of the fixture",
  );

  // The key is the content hash under the summary format version.
  assert.equal(
    fixtureEntry.key,
    summaryCacheKey(contentHash(fixtureSource)),
    "the key is the content hash under the format version",
  );
  assert.equal(fixtureEntry.key, `v${SUMMARY_SCHEMA_VERSION}-${contentHash(fixtureSource)}`);

  // A hit returns the cached summary and does not recompute.
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store });
  const counter = countingCompute();

  const first = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(first.computed, true, "the first lookup computes");
  assert.equal(first.reason, "missing", "the first lookup missed");
  assert.equal(counter.calls(), 1, "the compute function ran once");
  assert.deepEqual(first.summary, fixtureEntry.summary, "the summary is the fixture's summary");
  assert.equal(first.key, fixtureEntry.key);
  assert.equal(first.sourceHash, summaryHash(fixtureSource));

  const second = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(second.computed, false, "the second lookup is a hit");
  assert.equal(second.reason, null, "a hit has no miss reason");
  assert.equal(counter.calls(), 1, "the compute function did not run again");
  assert.deepEqual(second.summary, first.summary, "the hit returns the cached summary");

  const hit = cache.get(fixtureSource);
  assert.equal(hit.hit, true, "get is a hit");
  if (hit.hit) assert.deepEqual(hit.summary, fixtureEntry.summary);

  // The stored bytes are the fixture's bytes: key, hash, entry shape and summary all pinned.
  assert.deepEqual(store.keys(), [fixtureEntry.key], "the entry is stored under its key");
  assert.equal(store.read(fixtureEntry.key), fixtureEntryText, "the stored entry is the fixture");

  // A changed source invalidates the entry, and the stale detector fires.
  assert.notEqual(changedSource, fixtureSource, "the changed source differs by a byte");
  assert.notEqual(
    contentHash(changedSource),
    contentHash(fixtureSource),
    "one changed byte changes the hash",
  );

  const miss = cache.get(changedSource);
  assert.equal(miss.hit, false, "the changed source is not a hit");
  if (!miss.hit) assert.equal(miss.reason, "missing", "the changed source keys a new entry");
  assert.notEqual(miss.key, fixtureEntry.key, "the changed source has another key");

  const verdict = detectStaleSummary(fixtureEntry.summary, changedSource);
  assert.equal(verdict.stale, true, "the stale-summary detector fires");
  assert.equal(verdict.reason, "hash-mismatch");
  assert.equal(verdict.storedHash, summaryHash(fixtureSource), "the verdict names the old hash");
  assert.equal(verdict.currentHash, summaryHash(changedSource), "the verdict names the new hash");
  assert.equal(cache.isStale(fixtureEntry.summary, changedSource), true);
  assert.equal(cache.isStale(fixtureEntry.summary, fixtureSource), false);

  const recomputed = cache.getOrCompute(changedSource, counter.compute);
  assert.equal(recomputed.computed, true, "the changed source is recomputed, not reused");
  assert.equal(counter.calls(), 2, "the compute function ran again");
  assert.equal(recomputed.sourceHash, summaryHash(changedSource));
  assert.notEqual(recomputed.key, fixtureEntry.key, "the new summary is under a new key");
  assert.deepEqual(cache.get(changedSource), {
    hit: true,
    key: recomputed.key,
    sourceHash: recomputed.sourceHash,
    summary: recomputed.summary,
  });

  // The entry for the old source is still fresh for the old source.
  const old = cache.get(fixtureSource);
  assert.equal(old.hit, true, "the old entry still answers for the old text");

  // A stale entry under the key of the changed source is refused, and the cache recomputes.
  const staleEntry: SummaryCacheEntry = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    key: cache.keyFor(changedSource),
    sourceHash: summaryHash(fixtureSource),
    summary: fixtureEntry.summary,
  };
  const staleStore = seededStore([[staleEntry.key, serializeSummaryCacheEntry(staleEntry)]]);
  const staleCache = createSummaryCache({ store: staleStore });
  const staleLookup = staleCache.get(changedSource);
  assert.equal(staleLookup.hit, false, "a stale entry is not a hit");
  if (!staleLookup.hit) assert.equal(staleLookup.reason, "stale", "the stale detector fires");

  const staleCounter = countingCompute();
  const refreshed = staleCache.getOrCompute(changedSource, staleCounter.compute);
  assert.equal(refreshed.computed, true, "a stale entry is recomputed rather than reused");
  assert.equal(refreshed.reason, "stale", "the recompute reports the stale entry");
  assert.equal(staleCounter.calls(), 1);
  assert.equal(refreshed.sourceHash, summaryHash(changedSource));
  assert.deepEqual(
    refreshed.summary,
    summarize(changedSource),
    "the recomputed summary describes the changed source",
  );
});

// ---------------------------------------------------------------------------------------------
// 2. The content hash and the cache key
// ---------------------------------------------------------------------------------------------

test("summary cache: the content hash is the sha256 of the UTF-8 text as 64 hex digits", () => {
  const hash = contentHash(fixtureSource);
  assert.equal(hash.length, 64);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(
    hash,
    createHash("sha256").update(Buffer.from(fixtureSource, "utf8")).digest("hex"),
    "the hash is the sha256 of the UTF-8 bytes",
  );

  const hindi = "// नमस्ते — ledger\nmodule ledger\n";
  assert.equal(
    contentHash(hindi),
    createHash("sha256").update(Buffer.from(hindi, "utf8")).digest("hex"),
    "non-ASCII text is hashed as UTF-8",
  );
  assert.notEqual(contentHash(hindi), contentHash(Buffer.from(hindi, "utf8").toString("latin1")));
});

test("summary cache: the hash is deterministic and one changed byte changes it", () => {
  const text = "module a\n\nfn f() -> int {\n  return 1\n}\n";
  assert.equal(contentHash(text), contentHash(text), "the same text hashes the same way");

  const base = contentHash(text);
  const seen = new Set<string>();
  for (let index = 0; index < text.length; index += 1) {
    const mutated = `${text.slice(0, index)}\u00a7${text.slice(index + 1)}`;
    const hash = contentHash(mutated);
    assert.notEqual(hash, base, `the byte at ${index} is covered by the hash`);
    seen.add(hash);
  }
  assert.equal(seen.size, text.length, "every single-byte mutation gives a different hash");

  assert.notEqual(contentHash(`${text} `), base, "a trailing byte changes the hash");
  assert.notEqual(contentHash(""), contentHash(" "), "an empty text is not a space");
  assert.equal(contentHash(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});

test("summary cache: the summary hash is the content hash in the sha256: form", () => {
  assert.equal(summaryHash(fixtureSource), `${SUMMARY_HASH_PREFIX}${contentHash(fixtureSource)}`);
  assert.equal(summaryHash(fixtureSource), hashSource(fixtureSource), "the emitter writes this hash");
  assert.match(summaryHash(fixtureSource), /^sha256:[0-9a-f]{64}$/);
  assert.equal(summaryHash(changedSource), hashSource(changedSource));
  assert.notEqual(summaryHash(changedSource), summaryHash(fixtureSource));
});

test("summary cache: the cache key is the content hash under the summary format version", () => {
  const hex = contentHash(fixtureSource);
  assert.equal(cacheKeyForSource(fixtureSource), `v${SUMMARY_SCHEMA_VERSION}-${hex}`);
  assert.equal(summaryCacheKey(hex), cacheKeyForSource(fixtureSource));
  assert.equal(
    summaryCacheKey(hex, 1),
    summaryCacheKey(hex, 1),
    "the same hash and version give the same key",
  );
  assert.notEqual(summaryCacheKey(hex, 1), summaryCacheKey(hex, 2), "a version bump changes the key");
  assert.notEqual(
    cacheKeyForSource(fixtureSource),
    cacheKeyForSource(changedSource),
    "a changed source keys another entry",
  );
  assert.equal(
    summaryCacheKey(hex, SUMMARY_SCHEMA_VERSION),
    cacheKeyForSource(fixtureSource),
    "the default version is the summary schema version",
  );

  // A key is a file-name-safe token: no path, no separator, no dot-dot.
  const key = cacheKeyForSource(fixtureSource);
  assert.match(key, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
  assert.equal(key.includes("/"), false);
  assert.equal(key.includes("\\"), false);
  assert.equal(key.startsWith("."), false);
});

test("summary cache: a key accepts the prefixed hash and upper case", () => {
  const hex = contentHash(fixtureSource);
  assert.equal(summaryCacheKey(`${SUMMARY_HASH_PREFIX}${hex}`), summaryCacheKey(hex));
  assert.equal(summaryCacheKey(hex.toUpperCase()), summaryCacheKey(hex));
  assert.equal(summaryCacheKey(summaryHash(fixtureSource)), summaryCacheKey(hex));
});

test("summary cache: a hash that is not a sha256 digest is refused", () => {
  for (const bad of ["", "abc", "sha256:", "sha256:zz", "g".repeat(64), "0".repeat(63), "0".repeat(65)]) {
    assert.throws(
      () => summaryCacheKey(bad),
      RangeError,
      `summaryCacheKey(${JSON.stringify(bad)}) must be refused`,
    );
  }
  assert.throws(() => summaryCacheKey(contentHash("x"), 1.5), RangeError);
  assert.throws(() => summaryCacheKey(contentHash("x"), -1), RangeError);
  assert.throws(() => summaryCacheKey(contentHash("x"), Number.NaN), RangeError);
});

// ---------------------------------------------------------------------------------------------
// 3. The stale-summary detector
// ---------------------------------------------------------------------------------------------

test("summary cache: a summary whose source hash matches the source is fresh", () => {
  const summary = summarize(fixtureSource);
  const verdict = detectStaleSummary(summary, fixtureSource);
  assert.deepEqual(verdict, {
    stale: false,
    reason: "match",
    storedHash: summaryHash(fixtureSource),
    currentHash: summaryHash(fixtureSource),
  });
  assert.equal(isStaleSummary(summary, fixtureSource), false);
  assert.equal(detectStaleSummary(summary, fixtureSource, SUMMARY_SCHEMA_VERSION).stale, false);
});

test("summary cache: a changed source makes the summary stale", () => {
  const summary = summarize(fixtureSource);
  const verdict: StaleSummaryVerdict = detectStaleSummary(summary, changedSource);
  assert.equal(verdict.stale, true);
  assert.equal(verdict.reason, "hash-mismatch");
  assert.equal(verdict.storedHash, hashSource(fixtureSource));
  assert.equal(verdict.currentHash, hashSource(changedSource));
  assert.equal(isStaleSummary(summary, changedSource), true);

  // The change may be a single character in a comment: the hash covers the whole text.
  const comment = fixtureSource.replace("// Billing", "// Blling");
  assert.notEqual(comment, fixtureSource);
  assert.equal(isStaleSummary(summary, comment), true, "a comment edit is a changed source");
  assert.equal(detectStaleSummary(summary, comment).reason, "hash-mismatch");
});

test("summary cache: a summary without a source hash is stale", () => {
  const noSource = emitModuleSummary(astOf(fixtureSource), { modulePath: MODULE_PATH }).summary;
  assert.equal(noSource.source, null, "a summary emitted without the text carries no hash");
  assert.equal(isStaleSummary(noSource, fixtureSource), true);
  assert.deepEqual(detectStaleSummary(noSource, fixtureSource), {
    stale: true,
    reason: "no-source-hash",
    storedHash: null,
    currentHash: summaryHash(fixtureSource),
  });

  assert.equal(isStaleSummary(null, fixtureSource), true, "no summary is stale");
  assert.equal(isStaleSummary(undefined, fixtureSource), true, "no summary is stale");
  assert.equal(detectStaleSummary(null, fixtureSource).reason, "no-source-hash");
});

test("summary cache: a summary of another format version is stale", () => {
  const summary = summarize(fixtureSource);
  const future: Summary = { ...summary, schemaVersion: SUMMARY_SCHEMA_VERSION + 1 };
  const verdict = detectStaleSummary(future, fixtureSource);
  assert.equal(verdict.stale, true);
  assert.equal(verdict.reason, "schema-mismatch");
  assert.equal(isStaleSummary(future, fixtureSource), true);
  assert.equal(isStaleSummary(summary, fixtureSource, SUMMARY_SCHEMA_VERSION + 1), true);
});

test("summary cache: the detector compares hashes, not paths or timestamps", () => {
  const summary = summarize(fixtureSource);

  // The same text under another module path has the same source hash: not stale.
  const elsewhere = emitModuleSummary(astOf(fixtureSource), {
    source: fixtureSource,
    modulePath: "src/other/ledger.setu",
  }).summary;
  assert.notEqual(elsewhere.module.path, summary.module.path);
  assert.equal(elsewhere.source?.hash, summary.source?.hash);
  assert.equal(isStaleSummary(summary, fixtureSource), false);
  assert.equal(isStaleSummary(elsewhere, fixtureSource), false);

  // A summary that names the same path but another hash is stale.
  const otherText = `${fixtureSource}\n// trailing comment\n`;
  assert.equal(isStaleSummary(summary, otherText), true, "the path does not make a summary fresh");

  // The verdict never carries a path or a time: it is the two hashes and a reason.
  const verdict = detectStaleSummary(summary, fixtureSource);
  assert.deepEqual(Object.keys(verdict).sort(), ["currentHash", "reason", "stale", "storedHash"]);
});

test("summary cache: the cache applies the stale check to its own entries", () => {
  const cache = createSummaryCache({ store: memorySummaryCacheStore() });
  const summary = summarize(fixtureSource);
  assert.equal(cache.isStale(summary, fixtureSource), false);
  assert.equal(cache.isStale(summary, changedSource), true);
  assert.equal(cache.isStale(null, fixtureSource), true, "no summary is stale");

  // The detector the cache uses is the one the module exports.
  assert.equal(
    cache.isStale(summary, changedSource),
    isStaleSummary(summary, changedSource, cache.schemaVersion),
  );
});

// ---------------------------------------------------------------------------------------------
// 4. The stores
// ---------------------------------------------------------------------------------------------

test("summary cache: the memory store keeps entries in a map", () => {
  const store = memorySummaryCacheStore();
  assert.equal(store.read("v1-a"), undefined, "an absent key is undefined");
  assert.deepEqual(store.keys(), []);

  store.write("v1-b", "second");
  store.write("v1-a", "first");
  assert.equal(store.read("v1-a"), "first");
  assert.equal(store.read("v1-b"), "second");
  assert.deepEqual(store.keys(), ["v1-a", "v1-b"], "keys are sorted");
  assert.equal(store.remove("v1-a"), true);
  assert.equal(store.remove("v1-a"), false, "removing twice removes nothing the second time");
  assert.equal(store.read("v1-a"), undefined);
  assert.deepEqual(store.keys(), ["v1-b"]);

  const seeded = memorySummaryCacheStore([["v1-x", "seeded"]]);
  assert.equal(seeded.read("v1-x"), "seeded");
  assert.equal(seeded.remove("v1-x"), true);
});

test("summary cache: the directory store keeps one file per key", () => {
  const directory = scratchDirectory();
  const store = directorySummaryCacheStore(directory);

  assert.equal(store.read("v1-a"), undefined, "a directory that does not exist is empty");
  assert.deepEqual(store.keys(), []);

  store.write("v1-a", "first\n");
  store.write("v1-b", "second\n");
  assert.equal(store.read("v1-a"), "first\n");
  assert.equal(store.read("v1-b"), "second\n");
  assert.deepEqual(store.keys(), ["v1-a", "v1-b"]);
  assert.deepEqual(
    readdirSync(directory).sort(),
    [`v1-a${SUMMARY_CACHE_FILE_SUFFIX}`, `v1-b${SUMMARY_CACHE_FILE_SUFFIX}`],
    "the key is the file name and the suffix is .json",
  );
  assert.equal(readFileSync(join(directory, `v1-a${SUMMARY_CACHE_FILE_SUFFIX}`), "utf8"), "first\n");

  // A rewrite replaces the entry and leaves no temporary file behind.
  store.write("v1-a", "rewritten\n");
  assert.equal(store.read("v1-a"), "rewritten\n");
  assert.deepEqual(store.keys(), ["v1-a", "v1-b"], "no temporary file is left behind");

  assert.equal(store.remove("v1-a"), true);
  assert.equal(store.remove("v1-a"), false);
  assert.equal(store.read("v1-a"), undefined);
  assert.deepEqual(store.keys(), ["v1-b"]);
});

test("summary cache: a key that is not file-name-safe is refused by both stores", () => {
  const memory = memorySummaryCacheStore();
  const directory = directorySummaryCacheStore(scratchDirectory());

  for (const bad of ["../escape", "a/b", "a\\b", "", ".hidden", "with space", "v1-x\n"]) {
    for (const store of [memory, directory]) {
      assert.throws(() => store.write(bad, "x"), RangeError, `write(${JSON.stringify(bad)})`);
      assert.throws(() => store.read(bad), RangeError, `read(${JSON.stringify(bad)})`);
      assert.throws(() => store.remove(bad), RangeError, `remove(${JSON.stringify(bad)})`);
    }
  }
  assert.throws(() => memorySummaryCacheStore([["../escape", "x"]]), RangeError, "a seeded key too");
  assert.deepEqual(directory.keys(), [], "nothing was written outside the store");
});

test("summary cache: a directory store shares entries with a second cache over the same path", () => {
  const directory = scratchDirectory();
  const counter = countingCompute();

  const writer = createSummaryCache({ store: directorySummaryCacheStore(directory) });
  const first = writer.getOrCompute(fixtureSource, counter.compute);
  assert.equal(first.computed, true);

  const reader = createSummaryCache({ store: directorySummaryCacheStore(directory) });
  const second = reader.getOrCompute(fixtureSource, counter.compute);
  assert.equal(second.computed, false, "the entry written by the first cache is a hit");
  assert.equal(counter.calls(), 1);
  assert.deepEqual(second.summary, first.summary);
  assert.equal(
    readFileSync(join(directory, `${fixtureEntry.key}${SUMMARY_CACHE_FILE_SUFFIX}`), "utf8"),
    fixtureEntryText,
    "the file on disk is the fixture entry",
  );
});

test("summary cache: a cache file that is not an entry is a miss, not a crash", () => {
  const directory = scratchDirectory();
  const store = directorySummaryCacheStore(directory);
  const cache = createSummaryCache({ store });
  const key = cache.keyFor(fixtureSource);

  store.write(key, "{not json at all");
  const corrupt = cache.get(fixtureSource);
  assert.equal(corrupt.hit, false);
  if (!corrupt.hit) assert.equal(corrupt.reason, "corrupt");

  // A file that is JSON but not an entry is corrupt too.
  store.write(key, JSON.stringify({ schemaVersion: 1, key, sourceHash: "not-a-hash", summary: {} }));
  const wrongShape = cache.get(fixtureSource);
  assert.equal(wrongShape.hit, false);
  if (!wrongShape.hit) assert.equal(wrongShape.reason, "corrupt");

  // A miss recomputes and overwrites the corrupt entry.
  const counter = countingCompute();
  const resolution = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(resolution.computed, true);
  assert.equal(resolution.reason, "corrupt");
  assert.equal(store.read(key), fixtureEntryText, "the recomputed entry replaced the corrupt file");
});

// ---------------------------------------------------------------------------------------------
// 5. The entry format
// ---------------------------------------------------------------------------------------------

test("summary cache: an entry round-trips through its serialised form", () => {
  const entry: SummaryCacheEntry = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    key: cacheKeyForSource(fixtureSource),
    sourceHash: summaryHash(fixtureSource),
    summary: summarize(fixtureSource),
  };
  const text = serializeSummaryCacheEntry(entry);
  assert.deepEqual(parseSummaryCacheEntry(text), entry);
  assert.equal(text, fixtureEntryText, "the fixture pins the bytes of this entry");
  assert.equal(text.endsWith("\n"), true, "the entry ends with a newline");
  assert.equal(serializeSummaryCacheEntry(entry), text, "the same entry gives the same bytes");
});

test("summary cache: an entry serialises with a fixed key order and no timestamp", () => {
  const entry: SummaryCacheEntry = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    key: cacheKeyForSource(fixtureSource),
    sourceHash: summaryHash(fixtureSource),
    summary: summarize(fixtureSource),
  };
  const text = serializeSummaryCacheEntry(entry);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsed), ["schemaVersion", "key", "sourceHash", "summary"]);

  const lines = text.split("\n");
  assert.equal(lines[1], `  "schemaVersion": ${SUMMARY_SCHEMA_VERSION},`);
  assert.equal(lines[2], `  "key": ${JSON.stringify(entry.key)},`);
  assert.equal(lines[3], `  "sourceHash": ${JSON.stringify(entry.sourceHash)},`);
  assert.equal(lines[4], '  "summary": {');

  // LONG-011: the entry is keyed by content, never by a time. Nothing in it is a date.
  for (const word of ["mtime", "timestamp", "createdAt", "updatedAt", "time", "date"]) {
    assert.equal(text.includes(`"${word}"`), false, `the entry carries no ${word}`);
  }
  assert.equal(/\d{4}-\d{2}-\d{2}T/.test(text), false, "the entry carries no ISO date");
});

test("summary cache: what parses as an entry and what does not", () => {
  const entry: SummaryCacheEntry = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    key: cacheKeyForSource(fixtureSource),
    sourceHash: summaryHash(fixtureSource),
    summary: summarize(fixtureSource),
  };
  const good = JSON.parse(serializeSummaryCacheEntry(entry)) as Record<string, unknown>;

  const bad: readonly string[] = [
    "{",
    "null",
    "[]",
    "42",
    JSON.stringify({ ...good, schemaVersion: "1" }),
    JSON.stringify({ ...good, schemaVersion: 1.5 }),
    JSON.stringify({ ...good, key: 7 }),
    JSON.stringify({ ...good, sourceHash: "220c013e8fa188ac582a9a410a09a8531299cc823ac8b059589c6a7ed03e94f3" }),
    JSON.stringify({ ...good, sourceHash: `sha256:${"z".repeat(64)}` }),
    JSON.stringify({ ...good, summary: null }),
    JSON.stringify({ ...good, summary: [] }),
    JSON.stringify({ ...good, summary: { ...entry.summary, items: "no" } }),
    JSON.stringify({ ...good, summary: { ...entry.summary, imports: null } }),
    JSON.stringify({ ...good, summary: { ...entry.summary, module: { path: MODULE_PATH } } }),
    JSON.stringify({ ...good, summary: { ...entry.summary, schemaVersion: "1" } }),
    JSON.stringify({ ...good, sourceHash: undefined }),
  ];
  for (const text of bad) {
    assert.equal(parseSummaryCacheEntry(text), null, `must not parse: ${text.slice(0, 60)}`);
  }
  assert.notEqual(parseSummaryCacheEntry(JSON.stringify(good)), null, "the good entry parses");
});

// ---------------------------------------------------------------------------------------------
// 6. The cache API
// ---------------------------------------------------------------------------------------------

test("summary cache: put stores an entry and get returns it as a hit", () => {
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store });
  const summary = summarize(fixtureSource);

  const entry = cache.put(fixtureSource, summary);
  assert.equal(entry.key, cache.keyFor(fixtureSource));
  assert.equal(entry.schemaVersion, SUMMARY_SCHEMA_VERSION);
  assert.equal(entry.sourceHash, summaryHash(fixtureSource));
  assert.deepEqual(entry.summary, summary);
  assert.deepEqual(store.keys(), [entry.key]);

  const lookup = cache.get(fixtureSource);
  assert.equal(lookup.hit, true);
  if (lookup.hit) {
    assert.equal(lookup.key, entry.key);
    assert.equal(lookup.sourceHash, entry.sourceHash);
    assert.deepEqual(lookup.summary, summary);
  }
  assert.equal(cache.store, store, "the cache exposes the store it was given");
  assert.equal(cache.schemaVersion, SUMMARY_SCHEMA_VERSION);
});

test("summary cache: put refuses a summary that describes another source", () => {
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store });
  const summary = summarize(fixtureSource);

  assert.throws(() => cache.put(changedSource, summary), RangeError);
  assert.deepEqual(store.keys(), [], "the refused summary was not stored");
  assert.equal(cache.get(changedSource).hit, false);

  // A summary with no source hash is stored: the entry records the hash of the text it was built
  // for, which is what the detector compares on the next lookup.
  const noSource = emitModuleSummary(astOf(fixtureSource), { modulePath: MODULE_PATH }).summary;
  const entry = cache.put(fixtureSource, noSource);
  assert.equal(entry.sourceHash, summaryHash(fixtureSource));
  assert.equal(cache.get(fixtureSource).hit, true);
});

test("summary cache: put refuses a summary of another format version", () => {
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store, schemaVersion: SUMMARY_SCHEMA_VERSION + 1 });
  assert.equal(cache.schemaVersion, SUMMARY_SCHEMA_VERSION + 1);

  const summary = summarize(fixtureSource);
  assert.throws(() => cache.put(fixtureSource, summary), RangeError);
  assert.deepEqual(store.keys(), []);

  const matching: Summary = { ...summary, schemaVersion: SUMMARY_SCHEMA_VERSION + 1 };
  const entry = cache.put(fixtureSource, matching);
  assert.equal(entry.schemaVersion, SUMMARY_SCHEMA_VERSION + 1);
  assert.equal(entry.key, `v${SUMMARY_SCHEMA_VERSION + 1}-${contentHash(fixtureSource)}`);
  assert.equal(cache.get(fixtureSource).hit, true);
});

test("summary cache: an entry of another format version is a miss", () => {
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store, schemaVersion: SUMMARY_SCHEMA_VERSION + 1 });
  const key = cache.keyFor(fixtureSource);

  // An entry written under this cache's key but stamped with the current format version.
  const entry: SummaryCacheEntry = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    key,
    sourceHash: summaryHash(fixtureSource),
    summary: summarize(fixtureSource),
  };
  store.write(key, serializeSummaryCacheEntry(entry));

  const lookup = cache.get(fixtureSource);
  assert.equal(lookup.hit, false, "a summary of another format version is not reused");
  if (!lookup.hit) assert.equal(lookup.reason, "schema-mismatch");

  // The emitter of a version-2 cache writes version-2 summaries; this one computes that shape.
  let calls = 0;
  const resolution = cache.getOrCompute(fixtureSource, (source) => {
    calls += 1;
    return { ...summarize(source), schemaVersion: SUMMARY_SCHEMA_VERSION + 1 };
  });
  assert.equal(resolution.computed, true);
  assert.equal(resolution.reason, "schema-mismatch");
  assert.equal(calls, 1);
  assert.equal(resolution.key, key);
  assert.equal(cache.get(fixtureSource).hit, true, "the recomputed entry is a hit");
});

test("summary cache: invalidate and clear drop entries", () => {
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store });
  cache.put(fixtureSource, summarize(fixtureSource));
  cache.put(changedSource, summarize(changedSource));
  assert.equal(store.keys().length, 2);

  assert.equal(cache.invalidate(fixtureSource), true, "the entry was there");
  assert.equal(cache.invalidate(fixtureSource), false, "it is gone the second time");
  assert.equal(cache.get(fixtureSource).hit, false);
  assert.equal(cache.get(changedSource).hit, true, "the other entry is untouched");

  cache.put(fixtureSource, summarize(fixtureSource));
  assert.equal(cache.clear(), 2, "clear reports how many entries it removed");
  assert.deepEqual(store.keys(), []);
  assert.equal(cache.clear(), 0, "an empty cache clears nothing");
});

test("summary cache: recompute is the forced recompute and overwrites the entry", () => {
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store });
  const counter = countingCompute();

  const first = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(first.computed, true);
  assert.equal(counter.calls(), 1);

  // A forced recompute calls compute even though the entry is fresh.
  const again = cache.recompute(fixtureSource, counter.compute);
  assert.equal(counter.calls(), 2, "recompute always calls compute");
  assert.equal(again.key, first.key);
  assert.deepEqual(again.summary, first.summary);
  assert.deepEqual(store.keys(), [first.key], "the entry was overwritten, not duplicated");

  // A recompute that produces a different summary replaces the entry.
  const trimmed: Summary = { ...summarize(fixtureSource), items: [] };
  const replaced = cache.recompute(fixtureSource, () => trimmed);
  assert.deepEqual(replaced.summary.items, []);
  const lookup = cache.get(fixtureSource);
  assert.equal(lookup.hit, true);
  if (lookup.hit) assert.deepEqual(lookup.summary.items, [], "get returns the new entry");

  // The cache is still a cache: the next getOrCompute does not compute.
  const after = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(after.computed, false);
  assert.equal(counter.calls(), 2);
});

test("summary cache: getOrCompute reports the miss reason that caused the compute", () => {
  const store = memorySummaryCacheStore();
  const cache = createSummaryCache({ store });
  const counter = countingCompute();

  const first = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(first.reason, "missing");
  assert.equal(first.computed, true);

  const hit = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(hit.reason, null, "a hit has no reason");
  assert.equal(hit.computed, false);

  // A stale entry: same key, another source hash.
  const stale: SummaryCacheEntry = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    key: cache.keyFor(fixtureSource),
    sourceHash: summaryHash(changedSource),
    summary: summarize(changedSource),
  };
  store.write(stale.key, serializeSummaryCacheEntry(stale));
  const staleLookup = cache.get(fixtureSource);
  assert.equal(staleLookup.hit, false);
  if (!staleLookup.hit) assert.equal(staleLookup.reason, "stale");

  const refreshed = cache.getOrCompute(fixtureSource, counter.compute);
  assert.equal(refreshed.reason, "stale");
  assert.equal(refreshed.computed, true);
  assert.equal(counter.calls(), 2);
  assert.deepEqual(refreshed.summary, summarize(fixtureSource));
});

// ---------------------------------------------------------------------------------------------
// 7. No global state and deterministic bytes
// ---------------------------------------------------------------------------------------------

test("summary cache: two caches over two stores share nothing", () => {
  const one = createSummaryCache({ store: memorySummaryCacheStore() });
  const two = createSummaryCache({ store: memorySummaryCacheStore() });

  one.put(fixtureSource, summarize(fixtureSource));
  assert.equal(one.get(fixtureSource).hit, true);
  assert.equal(two.get(fixtureSource).hit, false, "the second cache has its own store");
  assert.deepEqual(two.store.keys(), []);

  const counter = countingCompute();
  const resolution = two.getOrCompute(fixtureSource, counter.compute);
  assert.equal(resolution.computed, true, "the second cache computes for itself");
  assert.equal(counter.calls(), 1);
  assert.equal(one.get(fixtureSource).hit, true, "the first cache is unaffected");
});

test("summary cache: the same source and summary give the same bytes in two directories", () => {
  const first = scratchDirectory();
  const second = scratchDirectory();
  const summary = summarize(fixtureSource);

  const one = createSummaryCache({ store: directorySummaryCacheStore(first) });
  const two = createSummaryCache({ store: directorySummaryCacheStore(second) });
  one.put(fixtureSource, copy(summary));
  two.put(fixtureSource, copy(summary));

  const name = `${fixtureEntry.key}${SUMMARY_CACHE_FILE_SUFFIX}`;
  const oneBytes = readFileSync(join(first, name), "utf8");
  const twoBytes = readFileSync(join(second, name), "utf8");
  assert.equal(oneBytes, twoBytes, "the bytes do not depend on the directory or the time");
  assert.equal(oneBytes, fixtureEntryText);
  assert.deepEqual(readdirSync(first), [name], "one entry, one file, no temporaries");
});
