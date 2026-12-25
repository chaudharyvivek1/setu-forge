/** Setu compiler — the agent scheduler and its budgets (WP-078).
 *
 * Plan: LANG-074 / `01-language/reference/spawn.md` — "spawn starts a task and returns a Task[T]
 * handle. The task runs on the runtime's scheduler." LANG-113 / `task-block.md` — a task "is an
 * agent entry point written as a pipeline of steps"; it is "lowered to a state machine the
 * runtime drives". LANG-117 / `budget-guard.md` — `budget { tokens: 20_000, calls: 40, seconds:
 * 120 }` "caps the tokens, calls and wall time an agent or task may consume", and "Exceeding a
 * cap returns BudgetExceeded; the runtime stops the agent at the next step boundary."
 * LONG-014 / `11-long-tasks/budget-overrun.md` — "The runtime checks the budget at each step
 * boundary, before an expensive call. When a step would exceed the cap, the task stops with
 * BudgetExceeded, keeps the partial result and records the stopping point in the trace."
 * Work package: WP-078 (Runtime: agent scheduler and budgets).
 *
 * ## The model
 *
 * The scheduler is one immutable record, `SchedulerState`:
 *
 *     { clock, maxSteps, tasks: [TaskRecord...], agents: [AgentRecord...], stepsRun, trace }
 *
 *   - `tasks`     one `TaskRecord` per submitted task, in submission order (`seq` numbers them).
 *                 A task is `{ id, agent, priority, budget, run }`: the agent that owns it, its
 *                 priority, the three caps of LANG-117 (`tokens`, `calls`, `seconds`) and the
 *                 step function the runtime drives (`run`).
 *   - `agents`    one `AgentRecord` per agent that has a task, in first-submission order, holding
 *                 `lastStep` — the value of `stepsRun` when that agent last ran a step (`-1`
 *                 before its first). It is the whole fairness state: the agent that ran least
 *                 recently is the one that goes next among equals.
 *   - `stepsRun`  how many steps the scheduler has executed in total. It is the scheduler's own
 *                 counter and the one the trace is indexed by.
 *   - `trace`     the id of the task whose step ran, one entry per executed step, in order. The
 *                 trace is the run's order: two runs with the same tasks and the same clock give
 *                 the same trace, byte for byte.
 *   - `clock`     the injectable clock, in milliseconds (`() => number`), read only as described
 *                 under "The clock" below.
 *   - `maxSteps`  the safety net: the most steps one task may run before it is stopped with
 *                 `"step-limit"`. It exists so a step function that never answers `"done"` cannot
 *                 spin forever; it is not a budget and it is not one of the plan's three caps.
 *
 * Every function here is a pure transition: it takes a state and returns a new state, never
 * mutating the one it was given. That is what makes the order deterministic and lets a caller
 * hold an earlier state (the state before a step, say) without copying anything.
 *
 * ## The step loop
 *
 * `stepOnce(state)` runs one step of one task — or stops a task that cannot take another step —
 * and returns the new state. One call does, in this order:
 *
 *   1. **choose** the task: `nextTask(state)` (see "Fairness and priority" below). When every
 *      task is finished there is nothing to choose and `stepOnce` returns the state unchanged.
 *   2. **the boundary check**, before any work: the scheduler reads the clock, sets the task's
 *      `startedAt` on its first boundary, and checks the three caps against the usage so far
 *      (`tokensUsed >= tokens`, `callsUsed >= calls`, `secondsUsed >= seconds`, in that order).
 *      A task at or over a cap is stopped with `stopReason: "budget-exhausted"` and
 *      `exhaustedBy` naming the cap — no step runs. This is LANG-117's "stops the agent at the
 *      next step boundary". A task that has already run `maxSteps` steps is stopped with
 *      `"step-limit"` here.
 *   3. **the step**: `task.run(context)` is called once with the step number (`1`-based), the
 *      task's budget, the usage so far and the clock reading. The answer is a `StepOutcome`:
 *      `{ status: "continue" | "done" | "failed", tokens, calls, reason }`.
 *   4. **the accounting**: the step is counted (`steps` + 1), its tokens and calls are added to
 *      the task's usage, the wall time of the step — the closing clock reading minus the
 *      boundary reading — is added to `secondsUsed`, `stepsRun` goes up by one and the task's id
 *      is appended to `trace`, and the agent's `lastStep` becomes the new `stepsRun`.
 *   5. **the decision**: a `"done"` step stops the task with `stopReason: "done"`, a `"failed"`
 *      step with `"failed"` and the step's reason. A `"continue"` step leaves the task
 *      `"running"`, waiting for its next turn.
 *
 * The cap is checked at the boundary and nowhere else, which is what LANG-117 asks for: a step
 * that overspends its budget is never cut off mid-step, and the next step does not run — the
 * task stops at the boundary it next reaches, keeping the steps it ran and what they spent
 * (LONG-014: "keeps the partial result"). A task that finishes on the step that spends its last
 * token stops with `"done"`, not `"budget-exhausted"`: the budget is what another step would
 * cost, and there is no another step.
 *
 * `runScheduler(state)` is the loop: `stepOnce` until no task is runnable. Because every call
 * either finishes a task or adds one step to a task that is bounded by `maxSteps`, the loop
 * always ends.
 *
 * A step function that throws is not an exception that escapes the scheduler: the task stops
 * with `"failed"` and the reason `step threw: <message>` (the same shape the gate runner uses
 * for a gate that throws). A step function that answers something that is not a `StepOutcome`
 * — an unknown status, a negative or fractional token count — stops the task with `"failed"` and
 * the reason `step returned an invalid outcome: <detail>`. Both are the caller's bug, reported
 * against the task that has it rather than raised into the scheduler.
 *
 * ## Fairness and priority
 *
 * Two rules, in this order:
 *
 *   1. **priority** — a task with a higher `priority` number runs before a task with a lower one.
 *      Priorities are integers; the default is `0`. Priority is compared between the *heads* of
 *      the agents' queues, so a high-priority task of one agent runs ahead of the low-priority
 *      tasks of every other agent until it finishes.
 *   2. **round-robin between agents** — among the agents whose head task has the same priority,
 *      the agent that ran a step least recently goes first (`lastStep` ascending, `-1` before
 *      the agent has run at all), and a tie — which is every agent on the first round — goes to
 *      the agent that was submitted first. After an agent runs one step, its `lastStep` becomes
 *      the new `stepsRun`, so it goes to the back of its priority group and the next agent runs.
 *
 * Inside one agent, its ready tasks are its own queue: the head is its highest-priority task,
 * ties broken by submission order. The fairness is between agents, which is what "a fair
 * round-robin between agents" asks for: an agent with two tasks does not get two turns in a row
 * while another agent is waiting.
 *
 * The choice is a pure function of the state — there is no cursor to keep and no set to iterate
 * — so the same state always chooses the same task.
 *
 * ## The clock
 *
 * `clock` is a function returning a monotonically non-decreasing millisecond timestamp. It is
 * the only ambient input the scheduler has, and it is injectable: `createScheduler({ clock })`
 * takes one, and a test passes a scripted clock to get a deterministic run. The default is
 * `performance.now()` (`defaultClock`), the same default the gate runner uses.
 *
 * The clock is read **twice per executed step and never otherwise**: once at the step boundary
 * (the reading the step context carries as `now`, and the reading the task's `startedAt` is
 * taken from on its first boundary) and once when the step returns (to measure the step's wall
 * time). A task stopped at a boundary before its step is stopped on one reading. `secondsUsed`
 * is the sum of the step wall times, rounded to nine decimal places so a scripted clock gives
 * exact arithmetic (`0.25 + 0.25 + 0.25 === 0.75`).
 *
 * ## The report
 *
 * `schedulerReport(state)` answers, per task in submission order: the id, the agent, the
 * priority, the status (`"pending"`, `"running"` or `"finished"`), the steps run, the tokens,
 * calls and seconds used, the `stopReason` (`"done"`, `"failed"`, `"budget-exhausted"` or
 * `"step-limit"`, or `null` while the task is not finished), the cap that was exhausted
 * (`"tokens"`, `"calls"`, `"seconds"`, or `null`), and the reason text. Beside the tasks it
 * carries the run's `stepsRun`, its `trace`, whether the run is `finished` and whether it is
 * `ok` (every task finished with `"done"`). `renderSchedulerReport` renders it as one line per
 * task, and `taskReport(state, id)` answers one task's report.
 *
 * ## Errors
 *
 * A malformed task — an empty id or agent, a budget that is not three positive numbers, a
 * priority that is not an integer, a `run` that is not a function — is a programming error in
 * the code that built the task, not a run-time outcome, so `agentTask` and `submitTask` throw
 * `SchedulerError` with a stable `RUNTIME-*` code and the fix. A task id that is already in the
 * queue is refused the same way: two tasks with one id cannot be told apart in the report or in
 * the trace. These codes are this module's own family, not the compiler's `E`-code catalogue: a
 * task is a working artefact of the runtime, not Setu source. The wording follows
 * docs/diagnostics/style-guide.md — what was seen, then what to write instead.
 *
 *     const scheduler = createScheduler({ clock: () => 0 });
 *     let state = submitTask(scheduler, agentTask({
 *       id: "fix-1", agent: "coder", priority: 5,
 *       budget: { tokens: 2_000, calls: 4, seconds: 30 },
 *       run: (ctx) => stepOutcome({ status: ctx.step < 3 ? "continue" : "done",
 *                                   tokens: 400, calls: 1 }),
 *     }));
 *     state = runScheduler(state);
 *     schedulerReport(state).tasks[0];  // { id: "fix-1", steps: 3, tokensUsed: 1200, ...,
 *                                       //   stopReason: "done", ... }
 */

