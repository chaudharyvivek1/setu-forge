/** Setu compiler — the capability check (PASS-014, WP-034).
 *
 * PASS-014 (docs/setu-plan/02-compiler/passes/capability-checker.md) "compares the program's
 * effects with the manifest capabilities". Its checks are "capability not declared" and
 * "over-broad capability"; its invariants are that the pass "never accepts a program it should
 * reject", that it "is a pure function of its input" and that "diagnostics carry a stable code,
 * a cause and a fix". LANG-103 gives the manifest side: `capabilities = ["net", "fs:read:/data"]`
 * — "the manifest lists the effects the program may use. The linker rejects a program whose code
 * needs more", and "capabilities are least-privilege: fs:read:/data does not allow writes".
 *
 * What the pass does
 *   The effect checker (`check.ts`, PASS-013) reports, per function, the effect set its body was
 *   computed to perform (`FunctionEffects.inferred`). This pass reads that report and the
 *   manifest and reports:
 *
 *     E5005  Capability not declared in the manifest — a function performs an effect no
 *            capability in the manifest grants (least-privilege: a grant `fs:read:/data` does
 *            not cover an unqualified `fs`, and a grant scoped to other targets does not cover
 *            the target being built);
 *     E5006  Capability is too broad — a capability grants more than the code uses: an effect no
 *            function performs, or a grant whose scope is strictly wider than the scope the
 *            program needs (`fs` where only `fs:read:/data` is needed);
 *     E5017  Network effect not available on this target — the program performs `net` on a
 *            target whose feature matrix has no network;
 *     E5018  Filesystem effect not available on this target — the program performs `fs` on a
 *            target whose feature matrix has no filesystem.
 *
 *   The records for those four codes are verbatim from the plan's "Compiler record" blocks
 *   (docs/setu-plan/02-compiler/diagnostics/E5005.md, E5006.md, E5017.md, E5018.md); the
 *   specific names the check saw go in `detail`, beside the record, as in the effect checker.
 *
 * The manifest
 *   A manifest is `{ capabilities, targets }`:
 *
 *     - `capabilities`: the granted capabilities, each an effect name (`net`) or an effect with a
 *       scope (`fs:read:/data`, LANG-103). An entry is either the capability string or
 *       `{ capability, targets }`, where `targets` limits the grant to those targets (LANG-103:
 *       "the rule holds for every target"). A grant with no `targets` applies to every target.
 *     - `targets`: the targets the program is built for. Empty means no target is selected: the
 *       pass then skips the target checks (E5017/E5018) and every grant applies.
 *
 *   Two spellings are read from outside the compiler, and both normalize to the same model
 *   (`normalizeManifest`):
 *
 *     - JSON — `manifestFromJson(value)`: the object above, with `capabilities` entries that are
 *       strings or `{ "capability": ..., "targets": [...] }`. An unknown key is an error
 *       (GRAM-015: "an unknown key in setu.toml is an error").
 *     - the manifest declaration text — `parseManifestDeclaration(text)`: the TOML-subset lines
 *       of GRAM-015 and LANG-103, `capabilities = ["io"]`, `targets = ["js", "sql"]` and the
 *       dotted per-target key `capabilities.sql = ["io"]` (the manifest grammar's key is
 *       `ident { '.' ident }`, so a dotted key is a legal key and names the target).
 *
 *   What a capability is called
 *     A capability string is `effect` or `effect:scope...` (LANG-103's `fs:read:/data`). The
 *     first segment is the effect name the effect checker reports; the rest is the scope. A
 *     grant covers a need when the effect names are equal and the grant's scope is a prefix of
 *     the need's scope — so an unqualified grant covers any scope (and is therefore the broad
 *     one), and `fs:read:/data` covers `fs:read:/data` and nothing else (least-privilege).
 *
 * What the pass reads, and what it does not
 *   It reads the effect report (`EffectCheckResult.functions`) and the manifest. It reads no
 *   types and no AST: PASS-014's input is "HIR with effect sets" and its output "HIR with
 *   capability facts"; the typed HIR carries no effect sets yet (the same gap WP-033 records),
 *   so the check runs on the effect checker's report instead.
 *
 *   The effect checker reports effect *names*, not scopes — nothing in grammar v0.1 attaches a
 *   scope to a call. So by default the "needed" capabilities are the effects the report names,
 *   unscoped, and E5006 fires for a grant whose effect is never used. Scope-level narrowing
 *   (`fs` granted where only `fs:read:/data` is needed) is checked when the caller supplies the
 *   scoped needs (`CapabilityCheckOptions.needs`), which is the hook a later pass that infers
 *   scopes plugs into. See summary.md for this gap.
 *
 *   The plan publishes no machine-readable per-target capability matrix: the backends' feature
 *   matrices (docs/setu-plan/04-backends/*.md) are prose tables. `DEFAULT_TARGET_LIMITS` is that
 *   table read off the backend pages for the effects that have a code — `sql` ("filesystem: no",
 *   "network: no") and `swiftui` ("filesystem: no (sandbox)") — and a caller with a better source
 *   passes `targetLimits`.
 *
 * Ordering and purity
 *   The pass is a pure function of its input: it mutates nothing it is given, holds no
 *   module-level state, and reports the same diagnostics in the same order on every run
 *   (`compareCapabilityDiagnostics`: span start, span end, code, detail). Functions are visited
 *   in the order the effect report lists them; targets in the order the manifest lists them.
 *
 * Plan: PASS-014, WP-034, LANG-103 (capabilities), GRAM-015 (manifest grammar), LANG-096 (package
 * manifest), diagnostics E5005, E5006, E5017, E5018.
 */

