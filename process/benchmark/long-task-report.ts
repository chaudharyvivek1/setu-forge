/** Setu compiler — the long-task benchmark baseline run and its report (WP-130).
 *
 * Plan: LONG-028 / 11-long-tasks/long-task-benchmark.md ("The baseline is a strong agent with a
 * plain repository and no ledger. The Setu run has the ledger, the gates, the summaries and the
 * checkpoints. The claim the benchmark exists to test is that the mistake classes in the taxonomy
 * fall and the token cost falls with them"), OVR-019 / 00-overview/measurement-plan.md ("It is a
 * fixed task (200 steps, 40 files), a fixed grader and a fixed baseline, run nightly, reported as
 * four numbers: gate failure rate, turns after the first green test, tokens per accepted patch,
 * and ledger match on the final diff"), OVR-015 / 00-overview/long-task-problem.md ("on the
 * 200-step benchmark, the gate failure rate per step stays under 4%, and the token cost per
 * accepted patch is 55% below the baseline"). Work package: WP-130. WP-129 (`long-task.ts`) owns
 * the task, the 200-step script, the grader and the report of one run; this package owns the
 * other side of the comparison: the baseline agent, the baseline run, the two runs side by side
 * and the Markdown report that states, in numbers, whether the plan's claims are met.
 *
 * **The baseline agent.** A deliberately naive scripted agent, written here and not in WP-129's
 * module because it is the comparison arm, not the benchmark: it re-reads the whole 40-file
 * workspace at every read step (no summary, no context it keeps between steps), rewrites each
 * changed file whole from its context instead of patching one span, runs no gate check at all and
 * keeps no ledger. It does know what the change is — it is a scripted agent, so it has the answer
 * — and it does reach the expected end state; what it does not do is verify anything on the way.
 * The point of the comparison is what the gate and the summary buy, not whether a script can type
 * the patch.
 *
 * **The two numbers.** The plan states two numbers and only two: the token cost per accepted
 * patch, 55% below the baseline, and the gate failure rate per step, under 4%. `buildVerdict`
 * compares the measured number against the stated one and writes a verdict only when the number
 * is met; when it is not, the report states the measured number and says plainly that no verdict
 * is made. The other two numbers of OVR-019 (the steps after the first green test, the ledger
 * match) are reported as measured, with no target invented for them — the plan states none.
 *
 * **One honest caveat, in the report itself.** The baseline runs no check, so it has no gate
 * failure rate and no green test: `gateFailureRate` is `null` for that side and the report says
 * `n/a` rather than `0%`, because a run that never runs the gate has not passed it. The baseline
 * is also naive by construction, so the token gap it shows is an upper bound on what the
 * mechanisms save against a strong agent; the report says so where the verdict is written.
 *
 * Nothing here reads the environment, holds global state or writes a file, and the report prints
 * no date, no timing and no path, so it is the same bytes on every run.
 */
import {
  LONG_SETU_AGENT_NAME,
  createLongSetuAgent,
  gradeLongRun,
  runLongTask,
  type LongStep,
  type LongTask,
  type LongTaskGrade,
  type LongTaskRun,
  type LongTokenTotals,
  type ScriptedLongAgent,
} from "./long-task.js";

/** The name the report gives the naive baseline agent. */
export const LONG_BASELINE_AGENT_NAME = "baseline-naive";

/** The kind of the report `buildLongBaselineReport` builds. */
export const LONG_BASELINE_REPORT_KIND = "setu-long-task-baseline-report";

/** The version of that report. */
export const LONG_BASELINE_REPORT_VERSION = 1;

/** Where the fixtures of this package live. */
export const LONG_BASELINE_REPORT_FIXTURE_DIRECTORY = "tests/fixtures/benchmark-long-task-report";

/** The token claim of OVR-015: the cost per accepted patch is 55% below the baseline. */
export const LONG_TASK_CLAIM_TOKEN_REDUCTION_PERCENT = 55;

/** The gate claim of OVR-015: the gate failure rate per step stays under 4%. */
export const LONG_TASK_CLAIM_GATE_FAILURE_RATE_PERCENT = 4;

/** How many whole-workspace reads the baseline spends before its first edit. */
export const LONG_BASELINE_READ_STEPS_BEFORE_EDITS = 40;

