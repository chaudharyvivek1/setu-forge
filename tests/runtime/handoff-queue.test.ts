/** WP-079 acceptance test — the runtime handoff queue and its payload checks.
 *
 * Plan: `docs/setu-plan/11-long-tasks/session-handoff.md` — "A fresh session gets a handoff
 * payload, not a transcript … The payload is typed and its size is capped (about 1,500 tokens) …
 * The handoff is the same record the runtime writes at a checkpoint, so there is one format and
 * one test." `docs/setu-plan/00-overview/agent-fleet.md` — "Every handoff names the target agent
 * and the payload type, so a misdirected handoff is a compile error rather than a wasted step."
 * Work package: WP-079 (runtime: handoff queue and payload checks).
 *
 * Sections of the test:
 *   1. "runtime: handoff queue and payload checks" — the acceptance test: a valid payload is
 *      queued and popped in order; an invalid payload, an oversized payload and an unknown target
 *      agent are rejected; a full queue rejects; a delivery is recorded;
 *   2. priority and FIFO: the highest priority first, the lowest `seq` among equals, and a pop
 *      for one agent leaves the other agents' handoffs alone;
 *   3. the capacity: the default, the cap the caller gives, the full boundary, room after a pop;
 *   4. the registry: a list of ids and a fleet-registry-shaped object, `checkHandoffTarget`,
 *      `handoffAgentIds`, and the queue that cannot be built;
 *   5. the size cap: the WP-124 cap by default, a cap the caller gives, the boundary at the cap,
 *      and the problem naming the bytes;
 *   6. the payload checks: every schema problem comes back with its path under `$.payload`, and
 *      a push reports every problem at once;
 *   7. pop: `nothing-queued`, `unknown-agent`, `nextHandoff` as a peek that changes nothing;
 *   8. purity and determinism: the queue given in is never modified, two identical builds are
 *      deep-equal, a frozen payload and a frozen queue are handled, and the `seq`/`delivery`
 *      counters keep counting;
 *   9. the fixtures under tests/fixtures/runtime-handoff: the valid ones queue and pop, the
 *      invalid one reports the recorded problems, the oversized one is measured at 7,141 bytes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { HANDOFF_MAX_BYTES, type HandoffPayload } from "../../process/handoff/schema.js";
import { handoffBytes } from "../../process/handoff/payload.js";
import {
  HANDOFF_QUEUE_DEFAULT_CAPACITY,
  HANDOFF_QUEUE_DEFAULT_PRIORITY,
  HANDOFF_QUEUE_ISSUE,
  HandoffQueueError,
  checkHandoffTarget,
  createHandoffQueue,
  deliveredHandoffs,
  handoffAgentIds,
  handoffQueueSize,
  isHandoffQueueFull,
  nextHandoff,
  pendingHandoffs,
  popHandoff,
  pushHandoff,
  type HandoffQueue,
  type HandoffQueueProblem,
} from "../../src/runtime/handoff-queue.js";

/** The compiled test runs from dist/tests/runtime, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "runtime-handoff");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A fixture payload, parsed. The fixture is a valid payload as `renderHandoff` would write it. */
function fixturePayload(name: string): HandoffPayload {
  return JSON.parse(fixture(name)) as HandoffPayload;
}

/** A small valid payload built in the test, for the cases a fixture cannot pin down (a goal of an
 *  exact length, a payload the caller freezes). */
function payload(overrides: Partial<HandoffPayload> = {}): HandoffPayload {
  const taskId = overrides.taskId ?? "AGT-0103";
  const base: HandoffPayload = {
    schemaVersion: 1,
    taskId,
    goal: "Queue a handoff for the agent that reads it",
    done: ["the handoff queue written, npm test green"],
    next: ["run the gate"],
    openQuestions: [],
    keyFiles: [{ path: "src/runtime/handoff-queue.ts", why: "the queue under test" }],
    ledgerSummary: { total: 4, planned: 1, applied: 1, verified: 1, failed: 1 },
    checkpoint: { taskId, step: 3 },
  };
  return { ...base, ...overrides };
}

/** The three agent ids of the fixture registry: `agents.json`. */
function agentIds(): readonly string[] {
  return JSON.parse(fixture("agents.json")) as string[];
}

