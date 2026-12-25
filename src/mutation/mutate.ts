/** Setu compiler — mutation testing on the type checker (WP-101).
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-101.md` — "Mutation testing on the type
 * checker"; `docs/setu-plan/00-overview/correctness.md` — the type checker is verified by "1200
 * corpus cases plus mutation testing"; `docs/setu-plan/00-overview/success-metrics.md` — the
 * error escape rate is measured by "mutation testing on the corpus"; and
 * `docs/setu-plan/10-research/mutation-testing.md` (RES-016), "What faults to inject and what the
 * score means".
 *
 * A mutation test asks a question the ordinary suite cannot: if the type checker were wrong in
 * one small way, would the tests notice? This module is the mechanism, in three steps.
 *
 *   1. **Generate** — `generateMutants(source)` reads the TypeScript text of a type-checker
 *      source file (`src/typecheck/*.ts`) and produces one mutant per mutation site, each a full
 *      copy of the text with exactly one operator replaced. The sites are found mechanically by a
 *      small TypeScript-aware scanner, so the mutants follow the source: change `check.ts` and the
 *      mutant set changes with it. Five operators, chosen because each one is a fault the type
 *      checker can plausibly have:
 *        - `comparison` — flip a relational operator: `<` ↔ `<=`, `>` ↔ `>=`;
 *        - `equality` — flip an equality operator: `===` ↔ `!==`, `==` ↔ `!=`;
 *        - `logical` — flip a logical operator: `&&` ↔ `||`;
 *        - `negation` — drop a boolean negation: `!x` → `x` (invert a boolean);
 *        - `case` — drop a `case` label from a `switch`, so that clause's body falls through into
 *          the previous one (drop a case).
 *   2. **Run** — `scoreMutants` hands each mutant to a *runner*: the caller's function that runs
 *      the test suite against the mutated source and answers whether the suite still passed. The
 *      runner is injectable on purpose. The unit test passes a fake runner, so the suite is never
 *      spawned and the test stays fast and deterministic; a real run passes a runner that writes
 *      the mutant into a scratch copy of the compiled tree and runs `node --test` on it.
 *   3. **Score** — a mutant the suite *fails* on is **killed** (the tests caught the fault); one
 *      the suite still passes is a **survivor** (a hole in the tests). The mutation score is
 *      `killed / total`, and the survivors are listed so the hole can be closed with a test.
 *
 * The score is the ratio the plan names, with no weighting: `killed / total`. A run with no
 * mutants has nothing to kill and scores `1`.
 *
 * The pass is pure: the same source text gives the same mutants in the same order, and the same
 * runner answers give the same score, so a report can be compared across runs.
 *
 * What it deliberately does not do: it does not compile or execute anything itself, it does not
 * decide which mutants are "equivalent" (a mutant the tests cannot tell apart is reported as a
 * survivor and read by a human), and it does not touch the repository — a mutant is a string.
 */

/** The mutation operators this module knows, in the order they are documented. */
export const MUTATION_OPERATORS = ["comparison", "equality", "logical", "negation", "case"] as const;

/** One mutation operator: the kind of fault a mutant of that kind injects. */
export type MutationOperator = (typeof MUTATION_OPERATORS)[number];

/** One source text to mutate: the file's name (for the report) and its text. */
export interface MutationSource {
  /** The file name the report shows, e.g. `check.ts`. Not a path; it is only a label. */
  readonly name: string;
  /** The TypeScript text of the file. */
  readonly source: string;
}

/** What `generateMutants` may be told. Every field is optional. */
export interface MutationOptions {
  /** The file name a mutant's report shows. Defaults to `"<source>"`. */
  readonly file?: string;
  /** Only generate mutants for these operators. Defaults to every operator. */
  readonly operators?: readonly MutationOperator[];
  /** Stop after this many mutants, in source order. Defaults to no limit. */
  readonly maxMutants?: number;
}

/** One mutant: one source text with one fault injected, and where the fault is.
 *
 *  `source` is the whole mutated text, ready to be written out or compiled; `line`, `column`,
 *  `original` and `replacement` say what changed and where, so a survivor can be read by a human
 *  without diffing. */
