/** Setu Forge — the document half of the fleet registry (WP-133, "Fleet: agent registry
 *  generated from the document data").
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet is generated from the same data
 * as the documents: a document without an owner is a build failure, and an agent that owns two
 * documents is a registry error." `docs/setu-plan/05-agents/INDEX.md` — "**Documents:** 1017".
 *
 * `agents/registry.json` is written by `tools/gen_registry.py` from the front matter of every
 * page in `docs/setu-plan/05-agents/`: the `**Doc ID:** AGT-nnnn | **Type:** ...` line, the
 * title, the `>` summary and the at-a-glance rows `Group`, `Level`, `Tools`, `Budget`, `Inputs`
 * and `Outputs`. This module reads that front matter back from the pages and compares it with
 * the registry — the drift report. The registry is the claim; the pages are the evidence.
 *
 * The report answers four questions:
 *
 *   - `drift` — the fields where a page and its registry entry disagree (one record per field,
 *     with both values);
 *   - `missing` — a registry entry whose `doc` page is not in the folder;
 *   - `unowned` — a page in the folder that no registry entry owns (the plan's "a document
 *     without an owner is a build failure");
 *   - `documents` — how many pages were read.
 *
 * `ok` is true when there is no drift, no missing page and no unowned page.
 *
 * The parser is the same reading `tools/gen_registry.py` does, field for field, so a page the
 * generator would read differently is a drift and not a second opinion.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { FleetRegistry } from "./registry.js";

/** The folder the pages live in, relative to the repository root. */
export const FLEET_DOCS_DIR = "docs/setu-plan/05-agents";

/** The index page of the folder: it lists the fleet and is not itself an agent. */
export const FLEET_INDEX_PAGE = "INDEX.md";

/** The fields a page and its registry entry are compared on, in the order of the at-a-glance
 *  table. `doc` is not compared — it is the path of the page being read. */
export const FLEET_COMPARED_FIELDS: readonly string[] = [
  "id",
  "name",
  "type",
  "group",
  "level",
  "tools",
  "budget",
  "inputs",
  "outputs",
  "mission",
];

/** One field a page and its registry entry disagree on. */
export interface FleetDrift {
  /** The registry's `doc` path — the page the entry names. */
  readonly doc: string;
  /** The id of the registry entry, or of the page when the registry has no entry for it. */
  readonly id: string;
  /** The field: one of `FLEET_COMPARED_FIELDS`. */
  readonly field: string;
  /** The value the registry carries. */
  readonly registry: string;
  /** The value the page carries. */
  readonly document: string;
}

/** The answer to "does the registry equal the documents". */
export interface FleetDriftReport {
  readonly ok: boolean;
  /** How many agent pages were read. */
  readonly documents: number;
  /** The fields where a page and its entry disagree. */
  readonly drift: readonly FleetDrift[];
  /** The registry entries whose `doc` page is not in the folder. */
  readonly missing: readonly string[];
  /** The pages in the folder that no registry entry owns. */
  readonly unowned: readonly string[];
}

/** One agent page, read from its front matter. `tools` is the `Tools` row split on commas, the
 *  way the generator splits it; every other field is the trimmed text of its row. */
export interface AgentDocument {
  /** The page path, as the registry names it: `docs/setu-plan/05-agents/<name>.md`. */
  readonly path: string;
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly group: string;
  readonly level: string;
  readonly tools: readonly string[];
  readonly budget: string;
  readonly inputs: string;
  readonly outputs: string;
  readonly mission: string;
}

/** The value of the at-a-glance row `name`, or `""`. */
function field(text: string, name: string): string {
  const pattern = new RegExp(`^\\|\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\|\\s*(.+?)\\s*\\|\\s*$`, "m");
  const match = pattern.exec(text);
  return match?.[1]?.trim() ?? "";
}

/** The first line that starts with `prefix`, without the prefix. */
function firstLine(text: string, prefix: string): string {
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(prefix)) return line.slice(prefix.length).trim();
  }
  return "";
}

/** Read the front matter of one agent page. `path` is the page's registry-relative path — the
 *  string the registry's `doc` field carries — and is copied into the record as given. */
