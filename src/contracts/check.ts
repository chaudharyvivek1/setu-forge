/** Setu compiler — the contract checker (PASS-015, WP-035).
 *
 * PASS-015: "Turns requires/ensures into proof obligations and discharges what it can." Its checks
 * and failures are "Contract violation" and "unprovable obligation (warning)"; its invariants are
 * that the pass "never accepts a program it should reject", that it "is a pure function of its
 * input" and that "diagnostics carry a stable code, a cause and a fix".
 *
 * What the pass does
 *   1. Take the program: the functions with their `requires` and `ensures` clauses, the call sites
 *      and the returns (`ContractProgram`, `src/contracts/obligations.ts`).
 *   2. Turn every clause into a proof obligation at the site that must establish it: a `requires`
 *      clause at a call to the function (the caller establishes the precondition), an `ensures`
 *      clause at a return inside the function (the function establishes the postcondition).
 *   3. Discharge each obligation in the environment the site supplies — the literal arguments of
 *      the call, the literal returned value bound to `result`. An obligation is `trivial` when the
 *      clause is always true or evaluates to true on those values, `violated` when it evaluates to
 *      false, and `needs-proof` when the site does not give the checker enough to decide it.
 *   4. Report:
 *
 *        E5021  Contract violated at a call site — a clause evaluated to false on the values the
 *                                               site supplies (PASS-015's "Contract violation");
 *        W1046  Unprovable contract obligation   — an obligation the checker cannot discharge
 *                                               (PASS-015's "unprovable obligation (warning)");
 *        W1029  Contract is trivially true       — a clause that is true whatever the parameters
 *                                               are, reported once per clause.
 *
 * Which records are the plan's
 *   W1029 is the plan's record verbatim (docs/setu-plan/02-compiler/diagnostics/W1029.md). The
 *   plan's diagnostic catalogue (320 codes, docs/setu-plan/02-compiler/diagnostics/INDEX.md) names
 *   the contract checker's two other failures — "Contract violation" and "unprovable obligation
 *   (warning)" on the PASS-015 page — but gives them no code and no record. E5021 (the next free
 *   code in the effect-error family the plan numbers the contract diagnostics into) and W1046 (the
 *   next free warning) are therefore provisional: they are the codes this pass reports under until
 *   the plan assigns its own, and `PROVISIONAL_CODES` lists them so a reviewer can see which
 *   records are not yet pinned to a plan page. Every record follows the wording rules of
 *   docs/diagnostics/style-guide.md, so adopting the plan's wording later is a text change only.
 *
 * The parser gap
 *   Grammar v0.1 has no `requires`/`ensures` production, so a clause cannot be read from source.
 *   The checker takes the clauses as values (see `src/contracts/obligations.ts`); a caller supplies
 *   the functions, calls and returns. Nothing here reads a token or an AST node.
 *
 * Soundness
 *   The pass reports a violation only when the clause evaluates to `false` on the literal values
 *   the site supplies — it never assumes a value it was not given, and an unknown never becomes
 *   `true`. An obligation it cannot decide is reported (W1046) rather than discharged, so an
 *   undecided contract is never silently accepted.
 *
 * Purity
 *   `checkContracts` is a pure function of its input: it does not mutate the program, holds no
 *   module-level state, and reports the same obligations and diagnostics in the same order on
 *   every run (`compareObligations`, `compareContractDiagnostics`).
 *
 * Plan: PASS-015 (contract checker), LANG-071 (contracts), diagnostics W1029, WP-035.
 */

import type { Diagnostic, Span } from "../frontend/token.js";
import {
  callEnvironment,
  compareObligations,
  isAlwaysTrue,
  obligationSite,
  proofObligation,
  returnEnvironment,
  type ContractCallSite,
  type ContractClause,
  type ContractFunction,
  type ContractProgram,
  type ContractReturnSite,
  type ObligationSite,
  type ProofObligation,
} from "./obligations.js";

/** The diagnostic codes the contract checker can report. */
export type ContractDiagnosticCode = "E5021" | "W1029" | "W1046";

/** The fixed fields of one diagnostic record, in the shape the rest of the compiler uses
 *  (`DiagnosticSpec` in `src/diagnostics/record.ts`). */
