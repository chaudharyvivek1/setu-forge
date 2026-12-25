/** WP-082 acceptance test — the runtime memory store and its replay log.
 *
 * Plan: `docs/setu-plan/01-language/reference/memory-store.md` — "memory declares a typed store an
 * agent may read and write between runs." and "Every write is logged with the agent id and the
 * trace id so a run can be replayed." `docs/setu-plan/06-verification/replay.md` (VER-010) — "A
 * recorded run reproduces exactly."
 * Work package: WP-082 (runtime: memory store with replay log).
 *
 * The store is a value: put, get and delete, each entry with the content hash of its value and a
 * per-key version, every mutation appended to an append-only log as
 * `{ seq, op, key, valueHash, atStep }`, a replay that rebuilds the store from the log alone, a
 * snapshot, and a check that the replay reproduces the same state hash. A log entry edited after
 * the fact is detected.
 *
 * Sections of the test:
 *   1. "runtime: memory store with replay log" — the acceptance test: put/get/delete work; the
 *      log replays to the same state hash; a tampered log entry is detected;
 *   2. the entry: the content hash of the value, the per-key version across a delete, the step;
 *   3. the log: one entry per mutation, the seq counter, and nothing appended by a rejected
 *      mutation;
 *   4. replay: the store the log rebuilds is the store, and its state hash is the state hash;
 *   5. tamper detection: an edited value, an edited hash, a dropped entry, a reordered entry, a
 *      delete of a key that was never there, a version that is not the next one, and a store
 *      whose log no longer matches its entries;
 *   6. the checks: keys, values and steps are refused before anything is written;
 *   7. the snapshot: deterministic text, the same hash, and a round trip that refuses a snapshot
 *      of another schema or with a value that is not a JSON value;
 *   8. purity and determinism: nothing given in is modified, a frozen store is handled, and two
 *      identical runs are deep-equal;
 *   9. the fixtures under tests/fixtures/runtime-memory: the valid log replays to its recorded
 *      state hash, the tampered log and the log with a gap are detected, and the snapshot reads
 *      back.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  MEMORY_KEY_MAX_LENGTH,
  MEMORY_LOG_OP,
  MEMORY_STORE_ISSUE,
  MEMORY_STORE_SCHEMA_VERSION,
  MemoryStoreError,
  checkMemoryReplay,
  createMemoryStore,
  deleteMemory,
  getMemory,
  hasMemory,
  memoryKeys,
  memoryLogHash,
  memorySnapshot,
  memoryStateHash,
  memoryValueHash,
  parseMemorySnapshot,
  putMemory,
  renderMemorySnapshot,
  replayMemoryLog,
  verifyMemoryLog,
  type MemoryLogEntry,
  type MemoryStore,
  type MemoryValue,
} from "../../src/runtime/memory-store.js";

/** The compiled test runs from dist/tests/runtime, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "runtime-memory");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A fixture log, parsed. */
function fixtureLog(name: string): readonly MemoryLogEntry[] {
  return (JSON.parse(fixture(name)) as { log: MemoryLogEntry[] }).log;
}

/** The store the acceptance test builds: three writes, a delete and a rewrite, at steps 0 to 4. */
function builtStore(): MemoryStore {
  let store = createMemoryStore();
  const put = (key: string, value: MemoryValue, step: number): void => {
    const result = putMemory(store, key, value, step);
    assert.equal(result.ok, true, JSON.stringify(result.problems));
    store = result.store;
  };
  put("goal", "ship WP-082", 0);
  put("notes", { a: 1, b: [true, null, "x"] }, 1);
  put("goal", "ship WP-082 with a replay log", 2);
  const deleted = deleteMemory(store, "notes", 3);
  assert.equal(deleted.ok, true);
  store = deleted.store;
  put("notes", ["re-written"], 4);
  return store;
}

/** A deep copy of a log, so a tamper case never edits a fixture in place. */
function cloneLog(log: readonly MemoryLogEntry[]): MemoryLogEntry[] {
  return JSON.parse(JSON.stringify(log)) as MemoryLogEntry[];
}

/** Freeze a value and everything under it. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const member of Object.values(value as Record<string, unknown>)) deepFreeze(member);
    Object.freeze(value);
  }
  return value;
}

/** The codes of a problem list, in order. */
function codes(problems: readonly { code: string }[]): string[] {
  return problems.map((item) => item.code);
}