/** A clock: a monotonically non-decreasing timestamp in milliseconds. The scheduler's one
 *  ambient input, and it is injectable so a run can be made deterministic. */
export type SchedulerClock = () => number;

/** The default clock: the high-resolution monotonic timer of the runtime. */
export function defaultClock(): number {
  return performance.now();
}

/** The most steps one task may run before the scheduler stops it with `"step-limit"`. A safety
 *  net for a step function that never answers `"done"`; not a budget and not one of the plan's
 *  three caps. */
export const DEFAULT_MAX_STEPS = 10_000;

/** The three caps LANG-117 names, in the order every list of them is written and the order the
 *  boundary check tests them in. */
export const BUDGET_DIMENSIONS: readonly BudgetDimension[] = ["tokens", "calls", "seconds"];

/** One cap of a task's budget. */
export type BudgetDimension = "tokens" | "calls" | "seconds";

/** The budget of one task: the three caps of LANG-117 (`budget { tokens: 20_000, calls: 40,
 *  seconds: 120 }`). `tokens` and `calls` are positive whole numbers; `seconds` is a positive
 *  number of seconds. */
export interface TaskBudget {
  readonly tokens: number;
  readonly calls: number;
  readonly seconds: number;
}

/** What a task has spent so far, in the same three dimensions. `seconds` is the wall time the
 *  task's steps took, as the clock measured it. */
