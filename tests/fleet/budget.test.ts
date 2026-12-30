/** WP-135 acceptance test — the fleet's per-group budget defaults and their enforcement.
 *
 * Plan: `docs/setu-plan/06-verification/fleet-budget.md` (VER-055) — "No unit owner exceeds its
 * group budget." `docs/setu-plan/09-process/agent-budget.md` (PROC-027) — "Default budgets per
 * role and the escalation path." `docs/setu-plan/05-agents/fleet-budget-agent.md` (AGT-0104) —
 * "Owns per-group budgets and their enforcement." `docs/setu-plan/00-overview/agent-fleet.md` —
 * "The fleet has three levels. One orchestrator plans and assigns. Group leads own a folder of
 * the documentation set or a stage of the compiler. Unit owners own exactly one document, one
 * pass, one diagnostic code or one backend".
 *
 * The acceptance test `fleet: per-group budget defaults and enforcement` walks the whole rule on
 * the shipped registry: every one of the 1,017 `budget` strings parses to its tokens and its
 * minutes, every one of the 24 groups gets a default budget, the audit reports no agent over its
 * group default under either policy, and `checkBudget` answers `ok` inside the budget and `over`
 * with the dimension it went past outside it.
 *
 * Sections:
 *   1. "fleet: per-group budget defaults and enforcement" — the acceptance test;
 *   2. parsing a budget string: the multipliers, the units, the separators and what is refused;
 *   3. the group default: the mode policy, the max policy, the tie, and a group with no budget
 *      that parses;
 *   4. the audit: the agent over its group default, the agent with no budget, the agent whose
 *      budget does not parse, and the rendered report;
 *   5. enforcement: `checkBudget` on the boundary, over one dimension, over both, with a group
 *      default as the ceiling, for an agent with no ceiling, and the usages it refuses.
 *
 * The fixtures live in tests/fixtures/fleet/budget/: a 14-agent registry in five groups —
 * `platform` (one agent over the group default), `testing` (one agent with no budget), `docs`
 * (one agent whose budget does not parse), `tie` (a mode tie) and `dimension` (an agent over its
 * group default in minutes only). The shipped registry cannot carry those cases: every group
 * there declares exactly one budget, so no agent is an outlier.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BUDGET_DIMENSIONS,
  FLEET_BUDGET_DEFAULT_POLICY,
  FLEET_BUDGET_ISSUE,
  FLEET_BUDGET_POLICIES,
  auditFleetBudgets,
  budgetExceeds,
  checkBudget,
  formatBudget,
  groupBudgetDefault,
  groupBudgetDefaults,
  parseBudget,
  renderFleetBudgetReport,
  type BudgetAmounts,
  type FleetBudgetReport,
} from "../../process/fleet/budget.js";
import {
  createFleet,
  loadRegistry,
  parseRegistry,
  type FleetAgent,
  type FleetRegistry,
} from "../../process/fleet/registry.js";

/** The compiled test runs from dist/tests/fleet, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const BUDGET_FIXTURE = join(REPO_ROOT, "tests", "fixtures", "fleet", "budget");

/** The budget fixture: a registry only, with no document pages beside it. */
function budgetFixture(): FleetRegistry {
  return parseRegistry(readFileSync(join(BUDGET_FIXTURE, "agents", "registry.json"), "utf8"));
}

/** One agent of a registry, by id. */
function agentOf(registry: FleetRegistry, id: string): FleetAgent {
  const agent = registry.agents.find((candidate) => candidate.id === id);
  assert.ok(agent !== undefined, `no agent ${id}`);
  return agent;
}

/** A stand-in agent, for the cases the fixtures do not carry. */
function agentWith(budget: string, group = "solo"): FleetAgent {
  return {
    id: "AGT-9001",
    name: "Solo agent",
    doc: "docs/setu-plan/05-agents/solo.md",
    type: "sub-agent",
    group,
    level: "unit owner",
    tools: ["read_task"],
    budget,
    inputs: "the task from the orchestrator",
    outputs: "a note",
    mission: "Stands in for an agent in a budget test.",
  };
}

