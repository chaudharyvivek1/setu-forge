/** Setu Forge — the fleet budget: per-group defaults and enforcement (WP-135, "Fleet: per-group
 *  budget defaults and enforcement").
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet has three levels. One
 * orchestrator plans and assigns. Group leads own a folder of the documentation set or a stage
 * of the compiler. Unit owners own exactly one document, one pass, one diagnostic code or one
 * backend" and "The fleet is generated from the same data as the documents". `docs/setu-plan/
 * 09-process/agent-budget.md` (PROC-027) is the policy — "Default budgets per role and the
 * escalation path." `docs/setu-plan/06-verification/fleet-budget.md` (VER-055) is the claim this
 * module is the evidence for — "No unit owner exceeds its group budget." `docs/setu-plan/
 * 05-agents/fleet-budget-agent.md` (AGT-0104) is the agent that owns it: "Owns per-group budgets
 * and their enforcement."
 *
 * Every agent in `agents/registry.json` carries a `budget` string in the form
 * `"30k tokens, 10 min"` — the `Budget` row of its page in `docs/setu-plan/05-agents/`. This
 * module is the reader of that string. It does four things:
 *
 *   1. **parse** — `parseBudget("30k tokens, 10 min")` answers `{ tokens: 30000, minutes: 10 }`,
 *      and `null` for anything that is not a budget (an empty string, a sentence, a budget that
 *      names only one of the two dimensions). `formatBudget` writes the amounts back as the
 *      canonical string. The parse is total and pure: the same text always answers the same
 *      amounts.
 *   2. **the group default** — `groupBudgetDefaults(agents)` answers, for every group in the
 *      fleet, the budget that group's agents share. Two policies, both deterministic:
 *      `"mode"` (the default) is the budget the most agents of the group declare, and `"max"`
 *      is the largest budget any agent of the group declares. A tie under `"mode"` goes to the
 *      larger budget, so the default is never the stricter of two equally common budgets.
 *   3. **the audit** — `auditFleetBudgets(registry)` answers the report a reviewer reads: the
 *      default of every group, the agents whose budget exceeds their group's default, and the
 *      agents with no budget or with a budget that does not parse. `renderFleetBudgetReport`
 *      renders it as text, and the empty string when there is nothing to report.
 *   4. **enforcement** — `checkBudget(agent, usage)` answers `ok` or `over`, with the dimensions
 *      the usage went past (`tokens`, `minutes`) and what is left. An agent whose `budget`
 *      string does not parse has no ceiling to check against: the verdict is `ok` with
 *      `ceiling: null` and the audit is where that agent is reported.
 *
 * `docs/setu-plan/06-verification/fleet-budget.md`'s claim is "No unit owner exceeds its group
 * budget." The shipped registry makes that claim checkable: all 1,017 agents parse, all 24
 * groups carry one budget and one default, and no agent is over its group default under either
 * policy (a group whose agents all declare the same budget has no outlier by construction).
 * The fixtures in `tests/fixtures/fleet/budget/` carry the case the shipped registry cannot —
 * an agent over its group default, an agent with no budget and an agent whose budget does not
 * parse.
 *
 * Nothing here reads the filesystem: the module takes the registry or the agents it is given.
 */
import type { FleetAgent, FleetRegistry } from "./registry.js";

/** One budget, as the two numbers the plan's `Budget` row names: tokens and minutes. */
export interface BudgetAmounts {
  readonly tokens: number;
  readonly minutes: number;
}

/** The two dimensions a usage can go over. */
export type BudgetDimension = "tokens" | "minutes";

/** The dimensions, in the order every list of them is written. */
export const BUDGET_DIMENSIONS: readonly BudgetDimension[] = ["tokens", "minutes"];

