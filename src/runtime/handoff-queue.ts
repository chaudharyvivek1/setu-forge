/** Setu Forge — the runtime handoff queue: enqueue a payload, pop the next for an agent, deliver
 *  and reject (WP-079, "Runtime: handoff queue and payload checks").
 *
 * Plan: `docs/setu-plan/11-long-tasks/session-handoff.md` — "A fresh session gets a handoff
 * payload, not a transcript: the goal, the ledger, the assumption log, the checkpoint, the last
 * gate result and the next step. The payload is typed and its size is capped (about 1,500
 * tokens), which is what makes a 200-step task affordable: the agent does not re-read the
 * history, it reads the state." and "The handoff is the same record the runtime writes at a
 * checkpoint, so there is one format and one test."
 * `docs/setu-plan/00-overview/agent-fleet.md` — "Every handoff names the target agent and the
 * payload type, so a misdirected handoff is a compile error rather than a wasted step."
 * Work package: WP-079.
 *
 * What this module is
 * -------------------
 * The record a handoff is (WP-124, `process/handoff/payload.ts`) and the fleet's check of it
 * (WP-137, `process/fleet/handoff-validation.ts`) are about one payload at a time, and the fleet
 * check reads the filesystem. This module is the queue a running session keeps in memory: the
 * handoffs that have been produced and not yet picked up, each addressed to one agent, held in a
 * bounded queue that serves the highest priority first and the oldest first among equals, and a
 * record of what was delivered and to whom.
 *
 * The model
 * ---------
 *   HandoffQueue       — the whole state, a value: `capacity`, `maxBytes`, the known `agents`,
 *                        the pending `items` (arrival order), the `delivered` record, and
 *                        `nextSeq`. Nothing is mutated; every operation returns a new queue.
 *   HandoffQueueItem   — one queued handoff: the `payload`, the target `agent`, the `priority`
 *                        and the `seq` the queue assigned it (0, 1, 2, … on push).
 *   HandoffDelivery    — one delivered handoff: the item's four fields and the 0-based `delivery`
 *                        number — the order in which the queue served it.
 *   HandoffQueueProblem— `{ code, path, message }`: the `HandoffProblem` shape WP-124 uses, with
 *                        a stable `code` beside it.
 *
 * The API
 * -------
 *   createHandoffQueue({ agents, capacity?, maxBytes? })  -> the empty queue; throws on a bad
 *                                                            capacity, cap or agent id
 *   pushHandoff(queue, { payload, agent, priority? })      -> { ok, queue, item?, problems }
 *   popHandoff(queue, agent)                               -> { ok, queue, delivery?, problems }
 *   nextHandoff(queue, agent)                              -> the item a pop would serve, or
 *                                                            `undefined` (peek, no change)
 *   checkHandoffTarget(registry, agent)                    -> problems; `[]` for a known agent id
 *   handoffAgentIds(registry)                              -> the known agent ids, de-duplicated
 *   pendingHandoffs(queue, agent?)                         -> the pending items, in pop order
 *   deliveredHandoffs(queue, agent?)                       -> the delivered record, in order
 *   handoffQueueSize(queue)                                -> how many handoffs are pending
 *   isHandoffQueueFull(queue)                              -> whether the queue is at its cap
 *
 * A registry is the known agent ids, passed in: either the ids themselves
 * (`["AGT-0103", "AGT-0104"]`) or anything shaped like the fleet registry
 * (`{ agents: [{ id, … }, …] }`, `process/fleet/registry.ts`). This module never loads one: the
 * caller decides which registry is authoritative, which is what keeps the runtime pure.
 *
 * Push checks, in this order
 * --------------------------
 *   1. the priority — an integer, default `HANDOFF_QUEUE_DEFAULT_PRIORITY` (0);
 *   2. the payload's shape — `validate` (WP-124), every problem kept, its path prefixed with
 *      `$.payload` so a problem reads `$.payload.keyFiles[0].path: must be a repository-relative
 *      path`;
 *   3. the payload's size — `handoffBytes` (WP-124) against the queue's `maxBytes`
 *      (`HANDOFF_MAX_BYTES`, 6,000 bytes, unless the queue was given another cap);
 *   4. the target — the `agent` is a known agent id of the registry;
 *   5. the queue — room for one more handoff (`queue-full` when the queue is at its cap).
 *
 * Every check runs and every problem is reported, in that order, so one push reports a bad
 * payload and an unknown agent together. The size is measured only for a payload that validates:
 * `handoffBytes` refuses an invalid payload and there is nothing to measure. A rejected push
 * returns the queue it was given, unchanged, and no item.
 *
 * Pop
 * ---
 * `popHandoff(queue, agent)` serves that agent's next handoff: the highest `priority` first,
 * and among handoffs of the same priority the one pushed first (the lowest `seq`) — FIFO within a
 * priority. Handoffs addressed to another agent are left where they are. An agent with nothing
 * queued gets `nothing-queued`; an agent id that is not in the registry gets `unknown-agent`
 * before the queue is looked at. A served handoff leaves the pending list and is appended to
 * `delivered` with its `delivery` number.
 *
 * Determinism and purity
 * ----------------------
 * There is no I/O, no clock, no randomness and no global state: the same queue and the same
 * request always give the same result, and two queues built by the same pushes are deep-equal.
 * Nothing the caller passes in is modified — the payload is carried by reference and never
 * written to — and a frozen payload, registry or queue is handled without a throw. The `seq` and
 * `delivery` counters are what make "first" mean something without a timestamp.
 *
 * What is not here
 * ----------------
 * The queue does not read a payload's `taskId` as a target: WP-137 checks that a `taskId` names
 * an agent or a work package, and a handoff that carries a work-package id is a valid payload.
 * The target is the queue item's own `agent` field. The queue also does not write the payload to
 * disk, shrink an over-cap payload (`shrinkHandoff`, WP-124) or wait for anything: a rejected
 * push hands the caller the problems and the caller decides what to do about them.
 */
