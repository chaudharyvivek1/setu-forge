/** Setu compiler — bounded model checking of the concurrency lowering (WP-103).
 *
 * WP-103 ("Model checking of the concurrency lowering") sits beside WP-069 (the concurrency
 * checker, `src/concurrency/check.ts`), WP-070 (async lowering to state machines,
 * `src/async/lower.ts`) and WP-078 (the agent scheduler, `src/runtime/scheduler.ts`). The
 * checker of WP-069 is a *static* check over the lock-order fact set: it reports a cycle of
 * "taken before" edges as E6010 and VER-018 says "no two types declare a cycle in their lock
 * order". This module is the other half of that claim: it explores the states the concurrency
 * lowering can actually reach, and reports the properties the plan names as the model-checked
 * case set of VER-018:
 *
 *     deadlock           a state in which no transition is enabled while a task is unfinished —
 *                        the runtime has stopped and the program has not finished;
 *     lock-order-cycle   a reachable state in which tasks wait for each other's locks in a
 *                        circle (a cycle in the wait-for graph) — the state-space form of E6010;
 *     message-lost       a state in which every task has finished while a channel still holds a
 *                        message that was sent and never received.
 *
 * Nothing here invents a diagnostic code: the module reports properties and counterexamples,
 * not diagnostics, so no E-code is added and the diagnostic catalogue is unchanged.
 *
 * The model
 * ---------
 * A program is a set of tasks, each a list of steps, over a set of named locks and a set of
 * named channels (`ConcurrencyProgram`). A *state* is the tuple
 *
 *     (pc of each task, locks held by each task, contents of each channel)
 *
 * and nothing else: the model has no values, no arithmetic and no control flow beyond the
 * program counters. The steps are the transitions the plan names, plus the back edge a lowered
 * state machine needs to loop:
 *
 *     acquire  lock `L`     enabled when no task holds `L`; the task holds it afterwards.
 *                           A task re-acquiring a lock it already holds is *blocked* (not
 *                           enabled): the mutex of LANG-076 is not re-entrant.
 *     release  lock `L`     enabled when this task holds `L`.
 *     send     `m` on `C`   enabled when channel `C` holds fewer than `capacity` messages
 *                           (capacity 1 by default); appends `m` to the channel's FIFO.
 *     recv     on `C`       enabled when channel `C` is non-empty; removes the oldest message.
 *     await                 always enabled: the task yields at the suspension point the async
 *                           lowering (PASS-022) turns into a state boundary. The model records
 *                           that the yield happens; it has no effect on locks or channels.
 *     jump     to `k`       always enabled: sets the task's program counter to `k`, the back
 *                           edge of a lowered loop. `k` may be `steps.length` (the task ends).
 *
 * A task whose program counter has reached `steps.length` is *finished*; a finished task has no
 * transitions. A lock is exclusive: at most one task holds it in any reachable state. Channels
 * are buffered FIFOs with a fixed capacity — there is no rendezvous (capacity 0) in this model
 * (see "What this module does not do").
 *
 * The transitions of a state
 * --------------------------
 * `enabledTransitions(program, state)` returns every enabled transition in a *canonical order*:
 * by task index ascending. Each task has at most one enabled transition (its next step), so the
 * order is total and the exploration is deterministic. `applyTransition` is a pure function of
 * (program, state, transition) and returns a frozen state; it never mutates the state it is
 * given.
 *
 * The exploration
 * ---------------
 * `checkConcurrencyModel(program, options)` is a breadth-first search from the initial state
 * (every pc 0, no locks held, every channel empty). BFS because the first violating state found
 * is then reached by a shortest trace, and the counterexample is that trace. The search is
 * *bounded*: it stops after `maxStates` distinct states (`DEFAULT_MAX_STATES`, 10 000) or
 * `maxTransitions` transitions examined (`DEFAULT_MAX_TRANSITIONS`, 50 000). The result says
 * which happened:
 *
 *     bounded    true when a cap cut the exploration short, so a property that "holds" was only
 *                checked over the part of the state space that was explored;
 *     exhausted  true when the whole reachable state space was explored (`!bounded`).
 *
 * A state that is reached a second time is not re-visited (the visited set is keyed by the
 * canonical key of `stateKey`), so a looping program with a finite state space terminates on
 * its own and the caps only ever truncate an unbounded one.
 *
 * Canonical state order
 * ---------------------
 * `stateKey(state)` is `JSON.stringify([pcs, held, channels])` and the held locks of a task are
 * kept sorted, so two states with the same tuple have the same key whatever order the locks were
 * acquired in. That is what makes the visited set and the counterexample a function of the
 * tuple rather than of the order the search happened to see things in: two runs of the same
 * program give the same states, the same transition count, the same depth and the same
 * counterexample, byte for byte.
 *
 * The properties, checked at every state
 * --------------------------------------
 *   deadlock          no transition is enabled and at least one task is unfinished. A state
 *                     where every task is finished is a normal end, not a deadlock.
 *   lock-order-cycle  the wait-for graph of the state has a cycle. The graph has an edge
 *                     `t -> h` when task `t` is blocked on `acquire L` and task `h` holds `L`
 *                     (`waitForEdges`). `findWaitCycle` walks it depth first, tasks and holders
 *                     in ascending index order, and returns the first cycle it finds as the
 *                     tasks around it and the lock each one waits for (`WaitCycle`).
 *   message-lost      no transition is enabled, every task is finished, and some channel still
 *                     holds a message.
 *
 * Deadlock and message-lost are both about a state with no enabled transition and are mutually
 * exclusive: the first needs an unfinished task, the second needs every task finished. A
 * property that fails is reported as a `PropertyOutcome` with the count of violating states and
 * the counterexample of the *first* one BFS reached — the shortest trace, and, among equal
 * traces, the one the canonical transition order reaches first.
 *
 * A counterexample
 * ----------------
 * A `Counterexample` is the property, a one-sentence `detail` in the compiler's diagnostic
 * style, the `trace` of transitions from the initial state to the violating state (each naming
 * the task, the step, the operation and the state after it) and the `finalState` itself. The
 * detail reads, for example:
 *
 *     lock order cycle: `left` waits for lock `b` held by `right`, and `right` waits for lock
 *     `a` held by `left`.
 *
 * `renderCounterexample` turns it into the numbered lines a report shows.
 *
 * Determinism and purity
 * ----------------------
 * Everything here is a pure function of its arguments: no module-level state, no clock, no
 * randomness, no iteration over a `Set` or a `Map` in insertion order where the order could
 * differ between runs (the wait-for walk sorts its nodes and its holders), and every state the
 * search builds is frozen. The same program and the same options give the same result.
 *
 * What this module does not do
 * ----------------------------
 *   - It does not read Setu source or the AST: the program is the fact set a caller (or a
 *     fixture) gives it, the same way WP-069's `ConcurrencyModel` is. Wiring a lowering into a
 *     `ConcurrencyProgram` is follow-up work.
 *   - It does not model rendezvous channels (capacity 0), message values beyond their labels,
 *     channels closing (E6008), task groups (E6012), actors (E6019, E6020) or data races
 *     (E6015), and it has no fairness or liveness assumption: a task that could run forever is
 *     explored only as far as the bound.
 *   - It does not check sendability (E6007) or await under a lock (E6011); those are WP-069's.
 *   - It is bounded, not a proof: `exhausted: true` means every reachable state was checked,
 *     `bounded: true` means the caps were hit and the result is partial.
 *
 * Plan: WP-103, WP-069, WP-070, WP-078, ADR-048, VER-018, PASS-022, LANG-074, LANG-075,
 * LANG-076.
 */