import type { ResolveOptions } from "../frontend/name-resolution.js";
import type { Diagnostic, Span } from "../frontend/token.js";
import {
  checkEffectsSource,
  type EffectCheckOptions,
  type EffectCheckResult,
  type SourceEffectCheckResult,
} from "./check.js";
import { compareEffectNames, effectSetOf, type FunctionEffects } from "./effects.js";

/** The diagnostic codes the capability check can report. */
export type CapabilityDiagnosticCode = "E5005" | "E5006" | "E5017" | "E5018";

/** The fixed fields of one diagnostic record, in the shape the rest of the compiler uses
 *  (`DiagnosticSpec` in `src/diagnostics/record.ts`). */
export interface CapabilityDiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass, verbatim from the plan's "Compiler record" blocks
 *  (docs/setu-plan/02-compiler/diagnostics/E5005.md, E5006.md, E5017.md, E5018.md). A record is
 *  never reworded here; the specific names the check saw go in `detail`. */
export const CAPABILITY_DIAGNOSTIC_RECORDS: Readonly<
  Record<CapabilityDiagnosticCode, CapabilityDiagnosticRecord>
> = Object.freeze({
  E5005: Object.freeze({
    code: "E5005",
    severity: "error" as const,
    title: "Capability not declared in the manifest",
    cause: "The code needs an effect the manifest capabilities do not allow.",
    fix: "Add the capability to setu.toml, or remove the call.",
  }),
  E5006: Object.freeze({
    code: "E5006",
    severity: "error" as const,
    title: "Capability is too broad",
    cause: "A capability grants more than the code uses.",
    fix: "Narrow it, for example fs:read:/data instead of fs.",
  }),
  E5017: Object.freeze({
    code: "E5017",
    severity: "error" as const,
    title: "Network effect not available on this target",
    cause: "The selected backend has no network capability.",
    fix: "Remove the target, or guard the code with when target.",
  }),
  E5018: Object.freeze({
    code: "E5018",
    severity: "error" as const,
    title: "Filesystem effect not available on this target",
    cause: "The selected backend has no filesystem.",
    fix: "Remove the target, or move the code to a server target.",
  }),
});

/** The codes this pass can report, in the order the plan numbers them. */
export const CAPABILITY_CODES: readonly CapabilityDiagnosticCode[] = Object.freeze([
  "E5005",
  "E5006",
  "E5017",
  "E5018",
] as const);

