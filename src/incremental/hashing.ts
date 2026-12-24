/** Setu compiler — content hashing and cache invalidation (WP-045).
 *
 * Plan: PASS-041 (the incremental engine: "decides what to re-run after an edit using the query
 * graph and content hashes"; "It is a query in the incremental graph keyed by the content hash of
 * its input, so an edit re-runs only the queries that depend on the changed file"), ADR-040
 * ("passes are queries keyed by content hash"; "a one-line edit re-runs only the affected
 * queries"), LONG-011 (the stale-cache contract: "the hash is computed from the content, not from
 * a timestamp or a path"; "change one byte, the hash must change"), LONG-015 (checkpointing: "the
 * list of changed files with their hashes").
 *
 * WP-044 landed the query graph (`graph.ts`) and the session over it (`session.ts`). This module
 * is the layer above them: it turns a source file into the one hash the graph compares, keeps a
 * per-file hash cache so the same text is not hashed twice, drives the session so an edited file
 * invalidates exactly the queries that read it, and records the hashes of a run in a cache
 * manifest that is a deterministic JSON file.
 *
 * The canonical hash
 * ------------------
 * `canonicalSourceText(text)` normalises exactly two things before hashing, and nothing else:
 *
 *   - line endings: CRLF (`\r\n`) and a lone CR (`\r`) become LF (`\n`);
 *   - a leading UTF-8 BOM (U+FEFF) is dropped.
 *
 * Those two are chosen because they are the differences a checkout produces, not differences in
 * the program: the same file checked out on Windows (`core.autocrlf`) or saved by an editor that
 * adds a BOM is the same source and must not invalidate every cache. Everything else counts —
 * trailing whitespace, a missing final newline, indentation, a comment, one byte of a literal.
 * `canonicalContentHash(text)` is `contentHash(canonicalSourceText(text))`, the sha256 the graph
 * already uses (`graph.ts`), so a hash from this module and a hash the graph holds are the same
 * kind of value and can be compared directly. Both normalisations can be switched off per call
 * with `CanonicalHashOptions` when a caller wants the raw bytes.
 *
 * The file hash cache
 * -------------------
 * `FileHashCache` maps a file's path to the hash of the content last hashed for it. A hit is
 * decided by *content equality*: the cache keeps the canonical text it hashed, so it can only
 * answer for the text it was shown. There is no mtime and no size in the key — LONG-011's failure
 * mode (a hit on a stale entry because the timestamp matched) cannot happen, because a timestamp
 * is never consulted. The cache counts hits and misses and can be forgotten (`forget`, `clear`).
 *
 * Wiring to the session
 * ---------------------
 * `updateInputContent(session, name, content)` canonicalises the text, hashes it and hands the
 * canonical text to `IncrementalSession.setInputContent`, which hashes it again with the graph's
 * `contentHash` — the same value, since the text is already canonical. It returns an `InputUpdate`
 * naming the previous hash, the new hash, whether the hash changed, and `affected`: the transitive
 * dependents of the input (the queries the edit *may* invalidate, sorted). `affected` is empty
 * when the hash did not change — nothing to re-validate — and otherwise it is the set the graph
 * will walk on the next `get`; a query in it whose dependency's result hash is unchanged is still
 * reused by early cutoff, so `affected` is an upper bound on the recomputation, and the counters
 * are the verdict. `updateInputFile` is the same for a path on disk, through an optional
 * `FileHashCache`.
 *
 * The cache manifest
 * ------------------
 * A `CacheManifest` is `{ version, entries }` where `entries` maps a key (an input name, by
 * convention) to a content hash. `serializeManifest` writes it as JSON with the keys sorted by
 * code point, two-space indent and one trailing newline, so the same entries always produce the
 * same bytes whatever order they were inserted in (the keys are written by hand rather than by
 * `JSON.stringify`, which would move integer-like keys to the front). `parseManifest` reads one
 * back and rejects anything that is not a manifest of this version with a `CacheManifestError`;
 * `saveManifest` / `loadManifest` do the file I/O, the write going through a temporary file and a
 * rename so a reader never sees half a manifest. `manifestFromSession` records the inputs of a
 * session, and `diffManifests` compares two manifests to name the keys whose hash changed, was
 * added or was removed — the "list of changed files with their hashes" a checkpoint carries.
 *
 * Errors: a malformed manifest raises `CacheManifestError` (a cache file is data from outside, not
 * a bug in the compiler); a missing node raises the graph's `IncrementalError`, unchanged.
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  INPUT_KIND,
  contentHash,
  queryId,
  type ContentHash,
} from "./graph.js";
import type { IncrementalSession } from "./session.js";

/** The BOM a UTF-8 text may begin with. */
const BYTE_ORDER_MARK = "\uFEFF";

