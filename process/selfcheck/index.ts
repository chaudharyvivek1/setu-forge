/** Setu Forge — the self-check: the five questions an agent answers before claiming done (WP-148).
 *
 * Plan: `docs/setu-plan/11-long-tasks/self-check.md` — "Five questions, answered from the ledger and
 * the gate results, not from memory: does the tree compile, are the ledger lines verified, do the
 * affected tests pass, is the exported signature list unchanged (or is the change intended), and is
 * every assumption either re-checked or recorded?" "A task that cannot answer all five is not done."
 *
 * `check.ts` is the five questions over a small state (the ledger, the gate results, the last
 * checkpoint, the changed files, the assumption log), the text form and the JSON reader; `cli.ts`
 * is the same check over a JSON state file.
 */

export {
  PLAN_PAGE_PATH,
  PLAN_QUESTIONS,
  PLAN_QUESTIONS_MARKER,
  SELF_CHECK_QUESTION_IDS,
  SelfCheckStateError,
  formatSelfCheck,
  parsePlanQuestions,
  printSelfCheck,
  runSelfCheck,
  stateFromJson,
  type SelfCheckAnswer,
  type SelfCheckCheckpoint,
  type SelfCheckCheckpointFile,
  type SelfCheckGateEntry,
  type SelfCheckPlanPage,
  type SelfCheckPrintIo,
  type SelfCheckQuestion,
  type SelfCheckQuestionAnswer,
  type SelfCheckQuestionId,
  type SelfCheckResult,
  type SelfCheckState,
} from "./check.js";
export { SELF_CHECK_USAGE, main, type SelfCheckCliIo } from "./cli.js";