// ---- the program -----------------------------------------------------------------------------

/** The operation a step performs. */
export type StepOp = "acquire" | "release" | "send" | "recv" | "await" | "jump";

/** Take a lock: enabled when no task holds it. */
export interface AcquireStep {
  readonly op: "acquire";
  readonly lock: string;
}

/** Give a lock back: enabled when this task holds it. */
export interface ReleaseStep {
  readonly op: "release";
  readonly lock: string;
}

/** Put a message on a channel: enabled when the channel has room. */
export interface SendStep {
  readonly op: "send";
  readonly channel: string;
  readonly message: string;
}

/** Take the oldest message from a channel: enabled when the channel is not empty. */
export interface RecvStep {
  readonly op: "recv";
  readonly channel: string;
}

/** Suspend at an await point: always enabled, no effect on locks or channels. */
export interface AwaitStep {
  readonly op: "await";
}

/** Jump to step `to`: always enabled. `to` may be `steps.length`, which finishes the task. */
export interface JumpStep {
  readonly op: "jump";
  readonly to: number;
}

/** One step of a task. */
export type ModelStep = AcquireStep | ReleaseStep | SendStep | RecvStep | AwaitStep | JumpStep;

/** One task: a name and the steps it runs, in order. */
export interface ModelTask {
  readonly name: string;
  readonly steps: readonly ModelStep[];
}