test("runtime: memory store with replay log", async (t) => {
  await t.test("put, get and delete work", () => {
    let store = createMemoryStore();
    assert.equal(getMemory(store, "goal"), undefined);
    assert.equal(hasMemory(store, "goal"), false);
    assert.deepStrictEqual(memoryKeys(store), []);

    const first = putMemory(store, "goal", "ship WP-082", 0);
    assert.equal(first.ok, true);
    assert.deepStrictEqual(first.problems, []);
    store = first.store;

    assert.deepStrictEqual(getMemory(store, "goal"), {
      key: "goal",
      value: "ship WP-082",
      valueHash: memoryValueHash("ship WP-082"),
      version: 1,
      atStep: 0,
    });
    assert.equal(hasMemory(store, "goal"), true);
    assert.deepStrictEqual(memoryKeys(store), ["goal"]);

    const second = putMemory(store, "alpha", { n: 2 }, 1);
    assert.equal(second.ok, true);
    store = second.store;
    assert.deepStrictEqual(memoryKeys(store), ["alpha", "goal"], "keys are sorted");

    const deleted = deleteMemory(store, "goal", 2);
    assert.equal(deleted.ok, true);
    assert.deepStrictEqual(deleted.entry, getMemory(store, "goal"), "the delete answers the entry");
    store = deleted.store;

    assert.equal(getMemory(store, "goal"), undefined);
    assert.equal(hasMemory(store, "goal"), false);
    assert.deepStrictEqual(memoryKeys(store), ["alpha"]);

    const again = deleteMemory(store, "goal", 3);
    assert.equal(again.ok, false);
    assert.deepStrictEqual(codes(again.problems), [MEMORY_STORE_ISSUE.keyNotFound]);
    assert.equal(again.store, store, "a refused delete returns the store it was given");
  });

  await t.test("the log replays to the same state hash", () => {
    const store = builtStore();
    const check = checkMemoryReplay(store);
    assert.equal(check.ok, true, JSON.stringify(check.problems));
    assert.equal(check.replayedHash, check.stateHash);
    assert.equal(check.replayedHash, memoryStateHash(store));

    const replayed = replayMemoryLog(store.log);
    assert.equal(replayed.ok, true, JSON.stringify(replayed.problems));
    assert.equal(memoryStateHash(replayed.store), memoryStateHash(store));
    assert.deepStrictEqual(replayed.store.entries, store.entries);
    assert.deepStrictEqual(replayed.store.versions, store.versions);
    assert.equal(replayed.store.step, store.step);
    assert.deepStrictEqual(replayed.store.log, store.log);
    assert.equal(replayed.store.nextSeq, store.nextSeq);
    assert.deepStrictEqual(replayed.store, store, "the log rebuilds the whole store");
  });

  await t.test("a tampered log entry is detected", () => {
    const store = builtStore();
    const log = cloneLog(store.log);
    const target = log[4];
    assert.ok(target !== undefined && target.op === MEMORY_LOG_OP.put);
    log[4] = { ...target, value: ["tampered"] };

    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.deepStrictEqual(codes(replayed.problems), [MEMORY_STORE_ISSUE.tamperedEntry]);
    assert.equal(replayed.problems[0]?.path, "$.log[4].valueHash");
    assert.notEqual(memoryStateHash(replayed.store), memoryStateHash(store));

    // A store carrying the tampered log no longer passes its own replay check.
    const tampered: MemoryStore = { ...store, log };
    const check = checkMemoryReplay(tampered);
    assert.equal(check.ok, false);
    assert.ok(codes(check.problems).includes(MEMORY_STORE_ISSUE.tamperedEntry));
    assert.equal(check.stateHash, memoryStateHash(store));
    assert.notEqual(check.replayedHash, check.stateHash);

    // A hash edited on its own is caught too.
    const edited = cloneLog(store.log);
    const last = edited[4];
    assert.ok(last !== undefined);
    edited[4] = { ...last, valueHash: memoryValueHash("something else") };
    assert.deepStrictEqual(codes(verifyMemoryLog(edited)), [MEMORY_STORE_ISSUE.tamperedEntry]);
  });
});

