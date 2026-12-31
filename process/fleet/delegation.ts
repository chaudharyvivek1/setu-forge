/** Setu Forge — the fleet delegation tree (WP-134, "Fleet: group leads and delegation tree").
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet has three levels. One
 * orchestrator plans and assigns. Group leads own a folder of the documentation set or a stage
 * of the compiler. Unit owners own exactly one document, one pass, one diagnostic code or one
 * backend: about 860 of them." and `docs/setu-plan/07-engineering/adr/adr-086.md` — "The agent
 * fleet is hierarchical. Orchestrator, then group leads, then unit owners." / "Work is delegated
 * by group, not flat." A group lead's own mission says the same thing in one sentence: "Leads
 * the lang group: assigns unit owners, reviews their output and escalates to the orchestrator."
 *
 * `process/fleet/registry.ts` (WP-133) reads and queries the registry; this module is the reader on
 * the other side of the hierarchy: **who delegates to whom**. It builds one `DelegationNode` per
 * led group — the group lead, the group it leads, and the agents of that group it delegates to —
 * and answers `childrenOf(id)`, `leadOf(group)`, `groupOf(leadId)`, `membersOf(group)`, plus
 * `depth`. It also checks the shape of the tree: a group that work is delegated to and that has
 * no group lead is an **orphan group**, and a group with more than one group lead is a
 * **duplicate lead**. Both are reported as `DelegationIssue`s, never thrown: a tree with an
 * orphan group still answers queries.
 *
 * The one thing the registry does not state outright is which group a lead leads. Every group
 * lead in `agents/registry.json` sits in the `lead` group — the pool of leads, not the group it
 * leads — and the group it leads is named in its mission ("Leads the <stage> group") and in its
 * name ("<stage> group lead"). So `leadStage` reads the stage from the mission, the name or the
 * document path (`lead-<stage>-agent.md`), and the group led is the registry group named
 * `unit-<stage>` when that group exists, else `<stage>`. A lead that is itself in a delegation
 * group (a registry that puts the lead among the agents it leads) leads that group. A lead that
 * resolves to no group at all is reported as `fleet-delegation/unresolved-lead`.
 *
 * `agents/registry.json` is never written here, and nothing in this module is a build gate: the
 * tree is a reading of the registry, and its issues are a report.
 */

import { basename } from "node:path";

import type { FleetAgent, FleetRegistry } from "./registry.js";

/** The level string a group lead carries in the registry — the `group lead` of
 *  `FLEET_LEVELS` in `process/fleet/registry.ts`. */
export const DELEGATION_LEAD_LEVEL = "group lead";

/** The registry group that holds the group leads themselves: the pool, not a group that work is
 *  delegated to. Its agents are all leads, so it is never a delegation group. */
export const DELEGATION_LEAD_POOL_GROUP = "lead";

/** The issue codes the tree reports. A code is stable; the message beside it names the group or
 *  the lead. */
export const DELEGATION_ISSUE = {
  /** A group that has agents to delegate to and no group lead. Work delegated by group has
   *  nobody to hand it to: ADR-086, "Work is delegated by group, not flat." */
  orphanGroup: "fleet-delegation/orphan-group",
  /** More than one group lead resolves to the same group. The plan's rule is one lead per group;
   *  the first lead in registry order is the one the tree uses. */
  duplicateLead: "fleet-delegation/duplicate-lead",
  /** A group lead that names no group the registry has: its mission names a stage with no
   *  agents, and it is in no delegation group itself. It delegates to nobody. */
  unresolvedLead: "fleet-delegation/unresolved-lead",
} as const;

/** One issue code of `DELEGATION_ISSUE`. */
export type DelegationIssueCode = (typeof DELEGATION_ISSUE)[keyof typeof DELEGATION_ISSUE];

/** One thing that is wrong with the shape of the delegation tree. `group` is present when the
 *  issue is about one group, `agentId` when it is about one lead. */
export interface DelegationIssue {
  readonly code: DelegationIssueCode;
  readonly message: string;
  readonly group?: string;
  readonly agentId?: string;
}

