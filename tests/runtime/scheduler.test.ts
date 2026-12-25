/** WP-078 acceptance test — the agent scheduler and its budgets (`src/runtime/scheduler.ts`).
 *
 * Plan: LANG-074 (`01-language/reference/spawn.md`) — "spawn starts a task and returns a Task[T]
 * handle. The task runs on the runtime's scheduler." LANG-117 (`budget-guard.md`) — "budget caps
 * the tokens, calls and wall time an agent or task may consume" and "Exceeding a cap returns
 * BudgetExceeded; the runtime stops the agent at the next step boundary." LONG-014
 * (`11-long-tasks/budget-overrun.md`) — "The runtime checks the budget at each step boundary,
 * before an expensive call. When a step would exceed the cap, the task stops with BudgetExceeded,
 * keeps the partial result and records the stopping point in the trace."
 * Work package: WP-078 (Runtime: agent scheduler and budgets).
 *
 * The acceptance test `runtime: agent scheduler and budgets` walks the three things WP-078 asks
 * for: two tasks of two agents run to completion round-robin, one step each, alternating; a task
 * that spends past its token cap stops with reason `budget-exhausted` on `tokens` and keeps the
 * steps it ran; and the order is deterministic — the same tasks and the same clock give the same
 * trace, the same report and the same rendered text on every run.
 *
 * Sections:
 *   1. "runtime: agent scheduler and budgets" — the acceptance test;
 *   2. the tasks: a task is checked before it is queued, and the errors carry a code and a fix;
 *   3. the budget caps: tokens, calls and seconds, each checked at the step boundary, and a task
 *      that finishes on the step that spends its last token still finishes with "done";
 *   4. fairness and priority: round-robin between agents, one turn each, priority first;
 *   5. the clock: injectable, read twice per executed step, and a frozen clock never trips the
 *      seconds cap;
 *   6. a step that fails, throws or answers something that is not an outcome;
 *   7. the step limit: the maxSteps safety net stops a runner that never answers "done";
 *   8. the report and its rendering: per task the steps, the tokens and the stop reason;
 *   9. the fixtures in tests/fixtures/runtime/: each drives the scheduler and matches its
 *      recorded report, trace and counters;
 *  10. determinism and purity: no state is mutated, a frozen state can be stepped, and two runs
 *      agree.
 *
 * The fixtures live in tests/fixtures/runtime/: one `.json` file per case, carrying the tasks,
 * the step script of each, the clock and the report the run must produce.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_MAX_STEPS,
  SchedulerError,
  agentTask,
  createScheduler,
  defaultClock,
  isIdle,
  nextTask,
  renderSchedulerReport,
  runScheduler,
  schedulerReport,
  stepOnce,
  stepOutcome,
  submitTask,
  taskReport,
  validateBudget,
  validateTask,
  type AgentTask,
  type SchedulerClock,
  type SchedulerReport,
  type SchedulerState,
  type StepContext,
  type StepOutcomeSpec,
  type StepRunner,
  type TaskBudget,
  type TaskRecord,
  type TaskReport,
} from "../../src/runtime/scheduler.js";

/** The compiled test runs from dist/tests/runtime, so the fixtures are three levels up, at the
 *  repository root. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "runtime");

// ---- helpers -----------------------------------------------------------------------------------

/** A scripted clock: the first read answers `startMs`, and every read after it answers `stepMs`
 *  more. It also counts its reads, so a test can check how often the scheduler reads it. */
interface ScriptedClock {
  readonly clock: SchedulerClock;
  readonly reads: () => number;
}

function scriptedClock(startMs: number, stepMs: number): ScriptedClock {
  let count = 0;
  return {
    clock: () => {
      const value = startMs + count * stepMs;
      count += 1;
      return value;
    },
    reads: () => count,
  };
}

/** A step function that answers the outcomes it was given, in order, and one step per call. */
function stepper(...outcomes: readonly StepOutcomeSpec[]): StepRunner {
  let index = 0;
  return () => {
    const next = outcomes[index];
    index += 1;
    if (next === undefined) {
      return stepOutcome({ status: "failed", reason: "the step script is exhausted" });
    }
    return stepOutcome(next);
  };
}

/** A step function that records the context of every call it is given. */
function recorder(...outcomes: readonly StepOutcomeSpec[]): {
  readonly run: StepRunner;
  readonly seen: StepContext[];
} {
  const inner = stepper(...outcomes);
  const seen: StepContext[] = [];
  return {
    run: (context) => {
      seen.push(context);
      return inner(context);
    },
    seen,
  };
}

/** One task's report out of a report, failing the test when the task is not in it. */
function taskOf(report: SchedulerReport, id: string): TaskReport {
  const task = report.tasks.find((entry) => entry.id === id);
  assert.ok(task !== undefined, `the report must carry a task "${id}"`);
  return task;
}

/** One task's record out of a state. */
function recordOf(state: SchedulerState, id: string): TaskRecord {
  const record = state.tasks.find((entry) => entry.task.id === id);
  assert.ok(record !== undefined, `the state must carry a task "${id}"`);
  return record;
}

/** The three caps every task in these tests uses unless it names its own. */
const WIDE_BUDGET: TaskBudget = { tokens: 10_000, calls: 100, seconds: 600 };

/** The ids of a state's tasks, in submission order. */
function idsOf(state: SchedulerState): readonly string[] {
  return state.tasks.map((record) => record.task.id);
}