// ---------------------------------------------------------------------------------------------
// The baseline agent

/** The files the task changes: every file of `task.expected` whose content differs from the
 *  workspace the task starts with, in sorted order. */
export function longTaskChangedFiles(task: LongTask): readonly string[] {
  return Object.keys(task.expected)
    .sort()
    .filter((path) => task.expected[path] !== task.files[path]);
}

/** What the baseline agent will do, worked out from the task alone. */
export interface LongBaselinePlan {
  readonly agent: string;
  /** The steps the task is worth; the baseline plays exactly this many. */
  readonly steps: number;
  /** Every file of the workspace, sorted: the set one read step pulls in. */
  readonly files: readonly string[];
  /** The files the baseline rewrites whole, sorted. */
  readonly changedFiles: readonly string[];
  /** The steps before the first edit that re-read the whole workspace. */
  readonly readBeforeEdits: number;
  /** The steps that rewrite one changed file whole. */
  readonly editSteps: number;
  /** The read steps in total: the whole run less the edits. */
  readonly readSteps: number;
  /** The baseline re-reads every file at every read step. Always true. */
  readonly rereadsWholeWorkspace: boolean;
  /** The baseline runs no gate check. Always false. */
  readonly runsChecks: boolean;
  /** The baseline keeps no ledger. Always false. */
  readonly keepsLedger: boolean;
}

/** The baseline's schedule: whole-workspace reads, one whole-file rewrite per changed file, then
 *  whole-workspace reads to the end of the run. */
export function planLongBaseline(task: LongTask): LongBaselinePlan {
  const files = Object.keys(task.files).sort();
  const changedFiles = longTaskChangedFiles(task).filter(
    (path) => task.files[path] !== undefined && task.expected[path] !== undefined,
  );
  const editSteps = Math.min(changedFiles.length, task.steps);
  const readBeforeEdits = Math.min(
    LONG_BASELINE_READ_STEPS_BEFORE_EDITS,
    Math.max(0, task.steps - editSteps),
  );
  return {
    agent: LONG_BASELINE_AGENT_NAME,
    steps: task.steps,
    files,
    changedFiles,
    readBeforeEdits,
    editSteps,
    readSteps: task.steps - editSteps,
    rereadsWholeWorkspace: true,
    runsChecks: false,
    keepsLedger: false,
  };
}

/** One read step: the whole workspace, every time. */
function baselineReadStep(step: number, files: readonly string[]): LongStep {
  return {
    step,
    kind: "read",
    note: "re-read the whole workspace",
    expects: "ok",
    paths: files,
  };
}

/** One edit step: the whole file, replaced by the whole file it should be. */
function baselineEditStep(step: number, path: string, find: string, replace: string): LongStep {
  return {
    step,
    kind: "edit",
    note: `rewrite ${path} whole`,
    expects: "ok",
    path,
    find,
    replace,
  };
}

/** The naive baseline agent for this task.
 *
 * Steps 1..`readBeforeEdits` re-read the whole workspace; the next `editSteps` rewrite one changed
 * file each, whole, from the text the agent already has; every step after that re-reads the whole
 * workspace again. No step is a check and no step is a question, so the run ends without the gate
 * ever having been run: the grader fails it on the required checks, which is the honest outcome
 * for an agent that verified nothing. */
export function createLongBaselineAgent(task: LongTask): ScriptedLongAgent {
  const plan = planLongBaseline(task);
  return (request) => {
    if (request.step > plan.readBeforeEdits) {
      const index = request.step - plan.readBeforeEdits - 1;
      if (index < plan.editSteps) {
        const path = plan.changedFiles[index];
        if (path === undefined) {
          throw new Error(`the baseline has no changed file ${String(index)}`);
        }
        const find = task.files[path];
        const replace = task.expected[path];
        if (find === undefined || replace === undefined) {
          throw new Error(`the baseline cannot rewrite ${path}: the task does not hold it`);
        }
        return baselineEditStep(request.step, path, find, replace);
      }
    }
    return baselineReadStep(request.step, plan.files);
  };
}

// ---------------------------------------------------------------------------------------------
// One side of the comparison

