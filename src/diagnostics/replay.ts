/** Setu compiler — the diagnostic replay harness and the actionability score (WP-086).
 *
 * Plan: T-044 / `08-testing/T-044.md` — "An agent applies the fix unchanged in 80% of cases." and
 * `00-overview/success-metrics.md` — "Diagnostic actionability | 80% of fixes applied unchanged by
 * an agent | replay harness on the corpus". The research note the metric rests on is RES-003 /
 * `10-research/diagnostic-design.md` — "What makes an error message actionable for a model: code,
 * cause, fix, example." The wording rules the messages are written to are DIAG-STYLE /
 * `docs/diagnostics/style-guide.md` (PROC-017: "title, cause, fix, example").
 * Work package: WP-086 (Diagnostic replay harness and actionability score).
 *
 * ## What this module is
 *
 * Two things, and the second needs the first:
 *
 *   - **the replay** — run every case of the conformance corpus through the compiler's own
 *     pipeline (`compileToJs`, the function the conformance runner uses) and collect every
 *     diagnostic the pipeline reports. A replay is a pure function of the corpus: the cases are
 *     walked in ascending id order and each case's diagnostics keep the pipeline's pass order, so
 *     two replays of the same corpus give the same report. Nothing is executed and no process is
 *     spawned — a replay compiles, it does not run the emitted module — so replaying the whole
 *     corpus costs a fraction of a second.
 *   - **the score** — one actionability score per diagnostic record, over five checks that ask
 *     the three questions the metric asks of a message: does it have a cause and a fix, is the
 *     fix a concrete instruction, and does the message name the offending construct.
 *
 * ## The model
 *
 *   MessageFields      — the text of one message: `code`, `title`, `cause`, `fix` and, when the
 *                        pass attached one, `detail` (the concrete token, path or name the pass
 *                        saw). A `DiagnosticRecord` is the first four; the passes of the name
 *                        resolver, the type checker, the exhaustiveness check and the option
 *                        ergonomics carry `detail` beside the record, and the parser, the HIR
 *                        lowering and the JavaScript backend already append it to the cause.
 *   ActionabilityCheck — one of the five checks: its id, what it asks, its weight, whether it
 *                        passed and, when it failed, the reason in one line.
 *   ActionabilityScore — the five checks, the integer `points` they add up to (`0..5`), the
 *                        `score` (`points / 5`, rounded to four decimals) and the `reasons`: one
 *                        line per failed check, in check order. A record that passes all five
 *                        scores `1` and has no reasons.
 *   ReplayedDiagnostic — one diagnostic the corpus produced: the case it came from, the record
 *                        (location included, the file named `<case id>.setu`), the pass's own
 *                        `detail` when it has one, and its score.
 *   CodeActionability  — the aggregate for one code: how many records it produced, the mean and
 *                        the lowest score, and which checks failed how often.
 *   ReplayReport       — the whole replay: the counts, the per-code aggregates, the overall
 *                        aggregate (mean score and the pass rate of each check), the lowest-scoring
 *                        records with their reasons, and any problem with the corpus itself.
 *
 * ## The five checks
 *
 * Each check is worth one point of five, so the score is a count of satisfied checks and a
 * failure can be read back as a sentence (`reasons`).
 *
 *   has-cause          the cause is present: not empty, not a placeholder, at least two words.
 *   has-fix            the fix is present: not empty, not a placeholder, at least two words.
 *   fix-is-instruction the fix opens with an imperative verb — the rule DS-09 of the style guide
 *                      states, checked here against a word list (`IMPERATIVE_VERBS`) rather than
 *                      against a list of openers. A fix that opens with a verb outside the list is
 *                      reported, which is the review the list exists to provoke.
 *   fix-is-concrete    the fix names something concrete to change: a quoted or backticked token, a
 *                      code form (`->`, `/*`, `\n`, `0x`, `U+0000`), an upper-case token (`BOM`,
 *                      `LF`, `UTF-8`), a number, or a language construct (`let`, `struct`, `match`,
 *                      `int`, `Result`, `bracket`, `line`, `parameter`, …). A fix that says only
 *                      "Rename one of them." names nothing and loses the point.
 *   names-construct    the message names the offending construct: the same kinds of pointer, over
 *                      the whole message — title, cause, the pass's `detail` and the fix.
 *
 * A record with no fix therefore loses three of the five points (has-fix, fix-is-instruction,
 * fix-is-concrete) and scores at most `0.4`. That is the ordering the acceptance test pins: a
 * record with no fix scores lower than the same record with its fix.
 *
 * ## What the score is not
 *
 * It is not a measurement of T-044 itself. T-044 asks whether an agent applies the fix unchanged
 * in 80% of cases, which needs an agent in the loop; this harness measures the property the
 * metric is built on — that the message carries a cause, a concrete instruction and the construct
 * it is about — over every diagnostic the corpus actually produces. A message can score 1 here
 * and still be a bad message (a concrete instruction that is wrong, or a cause that is true but
 * useless); DS-11 and DS-12 of the style guide remain reviewed rules, not machine rules.
 *
 * ## Gaps this module reports rather than hides
 *
 * The replay scores the diagnostics the corpus produces, which is not every code the compiler
 * defines: a code no corpus case triggers is not scored, and `distinctCodes` says how many were.
 * `issues` carries any corpus file the loader could not read, so a replay over a broken corpus
 * fails (`ok: false`) instead of scoring a shorter list.
 */