export interface Usage {
  readonly tokens: number;
  readonly calls: number;
  readonly seconds: number;
}

/** What a step answers: keep going, the task is finished, or the task failed. */
export type StepStatus = "continue" | "done" | "failed";

/** The answer of one step. `tokens` and `calls` are what the step spent, counted against the
 *  task's budget; `reason` is the failure detail of a `"failed"` step, the closing note of a
 *  `"done"` step, or `null`. */
export interface StepOutcome {
  readonly status: StepStatus;
  readonly tokens: number;
  readonly calls: number;
  readonly reason: string | null;
}

/** The fields a caller writes for a step outcome; the rest are filled in with `0` and `null`. */
export interface StepOutcomeSpec {
  readonly status: StepStatus;
  readonly tokens?: number;
  readonly calls?: number;
  readonly reason?: string;
}

/** Build a `StepOutcome`, filling in the fields the caller leaves out: `tokens` and `calls`
 *  default to `0`, `reason` to `null`. The result has all four keys, so an outcome is compared
 *  with `deepEqual` without having to care which keys the caller wrote. */
export function stepOutcome(spec: StepOutcomeSpec): StepOutcome {
  return {
    status: spec.status,
    tokens: spec.tokens ?? 0,
    calls: spec.calls ?? 0,
    reason: spec.reason ?? null,
  };
}

/** What a step is told when it runs: which task and step it is, the task's budget, what the
 *  task has spent before this step, and the clock reading at the boundary the step starts on. */
export interface StepContext {
  readonly taskId: string;
  readonly agent: string;
  /** The step number, `1`-based: the first step of a task is `1`. */
  readonly step: number;
  readonly budget: TaskBudget;
  /** What the task has spent before this step. */
  readonly usage: Usage;
  /** The clock reading at this step boundary, in milliseconds. */
  readonly now: number;
}

/** A step function: the state machine of a task, one transition per call. */
export type StepRunner = (context: StepContext) => StepOutcome;

/** One task the scheduler can run: an id, the agent that owns it, its priority, its budget and
 *  its step function. */