/** A state with every array and record frozen, so a step that mutated any of them would throw
 *  under strict mode rather than passing quietly. */
function frozenState(state: SchedulerState): SchedulerState {
  return Object.freeze({
    ...state,
    tasks: Object.freeze(state.tasks.map((record) => Object.freeze(record))),
    agents: Object.freeze(state.agents.map((agent) => Object.freeze(agent))),
    trace: Object.freeze([...state.trace]),
  });
}

// ---- 1. the acceptance test --------------------------------------------------------------------

test("runtime: agent scheduler and budgets", () => {
  // Two tasks of two agents, the same priority, three steps each: they alternate, one step at a
  // time, until both are done (LANG-074: the task runs on the runtime's scheduler).
  const clk = scriptedClock(1000, 250);
  let state = createScheduler({ clock: clk.clock });
  state = submitTask(
    state,
    agentTask({
      id: "plan",
      agent: "planner",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 100, calls: 1 },
        { status: "continue", tokens: 100, calls: 1 },
        { status: "done", tokens: 100, calls: 1 },
      ),
    }),
  );
  state = submitTask(
    state,
    agentTask({
      id: "code",
      agent: "coder",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 100, calls: 1 },
        { status: "continue", tokens: 100, calls: 1 },
        { status: "done", tokens: 100, calls: 1 },
      ),
    }),
  );
  state = runScheduler(state);

  const report = schedulerReport(state);
  assert.deepEqual(report.trace, ["plan", "code", "plan", "code", "plan", "code"]);
  assert.equal(report.stepsRun, 6);
  assert.equal(report.finished, true);
  assert.equal(report.ok, true);
  for (const id of ["plan", "code"]) {
    const task = taskOf(report, id);
    assert.equal(task.status, "finished");
    assert.equal(task.steps, 3);
    assert.equal(task.tokensUsed, 300);
    assert.equal(task.callsUsed, 3);
    assert.equal(task.secondsUsed, 0.75);
    assert.equal(task.stopReason, "done");
    assert.equal(task.exhaustedBy, null);
    assert.equal(task.reason, null);
  }

  // A task that spends past its token cap stops with reason budget-exhausted and keeps the
  // steps it ran (LANG-117, LONG-014).
  const clk2 = scriptedClock(0, 250);
  let over = createScheduler({ clock: clk2.clock });
  over = submitTask(
    over,
    agentTask({
      id: "greedy",
      agent: "greedy",
      priority: 0,
      budget: { tokens: 100, calls: 10, seconds: 60 },
      run: stepper(
        { status: "continue", tokens: 60, calls: 1 },
        { status: "continue", tokens: 60, calls: 1 },
        { status: "continue", tokens: 60, calls: 1 },
        { status: "done", tokens: 0, calls: 0 },
      ),
    }),
  );
  over = runScheduler(over);

  const overReport = schedulerReport(over);
  const greedy = taskOf(overReport, "greedy");
  assert.equal(greedy.stopReason, "budget-exhausted");
  assert.equal(greedy.exhaustedBy, "tokens");
  assert.equal(greedy.steps, 2, "the third step must not run");
  assert.equal(greedy.tokensUsed, 120, "the partial result is kept");
  assert.equal(greedy.callsUsed, 2);
  assert.equal(greedy.secondsUsed, 0.5);
  assert.equal(greedy.reason, "budget exhausted: 120 tokens used of 100");
  assert.deepEqual(overReport.trace, ["greedy", "greedy"]);
  assert.equal(overReport.finished, true);
  assert.equal(overReport.ok, false, "a task that stopped on its budget is not a success");

  // The order is deterministic: the same tasks and the same clock give the same trace, report
  // and rendered text on a second run.
  const again = runScheduler(
    submitTask(
      submitTask(createScheduler({ clock: scriptedClock(1000, 250).clock }), agentTask({
        id: "plan",
        agent: "planner",
        priority: 5,
        budget: WIDE_BUDGET,
        run: stepper(
          { status: "continue", tokens: 100, calls: 1 },
          { status: "continue", tokens: 100, calls: 1 },
          { status: "done", tokens: 100, calls: 1 },
        ),
      })),
      agentTask({
        id: "code",
        agent: "coder",
        priority: 5,
        budget: WIDE_BUDGET,
        run: stepper(
          { status: "continue", tokens: 100, calls: 1 },
          { status: "continue", tokens: 100, calls: 1 },
          { status: "done", tokens: 100, calls: 1 },
        ),
      }),
    ),
  );
  assert.deepEqual(schedulerReport(again), report);
  assert.equal(renderSchedulerReport(schedulerReport(again)), renderSchedulerReport(report));
  assert.deepEqual(schedulerReport(again).trace, ["plan", "code", "plan", "code", "plan", "code"]);
});

// ---- 2. the tasks ------------------------------------------------------------------------------