import { HANDOFF_MAX_BYTES, type HandoffPayload, type HandoffProblem } from "../../process/handoff/schema.js";
import { handoffBytes, validate } from "../../process/handoff/payload.js";

/** The capacity a queue gets when the caller names none: eight pending handoffs. The plan gives
 *  no figure; a small queue is the point — a handoff waits for the agent that reads it, and a
 *  queue that grows without bound is a transcript again. */
export const HANDOFF_QUEUE_DEFAULT_CAPACITY = 8;

/** The priority a push gets when the caller names none: 0. Higher is served first. */
export const HANDOFF_QUEUE_DEFAULT_PRIORITY = 0;

/** The codes `HandoffQueueProblem` carries. A code is stable; `path` and `message` say where and
 *  what. */
export const HANDOFF_QUEUE_ISSUE = {
  /** The payload is not a handoff payload (WP-124 `validate`). One problem per schema problem. */
  invalidPayload: "handoff-queue/invalid-payload",
  /** The payload validates but renders to more bytes than the queue's cap allows. */
  oversizedPayload: "handoff-queue/oversized-payload",
  /** The target is not an agent id of the registry. */
  unknownAgent: "handoff-queue/unknown-agent",
  /** The queue is at its capacity; a pop has to make room first. */
  queueFull: "handoff-queue/queue-full",
  /** The agent has no handoff pending. */
  nothingQueued: "handoff-queue/nothing-queued",
  /** The priority is not an integer. */
  badPriority: "handoff-queue/bad-priority",
  /** The capacity is not a positive integer. */
  badCapacity: "handoff-queue/bad-capacity",
  /** The size cap is not a positive integer. */
  badMaxBytes: "handoff-queue/bad-max-bytes",
  /** A registry entry is not a non-empty string id. */
  badAgentId: "handoff-queue/bad-agent-id",
} as const;

/** One issue code of `HANDOFF_QUEUE_ISSUE`. */
export type HandoffQueueIssueCode = (typeof HANDOFF_QUEUE_ISSUE)[keyof typeof HANDOFF_QUEUE_ISSUE];

/** One thing wrong with a push, a pop or a queue: the WP-124 `HandoffProblem` shape (`path` and
 *  a lowercase `message` with no closing period, so the list reads as `path: message`) plus the
 *  stable `code` above. */
export interface HandoffQueueProblem extends HandoffProblem {
  readonly code: HandoffQueueIssueCode;
}

/** The known agent ids the queue accepts handoffs for: the ids themselves, or anything shaped
 *  like the fleet registry (`{ agents: [{ id, … }] }`, `process/fleet/registry.ts`). Passed in — the
 *  queue never loads a registry. */