/** How a group's default budget is chosen from the budgets its agents declare.
 *
 *  - `"mode"`: the budget the most agents of the group declare (the most common budget). A tie
 *    goes to the larger budget. This is the default policy, because it is the one that finds an
 *    outlier: an agent that declares more than its group usually needs is reported.
 *  - `"max"`: the group's ceiling — the largest tokens any agent of the group declares and the
 *    largest minutes any agent of the group declares, dimension by dimension. No agent of the
 *    group can exceed that default, so the report's `overDefault` list is always empty under
 *    `"max"`: the policy answers "what is this group's ceiling", not "who is out of line". The
 *    two dimensions may come from two different agents, so the default need not be a budget any
 *    single agent declares. */
export const FLEET_BUDGET_POLICIES: readonly BudgetDefaultPolicy[] = ["mode", "max"];

/** One default-budget policy. */
export type BudgetDefaultPolicy = "mode" | "max";

/** The policy `auditFleetBudgets` and `groupBudgetDefaults` use when the caller names none. */
export const FLEET_BUDGET_DEFAULT_POLICY: BudgetDefaultPolicy = "mode";

/** The issue codes the budget audit reports. A code is stable; the message beside it says which
 *  agent, which group and which budget. */
export const FLEET_BUDGET_ISSUE = {
  /** The agent's `budget` is the empty string: it declares no budget at all. */
  noBudget: "fleet-budget/no-budget",
  /** The agent's `budget` is not a budget: it does not read as `<n> tokens, <n> min`. */
  invalidBudget: "fleet-budget/invalid-budget",
  /** The agent's budget is larger than its group's default in at least one dimension. */
  exceedsGroupDefault: "fleet-budget/exceeds-group-default",
} as const;

/** One issue code of `FLEET_BUDGET_ISSUE`. */
export type FleetBudgetIssueCode = (typeof FLEET_BUDGET_ISSUE)[keyof typeof FLEET_BUDGET_ISSUE];

/** One agent the budget audit could not read a budget for: no budget at all, or a `budget`
 *  string that is not a budget. `agentId`, `group` and `budget` are always present. */
export interface FleetBudgetIssue {
  readonly code: FleetBudgetIssueCode;
  readonly message: string;
  readonly agentId?: string;
  readonly group?: string;
  readonly budget?: string;
}

/** The budget of one group: the default its agents share and what they declare. */
export interface GroupBudget {
  /** The group's name, as the registry's `group` field spells it. */
  readonly group: string;
  /** How many agents the group has. */
  readonly agents: number;
  /** How many of them declare a budget that parses. */
  readonly budgeted: number;
  /** The group's default budget, or `null` when no agent of the group declares a budget that
   *  parses. */
  readonly default: BudgetAmounts | null;
  /** The policy the default was chosen under. */
  readonly policy: BudgetDefaultPolicy;
  /** The distinct raw `budget` strings the group declares, sorted. The empty string (no budget)
   *  is left out; a string that does not parse is kept, because it is what the page says. */
  readonly declared: readonly string[];
}

/** The options `groupBudgetDefaults` and `auditFleetBudgets` take. */
export interface BudgetDefaultOptions {
  /** How a group's default is chosen. Default: `FLEET_BUDGET_DEFAULT_POLICY` (`"mode"`). */
  readonly policy?: BudgetDefaultPolicy;
}

/** One agent whose budget is larger than its group's default. `code` is always
 *  `FLEET_BUDGET_ISSUE.exceedsGroupDefault`. */
export interface BudgetExcess {
  readonly code: FleetBudgetIssueCode;
  readonly agentId: string;
  readonly group: string;
  /** The agent's own `budget` string, as the registry carries it. */
  readonly budget: string;
  readonly amounts: BudgetAmounts;
  readonly groupDefault: BudgetAmounts;
  /** The dimensions the agent is over its group's default in. */
  readonly over: readonly BudgetDimension[];
}