test("runtime: a memory entry carries a content hash and a per-key version", () => {
  let store = createMemoryStore();
  const first = putMemory(store, "notes", { b: 2, a: 1 }, 0);
  assert.equal(first.ok, true);
  store = first.store;
  assert.deepStrictEqual(first.entry, {
    key: "notes",
    value: { b: 2, a: 1 },
    valueHash: memoryValueHash({ a: 1, b: 2 }),
    version: 1,
    atStep: 0,
  });
  assert.equal(
    first.entry?.valueHash,
    memoryValueHash({ a: 1, b: 2 }),
    "the hash is keyed by content, not by key order",
  );
  assert.match(first.entry?.valueHash ?? "", /^[0-9a-f]{64}$/);

  const second = putMemory(store, "notes", { a: 1, b: 2 }, 1);
  assert.equal(second.ok, true);
  store = second.store;
  assert.equal(second.entry?.version, 2, "a write to the same key bumps the version");
  assert.equal(
    second.entry?.valueHash,
    first.entry?.valueHash,
    "the same value has the same hash at a new version",
  );
  assert.equal(second.entry?.atStep, 1);

  const deleted = deleteMemory(store, "notes", 2);
  assert.equal(deleted.ok, true);
  store = deleted.store;
  assert.equal(store.versions["notes"], 2, "the version counter survives a delete");

  const third = putMemory(store, "notes", { a: 1, b: 2 }, 3);
  assert.equal(third.ok, true);
  store = third.store;
  assert.equal(third.entry?.version, 3, "a key written, deleted and written again is at 3");

  // Two keys have their own counters, and a value hashes the same whatever key it sits under.
  const other = putMemory(store, "other", { a: 1, b: 2 }, 4);
  assert.equal(other.entry?.version, 1);
  assert.equal(other.entry?.valueHash, third.entry?.valueHash);

  // Values of every JSON shape are accepted and each hashes differently.
  const shapes: MemoryValue[] = [null, true, 0, "0", [], {}, [1], { a: null }];
  const hashes = shapes.map((value) => memoryValueHash(value));
  assert.equal(new Set(hashes).size, shapes.length, "every shape hashes differently");
  assert.equal(memoryValueHash(-0), memoryValueHash(0));
});

test("runtime: every mutation appends one log entry and a refused one appends nothing", () => {
  const store = builtStore();
  assert.deepStrictEqual(
    store.log.map((entry) => entry.seq),
    [0, 1, 2, 3, 4],
    "seq counts from 0 in order",
  );
  assert.equal(store.nextSeq, 5);
  assert.equal(store.step, 4);
  assert.deepStrictEqual(
    store.log.map((entry) => entry.op),
    ["put", "put", "put", "delete", "put"],
  );
  assert.deepStrictEqual(
    store.log.map((entry) => entry.key),
    ["goal", "notes", "goal", "notes", "notes"],
  );
  assert.deepStrictEqual(
    store.log.map((entry) => entry.atStep),
    [0, 1, 2, 3, 4],
  );

  const put = store.log[0];
  assert.deepStrictEqual(put, {
    seq: 0,
    op: "put",
    key: "goal",
    valueHash: memoryValueHash("ship WP-082"),
    atStep: 0,
    value: "ship WP-082",
    version: 1,
  });

  const del = store.log[3];
  assert.deepStrictEqual(del, {
    seq: 3,
    op: "delete",
    key: "notes",
    valueHash: memoryValueHash({ a: 1, b: [true, null, "x"] }),
    atStep: 3,
  });
  assert.equal("value" in (del ?? {}), false, "a delete records no value");
  assert.equal("version" in (del ?? {}), false, "a delete records no version");

  // The log is append-only: every earlier entry is the same object, byte for byte.
  const before = JSON.stringify(store.log);
  const next = putMemory(store, "third", 1, 5);
  assert.equal(next.ok, true);
  const after = next.store.log;
  assert.equal(after.length, 6);
  assert.deepStrictEqual(after.slice(0, 5), store.log);
  assert.equal(JSON.stringify(store.log), before, "the store it was given is untouched");
  assert.equal(after[5]?.seq, 5);

  // A refused mutation logs nothing and leaves nextSeq alone.
  const badPut = putMemory(store, "", 1, 6);
  assert.equal(badPut.ok, false);
  assert.equal(badPut.store, store);
  const missing = deleteMemory(store, "nothing-here", 6);
  assert.equal(missing.ok, false);
  assert.equal(missing.store, store);
  assert.equal(store.log.length, 5);
  assert.equal(store.nextSeq, 5);

  // `atStep` defaults to the store's current step, and the step only moves forward.
  const sameStep = putMemory(store, "fourth", 4);
  assert.equal(sameStep.ok, true);
  assert.equal(sameStep.entry?.atStep, 4);
  assert.equal(sameStep.store.log[5]?.atStep, 4);
  const earlier = putMemory(sameStep.store, "fifth", 5, 2);
  assert.equal(earlier.ok, true);
  assert.equal(earlier.entry?.atStep, 2, "the entry records the step it was written at");
  assert.equal(earlier.store.step, 4, "the store's step does not go backwards");
});