/** One channel: a name and how many messages it holds before a send blocks (1 by default). */
export interface ChannelSpec {
  readonly name: string;
  readonly capacity?: number;
}

/** The whole program the model checker explores. `channels` defaults to none. */
export interface ConcurrencyProgram {
  readonly tasks: readonly ModelTask[];
  readonly channels?: readonly ChannelSpec[];
}

/** The capacity of a channel that does not declare one. */
export const DEFAULT_CHANNEL_CAPACITY = 1;

/** The most states `checkConcurrencyModel` visits before it stops (`bounded: true`). */
export const DEFAULT_MAX_STATES = 10_000;

/** The most transitions `checkConcurrencyModel` examines before it stops (`bounded: true`). */
export const DEFAULT_MAX_TRANSITIONS = 50_000;

/** The properties the model checker checks. */
export type PropertyName = "deadlock" | "lock-order-cycle" | "message-lost";

/** Every property, in the order a result reports them. */
export const PROPERTIES: readonly PropertyName[] = Object.freeze([
  "deadlock",
  "lock-order-cycle",
  "message-lost",
] as const);

/** Raised when a program or an option cannot be checked. */
export class ModelCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelCheckError";
  }
}

interface NormalizedChannel {
  readonly name: string;
  readonly capacity: number;
}

function channelsOf(program: ConcurrencyProgram): NormalizedChannel[] {
  return (program.channels ?? []).map((channel) => ({
    name: channel.name,
    capacity: channel.capacity ?? DEFAULT_CHANNEL_CAPACITY,
  }));
}

/** The problems that make a program un-checkable, in a fixed order. Empty when the program is
 *  well formed: at least one task, unique task names, unique channel names, a capacity of one
 *  or more, every send/receive naming a declared channel, every jump target in range. */
export function validateProgram(program: ConcurrencyProgram): string[] {
  const problems: string[] = [];
  const channels = channelsOf(program);
  const channelNames = new Set<string>();
  for (const channel of channels) {
    if (channel.name === "") problems.push("a channel has no name");
    if (channelNames.has(channel.name)) problems.push(`two channels are named \`${channel.name}\``);
    channelNames.add(channel.name);
    if (!Number.isInteger(channel.capacity) || channel.capacity < 1) {
      problems.push(`channel \`${channel.name}\` has capacity ${String(channel.capacity)}: it must be 1 or more`);
    }
  }
  if (program.tasks.length === 0) problems.push("the program has no tasks");
  const taskNames = new Set<string>();
  program.tasks.forEach((task, taskIndex) => {
    if (task.name === "") problems.push(`task ${taskIndex} has no name`);
    if (taskNames.has(task.name)) problems.push(`two tasks are named \`${task.name}\``);
    taskNames.add(task.name);
    task.steps.forEach((step, stepIndex) => {
      const where = `task \`${task.name}\` step ${stepIndex}`;
      switch (step.op) {
        case "acquire":
        case "release":
          if (step.lock === "") problems.push(`${where}: the lock has no name`);
          break;
        case "send":
          if (!channelNames.has(step.channel)) problems.push(`${where}: channel \`${step.channel}\` is not declared`);
          break;
        case "recv":
          if (!channelNames.has(step.channel)) problems.push(`${where}: channel \`${step.channel}\` is not declared`);
          break;
        case "await":
          break;
        case "jump":
          if (!Number.isInteger(step.to) || step.to < 0 || step.to > task.steps.length) {
            problems.push(`${where}: jump target ${String(step.to)} is outside 0..${task.steps.length}`);
          }
          break;
        default: {
          const unknown: never = step;
          problems.push(`${where}: unknown step ${JSON.stringify(unknown)}`);
        }
      }
    });
  });
  return problems;
}

