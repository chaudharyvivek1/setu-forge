/** Setu Forge — the owner check (WP-136, "Fleet: owner check in CI (every document has an owner)").
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet is generated from the same data
 * as the documents: a document without an owner is a build failure, and an agent that owns two
 * documents is a registry error." `docs/setu-plan/06-verification/owner-coverage.md` (VER-053)
 * — "No document is missing an owner agent." and "Method: The owner check in CI."
 * `docs/setu-plan/06-verification/no-duplicate-owner.md` (VER-054) — "Each owner agent appears
 * exactly once in the registry." `docs/setu-plan/05-agents/owner-check-agent.md` (AGT-0105) —
 * "Checks that every document has exactly one owner agent."
 *
 * `docs/setu-plan` holds 2,210 Markdown files. `agents/registry.json` (WP-133, 1,017 agents)
 * owns 1,017 of them: every agent's `doc` is its own page in `docs/setu-plan/05-agents/`. The
 * rest of the set is owned by the `**Owner:**` field of its own front matter — the field
 * `tools/check_docs.py` already requires on every page that carries a `**Doc ID:**`. This module
 * is the check over the whole set, in TypeScript, run as a step of `tools/verify.sh`.
 *
 * A document's owner is, in this order:
 *
 *   1. a registry agent whose `doc` path is the document — registry ownership. This is the
 *      authoritative owner; the 1,017 pages of `05-agents` have one each;
 *   2. the owner the document declares in its own front matter — the `**Owner:**` field. It
 *      names an agent (`orchestrator-agent`, `grammar-editor`) or a group role
 *      (`infra owner`, `backend owner`); the check requires the field to be non-empty, not
 *      that it resolve to a registry id, because the group roles are not agents of the fleet.
 *
 * The 19 pages that carry no `**Doc ID:**` — the 17 folder `INDEX.md` pages, the master index
 * and `README.md` — are structural: they are the indexes of the set, not documents in it, and
 * `docs/setu-plan/INDEX.md` says so itself ("**Documents in this set:** 2210 | **Folders:** 17 |
 * **Content pages:** 2191"). A structural page is listed as `structural`, not as `unowned`,
 * unless it declares an owner, in which case it is owned.
 *
 * The report answers four questions:
 *
 *   - `unowned` — a document with no registry agent and no declared owner: the plan's "a
 *     document without an owner is a build failure";
 *   - `duplicate` — a document that two or more registry agents name as their `doc`: the plan's
 *     "an agent that owns two documents is a registry error", read from the document's side;
 *   - `missingDoc` — a registry agent whose `doc` path does not exist;
 *   - `checked` / `owned` — how many documents were read and how many have exactly one owner.
 *
 * `ok` is true when there is no unowned document, no duplicate owner and no missing document.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { fleetRepoRoot, loadRegistry, type FleetAgent, type FleetRegistry } from "./registry.js";

/** The folder the plan documents live in, relative to the repository root. */
export const PLAN_DOCS_DIR = "docs/setu-plan";

/** The front-matter label that names a document's owner: `**Owner:** ...`. */
export const PLAN_OWNER_FIELD = "Owner";

/** One document of the plan set, read from its front matter. */
export interface PlanDocument {
  /** The page path, repo-relative: `docs/setu-plan/<folder>/<name>.md`. */
  readonly path: string;
  /** The `**Doc ID:**` of the page, or `""` for a structural page (an index or the README). */
  readonly docId: string;
  /** The `**Owner:**` the page declares, trimmed, or `""` when it declares none. */
  readonly owner: string;
}

/** The answer to "does every document have exactly one owner". */
export interface OwnerCheckReport {
  readonly ok: boolean;
  /** How many Markdown files were read under `docs/setu-plan`. */
  readonly checked: number;
  /** How many of them have exactly one owner — from the registry or from their own front matter. */
  readonly owned: number;
  /** Documents with no registry agent and no declared owner. */
  readonly unowned: readonly string[];
  /** Documents that two or more registry agents name as their `doc`. */
  readonly duplicate: readonly string[];
  /** Registry agents whose `doc` path does not exist on disk. */
  readonly missingDoc: readonly string[];
  /** Index and README pages: no `**Doc ID:**`, no declared owner, not a document of the set. */
  readonly structural: readonly string[];
  /** How many of the `owned` documents are owned by a registry agent's `doc` path. */
  readonly registryOwned: number;
  /** How many of the `owned` documents are owned by their own `**Owner:**` field. */
  readonly declaredOwned: number;
  /** How many agents the registry holds. */
  readonly agents: number;
}

/** The value of `**Field:**` on the front-matter line of a page, trimmed, or `""`. The field is
 *  read to the end of its line; a value written as a Markdown link is kept as written. */
function frontMatterField(text: string, name: string): string {
  const pattern = new RegExp(`\\*\\*${name}:\\*\\*[ \\t]*([^\\n]*)$`, "m");
  const value = pattern.exec(text)?.[1] ?? "";
  return value.trim();
}