test("runtime: a log replays to the same store and the same state hash", () => {
  const store = builtStore();

  // Replay of the empty log is the empty store, and of a store with no mutations too.
  const empty = replayMemoryLog([]);
  assert.equal(empty.ok, true);
  assert.deepStrictEqual(empty.store, createMemoryStore());
  assert.equal(memoryStateHash(empty.store), memoryStateHash(createMemoryStore()));

  // The step is part of the state: two empty stores at different steps hash differently, and a
  // replay's step is the greatest atStep the log records.
  assert.notEqual(
    memoryStateHash(createMemoryStore({ step: 2 })),
    memoryStateHash(createMemoryStore()),
  );
  const atStep3 = putMemory(createMemoryStore(), "k", 1, 3);
  assert.equal(atStep3.ok, true);
  const replayedStep = replayMemoryLog(atStep3.store.log);
  assert.equal(replayedStep.ok, true);
  assert.equal(replayedStep.store.step, 3);
  assert.equal(memoryStateHash(replayedStep.store), memoryStateHash(atStep3.store));

  // Two writes in the other order at the same step: the same state, hashed the same, whatever
  // order the log recorded them in — and the log is the only thing that differs.
  const a = putMemory(createMemoryStore(), "b", 2, 0);
  const b = putMemory(createMemoryStore(), "a", 1, 0);
  const ab = putMemory(a.store, "a", 1, 0);
  const ba = putMemory(b.store, "b", 2, 0);
  assert.deepStrictEqual(memoryKeys(ab.store), ["a", "b"], "the entries are sorted by key");
  assert.deepStrictEqual(ab.store.entries, ba.store.entries);
  assert.equal(memoryStateHash(ab.store), memoryStateHash(ba.store), "the same state hashes the same");
  assert.deepStrictEqual(
    ab.store.log.map((entry) => entry.key),
    ["b", "a"],
  );
  assert.deepStrictEqual(
    ba.store.log.map((entry) => entry.key),
    ["a", "b"],
  );
  assert.notEqual(memoryLogHash(ab.store.log), memoryLogHash(ba.store.log));
  assert.equal(checkMemoryReplay(ab.store).ok, true);
  assert.equal(checkMemoryReplay(ba.store).ok, true);

  // `checkMemoryReplay` reports a store whose entries were edited without the log.
  const entries = store.entries.map((entry) =>
    entry.key === "goal" ? { ...entry, value: "edited", valueHash: memoryValueHash("edited") } : entry,
  );
  const divergent: MemoryStore = { ...store, entries };
  const check = checkMemoryReplay(divergent);
  assert.equal(check.ok, false);
  assert.deepStrictEqual(codes(check.problems), [MEMORY_STORE_ISSUE.replayMismatch]);
  assert.equal(check.problems[0]?.path, "$.log");
  assert.equal(check.replayedHash, memoryStateHash(store));
  assert.notEqual(check.stateHash, check.replayedHash);

  // A store whose log is a prefix of the real log also diverges.
  const truncated: MemoryStore = { ...store, log: store.log.slice(0, 3) };
  assert.equal(checkMemoryReplay(truncated).ok, false);
  assert.deepStrictEqual(codes(checkMemoryReplay(truncated).problems), [
    MEMORY_STORE_ISSUE.replayMismatch,
  ]);

  // verifyMemoryLog is the problems of the replay, `[]` when the log is clean.
  assert.deepStrictEqual(verifyMemoryLog(store.log), []);
  assert.deepStrictEqual(verifyMemoryLog(store.log), replayMemoryLog(store.log).problems);
});