export interface ContractDiagnosticRecord {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass.
 *
 *  W1029 is the plan's Compiler record verbatim (W1029.md: "Contract is trivially true"). E5021
 *  and W1046 are provisional — see the header. A record is never reworded here; the specific
 *  clause and site the checker saw go in `detail`. */
export const DIAGNOSTIC_RECORDS: Readonly<Record<ContractDiagnosticCode, ContractDiagnosticRecord>> =
  Object.freeze({
    E5021: Object.freeze({
      code: "E5021",
      severity: "error" as const,
      title: "Contract violated at a call site",
      cause: "A contract clause is false on the values the site supplies.",
      fix: "Change the value, or relax the clause it breaks.",
    }),
    W1029: Object.freeze({
      code: "W1029",
      severity: "warning" as const,
      title: "Contract is trivially true",
      cause: "A requires or ensures clause is always true.",
      fix: "Remove the clause or make it meaningful.",
    }),
    W1046: Object.freeze({
      code: "W1046",
      severity: "warning" as const,
      title: "Unprovable contract obligation",
      cause: "A contract clause names a value the checker cannot evaluate statically.",
      fix: "Supply a literal value, or leave the runtime check in place.",
    }),
  });

/** The codes this pass can report, in code order. */
export const CONTRACT_CODES: readonly ContractDiagnosticCode[] = Object.freeze([
  "E5021",
  "W1029",
  "W1046",
] as const);

/** The codes the plan pins: the record of each is the plan's, verbatim. */
export const PLAN_SOURCED_CODES: readonly ContractDiagnosticCode[] = Object.freeze(["W1029"] as const);

/** The codes that are provisional: the plan names the failure but assigns no code yet. */
export const PROVISIONAL_CODES: readonly ContractDiagnosticCode[] = Object.freeze([
  "E5021",
  "W1046",
] as const);

/** A diagnostic of the contract checker: the record, the span, and the specific cause as text. */
export interface ContractDiagnostic extends Diagnostic {
  readonly code: ContractDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  is carried beside them. */
export function contractDiagnostic(
  code: ContractDiagnosticCode,
  span: Span,
  detail: string,
): ContractDiagnostic {
  const record = DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as ContractDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the checker reports its diagnostics in: by span start, then span end, then code, then
 *  detail, so the list is the same on every run (PASS-015: "the pass is a pure function of its
 *  input"). */
export function compareContractDiagnostics(a: ContractDiagnostic, b: ContractDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}

/** The counts over the obligations of one check. `trivial + needsProof + violated` is `total`. */
export interface ContractSummary {
  readonly total: number;
  readonly trivial: number;
  readonly needsProof: number;
  readonly violated: number;
}

/** The result of the contract check of one program. */
export interface ContractCheckResult {
  /** The obligations, in `compareObligations` order: by site, then by clause. */
  readonly obligations: readonly ProofObligation[];
  /** The diagnostics, in `compareContractDiagnostics` order. */
  readonly diagnostics: readonly ContractDiagnostic[];
  /** The counts over the obligations. */
  readonly summary: ContractSummary;
}

const ZERO_SPAN: Span = Object.freeze({ start: 0, end: 0 });

/** The span a diagnostic about a site or a clause is reported at: the clause's span when the
 *  caller gave one, then the site's, then the empty span at the start of the file. */
function spanOf(site: ObligationSite, clause: ContractClause): Span {
  return clause.span ?? site.span ?? ZERO_SPAN;
}

/** The contracts by function name. A second definition of the same name is ignored, so the first
 *  one in the program wins and the result does not depend on iteration order. */
function contractTable(program: ContractProgram): ReadonlyMap<string, ContractFunction> {
  const table = new Map<string, ContractFunction>();
  for (const fn of program.functions) {
    if (!table.has(fn.name)) table.set(fn.name, fn);
  }
  return table;
}

/** The site a `requires` obligation is checked at: the call. */
function siteForCall(site: ContractCallSite): ObligationSite {
  return obligationSite("call", site.inFunction, site.line, site.column, site.span);
}

/** The site an `ensures` obligation is checked at: the return. */
function siteForReturn(site: ContractReturnSite): ObligationSite {
  return obligationSite("return", site.function, site.line, site.column, site.span);
}

/** Check one program: turn its contracts into proof obligations, discharge what it can, and report
 *  the rest. A pure function of `program`. */
export function checkContracts(program: ContractProgram): ContractCheckResult {
  const contracts = contractTable(program);
  const obligations: ProofObligation[] = [];
  const diagnostics: ContractDiagnostic[] = [];

  // W1029: a clause that is true whatever the parameters are. Reported once per clause, not once
  // per site, because it is a property of the clause and not of any call. Only the functions the
  // contract table keeps are scanned, so a shadowed second definition is not reported twice.
  for (const fn of contracts.values()) {
    for (const clause of [...fn.requires, ...fn.ensures]) {
      if (!isAlwaysTrue(clause.expr)) continue;
      diagnostics.push(
        contractDiagnostic(
          "W1029",
          clause.span ?? ZERO_SPAN,
          `The ${clause.kind} \`${clause.text}\` in \`${fn.name}\` is always true.`,
        ),
      );
    }
  }

  // Preconditions: a call to a function with a contract must establish its `requires` clauses.
  for (const call of program.calls) {
    const callee = contracts.get(call.callee);
    if (callee === undefined) continue;
    const site = siteForCall(call);
    const env = callEnvironment(callee, call.args);
    for (const [index, clause] of callee.requires.entries()) {
      const obligation = proofObligation("precondition", callee, index, clause, site, env);
      obligations.push(obligation);
      report(obligation, diagnostics);
    }
  }

  // Postconditions: a return inside a function must establish its `ensures` clauses.
  for (const ret of program.returns) {
    const fn = contracts.get(ret.function);
    if (fn === undefined) continue;
    const site = siteForReturn(ret);
    const params = ret.params === undefined ? {} : callEnvironment(fn, ret.params);
    const env = returnEnvironment(ret.value, params);
    for (const [index, clause] of fn.ensures.entries()) {
      const obligation = proofObligation("postcondition", fn, index, clause, site, env);
      obligations.push(obligation);
      report(obligation, diagnostics);
    }
  }

  const sortedObligations = [...obligations].sort(compareObligations);
  const sortedDiagnostics = [...diagnostics].sort(compareContractDiagnostics);
  let trivial = 0;
  let needsProof = 0;
  let violated = 0;
  for (const obligation of obligations) {
    if (obligation.discharge.status === "trivial") trivial += 1;
    else if (obligation.discharge.status === "violated") violated += 1;
    else needsProof += 1;
  }
  return {
    obligations: sortedObligations,
    diagnostics: sortedDiagnostics,
    summary: { total: obligations.length, trivial, needsProof, violated },
  };
}

/** Report one obligation: a violation is E5021, an undischarged obligation is W1046, and a
 *  discharged one is reported by nothing. */
function report(obligation: ProofObligation, diagnostics: ContractDiagnostic[]): void {
  const { discharge, clause, site } = obligation;
  if (discharge.status === "trivial") return;
  if (discharge.status === "violated") {
    diagnostics.push(contractDiagnostic("E5021", spanOf(site, clause), discharge.detail));
    return;
  }
  diagnostics.push(contractDiagnostic("W1046", spanOf(site, clause), discharge.detail));
}

/** The obligations of a program that are not discharged: the `violated` and `needs-proof` ones, in
 *  `compareObligations` order. */
export function undischargedObligations(result: ContractCheckResult): readonly ProofObligation[] {
  return result.obligations.filter((obligation) => obligation.discharge.status !== "trivial");
}

/** The obligations of a program that are violated, in `compareObligations` order. */
export function violatedObligations(result: ContractCheckResult): readonly ProofObligation[] {
  return result.obligations.filter((obligation) => obligation.discharge.status === "violated");
}

/** True when every obligation of the program was discharged: no violation and nothing left to
 *  prove. The condition a caller checks to accept a program. */
export function allObligationsDischarged(result: ContractCheckResult): boolean {
  return result.summary.needsProof === 0 && result.summary.violated === 0;
}