// ---- the state -------------------------------------------------------------------------------

/** One state of the model: the program counter of every task, the locks each task holds (sorted)
 *  and the FIFO contents of every channel. Frozen: a transition builds a new state. */
export interface ModelState {
  readonly pcs: readonly number[];
  readonly held: readonly (readonly string[])[];
  readonly channels: readonly (readonly string[])[];
}

function freezeState(state: ModelState): ModelState {
  return Object.freeze({
    pcs: Object.freeze([...state.pcs]),
    held: Object.freeze(state.held.map((locks) => Object.freeze([...locks]))),
    channels: Object.freeze(state.channels.map((contents) => Object.freeze([...contents]))),
  });
}

/** The initial state: every task at step 0, no lock held, every channel empty. */
export function initialState(program: ConcurrencyProgram): ModelState {
  return freezeState({
    pcs: program.tasks.map(() => 0),
    held: program.tasks.map(() => []),
    channels: channelsOf(program).map(() => []),
  });
}

/** The canonical key of a state: `[pcs, held, channels]` as JSON. Two states with the same
 *  tuple of program counters, held locks and channel contents have the same key. */
export function stateKey(state: ModelState): string {
  return JSON.stringify([state.pcs, state.held, state.channels]);
}

/** How a state reads in a counterexample: `pcs [1,0]; held main:{a} worker:{}; channels jobs:[job-1]`. */
export function renderState(program: ConcurrencyProgram, state: ModelState): string {
  const pcs = `pcs [${state.pcs.join(",")}]`;
  const held = program.tasks.map((task, taskIndex) => `${task.name}:{${(state.held[taskIndex] ?? []).join(",")}}`);
  const channels = channelsOf(program).map((channel, channelIndex) => {
    const contents = state.channels[channelIndex] ?? [];
    return `${channel.name}:[${contents.join(",")}]`;
  });
  const channelText = channels.length === 0 ? "channels {}" : `channels ${channels.join(" ")}`;
  return `${pcs}; held ${held.join(" ")}; ${channelText}`;
}

/** The task that holds `lock`, or -1 when no task holds it. */
function holderOf(state: ModelState, lock: string): number {
  for (let task = 0; task < state.held.length; task++) {
    const locks = state.held[task];
    if (locks !== undefined && locks.includes(lock)) return task;
  }
  return -1;
}

// ---- the transitions -------------------------------------------------------------------------

/** One enabled transition: the next step of one task. `label` is how it reads in a trace. */
export interface Transition {
  readonly task: number;
  readonly step: number;
  readonly op: StepOp;
  readonly label: string;
}

interface Context {
  readonly program: ConcurrencyProgram;
  readonly channels: readonly NormalizedChannel[];
  readonly channelIndex: ReadonlyMap<string, number>;
}

function contextOf(program: ConcurrencyProgram): Context {
  const channels = channelsOf(program);
  const channelIndex = new Map<string, number>();
  channels.forEach((channel, index) => channelIndex.set(channel.name, index));
  return { program, channels, channelIndex };
}

function stepLabel(step: ModelStep): string {
  switch (step.op) {
    case "acquire":
      return `acquire \`${step.lock}\``;
    case "release":
      return `release \`${step.lock}\``;
    case "send":
      return `send \`${step.message}\` on \`${step.channel}\``;
    case "recv":
      return `receive on \`${step.channel}\``;
    case "await":
      return "await";
    case "jump":
      return `jump to ${step.to}`;
  }
}

/** True when `step` can run in `state` for task `taskIndex`. */
function isEnabled(ctx: Context, state: ModelState, taskIndex: number, step: ModelStep): boolean {
  switch (step.op) {
    case "acquire":
      return holderOf(state, step.lock) === -1;
    case "release":
      return (state.held[taskIndex] ?? []).includes(step.lock);
    case "send": {
      const channel = ctx.channelIndex.get(step.channel);
      if (channel === undefined) return false;
      const capacity = ctx.channels[channel]?.capacity ?? DEFAULT_CHANNEL_CAPACITY;
      return (state.channels[channel]?.length ?? 0) < capacity;
    }
    case "recv": {
      const channel = ctx.channelIndex.get(step.channel);
      if (channel === undefined) return false;
      return (state.channels[channel]?.length ?? 0) > 0;
    }
    case "await":
      return true;
    case "jump":
      return true;
  }
}

