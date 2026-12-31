/** Setu Forge — the signature-freeze gate (WP-120, "Gate runner: signature-freeze gate").
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts." and "A gate that fails stops the task. The stop is the point: a
 * long task that continues after a failed gate is how a small mistake becomes a large one."
 * `docs/setu-plan/11-long-tasks/forgotten-constraints.md` gives this gate its sentence: "Where a
 * check exists, the pin names it: the API freeze is a diff against the exported signature list".
 * This module is that diff.
 *
 * What the gate decides
 * ---------------------
 * A long task that has been told "do not change the public API" needs a check, not a promise. The
 * freeze is a baseline — the exported signature list of a module, taken before the change — and
 * the same list read from the new source:
 *
 *     baseline (name -> signature text)  +  new source  ->  removed / changed / added
 *
 * The gate fails when a frozen signature was **removed** (the function is gone, or it is no
 * longer `pub`) or **changed** (its parameter list, return type, generics, `async` or effect
 * clause is not the text the baseline froze). A signature the new source **adds** is allowed —
 * a freeze stops the API being taken away, not the API growing — and it is reported as evidence
 * anyway, so a reader of the report can see the surface grew.
 *
 * A signature is one line of canonical text, the spelling the module summary uses
 * (`process/summary/format.ts`):
 *
 *     fn add(a: int, b: int) -> int
 *     fn map[T](xs: list[T], f: fn(T)->int) -> list[int]
 *     async fn fetch(url: string) -> string
 *     fn write(text: string) -> int effect[io]
 *
 * The text carries the name, the generic parameters with their bounds, the parameters with their
 * types, the return type, the `async` marker and the effect list — everything a caller can see
 * and depend on — and nothing else. The body is not in it: a change of implementation is not a
 * change of signature. `pub` is not in it either: the baseline holds public functions only, so
 * the marker would be the same word on every line.
 *
 * What is public
 * --------------
 * `pub fn` at module level. `FnDecl.exported` is the only visibility the lowered AST records
 * (`src/frontend/ast.ts`), so it is the only one this gate can read: a struct, enum, trait, type
 * alias or constant has no `pub` flag, and a method of an `impl` block is reached through its
 * type rather than through the module's exports. Those are outside the freeze, and the gap is
 * recorded rather than hidden — see "Known limits" below.
 *
 * The answer
 * ----------
 * The gate is a pure function of the two texts it was built over: it reads no file and starts no
 * process, and running it twice gives the same answer. The evidence is one short line per change,
 * in name order:
 *
 *   removed add: fn add(a: int, b: int) -> int
 *   changed add: fn add(a: int, b: int) -> int => fn add(a: int, b: string) -> int
 *   added sub: fn sub(a: int) -> int
 *   unchanged: 3 public signatures
 *
 * A passing gate that changed nothing says `unchanged: N public signatures` rather than nothing
 * at all, so a reader of the report can tell "the gate checked three signatures and they were
 * the frozen ones" from "the gate checked nothing".
 *
 * A source that does not parse has not passed. A signature list cannot be read out of a source
 * the front end could not read, and a gate that cannot answer has not passed — the runner's own
 * rule for a gate that throws. The gate therefore fails with the syntax error codes as its
 * evidence and checks no signature at all, rather than reporting every frozen signature as
 * "removed" because a brace was missing:
 *
 *   source does not parse: E2001, E2002
 *   signature freeze not checked: 3 frozen signatures
 *
 * The gate adds no diagnostic of its own and no new diagnostic code; the codes it prints are the
 * front end's.
 *
 *     const baseline = buildSignatureBaseline(frozenSource);   // { add: "fn add(a: int, b: int) -> int" }
 *     const gate = createSignatureFreezeGate({ baseline, source: newSource });
 *     const report = runGates([compileGate, gate]);            // name: "signature-freeze"
 *
 * Known limits (recorded in the work package summary, not hidden here):
 *
 *   - the baseline covers module-level `pub fn` only — structs, enums, traits, type aliases and
 *     constants have no visibility flag in the AST, and `impl` methods are not module exports;
 *   - the signature text is the summary's canonical rendering of the type, so two spellings that
 *     normalise to the same text (`int` and `int`) are the same signature and two spellings that
 *     do not (`int` and `int32`) are not — this is the intended strictness;
 *   - the effect list is compared in source order: `effect[a, b]` and `effect[b, a]` are reported
 *     as a change although the checker may treat them as the same set;
 *   - a duplicate `pub fn` name keeps the first declaration in source order; a duplicate is a
 *     type-check error, which is the compile gate's business rather than this gate's.
 */

