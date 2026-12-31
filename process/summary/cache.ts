/** Setu compiler — the module summary cache, the content hash and the stale-summary detector
 * (WP-041).
 *
 * Plan: OVR-008 / architecture.md (the module summary — "a compact JSON description of a module
 * that an agent reads instead of the source file"), OVR-009 / token-economy.md ("A 40-line JSON
 * description replaces a 600-line file", "A context pack with the same hash reuses the previous
 * answer"), LONG-011 / stale-cache.md ("A cache is only as good as its key ... the hash is computed
 * from the content, not from a timestamp or a path, so a stale hit is impossible unless the hash
 * itself is wrong"), LONG-027 / stale-summary-detector.md ("A module summary is trusted only when
 * its source hash matches the file on disk. The detector is a hash comparison: if the file
 * changed, the summary is recomputed, not reused").
 *
 * `format.ts` and `emit.ts` (WP-040) build a summary; this module stores one. The pieces:
 *
 *   - **The hash.** `contentHash(source)` is the sha256 of the UTF-8 source as 64 lower-case hex
 *     digits, and `summaryHash(source)` is the same value in the `sha256:` form a summary carries
 *     in its `source.hash` — the two are the same hash, one prefixed. The hash covers the content
 *     and nothing else: no path, no mtime, no size. Change one byte of the source and the hash
 *     changes, which is what makes a stale hit impossible rather than merely unlikely.
 *
 *   - **The key.** `summaryCacheKey(contentHashHex, schemaVersion)` derives the cache key from
 *     the content hash and the summary format version: `v<schemaVersion>-<64 hex>`. Both halves
 *     are needed: the hash says "this text", the version says "this shape of summary" — a format
 *     bump must not serve an old summary even for an unchanged file. The key is a file-name-safe
 *     token so the same string is a map key and a cache file name.
 *
 *   - **The store.** `SummaryCacheStore` is the storage interface: `read`, `write`, `remove`,
 *     `keys`, all by key. `memorySummaryCacheStore()` is a Map, `directorySummaryCacheStore(dir)`
 *     is a directory of `<key>.json` files written through a temporary file and a rename. The
 *     store is passed in; this module holds no global state, so two caches over two stores never
 *     see each other's entries and a test can use a fresh Map per case.
 *
 *   - **The cache.** `createSummaryCache({ store })` returns `get`, `put`, `getOrCompute`,
 *     `recompute`, `isStale`, `invalidate`, `clear`. An entry records the key, the schema version,
 *     the source hash it was built for and the summary itself. `get` returns a hit only when the
 *     entry parses, its schema version is the cache's, and its recorded source hash equals the
 *     hash of the source asked about; otherwise it returns a miss that names why — `missing`,
 *     `corrupt`, `stale` or `schema-mismatch`.
 *
 *   - **The stale-summary detector.** `detectStaleSummary(stored, source)` compares the
 *     `source.hash` a stored summary carries with the hash of the source on disk now and returns
 *     a verdict: `match`, `hash-mismatch`, `no-source-hash` or `schema-mismatch`. `isStaleSummary`
 *     is the boolean. This is the check for a summary that was read from somewhere the cache does
 *     not key — a `*.summary.json` beside the file, a summary in a prompt — and the cache applies
 *     the same comparison to its own entries.
 *
 * `put` refuses a summary that describes a different source: if the summary carries a
 * `source.hash`, it must be the hash of the source text being stored, or the cache would be
 * recording a stale summary as fresh. `getOrCompute(source, compute)` is the detector in its
 * working form: a hit returns the cached summary and never calls `compute`; a miss — including a
 * stale entry — calls `compute`, stores the result and reports `computed: true` with the reason.
 * `recompute(source, compute)` is the forced form: it always calls `compute` and overwrites.
 *
 * Nothing here writes a timestamp into an entry, so the same source and the same summary always
 * serialise to the same bytes and a rebuild is byte-identical.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { SUMMARY_HASH_PREFIX, SUMMARY_SCHEMA_VERSION, type Summary } from "./format.js";

/** The suffix of one entry in a cache directory: the key `v1-<hex>` is the file `v1-<hex>.json`. */
export const SUMMARY_CACHE_FILE_SUFFIX = ".json";