export interface AgentTask {
  readonly id: string;
  readonly agent: string;
  /** Higher runs first. An integer; `0` when the caller names none. */
  readonly priority: number;
  readonly budget: TaskBudget;
  readonly run: StepRunner;
}

/** The fields a caller writes for a task; `priority` is optional and defaults to `0`. */
export interface AgentTaskSpec {
  readonly id: string;
  readonly agent: string;
  readonly priority?: number;
  readonly budget: TaskBudget;
  readonly run: StepRunner;
}

/** A task or scheduler that cannot be built, carrying a stable code and the fix. */
export class SchedulerError extends Error {
  /** The stable code: `RUNTIME-BAD-ID`, `RUNTIME-BAD-AGENT`, `RUNTIME-BAD-PRIORITY`,
   *  `RUNTIME-BAD-BUDGET`, `RUNTIME-BAD-RUN`, `RUNTIME-DUPLICATE-TASK`, `RUNTIME-BAD-CLOCK`,
   *  `RUNTIME-BAD-MAX-STEPS`. */
  readonly code: string;
  /** The fix: what to pass instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string) {
    super(`${code}: ${message} (fix: ${fix})`);
    this.name = "SchedulerError";
    this.code = code;
    this.fix = fix;
  }
}

/** Where a task is in its life: waiting for its first step, part-way through, or finished with a
 *  `stopReason`. */
export type TaskStatus = "pending" | "running" | "finished";

/** Why a task stopped. `"done"` and `"failed"` are the task's own answer, `"budget-exhausted"`
 *  is LANG-117's BudgetExceeded and `"step-limit"` is the scheduler's `maxSteps` safety net. */
export type StopReason = "done" | "failed" | "budget-exhausted" | "step-limit";

/** One task the scheduler holds: the task itself, its submission number and everything the run
 *  has recorded about it. */
export interface TaskRecord {
  readonly task: AgentTask;
  /** The submission number, `0`-based, in the order `submitTask` was called. It is the tie-break
   *  inside one agent's queue and the key the record is replaced by. */
  readonly seq: number;
  readonly status: TaskStatus;
  /** How many steps have run. */
  readonly steps: number;
  readonly tokensUsed: number;
  readonly callsUsed: number;
  /** The wall time of the task's steps, in seconds, as the clock measured it. */
  readonly secondsUsed: number;
  /** The clock reading at the task's first step boundary, in milliseconds; `null` before it. */
  readonly startedAt: number | null;
  readonly stopReason: StopReason | null;
  /** The cap the task was stopped on, when `stopReason` is `"budget-exhausted"`. */
  readonly exhaustedBy: BudgetDimension | null;
  /** The failure detail of a failed task, the closing note of a done one, or the sentence that
   *  says which cap was exhausted; `null` when the task is not finished. */
  readonly reason: string | null;
}

/** One agent's fairness state: the value of `stepsRun` when the agent last ran a step. */
export interface AgentRecord {
  readonly agent: string;
  /** The agent's first-submission order. */
  readonly seq: number;
  /** The `stepsRun` at the agent's last step, or `-1` before the agent has run one. */
  readonly lastStep: number;
}

/** The scheduler: the tasks, the agents' fairness state, the run's counters and the clock. Every
 *  function in this module returns a new state and never changes the one it was given. */
export interface SchedulerState {
  readonly clock: SchedulerClock;
  readonly maxSteps: number;
  readonly tasks: readonly TaskRecord[];
  readonly agents: readonly AgentRecord[];
  readonly stepsRun: number;
  readonly trace: readonly string[];
}

/** What `createScheduler` takes. */
export interface SchedulerOptions {
  /** The clock, in milliseconds. Defaults to `defaultClock` (`performance.now`). */
  readonly clock?: SchedulerClock;
  /** The most steps one task may run. Defaults to `DEFAULT_MAX_STEPS`. */
  readonly maxSteps?: number;
}

/** The message of whatever a step threw. A thrown non-Error is rendered with `String`. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Round a wall time to nine decimal places, so a scripted clock gives exact arithmetic
 *  (`0.25 + 0.25 + 0.25` is `0.75`) and a real one does not accumulate a float tail. */
function roundSeconds(seconds: number): number {
  return Math.round(seconds * 1e9) / 1e9;
}

/** The problems with a budget: `[]` when it is the three positive numbers LANG-117 asks for. */
export function validateBudget(budget: TaskBudget): readonly string[] {
  const problems: string[] = [];
  if (typeof budget !== "object" || budget === null) {
    return ["budget must be an object with tokens, calls and seconds"];
  }
  for (const dimension of BUDGET_DIMENSIONS) {
    const value: unknown = budget[dimension];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      problems.push(`budget.${dimension} must be a positive number, got ${String(value)}`);
    } else if (dimension !== "seconds" && !Number.isInteger(value)) {
      problems.push(`budget.${dimension} must be a whole number, got ${String(value)}`);
    }
  }
  return problems;
}

