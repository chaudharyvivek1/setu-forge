/** WP-103 acceptance test — bounded model checking of the concurrency lowering.
 *
 * WP-103 ("Model checking of the concurrency lowering") is the model-checked half of VER-018
 * ("Lock order is acyclic", "Graph check at compile time plus a model-checked case set"): the
 * static half is WP-069's E6010. This test drives `src/modelcheck/concurrency.ts` over a small
 * concurrency model — a state is the program counter of every task, the locks each task holds
 * and the contents of each channel; the transitions are the plan's steps (acquire, release,
 * send, receive, await, and the jump a lowered loop needs).
 *
 * Sections:
 *   1. "model check: concurrency lowering properties" — the acceptance test itself: a correct
 *      two-task program passes every property; a program with a lock-order cycle fails with a
 *      counterexample; the exploration is bounded and deterministic;
 *   2. the fixture inventory: every fixture in tests/fixtures/modelcheck/ reports the properties
 *      its name promises, with the state and transition counts the search reaches;
 *   3. the state: the initial state, the canonical key, the rendering, and the frozen states;
 *   4. the transitions: acquire, release, send, receive, await and jump, and the canonical
 *      order they come out in;
 *   5. the channels: capacity, a blocked send, a blocked receive, FIFO;
 *   6. the lock-order cycle property: the wait-for graph, its cycles and their determinism;
 *   7. the deadlock property without a lock cycle;
 *   8. the message-lost property;
 *   9. the counterexample: its shape, its detail and the lines it renders as;
 *  10. determinism and purity: the same program gives the same result and nothing is mutated;
 *  11. the bounds: the caps, `bounded` and `exhausted`;
 *  12. validation: a program or an option that cannot be checked is refused;
 *  13. the property selection: only the properties asked for are checked, in a fixed order.
 *
 * The fixtures live in tests/fixtures/modelcheck/ as JSON `ConcurrencyProgram`s.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  applyTransition,
  checkConcurrencyModel,
  DEFAULT_CHANNEL_CAPACITY,
  DEFAULT_MAX_STATES,
  DEFAULT_MAX_TRANSITIONS,
  enabledTransitions,
  findWaitCycle,
  initialState,
  ModelCheckError,
  propertyOutcome,
  PROPERTIES,
  renderCounterexample,
  renderState,
  stateKey,
  validateProgram,
  waitForEdges,
  type ConcurrencyProgram,
  type ModelState,
  type PropertyName,
  type Transition,
  type WaitEdge,
} from "../../src/modelcheck/concurrency.js";

/** The compiled test runs from dist/tests/modelcheck, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "modelcheck");

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function fixtureProgram(name: string): ConcurrencyProgram {
  return JSON.parse(fixtureText(name)) as ConcurrencyProgram;
}

/** A program frozen all the way down, so a checker that mutated any part of it would throw
 *  under strict mode instead of passing quietly. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** The transition a task's next step is, as `enabledTransitions` returns it. */
function transitionOf(program: ConcurrencyProgram, state: ModelState, task: number): Transition {
  const found = enabledTransitions(program, state).find((transition) => transition.task === task);
  assert.ok(found !== undefined, `task ${task} has no enabled transition`);
  return found;
}

/** Run one enabled transition of one task and answer the state after it. */
function step(program: ConcurrencyProgram, state: ModelState, task: number): ModelState {
  return applyTransition(program, state, transitionOf(program, state, task));
}

/** The properties a result reports as failing, in the order the result reports them. */
function failing(result: ReturnType<typeof checkConcurrencyModel>): PropertyName[] {
  return result.properties.filter((outcome) => !outcome.holds).map((outcome) => outcome.property);
}

// ---- 1. the acceptance test ------------------------------------------------------------------