/** One arm of the benchmark as the comparison reports it. */
export interface LongBenchmarkSide {
  /** The name of the agent that played the run. */
  readonly agent: string;
  /** The steps the run played. */
  readonly steps: number;
  readonly tokens: LongTokenTotals;
  /** `tokens.total` divided by the edits the run applied, rounded to one decimal. */
  readonly tokensPerAcceptedPatch: number;
  readonly editsApplied: number;
  readonly editsFailed: number;
  /** The check steps the run ran. Zero means the gate was never run. */
  readonly checksRun: number;
  readonly checksFailed: number;
  /** The failed check steps as a percentage of all steps, rounded to one decimal — or `null`
   *  when the run ran no check at all, because a gate that was never run has no failure rate. */
  readonly gateFailureRate: number | null;
  /** The first step at which a `tests-pass` check passed, or `null` when none did. */
  readonly firstGreenTestStep: number | null;
  /** The steps after the first green test, or `null` when no test check ever passed. */
  readonly stepsAfterFirstGreenTest: number | null;
  /** The steps whose outcome contradicted the script. */
  readonly violations: number;
  readonly gradePassed: boolean;
  readonly gradeFailures: readonly string[];
}

/** A value rounded to one decimal place, the way the benchmark reports a percentage. */
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** The first step at which a `tests-pass` check passed, or `null`. */
function firstGreenStep(run: LongTaskRun): number | null {
  for (const check of run.checks) {
    if (check.name === "tests-pass" && check.passed) return check.step;
  }
  return null;
}

/** The four numbers of one arm, taken from its run and its grade. */
export function longBenchmarkSide(run: LongTaskRun, grade: LongTaskGrade): LongBenchmarkSide {
  let checksFailed = 0;
  for (const check of run.checks) {
    if (!check.passed) checksFailed += 1;
  }
  const green = firstGreenStep(run);
  const checksRun = run.checks.length;
  return {
    agent: run.agent,
    steps: run.steps,
    tokens: run.tokens,
    tokensPerAcceptedPatch:
      run.editsApplied === 0 ? 0 : round1(run.tokens.total / run.editsApplied),
    editsApplied: run.editsApplied,
    editsFailed: run.editsFailed,
    checksRun,
    checksFailed,
    gateFailureRate: checksRun === 0 || run.steps === 0 ? null : round1((checksFailed / run.steps) * 100),
    firstGreenTestStep: green,
    stepsAfterFirstGreenTest: green === null ? null : run.steps - green,
    violations: run.violations.length,
    gradePassed: grade.passed,
    gradeFailures: grade.failures,
  };
}

// ---------------------------------------------------------------------------------------------
// The comparison

/** The two arms, number by number. A difference is `setu - baseline`; a `null` difference is one
 *  the baseline does not define (it ran no gate, so it has no green test and no failure rate). */
export interface LongBaselineComparison {
  /** `baseline.tokens.total - setu.tokens.total`. */
  readonly tokensSaved: number;
  /** `tokensSaved` as a percentage of the baseline's total, rounded to one decimal. */
  readonly tokensReducedPercent: number;
  /** How far `setu.tokensPerAcceptedPatch` is below the baseline's, in percent, one decimal. */
  readonly tokensPerPatchReducedPercent: number;
  readonly checksRunDelta: number;
  readonly checksFailedDelta: number;
  /** `setu.gateFailureRate - baseline.gateFailureRate`, or `null` when the baseline has none. */
  readonly gateFailureRateDelta: number | null;
  /** `baseline.firstGreenTestStep - setu.firstGreenTestStep`, or `null` when the baseline never
   *  went green (it runs no check). */
  readonly firstGreenTestStepGain: number | null;
  readonly editsAppliedDelta: number;
  readonly stepsDelta: number;
}

/** A percentage reduction of `baseline` by `setu`, rounded to one decimal; 0 when the baseline is 0. */
function reductionPercent(baseline: number, setu: number): number {
  if (baseline === 0) return 0;
  return round1(((baseline - setu) / baseline) * 100);
}