test("runtime: a task is checked before it is queued", () => {
  const budget: TaskBudget = { tokens: 100, calls: 5, seconds: 10 };
  const run = stepper({ status: "done" });

  // A well-formed task: the priority defaults to 0 and the budget is kept as given.
  const task = agentTask({ id: "t", agent: "a", budget, run });
  assert.deepEqual(task, { id: "t", agent: "a", priority: 0, budget, run });
  assert.equal(agentTask({ id: "t", agent: "a", priority: 3, budget, run }).priority, 3);
  assert.deepEqual(validateTask(task), []);

  // The budgets: three positive numbers, tokens and calls whole, seconds a positive number.
  assert.deepEqual(validateBudget(budget), []);
  assert.equal(validateBudget({ tokens: 0, calls: 5, seconds: 10 }).length, 1);
  assert.equal(validateBudget({ tokens: -1, calls: 5, seconds: 10 }).length, 1);
  assert.equal(validateBudget({ tokens: 2.5, calls: 5, seconds: 10 }).length, 1);
  assert.equal(validateBudget({ tokens: 100, calls: 0, seconds: 10 }).length, 1);
  assert.equal(validateBudget({ tokens: 100, calls: 5, seconds: 0 }).length, 1);
  assert.equal(validateBudget({ tokens: 100, calls: 5, seconds: Number.NaN }).length, 1);
  assert.equal(validateBudget({ tokens: 100, calls: 5, seconds: Number.POSITIVE_INFINITY }).length, 1);
  assert.equal(validateBudget({ tokens: 100, calls: 5, seconds: 0.5 }).length, 0, "seconds may be fractional");
  assert.equal(validateBudget(null as unknown as TaskBudget).length, 1);
  assert.equal(validateBudget({} as unknown as TaskBudget).length, 3);

  // A task with every field wrong reports every problem, in one list.
  const broken: AgentTask = {
    id: "",
    agent: "",
    priority: 1.5,
    budget: { tokens: 0, calls: 0, seconds: 0 },
    run: null as unknown as StepRunner,
  };
  assert.equal(validateTask(broken).length, 7);

  // Each malformed task throws SchedulerError with the code for what is wrong and the fix.
  const throwsCode = (build: () => unknown, code: string): void => {
    assert.throws(build, (error: unknown) => {
      assert.ok(error instanceof SchedulerError);
      assert.equal(error.code, code);
      assert.match(error.message, /^RUNTIME-[A-Z-]+: /);
      assert.match(error.message, /\(fix: /);
      return true;
    });
  };
  throwsCode(() => agentTask({ id: "", agent: "a", budget, run }), "RUNTIME-BAD-ID");
  throwsCode(() => agentTask({ id: "t", agent: "", budget, run }), "RUNTIME-BAD-AGENT");
  throwsCode(() => agentTask({ id: "t", agent: "a", priority: 1.5, budget, run }), "RUNTIME-BAD-PRIORITY");
  throwsCode(() => agentTask({ id: "t", agent: "a", budget: { tokens: 0, calls: 5, seconds: 10 }, run }), "RUNTIME-BAD-BUDGET");
  throwsCode(() => agentTask({ id: "t", agent: "a", budget, run: 7 as unknown as StepRunner }), "RUNTIME-BAD-RUN");

  // A duplicate id is refused: two tasks with one id cannot be told apart in the report.
  let state = createScheduler({ clock: scriptedClock(0, 1).clock });
  state = submitTask(state, task);
  throwsCode(() => submitTask(state, agentTask({ id: "t", agent: "other", budget, run })), "RUNTIME-DUPLICATE-TASK");
  assert.equal(state.tasks.length, 1, "a refused task is not queued");

  // A submitTask of a hand-built task (not through agentTask) is checked as well.
  throwsCode(() => submitTask(createScheduler(), broken), "RUNTIME-BAD-TASK");

  // The scheduler's own options are checked too.
  throwsCode(() => createScheduler({ maxSteps: 0 }), "RUNTIME-BAD-MAX-STEPS");
  throwsCode(() => createScheduler({ maxSteps: 2.5 }), "RUNTIME-BAD-MAX-STEPS");
  throwsCode(() => createScheduler({ clock: 5 as unknown as SchedulerClock }), "RUNTIME-BAD-CLOCK");

  // The defaults: the process clock and the step-limit safety net.
  const fresh = createScheduler();
  assert.equal(fresh.clock, defaultClock);
  assert.equal(fresh.maxSteps, DEFAULT_MAX_STEPS);
  assert.deepEqual(fresh.tasks, []);
  assert.deepEqual(fresh.agents, []);
  assert.equal(fresh.stepsRun, 0);
  assert.deepEqual(fresh.trace, []);
});

// ---- 3. the budget caps ------------------------------------------------------------------------

test("runtime: the budget caps stop a task at its next step boundary", () => {
  const run = (id: string, budget: TaskBudget, ...outcomes: readonly StepOutcomeSpec[]): SchedulerReport => {
    const clk = scriptedClock(1000, 250);
    let state = createScheduler({ clock: clk.clock });
    state = submitTask(state, agentTask({ id, agent: id, priority: 0, budget, run: stepper(...outcomes) }));
    return schedulerReport(runScheduler(state));
  };

  // tokens: 60 a step against a cap of 100 -> the second step overspends, the third never runs.
  const tokens = taskOf(
    run(
      "tokens",
      { tokens: 100, calls: 10, seconds: 60 },
      { status: "continue", tokens: 60, calls: 1 },
      { status: "continue", tokens: 60, calls: 1 },
      { status: "continue", tokens: 60, calls: 1 },
    ),
    "tokens",
  );
  assert.equal(tokens.stopReason, "budget-exhausted");
  assert.equal(tokens.exhaustedBy, "tokens");
  assert.equal(tokens.steps, 2);
  assert.equal(tokens.tokensUsed, 120);
  assert.equal(tokens.reason, "budget exhausted: 120 tokens used of 100");

  // A cap that is exactly spent is spent: 100 a step against a cap of 200 stops after step 2.
  const exact = taskOf(
    run(
      "exact",
      { tokens: 200, calls: 10, seconds: 60 },
      { status: "continue", tokens: 100, calls: 1 },
      { status: "continue", tokens: 100, calls: 1 },
      { status: "continue", tokens: 100, calls: 1 },
    ),
    "exact",
  );
  assert.equal(exact.stopReason, "budget-exhausted");
  assert.equal(exact.exhaustedBy, "tokens");
  assert.equal(exact.steps, 2);
  assert.equal(exact.tokensUsed, 200);

  // A task that finishes on the step that spends its last token is done, not over budget: there
  // is no next step for the budget to pay for.
  const done = taskOf(
    run(
      "done",
      { tokens: 200, calls: 10, seconds: 60 },
      { status: "continue", tokens: 100, calls: 1 },
      { status: "done", tokens: 100, calls: 1 },
    ),
    "done",
  );
  assert.equal(done.stopReason, "done");
  assert.equal(done.exhaustedBy, null);
  assert.equal(done.steps, 2);
  assert.equal(done.tokensUsed, 200);

  // calls: one call a step against a cap of three.
  const calls = taskOf(
    run(
      "calls",
      { tokens: 1000, calls: 3, seconds: 60 },
      { status: "continue", tokens: 10, calls: 1 },
      { status: "continue", tokens: 10, calls: 1 },
      { status: "continue", tokens: 10, calls: 1 },
      { status: "continue", tokens: 10, calls: 1 },
    ),
    "calls",
  );
  assert.equal(calls.stopReason, "budget-exhausted");
  assert.equal(calls.exhaustedBy, "calls");
  assert.equal(calls.steps, 3);
  assert.equal(calls.callsUsed, 3);
  assert.equal(calls.reason, "budget exhausted: 3 calls used of 3");

  // seconds: 250 ms a step against a cap of 0.5 s.
  const seconds = taskOf(
    run(
      "seconds",
      { tokens: 1000, calls: 10, seconds: 0.5 },
      { status: "continue", tokens: 10, calls: 1 },
      { status: "continue", tokens: 10, calls: 1 },
      { status: "continue", tokens: 10, calls: 1 },
    ),
    "seconds",
  );
  assert.equal(seconds.stopReason, "budget-exhausted");
  assert.equal(seconds.exhaustedBy, "seconds");
  assert.equal(seconds.steps, 2);
  assert.equal(seconds.secondsUsed, 0.5);
  assert.equal(seconds.reason, "budget exhausted: 0.5 s elapsed of 0.5 s");

  // The caps are checked in the order tokens, calls, seconds: a task over two of them is
  // reported against the first.
  const both = taskOf(
    run(
      "both",
      { tokens: 50, calls: 1, seconds: 0.25 },
      { status: "continue", tokens: 50, calls: 1 },
      { status: "continue", tokens: 50, calls: 1 },
    ),
    "both",
  );
  assert.equal(both.exhaustedBy, "tokens");

  // A task stopped at its boundary runs no further step: the step function is called twice.
  const rec = recorder(
    { status: "continue", tokens: 60, calls: 1 },
    { status: "continue", tokens: 60, calls: 1 },
    { status: "continue", tokens: 60, calls: 1 },
  );
  const clk = scriptedClock(1000, 250);
  let state = createScheduler({ clock: clk.clock });
  state = submitTask(
    state,
    agentTask({ id: "counted", agent: "counted", budget: { tokens: 100, calls: 10, seconds: 60 }, run: rec.run }),
  );
  state = runScheduler(state);
  assert.equal(rec.seen.length, 2);
  assert.equal(clk.reads(), 5, "two reads per executed step and one for the boundary it stopped on");

  // A step that spends nothing never trips a cap: the step count alone is not a budget.
  const free = taskOf(
    run(
      "free",
      { tokens: 10, calls: 100, seconds: 600 },
      { status: "continue" },
      { status: "continue" },
      { status: "continue" },
      { status: "done" },
    ),
    "free",
  );
  assert.equal(free.stopReason, "done");
  assert.equal(free.steps, 4);
  assert.equal(free.tokensUsed, 0);
  assert.equal(free.callsUsed, 0);

  // The step is told the step number, the budget, the usage so far and the boundary reading.
  const ctxRec = recorder(
    { status: "continue", tokens: 60, calls: 2 },
    { status: "done", tokens: 30, calls: 1 },
  );
  const clk3 = scriptedClock(1000, 250);
  let ctxState = createScheduler({ clock: clk3.clock });
  const budget: TaskBudget = { tokens: 500, calls: 10, seconds: 60 };
  ctxState = submitTask(
    ctxState,
    agentTask({ id: "ctx", agent: "ctx", budget, run: ctxRec.run }),
  );
  ctxState = runScheduler(ctxState);
  assert.deepEqual(ctxRec.seen, [
    {
      taskId: "ctx",
      agent: "ctx",
      step: 1,
      budget,
      usage: { tokens: 0, calls: 0, seconds: 0 },
      now: 1000,
    },
    {
      taskId: "ctx",
      agent: "ctx",
      step: 2,
      budget,
      usage: { tokens: 60, calls: 2, seconds: 0.25 },
      now: 1500,
    },
  ]);
  assert.equal(recordOf(ctxState, "ctx").startedAt, 1000);
});

// ---- 4. fairness and priority ------------------------------------------------------------------

test("runtime: round-robin between agents, priority first", () => {
  // Three agents of equal priority, two steps each: one step each per round, in submission order.
  const three = (): SchedulerReport => {
    let state = createScheduler({ clock: scriptedClock(0, 250).clock });
    for (const agent of ["a", "b", "c"]) {
      state = submitTask(
        state,
        agentTask({
          id: `${agent}-task`,
          agent,
          priority: 5,
          budget: WIDE_BUDGET,
          run: stepper(
            { status: "continue", tokens: 10, calls: 1 },
            { status: "done", tokens: 10, calls: 1 },
          ),
        }),
      );
    }
    return schedulerReport(runScheduler(state));
  };
  assert.deepEqual(three().trace, ["a-task", "b-task", "c-task", "a-task", "b-task", "c-task"]);

  // One agent with two tasks and another agent with one: the agent with two tasks gets one turn
  // per round, not two in a row.
  let state = createScheduler({ clock: scriptedClock(0, 250).clock });
  state = submitTask(
    state,
    agentTask({
      id: "a1",
      agent: "a",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper({ status: "continue", tokens: 10, calls: 1 }, { status: "done", tokens: 10, calls: 1 }),
    }),
  );
  state = submitTask(
    state,
    agentTask({
      id: "a2",
      agent: "a",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper({ status: "done", tokens: 10, calls: 1 }),
    }),
  );
  state = submitTask(
    state,
    agentTask({
      id: "b1",
      agent: "b",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper({ status: "continue", tokens: 10, calls: 1 }, { status: "done", tokens: 10, calls: 1 }),
    }),
  );
  // The head of agent a's queue is its highest-priority task, and on a tie the first submitted.
  const head = nextTask(state);
  assert.ok(head !== null);
  assert.equal(head.task.id, "a1");
  assert.deepEqual(idsOf(state), ["a1", "a2", "b1"], "nextTask chooses and does not reorder");
  state = runScheduler(state);
  assert.deepEqual(schedulerReport(state).trace, ["a1", "b1", "a1", "b1", "a2"]);

  // Priority first: a higher-priority agent's task runs to completion before a lower one, even
  // when the lower one was submitted first.
  let prio = createScheduler({ clock: scriptedClock(0, 250).clock });
  prio = submitTask(
    prio,
    agentTask({
      id: "low",
      agent: "low",
      priority: 1,
      budget: WIDE_BUDGET,
      run: stepper({ status: "continue", tokens: 10, calls: 1 }, { status: "done", tokens: 10, calls: 1 }),
    }),
  );
  prio = submitTask(
    prio,
    agentTask({
      id: "high",
      agent: "high",
      priority: 9,
      budget: WIDE_BUDGET,
      run: stepper({ status: "continue", tokens: 10, calls: 1 }, { status: "done", tokens: 10, calls: 1 }),
    }),
  );
  prio = runScheduler(prio);
  assert.deepEqual(schedulerReport(prio).trace, ["high", "high", "low", "low"]);

  // Two tasks of one agent with different priorities run in priority order, then the other
  // agent gets its turn.
  let inner = createScheduler({ clock: scriptedClock(0, 250).clock });
  inner = submitTask(
    inner,
    agentTask({
      id: "a-low",
      agent: "a",
      priority: 1,
      budget: WIDE_BUDGET,
      run: stepper({ status: "done", tokens: 10, calls: 1 }),
    }),
  );
  inner = submitTask(
    inner,
    agentTask({
      id: "a-high",
      agent: "a",
      priority: 8,
      budget: WIDE_BUDGET,
      run: stepper({ status: "done", tokens: 10, calls: 1 }),
    }),
  );
  inner = submitTask(
    inner,
    agentTask({
      id: "b-mid",
      agent: "b",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper({ status: "done", tokens: 10, calls: 1 }),
    }),
  );
  inner = runScheduler(inner);
  assert.deepEqual(schedulerReport(inner).trace, ["a-high", "b-mid", "a-low"]);

  // Once every task is finished there is nothing to choose and the loop stops.
  assert.equal(nextTask(inner), null);
  assert.equal(isIdle(inner), true);
  assert.equal(stepOnce(inner), inner, "an idle scheduler is left as it is");
});

// ---- 5. the clock ------------------------------------------------------------------------------

test("runtime: the clock is injectable and read twice per executed step", () => {
  // The default clock is the process's monotonic timer.
  const first = defaultClock();
  const second = defaultClock();
  assert.equal(typeof first, "number");
  assert.ok(second >= first, "the default clock must not go backwards");

  // Two reads per executed step: three steps, six reads.
  const clk = scriptedClock(1000, 250);
  let state = createScheduler({ clock: clk.clock });
  state = submitTask(
    state,
    agentTask({
      id: "timed",
      agent: "timed",
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 1, calls: 1 },
        { status: "continue", tokens: 1, calls: 1 },
        { status: "done", tokens: 1, calls: 1 },
      ),
    }),
  );
  state = runScheduler(state);
  assert.equal(clk.reads(), 6);
  assert.equal(taskOf(schedulerReport(state), "timed").secondsUsed, 0.75);

  // A frozen clock never trips the seconds cap and reports no wall time.
  const frozen = scriptedClock(500, 0);
  let still = createScheduler({ clock: frozen.clock });
  still = submitTask(
    still,
    agentTask({
      id: "still",
      agent: "still",
      budget: { tokens: 1000, calls: 10, seconds: 0.001 },
      run: stepper(
        { status: "continue", tokens: 1, calls: 1 },
        { status: "continue", tokens: 1, calls: 1 },
        { status: "done", tokens: 1, calls: 1 },
      ),
    }),
  );
  still = runScheduler(still);
  const stillTask = taskOf(schedulerReport(still), "still");
  assert.equal(stillTask.stopReason, "done");
  assert.equal(stillTask.steps, 3);
  assert.equal(stillTask.secondsUsed, 0);

  // A task that has not run yet has no startedAt and no usage.
  const pending = recordOf(
    submitTask(
      createScheduler({ clock: scriptedClock(0, 1).clock }),
      agentTask({ id: "waiting", agent: "waiting", budget: WIDE_BUDGET, run: stepper({ status: "done" }) }),
    ),
    "waiting",
  );
  assert.equal(pending.startedAt, null);
  assert.equal(pending.status, "pending");
  assert.equal(pending.steps, 0);
  assert.equal(pending.tokensUsed, 0);
  assert.equal(pending.secondsUsed, 0);
  assert.equal(pending.stopReason, null);
  assert.equal(pending.exhaustedBy, null);
  assert.equal(pending.reason, null);
});