export interface Mutant {
  /** Stable identity within a run: `<operator>@<file>:<line>:<column>`. */
  readonly id: string;
  /** The operator that produced it. */
  readonly operator: MutationOperator;
  /** The file the mutant was generated from, as given in the options. */
  readonly file: string;
  /** 1-based line of the mutated operator. */
  readonly line: number;
  /** 1-based column of the mutated operator. */
  readonly column: number;
  /** The text that was replaced: `"==="`, `"<"`, `"!"`, or a whole `case "x":` label. */
  readonly original: string;
  /** The text put in its place. Empty for a dropped case label or a dropped negation. */
  readonly replacement: string;
  /** One sentence saying what the mutant does, e.g. `flip the equality "===" to "!=="`. */
  readonly description: string;
  /** The whole mutated source text. */
  readonly source: string;
}

/** What a runner answers about one mutant: did the test suite still pass? */
export interface MutantRun {
  /** True when the suite passed against the mutant, false when it failed. */
  readonly passed: boolean;
  /** Optional one-line detail the report carries, e.g. the failing test's name. */
  readonly detail?: string;
}

/** The injected test-suite runner. It is handed one mutant and answers whether the suite passed
 *  against it. It may be synchronous or asynchronous. */
export type MutantRunner = (mutant: Mutant) => MutantRun | Promise<MutantRun>;

/** What happened to one mutant: killed (the suite failed on it) or survived (the suite passed). */
export type MutantStatus = "killed" | "survived";

/** The verdict on one mutant. */
export interface MutantResult {
  /** The mutant that was run. */
  readonly mutant: Mutant;
  /** `"killed"` when the runner reported a failure, `"survived"` when it reported a pass. */
  readonly status: MutantStatus;
  /** The runner's detail, or the error text when the runner threw. Empty when there is none. */
  readonly detail: string;
}

/** The result of one mutation run: the score and every verdict behind it. */
export interface MutationScore {
  /** How many mutants were run. */
  readonly total: number;
  /** How many the test suite killed. */
  readonly killed: number;
  /** How many the test suite did not notice. */
  readonly survived: number;
  /** `killed / total`, in [0, 1]. A run with no mutants scores 1: there is nothing to kill. */
  readonly score: number;
  /** Every verdict, in the order the mutants were generated. */
  readonly results: readonly MutantResult[];
  /** The verdicts whose status is `"survived"`: the holes the run found. */
  readonly survivors: readonly MutantResult[];
}

// ---- the scanner ------------------------------------------------------------------------------

/** The kind of one lexical token of a TypeScript source text. */
export type TokenKind = "ident" | "number" | "string" | "template" | "operator" | "punct";

/** One token: what it is, its text, and where it sits in the source. */
export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  /** Offset of the token's first character in the source. */
  readonly start: number;
  /** Offset one past the token's last character. */
  readonly end: number;
  /** True when whitespace or a comment separates this token from the one before it. */
  readonly spaceBefore: boolean;
}

/** Every operator and punctuation the scanner can see, longest first so the longest match wins
 *  (`===` before `==` before `=`). A `/` that is not part of a comment is an operator here; the
 *  type-checker sources have no regular-expression literals. */
const OPERATOR_TEXTS: readonly string[] = [
  ">>>=",
  "===",
  "!==",
  "**=",
  "<<=",
  ">>=",
  ">>>",
  "...",
  "&&=",
  "||=",
  "??=",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "=>",
  "++",
  "--",
  "**",
  "??",
  "?.",
  "<<",
  ">>",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "<",
  ">",
  "=",
  "+",
  "-",
  "*",
  "/",
  "%",
  "&",
  "|",
  "^",
  "~",
  "!",
];

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

function isNumberPart(ch: string): boolean {
  return isIdentPart(ch) || ch === ".";
}

/** Offset one past the closing quote of the string literal that opens at `start`. A string that
 *  runs to the end of the line or the end of the text ends there. */
function scanQuoted(source: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (ch === "\n") return i;
    i += 1;
  }
  return source.length;
}

/** Offset one past the `}` that closes the `${ ... }` substitution opening at `start`, skipping
 *  the strings, templates and comments inside it. */
function scanBraced(source: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "'" || ch === '"') {
      i = scanQuoted(source, i, ch);
      continue;
    }
    if (ch === "`") {
      i = scanTemplate(source, i);
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      const nl = source.indexOf("\n", i);
      if (nl < 0) return source.length;
      i = nl;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const close = source.indexOf("*/", i + 2);
      if (close < 0) return source.length;
      i = close + 2;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return source.length;
}