/** Every enabled transition of `state`, in canonical order: by task index ascending. */
function enabledTransitionsIn(ctx: Context, state: ModelState): Transition[] {
  const out: Transition[] = [];
  ctx.program.tasks.forEach((task, taskIndex) => {
    const pc = state.pcs[taskIndex] ?? 0;
    const step = task.steps[pc];
    if (step === undefined) return; // the task is finished
    if (!isEnabled(ctx, state, taskIndex, step)) return;
    out.push({ task: taskIndex, step: pc, op: step.op, label: stepLabel(step) });
  });
  return out;
}

/** Every enabled transition of `state`, in canonical order: by task index ascending. */
export function enabledTransitions(program: ConcurrencyProgram, state: ModelState): Transition[] {
  return enabledTransitionsIn(contextOf(program), state);
}

function applyTransitionIn(ctx: Context, state: ModelState, transition: Transition): ModelState {
  const task = ctx.program.tasks[transition.task];
  if (task === undefined) throw new ModelCheckError(`no task has index ${transition.task}`);
  const step = task.steps[transition.step];
  if (step === undefined) throw new ModelCheckError(`task \`${task.name}\` has no step ${transition.step}`);
  const pcs = [...state.pcs];
  const held = state.held.map((locks) => [...locks]);
  const channels = state.channels.map((contents) => [...contents]);
  let next = transition.step + 1;
  switch (step.op) {
    case "acquire": {
      const mine = held[transition.task];
      if (mine !== undefined) {
        mine.push(step.lock);
        mine.sort();
      }
      break;
    }
    case "release": {
      const mine = held[transition.task];
      if (mine !== undefined) {
        const at = mine.indexOf(step.lock);
        if (at >= 0) mine.splice(at, 1);
      }
      break;
    }
    case "send": {
      const channel = ctx.channelIndex.get(step.channel);
      if (channel !== undefined) channels[channel]?.push(step.message);
      break;
    }
    case "recv": {
      const channel = ctx.channelIndex.get(step.channel);
      if (channel !== undefined) channels[channel]?.shift();
      break;
    }
    case "await":
      break;
    case "jump":
      next = step.to;
      break;
  }
  pcs[transition.task] = next;
  return freezeState({ pcs, held, channels });
}

/** The state after `transition`, from `state`. Pure: `state` is not changed. */
export function applyTransition(program: ConcurrencyProgram, state: ModelState, transition: Transition): ModelState {
  return applyTransitionIn(contextOf(program), state, transition);
}

// ---- the wait-for graph ----------------------------------------------------------------------

/** One wait: task `task` is blocked on `acquire lock`, and task `holder` holds it. */
export interface WaitEdge {
  readonly task: number;
  readonly lock: string;
  readonly holder: number;
}

/** The waits-for edges of `state`: one per task blocked on a lock another task holds. */
function waitForEdgesIn(ctx: Context, state: ModelState): WaitEdge[] {
  const out: WaitEdge[] = [];
  ctx.program.tasks.forEach((task, taskIndex) => {
    const pc = state.pcs[taskIndex] ?? 0;
    const step = task.steps[pc];
    if (step === undefined || step.op !== "acquire") return;
    const holder = holderOf(state, step.lock);
    if (holder >= 0 && holder !== taskIndex) out.push({ task: taskIndex, lock: step.lock, holder });
  });
  return out;
}

/** The waits-for edges of `state`: one per task blocked on a lock another task holds. */
export function waitForEdges(program: ConcurrencyProgram, state: ModelState): WaitEdge[] {
  return waitForEdgesIn(contextOf(program), state);
}

/** A cycle of the wait-for graph: the tasks around it in wait order, the first repeated at the
 *  end, and the lock each task but the last is waiting for. */
export interface WaitCycle {
  readonly tasks: readonly number[];
  readonly locks: readonly string[];
}

/** The first cycle of the wait-for graph, or null when the graph is acyclic. Deterministic: the
 *  start tasks and each task's holders are visited in ascending index order. */