/** A queue over the fixture registry, optionally with a capacity and a size cap. */
function queue(options: { capacity?: number; maxBytes?: number } = {}): HandoffQueue {
  return createHandoffQueue({ agents: agentIds(), ...options });
}

/** The codes of a problem list, in order — what most assertions are about. */
function codes(problems: readonly HandoffQueueProblem[]): string[] {
  return problems.map((item) => item.code);
}

/** A deep copy, to prove the queue given to an operation was not modified. */
function snapshot(value: HandoffQueue): string {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------------------------
// 1. the acceptance test
// ---------------------------------------------------------------------------------------------

test("runtime: handoff queue and payload checks", async (t) => {
  await t.test("queues a valid payload and pops it in order", () => {
    const valid = fixturePayload("payload-valid.json");
    const other = fixturePayload("payload-valid-agt0104.json");
    let state = queue();

    const first = pushHandoff(state, { payload: valid, agent: "AGT-0103" });
    assert.equal(first.ok, true);
    assert.deepEqual(first.problems, []);
    assert.deepEqual(first.item, {
      payload: valid,
      agent: "AGT-0103",
      priority: HANDOFF_QUEUE_DEFAULT_PRIORITY,
      seq: 0,
    });
    state = first.queue;
    assert.equal(handoffQueueSize(state), 1);
    assert.equal(isHandoffQueueFull(state), false);

    const second = pushHandoff(state, { payload: other, agent: "AGT-0103" });
    assert.equal(second.ok, true);
    assert.equal(second.item?.seq, 1);
    state = second.queue;

    // A handoff for another agent is queued beside them, not in front of them.
    const third = pushHandoff(state, { payload: other, agent: "AGT-0104" });
    assert.equal(third.ok, true);
    assert.equal(third.item?.seq, 2);
    state = third.queue;
    assert.equal(handoffQueueSize(state), 3);

    const poppedFirst = popHandoff(state, "AGT-0103");
    assert.equal(poppedFirst.ok, true);
    assert.equal(poppedFirst.delivery?.seq, 0);
    assert.equal(poppedFirst.delivery?.payload, valid);
    assert.equal(poppedFirst.delivery?.delivery, 0);
    state = poppedFirst.queue;
    assert.equal(handoffQueueSize(state), 2);

    const poppedSecond = popHandoff(state, "AGT-0103");
    assert.equal(poppedSecond.ok, true);
    assert.equal(poppedSecond.delivery?.seq, 1);
    assert.equal(poppedSecond.delivery?.payload, other);
    assert.equal(poppedSecond.delivery?.delivery, 1);
    state = poppedSecond.queue;

    // AGT-0103 has nothing left; AGT-0104's handoff is still there.
    const none = popHandoff(state, "AGT-0103");
    assert.equal(none.ok, false);
    assert.deepEqual(codes(none.problems), [HANDOFF_QUEUE_ISSUE.nothingQueued]);
    assert.equal(none.delivery, undefined);

    const poppedOther = popHandoff(none.queue, "AGT-0104");
    assert.equal(poppedOther.ok, true);
    assert.equal(poppedOther.delivery?.seq, 2);
    assert.equal(poppedOther.delivery?.delivery, 2);
    assert.equal(handoffQueueSize(poppedOther.queue), 0);

    // The delivery record is the served handoffs, in the order they were served.
    assert.deepEqual(
      deliveredHandoffs(poppedOther.queue).map((item) => [item.seq, item.agent, item.delivery]),
      [
        [0, "AGT-0103", 0],
        [1, "AGT-0103", 1],
        [2, "AGT-0104", 2],
      ],
    );
  });

  await t.test("rejects an invalid payload", () => {
    const state = queue();
    const before = snapshot(state);
    const invalid = fixturePayload("payload-invalid.json");

    const result = pushHandoff(state, { payload: invalid, agent: "AGT-0103" });
    assert.equal(result.ok, false);
    assert.equal(result.item, undefined);
    assert.deepEqual(result.problems, [
      {
        code: HANDOFF_QUEUE_ISSUE.invalidPayload,
        path: "$.payload.ledgerSummary.total",
        message: "must be the sum of the status counts (4), not 9",
      },
      {
        code: HANDOFF_QUEUE_ISSUE.invalidPayload,
        path: "$.payload.checkpoint.taskId",
        message: "must be the payload's task (AGT-0103)",
      },
    ]);
    // The queue it was given comes back unchanged, and the payload was not queued.
    assert.equal(result.queue, state);
    assert.equal(snapshot(result.queue), before);
    assert.equal(handoffQueueSize(result.queue), 0);
    assert.deepEqual(result.queue.delivered, []);
  });

  await t.test("rejects an oversized payload", () => {
    const state = queue();
    const oversized = fixturePayload("payload-oversized.json");
    assert.equal(handoffBytes(oversized), 7145);

    const result = pushHandoff(state, { payload: oversized, agent: "AGT-0103" });
    assert.equal(result.ok, false);
    assert.deepEqual(result.problems, [
      {
        code: HANDOFF_QUEUE_ISSUE.oversizedPayload,
        path: "$.payload",
        message: `is 7145 bytes, over the ${HANDOFF_MAX_BYTES}-byte cap by 1145`,
      },
    ]);
    assert.equal(result.queue, state);
    assert.equal(handoffQueueSize(result.queue), 0);

    // The same payload fits a queue whose cap is larger — the cap is the queue's, by default
    // the WP-124 cap of 6,000 bytes.
    const roomy = createHandoffQueue({ agents: agentIds(), maxBytes: 8000 });
    const accepted = pushHandoff(roomy, { payload: oversized, agent: "AGT-0103" });
    assert.equal(accepted.ok, true);
    assert.equal(handoffQueueSize(accepted.queue), 1);
  });

  await t.test("rejects a handoff addressed to an agent the registry does not know", () => {
    const state = queue();
    const valid = fixturePayload("payload-valid.json");

    const result = pushHandoff(state, { payload: valid, agent: "AGT-9999" });
    assert.equal(result.ok, false);
    assert.deepEqual(result.problems, [
      {
        code: HANDOFF_QUEUE_ISSUE.unknownAgent,
        path: "$.agent",
        message: "is not a known agent id (3 in the registry)",
      },
    ]);
    assert.equal(result.queue, state);
    assert.equal(handoffQueueSize(result.queue), 0);

    // Every known id of the fixture registry is a valid target.
    for (const agent of agentIds()) {
      assert.deepEqual(checkHandoffTarget(agentIds(), agent), []);
    }
  });

  await t.test("rejects a push into a full queue", () => {
    const valid = fixturePayload("payload-valid.json");
    let state = queue({ capacity: 2 });

    const one = pushHandoff(state, { payload: valid, agent: "AGT-0103" });
    state = one.queue;
    const two = pushHandoff(state, { payload: valid, agent: "AGT-0104" });
    state = two.queue;
    assert.equal(two.ok, true);
    assert.equal(handoffQueueSize(state), 2);
    assert.equal(isHandoffQueueFull(state), true);

    const full = pushHandoff(state, { payload: valid, agent: "AGT-0107" });
    assert.equal(full.ok, false);
    assert.equal(full.item, undefined);
    assert.deepEqual(full.problems, [
      {
        code: HANDOFF_QUEUE_ISSUE.queueFull,
        path: "$",
        message: "holds 2 of 2 handoffs; pop one before pushing",
      },
    ]);
    assert.equal(full.queue, state);
    assert.equal(handoffQueueSize(full.queue), 2);

    // A pop makes room: the queue accepts one more, and it takes the next seq.
    const popped = popHandoff(full.queue, "AGT-0103");
    assert.equal(popped.ok, true);
    assert.equal(isHandoffQueueFull(popped.queue), false);
    const again = pushHandoff(popped.queue, { payload: valid, agent: "AGT-0107" });
    assert.equal(again.ok, true);
    assert.equal(again.item?.seq, 2);
    assert.equal(handoffQueueSize(again.queue), 2);
  });

  await t.test("records what was delivered, to whom and in which order", () => {
    const valid = fixturePayload("payload-valid.json");
    const other = fixturePayload("payload-valid-agt0104.json");
    let state = queue();

    state = pushHandoff(state, { payload: valid, agent: "AGT-0103", priority: 1 }).queue;
    state = pushHandoff(state, { payload: other, agent: "AGT-0104", priority: 5 }).queue;
    state = pushHandoff(state, { payload: other, agent: "AGT-0103", priority: 1 }).queue;

    state = popHandoff(state, "AGT-0104").queue;
    state = popHandoff(state, "AGT-0103").queue;

    assert.deepEqual(
      deliveredHandoffs(state).map((item) => ({
        seq: item.seq,
        delivery: item.delivery,
        agent: item.agent,
        priority: item.priority,
        taskId: item.payload.taskId,
      })),
      [
        { seq: 1, delivery: 0, agent: "AGT-0104", priority: 5, taskId: "AGT-0104" },
        { seq: 0, delivery: 1, agent: "AGT-0103", priority: 1, taskId: "AGT-0103" },
      ],
    );
    assert.deepEqual(
      deliveredHandoffs(state, "AGT-0103").map((item) => item.seq),
      [0],
    );
    assert.deepEqual(deliveredHandoffs(state, "AGT-0107"), []);
    // One handoff is still pending.
    assert.deepEqual(
      pendingHandoffs(state).map((item) => item.seq),
      [2],
    );
  });
});

// ---------------------------------------------------------------------------------------------
// 2. priority and FIFO
// ---------------------------------------------------------------------------------------------

test("runtime: the queue serves the highest priority first and FIFO among equals", () => {
  const valid = fixturePayload("payload-valid.json");
  let state = queue();

  state = pushHandoff(state, { payload: valid, agent: "AGT-0103" }).queue; // seq 0, priority 0
  state = pushHandoff(state, { payload: valid, agent: "AGT-0103", priority: 5 }).queue; // seq 1
  state = pushHandoff(state, { payload: valid, agent: "AGT-0103", priority: 5 }).queue; // seq 2
  state = pushHandoff(state, { payload: valid, agent: "AGT-0103", priority: -1 }).queue; // seq 3
  state = pushHandoff(state, { payload: valid, agent: "AGT-0104", priority: 9 }).queue; // seq 4

  assert.deepEqual(
    pendingHandoffs(state).map((item) => item.seq),
    [4, 1, 2, 0, 3],
  );
  assert.deepEqual(
    pendingHandoffs(state, "AGT-0103").map((item) => item.seq),
    [1, 2, 0, 3],
  );

  // AGT-0104's priority-9 handoff does not get in front of AGT-0103's own.
  assert.equal(nextHandoff(state, "AGT-0103")?.seq, 1);

  const served: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const popped = popHandoff(state, "AGT-0103");
    assert.equal(popped.ok, true);
    assert.equal(popped.delivery?.agent, "AGT-0103");
    served.push(popped.delivery?.seq ?? -1);
    state = popped.queue;
  }
  assert.deepEqual(served, [1, 2, 0, 3]);

  // The other agent's handoff was never touched.
  assert.deepEqual(
    pendingHandoffs(state).map((item) => item.seq),
    [4],
  );
  assert.equal(handoffQueueSize(state), 1);
  assert.deepEqual(
    deliveredHandoffs(state).map((item) => item.delivery),
    [0, 1, 2, 3],
  );
});

