/** Setu Forge — the fleet's handoff validation: a handoff payload checked against the payload
 *  schema and the fleet registry (WP-137, "Fleet: handoff validation against the payload schema").
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "It does not plan and it does not change
 * scope; a scope change is a handoff to the orchestrator. Every handoff names the target agent
 * and the payload type, so a misdirected handoff is a compile error rather than a wasted step."
 * `docs/setu-plan/11-long-tasks/session-handoff.md` — "A fresh session gets a handoff payload, not
 * a transcript … The payload is typed and its size is capped (about 1,500 tokens) … The handoff is
 * the same record the runtime writes at a checkpoint, so there is one format and one test."
 * Work package: WP-137.
 *
 * What this module adds
 * ---------------------
 * WP-124 (`process/handoff/payload.ts`) answers whether a value is a handoff payload: the shape of the
 * fields, and the size cap. It knows nothing about the fleet: `taskId` is any non-empty string,
 * `keyFiles` are any repository-relative paths, and a ledger summary only has to add up. This
 * module is the second gate, the one that reads the fleet:
 *
 *   1. the schema and the cap — `parseHandoff` (WP-124) validates the text and refuses one over
 *      `HANDOFF_MAX_BYTES` (6,000 bytes, the plan's 1,500 tokens at four bytes per token);
 *   2. the target — the payload's `taskId` names a known agent of the registry (`AGT-0103`, the
 *      fleet's own id form) or a known work package of `ops/workpackages.json` (`WP-137`). A
 *      handoff addressed to neither is a misdirected handoff, which the plan says is a compile
 *      error rather than a wasted step;
 *   3. the key files — every `keyFiles[].path` exists under the repository root, and is a file.
 *      The next session reads these first, so a path that is not there is a wasted step too;
 *   4. the ledger summary — `planned + applied + verified + failed == total`. The schema already
 *      reports this for a text it parses; the check is repeated here so that the fleet layer is
 *      complete on its own, and the two reports are de-duplicated rather than printed twice.
 *
 * The API
 * -------
 *   validateFleetHandoff(text, { registry?, root? })       -> { ok, problems, payload? }
 *   validateFleetHandoffValue(value, { registry?, root? }) -> { ok, problems, payload? }
 *   FLEET_WORKPACKAGES_PATH                                 -> "ops/workpackages.json"
 *
 * `validateFleetHandoff` takes the JSON text a fresh session reads, exactly as `parseHandoff`
 * does, so the size cap is measured on the bytes of that text. `validateFleetHandoffValue` takes
 * the value already parsed (the object a caller built before rendering) and measures the cap on
 * the bytes `renderHandoff` would write for it — the same number `handoffBytes` reports.
 *
 * Both return `{ ok, problems }` where `ok` is `problems.length === 0`, and each problem is a
 * `HandoffProblem` — `{ path, message }`, the path locating the value in the document (`$` for the
 * payload, `$.taskId`, `$.keyFiles[1].path`, `$.ledgerSummary.total`), the message a lowercase
 * phrase with no closing period, so the list reads as `path: message`. `payload` is present only
 * when the text was a valid, in-cap handoff payload: the fleet problems are about where the
 * handoff is addressed and what it points at, not about the payload's shape, so a caller that
 * wants to report the target problems still gets the payload to look at.
 *
 * Purity
 * ------
 * There is no global state and nothing is written: the same text, registry and root always give
 * the same problems, in the same order (schema problems in the order `validate` reports them,
 * then the target, the key files and the ledger summary, each in document order). The only reads
 * are the two files the options name — `agents/registry.json` (when no `registry` is given, via
 * `loadRegistry`) and `ops/workpackages.json` — and one `stat` per key file. A registry that
 * cannot be loaded, and a work-package index that is missing or malformed, are reported as
 * problems rather than thrown: the caller of a handoff check wants the list, not an exception.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  HANDOFF_MAX_BYTES,
  type HandoffPayload,
  type HandoffProblem,
} from "../handoff/schema.js";
import { parseHandoff, validate } from "../handoff/payload.js";
import {
  FleetRegistryError,
  createFleet,
  fleetRepoRoot,
  loadRegistry,
  type Fleet,
  type FleetRegistry,
} from "./registry.js";

/** The work-package index, repository-relative: the `WP-nnn` ids a handoff's `taskId` may name
 *  besides an agent id. `tools/gen_registry.py` writes it from `docs/setu-plan`. */