/** A diagnostic of the capability check: the record, the span, and the specific cause as text. */
export interface CapabilityDiagnostic extends Diagnostic {
  readonly code: CapabilityDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  is carried beside them. */
export function capabilityDiagnostic(
  code: CapabilityDiagnosticCode,
  span: Span,
  detail: string,
): CapabilityDiagnostic {
  const record = CAPABILITY_DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as CapabilityDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the check reports its diagnostics in: by span start, then span end, then code,
 *  then detail, so the list is the same on every run (PASS-014: "the pass is a pure function of
 *  its input"). */
export function compareCapabilityDiagnostics(a: CapabilityDiagnostic, b: CapabilityDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}

/** The span a diagnostic about the manifest itself carries when the manifest has no location:
 *  the zero-width span at offset 0. A manifest read from JSON has no place in the checked file;
 *  a manifest parsed from text carries the span of its value list (`parseManifestDeclaration`). */
export const MANIFEST_SPAN: Span = Object.freeze({ start: 0, end: 0 });

/** One capability, parsed: the effect name the effect checker reports and the scope after it. */
export interface CapabilityName {
  /** The capability as written: `net`, `fs:read:/data`. */
  readonly text: string;
  /** The effect name: the first `:`-separated segment. */
  readonly effect: string;
  /** The scope segments after the effect name: `["read", "/data"]`; empty for an unqualified
   *  capability. */
  readonly scope: readonly string[];
}

/** Parse a capability string into its effect name and scope (LANG-103: `fs:read:/data`). */
export function parseCapability(text: string): CapabilityName {
  const parts = text.split(":");
  const effect = parts[0] ?? "";
  const scope = parts.slice(1).filter((part) => part.length > 0);
  return { text, effect, scope };
}

/** True when `grant` covers `need`: the same effect name, and the grant's scope is a prefix of
 *  the need's scope. An unqualified grant therefore covers every scope of its effect, and
 *  `fs:read:/data` covers nothing but `fs:read:/data` (LANG-103: "capabilities are
 *  least-privilege: fs:read:/data does not allow writes"). */
export function capabilityCovers(grant: CapabilityName, need: CapabilityName): boolean {
  if (grant.effect !== need.effect) return false;
  if (grant.scope.length > need.scope.length) return false;
  return grant.scope.every((part, index) => need.scope[index] === part);
}

/** True when `grant` covers `need` and is wider than it: `fs` for `fs:read:/data`. */
export function capabilityIsBroader(grant: CapabilityName, need: CapabilityName): boolean {
  return capabilityCovers(grant, need) && grant.scope.length < need.scope.length;
}

/** One capability the manifest grants. */
export interface CapabilityGrant {
  /** The capability as written: `net`, `fs:read:/data`. */
  readonly capability: string;
  /** The targets the grant applies to; empty means every target. */
  readonly targets: readonly string[];
  /** Where the grant is written in the manifest text, when it was parsed from text; `null`
   *  otherwise (a manifest read from JSON has no location). */
  readonly span: Span | null;
}

/** A manifest as this pass reads it: the granted capabilities and the targets the program is
 *  built for. */
export interface CapabilityManifest {
  /** The grants, in manifest order. */
  readonly capabilities: readonly CapabilityGrant[];
  /** The targets the program is built for; empty means no target is selected. */
  readonly targets: readonly string[];
}

/** One capability entry as a manifest is written by hand: the capability string, or the
 *  capability with the targets it is limited to. */
export type CapabilityEntry =
  | string
  | {
      readonly capability: string;
      readonly targets?: readonly string[];
      readonly span?: Span | null;
    };

/** A manifest as a caller writes it (a JSON fixture, a test, a parsed declaration). */
export interface CapabilityManifestInput {
  readonly capabilities?: readonly CapabilityEntry[];
  readonly targets?: readonly string[];
}

/** Normalize a manifest: every entry becomes a grant, and a grant repeated with the same
 *  capability and the same targets is kept once (the first), so the same manifest always gives
 *  the same grants. */
export function normalizeManifest(input: CapabilityManifestInput): CapabilityManifest {
  const capabilities: CapabilityGrant[] = [];
  const seen = new Set<string>();
  for (const entry of input.capabilities ?? []) {
    const capability = typeof entry === "string" ? entry : entry.capability;
    const targets = typeof entry === "string" ? [] : [...(entry.targets ?? [])];
    const span = typeof entry === "string" ? null : (entry.span ?? null);
    const key = `${capability}\u0000${[...targets].sort().join("\u0000")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    capabilities.push({ capability, targets, span });
  }
  return { capabilities, targets: [...(input.targets ?? [])] };
}

/** Read a manifest from a parsed JSON value (a `.manifest.json` fixture).
 *
 *  The shape is `CapabilityManifestInput`: `{ "capabilities": [...], "targets": [...] }`, where a
 *  capability entry is a string or `{ "capability": "...", "targets": [...] }`. An unknown key is
 *  an error (GRAM-015: "an unknown key in setu.toml is an error, so a typo cannot silently
 *  disable a setting"), and so is a wrong type. */
export function manifestFromJson(value: unknown): CapabilityManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("A manifest is a JSON object with the keys `capabilities` and `targets`.");
  }
  const object = value as Record<string, unknown>;
  for (const key of Object.keys(object)) {
    if (key !== "capabilities" && key !== "targets") {
      throw new TypeError(`A manifest has no key \`${key}\`; the keys are \`capabilities\` and \`targets\`.`);
    }
  }
  const capabilities: CapabilityEntry[] = [];
  const rawCapabilities = object["capabilities"];
  if (rawCapabilities !== undefined) {
    if (!Array.isArray(rawCapabilities)) {
      throw new TypeError("A manifest `capabilities` is a list of capability strings or objects.");
    }
    for (const raw of rawCapabilities) {
      if (typeof raw === "string") {
        capabilities.push(raw);
        continue;
      }
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        throw new TypeError("A manifest capability entry is a string or an object with `capability`.");
      }
      const entry = raw as Record<string, unknown>;
      for (const key of Object.keys(entry)) {
        if (key !== "capability" && key !== "targets") {
          throw new TypeError(
            `A manifest capability entry has no key \`${key}\`; the keys are \`capability\` and \`targets\`.`,
          );
        }
      }
      const capability = entry["capability"];
      if (typeof capability !== "string") {
        throw new TypeError("A manifest capability entry needs a `capability` string.");
      }
      const targets = entry["targets"];
      if (targets === undefined) {
        capabilities.push(capability);
        continue;
      }
      if (!Array.isArray(targets) || targets.some((target) => typeof target !== "string")) {
        throw new TypeError("A manifest capability entry `targets` is a list of target names.");
      }
      capabilities.push({ capability, targets: targets as readonly string[] });
    }
  }
  const targets = object["targets"];
  if (targets !== undefined) {
    if (!Array.isArray(targets) || targets.some((target) => typeof target !== "string")) {
      throw new TypeError("A manifest `targets` is a list of target names.");
    }
  }
  return normalizeManifest({
    capabilities,
    ...(targets === undefined ? {} : { targets: targets as readonly string[] }),
  });
}