// ---------------------------------------------------------------------------------------------
// 3. the capacity
// ---------------------------------------------------------------------------------------------

test("runtime: the capacity defaults to eight and the caller can set it", () => {
  const valid = fixturePayload("payload-valid.json");
  assert.equal(HANDOFF_QUEUE_DEFAULT_CAPACITY, 8);
  assert.equal(HANDOFF_QUEUE_DEFAULT_PRIORITY, 0);
  assert.equal(HANDOFF_MAX_BYTES, 6000);

  // The default: eight fit, the ninth is refused.
  let state = queue();
  assert.equal(state.capacity, 8);
  assert.equal(state.maxBytes, HANDOFF_MAX_BYTES);
  for (let i = 0; i < 8; i += 1) {
    const pushed = pushHandoff(state, { payload: valid, agent: "AGT-0103" });
    assert.equal(pushed.ok, true);
    assert.equal(pushed.item?.seq, i);
    state = pushed.queue;
  }
  assert.equal(isHandoffQueueFull(state), true);
  assert.equal(handoffQueueSize(state), 8);
  const ninth = pushHandoff(state, { payload: valid, agent: "AGT-0103" });
  assert.equal(ninth.ok, false);
  assert.deepEqual(codes(ninth.problems), [HANDOFF_QUEUE_ISSUE.queueFull]);
  assert.equal(ninth.problems[0]?.message, "holds 8 of 8 handoffs; pop one before pushing");

  // A capacity of one: full after one push, room again after one pop.
  let single = queue({ capacity: 1 });
  single = pushHandoff(single, { payload: valid, agent: "AGT-0103" }).queue;
  assert.equal(isHandoffQueueFull(single), true);
  assert.deepEqual(
    codes(pushHandoff(single, { payload: valid, agent: "AGT-0103" }).problems),
    [HANDOFF_QUEUE_ISSUE.queueFull],
  );
  single = popHandoff(single, "AGT-0103").queue;
  assert.equal(isHandoffQueueFull(single), false);
  assert.equal(handoffQueueSize(single), 0);
});

