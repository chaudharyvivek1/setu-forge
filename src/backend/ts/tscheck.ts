/** Setu compiler — the TypeScript backend's tsc check (WP-039).
 *
 * The TypeScript backend's promise is that the text it emits *is* TypeScript: the emitted module
 * type-checks with the TypeScript compiler the repository already depends on. This module is
 * that check, as a function — `typeCheckTsSource(source)` type-checks one emitted module in
 * memory with the TypeScript compiler API and returns the compiler's own diagnostics, mapped to
 * the Setu compiler's diagnostic shape. The emitter's tests call it (WP-039's acceptance test),
 * and a CLI can call it the same way once there is one: nothing here touches the file system
 * beyond the compiler's own default library, and nothing is emitted.
 *
 * ## Why the compiler API and not a `tsc` subprocess
 *
 * A subprocess would have to write the module to disk, would pay a process start per module, and
 * would report text a caller has to parse back. The compiler API checks the module in memory
 * against a `CompilerHost` whose `getSourceFile`, `readFile` and `fileExists` answer for the one
 * file name the module is served under; everything else (the default library, `@types/node`) is
 * served from disk as usual. The diagnostics come back as structured objects with a code, a
 * category, a message chain and a start/length in the module's own text.
 *
 * ## The options the check runs with
 *
 * `TS_CHECK_OPTIONS` is the repository's own strict configuration (`strict`,
 * `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`) on ES2022 with
 * the default library set — the same flags `tsconfig.json` builds the compiler with, so the
 * emitted module is held to the standard the compiler holds itself to. `strict` implies
 * `noImplicitAny`, `strictNullChecks` and the rest of the family.
 *
 * ## The diagnostic shape
 *
 * `TsTypeCheckDiagnostic` extends the compiler's `Diagnostic` — `code`, `severity`, `title`,
 * `cause`, `fix`, `span` — so a caller can put the check's diagnostics in the same list as the
 * emitter's own and render them with the same renderer, and adds what the check knows on top:
 *
 *   tsCode    the TypeScript code as a number (2322)
 *   code      that code as text, `TS2322`; the `TS` prefix is what tells a TypeScript diagnostic
 *             from a Setu one (every Setu code is `E` or `W` and four digits)
 *   message   the flattened TypeScript message, verbatim
 *   line      1-based line in the checked source
 *   column    1-based column in the checked source
 *   fileName  the name the module was served under
 *
 * `span` is the TypeScript range converted to the frontend's convention: byte offsets into the
 * source, half-open. TypeScript reports UTF-16 code-unit offsets, so the conversion counts the
 * UTF-8 bytes of the text before the offset. A diagnostic with no position (a program-level
 * option error) gets the empty span at offset 0 and line 1, column 1.
 *
 * `title` is the failure's category in words ("TypeScript type error"), because the message
 * itself is the cause and a title that restated it would be the same sentence twice. `cause` is
 * the TypeScript message, with its related information appended when it has any (an assignment
 * error says where the type was declared). `fix` is the one instruction for the TypeScript code
 * when this module knows it (see `TS_FIXES`), and a general one otherwise: TypeScript's
 * diagnostics carry no fix of their own.
 *
 * Plan: BACK-002 (TypeScript backend), WP-039.
 */

import ts from "typescript";

import type { Diagnostic, Severity, Span } from "../../frontend/token.js";

/** The compiler options the emitted module is checked with: the repository's own strict flags
 *  (see `tsconfig.json`) on a modern target with the default library set. */
export const TS_CHECK_OPTIONS: ts.CompilerOptions = Object.freeze({
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  noImplicitOverride: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  skipLibCheck: true,
});

/** One TypeScript diagnostic, in the compiler's diagnostic shape plus the TypeScript detail. */
export interface TsTypeCheckDiagnostic extends Diagnostic {
  /** The TypeScript code as a number: `2322` for "type is not assignable". */
  readonly tsCode: number;
  /** The TypeScript message, flattened to one line and kept verbatim. */
  readonly message: string;
  /** The 1-based line of the diagnostic in the checked source. */
  readonly line: number;
  /** The 1-based column of the diagnostic in the checked source. */
  readonly column: number;
  /** The name the checked source was served to the compiler under. */
  readonly fileName: string;
}

/** Options of one check run. */
export interface TsTypeCheckOptions {
  /** The name the source is served under. It only labels the diagnostics: the compiler never
   *  reads a file of this name from disk. Default `"module.ts"`. */
  readonly fileName?: string;
  /** The compiler options to check with. Default `TS_CHECK_OPTIONS`. */
  readonly compilerOptions?: ts.CompilerOptions;
}

/** The title a TypeScript diagnostic is reported under, by severity. The message is the cause,
 *  so the title names the failure's kind and nothing more. */
const CATEGORY_TITLES: Readonly<Record<Severity, string>> = Object.freeze({
  error: "TypeScript type error",
  warning: "TypeScript warning",
  info: "TypeScript suggestion",
});

/** The fix for the TypeScript codes whose repair is the same every time. A code that is not
 *  here gets `GENERIC_FIX`: TypeScript's diagnostics carry no fix of their own, and inventing
 *  one for a code this module does not know would be a guess. */
const TS_FIXES: Readonly<Record<number, string>> = Object.freeze({
  2304: "Declare the name in this module, or stop referring to it.",
  2305: "Export the declaration from the module that defines it.",
  2307: "Import the module from a path the TypeScript target can resolve.",
  2322: "Make the value's type match the annotation, or widen the annotation to the value's type.",
  2339: "Check the member's name against the type, or add the member to the declaration.",
  2345: "Pass an argument of the parameter's declared type.",
  2451: "Rename one of the two declarations so the block declares each name once.",
  2532: "Check the value for absence before using it.",
  2554: "Pass one argument per declared parameter.",
  2741: "Add the missing property to the value.",
  7006: "Annotate the parameter with its Setu type so the emitted signature carries it.",
});