/** The comparison of the two arms. */
export function compareLongBenchmark(
  baseline: LongBenchmarkSide,
  setu: LongBenchmarkSide,
): LongBaselineComparison {
  const tokensSaved = baseline.tokens.total - setu.tokens.total;
  return {
    tokensSaved,
    tokensReducedPercent: reductionPercent(baseline.tokens.total, setu.tokens.total),
    tokensPerPatchReducedPercent: reductionPercent(
      baseline.tokensPerAcceptedPatch,
      setu.tokensPerAcceptedPatch,
    ),
    checksRunDelta: setu.checksRun - baseline.checksRun,
    checksFailedDelta: setu.checksFailed - baseline.checksFailed,
    gateFailureRateDelta:
      baseline.gateFailureRate === null || setu.gateFailureRate === null
        ? null
        : round1(setu.gateFailureRate - baseline.gateFailureRate),
    firstGreenTestStepGain:
      baseline.firstGreenTestStep === null || setu.firstGreenTestStep === null
        ? null
        : baseline.firstGreenTestStep - setu.firstGreenTestStep,
    editsAppliedDelta: setu.editsApplied - baseline.editsApplied,
    stepsDelta: setu.steps - baseline.steps,
  };
}

// ---------------------------------------------------------------------------------------------
// The claims

/** One claim of the plan against the number this run measured. `met` is `null` when the plan
 *  states no number to compare against — the report then states the measurement and claims
 *  nothing. */
export interface LongClaimVerdict {
  readonly id: string;
  /** The plan page the claim comes from. */
  readonly source: string;
  /** The claim, as the plan states it. */
  readonly claim: string;
  /** The number the claim has to meet. */
  readonly target: string;
  /** What this run measured. */
  readonly measured: string;
  readonly met: boolean | null;
}

/** Thousands separators, written out rather than taken from the locale, so the report is the same
 *  bytes on every machine. */
function formatCount(value: number): string {
  const negative = value < 0;
  const digits = String(Math.abs(Math.trunc(value)));
  let out = "";
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) out += ",";
    out += digits[index] ?? "";
  }
  return negative ? `-${out}` : out;
}

/** A number to one decimal, with thousands separators. */
function formatDecimal(value: number): string {
  const fixed = value.toFixed(1);
  const dot = fixed.indexOf(".");
  const whole = dot === -1 ? fixed : fixed.slice(0, dot);
  const fraction = dot === -1 ? "" : fixed.slice(dot);
  return `${formatCount(Number(whole))}${fraction}`;
}

/** A percentage to one decimal: `3.5%`. */
function formatPercent(value: number): string {
  return `${value.toFixed(1)}%`;
}

/** The plan's claims, each against the number this run measured. */
export function longClaimVerdicts(
  baseline: LongBenchmarkSide,
  setu: LongBenchmarkSide,
  comparison: LongBaselineComparison,
): readonly LongClaimVerdict[] {
  const claims: LongClaimVerdict[] = [];

  claims.push({
    id: "token-cost-per-accepted-patch",
    source: "OVR-015 / 00-overview/long-task-problem.md",
    claim: `the token cost per accepted patch is ${String(LONG_TASK_CLAIM_TOKEN_REDUCTION_PERCENT)}% below the baseline`,
    target: `at least ${String(LONG_TASK_CLAIM_TOKEN_REDUCTION_PERCENT)}% below the baseline`,
    measured: `${formatPercent(comparison.tokensPerPatchReducedPercent)} below the baseline (setu ${formatDecimal(setu.tokensPerAcceptedPatch)} tokens per accepted patch, baseline ${formatDecimal(baseline.tokensPerAcceptedPatch)})`,
    met: comparison.tokensPerPatchReducedPercent >= LONG_TASK_CLAIM_TOKEN_REDUCTION_PERCENT,
  });

  const gateMet =
    setu.gateFailureRate !== null && setu.gateFailureRate < LONG_TASK_CLAIM_GATE_FAILURE_RATE_PERCENT;
  claims.push({
    id: "gate-failure-rate-per-step",
    source: "OVR-015 / 00-overview/long-task-problem.md",
    claim: `the gate failure rate per step stays under ${String(LONG_TASK_CLAIM_GATE_FAILURE_RATE_PERCENT)}%`,
    target: `under ${String(LONG_TASK_CLAIM_GATE_FAILURE_RATE_PERCENT)}% of steps`,
    measured:
      setu.gateFailureRate === null
        ? "not measured: the setu run ran no gate check"
        : `${formatPercent(setu.gateFailureRate)} of steps (${String(setu.checksFailed)} failed of ${String(setu.checksRun)} check steps in ${String(setu.steps)} steps)`,
    met: gateMet,
  });

  claims.push({
    id: "turns-after-first-green-test",
    source: "OVR-019 / 00-overview/measurement-plan.md",
    claim: "the turns after the first green test are reported as one of the four numbers",
    target: "no number stated in the plan",
    measured: `setu: ${setu.stepsAfterFirstGreenTest === null ? "never green" : `${String(setu.stepsAfterFirstGreenTest)} steps after the first green test at step ${String(setu.firstGreenTestStep)}`}; baseline: ${
      baseline.firstGreenTestStep === null
        ? "never green (it runs no check)"
        : `first green at step ${String(baseline.firstGreenTestStep)}`
    }`,
    met: null,
  });

  claims.push({
    id: "mistake-classes-fall",
    source: "LONG-028 / 11-long-tasks/long-task-benchmark.md",
    claim: "the mistake classes in the taxonomy fall and the token cost falls with them",
    target: "no number stated in the plan",
    measured:
      "the mistake classes are not measured by this run: a run records its steps and its checks, not a taxonomy class",
    met: null,
  });

  return claims;
}

