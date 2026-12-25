/** WP-069 acceptance test — the concurrency checker: lock order and send rules.
 *
 * WP-069 names two checks: a lock-order check (two locks acquired in conflicting orders on
 * different paths are a deadlock risk) and a send-rule check (sending a value that is not Send —
 * a borrowed reference, a non-transferable handle). The plan names the codes: E6010 (lock order
 * cycle, ADR-048, VER-018), E6007 (sending a non-sendable value across a task boundary, LANG-074,
 * LANG-081) and E6011 (mutex held across an await).
 *
 * Sections:
 *   1. "concurrency: lock order and send rules" — the acceptance test itself: a consistent lock
 *      order passes, two conflicting orders are reported, sending a non-sendable value is
 *      reported;
 *   2. the fixture inventory: every `fail-*` fixture reports the code its name promises, every
 *      `NN-*` fixture is clean, and every `model-*.json` model reports what it is named for;
 *   3. the records: E6007, E6010 and E6011 are the plan's "Compiler record" blocks verbatim, and
 *      every diagnostic the checker emits carries the record of its code;
 *   4. the lock graph: edges, cycles, a three-lock cycle, re-entering one lock, declared per-type
 *      orders (ADR-048), and the detail that names the paths;
 *   5. the send rules and the await-in-lock rule in detail;
 *   6. reading Setu source: `modelFromSource` reads `Mutex.new` / `.with(...)` nesting, branches,
 *      loops, `channel[T](...)` / `Channel.new(...)` sends, impl methods and agent tasks;
 *   7. determinism and purity: the same model gives the same result, the model is not mutated,
 *      and the diagnostics come out in a stable order.
 *
 * The fixtures live in tests/fixtures/concurrency/: `NN-<what>.setu` are clean sources,
 * `fail-<what>.setu` must produce the diagnostic their name promises, and `model-*.json` are
 * concurrency models for the facts Setu source cannot express yet (a borrowed reference, an
 * await point, a per-type lock order declaration).
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkConcurrency,
  checkConcurrencySource,
  compareConcurrencyDiagnostics,
  CONCURRENCY_CODES,
  concurrencyDiagnostic,
  DIAGNOSTIC_RECORDS,
  EMPTY_SPAN,
  findLockOrderCycles,
  HANDLE_TYPE_NAMES,
  isSendable,
  lockOrderEdges,
  modelFromSource,
  type ConcurrencyDiagnostic,
  type ConcurrencyDiagnosticCode,
  type ConcurrencyModel,
  type SendFact,
} from "../../src/concurrency/check.js";

/** The compiled test runs from dist/tests/concurrency, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "concurrency");
const PLAN_DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function fixtureModel(name: string): ConcurrencyModel {
  return JSON.parse(fixtureText(name)) as ConcurrencyModel;
}

/** The plan's own "Compiler record" JSON block for a diagnostic page. */
function planRecord(file: string): unknown {
  const text = readFileSync(join(PLAN_DIAGNOSTICS, file), "utf8");
  const match = /```json\s*\n([\s\S]*?)```/.exec(text);
  assert.ok(match !== null && match[1] !== undefined, `no Compiler record block in ${file}`);
  return JSON.parse(match[1]);
}

function codes(diagnostics: readonly ConcurrencyDiagnostic[]): string[] {
  return diagnostics.map((d) => d.code);
}

// ---- 1. the acceptance test ----------------------------------------------------------------