test("runtime: a tampered log entry is detected with its path", async (t) => {
  const store = builtStore();

  await t.test("an edited value", () => {
    const log = cloneLog(store.log);
    const entry = log[2];
    assert.ok(entry !== undefined && entry.op === MEMORY_LOG_OP.put);
    log[2] = { ...entry, value: "ship WP-082, but different" };
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.deepStrictEqual(codes(replayed.problems), [MEMORY_STORE_ISSUE.tamperedEntry]);
    assert.equal(replayed.problems[0]?.path, "$.log[2].valueHash");
    assert.match(replayed.problems[0]?.message ?? "", /hashes to [0-9a-f]{64}/);
  });

  await t.test("an edited hash", () => {
    const log = cloneLog(store.log);
    const entry = log[4];
    assert.ok(entry !== undefined);
    log[4] = { ...entry, valueHash: "0".repeat(64) };
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.deepStrictEqual(codes(replayed.problems), [MEMORY_STORE_ISSUE.tamperedEntry]);
    assert.equal(replayed.problems[0]?.path, "$.log[4].valueHash");
  });

  await t.test("a dropped entry leaves a gap in seq", () => {
    const log = cloneLog(store.log);
    log.splice(2, 1);
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.equal(replayed.problems[0]?.code, MEMORY_STORE_ISSUE.logSeqGap);
    assert.equal(replayed.problems[0]?.path, "$.log[2].seq");
    assert.match(replayed.problems[0]?.message ?? "", /must be 2/);
  });

  await t.test("two entries swapped", () => {
    const log = cloneLog(store.log);
    const first = log[1];
    const second = log[2];
    assert.ok(first !== undefined && second !== undefined);
    log[1] = second;
    log[2] = first;
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.ok(codes(replayed.problems).includes(MEMORY_STORE_ISSUE.logSeqGap));
    assert.deepStrictEqual(
      replayed.problems.filter((item) => item.code === MEMORY_STORE_ISSUE.logSeqGap).map((i) => i.path),
      ["$.log[1].seq", "$.log[2].seq"],
    );
  });

  await t.test("a delete of a key that was never there", () => {
    const log = cloneLog(store.log);
    log.splice(3, 0, {
      seq: 3,
      op: "delete",
      key: "ghost",
      valueHash: memoryValueHash("boo"),
      atStep: 3,
    });
    log.forEach((entry, index) => {
      log[index] = { ...entry, seq: index };
    });
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.deepStrictEqual(codes(replayed.problems), [MEMORY_STORE_ISSUE.tamperedEntry]);
    assert.equal(replayed.problems[0]?.path, "$.log[3].key");
    assert.match(replayed.problems[0]?.message ?? "", /not in the store/);
  });

  await t.test("a delete whose recorded hash is not the value it removed", () => {
    const log = cloneLog(store.log);
    const entry = log[3];
    assert.ok(entry !== undefined && entry.op === MEMORY_LOG_OP.delete);
    log[3] = { ...entry, valueHash: memoryValueHash("something else") };
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.deepStrictEqual(codes(replayed.problems), [MEMORY_STORE_ISSUE.tamperedEntry]);
    assert.equal(replayed.problems[0]?.path, "$.log[3].valueHash");
  });

  await t.test("a version that is not the next one for its key", () => {
    const log = cloneLog(store.log);
    const entry = log[2];
    assert.ok(entry !== undefined);
    log[2] = { ...entry, version: 7 };
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.deepStrictEqual(codes(replayed.problems), [MEMORY_STORE_ISSUE.tamperedEntry]);
    assert.equal(replayed.problems[0]?.path, "$.log[2].version");
  });

  await t.test("a put with no value, and an unknown op", () => {
    const noValue = cloneLog(store.log);
    const entry = noValue[0];
    assert.ok(entry !== undefined);
    const { value: _dropped, ...withoutValue } = entry;
    noValue[0] = withoutValue;
    const first = replayMemoryLog(noValue);
    assert.equal(first.ok, false);
    assert.equal(first.problems[0]?.code, MEMORY_STORE_ISSUE.badLogEntry);
    assert.equal(first.problems[0]?.path, "$.log[0].value");

    const badOp = cloneLog(store.log);
    badOp[0] = { ...badOp[0]!, op: "update" as never };
    const second = replayMemoryLog(badOp);
    assert.equal(second.ok, false);
    assert.equal(second.problems[0]?.code, MEMORY_STORE_ISSUE.badLogEntry);
    assert.equal(second.problems[0]?.path, "$.log[0].op");

    const badHash = cloneLog(store.log);
    badHash[0] = { ...badHash[0]!, valueHash: "not-a-hash" };
    const third = replayMemoryLog(badHash);
    assert.equal(third.ok, false);
    assert.equal(third.problems[0]?.path, "$.log[0].valueHash");
  });

  await t.test("an atStep that goes backwards, and a log that is not an array", () => {
    const log = cloneLog(store.log);
    const entry = log[4];
    assert.ok(entry !== undefined);
    log[4] = { ...entry, atStep: 1 };
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.equal(replayed.problems[0]?.code, MEMORY_STORE_ISSUE.logNotOrdered);
    assert.equal(replayed.problems[0]?.path, "$.log[4].atStep");
    assert.match(replayed.problems[0]?.message ?? "", /must not go backwards/);

    const notALog = replayMemoryLog(null as never);
    assert.equal(notALog.ok, false);
    assert.deepStrictEqual(codes(notALog.problems), [MEMORY_STORE_ISSUE.badLogEntry]);
  });

  await t.test("every bad entry is reported in one replay", () => {
    const log = cloneLog(store.log);
    log[0] = { ...log[0]!, valueHash: "0".repeat(64) };
    log[2] = { ...log[2]!, valueHash: "1".repeat(64) };
    const replayed = replayMemoryLog(log);
    assert.equal(replayed.ok, false);
    assert.deepStrictEqual(codes(replayed.problems), [
      MEMORY_STORE_ISSUE.tamperedEntry,
      MEMORY_STORE_ISSUE.tamperedEntry,
    ]);
    assert.deepStrictEqual(
      replayed.problems.map((item) => item.path),
      ["$.log[0].valueHash", "$.log[2].valueHash"],
    );
  });
});