// ---- 6. a step that fails, throws or answers nonsense -----------------------------------------

test("runtime: a step that fails, throws or answers nonsense stops its task", () => {
  const one = (run: StepRunner, budget: TaskBudget = WIDE_BUDGET): SchedulerReport => {
    let state = createScheduler({ clock: scriptedClock(1000, 250).clock });
    state = submitTask(state, agentTask({ id: "t", agent: "t", budget, run }));
    return schedulerReport(runScheduler(state));
  };

  // A failed step: the task stops with the step's reason and keeps what the step spent.
  const failed = taskOf(
    one(
      stepper(
        { status: "continue", tokens: 50, calls: 1 },
        { status: "failed", tokens: 40, calls: 2, reason: "the test gate failed" },
        { status: "done" },
      ),
    ),
    "t",
  );
  assert.equal(failed.stopReason, "failed");
  assert.equal(failed.exhaustedBy, null);
  assert.equal(failed.reason, "the test gate failed");
  assert.equal(failed.steps, 2);
  assert.equal(failed.tokensUsed, 90);
  assert.equal(failed.callsUsed, 3);

  // A failed step with no reason still says why in a sentence.
  assert.equal(taskOf(one(stepper({ status: "failed" })), "t").reason, "step failed");

  // A step that throws does not throw out of the scheduler: the task fails with the message.
  const thrown = taskOf(
    one(() => {
      throw new Error("the tool refused");
    }),
    "t",
  );
  assert.equal(thrown.stopReason, "failed");
  assert.equal(thrown.reason, "step threw: the tool refused");
  assert.equal(thrown.steps, 1);
  assert.equal(thrown.tokensUsed, 0);

  // A thrown non-Error is rendered with String.
  const thrownString = taskOf(
    one(() => {
      throw "nope";
    }),
    "t",
  );
  assert.equal(thrownString.reason, "step threw: nope");

  // An outcome with an unknown status, a negative token count or a fractional call count stops
  // the task with the detail; nothing is counted as spent.
  const badStatus = taskOf(
    one(() => ({ status: "explode", tokens: 5, calls: 1, reason: null }) as unknown as ReturnType<StepRunner>),
    "t",
  );
  assert.equal(badStatus.stopReason, "failed");
  assert.equal(badStatus.reason, 'step returned an invalid outcome: status must be continue, done or failed, got explode');
  assert.equal(badStatus.tokensUsed, 0);

  const negative = taskOf(one(() => stepOutcome({ status: "continue", tokens: -5, calls: 1 })), "t");
  assert.equal(negative.stopReason, "failed");
  assert.equal(
    negative.reason,
    "step returned an invalid outcome: tokens must be a whole number of zero or more, got -5",
  );

  const fractional = taskOf(one(() => stepOutcome({ status: "continue", tokens: 1, calls: 1.5 })), "t");
  assert.equal(fractional.stopReason, "failed");
  assert.equal(
    fractional.reason,
    "step returned an invalid outcome: calls must be a whole number of zero or more, got 1.5",
  );

  const notAnObject = taskOf(one(() => 42 as unknown as ReturnType<StepRunner>), "t");
  assert.equal(notAnObject.stopReason, "failed");
  assert.match(notAnObject.reason ?? "", /^step returned an invalid outcome: expected an object/);

  // The other agents' tasks carry on after one task fails.
  let state = createScheduler({ clock: scriptedClock(0, 250).clock });
  state = submitTask(
    state,
    agentTask({
      id: "broken",
      agent: "broken",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 50, calls: 1 },
        { status: "failed", tokens: 50, calls: 1, reason: "the test gate failed" },
        { status: "done" },
      ),
    }),
  );
  state = submitTask(
    state,
    agentTask({
      id: "other",
      agent: "other",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper({ status: "continue", tokens: 50, calls: 1 }, { status: "done", tokens: 50, calls: 1 }),
    }),
  );
  state = runScheduler(state);
  const report = schedulerReport(state);
  assert.deepEqual(report.trace, ["broken", "other", "broken", "other"]);
  assert.equal(taskOf(report, "broken").stopReason, "failed");
  assert.equal(taskOf(report, "other").stopReason, "done");
  assert.equal(report.finished, true);
  assert.equal(report.ok, false);
});