import { loadCorpus, type CorpusIssue, type LoadedCorpus } from "../conformance/corpus.js";
import { compileToJs } from "../conformance/runner.js";
import type { Diagnostic } from "../frontend/token.js";
import { fromDiagnostic, type DiagnosticRecord } from "./record.js";

// ---- the message ---------------------------------------------------------------------------

/** The text of one diagnostic message: the four fields of a record plus the pass's own detail.
 *
 * `detail` is what the pass saw — the token, the path, the name (`buildDiagnostic` in
 * `src/diagnostics/record.ts` appends it to the cause at render time). A pass that already
 * appended it to the cause (the parser, the HIR lowering, the JavaScript backend) leaves the field
 * out, so the message text is the cause plus the detail and never the detail twice.
 */
export interface MessageFields {
  readonly code: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  readonly detail?: string;
}

/** The cause as a reader sees it: the cause, then the pass's detail when there is one and the
 *  cause does not already carry it. */
export function causeWithDetail(message: MessageFields): string {
  const cause = message.cause.trim();
  const detail = message.detail?.trim() ?? "";
  if (detail === "") return cause;
  if (cause.includes(detail)) return cause;
  if (cause === "") return detail;
  return `${cause} ${detail}`;
}

/** The whole message as one string: title, cause with detail, fix. This is the text
 *  `names-construct` reads. */
export function messageText(message: MessageFields): string {
  return [message.title, causeWithDetail(message), message.fix]
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join(" ");
}

// ---- the checks ----------------------------------------------------------------------------

/** The five checks, in the order a score reports them. */
export type ActionabilityCheckId =
  | "has-cause"
  | "has-fix"
  | "fix-is-instruction"
  | "fix-is-concrete"
  | "names-construct";

/** The definition of one check: its id, what it asks and the points it is worth. */
export interface ActionabilityCheckSpec {
  readonly id: ActionabilityCheckId;
  /** What the check asks, as one sentence — the text a report prints. */
  readonly question: string;
  /** The points the check is worth. The five checks are worth one point each. */
  readonly weight: number;
}

/** The five checks, in order. Each is worth one point, so a score is `points / 5`. */
export const ACTIONABILITY_CHECKS: readonly ActionabilityCheckSpec[] = Object.freeze([
  { id: "has-cause", question: "the message has a cause", weight: 1 },
  { id: "has-fix", question: "the message has a fix", weight: 1 },
  { id: "fix-is-instruction", question: "the fix is an instruction", weight: 1 },
  { id: "fix-is-concrete", question: "the fix names something concrete to change", weight: 1 },
  { id: "names-construct", question: "the message names the offending construct", weight: 1 },
]);