test("runtime: keys, values and steps are refused before anything is written", () => {
  const store = createMemoryStore();

  const badKeys: unknown[] = ["", "has space", "tab\there", "nl\nhere", "x".repeat(MEMORY_KEY_MAX_LENGTH + 1), 7, null, undefined];
  for (const key of badKeys) {
    const result = putMemory(store, key as string, 1, 0);
    assert.equal(result.ok, false, JSON.stringify(key));
    assert.deepStrictEqual(codes(result.problems), [MEMORY_STORE_ISSUE.badKey]);
    assert.equal(result.problems[0]?.path, "$.key");
    assert.equal(result.store, store);
  }
  assert.equal(putMemory(store, "x".repeat(MEMORY_KEY_MAX_LENGTH), 1, 0).ok, true);
  assert.equal(putMemory(store, "a-b_c.d:e/f", 1, 0).ok, true, "punctuation is a fine key");

  const cycle: Record<string, unknown> = { name: "loop" };
  cycle["self"] = cycle;
  const badValues: unknown[] = [
    undefined,
    () => 1,
    Symbol("s"),
    Number.NaN,
    Number.POSITIVE_INFINITY,
    new Date(0),
    new Map([["a", 1]]),
    new Set([1]),
    cycle,
    { a: undefined },
    [1, undefined],
  ];
  for (const value of badValues) {
    const result = putMemory(store, "k", value as MemoryValue, 0);
    assert.equal(result.ok, false, String(value));
    assert.deepStrictEqual(codes(result.problems), [MEMORY_STORE_ISSUE.badValue]);
    assert.ok(
      result.problems[0]?.path.startsWith("$.value") === true,
      `the path is under $.value, got ${result.problems[0]?.path}`,
    );
    assert.equal(result.store, store);
    assert.equal(result.entry, undefined);
  }

  // A nested bad value is reported at its own path, and a plain object with a null prototype is
  // still a JSON object.
  const nested = putMemory(store, "k", { a: [1, { b: Number.NaN }] } as MemoryValue, 0);
  assert.equal(nested.ok, false);
  assert.equal(nested.problems[0]?.path, "$.value.a[1].b");
  const nullProto: MemoryValue = Object.assign(Object.create(null) as object, { a: 1 }) as MemoryValue;
  assert.equal(putMemory(store, "k", nullProto, 0).ok, true);

  // A bad step, on a put and on a delete.
  for (const step of [-1, 1.5, Number.NaN, "3", null]) {
    const result = putMemory(store, "k", 1, step as number);
    assert.equal(result.ok, false, String(step));
    assert.deepStrictEqual(codes(result.problems), [MEMORY_STORE_ISSUE.badStep]);
    assert.equal(result.problems[0]?.path, "$.atStep");
    const del = deleteMemory(store, "k", step as number);
    assert.equal(del.ok, false);
    assert.ok(codes(del.problems).includes(MEMORY_STORE_ISSUE.badStep));
  }

  // Every problem at once: a bad key, a bad value and a bad step in one call.
  const all = putMemory(store, "", Number.NaN as never, -1);
  assert.equal(all.ok, false);
  assert.deepStrictEqual(codes(all.problems), [
    MEMORY_STORE_ISSUE.badKey,
    MEMORY_STORE_ISSUE.badValue,
    MEMORY_STORE_ISSUE.badStep,
  ]);

  // A store cannot be created at a bad step; the error carries its problem.
  assert.throws(
    () => createMemoryStore({ step: -2 }),
    (error: unknown) => {
      assert.ok(error instanceof MemoryStoreError);
      assert.equal(error.name, "MemoryStoreError");
      assert.deepStrictEqual(codes(error.problems), [MEMORY_STORE_ISSUE.badStep]);
      return true;
    },
  );
  assert.throws(() => memoryValueHash(Number.NaN as never), MemoryStoreError);
});