/** The problems with a task: `[]` when it can be scheduled. */
export function validateTask(task: AgentTask): readonly string[] {
  const problems: string[] = [];
  if (typeof task.id !== "string" || task.id.length === 0) {
    problems.push("task.id must be a non-empty string");
  }
  if (typeof task.agent !== "string" || task.agent.length === 0) {
    problems.push("task.agent must be a non-empty string");
  }
  if (!Number.isInteger(task.priority)) {
    problems.push(`task.priority must be a whole number, got ${String(task.priority)}`);
  }
  if (typeof task.run !== "function") {
    problems.push("task.run must be a function");
  }
  for (const problem of validateBudget(task.budget)) problems.push(problem);
  return problems;
}

/** Build a task from a spec, checking it first: a malformed task is a programming error in the
 *  code that built it, so it throws `SchedulerError` rather than being scheduled and failing a
 *  step later. `priority` defaults to `0`. */
export function agentTask(spec: AgentTaskSpec): AgentTask {
  const task: AgentTask = {
    id: spec.id,
    agent: spec.agent,
    priority: spec.priority ?? 0,
    budget: spec.budget,
    run: spec.run,
  };
  const problems = validateTask(task);
  const first = problems[0];
  if (first !== undefined) {
    const code = first.startsWith("budget")
      ? "RUNTIME-BAD-BUDGET"
      : first.startsWith("task.id")
        ? "RUNTIME-BAD-ID"
        : first.startsWith("task.agent")
          ? "RUNTIME-BAD-AGENT"
          : first.startsWith("task.priority")
            ? "RUNTIME-BAD-PRIORITY"
            : "RUNTIME-BAD-RUN";
    throw new SchedulerError(
      code,
      first,
      "pass agentTask a non-empty id and agent, a whole-number priority, a budget of positive "
        + "tokens, calls and seconds, and a run function",
    );
  }
  return task;
}

/** A new, empty scheduler. `clock` defaults to `defaultClock`; `maxSteps` to `DEFAULT_MAX_STEPS`. */
export function createScheduler(options: SchedulerOptions = {}): SchedulerState {
  const clock = options.clock ?? defaultClock;
  if (typeof clock !== "function") {
    throw new SchedulerError(
      "RUNTIME-BAD-CLOCK",
      `options.clock must be a function returning milliseconds, got ${typeof clock}`,
      "pass a function such as () => 0 or performance.now",
    );
  }
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  if (!Number.isInteger(maxSteps) || maxSteps <= 0) {
    throw new SchedulerError(
      "RUNTIME-BAD-MAX-STEPS",
      `options.maxSteps must be a positive whole number, got ${String(maxSteps)}`,
      "pass a positive whole number, or leave maxSteps out for the default",
    );
  }
  return { clock, maxSteps, tasks: [], agents: [], stepsRun: 0, trace: [] };
}

/** Add a task to the scheduler's queue and return the new state. The task is checked first (as
 *  `agentTask` does), and a task whose id is already queued is refused: two tasks with one id
 *  cannot be told apart in the report or in the trace. */
export function submitTask(state: SchedulerState, task: AgentTask): SchedulerState {
  const problems = validateTask(task);
  const first = problems[0];
  if (first !== undefined) {
    throw new SchedulerError(
      "RUNTIME-BAD-TASK",
      first,
      "pass submitTask a task built by agentTask",
    );
  }
  if (state.tasks.some((record) => record.task.id === task.id)) {
    throw new SchedulerError(
      "RUNTIME-DUPLICATE-TASK",
      `a task with id "${task.id}" is already queued`,
      "give each task its own id",
    );
  }
  const record: TaskRecord = {
    task,
    seq: state.tasks.length,
    status: "pending",
    steps: 0,
    tokensUsed: 0,
    callsUsed: 0,
    secondsUsed: 0,
    startedAt: null,
    stopReason: null,
    exhaustedBy: null,
    reason: null,
  };
  const known = state.agents.some((agent) => agent.agent === task.agent);
  const agents: readonly AgentRecord[] = known
    ? state.agents
    : [...state.agents, { agent: task.agent, seq: state.agents.length, lastStep: -1 }];
  return { ...state, tasks: [...state.tasks, record], agents };
}