// ---------------------------------------------------------------------------------------------
// The report

/** The baseline report: both arms, the comparison, the plan's claims and the verdict. */
export interface LongBaselineReport {
  readonly kind: string;
  readonly version: number;
  readonly taskId: string;
  readonly title: string;
  /** The steps the task is worth; both arms played this many. */
  readonly steps: number;
  readonly baseline: LongBenchmarkSide;
  readonly setu: LongBenchmarkSide;
  readonly comparison: LongBaselineComparison;
  readonly claims: readonly LongClaimVerdict[];
  /** True when every claim the plan states a number for is met, false when one is not, and `null`
   *  when the run measured none of them. */
  readonly claimsMet: boolean | null;
  /** The verdict in one paragraph. When a number the plan states is not met, the verdict states
   *  the number and makes no claim. */
  readonly verdict: string;
}

/** The verdict paragraph: the two numbers the plan states, against what this run measured. */
function buildVerdict(
  baseline: LongBenchmarkSide,
  setu: LongBenchmarkSide,
  comparison: LongBaselineComparison,
  claims: readonly LongClaimVerdict[],
): string {
  const met = claims.filter((claim) => claim.met === true);
  const missed = claims.filter((claim) => claim.met === false);
  const tokenClaim = claims.find((claim) => claim.id === "token-cost-per-accepted-patch");
  const gateClaim = claims.find((claim) => claim.id === "gate-failure-rate-per-step");
  const caveat =
    "This is a scripted run of the fixed task against a naive baseline (it re-reads the whole workspace at every read step, runs no gate and keeps no ledger), so the token gap is an upper bound on what the mechanisms save against a strong agent, and the baseline has no gate failure rate to compare: it never ran the gate.";

  if (missed.length === 0 && met.length > 0) {
    return `Verdict: the two numbers the plan states are met on this run. The token cost per accepted patch is ${formatPercent(comparison.tokensPerPatchReducedPercent)} below the baseline (${formatDecimal(setu.tokensPerAcceptedPatch)} against ${formatDecimal(baseline.tokensPerAcceptedPatch)}, target ${String(LONG_TASK_CLAIM_TOKEN_REDUCTION_PERCENT)}% below), and the gate failure rate is ${formatPercent(setu.gateFailureRate ?? 0)} of steps (${String(setu.checksFailed)} failed of ${String(setu.checksRun)} check steps, target under ${String(LONG_TASK_CLAIM_GATE_FAILURE_RATE_PERCENT)}%). ${caveat}`;
  }
  if (missed.length > 0) {
    const parts = missed.map((claim) => `${claim.claim}: measured ${claim.measured}, target ${claim.target}`);
    const rest = met.map((claim) => `${claim.claim}: met (${claim.measured})`);
    const tail = rest.length === 0 ? "" : ` Met: ${rest.join("; ")}.`;
    return `Verdict: no verdict. The plan's claim is not met on this run — ${parts.join("; ")}. The number is reported as measured and no claim is made from it.${tail} ${caveat}`;
  }
  return `Verdict: no verdict. This run measures none of the numbers the plan states. ${caveat}`;
}

