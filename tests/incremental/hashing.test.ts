/** WP-045 — content hashing and cache invalidation on top of the incremental graph.
 *
 * Plan: PASS-041 (the incremental engine: "decides what to re-run after an edit using the query
 * graph and content hashes"; "an edit re-runs only the queries that depend on the changed file"),
 * ADR-040 ("passes are queries keyed by content hash"), LONG-011 ("the hash is computed from the
 * content, not from a timestamp or a path"; "change one byte, the hash must change"), LONG-015 (a
 * checkpoint carries "the list of changed files with their hashes").
 * Work package: WP-045.
 *
 * The fixture `tests/fixtures/incremental-hashing/scenario.json` is three Setu modules read from
 * `src/*.setu` through a `FileHashCache` and driven through a `parse -> summarize -> link`
 * pipeline: a CRLF copy of a module is the same content and invalidates nothing; an edited module
 * invalidates only its own chain. The fixture states the counters and the affected query ids each
 * step must produce, and `manifest.json` is the golden manifest of the modules as first read (the
 * sha256 of each module's canonical text), so the test compares against the files rather than
 * against numbers written twice.
 *
 * Sections:
 *   1. "incremental: content hashing and cache invalidation" — the acceptance test, driven by
 *      the fixture: cache reuse, invalidation of exactly the dependents, the manifest round-trip;
 *   2. the canonical hash: stable across line endings and a BOM, and over nothing else;
 *   3. the file hash cache: keyed by content, not by a path or a timestamp;
 *   4. the cache manifest: a deterministic JSON file, parsed strictly;
 *   5. the session wiring: `updateInputContent` / `updateInputFile` and `affectedQueries`.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { IncrementalError, contentHash, type QueryStats } from "../../src/incremental/graph.js";
import {
  CACHE_MANIFEST_VERSION,
  CacheManifestError,
  FileHashCache,
  affectedQueries,
  canonicalContentHash,
  canonicalSourceText,
  createManifest,
  diffManifests,
  fileContentHash,
  loadManifest,
  manifestFromSession,
  parseManifest,
  saveManifest,
  serializeManifest,
  updateInputContent,
  updateInputFile,
  type CacheManifestErrorReason,
  type InputUpdate,
} from "../../src/incremental/hashing.js";
import { IncrementalSession } from "../../src/incremental/session.js";

/** The compiled test runs from dist/tests/incremental, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "incremental-hashing");

interface ScenarioModule {
  readonly name: string;
  readonly file: string;
  readonly affected: readonly string[];
}

interface ScenarioEdit {
  readonly note: string;
  readonly input: string;
  readonly file: string;
  readonly changed: boolean;
  readonly affected: readonly string[];
  readonly expect: QueryStats;
  readonly linked: readonly string[];
}

interface Scenario {
  readonly description: string;
  readonly modules: readonly ScenarioModule[];
  readonly expected: {
    readonly initial: QueryStats;
    readonly warm: QueryStats;
    readonly linked: readonly string[];
    readonly manifest: string;
    readonly afterEdits: {
      readonly added: readonly string[];
      readonly removed: readonly string[];
      readonly changed: readonly string[];
      readonly unchanged: readonly string[];
    };
  };
  readonly edits: readonly ScenarioEdit[];
}

const scenario = JSON.parse(
  readFileSync(join(FIXTURES, "scenario.json"), "utf8"),
) as Scenario;

/** The fixture file `file` as text. */
function fixtureText(file: string): string {
  return readFileSync(join(FIXTURES, file), "utf8");
}

/** The declaration names in a module: the `fn` lines, ignoring blank lines and `//` comments. */
function declNames(text: string): string[] {
  const names: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith("//")) continue;
    const match = /^fn\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
    if (match !== null && match[1] !== undefined) names.push(match[1]);
  }
  return names;
}

/** A temporary directory that is removed when `body` returns. */
function withTempDir<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "setu-hashing-"));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The `parse -> summarize -> link` pipeline of the fixture over an empty session: every input is
 *  declared, then the queries are defined, then `link` returns the linked names. */
