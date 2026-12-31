/** WP-134 acceptance test — the fleet group leads and the delegation tree.
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet has three levels. One
 * orchestrator plans and assigns. Group leads own a folder of the documentation set or a stage
 * of the compiler. Unit owners own exactly one document, one pass, one diagnostic code or one
 * backend: about 860 of them." and `docs/setu-plan/07-engineering/adr/adr-086.md` — "The agent
 * fleet is hierarchical. Orchestrator, then group leads, then unit owners." / "Work is delegated
 * by group, not flat."
 *
 * The registry (`agents/registry.json`) has 12 group leads, each of them in the `lead` pool
 * group, and its mission names the group it leads ("Leads the lang group"). The tree built from
 * it is therefore: 12 group leads, one per `unit-*` group, each delegating to the unit owners and
 * roles of that group. The other groups — the documentation folders and the stage folders — have
 * no group lead, and the tree reports them as orphan groups rather than passing over them.
 *
 * The `delegation` fixture (eight agents, no documents) carries the two shapes the fleet itself
 * does not have: a group with two leads and a lead that names no group.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DELEGATION_ISSUE,
  buildDelegationTree,
  renderDelegationReport,
  type DelegationTree,
} from "../../process/fleet/delegation.js";
import { createFleet, loadRegistry, parseRegistry, type FleetAgent } from "../../process/fleet/registry.js";

/** The compiled test runs from dist/tests/fleet, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const DELEGATION_FIXTURE = join(
  REPO_ROOT,
  "tests",
  "fixtures",
  "fleet",
  "delegation",
  "agents",
  "registry.json",
);

function ids(agents: readonly FleetAgent[]): string[] {
  return agents.map((agent) => agent.id);
}

function fixtureTree(): DelegationTree {
  return buildDelegationTree(parseRegistry(readFileSync(DELEGATION_FIXTURE, "utf8")));
}

test("fleet: group leads and delegation tree", () => {
  const fleet = createFleet(loadRegistry({ root: REPO_ROOT }));
  const tree = buildDelegationTree(fleet.registry);

  // 12 group leads, and every one of them resolves to a group it leads.
  const leads = fleet.byLevel("group lead");
  assert.equal(leads.length, 12);
  assert.deepEqual(ids(tree.groupLeads()), ids(leads));
  assert.equal(tree.nodes.length, 12);
  assert.equal(tree.depth, 2);

  // Every group that work is delegated to has exactly one group lead: the 12 `unit-*` groups.
  const unitGroups = fleet.groups().filter((group) => group.startsWith("unit-"));
  assert.equal(unitGroups.length, 12);
  assert.deepEqual(tree.groups(), unitGroups);
  assert.deepEqual(tree.duplicateLeadGroups, []);
  for (const node of tree.nodes) {
    assert.equal(node.lead.level, "group lead");
    assert.equal(tree.leadOf(node.group), node.lead);
    assert.equal(tree.groupOf(node.lead.id), node.group);
    // The lead names the stage of the group it leads, and is not one of the agents it leads.
    assert.equal(node.lead.name, `${node.group.replace(/^unit-/, "")} group lead`);
    assert.equal(ids(node.agents).includes(node.lead.id), false);
    assert.ok(node.agents.length > 0, `${node.group} has agents to delegate to`);
  }

  // childrenOf(lead) is the group's agents: the unit owners and roles of the group, in registry
  // order, and the same list the registry query answers for the group.
  const langLead = tree.leadOf("unit-lang");
  assert.equal(langLead?.id, "AGT-1006");
  const langAgents = fleet.byGroup("unit-lang");
  assert.equal(langAgents.length, 123);
  assert.deepEqual(ids(tree.childrenOf("AGT-1006")), ids(langAgents));
  assert.deepEqual(ids(tree.childrenOf("AGT-1006")), ids(tree.membersOf("unit-lang")));
  for (const child of tree.childrenOf("AGT-1006")) {
    assert.equal(child.group, "unit-lang");
    assert.notEqual(child.level, "group lead");
  }
  for (const node of tree.nodes) {
    assert.deepEqual(ids(node.agents), ids(fleet.byGroup(node.group)));
    assert.deepEqual(ids(tree.childrenOf(node.lead.id)), ids(fleet.byGroup(node.group)));
  }

  // Every unit owner is delegated to by exactly one lead: the 888 of the 12 `unit-*` groups,
  // and nothing else. The 117 roles sit in the groups that have no lead, so no lead of this
  // tree delegates to them — that is the orphan-group finding, stated again from the other side.
  const delegated = tree.nodes.flatMap((node) => ids(node.agents));
  const unitOwners = fleet.registry.agents.filter((agent) => agent.group.startsWith("unit-"));
  assert.equal(unitOwners.length, 888);
  assert.equal(delegated.length, unitOwners.length);
  assert.deepEqual([...delegated].sort(), ids(unitOwners).sort());
  const roles = fleet.registry.agents.filter((agent) => agent.level === "role");
  assert.equal(roles.length, 117);
  assert.equal(roles.every((agent) => tree.orphanGroups.includes(agent.group)), true);
  assert.deepEqual(
    [...new Set(roles.map((agent) => agent.group))].sort(),
    [...tree.orphanGroups],
  );

  // A unit owner delegates to nobody, and neither does an id the registry does not have.
  const unitOwner = langAgents.find((agent) => agent.level === "unit owner");
  assert.ok(unitOwner !== undefined);
  assert.deepEqual(tree.childrenOf(unitOwner.id), []);
  assert.deepEqual(tree.childrenOf("AGT-9999"), []);
  assert.deepEqual(tree.childrenOf(""), []);
  assert.equal(tree.groupOf("AGT-9999"), undefined);
  assert.equal(tree.leadOf("unit-nope"), undefined);

  // The groups with no group lead are reported, not passed over: the 11 documentation and stage
  // folders other than the lead pool. The lead pool is not a group work is delegated to.
  const orphanGroups = fleet
    .groups()
    .filter((group) => group !== "lead" && !group.startsWith("unit-"));
  assert.equal(orphanGroups.length, 11);
  assert.deepEqual(tree.orphanGroups, orphanGroups);
  assert.equal(tree.membersOf("lead").length, 0);
  assert.equal(tree.ok(), false);
  assert.equal(tree.issues.length, orphanGroups.length);
  for (const group of orphanGroups) {
    assert.equal(tree.leadOf(group), undefined);
    assert.ok(tree.membersOf(group).length > 0, `${group} has agents and no lead`);
    const issue = tree.issues.find((entry) => entry.group === group);
    assert.equal(issue?.code, DELEGATION_ISSUE.orphanGroup);
  }
  assert.deepEqual(
    tree.issues.map((entry) => entry.code),
    orphanGroups.map(() => DELEGATION_ISSUE.orphanGroup),
  );

  // The report names the tree, the led groups and the orphans.
  const report = renderDelegationReport(tree);
  assert.match(report, /^fleet delegation: 12 led groups, 12 group leads, 2 levels, 11 issues$/m);
  assert.match(report, /^  unit-lang: lang group lead \(AGT-1006\) delegates to 123 agents$/m);
  assert.match(report, /^  fleet-delegation\/orphan-group: group platform has \d+ agents and no group lead$/m);

  // The answers are copies: a caller that sorts one does not reorder the tree.
  const children = tree.childrenOf("AGT-1006") as FleetAgent[];
  children.reverse();
  assert.deepEqual(ids(tree.childrenOf("AGT-1006")), ids(langAgents));
});

test("fleet: an orphan group and a group with two leads are reported", () => {
  const tree = fixtureTree();

  // alpha is led by AGT-2001; beta has two leads; gamma has agents and none; the delta lead
  // names a group the registry does not have.
  assert.deepEqual(tree.groups(), ["alpha", "beta"]);
  assert.deepEqual(tree.duplicateLeadGroups, ["beta"]);
  assert.deepEqual(tree.orphanGroups, ["gamma"]);
  assert.deepEqual(ids(tree.groupLeads()), ["AGT-2001", "AGT-2003", "AGT-2004", "AGT-2007"]);
  assert.equal(tree.depth, 2);
  assert.equal(tree.ok(), false);

  // One issue per problem, in the order the tree found them.
  assert.deepEqual(
    tree.issues.map((issue) => [issue.code, issue.group ?? issue.agentId]),
    [
      [DELEGATION_ISSUE.unresolvedLead, "AGT-2007"],
      [DELEGATION_ISSUE.duplicateLead, "beta"],
      [DELEGATION_ISSUE.orphanGroup, "gamma"],
    ],
  );
  assert.match(
    tree.issues[0]?.message ?? "",
    /^group lead AGT-2007 \(delta group lead\) leads no group in the registry$/,
  );
  assert.equal(
    tree.issues[1]?.message,
    "group beta has 2 group leads (AGT-2003, AGT-2004); it must have one",
  );
  assert.equal(tree.issues[2]?.message, "group gamma has 1 agents and no group lead");

  // A group with two leads delegates to its agents once, from the first lead in registry order.
  assert.equal(tree.leadOf("beta")?.id, "AGT-2003");
  assert.equal(tree.groupOf("AGT-2004"), "beta");
  assert.deepEqual(ids(tree.childrenOf("AGT-2003")), ["AGT-2005"]);
  assert.deepEqual(ids(tree.childrenOf("AGT-2004")), []);
  assert.deepEqual(ids(tree.childrenOf("AGT-2001")), ["AGT-2002", "AGT-2008"]);

  // The orphan group still answers: its agents are there, it just has no lead.
  assert.deepEqual(ids(tree.membersOf("gamma")), ["AGT-2006"]);
  assert.equal(tree.leadOf("gamma"), undefined);

  // A lead that resolves to no group delegates to nobody and leads nothing.
  assert.equal(tree.groupOf("AGT-2007"), undefined);
  assert.deepEqual(tree.childrenOf("AGT-2007"), []);

  // A well-formed registry has no issue: one lead per group, every group led.
  const clean = parseRegistry(
    JSON.stringify({
      generated_by: "tests/fleet/delegation.test.ts",
      source: "inline",
      count: 3,
      by_level: { "group lead": 1, "unit owner": 2 },
      by_group: { lead: 1, solo: 2 },
      agents: [
        {
          id: "AGT-3001",
          name: "solo group lead",
          doc: "docs/setu-plan/05-agents/lead-solo-agent.md",
          type: "sub-agent",
          group: "lead",
          level: "group lead",
          tools: [],
          budget: "",
          inputs: "",
          outputs: "",
          mission: "Leads the solo group: assigns unit owners.",
        },
        {
          id: "AGT-3002",
          name: "solo unit owner",
          doc: "docs/setu-plan/05-agents/solo-a-agent.md",
          type: "sub-agent",
          group: "solo",
          level: "unit owner",
          tools: [],
          budget: "",
          inputs: "",
          outputs: "",
          mission: "Owns the solo unit.",
        },
        {
          id: "AGT-3003",
          name: "solo unit owner two",
          doc: "docs/setu-plan/05-agents/solo-b-agent.md",
          type: "sub-agent",
          group: "solo",
          level: "unit owner",
          tools: [],
          budget: "",
          inputs: "",
          outputs: "",
          mission: "Owns the second solo unit.",
        },
      ],
    }),
  );
  const cleanTree = buildDelegationTree(clean);
  assert.equal(cleanTree.ok(), true);
  assert.deepEqual(cleanTree.issues, []);
  assert.deepEqual(cleanTree.orphanGroups, []);
  assert.deepEqual(cleanTree.groups(), ["solo"]);
  assert.deepEqual(ids(cleanTree.childrenOf("AGT-3001")), ["AGT-3002", "AGT-3003"]);
  assert.match(renderDelegationReport(cleanTree), /^fleet delegation: 1 led groups, 1 group leads, 2 levels, 0 issues$/m);

  // A registry with no group lead at all has no tree: depth 0, every group an orphan.
  const leadless = parseRegistry(
    JSON.stringify({
      generated_by: "tests/fleet/delegation.test.ts",
      source: "inline",
      count: 1,
      by_level: { "unit owner": 1 },
      by_group: { solo: 1 },
      agents: [
        {
          id: "AGT-4001",
          name: "solo unit owner",
          doc: "docs/setu-plan/05-agents/solo-a-agent.md",
          type: "sub-agent",
          group: "solo",
          level: "unit owner",
          tools: [],
          budget: "",
          inputs: "",
          outputs: "",
          mission: "Owns the solo unit.",
        },
      ],
    }),
  );
  const leadlessTree = buildDelegationTree(leadless);
  assert.equal(leadlessTree.depth, 0);
  assert.deepEqual(leadlessTree.nodes, []);
  assert.deepEqual(leadlessTree.orphanGroups, ["solo"]);
  assert.equal(leadlessTree.ok(), false);
});
