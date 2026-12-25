/** Setu compiler — the prompt template model, its checker and its renderer (WP-075).
 *
 * The plan's prompt template (LANG-115, "prompt is a typed template with named inputs") is a
 * compile-time constant text with named inputs: the example is
 * `prompt Explain { system: "You explain code.", input: code: string }`. Two diagnostics belong
 * to it: E9005, "Prompt template has an unused input" (a declared input the text never
 * interpolates), and E9006, "Prompt input is not displayable" (a type that cannot be rendered to
 * text — a type-level question this package does not decide). This module is the model, the
 * checker and the renderer for the template itself; it reads no file, no clock and no
 * environment, and every function is a pure function of its arguments.
 *
 * The template text
 *   A placeholder is `{{name}}`, where `name` is an identifier: a letter or `_`, then letters,
 *   digits and `_`. `{{` and `}}` are the only brace pairs the template reads: a single `{` or
 *   `}` is ordinary text, so a JSON example inside a prompt needs no escaping. A literal `{{`
 *   is written `{{{{` and a literal `}}` is written `}}}}`; the two runs are consumed before a
 *   placeholder is looked for, so `{{{{name}}}}` renders the text `{{name}}`.
 *
 *   The plan names no escape for the brace pair and no block form for the template (LANG-115
 *   carries only the one-line `prompt Name { ... }` example, and the grammar page has no `prompt`
 *   production yet), so the `{{{{` escape and the placeholder syntax are this package's choice,
 *   stated here rather than assumed. `parseTemplate` is the whole of the reading; it returns the
 *   segments, the placeholder names in order and every malformed placeholder.
 *
 * A malformed placeholder (E9033, provisional)
 *   A `{{` that no `}}` closes, a `{{}}` with an empty name, or a `{{ name }}` whose inside is not
 *   an identifier. The scanner reports it and keeps reading after it.
 *
 * Checking
 *   `checkTemplateText(text, declaredInputs)` reports the placeholders of one text that the input
 *   list does not declare (E9032, provisional) and the malformed placeholders (E9033). One
 *   diagnostic per distinct undeclared name, at its first occurrence.
 *
 *   `checkPrompt(template)` is the whole check: it adds the template-level questions — an input
 *   name that is not an identifier (E9036), an input declared twice (E9035), a part role that is
 *   not `system`, `user` or `assistant` (E9034) — and E9005 for each declared input that no part
 *   interpolates. `checkPromptText(text, declaredInputs)` is the same check for a template that is
 *   one `user` part.
 *
 * Rendering
 *   `renderTemplate(text, vars)` substitutes the placeholders in one text, `renderPrompt` renders
 *   every part and joins the part texts with a blank line, `renderPromptMessages` returns the
 *   rendered parts as a `{role, content}` list and `renderPromptJson` returns that list as JSON.
 *   A render that cannot be done throws `PromptRenderError`, which carries the code of the
 *   diagnostic that would have reported it (E9032 for a placeholder with no value, E9033 for a
 *   malformed placeholder, E9034 for an unknown role) and the offending names. A substituted
 *   value is inserted literally and the output is never scanned again, so a value that itself
 *   contains `{{x}}` stays text: rendering needs no escaping of the values. W1042 ("Prompt contains
 *   an unescaped user value") is about a value concatenated into a prompt by hand, which is a
 *   lint on the program, not on this template.
 *
 * Diagnostic codes
 *   E9005 is the plan's record, quoted verbatim from
 *   `docs/setu-plan/02-compiler/diagnostics/E9005.md` (`PLAN_CODES`); the acceptance test
 *   compares the two. The plan has no page for an undeclared placeholder, a malformed placeholder,
 *   an unknown role, a repeated input or a bad input name, so this package reports those under
 *   provisional local codes (`PROVISIONAL_CODES`: E9032, E9033, E9034, E9035, E9036), written to
 *   docs/diagnostics/style-guide.md (PROC-017) and listed here so a reviewer can see which records
 *   are not yet pinned to a plan page. E9032 to E9036 are free in the E90xx family the plan uses
 *   (it carries E9001 to E9025) and free in `src/`. The table is not registered in
 *   `tools/check-diagnostic-style.mjs` (`TABLE_SOURCES`) because that file is not this work
 *   package's to edit; the acceptance test applies the style rules to it directly.
 *
 * What this module cannot see (gaps, stated rather than papered over)
 *   - A `prompt` item does not parse in source yet (the grammar has no production for it), so no
 *     pass calls the checker on a real prompt block; `checkPrompt` is live for a template read
 *     from a fixture or a manifest.
 *   - E9006 ("Prompt input is not displayable") is a question about the input's type. An input
 *     carries its type as text here and nothing decides whether a type can be rendered, so the
 *     code is not reported by this module.
 *   - The text is not checked for being a compile-time constant: nothing here reads a file, and a
 *     template that names a file is a frontend question.
 *   - A template with no parts and a template with an empty part text are both accepted; the plan
 *     names no diagnostic for either.
 *
 * Plan: LANG-115 (prompt templates), STD-055 (std.prompt), E9005, E9006, W1042, PROC-017
 * (diagnostic message style), WP-075.
 */