/** The cap a record is at or over, tested in the order tokens, calls, seconds; `null` when it is
 *  within its budget. "At or over" is deliberate: a budget that is exactly spent has nothing
 *  left, so the next step does not run (LANG-117: the cap is a cap, not a target). */
function capExceeded(record: TaskRecord): BudgetDimension | null {
  const { budget } = record.task;
  if (record.tokensUsed >= budget.tokens) return "tokens";
  if (record.callsUsed >= budget.calls) return "calls";
  if (record.secondsUsed >= budget.seconds) return "seconds";
  return null;
}

/** The sentence a budget-exhausted task carries: what was seen, then the cap it was measured
 *  against. */
function budgetReason(dimension: BudgetDimension, record: TaskRecord): string {
  const { budget } = record.task;
  if (dimension === "tokens") {
    return `budget exhausted: ${record.tokensUsed} tokens used of ${budget.tokens}`;
  }
  if (dimension === "calls") {
    return `budget exhausted: ${record.callsUsed} calls used of ${budget.calls}`;
  }
  return `budget exhausted: ${record.secondsUsed} s elapsed of ${budget.seconds} s`;
}

/** Which of two ready tasks is the head of its agent's queue: the higher priority, and on a tie
 *  the one submitted first. */
function betterTask(candidate: TaskRecord, current: TaskRecord): boolean {
  if (candidate.task.priority !== current.task.priority) {
    return candidate.task.priority > current.task.priority;
  }
  return candidate.seq < current.seq;
}

/** Which of two agents goes next: the higher-priority head task, then the agent that ran least
 *  recently, then the agent submitted first. */
function betterAgent(
  candidateAgent: AgentRecord,
  candidateHead: TaskRecord,
  currentAgent: AgentRecord,
  currentHead: TaskRecord,
): boolean {
  if (candidateHead.task.priority !== currentHead.task.priority) {
    return candidateHead.task.priority > currentHead.task.priority;
  }
  if (candidateAgent.lastStep !== currentAgent.lastStep) {
    return candidateAgent.lastStep < currentAgent.lastStep;
  }
  return candidateAgent.seq < currentAgent.seq;
}

/** The task whose step runs next, without running it: the highest-priority head task among the
 *  agents, ties broken by round-robin (`lastStep` ascending) and then by submission order.
 *  `null` when every task is finished. */
export function nextTask(state: SchedulerState): TaskRecord | null {
  const heads = new Map<string, TaskRecord>();
  for (const record of state.tasks) {
    if (record.status === "finished") continue;
    const current = heads.get(record.task.agent);
    if (current === undefined || betterTask(record, current)) heads.set(record.task.agent, record);
  }
  if (heads.size === 0) return null;

  let bestAgent: AgentRecord | null = null;
  let bestHead: TaskRecord | null = null;
  for (const agent of state.agents) {
    const head = heads.get(agent.agent);
    if (head === undefined) continue;
    if (bestAgent === null || bestHead === null || betterAgent(agent, head, bestAgent, bestHead)) {
      bestAgent = agent;
      bestHead = head;
    }
  }
  return bestHead;
}

/** True when no task is runnable: every task has stopped. */
export function isIdle(state: SchedulerState): boolean {
  return state.tasks.every((record) => record.status === "finished");
}

/** The state with one task record replaced, by submission number. */
function withTask(state: SchedulerState, record: TaskRecord): SchedulerState {
  return { ...state, tasks: state.tasks.map((t) => (t.seq === record.seq ? record : t)) };
}

/** Count one executed step: the task record is stored, `stepsRun` goes up by one, the task's id
 *  is appended to the trace and the agent's `lastStep` becomes the new `stepsRun`. */
function recordStep(state: SchedulerState, record: TaskRecord): SchedulerState {
  const stepsRun = state.stepsRun + 1;
  return {
    ...state,
    tasks: state.tasks.map((t) => (t.seq === record.seq ? record : t)),
    agents: state.agents.map((a) =>
      a.agent === record.task.agent ? { ...a, lastStep: stepsRun } : a,
    ),
    stepsRun,
    trace: [...state.trace, record.task.id],
  };
}

