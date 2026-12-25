/** Setu compiler — migration guide support: the deprecation table, the deprecation check and the
 *  mechanical rewrites (WP-108).
 *
 *     checkDeprecations(source, table?) -> DeprecationDiagnostic[]
 *     migrate(source, table?)           -> MigrationResult
 *
 * What this module is. WP-108 ("Migration guide and deprecation tooling") asks for the deprecation
 * tooling the migration guide describes: a table of deprecated forms, a check over a source text
 * that reports a use of one with its replacement, and a `migrate` that rewrites the replacements
 * that are mechanical. The guide is `docs/guides/migration.md`.
 *
 * The model. One `DeprecationEntry` is one row of the register: the form (a construct or a
 * spelling), the language version it is deprecated in, the version it is due for removal, the
 * replacement, the diagnostic code it reports, and whether the replacement can be rewritten by a
 * program (`"mechanical"`) or needs a person (`"manual"`). `DEPRECATION_TABLE` is the register
 * this repository ships; a caller may pass its own table instead — the check and the rewrite are
 * pure functions of the source text and the table.
 *
 * The codes. W1034 "Deprecated item used" and W1035 "Deprecated item without a replacement" are
 * the plan's own records for exactly this (`docs/setu-plan/02-compiler/diagnostics/W1034.md`,
 * `W1035.md`); their wording below is the plan's `Compiler record` verbatim. No pass in `src/`
 * reported either code before this module, so the two are the next free codes of the warning
 * family in the implementation. W1034 is reported for a use of a deprecated form whose entry names
 * a replacement; W1035 for an entry that names none (`replacement: null`). The codes are warnings:
 * the compiler still accepts every deprecated form, so a warning does not stop a build.
 *
 * How a form is found. The check lexes the source with the compiler's own lexer
 * (`src/frontend/lexer.ts`) and matches tokens, never the raw text: a spelling that appears in a
 * comment, in a string literal or in a doc comment is not a use, because those are trivia or a
 * single string token, not the token sequence a detector matches. A detector is keyed by the
 * entry's `id`; an entry whose id has no detector is reported by nothing and is skipped, so a
 * table may carry an entry for a form this module does not yet match.
 *
 * What a rewrite may touch. `migrate` applies only the edits its detectors produce for entries
 * whose `rewrite` is `"mechanical"`, at the UTF-8 byte spans the lexer gave, and it leaves every
 * other byte of the source as it was — comments, whitespace, line endings and the deprecated
 * forms it cannot rewrite all survive unchanged. Edits are applied left to right and an edit that
 * overlaps one already applied is dropped, so two hits on the same range never corrupt the text.
 * `migrate` returns the input unchanged (`changed: false`) when there is nothing to rewrite.
 *
 * The register's status. This compiler (0.0.1) deprecates nothing yet: no Setu release has retired
 * a form. The three entries below are therefore `status: "provisional"` — WP-108 records them so
 * the check and the rewrite have real forms to work on, and each is a form the compiler of this
 * repository accepts today alongside its replacement, which is what makes the rewrite verifiable.
 * A form becomes `status: "announced"` when it goes through PROC-010 (the deprecation policy: two
 * minor releases of warning, a migration note, then removal), and `removedIn` is that date two
 * minor releases after `deprecatedIn` (ADR-066). Nothing here claims the compiler warns about
 * these forms on its own: this module is the warning, and it is not wired into `setuc check` —
 * that is the CLI's file to change, not WP-108's.
 *
 * Gaps. The table is not in `TABLE_SOURCES` in `tools/check-diagnostic-style.mjs` (that file is
 * not WP-108's to edit), so W1034 and W1035 are not in the generated message catalogue
 * (`docs/diagnostics/messages.md`) yet. The records still follow the style guide: the plan's
 * wording verbatim, and the form or the replacement appended to the cause and the fix.
 *
 * Plan: WP-108, PROC-010 (deprecation policy), ADR-065 (public API stability), ADR-066
 * (deprecation is a warning for two releases), PROC-009 (versioning and compatibility), W1034,
 * W1035, GRAM-004 (statement grammar), LANG optional-type, LANG-068 (propagation with `?`).
 */

