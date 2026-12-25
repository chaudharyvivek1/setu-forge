/** Setu compiler — the AST duplicate helper check (WP-127, LONG-006).
 *
 * LONG-006 ("Duplicate helpers and the AST duplicate check") says the same helper written twice
 * is a correctness problem, not a style one: the two copies drift, and a later fix lands in only
 * one of them. It also says how the check must work — "on the AST, not the text: two functions
 * with the same normalised body (names and literals ignored) are reported with both locations",
 * and that it is a warning (W1050 family).
 *
 * What this pass does, and what it does not:
 *
 *   - It looks at the module-level `fnDecl` items of one `SourceFile`, in source order, and
 *     compares every pair of them. Nothing else is a candidate: a `task` inside an `agent`, an
 *     `impl` method, a `macro` and a `trait` signature are not module-level functions, so a
 *     helper that is duplicated between a module function and a method is not this check's
 *     report (the plan's wording is "two functions"; the pass keeps to the narrow reading).
 *   - Two functions are reported as `same-body` when their bodies have the same *normalised
 *     shape*: the body is serialised node by node, every identifier-like name is replaced by the
 *     position of its first occurrence (`$0`, `$1`, …), and a literal contributes its kind but
 *     never its value. `fn a(x: int) -> int { x + 1 }` and `fn b(y: int) -> int { y + 2 }`
 *     therefore share a shape; `x + 1` and `x - 1` do not, because the operator is part of the
 *     shape.
 *   - Two functions are reported as `same-name-shape` when their names differ only by a suffix:
 *     the two names tokenise (`parse`, `parse_helper`, `sum`, `sum2`, `fetchUser`,
 *     `fetchUserV2`) and one token list is a strict prefix of the other, with at most two extra
 *     tokens. Equal names are the same shape too — a second `fn helper` is a duplicate.
 *   - A pair that is both is reported once, as `same-body`: the stronger reason wins.
 *
 * The result is a list of findings `{ name, other, line, reason }`, where `name` is the later
 * declaration (the duplicate), `other` the earlier one (the original) and `line` the 1-based line
 * the later declaration starts on. Findings are sorted by line, then name, then other, then
 * reason, and the report carries the same text rendering every time: same AST and source in,
 * same report out.
 *
 * Purity: the pass reads the AST and the source text and writes neither. It holds no state
 * between calls — the name table of one function's body is local to that function — so two runs
 * over the same input give deep-equal results.
 *
 * Line numbers: AST spans are UTF-8 byte offsets (`src/frontend/token.ts`), so `lineAtByte`
 * walks the source counting UTF-8 byte lengths rather than string indices; a source with
 * non-ASCII text still reports the right line.
 *
 * Diagnostic record: W1050, `Duplicate helper function`. The plan's diagnostic catalogue
 * (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no page for a duplicate-helper warning
 * — the only mention of the code is LONG-006's "W1050 family" — so the title, cause and fix
 * below are this work package's wording, written to PROC-017 / docs/diagnostics/style-guide.md,
 * and are to be replaced by the plan's record verbatim when a page exists. The table is not
 * registered in `tools/check-diagnostic-style.mjs` (`TABLE_SOURCES`) because that file is not
 * this work package's to edit; the record follows the rules there and the acceptance test
 * checks them.
 *
 * Plan: LONG-006 (duplicate helpers and the AST duplicate check), WP-127, PROC-017 (diagnostic
 * message style).
 */

import type { AstNode, FnDecl, SourceFile } from "../frontend/ast.js";
import { isAstNode } from "../frontend/ast.js";
import type { Severity } from "../frontend/token.js";

// ---- the diagnostic record ---------------------------------------------------------------------

/** The diagnostic code this pass can report. */
export type DuplicateDiagnosticCode = "W1050";

/** The fixed fields of one diagnostic record, the shape the rest of the compiler uses. */
export interface DuplicateDiagnosticRecord {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass. W1050 is this work package's wording (see the module
 *  comment: the plan carries no page for the code). */
