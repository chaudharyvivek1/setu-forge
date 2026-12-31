/** Setu Forge — the fleet registry: load, validate and query (WP-133, "Fleet: agent registry
 *  generated from the document data").
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet is generated from the same data
 * as the documents: a document without an owner is a build failure, and an agent that owns two
 * documents is a registry error. That is what keeps a fleet of a thousand from becoming a list
 * nobody maintains." `docs/setu-plan/05-agents/INDEX.md` is the fleet (`**Documents:** 1017`) and
 * `docs/setu-plan/05-agents/fleet-registry-agent.md` (AGT-0103) is the agent that owns it:
 * "Owns the agent registry generated from the document data."
 *
 * `agents/registry.json` is written by `tools/gen_registry.py` from the front matter of the
 * pages in `docs/setu-plan/05-agents/`. This module is the reader on the other side of that
 * generator. It does three things:
 *
 *   1. **parse and validate** — `validateRegistry(value)` answers the list of issues in a parsed
 *      JSON value without throwing: every agent has an `id`, `name`, `doc`, `group` and `level`,
 *      ids are unique, `count` is the number of agents, `by_level` and `by_group` are the counts
 *      they claim to be, and every `level` is one of the three the plan names. `parseRegistry`
 *      turns the text into a `FleetRegistry` and throws `FleetRegistryError` when the list is not
 *      empty.
 *   2. **check it against the documents** — `loadRegistry()` reads the file from the repository
 *      root, then checks what only the filesystem can answer: every `doc` path exists, the
 *      registry's `count` is the number of agent documents in `docs/setu-plan/05-agents/`
 *      (INDEX.md aside), and the registry equals what the documents say — the drift report is
 *      `compareRegistryWithDocuments` in `process/fleet/documents.ts`. A registry that has drifted
 *      from its documents is a registry error, not a warning: the plan's rule is that the fleet
 *      *is* the document data.
 *   3. **query it** — `createFleet(registry)` answers `byId`, `byGroup`, `byLevel`, `byDoc` and
 *      `search(text)`. The index is built once, from the registry, and the queries read it.
 *
 * `agents/registry.json` is never written here. The generator owns the file; this module owns
 * the claim that the file is the documents.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  FLEET_DOCS_DIR,
  compareRegistryWithDocuments,
  loadAgentDocuments,
  type FleetDriftReport,
} from "./documents.js";

/** The registry file, relative to the repository root. */
export const FLEET_REGISTRY_PATH = "agents/registry.json";

/** The three levels of the fleet, as `docs/setu-plan/00-overview/agent-fleet.md` names them:
 *  "The fleet has three levels. One orchestrator plans and assigns. Group leads own a folder of
 *  the documentation set or a stage of the compiler. Unit owners own exactly one document, one
 *  pass, one diagnostic code or one backend". The group leads are `group lead`, the roles are
 *  `role` and the unit owners are `unit owner` — the strings the documents carry in their
 *  `Level` row. */
export const FLEET_LEVELS: readonly string[] = ["group lead", "role", "unit owner"];

/** The fields every agent in the registry must carry, non-empty. */
export const FLEET_REQUIRED_AGENT_FIELDS: readonly string[] = ["id", "name", "doc", "group", "level"];

/** Every field of an agent entry. The first five are required; the rest are optional in the
 *  shape and default to the empty string (or the empty list) when a registry leaves them out. */
export const FLEET_AGENT_FIELDS: readonly string[] = [
  "id",
  "name",
  "doc",
  "type",
  "group",
  "level",
  "tools",
  "budget",
  "inputs",
  "outputs",
  "mission",
];

/** The issue codes `validateRegistry` and `loadRegistry` report. A code is stable; the message
 *  beside it says which agent or which document. */