// ---------------------------------------------------------------------------------------------
// 4. the registry
// ---------------------------------------------------------------------------------------------

test("runtime: the target check reads the registry the caller passes in", () => {
  const ids = agentIds();
  assert.deepEqual(ids, ["AGT-0103", "AGT-0104", "AGT-0107"]);

  // A list of ids, and the fleet-registry shape, are the same registry.
  const registry = JSON.parse(fixture("registry.json")) as {
    agents: readonly { readonly id: string }[];
  };
  assert.deepEqual(handoffAgentIds(registry), ids);
  assert.deepEqual(handoffAgentIds(ids), ids);
  // Duplicates and unusable entries are dropped by `handoffAgentIds`.
  assert.deepEqual(handoffAgentIds(["AGT-0103", "AGT-0103", "", "AGT-0104"]), [
    "AGT-0103",
    "AGT-0104",
  ]);

  assert.deepEqual(checkHandoffTarget(ids, "AGT-0107"), []);
  assert.deepEqual(checkHandoffTarget(registry, "AGT-0107"), []);
  assert.deepEqual(checkHandoffTarget(ids, "AGT-0001"), [
    {
      code: HANDOFF_QUEUE_ISSUE.unknownAgent,
      path: "$.agent",
      message: "is not a known agent id (3 in the registry)",
    },
  ]);
  assert.deepEqual(checkHandoffTarget(ids, ""), [
    {
      code: HANDOFF_QUEUE_ISSUE.unknownAgent,
      path: "$.agent",
      message: "must be a non-empty agent id",
    },
  ]);
  assert.deepEqual(checkHandoffTarget([], "AGT-0103"), [
    {
      code: HANDOFF_QUEUE_ISSUE.unknownAgent,
      path: "$.agent",
      message: "is not a known agent id (0 in the registry)",
    },
  ]);

  // A queue built on the fleet-registry shape holds the ids, in the order given, de-duplicated.
  const fromRegistry = createHandoffQueue({ agents: registry });
  assert.deepEqual(fromRegistry.agents, ids);
  assert.equal(pushHandoff(fromRegistry, { payload: payload(), agent: "AGT-0104" }).ok, true);

  // An empty registry is allowed: every target is unknown.
  const empty = createHandoffQueue({ agents: [] });
  assert.deepEqual(empty.agents, []);
  assert.deepEqual(
    codes(pushHandoff(empty, { payload: payload(), agent: "AGT-0103" }).problems),
    [HANDOFF_QUEUE_ISSUE.unknownAgent],
  );
});