export type HandoffAgentRegistry =
  | readonly string[]
  | { readonly agents: readonly { readonly id: string }[] };

/** One queued handoff. `seq` is the number the queue assigned it on push (0 for the first), and
 *  it is the tie-breaker between two handoffs of the same priority: the lower `seq` is served
 *  first. */
export interface HandoffQueueItem {
  readonly payload: HandoffPayload;
  readonly agent: string;
  readonly priority: number;
  readonly seq: number;
}

/** One delivered handoff: the item's fields and `delivery`, the 0-based order in which the queue
 *  served it (0 for the first pop). */
export interface HandoffDelivery extends HandoffQueueItem {
  readonly delivery: number;
}

/** The queue: a value, never mutated. `items` holds the pending handoffs in arrival order (by
 *  `seq`); `delivered` holds the served ones in delivery order; `nextSeq` is the `seq` the next
 *  push takes. */
export interface HandoffQueue {
  readonly capacity: number;
  readonly maxBytes: number;
  readonly agents: readonly string[];
  readonly items: readonly HandoffQueueItem[];
  readonly delivered: readonly HandoffDelivery[];
  readonly nextSeq: number;
}

/** What `createHandoffQueue` needs: the registry, and optionally a capacity and a size cap. */
export interface HandoffQueueOptions {
  readonly agents: HandoffAgentRegistry;
  readonly capacity?: number;
  readonly maxBytes?: number;
}

/** One push: the payload, the agent it is for, and optionally its priority (default 0, higher
 *  served first). */
export interface HandoffPushRequest {
  readonly payload: HandoffPayload;
  readonly agent: string;
  readonly priority?: number;
}

/** The answer to a push: `ok` when the handoff is queued, in which case `item` is the queued
 *  handoff (with its `seq`) and `queue` is the new queue; otherwise `problems` says why and
 *  `queue` is the queue that was given, unchanged. */
export interface HandoffPushResult {
  readonly ok: boolean;
  readonly queue: HandoffQueue;
  readonly item?: HandoffQueueItem;
  readonly problems: readonly HandoffQueueProblem[];
}

/** The answer to a pop: `ok` when a handoff was served, in which case `delivery` is it and
 *  `queue` is the new queue; otherwise `problems` says why and `queue` is the queue that was
 *  given, unchanged. */
export interface HandoffPopResult {
  readonly ok: boolean;
  readonly queue: HandoffQueue;
  readonly delivery?: HandoffDelivery;
  readonly problems: readonly HandoffQueueProblem[];
}

/** A queue that could not be built: the capacity, the size cap or a registry entry is not what
 *  `createHandoffQueue` needs. `problems` says which. */
export class HandoffQueueError extends Error {
  readonly problems: readonly HandoffQueueProblem[];

  constructor(message: string, problems: readonly HandoffQueueProblem[] = []) {
    super(message);
    this.name = "HandoffQueueError";
    this.problems = problems;
  }
}

/** A problem at a path of the push request: `$.payload.goal`, `$.agent`, `$` for the queue. */
function problem(
  code: HandoffQueueIssueCode,
  path: string,
  message: string,
): HandoffQueueProblem {
  return { code, path, message };
}

/** `path` of a payload problem, re-rooted at `$.payload` so that every path a queue reports
 *  locates the value in the push request: `$` becomes `$.payload`, `$.goal` becomes
 *  `$.payload.goal`. */
function payloadPath(path: string): string {
  return path === "$" ? "$.payload" : `$.payload${path.slice(1)}`;
}

/** Whether `value` is the registry as a list of ids rather than as a registry object. */
function isAgentIdList(registry: HandoffAgentRegistry): registry is readonly string[] {
  return Array.isArray(registry);
}

/** A non-empty string with at least one non-whitespace character. */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** The known agent ids of a registry, de-duplicated, in the order given: the ids themselves for
 *  a list, the `id` of every agent for a registry object. Ids that are not non-empty strings are
 *  dropped here; `createHandoffQueue` reports them as `bad-agent-id` before calling this. */