import type { Severity, Span } from "../frontend/token.js";

// ---- the roles ---------------------------------------------------------------------------------

/** The message roles a prompt part may carry: the three the plan's typed prompt is made of. */
export type PromptRole = "system" | "user" | "assistant";

/** Every role a prompt part may carry, in the order the plan writes them. */
export const PROMPT_ROLES: readonly PromptRole[] = Object.freeze([
  "system",
  "user",
  "assistant",
] as PromptRole[]);

/** True when `text` is one of the three roles. */
export function isPromptRole(text: string): text is PromptRole {
  return text === "system" || text === "user" || text === "assistant";
}

// ---- the diagnostic records --------------------------------------------------------------------

/** Every code the prompt-template checker can report. */
export type PromptDiagnosticCode = "E9005" | "E9032" | "E9033" | "E9034" | "E9035" | "E9036";

/** The fixed fields of one diagnostic record, the shape the rest of the compiler uses
 *  (`DiagnosticSpec` in `src/diagnostics/record.ts`). */
export interface PromptDiagnosticRecord {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass. `PLAN_CODES` is the plan's Compiler record verbatim; the
 *  rest is this package's provisional wording (see the module comment). */
export const PROMPT_DIAGNOSTIC_RECORDS: Readonly<
  Record<PromptDiagnosticCode, PromptDiagnosticRecord>
> = Object.freeze({
  E9005: Object.freeze({
    code: "E9005",
    severity: "error",
    title: "Prompt template has an unused input",
    cause: "A prompt declares an input it never interpolates.",
    fix: "Remove the input or use it in the text.",
  }),
  E9032: Object.freeze({
    code: "E9032",
    severity: "error",
    title: "Prompt placeholder is not a declared input",
    cause: "A prompt template interpolates a name that its input list does not declare.",
    fix: "Declare the name as an input, or remove the placeholder from the text.",
  }),
  E9033: Object.freeze({
    code: "E9033",
    severity: "error",
    title: "Prompt placeholder is malformed",
    cause: "A double brace pair opens without a closing pair or holds no valid name.",
    fix: "Write the placeholder as two braces, an identifier and two braces.",
  }),
  E9034: Object.freeze({
    code: "E9034",
    severity: "error",
    title: "Prompt part role is not system, user or assistant",
    cause: "A prompt part names a role other than system, user or assistant.",
    fix: "Use system, user or assistant as the part role.",
  }),
  E9035: Object.freeze({
    code: "E9035",
    severity: "error",
    title: "Prompt input is declared twice",
    cause: "The input list names the same input more than once.",
    fix: "Keep one entry for each input and remove the other.",
  }),
  E9036: Object.freeze({
    code: "E9036",
    severity: "error",
    title: "Prompt input name is not an identifier",
    cause: "An input name holds a character that is not a letter, a digit or an underscore.",
    fix: "Name the input with a letter or an underscore, then letters, digits or underscores.",
  }),
});

/** The codes whose records are the plan's, verbatim (E9005). */
export const PLAN_CODES: readonly PromptDiagnosticCode[] = Object.freeze(["E9005"]);

/** The codes the plan carries no page for: this package's provisional wording. */
export const PROVISIONAL_CODES: readonly PromptDiagnosticCode[] = Object.freeze([
  "E9032",
  "E9033",
  "E9034",
  "E9035",
  "E9036",
]);

/** A span of no text: the range a template-level diagnostic carries, because an input name and a
 *  part role have no text range of their own. */
const ZERO_SPAN: Span = Object.freeze({ start: 0, end: 0 });

/** True when `text` is a bare identifier: a letter or `_`, then letters, digits and `_`. */
function isName(text: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text);
}