/** Offset one past the closing backtick of the template literal that opens at `start`. The
 *  substitutions are skipped with `scanBraced`, so a backtick inside one does not end the
 *  literal. */
function scanTemplate(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") return i + 1;
    if (ch === "$" && source[i + 1] === "{") {
      i = scanBraced(source, i + 1);
      continue;
    }
    i += 1;
  }
  return source.length;
}

/** Split a TypeScript source text into tokens, dropping whitespace and comments.
 *
 *  The scanner is deliberately small: it exists so that a mutation site is never a character
 *  inside a string, a template literal or a comment. It does not parse; it only tells code from
 *  text. */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let previousEnd = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (isSpace(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      const nl = source.indexOf("\n", i);
      i = nl < 0 ? source.length : nl;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const close = source.indexOf("*/", i + 2);
      i = close < 0 ? source.length : close + 2;
      continue;
    }
    const start = i;
    let kind: TokenKind;
    let end: number;
    if (ch === "'" || ch === '"') {
      end = scanQuoted(source, i, ch);
      kind = "string";
    } else if (ch === "`") {
      end = scanTemplate(source, i);
      kind = "template";
    } else if (isIdentStart(ch)) {
      end = i + 1;
      while (end < source.length && isIdentPart(source[end]!)) end += 1;
      kind = "ident";
    } else if (isDigit(ch)) {
      end = i + 1;
      while (end < source.length && isNumberPart(source[end]!)) end += 1;
      kind = "number";
    } else {
      const operator = OPERATOR_TEXTS.find((candidate) => source.startsWith(candidate, i));
      if (operator !== undefined) {
        end = i + operator.length;
        kind = "operator";
      } else {
        end = i + 1;
        kind = "punct";
      }
    }
    tokens.push({ kind, text: source.slice(start, end), start, end, spaceBefore: start > previousEnd });
    previousEnd = end;
    i = end;
  }
  return tokens;
}

// ---- positions --------------------------------------------------------------------------------

/** The offset of the first character of every line of the source, so an offset can be turned
 *  into a 1-based line and column. */
function lineStarts(source: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

/** The 1-based line and column of `offset`, counted in characters. */
function positionAt(starts: readonly number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    const start = starts[mid]!;
    if (start <= offset) low = mid;
    else high = mid - 1;
  }
  const lineStart = starts[low]!;
  return { line: low + 1, column: offset - lineStart + 1 };
}

// ---- the operators ----------------------------------------------------------------------------

/** The replacement for a relational operator: the flip that widens a bound into an inclusive one
 *  and an inclusive one into a strict one. */
const COMPARISON_FLIP: Readonly<Record<string, string>> = { "<": "<=", "<=": "<", ">": ">=", ">=": ">" };

/** The replacement for an equality operator. */
const EQUALITY_FLIP: Readonly<Record<string, string>> = { "===": "!==", "!==": "===", "==": "!=", "!=": "==" };

/** The replacement for a logical operator. */
const LOGICAL_FLIP: Readonly<Record<string, string>> = { "&&": "||", "||": "&&" };

/** The closing tokens that make a `!` in front of them a postfix non-null assertion (`value!`)
 *  rather than a boolean negation (`!value`). */
const POSTFIX_AFTER: ReadonlySet<string> = new Set([")", "]", "}"]);

/** One candidate mutation site found by the scan. */
interface Site {
  readonly operator: MutationOperator;
  readonly start: number;
  readonly end: number;
  readonly original: string;
  readonly replacement: string;
  readonly description: string;
}

/** A `switch` body, for the `case` operator: whether the first label has been seen, so that the
 *  first label of a `switch` is never dropped (dropping it would leave statements with no label,
 *  which is a syntax error rather than a type-checker fault). */
interface SwitchBody {
  readonly inSwitch: boolean;
  seenLabel: boolean;
}

/** The offset just past the `:` that ends the `case` label beginning at token index `index`, or
 *  -1 when the `case` is not followed by a label (which does not happen in valid TypeScript). */