/** The key a manifest declaration line starts with: `ident { '.' ident }` (GRAM-015). */
const DECLARATION_KEY = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** Read a manifest from the TOML-subset declaration text of GRAM-015 and LANG-103:
 *
 *      capabilities = ["io", "fs:read:/data"]
 *      capabilities.sql = ["io"]
 *      targets = ["js", "sql"]
 *
 *  `capabilities` grants for every target, `capabilities.<target>` grants for that target only,
 *  and `targets` is the list of targets the program is built for. A `#` starts a comment. An
 *  unknown key, a malformed line or a value that is not a list of strings is a `TypeError` — an
 *  unknown key in the manifest is an error (GRAM-015). Each grant carries the span of its value
 *  list in `text`, so a manifest diagnostic points at the line that granted it. */
export function parseManifestDeclaration(text: string): CapabilityManifest {
  const capabilities: CapabilityEntry[] = [];
  const targets: string[] = [];
  const lines = text.split("\n");
  let offset = 0;
  for (const line of lines) {
    const lineStart = offset;
    offset += line.length + 1;
    const body = stripComment(line);
    if (body.trim().length === 0) continue;
    const eq = body.indexOf("=");
    if (eq < 0) {
      throw new TypeError(`A manifest line needs \`key = value\`: ${line.trim()}`);
    }
    const key = body.slice(0, eq).trim();
    if (!DECLARATION_KEY.test(key)) {
      throw new TypeError(`A manifest key is \`ident\` or \`ident.ident\`: ${key}`);
    }
    const value = body.slice(eq + 1).trim();
    const strings = parseStringList(value);
    const open = body.indexOf("[", eq);
    const close = body.lastIndexOf("]");
    const span: Span = open >= 0 && close > open ? { start: lineStart + open, end: lineStart + close + 1 } : MANIFEST_SPAN;
    if (key === "capabilities") {
      for (const capability of strings) capabilities.push({ capability, span });
    } else if (key === "targets") {
      targets.push(...strings);
    } else if (key.startsWith("capabilities.")) {
      const target = key.slice("capabilities.".length);
      for (const capability of strings) capabilities.push({ capability, targets: [target], span });
    } else {
      throw new TypeError(`A manifest declaration has no key \`${key}\`; the keys are \`capabilities\`, \`capabilities.<target>\` and \`targets\`.`);
    }
  }
  return normalizeManifest({ capabilities, targets });
}

