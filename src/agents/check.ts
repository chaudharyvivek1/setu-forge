/** Setu compiler — the agent-block checker (WP-072, PASS: agent check).
 *
 * The plan's agent check phase (docs/setu-plan/02-compiler/diagnostics, family "Agent primitive
 * errors (E90xx)") is the contract between an `agent` block and the runtime. This module is the
 * part of that phase that reads the AST: it takes the `agentDecl` nodes of one `SourceFile` and
 * reports what does not hold.
 *
 * What the checker reads
 *   An agent block is `tools`, `budget`, optionally `model`, plus `fn` and `task` members
 *   (GRAM-009, LANG-112). The checker reads, per agent:
 *
 *     1. the tools list — each declared tool must be in the tool registry (`src/agents/
 *        registry.ts`, the plan's own tool names), else E9003;
 *     2. the budget record — it must be a record of `name: value` pairs whose values are positive
 *        integer constants (LANG-117), else E9004; a cap name outside `tokens`, `calls` and
 *        `seconds` is W1051, and a cap named twice is E9031;
 *     3. the model item, when present — one registered model id, else E9011;
 *     4. the agent items themselves — `tools`, `budget` and `model` at most once each (E9026); an
 *        item whose name is outside those three, or a member that is not an item, a function or a
 *        task, is E2040 ("Item not allowed in an agent body");
 *     5. the tasks — each has a name (E9028) and a body (E9029), and a task it references must be
 *        declared in the same agent (E9027);
 *     6. the agent as a whole — it declares tools or a budget (E9001).
 *
 * Where the source text ends
 *   The CST→AST lowering keeps an agent item's `[...]` list and `{...}` record whole
 *   (`ListLiteral.raw`, `RecordLiteral.raw`), with trivia dropped, because GRAM-011's element
 *   grammar is out of that pass's scope. So this pass parses the raw text itself — a small
 *   scanner for comma-separated elements (`splitElements`) plus a name-list parser
 *   (`parseToolsItem`) and a `name: value` record parser (`parseBudgetItem`). Because trivia is
 *   gone from `raw`, a byte offset inside `raw` does not map back onto the source, so an
 *   element-level diagnostic carries the span of the whole item or value it came from, not the
 *   span of the one element. That is the coarsest span the AST still holds.
 *
 * Diagnostic codes
 *   E2040, E9001, E9003, E9004 and E9011 are the plan's records, quoted verbatim from
 *   `docs/setu-plan/02-compiler/diagnostics/<CODE>.md` (`PLAN_CODES`); the acceptance test
 *   compares the two. The plan has no code for a repeated agent item, an unresolvable task
 *   reference, a nameless or bodyless task, a malformed item value, a repeated budget cap or an
 *   unknown cap name, so this package reports those under provisional local codes
 *   (`PROVISIONAL_CODES`: E9026, E9027, E9028, E9029, E9030, E9031 and W1051), written to
 *   docs/diagnostics/style-guide.md (PROC-017) and listed here so a reviewer can see which
 *   records are not yet pinned to a plan page. The table is not registered in
 *   `tools/check-diagnostic-style.mjs` (`TABLE_SOURCES`) because that file is not this work
 *   package's to edit; the acceptance test applies the style rules to it directly.
 *
 * What the checker cannot see (gaps, stated rather than papered over)
 *   - A `model` item cannot be written in source: GRAM-009 has no `model` production and the
 *     parser reports E2001 for anything but `tools` and `budget`. The check is live for an AST
 *     built by hand and becomes reachable from source when the grammar gains the item.
 *   - A task reference is a call callee or a `->` pipeline operand that names a declared task. A
 *     name that is not a declared task anywhere in the file cannot be told apart from a call to
 *     a function, so it is left to name resolution (E30xx) and not reported here.
 *   - The pipeline form `plan -> implement -> verify` (LANG-113) does not parse in statement
 *     position today (E2001 at `->`), so from source a task reference is always a call.
 *   - A repeated tool name inside one tools list, a repeated task name inside one agent, a task
 *     nested in a task (E9018) and two agents with the same id (E9022) are not reported here.
 *
 * Purity and determinism
 *   `checkAgents` reads its two arguments and writes neither; it holds no state between calls.
 *   Diagnostics are sorted by span start, then code, then cause, so the same AST and source give
 *   the same report, byte for byte, on every run.
 *
 * Plan: GRAM-009, GRAM-011, LANG-112 (agent blocks), LANG-113 (task blocks), LANG-114 (tool
 * bindings), LANG-117 (budget guards), LANG-120 (llm calls), E2040, E9001, E9003, E9004, E9011,
 * PROC-017 (diagnostic message style), WP-072.
 */

