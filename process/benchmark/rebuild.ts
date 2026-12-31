/** Setu compiler — the incremental rebuild benchmark and the 200 ms gate (WP-067).
 *
 * Plan: SUCCESS-METRICS ("Incremental rebuild | under 200 ms for a one-line edit in a 50k-line
 * project | benchmark suite"), PASS-041 / incremental-engine ("decides what to re-run after an
 * edit using the query graph and content hashes"; "a one-line edit re-runs only the affected
 * queries"), ADR-040 ("passes are queries keyed by content hash"), LONG-011 / stale-cache ("the
 * hash is computed from the content, not from a timestamp or a path"). Work package: WP-067.
 *
 * What is measured
 * ----------------
 * A synthetic project of N modules (1,000 by default, about 50k lines of Setu) is generated in
 * memory, and the real incremental machinery is driven over it: one `IncrementalSession` per run,
 * one input per module, and three kinds of query —
 *
 *   - `parse` (one per module) — depends on the module's input, runs `lex` + `parse` + `lower`
 *     and returns the lowered AST with the parse facts (`tokens`, `declarations`, diagnostics).
 *     Its result hash is the content hash of the source text it parsed: the AST is a pure
 *     function of that text, so the text's hash names the result (the graph never looks at the
 *     value, only at the hash).
 *   - `summary` (one per module) — depends on the `parse` query and runs `emitModuleSummary` +
 *     `renderSummary`, the module summary an agent reads in place of the source (`src/summary`,
 *     the pass the token benchmark measures). Its result is the rendered summary text.
 *   - `index` (one for the project) — depends on every `summary` query and totals their lines
 *     and bytes. Reading it pulls the whole graph, so one `get` is one full build.
 *
 * Three phases are timed, each with the caller's clock, each exactly two clock reads:
 *
 *   - **cold** — set every module's input content (which hashes it) and read the index. Every
 *     query computes.
 *   - **unchanged** — read the index again with nothing edited. Nothing computes; everything is
 *     reused, because every input hash still matches the hash its dependents recorded.
 *   - **edit** — rewrite one line of one module (`oneLineEdit`: the module's `LIMIT` constant),
 *     set that one input's content and read the index. Only that module's `parse` and `summary`
 *     queries and the project `index` re-run; the other N-1 modules' queries are reused.
 *
 * The **gate** is `edit.ms <= budgetMs` (200 ms by default) — the metric's "under 200 ms for a
 * one-line edit". `verdictFor` is the whole of it, so a caller can apply the budget to a timing
 * it measured elsewhere. `sanity` is reported beside the verdict and never folded into it: it
 * records whether the incremental machinery did what the benchmark claims (the edited module
 * recomputed, the others reused, the edited summary changed), so a fast build that recomputed
 * nothing cannot look like a pass.
 *
 * Determinism
 * -----------
 * The project, the edit and the counts are deterministic: the same `modules` count generates the
 * same bytes, the same phase recomputes the same number of queries, and the same clock gives the
 * same timings. Only the clock is ambient, and it is injectable: `clock` is a function returning
 * nanoseconds (`process.hrtime.bigint` by default), read exactly twice per timed phase in the
 * order cold, unchanged, edit — six reads per run. A test passes a scripted clock and gets a
 * byte-identical result on every run. Milliseconds are `(end - start) / 1e6` rounded to three
 * decimals.
 *
 * Timing covers the incremental machinery only: the project's text is generated before the cold
 * phase starts (and reported as `project.lines`), and no file is read or written.
 */

import type { SourceFile } from "../../src/frontend/ast.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { contentHash } from "../../src/incremental/graph.js";
import { IncrementalSession } from "../../src/incremental/session.js";
import { emitModuleSummary } from "../summary/emit.js";
import { renderSummary } from "../summary/format.js";

/** The version of the result this module reports. */
export const REBUILD_BENCHMARK_VERSION = 1;

/** The `kind` the result carries, so a saved result says what it is. */
export const REBUILD_BENCHMARK_KIND = "setu-incremental-rebuild-benchmark";

/** The budget the gate applies to the one-line-edit rebuild: 200 ms (SUCCESS-METRICS). */
export const REBUILD_BUDGET_MS = 200;