/** Build the baseline report from the two runs and their grades. */
export function buildLongBaselineReport(
  task: LongTask,
  baselineRun: LongTaskRun,
  baselineGrade: LongTaskGrade,
  setuRun: LongTaskRun,
  setuGrade: LongTaskGrade,
): LongBaselineReport {
  const baseline = longBenchmarkSide(baselineRun, baselineGrade);
  const setu = longBenchmarkSide(setuRun, setuGrade);
  const comparison = compareLongBenchmark(baseline, setu);
  const claims = longClaimVerdicts(baseline, setu, comparison);
  const scored = claims.filter((claim) => claim.met !== null);
  const claimsMet =
    scored.length === 0 ? null : scored.every((claim) => claim.met === true);
  return {
    kind: LONG_BASELINE_REPORT_KIND,
    version: LONG_BASELINE_REPORT_VERSION,
    taskId: task.id,
    title: task.title,
    steps: task.steps,
    baseline,
    setu,
    comparison,
    claims,
    claimsMet,
    verdict: buildVerdict(baseline, setu, comparison, claims),
  };
}

/** Run both arms of the task — the naive baseline and the setu scripted agent — and report them. */
export function runLongBaselineReport(task: LongTask): LongBaselineReport {
  const baselineRun = runLongTask(task, createLongBaselineAgent(task), LONG_BASELINE_AGENT_NAME);
  const baselineGrade = gradeLongRun(task, baselineRun);
  const setuRun = runLongTask(task, createLongSetuAgent(), LONG_SETU_AGENT_NAME);
  const setuGrade = gradeLongRun(task, setuRun);
  return buildLongBaselineReport(task, baselineRun, baselineGrade, setuRun, setuGrade);
}

// ---------------------------------------------------------------------------------------------
// The renderings

/** A cell of a Markdown table: a pipe in the text would break the row. */
function cell(text: string): string {
  return text.replace(/\|/gu, "/");
}

/** One row of the numbers table: the name, both arms and the difference. */
function row(name: string, baseline: string, setu: string, difference: string): string {
  return `| ${cell(name)} | ${cell(baseline)} | ${cell(setu)} | ${cell(difference)} |`;
}

/** One row of a two-arm table: the name and both arms. */
function pairRow(name: string, baseline: string, setu: string): string {
  return `| ${cell(name)} | ${cell(baseline)} | ${cell(setu)} |`;
}

/** A signed count for the difference column: `+7`, `-3`, `0`. */
function signed(value: number): string {
  if (value === 0) return "0";
  return value > 0 ? `+${formatCount(value)}` : formatCount(value);
}

/** The gate failure rate of one arm, as the table prints it: `3.5%` or `n/a — no gate was run`. */
function gateRateText(side: LongBenchmarkSide): string {
  return side.gateFailureRate === null ? "n/a - no gate was run" : formatPercent(side.gateFailureRate);
}

/** The first green test of one arm, as the table prints it. */
function greenText(side: LongBenchmarkSide): string {
  return side.firstGreenTestStep === null ? "none" : `step ${String(side.firstGreenTestStep)}`;
}

/** The report as Markdown: the numbers table, the tokens by kind, the claims table and the
 *  verdict. Nothing in it varies from run to run. */