/** One node of the delegation tree: a group lead, the group it leads, and the agents of that
 *  group it delegates to (registry order, the lead itself aside). */
export interface DelegationNode {
  readonly group: string;
  readonly lead: FleetAgent;
  readonly agents: readonly FleetAgent[];
}

/** The delegation tree: the nodes, the issues in its shape, and the queries over it. */
export interface DelegationTree {
  /** One node per led group, sorted by group name. A group with two leads contributes one node,
   *  the lead being the first in registry order. */
  readonly nodes: readonly DelegationNode[];
  /** Everything wrong with the shape of the tree: orphan groups, duplicate leads, unresolved
   *  leads. Empty for a well-formed tree. */
  readonly issues: readonly DelegationIssue[];
  /** The groups that have agents to delegate to and no group lead, sorted. */
  readonly orphanGroups: readonly string[];
  /** The groups that more than one group lead resolves to, sorted. */
  readonly duplicateLeadGroups: readonly string[];
  /** The number of levels of the tree below the orchestrator: 2 when the registry has a led
   *  group (group lead → the agents it delegates to), 0 when it has none. A node exists only
   *  for a group that has an agent to delegate to, so a tree with nodes is always two levels
   *  deep. The fleet in `agents/registry.json` is 2: the orchestrator, the group leads, and the
   *  unit owners and roles they delegate to. */
  readonly depth: number;
  /** Every agent at the `group lead` level, in registry order — including a lead that resolves
   *  to no group. */
  groupLeads(): readonly FleetAgent[];
  /** The groups a lead leads, sorted. */
  groups(): readonly string[];
  /** The lead of this group, or `undefined` for a group that has none. */
  leadOf(group: string): FleetAgent | undefined;
  /** The group this lead leads, or `undefined` for an id that is not a resolved group lead. */
  groupOf(leadId: string): string | undefined;
  /** The agents of this group that a lead delegates to (registry order, the lead itself aside);
   *  `[]` for a group the registry does not have. Answers for an orphan group too. */
  membersOf(group: string): readonly FleetAgent[];
  /** Who this agent delegates to: the group's agents when it is a group lead, `[]` otherwise. A
   *  unit owner "does not plan and it does not change scope" (agent-fleet.md), so it delegates
   *  to nobody, and so does an id the registry does not have. */
  childrenOf(id: string): readonly FleetAgent[];
  /** True when the tree has no issue: one lead per group, every delegation group led. */
  ok(): boolean;
}

/** The stage a group lead names: "Leads the lang group" in the mission, "lang group lead" in the
 *  name, `lead-lang-agent.md` in the document path. The empty string when it names none. */
function leadStage(lead: FleetAgent): string {
  const fromMission = /leads the (\S+) group/i.exec(lead.mission);
  if (fromMission?.[1] !== undefined) return fromMission[1].toLowerCase();
  const fromName = /^(\S+) group lead$/i.exec(lead.name);
  if (fromName?.[1] !== undefined) return fromName[1].toLowerCase();
  const fromDoc = /^lead-(\S+?)-agent\.md$/i.exec(basename(lead.doc));
  if (fromDoc?.[1] !== undefined) return fromDoc[1].toLowerCase();
  return "";
}

/** The group a lead leads, or `undefined` when the registry has no group for it. `unit-<stage>`
 *  is tried before `<stage>`: the fleet's group leads own a stage of the compiler, and the
 *  `research` / `verify` groups are folders of the documentation set, not the stage's unit
 *  owners. A lead that is itself in a delegation group leads that group. */
function resolveLeadGroup(lead: FleetAgent, delegationGroups: ReadonlySet<string>): string | undefined {
  const stage = leadStage(lead);
  if (stage !== "") {
    for (const candidate of [`unit-${stage}`, stage]) {
      if (delegationGroups.has(candidate)) return candidate;
    }
  }
  if (lead.group !== DELEGATION_LEAD_POOL_GROUP && delegationGroups.has(lead.group)) return lead.group;
  return undefined;
}

/** Build the delegation tree of a registry. Never throws: an orphan group, a duplicate lead or an
 *  unresolved lead is a `DelegationIssue`, and the tree still answers every query. */