export function findWaitCycle(edges: readonly WaitEdge[]): WaitCycle | null {
  const adjacency = new Map<number, WaitEdge[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.task) ?? [];
    list.push(edge);
    adjacency.set(edge.task, list);
  }
  for (const list of adjacency.values()) list.sort((a, b) => a.holder - b.holder);
  const starts = [...adjacency.keys()].sort((a, b) => a - b);
  const colour = new Map<number, 1 | 2>();
  const path: number[] = [];
  const lockPath: string[] = [];

  function visit(node: number): WaitCycle | null {
    colour.set(node, 1);
    path.push(node);
    for (const edge of adjacency.get(node) ?? []) {
      const seen = colour.get(edge.holder);
      if (seen === 1) {
        const at = path.indexOf(edge.holder);
        const tasks = [...path.slice(at), edge.holder];
        const locks = [...lockPath.slice(at), edge.lock];
        return { tasks, locks };
      }
      if (seen === undefined) {
        lockPath.push(edge.lock);
        const found = visit(edge.holder);
        lockPath.pop();
        if (found !== null) return found;
      }
    }
    path.pop();
    colour.set(node, 2);
    return null;
  }

  for (const start of starts) {
    if (colour.get(start) !== undefined) continue;
    const found = visit(start);
    if (found !== null) return found;
  }
  return null;
}

// ---- the result ------------------------------------------------------------------------------

/** One transition of a counterexample trace, with the state it leads to. */
export interface CounterexampleStep {
  readonly task: string;
  readonly taskIndex: number;
  readonly stepIndex: number;
  readonly op: StepOp;
  readonly label: string;
  /** The rendered state after the step (`renderState`). */
  readonly state: string;
}

/** Why a property failed, and the shortest trace that reaches the failing state. */
export interface Counterexample {
  readonly property: PropertyName;
  readonly detail: string;
  readonly trace: readonly CounterexampleStep[];
  readonly finalState: ModelState;
  /** `trace.length`: the number of transitions from the initial state. */
  readonly depth: number;
}

/** What one property came to over the explored states. */
export interface PropertyOutcome {
  readonly property: PropertyName;
  /** True when no explored state violated it. */
  readonly holds: boolean;
  /** How many explored states violated it. */
  readonly violations: number;
  /** The counterexample of the first violating state BFS reached, or null when it holds. */
  readonly counterexample: Counterexample | null;
}

/** The caps the exploration ran under. */
export interface ModelCheckLimits {
  readonly maxStates: number;
  readonly maxTransitions: number;
}

/** How much of the state space was explored. */
export interface ExplorationCounts {
  /** Distinct states visited. */
  readonly states: number;
  /** Transitions examined (including the ones that led to a state already visited). */
  readonly transitions: number;
  /** The longest trace from the initial state to a visited state. */
  readonly depth: number;
  /** States with no enabled transition. */
  readonly terminal: number;
}

/** The result of one model check. */
export interface ModelCheckResult {
  /** True when every checked property holds. */
  readonly ok: boolean;
  readonly properties: readonly PropertyOutcome[];
  readonly explored: ExplorationCounts;
  /** True when a cap cut the exploration short: the result is partial. */
  readonly bounded: boolean;
  /** True when the whole reachable state space was explored (`!bounded`). */
  readonly exhausted: boolean;
  readonly limits: ModelCheckLimits;
}

/** Options for `checkConcurrencyModel`. */
export interface ModelCheckOptions {
  readonly maxStates?: number;
  readonly maxTransitions?: number;
  /** The properties to check; every property in `PROPERTIES` by default. */
  readonly properties?: readonly PropertyName[];
}

// ---- the wording -----------------------------------------------------------------------------

function joinList(parts: readonly string[]): string {
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0] ?? ""} and ${parts[1] ?? ""}`;
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1] ?? ""}`;
}

function taskName(program: ConcurrencyProgram, taskIndex: number): string {
  return program.tasks[taskIndex]?.name ?? `task ${taskIndex}`;
}