/** The number of modules a full run generates: 1,000 small modules, about 50k lines. */
export const REBUILD_DEFAULT_MODULES = 1000;

/** Where the metric this benchmark measures is stated. */
export const REBUILD_BENCHMARK_CLAIM_SOURCE = "docs/setu-plan/00-overview/success-metrics.md";

/** The metric's own words: the target and how it is measured. */
export const REBUILD_BENCHMARK_CLAIM =
  "Incremental rebuild: under 200 ms for a one-line edit in a 50k-line project";

/** The phases, in the order they are timed and the order the clock is read for them. */
export const REBUILD_PHASES = ["cold", "unchanged", "edit"] as const;

/** One of the timed phases. */
export type RebuildPhaseName = (typeof REBUILD_PHASES)[number];

/** The directory the generated modules are placed in, so their paths read like a project. */
export const REBUILD_SOURCE_DIRECTORY = "src";

// ---------------------------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------------------------

/** A clock: nanoseconds, monotonic. `() => process.hrtime.bigint()` unless a caller injects one. */
export type RebuildClock = () => bigint;

/** The process's monotonic clock in nanoseconds. */
export const processClock: RebuildClock = () => process.hrtime.bigint();

/** Nanoseconds as milliseconds, rounded to three decimals. */
export function nsToMs(ns: bigint): number {
  return roundMs(Number(ns) / 1e6);
}

/** A millisecond value rounded to three decimals, so a report does not carry float noise. */
export function roundMs(ms: number): number {
  return Math.round(ms * 1000) / 1000;
}

// ---------------------------------------------------------------------------------------------
// The synthetic project
// ---------------------------------------------------------------------------------------------

/** One module of the benchmark project: its path and its Setu source. */
export interface RebuildModule {
  readonly path: string;
  readonly source: string;
}

/** Options for `generateProject`. */
export interface GenerateProjectOptions {
  /** The directory the module paths sit in. Defaults to `REBUILD_SOURCE_DIRECTORY` ("src"). */
  readonly directory?: string;
}

/** The name of the `index`-th module: `m0000`, `m0001`, ... */
export function moduleName(index: number): string {
  return `m${String(index).padStart(4, "0")}`;
}

/** The path of the `index`-th module: `src/m0000.setu`. */
export function modulePath(index: number, directory: string = REBUILD_SOURCE_DIRECTORY): string {
  return `${directory}/${moduleName(index)}.setu`;
}

/** The source of the `index`-th synthetic module: one `module` declaration, two constants, a
 *  struct, and four functions with real bodies — small, but shaped like a module of a real
 *  project, so `lex`, `parse`, `lower` and `emitModuleSummary` do the work they do on real code.
 *  The index appears in every name and in `LIMIT`, so no two modules have the same source. */
export function generateModuleSource(index: number): string {
  const n = moduleName(index);
  const limit = (index % 5) + 1;
  return [
    `// Synthetic module ${n} — generated by process/benchmark/rebuild.ts (WP-067).`,
    `module ${n}`,
    ``,
    `const LIMIT_${n} = ${limit}`,
    `const RATE_${n} = 18`,
    ``,
    `struct Item${n} {`,
    `  id: Text`,
    `  quantity: int`,
    `  unitPrice: int`,
    `}`,
    ``,
    `pub fn total${n}(item: Item${n}) -> int {`,
    `  let base = item.unitPrice * item.quantity`,
    `  if base > LIMIT_${n} {`,
    `    return LIMIT_${n}`,
    `  }`,
    `  base`,
    `}`,
    ``,
    `pub fn label${n}(item: Item${n}) -> Text {`,
    `  let text = item.id`,
    `  let quantity = item.quantity`,
    `  if quantity <= 0 {`,
    `    return text.concat(" (empty)")`,
    `  }`,
    `  text.concat(" x", quantity)`,
    `}`,
    ``,
    `fn clamp${n}(value: int) -> int {`,
    `  if value < 0 {`,
    `    return 0`,
    `  }`,
    `  if value > LIMIT_${n} {`,
    `    return LIMIT_${n}`,
    `  }`,
    `  value`,
    `}`,
    ``,
    `pub fn rate${n}(item: Item${n}) -> int {`,
    `  let base = total${n}(item)`,
    `  let cut = base * RATE_${n}`,
    `  cut`,
    `}`,
    ``,
    `pub fn describe${n}(item: Item${n}) -> Text {`,
    `  let text = label${n}(item)`,
    `  let amount = total${n}(item)`,
    `  let rate = rate${n}(item)`,
    `  if amount <= 0 {`,
    `    return text.concat(" (free)")`,
    `  }`,
    `  text.concat(" @ ", amount, " x ", rate)`,
    `}`,
    ``,
  ].join("\n");
}