/** Remove a `#` comment that is not inside a string. */
function stripComment(line: string): string {
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\"") inString = !inString;
    else if (ch === "#" && !inString) return line.slice(0, i);
  }
  return line;
}

/** Parse a `[ "a", "b" ]` value: a bracketed list of double-quoted strings. */
function parseStringList(value: string): readonly string[] {
  if (!value.startsWith("[") || !value.endsWith("]")) {
    throw new TypeError(`A manifest value is a list of strings: ${value}`);
  }
  const inner = value.slice(1, -1);
  const out: string[] = [];
  const pattern = /"((?:[^"\\]|\\.)*)"/g;
  let match = pattern.exec(inner);
  while (match !== null) {
    out.push((match[1] ?? "").replace(/\\(.)/g, "$1"));
    match = pattern.exec(inner);
  }
  const rest = inner.replace(pattern, "").replace(/[,\s]/g, "");
  if (rest.length !== 0) {
    throw new TypeError(`A manifest value is a list of strings: ${value}`);
  }
  return out;
}

/** The effects a target cannot perform, keyed by target: the backend feature matrices read off
 *  docs/setu-plan/04-backends/*.md for the two effects that have a target code.
 *
 *    sql      "filesystem | no", "network | no"            (docs/setu-plan/04-backends/sql.md)
 *    swiftui  "filesystem | no (sandbox)"                   (docs/setu-plan/04-backends/swiftui.md)
 *
 *  `js` says "filesystem | node:fs, none in a browser" — a browser is not a target of its own, so
 *  `js` is not limited here. A caller with a better source passes `targetLimits`. */
export const DEFAULT_TARGET_LIMITS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  sql: Object.freeze(["net", "fs"] as readonly string[]),
  swiftui: Object.freeze(["fs"] as readonly string[]),
});

/** The code an effect unavailable on a target is reported with. Only `net` (E5017) and `fs`
 *  (E5018) have a target code in the plan. */
const UNAVAILABLE_CODES: Readonly<Record<string, CapabilityDiagnosticCode>> = Object.freeze({
  net: "E5017" as const,
  fs: "E5018" as const,
});

/** What the check needs from the effect checker: the per-function records of its report. An
 *  `EffectCheckResult` satisfies it, so a caller passes `checkEffects`'s result directly. */
export interface EffectReportLike {
  readonly functions: readonly FunctionEffects[];
}

/** The options of the capability check. */
export interface CapabilityCheckOptions {
  /** The target the program is built for, when the manifest declares none. With neither a
   *  manifest `targets` list nor this, no target is selected and the target checks are skipped. */
  readonly target?: string;
  /** The effects each target cannot perform, replacing `DEFAULT_TARGET_LIMITS`. */
  readonly targetLimits?: Readonly<Record<string, readonly string[]>>;
  /** The capabilities the program needs, as capability strings, when the caller knows their
   *  scope (`["fs:read:/data"]`). Default: the effects the effect report names, unscoped. */
  readonly needs?: readonly string[];
}

/** The result of the capability check. */
export interface CapabilityCheckResult {
  /** The targets the check ran for, in manifest order; empty when no target is selected. */
  readonly targets: readonly string[];
  /** The effects the program uses: the union of the functions' inferred sets, in canonical
   *  effect order. */
  readonly used: readonly string[];
  /** Every capability the manifest grants, as written, in manifest order, once each. */
  readonly granted: readonly string[];
  /** The used effects no grant covers on at least one checked target. */
  readonly ungranted: readonly string[];
  /** The grants whose effect no function uses. */
  readonly unused: readonly string[];
  /** The diagnostics, sorted by span, then code, then detail. */
  readonly diagnostics: readonly CapabilityDiagnostic[];
}