export const FLEET_WORKPACKAGES_PATH = "ops/workpackages.json";

/** What `validateFleetHandoff` reads besides the payload: the registry to check the target
 *  against, and the repository root the key files are resolved under.
 *
 * `registry` — the loaded registry; when it is absent the registry is loaded from `root` with
 * `loadRegistry`, which also checks the registry against the documents. `root` — the repository
 * root the key files and `ops/workpackages.json` are read from; default `fleetRepoRoot()`. */
export interface FleetHandoffOptions {
  readonly registry?: FleetRegistry;
  readonly root?: string;
}

/** The answer to a handoff validation: whether the payload is a handoff the fleet accepts, and
 *  every problem found, `[]` when there is none. */
export interface FleetHandoffValidation {
  readonly ok: boolean;
  readonly problems: readonly HandoffProblem[];
}

/** The answer to `validateFleetHandoff` / `validateFleetHandoffValue`: the validation, and the
 *  parsed payload when the text was a valid, in-cap handoff payload. `payload` is absent (not
 *  `undefined`) when the schema or the cap refused it. */
export interface FleetHandoffResult extends FleetHandoffValidation {
  readonly payload?: HandoffPayload;
}

/** A problem at a path of the payload, `$.keyFiles[1].path` and the like. */
function problem(path: string, message: string): HandoffProblem {
  return { path, message };
}

/** Drop problems that say the same thing about the same path — the schema and the fleet layer
 *  both report an inconsistent ledger summary, and the caller should see it once. */