test("concurrency: lock order and send rules", () => {
  // A consistent lock order passes: both branches take `accounts` before `ledger`.
  const consistent = checkConcurrencySource(fixtureText("01-consistent-lock-order.setu"));
  assert.equal(consistent.ok, true);
  assert.deepEqual(consistent.diagnostics, []);
  assert.deepEqual(
    consistent.edges.map((e) => `${e.before}>${e.after}`),
    ["accounts>ledger"],
  );

  // Two conflicting orders are reported: one branch takes `accounts` then `ledger`, the other
  // takes `ledger` then `accounts`.
  const conflict = checkConcurrencySource(fixtureText("fail-lock-order-conflict.setu"));
  assert.equal(conflict.ok, false);
  assert.deepEqual(codes(conflict.diagnostics), ["E6010"]);
  assert.deepEqual(conflict.cycles.map((c) => c.locks), [["accounts", "ledger", "accounts"]]);
  const lockOrder = conflict.diagnostics[0];
  assert.ok(lockOrder !== undefined);
  assert.equal(lockOrder.title, "Lock order cycle");
  assert.equal(
    lockOrder.detail,
    "Lock order cycle `accounts` -> `ledger` -> `accounts`: `accounts` is taken before `ledger` " +
      "in `main` on the path `entry/then`, and `ledger` is taken before `accounts` in `main` on " +
      "the path `entry/else`.",
  );
  assert.equal(
    lockOrder.fix,
    "Break the cycle by copying a value or reordering the locks.",
  );
  assert.ok(lockOrder.span.start < lockOrder.span.end, "the finding has a source span");

  // Sending a non-sendable value is reported: a mutex handle sent on a channel.
  const handle = checkConcurrencySource(fixtureText("fail-send-handle.setu"));
  assert.equal(handle.ok, false);
  assert.deepEqual(codes(handle.diagnostics), ["E6007"]);
  const send = handle.diagnostics[0];
  assert.ok(send !== undefined);
  assert.equal(send.title, "Sending a non-sendable value across a task boundary");
  assert.equal(send.detail, "`main` sends `guard`, a non-transferable `Mutex` handle, to channel `tx`.");
  assert.equal(send.fix, "Make the value Shared, or copy it.");

  // Sending an owned value is clean.
  const owned = checkConcurrencySource(fixtureText("02-send-owned-value.setu"));
  assert.equal(owned.ok, true);
  assert.deepEqual(owned.diagnostics, []);
});

// ---- 2. the fixture inventory --------------------------------------------------------------

/** Every `.setu` fixture and the codes it must report. A fixture not listed here must be clean. */
const SOURCE_FIXTURES: Readonly<Record<string, readonly ConcurrencyDiagnosticCode[]>> = {
  "fail-lock-order-conflict.setu": ["E6010"],
  "fail-send-handle.setu": ["E6007"],
};

/** Every `model-*.json` fixture and the codes it must report. */
const MODEL_FIXTURES: Readonly<Record<string, readonly ConcurrencyDiagnosticCode[]>> = {
  "model-await-in-lock.json": ["E6011"],
  "model-declared-order-cycle.json": ["E6010"],
  "model-lock-order-cycle.json": ["E6010"],
  "model-send-borrowed.json": ["E6007"],
  "model-three-lock-cycle.json": ["E6010"],
};

test("concurrency: the fixture inventory", () => {
  const names = readdirSync(FIXTURES).sort();
  const sources = names.filter((n) => n.endsWith(".setu"));
  const models = names.filter((n) => n.endsWith(".json"));

  assert.ok(sources.length >= 5, "the source fixtures are present");
  assert.ok(models.length >= 8, "the model fixtures are present");

  for (const name of sources) {
    const expected = SOURCE_FIXTURES[name] ?? [];
    const result = checkConcurrencySource(fixtureText(name));
    assert.deepEqual(codes(result.diagnostics), [...expected], `${name} reports ${expected.join(", ") || "nothing"}`);
    assert.equal(result.ok, expected.length === 0, `${name} ok flag`);
  }

  for (const name of models) {
    const expected = MODEL_FIXTURES[name] ?? [];
    const result = checkConcurrency(fixtureModel(name));
    assert.deepEqual(codes(result.diagnostics), [...expected], `${name} reports ${expected.join(", ") || "nothing"}`);
    assert.equal(result.ok, expected.length === 0, `${name} ok flag`);
  }

  // Every failing fixture is listed, and every listed name exists: a fixture is either clean or
  // named with the code it must report.
  const listed = [...Object.keys(SOURCE_FIXTURES), ...Object.keys(MODEL_FIXTURES)].sort();
  assert.deepEqual(listed.filter((n) => !names.includes(n)), [], "every listed fixture exists on disk");
  // A fixture that is not listed was checked as clean by the loops above, so every fixture on
  // disk is either clean or named with the code it reports.
});