export const FLEET_ISSUE = {
  /** `agents/registry.json` is not there, or cannot be read. */
  missingRegistry: "fleet-registry/missing-registry",
  /** The text is not JSON. */
  invalidJson: "fleet-registry/invalid-json",
  /** The JSON is not an object with an `agents` array. */
  badShape: "fleet-registry/bad-shape",
  /** An agent is not an object, or a required field is missing or empty. */
  missingField: "fleet-registry/missing-field",
  /** A known field has the wrong type (a `tools` that is not a list of strings, a `count` that
   *  is not a number, a `by_group` that is not an object of counts). */
  badField: "fleet-registry/bad-field",
  /** Two agents carry the same id. The plan: "an agent that owns two documents is a registry
   *  error" and `docs/setu-plan/06-verification/no-duplicate-owner.md` — "Each owner agent
   *  appears exactly once in the registry." */
  duplicateId: "fleet-registry/duplicate-id",
  /** A level that is not one of the three the plan names. */
  unknownLevel: "fleet-registry/unknown-level",
  /** `count` is not the number of agents, or is not the number of agent documents. */
  countMismatch: "fleet-registry/count-mismatch",
  /** `by_level` or `by_group` is not the count of the agents it summarises. */
  aggregateMismatch: "fleet-registry/aggregate-mismatch",
  /** An agent's `doc` path does not exist. */
  missingDocument: "fleet-registry/missing-document",
  /** A document in `docs/setu-plan/05-agents/` has no agent in the registry — the plan: "a
   *  document without an owner is a build failure". */
  unlistedDocument: "fleet-registry/unlisted-document",
  /** A document and its registry entry disagree (see `process/fleet/documents.ts`). */
  documentDrift: "fleet-registry/document-drift",
} as const;

/** One issue code of `FLEET_ISSUE`. */
export type FleetIssueCode = (typeof FLEET_ISSUE)[keyof typeof FLEET_ISSUE];

/** One thing that is wrong with a registry. `agentId`, `doc` and `field` are present when the
 *  issue is about one agent, one document or one field; `detail` carries the two values of a
 *  drift (`registry` against `document`). */
export interface FleetIssue {
  readonly code: FleetIssueCode;
  readonly message: string;
  readonly agentId?: string;
  readonly doc?: string;
  readonly field?: string;
  readonly registry?: string;
  readonly document?: string;
}

/** One agent of the fleet, as `agents/registry.json` describes it. The field order is the order
 *  of the JSON and of the document's at-a-glance table. */
export interface FleetAgent {
  readonly id: string;
  readonly name: string;
  readonly doc: string;
  readonly type: string;
  readonly group: string;
  readonly level: string;
  readonly tools: readonly string[];
  readonly budget: string;
  readonly inputs: string;
  readonly outputs: string;
  readonly mission: string;
}

/** The whole registry: the header the generator writes, the two count tables and the agents. */
export interface FleetRegistry {
  readonly generatedBy: string;
  readonly source: string;
  readonly count: number;
  readonly byLevel: Readonly<Record<string, number>>;
  readonly byGroup: Readonly<Record<string, number>>;
  readonly agents: readonly FleetAgent[];
}

/** The registry is not one: the issues are the reason. */
export class FleetRegistryError extends Error {
  readonly issues: readonly FleetIssue[];

  constructor(issues: readonly FleetIssue[]) {
    super(issues.map((issue) => issue.message).join("; ") || "fleet registry: not a registry");
    this.name = "FleetRegistryError";
    this.issues = issues;
  }
}

/** The repository root this module was built into: `dist/process/fleet/registry.js` is three
 *  directories below the root. */
export function fleetRepoRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, name: string): string {
  const value = record[name];
  return typeof value === "string" ? value : "";
}

function issue(fields: Omit<FleetIssue, "code"> & { code: FleetIssueCode }): FleetIssue {
  return fields;
}

function countTable(agents: readonly FleetAgent[], key: "group" | "level"): Record<string, number> {
  const out: Record<string, number> = {};
  for (const agent of agents) {
    const value = agent[key];
    out[value] = (out[value] ?? 0) + 1;
  }
  const sorted: Record<string, number> = {};
  for (const name of Object.keys(out).sort()) {
    const n = out[name];
    if (n !== undefined) sorted[name] = n;
  }
  return sorted;
}