function buildPipeline(session: IncrementalSession, modules: readonly ScenarioModule[]): {
  readonly link: string;
  readonly linked: () => readonly string[];
  readonly parse: (name: string) => string;
  readonly summarize: (name: string) => string;
} {
  const inputs = new Map<string, string>();
  const parseIds = new Map<string, string>();
  const summarizeIds = new Map<string, string>();

  for (const module of modules) inputs.set(module.name, session.input(module.name));
  for (const module of modules) {
    const input = inputs.get(module.name);
    if (input === undefined) throw new Error(`no input for ${module.name}`);
    const parsed = session.defineQuery({
      kind: "parse",
      key: module.name,
      deps: [input],
      compute: (deps) => ({ decls: declNames(deps.get(input) as string) }),
    });
    parseIds.set(module.name, parsed);
    const summarized = session.defineQuery({
      kind: "summarize",
      key: module.name,
      deps: [parsed],
      compute: (deps) => ({ names: (deps.get(parsed) as { decls: string[] }).decls.join(",") }),
    });
    summarizeIds.set(module.name, summarized);
  }

  const deps: string[] = [];
  for (const module of modules) {
    const summarized = summarizeIds.get(module.name);
    if (summarized === undefined) throw new Error(`no summarize query for ${module.name}`);
    deps.push(summarized);
  }
  const link = session.defineQuery({
    kind: "link",
    key: "main",
    deps,
    compute: (input) => ({
      modules: deps.map((dep) => (input.get(dep) as { names: string }).names),
    }),
  });

  const find = (ids: ReadonlyMap<string, string>, kind: string, name: string): string => {
    const id = ids.get(name);
    if (id === undefined) throw new Error(`no ${kind} query for ${name}`);
    return id;
  };

  return {
    link,
    linked: (): readonly string[] => session.get<{ modules: string[] }>(link).modules,
    parse: (name) => find(parseIds, "parse", name),
    summarize: (name) => find(summarizeIds, "summarize", name),
  };
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("incremental: content hashing and cache invalidation", () => {
  const session = new IncrementalSession();
  const cache = new FileHashCache();

  // (a) First read: every module is hashed from its file, three misses, and no query exists yet
  //     so no edit can affect one.
  const firstUpdates = new Map<string, InputUpdate>();
  for (const module of scenario.modules) {
    const update = updateInputFile(session, module.name, join(FIXTURES, module.file), { cache });
    firstUpdates.set(module.name, update);
    assert.equal(update.changed, true, `${module.name}: first read changes the hash`);
    assert.equal(update.previousHash, "", `${module.name}: a new input has no previous hash`);
    assert.equal(
      update.hash,
      canonicalContentHash(fixtureText(module.file)),
      `${module.name}: the hash is the canonical content hash of the file`,
    );
    assert.equal(
      update.hash,
      session.inputHash(module.name),
      `${module.name}: the graph holds the hash the update reports`,
    );
    assert.deepEqual(update.affected, [], `${module.name}: no query reads it yet`);
  }
  assert.deepEqual(cache.stats(), { hits: 0, misses: 3 });

  const { link, linked, parse, summarize } = buildPipeline(session, scenario.modules);
  for (const module of scenario.modules) {
    assert.deepEqual(
      affectedQueries(session, module.name),
      module.affected,
      `${module.name}: the queries that read it, transitively`,
    );
  }

  // (b) The first get computes every query in link's closure.
  assert.deepEqual(linked(), scenario.expected.linked);
  assert.deepEqual(session.stats(), scenario.expected.initial);

  // (c) The manifest of the session is the golden manifest, byte for byte, and round-trips
  //     through a file.
  const manifest = manifestFromSession(session);
  const goldenText = fixtureText(scenario.expected.manifest);
  assert.deepEqual(manifest, parseManifest(goldenText));
  assert.equal(serializeManifest(manifest), goldenText, "the manifest serialises to the fixture bytes");
  assert.equal(manifest.version, CACHE_MANIFEST_VERSION);
  withTempDir((dir) => {
    const path = join(dir, "nested", "cache-manifest.json");
    saveManifest(path, manifest);
    assert.equal(readFileSync(path, "utf8"), goldenText, "the saved file is the same bytes");
    const loaded = loadManifest(path);
    assert.deepEqual(loaded, manifest, "the manifest round-trips through the file");
    assert.equal(serializeManifest(loaded), goldenText, "load then serialise is stable");
    // The same entries built in the other order serialise to the same bytes.
    const reversed = createManifest(Object.entries(manifest.entries).reverse());
    assert.deepEqual(reversed, manifest);
    assert.equal(serializeManifest(reversed), goldenText, "the entry order does not reach the bytes");
  });

  // (d) A warm run: the same files are read again, the hash cache hits, the hash does not change,
  //     and no query is recomputed.
  session.resetStats();
  cache.resetStats();
  for (const module of scenario.modules) {
    const update = updateInputFile(session, module.name, join(FIXTURES, module.file), { cache });
    assert.equal(update.changed, false, `${module.name}: an unchanged file changes nothing`);
    assert.equal(update.previousHash, update.hash, `${module.name}: the hash is the one it had`);
    assert.deepEqual(update.affected, [], `${module.name}: nothing to re-validate`);
  }
  assert.deepEqual(cache.stats(), { hits: 3, misses: 0 }, "an unchanged file reuses the cached hash");
  assert.deepEqual(linked(), scenario.expected.linked);
  assert.deepEqual(session.stats(), scenario.expected.warm);

  // (e) Each edit: only the queries the edit reaches recompute, and the affected set is exactly
  //     the input's transitive dependents.
  for (const edit of scenario.edits) {
    session.resetStats();
    const update = updateInputFile(session, edit.input, join(FIXTURES, edit.file), { cache });
    assert.equal(update.changed, edit.changed, edit.note);
    assert.deepEqual(update.affected, edit.affected, edit.note);
    assert.equal(update.hash, session.inputHash(edit.input), edit.note);
    if (!edit.changed) {
      assert.equal(update.hash, update.previousHash, edit.note);
    } else {
      assert.notEqual(update.hash, update.previousHash, edit.note);
    }
    assert.deepEqual(linked(), edit.linked, edit.note);
    assert.deepEqual(session.stats(), edit.expect, edit.note);
  }

  // (f) The counters are per query since the last reset: the last edit reached b.setu's chain and
  //     left a.setu's and c.setu's queries alone. The chain stops at parse(b.setu), whose result
  //     hash is unchanged, so its dependents are reused — the affected set is an upper bound.
  assert.deepEqual(session.queryStats(parse("a.setu")), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(session.queryStats(parse("b.setu")), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(session.queryStats(summarize("b.setu")), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(session.queryStats(summarize("c.setu")), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(session.queryStats(link), { computed: 0, reused: 1, invalidated: 0 });

  // (g) The manifest after the edits names the files whose hash changed — LONG-015's "list of
  //     changed files with their hashes" — and c.setu is unchanged.
  const after = manifestFromSession(session);
  assert.deepEqual(diffManifests(manifest, after), scenario.expected.afterEdits);
  assert.equal(after.entries["a.setu"], canonicalContentHash(fixtureText("src/a-edit.setu")));
  assert.equal(after.entries["c.setu"], manifest.entries["c.setu"]);
});

// ---------------------------------------------------------------------------------------------
// 2. The canonical hash
// ---------------------------------------------------------------------------------------------

test("incremental: the canonical content hash is stable across line endings and a BOM, and nothing else", () => {
  const lf = "fn a() -> Int { 1 }\nfn b() -> Int { 2 }\n";
  const crlf = lf.replace(/\n/g, "\r\n");
  const cr = lf.replace(/\n/g, "\r");
  const hash = canonicalContentHash(lf);

  assert.match(hash, /^[0-9a-f]{64}$/, "a content hash is 64 lower-case hex digits");
  assert.equal(hash, contentHash(lf), "the canonical hash of an LF text is the graph's content hash");

  // Line endings and a leading BOM are not content.
  assert.equal(canonicalSourceText(crlf), lf);
  assert.equal(canonicalSourceText(cr), lf);
  assert.equal(canonicalSourceText(`\uFEFF${crlf}`), lf);
  assert.equal(canonicalContentHash(crlf), hash);
  assert.equal(canonicalContentHash(cr), hash);
  assert.equal(canonicalContentHash(`\uFEFF${lf}`), hash);
  assert.equal(canonicalContentHash(`\uFEFF${crlf}`), hash);

  // Nothing else is normalised: one byte changes the hash (LONG-011).
  assert.notEqual(canonicalContentHash(`${lf}\n`), hash, "a trailing newline is content");
  assert.notEqual(canonicalContentHash(lf.trimEnd()), hash, "a missing final newline is content");
  assert.notEqual(canonicalContentHash(` ${lf}`), hash, "leading whitespace is content");
  assert.notEqual(canonicalContentHash(lf.replace("1", "2")), hash, "one changed byte");
  assert.notEqual(canonicalContentHash(lf.toUpperCase()), hash, "case is content");
  assert.notEqual(canonicalContentHash(`${lf}\uFEFF`), hash, "a BOM anywhere but the start is content");

  // Both normalisations can be switched off.
  assert.equal(canonicalContentHash(crlf, { normalizeLineEndings: false }), contentHash(crlf));
  assert.notEqual(canonicalContentHash(crlf, { normalizeLineEndings: false }), hash);
  assert.equal(
    canonicalContentHash(`\uFEFF${lf}`, { stripBom: false }),
    contentHash(`\uFEFF${lf}`),
  );
  assert.notEqual(canonicalContentHash(`\uFEFF${lf}`, { stripBom: false }), hash);

  // Deterministic: the same text gives the same hash every time, and the empty text has one.
  assert.equal(canonicalContentHash(crlf), canonicalContentHash(crlf));
  assert.equal(canonicalContentHash(""), contentHash(""));
  assert.equal(canonicalContentHash("\r\n\r\n"), canonicalContentHash("\n\n"));

  // The fixture's CRLF copy is the same content as its LF original.
  assert.equal(
    canonicalContentHash(fixtureText("src/a-crlf.setu")),
    canonicalContentHash(fixtureText("src/a.setu")),
  );
  assert.notEqual(contentHash(fixtureText("src/a-crlf.setu")), contentHash(fixtureText("src/a.setu")));

  // `fileContentHash` is the one-shot form of hashing a file.
  assert.equal(fileContentHash(join(FIXTURES, "src", "a.setu")), canonicalContentHash(fixtureText("src/a.setu")));
  assert.equal(fileContentHash(join(FIXTURES, "src", "a-crlf.setu")), fileContentHash(join(FIXTURES, "src", "a.setu")));
});

// ---------------------------------------------------------------------------------------------
// 3. The file hash cache
// ---------------------------------------------------------------------------------------------

test("incremental: the file hash cache is keyed by content, not by a path or a timestamp", () => {
  withTempDir((dir) => {
    const path = join(dir, "a.setu");
    const other = join(dir, "b.setu");
    writeFileSync(path, "fn a() -> Int { 1 }\n", "utf8");
    const cache = new FileHashCache();

    assert.equal(cache.hashOf(path), undefined, "a file never hashed has no hash");
    assert.equal(cache.has(path), false);
    assert.equal(cache.size(), 0);
    assert.deepEqual(cache.entries(), []);

    const first = cache.hashFile(path);
    assert.equal(first, canonicalContentHash("fn a() -> Int { 1 }\n"));
    assert.deepEqual(cache.stats(), { hits: 0, misses: 1 });
    assert.equal(cache.hashOf(path), first);
    assert.equal(cache.has(path), true);
    assert.equal(cache.size(), 1);

    // The same file again: a hit, the same hash.
    assert.equal(cache.hashFile(path), first);
    assert.deepEqual(cache.stats(), { hits: 1, misses: 1 });

    // The same content at another path: the same hash, and a miss — the cache is per path.
    writeFileSync(other, "fn a() -> Int { 1 }\n", "utf8");
    assert.equal(cache.hashFile(other), first);
    assert.deepEqual(cache.stats(), { hits: 1, misses: 2 });
    assert.deepEqual(
      cache.entries(),
      [path, other].sort().map((entry) => ({ path: entry, hash: first })),
      "entries are sorted by path",
    );

    // One changed byte: a new hash, a miss. A CRLF copy of the new content: a hit.
    writeFileSync(path, "fn a() -> Int { 2 }\n", "utf8");
    const changed = cache.hashFile(path);
    assert.notEqual(changed, first);
    assert.equal(cache.hashOf(path), changed);
    assert.deepEqual(cache.stats(), { hits: 1, misses: 3 });
    writeFileSync(path, "fn a() -> Int { 2 }\r\n", "utf8");
    assert.equal(cache.hashFile(path), changed);
    assert.deepEqual(cache.stats(), { hits: 2, misses: 3 });

    // forget, clear and resetStats.
    assert.equal(cache.forget(other), true);
    assert.equal(cache.forget(other), false, "forgetting a file it does not hold is a no-op");
    assert.equal(cache.size(), 1);
    cache.resetStats();
    assert.deepEqual(cache.stats(), { hits: 0, misses: 0 });
    assert.equal(cache.hashOf(path), changed, "resetStats keeps the hashes");
    cache.clear();
    assert.equal(cache.size(), 0);
    assert.equal(cache.hashOf(path), undefined);
    assert.deepEqual(cache.entries(), []);
    assert.deepEqual(cache.stats(), { hits: 0, misses: 0 }, "clear keeps the counters");

    // hashContent with the text in hand; a cache can be built with the normalisations off.
    const raw = new FileHashCache({ normalizeLineEndings: false, stripBom: false });
    assert.equal(raw.hashContent("x", "a\r\n"), contentHash("a\r\n"));
    assert.equal(raw.hashContent("x", "a\n"), contentHash("a\n"));
    assert.deepEqual(raw.stats(), { hits: 0, misses: 2 });
    assert.notEqual(raw.hashContent("x", "a\r\n"), raw.hashContent("x", "a\n"));
    assert.equal(raw.hashContent("x", "\uFEFFa"), contentHash("\uFEFFa"));
  });
});

// ---------------------------------------------------------------------------------------------
// 4. The cache manifest
// ---------------------------------------------------------------------------------------------

test("incremental: the cache manifest is a deterministic JSON file", () => {
  const empty = createManifest();
  assert.equal(empty.version, CACHE_MANIFEST_VERSION);
  assert.deepEqual(empty.entries, {});
  assert.equal(serializeManifest(empty), '{\n  "version": 1,\n  "entries": {}\n}\n');

  // The same entries, from pairs or from an object or in the other order: the same manifest and
  // the same bytes.
  const pairs = createManifest([
    ["b.setu", "h-b"],
    ["a.setu", "h-a"],
  ]);
  const object = createManifest({ "a.setu": "h-a", "b.setu": "h-b" });
  assert.deepEqual(pairs, object);
  assert.deepEqual(Object.keys(pairs.entries), ["a.setu", "b.setu"], "the keys are sorted");
  const text = serializeManifest(pairs);
  assert.equal(serializeManifest(object), text);
  assert.equal(
    text,
    '{\n  "version": 1,\n  "entries": {\n    "a.setu": "h-a",\n    "b.setu": "h-b"\n  }\n}\n',
  );

  // Integer-like keys are written in code-point order too: the entries are written by hand, so
  // JSON.stringify cannot move them to the front.
  const numeric = createManifest([
    ["2", "h2"],
    ["10", "h10"],
    ["a", "ha"],
  ]);
  const numericText = serializeManifest(numeric);
  assert.ok(
    numericText.indexOf('"10"') < numericText.indexOf('"2"'),
    "integer-like keys are sorted by code point, not numerically",
  );
  assert.deepEqual(parseManifest(numericText), numeric);

  // parse round-trips.
  assert.deepEqual(parseManifest(text), pairs);
  assert.deepEqual(parseManifest(serializeManifest(parseManifest(text))), pairs);

  // A saved manifest is a file that round-trips and rewrites byte-identically.
  withTempDir((dir) => {
    const path = join(dir, "nested", "cache-manifest.json");
    saveManifest(path, pairs);
    assert.equal(readFileSync(path, "utf8"), text);
    assert.deepEqual(loadManifest(path), pairs);
    saveManifest(path, object);
    assert.equal(readFileSync(path, "utf8"), text, "the same entries give the same bytes");
    assert.throws(
      () => loadManifest(join(dir, "missing.json")),
      (error: unknown) => error instanceof Error && /ENOENT/.test(error.message),
      "a missing manifest is the caller's ENOENT",
    );
  });

  // A manifest that is not one is a CacheManifestError with a reason.
  const bad = (json: string, reason: CacheManifestErrorReason): void => {
    assert.throws(
      () => parseManifest(json),
      (error: unknown) => error instanceof CacheManifestError && error.reason === reason,
      `${json} -> ${reason}`,
    );
  };
  bad("{ not json", "parse");
  bad("[]", "shape");
  bad("null", "shape");
  bad('"text"', "shape");
  bad('{"version":1}', "shape");
  bad('{"version":1,"entries":[]}', "shape");
  bad('{"version":1,"entries":{"a":1}}', "shape");
  bad('{"version":1,"entries":{"a":""}}', "shape");
  bad('{"version":1,"entries":{"a":"h"},"extra":true}', "shape");
  bad('{"version":1.5,"entries":{}}', "shape");
  bad('{"version":"1","entries":{}}', "shape");
  bad('{"version":2,"entries":{}}', "version");
  assert.throws(
    () => createManifest([["", "h"]]),
    (error: unknown) => error instanceof CacheManifestError && error.reason === "shape",
  );
  assert.throws(
    () => createManifest([["a", ""]]),
    (error: unknown) => error instanceof CacheManifestError && error.reason === "shape",
  );

  // diffManifests names what changed between two runs.
  const before = createManifest([
    ["a.setu", "h1"],
    ["b.setu", "h2"],
    ["c.setu", "h3"],
  ]);
  const after = createManifest([
    ["b.setu", "h2"],
    ["c.setu", "h3-new"],
    ["d.setu", "h4"],
  ]);
  assert.deepEqual(diffManifests(before, after), {
    added: ["d.setu"],
    removed: ["a.setu"],
    changed: ["c.setu"],
    unchanged: ["b.setu"],
  });
  assert.deepEqual(diffManifests(before, before), {
    added: [],
    removed: [],
    changed: [],
    unchanged: ["a.setu", "b.setu", "c.setu"],
  });
  assert.deepEqual(diffManifests(empty, empty), {
    added: [],
    removed: [],
    changed: [],
    unchanged: [],
  });
});

// ---------------------------------------------------------------------------------------------
// 5. The session wiring
// ---------------------------------------------------------------------------------------------

test("incremental: setting an input from content invalidates exactly the queries that read it", () => {
  const session = new IncrementalSession();
  const a = session.input("a.setu");
  const b = session.input("b.setu");
  const readA = session.defineQuery({
    kind: "read",
    key: "a.setu",
    deps: [a],
    compute: (deps) => ({ text: deps.get(a) as string }),
  });
  const readB = session.defineQuery({
    kind: "read",
    key: "b.setu",
    deps: [b],
    compute: (deps) => ({ text: deps.get(b) as string }),
  });
  const both = session.defineQuery({
    kind: "both",
    key: "main",
    deps: [readA, readB],
    compute: (deps) => ({
      a: (deps.get(readA) as { text: string }).text,
      b: (deps.get(readB) as { text: string }).text,
    }),
  });

  // A new input set from CRLF content: canonicalised before it is hashed, and the hash the update
  // reports is the one the graph holds.
  const first = updateInputContent(session, "a.setu", "fn a() -> Int { 1 }\r\n");
  assert.equal(first.changed, true);
  assert.equal(first.previousHash, "");
  assert.equal(first.hash, canonicalContentHash("fn a() -> Int { 1 }\n"));
  assert.equal(first.hash, session.inputHash("a.setu"));
  assert.deepEqual(first.affected, ["both:main", "read:a.setu"], "the transitive dependents, sorted");

  const second = updateInputContent(session, "b.setu", "fn b() -> Int { 2 }\n");
  assert.equal(second.changed, true);
  assert.deepEqual(second.affected, ["both:main", "read:b.setu"]);
  assert.deepEqual(affectedQueries(session, "a.setu"), first.affected);
  assert.deepEqual(affectedQueries(session, "b.setu"), second.affected);

  const value = { a: "fn a() -> Int { 1 }\n", b: "fn b() -> Int { 2 }\n" };
  assert.deepEqual(session.get(both), value, "the query reads the canonical text");
  assert.deepEqual(session.stats(), { computed: 3, reused: 0, invalidated: 0 });

  // The same content in its other line-ending form: no hash change, nothing affected, nothing
  // recomputed.
  session.resetStats();
  const again = updateInputContent(session, "a.setu", "fn a() -> Int { 1 }\n");
  assert.equal(again.changed, false);
  assert.equal(again.previousHash, again.hash);
  assert.equal(again.hash, first.hash);
  assert.deepEqual(again.affected, []);
  assert.deepEqual(session.get(both), value);
  assert.deepEqual(session.stats(), { computed: 0, reused: 3, invalidated: 0 });

  // One changed byte: read:a.setu and both:main recompute, read:b.setu is reused.
  session.resetStats();
  const edit = updateInputContent(session, "a.setu", "fn a() -> Int { 9 }\n");
  assert.equal(edit.changed, true);
  assert.equal(edit.previousHash, first.hash);
  assert.notEqual(edit.hash, first.hash);
  assert.deepEqual(edit.affected, ["both:main", "read:a.setu"]);
  assert.deepEqual(session.get(both), { a: "fn a() -> Int { 9 }\n", b: "fn b() -> Int { 2 }\n" });
  assert.deepEqual(session.queryStats(readA), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(session.queryStats(readB), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(session.stats(), { computed: 2, reused: 1, invalidated: 2 });

  // A new input nobody reads yet: declared, hashed, and it affects nothing.
  const fresh = updateInputContent(session, "new.setu", "x");
  assert.equal(fresh.changed, true);
  assert.deepEqual(fresh.affected, []);
  assert.equal(session.inputHash("new.setu"), canonicalContentHash("x"));

  // An input that does not exist is the graph's error, not a silent empty answer.
  assert.throws(
    () => affectedQueries(session, "nope.setu"),
    (error: unknown) => error instanceof IncrementalError && error.reason === "unknown-query",
  );

  // updateInputFile through a hash cache: the file's content is the input's content, and the
  // second read of the same file is a cache hit.
  withTempDir((dir) => {
    const path = join(dir, "c.setu");
    writeFileSync(path, "fn c() -> Int { 3 }\r\n", "utf8");
    const cache = new FileHashCache();
    const onDisk = session.input("c.setu");
    const read = session.defineQuery({
      kind: "read",
      key: "c.setu",
      deps: [onDisk],
      compute: (deps) => ({ text: deps.get(onDisk) as string }),
    });
    const loaded = updateInputFile(session, "c.setu", path, { cache });
    assert.equal(loaded.changed, true);
    assert.equal(loaded.hash, canonicalContentHash("fn c() -> Int { 3 }\n"));
    assert.deepEqual(loaded.affected, ["read:c.setu"]);
    assert.deepEqual(session.get(read), { text: "fn c() -> Int { 3 }\n" });
    assert.deepEqual(cache.stats(), { hits: 0, misses: 1 });

    const warm = updateInputFile(session, "c.setu", path, { cache });
    assert.equal(warm.changed, false);
    assert.deepEqual(warm.affected, []);
    assert.equal(warm.hash, loaded.hash);
    assert.deepEqual(cache.stats(), { hits: 1, misses: 1 });
  });
});