/** The most points a message can score: the sum of the check weights. */
export const MAX_ACTIONABILITY_POINTS: number = ACTIONABILITY_CHECKS.reduce(
  (sum, check) => sum + check.weight,
  0,
);

/** The words a fix may open with when it is an instruction: the imperative verb of the first
 *  sentence.
 *
 * The list is curated from the fixes the compiler ships (the message catalogue of
 * `docs/diagnostics/messages.md`) plus the verbs an instruction to a programmer uses. It is a
 * list rather than a rule because English has no machine-checkable test for "is a verb": a fix
 * that opens with a verb this list does not know is reported, and the report is the review the
 * list exists to provoke. A determiner, a pronoun or a modal ("The", "You", "This", "It", "Must")
 * is never in it, which is the case the style guide's DS-09 names.
 */
export const IMPERATIVE_VERBS: ReadonlySet<string> = new Set([
  "add", "annotate", "apply", "assign", "avoid", "bind", "call", "cast", "change", "check",
  "close", "compare", "convert", "declare", "define", "delete", "drop", "ensure", "escape",
  "extend", "fix", "give", "guard", "handle", "implement", "import", "initialize", "initialise",
  "insert", "keep", "match", "move", "open", "order", "pass", "prefer", "provide", "put",
  "qualify", "quote", "re-check", "re-run", "re-save", "reduce", "remove", "rename", "reorder",
  "replace", "report", "return", "review", "rewrite", "run", "separate", "simplify", "specify",
  "spell", "split", "start", "supply", "test", "use", "wrap", "write",
]);

/** Text that names no message: an empty field, a dash, a stub. */
const PLACEHOLDERS: ReadonlySet<string> = new Set([
  "", "-", "--", "n/a", "na", "none", "null", "tbd", "todo", "unknown", "...", "?",
]);

/** The language's own tokens and the syntactic things a fix can point at.
 *
 * These are the words that make a fix concrete: `struct` and `int` are things in the language, and
 * so are `bracket`, `quote`, `shebang` and `line`. Words that describe the program without
 * pointing at anything — "value", "name", "code", "thing", "item", "error" — are deliberately
 * absent, so a fix that says only "Fix the value." names nothing. */
const CONSTRUCT_WORDS: readonly string[] = [
  // keywords and declarations. The English function words that are also keywords (`if`, `else`,
  // `for`, `while`, `when`, `where`, `case`, `as`, `in`, `try`, `catch`, `match`, `print`) are
  // left out on purpose: a sentence uses them without naming anything, so they would make every
  // message concrete. A keyword in backticks or quotes is still a pointer — see `POINTER_PATTERNS`.
  "let", "fn", "struct", "enum", "trait", "impl", "loop", "return", "import", "export", "type",
  "const", "mut", "pub", "panic", "shebang", "alias", "effect", "handle", "async", "await",
  "pattern",
  // types
  "int", "float", "bool", "string", "unit", "bigint", "list", "map", "tuple", "result", "option",
  "some", "none", "ok", "err", "text", "i64", "i32", "u8", "u64", "usize", "char", "byte",
  "bytes", "double",
  // the parts of the syntax and of a declaration
  "parameter", "argument", "field", "variant", "function", "method", "module", "binding",
  "declaration", "identifier", "statement", "expression", "literal", "annotation", "operator",
  "generic", "clause", "branch", "arm", "label", "attribute", "handler", "comment", "token",
  "block", "brace", "bracket", "parentheses", "colon", "comma", "semicolon", "quote", "arrow",
  "backslash", "underscore", "delimiter", "prefix", "suffix", "exponent", "escape", "interpolation",
  "newline", "indent", "tab", "space", "bom", "line", "file", "scope", "signature", "initialiser",
  "initializer", "keyword", "directive", "visibility", "index", "element", "key", "constant",
  // the bases and the digits a numeric literal is written in
  "hex", "decimal", "binary", "octal", "digit", "case",
];