/** Generate the benchmark project: `count` modules, `m0000` to `m{count-1}`. Deterministic —
 *  the same count is the same bytes, on every machine and every run. */
export function generateProject(
  count: number,
  options: GenerateProjectOptions = {},
): readonly RebuildModule[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`the benchmark needs at least one module, got ${count}`);
  }
  const directory = options.directory ?? REBUILD_SOURCE_DIRECTORY;
  const modules: RebuildModule[] = [];
  for (let index = 0; index < count; index += 1) {
    modules.push({ path: modulePath(index, directory), source: generateModuleSource(index) });
  }
  return modules;
}

/** The one-line edit the benchmark applies: the module's `const LIMIT_<n> = <value>` line, with
 *  the value raised by one. Exactly one line of the source changes and the rest of the text is
 *  byte-identical. Throws when the module has no such line — a generator change that silently
 *  turned the edit into a no-op would make the benchmark measure nothing. */
export function oneLineEdit(module: RebuildModule): RebuildModule {
  let edited = false;
  const source = module.source.replace(
    /^const (LIMIT_\w+) = (\d+)$/m,
    (_line: string, name: string, value: string) => {
      edited = true;
      return `const ${name} = ${Number(value) + 1}`;
    },
  );
  if (!edited) {
    throw new Error(`no "const LIMIT_<n> = <value>" line to edit in ${module.path}`);
  }
  return { path: module.path, source };
}

// ---------------------------------------------------------------------------------------------
// The pipeline the queries run
// ---------------------------------------------------------------------------------------------

/** What the `parse` query returns: the lowered module and the facts its parse reported. */
interface ParsedModule {
  readonly path: string;
  readonly text: string;
  readonly ast: SourceFile;
  readonly tokens: number;
  readonly declarations: number;
  readonly diagnostics: readonly string[];
}

/** Lex, parse and lower one module. The diagnostics are kept rather than dropped, so a project
 *  that stopped compiling cleanly shows up in the index's totals. */
function parseModule(path: string, text: string): ParsedModule {
  const lexed = lex(text);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  return {
    path,
    text,
    ast: lowered.ast,
    tokens: lexed.tokens.length,
    declarations: lowered.ast.items.length,
    diagnostics: [
      ...lexed.diagnostics.map((diagnostic) => diagnostic.code),
      ...parsed.diagnostics.map((diagnostic) => diagnostic.code),
      ...lowered.diagnostics.map((diagnostic) => diagnostic.code),
    ],
  };
}

/** What the `summary` query returns: the rendered module summary and what it cost to emit. */
interface SummaryOutput {
  readonly text: string;
  readonly lines: number;
  readonly bytes: number;
  /** Every diagnostic code the summary emitter reported. Empty for a clean module. */
  readonly diagnostics: readonly string[];
}

/** The module summary of a parsed module, rendered: `emitModuleSummary` then `renderSummary`. */
function summariseParsed(parsed: ParsedModule): SummaryOutput {
  const emitted = emitModuleSummary(parsed.ast, {
    source: parsed.text,
    modulePath: parsed.path,
  });
  const text = renderSummary(emitted.summary);
  return {
    text,
    lines: countTextLines(text),
    bytes: Buffer.byteLength(text, "utf8"),
    diagnostics: emitted.diagnostics.map((diagnostic) => diagnostic.code),
  };
}