/** The report the budget audit answers. */
export interface FleetBudgetReport {
  readonly policy: BudgetDefaultPolicy;
  /** One entry per group, sorted by group name. */
  readonly groups: readonly GroupBudget[];
  /** The agents over their group's default, in registry order. */
  readonly overDefault: readonly BudgetExcess[];
  /** The agents with no budget or with a budget that does not parse, in registry order. */
  readonly missing: readonly FleetBudgetIssue[];
  /** True when no agent is over its group default and every agent declares a budget that
   *  parses. */
  readonly ok: boolean;
}

/** What an agent has used so far. A dimension left out counts as 0. */
export interface BudgetUsage {
  readonly tokens?: number;
  readonly minutes?: number;
}

/** The verdict of `checkBudget`: the usage is inside the ceiling, or it is over it in one or
 *  both dimensions. */
export interface BudgetVerdict {
  /** True when the usage is within the ceiling (or there is no ceiling to check against). */
  readonly ok: boolean;
  readonly agentId: string;
  readonly group: string;
  /** The ceiling the usage was checked against, or `null` when the agent's budget does not
   *  parse and the caller gave no ceiling. */
  readonly ceiling: BudgetAmounts | null;
  /** The usage with the missing dimension filled in as 0. */
  readonly usage: BudgetAmounts;
  /** The dimensions the usage went past, `tokens` before `minutes`. Empty when `ok`. */
  readonly over: readonly BudgetDimension[];
  /** What is left of the ceiling, dimension by dimension, floored at 0; `null` when there is no
   *  ceiling. */
  readonly remaining: BudgetAmounts | null;
  /** One line naming the agent, its usage and its ceiling; the empty string when `ok`. */
  readonly message: string;
}

/** The token multipliers the budget string may carry: `30k` is 30,000 and `1m` is 1,000,000. */
const TOKEN_MULTIPLIER: Readonly<Record<string, number>> = { "": 1, k: 1_000, m: 1_000_000 };

/**
 * A budget: `<n> tokens, <n> min` — the `Budget` row of an agent page, e.g. `"30k tokens, 10 min"`.
 *
 * The token count is a whole number with an optional `k` or `m` multiplier and the word `tokens`
 * or `token`. The time is a number and a unit — `min`, `mins`, `minute`, `minutes`, `h`, `hr`,
 * `hrs`, `hour`, `hours`. The two parts are separated by a comma, a semicolon, `and`, or just
 * whitespace. Case does not matter. Anything else — a budget with only one of the two
 * dimensions, a unit nobody names, a negative number — is not a budget.
 */
const BUDGET_PATTERN =
  /^(\d+(?:\.\d+)?)\s*([km])?\s*tokens?\s*(?:[,;]|\band\b)?\s*(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?|hr|h)$/i;

/** The multiplier a token count carries, or `null` when it names none. */
function tokenMultiplier(suffix: string): number | null {
  const key = suffix.toLowerCase();
  return TOKEN_MULTIPLIER[key] ?? null;
}

/** Read a budget string as its two numbers, or `null` when it is not a budget.
 *
 *  `parseBudget("30k tokens, 10 min")` is `{ tokens: 30000, minutes: 10 }`. The tokens are whole
 *  and at least 0; the minutes are at least 0 and may be fractional when the page wrote a
 *  fractional number. The parse reads the whole string: `"30k tokens, 10 min and a biscuit"` is
 *  not a budget. The empty string is not a budget — that is an agent that declares none, which
 *  the audit reports under `FLEET_BUDGET_ISSUE.noBudget`. */
export function parseBudget(text: string): BudgetAmounts | null {
  const match = BUDGET_PATTERN.exec(text.trim());
  if (match === null) return null;

  const tokensText = match[1];
  const suffix = match[2] ?? "";
  const minutesText = match[3];
  const unitText = match[4];
  if (tokensText === undefined || minutesText === undefined || unitText === undefined) return null;

  const multiplier = tokenMultiplier(suffix);
  if (multiplier === null) return null;

  const tokens = Number(tokensText) * multiplier;
  if (!Number.isFinite(tokens) || !Number.isInteger(tokens) || tokens < 0) return null;

  const raw = Number(minutesText);
  if (!Number.isFinite(raw) || raw < 0) return null;
  const minutes = unitText.toLowerCase().startsWith("h") ? raw * 60 : raw;
  if (!Number.isFinite(minutes)) return null;

  return { tokens, minutes };
}