// ---- 3. the records are the plan's ---------------------------------------------------------

test("concurrency: the records are the plan's", () => {
  assert.deepEqual(CONCURRENCY_CODES, ["E6007", "E6010", "E6011"]);
  for (const code of CONCURRENCY_CODES) {
    const record = DIAGNOSTIC_RECORDS[code];
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    assert.deepEqual({ ...record }, planRecord(`${code}.md`), `${code} matches the plan's record`);
  }

  // The style guide's machine-checked rules (docs/diagnostics/style-guide.md DS-04..DS-09).
  for (const code of CONCURRENCY_CODES) {
    const record = DIAGNOSTIC_RECORDS[code];
    assert.ok(record.title.length <= 60, `${code} title is at most 60 characters`);
    assert.ok(!record.title.endsWith("."), `${code} title has no trailing period`);
    assert.ok(record.cause.length <= 160 && record.cause.endsWith("."), `${code} cause is one sentence`);
    assert.ok(record.fix.length <= 160 && record.fix.endsWith("."), `${code} fix is one sentence`);
    for (const text of [record.title, record.cause, record.fix]) {
      assert.ok(!/[`*_<>!]/.test(text), `${code} text is plain: ${text}`);
    }
  }

  // A diagnostic built from the table carries the record's fields unchanged.
  const built = concurrencyDiagnostic("E6010", EMPTY_SPAN, "detail");
  assert.equal(built.title, DIAGNOSTIC_RECORDS.E6010.title);
  assert.equal(built.cause, DIAGNOSTIC_RECORDS.E6010.cause);
  assert.equal(built.fix, DIAGNOSTIC_RECORDS.E6010.fix);
  assert.equal(built.detail, "detail");
  assert.deepEqual(built.span, { start: 0, end: 0 });

  // Every diagnostic the fixtures produce carries the record of its code.
  for (const name of readdirSync(FIXTURES).filter((n) => n.endsWith(".setu")).sort()) {
    for (const d of checkConcurrencySource(fixtureText(name)).diagnostics) {
      const record = DIAGNOSTIC_RECORDS[d.code];
      assert.equal(d.title, record.title);
      assert.equal(d.severity, record.severity);
      assert.equal(d.cause, record.cause);
      assert.equal(d.fix, record.fix);
    }
  }
});

// ---- 4. the lock graph ---------------------------------------------------------------------

test("concurrency: a lock order cycle across two functions is one finding", () => {
  const model = fixtureModel("model-lock-order-cycle.json");
  const edges = lockOrderEdges(model);
  assert.deepEqual(
    edges.map((e) => `${e.before}>${e.after} in ${e.fn} (${e.path})`),
    ["accounts>ledger in deposit (entry)", "ledger>accounts in withdraw (entry)"],
  );
  const result = checkConcurrency(model);
  assert.deepEqual(codes(result.diagnostics), ["E6010"]);
  const finding = result.diagnostics[0];
  assert.ok(finding !== undefined);
  assert.equal(
    finding.detail,
    "Lock order cycle `accounts` -> `ledger` -> `accounts`: `accounts` is taken before `ledger` " +
      "in `deposit` on the path `entry`, and `ledger` is taken before `accounts` in `withdraw` " +
      "on the path `entry`.",
  );
  // The fact carries no span, so the finding falls back to the empty span.
  assert.deepEqual(finding.span, { start: 0, end: 0 });
});

test("concurrency: a three-lock cycle is reported as one cycle, not three pairs", () => {
  const result = checkConcurrency(fixtureModel("model-three-lock-cycle.json"));
  assert.deepEqual(result.cycles.map((c) => c.locks), [["a", "b", "c", "a"]]);
  assert.deepEqual(codes(result.diagnostics), ["E6010"]);
  const finding = result.diagnostics[0];
  assert.ok(finding !== undefined);
  assert.equal(
    finding.detail,
    "Lock order cycle `a` -> `b` -> `c` -> `a`: `a` is taken before `b` in `stepOne` on the " +
      "path `entry`, `b` is taken before `c` in `stepTwo` on the path `entry`, and `c` is taken " +
      "before `a` in `stepThree` on the path `entry`.",
  );
});

test("concurrency: re-entering one lock is not a cycle", () => {
  const model = fixtureModel("model-reentrant-lock.json");
  const result = checkConcurrency(model);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.cycles, []);
  assert.deepEqual(
    result.edges.map((e) => `${e.before}>${e.after}`),
    ["accounts>ledger"],
  );
});

test("concurrency: declared per-type lock orders are checked (ADR-048)", () => {
  // Two types declare opposite orders: the plan's own E6010 case.
  const cycle = checkConcurrency(fixtureModel("model-declared-order-cycle.json"));
  assert.deepEqual(codes(cycle.diagnostics), ["E6010"]);
  const finding = cycle.diagnostics[0];
  assert.ok(finding !== undefined);
  assert.equal(
    finding.detail,
    "Lock order cycle `accounts` -> `ledger` -> `accounts`: `accounts` is taken before `ledger` " +
      "in the lock order declared for `Account`, and `ledger` is taken before `accounts` in the " +
      "lock order declared for `Ledger`.",
  );
  assert.equal(cycle.edges.every((e) => e.declared), true);

  // Two types that declare the same order are consistent.
  const ok = checkConcurrency(fixtureModel("model-declared-order-ok.json"));
  assert.deepEqual(ok.diagnostics, []);
  assert.equal(ok.ok, true);

  // A declaration and an observed path are the same graph: a function that takes the locks the
  // other way round from the declaration is the cycle.
  const mixed = checkConcurrency({
    lockOrders: [{ holder: "Account", locks: ["accounts", "ledger"] }],
    lockPaths: [{ fn: "main", path: "entry", locks: ["ledger", "accounts"] }],
  });
  assert.deepEqual(codes(mixed.diagnostics), ["E6010"]);
});

test("concurrency: the graph is a graph, not a pair of paths", () => {
  // `a` before `b` on one path and `b` before `c` on another do not make a cycle on their own.
  const chain: ConcurrencyModel = {
    lockPaths: [
      { fn: "one", path: "entry", locks: ["a", "b"] },
      { fn: "two", path: "entry", locks: ["b", "c"] },
    ],
  };
  assert.deepEqual(checkConcurrency(chain).diagnostics, []);

  // Closing the chain makes a cycle.
  const closed: ConcurrencyModel = {
    lockPaths: [...(chain.lockPaths ?? []), { fn: "three", path: "entry", locks: ["c", "a"] }],
  };
  assert.deepEqual(findLockOrderCycles(lockOrderEdges(closed)).map((c) => c.locks), [["a", "b", "c", "a"]]);

  // One path with three locks yields the three pairwise edges.
  const onePath: ConcurrencyModel = { lockPaths: [{ fn: "main", path: "entry", locks: ["a", "b", "c"] }] };
  assert.deepEqual(
    lockOrderEdges(onePath).map((e) => `${e.before}>${e.after}`),
    ["a>b", "a>c", "b>c"],
  );

  // An empty model and a single-lock path are clean.
  assert.equal(checkConcurrency({}).ok, true);
  assert.equal(checkConcurrency({ lockPaths: [{ fn: "main", path: "entry", locks: ["a"] }] }).ok, true);
});

// ---- 5. the send rules and the await rule ---------------------------------------------------

test("concurrency: send rules name the value and the reason", () => {
  // A borrowed reference sent on a channel.
  const borrowed = checkConcurrency(fixtureModel("model-send-borrowed.json"));
  assert.deepEqual(codes(borrowed.diagnostics), ["E6007"]);
  const borrowedFinding = borrowed.diagnostics[0];
  assert.ok(borrowedFinding !== undefined);
  assert.equal(
    borrowedFinding.detail,
    "`main` sends `user`, a borrowed reference, to channel `tx`.",
  );

  // An owned value is sendable.
  const clean = checkConcurrency(fixtureModel("model-send-clean.json"));
  assert.deepEqual(clean.diagnostics, []);

  // A handle with no declared type still names the reason.
  const untyped: SendFact = { fn: "main", channel: "tx", value: "handle", kind: "handle" };
  const handle = checkConcurrency({ sends: [untyped] });
  assert.equal(handle.diagnostics[0]?.detail, "`main` sends `handle`, a non-transferable handle, to channel `tx`.");

  // Several sends are reported in span order, each on its own.
  const many = checkConcurrency({
    sends: [
      { fn: "a", channel: "tx", value: "one", kind: "borrowed", span: { start: 10, end: 20 } },
      { fn: "a", channel: "tx", value: "two", kind: "handle", type: "Mutex", span: { start: 2, end: 8 } },
      { fn: "a", channel: "tx", value: "three", kind: "owned", span: { start: 0, end: 1 } },
    ],
  });
  assert.deepEqual(codes(many.diagnostics), ["E6007", "E6007"]);
  assert.deepEqual(
    many.diagnostics.map((d) => d.detail),
    [
      "`a` sends `two`, a non-transferable `Mutex` handle, to channel `tx`.",
      "`a` sends `one`, a borrowed reference, to channel `tx`.",
    ],
  );

  // Only an owned value is sendable.
  assert.equal(isSendable("owned"), true);
  assert.equal(isSendable("borrowed"), false);
  assert.equal(isSendable("handle"), false);
});

test("concurrency: a mutex held across an await is E6011", () => {
  const held = checkConcurrency(fixtureModel("model-await-in-lock.json"));
  assert.deepEqual(codes(held.diagnostics), ["E6011"]);
  const finding = held.diagnostics[0];
  assert.ok(finding !== undefined);
  assert.equal(finding.title, "Mutex held across an await");
  assert.equal(finding.detail, "`refresh` suspends at an await while holding the lock `accounts`.");
  assert.equal(finding.fix, "Release the lock before the await.");

  // An await with no lock held is clean.
  assert.deepEqual(checkConcurrency(fixtureModel("model-await-clean.json")).diagnostics, []);

  // Two locks held reads as a list.
  const two = checkConcurrency({ awaits: [{ fn: "refresh", held: ["accounts", "ledger"] }] });
  assert.equal(
    two.diagnostics[0]?.detail,
    "`refresh` suspends at an await while holding the locks `accounts` and `ledger`.",
  );
  const three = checkConcurrency({ awaits: [{ fn: "refresh", held: ["a", "b", "c"] }] });
  assert.equal(
    three.diagnostics[0]?.detail,
    "`refresh` suspends at an await while holding the locks `a`, `b` and `c`.",
  );
});

test("concurrency: the three checks are independent and are reported together", () => {
  const result = checkConcurrency({
    lockPaths: [
      { fn: "main", path: "entry/then", locks: ["a", "b"], span: { start: 30, end: 40 } },
      { fn: "main", path: "entry/else", locks: ["b", "a"], span: { start: 50, end: 60 } },
    ],
    sends: [{ fn: "main", channel: "tx", value: "r", kind: "borrowed", span: { start: 5, end: 9 } }],
    awaits: [{ fn: "main", held: ["a"], span: { start: 70, end: 80 } }],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result.diagnostics), ["E6007", "E6010", "E6011"]);
  assert.deepEqual(result.counts, { paths: 2, sends: 1, awaits: 1 });
});

// ---- 6. reading Setu source -----------------------------------------------------------------

test("concurrency: modelFromSource reads locks, branches, loops and sends", () => {
  // Nested `with` is a path of two locks.
  const nested = modelFromSource(
    fixtureText("03-single-lock-and-deep-path.setu"),
  );
  assert.deepEqual(
    nested.lockPaths?.map((p) => [p.fn, p.path, p.locks]),
    [
      ["main", "entry", ["a"]],
      ["main", "entry", ["a", "b"]],
      ["main", "entry", ["a", "b", "c"]],
    ],
  );
  assert.deepEqual(nested.sends, []);
  assert.deepEqual(nested.awaits, []);
  assert.deepEqual(nested.lockOrders, []);

  // A branch labels its paths.
  const branched = modelFromSource(fixtureText("fail-lock-order-conflict.setu"));
  assert.deepEqual(
    branched.lockPaths?.map((p) => p.path),
    ["entry/then", "entry/then", "entry/else", "entry/else"],
  );

  // A loop labels its path.
  const looped = modelFromSource(`fn main() -> int {
  let a = Mutex.new(0)
  let b = Mutex.new(0)
  for i in items {
    a.with(fn(x) b.with(fn(y) x + y))
  }
}`);
  assert.deepEqual(looped.lockPaths?.map((p) => p.path), ["entry/loop", "entry/loop"]);

  // A channel bound to `channel[T](...)` and a send of a literal.
  const sent = modelFromSource(fixtureText("02-send-owned-value.setu"));
  assert.deepEqual(sent.sends, [{ fn: "main", channel: "tx", value: "1", kind: "owned" }]);

  // `Channel.new` is a channel too, and a mutex handle sent on it is a handle.
  const handle = modelFromSource(`fn main() -> int {
  let guard = Mutex.new(0)
  let tx = Channel.new(4)
  tx.send(guard)
  0
}`);
  assert.deepEqual(handle.sends, [
    { fn: "main", channel: "tx", value: "guard", kind: "handle", type: "Mutex" },
  ]);

  // A handle declared by its type name is a handle, and the list of handle types is documented.
  const typed = modelFromSource(`fn main() -> int {
  let tx = channel[int](16)
  let f: FileHandle = open(p)
  tx.send(f)
  0
}`);
  assert.deepEqual(typed.sends, [
    { fn: "main", channel: "tx", value: "f", kind: "handle", type: "FileHandle" },
  ]);
  assert.ok(HANDLE_TYPE_NAMES.includes("FileHandle"));
  assert.ok(HANDLE_TYPE_NAMES.includes("Mutex"));

  // A caller adds its own handle type.
  const extra = modelFromSource(
    `fn main() -> int {
  let tx = channel[int](16)
  let c: Conn = dial(p)
  tx.send(c)
  0
}`,
    { handleTypes: ["Conn"] },
  );
  assert.deepEqual(extra.sends, [
    { fn: "main", channel: "tx", value: "c", kind: "handle", type: "Conn" },
  ]);
  assert.deepEqual(
    checkConcurrencySource(
      `fn main() -> int {
  let tx = channel[int](16)
  let c: Conn = dial(p)
  tx.send(c)
  0
}`,
      { handleTypes: ["Conn"] },
    ).diagnostics.map((d) => d.detail),
    ["`main` sends `c`, a non-transferable `Conn` handle, to channel `tx`."],
  );
});

test("concurrency: modelFromSource reads impl methods and agent tasks", () => {
  const method = modelFromSource(`impl Vault {
  fn close() -> int {
    let a = Mutex.new(0)
    let b = Mutex.new(0)
    a.with(fn(x) b.with(fn(y) x + y))
  }
}`);
  assert.deepEqual(
    method.lockPaths?.map((p) => [p.fn, p.locks]),
    [
      ["Vault.close", ["a"]],
      ["Vault.close", ["a", "b"]],
    ],
  );

  const task = modelFromSource(`agent Keeper {
  task sweep() -> int {
    let a = Mutex.new(0)
    let b = Mutex.new(0)
    a.with(fn(x) b.with(fn(y) x + y))
  }
}`);
  assert.deepEqual(
    task.lockPaths?.map((p) => [p.fn, p.locks]),
    [
      ["Keeper.sweep", ["a"]],
      ["Keeper.sweep", ["a", "b"]],
    ],
  );

  // Two functions that disagree are a cycle across them.
  const two = checkConcurrencySource(`fn deposit() -> int {
  let accounts = Mutex.new(0)
  let ledger = Mutex.new(0)
  accounts.with(fn(a) ledger.with(fn(l) a + l))
}

fn withdraw() -> int {
  let accounts = Mutex.new(0)
  let ledger = Mutex.new(0)
  ledger.with(fn(l) accounts.with(fn(a) a + l))
}`);
  assert.deepEqual(codes(two.diagnostics), ["E6010"]);
  assert.equal(
    two.diagnostics[0]?.detail,
    "Lock order cycle `accounts` -> `ledger` -> `accounts`: `accounts` is taken before `ledger` " +
      "in `deposit` on the path `entry`, and `ledger` is taken before `accounts` in `withdraw` " +
      "on the path `entry`.",
  );
});

test("concurrency: a source that does not parse still yields the facts its AST holds", () => {
  // `await` is a lexer keyword with no parser production, so this file does not parse cleanly;
  // the lock facts before it are still read and the await is not invented.
  const model = modelFromSource(`fn main() -> int {
  let a = Mutex.new(0)
  let b = Mutex.new(0)
  a.with(fn(x) await fetch(u))
  0
}`);
  assert.deepEqual(
    model.lockPaths?.map((p) => p.locks),
    [["a"]],
  );
  assert.deepEqual(model.awaits, []);
});

// ---- 7. determinism and purity --------------------------------------------------------------

test("concurrency: the check is a pure function of its model", () => {
  const model: ConcurrencyModel = {
    lockPaths: [
      { fn: "main", path: "entry/then", locks: ["a", "b"], span: { start: 10, end: 20 } },
      { fn: "main", path: "entry/else", locks: ["b", "a"], span: { start: 30, end: 40 } },
    ],
    sends: [{ fn: "main", channel: "tx", value: "r", kind: "borrowed", span: { start: 1, end: 2 } }],
    awaits: [{ fn: "main", held: ["a"], span: { start: 3, end: 4 } }],
  };
  const before = JSON.stringify(model);
  const first = checkConcurrency(model);
  const second = checkConcurrency(model);
  assert.deepEqual(first, second, "the same model gives the same result");
  assert.equal(JSON.stringify(model), before, "the model is not mutated");

  // Diagnostics come out in a stable order whatever order they were found in.
  const shuffled = [...first.diagnostics].reverse().sort(compareConcurrencyDiagnostics);
  assert.deepEqual(shuffled, first.diagnostics);
  assert.deepEqual(
    first.diagnostics.map((d) => `${d.code}@${d.span.start}`),
    ["E6007@1", "E6011@3", "E6010@30"],
  );

  // Two equal spans sort by code, then by detail.
  const sameSpan = checkConcurrency({
    lockPaths: [
      { fn: "main", path: "p", locks: ["a", "b"], span: { start: 5, end: 6 } },
      { fn: "main", path: "q", locks: ["b", "a"], span: { start: 5, end: 6 } },
    ],
    sends: [{ fn: "main", channel: "tx", value: "r", kind: "borrowed", span: { start: 5, end: 6 } }],
  });
  assert.deepEqual(codes(sameSpan.diagnostics), ["E6007", "E6010"]);

  // Source reading is deterministic too.
  const source = fixtureText("fail-lock-order-conflict.setu");
  assert.deepEqual(modelFromSource(source), modelFromSource(source));
  assert.deepEqual(checkConcurrencySource(source), checkConcurrencySource(source));
});
