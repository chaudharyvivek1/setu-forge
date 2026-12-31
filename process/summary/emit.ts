/** Setu compiler — the module summary emitter (WP-040).
 *
 * Builds the module summary (`format.ts`) from a module's AST: the module's identity, the hash of
 * the source text, the imports, and one entry per public item — function signatures with their
 * parameter types, return type and effects, structs with their fields, enums with their variants,
 * traits with their signatures, impls with their methods, type aliases and constants. Function
 * bodies are not in the summary.
 *
 * Plan: OVR-008 (the module summary), OVR-009 ("A 40-line JSON description replaces a 600-line
 * file"), LONG-027 (the stale summary detector: the summary carries the hash of its source).
 *
 * Purity: the emitter reads the AST and never writes to it. The same AST and the same options
 * give a deep-equal summary and byte-identical `renderSummary` text, on every run and in every
 * order of the declarations in the file (the item list and the import list are sorted).
 *
 * What the summary leaves out, and why the caller is told:
 *
 *   - a top-level statement (`let`, `if`, a loop) is not a declaration: SUM-W001;
 *   - an `agent` or `macro` declaration is a declaration the format does not describe yet:
 *     SUM-W002;
 *   - a parameter with no type annotation is recorded with the type `?`: SUM-W003;
 *   - a summary emitted without the source text has no hash to check staleness against:
 *     SUM-W004.
 *
 * The plan's diagnostic catalogue (docs/setu-plan/02-compiler/diagnostics/) has no page for this
 * pass, so the codes are the local `SUM-Wxxx` family the SIR verifier already uses for a pass
 * without a catalogue family (SIR-E001..SIR-E014). They are warnings: a summary that omitted an
 * item is still a summary. The wording follows docs/diagnostics/style-guide.md.
 */

import { createHash } from "node:crypto";

import type {
  ConstDecl,
  EnumDecl,
  Expr,
  FnDecl,
  FnSig,
  GenericParam,
  ImplDecl,
  ImportDecl,
  Param,
  SourceFile,
  StructDecl,
  Stmt,
  TraitDecl,
  TypeAlias,
} from "../../src/frontend/ast.js";
import { modulePathOfFile, stringLiteralValue } from "../../src/frontend/module-graph.js";
import type { Span } from "../../src/frontend/token.js";
import {
  SUMMARY_HASH_PREFIX,
  SUMMARY_SCHEMA_VERSION,
  genericParamToString,
  sortSummaryImports,
  sortSummaryItems,
  typeToString,
  type Summary,
  type SummaryConst,
  type SummaryEnum,
  type SummaryField,
  type SummaryFn,
  type SummaryImpl,
  type SummaryImport,
  type SummaryItem,
  type SummaryModule,
  type SummaryParam,
  type SummarySignature,
  type SummarySource,
  type SummaryStruct,
  type SummaryTrait,
  type SummaryTypeAlias,
  type SummaryVariant,
} from "./format.js";

/** The diagnostics this pass can report. A warning: the summary is still emitted. */
export type SummaryDiagnosticCode = "SUM-W001" | "SUM-W002" | "SUM-W003" | "SUM-W004";