/** The construct words as a matcher: a whole word in either case, singular or plural (`bracket`
 *  matches `brackets`, `tab` matches `tabs`). A plural is a construct word too — "Replace the tabs
 *  with spaces" names the same thing as "Replace the tab". */
const CONSTRUCT_PATTERN: RegExp = new RegExp(
  `\\b(?:${CONSTRUCT_WORDS.join("|")})(?:s|es)?\\b`,
  "i",
);

/** The forms of pointer a message can carry, in the order they are tried. A match is what makes a
 *  message concrete and what makes it name a construct. */
const POINTER_PATTERNS: ReadonlyArray<{ readonly id: string; readonly pattern: RegExp }> = [
  // a quoted or backticked token: '...', "...", `...`
  { id: "a quoted or backticked token", pattern: /`[^`]+`|'[^']+'|"[^"]+"/ },
  // a code form: an arrow, a comment delimiter, an escape, a base prefix, a code point, a bracketed
  // form ([T], [K, V], { }) or the ? / ?? of the optional operators
  {
    id: "a code form",
    pattern: /->|=>|\/\*|\*\/|\\[nrt0xu]|0x[0-9a-fA-F]|0b[01]|0o[0-7]|U\+[0-9A-Fa-f]{4}|\[[^\]\s]+\]|\{[^}\s]*\}|\?\?|\?|::|==|!=/,
  },
  // an upper-case token: a type name, an acronym, a line ending, a standard
  { id: "an upper-case token", pattern: /\b[A-Z][A-Z0-9-]{1,}\b/ },
  // a number: a literal, a count, a line
  { id: "a number", pattern: /\b\d+(?:\.\d+)?\b/ },
  { id: "a language construct", pattern: CONSTRUCT_PATTERN },
];

/** The first kind of pointer `text` carries, or `null` when it carries none. */
function pointerIn(text: string): string | null {
  for (const { id, pattern } of POINTER_PATTERNS) {
    if (pattern.test(text)) return id;
  }
  return null;
}

/** The first word of a sentence, lower-cased and stripped of surrounding punctuation. */
function firstWord(text: string): string {
  const word = text.trim().split(/\s+/)[0] ?? "";
  return word.toLowerCase().replace(/^[^a-z]+/, "").replace(/[^a-z-]+$/, "");
}

/** The words of a text: its whitespace-separated runs that carry a letter or a digit. */
function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** True when a field says nothing: empty, a placeholder, or a single word. */
function saysNothing(text: string): boolean {
  return PLACEHOLDERS.has(text.trim().toLowerCase()) || wordCount(text) < 2;
}

// ---- the score -----------------------------------------------------------------------------

/** One check, as it came out for one message. */
export interface ActionabilityCheck {
  readonly id: ActionabilityCheckId;
  /** What the check asks. */
  readonly question: string;
  /** The points the check was worth. */
  readonly weight: number;
  /** Whether the message satisfied it. */
  readonly passed: boolean;
  /** Why it failed, as one line; `null` when it passed. */
  readonly reason: string | null;
}

/** The actionability score of one message. */
export interface ActionabilityScore {
  /** The points the satisfied checks add up to, `0..MAX_ACTIONABILITY_POINTS`. */
  readonly points: number;
  /** The points a message can score: `MAX_ACTIONABILITY_POINTS`. */
  readonly maxPoints: number;
  /** `points / maxPoints`, rounded to four decimals: `1` when every check passed. */
  readonly score: number;
  /** The five checks, in the order `ACTIONABILITY_CHECKS` lists them. */
  readonly checks: readonly ActionabilityCheck[];
  /** One line per failed check, in check order. Empty when the score is `1`. */
  readonly reasons: readonly string[];
  /** True when every check passed. */
  readonly perfect: boolean;
}

/** Round to four decimals, so a score is a value a test can compare exactly. */
export function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** Run one check over a message. */
function runCheck(id: ActionabilityCheckId, message: MessageFields): { passed: boolean; reason: string | null } {
  const cause = causeWithDetail(message);
  const fix = message.fix.trim();
  switch (id) {
    case "has-cause":
      return saysNothing(cause)
        ? { passed: false, reason: "the message has no cause: the cause is empty, a placeholder or one word" }
        : { passed: true, reason: null };
    case "has-fix":
      return saysNothing(fix)
        ? { passed: false, reason: "the message has no fix: the fix is empty, a placeholder or one word" }
        : { passed: true, reason: null };
    case "fix-is-instruction": {
      if (saysNothing(fix)) {
        return { passed: false, reason: "the fix is not an instruction: there is no fix to read" };
      }
      const word = firstWord(fix);
      return IMPERATIVE_VERBS.has(word)
        ? { passed: true, reason: null }
        : {
            passed: false,
            reason: `the fix opens with '${word}', which is not an imperative verb`,
          };
    }
    case "fix-is-concrete": {
      if (saysNothing(fix)) {
        return { passed: false, reason: "the fix names nothing concrete: there is no fix to read" };
      }
      return pointerIn(fix) === null
        ? {
            passed: false,
            reason: "the fix names no concrete token, code form, type, construct or line",
          }
        : { passed: true, reason: null };
    }
    case "names-construct": {
      const text = messageText(message);
      return pointerIn(text) === null
        ? {
            passed: false,
            reason: "the message names no construct, token, type or line",
          }
        : { passed: true, reason: null };
    }
  }
}

/** Score one message: the five checks, the points they add up to and the reasons they failed. */
export function scoreMessage(message: MessageFields): ActionabilityScore {
  const checks: ActionabilityCheck[] = [];
  const reasons: string[] = [];
  let points = 0;
  for (const spec of ACTIONABILITY_CHECKS) {
    const { passed, reason } = runCheck(spec.id, message);
    if (passed) points += spec.weight;
    if (!passed && reason !== null) reasons.push(reason);
    checks.push({ id: spec.id, question: spec.question, weight: spec.weight, passed, reason });
  }
  return {
    points,
    maxPoints: MAX_ACTIONABILITY_POINTS,
    score: round4(points / MAX_ACTIONABILITY_POINTS),
    checks,
    reasons,
    perfect: points === MAX_ACTIONABILITY_POINTS,
  };
}

/** Score one diagnostic record. `detail` is the concrete text the pass attached beside the record
 *  (`buildDiagnostic` appends it to the cause when it renders); the record alone is scored when it
 *  is omitted. */
export function scoreDiagnostic(record: DiagnosticRecord, detail?: string): ActionabilityScore {
  const message: MessageFields =
    detail === undefined
      ? {
          code: record.code,
          title: record.title,
          cause: record.cause,
          fix: record.fix,
        }
      : {
          code: record.code,
          title: record.title,
          cause: record.cause,
          fix: record.fix,
          detail,
        };
  return scoreMessage(message);
}

// ---- the replay ----------------------------------------------------------------------------

/** One diagnostic the corpus produced, with its score. */
export interface ReplayedDiagnostic {
  /** The corpus case that produced it: the case id, the file stem. */
  readonly caseId: string;
  /** The record: the four message fields and the location, the file named `<case id>.setu`. */
  readonly record: DiagnosticRecord;
  /** The detail the pass attached beside the record, or `null` when it attached none (the parser,
   *  the HIR lowering and the JavaScript backend already append it to the cause). */
  readonly detail: string | null;
  /** The actionability score of the message. */
  readonly score: ActionabilityScore;
}

/** How often one check failed for one code. */
export interface CheckFailure {
  readonly id: ActionabilityCheckId;
  readonly count: number;
}

/** The aggregate for one diagnostic code. */
export interface CodeActionability {
  readonly code: string;
  /** How many records the code produced in the replay. */
  readonly records: number;
  /** The mean score of those records, rounded to four decimals. */
  readonly meanScore: number;
  /** The lowest score of those records. */
  readonly lowestScore: number;
  /** How many of those records scored `1`. */
  readonly perfect: number;
  /** The checks that failed, most frequent first, then by id. Empty when every record scored `1`. */
  readonly failures: readonly CheckFailure[];
}

/** The aggregate over every record of the replay. */
export interface OverallActionability {
  /** How many records were scored. */
  readonly records: number;
  /** The mean score of every record, rounded to four decimals. */
  readonly meanScore: number;
  /** The lowest score of any record. */
  readonly lowestScore: number;
  /** How many records scored `1`. */
  readonly perfect: number;
  /** The pass rate of each check over every record, in `ACTIONABILITY_CHECKS` order. */
  readonly checks: readonly {
    readonly id: ActionabilityCheckId;
    readonly question: string;
    readonly passed: number;
    readonly failed: number;
    /** `passed / records`, rounded to four decimals; `1` when there are no records. */
    readonly passRate: number;
  }[];
}

/** The report of one replay of the corpus. */
export interface ReplayReport {
  /** The corpus directories the replay read, in the order they were given. */
  readonly directories: readonly string[];
  /** How many cases were replayed. */
  readonly cases: number;
  /** How many of those cases produced at least one diagnostic. */
  readonly casesWithDiagnostics: number;
  /** How many diagnostics were collected and scored. */
  readonly diagnosticCount: number;
  /** How many distinct codes the corpus produced. */
  readonly distinctCodes: number;
  /** Every diagnostic, in case order and then the pipeline's pass order. */
  readonly diagnostics: readonly ReplayedDiagnostic[];
  /** The aggregate for every code, worst mean score first, then by code. */
  readonly byCode: readonly CodeActionability[];
  /** The aggregate over every record. */
  readonly overall: OverallActionability;
  /** The lowest-scoring records that lost a point, worst first, then by case id, code and
   *  position. At most `lowestLimit` of them; empty when every record scored `1`. */
  readonly lowest: readonly ReplayedDiagnostic[];
  /** How many records `lowest` may hold. */
  readonly lowestLimit: number;
  /** Every problem with the corpus itself, in the order the directories were given. */
  readonly issues: readonly CorpusIssue[];
  /** True when the corpus loaded clean and at least one diagnostic was scored. */
  readonly ok: boolean;
}

/** The options of one replay. */
export interface ReplayOptions {
  /** How many lowest-scoring records the report lists. 10 by default. */
  readonly lowest?: number;
}

/** The default number of lowest-scoring records a report lists. */
export const DEFAULT_LOWEST = 10;

/** The detail a pass attached beside its diagnostic, or `null`.
 *
 * The name-resolver, the type checker, the exhaustiveness check and the option ergonomics put the
 * concrete text on the diagnostic as `detail`; the parser, the HIR lowering and the JavaScript
 * backend append it to the cause and carry no field. The field is not on the `Diagnostic` type, so
 * it is read here, once, and checked to be a non-empty string. */
function detailOf(diagnostic: Diagnostic): string | null {
  const detail = (diagnostic as { readonly detail?: unknown }).detail;
  if (typeof detail !== "string") return null;
  const trimmed = detail.trim();
  return trimmed === "" ? null : trimmed;
}

/** Lift one diagnostic of one case to a record and score it. */
function replayOne(caseId: string, source: string, diagnostic: Diagnostic): ReplayedDiagnostic {
  const detail = detailOf(diagnostic);
  const record = fromDiagnostic(diagnostic, `${caseId}.setu`, source);
  const score = detail === null ? scoreDiagnostic(record) : scoreDiagnostic(record, detail);
  return { caseId, record, detail, score };
}

/** Compare two strings by code unit: the order every listing in this module uses. */
function byString(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** The order the lowest-scoring list uses: worst score first, then case id, code and position, so
 *  the list is the same on every run. */
function byWorst(a: ReplayedDiagnostic, b: ReplayedDiagnostic): number {
  if (a.score.points !== b.score.points) return a.score.points - b.score.points;
  const byCase = byString(a.caseId, b.caseId);
  if (byCase !== 0) return byCase;
  const byCode = byString(a.record.code, b.record.code);
  if (byCode !== 0) return byCode;
  if (a.record.location.line !== b.record.location.line) {
    return a.record.location.line - b.record.location.line;
  }
  return a.record.location.column - b.record.location.column;
}

/** The mean of a list of scores, rounded to four decimals; `0` for an empty list. */
function meanScore(scores: readonly number[]): number {
  if (scores.length === 0) return 0;
  return round4(scores.reduce((sum, value) => sum + value, 0) / scores.length);
}

/** Aggregate the records of one code. */
function aggregateCode(code: string, records: readonly ReplayedDiagnostic[]): CodeActionability {
  const scores = records.map((entry) => entry.score.score);
  const counts = new Map<ActionabilityCheckId, number>();
  for (const entry of records) {
    for (const check of entry.score.checks) {
      if (check.passed) continue;
      counts.set(check.id, (counts.get(check.id) ?? 0) + 1);
    }
  }
  const failures: CheckFailure[] = [...counts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => (a.count === b.count ? byString(a.id, b.id) : b.count - a.count));
  return {
    code,
    records: records.length,
    meanScore: meanScore(scores),
    lowestScore: scores.reduce((min, value) => (value < min ? value : min), 1),
    perfect: records.filter((entry) => entry.score.perfect).length,
    failures,
  };
}

/** Aggregate every record of a replay. */
function aggregateOverall(diagnostics: readonly ReplayedDiagnostic[]): OverallActionability {
  const records = diagnostics.length;
  const scores = diagnostics.map((entry) => entry.score.score);
  const checks = ACTIONABILITY_CHECKS.map((spec) => {
    const passed = diagnostics.filter(
      (entry) => entry.score.checks.find((check) => check.id === spec.id)?.passed === true,
    ).length;
    const failed = records - passed;
    return {
      id: spec.id,
      question: spec.question,
      passed,
      failed,
      passRate: records === 0 ? 1 : round4(passed / records),
    };
  });
  return {
    records,
    meanScore: meanScore(scores),
    lowestScore: records === 0 ? 1 : scores.reduce((min, value) => (value < min ? value : min), 1),
    perfect: diagnostics.filter((entry) => entry.score.perfect).length,
    checks,
  };
}

/** Replay a list of already-loaded corpora: compile every case, collect every diagnostic, score
 *  it, and aggregate the scores per code and overall.
 *
 * The cases are walked in the order the corpora give them, which is ascending id order, and each
 * case's diagnostics keep the pipeline's pass order, so the report is a pure function of the
 * corpora. A corpus issue is carried into `issues` and clears `ok`; the cases that did load are
 * still replayed, so one unreadable file does not hide the rest of the report. */
export function replayDiagnostics(
  corpora: readonly LoadedCorpus[],
  options: ReplayOptions = {},
): ReplayReport {
  const lowestLimit = options.lowest ?? DEFAULT_LOWEST;
  const diagnostics: ReplayedDiagnostic[] = [];
  const issues: CorpusIssue[] = [];
  let cases = 0;
  let casesWithDiagnostics = 0;
  for (const corpus of corpora) {
    issues.push(...corpus.issues);
    for (const item of corpus.cases) {
      cases += 1;
      const compiled = compileToJs(item.source);
      if (compiled.diagnostics.length > 0) casesWithDiagnostics += 1;
      for (const diagnostic of compiled.diagnostics) {
        diagnostics.push(replayOne(item.id, item.source, diagnostic));
      }
    }
  }

  const grouped = new Map<string, ReplayedDiagnostic[]>();
  for (const entry of diagnostics) {
    const group = grouped.get(entry.record.code);
    if (group === undefined) grouped.set(entry.record.code, [entry]);
    else group.push(entry);
  }
  const byCode = [...grouped.entries()]
    .map(([code, records]) => aggregateCode(code, records))
    .sort((a, b) =>
      a.meanScore === b.meanScore ? byString(a.code, b.code) : a.meanScore - b.meanScore,
    );

  // Only the records that lost a point: a perfect record has no reason to show, so listing it
  // would only pad the list.
  const lowest = diagnostics
    .filter((entry) => !entry.score.perfect)
    .sort(byWorst)
    .slice(0, Math.max(0, lowestLimit));

  return {
    directories: corpora.map((corpus) => corpus.directory),
    cases,
    casesWithDiagnostics,
    diagnosticCount: diagnostics.length,
    distinctCodes: grouped.size,
    diagnostics,
    byCode,
    overall: aggregateOverall(diagnostics),
    lowest,
    lowestLimit,
    issues,
    ok: issues.length === 0 && diagnostics.length > 0,
  };
}

/** Load one corpus directory and replay it. */
export function replayCorpusDirectory(
  directory: string,
  options: ReplayOptions = {},
): ReplayReport {
  return replayDiagnostics([loadCorpus(directory)], options);
}

/** Load several corpus directories and replay them as one corpus, in the order given. */
export function replayCorpusDirectories(
  directories: readonly string[],
  options: ReplayOptions = {},
): ReplayReport {
  return replayDiagnostics(
    directories.map((directory) => loadCorpus(directory)),
    options,
  );
}

/** The sub-directories of the conformance corpus this build ships: the cases of WP-030 and the
 *  error corpus. The default set a whole-corpus replay reads. */
export const CORPUS_SUBDIRECTORIES: readonly string[] = ["core", "edge", "errors"];

/** Replay the whole conformance corpus under `root` (`tests/fixtures/corpus`): the directories
 *  `CORPUS_SUBDIRECTORIES` names, in that order. */
export function replayConformanceCorpus(
  root: string,
  options: ReplayOptions = {},
): ReplayReport {
  return replayCorpusDirectories(
    CORPUS_SUBDIRECTORIES.map((name) => `${root}/${name}`),
    options,
  );
}

// ---- the report ----------------------------------------------------------------------------

/** One line naming a replayed diagnostic: the score, the code, the case and the position. */
function recordLine(entry: ReplayedDiagnostic): string {
  const { file, line, column } = entry.record.location;
  return `${entry.score.score.toFixed(2)} ${entry.record.code} ${file}:${String(line)}:${String(column)} ${entry.record.title}`;
}

/** The report as text: the counts, the per-code aggregate worst first, and the lowest-scoring
 *  records with the reason each one lost its points. No timestamps, so the text is stable. */
export function formatReplayReport(report: ReplayReport): string {
  const lines: string[] = [];
  for (const issue of report.issues) {
    lines.push(`ISSUE ${issue.file}: ${issue.message}`);
  }
  const caseNoun = report.cases === 1 ? "case" : "cases";
  const recordNoun = report.diagnosticCount === 1 ? "record" : "records";
  lines.push(
    `replay: ${String(report.cases)} ${caseNoun}, ${String(report.casesWithDiagnostics)} with diagnostics, ${String(report.diagnosticCount)} ${recordNoun} scored, ${String(report.distinctCodes)} codes, mean ${report.overall.meanScore.toFixed(2)}`,
  );
  for (const check of report.overall.checks) {
    lines.push(
      `check ${check.id}: ${String(check.passed)} passed, ${String(check.failed)} failed (${check.passRate.toFixed(2)}) - ${check.question}`,
    );
  }
  lines.push("by code (worst first):");
  for (const entry of report.byCode) {
    const failures =
      entry.failures.length === 0
        ? ""
        : ` | failed: ${entry.failures.map((item) => `${item.id} x${String(item.count)}`).join(", ")}`;
    lines.push(
      `  ${entry.code} mean ${entry.meanScore.toFixed(2)} lowest ${entry.lowestScore.toFixed(2)} records ${String(entry.records)}${failures}`,
    );
  }
  lines.push(
    `lowest ${String(report.lowest.length)} of ${String(report.diagnosticCount)} records below 1.00:`,
  );
  for (const entry of report.lowest) {
    lines.push(`  ${recordLine(entry)}`);
    for (const reason of entry.score.reasons) lines.push(`    - ${reason}`);
  }
  return lines.join("\n") + "\n";
}