export function handoffAgentIds(registry: HandoffAgentRegistry): readonly string[] {
  const raw: readonly unknown[] = isAgentIdList(registry)
    ? registry
    : registry.agents.map((agent) => agent.id);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of raw) {
    if (!isNonEmptyString(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** The problems with a target agent id: `[]` when `agent` is a known agent id of the registry.
 *
 * Two problems are possible, both `unknown-agent`: the id is not a non-empty string
 * (`must be a non-empty agent id`), or it is a string the registry does not know
 * (`is not a known agent id (N in the registry)`). */
export function checkHandoffTarget(
  registry: HandoffAgentRegistry,
  agent: unknown,
): readonly HandoffQueueProblem[] {
  const known = handoffAgentIds(registry);
  return agentProblems(known, agent);
}

/** The problems with a target agent id against the ids the queue already holds. */
function agentProblems(known: readonly string[], agent: unknown): HandoffQueueProblem[] {
  if (!isNonEmptyString(agent)) {
    return [problem(HANDOFF_QUEUE_ISSUE.unknownAgent, "$.agent", "must be a non-empty agent id")];
  }
  if (!known.includes(agent)) {
    return [
      problem(
        HANDOFF_QUEUE_ISSUE.unknownAgent,
        "$.agent",
        `is not a known agent id (${known.length} in the registry)`,
      ),
    ];
  }
  return [];
}

/** Build the empty queue: the known agent ids, the capacity (default
 *  `HANDOFF_QUEUE_DEFAULT_CAPACITY`) and the size cap (default `HANDOFF_MAX_BYTES`, the WP-124
 *  cap of 6,000 bytes).
 *
 * Throws `HandoffQueueError` when the capacity or the size cap is not a positive integer, or when
 * a registry entry is not a non-empty string id — the three things a queue cannot be built with.
 * An empty registry is allowed: every target is then an unknown agent. */
export function createHandoffQueue(options: HandoffQueueOptions): HandoffQueue {
  const problems: HandoffQueueProblem[] = [];

  const capacity = options.capacity ?? HANDOFF_QUEUE_DEFAULT_CAPACITY;
  if (!Number.isInteger(capacity) || capacity < 1) {
    problems.push(
      problem(HANDOFF_QUEUE_ISSUE.badCapacity, "$.capacity", "must be a positive integer"),
    );
  }

  const maxBytes = options.maxBytes ?? HANDOFF_MAX_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    problems.push(
      problem(HANDOFF_QUEUE_ISSUE.badMaxBytes, "$.maxBytes", "must be a positive integer"),
    );
  }

  const raw: readonly unknown[] = isAgentIdList(options.agents)
    ? options.agents
    : options.agents.agents.map((agent) => agent.id);
  raw.forEach((id, index) => {
    if (!isNonEmptyString(id)) {
      problems.push(
        problem(HANDOFF_QUEUE_ISSUE.badAgentId, `$.agents[${index}]`, "must be a non-empty string"),
      );
    }
  });

  if (problems.length > 0) {
    const detail = problems.map((item) => `${item.path}: ${item.message}`).join("; ");
    throw new HandoffQueueError(`handoff queue is invalid: ${detail}`, problems);
  }

  return {
    capacity,
    maxBytes,
    agents: handoffAgentIds(options.agents),
    items: [],
    delivered: [],
    nextSeq: 0,
  };
}

/** Push a handoff onto the queue, or say why it is refused.
 *
 * The checks, in order: the priority is an integer; the payload validates (WP-124 `validate`),
 * every problem reported with its path under `$.payload`; the payload's rendered size is within
 * the queue's `maxBytes`; the target is a known agent id; the queue has room. Every check runs,
 * so one push reports everything wrong with it. A refused push returns the queue unchanged. */
export function pushHandoff(queue: HandoffQueue, request: HandoffPushRequest): HandoffPushResult {
  const problems: HandoffQueueProblem[] = [];

  const priority = request.priority ?? HANDOFF_QUEUE_DEFAULT_PRIORITY;
  if (!Number.isInteger(priority)) {
    problems.push(problem(HANDOFF_QUEUE_ISSUE.badPriority, "$.priority", "must be an integer"));
  }

  const payloadProblems = validate(request.payload);
  for (const item of payloadProblems) {
    problems.push(
      problem(HANDOFF_QUEUE_ISSUE.invalidPayload, payloadPath(item.path), item.message),
    );
  }

  if (payloadProblems.length === 0) {
    const bytes = handoffBytes(request.payload);
    if (bytes > queue.maxBytes) {
      const over = bytes - queue.maxBytes;
      problems.push(
        problem(
          HANDOFF_QUEUE_ISSUE.oversizedPayload,
          "$.payload",
          `is ${bytes} bytes, over the ${queue.maxBytes}-byte cap by ${over}`,
        ),
      );
    }
  }

  problems.push(...agentProblems(queue.agents, request.agent));

  if (problems.length === 0 && queue.items.length >= queue.capacity) {
    problems.push(
      problem(
        HANDOFF_QUEUE_ISSUE.queueFull,
        "$",
        `holds ${queue.capacity} of ${queue.capacity} handoffs; pop one before pushing`,
      ),
    );
  }

  if (problems.length > 0) return { ok: false, queue, problems };

  const item: HandoffQueueItem = {
    payload: request.payload,
    agent: request.agent,
    priority,
    seq: queue.nextSeq,
  };
  const next: HandoffQueue = {
    ...queue,
    items: [...queue.items, item],
    nextSeq: queue.nextSeq + 1,
  };
  return { ok: true, queue: next, item, problems: [] };
}

/** The index in `items` of the handoff a pop for `agent` would serve: the highest `priority`,
 *  and among equals the lowest `seq`. `items` is in `seq` order, so a strictly greater priority
 *  replaces the best and an equal one does not. `-1` when the agent has nothing queued. */
function nextIndexFor(items: readonly HandoffQueueItem[], agent: string): number {
  let best = -1;
  let bestPriority = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item === undefined || item.agent !== agent) continue;
    if (best === -1 || item.priority > bestPriority) {
      best = index;
      bestPriority = item.priority;
    }
  }
  return best;
}