import type { FnDecl, SourceFile } from "../../src/frontend/ast.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import type { Diagnostic } from "../../src/frontend/token.js";
import { genericParamToString, typeToString } from "../summary/format.js";
import type { Gate, GateEvidence, GateOutcome } from "./runner.js";

/** The name of the signature-freeze gate in a report. */
export const SIGNATURE_FREEZE_GATE_NAME = "signature-freeze";

/** A frozen signature list: the public name of a function to its one-line signature text.
 *
 *  A plain record, so it can be read from or written to JSON and diffed as data. Keys are
 *  function names; values are the signature text `renderSignature` produces, for example
 *  `fn add(a: int, b: int) -> int`. */
export type SignatureBaseline = Readonly<Record<string, string>>;

/** One difference between the baseline and the new source.
 *
 *  `before` is the frozen signature text (`null` when the new source added the name); `after` is
 *  the signature text of the new source (`null` when the name is gone). Both are set for a
 *  changed signature; both are `null` never. */
export interface SignatureChange {
  /** The public name the two lists key on. */
  readonly name: string;
  /** The signature the baseline froze, or `null` when the name was added. */
  readonly before: string | null;
  /** The signature the new source has, or `null` when the name was removed. */
  readonly after: string | null;
}

/** What the baseline and the new source differ by: every difference, in name order. */
export interface SignatureBaselineComparison {
  /** Frozen names the new source no longer has as a public signature. */
  readonly removed: readonly SignatureChange[];
  /** Frozen names the new source still has, with a different signature text. */
  readonly changed: readonly SignatureChange[];
  /** Names the new source has that the baseline did not freeze. Allowed; reported. */
  readonly added: readonly SignatureChange[];
  /** Frozen names whose signature text is the one the baseline froze. */
  readonly unchanged: readonly string[];
}

/** The public signatures of one source text, and whether the source could be read at all. */
export interface PublicSignatureScan {
  /** The `pub fn` declarations of the source, in the order they appear. */
  readonly baseline: SignatureBaseline;
  /** The distinct error codes the front end reported for the source, in the order it reported
   *  them. Empty when the source parses. */
  readonly syntaxErrors: readonly string[];
}

/** What the gate is built over: the frozen list and the new source text. */
export interface SignatureFreezeGateOptions {
  /** The frozen signature list, from `buildSignatureBaseline` or from a stored file. */
  readonly baseline: SignatureBaseline;
  /** The new source text to compare against the baseline. */
  readonly source: string;
}

/** The answer of the signature-freeze gate: the pass/fail and evidence of a `GateOutcome`, plus
 *  the comparison it was decided on, so a caller can print the diff without re-deriving it. */
export interface SignatureFreezeGateResult extends GateOutcome {
  /** Frozen signatures the new source removed. Any entry fails the gate. */
  readonly removed: readonly SignatureChange[];
  /** Frozen signatures the new source changed. Any entry fails the gate. */
  readonly changed: readonly SignatureChange[];
  /** Signatures the new source added. Never fails the gate. */
  readonly added: readonly SignatureChange[];
  /** Frozen names whose signature is the one the baseline froze. */
  readonly unchanged: readonly string[];
  /** The distinct error codes of the new source, in the order reported. Non-empty fails the
   *  gate: a source that does not parse was not checked. */
  readonly syntaxErrors: readonly string[];
}