/** The fix for a TypeScript code this module has no particular advice for. */
const GENERIC_FIX = "Fix the type error TypeScript reports at this location.";

/** The severity a TypeScript diagnostic category maps to. A suggestion or a message is
 *  `"info"`: neither stops the build, and the compiler's `Severity` has no fourth value. */
function severityOf(category: ts.DiagnosticCategory): Severity {
  if (category === ts.DiagnosticCategory.Error) return "error";
  if (category === ts.DiagnosticCategory.Warning) return "warning";
  return "info";
}

/** The UTF-8 byte offset of a UTF-16 index in a string: the frontend's spans count bytes, the
 *  TypeScript compiler's count code units. */
function byteOffset(source: string, index: number): number {
  return Buffer.byteLength(source.slice(0, index), "utf8");
}

/** The diagnostic's range as a frontend span. A diagnostic with no position gets the empty span
 *  at the start of the source. */
function spanOf(diagnostic: ts.Diagnostic, source: string): Span {
  const start = diagnostic.start;
  if (start === undefined) return { start: 0, end: 0 };
  const length = diagnostic.length === undefined ? 0 : diagnostic.length;
  return { start: byteOffset(source, start), end: byteOffset(source, start + length) };
}

/** The 1-based line and column of a diagnostic. A diagnostic with no position is at 1:1. */
function positionOf(
  diagnostic: ts.Diagnostic,
  sourceFile: ts.SourceFile | undefined,
): { readonly line: number; readonly column: number } {
  if (diagnostic.start === undefined || sourceFile === undefined) return { line: 1, column: 1 };
  const position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
  return { line: position.line + 1, column: position.character + 1 };
}

/** The cause of one TypeScript diagnostic: its message, then any related information (where
 *  the other type was declared, which overload matched), one sentence each. */
function causeOf(diagnostic: ts.Diagnostic): string {
  const parts: string[] = [ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")];
  const related = diagnostic.relatedInformation ?? [];
  for (const info of related) {
    const where = info.file === undefined ? "" : `${info.file.fileName}: `;
    parts.push(`${where}${ts.flattenDiagnosticMessageText(info.messageText, " ")}`);
  }
  return parts.join(" ");
}

/** Map one TypeScript diagnostic to the compiler's diagnostic shape. */
function toTypeCheckDiagnostic(
  diagnostic: ts.Diagnostic,
  source: string,
  sourceFile: ts.SourceFile | undefined,
  fileName: string,
): TsTypeCheckDiagnostic {
  const severity = severityOf(diagnostic.category);
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  const position = positionOf(diagnostic, sourceFile);
  return {
    code: `TS${diagnostic.code}`,
    tsCode: diagnostic.code,
    severity,
    title: CATEGORY_TITLES[severity],
    cause: causeOf(diagnostic),
    fix: TS_FIXES[diagnostic.code] ?? GENERIC_FIX,
    span: spanOf(diagnostic, source),
    message,
    line: position.line,
    column: position.column,
    fileName,
  };
}

/** The compiler host that serves one module from memory. Every other file — the default library,
 *  `@types/node` — is served from disk by the host the compiler API builds. */
function createCheckHost(
  fileName: string,
  source: string,
  options: ts.CompilerOptions,
): ts.CompilerHost {
  const host = ts.createCompilerHost(options, true);
  const getSourceFile = host.getSourceFile.bind(host);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.getSourceFile = (requested, languageVersion, onError, shouldCreateNewSourceFile) =>
    requested === fileName
      ? ts.createSourceFile(fileName, source, languageVersion, true)
      : getSourceFile(requested, languageVersion, onError, shouldCreateNewSourceFile);
  host.readFile = (requested) => (requested === fileName ? source : readFile(requested));
  host.fileExists = (requested) => (requested === fileName ? true : fileExists(requested));
  return host;
}

/** Type-check one TypeScript source text in memory and return the compiler's diagnostics,
 *  mapped to the compiler's diagnostic shape.
 *
 * `source` is checked as it stands, with `TS_CHECK_OPTIONS` unless the caller passes its own
 * options; nothing is written and nothing is emitted. The result is empty when the source
 * type-checks clean, and every diagnostic is an `error` for a module that does not.
 *
 * The check is pure: the same source and options always give the same diagnostics, in the order
 * the compiler reports them. */
export function typeCheckTsSource(
  source: string,
  options: TsTypeCheckOptions = {},
): readonly TsTypeCheckDiagnostic[] {
  const fileName = options.fileName ?? "module.ts";
  const compilerOptions = options.compilerOptions ?? TS_CHECK_OPTIONS;
  const host = createCheckHost(fileName, source, compilerOptions);
  const program = ts.createProgram([fileName], compilerOptions, host);
  const sourceFile = program.getSourceFile(fileName);
  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => toTypeCheckDiagnostic(diagnostic, source, sourceFile, fileName));
}

/** The number of diagnostics of a check result that stop the module from type-checking: the
 *  `error` ones. A warning or a suggestion is a note, not a failure. */
export function typeCheckErrorCount(diagnostics: readonly TsTypeCheckDiagnostic[]): number {
  return diagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
}

/** One diagnostic as one line of text, for a CLI or a test failure message:
 *  `TS2322 at 3:5: Type 'string' is not assignable to type 'number'.` */
export function formatTypeCheckDiagnostic(diagnostic: TsTypeCheckDiagnostic): string {
  return `${diagnostic.code} at ${diagnostic.line}:${diagnostic.column}: ${diagnostic.message}`;
}