// ---- 7. the step limit -------------------------------------------------------------------------

test("runtime: the step limit stops a runner that never finishes", () => {
  let state = createScheduler({ clock: scriptedClock(0, 250).clock, maxSteps: 3 });
  state = submitTask(
    state,
    agentTask({
      id: "loop",
      agent: "loop",
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 1, calls: 1 },
        { status: "continue", tokens: 1, calls: 1 },
        { status: "continue", tokens: 1, calls: 1 },
        { status: "continue", tokens: 1, calls: 1 },
      ),
    }),
  );
  state = runScheduler(state);
  const loop = taskOf(schedulerReport(state), "loop");
  assert.equal(loop.stopReason, "step-limit");
  assert.equal(loop.exhaustedBy, null);
  assert.equal(loop.steps, 3);
  assert.equal(loop.reason, 'step limit reached: 3 steps of task "loop"');
  assert.equal(schedulerReport(state).ok, false);

  // A task that finishes within the limit is untouched by it.
  let ok = createScheduler({ clock: scriptedClock(0, 250).clock, maxSteps: 3 });
  ok = submitTask(
    ok,
    agentTask({
      id: "short",
      agent: "short",
      budget: WIDE_BUDGET,
      run: stepper({ status: "continue", tokens: 1, calls: 1 }, { status: "done", tokens: 1, calls: 1 }),
    }),
  );
  assert.equal(taskOf(schedulerReport(runScheduler(ok)), "short").stopReason, "done");
});