test("fleet: per-group budget defaults and enforcement", () => {
  const registry = loadRegistry();
  assert.equal(registry.agents.length, 1017);

  // 1. Every budget string in the fleet parses, and it parses to the numbers the page wrote.
  const declared = new Set<string>();
  for (const agent of registry.agents) {
    const amounts = parseBudget(agent.budget);
    assert.notEqual(amounts, null, `${agent.id} has budget "${agent.budget}", which does not parse`);
    assert.ok(amounts !== null);
    assert.ok(amounts.tokens > 0 && amounts.minutes > 0, `${agent.id} has an empty budget "${agent.budget}"`);
    // The canonical form reads back as the same amounts, and the fleet writes it canonically.
    assert.equal(formatBudget(amounts), agent.budget.trim());
    declared.add(agent.budget);
  }
  assert.equal(declared.size, 16);
  assert.deepEqual(parseBudget("30k tokens, 10 min"), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("8k tokens, 4 min"), { tokens: 8000, minutes: 4 });
  assert.deepEqual(parseBudget("60k tokens, 30 min"), { tokens: 60000, minutes: 30 });

  // 2. Every group gets a default, and the fleet declares exactly one budget per group.
  const defaults = groupBudgetDefaults(registry.agents);
  assert.equal(defaults.length, 24);
  assert.deepEqual(
    defaults.map((entry) => entry.group),
    [...defaults.map((entry) => entry.group)].sort(),
    "the defaults are sorted by group",
  );
  assert.deepEqual(
    defaults.map((entry) => entry.group),
    createFleet(registry).groups(),
    "the groups are the registry's groups",
  );
  let counted = 0;
  for (const entry of defaults) {
    assert.equal(entry.policy, "mode");
    assert.equal(entry.agents, registry.byGroup[entry.group], `${entry.group} agent count`);
    assert.equal(entry.budgeted, entry.agents, `${entry.group}: every agent has a budget`);
    assert.equal(entry.declared.length, 1, `${entry.group} declares one budget, not ${entry.declared.length}`);
    assert.ok(entry.default !== null, `${entry.group} has no default`);
    // One budget per group: the default is that budget, and it is the string the pages carry.
    assert.equal(formatBudget(entry.default ?? { tokens: -1, minutes: -1 }), entry.declared[0]);
    counted += entry.agents;
  }
  assert.equal(counted, 1017);
  assert.deepEqual(groupBudgetDefault(defaults, "unit-diag"), { tokens: 8000, minutes: 4 });
  assert.deepEqual(groupBudgetDefault(defaults, "unit-backend"), { tokens: 60000, minutes: 30 });
  assert.deepEqual(groupBudgetDefault(defaults, "lead"), { tokens: 25000, minutes: 12 });
  assert.equal(groupBudgetDefault(defaults, "no-such-group"), undefined);

  // 3. The claim: no unit owner exceeds its group budget — under either policy.
  for (const policy of FLEET_BUDGET_POLICIES) {
    const report = auditFleetBudgets(registry, { policy });
    assert.equal(report.policy, policy);
    assert.equal(report.groups.length, 24);
    assert.deepEqual(report.overDefault, [], `no agent is over its group default under ${policy}`);
    assert.deepEqual(report.missing, [], "every agent declares a budget that parses");
    assert.equal(report.ok, true);
    assert.equal(renderFleetBudgetReport(report), "");
  }
  const report = auditFleetBudgets(registry);
  assert.equal(report.policy, FLEET_BUDGET_DEFAULT_POLICY);
  assert.equal(report.ok, true);

  // 4. Enforcement on a real agent of the fleet: unit-diag runs on 8k tokens and 4 minutes.
  const diag = registry.agents.find((agent) => agent.group === "unit-diag");
  assert.ok(diag !== undefined, "the fleet has a unit-diag agent");
  assert.equal(diag.budget, "8k tokens, 4 min");
  assert.deepEqual(parseBudget(diag.budget), { tokens: 8000, minutes: 4 });
  assert.equal(checkBudget(diag, { tokens: 4000, minutes: 2 }).ok, true);
  const overTokens = checkBudget(diag, { tokens: 8001, minutes: 2 });
  assert.equal(overTokens.ok, false);
  assert.deepEqual(overTokens.over, ["tokens"]);
  const overBoth = checkBudget(diag, { tokens: 9000, minutes: 5 });
  assert.equal(overBoth.ok, false);
  assert.deepEqual(overBoth.over, ["tokens", "minutes"]);
  assert.deepEqual(overBoth.remaining, { tokens: 0, minutes: 0 });

  // 5. The fixture: an agent over its group default, an agent with no budget, one that does not
  //    parse — the cases the shipped registry cannot carry.
  const fixture = budgetFixture();
  assert.equal(fixture.count, 14);
  const fixtureReport = auditFleetBudgets(fixture);
  assert.equal(fixtureReport.ok, false);
  assert.deepEqual(
    fixtureReport.overDefault.map((excess) => excess.agentId),
    ["AGT-1004", "AGT-1013"],
  );
  assert.deepEqual(
    fixtureReport.missing.map((issue) => [issue.agentId, issue.code]),
    [
      ["AGT-1006", FLEET_BUDGET_ISSUE.noBudget],
      ["AGT-1008", FLEET_BUDGET_ISSUE.invalidBudget],
    ],
  );
  const platform = fixtureReport.groups.find((entry) => entry.group === "platform");
  assert.ok(platform !== undefined);
  assert.deepEqual(platform.default, { tokens: 30000, minutes: 10 });
  const rendered = renderFleetBudgetReport(fixtureReport);
  assert.match(rendered, /AGT-1004/);
  assert.match(rendered, /AGT-1006/);
});

