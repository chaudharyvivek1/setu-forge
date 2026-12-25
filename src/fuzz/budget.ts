/** Setu compiler — the fuzzing budget (WP-100: "differential fuzzer and 10k programs a week").
 *
 * The plan states the budget as a rate: 10,000 generated programs a week. That is a number of
 * programs to run, not a constant baked into the fuzzer, so this module turns the weekly figure
 * into the count a single run should use:
 *
 *   - `WEEKLY_PROGRAM_BUDGET` is the figure the plan names: 10,000;
 *   - `budgetPlan(weekly, days)` splits it over the days of a week, as evenly as whole programs
 *     allow, and the day counts add back up to the weekly figure exactly — nothing is rounded
 *     away and nothing is double counted;
 *   - `countForDay(plan, dayIndex)` is the count for one day's run.
 *
 * A run then reports what it actually did (`FuzzReport.programs`, `.ran`, `.diverged`,
 * `.elapsedMs`), so a week of runs can be summed against the budget: `sumCounts(plans)` and
 * `budgetUsed(counts)` are the two ends of that.
 *
 * The budget is a *count*, not a time: how long 10,000 programs take depends on the machine and
 * on the two backends, and a report carries the measured time so a caller can see it rather than
 * guess it.
 *
 * Plan: WP-100 (differential fuzzer and 10k programs a week).
 */

/** The weekly figure the plan names: 10,000 generated programs a week. */
export const WEEKLY_PROGRAM_BUDGET = 10_000;

/** The days in the week the budget is spread over. */
export const DAYS_PER_WEEK = 7;

/** One week's budget split over its days. */
export interface BudgetPlan {
  /** The weekly figure the plan was made for. */
  readonly weekly: number;
  /** How many days it is split over. */
  readonly days: number;
  /** The whole number of programs every day gets. */
  readonly perDay: number;
  /** How many days get one extra program, so the day counts add up to `weekly` exactly. */
  readonly remainder: number;
  /** The count of each day, in day order. Its sum is `weekly`. */
  readonly dayCounts: readonly number[];
}

/** Split `weekly` programs over `days` days as evenly as whole programs allow.
 *
 * The day counts are `perDay + 1` for the first `remainder` days and `perDay` for the rest, so
 * they sum to `weekly` exactly. 10,000 over 7 days is 1428 a day plus one extra on four days. */
export function budgetPlan(
  weekly: number = WEEKLY_PROGRAM_BUDGET,
  days: number = DAYS_PER_WEEK,
): BudgetPlan {
  if (!Number.isInteger(weekly) || weekly < 0) {
    throw new RangeError(`weekly must be an integer >= 0, got ${String(weekly)}`);
  }
  if (!Number.isInteger(days) || days < 1) {
    throw new RangeError(`days must be an integer >= 1, got ${String(days)}`);
  }
  const perDay = Math.floor(weekly / days);
  const remainder = weekly - perDay * days;
  const dayCounts: number[] = [];
  for (let day = 0; day < days; day++) dayCounts.push(perDay + (day < remainder ? 1 : 0));
  return { weekly, days, perDay, remainder, dayCounts };
}

/** The count of one day's run. `dayIndex` is 0-based; the last day repeats for a larger index. */
export function countForDay(plan: BudgetPlan, dayIndex: number): number {
  if (dayIndex < 0) throw new RangeError(`dayIndex must be >= 0, got ${String(dayIndex)}`);
  const last = plan.dayCounts[plan.dayCounts.length - 1];
  if (last === undefined) throw new RangeError("the plan has no days");
  return plan.dayCounts[dayIndex] ?? last;
}

/** The total of a list of run counts. */
export function sumCounts(counts: readonly number[]): number {
  return counts.reduce((total, count) => total + count, 0);
}

/** True when `counts` fits inside the budget: its total is at most `weekly`. */
export function withinBudget(counts: readonly number[], weekly: number = WEEKLY_PROGRAM_BUDGET): boolean {
  return sumCounts(counts) <= weekly;
}

/** How much of the budget is left after the given run counts. */
export function remainingBudget(
  counts: readonly number[],
  weekly: number = WEEKLY_PROGRAM_BUDGET,
): number {
  return weekly - sumCounts(counts);
}