/** The suffix of the temporary file a directory write goes through before the rename. */
const TEMPORARY_SUFFIX = ".tmp";

/** 64 lower-case hex digits: the shape of a sha256 content hash. */
const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;

/** The shape of a summary's `source.hash`: `sha256:` and 64 lower-case hex digits. */
const SOURCE_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** The shape of a cache key: a file-name-safe token, never `.` or `..`, never a path. */
const CACHE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// ---------------------------------------------------------------------------------------------
// The content hash
// ---------------------------------------------------------------------------------------------

/** The content hash of a source text: the sha256 of its UTF-8 bytes, as 64 lower-case hex digits.
 *
 * This is the hash the whole cache turns on (LONG-011: "the hash is computed from the content,
 * not from a timestamp or a path"). It is a pure function of the text: the same text gives the
 * same 64 digits on any machine, and one changed byte gives a different hash. */
export function contentHash(source: string): string {
  return createHash("sha256").update(source, "utf8").digest("hex");
}

/** The same hash in the form a summary carries: `sha256:` and 64 lower-case hex digits.
 *
 * `emitModuleSummary` writes this value into `summary.source.hash` (`hashSource` in `emit.ts`),
 * and the cache keys entries by it. `summaryHash(s) === SUMMARY_HASH_PREFIX + contentHash(s)`. */
export function summaryHash(source: string): string {
  return `${SUMMARY_HASH_PREFIX}${contentHash(source)}`;
}

/** A content hash as 64 lower-case hex digits, accepting the `sha256:` form and upper case. */
function normalizeContentHash(hash: string): string {
  const hex = hash.startsWith(SUMMARY_HASH_PREFIX) ? hash.slice(SUMMARY_HASH_PREFIX.length) : hash;
  const lower = hex.toLowerCase();
  if (!CONTENT_HASH_PATTERN.test(lower)) {
    throw new RangeError(
      `content hash must be 64 hex digits, optionally prefixed with "${SUMMARY_HASH_PREFIX}": got ${JSON.stringify(hash)}`,
    );
  }
  return lower;
}

/** The cache key of one content hash under one summary format version: `v<version>-<64 hex>`.
 *
 * The key carries both halves of the cache contract (LONG-011): the content hash says which text
 * the summary describes, and the schema version says which summary shape it is. A version bump
 * therefore misses every old entry rather than serving a summary of the wrong shape. The result
 * is a file-name-safe token: `[A-Za-z0-9][A-Za-z0-9._-]*`, never a path.
 *
 * `hash` may be given as `contentHash` returns it (64 hex) or with the `sha256:` prefix. */
export function summaryCacheKey(
  hash: string,
  schemaVersion: number = SUMMARY_SCHEMA_VERSION,
): string {
  if (!Number.isInteger(schemaVersion) || schemaVersion < 0) {
    throw new RangeError(`summary schema version must be a non-negative integer: got ${schemaVersion}`);
  }
  return `v${schemaVersion}-${normalizeContentHash(hash)}`;
}

/** The cache key of a source text: the content hash of the text under the given format version. */
export function cacheKeyForSource(
  source: string,
  schemaVersion: number = SUMMARY_SCHEMA_VERSION,
): string {
  return summaryCacheKey(contentHash(source), schemaVersion);
}

// ---------------------------------------------------------------------------------------------
// The cache entry
// ---------------------------------------------------------------------------------------------

/** One cache entry: the summary and what it was built for.
 *
 * `schemaVersion` and `key` are written into the entry so an entry read back can be checked
 * against the key it was found under, and `sourceHash` is the `sha256:` hash of the source text
 * the summary describes — the value the stale-summary detector compares. No timestamp: the same
 * summary for the same source serialises to the same bytes. */
export interface SummaryCacheEntry {
  readonly schemaVersion: number;
  readonly key: string;
  readonly sourceHash: string;
  readonly summary: Summary;
}

/** The entry as the bytes stored in a cache: JSON, fixed key order, one trailing newline.
 *
 * The keys are written in the order the interface declares them, so an entry always renders the
 * same way and a diff of two cache files is a diff of their summaries. */