test("runtime: a queue that cannot be built throws with its problems", () => {
  const build = (options: Parameters<typeof createHandoffQueue>[0]): HandoffQueueError => {
    try {
      createHandoffQueue(options);
    } catch (error) {
      assert.ok(error instanceof HandoffQueueError);
      assert.equal(error.name, "HandoffQueueError");
      return error;
    }
    throw new assert.AssertionError({ message: "createHandoffQueue did not throw" });
  };

  const badCapacity = build({ agents: agentIds(), capacity: 0 });
  assert.deepEqual(badCapacity.problems, [
    { code: HANDOFF_QUEUE_ISSUE.badCapacity, path: "$.capacity", message: "must be a positive integer" },
  ]);
  assert.match(badCapacity.message, /\$\.capacity: must be a positive integer/);

  assert.deepEqual(codes(build({ agents: agentIds(), capacity: 1.5 }).problems), [
    HANDOFF_QUEUE_ISSUE.badCapacity,
  ]);
  assert.deepEqual(codes(build({ agents: agentIds(), maxBytes: 0 }).problems), [
    HANDOFF_QUEUE_ISSUE.badMaxBytes,
  ]);

  const badAgent = build({ agents: ["AGT-0103", ""] });
  assert.deepEqual(badAgent.problems, [
    {
      code: HANDOFF_QUEUE_ISSUE.badAgentId,
      path: "$.agents[1]",
      message: "must be a non-empty string",
    },
  ]);

  // Every problem at once, in order: the capacity, the cap, then the registry entries.
  assert.deepEqual(codes(build({ agents: [""], capacity: -1, maxBytes: -1 }).problems), [
    HANDOFF_QUEUE_ISSUE.badCapacity,
    HANDOFF_QUEUE_ISSUE.badMaxBytes,
    HANDOFF_QUEUE_ISSUE.badAgentId,
  ]);
});