test("runtime: the snapshot is deterministic text and reads back", () => {
  const store = builtStore();
  const snapshot = memorySnapshot(store);

  assert.equal(snapshot.schemaVersion, MEMORY_STORE_SCHEMA_VERSION);
  assert.equal(snapshot.step, 4);
  assert.equal(snapshot.stateHash, memoryStateHash(store));
  assert.equal(snapshot.logHash, memoryLogHash(store.log));
  assert.equal(snapshot.logLength, 5);
  assert.equal(snapshot.nextSeq, 5);
  assert.deepStrictEqual(snapshot.entries, store.entries);

  const text = renderMemorySnapshot(snapshot);
  assert.equal(text.endsWith("\n"), true);
  assert.equal(text.trimEnd().includes("\n"), false, "canonical JSON is one line");
  assert.equal(renderMemorySnapshot(memorySnapshot(store)), text, "the same store, the same bytes");
  assert.equal(text, renderMemorySnapshot(memorySnapshot(builtStore())));
  assert.equal(JSON.stringify(JSON.parse(text)) !== "", true);

  const parsed = parseMemorySnapshot(text);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.problems));
  assert.deepStrictEqual(parsed.snapshot, snapshot);
  assert.equal(renderMemorySnapshot(parsed.snapshot ?? snapshot), text);

  // An empty store snapshots too, with the hash of the empty state.
  const empty = memorySnapshot(createMemoryStore());
  assert.deepStrictEqual(empty.entries, []);
  assert.equal(empty.logLength, 0);
  assert.equal(empty.stateHash, memoryStateHash(createMemoryStore()));
  assert.equal(parseMemorySnapshot(renderMemorySnapshot(empty)).ok, true);

  // A snapshot of another schema, one that is not JSON and one with a bad entry are refused.
  const otherSchema = JSON.parse(text) as Record<string, unknown>;
  otherSchema["schemaVersion"] = MEMORY_STORE_SCHEMA_VERSION + 1;
  const refused = parseMemorySnapshot(JSON.stringify(otherSchema));
  assert.equal(refused.ok, false);
  assert.equal(refused.problems[0]?.path, "$.schemaVersion");
  assert.equal(refused.snapshot, undefined);

  assert.deepStrictEqual(codes(parseMemorySnapshot("{not json").problems), [
    MEMORY_STORE_ISSUE.badSnapshot,
  ]);

  const edited = JSON.parse(text) as { entries: { value: unknown }[] };
  edited.entries[0]!.value = "edited after the fact";
  const tampered = parseMemorySnapshot(JSON.stringify(edited));
  assert.equal(tampered.ok, false);
  assert.deepStrictEqual(codes(tampered.problems), [MEMORY_STORE_ISSUE.tamperedEntry]);
  assert.equal(tampered.problems[0]?.path, "$.entries[0].valueHash");

  // The snapshot's log hash is the log's, so a log edited after the snapshot shows up.
  const otherLog = cloneLog(store.log);
  otherLog[0] = { ...otherLog[0]!, atStep: 0, key: "elsewhere" };
  assert.notEqual(memoryLogHash(otherLog), snapshot.logHash);
});

test("runtime: the store is a value — nothing given in is modified and repeats are equal", () => {
  const store = builtStore();
  const frozen = deepFreeze(builtStore());
  const value = deepFreeze({ a: 1, b: [true, null, "x"] }) as MemoryValue;

  assert.deepStrictEqual(frozen, store, "two identical runs build the same store");
  assert.equal(memoryStateHash(frozen), memoryStateHash(store));

  const put = putMemory(frozen, "frozen", value, 5);
  assert.equal(put.ok, true);
  assert.equal(put.store.entries.length, store.entries.length + 1);
  assert.equal(frozen.entries.length, 2, "the frozen store is unchanged");
  assert.deepStrictEqual(frozen, store);

  const deleted = deleteMemory(frozen, "goal", 5);
  assert.equal(deleted.ok, true);
  assert.equal(deleted.store.entries.length, 1);
  assert.equal(frozen.entries.length, 2);

  // The replayed store is a value too: replaying a frozen log twice gives two equal stores.
  const log = deepFreeze(cloneLog(store.log));
  const first = replayMemoryLog(log);
  const second = replayMemoryLog(log);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.deepStrictEqual(first.store, second.store);
  assert.equal(first.store === second.store, false);
  assert.deepStrictEqual(log, store.log);

  // A frozen store passes its replay check, and the check does not change it.
  const check = checkMemoryReplay(frozen);
  assert.equal(check.ok, true, JSON.stringify(check.problems));
  assert.deepStrictEqual(frozen, store);

  // Nothing the caller handed in is modified: the entry keeps the value it was given.
  const held = getMemory(store, "notes");
  assert.deepStrictEqual(held?.value, ["re-written"]);
  assert.equal(hasMemory(store, "goal"), true);
});

