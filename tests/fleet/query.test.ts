/** WP-133 — the fleet query API: byId, byGroup, byLevel, byDoc, search.
 *
 * Plan: `docs/setu-plan/05-agents/INDEX.md` is the fleet (1,017 documents) and
 * `docs/setu-plan/05-agents/fleet-registry-agent.md` (AGT-0103) owns the registry:
 * "Owns the agent registry generated from the document data." The queries are what a reader
 * (a later work package — WP-134's delegation tree, WP-135's per-group budgets — or the cycle
 * itself) asks the registry: which agent owns this document, who is in this group, who is at
 * this level, and what does the fleet say about this word.
 *
 * The tests use the `mini` fixture (three agents, three pages) for the exact answers and the
 * repository's own registry for the size of the fleet.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  countByGroup,
  countByLevel,
  createFleet,
  loadRegistry,
  type FleetAgent,
  type FleetRegistry,
} from "../../process/fleet/registry.js";

/** The compiled test runs from dist/tests/fleet, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const MINI = join(REPO_ROOT, "tests", "fixtures", "fleet", "mini");

function ids(agents: readonly FleetAgent[]): string[] {
  return agents.map((agent) => agent.id);
}

test("fleet: the queries answer by id, group, level and document", () => {
  const fleet = createFleet(loadRegistry({ root: MINI }));
  const registry = fleet.registry;
  assert.equal(registry.count, 3);
  assert.equal(fleet.registry, registry);

  // byId: the entry, or undefined for an id the registry does not have.
  assert.equal(fleet.byId("AGT-0001")?.name, "Alpha agent");
  assert.equal(fleet.byId("AGT-0002")?.level, "role");
  assert.equal(fleet.byId("AGT-0003")?.group, "testing");
  assert.equal(fleet.byId("AGT-9999"), undefined);
  assert.equal(fleet.byId(""), undefined);

  // byGroup: every agent of the group, in registry order, and nothing for a group with none.
  assert.deepEqual(ids(fleet.byGroup("platform")), ["AGT-0001", "AGT-0002"]);
  assert.deepEqual(ids(fleet.byGroup("testing")), ["AGT-0003"]);
  assert.deepEqual(fleet.byGroup("no-such-group"), []);

  // byLevel: one agent per level in the mini fleet.
  assert.deepEqual(ids(fleet.byLevel("group lead")), ["AGT-0001"]);
  assert.deepEqual(ids(fleet.byLevel("role")), ["AGT-0002"]);
  assert.deepEqual(ids(fleet.byLevel("unit owner")), ["AGT-0003"]);
  assert.deepEqual(fleet.byLevel("orchestrator"), []);

  // byDoc: the one owner of a document — the plan's rule is one owner per document.
  assert.equal(fleet.byDoc("docs/setu-plan/05-agents/alpha.md")?.id, "AGT-0001");
  assert.equal(fleet.byDoc("docs/setu-plan/05-agents/gamma.md")?.name, "Gamma agent");
  assert.equal(fleet.byDoc("docs/setu-plan/05-agents/INDEX.md"), undefined);
  assert.equal(fleet.byDoc("alpha.md"), undefined);

  // groups and levels: what the registry has, sorted.
  assert.deepEqual(fleet.groups(), ["platform", "testing"]);
  assert.deepEqual(fleet.levels(), ["group lead", "role", "unit owner"]);

  // The answer is a copy: a caller that sorts it does not reorder the registry.
  const platform = fleet.byGroup("platform") as FleetAgent[];
  platform.reverse();
  assert.deepEqual(ids(fleet.byGroup("platform")), ["AGT-0001", "AGT-0002"]);
});

test("fleet: search matches every term, case-insensitively", () => {
  const fleet = createFleet(loadRegistry({ root: MINI }));

  // A term in the name, the mission, a tool, the budget, the group or the level.
  assert.deepEqual(ids(fleet.search("alpha")), ["AGT-0001"]);
  assert.deepEqual(ids(fleet.search("registry")), ["AGT-0003"]);
  assert.deepEqual(ids(fleet.search("write_report")), ["AGT-0002"]);
  assert.deepEqual(ids(fleet.search("testing")), ["AGT-0003"]);
  assert.deepEqual(ids(fleet.search("30k tokens")), ["AGT-0002"]);

  // Case does not matter.
  assert.deepEqual(ids(fleet.search("ALPHA")), ["AGT-0001"]);
  assert.deepEqual(ids(fleet.search("DeLeGaTe")), ["AGT-0001"]);

  // Every term must match: "agent" is in all three names, "platform" only in two of them.
  assert.deepEqual(ids(fleet.search("agent")), ["AGT-0001", "AGT-0002", "AGT-0003"]);
  assert.deepEqual(ids(fleet.search("agent platform")), ["AGT-0001", "AGT-0002"]);
  assert.deepEqual(ids(fleet.search("agent testing")), ["AGT-0003"]);
  assert.deepEqual(ids(fleet.search("agent gamma")), ["AGT-0003"]);
  // A term that is in no entry of the fleet, and two terms no single entry has together.
  assert.deepEqual(fleet.search("alpha beta"), []);

  // A word no agent has, and an empty query, match nothing.
  assert.deepEqual(fleet.search("nomatchanywhere"), []);
  assert.deepEqual(fleet.search(""), []);
  assert.deepEqual(fleet.search("   "), []);

  // The search reads the registry in order.
  assert.deepEqual(ids(fleet.search("the task from the orchestrator")), ["AGT-0001", "AGT-0002", "AGT-0003"]);
});

test("fleet: the count tables are the counts of the agents", () => {
  const registry = loadRegistry();

  // The two helpers agree with the tables the generator wrote.
  assert.deepEqual(countByLevel(registry.agents), registry.byLevel);
  assert.deepEqual(countByGroup(registry.agents), registry.byGroup);

  // And the file's own tables are what they claim: 24 groups, three levels, 1,017 agents.
  const raw = JSON.parse(readFileSync(join(REPO_ROOT, "agents", "registry.json"), "utf8")) as {
    agents: FleetAgent[];
    by_level: Record<string, number>;
    by_group: Record<string, number>;
  };
  assert.deepEqual(countByLevel(raw.agents), raw.by_level);
  assert.deepEqual(countByGroup(raw.agents), raw.by_group);
  assert.equal(Object.keys(registry.byGroup).length, 24);
  assert.deepEqual(Object.keys(registry.byLevel), ["group lead", "role", "unit owner"]);
  const total = Object.values(registry.byGroup).reduce((sum, n) => sum + n, 0);
  assert.equal(total, 1017);
  const byLevelTotal = Object.values(registry.byLevel).reduce((sum, n) => sum + n, 0);
  assert.equal(byLevelTotal, 1017);

  // Every group's agents are the agents that group's table counts.
  const fleet = createFleet(registry);
  for (const [group, count] of Object.entries(registry.byGroup)) {
    assert.equal(fleet.byGroup(group).length, count, `group ${group}`);
    assert.ok(fleet.byGroup(group).every((agent) => agent.group === group));
  }

  // Every agent is found by its own id and by its own document, and only by those.
  for (const agent of registry.agents) {
    assert.equal(fleet.byId(agent.id), agent);
    assert.equal(fleet.byDoc(agent.doc), agent);
    assert.equal(fleet.byLevel(agent.level).includes(agent), true);
  }
});