import { lex } from "../frontend/lexer.js";
import type { Diagnostic, Span, Token } from "../frontend/token.js";

// ---- the diagnostic records --------------------------------------------------------------------

/** The diagnostic codes the deprecation check reports. */
export type DeprecationCode = "W1034" | "W1035";

/** A stable diagnostic record: the fields every code of the deprecation check carries. */
export interface DeprecationDiagnosticRecord {
  readonly code: DeprecationCode;
  readonly severity: "warning";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The two records of the deprecation check, the plan's `Compiler record` verbatim.
 *
 *  W1034 is the plan's "Deprecated item used" and W1035 its "Deprecated item without a
 *  replacement"; the plan's pages are `docs/setu-plan/02-compiler/diagnostics/W1034.md` and
 *  `W1035.md`. Neither code is reported by any other pass in `src/`.
 */
export const DEPRECATION_DIAGNOSTIC_RECORDS: Readonly<
  Record<DeprecationCode, DeprecationDiagnosticRecord>
> = Object.freeze({
  W1034: Object.freeze({
    code: "W1034",
    severity: "warning",
    title: "Deprecated item used",
    cause: "The code uses an item marked deprecated.",
    fix: "Switch to the replacement named in the message.",
  }),
  W1035: Object.freeze({
    code: "W1035",
    severity: "warning",
    title: "Deprecated item without a replacement",
    cause: "A deprecated item names no replacement.",
    fix: "Document the migration path.",
  }),
});

// ---- the deprecation table ---------------------------------------------------------------------

/** How a deprecated form is replaced: by a program (`mechanical`) or by a person (`manual`). */
export type RewriteKind = "mechanical" | "manual";

/** Where an entry stands in the deprecation process (PROC-010). */
export type DeprecationStatus = "provisional" | "announced";

/** One row of the deprecation register: one deprecated form and what replaces it. */
export interface DeprecationEntry {
  /** Stable key of the entry; the detector that finds the form is keyed by it too. */
  readonly id: string;
  /** The deprecated construct or spelling, in prose. */
  readonly form: string;
  /** A one-line example of the deprecated form. */
  readonly sample: string;
  /** The language version the form is deprecated in (PROC-009: the language's own semver). */
  readonly deprecatedIn: string;
  /** The version the form is due for removal: two minor releases later (ADR-066). */
  readonly removedIn: string;
  /** What replaces the form, in prose; `null` when the entry names no replacement (W1035). */
  readonly replacement: string | null;
  /** The diagnostic code the check reports for a use of the form. */
  readonly code: DeprecationCode;
  /** Whether `migrate` can rewrite the replacement itself, or a person has to make it. */
  readonly rewrite: RewriteKind;
  /** `provisional` — recorded by WP-108, not yet announced; `announced` — through PROC-010. */
  readonly status: DeprecationStatus;
  /** Why the form is deprecated, and what the rewrite leaves to a person. */
  readonly note: string;
}

/** The deprecation register: the entries the check and the rewrite read, in table order. */
export type DeprecationTable = readonly DeprecationEntry[];

/** The deprecation register this repository ships (WP-108). Every entry is provisional: see the
 *  module comment — no Setu release has retired a form yet, and the compiler still accepts each
 *  deprecated form beside its replacement. */
export const DEPRECATION_TABLE: DeprecationTable = Object.freeze([
  Object.freeze({
    id: "semicolon-terminator",
    form: "a semicolon between two statements",
    sample: "let x = 1; return x",
    deprecatedIn: "0.1",
    removedIn: "0.3",
    replacement: "a newline between the two statements",
    code: "W1034" as DeprecationCode,
    rewrite: "mechanical" as RewriteKind,
    status: "provisional" as DeprecationStatus,
    note:
      "GRAM-004 separates statements by a newline; the parser still accepts a ';' after a statement. A ';' that discards a block's last value is not this form and is left alone.",
  }),
  Object.freeze({
    id: "option-type-written-out",
    form: "the type Option[T] written out",
    sample: "fn first(xs: list[Option[int]]) -> Option[int]",
    deprecatedIn: "0.1",
    removedIn: "0.3",
    replacement: "the optional type T?",
    code: "W1034" as DeprecationCode,
    rewrite: "mechanical" as RewriteKind,
    status: "provisional" as DeprecationStatus,
    note:
      "The optional-type page makes T? the shorthand for Option[T]. A nested Option, or a type that already ends in ?, is reported and left for a person.",
  }),
  Object.freeze({
    id: "try-catch-rethrow",
    form: "a try whose catch clause only rethrows the caught error",
    sample: "try { read(p) } catch e { throw e }",
    deprecatedIn: "0.1",
    removedIn: "0.3",
    replacement: "the ? operator on the call",
    code: "W1034" as DeprecationCode,
    rewrite: "manual" as RewriteKind,
    status: "provisional" as DeprecationStatus,
    note:
      "LANG-068 propagates with '?'. The rewrite needs a From impl for the error type (E4023), which this tool cannot check, so it is left to a person.",
  }),
]);

/** The entry of `table` with the given id, or `null`. */
export function entryById(id: string, table: DeprecationTable = DEPRECATION_TABLE): DeprecationEntry | null {
  return table.find((entry) => entry.id === id) ?? null;
}

// ---- byte offsets and source text --------------------------------------------------------------

/** The UTF-8 width of one code point. */
function utf8Width(cp: number): number {
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

/** The UTF-16 index in `text` of a UTF-8 byte offset. Spans from the lexer are byte offsets; a
 *  JavaScript string is indexed in UTF-16 code units, so an edit has to convert. An offset past
 *  the end of the text clamps to the end. */
function indexAtByte(text: string, byte: number): number {
  let bytes = 0;
  let i = 0;
  while (i < text.length && bytes < byte) {
    const cp = text.codePointAt(i) ?? 0;
    bytes += utf8Width(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  return i;
}

/** The text between two byte offsets. */
function sliceBytes(text: string, start: number, end: number): string {
  return text.slice(indexAtByte(text, start), indexAtByte(text, end));
}

/** The leading whitespace of the line a byte offset sits on: the indentation an edit copies when
 *  it turns a `;` on a shared line into a line break. */
function lineIndent(text: string, byte: number): string {
  const at = indexAtByte(text, byte);
  let start = at;
  while (start > 0 && text[start - 1] !== "\n") start -= 1;
  let end = start;
  while (end < text.length && (text[end] === " " || text[end] === "\t")) end += 1;
  return text.slice(start, end);
}

// ---- detectors ---------------------------------------------------------------------------------

/** One edit of the source: a byte span and the text that replaces it. */
interface Edit {
  readonly span: Span;
  readonly text: string;
}

/** One use of a deprecated form that a detector found. */
interface Hit {
  readonly span: Span;
  /** What the detector saw, appended to the record's cause. */
  readonly detail: string;
  /** The mechanical rewrite, or `null` when the replacement needs a person. */
  readonly edit: Edit | null;
}

/** A detector for one deprecated form: the tokens of the source in, the uses found out. */
type Detector = (tokens: readonly Token[], source: string) => readonly Hit[];

/** The token at `index`, or `undefined` past the end (the tsconfig's `noUncheckedIndexedAccess`
 *  makes every index a `Token | undefined`, and this names that). */
function at(tokens: readonly Token[], index: number): Token | undefined {
  return tokens[index];
}

/** The index of the `]` or `}` that closes the bracket at `openIndex`, or -1. A newline does not
 *  end the search: a type or a block may span lines. */
function matchingClose(tokens: readonly Token[], openIndex: number, open: "[" | "{", close: "]" | "}"): number {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i += 1) {
    const token = at(tokens, i);
    if (token === undefined) return -1;
    if (token.kind === open) depth += 1;
    else if (token.kind === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The index of the first token at or after `from` that is not a newline, or -1. */
function nextSignificant(tokens: readonly Token[], from: number): number {
  let i = from;
  while (i < tokens.length && at(tokens, i)?.kind === "newline") i += 1;
  return i < tokens.length ? i : -1;
}

/** `semicolon-terminator`: a `;` that separates two statements.
 *
 *  The `;` is a separator when the next token that is not a newline is neither the end of the file
 *  nor a `}` — a `;` before a `}` is the trailing `;` that discards a block's value (GRAM-004),
 *  which is the language, not a deprecated spelling, and is left alone. The edit deletes the `;`,
 *  and the whitespace up to the next token, when a line break already follows it; otherwise it
 *  replaces the `;` and the spaces after it with a line break and the indentation of the line the
 *  `;` sits on.
 */
function detectSemicolonTerminator(tokens: readonly Token[], source: string): readonly Hit[] {
  const hits: Hit[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = at(tokens, i);
    if (token === undefined || token.kind !== ";") continue;
    const nextIndex = nextSignificant(tokens, i + 1);
    const next = nextIndex === -1 ? undefined : at(tokens, nextIndex);
    if (next === undefined || next.kind === "}") continue;
    const between = sliceBytes(source, token.span.end, next.span.start);
    const edit: Edit = between.includes("\n")
      ? { span: token.span, text: "" }
      : { span: { start: token.span.start, end: next.span.start }, text: `\n${lineIndent(source, token.span.start)}` };
    hits.push({ span: token.span, detail: "A ';' separates two statements", edit });
  }
  return hits;
}

/** `option-type-written-out`: the type `Option[T]`, which is the long spelling of `T?`.
 *
 *  A nested `Option[Option[int]]`, or an argument that already ends in `?`, is reported without an
 *  edit: `T?` cannot nest, so the replacement is a person's call. The scan skips the tokens of an
 *  `Option[...]` it has matched, so the inner `Option` of a nested one is not reported twice.
 */
function detectOptionType(tokens: readonly Token[], source: string): readonly Hit[] {
  const hits: Hit[] = [];
  let i = 0;
  while (i < tokens.length) {
    const token = at(tokens, i);
    if (token === undefined || token.kind !== "ident" || token.text !== "Option") {
      i += 1;
      continue;
    }
    const open = at(tokens, i + 1);
    if (open === undefined || open.kind !== "[") {
      i += 1;
      continue;
    }
    const closeIndex = matchingClose(tokens, i + 1, "[", "]");
    if (closeIndex === -1) {
      i += 1;
      continue;
    }
    const close = at(tokens, closeIndex);
    const inner = tokens.slice(i + 2, closeIndex);
    const first = inner[0];
    const last = inner[inner.length - 1];
    if (close === undefined || first === undefined || last === undefined) {
      i += 1;
      continue;
    }
    const nested = inner.some((t) => t.kind === "[" || t.kind === "?");
    const innerText = sliceBytes(source, first.span.start, last.span.end);
    hits.push({
      span: { start: token.span.start, end: close.span.end },
      detail: "Option[T] is the long spelling of the optional type",
      edit: nested ? null : { span: { start: token.span.start, end: close.span.end }, text: `${innerText}?` },
    });
    i = closeIndex + 1;
  }
  return hits;
}

/** `try-catch-rethrow`: a `try` whose `catch` clause is `catch <name> { throw <name> }`.
 *  A catch that does anything else with the error is not this form. Reported only: the replacement
 *  needs a `From` impl the tool cannot check (LANG-068, E4023). The parser of this build accepts
 *  the untyped `catch e { ... }` and rejects the typed `catch e: IoError { ... }` the reference
 *  page shows (E2012), so the detector accepts a type annotation when one is there. */
function detectTryCatchRethrow(tokens: readonly Token[], _source: string): readonly Hit[] {
  const hits: Hit[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = at(tokens, i);
    if (token === undefined || token.kind !== "keyword" || token.text !== "try") continue;
    const openIndex = nextSignificant(tokens, i + 1);
    if (openIndex === -1 || at(tokens, openIndex)?.kind !== "{") continue;
    const tryClose = matchingClose(tokens, openIndex, "{", "}");
    if (tryClose === -1) continue;
    const catchIndex = nextSignificant(tokens, tryClose + 1);
    const catchToken = catchIndex === -1 ? undefined : at(tokens, catchIndex);
    if (catchToken === undefined || catchToken.kind !== "keyword" || catchToken.text !== "catch") continue;
    const nameIndex = nextSignificant(tokens, catchIndex + 1);
    const nameToken = nameIndex === -1 ? undefined : at(tokens, nameIndex);
    if (nameToken === undefined || nameToken.kind !== "ident") continue;
    // The catch block opens at the first '{' after the binding; the binding is `name: Type`.
    let blockOpen = -1;
    for (let j = nameIndex + 1; j < tokens.length; j += 1) {
      const t = at(tokens, j);
      if (t === undefined || t.kind === "newline") break;
      if (t.kind === "{") {
        blockOpen = j;
        break;
      }
    }
    if (blockOpen === -1) continue;
    const blockClose = matchingClose(tokens, blockOpen, "{", "}");
    if (blockClose === -1) continue;
    const body = tokens.slice(blockOpen + 1, blockClose).filter((t) => t.kind !== "newline");
    const [throwToken, thrown] = body;
    if (body.length !== 2 || throwToken?.kind !== "keyword" || throwToken.text !== "throw") continue;
    if (thrown === undefined || thrown.kind !== "ident" || thrown.text !== nameToken.text) continue;
    hits.push({
      span: { start: token.span.start, end: catchToken.span.end },
      detail: "The catch clause only rethrows the caught error",
      edit: null,
    });
  }
  return hits;
}

/** The detectors, keyed by the id of the table entry they find. An entry whose id is not here is
 *  reported by nothing. */
const DETECTORS: ReadonlyMap<string, Detector> = new Map<string, Detector>([
  ["semicolon-terminator", detectSemicolonTerminator],
  ["option-type-written-out", detectOptionType],
  ["try-catch-rethrow", detectTryCatchRethrow],
]);

// ---- the check ---------------------------------------------------------------------------------

/** One diagnostic of the deprecation check: the shared diagnostic record, plus the entry it came
 *  from and the replacement the entry names. */
export interface DeprecationDiagnostic extends Diagnostic {
  /** The id of the table entry the use was reported against. */
  readonly entry: string;
  /** The replacement the entry names, or `null` when the entry names none (W1035). */
  readonly replacement: string | null;
}

/** One hit of a detector, with its entry: the unit both the check and the rewrite work from. */
interface EntryHit {
  readonly entry: DeprecationEntry;
  readonly span: Span;
  readonly detail: string;
  readonly edit: Edit | null;
}

/** Every use of a deprecated form in `source`, in source order.
 *
 *  The code of a hit is the entry's code, except that an entry with no replacement
 *  (`replacement: null`) always reports W1035 — the plan's code for a deprecated item that names
 *  no replacement. The cause is the record's cause with what the detector saw appended, and the
 *  fix is the record's fix when there is no replacement, or `Switch to <replacement>.` when there
 *  is. A use whose replacement is `manual` is reported exactly like a mechanical one: the
 *  diagnostic says what to write, `migrate` just does not write it.
 */
function collectHits(source: string, table: DeprecationTable): readonly EntryHit[] {
  const { tokens } = lex(source);
  const hits: EntryHit[] = [];
  for (const entry of table) {
    const detector = DETECTORS.get(entry.id);
    if (detector === undefined) continue;
    const rewrite = entry.rewrite === "mechanical" ? true : false;
    for (const hit of detector(tokens, source)) {
      hits.push({
        entry,
        span: hit.span,
        detail: hit.detail,
        edit: rewrite ? hit.edit : null,
      });
    }
  }
  return hits.sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end);
}

/** The diagnostic for one hit. */
function diagnosticOf(hit: EntryHit): DeprecationDiagnostic {
  const code: DeprecationCode = hit.entry.replacement === null ? "W1035" : hit.entry.code;
  const record = DEPRECATION_DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code,
    severity: record.severity,
    title: record.title,
    cause: `${record.cause} ${hit.detail}.`,
    fix: hit.entry.replacement === null ? record.fix : `Switch to ${hit.entry.replacement}.`,
    span: hit.span,
    entry: hit.entry.id,
    replacement: hit.entry.replacement,
  };
}

/** Report every use of a deprecated form in `source`, in source order.
 *
 *  The check is a pure function of the source and the table: the same pair always gives the same
 *  diagnostics, in the same order, with byte spans the diagnostic renderer can print. A clean
 *  source gives an empty list. `table` defaults to `DEPRECATION_TABLE`.
 */
export function checkDeprecations(
  source: string,
  table: DeprecationTable = DEPRECATION_TABLE,
): readonly DeprecationDiagnostic[] {
  return collectHits(source, table).map(diagnosticOf);
}

// ---- the rewrite -------------------------------------------------------------------------------

/** One rewrite `migrate` made: the entry it came from, the byte span it replaced and the text
 *  before and after. */
export interface Rewrite {
  readonly entry: string;
  readonly span: Span;
  readonly before: string;
  readonly after: string;
}

/** The result of `migrate`. */
export interface MigrationResult {
  /** The rewritten source; the input itself when nothing was rewritten. */
  readonly source: string;
  /** True when at least one edit changed the text. */
  readonly changed: boolean;
  /** The rewrites made, in source order. */
  readonly rewrites: readonly Rewrite[];
  /** Every deprecated use the input had, including the ones left for a person. */
  readonly diagnostics: readonly DeprecationDiagnostic[];
  /** The diagnostics the rewritten source still has: the manual replacements, and anything a
   *  rewrite could not fix. Empty when the input is fully migrated. */
  readonly remaining: readonly DeprecationDiagnostic[];
}

/** Apply the edits of `hits` to `source`. Edits are applied in source order and an edit that
 *  overlaps one already applied is dropped; the bytes outside the edits are copied unchanged. */
function applyEdits(source: string, hits: readonly EntryHit[]): { source: string; rewrites: Rewrite[] } {
  const rewrites: Rewrite[] = [];
  let out = "";
  let cursor = 0;
  for (const hit of hits) {
    const edit = hit.edit;
    if (edit === null) continue;
    const start = indexAtByte(source, edit.span.start);
    const end = indexAtByte(source, edit.span.end);
    if (start < cursor) continue;
    out += source.slice(cursor, start);
    out += edit.text;
    cursor = end;
    rewrites.push({
      entry: hit.entry.id,
      span: edit.span,
      before: source.slice(start, end),
      after: edit.text,
    });
  }
  out += source.slice(cursor);
  return { source: out, rewrites };
}

/** Rewrite the replacements of `source` that are mechanical, and report the rest.
 *
 *  Only an entry whose `rewrite` is `"mechanical"` is rewritten, and only by the edit its detector
 *  produced; a `manual` entry is reported in `diagnostics` and in `remaining` and its text is left
 *  exactly as it was. A source with no deprecated form comes back byte for byte
 *  (`changed: false`, no rewrites, no diagnostics).
 */
export function migrate(source: string, table: DeprecationTable = DEPRECATION_TABLE): MigrationResult {
  const hits = collectHits(source, table);
  const diagnostics = hits.map(diagnosticOf);
  const applied = applyEdits(source, hits);
  const changed = applied.rewrites.length > 0;
  const rewritten = changed ? applied.source : source;
  const remaining = changed ? checkDeprecations(rewritten, table) : diagnostics;
  return {
    source: rewritten,
    changed,
    rewrites: applied.rewrites,
    diagnostics,
    remaining,
  };
}