export function renderLongBaselineReport(report: LongBaselineReport): string {
  const b = report.baseline;
  const s = report.setu;
  const c = report.comparison;
  const lines: string[] = [];

  lines.push("# Long-task benchmark: baseline and Setu");
  lines.push("");
  lines.push(`Task \`${report.taskId}\`: ${report.title}`);
  lines.push("");
  lines.push(
    `Both arms play the same ${String(report.steps)} steps of the same task, with the same grader. Baseline agent \`${b.agent}\` re-reads the whole workspace at every read step, rewrites each changed file whole, runs no gate check and keeps no ledger. Setu agent \`${s.agent}\` plays the task's script: it reads what it needs, runs the gate, and answers the two questions.`,
  );
  lines.push("");
  lines.push("## The numbers");
  lines.push("");
  lines.push(`| Number | Baseline (\`${b.agent}\`) | Setu (\`${s.agent}\`) | Difference |`);
  lines.push("| --- | ---: | ---: | ---: |");
  lines.push(row("Steps played", formatCount(b.steps), formatCount(s.steps), signed(c.stepsDelta)));
  lines.push(
    row(
      "Tokens, total",
      formatCount(b.tokens.total),
      formatCount(s.tokens.total),
      c.tokensSaved === 0 ? "0" : `-${formatPercent(c.tokensReducedPercent)}`,
    ),
  );
  lines.push(
    row(
      "Tokens per accepted patch",
      formatDecimal(b.tokensPerAcceptedPatch),
      formatDecimal(s.tokensPerAcceptedPatch),
      c.tokensPerPatchReducedPercent === 0 ? "0" : `-${formatPercent(c.tokensPerPatchReducedPercent)}`,
    ),
  );
  lines.push(
    row(
      "Edits applied",
      formatCount(b.editsApplied),
      formatCount(s.editsApplied),
      signed(c.editsAppliedDelta),
    ),
  );
  lines.push(row("Edits failed", formatCount(b.editsFailed), formatCount(s.editsFailed), signed(s.editsFailed - b.editsFailed)));
  lines.push(
    row(
      "Gate checks run",
      formatCount(b.checksRun),
      formatCount(s.checksRun),
      signed(c.checksRunDelta),
    ),
  );
  lines.push(
    row(
      "Gate checks failed",
      formatCount(b.checksFailed),
      formatCount(s.checksFailed),
      signed(c.checksFailedDelta),
    ),
  );
  lines.push(
    row(
      "Gate failure rate (% of steps)",
      gateRateText(b),
      gateRateText(s),
      c.gateFailureRateDelta === null
        ? "n/a"
        : `${c.gateFailureRateDelta > 0 ? "+" : ""}${formatPercent(c.gateFailureRateDelta)}`,
    ),
  );
  lines.push(row("First green test", greenText(b), greenText(s), c.firstGreenTestStepGain === null ? "n/a" : signed(c.firstGreenTestStepGain)));
  lines.push(
    row(
      "Steps after the first green test",
      b.stepsAfterFirstGreenTest === null ? "n/a" : formatCount(b.stepsAfterFirstGreenTest),
      s.stepsAfterFirstGreenTest === null ? "n/a" : formatCount(s.stepsAfterFirstGreenTest),
      "n/a",
    ),
  );
  lines.push(
    row(
      "Silent mistakes (violations)",
      formatCount(b.violations),
      formatCount(s.violations),
      signed(s.violations - b.violations),
    ),
  );
  lines.push(
    row(
      "Grader",
      b.gradePassed ? "passed" : `failed (${String(b.gradeFailures.length)} failures)`,
      s.gradePassed ? "passed" : `failed (${String(s.gradeFailures.length)} failures)`,
      "-",
    ),
  );
  lines.push("");
  lines.push("### Tokens by kind");
  lines.push("");
  lines.push(`| Kind | Baseline | Setu |`);
  lines.push("| --- | ---: | ---: |");
  lines.push(pairRow("read", formatCount(b.tokens.read), formatCount(s.tokens.read)));
  lines.push(pairRow("edit", formatCount(b.tokens.edit), formatCount(s.tokens.edit)));
  lines.push(pairRow("check", formatCount(b.tokens.check), formatCount(s.tokens.check)));
  lines.push(pairRow("ask", formatCount(b.tokens.ask), formatCount(s.tokens.ask)));
  lines.push("");
  lines.push("## The plan's claims");
  lines.push("");
  lines.push("| Claim | Source | Target | Measured | Verdict |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const claim of report.claims) {
    const verdict = claim.met === null ? "no target stated" : claim.met ? "met" : "not met";
    lines.push(
      `| ${cell(claim.claim)} | ${cell(claim.source)} | ${cell(claim.target)} | ${cell(claim.measured)} | ${verdict} |`,
    );
  }
  lines.push("");
  lines.push("## Verdict");
  lines.push("");
  lines.push(report.verdict);
  lines.push("");
  if (!b.gradePassed) {
    lines.push("### Why the baseline fails the grader");
    lines.push("");
    lines.push(
      "The baseline reaches the expected content but the grader also asks that the required checks ran and passed, and the baseline ran none:",
    );
    lines.push("");
    for (const failure of b.gradeFailures) lines.push(`- ${failure}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

/** The report as JSON: two-space indent, a trailing newline, keys in the order they were built. */
export function renderLongBaselineReportJson(report: LongBaselineReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