/** Stop a task: the record becomes `"finished"` with the stop reason, the cap if any, and the
 *  sentence a report shows. The steps, the usage and the partial result are kept — LONG-014:
 *  "the task stops with BudgetExceeded, keeps the partial result and records the stopping point
 *  in the trace". */
function stopTask(
  state: SchedulerState,
  record: TaskRecord,
  stopReason: StopReason,
  exhaustedBy: BudgetDimension | null,
  reason: string | null,
): SchedulerState {
  const finished: TaskRecord = { ...record, status: "finished", stopReason, exhaustedBy, reason };
  return withTask(state, finished);
}

/** A step outcome after checking: the three counters that can be counted and the problem, if the
 *  step answered something that is not a `StepOutcome`. An invalid outcome counts as nothing
 *  spent and stops the task. */
interface CheckedOutcome {
  readonly status: StepStatus;
  readonly tokens: number;
  readonly calls: number;
  readonly reason: string | null;
  readonly problem: string | null;
}

/** Check what a step answered: a known status, non-negative whole `tokens` and `calls`, and a
 *  string or `null` `reason`. */
function checkOutcome(outcome: StepOutcome): CheckedOutcome {
  const blank: CheckedOutcome = { status: "failed", tokens: 0, calls: 0, reason: null, problem: null };
  if (typeof outcome !== "object" || outcome === null) {
    return { ...blank, problem: `step returned an invalid outcome: expected an object, got ${typeof outcome}` };
  }
  if (outcome.status !== "continue" && outcome.status !== "done" && outcome.status !== "failed") {
    return {
      ...blank,
      problem: `step returned an invalid outcome: status must be continue, done or failed, got ${String(outcome.status)}`,
    };
  }
  for (const field of ["tokens", "calls"] as const) {
    const value: unknown = outcome[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
      return {
        ...blank,
        problem: `step returned an invalid outcome: ${field} must be a whole number of zero or more, got ${String(value)}`,
      };
    }
  }
  if (outcome.reason !== null && typeof outcome.reason !== "string") {
    return {
      ...blank,
      problem: `step returned an invalid outcome: reason must be a string or null, got ${typeof outcome.reason}`,
    };
  }
  return {
    status: outcome.status,
    tokens: outcome.tokens,
    calls: outcome.calls,
    reason: outcome.reason,
    problem: null,
  };
}

/** Run one step of the next task and return the new state — or stop a task that cannot take
 *  another step. When every task is finished the state is returned unchanged.
 *
 *  The order is the one the module comment spells out: choose, the boundary check, the step, the
 *  accounting, the decision. Nothing is mutated; the state passed in is left as it was. */
export function stepOnce(state: SchedulerState): SchedulerState {
  const next = nextTask(state);
  if (next === null) return state;

  // The boundary reading: the step context carries it, and the task's startedAt is taken from
  // its first boundary.
  const boundary = state.clock();
  const started: TaskRecord = next.startedAt === null ? { ...next, startedAt: boundary } : next;

  // The boundary check, before any work (LANG-117, LONG-014).
  const spentBefore = capExceeded(started);
  if (spentBefore !== null) {
    return stopTask(state, started, "budget-exhausted", spentBefore, budgetReason(spentBefore, started));
  }
  if (started.steps >= state.maxSteps) {
    return stopTask(
      state,
      started,
      "step-limit",
      null,
      `step limit reached: ${state.maxSteps} steps of task "${started.task.id}"`,
    );
  }

  const context: StepContext = {
    taskId: started.task.id,
    agent: started.task.agent,
    step: started.steps + 1,
    budget: started.task.budget,
    usage: {
      tokens: started.tokensUsed,
      calls: started.callsUsed,
      seconds: started.secondsUsed,
    },
    now: boundary,
  };

  let raw: StepOutcome;
  try {
    raw = started.task.run(context);
  } catch (error) {
    raw = { status: "failed", tokens: 0, calls: 0, reason: `step threw: ${messageOf(error)}` };
  }
  const closing = state.clock();
  const stepSeconds = Math.max(0, (closing - boundary) / 1000);
  const outcome = checkOutcome(raw);

  const ran: TaskRecord = {
    ...started,
    status: "running",
    steps: started.steps + 1,
    tokensUsed: started.tokensUsed + outcome.tokens,
    callsUsed: started.callsUsed + outcome.calls,
    secondsUsed: roundSeconds(started.secondsUsed + stepSeconds),
  };
  const advanced = recordStep(state, ran);

  if (outcome.problem !== null) {
    return stopTask(advanced, ran, "failed", null, outcome.problem);
  }
  if (outcome.status === "failed") {
    return stopTask(advanced, ran, "failed", null, outcome.reason ?? "step failed");
  }
  if (outcome.status === "done") {
    return stopTask(advanced, ran, "done", null, outcome.reason);
  }

  // The step said continue: the task waits for its next turn. A cap it has now reached is
  // checked at the boundary that turn starts on (capExceeded, at the top of this function), so
  // an overspending step never starts another.
  if (ran.steps >= state.maxSteps) {
    return stopTask(
      advanced,
      ran,
      "step-limit",
      null,
      `step limit reached: ${state.maxSteps} steps of task "${ran.task.id}"`,
    );
  }
  return advanced;
}