/** The version of the cache manifest format this module writes and reads. */
export const CACHE_MANIFEST_VERSION = 1;

/** What `canonicalSourceText` normalises. Both default to true; see the module comment. */
export interface CanonicalHashOptions {
  /** Normalise CRLF and a lone CR to LF (default true). */
  readonly normalizeLineEndings?: boolean;
  /** Drop a leading U+FEFF (default true). */
  readonly stripBom?: boolean;
}

// ---------------------------------------------------------------------------------------------
// The canonical content hash
// ---------------------------------------------------------------------------------------------

/** The text `canonicalContentHash` hashes: line endings normalised to LF and a leading BOM
 *  dropped, unless the options switch those off. Nothing else is changed. */
export function canonicalSourceText(text: string, options: CanonicalHashOptions = {}): string {
  let out = text;
  if (options.stripBom ?? true) {
    if (out.startsWith(BYTE_ORDER_MARK)) out = out.slice(1);
  }
  if (options.normalizeLineEndings ?? true) {
    out = out.replace(/\r\n?/g, "\n");
  }
  return out;
}

/** The content hash of a source text, taken over its canonical form: 64 lower-case hex digits.
 *
 *  Stable across line endings and a BOM, and over nothing else (LONG-011: "change one byte, the
 *  hash must change"). Equal to `contentHash(canonicalSourceText(text, options))`. */
export function canonicalContentHash(
  text: string,
  options: CanonicalHashOptions = {},
): ContentHash {
  return contentHash(canonicalSourceText(text, options));
}

/** The content hash of the file at `path`: the canonical content hash of its UTF-8 text. */
export function fileContentHash(path: string, options: CanonicalHashOptions = {}): ContentHash {
  return canonicalContentHash(readFileSync(path, "utf8"), options);
}

// ---------------------------------------------------------------------------------------------
// The file hash cache
// ---------------------------------------------------------------------------------------------

/** The counters of a `FileHashCache`: a hit is a file whose canonical text was already hashed. */
export interface FileHashCacheStats {
  readonly hits: number;
  readonly misses: number;
}

/** One cached file as `entries` reports it: the path and the hash of its canonical text. */
export interface FileHashEntry {
  readonly path: string;
  readonly hash: ContentHash;
}

interface CachedFile {
  /** The canonical text the hash was taken over — what a hit is decided by. */
  readonly text: string;
  readonly hash: ContentHash;
}

/** A per-file hash cache: path -> (canonical text, hash).
 *
 *  A lookup is a hit only when the canonical text handed in is the text that was hashed, so the
 *  cache is keyed by content and never by a timestamp or a size (LONG-011). It holds the text it
 *  hashed; `forget` and `clear` release it. */
export class FileHashCache {
  private readonly files = new Map<string, CachedFile>();
  private readonly options: CanonicalHashOptions;
  private hitCount = 0;
  private missCount = 0;

  constructor(options: CanonicalHashOptions = {}) {
    this.options = options;
  }

  /** The content hash of `content` as the file at `path`, hashing it only when the canonical text
   *  differs from the text last hashed for that path. */
  hashContent(path: string, content: string): ContentHash {
    const canonical = canonicalSourceText(content, this.options);
    const cached = this.files.get(path);
    if (cached !== undefined && cached.text === canonical) {
      this.hitCount += 1;
      return cached.hash;
    }
    this.missCount += 1;
    const hash = contentHash(canonical);
    this.files.set(path, { text: canonical, hash });
    return hash;
  }