// ---------------------------------------------------------------------------------------------
// 5. the size cap
// ---------------------------------------------------------------------------------------------

test("runtime: the payload size is capped at the queue's cap, 6000 bytes by default", () => {
  const valid = fixturePayload("payload-valid.json");
  const bytes = handoffBytes(valid);
  assert.equal(bytes, 713);

  // Exactly at the cap is accepted; one byte under the payload's size is refused.
  const atCap = createHandoffQueue({ agents: agentIds(), maxBytes: bytes });
  assert.equal(pushHandoff(atCap, { payload: valid, agent: "AGT-0103" }).ok, true);

  const under = createHandoffQueue({ agents: agentIds(), maxBytes: bytes - 1 });
  const refused = pushHandoff(under, { payload: valid, agent: "AGT-0103" });
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.problems, [
    {
      code: HANDOFF_QUEUE_ISSUE.oversizedPayload,
      path: "$.payload",
      message: "is 713 bytes, over the 712-byte cap by 1",
    },
  ]);

  // The cap is the WP-124 cap by default, and a payload under it is queued.
  const standard = queue();
  assert.equal(standard.maxBytes, HANDOFF_MAX_BYTES);
  assert.equal(standard.maxBytes, 6000);
  assert.equal(pushHandoff(standard, { payload: valid, agent: "AGT-0103" }).ok, true);

  // The cap is measured on the rendered payload, as `handoffBytes` reports it: a longer goal
  // crosses the cap without changing the payload's shape.
  const long = payload({ goal: "g".repeat(6500) });
  assert.deepEqual(codes(pushHandoff(standard, { payload: long, agent: "AGT-0103" }).problems), [
    HANDOFF_QUEUE_ISSUE.oversizedPayload,
  ]);
});

// ---------------------------------------------------------------------------------------------
// 6. the payload checks
// ---------------------------------------------------------------------------------------------