/** A stable diagnostic record of this pass: the fields every record of the compiler carries. */
export interface SummaryDiagnosticRecord {
  readonly code: SummaryDiagnosticCode;
  readonly severity: "warning";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The records of this pass, one per code. */
export const SUMMARY_DIAGNOSTIC_RECORDS: Readonly<Record<SummaryDiagnosticCode, SummaryDiagnosticRecord>> =
  Object.freeze({
    "SUM-W001": {
      code: "SUM-W001",
      severity: "warning",
      title: "Top-level statement omitted from the summary",
      cause: "The module has a top-level statement and the summary lists declarations only.",
      fix: "Move the statement into a function body.",
    },
    "SUM-W002": {
      code: "SUM-W002",
      severity: "warning",
      title: "Declaration kind omitted from the summary",
      cause: "The module has a declaration kind the summary format does not describe.",
      fix: "Move the declaration into a module of its own.",
    },
    "SUM-W003": {
      code: "SUM-W003",
      severity: "warning",
      title: "Parameter has no type annotation",
      cause: "The parameter has no type annotation, so the summary records its type as '?'.",
      fix: "Write the parameter's type in the declaration.",
    },
    "SUM-W004": {
      code: "SUM-W004",
      severity: "warning",
      title: "Summary has no source hash",
      cause: "The emitter was given no source text, so the summary carries no hash of its source.",
      fix: "Pass the module source text in the options.",
    },
  });

/** One diagnostic of this pass: the record plus where it applies. `span` is the span of the node
 *  the diagnostic is about, or `null` when the diagnostic is about the whole emission. */
export interface SummaryDiagnostic extends SummaryDiagnosticRecord {
  readonly span: Span | null;
}

/** What the caller tells the emitter about the module. Every field is optional: the emitter can
 *  summarise an AST alone, it just cannot name the module or hash its source. */
export interface SummaryOptions {
  /** The module's source text. When given, the summary carries its hash, size and line count
   *  (LONG-027) and no SUM-W004 is reported. */
  readonly source?: string;
  /** The file the AST was read from, package-relative: `src/billing/invoice.setu`. */
  readonly modulePath?: string;
  /** The module id. Defaults to the module path of `modulePath` under `root`. */
  readonly moduleId?: string;
  /** The source root `modulePath` is resolved against (default `src`, as in PASS-001). */
  readonly root?: string;
}

/** What the emitter returns: the summary and the diagnostics of the emission. */
export interface SummaryResult {
  readonly summary: Summary;
  readonly diagnostics: readonly SummaryDiagnostic[];
}

/** The hash of a module's source text: `sha256:` and the lower-case hex digest of the UTF-8
 *  bytes. This is the value the stale summary detector compares (LONG-027). */
export function hashSource(source: string): string {
  return `${SUMMARY_HASH_PREFIX}${createHash("sha256").update(source, "utf8").digest("hex")}`;
}

/** The `source` block of a summary for a source text: hash, byte count and line count.
 *
 * The line count is the number of lines the text has, so a file that ends with a newline does
 * not count the empty text after it as a line. */
export function sourceBlock(source: string): SummarySource {
  const lines = source === "" ? 0 : source.split("\n").length - (source.endsWith("\n") ? 1 : 0);
  return {
    hash: hashSource(source),
    bytes: Buffer.byteLength(source, "utf8"),
    lines,
  };
}

/** Emit the module summary of one module.
 *
 * `file` is the module's AST (`SourceFile`). `options` names the module and carries the source
 * text the summary hashes. The result is `{ summary, diagnostics }`: the summary is always
 * produced, and every item the format could not describe is named by a diagnostic.
 */
export function emitModuleSummary(file: SourceFile, options: SummaryOptions = {}): SummaryResult {
  const diagnostics: SummaryDiagnostic[] = [];
  const imports: SummaryImport[] = [];
  const items: SummaryItem[] = [];
  let declaredName: string | undefined;

  const report = (code: SummaryDiagnosticCode, span: Span | null, cause?: string): void => {
    const record = SUMMARY_DIAGNOSTIC_RECORDS[code];
    diagnostics.push(cause === undefined ? { ...record, span } : { ...record, cause, span });
  };

  for (const item of file.items) {
    switch (item.kind) {
      case "moduleDecl":
        // The declared name is the module's own name; the id comes from the file path (PASS-001).
        if (declaredName === undefined) declaredName = item.name;
        break;
      case "importDecl":
        imports.push(importEntry(item));
        break;
      case "fnDecl":
        items.push(fnEntry(item, report));
        break;
      case "structDecl":
        items.push(structEntry(item));
        break;
      case "enumDecl":
        items.push(enumEntry(item));
        break;
      case "traitDecl":
        items.push(traitEntry(item, report));
        break;
      case "implDecl":
        items.push(implEntry(item, report));
        break;
      case "typeAlias":
        items.push(typeAliasEntry(item));
        break;
      case "constDecl":
        items.push(constEntry(item));
        break;
      case "agentDecl":
      case "macroDecl":
        report(
          "SUM-W002",
          item.span,
          `The module has ${item.kind === "agentDecl" ? "an agent" : "a macro"} declaration, which the summary format does not describe.`,
        );
        break;
      default:
        report("SUM-W001", item.span, statementCause(item));
        break;
    }
  }

  const source = options.source === undefined ? null : sourceBlock(options.source);
  if (source === null) report("SUM-W004", null);

  const moduleInfo: SummaryModule =
    declaredName === undefined
      ? { id: moduleIdOf(options), path: options.modulePath ?? null }
      : { id: moduleIdOf(options), path: options.modulePath ?? null, declaredName };

  const summary: Summary = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    module: moduleInfo,
    source,
    imports: sortSummaryImports(imports),
    items: sortSummaryItems(items),
  };
  return { summary, diagnostics };
}

/** The module id of the options: the explicit id, else the module path of the file under the
 *  source root, else `null` (a file outside the root names no module, PASS-001). */
function moduleIdOf(options: SummaryOptions): string | null {
  if (options.moduleId !== undefined) return options.moduleId;
  if (options.modulePath === undefined) return null;
  return modulePathOfFile(options.modulePath, options.root ?? "src");
}

/** The Setu keyword of a top-level statement, for the cause of SUM-W001. A `block` has no
 *  keyword of its own and is named as a block. */
function statementWord(statement: Stmt): string {
  switch (statement.kind) {
    case "letStmt":
      return "let";
    case "exprStmt":
      return "expression";
    case "ifStmt":
      return "if";
    case "forStmt":
      return "for";
    case "whileStmt":
      return "while";
    case "returnStmt":
      return "return";
    case "tryStmt":
      return "try";
    case "throwStmt":
      return "throw";
    case "deferStmt":
      return "defer";
    case "guardStmt":
      return "guard";
    case "breakStmt":
      return "break";
    case "continueStmt":
      return "continue";
    case "block":
      return "block";
  }
}