test("fleet: a budget string parses to its tokens and minutes", () => {
  // The two dimensions, the multipliers and the separators.
  assert.deepEqual(parseBudget("30k tokens, 10 min"), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("1m tokens, 60 min"), { tokens: 1000000, minutes: 60 });
  assert.deepEqual(parseBudget("1500 tokens, 2.5 min"), { tokens: 1500, minutes: 2.5 });
  assert.deepEqual(parseBudget("1.5k tokens, 5 min"), { tokens: 1500, minutes: 5 });
  assert.deepEqual(parseBudget("0 tokens, 0 min"), { tokens: 0, minutes: 0 });
  assert.deepEqual(parseBudget("30k token, 10 mins"), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("30k tokens, 10 minutes"), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("30k tokens, 1 minute"), { tokens: 30000, minutes: 1 });
  // Case, whitespace and the separator do not change the amounts.
  assert.deepEqual(parseBudget("30K TOKENS, 10 MIN"), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("  30k tokens, 10 min  "), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("30k tokens 10 min"), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("30k tokens; 10 min"), { tokens: 30000, minutes: 10 });
  assert.deepEqual(parseBudget("30k tokens and 10 min"), { tokens: 30000, minutes: 10 });
  // Hours are minutes times sixty.
  assert.deepEqual(parseBudget("30k tokens, 2 h"), { tokens: 30000, minutes: 120 });
  assert.deepEqual(parseBudget("30k tokens, 2 hr"), { tokens: 30000, minutes: 120 });
  assert.deepEqual(parseBudget("30k tokens, 2 hours"), { tokens: 30000, minutes: 120 });
  assert.deepEqual(parseBudget("30k tokens, 1.5 hours"), { tokens: 30000, minutes: 90 });

  // What is not a budget.
  for (const text of [
    "",
    "   ",
    "as long as it takes",
    "30k tokens",
    "10 min",
    "30k tokens, 10 min and a biscuit",
    "30k tokens, 10 sec",
    "30k tokens, 10",
    "tokens, min",
    "30b tokens, 10 min",
    "30k tokens, -5 min",
    "-30k tokens, 10 min",
    "0.5 tokens, 10 min",
    "30k tokens, 10 ms",
  ]) {
    assert.equal(parseBudget(text), null, `"${text}" is not a budget`);
  }

  // The canonical form, and the round trip every string the fleet declares makes.
  assert.equal(formatBudget({ tokens: 30000, minutes: 10 }), "30k tokens, 10 min");
  assert.equal(formatBudget({ tokens: 8000, minutes: 4 }), "8k tokens, 4 min");
  assert.equal(formatBudget({ tokens: 1500, minutes: 2 }), "1500 tokens, 2 min");
  assert.equal(formatBudget({ tokens: 1000000, minutes: 60 }), "1m tokens, 60 min");
  assert.equal(formatBudget({ tokens: 45000, minutes: 25 }), "45k tokens, 25 min");
  for (const agent of loadRegistry().agents) {
    const amounts = parseBudget(agent.budget);
    assert.ok(amounts !== null);
    assert.equal(formatBudget(amounts), agent.budget);
  }

  // A usage is over a ceiling in the dimensions it went past, and equal is inside it.
  const ceiling: BudgetAmounts = { tokens: 30000, minutes: 10 };
  assert.deepEqual(budgetExceeds({ tokens: 30000, minutes: 10 }, ceiling), []);
  assert.deepEqual(budgetExceeds({ tokens: 29999, minutes: 9 }, ceiling), []);
  assert.deepEqual(budgetExceeds({ tokens: 30001, minutes: 10 }, ceiling), ["tokens"]);
  assert.deepEqual(budgetExceeds({ tokens: 30000, minutes: 11 }, ceiling), ["minutes"]);
  assert.deepEqual(budgetExceeds({ tokens: 30001, minutes: 11 }, ceiling), ["tokens", "minutes"]);
  assert.deepEqual([...BUDGET_DIMENSIONS], ["tokens", "minutes"]);
});