/** The step loop: `stepOnce` until no task is runnable, and the finished state. Every call
 *  either stops a task or adds one step to a task bounded by `maxSteps`, so the loop ends. */
export function runScheduler(state: SchedulerState): SchedulerState {
  let current = state;
  for (;;) {
    const next = stepOnce(current);
    if (next === current) return current;
    current = next;
  }
}

/** One task's report: what the run recorded about it. */
export interface TaskReport {
  readonly id: string;
  readonly agent: string;
  readonly priority: number;
  readonly status: TaskStatus;
  readonly steps: number;
  readonly tokensUsed: number;
  readonly callsUsed: number;
  readonly secondsUsed: number;
  readonly stopReason: StopReason | null;
  readonly exhaustedBy: BudgetDimension | null;
  readonly reason: string | null;
}

/** The report of a run: one entry per task in submission order, the run's counters, its trace,
 *  and whether it finished and succeeded. */
export interface SchedulerReport {
  readonly tasks: readonly TaskReport[];
  readonly stepsRun: number;
  readonly trace: readonly string[];
  /** True when every task has stopped. */
  readonly finished: boolean;
  /** True when every task stopped with `"done"`. */
  readonly ok: boolean;
}

/** The report of one task record. */
function reportOf(record: TaskRecord): TaskReport {
  return {
    id: record.task.id,
    agent: record.task.agent,
    priority: record.task.priority,
    status: record.status,
    steps: record.steps,
    tokensUsed: record.tokensUsed,
    callsUsed: record.callsUsed,
    secondsUsed: record.secondsUsed,
    stopReason: record.stopReason,
    exhaustedBy: record.exhaustedBy,
    reason: record.reason,
  };
}

/** The report of one task, by id; `null` when no task has that id. */
export function taskReport(state: SchedulerState, id: string): TaskReport | null {
  const record = state.tasks.find((t) => t.task.id === id);
  return record === undefined ? null : reportOf(record);
}

/** The report of the whole run: one entry per task in submission order, the steps the scheduler
 *  ran, the trace of the order they ran in, whether every task has stopped and whether every one
 *  stopped with `"done"`. */
export function schedulerReport(state: SchedulerState): SchedulerReport {
  const tasks = state.tasks.map(reportOf);
  return {
    tasks,
    stepsRun: state.stepsRun,
    trace: state.trace,
    finished: tasks.every((task) => task.status === "finished"),
    ok: tasks.every((task) => task.stopReason === "done"),
  };
}

/** Render a report as one line per task, for a log or a run record:
 *
 *      planner#1 (agent planner, priority 5): done — 3 steps, 300 tokens, 3 calls, 0.75 s
 *      coder#2 (agent coder, priority 5): budget-exhausted on tokens — 2 steps, 120 tokens, ...
 *
 *  A task that is not finished renders its status in place of the stop reason. */
export function renderSchedulerReport(report: SchedulerReport): string {
  return report.tasks
    .map((task) => {
      const head = `${task.id} (agent ${task.agent}, priority ${task.priority}): `;
      const outcome =
        task.stopReason === null
          ? task.status
          : task.exhaustedBy === null
            ? task.stopReason
            : `${task.stopReason} on ${task.exhaustedBy}`;
      const amounts = `${task.steps} steps, ${task.tokensUsed} tokens, ${task.callsUsed} calls, ${task.secondsUsed} s`;
      return `${head}${outcome} — ${amounts}${task.reason === null ? "" : ` (${task.reason})`}`;
    })
    .join("\n");
}