test("runtime: a push reports every problem with it, schema problems under $.payload", () => {
  const state = queue();

  // Not a payload at all.
  const notAnObject = pushHandoff(state, {
    payload: "handoff" as unknown as HandoffPayload,
    agent: "AGT-0103",
  });
  assert.deepEqual(notAnObject.problems, [
    {
      code: HANDOFF_QUEUE_ISSUE.invalidPayload,
      path: "$.payload",
      message: "must be a handoff payload object",
    },
  ]);

  // Several schema problems, in the order `validate` reports them.
  const broken = payload({
    schemaVersion: 9,
    goal: "",
    keyFiles: [{ path: "/abs/path.ts" }],
    ledgerSummary: { total: 1, planned: 0, applied: 0, verified: 0, failed: 0 },
    checkpoint: { taskId: "AGT-0104", step: -1 },
  });
  const many = pushHandoff(state, { payload: broken, agent: "AGT-0103" });
  assert.equal(many.ok, false);
  assert.deepEqual(
    many.problems.map((item) => item.path),
    [
      "$.payload.schemaVersion",
      "$.payload.goal",
      "$.payload.keyFiles[0].path",
      "$.payload.ledgerSummary.total",
      "$.payload.checkpoint.taskId",
      "$.payload.checkpoint.step",
    ],
  );
  assert.ok(many.problems.every((item) => item.code === HANDOFF_QUEUE_ISSUE.invalidPayload));
  assert.equal(many.problems[0]?.message, "unsupported schema version 9 (this reader supports 1)");

  // A bad payload, a bad priority and an unknown agent are all reported by one push.
  const everything = pushHandoff(state, {
    payload: broken,
    agent: "AGT-9999",
    priority: 1.5,
  });
  assert.deepEqual(codes(everything.problems), [
    HANDOFF_QUEUE_ISSUE.badPriority,
    ...many.problems.map(() => HANDOFF_QUEUE_ISSUE.invalidPayload),
    HANDOFF_QUEUE_ISSUE.unknownAgent,
  ]);
  assert.equal(everything.problems[0]?.path, "$.priority");
  assert.equal(everything.problems[everything.problems.length - 1]?.path, "$.agent");
  assert.equal(everything.queue, state);
});

// ---------------------------------------------------------------------------------------------
// 7. pop
// ---------------------------------------------------------------------------------------------

test("runtime: a pop with nothing queued says so, and nextHandoff is a peek", () => {
  const valid = fixturePayload("payload-valid.json");
  let state = queue();

  const empty = popHandoff(state, "AGT-0103");
  assert.equal(empty.ok, false);
  assert.equal(empty.delivery, undefined);
  assert.deepEqual(empty.problems, [
    {
      code: HANDOFF_QUEUE_ISSUE.nothingQueued,
      path: "$",
      message: "has no queued handoff for AGT-0103",
    },
  ]);
  assert.equal(empty.queue, state);

  // An agent the registry does not know is refused before the queue is looked at.
  const unknown = popHandoff(state, "AGT-9999");
  assert.deepEqual(codes(unknown.problems), [HANDOFF_QUEUE_ISSUE.unknownAgent]);

  state = pushHandoff(state, { payload: valid, agent: "AGT-0103" }).queue;
  const before = snapshot(state);

  // The peek returns the item a pop would serve and changes nothing.
  const peeked = nextHandoff(state, "AGT-0103");
  assert.equal(peeked?.seq, 0);
  assert.equal(peeked?.payload, valid);
  assert.equal(snapshot(state), before);
  assert.equal(handoffQueueSize(state), 1);
  assert.equal(nextHandoff(state, "AGT-0104"), undefined);
  assert.equal(nextHandoff(queue(), "AGT-0103"), undefined);
});

// ---------------------------------------------------------------------------------------------
// 8. purity and determinism
// ---------------------------------------------------------------------------------------------