test("model check: concurrency lowering properties", () => {
  // A correct two-task program: `main` takes `a`, sends one message and gives `a` back; `worker`
  // awaits, receives the message, then takes and gives back `a`. Every property holds, and the
  // whole reachable state space was explored.
  const good = fixtureProgram("program-two-task-ok.json");
  const passed = checkConcurrencyModel(good);
  assert.equal(passed.ok, true);
  assert.deepEqual(
    passed.properties.map((outcome) => outcome.property),
    ["deadlock", "lock-order-cycle", "message-lost"],
  );
  for (const outcome of passed.properties) {
    assert.equal(outcome.holds, true, `${outcome.property} must hold for the correct program`);
    assert.equal(outcome.violations, 0);
    assert.equal(outcome.counterexample, null);
  }
  assert.equal(passed.exhausted, true);
  assert.equal(passed.bounded, false);
  assert.ok(passed.explored.states > 1);
  assert.equal(passed.explored.terminal, 1); // the one state where both tasks are finished

  // A program with a lock-order cycle: `left` takes `a` then `b`, `right` takes `b` then `a`.
  // It fails, with a counterexample that reaches the cycle.
  const cyclic = fixtureProgram("program-lock-order-cycle.json");
  const failed = checkConcurrencyModel(cyclic);
  assert.equal(failed.ok, false);
  const cycle = propertyOutcome(failed, "lock-order-cycle");
  assert.equal(cycle.holds, false);
  assert.ok(cycle.violations >= 1);
  const counterexample = cycle.counterexample;
  assert.ok(counterexample !== null, "a failing property must carry a counterexample");
  assert.equal(counterexample.property, "lock-order-cycle");
  assert.equal(counterexample.depth, counterexample.trace.length);
  assert.equal(counterexample.depth, 2); // `left` takes `a`, `right` takes `b`: the cycle is there
  assert.deepEqual(
    counterexample.trace.map((entry) => `${entry.task}: ${entry.label}`),
    ["left: acquire `a`", "right: acquire `b`"],
  );
  assert.match(counterexample.detail, /^lock order cycle: /);
  assert.match(counterexample.detail, /`left` waits for lock `b` held by `right`/);
  assert.match(counterexample.detail, /`right` waits for lock `a` held by `left`/);
  assert.deepEqual(counterexample.finalState.pcs, [1, 1]);
  assert.deepEqual(counterexample.finalState.held, [["a"], ["b"]]);
  // the same state is a deadlock: no transition is enabled and both tasks are unfinished
  const deadlock = propertyOutcome(failed, "deadlock");
  assert.equal(deadlock.holds, false);
  assert.equal(deadlock.counterexample?.depth, 2);
  // the message property is not what is wrong with this program
  assert.equal(propertyOutcome(failed, "message-lost").holds, true);

  // The exploration is bounded: a cap stops it and the result says so.
  const pump = fixtureProgram("program-bounded-pump.json");
  const capped = checkConcurrencyModel(pump, { maxStates: 3 });
  assert.equal(capped.bounded, true);
  assert.equal(capped.exhausted, false);
  assert.equal(capped.explored.states, 3);
  assert.deepEqual(capped.limits, { maxStates: 3, maxTransitions: DEFAULT_MAX_TRANSITIONS });
  const cappedByTransitions = checkConcurrencyModel(pump, { maxTransitions: 2 });
  assert.equal(cappedByTransitions.bounded, true);
  assert.equal(cappedByTransitions.exhausted, false);
  assert.equal(cappedByTransitions.explored.transitions, 2);
  // ... and a finite state space is explored to the end under the default caps
  const whole = checkConcurrencyModel(pump);
  assert.equal(whole.exhausted, true);
  assert.equal(whole.bounded, false);
  assert.equal(whole.explored.states, 17);
  assert.equal(whole.limits.maxStates, DEFAULT_MAX_STATES);
  assert.equal(whole.limits.maxTransitions, DEFAULT_MAX_TRANSITIONS);

  // The exploration is deterministic: the same program and the same options give the same
  // result, twice, field for field — and the caps do not change that.
  assert.deepEqual(checkConcurrencyModel(cyclic), failed);
  assert.equal(JSON.stringify(checkConcurrencyModel(cyclic)), JSON.stringify(failed));
  assert.deepEqual(checkConcurrencyModel(pump, { maxStates: 3 }), capped);
  assert.deepEqual(checkConcurrencyModel(good), passed);
});

// ---- 2. the fixture inventory -----------------------------------------------------------------