/** The whole front end, the effect check and the capability check, for a source text. */
export interface CapabilitySourceResult extends CapabilityCheckResult {
  /** The effect checker's report, which the capability check read. */
  readonly effectReport: SourceEffectCheckResult;
}

/** Check a program's capabilities: compare the effects the effect report says the program
 *  performs with the capabilities the manifest grants (PASS-014). */
export function checkCapabilities(
  report: EffectReportLike,
  manifest: CapabilityManifestInput,
  options: CapabilityCheckOptions = {},
): CapabilityCheckResult {
  return new CapabilityChecker(report, normalizeManifest(manifest), options).run();
}

/** The whole front end, the effect check and the capability check, for a source text: the
 *  convenience entry point for a caller that has a file rather than an AST and a report. */
export function checkCapabilitiesSource(
  source: string,
  manifest: CapabilityManifestInput,
  options: CapabilityCheckOptions & EffectCheckOptions & ResolveOptions = {},
): CapabilitySourceResult {
  const effectOptions: EffectCheckOptions & ResolveOptions = {
    ...(options.resolution === undefined ? {} : { resolution: options.resolution }),
    ...(options.declaredEffects === undefined ? {} : { declaredEffects: options.declaredEffects }),
    ...(options.handlers === undefined ? {} : { handlers: options.handlers }),
    ...(options.imports === undefined ? {} : { imports: options.imports }),
    ...(options.itemVisibility === undefined ? {} : { itemVisibility: options.itemVisibility }),
    ...(options.prelude === undefined ? {} : { prelude: options.prelude }),
  };
  const effectReport = checkEffectsSource(source, effectOptions);
  const capabilityOptions: CapabilityCheckOptions = {
    ...(options.target === undefined ? {} : { target: options.target }),
    ...(options.targetLimits === undefined ? {} : { targetLimits: options.targetLimits }),
    ...(options.needs === undefined ? {} : { needs: options.needs }),
  };
  const result = checkCapabilities(effectReport, manifest, capabilityOptions);
  return { ...result, effectReport };
}

/** The check: one instance per run, no state outlives it. */
class CapabilityChecker {
  private readonly report: EffectReportLike;
  private readonly manifest: CapabilityManifest;
  private readonly options: CapabilityCheckOptions;
  private readonly used: readonly string[];
  private readonly needs: readonly CapabilityName[];

  constructor(report: EffectReportLike, manifest: CapabilityManifest, options: CapabilityCheckOptions) {
    this.report = report;
    this.manifest = manifest;
    this.options = options;
    const names: string[] = [];
    for (const fn of report.functions) for (const effect of fn.inferred.names) names.push(effect);
    this.used = effectSetOf(names).names;
    this.needs = (options.needs ?? this.used).map((need) => parseCapability(need));
  }

  run(): CapabilityCheckResult {
    const targets = this.targetsToCheck();
    const limits = this.options.targetLimits ?? DEFAULT_TARGET_LIMITS;
    const diagnostics: CapabilityDiagnostic[] = [];
    const ungranted = new Set<string>();

    for (const target of targets) {
      const grants = this.grantsFor(target);
      const unavailable = new Set(target === null ? [] : (limits[target] ?? []));
      const grantedNames = grants.map((grant) => parseCapability(grant.capability));

      for (const fn of this.report.functions) {
        for (const effect of fn.inferred.names) {
          const span = siteSpan(fn, effect);
          const code = UNAVAILABLE_CODES[effect];
          if (unavailable.has(effect) && code !== undefined) {
            diagnostics.push(capabilityDiagnostic(code, span, this.unavailableDetail(fn, effect, target)));
            continue;
          }
          if (grantedNames.some((grant) => capabilityCovers(grant, unscoped(effect)))) continue;
          ungranted.add(effect);
          diagnostics.push(capabilityDiagnostic("E5005", span, this.notGrantedDetail(fn, effect, target)));
        }
      }

      for (const grant of grants) {
        const name = parseCapability(grant.capability);
        const span = grant.span ?? MANIFEST_SPAN;
        if (!this.used.includes(name.effect)) {
          diagnostics.push(capabilityDiagnostic("E5006", span, this.unusedDetail(grant, name, target)));
          continue;
        }
        const narrowest = this.narrowestNeed(name.effect);
        if (narrowest !== null && capabilityIsBroader(name, narrowest)) {
          diagnostics.push(capabilityDiagnostic("E5006", span, this.broadDetail(grant, narrowest, target)));
        }
      }
    }

    const sorted = dedupe(diagnostics).sort(compareCapabilityDiagnostics);
    return {
      targets: targets.filter((target): target is string => target !== null),
      used: this.used,
      granted: this.manifest.capabilities.map((grant) => grant.capability),
      ungranted: [...ungranted].sort(compareEffectNames),
      unused: this.manifest.capabilities
        .filter((grant) => !this.used.includes(parseCapability(grant.capability).effect))
        .map((grant) => grant.capability),
      diagnostics: sorted,
    };
  }