/** The agents of a registry counted by `group` — the `by_group` table the generator writes. */
export function countByGroup(agents: readonly FleetAgent[]): Record<string, number> {
  return countTable(agents, "group");
}

/** The agents of a registry counted by `level` — the `by_level` table the generator writes. */
export function countByLevel(agents: readonly FleetAgent[]): Record<string, number> {
  return countTable(agents, "level");
}

/** Read one agent entry. Issues go into `issues`; the answer is the agent as far as it could be
 *  read, so a caller that ignores the issues still gets a value of the right shape. */
function readAgent(value: unknown, index: number, issues: FleetIssue[]): FleetAgent {
  if (!isRecord(value)) {
    issues.push(
      issue({
        code: FLEET_ISSUE.missingField,
        message: `agents[${index}] is not an object`,
        field: "agents",
      }),
    );
    return {
      id: "",
      name: "",
      doc: "",
      type: "",
      group: "",
      level: "",
      tools: [],
      budget: "",
      inputs: "",
      outputs: "",
      mission: "",
    };
  }

  const id = stringField(value, "id");
  const where: Pick<FleetIssue, "agentId"> = id === "" ? {} : { agentId: id };

  for (const field of FLEET_REQUIRED_AGENT_FIELDS) {
    const raw = value[field];
    if (typeof raw !== "string" || raw.trim() === "") {
      issues.push(
        issue({
          code: FLEET_ISSUE.missingField,
          message:
            id === ""
              ? `agents[${index}] has no ${field}`
              : `agent ${id} has no ${field}`,
          field,
          ...where,
        }),
      );
    }
  }

  for (const field of ["type", "budget", "inputs", "outputs", "mission"]) {
    const raw = value[field];
    if (raw !== undefined && typeof raw !== "string") {
      issues.push(
        issue({
          code: FLEET_ISSUE.badField,
          message: id === "" ? `agents[${index}].${field} is not a string` : `agent ${id} has a ${field} that is not a string`,
          field,
          ...where,
        }),
      );
    }
  }

  const tools: string[] = [];
  const rawTools = value["tools"];
  if (rawTools !== undefined) {
    if (!Array.isArray(rawTools)) {
      issues.push(
        issue({
          code: FLEET_ISSUE.badField,
          message: id === "" ? `agents[${index}].tools is not a list` : `agent ${id} has a tools list that is not a list`,
          field: "tools",
          ...where,
        }),
      );
    } else {
      for (const tool of rawTools) {
        if (typeof tool !== "string") {
          issues.push(
            issue({
              code: FLEET_ISSUE.badField,
              message: id === "" ? `agents[${index}].tools has a name that is not a string` : `agent ${id} has a tool name that is not a string`,
              field: "tools",
              ...where,
            }),
          );
        } else if (tool !== "") {
          tools.push(tool);
        }
      }
    }
  }

  const level = stringField(value, "level");
  if (level !== "" && !FLEET_LEVELS.includes(level)) {
    issues.push(
      issue({
        code: FLEET_ISSUE.unknownLevel,
        message:
          id === ""
            ? `agents[${index}] has level "${level}", which is not one of ${FLEET_LEVELS.join(", ")}`
            : `agent ${id} has level "${level}", which is not one of ${FLEET_LEVELS.join(", ")}`,
        field: "level",
        ...where,
      }),
    );
  }

  return {
    id,
    name: stringField(value, "name"),
    doc: stringField(value, "doc"),
    type: stringField(value, "type"),
    group: stringField(value, "group"),
    level,
    tools,
    budget: stringField(value, "budget"),
    inputs: stringField(value, "inputs"),
    outputs: stringField(value, "outputs"),
    mission: stringField(value, "mission"),
  };
}

