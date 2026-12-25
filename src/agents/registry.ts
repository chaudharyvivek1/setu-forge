/** Setu compiler — the agent tool registry, model registry and budget caps (WP-072).
 *
 * The agent-block checker (`src/agents/check.ts`) asks three questions of a declaration: is each
 * declared tool a known tool, is each budget field a known cap, and (when an agent names a model)
 * is the model a known model. This module holds the three small tables those questions are asked
 * against. Nothing here reads a file, a network or a clock: the tables are frozen constants, so
 * the check that uses them is a pure function of its input.
 *
 * Tool names
 *   The tool list is the set of tool names the plan itself uses. Every sub-agent page under
 *   `docs/setu-plan/05-agents/` carries a `| Tools | ... |` row; the union of those rows is the
 *   40 names below. Two more names come from the language reference's own examples: `read_file`
 *   (LANG-112, the agent-block example `tools: [read_file, run_tests]`) and `run_tests` (LANG-112
 *   and LANG-114). The plan publishes no machine-readable registry, so this table is a local
 *   transcription of the plan's names, not a plan artefact: when the plan gains a tool-binding
 *   registry, this table is what it replaces.
 *
 * Model names
 *   E9011 ("Model name is not in the model registry") names a registry the plan does not publish.
 *   The only model id the plan spells anywhere is `small`, in the `llm[T]` example
 *   (`docs/setu-plan/01-language/reference/llm-call.md`: `llm[Plan](model: "small", prompt: p)`),
 *   so `small` is the one seeded entry. A second id is a one-line addition here.
 *
 * Budget caps
 *   LANG-117 ("Budget guards") spells the record as `{ tokens: 20_000, calls: 40, seconds: 120 }`,
 *   so the three caps are `tokens`, `calls` and `seconds`. A budget field outside that set is
 *   reported as W1051 (a warning): the plan names three caps, and a typo in a cap name should not
 *   be silent, but the language does not forbid an implementation-defined cap outright.
 *
 * Plan: GRAM-009 (agent grammar), LANG-112 (agent blocks), LANG-114 (tool bindings),
 * LANG-117 (budget guards), LANG-120 (llm calls), E9003, E9004, E9011, WP-072.
 */

/** Every tool name the plan uses: the 40 names on the sub-agent pages of
 *  `docs/setu-plan/05-agents/` plus `read_file` and `run_tests` from the language reference's
 *  examples (LANG-112, LANG-114). Sorted, so the table reads the same on every run. */
export const TOOL_REGISTRY: readonly string[] = Object.freeze([
  "bisect",
  "call_agent",
  "diff_ir",
  "file_issue",
  "link_check",
  "read_adr",
  "read_code",
  "read_corpus",
  "read_diagnostic",
  "read_doc",
  "read_file",
  "read_index",
  "read_ir",
  "read_paper",
  "read_process",
  "read_sir",
  "read_source",
  "read_spec",
  "read_task",
  "read_trace",
  "run_bench",
  "run_build",
  "run_check",
  "run_ci",
  "run_conformance",
  "run_corpus",
  "run_emitter",
  "run_fuzz",
  "run_golden",
  "run_parser",
  "run_pass",
  "run_snapshot",
  "run_target_toolchain",
  "run_tests",
  "run_typecheck",
  "run_verifier",
  "search_web",
  "write_doc",
  "write_note",
  "write_proposal",
  "write_report",
  "write_test",
]);

/** The tool names as a set, for the membership test the checker runs per declared tool. */
export const TOOL_NAMES: ReadonlySet<string> = new Set<string>(TOOL_REGISTRY);

/** True when `name` is a tool the registry knows. */
export function isRegisteredTool(name: string): boolean {
  return TOOL_NAMES.has(name);
}

/** The model ids the registry knows. The plan publishes no model registry; `small` is the one id
 *  it spells (LANG-120's `llm[Plan](model: "small", prompt: p)`). */
export const MODEL_REGISTRY: readonly string[] = Object.freeze(["small"]);

/** The model ids as a set. */
export const MODEL_NAMES: ReadonlySet<string> = new Set<string>(MODEL_REGISTRY);

/** True when `name` is a model id the registry knows. */
export function isRegisteredModel(name: string): boolean {
  return MODEL_NAMES.has(name);
}

/** The budget caps LANG-117 names: `tokens`, `calls` and `seconds`. */
export const BUDGET_FIELDS: readonly string[] = Object.freeze(["tokens", "calls", "seconds"]);

/** The budget caps as a set. */
export const BUDGET_FIELD_NAMES: ReadonlySet<string> = new Set<string>(BUDGET_FIELDS);

/** True when `name` is one of the three caps LANG-117 names. */
export function isBudgetField(name: string): boolean {
  return BUDGET_FIELD_NAMES.has(name);
}

/** The agent item names the checker reads: `tools`, `budget` and the optional `model`.
 *
 *  GRAM-009 spells only `tools` and `budget` (`agentItem = 'tools' ':' list | 'budget' ':'
 *  record | fnDecl | taskDecl`), so `model` cannot be written in source today — the parser
 *  reports E2001 for it. The checker still accepts a `model` item on an AST built by hand (or by
 *  a later grammar), and validates it against `MODEL_REGISTRY` with E9011. An item whose name is
 *  outside this list is reported as E2040. */
export const AGENT_ITEM_NAMES: readonly string[] = Object.freeze(["tools", "budget", "model"]);

/** The agent item names as a set. */
export const AGENT_ITEM_NAME_SET: ReadonlySet<string> = new Set<string>(AGENT_ITEM_NAMES);

/** True when `name` is an agent item the checker reads (`tools`, `budget` or `model`). */
export function isAgentItemName(name: string): boolean {
  return AGENT_ITEM_NAME_SET.has(name);
}