export const DUPLICATE_DIAGNOSTIC_RECORDS: Readonly<
  Record<DuplicateDiagnosticCode, DuplicateDiagnosticRecord>
> = Object.freeze({
  W1050: Object.freeze({
    code: "W1050",
    severity: "warning",
    title: "Duplicate helper function",
    cause:
      "Two module-level functions have the same normalised body once names and literal values are ignored.",
    fix: "Keep one function and call it from both places.",
  }),
});

// ---- the result --------------------------------------------------------------------------------

/** Why a pair of functions is reported. */
export type DuplicateReason = "same-body" | "same-name-shape";

/** One duplicate: `name` (the later declaration) duplicates `other` (the earlier one). */
export interface DuplicateFinding {
  /** The later function's name — the copy. */
  readonly name: string;
  /** The earlier function's name — the original. */
  readonly other: string;
  /** The 1-based line the later function's declaration starts on. */
  readonly line: number;
  /** Why the pair is a duplicate. */
  readonly reason: DuplicateReason;
}

/** The result of the duplicate check for one file. */
export interface DuplicateReport {
  /** The findings, sorted by line, then name, then other, then reason. */
  readonly findings: readonly DuplicateFinding[];
  /** How many module-level functions were considered. */
  readonly functions: number;
  /** How many findings there are (`findings.length`, spelled out for callers that count). */
  readonly duplicates: number;
  /** The deterministic text rendering of the report (`renderDuplicateReport`). */
  readonly text: string;
}

// ---- names -------------------------------------------------------------------------------------

/** Compare two strings by code unit — deterministic across locales, unlike `localeCompare`. */
function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** The token list of an identifier: `_` and `-` separate, camelCase humps separate, digit runs
 *  separate, every token lower-cased. `fetchUserV2` → `["fetch", "user", "v", "2"]`. */
export function nameTokens(name: string): readonly string[] {
  const out: string[] = [];
  for (const chunk of name.split(/[^A-Za-z0-9]+/)) {
    if (chunk.length === 0) continue;
    const parts = chunk.match(/[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+/g);
    if (parts === null) {
      out.push(chunk.toLowerCase());
      continue;
    }
    for (const part of parts) out.push(part.toLowerCase());
  }
  return out;
}

/** The most suffix tokens two same-name-shape names may differ by. */
export const MAX_SUFFIX_TOKENS = 2;

/** True when `a` and `b` differ only by a suffix: equal names, or one token list is a strict
 *  prefix of the other with at most `MAX_SUFFIX_TOKENS` tokens left over. */
export function sameNameShape(a: string, b: string): boolean {
  if (a === b) return true;
  const left = nameTokens(a);
  const right = nameTokens(b);
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  if (shorter.length === 0) return false;
  if (longer.length - shorter.length > MAX_SUFFIX_TOKENS) return false;
  for (let i = 0; i < shorter.length; i += 1) {
    if (shorter[i] !== longer[i]) return false;
  }
  return true;
}

// ---- normalisation -----------------------------------------------------------------------------

/** The name a renamed identifier takes, by the position of its first appearance in the body. */
function rename(name: string, names: Map<string, string>): string {
  const seen = names.get(name);
  if (seen !== undefined) return seen;
  const fresh = `$${names.size}`;
  names.set(name, fresh);
  return fresh;
}

/** The normalised shape of one AST node: its kind, then its fields (sorted by key, `span`
 *  dropped) with every `name` field renamed positionally and a literal's `text` dropped. */
function shapeOfNode(node: AstNode, names: Map<string, string>): string {
  const record = node as unknown as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort(compareStrings)) {
    if (key === "span") continue;
    if (node.kind === "literal" && key === "text") continue;
    const value = record[key];
    if (key === "name" && typeof value === "string") {
      parts.push(`${key}:${rename(value, names)}`);
    } else {
      parts.push(`${key}:${shapeOf(value, names)}`);
    }
  }
  return `${node.kind}(${parts.join(",")})`;
}