// ---- the template text -------------------------------------------------------------------------

/** One piece of a parsed template text: literal text or one placeholder. Spans are UTF-8 byte
 *  offsets into the text, 0-based and half-open `[start, end)`, the frontend's convention. */
export type TemplateSegment =
  | { readonly kind: "text"; readonly text: string; readonly span: Span }
  | { readonly kind: "placeholder"; readonly name: string; readonly span: Span };

/** Why a `{{` could not be read as a placeholder. */
export type MalformedReason = "empty" | "invalid-name" | "unclosed";

/** A `{{` that is not a well-formed placeholder. */
export interface MalformedPlaceholder {
  /** The source text of the malformed run: `{{}}`, `{{ code }}`, or `{{` up to the end. */
  readonly text: string;
  readonly span: Span;
  readonly reason: MalformedReason;
}

/** The result of reading one template text. */
export interface TemplateParse {
  /** Every piece of the text, in order; a text segment is never empty and two text segments are
   *  never adjacent. */
  readonly segments: readonly TemplateSegment[];
  /** Every placeholder name, in the order the text writes them, repeats kept. */
  readonly placeholders: readonly string[];
  /** Every malformed placeholder, in source order. */
  readonly malformed: readonly MalformedPlaceholder[];
  /** True when the text holds no malformed placeholder. */
  readonly ok: boolean;
}

/** The UTF-8 byte offset of every UTF-16 index of `text`, plus one past the end. An index inside
 *  a surrogate pair (not a character boundary) carries the offset of the pair's end. */
function byteOffsets(text: string): readonly number[] {
  const offsets: number[] = new Array<number>(text.length + 1).fill(0);
  let byte = 0;
  for (let i = 0; i < text.length; i += 1) {
    offsets[i] = byte;
    const code = text.charCodeAt(i);
    const paired = code >= 0xd800 && code <= 0xdbff && i + 1 < text.length;
    if (paired) {
      byte += 4;
      offsets[i + 1] = byte;
      i += 1;
    } else if (code < 0x80) {
      byte += 1;
    } else if (code < 0x800) {
      byte += 2;
    } else {
      byte += 3;
    }
  }
  offsets[text.length] = byte;
  return offsets;
}

/** How many UTF-16 units the code point at `i` occupies: 2 for a surrogate pair, else 1. */
function codePointWidth(text: string, i: number): number {
  const code = text.charCodeAt(i);
  const paired = code >= 0xd800 && code <= 0xdbff && i + 1 < text.length;
  return paired ? 2 : 1;
}