/** The handoff a pop for `agent` would serve, without removing it, or `undefined` when the agent
 *  has nothing queued. Order: the highest `priority` first, then the lowest `seq`. */
export function nextHandoff(queue: HandoffQueue, agent: string): HandoffQueueItem | undefined {
  const index = nextIndexFor(queue.items, agent);
  return index < 0 ? undefined : queue.items[index];
}

/** Pop the next handoff for `agent`: the highest priority first, FIFO within a priority.
 *  Handoffs for other agents stay where they are.
 *
 * The served handoff leaves `items` and is appended to `delivered` with its `delivery` number.
 * An agent id the registry does not know is `unknown-agent`; an agent with nothing queued is
 * `nothing-queued`. Either way the queue is returned unchanged. */
export function popHandoff(queue: HandoffQueue, agent: string): HandoffPopResult {
  const problems = agentProblems(queue.agents, agent);
  if (problems.length > 0) return { ok: false, queue, problems };

  const index = nextIndexFor(queue.items, agent);
  const item = index < 0 ? undefined : queue.items[index];
  if (item === undefined) {
    return {
      ok: false,
      queue,
      problems: [
        problem(HANDOFF_QUEUE_ISSUE.nothingQueued, "$", `has no queued handoff for ${agent}`),
      ],
    };
  }

  const delivery: HandoffDelivery = {
    payload: item.payload,
    agent: item.agent,
    priority: item.priority,
    seq: item.seq,
    delivery: queue.delivered.length,
  };
  const next: HandoffQueue = {
    ...queue,
    items: queue.items.filter((_, at) => at !== index),
    delivered: [...queue.delivered, delivery],
  };
  return { ok: true, queue: next, delivery, problems: [] };
}

/** The pending handoffs, in the order they would be served (highest priority first, then the
 *  lowest `seq`); only those for `agent` when it is given. */
export function pendingHandoffs(queue: HandoffQueue, agent?: string): readonly HandoffQueueItem[] {
  const matching = queue.items.filter((item) => agent === undefined || item.agent === agent);
  return [...matching].sort((a, b) => b.priority - a.priority || a.seq - b.seq);
}

/** The delivered record, in delivery order; only those delivered to `agent` when it is given. */
export function deliveredHandoffs(queue: HandoffQueue, agent?: string): readonly HandoffDelivery[] {
  return queue.delivered.filter((item) => agent === undefined || item.agent === agent);
}

/** How many handoffs are pending. */
export function handoffQueueSize(queue: HandoffQueue): number {
  return queue.items.length;
}

/** Whether the queue is at its capacity: the next push is refused `queue-full`. */
export function isHandoffQueueFull(queue: HandoffQueue): boolean {
  return queue.items.length >= queue.capacity;
}