import { positionAt } from "../diagnostics/record.js";
import type { AgentDecl, AgentItem, AstNode, SourceFile, TaskDecl } from "../frontend/ast.js";
import { astChildren } from "../frontend/ast.js";
import type { Diagnostic, Severity, Span } from "../frontend/token.js";
import {
  isAgentItemName,
  isBudgetField,
  isRegisteredModel,
  isRegisteredTool,
} from "./registry.js";

export {
  AGENT_ITEM_NAMES,
  BUDGET_FIELDS,
  MODEL_REGISTRY,
  TOOL_REGISTRY,
  isRegisteredModel,
  isRegisteredTool,
} from "./registry.js";

// ---- the diagnostic records --------------------------------------------------------------------

/** Every code the agent-block checker can report. */
export type AgentDiagnosticCode =
  | "E2040"
  | "E9001"
  | "E9003"
  | "E9004"
  | "E9011"
  | "E9026"
  | "E9027"
  | "E9028"
  | "E9029"
  | "E9030"
  | "E9031"
  | "W1051";

/** The fixed fields of one diagnostic record, the shape the rest of the compiler uses
 *  (`DiagnosticSpec` in `src/diagnostics/record.ts`). */
export interface AgentDiagnosticRecord {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass. The five `PLAN_CODES` entries are the plan's Compiler
 *  record verbatim; the rest are this package's provisional wording (see the module comment). */
export const AGENT_DIAGNOSTIC_RECORDS: Readonly<
  Record<AgentDiagnosticCode, AgentDiagnosticRecord>
> = Object.freeze({
  E2040: Object.freeze({
    code: "E2040",
    severity: "error",
    title: "Item not allowed in an agent body",
    cause: "An agent block contains a struct or an import.",
    fix: "Move the item to module level; an agent body holds tools, budget, fn and task only.",
  }),
  E9001: Object.freeze({
    code: "E9001",
    severity: "error",
    title: "Agent declares no tools and no budget",
    cause: "An agent block has neither tools nor a budget.",
    fix: "Declare at least a budget, and the tools the agent may use.",
  }),
  E9003: Object.freeze({
    code: "E9003",
    severity: "error",
    title: "Tool is not in the allow-list",
    cause: "The agent uses a tool its policy does not allow.",
    fix: "Add the tool to the policy or remove the call.",
  }),
  E9004: Object.freeze({
    code: "E9004",
    severity: "error",
    title: "Budget value must be a positive constant",
    cause: "A budget field is zero, negative or not constant.",
    fix: "Write a positive constant.",
  }),
  E9011: Object.freeze({
    code: "E9011",
    severity: "error",
    title: "Model name is not in the model registry",
    cause: "The model id is unknown to the runtime.",
    fix: "Use a registered model id, or add it to the registry.",
  }),
  E9026: Object.freeze({
    code: "E9026",
    severity: "error",
    title: "Duplicate agent item",
    cause: "The agent block declares two items with the same name.",
    fix: "Keep one item of each kind and remove the other.",
  }),
  E9027: Object.freeze({
    code: "E9027",
    severity: "error",
    title: "Task reference is not a declared task",
    cause: "A task step names a task that the agent block does not declare.",
    fix: "Declare the task in this agent or call a declared function.",
  }),
  E9028: Object.freeze({
    code: "E9028",
    severity: "error",
    title: "Task has no name",
    cause: "A task declaration has an empty name.",
    fix: "Name the task with an identifier.",
  }),
  E9029: Object.freeze({
    code: "E9029",
    severity: "error",
    title: "Task has no body",
    cause: "A task declaration has a block with no statements and no value.",
    fix: "Write the task pipeline inside the block.",
  }),
  E9030: Object.freeze({
    code: "E9030",
    severity: "error",
    title: "Agent item value is malformed",
    cause: "An agent item holds a value that is not a list of names or a record of caps.",
    fix: "Write the tools item as a list of names and the budget item as a record of caps.",
  }),
  E9031: Object.freeze({
    code: "E9031",
    severity: "error",
    title: "Budget record repeats a field name",
    cause: "A budget record names the same cap more than once.",
    fix: "Keep one entry for each cap.",
  }),
  W1051: Object.freeze({
    code: "W1051",
    severity: "warning",
    title: "Budget field is not a known cap",
    cause: "A budget record names a field other than tokens, calls or seconds.",
    fix: "Use tokens, calls or seconds as the budget field name.",
  }),
});

/** The codes whose records are the plan's, verbatim (E2040, E9001, E9003, E9004, E9011). */
export const PLAN_CODES: readonly AgentDiagnosticCode[] = Object.freeze([
  "E2040",
  "E9001",
  "E9003",
  "E9004",
  "E9011",
]);

/** The codes the plan carries no page for: this package's provisional wording. */
export const PROVISIONAL_CODES: readonly AgentDiagnosticCode[] = Object.freeze([
  "E9026",
  "E9027",
  "E9028",
  "E9029",
  "E9030",
  "E9031",
  "W1051",
]);

/** Build one diagnostic from a code, a span and the specific observation, which is appended to
 *  the record's cause the way the parser appends `Found '...'`. */
function diagnostic(code: AgentDiagnosticCode, span: Span, detail?: string): Diagnostic {
  const record = AGENT_DIAGNOSTIC_RECORDS[code];
  const cause = detail === undefined ? record.cause : `${record.cause} ${detail}`;
  return {
    code: record.code,
    severity: record.severity,
    title: record.title,
    cause,
    fix: record.fix,
    span,
  };
}

// ---- the raw item scanner ----------------------------------------------------------------------

/** Split the inside of a `[...]` list or a `{...}` record into its top-level elements.
 *
 *  `raw` is the item's source text with trivia dropped (`ListLiteral.raw`, `RecordLiteral.raw`).
 *  The split is on commas at nesting depth 0; a quoted string is scanned as one run so a comma
 *  inside it does not split, and `(`, `[` and `{` nest. A trailing comma is allowed and does not
 *  produce an empty element; an empty element anywhere else, an unterminated string and a raw
 *  that does not open and close with the expected delimiters all make the result `null`.
 *
 *  Returns the trimmed elements, or `null` when the text is not a well-formed delimited list. */
export function splitElements(raw: string, open: string, close: string): readonly string[] | null {
  const text = raw.trim();
  if (text.length < 2 || !text.startsWith(open) || !text.endsWith(close)) return null;
  const body = text.slice(open.length, text.length - close.length);
  const elements: string[] = [];
  let depth = 0;
  let current = "";
  let quote: string | null = null;
  let escaped = false;
  for (const ch of body) {
    if (quote !== null) {
      current += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (depth < 0) return null;
    if (ch === "," && depth === 0) {
      elements.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (quote !== null || depth !== 0) return null;
  elements.push(current.trim());
  // An empty list or record has one empty element and nothing else: it holds no elements.
  if (elements.length === 1 && elements[0] === "") return [];
  // A trailing comma leaves one empty element at the end; it is allowed, not an error.
  const last = elements[elements.length - 1];
  if (elements.length > 1 && last === "") elements.pop();
  for (const element of elements) {
    if (element === "") return null;
  }
  return elements;
}

/** True when `text` is a bare identifier: a letter or `_`, then letters, digits and `_`. */
function isName(text: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text);
}

/** One element of a name list, as a name, or `null` when it is not a name.
 *
 *  A name is written either bare (`read_file`, the form LANG-112's example uses) or as a quoted
 *  string (`"read"`, the form the parser fixture uses). A quoted string is unquoted and the two
 *  escapes a name can carry, `\"` and `\\`, are resolved; the result must still be a bare name,
 *  so `"read file"` is not a name. */
export function nameOfElement(element: string): string | null {
  if (element.length >= 2 && (element.startsWith('"') || element.startsWith("'"))) {
    const quote = element.slice(0, 1);
    if (!element.endsWith(quote)) return null;
    const inner = element.slice(1, -1);
    const unquoted = inner.replace(/\\(["'\\])/g, "$1");
    if (unescapedQuote(inner, quote)) return null;
    return isName(unquoted) ? unquoted : null;
  }
  return isName(element) ? element : null;
}

/** True when a quoted string's body holds an unescaped occurrence of its own quote. */
function unescapedQuote(inner: string, quote: string): boolean {
  let escaped = false;
  for (const ch of inner) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") escaped = true;
    else if (ch === quote) return true;
  }
  return escaped;
}

/** The result of reading one `tools` (or `model`) item's list. */
export interface NameListParse {
  /** The names that read cleanly, in source order, duplicates kept. */
  readonly names: readonly string[];
  /** True when every element is a name and the list read cleanly. */
  readonly ok: boolean;
  /** How many top-level elements the list held, well formed or not. */
  readonly elements: number;
}

/** Read a `tools` item's raw list text: `[read_file, run_tests]` or `["read","grep"]`. */
export function parseNameList(raw: string): NameListParse {
  const elements = splitElements(raw, "[", "]");
  if (elements === null) return { names: [], ok: false, elements: 0 };
  const names: string[] = [];
  let ok = true;
  for (const element of elements) {
    const name = nameOfElement(element);
    if (name === null) {
      ok = false;
      continue;
    }
    names.push(name);
  }
  return { names, ok, elements: elements.length };
}

/** One `name: value` entry of a budget record. */
export interface BudgetField {
  /** The cap name. */
  readonly name: string;
  /** The value text, trimmed, exactly as the source wrote it. */
  readonly value: string;
}

/** The result of reading one `budget` item's record. */
export interface BudgetParse {
  /** The entries that read cleanly, in source order; a repeated cap is kept once. */
  readonly fields: readonly BudgetField[];
  /** True when every element is a `name: value` pair, no cap is repeated, and the record is not
   *  empty. */
  readonly ok: boolean;
  /** How many top-level elements the record held, well formed or not. */
  readonly elements: number;
  /** The cap names that appeared more than once, in source order, each listed once. */
  readonly repeats: readonly string[];
}

/** Read a `budget` item's raw record text: `{tokens: 20_000, calls: 40, seconds: 120}`. */
export function parseBudgetRecord(raw: string): BudgetParse {
  const elements = splitElements(raw, "{", "}");
  if (elements === null) return { fields: [], ok: false, elements: 0, repeats: [] };
  const fields: BudgetField[] = [];
  const seen = new Set<string>();
  const repeats: string[] = [];
  let ok = elements.length > 0;
  for (const element of elements) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+)$/s.exec(element);
    if (match === null) {
      ok = false;
      continue;
    }
    const name = match[1] ?? "";
    const value = (match[2] ?? "").trim();
    if (name === "" || value === "") {
      ok = false;
      continue;
    }
    if (seen.has(name)) {
      if (!repeats.includes(name)) repeats.push(name);
      ok = false;
      continue;
    }
    seen.add(name);
    fields.push({ name, value });
  }
  if (repeats.length > 0) ok = false;
  return { fields, ok, elements: elements.length, repeats };
}

/** The value of a positive integer constant written in decimal, or `null` when `text` is not one.
 *
 *  `_` digit separators are allowed (`20_000`); a leading `+` is allowed. Zero, a negative
 *  number, a float (`1.5`), a hex or binary literal, an identifier and an expression are all
 *  `null`: LANG-117 asks for a positive constant, and this is the one form the checker accepts.
 */
export function positiveConstant(text: string): number | null {
  const digits = text.trim().replace(/_/g, "");
  if (!/^\+?[0-9]+$/.test(digits)) return null;
  const value = Number(digits.replace(/^\+/, ""));
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

// ---- task references ---------------------------------------------------------------------------

/** The tasks declared outside the agent being checked: a task name to the agent that declares
 *  it. `checkAgents` builds this for each agent from the other agents of the file. */
export type SiblingTasks = ReadonlyMap<string, string>;

/** The names a task body references: the callee of every call and the operand of every `->`
 *  pipeline, when that name is a bare identifier. */
function referencedNames(body: AstNode): readonly { readonly name: string; readonly span: Span }[] {
  const out: { readonly name: string; readonly span: Span }[] = [];
  const walk = (node: AstNode): void => {
    if (node.kind === "call" && node.callee.kind === "ident") {
      out.push({ name: node.callee.name, span: node.callee.span });
    }
    if (node.kind === "pipe") {
      for (const side of [node.left, node.right]) {
        if (side.kind === "ident") out.push({ name: side.name, span: side.span });
      }
    }
    for (const child of astChildren(node)) walk(child);
  };
  walk(body);
  return out;
}

// ---- the check ---------------------------------------------------------------------------------

/** Check one agent block. `siblings` names the tasks other agents declare, so a reference to a
 *  task this agent does not declare can be reported (E9027); with no map, no reference is
 *  reported. Pure: the declaration is not modified. */
export function checkAgent(decl: AgentDecl, siblings: SiblingTasks = new Map()): readonly Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Map<string, AgentItem>();
  const tasks: TaskDecl[] = [];

  for (const member of decl.items) {
    switch (member.kind) {
      case "fnDecl":
        break;
      case "taskDecl":
        tasks.push(member);
        break;
      case "agentItem": {
        if (!isAgentItemName(member.name)) {
          out.push(diagnostic("E2040", member.span, `Found an item named '${member.name}'.`));
          break;
        }
        if (seen.has(member.name)) {
          out.push(diagnostic("E9026", member.span, `Found a second '${member.name}' item.`));
          break;
        }
        seen.set(member.name, member);
        break;
      }
      default: {
        // `AgentMember` is a closed union, so this branch is reachable only from an AST built by
        // hand or by a later grammar that adds a member kind.
        const raw = member as unknown as AstNode;
        out.push(
          diagnostic("E2040", raw.span, "Found a member that is not an item, a function or a task."),
        );
        break;
      }
    }
  }

  const tools = seen.get("tools");
  const budget = seen.get("budget");
  const model = seen.get("model");

  const toolsList = tools !== undefined && tools.value.kind === "listLiteral"
    ? parseNameList(tools.value.raw)
    : null;

  // E9001 — the agent declares tools or a budget. A `tools` item with an empty list declares no
  // tool, so it does not answer E9001 on its own.
  const declaresTools = toolsList !== null && toolsList.names.length > 0;
  if (!declaresTools && budget === undefined) {
    out.push(diagnostic("E9001", decl.span));
  }

  // The tools list: each declared tool is in the registry.
  if (tools !== undefined) {
    if (toolsList === null) {
      out.push(diagnostic("E9030", tools.span, "Found a record in the 'tools' item."));
    } else {
      if (!toolsList.ok) {
        out.push(diagnostic("E9030", tools.span, "Found an element that is not a tool name in the 'tools' item."));
      }
      for (const name of toolsList.names) {
        if (!isRegisteredTool(name)) {
          out.push(diagnostic("E9003", tools.value.span, `Found '${name}' in the tools list.`));
        }
      }
    }
  }

  // The budget record: known caps, each a positive constant, each named once.
  if (budget !== undefined) {
    if (budget.value.kind !== "recordLiteral") {
      out.push(diagnostic("E9030", budget.span, "Found a list in the 'budget' item."));
    } else {
      const parsed = parseBudgetRecord(budget.value.raw);
      if (parsed.elements === 0) {
        out.push(diagnostic("E9030", budget.span, "Found an empty budget record."));
      } else if (!parsed.ok && parsed.repeats.length === 0) {
        out.push(diagnostic("E9030", budget.span, "Found an entry that is not a 'name: value' pair in the budget record."));
      }
      for (const repeat of parsed.repeats) {
        out.push(diagnostic("E9031", budget.value.span, `Found '${repeat}' more than once.`));
      }
      for (const field of parsed.fields) {
        if (!isBudgetField(field.name)) {
          out.push(diagnostic("W1051", budget.value.span, `Found '${field.name}'.`));
        }
        if (positiveConstant(field.value) === null) {
          out.push(diagnostic("E9004", budget.value.span, `Found '${field.name}: ${field.value}'.`));
        }
      }
    }
  }

  // The optional model item: one registered model id.
  if (model !== undefined) {
    if (model.value.kind !== "listLiteral") {
      out.push(diagnostic("E9030", model.span, "Found a record in the 'model' item."));
    } else {
      const parsed = parseNameList(model.value.raw);
      if (!parsed.ok) {
        out.push(diagnostic("E9030", model.span, "Found an element that is not a model name in the 'model' item."));
      } else if (parsed.names.length !== 1) {
        out.push(diagnostic("E9030", model.span, `Found ${parsed.names.length} names in the 'model' item.`));
      } else {
        const name = parsed.names[0] ?? "";
        if (!isRegisteredModel(name)) {
          out.push(diagnostic("E9011", model.value.span, `Found '${name}'.`));
        }
      }
    }
  }

  // The tasks: a name, a body, and references to tasks this agent declares.
  const declared = new Set<string>();
  for (const task of tasks) {
    if (task.name.trim() !== "") declared.add(task.name);
  }
  for (const task of tasks) {
    if (task.name.trim() === "") {
      out.push(diagnostic("E9028", task.span));
    }
    if (task.body.statements.length === 0 && task.body.value === null) {
      out.push(diagnostic("E9029", task.body.span, `Found 'task ${task.name}'.`));
    }
    for (const reference of referencedNames(task.body)) {
      if (declared.has(reference.name)) continue;
      const owner = siblings.get(reference.name);
      if (owner === undefined) continue;
      out.push(
        diagnostic("E9027", reference.span, `Found '${reference.name}', a task of agent '${owner}'.`),
      );
    }
  }

  return sortDiagnostics(out);
}

/** Compare two strings by code unit — deterministic across locales, unlike `localeCompare`. */
function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** The diagnostics in a fixed order: span start, then span end, then code. The sort is stable,
 *  so two diagnostics of one span and one code keep the order the checker emitted them in (the
 *  order the source wrote the budget caps, for example). */
function sortDiagnostics(diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return [...diagnostics].sort(
    (a, b) =>
      a.span.start - b.span.start ||
      a.span.end - b.span.end ||
      compareStrings(a.code, b.code),
  );
}

/** The result of the agent-block check for one file. */
export interface AgentCheckReport {
  /** How many agent blocks the file declares. */
  readonly agents: number;
  /** Every diagnostic, in span order. */
  readonly diagnostics: readonly Diagnostic[];
  /** How many of them are errors. */
  readonly errors: number;
  /** How many of them are warnings. */
  readonly warnings: number;
  /** The deterministic text rendering of the report (`renderAgentReport`). */
  readonly text: string;
}

/** The task tables of one file: for each agent, the tasks the *other* agents declare. */
function siblingTables(agents: readonly AgentDecl[]): readonly SiblingTasks[] {
  const owners = new Map<string, string[]>();
  for (const agent of agents) {
    for (const member of agent.items) {
      if (member.kind !== "taskDecl") continue;
      if (member.name.trim() === "") continue;
      const list = owners.get(member.name);
      if (list === undefined) owners.set(member.name, [agent.name]);
      else if (!list.includes(agent.name)) list.push(agent.name);
    }
  }
  return agents.map((agent) => {
    const siblings = new Map<string, string>();
    for (const [task, list] of owners) {
      const other = list.find((name) => name !== agent.name);
      if (other !== undefined) siblings.set(task, other);
    }
    return siblings;
  });
}

/** The agent-block check for one file: the AST plus the source text the AST came from (needed
 *  only to turn the spans into line numbers for the text rendering). Pure: neither argument is
 *  modified. */
export function checkAgents(ast: SourceFile, source: string): AgentCheckReport {
  const agents: AgentDecl[] = [];
  for (const item of ast.items) {
    if (item.kind === "agentDecl") agents.push(item);
  }
  const tables = siblingTables(agents);
  const diagnostics: Diagnostic[] = [];
  for (let i = 0; i < agents.length; i += 1) {
    const agent = agents[i];
    if (agent === undefined) continue;
    diagnostics.push(...checkAgent(agent, tables[i] ?? new Map()));
  }
  const sorted = sortDiagnostics(diagnostics);
  let errors = 0;
  let warnings = 0;
  for (const d of sorted) {
    if (d.severity === "warning") warnings += 1;
    else if (d.severity === "error") errors += 1;
  }
  return {
    agents: agents.length,
    diagnostics: sorted,
    errors,
    warnings,
    text: renderAgentReport(sorted, agents.length, source),
  };
}

// ---- the report --------------------------------------------------------------------------------

/** The width the severity column is padded to in the rendered report. */
const SEVERITY_WIDTH = 8;

/** Render a report as deterministic plain text, one line per diagnostic:
 *
 *      agents: 1 agent(s), 1 error(s), 0 warning(s)
 *        line 2  error    E9003  Tool is not in the allow-list
 *
 *  A report with no diagnostics is one line: `agents: 1 agent(s), 0 error(s), 0 warning(s)`. */
export function renderAgentReport(
  diagnostics: readonly Diagnostic[],
  agents: number,
  source: string,
): string {
  let errors = 0;
  let warnings = 0;
  for (const d of diagnostics) {
    if (d.severity === "warning") warnings += 1;
    else if (d.severity === "error") errors += 1;
  }
  const header = `agents: ${agents} agent(s), ${errors} error(s), ${warnings} warning(s)`;
  if (diagnostics.length === 0) return header;
  const lines = diagnostics.map((d) => {
    const line = positionAt(source, d.span.start).line;
    return `  line ${line}  ${d.severity.padEnd(SEVERITY_WIDTH)}${d.code}  ${d.title}`;
  });
  return [header, ...lines].join("\n");
}