export function serializeSummaryCacheEntry(entry: SummaryCacheEntry): string {
  const ordered = {
    schemaVersion: entry.schemaVersion,
    key: entry.key,
    sourceHash: entry.sourceHash,
    summary: entry.summary,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** Whether a parsed JSON value has the shape of a `Summary` this module can store. */
function isSummaryShape(value: unknown): value is Summary {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record["schemaVersion"] !== "number") return false;
  const module = record["module"];
  if (typeof module !== "object" || module === null || Array.isArray(module)) return false;
  if (typeof (module as Record<string, unknown>)["id"] !== "string") return false;
  return Array.isArray(record["imports"]) && Array.isArray(record["items"]);
}

/** Parse the bytes of a cache entry, or `null` when they are not an entry this module wrote.
 *
 * A corrupt entry is a miss, never a crash: the cache is allowed to throw its content away and
 * recompute. Everything the cache later relies on is checked here — the schema version is an
 * integer, the source hash has the `sha256:` shape, and the summary has the summary shape. */
export function parseSummaryCacheEntry(text: string): SummaryCacheEntry | null {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const schemaVersion = record["schemaVersion"];
  const key = record["key"];
  const sourceHash = record["sourceHash"];
  const summary = record["summary"];
  if (typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion)) return null;
  if (typeof key !== "string" || typeof sourceHash !== "string") return null;
  if (!SOURCE_HASH_PATTERN.test(sourceHash)) return null;
  if (!isSummaryShape(summary)) return null;
  return { schemaVersion, key, sourceHash, summary };
}

// ---------------------------------------------------------------------------------------------
// The stale-summary detector
// ---------------------------------------------------------------------------------------------

/** Why a stored summary is stale — or, for `match`, that it is not. */
export type StaleSummaryReason =
  | "match"
  | "hash-mismatch"
  | "no-source-hash"
  | "schema-mismatch";

/** The verdict of the stale-summary detector: whether the summary may be trusted, and why. */
export interface StaleSummaryVerdict {
  readonly stale: boolean;
  readonly reason: StaleSummaryReason;
  /** The `source.hash` the summary carries, or `null` when it carries none. */
  readonly storedHash: string | null;
  /** The hash of the source text the summary was checked against (`sha256:` form). */
  readonly currentHash: string;
}

/** The stale-summary detector (LONG-027): compare a stored summary's source hash with the hash of
 * the source text now, and say whether the summary may be reused.
 *
 * The summary is trusted only when its `source.hash` is the hash of the source in front of us:
 *
 *   - `match` — the hashes are equal and the schema version is the current one; reuse it;
 *   - `hash-mismatch` — the file changed; recompute rather than reuse;
 *   - `no-source-hash` — there is no summary, or the summary was emitted without a source and so
 *     has no hash to trust;
 *   - `schema-mismatch` — the summary is of another format version and is not comparable.
 *
 * The comparison is on the hash alone, never on a path or an mtime: the same text under another
 * path is the same summary, and the same path with other text is not. */
export function detectStaleSummary(
  stored: Summary | null | undefined,
  source: string,
  schemaVersion: number = SUMMARY_SCHEMA_VERSION,
): StaleSummaryVerdict {
  const currentHash = summaryHash(source);
  if (stored === null || stored === undefined) {
    return { stale: true, reason: "no-source-hash", storedHash: null, currentHash };
  }
  const storedHash = stored.source?.hash ?? null;
  if (stored.schemaVersion !== schemaVersion) {
    return { stale: true, reason: "schema-mismatch", storedHash, currentHash };
  }
  if (storedHash === null) {
    return { stale: true, reason: "no-source-hash", storedHash: null, currentHash };
  }
  if (storedHash !== currentHash) {
    return { stale: true, reason: "hash-mismatch", storedHash, currentHash };
  }
  return { stale: false, reason: "match", storedHash, currentHash };
}

/** Whether a stored summary is stale against a source text: `true` means recompute, not reuse. */
export function isStaleSummary(
  stored: Summary | null | undefined,
  source: string,
  schemaVersion: number = SUMMARY_SCHEMA_VERSION,
): boolean {
  return detectStaleSummary(stored, source, schemaVersion).stale;
}

// ---------------------------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------------------------

/** Where cache entries live: a map, a directory, anything that stores text under a key.
 *
 * The cache is written against this interface and nothing else, so it holds no global state and
 * a test can pass a fresh store per case. `read` returns `undefined` for a key that is not there;
 * `remove` reports whether it removed something; `keys` lists the keys the store holds. */