  /** The targets to check: the manifest's, or the selected one, or none (a single `null` run in
   *  which the target checks are skipped and every grant applies). */
  private targetsToCheck(): readonly (string | null)[] {
    if (this.manifest.targets.length > 0) return [...this.manifest.targets];
    if (this.options.target !== undefined) return [this.options.target];
    return [null];
  }

  /** The grants that apply to a target: the unscoped grants and the ones naming it. */
  private grantsFor(target: string | null): readonly CapabilityGrant[] {
    if (target === null) return this.manifest.capabilities;
    return this.manifest.capabilities.filter(
      (grant) => grant.targets.length === 0 || grant.targets.includes(target),
    );
  }

  /** The narrowest capability the program needs for `effect`: the one with the longest scope,
   *  ties broken by text, so the choice is the same on every run. */
  private narrowestNeed(effect: string): CapabilityName | null {
    const matching = this.needs.filter((need) => need.effect === effect);
    if (matching.length === 0) return null;
    const sorted = [...matching].sort((a, b) => {
      if (a.scope.length !== b.scope.length) return b.scope.length - a.scope.length;
      return a.text === b.text ? 0 : a.text < b.text ? -1 : 1;
    });
    return sorted[0] ?? null;
  }

  private notGrantedDetail(fn: FunctionEffects, effect: string, target: string | null): string {
    return `The function \`${fn.name}\` performs \`${effect}\`, which the manifest does not grant${targetSuffix(target)}.`;
  }

  private unavailableDetail(fn: FunctionEffects, effect: string, target: string | null): string {
    const what = effect === "net" ? "no network capability" : "no filesystem";
    return `The function \`${fn.name}\` performs \`${effect}\` on target \`${target ?? "none"}\`, which has ${what}.`;
  }

  private unusedDetail(grant: CapabilityGrant, name: CapabilityName, target: string | null): string {
    return `The capability \`${grant.capability}\` is granted, but no function in this program uses \`${name.effect}\`${targetSuffix(target)}.`;
  }

  private broadDetail(grant: CapabilityGrant, need: CapabilityName, target: string | null): string {
    return `The capability \`${grant.capability}\` is broader than \`${need.text}\`, which is all the program needs${targetSuffix(target)}.`;
  }
}

/** A capability need with no scope: the effect name as the effect checker reports it. */
function unscoped(effect: string): CapabilityName {
  return { text: effect, effect, scope: [] };
}

/** The span a diagnostic about a function's effect points at: the first site the effect enters
 *  the function at, in source order, or the declaration when the report has no site for it. */
function siteSpan(fn: FunctionEffects, effect: string): Span {
  for (const site of fn.sites) if (site.effect === effect) return site.span;
  return fn.span;
}

function targetSuffix(target: string | null): string {
  return target === null ? "" : ` on target \`${target}\``;
}

/** Drop a diagnostic repeated with the same span, code and detail (two targets can only produce
 *  the same text when the target is not named, and then the two are the same finding). */
function dedupe(diagnostics: readonly CapabilityDiagnostic[]): CapabilityDiagnostic[] {
  const seen = new Set<string>();
  const out: CapabilityDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.span.start}:${diagnostic.span.end}:${diagnostic.code}:${diagnostic.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(diagnostic);
  }
  return out;
}

/** Re-export of the effect checker's report type, so a caller can name what this pass reads
 *  without importing `check.js` itself. */
export type { EffectCheckResult };