/** Read one template text: its segments, its placeholder names and its malformed placeholders.
 *
 *  The scanner reads left to right. `{{{{` is the literal text `{{` and `}}}}` is the literal
 *  text `}}`; they are consumed before a placeholder is looked for, and the text a text segment
 *  carries is the unescaped text, while its span covers the source bytes the escapes came from.
 *  A `{{` opens a placeholder that the next `}}` closes, and the text between must be an
 *  identifier — an empty inside is `"empty"`, anything else that is not an identifier is
 *  `"invalid-name"`, and a `{{` with no `}}` after it is `"unclosed"` and runs to the end of the
 *  text. A single `{` or `}` is ordinary text. Pure: the argument is not modified and no state is
 *  held between calls. */
export function parseTemplate(text: string): TemplateParse {
  const offsets = byteOffsets(text);
  const segments: TemplateSegment[] = [];
  const placeholders: string[] = [];
  const malformed: MalformedPlaceholder[] = [];
  // `textStart` is the index the pending text segment began at; `pending` is its unescaped text.
  let textStart = 0;
  let pending = "";
  let i = 0;
  /** Close the pending text segment, which ends at index `end`, and start a new one. */
  const flushText = (end: number): void => {
    if (pending !== "") {
      segments.push({
        kind: "text",
        text: pending,
        span: { start: offsets[textStart] ?? 0, end: offsets[end] ?? 0 },
      });
    }
    pending = "";
    textStart = end;
  };
  while (i < text.length) {
    if (text.startsWith("{{{{", i)) {
      pending += "{{";
      i += 4;
      continue;
    }
    if (text.startsWith("}}}}", i)) {
      pending += "}}";
      i += 4;
      continue;
    }
    if (text.startsWith("{{", i)) {
      flushText(i);
      const close = text.indexOf("}}", i + 2);
      if (close === -1) {
        const span: Span = { start: offsets[i] ?? 0, end: offsets[text.length] ?? 0 };
        malformed.push({ text: text.slice(i), span, reason: "unclosed" });
        i = text.length;
        textStart = i;
        break;
      }
      const inside = text.slice(i + 2, close);
      const span: Span = { start: offsets[i] ?? 0, end: offsets[close + 2] ?? 0 };
      if (isName(inside)) {
        segments.push({ kind: "placeholder", name: inside, span });
        placeholders.push(inside);
      } else {
        malformed.push({
          text: text.slice(i, close + 2),
          span,
          reason: inside === "" ? "empty" : "invalid-name",
        });
      }
      i = close + 2;
      textStart = i;
      continue;
    }
    const width = codePointWidth(text, i);
    pending += text.slice(i, i + width);
    i += width;
  }
  flushText(text.length);
  return { segments, placeholders, malformed, ok: malformed.length === 0 };
}

/** The distinct placeholder names of one template text, in first-appearance order. A malformed
 *  placeholder names nothing and is skipped. */