test("model check: the fixture programs report what their names promise", () => {
  interface Expectation {
    readonly ok: boolean;
    readonly fails: readonly PropertyName[];
    readonly states: number;
    readonly transitions: number;
    readonly depth: number;
    readonly terminal: number;
  }
  const expectations: Record<string, Expectation> = {
    "program-two-task-ok.json": {
      ok: true,
      fails: [],
      states: 12,
      transitions: 15,
      depth: 7,
      terminal: 1,
    },
    "program-lock-order-cycle.json": {
      ok: false,
      fails: ["deadlock", "lock-order-cycle"],
      states: 19,
      transitions: 22,
      depth: 8,
      terminal: 2,
    },
    "program-message-lost.json": {
      ok: false,
      fails: ["message-lost"],
      states: 5,
      transitions: 5,
      depth: 3,
      terminal: 1,
    },
    "program-deadlock.json": { ok: false, fails: ["deadlock"], states: 2, transitions: 1, depth: 1, terminal: 1 },
    "program-bounded-pump.json": { ok: false, fails: ["deadlock"], states: 17, transitions: 16, depth: 16, terminal: 1 },
  };
  const files = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort();
  assert.deepEqual(files, Object.keys(expectations).sort());

  for (const file of files) {
    const expected = expectations[file];
    assert.ok(expected !== undefined, `no expectation for ${file}`);
    const program = fixtureProgram(file);
    assert.deepEqual(validateProgram(program), [], `${file} must be a well-formed program`);
    const result = checkConcurrencyModel(program);
    assert.equal(result.ok, expected.ok, `${file}: ok`);
    assert.deepEqual(failing(result), [...expected.fails], `${file}: failing properties`);
    assert.equal(result.explored.states, expected.states, `${file}: states`);
    assert.equal(result.explored.transitions, expected.transitions, `${file}: transitions`);
    assert.equal(result.explored.depth, expected.depth, `${file}: depth`);
    assert.equal(result.explored.terminal, expected.terminal, `${file}: terminal states`);
    assert.equal(result.bounded, false, `${file}: the default caps are enough`);
    assert.equal(result.exhausted, true, `${file}: exhausted`);
    for (const outcome of result.properties) {
      assert.equal(outcome.holds, outcome.counterexample === null, `${file}: ${outcome.property} counterexample`);
    }
  }
});

// ---- 3. the state -----------------------------------------------------------------------------

test("model check: a state is the program counters, the held locks and the channels", () => {
  const program = fixtureProgram("program-two-task-ok.json");
  const start = initialState(program);
  assert.deepEqual(start, { pcs: [0, 0], held: [[], []], channels: [[]] });
  assert.equal(Object.isFrozen(start), true);
  assert.equal(Object.isFrozen(start.pcs), true);
  assert.equal(Object.isFrozen(start.held), true);
  assert.equal(Object.isFrozen(start.channels), true);

  // the key is the canonical tuple, and the held locks of a task are kept sorted, so the order a
  // task happened to take two locks in does not make a second state
  assert.equal(stateKey(start), JSON.stringify([[0, 0], [[], []], [[]]]));
  const ascending: ConcurrencyProgram = {
    tasks: [{ name: "t", steps: [{ op: "acquire", lock: "a" }, { op: "acquire", lock: "b" }] }],
  };
  const descending: ConcurrencyProgram = {
    tasks: [{ name: "t", steps: [{ op: "acquire", lock: "b" }, { op: "acquire", lock: "a" }] }],
  };
  const one = step(descending, step(descending, initialState(descending), 0), 0);
  assert.deepEqual(one.held, [["a", "b"]]);
  assert.equal(stateKey(one), stateKey({ pcs: [2], held: [["a", "b"]], channels: [] }));
  assert.notEqual(stateKey(one), stateKey({ pcs: [2], held: [["b", "a"]], channels: [] }));
  assert.equal(one.pcs[0], 2);
  assert.deepEqual(step(ascending, step(ascending, initialState(ascending), 0), 0).held, one.held);

  // how a state reads
  assert.equal(renderState(program, start), "pcs [0,0]; held main:{} worker:{}; channels jobs:[]");
  assert.equal(
    renderState(program, { pcs: [1, 0], held: [["a"], []], channels: [["job-1"]] }),
    "pcs [1,0]; held main:{a} worker:{}; channels jobs:[job-1]",
  );
  const noChannels: ConcurrencyProgram = { tasks: [{ name: "t", steps: [{ op: "await" }] }] };
  assert.equal(renderState(noChannels, initialState(noChannels)), "pcs [0]; held t:{}; channels {}");
});

// ---- 4. the transitions -----------------------------------------------------------------------