function readCounts(value: unknown, field: string, issues: FleetIssue[]): Record<string, number> {
  if (value === undefined) return {};
  if (!isRecord(value)) {
    issues.push(
      issue({ code: FLEET_ISSUE.badField, message: `${field} is not an object of counts`, field }),
    );
    return {};
  }
  const out: Record<string, number> = {};
  for (const [name, n] of Object.entries(value)) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) {
      issues.push(
        issue({
          code: FLEET_ISSUE.badField,
          message: `${field}.${name} is not a count`,
          field,
        }),
      );
      continue;
    }
    out[name] = n;
  }
  return out;
}

function sameCounts(actual: Readonly<Record<string, number>>, expected: Readonly<Record<string, number>>): boolean {
  const keys = Object.keys(expected);
  if (keys.length !== Object.keys(actual).length) return false;
  for (const key of keys) {
    if (actual[key] !== expected[key]) return false;
  }
  return true;
}

/** Every issue in a parsed `agents/registry.json` value. Never throws: the answer is the list of
 *  what is wrong, and an empty list is a valid registry. The checks are the ones the file alone
 *  can answer — the documents on disk are `loadRegistry`'s half. */
export function validateRegistry(value: unknown): FleetIssue[] {
  const issues: FleetIssue[] = [];

  if (!isRecord(value)) {
    issues.push(issue({ code: FLEET_ISSUE.badShape, message: "the registry is not an object" }));
    return issues;
  }

  const rawAgents = value["agents"];
  if (!Array.isArray(rawAgents)) {
    issues.push(
      issue({ code: FLEET_ISSUE.badShape, message: "the registry has no agents list", field: "agents" }),
    );
    return issues;
  }

  for (const field of ["generated_by", "source"]) {
    const raw = value[field];
    if (raw !== undefined && typeof raw !== "string") {
      issues.push(
        issue({ code: FLEET_ISSUE.badField, message: `${field} is not a string`, field }),
      );
    }
  }

  const agents: FleetAgent[] = rawAgents.map((raw, index) => readAgent(raw, index, issues));

  // Ids are unique, and a repeated id is named once per repeat.
  const seen = new Set<string>();
  for (const agent of agents) {
    if (agent.id === "") continue;
    if (seen.has(agent.id)) {
      issues.push(
        issue({
          code: FLEET_ISSUE.duplicateId,
          message: `agent ${agent.id} appears more than once in the registry`,
          agentId: agent.id,
          ...(agent.doc === "" ? {} : { doc: agent.doc }),
        }),
      );
    }
    seen.add(agent.id);
  }

  // `count` is the number of agents.
  const rawCount = value["count"];
  if (rawCount !== undefined && typeof rawCount !== "number") {
    issues.push(issue({ code: FLEET_ISSUE.badField, message: "count is not a number", field: "count" }));
  } else if (typeof rawCount === "number" && rawCount !== agents.length) {
    issues.push(
      issue({
        code: FLEET_ISSUE.countMismatch,
        message: `count is ${rawCount} but the registry lists ${agents.length} agents`,
        field: "count",
      }),
    );
  }

  // The two tables are the counts of the agents they summarise.
  const byLevel = readCounts(value["by_level"], "by_level", issues);
  if (value["by_level"] !== undefined && !sameCounts(byLevel, countByLevel(agents))) {
    issues.push(
      issue({
        code: FLEET_ISSUE.aggregateMismatch,
        message: "by_level is not the count of the agents by level",
        field: "by_level",
      }),
    );
  }
  const byGroup = readCounts(value["by_group"], "by_group", issues);
  if (value["by_group"] !== undefined && !sameCounts(byGroup, countByGroup(agents))) {
    issues.push(
      issue({
        code: FLEET_ISSUE.aggregateMismatch,
        message: "by_group is not the count of the agents by group",
        field: "by_group",
      }),
    );
  }

  return issues;
}

/** Turn the text of `agents/registry.json` into a `FleetRegistry`. Throws `FleetRegistryError`
 *  when the text is not JSON or the value is not a valid registry — the error carries every
 *  issue, not only the first. The checks are the ones the file alone can answer. */