export interface SummaryCacheStore {
  read(key: string): string | undefined;
  write(key: string, text: string): void;
  remove(key: string): boolean;
  keys(): readonly string[];
}

/** Refuse a key that is not a file-name-safe token, so no store can be walked out of its root. */
function assertCacheKey(key: string): string {
  if (!CACHE_KEY_PATTERN.test(key)) {
    throw new RangeError(
      `summary cache key must be a file-name-safe token ([A-Za-z0-9][A-Za-z0-9._-]*): got ${JSON.stringify(key)}`,
    );
  }
  return key;
}

/** A store in memory: a `Map<string, string>`, optionally seeded with entries.
 *
 * This is the store a test passes when it wants the cache behaviour without touching the disk. */
export function memorySummaryCacheStore(
  entries?: Iterable<readonly [string, string]>,
): SummaryCacheStore {
  const map = new Map<string, string>();
  if (entries !== undefined) {
    for (const [key, text] of entries) map.set(assertCacheKey(key), text);
  }
  return {
    read: (key) => map.get(assertCacheKey(key)),
    write: (key, text) => {
      map.set(assertCacheKey(key), text);
    },
    remove: (key) => map.delete(assertCacheKey(key)),
    keys: () => [...map.keys()].sort(),
  };
}

/** A store in a directory: one `<key>.json` file per entry, inside the directory given.
 *
 * The directory is created on the first write. A write goes to `<key>.json.tmp` and is renamed
 * over the entry, so a reader never sees half an entry. A file that cannot be read is a miss,
 * not an error: the cache may always throw its content away and recompute. */