test("model check: acquire, release, send, receive, await and jump are the transitions", () => {
  // Two tasks contending for one lock.
  const program: ConcurrencyProgram = {
    tasks: [
      { name: "a", steps: [{ op: "acquire", lock: "m" }, { op: "release", lock: "m" }] },
      { name: "b", steps: [{ op: "acquire", lock: "m" }, { op: "release", lock: "m" }] },
    ],
  };
  const start = initialState(program);
  // every transition is enabled, in canonical order: task index ascending
  assert.deepEqual(enabledTransitions(program, start), [
    { task: 0, step: 0, op: "acquire", label: "acquire `m`" },
    { task: 1, step: 0, op: "acquire", label: "acquire `m`" },
  ]);

  // `a` takes the lock: `b`'s acquire is blocked while `a` holds it
  const held = step(program, start, 0);
  assert.deepEqual(held.pcs, [1, 0]);
  assert.deepEqual(held.held, [["m"], []]);
  assert.deepEqual(enabledTransitions(program, held), [{ task: 0, step: 1, op: "release", label: "release `m`" }]);

  // `a` gives it back: `a` is finished and `b` is free to take the lock
  const released = step(program, held, 0);
  assert.deepEqual(released.pcs, [2, 0]);
  assert.deepEqual(released.held, [[], []]);
  assert.deepEqual(enabledTransitions(program, released), [
    { task: 1, step: 0, op: "acquire", label: "acquire `m`" },
  ]);

  // a task that does not hold the lock cannot release it
  const badRelease: ConcurrencyProgram = { tasks: [{ name: "a", steps: [{ op: "release", lock: "m" }] }] };
  assert.deepEqual(enabledTransitions(badRelease, initialState(badRelease)), []);

  // a mutex is not re-entrant: a task re-acquiring a lock it holds is blocked
  const reentrant: ConcurrencyProgram = {
    tasks: [{ name: "a", steps: [{ op: "acquire", lock: "m" }, { op: "acquire", lock: "m" }] }],
  };
  const once = step(reentrant, initialState(reentrant), 0);
  assert.deepEqual(once.held, [["m"]]);
  assert.deepEqual(enabledTransitions(reentrant, once), []);

  // an await is always enabled and changes nothing but the program counter
  const waiting: ConcurrencyProgram = { tasks: [{ name: "a", steps: [{ op: "await" }, { op: "await" }] }] };
  const w0 = initialState(waiting);
  assert.deepEqual(enabledTransitions(waiting, w0), [{ task: 0, step: 0, op: "await", label: "await" }]);
  const w1 = step(waiting, w0, 0);
  assert.deepEqual(w1.pcs, [1]);
  assert.deepEqual(w1.held, [[]]);
  assert.deepEqual(w1.channels, []);
  assert.deepEqual(enabledTransitions(waiting, w1), [{ task: 0, step: 1, op: "await", label: "await" }]);

  // a jump is always enabled: it sets the program counter, and a jump to the end finishes the task
  const looping: ConcurrencyProgram = {
    tasks: [{ name: "a", steps: [{ op: "jump", to: 0 }, { op: "jump", to: 2 }] }],
  };
  const l0 = initialState(looping);
  assert.deepEqual(enabledTransitions(looping, l0), [{ task: 0, step: 0, op: "jump", label: "jump to 0" }]);
  const l1 = step(looping, l0, 0);
  assert.deepEqual(l1.pcs, [0]); // the back edge of the loop stays where it is
  const l2 = applyTransition(looping, { pcs: [1], held: [[]], channels: [] }, {
    task: 0,
    step: 1,
    op: "jump",
    label: "jump to 2",
  });
  assert.deepEqual(l2.pcs, [2]); // steps.length: the task is finished
  assert.deepEqual(enabledTransitions(looping, l2), []);

  // a finished task has no transition, whatever the other task is doing
  const finished: ConcurrencyProgram = {
    tasks: [
      { name: "a", steps: [{ op: "await" }] },
      { name: "b", steps: [{ op: "await" }] },
    ],
  };
  const f0 = step(finished, initialState(finished), 0);
  assert.deepEqual(enabledTransitions(finished, f0), [{ task: 1, step: 0, op: "await", label: "await" }]);
});

// ---- 5. the channels --------------------------------------------------------------------------

test("model check: a channel holds its capacity and a full send waits", () => {
  assert.equal(DEFAULT_CHANNEL_CAPACITY, 1);
  const program: ConcurrencyProgram = {
    tasks: [
      {
        name: "sender",
        steps: [
          { op: "send", channel: "c", message: "m1" },
          { op: "send", channel: "c", message: "m2" },
        ],
      },
      { name: "receiver", steps: [{ op: "recv", channel: "c" }] },
    ],
    channels: [{ name: "c" }], // capacity 1 by default
  };
  const start = initialState(program);
  assert.deepEqual(enabledTransitions(program, start), [
    { task: 0, step: 0, op: "send", label: "send `m1` on `c`" },
  ]);
  const sent = step(program, start, 0);
  assert.deepEqual(sent.channels, [["m1"]]);
  // the channel is full: the second send is blocked and the receive is the only transition left
  assert.deepEqual(enabledTransitions(program, sent), [
    { task: 1, step: 0, op: "recv", label: "receive on `c`" },
  ]);
  const received = step(program, sent, 1);
  assert.deepEqual(received.channels, [[]]);
  assert.deepEqual(received.pcs, [1, 1]);

  // a receive on an empty channel is blocked
  const empty: ConcurrencyProgram = { tasks: [{ name: "r", steps: [{ op: "recv", channel: "c" }] }], channels: [{ name: "c" }] };
  assert.deepEqual(enabledTransitions(empty, initialState(empty)), []);

  // a channel is FIFO: two messages out of a channel of capacity 2 come back in the order sent
  const fifo: ConcurrencyProgram = {
    tasks: [
      {
        name: "sender",
        steps: [
          { op: "send", channel: "c", message: "m1" },
          { op: "send", channel: "c", message: "m2" },
        ],
      },
      { name: "receiver", steps: [{ op: "recv", channel: "c" }, { op: "recv", channel: "c" }] },
    ],
    channels: [{ name: "c", capacity: 2 }],
  };
  const full = step(fifo, step(fifo, initialState(fifo), 0), 0);
  assert.deepEqual(full.channels, [["m1", "m2"]]);
  const first = step(fifo, full, 1);
  assert.deepEqual(first.channels, [["m2"]]);
  const second = step(fifo, first, 1);
  assert.deepEqual(second.channels, [[]]);
});