// ---- 8. the report and its rendering -----------------------------------------------------------

test("runtime: the report answers per task the steps, the tokens and the stop reason", () => {
  // An empty scheduler is finished and ok, with nothing to report.
  const empty = schedulerReport(createScheduler({ clock: scriptedClock(0, 1).clock }));
  assert.deepEqual(empty, { tasks: [], stepsRun: 0, trace: [], finished: true, ok: true });
  assert.equal(renderSchedulerReport(empty), "");

  // A task's report before it runs: pending, nothing spent, no stop reason.
  let state = createScheduler({ clock: scriptedClock(1000, 250).clock });
  state = submitTask(
    state,
    agentTask({
      id: "plan",
      agent: "planner",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 100, calls: 1 },
        { status: "continue", tokens: 100, calls: 1 },
        { status: "done", tokens: 100, calls: 1 },
      ),
    }),
  );
  state = submitTask(
    state,
    agentTask({
      id: "greedy",
      agent: "greedy",
      priority: 0,
      budget: { tokens: 100, calls: 10, seconds: 60 },
      run: stepper(
        { status: "continue", tokens: 60, calls: 1 },
        { status: "continue", tokens: 60, calls: 1 },
        { status: "continue", tokens: 60, calls: 1 },
      ),
    }),
  );
  assert.deepEqual(taskReport(state, "plan"), {
    id: "plan",
    agent: "planner",
    priority: 5,
    status: "pending",
    steps: 0,
    tokensUsed: 0,
    callsUsed: 0,
    secondsUsed: 0,
    stopReason: null,
    exhaustedBy: null,
    reason: null,
  });
  assert.equal(taskReport(state, "no-such-task"), null);

  // A half-run report: one step of the round-robin done, neither task finished.
  state = stepOnce(state);
  const half = schedulerReport(state);
  assert.equal(half.finished, false);
  assert.equal(half.ok, false);
  assert.deepEqual(half.trace, ["plan"]);
  assert.equal(taskOf(half, "plan").status, "running");
  assert.equal(taskOf(half, "plan").steps, 1);
  assert.equal(taskOf(half, "plan").stopReason, null);
  assert.equal(taskOf(half, "greedy").status, "pending");

  // The whole run, and its text.
  state = runScheduler(state);
  const report = schedulerReport(state);
  assert.equal(report.finished, true);
  assert.equal(report.ok, false);
  assert.equal(report.stepsRun, 5);
  assert.deepEqual(
    report.trace,
    ["plan", "plan", "plan", "greedy", "greedy"],
    "the priority-5 task runs to completion before the priority-0 one",
  );
  assert.deepEqual(report.tasks.map((task) => task.id), ["plan", "greedy"], "submission order");
  assert.equal(
    renderSchedulerReport(report),
    [
      "plan (agent planner, priority 5): done — 3 steps, 300 tokens, 3 calls, 0.75 s",
      "greedy (agent greedy, priority 0): budget-exhausted on tokens — 2 steps, 120 tokens, 2 calls, 0.5 s (budget exhausted: 120 tokens used of 100)",
    ].join("\n"),
  );
});