/** A cause that names the statement kind, so the reader knows which statement was dropped. */
function statementCause(statement: Stmt): string {
  return `The module has a top-level ${statementWord(statement)} statement and the summary lists declarations only.`;
}

/** One `import` declaration: the path without its quotes, and the alias when it has one. */
function importEntry(decl: ImportDecl): SummaryImport {
  const path = stringLiteralValue(decl.path);
  return decl.alias === null ? { path } : { path, alias: decl.alias };
}

/** A parameter. A parameter the AST records without a type (a lambda's, in practice) is written
 *  with the type `?` and reported as SUM-W003. */
function paramEntry(
  param: Param,
  report: (code: SummaryDiagnosticCode, span: Span | null, cause?: string) => void,
): SummaryParam {
  if (param.type === null) {
    report(
      "SUM-W003",
      param.span,
      `The parameter ${param.name} has no type annotation, so the summary records its type as '?'.`,
    );
    return { name: param.name, type: "?" };
  }
  return { name: param.name, type: typeToString(param.type) };
}

/** The generic parameters of a declaration, or `undefined` when it has none (the key is then
 *  left out of the summary). */
function genericsOf(generics: readonly GenericParam[]): readonly string[] | undefined {
  if (generics.length === 0) return undefined;
  return generics.map((g) => genericParamToString(g.name, g.bound));
}

/** A function declaration or a method. */
function fnEntry(
  fn: FnDecl,
  report: (code: SummaryDiagnosticCode, span: Span | null, cause?: string) => void,
): SummaryFn {
  const generics = genericsOf(fn.generics);
  const params = fn.params.map((param) => paramEntry(param, report));
  return {
    kind: "fn",
    name: fn.name,
    ...(fn.exported ? { pub: true } : {}),
    ...(fn.async ? { async: true } : {}),
    ...(generics === undefined ? {} : { generics }),
    params,
    returns: typeToString(fn.returnType),
    ...(fn.effects.length === 0 ? {} : { effects: [...fn.effects] }),
  };
}

/** A trait signature: the same signature without a body, a visibility or `async`. */
function signatureEntry(
  sig: FnSig,
  report: (code: SummaryDiagnosticCode, span: Span | null, cause?: string) => void,
): SummarySignature {
  const params = sig.params.map((param) => paramEntry(param, report));
  return {
    name: sig.name,
    params,
    returns: typeToString(sig.returnType),
    ...(sig.effects.length === 0 ? {} : { effects: [...sig.effects] }),
  };
}

/** A struct declaration and its fields, in source order. */
function structEntry(decl: StructDecl): SummaryStruct {
  const generics = genericsOf(decl.generics);
  const fields: SummaryField[] = decl.fields.map((field) => ({
    name: field.name,
    type: typeToString(field.type),
  }));
  return {
    kind: "struct",
    name: decl.name,
    ...(generics === undefined ? {} : { generics }),
    fields,
  };
}

/** An enum declaration and its variants, in source order. */
function enumEntry(decl: EnumDecl): SummaryEnum {
  const generics = genericsOf(decl.generics);
  const variants: SummaryVariant[] = decl.variants.map((variant) => ({
    name: variant.name,
    payload: variant.payload.map(typeToString),
  }));
  return {
    kind: "enum",
    name: decl.name,
    ...(generics === undefined ? {} : { generics }),
    variants,
  };
}

/** A trait declaration and its signatures, in source order. */
function traitEntry(
  decl: TraitDecl,
  report: (code: SummaryDiagnosticCode, span: Span | null, cause?: string) => void,
): SummaryTrait {
  const generics = genericsOf(decl.generics);
  const methods = decl.signatures.map((sig) => signatureEntry(sig, report));
  return {
    kind: "trait",
    name: decl.name,
    ...(generics === undefined ? {} : { generics }),
    methods,
  };
}

/** An impl block. `for` is the type after `for` and is left out for an inherent impl. */
function implEntry(
  decl: ImplDecl,
  report: (code: SummaryDiagnosticCode, span: Span | null, cause?: string) => void,
): SummaryImpl {
  const methods = decl.methods.map((method) => fnEntry(method, report));
  return {
    kind: "impl",
    name: decl.name,
    ...(decl.forType === null ? {} : { for: typeToString(decl.forType) }),
    methods,
  };
}

/** A type alias and the type it names. */
function typeAliasEntry(decl: TypeAlias): SummaryTypeAlias {
  return { kind: "type", name: decl.name, type: typeToString(decl.type) };
}

/** A constant and its value when the value is a literal. */
function constEntry(decl: ConstDecl): SummaryConst {
  return { kind: "const", name: decl.name, value: constValue(decl.value) };
}

/** The source spelling of a constant's value, or `null` when the value is not a literal. A
 *  literal under a unary `-` or `+` counts: `-1` is a literal value, `1 + 2` is not. */
function constValue(expr: Expr): string | null {
  if (expr.kind === "literal") return expr.text;
  if (expr.kind === "unary" && (expr.op === "-" || expr.op === "+") && expr.operand.kind === "literal") {
    return `${expr.op}${expr.operand.text}`;
  }
  return null;
}