/** The gate itself: a `Gate` whose run answers the fuller `SignatureFreezeGateResult`, so a
 *  caller that holds the gate can read the diff without calling `run` again. It is still a plain
 *  `Gate` for `runGates`. */
export interface SignatureFreezeGate extends Gate {
  readonly run: () => SignatureFreezeGateResult;
}

/** The distinct codes of the given diagnostics, in the order they first appear. */
function codesOf(diagnostics: readonly Diagnostic[]): readonly string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const diagnostic of diagnostics) {
    if (seen.has(diagnostic.code)) continue;
    seen.add(diagnostic.code);
    codes.push(diagnostic.code);
  }
  return codes;
}

/** One line of signature text for a public function: name, generics, parameters, return type,
 *  `async` and effects, in the summary's canonical type spelling. The body is not read. */
export function renderSignature(fn: FnDecl): string {
  const generics =
    fn.generics.length === 0
      ? ""
      : `[${fn.generics.map((generic) => genericParamToString(generic.name, generic.bound)).join(", ")}]`;
  const params = fn.params
    .map((param) => `${param.name}: ${param.type === null ? "?" : typeToString(param.type)}`)
    .join(", ");
  const effects = fn.effects.length === 0 ? "" : ` effect[${fn.effects.join(", ")}]`;
  const async = fn.async ? "async " : "";
  return `${async}fn ${fn.name}${generics}(${params}) -> ${typeToString(fn.returnType)}${effects}`;
}

/** Run the front end over one source text — lex, parse, lower — and answer the AST with the
 *  error diagnostics of those three passes. The passes are the ones the compile gate runs first,
 *  and they recover from their own errors, so the AST is the best reading of the source there is
 *  even when it is not a clean one. */
function readSource(source: string): { readonly ast: SourceFile; readonly errors: readonly Diagnostic[] } {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lowerCstToAst(parsed.tree);
  const errors = [...lexed.diagnostics, ...parsed.diagnostics, ...lowered.diagnostics].filter(
    (diagnostic) => diagnostic.severity === "error",
  );
  return { ast: lowered.ast, errors };
}

/** Read the public signatures of one source text: every module-level `pub fn`, keyed by name.
 *
 *  The answer also carries the syntax errors of the source, because a caller that freezes a
 *  baseline wants to know whether the list it froze is a complete reading or the salvage of a
 *  source that did not parse. `buildSignatureBaseline` returns the list alone; the gate reads
 *  both. A duplicate `pub fn` name keeps the first declaration in source order. */
export function scanPublicSignatures(source: string): PublicSignatureScan {
  const { ast, errors } = readSource(source);
  const baseline: Record<string, string> = {};
  for (const item of ast.items) {
    if (item.kind !== "fnDecl" || !item.exported) continue;
    if (Object.prototype.hasOwnProperty.call(baseline, item.name)) continue;
    baseline[item.name] = renderSignature(item);
  }
  return { baseline, syntaxErrors: codesOf(errors) };
}

/** Build the frozen signature list of one source text: every module-level `pub fn`, as
 *  name -> one line of signature text. The list is plain data — the same source text gives a
 *  deep-equal list on every run — so a caller can store it as JSON and diff against it later.
 *
 *  A source that does not parse still answers a list, holding the `pub fn` declarations the front
 *  end could recover. `scanPublicSignatures` is the same reading with the syntax errors
 *  alongside it, for a caller that needs to know. */
export function buildSignatureBaseline(source: string): SignatureBaseline {
  return scanPublicSignatures(source).baseline;
}

/** Compare the frozen list with the list of the new source, in name order.
 *
 *  A frozen name missing from the new list is `removed`; a frozen name whose text differs is
 *  `changed`; a name the new list has and the baseline does not is `added`; the rest are
 *  `unchanged`. Every name in the baseline lands in exactly one of the four. */
