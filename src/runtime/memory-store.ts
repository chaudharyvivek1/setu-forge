/** Setu Forge — the runtime memory store and its replay log (WP-082, "Runtime: memory store with
 *  replay log").
 *
 * Plan: `docs/setu-plan/01-language/reference/memory-store.md` — "memory declares a typed store an
 * agent may read and write between runs." and "Every write is logged with the agent id and the
 * trace id so a run can be replayed." `docs/setu-plan/06-verification/replay.md` (VER-010) — "A
 * recorded run reproduces exactly." `docs/setu-plan/06-verification/determinism.md` — the same
 * input gives the same output, keyed by content and never by a timestamp.
 * Work package: WP-082.
 *
 * What this module is
 * -------------------
 * The store a running session keeps its memory in: keyed entries, each with the content hash of
 * its value and a per-key version, plus the append-only log of every mutation. The log is the
 * record a replay reads: `replayMemoryLog(log)` rebuilds the store from the log alone, and
 * `checkMemoryReplay(store)` replays a store's own log and compares the state hash of the rebuilt
 * store with the state hash of the store it was given. A log entry that has been edited — a value
 * swapped, a hash changed, an entry dropped or reordered — is reported as a problem and the
 * replay is not ok.
 *
 * The model
 * ---------
 *   MemoryValue     — a JSON value: `null`, a boolean, a finite number, a string, an array of
 *                     values, or an object whose values are values. Nothing else has a content
 *                     hash, so nothing else is a memory value.
 *   MemoryEntry     — one stored entry: `key`, `value`, `valueHash` (the sha256 hex digest of the
 *                     canonical JSON of the value), `version` (per key, 1 for the first write,
 *                     +1 for every write after it — across a delete, so a key written, deleted and
 *                     written again is at version 3) and `atStep` (the step the entry was last
 *                     written at).
 *   MemoryLogEntry  — one line of the append-only log: `seq`, `op` (`"put"` or `"delete"`),
 *                     `key`, `valueHash`, `atStep`, and for a put the recorded `value` and the
 *                     `version` the write created. A delete records the `valueHash` of the value
 *                     the key held, so the replay can check it removed what the log says it did.
 *   MemoryStore     — the whole state, a value: `schemaVersion`, `step` (the greatest `atStep`
 *                     seen), the `entries` sorted by key, `versions` (the last version assigned to
 *                     each key, including keys no longer present), the `log` and `nextSeq`.
 *
 * The API
 * -------
 *   createMemoryStore({ step? })             -> the empty store
 *   putMemory(store, key, value, atStep?)    -> { ok, store, entry?, problems }
 *   getMemory(store, key)                    -> the entry, or `undefined`
 *   hasMemory(store, key)                    -> whether the key is present
 *   deleteMemory(store, key, atStep?)        -> { ok, store, entry?, problems }
 *   memoryKeys(store)                        -> the keys, in sorted order
 *   memoryStateHash(store)                   -> the sha256 hex digest of the store's state
 *   memoryValueHash(value)                   -> the sha256 hex digest of one value
 *   replayMemoryLog(log, { step? })          -> { ok, store, problems } — the store the log builds
 *   verifyMemoryLog(log)                     -> the problems the log has, `[]` when it replays clean
 *   checkMemoryReplay(store)                 -> { ok, stateHash, replayedHash, problems }
 *   memorySnapshot(store)                    -> the plain JSON snapshot of the state and the log
 *   renderMemorySnapshot(snapshot)           -> the snapshot as deterministic JSON text
 *
 * Every mutation appends exactly one log entry and bumps `nextSeq`; a rejected mutation appends
 * nothing and returns the store it was given. `atStep` defaults to the store's current `step`, and
 * `step` only ever moves forward. `deleteMemory` on a key the store does not hold is refused with
 * `memory-store/key-not-found` — the log records mutations that happened, and nothing happened.
 *
 * Replay and tamper detection
 * ---------------------------
 * `replayMemoryLog` walks the log once, in `seq` order, rebuilding the entries, the versions and
 * the step. It checks, in order: the entry's shape; `seq` is the index it is read at (a dropped or
 * reordered entry is a gap); `atStep` does not go backwards; a put carries a value whose hash is
 * the recorded `valueHash` and a `version` that is the next one for that key; a delete names a key
 * that is present and the `valueHash` of the value it held. Every failure is a problem with the
 * entry's path (`$.log[3].valueHash`), the replay keeps walking so that one replay reports every
 * bad entry, and `ok` is false. A tampered entry therefore never replays silently: either the
 * hash check fails, or the state the log rebuilds hashes differently from the state it was
 * recorded against.
 *
 * Determinism and purity
 * ----------------------
 * There is no I/O, no clock, no randomness and no global state. The only hash is sha256 over
 * canonical JSON (object keys sorted, no whitespace), so two stores with the same entries, the
 * same versions and the same step hash the same, whatever order they were built in. Nothing the
 * caller passes in is modified, and a frozen store, value or log is handled without a throw.
 *
 * What is not here
 * ----------------
 * The store is in memory only: it does not write to a file or an index (the plan's "backed by a
 * file or an index the runtime provides" is the caller's business), it does not record the agent
 * id or the trace id (the caller's log line is the trace's), and it does not merge two logs: a
 * log is one session's sequence, and a second session starts its own `seq` at 0. Size is not
 * capped here; the budget guards (LANG-117) are a separate package.
 */