/** Write the amounts back as the canonical budget string: `{ tokens: 30000, minutes: 10 }` is
 *  `"30k tokens, 10 min"`. A whole number of millions reads `m`, a whole number of thousands
 *  reads `k`, and anything else is written out in full. */
export function formatBudget(amounts: BudgetAmounts): string {
  const { tokens, minutes } = amounts;
  let tokenText: string;
  if (tokens >= 1_000_000 && tokens % 1_000_000 === 0) tokenText = `${tokens / 1_000_000}m`;
  else if (tokens >= 1_000 && tokens % 1_000 === 0) tokenText = `${tokens / 1_000}k`;
  else tokenText = `${tokens}`;
  return `${tokenText} tokens, ${minutes} min`;
}

/** The dimensions `actual` is larger than `ceiling` in, `tokens` before `minutes`. An empty list
 *  means the usage is within the ceiling: a usage exactly equal to the ceiling is inside it. */
export function budgetExceeds(actual: BudgetAmounts, ceiling: BudgetAmounts): readonly BudgetDimension[] {
  const over: BudgetDimension[] = [];
  if (actual.tokens > ceiling.tokens) over.push("tokens");
  if (actual.minutes > ceiling.minutes) over.push("minutes");
  return over;
}

/** Refuse a policy that is not one of the two the module names. */
function readPolicy(options: BudgetDefaultOptions): BudgetDefaultPolicy {
  const policy = options.policy ?? FLEET_BUDGET_DEFAULT_POLICY;
  if (!FLEET_BUDGET_POLICIES.includes(policy)) {
    throw new RangeError(
      `fleet budget: unknown default policy "${String(policy)}" (expected ${FLEET_BUDGET_POLICIES.join(" or ")})`,
    );
  }
  return policy;
}

/** The order the two policies compare budgets in: tokens first, then minutes. */
function compareAmounts(left: BudgetAmounts, right: BudgetAmounts): number {
  if (left.tokens !== right.tokens) return left.tokens - right.tokens;
  return left.minutes - right.minutes;
}

/** The key a set of amounts is counted under. */
function amountsKey(amounts: BudgetAmounts): string {
  return `${amounts.tokens}:${amounts.minutes}`;
}

/** One group while its default is being worked out. */
interface GroupTally {
  agents: number;
  budgeted: number;
  readonly counts: Map<string, { readonly amounts: BudgetAmounts; count: number }>;
  readonly declared: Set<string>;
}

/** The default of one group under one policy.
 *
 *  `"mode"` is the budget the most agents of the group declare; a tie goes to the larger budget,
 *  compared by tokens and then by minutes, so the answer is the same on every run and the
 *  default is never the stricter of two equally common budgets. `"max"` is the ceiling: the
 *  largest tokens declared and, separately, the largest minutes declared — no agent of the group
 *  is over it in either dimension. */
function chooseDefault(tally: GroupTally, policy: BudgetDefaultPolicy): BudgetAmounts | null {
  let best: BudgetAmounts | null = null;
  let bestCount = -1;
  // The counts are read in insertion order — the order the agents of the group appear in the
  // registry — and the comparison below is total on the two keys, so the winner does not depend
  // on that order.
  for (const entry of tally.counts.values()) {
    if (best === null) {
      best = entry.amounts;
      bestCount = entry.count;
      continue;
    }
    if (policy === "max") {
      best = {
        tokens: Math.max(best.tokens, entry.amounts.tokens),
        minutes: Math.max(best.minutes, entry.amounts.minutes),
      };
      continue;
    }
    if (entry.count > bestCount || (entry.count === bestCount && compareAmounts(entry.amounts, best) > 0)) {
      best = entry.amounts;
      bestCount = entry.count;
    }
  }
  return best;
}