test("fleet: a group gets its default budget", () => {
  const fixture = budgetFixture();

  // The mode policy: the budget the most agents of the group declare.
  const mode = groupBudgetDefaults(fixture.agents);
  assert.deepEqual(
    mode.map((entry) => entry.group),
    ["dimension", "docs", "platform", "testing", "tie"],
  );
  const byGroup = new Map(mode.map((entry) => [entry.group, entry] as const));

  const platform = byGroup.get("platform");
  assert.ok(platform !== undefined);
  assert.equal(platform.policy, "mode");
  assert.equal(platform.agents, 4);
  assert.equal(platform.budgeted, 4);
  assert.deepEqual(platform.default, { tokens: 30000, minutes: 10 });
  assert.deepEqual(platform.declared, ["30k tokens, 10 min", "60k tokens, 20 min"]);

  // One agent declares no budget and one declares a string that does not parse: both are still
  // agents of their group, and neither counts towards the default.
  const testing = byGroup.get("testing");
  assert.ok(testing !== undefined);
  assert.equal(testing.agents, 2);
  assert.equal(testing.budgeted, 1);
  assert.deepEqual(testing.default, { tokens: 20000, minutes: 15 });
  assert.deepEqual(testing.declared, ["20k tokens, 15 min"], "the empty budget is left out");

  const docs = byGroup.get("docs");
  assert.ok(docs !== undefined);
  assert.equal(docs.agents, 2);
  assert.equal(docs.budgeted, 1);
  assert.deepEqual(docs.default, { tokens: 15000, minutes: 8 });
  assert.deepEqual(docs.declared, ["15k tokens, 8 min", "as long as it takes"], "an unparsable budget is kept");

  // A tie goes to the larger budget, so the default is never the stricter of two.
  const tie = byGroup.get("tie");
  assert.ok(tie !== undefined);
  assert.equal(tie.agents, 4);
  assert.deepEqual(tie.default, { tokens: 30000, minutes: 15 });

  // A tie on tokens is settled by minutes.
  const dimension = byGroup.get("dimension");
  assert.ok(dimension !== undefined);
  assert.deepEqual(dimension.default, { tokens: 40000, minutes: 10 });

  // The max policy: the largest budget any agent of the group declares.
  const max = groupBudgetDefaults(fixture.agents, { policy: "max" });
  const maxByGroup = new Map(max.map((entry) => [entry.group, entry] as const));
  assert.deepEqual(maxByGroup.get("platform")?.default, { tokens: 60000, minutes: 20 });
  // The two dimensions may come from two different agents: the ceiling of `dimension` is the
  // 40k tokens of AGT-1014 and the 20 minutes of AGT-1013, a budget nobody declares.
  assert.deepEqual(maxByGroup.get("dimension")?.default, { tokens: 40000, minutes: 20 });
  assert.deepEqual(maxByGroup.get("tie")?.default, { tokens: 30000, minutes: 15 });
  assert.deepEqual(maxByGroup.get("testing")?.default, { tokens: 20000, minutes: 15 });
  for (const entry of max) assert.equal(entry.policy, "max");
  // The declared strings do not depend on the policy.
  assert.deepEqual(
    max.map((entry) => entry.declared),
    mode.map((entry) => entry.declared),
  );

  // A group none of whose agents declares a budget that parses has no default.
  const empty = groupBudgetDefaults([
    agentWith("", "empty"),
    agentWith("whenever it is done", "empty"),
    agentWith("10k tokens, 5 min", "one"),
  ]);
  assert.deepEqual(
    empty.map((entry) => [entry.group, entry.default]),
    [
      ["empty", null],
      ["one", { tokens: 10000, minutes: 5 }],
    ],
  );
  assert.equal(empty[0]?.budgeted, 0);

  // The group order does not depend on the order the agents are given in.
  const shuffled = [...fixture.agents].reverse();
  assert.deepEqual(groupBudgetDefaults(shuffled), mode);

  // A policy nobody names is refused rather than silently treated as the default.
  assert.throws(
    () => groupBudgetDefaults(fixture.agents, { policy: "median" as unknown as "mode" }),
    /unknown default policy "median"/,
  );
  assert.equal(FLEET_BUDGET_DEFAULT_POLICY, "mode");
  assert.deepEqual([...FLEET_BUDGET_POLICIES], ["mode", "max"]);
});