export function buildDelegationTree(registry: FleetRegistry): DelegationTree {
  const groupLeads: FleetAgent[] = [];
  /** The agents work is delegated to, by group: every agent that is not a group lead. */
  const membersByGroup = new Map<string, FleetAgent[]>();

  for (const agent of registry.agents) {
    if (agent.level === DELEGATION_LEAD_LEVEL) {
      groupLeads.push(agent);
      continue;
    }
    const members = membersByGroup.get(agent.group);
    if (members === undefined) membersByGroup.set(agent.group, [agent]);
    else members.push(agent);
  }

  const delegationGroups = new Set(membersByGroup.keys());

  const leadsByGroup = new Map<string, FleetAgent[]>();
  const groupOfLead = new Map<string, string>();
  const issues: DelegationIssue[] = [];

  for (const lead of groupLeads) {
    const group = resolveLeadGroup(lead, delegationGroups);
    if (group === undefined) {
      issues.push({
        code: DELEGATION_ISSUE.unresolvedLead,
        message: `group lead ${lead.id} (${lead.name}) leads no group in the registry`,
        agentId: lead.id,
      });
      continue;
    }
    groupOfLead.set(lead.id, group);
    const leads = leadsByGroup.get(group);
    if (leads === undefined) leadsByGroup.set(group, [lead]);
    else leads.push(lead);
  }

  const nodes: DelegationNode[] = [];
  const duplicateLeadGroups: string[] = [];

  for (const group of [...leadsByGroup.keys()].sort()) {
    const leads = leadsByGroup.get(group) ?? [];
    const lead = leads[0];
    if (lead === undefined) continue;
    if (leads.length > 1) {
      duplicateLeadGroups.push(group);
      issues.push({
        code: DELEGATION_ISSUE.duplicateLead,
        message: `group ${group} has ${leads.length} group leads (${leads
          .map((entry) => entry.id)
          .join(", ")}); it must have one`,
        group,
      });
    }
    nodes.push({ group, lead, agents: [...(membersByGroup.get(group) ?? [])] });
  }

  const orphanGroups = [...delegationGroups].filter((group) => !leadsByGroup.has(group)).sort();
  for (const group of orphanGroups) {
    issues.push({
      code: DELEGATION_ISSUE.orphanGroup,
      message: `group ${group} has ${membersByGroup.get(group)?.length ?? 0} agents and no group lead`,
      group,
    });
  }

  const depth = nodes.length === 0 ? 0 : 2;

  const childrenByLead = new Map<string, FleetAgent[]>();
  for (const node of nodes) childrenByLead.set(node.lead.id, [...node.agents]);

  return {
    nodes,
    issues,
    orphanGroups,
    duplicateLeadGroups,
    depth,
    groupLeads: () => [...groupLeads],
    groups: () => nodes.map((node) => node.group),
    leadOf: (group) => nodes.find((node) => node.group === group)?.lead,
    groupOf: (leadId) => groupOfLead.get(leadId),
    membersOf: (group) => [...(membersByGroup.get(group) ?? [])],
    childrenOf: (id) => [...(childrenByLead.get(id) ?? [])],
    ok: () => issues.length === 0,
  };
}

/** A plain-text report of the delegation tree: one line per led group with the lead and the
 *  number of agents it delegates to, then one line per issue. */
export function renderDelegationReport(tree: DelegationTree): string {
  const lines: string[] = [];
  lines.push(
    `fleet delegation: ${tree.nodes.length} led groups, ${tree.groupLeads().length} group leads, ` +
      `${tree.depth} level${tree.depth === 1 ? "" : "s"}, ${tree.issues.length} issue${tree.issues.length === 1 ? "" : "s"}`,
  );
  for (const node of tree.nodes) {
    lines.push(
      `  ${node.group}: ${node.lead.name} (${node.lead.id}) delegates to ${node.agents.length} agents`,
    );
  }
  for (const issue of tree.issues) lines.push(`  ${issue.code}: ${issue.message}`);
  return lines.join("\n");
}