// ---- 9. the fixtures ---------------------------------------------------------------------------

/** One fixture: the tasks, their step scripts, the clock and the report the run must produce. */
interface Fixture {
  readonly name: string;
  readonly note: string;
  readonly clockStartMs: number;
  readonly clockStepMs: number;
  readonly maxSteps: number;
  readonly tasks: readonly FixtureTask[];
  readonly expected: SchedulerReport;
}

interface FixtureTask {
  readonly id: string;
  readonly agent: string;
  readonly priority: number;
  readonly budget: TaskBudget;
  readonly steps: readonly StepOutcomeSpec[];
}

function readFixture(file: string): Fixture {
  const text = readFileSync(join(FIXTURES, file), "utf8");
  return JSON.parse(text) as Fixture;
}

function fixtureFiles(): readonly string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

/** Run one fixture's tasks through a fresh scheduler and answer the state. */
function runFixture(fixture: Fixture): SchedulerState {
  let state = createScheduler({
    clock: scriptedClock(fixture.clockStartMs, fixture.clockStepMs).clock,
    maxSteps: fixture.maxSteps,
  });
  for (const task of fixture.tasks) {
    state = submitTask(
      state,
      agentTask({
        id: task.id,
        agent: task.agent,
        priority: task.priority,
        budget: task.budget,
        run: stepper(...task.steps),
      }),
    );
  }
  return runScheduler(state);
}