test("fleet: an agent over its group default is reported", () => {
  const fixture = budgetFixture();

  // The mode policy reports the outliers: AGT-1004 in both dimensions, AGT-1013 in minutes.
  const report: FleetBudgetReport = auditFleetBudgets(fixture);
  assert.equal(report.policy, "mode");
  assert.equal(report.ok, false);
  assert.equal(report.groups.length, 5);
  assert.deepEqual(
    report.overDefault.map((excess) => excess.agentId),
    ["AGT-1004", "AGT-1013"],
    "the agents over their group default, in registry order",
  );

  const delta = report.overDefault[0];
  assert.ok(delta !== undefined);
  assert.equal(delta.code, FLEET_BUDGET_ISSUE.exceedsGroupDefault);
  assert.equal(delta.group, "platform");
  assert.equal(delta.budget, "60k tokens, 20 min");
  assert.deepEqual(delta.amounts, { tokens: 60000, minutes: 20 });
  assert.deepEqual(delta.groupDefault, { tokens: 30000, minutes: 10 });
  assert.deepEqual(delta.over, ["tokens", "minutes"]);

  const minutesOnly = report.overDefault[1];
  assert.ok(minutesOnly !== undefined);
  assert.equal(minutesOnly.agentId, "AGT-1013");
  assert.equal(minutesOnly.group, "dimension");
  assert.deepEqual(minutesOnly.amounts, { tokens: 30000, minutes: 20 });
  assert.deepEqual(minutesOnly.groupDefault, { tokens: 40000, minutes: 10 });
  assert.deepEqual(minutesOnly.over, ["minutes"]);

  // The two agents whose budget the audit cannot read: one has none, one has a sentence.
  assert.deepEqual(
    report.missing.map((issue) => [issue.agentId, issue.group, issue.budget, issue.code]),
    [
      ["AGT-1006", "testing", "", FLEET_BUDGET_ISSUE.noBudget],
      ["AGT-1008", "docs", "as long as it takes", FLEET_BUDGET_ISSUE.invalidBudget],
    ],
  );
  assert.match(report.missing[0]?.message ?? "", /AGT-1006 in group testing declares no budget/);
  assert.match(report.missing[1]?.message ?? "", /"as long as it takes", which is not a budget/);

  // The max policy leaves nobody over the default: the default is the group's ceiling.
  const max = auditFleetBudgets(fixture, { policy: "max" });
  assert.deepEqual(max.overDefault, []);
  assert.equal(max.policy, "max");
  assert.equal(max.ok, false, "the two agents with no usable budget still fail the audit");
  assert.equal(max.missing.length, 2);

  // The rendered report: the header counts, one line per agent.
  const rendered = renderFleetBudgetReport(report);
  const lines = rendered.split("\n");
  assert.equal(lines.length, 5, rendered);
  assert.equal(lines[0], "fleet budget (mode): 2 agents over the group default, 2 agents with no usable budget");
  assert.equal(
    lines[1],
    "  AGT-1004 platform 60k tokens, 20 min: over the group default 30k tokens, 10 min (tokens, minutes)",
  );
  assert.equal(
    lines[2],
    "  AGT-1013 dimension 30k tokens, 20 min: over the group default 40k tokens, 10 min (minutes)",
  );
  assert.equal(lines[3], "  agent AGT-1006 in group testing declares no budget");
  assert.equal(
    lines[4],
    '  agent AGT-1008 in group docs declares "as long as it takes", which is not a budget',
  );

  // A registry whose budgets are all one budget per group reports nothing.
  const clean = auditFleetBudgets(loadRegistry());
  assert.equal(clean.ok, true);
  assert.equal(renderFleetBudgetReport(clean), "");
  // One agent over its group default is one line, and the singular reads "1 agent".
  const one = auditFleetBudgets(
    parseRegistry(
      JSON.stringify({
        generated_by: "tools/gen_registry.py",
        source: "docs/setu-plan/05-agents",
        count: 3,
        by_level: { "unit owner": 3 },
        by_group: { platform: 3 },
        agents: [agentWith("30k tokens, 10 min", "platform"), agentWith("30k tokens, 10 min", "platform"), agentWith("60k tokens, 20 min", "platform")].map(
          (agent, index) => ({ ...agent, id: `AGT-90${index + 1}0` }),
        ),
      }),
    ),
  );
  assert.equal(one.overDefault.length, 1);
  assert.equal(
    renderFleetBudgetReport(one).split("\n")[0],
    "fleet budget (mode): 1 agent over the group default, 0 agents with no usable budget",
  );

  // Determinism: the same registry answers the same report, and the report is not shared state.
  const again = auditFleetBudgets(fixture);
  assert.deepEqual(again, report);
  assert.notEqual(again, report);
  assert.deepEqual(
    auditFleetBudgets(fixture).overDefault.map((excess) => excess.agentId),
    ["AGT-1004", "AGT-1013"],
  );
});