import { createHash } from "node:crypto";

/** The schema version this module writes into a snapshot. */
export const MEMORY_STORE_SCHEMA_VERSION = 1;

/** The two operations the log records. A store has no other mutation. */
export const MEMORY_LOG_OP = {
  put: "put",
  delete: "delete",
} as const;

/** One operation of `MEMORY_LOG_OP`. */
export type MemoryLogOp = (typeof MEMORY_LOG_OP)[keyof typeof MEMORY_LOG_OP];

/** The longest key the store accepts, in UTF-16 code units. The plan gives no figure; a key is
 *  an identifier the runtime and the trace both carry, so it is kept short. */
export const MEMORY_KEY_MAX_LENGTH = 256;

/** The codes a `MemoryStoreProblem` carries. A code is stable; `path` and `message` say where and
 *  what. */
export const MEMORY_STORE_ISSUE = {
  /** The key is not a non-empty string of at most `MEMORY_KEY_MAX_LENGTH` characters with no
   *  whitespace. */
  badKey: "memory-store/bad-key",
  /** The value is not a JSON value: `undefined`, a function, a symbol, a bigint, a non-finite
   *  number, a non-plain object or a cycle. */
  badValue: "memory-store/bad-value",
  /** The step is not a non-negative integer. */
  badStep: "memory-store/bad-step",
  /** The key is not in the store, so there is nothing to delete. */
  keyNotFound: "memory-store/key-not-found",
  /** A log entry is not a log entry: a missing field, an unknown `op`, a `valueHash` that is not
   *  a sha256 hex digest, or a `put` with no value. */
  badLogEntry: "memory-store/bad-log-entry",
  /** The `seq` of a log entry is not the position it is read at: an entry was dropped, added or
   *  reordered. */
  logSeqGap: "memory-store/log-seq-gap",
  /** The `atStep` of a log entry is lower than the `atStep` of the entry before it. */
  logNotOrdered: "memory-store/log-not-ordered",
  /** The entry does not describe a mutation that could have happened: a value whose hash is not
   *  the recorded `valueHash`, a version that is not the next one for its key, or a delete of a
   *  key the store does not hold. */
  tamperedEntry: "memory-store/tampered-entry",
  /** The log replays clean but the state it rebuilds hashes differently from the store's state. */
  replayMismatch: "memory-store/replay-mismatch",
  /** The snapshot is not a snapshot of this schema. */
  badSnapshot: "memory-store/bad-snapshot",
} as const;

/** One issue code of `MEMORY_STORE_ISSUE`. */
export type MemoryStoreIssueCode = (typeof MEMORY_STORE_ISSUE)[keyof typeof MEMORY_STORE_ISSUE];

/** One thing wrong with a key, a value, a step, a log or a snapshot: a stable `code`, the `path`
 *  it was found at (`$.key`, `$.value.a[0]`, `$.log[3].valueHash`) and a lowercase `message` with
 *  no closing period, so the list reads as `path: message`. */
export interface MemoryStoreProblem {
  readonly code: MemoryStoreIssueCode;
  readonly path: string;
  readonly message: string;
}

/** A JSON value: what a memory entry may hold. `null`, a boolean, a finite number, a string, an
 *  array of values, or an object whose values are values. No `undefined`, no `NaN`/`Infinity`, no
 *  `Date`, `Map` or `Set`, no cycle — those have no content hash. */
export type MemoryValue =
  | null
  | boolean
  | number
  | string
  | readonly MemoryValue[]
  | { readonly [key: string]: MemoryValue };