/** Read the front matter of one plan document: its `**Doc ID:**` and its `**Owner:**`. `path` is
 *  the page's repo-relative path and is copied into the record as given. */
export function parsePlanDocument(text: string, path: string): PlanDocument {
  const docId = /\*\*Doc ID:\*\*\s*([A-Z]+-\d+)/.exec(text)?.[1] ?? "";
  return { path, docId, owner: frontMatterField(text, PLAN_OWNER_FIELD) };
}

/** Read every Markdown file under `docsDir`, recursively, sorted by path. The paths are
 *  `<docsDir>/<relative path>`, with `/` separators — repo-relative when `docsDir` is
 *  `PLAN_DOCS_DIR`. A folder that does not exist has no documents. */
export function loadPlanDocuments(root: string, docsDir: string = PLAN_DOCS_DIR): readonly PlanDocument[] {
  const folder = join(root, docsDir);
  if (!existsSync(folder)) return [];

  const paths: string[] = [];
  const walk = (relative: string): void => {
    const entries = readdirSync(join(folder, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const next = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.isFile() && entry.name.endsWith(".md")) paths.push(next);
    }
  };
  walk("");

  return paths
    .sort()
    .map((relative) => parsePlanDocument(readFileSync(join(folder, relative), "utf8"), `${docsDir}/${relative}`));
}

/** The registry agents that name each `doc` path, in agent order. */
function agentsByDoc(agents: readonly FleetAgent[]): Map<string, FleetAgent[]> {
  const out = new Map<string, FleetAgent[]>();
  for (const agent of agents) {
    if (agent.doc === "") continue;
    const list = out.get(agent.doc);
    if (list === undefined) out.set(agent.doc, [agent]);
    else list.push(agent);
  }
  return out;
}

/** Check every plan document against the registry. `root` is the repository root the registry's
 *  `doc` paths are resolved against. The lists are sorted by path, except `missingDoc`, which
 *  is in agent order. */
export function checkDocumentOwners(
  registry: FleetRegistry,
  documents: readonly PlanDocument[],
  root: string = fleetRepoRoot(),
): OwnerCheckReport {
  const byDoc = agentsByDoc(registry.agents);

  const missingDoc: string[] = [];
  for (const agent of registry.agents) {
    if (agent.doc === "") missingDoc.push(`${agent.id}: no doc path`);
    else if (!existsSync(join(root, agent.doc))) missingDoc.push(agent.doc);
  }

  const unowned: string[] = [];
  const duplicate: string[] = [];
  const structural: string[] = [];
  let owned = 0;
  let registryOwned = 0;
  let declaredOwned = 0;

  for (const document of [...documents].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const owners = byDoc.get(document.path) ?? [];
    if (owners.length > 1) {
      duplicate.push(document.path);
    } else if (owners.length === 1) {
      owned += 1;
      registryOwned += 1;
    } else if (document.owner !== "") {
      owned += 1;
      declaredOwned += 1;
    } else if (document.docId === "") {
      structural.push(document.path);
    } else {
      unowned.push(document.path);
    }
  }

  return {
    ok: unowned.length === 0 && duplicate.length === 0 && missingDoc.length === 0,
    checked: documents.length,
    owned,
    unowned,
    duplicate,
    missingDoc,
    structural,
    registryOwned,
    declaredOwned,
    agents: registry.agents.length,
  };
}

/** Run the owner check against the repository at `root`: load the registry, read every plan
 *  document and check them. The registry is loaded without the document checks of
 *  `loadRegistry` — this check reports a missing or duplicated `doc` path itself, as
 *  `missingDoc` and `duplicate`, rather than throwing on the first one. A registry that is not a
 *  registry still throws `FleetRegistryError`. */
export function runOwnerCheck(root: string = fleetRepoRoot()): OwnerCheckReport {
  const registry = loadRegistry({ root, checkDocuments: false });
  return checkDocumentOwners(registry, loadPlanDocuments(root), root);
}

/** A one-line-per-finding text of an owner check report, for a test message or a log line.
 *  Empty when the report is ok. */
export function renderOwnerCheckReport(report: OwnerCheckReport): string {
  const lines: string[] = [];
  for (const doc of report.unowned) lines.push(`${doc}: no owner — no registry agent names it and it declares no ${PLAN_OWNER_FIELD}`);
  for (const doc of report.duplicate) lines.push(`${doc}: owned by more than one registry agent`);
  for (const doc of report.missingDoc) lines.push(`${doc}: named by the registry but not on disk`);
  return lines.join("\n");
}

/** The counts of an owner check report on one line, for the gate log. */
export function ownerCheckSummary(report: OwnerCheckReport): string {
  return (
    `owner check: ${report.checked} documents, ${report.owned} owned ` +
    `(${report.registryOwned} by a registry agent, ${report.declaredOwned} by the document's own ${PLAN_OWNER_FIELD}), ` +
    `${report.unowned.length} unowned, ${report.duplicate.length} duplicate, ` +
    `${report.missingDoc.length} missing, ${report.structural.length} structural, ` +
    `${report.agents} agents: ${report.ok ? "ok" : "FAILED"}`
  );
}