/** The lines a text has: a text that ends with a newline does not count the empty text after it. */
function countTextLines(text: string): number {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** What the project `index` query returns: the totals of the module summaries it depends on. */
export interface ProjectIndex {
  readonly modules: number;
  readonly summaryLines: number;
  readonly summaryBytes: number;
  /** Every diagnostic code the parse queries reported, in module order. Empty for a project
   *  that compiles to summaries cleanly. */
  readonly diagnostics: readonly string[];
}

// ---------------------------------------------------------------------------------------------
// The result
// ---------------------------------------------------------------------------------------------

/** One timed phase: its time, and what the graph did in it. */
export interface RebuildPhaseTiming {
  readonly phase: RebuildPhaseName;
  /** The time the phase took, in milliseconds, rounded to three decimals. */
  readonly ms: number;
  /** Modules whose `summary` query recomputed in this phase. */
  readonly modulesRecomputed: number;
  /** Modules whose `summary` query was reused in this phase. */
  readonly modulesReused: number;
  /** Queries of any kind the graph computed in this phase (the graph's `computed` counter). */
  readonly queriesComputed: number;
  /** Queries of any kind the graph reused in this phase (the graph's `reused` counter). */
  readonly queriesReused: number;
  /** Queries that recomputed over a cached result (the graph's `invalidated` counter). */
  readonly queriesInvalidated: number;
}

/** The gate: the one-line-edit rebuild against the budget. */
export interface RebuildVerdict {
  readonly budgetMs: number;
  readonly editMs: number;
  /** `budgetMs - editMs`: positive under budget, negative over it. */
  readonly marginMs: number;
  readonly passed: boolean;
}

/** Whether the incremental machinery did what the benchmark claims it did. Reported beside the
 *  verdict, never folded into it: the verdict is the budget and nothing else. */
export interface RebuildSanity {
  /** The cold phase recomputed every module's summary and reused none. */
  readonly coldComputedAll: boolean;
  /** The unchanged phase recomputed nothing and reused every module's summary. */
  readonly unchangedRecomputedNothing: boolean;
  /** The edit phase recomputed exactly the edited module's summary. */
  readonly editedModuleRecomputed: boolean;
  /** The edit phase reused every other module's summary. */
  readonly otherModulesReused: boolean;
  /** The edited module's summary text differs from the one before the edit. */
  readonly editedSummaryChanged: boolean;
  /** Every one of the above. */
  readonly ok: boolean;
}

/** What one run measured: the phases, the gate's verdict and the sanity of the machinery. */
export interface RebuildBenchmarkResult {
  readonly kind: typeof REBUILD_BENCHMARK_KIND;
  readonly version: number;
  /** The number of modules in the generated project. */
  readonly modules: number;
  /** The path of the module the one-line edit was applied to. */
  readonly editedModule: string;
  readonly budgetMs: number;
  readonly cold: RebuildPhaseTiming;
  readonly unchanged: RebuildPhaseTiming;
  readonly edit: RebuildPhaseTiming;
  readonly verdict: RebuildVerdict;
  readonly sanity: RebuildSanity;
  /** The generated project's size: its modules, its source lines, and the totals of the module
   *  summaries the index query computed. */
  readonly project: ProjectIndex & { readonly lines: number };
}

/** Options for `runRebuildBenchmark`. */
export interface RebuildBenchmarkOptions {
  /** The number of modules to generate. Defaults to `REBUILD_DEFAULT_MODULES` (1,000). */
  readonly modules?: number;
  /** The clock, in nanoseconds. Defaults to `processClock` (`process.hrtime.bigint`). Read
   *  exactly twice per phase, in the order cold, unchanged, edit. */
  readonly clock?: RebuildClock;
  /** The budget the gate applies. Defaults to `REBUILD_BUDGET_MS` (200). */
  readonly budgetMs?: number;
  /** The index of the module to edit. Defaults to the middle module, `floor(modules / 2)`. */
  readonly editedModule?: number;
}

// ---------------------------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------------------------

/** The gate on one timing: pass when the rebuild is at or under the budget. */
export function verdictFor(editMs: number, budgetMs: number = REBUILD_BUDGET_MS): RebuildVerdict {
  const ms = roundMs(editMs);
  return {
    budgetMs,
    editMs: ms,
    marginMs: roundMs(budgetMs - ms),
    passed: ms <= budgetMs,
  };
}

// ---------------------------------------------------------------------------------------------
// The benchmark
// ---------------------------------------------------------------------------------------------

/** Counters read between phases: the summary-query compute count the benchmark owns, and the
 *  graph's own `computed` / `reused` / `invalidated` totals. */
interface PhaseCounters {
  readonly summaryComputes: number;
  readonly computed: number;
  readonly reused: number;
  readonly invalidated: number;
}

/** Run the benchmark: generate the project, run the three phases on a fresh session and report
 *  the timings, the recomputed and reused counts, and the gate's verdict. */
export function runRebuildBenchmark(
  options: RebuildBenchmarkOptions = {},
): RebuildBenchmarkResult {
  const modules = options.modules ?? REBUILD_DEFAULT_MODULES;
  const budgetMs = options.budgetMs ?? REBUILD_BUDGET_MS;
  const clock = options.clock ?? processClock;
  const project = generateProject(modules);
  const editedIndex = options.editedModule ?? Math.floor(modules / 2);
  const target = project[editedIndex];
  if (target === undefined) {
    throw new Error(
      `no module at index ${editedIndex}: the project has ${modules} modules (0..${modules - 1})`,
    );
  }

  const session = new IncrementalSession();
  let summaryComputes = 0;
  const summaryIds: string[] = [];
  const summaryTexts = new Map<string, string>();

  for (const module of project) {
    const inputId = session.input(module.path);
    const parseId = session.defineQuery<ParsedModule>({
      kind: "parse",
      key: module.path,
      deps: [inputId],
      compute: (deps) => parseModule(module.path, deps.get(inputId) as string),
      // The AST is a pure function of the source text, so the text's content hash names the
      // result: one changed byte changes the hash, and an unchanged byte changes nothing.
      hash: (parsed) => contentHash(parsed.text),
    });
    const summaryId = session.defineQuery<SummaryOutput>({
      kind: "summary",
      key: module.path,
      deps: [parseId],
      compute: (deps) => {
        summaryComputes += 1;
        const output = summariseParsed(deps.get(parseId) as ParsedModule);
        summaryTexts.set(module.path, output.text);
        return output;
      },
    });
    summaryIds.push(summaryId);
  }

  const indexId = session.defineQuery<ProjectIndex>({
    kind: "index",
    key: "project",
    deps: summaryIds,
    compute: (deps) => {
      let summaryLines = 0;
      let summaryBytes = 0;
      const diagnostics: string[] = [];
      for (const id of summaryIds) {
        const output = deps.get(id);
        if (typeof output !== "object" || output === null) {
          throw new Error(`the summary query ${id} did not return a summary`);
        }
        const summary = output as SummaryOutput;
        summaryLines += summary.lines;
        summaryBytes += summary.bytes;
        for (const code of summary.diagnostics) diagnostics.push(code);
      }
      return { modules: summaryIds.length, summaryLines, summaryBytes, diagnostics };
    },
  });

  const snapshot = (): PhaseCounters => {
    const stats = session.stats();
    return {
      summaryComputes,
      computed: stats.computed,
      reused: stats.reused,
      invalidated: stats.invalidated,
    };
  };

  const timingFor = (
    phase: RebuildPhaseName,
    ms: number,
    before: PhaseCounters,
  ): RebuildPhaseTiming => {
    const after = snapshot();
    const modulesRecomputed = after.summaryComputes - before.summaryComputes;
    return {
      phase,
      ms: roundMs(ms),
      modulesRecomputed,
      modulesReused: modules - modulesRecomputed,
      queriesComputed: after.computed - before.computed,
      queriesReused: after.reused - before.reused,
      queriesInvalidated: after.invalidated - before.invalidated,
    };
  };

  /** Run one phase between two clock reads and report what it did. */
  const runPhase = (
    phase: RebuildPhaseName,
    work: () => void,
  ): RebuildPhaseTiming => {
    const before = snapshot();
    const start = clock();
    work();
    const end = clock();
    return timingFor(phase, nsToMs(end - start), before);
  };

  // The module the edit phase rewrites. Its source is rewritten before the cold phase so the
  // edit costs nothing but the input update inside the timed region.
  const edited = oneLineEdit(target);

  const cold = runPhase("cold", () => {
    for (const module of project) session.setInputContent(module.path, module.source);
    session.get<ProjectIndex>(indexId);
  });

  // The edited module's summary as the cold build left it, read from the summary query's own last
  // result rather than through the graph, so nothing outside a phase touches its counters.
  const summaryBefore = summaryTexts.get(target.path);

  const unchanged = runPhase("unchanged", () => {
    session.get<ProjectIndex>(indexId);
  });

  const edit = runPhase("edit", () => {
    session.setInputContent(target.path, edited.source);
    session.get<ProjectIndex>(indexId);
  });

  const index = session.get<ProjectIndex>(indexId);
  const summaryAfter = summaryTexts.get(target.path);
  const sourceLines = project.reduce((total, module) => total + countTextLines(module.source), 0);

  const sanity: RebuildSanity = {
    coldComputedAll: cold.modulesRecomputed === modules && cold.modulesReused === 0,
    unchangedRecomputedNothing:
      unchanged.modulesRecomputed === 0 && unchanged.modulesReused === modules,
    editedModuleRecomputed: edit.modulesRecomputed === 1,
    otherModulesReused: edit.modulesReused === modules - 1,
    editedSummaryChanged:
      summaryBefore !== undefined && summaryAfter !== undefined && summaryBefore !== summaryAfter,
    ok: false,
  };
  const ok =
    sanity.coldComputedAll &&
    sanity.unchangedRecomputedNothing &&
    sanity.editedModuleRecomputed &&
    sanity.otherModulesReused &&
    sanity.editedSummaryChanged;

  return {
    kind: REBUILD_BENCHMARK_KIND,
    version: REBUILD_BENCHMARK_VERSION,
    modules,
    editedModule: target.path,
    budgetMs,
    cold,
    unchanged,
    edit,
    verdict: verdictFor(edit.ms, budgetMs),
    sanity: { ...sanity, ok },
    project: { ...index, lines: sourceLines },
  };
}

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

/** One phase as a report line: its time, the modules recomputed against reused, and the queries
 *  the graph counted. */
export function formatRebuildPhase(phase: RebuildPhaseTiming): string {
  const modules = `${phase.modulesRecomputed} recomputed, ${phase.modulesReused} reused of ${
    phase.modulesRecomputed + phase.modulesReused
  } modules`;
  const queries = `${phase.queriesComputed} computed, ${phase.queriesReused} reused queries`;
  return `${phase.phase}: ${phase.ms.toFixed(3)} ms | ${modules} | ${queries}`;
}

/** The gate as a report line. */
export function formatRebuildVerdict(verdict: RebuildVerdict): string {
  const outcome = verdict.passed ? "PASS" : "FAIL";
  const relation = verdict.passed ? "<=" : ">";
  return `gate: ${verdict.editMs.toFixed(3)} ms ${relation} ${verdict.budgetMs} ms budget: ${outcome} (margin ${verdict.marginMs.toFixed(3)} ms)`;
}

/** The sanity checks as a report line. */
export function formatRebuildSanity(sanity: RebuildSanity): string {
  const failed: string[] = [];
  if (!sanity.coldComputedAll) failed.push("cold did not recompute every module");
  if (!sanity.unchangedRecomputedNothing) failed.push("unchanged recomputed something");
  if (!sanity.editedModuleRecomputed) failed.push("the edited module did not recompute");
  if (!sanity.otherModulesReused) failed.push("an unedited module recomputed");
  if (!sanity.editedSummaryChanged) failed.push("the edited summary did not change");
  return failed.length === 0
    ? "sanity: ok (edited module recomputed, the rest reused, its summary changed)"
    : `sanity: FAIL (${failed.join("; ")})`;
}

/** A whole run as the report's lines: the project, the three phases, the gate and the sanity. */
export function formatRebuildBenchmark(result: RebuildBenchmarkResult): string {
  const lines = [
    `project: ${result.project.modules} modules, ${result.project.lines} source lines, ${result.project.summaryLines} summary lines, ${result.project.summaryBytes} summary bytes`,
    formatRebuildPhase(result.cold),
    formatRebuildPhase(result.unchanged),
    `${formatRebuildPhase(result.edit)} (edited ${result.editedModule})`,
    formatRebuildVerdict(result.verdict),
    formatRebuildSanity(result.sanity),
  ];
  return `${lines.join("\n")}\n`;
}

/** The result as JSON: stable key order, two-space indent, one trailing newline. */
export function renderRebuildBenchmarkJson(result: RebuildBenchmarkResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}