  /** The content hash of the file at `path`, read from disk and cached under that path. */
  hashFile(path: string): ContentHash {
    return this.hashContent(path, readFileSync(path, "utf8"));
  }

  /** The hash last computed for `path`, or undefined when the cache has never hashed it. It does
   *  not read the file: the hash of a file the cache has not been shown is unknown, not stale. */
  hashOf(path: string): ContentHash | undefined {
    return this.files.get(path)?.hash;
  }

  /** Whether the cache holds an entry for `path`. */
  has(path: string): boolean {
    return this.files.has(path);
  }

  /** Drop the entry for `path`. Returns true when there was one. */
  forget(path: string): boolean {
    return this.files.delete(path);
  }

  /** Drop every entry. The counters are kept (use `resetStats` to zero them). */
  clear(): void {
    this.files.clear();
  }

  /** How many files the cache holds. */
  size(): number {
    return this.files.size;
  }

  /** Every cached file as `{ path, hash }`, sorted by path. The cached text is not exposed. */
  entries(): readonly FileHashEntry[] {
    return [...this.files.entries()]
      .map(([path, file]) => ({ path, hash: file.hash }))
      .sort((left, right) => compareCodePoints(left.path, right.path));
  }

  /** The hits and misses since the last `resetStats`. */
  stats(): FileHashCacheStats {
    return { hits: this.hitCount, misses: this.missCount };
  }

  /** Zero the counters; the cached hashes are kept. */
  resetStats(): void {
    this.hitCount = 0;
    this.missCount = 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Wiring the hash to the incremental session
// ---------------------------------------------------------------------------------------------

/** What setting an input's content did.
 *
 *   - `input`       — the input's name;
 *   - `previousHash` — its content hash before (empty string for a new input);
 *   - `hash`        — its content hash after, the value the graph now compares;
 *   - `changed`     — whether the hash changed (false: the content was already that);
 *   - `affected`    — the queries that depend on the input, directly or through other queries,
 *                     sorted. Empty when `changed` is false. It is the set the graph re-validates
 *                     on the next `get`; early cutoff still reuses a query whose dependency's
 *                     result hash is unchanged.
 */
export interface InputUpdate {
  readonly input: string;
  readonly previousHash: ContentHash;
  readonly hash: ContentHash;
  readonly changed: boolean;
  readonly affected: readonly string[];
}

/** The queries that depend on the input `inputName`, directly or transitively, sorted. Throws the
 *  graph's `IncrementalError` (`unknown-query`) when no such input exists. */
export function affectedQueries(
  session: IncrementalSession,
  inputName: string,
): readonly string[] {
  const root = queryId(INPUT_KIND, inputName);
  const seen = new Set<string>();
  const queue: string[] = [...session.dependentsOf(root)];
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    for (const next of session.dependentsOf(id)) {
      if (!seen.has(next)) queue.push(next);
    }
  }
  return [...seen].sort(compareCodePoints);
}

/** Set the input `name` to `content`: canonicalise, hash, hand the canonical text to
 *  `IncrementalSession.setInputContent` and report what changed. A text that differs only in
 *  line endings or a BOM is the same content and invalidates nothing. */
export function updateInputContent(
  session: IncrementalSession,
  name: string,
  content: string,
  options: CanonicalHashOptions = {},
): InputUpdate {
  const canonical = canonicalSourceText(content, options);
  const hash = contentHash(canonical);
  return applyCanonicalContent(session, name, canonical, hash);
}

/** Options for `updateInputFile`: the canonical hash options and an optional hash cache. */
export interface UpdateInputFileOptions extends CanonicalHashOptions {
  /** A hash cache to hash through, so an unchanged file costs a comparison and not a sha256. */
  readonly cache?: FileHashCache;
}

/** Set the input `name` to the content of the file at `path`, through an optional `FileHashCache`.
 *  The same as `updateInputContent` with the file's text. */
export function updateInputFile(
  session: IncrementalSession,
  name: string,
  path: string,
  options: UpdateInputFileOptions = {},
): InputUpdate {
  const content = readFileSync(path, "utf8");
  const canonical = canonicalSourceText(content, options);
  const cache = options.cache;
  const hash =
    cache === undefined ? contentHash(canonical) : cache.hashContent(path, canonical);
  return applyCanonicalContent(session, name, canonical, hash);
}

/** Hand a canonical text and its hash to the session and report the update. The hash the caller
 *  computed is `contentHash(canonical)`, which is exactly what `setInputContent` computes for the
 *  same text, so the graph's hash for the input is `hash`. */
function applyCanonicalContent(
  session: IncrementalSession,
  name: string,
  canonical: string,
  hash: ContentHash,
): InputUpdate {
  session.input(name);
  const previousHash = session.inputHash(name);
  const changed = session.setInputContent(name, canonical);
  const affected = changed ? affectedQueries(session, name) : [];
  return { input: name, previousHash, hash, changed, affected };
}

// ---------------------------------------------------------------------------------------------
// The cache manifest
// ---------------------------------------------------------------------------------------------

/** A cache manifest: the version of the format and the entries, key -> content hash. */
export interface CacheManifest {
  readonly version: number;
  readonly entries: Readonly<Record<string, ContentHash>>;
}

/** Why a cache manifest could not be read. `parse` is not JSON, `version` is a format version
 *  this module does not write, `shape` is JSON that is not a manifest. */
export type CacheManifestErrorReason = "parse" | "version" | "shape";

/** A cache manifest that is not one: bad JSON, an unsupported version, a wrong shape. It is
 *  about a file read from outside, so it is not the graph's `IncrementalError`. */
export class CacheManifestError extends Error {
  readonly reason: CacheManifestErrorReason;