function deadlockDetail(program: ConcurrencyProgram, state: ModelState): string {
  const parts: string[] = [];
  program.tasks.forEach((task, taskIndex) => {
    const pc = state.pcs[taskIndex] ?? 0;
    if (pc < task.steps.length) parts.push(`\`${task.name}\` (step ${pc + 1} of ${task.steps.length})`);
  });
  if (parts.length === 0) return "deadlock: no transition is enabled.";
  const subject = parts.length === 1 ? `task ${parts[0] ?? ""} is` : `tasks ${joinList(parts)} are`;
  return `deadlock: no transition is enabled while ${subject} unfinished.`;
}

function lockCycleDetail(program: ConcurrencyProgram, cycle: WaitCycle): string {
  const parts: string[] = [];
  for (let i = 0; i + 1 < cycle.tasks.length; i++) {
    const task = cycle.tasks[i];
    const holder = cycle.tasks[i + 1];
    const lock = cycle.locks[i];
    if (task === undefined || holder === undefined || lock === undefined) continue;
    parts.push(
      `\`${taskName(program, task)}\` waits for lock \`${lock}\` held by \`${taskName(program, holder)}\``,
    );
  }
  return `lock order cycle: ${joinList(parts)}.`;
}

function messageLostDetail(ctx: Context, state: ModelState): string {
  const parts: string[] = [];
  ctx.channels.forEach((channel, channelIndex) => {
    const contents = state.channels[channelIndex] ?? [];
    if (contents.length === 0) return;
    const messages = contents.map((message) => `\`${message}\``).join(", ");
    parts.push(`channel \`${channel.name}\` still holds ${messages}`);
  });
  return `message lost: ${joinList(parts)} after every task finished.`;
}

// ---- the check -------------------------------------------------------------------------------

function limitsOf(options: ModelCheckOptions): ModelCheckLimits {
  const maxStates = options.maxStates ?? DEFAULT_MAX_STATES;
  const maxTransitions = options.maxTransitions ?? DEFAULT_MAX_TRANSITIONS;
  if (!Number.isInteger(maxStates) || maxStates < 1) {
    throw new ModelCheckError(`maxStates must be a whole number of 1 or more, not ${String(maxStates)}`);
  }
  if (!Number.isInteger(maxTransitions) || maxTransitions < 1) {
    throw new ModelCheckError(`maxTransitions must be a whole number of 1 or more, not ${String(maxTransitions)}`);
  }
  return { maxStates, maxTransitions };
}

function propertiesOf(options: ModelCheckOptions): PropertyName[] {
  const wanted = options.properties ?? PROPERTIES;
  const out: PropertyName[] = [];
  for (const property of wanted) {
    if (!PROPERTIES.includes(property)) throw new ModelCheckError(`unknown property \`${String(property)}\``);
    if (!out.includes(property)) out.push(property);
  }
  return PROPERTIES.filter((property) => out.includes(property));
}

/** Check a concurrency program: explore the states reachable from the initial state, breadth
 *  first, up to the caps, and report each property with the counterexample of the first
 *  violating state. Pure and deterministic: the same program and options give the same result. */