/** The default budget of every group the agents belong to, sorted by group name.
 *
 *  The default is the budget the group's agents share: under the default `"mode"` policy the
 *  budget the most agents of the group declare (a tie goes to the larger budget), under `"max"`
 *  the group's ceiling — the largest tokens and the largest minutes any agent of the group
 *  declares. Agents are read in the order they are given and the answer is sorted by group, so
 *  the result does not depend on registry order. A group none of whose agents declares a budget
 *  that parses has `default: null`. */
export function groupBudgetDefaults(
  agents: readonly FleetAgent[],
  options: BudgetDefaultOptions = {},
): readonly GroupBudget[] {
  const policy = readPolicy(options);
  const tallies = new Map<string, GroupTally>();

  for (const agent of agents) {
    let tally = tallies.get(agent.group);
    if (tally === undefined) {
      tally = { agents: 0, budgeted: 0, counts: new Map(), declared: new Set() };
      tallies.set(agent.group, tally);
    }
    tally.agents += 1;
    const raw = agent.budget.trim();
    if (raw !== "") tally.declared.add(agent.budget);
    const amounts = parseBudget(agent.budget);
    if (amounts === null) continue;
    tally.budgeted += 1;
    const key = amountsKey(amounts);
    const seen = tally.counts.get(key);
    if (seen === undefined) tally.counts.set(key, { amounts, count: 1 });
    else seen.count += 1;
  }

  return [...tallies.keys()].sort().map((group) => {
    const tally = tallies.get(group);
    // `group` came out of the map's own keys, so the tally is always there.
    if (tally === undefined) throw new RangeError(`fleet budget: no tally for group "${group}"`);
    return {
      group,
      agents: tally.agents,
      budgeted: tally.budgeted,
      default: chooseDefault(tally, policy),
      policy,
      declared: [...tally.declared].sort(),
    };
  });
}

/** The default budget of one group, or `undefined` for a group no agent belongs to. */
export function groupBudgetDefault(
  defaults: readonly GroupBudget[],
  group: string,
): BudgetAmounts | null | undefined {
  const entry = defaults.find((candidate) => candidate.group === group);
  return entry === undefined ? undefined : entry.default;
}

/** Audit the fleet's budgets: the default of every group, the agents over their group's default
 *  and the agents that declare no budget or a budget that does not parse.
 *
 *  The report is built in registry order for `overDefault` and `missing`, and sorted by group
 *  name for `groups`. Nothing in it depends on the clock, on a random source or on the order of
 *  a `Set`, so two runs over the same registry answer the same report. */
export function auditFleetBudgets(
  registry: FleetRegistry,
  options: BudgetDefaultOptions = {},
): FleetBudgetReport {
  const policy = readPolicy(options);
  const groups = groupBudgetDefaults(registry.agents, { policy });
  const defaultsByGroup = new Map<string, BudgetAmounts | null>(
    groups.map((entry) => [entry.group, entry.default] as const),
  );

  const overDefault: BudgetExcess[] = [];
  const missing: FleetBudgetIssue[] = [];

  for (const agent of registry.agents) {
    const raw = agent.budget;
    const amounts = parseBudget(raw);
    if (amounts === null) {
      const blank = raw.trim() === "";
      missing.push({
        code: blank ? FLEET_BUDGET_ISSUE.noBudget : FLEET_BUDGET_ISSUE.invalidBudget,
        message: blank
          ? `agent ${agent.id} in group ${agent.group} declares no budget`
          : `agent ${agent.id} in group ${agent.group} declares "${raw}", which is not a budget`,
        agentId: agent.id,
        group: agent.group,
        budget: raw,
      });
      continue;
    }

    const groupDefault = defaultsByGroup.get(agent.group) ?? null;
    if (groupDefault === null) continue;
    const over = budgetExceeds(amounts, groupDefault);
    if (over.length === 0) continue;
    overDefault.push({
      code: FLEET_BUDGET_ISSUE.exceedsGroupDefault,
      agentId: agent.id,
      group: agent.group,
      budget: raw,
      amounts,
      groupDefault,
      over,
    });
  }

  return {
    policy,
    groups,
    overDefault,
    missing,
    ok: overDefault.length === 0 && missing.length === 0,
  };
}