// ---- 6. the lock-order cycle property ---------------------------------------------------------

test("model check: the lock-order cycle property is a cycle of the wait-for graph", () => {
  const takeBoth = (name: string, first: string, second: string) => ({
    name,
    steps: [
      { op: "acquire", lock: first },
      { op: "acquire", lock: second },
      { op: "release", lock: second },
      { op: "release", lock: first },
    ] as const,
  });

  // the same order in both tasks: no cycle, no deadlock
  const ordered: ConcurrencyProgram = { tasks: [takeBoth("left", "a", "b"), takeBoth("right", "a", "b")] };
  const orderedResult = checkConcurrencyModel(ordered);
  assert.equal(orderedResult.ok, true);
  assert.equal(orderedResult.exhausted, true);

  // the opposite order: a cycle, and the state that holds it
  const cyclic: ConcurrencyProgram = { tasks: [takeBoth("left", "a", "b"), takeBoth("right", "b", "a")] };
  const cyclicResult = checkConcurrencyModel(cyclic);
  assert.deepEqual(failing(cyclicResult), ["deadlock", "lock-order-cycle"]);
  const cycleState: ModelState = { pcs: [1, 1], held: [["a"], ["b"]], channels: [] };
  assert.deepEqual(waitForEdges(cyclic, cycleState), [
    { task: 0, lock: "b", holder: 1 },
    { task: 1, lock: "a", holder: 0 },
  ]);
  assert.deepEqual(findWaitCycle(waitForEdges(cyclic, cycleState)), {
    tasks: [0, 1, 0],
    locks: ["b", "a"],
  });
  // a state where only one task is waiting is not a cycle
  assert.deepEqual(findWaitCycle(waitForEdges(cyclic, { pcs: [1, 0], held: [["a"], []], channels: [] })), null);
  assert.deepEqual(waitForEdges(cyclic, { pcs: [2, 2], held: [[], []], channels: [] }), []);

  // the graph itself: a three-task cycle, a chain, and no edges at all
  const edges: readonly WaitEdge[] = [
    { task: 0, lock: "x", holder: 1 },
    { task: 1, lock: "y", holder: 2 },
    { task: 2, lock: "z", holder: 0 },
  ];
  assert.deepEqual(findWaitCycle(edges), { tasks: [0, 1, 2, 0], locks: ["x", "y", "z"] });
  assert.equal(findWaitCycle(edges.slice(0, 2)), null);
  assert.equal(findWaitCycle([]), null);

  // two cycles at once: the one through the smallest task index is reported, every time
  const twoCycles: readonly WaitEdge[] = [
    { task: 3, lock: "p", holder: 4 },
    { task: 4, lock: "q", holder: 3 },
    { task: 0, lock: "r", holder: 1 },
    { task: 1, lock: "s", holder: 0 },
  ];
  assert.deepEqual(findWaitCycle(twoCycles), { tasks: [0, 1, 0], locks: ["r", "s"] });
  assert.deepEqual(findWaitCycle([...twoCycles].reverse()), { tasks: [0, 1, 0], locks: ["r", "s"] });
});

// ---- 7. the deadlock property -----------------------------------------------------------------