export function placeholderNames(text: string): readonly string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const name of parseTemplate(text).placeholders) {
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

// ---- the diagnostics ---------------------------------------------------------------------------

/** One diagnostic of the prompt-template check: the record's fields plus where it points.
 *
 *  `part` is the index of the message part the diagnostic points into, or `-1` when the
 *  diagnostic is about the template itself (a repeated input, a bad input name, an unused input);
 *  a template-level diagnostic carries `ZERO_SPAN`. `span` is a UTF-8 byte range inside that
 *  part's text. */
export interface PromptDiagnostic {
  readonly code: PromptDiagnosticCode;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  readonly part: number;
  readonly span: Span;
}

/** Build one diagnostic from a code, a part index, a span and the specific observation, which is
 *  appended to the record's cause the way the parser appends `Found '...'`. */
function diagnostic(
  code: PromptDiagnosticCode,
  span: Span,
  part: number,
  detail?: string,
): PromptDiagnostic {
  const record = PROMPT_DIAGNOSTIC_RECORDS[code];
  const cause = detail === undefined ? record.cause : `${record.cause} ${detail}`;
  return {
    code,
    severity: record.severity,
    title: record.title,
    cause,
    fix: record.fix,
    part,
    span,
  };
}

/** The detail sentence for one malformed placeholder. */
function malformedDetail(bad: MalformedPlaceholder): string {
  if (bad.reason === "unclosed") return "Found '{{' with no closing '}}'.";
  return `Found '${bad.text}'.`;
}

/** Compare two strings by code unit — deterministic across locales, unlike `localeCompare`. */
function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** The diagnostics in a fixed order: part index, then span start, span end and code. The sort is
 *  stable, so diagnostics that tie keep the order they were emitted in (the order the inputs were
 *  declared, for example). */
function sortDiagnostics(diagnostics: readonly PromptDiagnostic[]): readonly PromptDiagnostic[] {
  return [...diagnostics].sort(
    (a, b) =>
      a.part - b.part ||
      a.span.start - b.span.start ||
      a.span.end - b.span.end ||
      compareStrings(a.code, b.code),
  );
}

// ---- the template and the check ----------------------------------------------------------------

/** One declared input of a prompt template: its name and its type, as text. The type is carried,
 *  not interpreted: E9006 ("Prompt input is not displayable") is a type-level question this
 *  module does not decide. */
export interface PromptInput {
  readonly name: string;
  /** The type as the source wrote it (`string`, `Text`, ...). Not read by this module. */
  readonly type: string;
}

/** One message part of a typed prompt: a role and the template text of that message.
 *
 *  `role` is a string rather than the closed `PromptRole` union so that a template read from a
 *  file can carry a role the checker reports (E9034); `isPromptRole` is the guard. */
export interface PromptPart {
  readonly role: string;
  readonly text: string;
}

/** A typed prompt: a name, the inputs it declares and the message parts it renders to. */
export interface PromptTemplate {
  readonly name: string;
  readonly inputs: readonly PromptInput[];
  readonly parts: readonly PromptPart[];
}

/** Check one template text against the declared input names: every placeholder must be declared
 *  (E9032, one per distinct undeclared name at its first occurrence) and every placeholder must
 *  be well formed (E9033). The unused-input question (E9005) is about the whole template, so
 *  `checkPrompt` asks it, not this function. Pure. */
export function checkTemplateText(
  text: string,
  declaredInputs: readonly string[],
  part = 0,
): readonly PromptDiagnostic[] {
  const out: PromptDiagnostic[] = [];
  const declared = new Set(declaredInputs);
  const parsed = parseTemplate(text);
  for (const bad of parsed.malformed) {
    out.push(diagnostic("E9033", bad.span, part, malformedDetail(bad)));
  }
  const reported = new Set<string>();
  for (const segment of parsed.segments) {
    if (segment.kind !== "placeholder") continue;
    if (declared.has(segment.name)) continue;
    if (reported.has(segment.name)) continue;
    reported.add(segment.name);
    out.push(diagnostic("E9032", segment.span, part, `Found '{{${segment.name}}}'.`));
  }
  return out;
}

/** The result of the prompt-template check. */
export interface PromptCheckReport {
  /** Every diagnostic, in part order then span order. */
  readonly diagnostics: readonly PromptDiagnostic[];
  /** How many of them are errors. */
  readonly errors: number;
  /** How many of them are warnings. */
  readonly warnings: number;
  /** The deterministic text rendering of the report (`renderPromptReport`). */
  readonly text: string;
}

/** The prompt-template check: the declared inputs against the parts.
 *
 *  Reports, per template:
 *     1. an input name that is not an identifier (E9036) and an input declared twice (E9035);
 *     2. per part, an unknown role (E9034) and the placeholder checks of `checkTemplateText`
 *        (E9032, E9033), pointed at the part;
 *     3. E9005 for each declared input that no part interpolates.
 *
 *  A name declared twice is one declared input for the purposes of the other checks. Pure: the
 *  template is not modified and no state is held between calls. */
export function checkPrompt(template: PromptTemplate): PromptCheckReport {
  const out: PromptDiagnostic[] = [];
  const declared: string[] = [];
  const seen = new Set<string>();
  for (const input of template.inputs) {
    if (!isName(input.name)) {
      out.push(diagnostic("E9036", ZERO_SPAN, -1, `Found '${input.name}'.`));
    }
    if (seen.has(input.name)) {
      out.push(diagnostic("E9035", ZERO_SPAN, -1, `Found '${input.name}'.`));
      continue;
    }
    seen.add(input.name);
    declared.push(input.name);
  }
  const used = new Set<string>();
  for (let i = 0; i < template.parts.length; i += 1) {
    const part = template.parts[i];
    if (part === undefined) continue;
    if (!isPromptRole(part.role)) {
      out.push(diagnostic("E9034", ZERO_SPAN, i, `Found '${part.role}'.`));
    }
    out.push(...checkTemplateText(part.text, declared, i));
    for (const name of placeholderNames(part.text)) used.add(name);
  }
  for (const name of declared) {
    if (used.has(name)) continue;
    out.push(diagnostic("E9005", ZERO_SPAN, -1, `Found '${name}'.`));
  }
  const sorted = sortDiagnostics(out);
  return buildReport(sorted, template.parts);
}

/** Check a template that is one text with a declared input list: the same check as `checkPrompt`
 *  for a template whose only part is a `user` message. Pure. */
export function checkPromptText(text: string, declaredInputs: readonly string[]): PromptCheckReport {
  return checkPrompt({
    name: "",
    inputs: declaredInputs.map((name) => ({ name, type: "" })),
    parts: [{ role: "user", text }],
  });
}

// ---- the report --------------------------------------------------------------------------------

/** The width the severity column is padded to in the rendered report. */
const SEVERITY_WIDTH = 8;

/** Build a report from sorted diagnostics and the parts they point into. */
function buildReport(
  diagnostics: readonly PromptDiagnostic[],
  parts: readonly PromptPart[],
): PromptCheckReport {
  let errors = 0;
  let warnings = 0;
  for (const d of diagnostics) {
    if (d.severity === "warning") warnings += 1;
    else if (d.severity === "error") errors += 1;
  }
  return {
    diagnostics,
    errors,
    warnings,
    text: renderPromptReport(diagnostics, parts),
  };
}

/** Render a prompt-template report as deterministic plain text, one line per diagnostic:
 *
 *      prompt: 1 part(s), 1 error(s), 0 warning(s)
 *        part 0 (user) line 1  error   E9032  Prompt placeholder is not a declared input
 *        template  error   E9005  Prompt template has an unused input
 *
 *  A diagnostic about the template itself has no part and no line, so its location reads
 *  `template`. A report with no diagnostics is the header line alone. */
export function renderPromptReport(
  diagnostics: readonly PromptDiagnostic[],
  parts: readonly PromptPart[],
): string {
  let errors = 0;
  let warnings = 0;
  for (const d of diagnostics) {
    if (d.severity === "warning") warnings += 1;
    else if (d.severity === "error") errors += 1;
  }
  const header = `prompt: ${parts.length} part(s), ${errors} error(s), ${warnings} warning(s)`;
  if (diagnostics.length === 0) return header;
  const lines = diagnostics.map((d) => {
    const part = d.part >= 0 ? parts[d.part] : undefined;
    const where =
      part === undefined
        ? "template"
        : `part ${d.part} (${part.role}) line ${positionInPart(part.text, d.span.start)}`;
    return `  ${where}  ${d.severity.padEnd(SEVERITY_WIDTH)}${d.code}  ${d.title}`;
  });
  return [header, ...lines].join("\n");
}

/** The 1-based line of a byte offset inside one part's text; a CR before a line feed is not a
 *  column of its own, the same rule `positionAt` in `src/diagnostics/record.ts` applies. */
function positionInPart(text: string, byteOffset: number): number {
  const bytes = Buffer.from(text, "utf8");
  const limit = Math.max(0, Math.min(byteOffset, bytes.length));
  const prefix = bytes.subarray(0, limit).toString("utf8");
  let line = 1;
  for (const ch of prefix) {
    if (ch === "\n") line += 1;
  }
  return line;
}

// ---- rendering ---------------------------------------------------------------------------------

/** The values a template is rendered with: one string per placeholder name. */
export type PromptVars = Readonly<Record<string, string>>;

/** The codes a render can fail with: the code of the diagnostic that would have reported the
 *  template it was given. */
export type PromptRenderErrorCode = "E9032" | "E9033" | "E9034";

/** A render that could not be done: a placeholder with no value, a malformed placeholder or an
 *  unknown part role. `names` holds the offending placeholder or role names, in the order the
 *  template writes them. */
export class PromptRenderError extends Error {
  /** The code of the diagnostic that would have reported this template. */
  readonly code: PromptRenderErrorCode;
  /** The placeholder or role names the render could not do. */
  readonly names: readonly string[];

  constructor(code: PromptRenderErrorCode, names: readonly string[], message: string) {
    super(message);
    this.name = "PromptRenderError";
    this.code = code;
    this.names = Object.freeze([...names]);
  }
}

/** Render one template text with `vars`: each placeholder is replaced by its value, which is
 *  inserted literally and never scanned again. Throws `PromptRenderError` with code E9033 when
 *  the text holds a malformed placeholder, and with code E9032 when a placeholder names a
 *  variable `vars` does not hold; a variable the text does not use is ignored. Pure. */
export function renderTemplate(text: string, vars: PromptVars): string {
  const parsed = parseTemplate(text);
  if (parsed.malformed.length > 0) {
    throw new PromptRenderError(
      "E9033",
      parsed.malformed.map((bad) => bad.text),
      `prompt template has a malformed placeholder: ${parsed.malformed
        .map((bad) => `'${bad.text}'`)
        .join(", ")}`,
    );
  }
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const name of parsed.placeholders) {
    if (seen.has(name)) continue;
    seen.add(name);
    if (Object.hasOwn(vars, name)) continue;
    missing.push(name);
  }
  if (missing.length > 0) {
    throw new PromptRenderError(
      "E9032",
      missing,
      `prompt template has no value for ${missing.map((name) => `'${name}'`).join(", ")}`,
    );
  }
  let out = "";
  for (const segment of parsed.segments) {
    if (segment.kind === "text") out += segment.text;
    else out += vars[segment.name] ?? "";
  }
  return out;
}