test("runtime: the runtime-memory fixtures replay, tamper and snapshot as recorded", () => {
  const recorded = JSON.parse(fixture("log-valid.json")) as {
    schemaVersion: number;
    stateHash: string;
    step: number;
    log: MemoryLogEntry[];
    entries: unknown[];
  };

  // The valid log replays clean, to the state hash it was recorded against, and the store the
  // log rebuilds carries the recorded entries and the recorded step.
  const replayed = replayMemoryLog(recorded.log);
  assert.equal(replayed.ok, true, JSON.stringify(replayed.problems));
  assert.equal(memoryStateHash(replayed.store), recorded.stateHash);
  assert.deepStrictEqual(replayed.store.entries, recorded.entries);
  assert.equal(replayed.store.step, recorded.step);
  assert.equal(replayed.store.entries.length, 2);
  assert.equal(recorded.log.length, 5);
  assert.deepStrictEqual(verifyMemoryLog(recorded.log), []);
  assert.equal(checkMemoryReplay(replayed.store).ok, true);

  // The same log, rebuilt from nothing, is the store the log describes: version 2 for both keys,
  // the deleted value at step 3 and the rewritten one at step 4.
  assert.deepStrictEqual(memoryKeys(replayed.store), ["goal", "notes"]);
  assert.equal(getMemory(replayed.store, "goal")?.version, 2);
  assert.equal(getMemory(replayed.store, "notes")?.version, 2);
  assert.deepStrictEqual(getMemory(replayed.store, "notes")?.value, ["re-written"]);
  assert.equal(replayed.store.versions["notes"], 2);

  // The tampered fixture is the same log with log[1].value.a edited from 1 to 2: the hash no
  // longer matches the value, and the replay says so at the entry's path.
  const tampered = fixtureLog("log-tampered.json");
  const tamperedReplay = replayMemoryLog(tampered);
  assert.equal(tamperedReplay.ok, false);
  assert.equal(tamperedReplay.problems[0]?.path, "$.log[1].valueHash");
  assert.equal(tamperedReplay.problems[0]?.code, MEMORY_STORE_ISSUE.tamperedEntry);
  assert.deepStrictEqual(
    codes(tamperedReplay.problems),
    tamperedReplay.problems.map(() => MEMORY_STORE_ISSUE.tamperedEntry),
    "the edit breaks the entry and the entries after it that depend on it",
  );
  assert.equal(tamperedReplay.problems.length, 3);
  assert.notEqual(memoryStateHash(tamperedReplay.store), recorded.stateHash);

  // The gap fixture is the same log with log[2] dropped: seq 2 is missing.
  const gap = fixtureLog("log-gap.json");
  const gapReplay = replayMemoryLog(gap);
  assert.equal(gapReplay.ok, false);
  assert.equal(gapReplay.problems[0]?.code, MEMORY_STORE_ISSUE.logSeqGap);
  assert.equal(gapReplay.problems[0]?.path, "$.log[2].seq");

  // The snapshot fixture is the snapshot of the store the valid log builds.
  const snapshotText = fixture("snapshot-valid.json");
  assert.equal(snapshotText, renderMemorySnapshot(memorySnapshot(replayed.store)));
  const parsed = parseMemorySnapshot(snapshotText);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.problems));
  assert.deepStrictEqual(parsed.snapshot, memorySnapshot(replayed.store));
  assert.equal(parsed.snapshot?.stateHash, recorded.stateHash);
  assert.equal(parsed.snapshot?.logHash, memoryLogHash(recorded.log));
  assert.equal(parsed.snapshot?.schemaVersion, recorded.schemaVersion);
});