/** Render the audit as the text a reviewer reads: one line per agent over its group default, one
 *  line per agent with no budget or a budget that does not parse. The empty string when the
 *  report is `ok`. */
export function renderFleetBudgetReport(report: FleetBudgetReport): string {
  if (report.ok) return "";
  const lines: string[] = [];
  const overCount = report.overDefault.length;
  const missingCount = report.missing.length;
  lines.push(
    `fleet budget (${report.policy}): ${overCount} agent${overCount === 1 ? "" : "s"} over the group default, ` +
      `${missingCount} agent${missingCount === 1 ? "" : "s"} with no usable budget`,
  );
  for (const excess of report.overDefault) {
    lines.push(
      `  ${excess.agentId} ${excess.group} ${excess.budget}: over the group default ` +
        `${formatBudget(excess.groupDefault)} (${excess.over.join(", ")})`,
    );
  }
  for (const issue of report.missing) {
    lines.push(`  ${issue.message}`);
  }
  return lines.join("\n");
}

/** Refuse a usage that is not a finite number of at least 0. */
function readUsageDimension(value: number | undefined, dimension: BudgetDimension, agentId: string): number {
  if (value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `fleet budget: usage of ${dimension} for agent ${agentId} is ${String(value)}; expected a finite number of at least 0`,
    );
  }
  return value;
}

/** Check an agent's usage against its budget: `ok`, or `over` with the dimensions it went past.
 *
 *  The ceiling is the agent's own `budget` string unless the caller passes one — the group
 *  default from `groupBudgetDefaults` or `auditFleetBudgets` is the ceiling that makes the
 *  claim "no unit owner exceeds its group budget" checkable. A dimension left out of `usage`
 *  counts as 0, and a usage exactly equal to the ceiling is inside it: an agent that has spent
 *  its whole budget is `ok` and has `remaining` 0.
 *
 *  An agent whose `budget` does not parse and for which the caller gave no ceiling has nothing
 *  to check against: the verdict is `ok` with `ceiling: null` and `remaining: null`, and the
 *  audit is where that agent is reported. A usage that is not a finite number of at least 0
 *  throws `RangeError` — that is a bug in the caller, not a verdict. */
export function checkBudget(
  agent: FleetAgent,
  usage: BudgetUsage,
  ceiling?: BudgetAmounts,
): BudgetVerdict {
  const used: BudgetAmounts = {
    tokens: readUsageDimension(usage.tokens, "tokens", agent.id),
    minutes: readUsageDimension(usage.minutes, "minutes", agent.id),
  };
  const limit = ceiling ?? parseBudget(agent.budget);

  if (limit === null) {
    return {
      ok: true,
      agentId: agent.id,
      group: agent.group,
      ceiling: null,
      usage: used,
      over: [],
      remaining: null,
      message: "",
    };
  }

  const over = budgetExceeds(used, limit);
  const remaining: BudgetAmounts = {
    tokens: Math.max(0, limit.tokens - used.tokens),
    minutes: Math.max(0, limit.minutes - used.minutes),
  };
  const ok = over.length === 0;
  return {
    ok,
    agentId: agent.id,
    group: agent.group,
    ceiling: limit,
    usage: used,
    over,
    remaining,
    message: ok
      ? ""
      : `agent ${agent.id} used ${formatBudget(used)} against a budget of ${formatBudget(limit)}: over ${over.join(", ")}`,
  };
}