test("model check: a deadlock that is not a lock cycle fails only the deadlock property", () => {
  // `sender` fills a channel of capacity 1 and blocks on the second send; `receiver` waits on a
  // channel nobody ever sends to. No task holds a lock, so there is no lock-order cycle.
  const program = fixtureProgram("program-deadlock.json");
  const result = checkConcurrencyModel(program);
  assert.equal(result.ok, false);
  assert.deepEqual(failing(result), ["deadlock"]);
  assert.equal(propertyOutcome(result, "lock-order-cycle").holds, true);
  assert.equal(propertyOutcome(result, "message-lost").holds, true);
  const counterexample = propertyOutcome(result, "deadlock").counterexample;
  assert.ok(counterexample !== null);
  assert.equal(counterexample.depth, 1);
  assert.equal(counterexample.detail, "deadlock: no transition is enabled while tasks `sender` (step 2 of 2) and `receiver` (step 1 of 1) are unfinished.");
  assert.deepEqual(counterexample.finalState.channels, [["x"], []]);

  // a state where every task is finished is a normal end, not a deadlock
  const done: ConcurrencyProgram = { tasks: [{ name: "t", steps: [{ op: "await" }] }] };
  const doneResult = checkConcurrencyModel(done);
  assert.equal(doneResult.ok, true);
  assert.equal(doneResult.explored.terminal, 1);
});

// ---- 8. the message-lost property -------------------------------------------------------------

test("model check: a message left in a channel at the end is a lost message", () => {
  // `producer` sends two messages, `consumer` receives one: the run ends holding `m2`.
  const lost = fixtureProgram("program-message-lost.json");
  const lostResult = checkConcurrencyModel(lost);
  assert.equal(lostResult.ok, false);
  assert.deepEqual(failing(lostResult), ["message-lost"]);
  assert.equal(propertyOutcome(lostResult, "deadlock").holds, true);
  const counterexample = propertyOutcome(lostResult, "message-lost").counterexample;
  assert.ok(counterexample !== null);
  assert.equal(counterexample.detail, "message lost: channel `out` still holds `m2` after every task finished.");
  assert.deepEqual(counterexample.finalState.pcs, [2, 1]);
  assert.deepEqual(counterexample.finalState.channels, [["m2"]]);
  assert.equal(counterexample.trace[counterexample.trace.length - 1]?.label, "receive on `out`");

  // the same program with a consumer that receives both messages loses nothing
  const drained: ConcurrencyProgram = {
    tasks: [
      {
        name: "producer",
        steps: [
          { op: "send", channel: "out", message: "m1" },
          { op: "send", channel: "out", message: "m2" },
        ],
      },
      { name: "consumer", steps: [{ op: "recv", channel: "out" }, { op: "recv", channel: "out" }] },
    ],
    channels: [{ name: "out", capacity: 2 }],
  };
  const drainedResult = checkConcurrencyModel(drained);
  assert.equal(drainedResult.ok, true);
  assert.equal(drainedResult.exhausted, true);

  // a message still in a channel while a task is stuck is a deadlock, not a lost message
  const stuck = fixtureProgram("program-deadlock.json");
  assert.equal(propertyOutcome(checkConcurrencyModel(stuck), "message-lost").holds, true);
});

// ---- 9. the counterexample --------------------------------------------------------------------