export function parseRegistry(text: string): FleetRegistry {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new FleetRegistryError([
      issue({
        code: FLEET_ISSUE.invalidJson,
        message: `the registry is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      }),
    ]);
  }

  const issues = validateRegistry(value);
  if (issues.length > 0) throw new FleetRegistryError(issues);

  const record = value as Record<string, unknown>;
  const rawAgents = record["agents"] as unknown[];
  const agents: FleetAgent[] = [];
  for (let index = 0; index < rawAgents.length; index += 1) {
    const raw = rawAgents[index];
    agents.push(readAgent(raw, index, []));
  }

  return {
    generatedBy: stringField(record, "generated_by"),
    source: stringField(record, "source"),
    count: agents.length,
    byLevel: countByLevel(agents),
    byGroup: countByGroup(agents),
    agents,
  };
}

/** What `loadRegistry` checks besides the registry file itself. */
export interface LoadFleetOptions {
  /** The repository root to read from. Default: the root this module was built into. */
  readonly root?: string;
  /** Check the registry against the documents on disk — the `doc` paths exist, the `count` is
   *  the number of agent documents, and there is no drift. Default: true. */
  readonly checkDocuments?: boolean;
}

/** Load and validate the fleet registry from the repository root.
 *
 *  The checks, in order: the file exists and is JSON; `validateRegistry` passes; then, unless
 *  `checkDocuments` is false, every agent's `doc` path exists, the registry's `count` equals the
 *  number of agent documents in `docs/setu-plan/05-agents/` (INDEX.md aside), every document in
 *  that folder has an agent, and the registry equals what the documents say — the drift report
 *  from `compareRegistryWithDocuments`. Any issue throws `FleetRegistryError` with the whole
 *  list. */
export function loadRegistry(options: LoadFleetOptions = {}): FleetRegistry {
  const root = options.root ?? fleetRepoRoot();
  const registryPath = join(root, FLEET_REGISTRY_PATH);

  if (!existsSync(registryPath)) {
    throw new FleetRegistryError([
      issue({
        code: FLEET_ISSUE.missingRegistry,
        message: `${FLEET_REGISTRY_PATH} does not exist under the repository root`,
        doc: FLEET_REGISTRY_PATH,
      }),
    ]);
  }

  let text: string;
  try {
    text = readFileSync(registryPath, "utf8");
  } catch (error) {
    throw new FleetRegistryError([
      issue({
        code: FLEET_ISSUE.missingRegistry,
        message: `${FLEET_REGISTRY_PATH} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
        doc: FLEET_REGISTRY_PATH,
      }),
    ]);
  }

  const registry = parseRegistry(text);
  if (options.checkDocuments === false) return registry;

  const issues: FleetIssue[] = [];

  // Every doc path exists.
  for (const agent of registry.agents) {
    if (agent.doc === "") continue;
    if (!existsSync(join(root, agent.doc))) {
      issues.push(
        issue({
          code: FLEET_ISSUE.missingDocument,
          message: `agent ${agent.id} names ${agent.doc}, which does not exist`,
          agentId: agent.id,
          doc: agent.doc,
        }),
      );
    }
  }

  // The count is the number of agent documents in the folder.
  const docsDir = join(root, FLEET_DOCS_DIR);
  const documentCount = existsSync(docsDir)
    ? readdirSync(docsDir).filter((name) => name.endsWith(".md") && name !== "INDEX.md").length
    : 0;
  if (registry.count !== documentCount) {
    issues.push(
      issue({
        code: FLEET_ISSUE.countMismatch,
        message: `the registry has ${registry.count} agents but ${FLEET_DOCS_DIR} has ${documentCount} documents`,
        field: "count",
        doc: FLEET_DOCS_DIR,
      }),
    );
  }

  // The registry equals what the documents say.
  const report: FleetDriftReport = compareRegistryWithDocuments(registry, loadAgentDocuments(root));
  for (const drift of report.drift) {
    issues.push(
      issue({
        code: FLEET_ISSUE.documentDrift,
        message: `agent ${drift.id} has ${drift.field} "${drift.registry}" in the registry and "${drift.document}" in ${drift.doc}`,
        agentId: drift.id,
        doc: drift.doc,
        field: drift.field,
        registry: drift.registry,
        document: drift.document,
      }),
    );
  }
  for (const doc of report.unowned) {
    issues.push(
      issue({
        code: FLEET_ISSUE.unlistedDocument,
        message: `${doc} has no agent in the registry`,
        doc,
      }),
    );
  }

  if (issues.length > 0) throw new FleetRegistryError(issues);
  return registry;
}