export function parseAgentDocument(text: string, path: string): AgentDocument {
  const docIdAndType = /\*\*Doc ID:\*\*\s*([A-Z]+-\d+).*?\*\*Type:\*\*\s*([a-z-]+)/.exec(text);
  const toolsRow = field(text, "Tools");
  return {
    path,
    id: docIdAndType?.[1] ?? "",
    name: firstLine(text, "# "),
    type: docIdAndType?.[2] ?? "",
    group: field(text, "Group"),
    level: field(text, "Level"),
    tools: toolsRow
      .split(",")
      .map((tool) => tool.trim())
      .filter((tool) => tool !== ""),
    budget: field(text, "Budget"),
    inputs: field(text, "Inputs"),
    outputs: field(text, "Outputs"),
    mission: firstLine(text, "> "),
  };
}

/** Read every agent page in the folder, sorted by file name, INDEX.md aside. The page paths are
 *  `<docsDir>/<name>.md` — repo-relative when `docsDir` is `FLEET_DOCS_DIR`. A folder that
 *  does not exist has no pages. */
export function loadAgentDocuments(root: string, docsDir: string = FLEET_DOCS_DIR): readonly AgentDocument[] {
  const folder = join(root, docsDir);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".md") && name !== FLEET_INDEX_PAGE)
    .sort()
    .map((name) => parseAgentDocument(readFileSync(join(folder, name), "utf8"), `${docsDir}/${name}`));
}

/** The value a page carries for one compared field, as the string the registry would carry. */
function documentValue(document: AgentDocument, field: string): string {
  switch (field) {
    case "id":
      return document.id;
    case "name":
      return document.name;
    case "type":
      return document.type;
    case "group":
      return document.group;
    case "level":
      return document.level;
    case "tools":
      return document.tools.join(", ");
    case "budget":
      return document.budget;
    case "inputs":
      return document.inputs;
    case "outputs":
      return document.outputs;
    case "mission":
      return document.mission;
    default:
      return "";
  }
}

/** The value the registry carries for one compared field, as the string the page would carry. */
function registryValue(entry: FleetRegistry["agents"][number], field: string): string {
  switch (field) {
    case "id":
      return entry.id;
    case "name":
      return entry.name;
    case "type":
      return entry.type;
    case "group":
      return entry.group;
    case "level":
      return entry.level;
    case "tools":
      return entry.tools.join(", ");
    case "budget":
      return entry.budget;
    case "inputs":
      return entry.inputs;
    case "outputs":
      return entry.outputs;
    case "mission":
      return entry.mission;
    default:
      return "";
  }
}

/** Compare a registry with the pages read from the folder. Every entry is compared field by
 *  field with the page its `doc` names; a field that differs is one `FleetDrift`. An entry with
 *  no page is `missing`, a page with no entry is `unowned`. The report is ordered: drift by the
 *  registry's agent order and then `FLEET_COMPARED_FIELDS`, missing by agent order, unowned by
 *  page path. */
export function compareRegistryWithDocuments(
  registry: FleetRegistry,
  documents: readonly AgentDocument[],
): FleetDriftReport {
  const pages = new Map<string, AgentDocument>();
  for (const document of documents) pages.set(document.path, document);

  const drift: FleetDrift[] = [];
  const missing: string[] = [];
  const owned = new Set<string>();

  for (const entry of registry.agents) {
    const page = pages.get(entry.doc);
    if (page === undefined) {
      missing.push(entry.doc);
      continue;
    }
    owned.add(entry.doc);
    for (const field of FLEET_COMPARED_FIELDS) {
      const inRegistry = registryValue(entry, field);
      const inDocument = documentValue(page, field);
      if (inRegistry !== inDocument) {
        drift.push({
          doc: entry.doc,
          id: entry.id === "" ? page.id : entry.id,
          field,
          registry: inRegistry,
          document: inDocument,
        });
      }
    }
  }

  const unowned = documents
    .filter((document) => !owned.has(document.path))
    .map((document) => document.path)
    .sort();

  return {
    ok: drift.length === 0 && missing.length === 0 && unowned.length === 0,
    documents: documents.length,
    drift,
    missing,
    unowned,
  };
}

/** A one-line-per-finding text of a drift report, for a test message or a log line. Empty when
 *  the report is ok. */
export function renderFleetDriftReport(report: FleetDriftReport): string {
  const lines: string[] = [];
  for (const item of report.drift) {
    lines.push(`${item.id} ${item.doc}: ${item.field} is "${item.registry}" in the registry and "${item.document}" in the document`);
  }
  for (const doc of report.missing) lines.push(`${doc}: named by the registry but not in the folder`);
  for (const doc of report.unowned) lines.push(`${doc}: in the folder but not in the registry`);
  return lines.join("\n");
}