test("runtime: the fixtures match their recorded reports", () => {
  const files = fixtureFiles();
  assert.ok(files.length >= 6, `expected at least 6 fixtures, found ${files.length}`);

  for (const file of files) {
    const fixture = readFixture(file);
    assert.match(fixture.name, /^[a-z0-9-]+$/, `${file}: the name is a slug`);
    assert.ok(fixture.note.length > 0, `${file}: a fixture says what it is for`);
    assert.ok(fixture.clockStepMs >= 0, `${file}: the clock does not go backwards`);

    const report = schedulerReport(runFixture(fixture));
    assert.deepEqual(report, fixture.expected, `${file}: the report must match the recorded one`);

    // The recorded trace names only tasks of the fixture, and its length is the step count.
    const ids = fixture.tasks.map((task) => task.id);
    assert.equal(report.trace.length, report.stepsRun, `${file}: one trace entry per step`);
    for (const id of report.trace) {
      assert.ok(ids.includes(id), `${file}: the trace names "${id}", which is not a task of it`);
    }
    assert.equal(
      report.tasks.reduce((total, task) => total + task.steps, 0),
      report.stepsRun,
      `${file}: the per-task steps add up to the run's steps`,
    );

    // The same fixture run twice gives the same report and the same text.
    const again = schedulerReport(runFixture(fixture));
    assert.deepEqual(again, report, `${file}: the run is deterministic`);
    assert.equal(renderSchedulerReport(again), renderSchedulerReport(report));
  }

  // The inventory: the six cases WP-078's test names.
  const names = files.map((file) => readFixture(file).name);
  for (const name of [
    "round-robin-two-agents",
    "token-budget-exhausted",
    "call-budget-exhausted",
    "seconds-budget-exhausted",
    "priority-before-fairness",
    "failed-step-stops-the-task",
  ]) {
    assert.ok(names.includes(name), `the fixture inventory is missing "${name}"`);
  }
});

// ---- 10. determinism and purity ----------------------------------------------------------------

test("runtime: no state is mutated and a frozen state can be stepped", () => {
  // Each run needs its own tasks: a step script is consumed as the run goes, so a task that has
  // already run is spent.
  const planTask = (): AgentTask =>
    agentTask({
      id: "plan",
      agent: "planner",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 10, calls: 1 },
        { status: "done", tokens: 10, calls: 1 },
      ),
    });
  const codeTask = (): AgentTask =>
    agentTask({
      id: "code",
      agent: "coder",
      priority: 5,
      budget: WIDE_BUDGET,
      run: stepper(
        { status: "continue", tokens: 10, calls: 1 },
        { status: "done", tokens: 10, calls: 1 },
      ),
    });

  const clk = scriptedClock(1000, 250);
  const start = createScheduler({ clock: clk.clock });

  // submitTask answers a new state and leaves the old one alone.
  const one = submitTask(start, planTask());
  assert.equal(start.tasks.length, 0, "the empty scheduler stays empty");
  assert.equal(start.agents.length, 0);
  assert.equal(one.tasks.length, 1);
  assert.equal(one.agents.length, 1);
  const two = submitTask(one, codeTask());
  assert.equal(one.tasks.length, 1, "the one-task scheduler keeps its one task");
  assert.equal(two.tasks.length, 2);

  // stepOnce answers a new state and leaves the state it was given exactly as it was.
  const beforeReport = schedulerReport(two);
  const beforeTasks = two.tasks.length;
  const beforeSteps = two.stepsRun;
  const stepped = stepOnce(two);
  assert.deepEqual(schedulerReport(two), beforeReport);
  assert.equal(two.tasks.length, beforeTasks);
  assert.equal(two.stepsRun, beforeSteps);
  assert.equal(stepped.stepsRun, 1);
  assert.equal(stepped.tasks.length, 2);

  // A frozen state can be stepped and run: nothing is written in place.
  const build = (): SchedulerState => {
    let state = createScheduler({ clock: scriptedClock(1000, 250).clock });
    state = submitTask(state, planTask());
    state = submitTask(state, codeTask());
    return state;
  };
  const fromFrozen = runScheduler(frozenState(build()));
  const fromLoose = runScheduler(build());
  assert.deepEqual(schedulerReport(fromFrozen), schedulerReport(fromLoose));
  assert.deepEqual(schedulerReport(fromFrozen).trace, ["plan", "code", "plan", "code"]);
  assert.equal(schedulerReport(fromFrozen).ok, true);

  // Two runs with the same clock, from two fresh schedulers, agree on everything.
  const first = schedulerReport(runScheduler(build()));
  const second = schedulerReport(runScheduler(build()));
  assert.deepEqual(first, second);
  assert.equal(renderSchedulerReport(first), renderSchedulerReport(second));

  // stepOutcome fills in the fields the caller leaves out, so an outcome always has four keys.
  assert.deepEqual(stepOutcome({ status: "continue" }), {
    status: "continue",
    tokens: 0,
    calls: 0,
    reason: null,
  });
  assert.deepEqual(stepOutcome({ status: "failed", tokens: 3, calls: 1, reason: "no" }), {
    status: "failed",
    tokens: 3,
    calls: 1,
    reason: "no",
  });
});