test("runtime: the queue is a value — nothing given in is modified and repeats are equal", () => {
  const valid = fixturePayload("payload-valid.json");
  const other = fixturePayload("payload-valid-agt0104.json");

  const built = (): HandoffQueue => {
    let state = queue({ capacity: 4 });
    state = pushHandoff(state, { payload: valid, agent: "AGT-0103", priority: 2 }).queue;
    state = pushHandoff(state, { payload: other, agent: "AGT-0104" }).queue;
    state = popHandoff(state, "AGT-0103").queue;
    return pushHandoff(state, { payload: valid, agent: "AGT-0107", priority: 2 }).queue;
  };

  const one = built();
  const two = built();
  assert.deepEqual(one, two);
  assert.equal(snapshot(one), snapshot(two));

  // The queue given to a push and a pop is the one returned, unchanged, when the operation is
  // refused — and is not modified when it succeeds either.
  const state = queue({ capacity: 2 });
  const before = snapshot(state);
  pushHandoff(state, { payload: valid, agent: "AGT-0103" });
  popHandoff(state, "AGT-0103");
  assert.equal(snapshot(state), before);
  assert.deepEqual(state, queue({ capacity: 2 }));

  // A frozen payload and a frozen queue are handled without a throw.
  const frozen = Object.freeze(payload());
  const frozenQueue = Object.freeze({
    ...queue(),
    items: Object.freeze([]),
    delivered: Object.freeze([]),
  }) as HandoffQueue;
  const pushed = pushHandoff(frozenQueue, { payload: frozen, agent: "AGT-0103" });
  assert.equal(pushed.ok, true);
  const popped = popHandoff(pushed.queue, "AGT-0103");
  assert.equal(popped.ok, true);
  assert.equal(popped.delivery?.payload, frozen);
  // The frozen queue is untouched by the push.
  assert.equal(handoffQueueSize(frozenQueue), 0);
  assert.equal(frozenQueue.nextSeq, 0);

  // The counters keep counting: seq on push, delivery on pop, and a pop does not renumber.
  let counter = queue();
  counter = pushHandoff(counter, { payload: valid, agent: "AGT-0103" }).queue; // seq 0
  counter = popHandoff(counter, "AGT-0103").queue; // delivery 0
  counter = pushHandoff(counter, { payload: valid, agent: "AGT-0103" }).queue; // seq 1
  counter = popHandoff(counter, "AGT-0103").queue; // delivery 1
  assert.equal(counter.nextSeq, 2);
  assert.deepEqual(
    deliveredHandoffs(counter).map((item) => [item.seq, item.delivery]),
    [
      [0, 0],
      [1, 1],
    ],
  );
  assert.equal(handoffQueueSize(counter), 0);

  // The queue holds the payload it was given, not a copy: the record a fresh session reads is
  // the one that was queued.
  let held = queue();
  const queued = pushHandoff(held, { payload: valid, agent: "AGT-0103" });
  held = queued.queue;
  assert.equal(held.items[0]?.payload, valid);
  assert.equal(queued.item?.payload, valid);
});

// ---------------------------------------------------------------------------------------------
// 9. the fixtures
// ---------------------------------------------------------------------------------------------

test("runtime: the runtime-handoff fixtures queue, pop and report as recorded", () => {
  const valid = fixturePayload("payload-valid.json");
  const other = fixturePayload("payload-valid-agt0104.json");
  assert.equal(valid.taskId, "AGT-0103");
  assert.equal(other.taskId, "AGT-0104");
  assert.equal(other.lastGate?.name, "npm test");

  // Both valid fixtures queue and pop in order.
  let state = queue();
  state = pushHandoff(state, { payload: valid, agent: "AGT-0103" }).queue;
  state = pushHandoff(state, { payload: other, agent: "AGT-0104" }).queue;
  assert.equal(handoffQueueSize(state), 2);
  const first = popHandoff(state, "AGT-0103");
  assert.equal(first.delivery?.payload, valid);
  assert.equal(popHandoff(first.queue, "AGT-0104").delivery?.payload, other);

  // The invalid fixture reports its two recorded problems, under $.payload.
  const invalid = fixturePayload("payload-invalid.json");
  assert.deepEqual(
    pushHandoff(queue(), { payload: invalid, agent: "AGT-0103" }).problems.map((item) => [
      item.code,
      item.path,
      item.message,
    ]),
    [
      [
        HANDOFF_QUEUE_ISSUE.invalidPayload,
        "$.payload.ledgerSummary.total",
        "must be the sum of the status counts (4), not 9",
      ],
      [
        HANDOFF_QUEUE_ISSUE.invalidPayload,
        "$.payload.checkpoint.taskId",
        "must be the payload's task (AGT-0103)",
      ],
    ],
  );

  // The oversized fixture validates as a payload and is over the 6,000-byte cap.
  const oversized = fixturePayload("payload-oversized.json");
  assert.equal(handoffBytes(oversized), 7145);
  assert.deepEqual(codes(pushHandoff(queue(), { payload: oversized, agent: "AGT-0103" }).problems), [
    HANDOFF_QUEUE_ISSUE.oversizedPayload,
  ]);

  // The registry fixtures are the ids and the registry object of the same three agents.
  const registry = JSON.parse(fixture("registry.json")) as {
    count: number;
    agents: readonly { readonly id: string }[];
  };
  assert.equal(registry.count, 3);
  assert.deepEqual(handoffAgentIds(registry), agentIds());
});