/** One stored entry. `valueHash` is the sha256 hex digest of the canonical JSON of `value`;
 *  `version` counts the writes to this key (1 for the first, +1 for each after it, across a
 *  delete); `atStep` is the step the entry was last written at. */
export interface MemoryEntry {
  readonly key: string;
  readonly value: MemoryValue;
  readonly valueHash: string;
  readonly version: number;
  readonly atStep: number;
}

/** One line of the append-only log: `seq` (0, 1, 2, … in order), `op`, `key`, `valueHash`,
 *  `atStep`, and — for a put — the recorded `value` and the `version` the write created. A delete
 *  records the `valueHash` of the value the key held. */
export interface MemoryLogEntry {
  readonly seq: number;
  readonly op: MemoryLogOp;
  readonly key: string;
  readonly valueHash: string;
  readonly atStep: number;
  readonly value?: MemoryValue;
  readonly version?: number;
}

/** The store: a value, never mutated. `entries` is sorted by key (UTF-16 code-unit order),
 *  `versions` holds the last version assigned to each key whether or not the key is still
 *  present, and `log` is the append-only history that `nextSeq` counts. */
export interface MemoryStore {
  readonly schemaVersion: number;
  readonly step: number;
  readonly entries: readonly MemoryEntry[];
  readonly versions: Readonly<Record<string, number>>;
  readonly log: readonly MemoryLogEntry[];
  readonly nextSeq: number;
}

/** What `createMemoryStore` takes: the step the store starts at (default 0). */
export interface MemoryStoreOptions {
  readonly step?: number;
}

/** The answer to a put or a delete: `ok` when the mutation happened, in which case `store` is the
 *  new store and `entry` is the entry the mutation produced (the written entry, or the entry the
 *  delete removed); otherwise `problems` says why and `store` is the store that was given,
 *  unchanged. */
export interface MemoryMutationResult {
  readonly ok: boolean;
  readonly store: MemoryStore;
  readonly entry?: MemoryEntry;
  readonly problems: readonly MemoryStoreProblem[];
}

/** The answer to `replayMemoryLog`: `ok` when the log replayed with no problem, the store the log
 *  rebuilds, and every problem the log has. */
export interface MemoryReplayResult {
  readonly ok: boolean;
  readonly store: MemoryStore;
  readonly problems: readonly MemoryStoreProblem[];
}

/** The answer to `checkMemoryReplay`: the state hash of the store, the state hash the store's log
 *  replays to, and the problems — a replay problem, or `replay-mismatch` when the two hashes
 *  differ. */
export interface MemoryReplayCheck {
  readonly ok: boolean;
  readonly stateHash: string;
  readonly replayedHash: string;
  readonly problems: readonly MemoryStoreProblem[];
}

/** The snapshot: the state as plain JSON, with the hash of the state and the hash of the log it
 *  was built from. `renderMemorySnapshot` writes it as text. */
export interface MemorySnapshot {
  readonly schemaVersion: number;
  readonly step: number;
  readonly stateHash: string;
  readonly logHash: string;
  readonly nextSeq: number;
  readonly logLength: number;
  readonly entries: readonly MemoryEntry[];
}

/** A sha256 hex digest: 64 lower-case hex characters. */
const HASH_RE = /^[0-9a-f]{64}$/;

/** Raised when a value has no canonical JSON form, so it has no content hash. */
export class MemoryStoreError extends Error {
  readonly problems: readonly MemoryStoreProblem[];

  constructor(message: string, problems: readonly MemoryStoreProblem[] = []) {
    super(message);
    this.name = "MemoryStoreError";
    this.problems = problems;
  }
}

/** A problem at a path. */
function problem(
  code: MemoryStoreIssueCode,
  path: string,
  message: string,
): MemoryStoreProblem {
  return { code, path, message };
}

/** The sha256 hex digest of a text. */
function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The canonical JSON of a JSON value: object keys sorted, no whitespace. `undefined` members are
 *  left out (they have no JSON form), which is what lets the store's own state objects carry
 *  optional fields. Anything else that is not a JSON value raises `MemoryStoreError`, because
 *  hashing it would invent a value. */