test("model check: a counterexample names the trace and the state it ends in", () => {
  const program = fixtureProgram("program-lock-order-cycle.json");
  const counterexample = propertyOutcome(checkConcurrencyModel(program), "lock-order-cycle").counterexample;
  assert.ok(counterexample !== null);
  assert.equal(counterexample.property, "lock-order-cycle");
  assert.equal(counterexample.depth, counterexample.trace.length);
  assert.deepEqual(
    counterexample.trace.map((entry) => entry.stepIndex),
    [0, 0],
  );
  assert.deepEqual(
    counterexample.trace.map((entry) => entry.taskIndex),
    [0, 1],
  );
  assert.deepEqual(
    counterexample.trace.map((entry) => entry.op),
    ["acquire", "acquire"],
  );
  assert.equal(counterexample.trace[0]?.state, "pcs [1,0]; held left:{a} right:{}; channels {}");
  assert.equal(counterexample.trace[1]?.state, renderState(program, counterexample.finalState));
  assert.equal(Object.isFrozen(counterexample.finalState), true);
  assert.equal(Object.isFrozen(counterexample.finalState.held[0]), true);

  const lines = renderCounterexample(counterexample).split("\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[0], counterexample.detail);
  assert.equal(lines[1], "  1. task `left` step 1: acquire `a` -> pcs [1,0]; held left:{a} right:{}; channels {}");
  assert.equal(
    lines[2],
    "  2. task `right` step 1: acquire `b` -> pcs [1,1]; held left:{a} right:{b}; channels {}",
  );

  // a program whose very first state is a deadlock: the trace is empty and the detail says so
  const immediate: ConcurrencyProgram = { tasks: [{ name: "t", steps: [{ op: "release", lock: "m" }] }] };
  const immediateResult = checkConcurrencyModel(immediate);
  assert.deepEqual(failing(immediateResult), ["deadlock"]);
  const immediateCounterexample = propertyOutcome(immediateResult, "deadlock").counterexample;
  assert.ok(immediateCounterexample !== null);
  assert.deepEqual(immediateCounterexample.trace, []);
  assert.equal(immediateCounterexample.depth, 0);
  assert.equal(immediateResult.explored.states, 1);
  assert.equal(
    renderCounterexample(immediateCounterexample),
    "deadlock: no transition is enabled while task `t` (step 1 of 1) is unfinished.\n  (the initial state already violates it)",
  );
});

// ---- 10. determinism and purity ---------------------------------------------------------------

test("model check: the same program gives the same result and nothing is mutated", () => {
  const text = fixtureText("program-lock-order-cycle.json");
  const program = deepFreeze(JSON.parse(text) as ConcurrencyProgram);
  const first = checkConcurrencyModel(program);
  const second = checkConcurrencyModel(program);
  const third = checkConcurrencyModel(deepFreeze(JSON.parse(text) as ConcurrencyProgram));
  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
  assert.equal(JSON.stringify(third), JSON.stringify(first));
  // the program was frozen all the way down: a mutation would have thrown, and the text is the same
  assert.equal(JSON.stringify(program), JSON.stringify(JSON.parse(text)));

  // a transition is pure: the state it is given is unchanged
  const start = initialState(program);
  const before = JSON.stringify(start);
  const transition = transitionOf(program, start, 0);
  const after = applyTransition(program, start, transition);
  assert.equal(JSON.stringify(start), before);
  assert.notEqual(stateKey(after), stateKey(start));
  assert.notEqual(after, start);
  assert.equal(Object.isFrozen(after), true);

  // the same holds for the two-task program, whose states are more interleaved
  const good = deepFreeze(fixtureProgram("program-two-task-ok.json"));
  assert.deepEqual(checkConcurrencyModel(good), checkConcurrencyModel(fixtureProgram("program-two-task-ok.json")));
  assert.equal(checkConcurrencyModel(good).explored.transitions, 15);
});

// ---- 11. the bounds ---------------------------------------------------------------------------

test("model check: the caps bound the exploration and the result says so", () => {
  const program = fixtureProgram("program-two-task-ok.json");

  // one state allowed: only the initial state is visited, and the result says it is partial
  const one = checkConcurrencyModel(program, { maxStates: 1 });
  assert.equal(one.explored.states, 1);
  assert.equal(one.bounded, true);
  assert.equal(one.exhausted, false);
  assert.deepEqual(one.limits, { maxStates: 1, maxTransitions: DEFAULT_MAX_TRANSITIONS });

  // a partial exploration can report a property as holding only over what it saw: the deadlock
  // of this program is at the far end of the state space, beyond the cap
  const partial = checkConcurrencyModel(program, { maxStates: 2 });
  assert.equal(partial.explored.states, 2);
  assert.equal(partial.bounded, true);
  assert.equal(partial.ok, true);
  const full = checkConcurrencyModel(program);
  assert.equal(full.ok, true);
  assert.equal(full.exhausted, true);
  assert.equal(full.explored.states, 12);

  // a cap on transitions stops the search mid-state, and the transition it refused is not counted
  const capped = checkConcurrencyModel(program, { maxTransitions: 1 });
  assert.equal(capped.explored.transitions, 1);
  assert.equal(capped.explored.states, 2);
  assert.equal(capped.bounded, true);

  // a state reached twice is not visited twice: the loop of the pump program is cut by the
  // visited set, and the search ends on its own once the channel is full
  const pump = fixtureProgram("program-bounded-pump.json");
  const pumpResult = checkConcurrencyModel(pump);
  assert.equal(pumpResult.exhausted, true);
  assert.equal(pumpResult.explored.states, 17);
  assert.equal(pumpResult.explored.transitions, 16);
  assert.equal(pumpResult.explored.depth, 16);

  // bounded and exhausted are always opposite, and the limits are echoed back
  for (const result of [one, partial, full, capped, pumpResult]) {
    assert.equal(result.bounded, !result.exhausted);
    assert.ok(Number.isInteger(result.limits.maxStates) && result.limits.maxStates >= 1);
    assert.ok(Number.isInteger(result.limits.maxTransitions) && result.limits.maxTransitions >= 1);
  }
});

// ---- 12. validation ---------------------------------------------------------------------------

test("model check: a program that cannot be checked is refused", () => {
  const good = fixtureProgram("program-two-task-ok.json");
  assert.deepEqual(validateProgram(good), []);

  const thrown = (program: ConcurrencyProgram, pattern: RegExp): void => {
    assert.throws(
      () => checkConcurrencyModel(program),
      (error: unknown) => error instanceof ModelCheckError && pattern.test(error.message),
    );
  };
  thrown({ tasks: [] }, /no tasks/);
  thrown({ tasks: [{ name: "a", steps: [{ op: "send", channel: "nope", message: "m" }] }] }, /`nope` is not declared/);
  thrown({ tasks: [{ name: "a", steps: [{ op: "recv", channel: "nope" }] }] }, /`nope` is not declared/);
  thrown(
    {
      tasks: [
        { name: "a", steps: [] },
        { name: "a", steps: [] },
      ],
    },
    /two tasks are named `a`/,
  );
  thrown({ tasks: [{ name: "a", steps: [{ op: "acquire", lock: "" }] }] }, /the lock has no name/);
  thrown({ tasks: [{ name: "a", steps: [{ op: "jump", to: 4 }] }] }, /jump target 4 is outside 0\.\.1/);
  thrown({ tasks: [{ name: "a", steps: [] }], channels: [{ name: "c", capacity: 0 }] }, /capacity 0/);
  thrown(
    {
      tasks: [{ name: "a", steps: [] }],
      channels: [
        { name: "c", capacity: 1 },
        { name: "c", capacity: 1 },
      ],
    },
    /two channels are named `c`/,
  );

  // every problem is reported, not just the first
  const problems = validateProgram({
    tasks: [{ name: "a", steps: [{ op: "acquire", lock: "" }, { op: "jump", to: -1 }] }],
    channels: [{ name: "c", capacity: 0 }],
  });
  assert.equal(problems.length, 3);
  assert.match(problems[0] ?? "", /capacity 0/);
  assert.match(problems[1] ?? "", /the lock has no name/);
  assert.match(problems[2] ?? "", /jump target -1/);

  // the options are checked too
  const optionError = (options: Parameters<typeof checkConcurrencyModel>[1], pattern: RegExp): void => {
    assert.throws(
      () => checkConcurrencyModel(good, options),
      (error: unknown) => error instanceof ModelCheckError && pattern.test(error.message),
    );
  };
  optionError({ maxStates: 0 }, /maxStates/);
  optionError({ maxStates: 2.5 }, /maxStates/);
  optionError({ maxTransitions: 0 }, /maxTransitions/);
  optionError({ properties: ["no-such-property" as PropertyName] }, /unknown property/);
  optionError({ properties: ["deadlock", "no-such-property" as PropertyName] }, /unknown property/);
});

// ---- 13. the property selection ---------------------------------------------------------------

test("model check: the properties checked are the ones asked for, in canonical order", () => {
  assert.deepEqual(PROPERTIES, ["deadlock", "lock-order-cycle", "message-lost"]);
  assert.equal(Object.isFrozen(PROPERTIES), true);

  const cyclic = fixtureProgram("program-lock-order-cycle.json");
  const onlyDeadlock = checkConcurrencyModel(cyclic, { properties: ["deadlock"] });
  assert.deepEqual(
    onlyDeadlock.properties.map((outcome) => outcome.property),
    ["deadlock"],
  );
  assert.equal(onlyDeadlock.ok, false);
  assert.throws(
    () => propertyOutcome(onlyDeadlock, "message-lost"),
    (error: unknown) => error instanceof ModelCheckError && /does not carry the property `message-lost`/.test(error.message),
  );

  // the order asked for does not matter, a repeat is asked once, and the result is in the
  // canonical order of PROPERTIES
  const reordered = checkConcurrencyModel(cyclic, { properties: ["message-lost", "deadlock", "message-lost"] });
  assert.deepEqual(
    reordered.properties.map((outcome) => outcome.property),
    ["deadlock", "message-lost"],
  );
  assert.equal(reordered.ok, false);
  assert.equal(propertyOutcome(reordered, "message-lost").holds, true);

  // a property that was not asked for is not checked, so it cannot fail the result
  const messageOnly = checkConcurrencyModel(fixtureProgram("program-message-lost.json"), {
    properties: ["message-lost"],
  });
  assert.equal(messageOnly.ok, false);
  assert.deepEqual(
    messageOnly.properties.map((outcome) => outcome.property),
    ["message-lost"],
  );
  const goodOnly = checkConcurrencyModel(fixtureProgram("program-two-task-ok.json"), { properties: ["deadlock"] });
  assert.equal(goodOnly.ok, true);
});
