/** Setu compiler — the mutation-testing module (WP-101).
 *
 * One import surface for the type-checker mutation test: `generateMutants` turns a type-checker
 * source text into mutants, `runMutants` / `scoreMutants` / `scoreSources` run them against an
 * injected test-suite runner and score the result, and `formatMutationReport` prints the score
 * with the surviving mutants listed.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-101.md` — "Mutation testing on the type
 * checker".
 */

export {
  MUTATION_OPERATORS,
  formatMutant,
  formatMutationReport,
  generateMutants,
  generateMutantsFromSources,
  runMutants,
  scoreMutants,
  scoreSources,
  tokenize,
  type Mutant,
  type MutantResult,
  type MutantRun,
  type MutantRunner,
  type MutantStatus,
  type MutationOperator,
  type MutationOptions,
  type MutationScore,
  type MutationSource,
  type Token,
  type TokenKind,
} from "./mutate.js";