/** The normalised shape of any AST value: node, array, scalar. */
function shapeOf(value: unknown, names: Map<string, string>): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => shapeOf(item, names)).join(",")}]`;
  }
  if (isAstNode(value)) return shapeOfNode(value, names);
  const record = value as Record<string, unknown>;
  const fields = Object.keys(record)
    .sort(compareStrings)
    .map((key) => `${key}:${shapeOf(record[key], names)}`);
  return `{${fields.join(",")}}`;
}

/** The normalised body of a function: its AST shape with identifiers renamed positionally and
 *  literal values ignored. Equal strings mean the two bodies are copies of each other. */
export function normaliseBody(fn: FnDecl): string {
  return shapeOfNode(fn.body, new Map<string, string>());
}

// ---- lines -------------------------------------------------------------------------------------

/** The 1-based line of a UTF-8 byte offset in `source`. Spans are byte offsets, so the walk
 *  counts UTF-8 byte lengths rather than string indices. */
export function lineAtByte(source: string, offset: number): number {
  let bytes = 0;
  let line = 1;
  for (const char of source) {
    if (bytes >= offset) break;
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (char === "\n") line += 1;
  }
  return line;
}

// ---- the check ---------------------------------------------------------------------------------

/** One module-level function the check considered. */
interface Candidate {
  readonly fn: FnDecl;
  readonly name: string;
  readonly line: number;
  readonly shape: string;
}

/** The module-level functions of a file, in source order, with their line and body shape. */
function candidatesOf(ast: SourceFile, source: string): Candidate[] {
  const out: Candidate[] = [];
  for (const item of ast.items) {
    if (item.kind !== "fnDecl") continue;
    const fn: FnDecl = item;
    out.push({
      fn,
      name: fn.name,
      line: lineAtByte(source, fn.span.start),
      shape: normaliseBody(fn),
    });
  }
  return out;
}

/** The duplicate helper check for one file: the AST plus the source text the AST came from
 *  (needed only to turn the spans into line numbers). Pure: neither argument is modified. */
export function checkDuplicates(ast: SourceFile, source: string): DuplicateReport {
  const candidates = candidatesOf(ast, source);
  const findings: DuplicateFinding[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const original = candidates[i];
    if (original === undefined) continue;
    for (let j = i + 1; j < candidates.length; j += 1) {
      const copy = candidates[j];
      if (copy === undefined) continue;
      let reason: DuplicateReason | null = null;
      if (copy.shape === original.shape) reason = "same-body";
      else if (sameNameShape(copy.name, original.name)) reason = "same-name-shape";
      if (reason === null) continue;
      findings.push({ name: copy.name, other: original.name, line: copy.line, reason });
    }
  }
  findings.sort(
    (a, b) =>
      a.line - b.line ||
      compareStrings(a.name, b.name) ||
      compareStrings(a.other, b.other) ||
      compareStrings(a.reason, b.reason),
  );
  return {
    findings,
    functions: candidates.length,
    duplicates: findings.length,
    text: renderDuplicateReport(findings, candidates.length),
  };
}

// ---- the report --------------------------------------------------------------------------------

/** The width the reason column is padded to in the rendered report. */
const REASON_WIDTH = 16;

/** Render the findings as deterministic plain text, one line per finding:
 *
 *      duplicates: 2 finding(s) in 4 module-level function(s)
 *        line 12  same-body        dup duplicates original
 *        line 20  same-name-shape  parse_helper duplicates parse
 *
 *  A report with no findings is one line: `duplicates: 0 finding(s) in 4 module-level
 *  function(s)`. */
export function renderDuplicateReport(
  findings: readonly DuplicateFinding[],
  functions: number,
): string {
  const header = `duplicates: ${findings.length} finding(s) in ${functions} module-level function(s)`;
  if (findings.length === 0) return header;
  const lines = findings.map(
    (finding) =>
      `  line ${finding.line}  ${finding.reason.padEnd(REASON_WIDTH)}${finding.name} duplicates ${finding.other}`,
  );
  return [header, ...lines].join("\n");
}