/** One rendered message of a typed prompt. */
export interface ChatMessage {
  readonly role: PromptRole;
  readonly content: string;
}

/** Render every part of a typed prompt as a `{role, content}` message list. Throws
 *  `PromptRenderError` with code E9034 for a role that is not `system`, `user` or `assistant`,
 *  and the `renderTemplate` errors for a placeholder the template cannot render. Pure. */
export function renderPromptMessages(
  template: PromptTemplate,
  vars: PromptVars,
): readonly ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const part of template.parts) {
    if (!isPromptRole(part.role)) {
      throw new PromptRenderError("E9034", [part.role], `prompt part role '${part.role}' is unknown`);
    }
    messages.push({ role: part.role, content: renderTemplate(part.text, vars) });
  }
  return messages;
}

/** Render a typed prompt to one string: each part's text rendered and the part texts joined by a
 *  blank line, with no role prefix. Throws as `renderPromptMessages` does. Pure. */
export function renderPrompt(template: PromptTemplate, vars: PromptVars): string {
  return renderPromptMessages(template, vars)
    .map((message) => message.content)
    .join("\n\n");
}

/** Render a typed prompt to its JSON message list: `[{"role":"system","content":"..."}, ...]`,
 *  the shape a chat API takes. Throws as `renderPromptMessages` does. Pure. */
export function renderPromptJson(template: PromptTemplate, vars: PromptVars): string {
  return JSON.stringify(renderPromptMessages(template, vars));
}