function dedupe(problems: readonly HandoffProblem[]): HandoffProblem[] {
  const seen = new Set<string>();
  const out: HandoffProblem[] = [];
  for (const item of problems) {
    const key = `${item.path}\u0000${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** The fleet a validation reads: the registry given, or the one loaded from `root`. */
interface FleetContext {
  readonly fleet: Fleet;
  readonly root: string;
  /** The problem that stopped the registry loading, `undefined` when it loaded. */
  readonly failure?: HandoffProblem;
}

function fleetContext(options: FleetHandoffOptions): FleetContext {
  const root = options.root ?? fleetRepoRoot();
  if (options.registry !== undefined) {
    return { fleet: createFleet(options.registry), root };
  }
  try {
    return { fleet: createFleet(loadRegistry({ root })), root };
  } catch (error) {
    const message =
      error instanceof FleetRegistryError
        ? `the fleet registry could not be loaded: ${error.message}`
        : `the fleet registry could not be loaded: ${error instanceof Error ? error.message : String(error)}`;
    return { fleet: createFleet({ generatedBy: "", source: "", count: 0, byLevel: {}, byGroup: {}, agents: [] }), root, failure: problem("$", message) };
  }
}

/** The `WP-nnn` ids in `<root>/ops/workpackages.json`.
 *
 *  A missing file is an empty set — a repository without the index simply has no work packages
 *  for a handoff to name, and the registry is still the fleet's own list of targets. A file that
 *  is there but not JSON, or not the index shape, is reported as a problem at the index path. */
function readWorkPackageIds(root: string, problems: HandoffProblem[]): ReadonlySet<string> {
  const path = join(root, FLEET_WORKPACKAGES_PATH);
  if (!existsSync(path)) return new Set();
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    problems.push(
      problem(
        FLEET_WORKPACKAGES_PATH,
        `cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return new Set();
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    problems.push(
      problem(
        FLEET_WORKPACKAGES_PATH,
        `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return new Set();
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    problems.push(problem(FLEET_WORKPACKAGES_PATH, "must be a work package index object"));
    return new Set();
  }
  const entries = (value as Record<string, unknown>)["workpackages"];
  if (!Array.isArray(entries)) {
    problems.push(problem(FLEET_WORKPACKAGES_PATH, "must have a workpackages array"));
    return new Set();
  }
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const id = (entry as Record<string, unknown>)["id"];
    if (typeof id === "string" && id !== "") ids.add(id);
  }
  return ids;
}

/** The fleet checks on a payload that passed the schema: the target, the key files and the
 *  ledger summary. Each problem's path locates the value in the payload. */
function fleetProblems(
  payload: HandoffPayload,
  context: FleetContext,
  problems: HandoffProblem[],
): void {
  // 1. The target: the taskId names a known agent or a known work package.
  const indexProblems: HandoffProblem[] = [];
  const workPackages = readWorkPackageIds(context.root, indexProblems);
  problems.push(...indexProblems);
  if (context.failure !== undefined) {
    problems.push(context.failure);
  } else if (context.fleet.byId(payload.taskId) === undefined && !workPackages.has(payload.taskId)) {
    problems.push(
      problem(
        "$.taskId",
        `must name a known agent id or a known work package, not "${payload.taskId}"`,
      ),
    );
  }

  // 2. The key files: every path exists under the repository root, and is a file.
  payload.keyFiles.forEach((file, index) => {
    const at = `$.keyFiles[${index}].path`;
    const absolute = join(context.root, file.path);
    if (!existsSync(absolute)) {
      problems.push(problem(at, `does not exist under the repository root: ${file.path}`));
      return;
    }
    let isFile = false;
    try {
      isFile = statSync(absolute).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      problems.push(problem(at, `is not a file: ${file.path}`));
    }
  });

  // 3. The ledger summary: the status counts add up to the total.
  const summary = payload.ledgerSummary;
  const sum = summary.planned + summary.applied + summary.verified + summary.failed;
  if (sum !== summary.total) {
    problems.push(
      problem(
        "$.ledgerSummary.total",
        `must be the sum of the status counts (${sum}), not ${summary.total}`,
      ),
    );
  }
}

/** The size problem for a payload value: the bytes `renderHandoff` would write, against the cap.
 *  `undefined` when the payload fits. */
function sizeProblem(payload: HandoffPayload): HandoffProblem | undefined {
  const bytes = Buffer.byteLength(`${JSON.stringify(rendered(payload), null, 2)}\n`, "utf8");
  if (bytes <= HANDOFF_MAX_BYTES) return undefined;
  const over = bytes - HANDOFF_MAX_BYTES;
  return problem("$", `is ${bytes} bytes, over the ${HANDOFF_MAX_BYTES}-byte cap by ${over}`);
}

/** The plain object `renderHandoff` serialises: the declared fields, the optional ones only when
 *  they are there, in the order `schema.ts` declares them. Kept local so the size this module
 *  measures is the size `renderHandoff` writes, without calling it (it throws on an over-cap
 *  payload, and here the size is the thing being reported). */
function rendered(payload: HandoffPayload): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    schemaVersion: payload.schemaVersion,
    taskId: payload.taskId,
    goal: payload.goal,
    done: [...payload.done],
    next: [...payload.next],
    openQuestions: [...payload.openQuestions],
    keyFiles: payload.keyFiles.map((file) =>
      file.why === undefined ? { path: file.path } : { path: file.path, why: file.why },
    ),
    ledgerSummary: ledgerSummaryWire(payload),
    checkpoint: checkpointWire(payload),
  };
  if (payload.assumptions !== undefined) wire["assumptions"] = [...payload.assumptions];
  if (payload.lastGate !== undefined) {
    const gate = payload.lastGate;
    wire["lastGate"] =
      gate.step === undefined
        ? { name: gate.name, ok: gate.ok }
        : { name: gate.name, ok: gate.ok, step: gate.step };
  }
  return wire;
}

function ledgerSummaryWire(payload: HandoffPayload): Record<string, unknown> {
  const summary = payload.ledgerSummary;
  const wire: Record<string, unknown> = {
    total: summary.total,
    planned: summary.planned,
    applied: summary.applied,
    verified: summary.verified,
    failed: summary.failed,
  };
  if (summary.lines !== undefined) wire["lines"] = [...summary.lines];
  return wire;
}

function checkpointWire(payload: HandoffPayload): Record<string, unknown> {
  const ref = payload.checkpoint;
  const wire: Record<string, unknown> = { taskId: ref.taskId, step: ref.step };
  if (ref.path !== undefined) wire["path"] = ref.path;
  return wire;
}

/** Validate a handoff payload against the payload schema, the size cap and the fleet.
 *
 *  `text` is the JSON text a fresh session would read, so the cap is measured on its bytes
 *  (`parseHandoff`, WP-124). The problems are, in order: the schema and the cap (from WP-124), the
 *  target the `taskId` names (a known agent id or a known work package), the `keyFiles` paths
 *  (each must exist under the root and be a file), and the ledger summary (the counts must add up
 *  to the total). `payload` is returned when the text was a valid, in-cap handoff payload, even
 *  when the fleet checks found problems — the shape is fine and the caller may want to look at
 *  what the handoff points at. */
export function validateFleetHandoff(
  text: string,
  options: FleetHandoffOptions = {},
): FleetHandoffResult {
  let payload: HandoffPayload;
  try {
    payload = parseHandoff(text);
  } catch (error) {
    const problems = problemsOf(error);
    return { ok: problems.length === 0, problems };
  }

  const context = fleetContext(options);
  const problems: HandoffProblem[] = [];
  fleetProblems(payload, context, problems);
  const list = dedupe(problems);
  return { ok: list.length === 0, problems: list, payload };
}

/** Validate an already-parsed handoff payload value against the payload schema, the size cap and
 *  the fleet. The cap is measured on the bytes `renderHandoff` would write for the value, which
 *  is the number `handoffBytes` reports.
 *
 *  The fleet checks run only on a value that passed the schema: they read fields the schema
 *  guarantees (`taskId` a string, `keyFiles` a list of paths), and a report about a payload that
 *  is not a payload is noise. */
export function validateFleetHandoffValue(
  value: unknown,
  options: FleetHandoffOptions = {},
): FleetHandoffResult {
  const schemaProblems = validate(value);
  if (schemaProblems.length > 0) {
    return { ok: false, problems: schemaProblems };
  }
  const payload = value as HandoffPayload;

  const problems: HandoffProblem[] = [];
  const size = sizeProblem(payload);
  if (size !== undefined) problems.push(size);

  const context = fleetContext(options);
  fleetProblems(payload, context, problems);

  const list = dedupe(problems);
  return { ok: list.length === 0, problems: list, payload };
}

/** The problems a refused `parseHandoff` carries. A `HandoffError` always carries at least one
 *  problem (the JSON syntax error, the schema problems, or the cap); anything else becomes one
 *  problem at `$`. */
function problemsOf(error: unknown): HandoffProblem[] {
  if (error instanceof Error && "problems" in error) {
    const problems = (error as { problems: unknown }).problems;
    if (Array.isArray(problems) && problems.length > 0) {
      return problems as HandoffProblem[];
    }
  }
  return [problem("$", error instanceof Error ? error.message : String(error))];
}

/** The problem list as text, one `path: message` per line, `""` when there is none. */
export function renderFleetHandoffProblems(problems: readonly HandoffProblem[]): string {
  return problems.map((item) => `${item.path}: ${item.message}`).join("\n");
}
