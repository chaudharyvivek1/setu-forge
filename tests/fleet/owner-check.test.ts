/** WP-136 acceptance test — the owner check in CI: every document has an owner.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-136.md` — "Fleet: owner check in CI (every
 * document has an owner)". `docs/setu-plan/00-overview/agent-fleet.md` — "a document without an
 * owner is a build failure, and an agent that owns two documents is a registry error".
 * `docs/setu-plan/06-verification/owner-coverage.md` (VER-053) — "No document is missing an
 * owner agent." and "Method: The owner check in CI."
 * `docs/setu-plan/05-agents/owner-check-agent.md` (AGT-0105) — "Checks that every document has
 * exactly one owner agent."
 *
 * Sections:
 *   1. "fleet: owner check in CI — every document has an owner" — the acceptance test on the
 *      repository itself: all 2,250 Markdown files under `docs/setu-plan` are read, the 2,231
 *      content pages have exactly one owner each (the 1,017 pages of `05-agents` by the registry
 *      agent whose `doc` is that page, the other 1,174 by the `**Owner:**` field of their own
 *      front matter), the 19 index and README pages are structural, no document is unowned, no
 *      document has two owners and no registry `doc` path is missing;
 *   2. the fixtures: `owners` (a registry of two agents over four pages — two owned by `doc`,
 *      one by its own `**Owner:**` field and one index page, the check is ok) and `gaps` (one
 *      page no owner names, one page two agents name, one agent whose `doc` page is not on disk
 *      — the check fails and names all three);
 *   3. the front matter reader: `**Doc ID:**` and `**Owner:**` read off a page, and a page that
 *      declares neither.
 *
 * The fixtures live in tests/fixtures/fleet/owners and tests/fixtures/fleet/gaps.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  PLAN_DOCS_DIR,
  checkDocumentOwners,
  loadPlanDocuments,
  ownerCheckSummary,
  parsePlanDocument,
  renderOwnerCheckReport,
  runOwnerCheck,
} from "../../process/fleet/owner-check.js";
import { FLEET_REGISTRY_PATH, loadRegistry } from "../../process/fleet/registry.js";

/** The compiled test runs from dist/tests/fleet, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "fleet");

test("fleet: owner check in CI — every document has an owner", () => {
  const registry = loadRegistry();
  assert.equal(registry.agents.length, 1017);

  // Every Markdown file under docs/setu-plan is read: 2,250 of them.
  const documents = loadPlanDocuments(REPO_ROOT);
  assert.equal(documents.length, 2250);
  assert.equal(documents[0]?.path.startsWith(`${PLAN_DOCS_DIR}/`), true);
  assert.equal(new Set(documents.map((document) => document.path)).size, 2250);

  const report = runOwnerCheck(REPO_ROOT);

  // The plan's rule: no document is missing an owner, no document has two owners, and no
  // registry agent names a page that is not on disk.
  assert.deepEqual(report.unowned, [], renderOwnerCheckReport(report));
  assert.deepEqual(report.duplicate, [], renderOwnerCheckReport(report));
  assert.deepEqual(report.missingDoc, [], renderOwnerCheckReport(report));
  assert.equal(report.ok, true);
  assert.equal(renderOwnerCheckReport(report), "");

  // The counts: 2,250 documents, 2,231 owned, 19 structural (the folder indexes, the master
  // index and the README — the pages that carry no **Doc ID:**).
  assert.equal(report.checked, 2250);
  assert.equal(report.owned, 2231);
  assert.equal(report.structural.length, 19);
  assert.equal(report.checked, report.owned + report.structural.length);
  assert.equal(report.agents, 1017);

  // Of the 2,231 owned documents, 1,017 are owned by the registry agent whose `doc` is that
  // page — the whole of docs/setu-plan/05-agents — and 1,214 by the **Owner:** field of their
  // own front matter.
  assert.equal(report.registryOwned, 1017);
  assert.equal(report.declaredOwned, 1214);
  assert.equal(report.registryOwned + report.declaredOwned, report.owned);

  // The registry's 1,017 `doc` paths are exactly the 1,017 agent pages, one page per agent.
  const ownedByRegistry = new Set(registry.agents.map((agent) => agent.doc));
  assert.equal(ownedByRegistry.size, 1017);
  for (const path of ownedByRegistry) {
    assert.equal(path.startsWith(`${PLAN_DOCS_DIR}/05-agents/`), true, `${path} is not an agent page`);
  }

  // Every structural page is an index or the README: no **Doc ID:** and no declared owner.
  for (const path of report.structural) {
    const page = documents.find((document) => document.path === path);
    assert.ok(page !== undefined, `${path} is not one of the documents read`);
    assert.equal(page.docId, "", `${path} is structural but carries a Doc ID`);
    assert.equal(page.owner, "", `${path} is structural but declares an owner`);
    assert.equal(/^(INDEX|README)\.md$/.test(path.slice(path.lastIndexOf("/") + 1)), true, `${path} is neither an index nor the README`);
  }

  // The master index claims the same counts: 2,250 documents in the set, 2,231 content pages.
  const masterIndex = readFileSync(join(REPO_ROOT, PLAN_DOCS_DIR, "INDEX.md"), "utf8");
  assert.equal(/\*\*Documents in this set:\*\*\s*(\d+)/.exec(masterIndex)?.[1], "2250");
  assert.equal(/\*\*Content pages:\*\*\s*(\d+)/.exec(masterIndex)?.[1], "2231");
  assert.equal(report.owned, 2231);

  // Every content page carries an owner: its registry agent, or a non-empty **Owner:** field.
  for (const document of documents) {
    if (document.docId === "") continue;
    const inRegistry = ownedByRegistry.has(document.path);
    assert.equal(
      inRegistry || document.owner !== "",
      true,
      `${document.path} has no owner: no registry agent names it and it declares no Owner`,
    );
  }

  // The one-line summary the gate prints, and the gate step it is wired into.
  const summary = ownerCheckSummary(report);
  assert.match(summary, /^owner check: 2250 documents, 2231 owned \(1017 by a registry agent, 1214 by the document's own Owner\), 0 unowned, 0 duplicate, 0 missing, 19 structural, 1017 agents: ok$/);
  const gate = readFileSync(join(REPO_ROOT, "tools", "verify.sh"), "utf8");
  assert.match(gate, /node tools\/check-fleet-owners\.mjs/);
  assert.match(gate, /owner check/);
});

test("fleet: owner check passes on a registry that owns every page", () => {
  const report = runOwnerCheck(join(FIXTURES, "owners"));

  assert.equal(report.ok, true);
  assert.equal(report.checked, 4);
  assert.equal(report.owned, 3);
  assert.equal(report.registryOwned, 2);
  assert.equal(report.declaredOwned, 1);
  assert.equal(report.agents, 2);
  assert.deepEqual(report.unowned, []);
  assert.deepEqual(report.duplicate, []);
  assert.deepEqual(report.missingDoc, []);
  assert.deepEqual(report.structural, ["docs/setu-plan/05-agents/INDEX.md"]);
  assert.equal(renderOwnerCheckReport(report), "");

  // The page owned by its own front matter is not in the registry: `infra owner` is a group
  // role, not an agent of the fleet.
  const registry = loadRegistry({ root: join(FIXTURES, "owners"), checkDocuments: false });
  assert.deepEqual(
    registry.agents.map((agent) => agent.doc),
    ["docs/setu-plan/05-agents/alpha.md", "docs/setu-plan/05-agents/beta.md"],
  );
  const declared = loadPlanDocuments(join(FIXTURES, "owners")).find((document) => document.path.endsWith("declared.md"));
  assert.equal(declared?.owner, "infra owner");
  assert.equal(declared?.docId, "OVR-001");
});

test("fleet: owner check fails on a document with no owner", () => {
  const root = join(FIXTURES, "gaps");
  const registry = loadRegistry({ root, checkDocuments: false });
  const documents = loadPlanDocuments(root);
  const report = checkDocumentOwners(registry, documents, root);

  // The unowned document: a content page no registry agent names and that declares no owner.
  assert.equal(report.ok, false);
  assert.deepEqual(report.unowned, ["docs/setu-plan/00-overview/orphan.md"]);
  assert.equal(documents.find((document) => document.path.endsWith("orphan.md"))?.docId, "OVR-002");
  assert.equal(documents.find((document) => document.path.endsWith("orphan.md"))?.owner, "");

  // The same fixture carries the other two faults: a page two agents name, and an agent whose
  // page is not on disk.
  assert.deepEqual(report.duplicate, ["docs/setu-plan/05-agents/alpha.md"]);
  assert.deepEqual(report.missingDoc, ["docs/setu-plan/05-agents/missing.md"]);
  assert.deepEqual(report.structural, ["docs/setu-plan/05-agents/INDEX.md"]);
  assert.equal(report.checked, 4);
  assert.equal(report.owned, 1);
  assert.equal(report.agents, 4);

  // The findings name the document, the duplicate and the missing page.
  const findings = renderOwnerCheckReport(report);
  assert.match(findings, /docs\/setu-plan\/00-overview\/orphan\.md: no owner/);
  assert.match(findings, /docs\/setu-plan\/05-agents\/alpha\.md: owned by more than one registry agent/);
  assert.match(findings, /docs\/setu-plan\/05-agents\/missing\.md: named by the registry but not on disk/);
  assert.match(ownerCheckSummary(report), /1 unowned, 1 duplicate, 1 missing, 1 structural, 4 agents: FAILED$/);

  // Removing the unowned page from the set leaves the duplicate and the missing page, so the
  // unowned page alone is what makes this check fail when the other two are clean.
  const onlyUnowned = checkDocumentOwners(
    loadRegistry({ root: join(FIXTURES, "owners"), checkDocuments: false }),
    [
      ...loadPlanDocuments(join(FIXTURES, "owners")),
      parsePlanDocument("# Orphan\n\n**Doc ID:** OVR-009 | **Type:** overview\n", "docs/setu-plan/00-overview/orphan.md"),
    ],
    join(FIXTURES, "owners"),
  );
  assert.equal(onlyUnowned.ok, false);
  assert.deepEqual(onlyUnowned.unowned, ["docs/setu-plan/00-overview/orphan.md"]);
  assert.deepEqual(onlyUnowned.duplicate, []);
  assert.deepEqual(onlyUnowned.missingDoc, []);
  assert.equal(onlyUnowned.owned, 3);
});

test("fleet: the owner check reads a page's Doc ID and Owner", () => {
  assert.deepEqual(
    parsePlanDocument("# A page\n\n**Doc ID:** OVR-001 | **Type:** overview | **Owner:** spec-writer-agent\n", "docs/setu-plan/00-overview/a.md"),
    { path: "docs/setu-plan/00-overview/a.md", docId: "OVR-001", owner: "spec-writer-agent" },
  );
  // The owner may be a link to the agent page, and the type may be more than one word.
  assert.deepEqual(
    parsePlanDocument(
      "# A claim\n\n**Doc ID:** VER-053 | **Type:** verification claim | **Owner:** [verify-owner-coverage-agent](../05-agents/verify-owner-coverage-agent.md)\n",
      "docs/setu-plan/06-verification/owner-coverage.md",
    ),
    {
      path: "docs/setu-plan/06-verification/owner-coverage.md",
      docId: "VER-053",
      owner: "[verify-owner-coverage-agent](../05-agents/verify-owner-coverage-agent.md)",
    },
  );
  // A page with a Doc ID and no Owner declares no owner; an index page has neither.
  assert.deepEqual(parsePlanDocument("# No owner\n\n**Doc ID:** OVR-002 | **Type:** overview\n", "docs/setu-plan/00-overview/b.md"), {
    path: "docs/setu-plan/00-overview/b.md",
    docId: "OVR-002",
    owner: "",
  });
  assert.deepEqual(parsePlanDocument("# Sub-agent fleet\n\n**Folder:** `05-agents` | **Documents:** 2\n", "docs/setu-plan/05-agents/INDEX.md"), {
    path: "docs/setu-plan/05-agents/INDEX.md",
    docId: "",
    owner: "",
  });
  // The registry path this module reads is the one the registry ships.
  assert.equal(FLEET_REGISTRY_PATH, "agents/registry.json");
});