  constructor(reason: CacheManifestErrorReason, message: string) {
    super(message);
    this.name = "CacheManifestError";
    this.reason = reason;
  }
}

/** A manifest from `entries` (pairs, or an object), sorted by key. A key must be a non-empty
 *  string and a hash a non-empty string. */
export function createManifest(
  entries: Iterable<readonly [string, ContentHash]> | Readonly<Record<string, ContentHash>> = [],
): CacheManifest {
  const pairs: readonly (readonly [string, ContentHash])[] =
    typeof (entries as Iterable<unknown>)[Symbol.iterator] === "function"
      ? [...(entries as Iterable<readonly [string, ContentHash]>)]
      : Object.entries(entries as Readonly<Record<string, ContentHash>>);
  const sorted: [string, ContentHash][] = [];
  for (const [key, hash] of pairs) {
    if (typeof key !== "string" || key.length === 0) {
      throw new CacheManifestError("shape", "a manifest key must be a non-empty string");
    }
    if (typeof hash !== "string" || hash.length === 0) {
      throw new CacheManifestError(
        "shape",
        `a manifest hash must be a non-empty string: got ${JSON.stringify(hash)} for key ${JSON.stringify(key)}`,
      );
    }
    sorted.push([key, hash]);
  }
  sorted.sort((left, right) => compareCodePoints(left[0], right[0]));
  const record: Record<string, ContentHash> = {};
  for (const [key, hash] of sorted) {
    Object.defineProperty(record, key, {
      value: hash,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { version: CACHE_MANIFEST_VERSION, entries: record };
}

/** The manifest as the bytes of a cache manifest file: JSON, the entries sorted by key, two-space
 *  indent, one trailing newline. The same entries always give the same bytes, whatever order
 *  they were inserted in. */
export function serializeManifest(manifest: CacheManifest): string {
  const keys = Object.keys(manifest.entries).sort(compareCodePoints);
  const lines: string[] = ["{", `  "version": ${JSON.stringify(manifest.version)},`];
  if (keys.length === 0) {
    lines.push('  "entries": {}');
  } else {
    lines.push('  "entries": {');
    keys.forEach((key, index) => {
      const hash = manifest.entries[key] ?? "";
      const comma = index === keys.length - 1 ? "" : ",";
      lines.push(`    ${JSON.stringify(key)}: ${JSON.stringify(hash)}${comma}`);
    });
    lines.push("  }");
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

/** Read a manifest back from the text of a cache manifest file. Throws `CacheManifestError` when
 *  the text is not JSON, its `version` is not this module's, or its shape is not a manifest. */
export function parseManifest(json: string): CacheManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CacheManifestError("parse", `cache manifest is not JSON: ${detail}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CacheManifestError("shape", "a cache manifest must be a JSON object");
  }
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "version" && key !== "entries") {
      throw new CacheManifestError("shape", `unknown cache manifest field: ${JSON.stringify(key)}`);
    }
  }
  const version = record["version"];
  if (typeof version !== "number" || !Number.isInteger(version)) {
    throw new CacheManifestError("shape", "a cache manifest needs an integer \"version\"");
  }
  if (version !== CACHE_MANIFEST_VERSION) {
    throw new CacheManifestError(
      "version",
      `unsupported cache manifest version ${version}: this build writes and reads version ${CACHE_MANIFEST_VERSION}`,
    );
  }
  const entries = record["entries"];
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) {
    throw new CacheManifestError("shape", "a cache manifest needs an \"entries\" object");
  }
  const pairs: [string, ContentHash][] = [];
  for (const [key, value] of Object.entries(entries as Record<string, unknown>)) {
    if (typeof value !== "string" || value.length === 0) {
      throw new CacheManifestError(
        "shape",
        `a manifest hash must be a non-empty string: got ${JSON.stringify(value)} for key ${JSON.stringify(key)}`,
      );
    }
    pairs.push([key, value]);
  }
  return createManifest(pairs);
}

/** Write a manifest to `path`, creating the directory, through a temporary file and a rename. */
export function saveManifest(path: string, manifest: CacheManifest): void {
  const text = serializeManifest(manifest);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  try {
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Read the manifest at `path`. A missing file is the caller's `ENOENT`; a malformed one is a
 *  `CacheManifestError`. */
export function loadManifest(path: string): CacheManifest {
  return parseManifest(readFileSync(path, "utf8"));
}

/** The manifest of a session's inputs: every input node, name -> its content hash. */
export function manifestFromSession(session: IncrementalSession): CacheManifest {
  const pairs: [string, ContentHash][] = [];
  for (const id of session.ids()) {
    const node = session.node(id);
    if (!node.input) continue;
    pairs.push([node.key, session.inputHash(node.key)]);
  }
  return createManifest(pairs);
}

/** The keys whose hash differs between two manifests, each list sorted. */
export interface ManifestDiff {
  /** Keys the second manifest has and the first does not. */
  readonly added: readonly string[];
  /** Keys the first manifest has and the second does not. */
  readonly removed: readonly string[];
  /** Keys both have, with different hashes. */
  readonly changed: readonly string[];
  /** Keys both have, with the same hash. */
  readonly unchanged: readonly string[];
}

/** Compare two manifests by key and hash. */
export function diffManifests(before: CacheManifest, after: CacheManifest): ManifestDiff {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  const unchanged: string[] = [];
  for (const key of Object.keys(before.entries).sort(compareCodePoints)) {
    if (!Object.prototype.hasOwnProperty.call(after.entries, key)) {
      removed.push(key);
      continue;
    }
    if (before.entries[key] === after.entries[key]) unchanged.push(key);
    else changed.push(key);
  }
  for (const key of Object.keys(after.entries).sort(compareCodePoints)) {
    if (!Object.prototype.hasOwnProperty.call(before.entries, key)) added.push(key);
  }
  return { added, removed, changed, unchanged };
}

/** Compare two strings by code point — the sort `entries()` and the manifest use, so the order
 *  never depends on the machine's locale. */
function compareCodePoints(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