export function directorySummaryCacheStore(directory: string): SummaryCacheStore {
  const pathOf = (key: string): string =>
    join(directory, `${assertCacheKey(key)}${SUMMARY_CACHE_FILE_SUFFIX}`);

  return {
    read(key) {
      const path = pathOf(key);
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    write(key, text) {
      const path = pathOf(key);
      mkdirSync(directory, { recursive: true });
      const temporary = `${path}${TEMPORARY_SUFFIX}`;
      writeFileSync(temporary, text, "utf8");
      renameSync(temporary, path);
    },
    remove(key) {
      const path = pathOf(key);
      if (!existsSync(path)) return false;
      rmSync(path, { force: true });
      return true;
    },
    keys() {
      let names: string[];
      try {
        names = readdirSync(directory);
      } catch {
        return [];
      }
      return names
        .filter((name) => name.endsWith(SUMMARY_CACHE_FILE_SUFFIX))
        .map((name) => name.slice(0, name.length - SUMMARY_CACHE_FILE_SUFFIX.length))
        .sort();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The cache
// ---------------------------------------------------------------------------------------------

/** Why a lookup did not return a summary: the entry is absent, unreadable, stale, or of another
 * format version. */
export type SummaryCacheMissReason = "missing" | "corrupt" | "stale" | "schema-mismatch";

/** A lookup that found a summary whose source hash is the hash of the source asked about. */
export interface SummaryCacheHit {
  readonly hit: true;
  readonly key: string;
  readonly sourceHash: string;
  readonly summary: Summary;
}

/** A lookup that found no usable entry, and why. */
export interface SummaryCacheMiss {
  readonly hit: false;
  readonly key: string;
  readonly reason: SummaryCacheMissReason;
}

/** The result of `get`: a hit, or a miss with its reason. */
export type SummaryCacheLookup = SummaryCacheHit | SummaryCacheMiss;

/** The result of `getOrCompute`: the summary to use, and whether it had to be computed. */
export interface SummaryCacheResolution {
  readonly summary: Summary;
  readonly key: string;
  readonly sourceHash: string;
  /** `true` when `compute` was called; `false` when the cached summary was reused. */
  readonly computed: boolean;
  /** Why it was computed — the miss reason — or `null` on a hit. */
  readonly reason: SummaryCacheMissReason | null;
}

/** What a cache needs: a store to put entries in, and optionally another format version. */
export interface SummaryCacheOptions {
  readonly store: SummaryCacheStore;
  /** The summary format version the cache stores; `SUMMARY_SCHEMA_VERSION` when omitted. */
  readonly schemaVersion?: number;
}

/** The module summary cache. Every method is a function of the source text and the store only. */
export interface SummaryCache {
  readonly store: SummaryCacheStore;
  readonly schemaVersion: number;
  /** The cache key of a source text: `v<schemaVersion>-<content hash>`. */
  keyFor(source: string): string;
  /** Read the entry for a source text: a hit only when the entry is valid and not stale. */
  get(source: string): SummaryCacheLookup;
  /** Store a summary for a source text, refusing one that describes another source. */
  put(source: string, summary: Summary): SummaryCacheEntry;
  /** Whether a stored summary is stale against a source text (the stale-summary detector). */
  isStale(stored: Summary | null | undefined, source: string): boolean;
  /** Drop the entry for a source text; `true` when there was one. */
  invalidate(source: string): boolean;
  /** Drop every entry the store holds; the number removed. */
  clear(): number;
  /** Reuse the cached summary when it is fresh, else compute, store and report the reason. */
  getOrCompute(source: string, compute: (source: string) => Summary): SummaryCacheResolution;
  /** The forced recompute: always call `compute` and overwrite the entry. */
  recompute(source: string, compute: (source: string) => Summary): SummaryCacheEntry;
}

/** Build a summary cache over a store. There is no global cache: the store is the state. */
export function createSummaryCache(options: SummaryCacheOptions): SummaryCache {
  const { store } = options;
  const schemaVersion = options.schemaVersion ?? SUMMARY_SCHEMA_VERSION;

  const keyFor = (source: string): string => summaryCacheKey(contentHash(source), schemaVersion);

  const get = (source: string): SummaryCacheLookup => {
    const key = keyFor(source);
    const text = store.read(key);
    if (text === undefined) return { hit: false, key, reason: "missing" };
    const entry = parseSummaryCacheEntry(text);
    if (entry === null) return { hit: false, key, reason: "corrupt" };
    if (entry.schemaVersion !== schemaVersion) return { hit: false, key, reason: "schema-mismatch" };
    const currentHash = summaryHash(source);
    if (entry.sourceHash !== currentHash) return { hit: false, key, reason: "stale" };
    return { hit: true, key, sourceHash: entry.sourceHash, summary: entry.summary };
  };

  const put = (source: string, summary: Summary): SummaryCacheEntry => {
    const sourceHash = summaryHash(source);
    const storedHash = summary.source?.hash ?? null;
    if (storedHash !== null && storedHash !== sourceHash) {
      throw new RangeError(
        `refusing to cache a summary that describes another source: summary.source.hash is ${storedHash}, the source hashes to ${sourceHash}`,
      );
    }
    if (summary.schemaVersion !== schemaVersion) {
      throw new RangeError(
        `refusing to cache a summary of format version ${summary.schemaVersion} in a version ${schemaVersion} cache`,
      );
    }
    const entry: SummaryCacheEntry = { schemaVersion, key: keyFor(source), sourceHash, summary };
    store.write(entry.key, serializeSummaryCacheEntry(entry));
    return entry;
  };

  const isStale = (stored: Summary | null | undefined, source: string): boolean =>
    isStaleSummary(stored, source, schemaVersion);

  const invalidate = (source: string): boolean => store.remove(keyFor(source));

  const clear = (): number => {
    let removed = 0;
    for (const key of store.keys()) {
      if (store.remove(key)) removed += 1;
    }
    return removed;
  };

  const getOrCompute = (
    source: string,
    compute: (source: string) => Summary,
  ): SummaryCacheResolution => {
    const lookup = get(source);
    if (lookup.hit) {
      return {
        summary: lookup.summary,
        key: lookup.key,
        sourceHash: lookup.sourceHash,
        computed: false,
        reason: null,
      };
    }
    const entry = put(source, compute(source));
    return {
      summary: entry.summary,
      key: entry.key,
      sourceHash: entry.sourceHash,
      computed: true,
      reason: lookup.reason,
    };
  };

  const recompute = (source: string, compute: (source: string) => Summary): SummaryCacheEntry =>
    put(source, compute(source));

  return {
    store,
    schemaVersion,
    keyFor,
    get,
    put,
    isStale,
    invalidate,
    clear,
    getOrCompute,
    recompute,
  };
}