function caseLabelEnd(tokens: readonly Token[], index: number): number {
  let depth = 0;
  for (let i = index + 1; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.text === "(" || token.text === "[" || token.text === "{") depth += 1;
    else if (token.text === ")" || token.text === "]" || token.text === "}") {
      if (depth === 0) return -1;
      depth -= 1;
    } else if (depth === 0) {
      if (token.text === ":") return token.end;
      if (token.text === ";" || token.text === ",") return -1;
    }
  }
  return -1;
}

/** Find every mutation site in `source`, in source order. */
function findSites(source: string): Site[] {
  const tokens = tokenize(source);
  const sites: Site[] = [];
  const switches: SwitchBody[] = [];
  let pendingSwitch = false;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    const previous = i > 0 ? tokens[i - 1] : undefined;
    const next = tokens[i + 1];

    // Track `switch (...) { ... }` bodies so a `case` label can be told from the word `case`.
    if (token.kind === "ident" && token.text === "switch") {
      pendingSwitch = true;
      continue;
    }
    if (token.text === "{") {
      switches.push({ inSwitch: pendingSwitch, seenLabel: false });
      pendingSwitch = false;
      continue;
    }
    if (token.text === "}") {
      switches.pop();
      continue;
    }
    if (token.kind === "ident" && token.text === "default" && next?.text === ":") {
      const body = switches[switches.length - 1];
      if (body !== undefined && body.inSwitch) body.seenLabel = true;
      continue;
    }
    if (token.kind === "ident" && token.text === "case") {
      const body = switches[switches.length - 1];
      if (body === undefined || !body.inSwitch) continue;
      if (!body.seenLabel) {
        body.seenLabel = true;
        continue;
      }
      body.seenLabel = true;
      const end = caseLabelEnd(tokens, i);
      if (end < 0) continue;
      const original = source.slice(token.start, end);
      sites.push({
        operator: "case",
        start: token.start,
        end,
        original,
        replacement: "",
        description: `drop the case label ${original}`,
      });
      continue;
    }

    if (token.kind !== "operator") continue;

    const comparison = COMPARISON_FLIP[token.text];
    if (comparison !== undefined) {
      // A `<` or `>` between two type arguments (`Array<string>`, `Map<K, V>`) has no whitespace
      // around it, and flipping it would be a syntax fault rather than a type-checker fault. The
      // relational comparisons in the checker are spaced on both sides; those are the sites.
      if (next !== undefined && token.spaceBefore && next.spaceBefore) {
        sites.push({
          operator: "comparison",
          start: token.start,
          end: token.end,
          original: token.text,
          replacement: comparison,
          description: `flip the comparison "${token.text}" to "${comparison}"`,
        });
      }
      continue;
    }

    const equality = EQUALITY_FLIP[token.text];
    if (equality !== undefined) {
      sites.push({
        operator: "equality",
        start: token.start,
        end: token.end,
        original: token.text,
        replacement: equality,
        description: `flip the equality "${token.text}" to "${equality}"`,
      });
      continue;
    }

    const logical = LOGICAL_FLIP[token.text];
    if (logical !== undefined) {
      sites.push({
        operator: "logical",
        start: token.start,
        end: token.end,
        original: token.text,
        replacement: logical,
        description: `flip the logical operator "${token.text}" to "${logical}"`,
      });
      continue;
    }

    if (token.text === "!") {
      // A `!` after a value is a postfix non-null assertion (`value!`), not a negation.
      const postfix =
        previous !== undefined &&
        (previous.kind === "ident" ||
          previous.kind === "number" ||
          previous.kind === "string" ||
          previous.kind === "template" ||
          POSTFIX_AFTER.has(previous.text));
      if (postfix) continue;
      sites.push({
        operator: "negation",
        start: token.start,
        end: token.end,
        original: "!",
        replacement: "",
        description: "drop the negation \"!\"",
      });
    }
  }

  return sites;
}

/** Turn one site into a mutant: the whole source text with the site's span replaced. */
function toMutant(source: string, starts: readonly number[], file: string, site: Site): Mutant {
  const { line, column } = positionAt(starts, site.start);
  return {
    id: `${site.operator}@${file}:${line}:${column}`,
    operator: site.operator,
    file,
    line,
    column,
    original: site.original,
    replacement: site.replacement,
    description: site.description,
    source: source.slice(0, site.start) + site.replacement + source.slice(site.end),
  };
}