export function compareSignatureBaselines(
  baseline: SignatureBaseline,
  next: SignatureBaseline,
): SignatureBaselineComparison {
  const removed: SignatureChange[] = [];
  const changed: SignatureChange[] = [];
  const added: SignatureChange[] = [];
  const unchanged: string[] = [];

  for (const name of Object.keys(baseline).sort()) {
    const before = baseline[name];
    if (before === undefined) continue;
    const after = next[name];
    if (after === undefined) {
      removed.push({ name, before, after: null });
    } else if (after !== before) {
      changed.push({ name, before, after });
    } else {
      unchanged.push(name);
    }
  }

  for (const name of Object.keys(next).sort()) {
    if (Object.prototype.hasOwnProperty.call(baseline, name)) continue;
    const after = next[name];
    if (after === undefined) continue;
    added.push({ name, before: null, after });
  }

  return { removed, changed, added, unchanged };
}

/** The evidence lines of one comparison: one per change, then the count when nothing changed.
 *
 *  A change names the key first so the line reads as a report row — `removed add: <frozen
 *  text>`, `changed add: <frozen text> => <new text>`, `added sub: <new text>` — and the frozen
 *  and new signatures are printed in full, because the diff of two signature texts is the whole
 *  content of the evidence. */
function evidenceOf(comparison: SignatureBaselineComparison): readonly string[] {
  const evidence: string[] = [];
  for (const change of comparison.removed) {
    evidence.push(`removed ${change.name}: ${change.before ?? ""}`);
  }
  for (const change of comparison.changed) {
    evidence.push(`changed ${change.name}: ${change.before ?? ""} => ${change.after ?? ""}`);
  }
  for (const change of comparison.added) {
    evidence.push(`added ${change.name}: ${change.after ?? ""}`);
  }
  if (evidence.length === 0) {
    evidence.push(`unchanged: ${comparison.unchanged.length} public signatures`);
  }
  return evidence;
}

/** Run the signature-freeze gate over the frozen list and the new source, and answer the diff.
 *
 *  The gate fails when the new source removed or changed a frozen signature, and it fails when
 *  the new source does not parse — a source the front end cannot read has not been checked, and
 *  the gate says so instead of reporting every frozen signature as removed. An added signature
 *  never fails the gate. */
export function signatureFreezeGateResult(options: SignatureFreezeGateOptions): SignatureFreezeGateResult {
  const scan = scanPublicSignatures(options.source);

  if (scan.syntaxErrors.length > 0) {
    return {
      ok: false,
      evidence: [
        `source does not parse: ${scan.syntaxErrors.join(", ")}`,
        `signature freeze not checked: ${Object.keys(options.baseline).length} frozen signatures`,
      ],
      removed: [],
      changed: [],
      added: [],
      unchanged: [],
      syntaxErrors: scan.syntaxErrors,
    };
  }

  const comparison = compareSignatureBaselines(options.baseline, scan.baseline);
  const ok = comparison.removed.length === 0 && comparison.changed.length === 0;

  return {
    ok,
    evidence: evidenceOf(comparison),
    removed: comparison.removed,
    changed: comparison.changed,
    added: comparison.added,
    unchanged: comparison.unchanged,
    syntaxErrors: [],
  };
}

/** Build the signature-freeze gate: a gate named `"signature-freeze"` whose run answers
 *  `signatureFreezeGateResult({ baseline, source })`.
 *
 *  The gate is pure: it reads the two texts it was given and nothing else, so the same options
 *  answer the same report on every run and in every process. */
export function createSignatureFreezeGate(options: SignatureFreezeGateOptions): SignatureFreezeGate {
  return {
    name: SIGNATURE_FREEZE_GATE_NAME,
    run: (): SignatureFreezeGateResult => signatureFreezeGateResult(options),
  };
}