export function checkConcurrencyModel(
  program: ConcurrencyProgram,
  options: ModelCheckOptions = {},
): ModelCheckResult {
  const problems = validateProgram(program);
  const first = problems[0];
  if (first !== undefined) throw new ModelCheckError(first);
  const limits = limitsOf(options);
  const wanted = propertiesOf(options);
  const ctx = contextOf(program);

  const start = initialState(program);
  const states: ModelState[] = [start];
  const parent: number[] = [-1];
  const via: (Transition | null)[] = [null];
  const depth: number[] = [0];
  const visited = new Map<string, number>([[stateKey(start), 0]]);

  const violations: Record<PropertyName, number> = { deadlock: 0, "lock-order-cycle": 0, "message-lost": 0 };
  const firstViolation: Record<PropertyName, number> = { deadlock: -1, "lock-order-cycle": -1, "message-lost": -1 };
  const firstDetail: Record<PropertyName, string> = { deadlock: "", "lock-order-cycle": "", "message-lost": "" };

  let transitions = 0;
  let terminal = 0;
  let maxDepth = 0;
  let bounded = false;
  let head = 0;

  explore: while (head < states.length) {
    const state = states[head];
    if (state === undefined) break;
    const index = head;
    head += 1;

    const enabled = enabledTransitionsIn(ctx, state);
    if (enabled.length === 0) {
      terminal += 1;
      const unfinished = program.tasks.some((task, taskIndex) => (state.pcs[taskIndex] ?? 0) < task.steps.length);
      if (unfinished) {
        if (wanted.includes("deadlock")) {
          violations.deadlock += 1;
          if (firstViolation.deadlock < 0) {
            firstViolation.deadlock = index;
            firstDetail.deadlock = deadlockDetail(program, state);
          }
        }
      } else if (wanted.includes("message-lost")) {
        const pending = ctx.channels.some((_, channelIndex) => (state.channels[channelIndex]?.length ?? 0) > 0);
        if (pending) {
          violations["message-lost"] += 1;
          if (firstViolation["message-lost"] < 0) {
            firstViolation["message-lost"] = index;
            firstDetail["message-lost"] = messageLostDetail(ctx, state);
          }
        }
      }
    }
    if (wanted.includes("lock-order-cycle")) {
      const cycle = findWaitCycle(waitForEdgesIn(ctx, state));
      if (cycle !== null) {
        violations["lock-order-cycle"] += 1;
        if (firstViolation["lock-order-cycle"] < 0) {
          firstViolation["lock-order-cycle"] = index;
          firstDetail["lock-order-cycle"] = lockCycleDetail(program, cycle);
        }
      }
    }

    for (const transition of enabled) {
      if (transitions >= limits.maxTransitions) {
        bounded = true;
        break explore;
      }
      transitions += 1;
      const next = applyTransitionIn(ctx, state, transition);
      const key = stateKey(next);
      if (visited.has(key)) continue;
      if (states.length >= limits.maxStates) {
        bounded = true;
        break explore;
      }
      visited.set(key, states.length);
      states.push(next);
      parent.push(index);
      via.push(transition);
      const reached = (depth[index] ?? 0) + 1;
      depth.push(reached);
      if (reached > maxDepth) maxDepth = reached;
    }
  }
  if (head < states.length) bounded = true;

  const counterexampleOf = (property: PropertyName): Counterexample | null => {
    const at = firstViolation[property];
    if (at < 0) return null;
    const chain: number[] = [];
    let cursor = at;
    while (cursor > 0) {
      chain.push(cursor);
      cursor = parent[cursor] ?? -1;
    }
    chain.reverse();
    const trace: CounterexampleStep[] = [];
    for (const stateIndex of chain) {
      const transition = via[stateIndex];
      const reachedState = states[stateIndex];
      if (transition === null || transition === undefined || reachedState === undefined) continue;
      trace.push({
        task: taskName(program, transition.task),
        taskIndex: transition.task,
        stepIndex: transition.step,
        op: transition.op,
        label: transition.label,
        state: renderState(program, reachedState),
      });
    }
    const finalState = states[at];
    if (finalState === undefined) return null;
    return {
      property,
      detail: firstDetail[property],
      trace,
      finalState,
      depth: trace.length,
    };
  };

  const outcomes: PropertyOutcome[] = wanted.map((property) => {
    const counterexample = counterexampleOf(property);
    return {
      property,
      holds: violations[property] === 0,
      violations: violations[property],
      counterexample,
    };
  });

  return {
    ok: outcomes.every((outcome) => outcome.holds),
    properties: outcomes,
    explored: { states: states.length, transitions, depth: maxDepth, terminal },
    bounded,
    exhausted: !bounded,
    limits,
  };
}

/** The outcome of one property in a result, or a `ModelCheckError` when the check did not ask
 *  for that property. */
export function propertyOutcome(result: ModelCheckResult, property: PropertyName): PropertyOutcome {
  const found = result.properties.find((outcome) => outcome.property === property);
  if (found === undefined) throw new ModelCheckError(`the result does not carry the property \`${property}\``);
  return found;
}

/** A counterexample as the numbered lines a report shows. */
export function renderCounterexample(counterexample: Counterexample): string {
  const lines: string[] = [counterexample.detail];
  counterexample.trace.forEach((step, index) => {
    lines.push(
      `  ${index + 1}. task \`${step.task}\` step ${step.stepIndex + 1}: ${step.label} -> ${step.state}`,
    );
  });
  if (counterexample.trace.length === 0) lines.push("  (the initial state already violates it)");
  return lines.join("\n");
}