// ---- generation -------------------------------------------------------------------------------

/** Generate the mutants of one source text, in source order.
 *
 *     const mutants = generateMutants(checkSource, { file: "check.ts" });
 *     // one mutant per mutation site: a full copy of the text with one operator replaced
 *
 *  The same text always gives the same mutants in the same order. */
export function generateMutants(source: string, options: MutationOptions = {}): Mutant[] {
  const file = options.file ?? "<source>";
  const allowed = new Set<MutationOperator>(options.operators ?? MUTATION_OPERATORS);
  const limit = options.maxMutants ?? Number.POSITIVE_INFINITY;
  const starts = lineStarts(source);
  const mutants: Mutant[] = [];
  for (const site of findSites(source)) {
    if (!allowed.has(site.operator)) continue;
    if (mutants.length >= limit) break;
    mutants.push(toMutant(source, starts, file, site));
  }
  return mutants;
}

/** Generate the mutants of several sources, concatenated in the order given. Each mutant keeps
 *  its own file name in its id and report line. */
export function generateMutantsFromSources(
  sources: readonly MutationSource[],
  options: Omit<MutationOptions, "file"> = {},
): Mutant[] {
  const mutants: Mutant[] = [];
  for (const source of sources) {
    const perSource: MutationOptions = { ...options, file: source.name };
    mutants.push(...generateMutants(source.source, perSource));
  }
  return mutants;
}

// ---- scoring ----------------------------------------------------------------------------------

/** Run the mutants against the injected runner and score them.
 *
 *  Each mutant is handed to `runner` once, in order. The runner answers whether the test suite
 *  passed against the mutant: a failure kills the mutant. A runner that throws is a failure too
 *  — a suite that cannot run has not passed — and the error text is kept as the detail. */
export async function runMutants(mutants: readonly Mutant[], runner: MutantRunner): Promise<MutationScore> {
  const results: MutantResult[] = [];
  for (const mutant of mutants) {
    let status: MutantStatus;
    let detail = "";
    try {
      const run = await runner(mutant);
      status = run.passed ? "survived" : "killed";
      detail = run.detail ?? "";
    } catch (error) {
      status = "killed";
      detail = `runner threw: ${error instanceof Error ? error.message : String(error)}`;
    }
    results.push({ mutant, status, detail });
  }
  const killed = results.filter((result) => result.status === "killed").length;
  const total = results.length;
  const survivors = results.filter((result) => result.status === "survived");
  return {
    total,
    killed,
    survived: survivors.length,
    score: total === 0 ? 1 : killed / total,
    results,
    survivors,
  };
}

/** Generate the mutants of one source text and score them: `generateMutants` then `runMutants`. */
export async function scoreMutants(
  source: string,
  runner: MutantRunner,
  options: MutationOptions = {},
): Promise<MutationScore> {
  return runMutants(generateMutants(source, options), runner);
}

/** Generate the mutants of several sources and score them as one run. */
export async function scoreSources(
  sources: readonly MutationSource[],
  runner: MutantRunner,
  options: Omit<MutationOptions, "file"> = {},
): Promise<MutationScore> {
  return runMutants(generateMutantsFromSources(sources, options), runner);
}

// ---- the report -------------------------------------------------------------------------------

/** One line naming a mutant: its id and what it does. */
export function formatMutant(mutant: Mutant): string {
  return `${mutant.id}: ${mutant.description}`;
}

/** The report text of one run: the score on the first line, then the survivors.
 *
 *     mutation score: 0.75 (3 killed / 4 total, 1 survived)
 *     survivors:
 *       - equality@check.ts:150:31: flip the equality "===" to "!=="
 *
 *  A run that killed every mutant ends with `survivors: none`. */
export function formatMutationReport(score: MutationScore): string {
  const lines: string[] = [];
  lines.push(
    `mutation score: ${score.score.toFixed(4)} (${score.killed} killed / ${score.total} total, ${score.survived} survived)`,
  );
  if (score.survivors.length === 0) {
    lines.push("survivors: none");
    return lines.join("\n");
  }
  lines.push("survivors:");
  for (const result of score.survivors) {
    const detail = result.detail === "" ? "" : ` (${result.detail})`;
    lines.push(`  - ${formatMutant(result.mutant)}${detail}`);
  }
  return lines.join("\n");
}