function canonicalJson(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean") return value === true ? "true" : "false";
  if (type === "number") {
    if (!Number.isFinite(value as number)) {
      throw new MemoryStoreError("a memory value cannot be a non-finite number", [
        problem(MEMORY_STORE_ISSUE.badValue, "$", "must be a JSON value, not a non-finite number"),
      ]);
    }
    return JSON.stringify(value);
  }
  if (type === "string") return JSON.stringify(value);
  if (type !== "object") {
    throw new MemoryStoreError(`a memory value cannot be a ${type}`, [
      problem(MEMORY_STORE_ISSUE.badValue, "$", `must be a JSON value, not a ${type}`),
    ]);
  }
  const object = value as object;
  if (seen.has(object)) {
    throw new MemoryStoreError("a memory value cannot contain a cycle", [
      problem(MEMORY_STORE_ISSUE.badValue, "$", "must be a JSON value, not a cycle"),
    ]);
  }
  seen.add(object);
  let out: string;
  if (Array.isArray(object)) {
    out = `[${object.map((item: unknown) => canonicalJson(item, seen)).join(",")}]`;
  } else {
    const record = object as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const member = record[key];
      if (member === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(member, seen)}`);
    }
    out = `{${parts.join(",")}}`;
  }
  seen.delete(object);
  return out;
}

/** The canonical JSON of a JSON value, at the top level. */
function canonical(value: unknown): string {
  return canonicalJson(value, new Set<object>());
}

/** The content hash of a memory value: the sha256 hex digest of its canonical JSON. Two values
 *  hash the same when they are the same JSON, whatever order their keys were written in. Raises
 *  `MemoryStoreError` for a value that is not a JSON value. */
export function memoryValueHash(value: MemoryValue): string {
  return sha256(canonical(value));
}

/** The hash of the empty string — what an empty log and an empty state hash to in their own
 *  right, never a value hash. */
export const MEMORY_EMPTY_HASH = sha256("");

/** Whether a string is a key the store accepts: non-empty, at most `MEMORY_KEY_MAX_LENGTH`
 *  characters, no whitespace and no control character. */
function keyProblems(key: unknown, path: string): MemoryStoreProblem[] {
  if (typeof key !== "string") {
    return [problem(MEMORY_STORE_ISSUE.badKey, path, "must be a string")];
  }
  if (key.length === 0) {
    return [problem(MEMORY_STORE_ISSUE.badKey, path, "must not be empty")];
  }
  if (key.length > MEMORY_KEY_MAX_LENGTH) {
    return [
      problem(
        MEMORY_STORE_ISSUE.badKey,
        path,
        `must be at most ${MEMORY_KEY_MAX_LENGTH} characters, got ${key.length}`,
      ),
    ];
  }
  if (/\s/.test(key)) {
    return [problem(MEMORY_STORE_ISSUE.badKey, path, "must not contain whitespace")];
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(key)) {
    return [problem(MEMORY_STORE_ISSUE.badKey, path, "must not contain a control character")];
  }
  return [];
}

/** Whether a value is a non-negative integer step. */
function stepProblems(step: unknown, path: string): MemoryStoreProblem[] {
  if (typeof step !== "number" || !Number.isInteger(step) || step < 0) {
    return [problem(MEMORY_STORE_ISSUE.badStep, path, "must be a non-negative integer")];
  }
  return [];
}

/** Every reason a value is not a memory value, with its path: `$.value`, `$.value.a[0]`. A value
 *  is a JSON value or nothing — a `Date`, a `Map`, a `Set`, a function, `undefined`, `NaN` and a
 *  cycle are all refused, because none of them has a content hash. */
function valueProblems(
  value: unknown,
  path: string,
  seen: Set<object>,
): MemoryStoreProblem[] {
  if (value === null) return [];
  const type = typeof value;
  if (type === "boolean" || type === "string") return [];
  if (type === "number") {
    return Number.isFinite(value as number)
      ? []
      : [problem(MEMORY_STORE_ISSUE.badValue, path, "must be a finite number")];
  }
  if (type !== "object") {
    return [problem(MEMORY_STORE_ISSUE.badValue, path, `must be a JSON value, not a ${type}`)];
  }
  const object = value as object;
  if (seen.has(object)) {
    return [problem(MEMORY_STORE_ISSUE.badValue, path, "must not be a cycle")];
  }
  if (Array.isArray(object)) {
    seen.add(object);
    const problems: MemoryStoreProblem[] = [];
    object.forEach((item: unknown, index: number) => {
      problems.push(...valueProblems(item, `${path}[${index}]`, seen));
    });
    seen.delete(object);
    return problems;
  }
  const proto: unknown = Object.getPrototypeOf(object);
  if (proto !== Object.prototype && proto !== null) {
    return [
      problem(MEMORY_STORE_ISSUE.badValue, path, "must be a plain object, an array or a primitive"),
    ];
  }
  seen.add(object);
  const problems: MemoryStoreProblem[] = [];
  const record = object as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    problems.push(...valueProblems(record[key], `${path}.${key}`, seen));
  }
  seen.delete(object);
  return problems;
}

/** The empty store, at `step` (default 0). Throws `MemoryStoreError` for a bad step. */
export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryStore {
  const step = options.step ?? 0;
  const problems = stepProblems(step, "$.step");
  if (problems.length > 0) {
    throw new MemoryStoreError("a memory store needs a non-negative integer step", problems);
  }
  return {
    schemaVersion: MEMORY_STORE_SCHEMA_VERSION,
    step,
    entries: [],
    versions: {},
    log: [],
    nextSeq: 0,
  };
}

/** The entry stored under `key`, or `undefined`. */
export function getMemory(store: MemoryStore, key: string): MemoryEntry | undefined {
  return store.entries.find((entry) => entry.key === key);
}

/** Whether the store holds `key`. */
export function hasMemory(store: MemoryStore, key: string): boolean {
  return store.entries.some((entry) => entry.key === key);
}

/** The keys the store holds, in sorted order. */
export function memoryKeys(store: MemoryStore): readonly string[] {
  return store.entries.map((entry) => entry.key);
}

/** The entries with `key` replaced by `entry`, kept sorted by key. */
function withEntry(entries: readonly MemoryEntry[], entry: MemoryEntry): readonly MemoryEntry[] {
  const rest = entries.filter((existing) => existing.key !== entry.key);
  const out = [...rest, entry];
  out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return out;
}

/** Write `value` under `key` at `atStep` (default: the store's current step). The write appends
 *  one `put` entry to the log and gives the key its next version. A bad key, a value that is not
 *  a JSON value or a bad step is refused with every problem, and the store is returned unchanged.
 */
export function putMemory(
  store: MemoryStore,
  key: string,
  value: MemoryValue,
  atStep?: number,
): MemoryMutationResult {
  const step = atStep === undefined ? store.step : atStep;
  const problems: MemoryStoreProblem[] = [
    ...keyProblems(key, "$.key"),
    ...valueProblems(value, "$.value", new Set<object>()),
    ...stepProblems(step, "$.atStep"),
  ];
  if (problems.length > 0) {
    return { ok: false, store, problems };
  }
  const valueHash = memoryValueHash(value);
  const version = (store.versions[key] ?? 0) + 1;
  const entry: MemoryEntry = { key, value, valueHash, version, atStep: step };
  const logEntry: MemoryLogEntry = {
    seq: store.nextSeq,
    op: MEMORY_LOG_OP.put,
    key,
    valueHash,
    atStep: step,
    value,
    version,
  };
  const next: MemoryStore = {
    schemaVersion: store.schemaVersion,
    step: Math.max(store.step, step),
    entries: withEntry(store.entries, entry),
    versions: { ...store.versions, [key]: version },
    log: [...store.log, logEntry],
    nextSeq: store.nextSeq + 1,
  };
  return { ok: true, store: next, entry, problems: [] };
}

/** Delete the entry under `key` at `atStep` (default: the store's current step). The delete
 *  appends one `delete` entry to the log, recording the hash of the value the key held; the key's
 *  version counter is kept, so a later write to the key carries on from where it left off. A key
 *  the store does not hold is refused with `memory-store/key-not-found` and nothing is logged.
 */
export function deleteMemory(
  store: MemoryStore,
  key: string,
  atStep?: number,
): MemoryMutationResult {
  const step = atStep === undefined ? store.step : atStep;
  const problems: MemoryStoreProblem[] = [
    ...keyProblems(key, "$.key"),
    ...stepProblems(step, "$.atStep"),
  ];
  if (problems.length > 0) {
    return { ok: false, store, problems };
  }
  const existing = getMemory(store, key);
  if (existing === undefined) {
    return {
      ok: false,
      store,
      problems: [
        problem(MEMORY_STORE_ISSUE.keyNotFound, "$.key", `no entry is stored under ${JSON.stringify(key)}`),
      ],
    };
  }
  const logEntry: MemoryLogEntry = {
    seq: store.nextSeq,
    op: MEMORY_LOG_OP.delete,
    key,
    valueHash: existing.valueHash,
    atStep: step,
  };
  const next: MemoryStore = {
    schemaVersion: store.schemaVersion,
    step: Math.max(store.step, step),
    entries: store.entries.filter((entry) => entry.key !== key),
    versions: store.versions,
    log: [...store.log, logEntry],
    nextSeq: store.nextSeq + 1,
  };
  return { ok: true, store: next, entry: existing, problems: [] };
}

/** The state a store hashes: the schema version, the step, the versions and, for each entry in
 *  key order, its key, hash, version and step. The values themselves are covered by their
 *  `valueHash`. */
function stateOf(store: MemoryStore): unknown {
  return {
    schemaVersion: store.schemaVersion,
    step: store.step,
    versions: store.versions,
    entries: store.entries.map((entry) => ({
      key: entry.key,
      valueHash: entry.valueHash,
      version: entry.version,
      atStep: entry.atStep,
    })),
  };
}

/** The state hash of a store: the sha256 hex digest of the canonical JSON of its state. Two
 *  stores with the same entries, versions and step hash the same. */
export function memoryStateHash(store: MemoryStore): string {
  return sha256(canonical(stateOf(store)));
}

/** The hash of a log: the sha256 hex digest of the canonical JSON of its entries, so a snapshot
 *  pins the log as well as the state. */
export function memoryLogHash(log: readonly MemoryLogEntry[]): string {
  return sha256(canonical(log));
}

/** The store the log rebuilds, and every problem the log has. The log is walked once, in `seq`
 *  order; every entry is checked and every problem reported with the entry's path, and the replay
 *  keeps going past a bad entry so one call reports them all. The store is returned best-effort
 *  when `ok` is false. */
export function replayMemoryLog(
  log: readonly MemoryLogEntry[],
  options: MemoryStoreOptions = {},
): MemoryReplayResult {
  const problems: MemoryStoreProblem[] = [];
  const start = options.step ?? 0;
  const startProblems = stepProblems(start, "$.step");
  if (startProblems.length > 0) {
    problems.push(...startProblems);
  }
  let store: MemoryStore = {
    schemaVersion: MEMORY_STORE_SCHEMA_VERSION,
    step: startProblems.length === 0 ? start : 0,
    entries: [],
    versions: {},
    log: [],
    nextSeq: 0,
  };
  let lastStep = store.step;
  const lines = Array.isArray(log) ? log : [];
  if (!Array.isArray(log)) {
    problems.push(problem(MEMORY_STORE_ISSUE.badLogEntry, "$.log", "must be an array of log entries"));
  }

  lines.forEach((entry, index) => {
    const path = `$.log[${index}]`;
    const before = problems.length;
    const record: Partial<MemoryLogEntry> =
      entry !== null && typeof entry === "object" ? (entry as Partial<MemoryLogEntry>) : {};

    if (entry === null || typeof entry !== "object") {
      problems.push(problem(MEMORY_STORE_ISSUE.badLogEntry, path, "must be a log entry object"));
      return;
    }
    if (record.seq !== index) {
      problems.push(
        problem(
          MEMORY_STORE_ISSUE.logSeqGap,
          `${path}.seq`,
          `must be ${index}, got ${JSON.stringify(record.seq ?? null)}`,
        ),
      );
    }
    const op = record.op;
    if (op !== MEMORY_LOG_OP.put && op !== MEMORY_LOG_OP.delete) {
      problems.push(
        problem(
          MEMORY_STORE_ISSUE.badLogEntry,
          `${path}.op`,
          `must be "put" or "delete", got ${JSON.stringify(op ?? null)}`,
        ),
      );
    }
    problems.push(...keyProblems(record.key, `${path}.key`));
    if (typeof record.valueHash !== "string" || !HASH_RE.test(record.valueHash)) {
      problems.push(
        problem(
          MEMORY_STORE_ISSUE.badLogEntry,
          `${path}.valueHash`,
          "must be a sha256 hex digest of 64 lower-case hex characters",
        ),
      );
    }
    const stepIssues = stepProblems(record.atStep, `${path}.atStep`);
    problems.push(...stepIssues);
    if (stepIssues.length === 0) {
      const atStep = record.atStep as number;
      if (atStep < lastStep) {
        problems.push(
          problem(
            MEMORY_STORE_ISSUE.logNotOrdered,
            `${path}.atStep`,
            `must not go backwards: ${atStep} follows ${lastStep}`,
          ),
        );
      } else {
        lastStep = atStep;
      }
    }
    if (problems.length > before) return;

    const key = record.key as string;
    const atStep = record.atStep as number;
    const valueHash = record.valueHash as string;

    if (op === MEMORY_LOG_OP.put) {
      if (record.value === undefined) {
        problems.push(
          problem(MEMORY_STORE_ISSUE.badLogEntry, `${path}.value`, "a put entry must record its value"),
        );
        return;
      }
      const valueIssues = valueProblems(record.value, `${path}.value`, new Set<object>());
      problems.push(...valueIssues);
      if (valueIssues.length > 0) return;
      const expectedHash = memoryValueHash(record.value);
      if (expectedHash !== valueHash) {
        problems.push(
          problem(
            MEMORY_STORE_ISSUE.tamperedEntry,
            `${path}.valueHash`,
            `is ${valueHash} but the recorded value hashes to ${expectedHash}`,
          ),
        );
        return;
      }
      const expectedVersion = (store.versions[key] ?? 0) + 1;
      if (record.version !== expectedVersion) {
        problems.push(
          problem(
            MEMORY_STORE_ISSUE.tamperedEntry,
            `${path}.version`,
            `must be ${expectedVersion} for ${JSON.stringify(key)}, got ${JSON.stringify(record.version ?? null)}`,
          ),
        );
        return;
      }
      const written: MemoryEntry = {
        key,
        value: record.value,
        valueHash,
        version: expectedVersion,
        atStep,
      };
      const line: MemoryLogEntry = {
        seq: index,
        op: MEMORY_LOG_OP.put,
        key,
        valueHash,
        atStep,
        value: record.value,
        version: expectedVersion,
      };
      store = {
        schemaVersion: store.schemaVersion,
        step: Math.max(store.step, atStep),
        entries: withEntry(store.entries, written),
        versions: { ...store.versions, [key]: expectedVersion },
        log: [...store.log, line],
        nextSeq: store.nextSeq + 1,
      };
      return;
    }

    // A delete: the key must be present, and the recorded hash must be the hash of what it held.
    const held = getMemory(store, key);
    if (held === undefined) {
      problems.push(
        problem(
          MEMORY_STORE_ISSUE.tamperedEntry,
          `${path}.key`,
          `deletes ${JSON.stringify(key)}, which is not in the store at this point of the log`,
        ),
      );
      return;
    }
    if (held.valueHash !== valueHash) {
      problems.push(
        problem(
          MEMORY_STORE_ISSUE.tamperedEntry,
          `${path}.valueHash`,
          `is ${valueHash} but ${JSON.stringify(key)} held a value hashing to ${held.valueHash}`,
        ),
      );
      return;
    }
    const line: MemoryLogEntry = {
      seq: index,
      op: MEMORY_LOG_OP.delete,
      key,
      valueHash,
      atStep,
    };
    store = {
      schemaVersion: store.schemaVersion,
      step: Math.max(store.step, atStep),
      entries: store.entries.filter((item) => item.key !== key),
      versions: store.versions,
      log: [...store.log, line],
      nextSeq: store.nextSeq + 1,
    };
  });

  return { ok: problems.length === 0, store, problems };
}

/** The problems a log has, `[]` when it replays clean. */
export function verifyMemoryLog(log: readonly MemoryLogEntry[]): readonly MemoryStoreProblem[] {
  return replayMemoryLog(log).problems;
}

/** Replay a store's own log and compare the state hash the log rebuilds with the state hash the
 *  store has. `ok` when the log replays with no problem and the two hashes are equal. */
export function checkMemoryReplay(store: MemoryStore): MemoryReplayCheck {
  const stateHash = memoryStateHash(store);
  const replayed = replayMemoryLog(store.log, { step: 0 });
  const replayedHash = memoryStateHash(replayed.store);
  const problems: MemoryStoreProblem[] = [...replayed.problems];
  if (problems.length === 0 && replayedHash !== stateHash) {
    problems.push(
      problem(
        MEMORY_STORE_ISSUE.replayMismatch,
        "$.log",
        `the log replays to state ${replayedHash} but the store hashes to ${stateHash}`,
      ),
    );
  }
  return { ok: problems.length === 0, stateHash, replayedHash, problems };
}

/** The snapshot of a store: the state as plain JSON — the entries with their values and hashes,
 *  the step, the state hash, the hash of the log and the counters. Deterministic: two equal stores
 *  snapshot deep-equal. */
export function memorySnapshot(store: MemoryStore): MemorySnapshot {
  return {
    schemaVersion: store.schemaVersion,
    step: store.step,
    stateHash: memoryStateHash(store),
    logHash: memoryLogHash(store.log),
    nextSeq: store.nextSeq,
    logLength: store.log.length,
    entries: store.entries.map((entry) => ({
      key: entry.key,
      value: entry.value,
      valueHash: entry.valueHash,
      version: entry.version,
      atStep: entry.atStep,
    })),
  };
}

/** The snapshot as text: canonical JSON (keys sorted, no whitespace) and one trailing newline, so
 *  two equal snapshots are the same bytes. */
export function renderMemorySnapshot(snapshot: MemorySnapshot): string {
  return `${canonical(snapshot)}\n`;
}

/** Read a snapshot back: `{ ok, snapshot?, problems }`. A snapshot of another schema, or one with
 *  a missing or malformed field, is refused with every problem and no snapshot. The entries are
 *  checked the way a value is: a snapshot carrying a value that is not a JSON value is refused. */
export function parseMemorySnapshot(text: string): {
  readonly ok: boolean;
  readonly snapshot?: MemorySnapshot;
  readonly problems: readonly MemoryStoreProblem[];
} {
  const problems: MemoryStoreProblem[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      problems: [problem(MEMORY_STORE_ISSUE.badSnapshot, "$", "must be JSON")],
    };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      problems: [problem(MEMORY_STORE_ISSUE.badSnapshot, "$", "must be a snapshot object")],
    };
  }
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== MEMORY_STORE_SCHEMA_VERSION) {
    problems.push(
      problem(
        MEMORY_STORE_ISSUE.badSnapshot,
        "$.schemaVersion",
        `must be ${MEMORY_STORE_SCHEMA_VERSION}, got ${JSON.stringify(record.schemaVersion ?? null)}`,
      ),
    );
  }
  problems.push(...stepProblems(record.step, "$.step"));
  for (const field of ["stateHash", "logHash"] as const) {
    const value = record[field];
    if (typeof value !== "string" || !HASH_RE.test(value)) {
      problems.push(
        problem(
          MEMORY_STORE_ISSUE.badSnapshot,
          `$.${field}`,
          "must be a sha256 hex digest of 64 lower-case hex characters",
        ),
      );
    }
  }
  if (typeof record.nextSeq !== "number" || !Number.isInteger(record.nextSeq) || record.nextSeq < 0) {
    problems.push(
      problem(MEMORY_STORE_ISSUE.badSnapshot, "$.nextSeq", "must be a non-negative integer"),
    );
  }
  if (
    typeof record.logLength !== "number" ||
    !Number.isInteger(record.logLength) ||
    record.logLength < 0
  ) {
    problems.push(
      problem(MEMORY_STORE_ISSUE.badSnapshot, "$.logLength", "must be a non-negative integer"),
    );
  }
  const rawEntries = record.entries;
  if (!Array.isArray(rawEntries)) {
    problems.push(problem(MEMORY_STORE_ISSUE.badSnapshot, "$.entries", "must be an array of entries"));
  } else {
    rawEntries.forEach((raw: unknown, index: number) => {
      const path = `$.entries[${index}]`;
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        problems.push(problem(MEMORY_STORE_ISSUE.badSnapshot, path, "must be an entry object"));
        return;
      }
      const item = raw as Record<string, unknown>;
      problems.push(...keyProblems(item.key, `${path}.key`));
      const valueIssues = valueProblems(item.value, `${path}.value`, new Set<object>());
      problems.push(...valueIssues);
      if (typeof item.valueHash !== "string" || !HASH_RE.test(item.valueHash)) {
        problems.push(
          problem(
            MEMORY_STORE_ISSUE.badSnapshot,
            `${path}.valueHash`,
            "must be a sha256 hex digest of 64 lower-case hex characters",
          ),
        );
      } else if (valueIssues.length === 0) {
        const expected = memoryValueHash(item.value as MemoryValue);
        if (expected !== item.valueHash) {
          problems.push(
            problem(
              MEMORY_STORE_ISSUE.tamperedEntry,
              `${path}.valueHash`,
              `is ${item.valueHash} but the entry's value hashes to ${expected}`,
            ),
          );
        }
      }
      if (
        typeof item.version !== "number" ||
        !Number.isInteger(item.version) ||
        item.version < 1
      ) {
        problems.push(
          problem(MEMORY_STORE_ISSUE.badSnapshot, `${path}.version`, "must be a positive integer"),
        );
      }
      problems.push(...stepProblems(item.atStep, `${path}.atStep`));
    });
  }
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  return { ok: true, snapshot: parsed as MemorySnapshot, problems: [] };
}