/** The fleet: the registry with an index over it. Built once by `createFleet`, read by every
 *  query. The queries answer agents in registry order, and `byId` / `byDoc` answer `undefined`
 *  for an id or a doc the registry does not have. */
export interface Fleet {
  readonly registry: FleetRegistry;
  /** The agent with this id, or `undefined`. */
  byId(id: string): FleetAgent | undefined;
  /** The agents of this group, in registry order; `[]` for a group no agent has. */
  byGroup(group: string): readonly FleetAgent[];
  /** The agents of this level, in registry order; `[]` for a level no agent has. */
  byLevel(level: string): readonly FleetAgent[];
  /** The agent that owns this document path, or `undefined`. The plan's rule is that a document
   *  has one owner, so the answer is one agent and not a list. */
  byDoc(doc: string): FleetAgent | undefined;
  /** The agents that match every whitespace-separated term of `text`, case-insensitively, over
   *  the agent's id, name, doc, type, group, level, tools, budget, inputs, outputs and mission.
   *  An empty query matches nothing. */
  search(text: string): readonly FleetAgent[];
  /** Every group in the registry, sorted. */
  groups(): readonly string[];
  /** Every level in the registry, sorted. */
  levels(): readonly string[];
}

/** The text `search` reads for one agent. */
function searchText(agent: FleetAgent): string {
  return [
    agent.id,
    agent.name,
    agent.doc,
    agent.type,
    agent.group,
    agent.level,
    agent.tools.join(" "),
    agent.budget,
    agent.inputs,
    agent.outputs,
    agent.mission,
  ]
    .join("\n")
    .toLowerCase();
}

/** Index a registry and answer queries over it. */
export function createFleet(registry: FleetRegistry): Fleet {
  const byId = new Map<string, FleetAgent>();
  const byDoc = new Map<string, FleetAgent>();
  const byGroup = new Map<string, FleetAgent[]>();
  const byLevel = new Map<string, FleetAgent[]>();

  for (const agent of registry.agents) {
    if (!byId.has(agent.id)) byId.set(agent.id, agent);
    if (agent.doc !== "" && !byDoc.has(agent.doc)) byDoc.set(agent.doc, agent);

    const group = byGroup.get(agent.group);
    if (group === undefined) byGroup.set(agent.group, [agent]);
    else group.push(agent);

    const level = byLevel.get(agent.level);
    if (level === undefined) byLevel.set(agent.level, [agent]);
    else level.push(agent);
  }

  // One search text per agent, in registry order: `search` reads the same index it built.
  const haystacks = registry.agents.map(searchText);

  return {
    registry,
    byId: (id) => byId.get(id),
    byGroup: (group) => [...(byGroup.get(group) ?? [])],
    byLevel: (level) => [...(byLevel.get(level) ?? [])],
    byDoc: (doc) => byDoc.get(doc),
    search: (text) => {
      const terms = text.toLowerCase().split(/\s+/).filter((term) => term !== "");
      if (terms.length === 0) return [];
      return registry.agents.filter((_agent, index) => {
        const haystack = haystacks[index] ?? "";
        return terms.every((term) => haystack.includes(term));
      });
    },
    groups: () => [...byGroup.keys()].sort(),
    levels: () => [...byLevel.keys()].sort(),
  };
}