test("fleet: checkBudget answers ok or over", () => {
  const fixture = budgetFixture();
  const delta = agentOf(fixture, "AGT-1004"); // 60k tokens, 20 min
  const alpha = agentOf(fixture, "AGT-1001"); // 30k tokens, 10 min
  const unbudgeted = agentOf(fixture, "AGT-1006"); // no budget
  const invalid = agentOf(fixture, "AGT-1008"); // "as long as it takes"

  // Inside the budget: ok, with the ceiling and what is left.
  const inside = checkBudget(alpha, { tokens: 12000, minutes: 4 });
  assert.equal(inside.ok, true);
  assert.equal(inside.agentId, "AGT-1001");
  assert.equal(inside.group, "platform");
  assert.deepEqual(inside.ceiling, { tokens: 30000, minutes: 10 });
  assert.deepEqual(inside.usage, { tokens: 12000, minutes: 4 });
  assert.deepEqual(inside.over, []);
  assert.deepEqual(inside.remaining, { tokens: 18000, minutes: 6 });
  assert.equal(inside.message, "");

  // Exactly the budget is inside it: an agent that has spent its budget is not over it.
  const spent = checkBudget(alpha, { tokens: 30000, minutes: 10 });
  assert.equal(spent.ok, true);
  assert.deepEqual(spent.over, []);
  assert.deepEqual(spent.remaining, { tokens: 0, minutes: 0 });

  // One token over, one minute over, and both.
  const oneToken = checkBudget(alpha, { tokens: 30001, minutes: 10 });
  assert.equal(oneToken.ok, false);
  assert.deepEqual(oneToken.over, ["tokens"]);
  assert.deepEqual(oneToken.remaining, { tokens: 0, minutes: 0 });
  assert.equal(
    oneToken.message,
    "agent AGT-1001 used 30001 tokens, 10 min against a budget of 30k tokens, 10 min: over tokens",
  );
  const oneMinute = checkBudget(alpha, { tokens: 30000, minutes: 11 });
  assert.equal(oneMinute.ok, false);
  assert.deepEqual(oneMinute.over, ["minutes"]);
  const both = checkBudget(delta, { tokens: 90000, minutes: 45 });
  assert.equal(both.ok, false);
  assert.deepEqual(both.over, ["tokens", "minutes"]);
  assert.equal(both.ceiling !== null && both.ceiling.tokens, 60000);

  // A dimension left out of the usage counts as 0.
  const tokensOnly = checkBudget(alpha, { tokens: 5000 });
  assert.deepEqual(tokensOnly.usage, { tokens: 5000, minutes: 0 });
  assert.equal(tokensOnly.ok, true);
  const minutesOnly = checkBudget(alpha, { minutes: 11 });
  assert.deepEqual(minutesOnly.usage, { tokens: 0, minutes: 11 });
  assert.deepEqual(minutesOnly.over, ["minutes"]);
  const nothing = checkBudget(alpha, {});
  assert.deepEqual(nothing.usage, { tokens: 0, minutes: 0 });
  assert.equal(nothing.ok, true);

  // The ceiling may be the group default: that is the claim "no unit owner exceeds its group
  // budget". AGT-1004's own budget is 60k tokens, but its group defaults to 30k.
  const ownBudget = checkBudget(delta, { tokens: 45000, minutes: 15 });
  assert.equal(ownBudget.ok, true, "45k is inside its own 60k budget");
  const groupDefault = groupBudgetDefault(groupBudgetDefaults(fixture.agents), "platform");
  assert.ok(groupDefault !== undefined && groupDefault !== null);
  const againstGroup = checkBudget(delta, { tokens: 45000, minutes: 15 }, groupDefault);
  assert.equal(againstGroup.ok, false, "45k is over the 30k group default");
  assert.deepEqual(againstGroup.over, ["tokens", "minutes"]);
  assert.deepEqual(againstGroup.ceiling, { tokens: 30000, minutes: 10 });
  assert.deepEqual(againstGroup.remaining, { tokens: 0, minutes: 0 });

  // An agent with no budget, or a budget that does not parse, has no ceiling: the verdict is ok
  // and it is the audit that reports the agent.
  for (const agent of [unbudgeted, invalid]) {
    const verdict = checkBudget(agent, { tokens: 999999, minutes: 999 });
    assert.equal(verdict.ok, true, `${agent.id} has no ceiling to be over`);
    assert.equal(verdict.ceiling, null);
    assert.equal(verdict.remaining, null);
    assert.deepEqual(verdict.over, []);
    assert.equal(verdict.message, "");
  }
  const unbudgetedAgainstGroup = checkBudget(unbudgeted, { tokens: 25000, minutes: 5 }, { tokens: 20000, minutes: 15 });
  assert.equal(unbudgetedAgainstGroup.ok, false, "a ceiling given by the caller is enforced");
  assert.deepEqual(unbudgetedAgainstGroup.over, ["tokens"]);

  // A usage that is not a finite number of at least 0 is a bug in the caller.
  assert.throws(() => checkBudget(alpha, { tokens: -1 }), /usage of tokens for agent AGT-1001 is -1/);
  assert.throws(() => checkBudget(alpha, { minutes: -0.5 }), /usage of minutes for agent AGT-1001 is -0.5/);
  assert.throws(() => checkBudget(alpha, { tokens: Number.NaN }), /usage of tokens for agent AGT-1001 is NaN/);
  assert.throws(() => checkBudget(alpha, { minutes: Number.POSITIVE_INFINITY }), /usage of minutes/);

  // Determinism and purity: the same call answers the same verdict, and the agent is not touched.
  const before = JSON.stringify(alpha);
  assert.deepEqual(checkBudget(alpha, { tokens: 30001, minutes: 10 }), oneToken);
  assert.notEqual(checkBudget(alpha, { tokens: 30001, minutes: 10 }), oneToken);
  assert.equal(JSON.stringify(alpha), before);
  assert.equal(delta.budget, "60k tokens, 20 min");
  assert.deepEqual(parseBudget(delta.budget), { tokens: 60000, minutes: 20 });
});
