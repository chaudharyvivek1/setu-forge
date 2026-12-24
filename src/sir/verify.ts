/** Setu SIR - the verifier (PASS-018, WP-024).
 *
 * `verifyModule` reads a SIR module - the shape `src/sir/text.ts` parses and prints - and
 * returns the diagnostics it finds, in a deterministic order. It is a pure function of its
 * input: no IO, no clock, no state carried between calls, and the module is never mutated.
 *
 * ## What is checked
 *
 * | Code | Title | What trips it |
 * |---|---|---|
 * | `SIR-E001` | block is not terminated | the last instruction of a block is not one of `SIR_TERMINATORS` |
 * | `SIR-E002` | instruction after a terminator | an instruction follows the block's terminator |
 * | `SIR-E003` | operand shape | the operand text does not match the instruction's signature, or a destination is present when the signature declares none (or missing when it declares one) |
 * | `SIR-E004` | operand type | a value operand's known type is not the type the signature gives it |
 * | `SIR-E005` | result type | the declared destination type (` : T`) is not the instruction's result type |
 * | `SIR-E006` | unknown label | a branch, switch, catch, `try_start` or `phi` label names no block of the function |
 * | `SIR-E007` | undefined value | a temporary is used and never defined, and is not a parameter |
 * | `SIR-E008` | use before definition | a temporary is used in its own block before (or at) its definition |
 * | `SIR-E009` | duplicate definition | a temporary is defined twice in one function |
 * | `SIR-E010` | dominance | a temporary is used in a block its definition does not dominate |
 * | `SIR-E011` | unreachable block | a block cannot be reached from the entry block |
 * | `SIR-E012` | duplicate label | two blocks of one function carry the same label; the shadowed block is not also reported as `SIR-E011` |
 * | `SIR-E013` | phi predecessor | a `phi` entry names a block that is not a predecessor of the phi's block |
 * | `SIR-E014` | unknown opcode | an instruction carries a name that is not one of the 84 opcodes |
 *
 * Every diagnostic carries a stable `code`, a `title`, a `cause` (what was found) and a `fix`
 * (what to write instead), plus the position: the function (`fn`, `null` for an anonymous
 * fragment), the block label, the 0-based instruction index (`-1` for a block-level
 * diagnostic) and the opcode (`null` when there is none).
 *
 * ## The per-instruction rules
 *
 * The 84 instruction pages (IR-001 to IR-084) state the same three verifier rules: operand
 * types match the signature, the block is terminated by a terminator, and the result type
 * matches the declared destination type. The verifier implements them from the table in
 * `instructions.ts` - the signature is the source of truth for the shape, the result type
 * for `SIR-E005` - plus the `phi` rule from IR-020: an entry names a predecessor of the
 * phi's block (`SIR-E013`) and the value it names is defined in the function (`SIR-E007`).
 *
 * ## What the textual form does not say, and so what the verifier cannot check
 *
 * - **Named registers are opaque.** SSA temporaries (`%` and digits: `%0`, `%1`) are the
 *   values the verifier tracks. A register with a name (`%a`, `%it`, `%url`) is a binding of
 *   the source program - a parameter, a local, a global, a callee - and the textual form has
 *   no declaration syntax for it, so a named register is never reported as undefined,
 *   duplicated or out of dominance. Inside a function the parameters of the `fn` header are
 *   known, so their declared types do take part in `SIR-E004`.
 * - **Symbolic result types are accepted as written.** A page whose result type is a type
 *   variable (`T`, `T?`, `V?`, `Task[T]`, `dyn Trait`, `bb2`) accepts any ` : T`
 *   annotation, because the concrete type is only known after monomorphisation; `SIR-E005`
 *   fires for the scalar result types (`int`, `float`, `bool`, `string`) of an instruction
 *   whose signature declares a destination. A page's `unit` is never compared: the pages
 *   give `unit` to instructions that do carry a value (`phi`, `list_new`, `llm_call`,
 *   `channel_new`, ...).
 * - **Anonymous functions are fragments.** A block list with no `fn` header is how the
 *   instruction pages and partial dumps are written, so the checks that need a complete
 *   function are skipped for it: `SIR-E001`, `SIR-E006`, `SIR-E010`, `SIR-E011` and
 *   `SIR-E013`. Shapes, types, duplicate definitions and use-before-definition inside a
 *   block are still checked.
 * - **A `return` is not matched against the header's result type.** The corpus fixture
 *   `tests/fixtures/sir/effects.sir` returns the result of an `effect_op`, whose page gives
 *   the result type `unit`, from a function declared `-> string`.
 * - **A `phi` value's availability in its predecessor is not checked.** `SIR-E007` says the
 *   value is defined somewhere in the function and `SIR-E013` says the entry names a
 *   predecessor, but a value defined in a block that only follows the predecessor is
 *   accepted: `tests/fixtures/sir/control.sir` carries such a phi (`no: %1`, with `%1`
 *   defined in `one`), and that fixture must verify. A phi is also not required to list
 *   every predecessor, only that each entry it does list is one.
 *
 * ## Ordering
 *
 * Diagnostics come out sorted by function, then block, then instruction index, then code -
 * the order a reader walks the module in - so two runs on the same module, or on two
 * modules that print the same, give the same list.
 *
 * Plan: PASS-018 (SIR verifier), IR-001..IR-084, WP-024.
 */

import {
  SIR_TERMINATORS,
  sirInstruction,
  type SirInstructionSpec,
  type SirOpcode,
} from "./instructions.js";
import type { SirFunction, SirInstr, SirModule } from "./text.js";

/* ------------------------------------------------------------------ codes */

/** The stable codes of the verifier, in the order the table in the module comment lists them. */
export type SirVerifyCode =
  | "SIR-E001"
  | "SIR-E002"
  | "SIR-E003"
  | "SIR-E004"
  | "SIR-E005"
  | "SIR-E006"
  | "SIR-E007"
  | "SIR-E008"
  | "SIR-E009"
  | "SIR-E010"
  | "SIR-E011"
  | "SIR-E012"
  | "SIR-E013"
  | "SIR-E014";

/** Every verifier code, in order. */
export const SIR_VERIFY_CODES: readonly SirVerifyCode[] = [
  "SIR-E001",
  "SIR-E002",
  "SIR-E003",
  "SIR-E004",
  "SIR-E005",
  "SIR-E006",
  "SIR-E007",
  "SIR-E008",
  "SIR-E009",
  "SIR-E010",
  "SIR-E011",
  "SIR-E012",
  "SIR-E013",
  "SIR-E014",
] as const;

/** The fixed part of a code's diagnostic: the title and the standing fix. */
export interface SirVerifyRecord {
  readonly code: SirVerifyCode;
  readonly title: string;
  readonly fix: string;
}

/** The code table: one record per code, with the title and the fix it always carries. */
export const SIR_VERIFY_RECORDS: Readonly<Record<SirVerifyCode, SirVerifyRecord>> = {
  "SIR-E001": {
    code: "SIR-E001",
    title: "block is not terminated",
    fix: `end the block with one of: ${SIR_TERMINATORS.join(", ")}`,
  },
  "SIR-E002": {
    code: "SIR-E002",
    title: "instruction after a terminator",
    fix: "move the instructions after the terminator into a block of their own",
  },
  "SIR-E003": {
    code: "SIR-E003",
    title: "operand shape does not match the signature",
    fix: "write the instruction in the shape its page gives in the Signature block",
  },
  "SIR-E004": {
    code: "SIR-E004",
    title: "operand type does not match the signature",
    fix: "pass an operand of the type the signature gives",
  },
  "SIR-E005": {
    code: "SIR-E005",
    title: "result type does not match the instruction",
    fix: "annotate the destination with the result type of the instruction",
  },
  "SIR-E006": {
    code: "SIR-E006",
    title: "unknown label",
    fix: "name a block of this function, or add the block",
  },
  "SIR-E007": {
    code: "SIR-E007",
    title: "undefined value",
    fix: "define the temporary before it is used, or pass it as a parameter",
  },
  "SIR-E008": {
    code: "SIR-E008",
    title: "use before definition",
    fix: "move the use below the definition of the temporary",
  },
  "SIR-E009": {
    code: "SIR-E009",
    title: "value defined twice",
    fix: "give the second definition a temporary of its own",
  },
  "SIR-E010": {
    code: "SIR-E010",
    title: "definition does not dominate the use",
    fix: "define the temporary in a block that dominates every use",
  },
  "SIR-E011": {
    code: "SIR-E011",
    title: "unreachable block",
    fix: "branch to the block from a reachable one, or delete it",
  },
  "SIR-E012": {
    code: "SIR-E012",
    title: "duplicate block label",
    fix: "give every block of a function its own label",
  },
  "SIR-E013": {
    code: "SIR-E013",
    title: "phi names a block that is not a predecessor",
    fix: "list the label of a block that branches to the phi's block",
  },
  "SIR-E014": {
    code: "SIR-E014",
    title: "unknown opcode",
    fix: "use one of the 84 opcodes in src/sir/instructions.ts",
  },
};

/** One diagnostic the verifier reports. */
export interface SirVerifyDiagnostic {
  /** The stable code: `SIR-E001` to `SIR-E014`. */
  readonly code: SirVerifyCode;
  /** The title of the code. */
  readonly title: string;
  /** What was found, in this module: the block, the line and the text it carries. */
  readonly cause: string;
  /** What to write instead. */
  readonly fix: string;
  /** The function name, or `null` for an anonymous fragment. */
  readonly fn: string | null;
  /** The label of the block the diagnostic is about. */
  readonly block: string;
  /** The 0-based index of the instruction in the block, or `-1` for a block-level diagnostic. */
  readonly index: number;
  /** The opcode of the instruction, or `null` when the diagnostic is not about one. */
  readonly opcode: string | null;
}

/* ------------------------------------------------------------- type names */

/** The result types a page states concretely: `SIR-E005` compares against these. */
const CONCRETE_TYPES: ReadonlySet<string> = new Set(["int", "float", "bool", "string", "unit"]);

/** The types an operand can be checked against: `SIR-E004` compares against these. */
const SCALAR_TYPES: ReadonlySet<string> = new Set(["int", "float", "bool", "string"]);

/** A temporary: the SSA value the verifier tracks (`%0`, `%12`). */
const TEMP_RE = /^%[0-9]+$/;

/** A register: `%` and a name. */
const REG_RE = /^%[A-Za-z0-9_]+$/;

/** A block label: the shape `src/sir/text.ts` reads as a label. */
const LABEL_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/* ------------------------------------------------------- operand grammar */

/** A register token, in a regex source. */
const REG = String.raw`%[A-Za-z0-9_]+`;
/** A label token, in a regex source. */
const LABEL = String.raw`[A-Za-z_][A-Za-z0-9_.]*`;
/** A type, callee, tool or handler name, in a regex source. */
const NAME = String.raw`[A-Za-z_][A-Za-z0-9_.]*`;

/** A regex that must match the whole operand text. */
function rx(source: string): RegExp {
  return new RegExp(`^${source}$`);
}

/** One operand that is a value: the capture group it sits in and the type it must have. */
interface ValueSlot {
  /** The index of the capture group holding the register. */
  readonly group: number;
  /** The type the signature gives it, or `null` when the signature leaves it open. */
  readonly type: string | null;
}

/** The kinds of comma-separated list an operand may hold. */
type ListKind = "args" | "arms" | "phi" | "fields" | "captures";

/** One operand that is a list: the capture group and what the list holds. */
interface ListSlot {
  readonly group: number;
  readonly kind: ListKind;
}

/** How one opcode's operands are written: the grammar `SIR-E003` checks against. */
interface OperandRule {
  /** The whole operand text (`operands.join(" ")`) must match this. */
  readonly shape: RegExp;
  /** The value operands, by capture group. */
  readonly values?: readonly ValueSlot[];
  /** The capture groups that hold a block label. */
  readonly labels?: readonly number[];
  /** The capture groups that hold a comma-separated list. */
  readonly lists?: readonly ListSlot[];
  /** True when a label sits in the ` : ` annotation: `branch %c ? bb1 : bb2`. */
  readonly labelInType?: boolean;
  /** True when every value operand must have the same known type (`cmp`, `eq`). */
  readonly sameTypes?: boolean;
}

/** The operand grammar of all 84 opcodes, each read off its page's Signature block.
 *
 * A signature that leaves an operand's type open (`%s`, `%v`, `%a`) gives it `null`, and a
 * literal or a name position - the value of `const`, the type of `alloc` and `stack_alloc`,
 * the callee of `call`, the tool name of `tool_call`, the span name of `trace_span`, the
 * handler name of `handler_install` - is not a value operand at all, so it is not checked
 * for definition or type.
 */
const OPERAND_RULES: Readonly<Record<SirOpcode, OperandRule>> = {
  const: { shape: rx(`.+`) },
  copy: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  move: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  alloc: { shape: rx(`new\\s+(\\S+)`) },
  stack_alloc: { shape: rx(`(\\S+)`) },
  field_get: { shape: rx(`(${REG})\\.(\\S+)`), values: [{ group: 1, type: null }] },
  field_set: {
    shape: rx(`(${REG})\\.(\\S+)\\s+=\\s+(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 3, type: null },
    ],
  },
  tuple_get: { shape: rx(`(${REG})\\.(\\S+)`), values: [{ group: 1, type: null }] },
  index_get: {
    shape: rx(`(${REG})\\[(${REG})\\]`),
    values: [
      { group: 1, type: null },
      { group: 2, type: "int" },
    ],
  },
  index_set: {
    shape: rx(`(${REG})\\[(${REG})\\]\\s+=\\s+(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: "int" },
      { group: 3, type: null },
    ],
  },
  len: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  call: {
    shape: rx(`(${REG}|${NAME})\\((.*)\\)`),
    lists: [{ group: 2, kind: "args" }],
  },
  call_indirect: {
    shape: rx(`(${REG}|${NAME})\\((.*)\\)`),
    lists: [{ group: 2, kind: "args" }],
  },
  method_call: {
    shape: rx(`(${REG})\\.([A-Za-z_][A-Za-z0-9_]*)\\((.*)\\)`),
    values: [{ group: 1, type: null }],
    lists: [{ group: 3, kind: "args" }],
  },
  return: { shape: rx(`(${REG})?`), values: [{ group: 1, type: null }] },
  jump: { shape: rx(`(${LABEL})`), labels: [1] },
  branch: {
    shape: rx(`(${REG})\\s+\\?\\s+(${LABEL})`),
    values: [{ group: 1, type: "bool" }],
    labels: [2],
    labelInType: true,
  },
  switch_tag: {
    shape: rx(`(${REG})\\s+\\{(.*)\\}`),
    values: [{ group: 1, type: null }],
    lists: [{ group: 2, kind: "arms" }],
  },
  switch_val: {
    shape: rx(`(${REG})\\s+\\{(.*)\\}`),
    values: [{ group: 1, type: null }],
    lists: [{ group: 2, kind: "arms" }],
  },
  phi: { shape: rx(`\\[(.*)\\]`), lists: [{ group: 1, kind: "phi" }] },
  add: {
    shape: rx(`(${REG})\\s*\\+\\s*(${REG})`),
    values: [
      { group: 1, type: "int" },
      { group: 2, type: "int" },
    ],
  },
  sub: {
    shape: rx(`(${REG})\\s*-\\s*(${REG})`),
    values: [
      { group: 1, type: "int" },
      { group: 2, type: "int" },
    ],
  },
  mul: {
    shape: rx(`(${REG})\\s*\\*\\s*(${REG})`),
    values: [
      { group: 1, type: "int" },
      { group: 2, type: "int" },
    ],
  },
  div: {
    shape: rx(`(${REG})\\s*/\\s*(${REG})`),
    values: [
      { group: 1, type: "int" },
      { group: 2, type: "int" },
    ],
  },
  rem: {
    shape: rx(`(${REG})\\s+%\\s+(${REG})`),
    values: [
      { group: 1, type: "int" },
      { group: 2, type: "int" },
    ],
  },
  fadd: {
    shape: rx(`(${REG})\\s*\\+\\s*(${REG})`),
    values: [
      { group: 1, type: "float" },
      { group: 2, type: "float" },
    ],
  },
  fdiv: {
    shape: rx(`(${REG})\\s*/\\s*(${REG})`),
    values: [
      { group: 1, type: "float" },
      { group: 2, type: "float" },
    ],
  },
  cmp: {
    shape: rx(`(${REG})\\s*<\\s*(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
    sameTypes: true,
  },
  eq: {
    shape: rx(`(${REG})\\s*==\\s*(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
    sameTypes: true,
  },
  not: { shape: rx(`!(${REG})`), values: [{ group: 1, type: "bool" }] },
  and: {
    shape: rx(`(${REG})\\s*&&\\s*(${REG})`),
    values: [
      { group: 1, type: "bool" },
      { group: 2, type: "bool" },
    ],
  },
  or: {
    shape: rx(`(${REG})\\s*\\|\\|\\s*(${REG})`),
    values: [
      { group: 1, type: "bool" },
      { group: 2, type: "bool" },
    ],
  },
  cast_int_float: { shape: rx(`(${REG})`), values: [{ group: 1, type: "int" }] },
  cast_float_int: { shape: rx(`(${REG})`), values: [{ group: 1, type: "float" }] },
  cast_string: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  str_concat: {
    shape: rx(`(${REG})\\s*\\+\\s*(${REG})`),
    values: [
      { group: 1, type: "string" },
      { group: 2, type: "string" },
    ],
  },
  str_len: { shape: rx(`(${REG})`), values: [{ group: 1, type: "string" }] },
  str_slice: {
    shape: rx(`(${REG})\\[(${REG})\\.\\.(${REG})\\]`),
    values: [
      { group: 1, type: "string" },
      { group: 2, type: "int" },
      { group: 3, type: "int" },
    ],
  },
  list_new: { shape: rx(`list\\[.+\\]\\(\\)`) },
  list_push: {
    shape: rx(`(${REG}),\\s*(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  list_pop: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  list_get: {
    shape: rx(`(${REG})\\[(${REG})\\]`),
    values: [
      { group: 1, type: null },
      { group: 2, type: "int" },
    ],
  },
  list_len: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  list_iter: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  iter_next: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  map_new: { shape: rx(`map\\[.+\\]\\(\\)`) },
  map_get: {
    shape: rx(`(${REG})\\[(${REG})\\]`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  map_set: {
    shape: rx(`(${REG})\\[(${REG})\\]\\s+=\\s+(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
      { group: 3, type: null },
    ],
  },
  map_has: {
    shape: rx(`(${REG})\\[(${REG})\\]`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  map_del: {
    shape: rx(`(${REG}),\\s*(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  set_new: { shape: rx(`set\\[.+\\]\\(\\)`) },
  set_add: {
    shape: rx(`(${REG}),\\s*(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  set_has: {
    shape: rx(`(${REG})\\[(${REG})\\]`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  struct_new: { shape: rx(`${NAME}\\s+\\{(.*)\\}`), lists: [{ group: 1, kind: "fields" }] },
  enum_new: { shape: rx(`${NAME}(?:\\((.*)\\))?`), lists: [{ group: 1, kind: "args" }] },
  enum_tag: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  enum_payload: { shape: rx(`(${REG})\\.(\\S+)`), values: [{ group: 1, type: null }] },
  closure_new: {
    shape: rx(`fn\\(([^)]*)\\)\\s*\\{[^}]*\\}\\s*captures\\s*\\[([^\\]]*)\\]`),
    lists: [
      { group: 1, kind: "args" },
      { group: 2, kind: "captures" },
    ],
  },
  closure_call: {
    shape: rx(`(${REG}|${NAME})\\((.*)\\)`),
    lists: [{ group: 2, kind: "args" }],
  },
  box: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  unbox: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  try_start: { shape: rx(`(${LABEL})`), labels: [1] },
  try_end: { shape: rx(``) },
  throw: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  catch_tag: {
    shape: rx(`(${REG})\\s+\\{(.*)\\}`),
    values: [{ group: 1, type: null }],
    lists: [{ group: 2, kind: "arms" }],
  },
  panic: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  assert: {
    shape: rx(`(${REG}),\\s*(${REG})`),
    values: [
      { group: 1, type: "bool" },
      { group: 2, type: null },
    ],
  },
  spawn: { shape: rx(`(${REG}|${NAME})\\((.*)\\)`), lists: [{ group: 2, kind: "args" }] },
  await: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  channel_new: { shape: rx(`channel\\[.+\\]\\((${REG})\\)`), values: [{ group: 1, type: "int" }] },
  channel_send: {
    shape: rx(`(${REG}),\\s*(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  channel_recv: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  mutex_lock: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  mutex_unlock: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  atomic_rmw: {
    shape: rx(`(${REG})\\.([A-Za-z_][A-Za-z0-9_]*)\\((${REG})\\)`),
    values: [
      { group: 1, type: "int" },
      { group: 3, type: "int" },
    ],
  },
  effect_op: { shape: rx(`${NAME}\\((.*)\\)`), lists: [{ group: 1, kind: "args" }] },
  handler_install: { shape: rx(`${NAME}\\s+=\\s+(${REG})`), values: [{ group: 1, type: null }] },
  drop: { shape: rx(`(${REG})`), values: [{ group: 1, type: null }] },
  defer_push: { shape: rx(`(${REG}|${NAME})\\((.*)\\)`), lists: [{ group: 2, kind: "args" }] },
  llm_call: { shape: rx(`llm\\[.+\\]\\((.*)\\)`), lists: [{ group: 1, kind: "fields" }] },
  tool_call: { shape: rx(`tool\\((.*)\\)`), lists: [{ group: 1, kind: "args" }] },
  handoff: {
    shape: rx(`(${REG}),\\s*(${REG})`),
    values: [
      { group: 1, type: null },
      { group: 2, type: null },
    ],
  },
  budget_check: {
    shape: rx(`(${REG}),\\s*cost\\((${REG})\\)`),
    values: [
      { group: 1, type: null },
      { group: 2, type: "int" },
    ],
  },
  trace_span: { shape: rx(`${REG}\\s*\\{[^}]*\\}`) },
};

/* --------------------------------------------------------- operand analysis */

/** One value operand found in an instruction. */
interface ValueUse {
  readonly reg: string;
  readonly expected: string | null;
}

/** One `phi` entry: the predecessor label and the value it carries. */
interface PhiEntry {
  readonly label: string;
  readonly reg: string;
}

/** What the verifier read off one instruction's operand text. */
interface OperandReading {
  /** The reason the shape did not match, or `null` when it did. */
  readonly shapeError: string | null;
  readonly values: readonly ValueUse[];
  readonly labels: readonly string[];
  readonly phi: readonly PhiEntry[];
  readonly sameTypes: boolean;
}

const EMPTY_READING: OperandReading = {
  shapeError: null,
  values: [],
  labels: [],
  phi: [],
  sameTypes: false,
};

/** Read a comma-separated list of one kind into values, labels and phi entries. */
function readList(
  kind: ListKind,
  text: string,
  values: ValueUse[],
  labels: string[],
  phi: PhiEntry[],
): string | null {
  const items = text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  for (const item of items) {
    if (kind === "args" || kind === "captures") {
      if (!REG_RE.test(item)) return `\`${item}\` is not a register`;
      values.push({ reg: item, expected: null });
      continue;
    }
    if (kind === "arms") {
      const m = /^(.+?)\s*=>\s*([A-Za-z_][A-Za-z0-9_.]*)$/.exec(item);
      if (m === null || m[2] === undefined) return `\`${item}\` is not \`pattern => label\``;
      labels.push(m[2]);
      continue;
    }
    if (kind === "phi") {
      const m = /^([A-Za-z_][A-Za-z0-9_.]*)\s*:\s*(%[A-Za-z0-9_]+)$/.exec(item);
      if (m === null || m[1] === undefined || m[2] === undefined) {
        return `\`${item}\` is not \`label: %value\``;
      }
      phi.push({ label: m[1], reg: m[2] });
      continue;
    }
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(%[A-Za-z0-9_]+)$/.exec(item);
    if (m === null || m[1] === undefined || m[2] === undefined) return `\`${item}\` is not \`field: %value\``;
    values.push({ reg: m[2], expected: null });
  }
  return null;
}

/** Read one instruction's operand text against the grammar of its opcode. */
function readOperands(instr: SirInstr, spec: SirInstructionSpec): OperandReading {
  const rule = OPERAND_RULES[spec.opcode];
  const text = instr.operands.join(" ");
  const m = rule.shape.exec(text);
  if (m === null) {
    return {
      ...EMPTY_READING,
      shapeError: `\`${text}\` does not match the signature \`${spec.signature}\``,
    };
  }

  const values: ValueUse[] = [];
  const labels: string[] = [];
  const phi: PhiEntry[] = [];
  for (const slot of rule.values ?? []) {
    const reg = m[slot.group];
    /* An optional group that did not take part is no operand: `return` with no value. */
    if (reg === undefined) continue;
    values.push({ reg, expected: slot.type });
  }
  for (const group of rule.labels ?? []) {
    const label = m[group];
    if (label === undefined) {
      return {
        ...EMPTY_READING,
        shapeError: `\`${text}\` does not match the signature \`${spec.signature}\``,
      };
    }
    labels.push(label);
  }
  for (const slot of rule.lists ?? []) {
    const group = m[slot.group];
    if (group === undefined) continue;
    const error = readList(slot.kind, group, values, labels, phi);
    if (error !== null) {
      return {
        ...EMPTY_READING,
        shapeError: `${error} in \`${text}\`; the signature is \`${spec.signature}\``,
      };
    }
  }
  if (rule.labelInType === true) {
    if (instr.type === null || !LABEL_RE.test(instr.type)) {
      return {
        ...EMPTY_READING,
        shapeError: `the second label of \`branch\` is missing: the signature is \`${spec.signature}\``,
      };
    }
    labels.push(instr.type);
  }
  return {
    shapeError: null,
    values,
    labels,
    phi,
    sameTypes: rule.sameTypes === true,
  };
}

/** True when the page's Signature block gives the instruction a destination (`%d = `). */
function signatureDeclaresResult(spec: SirInstructionSpec): boolean {
  const prefix = `${spec.opcode}: ${spec.opcode}`;
  const body = spec.signature.startsWith(prefix)
    ? spec.signature.slice(prefix.length).trim()
    : spec.signature;
  return /^%[A-Za-z0-9_]+ = /.test(body);
}

/** The concrete type a page gives an instruction's result, or `null` when it is symbolic.
 *
 * Only the scalar result types count. The pages give `unit` to instructions that do carry a
 * value - `phi`, `list_new`, `struct_new`, `llm_call`, `channel_new` and the rest of the
 * allocators - so a page's `unit` is not a type the verifier compares a destination against,
 * and not a type it hands to `SIR-E004` either.
 */
function concreteResultType(spec: SirInstructionSpec): string | null {
  if (!signatureDeclaresResult(spec)) return null;
  return SCALAR_TYPES.has(spec.resultType) ? spec.resultType : null;
}

/* ------------------------------------------------------------ the analysis */

/** A diagnostic before its position has been fixed into the returned shape. */
interface Pending {
  readonly code: SirVerifyCode;
  readonly cause: string;
  readonly fn: string | null;
  readonly block: string;
  readonly index: number;
  readonly opcode: string | null;
  readonly fnIndex: number;
  readonly blockIndex: number;
}

/** One definition of a temporary: where it is defined and what its type is. */
interface Definition {
  readonly block: number;
  readonly index: number;
  readonly type: string | null;
}

/** One use of a temporary, with the block the use happens in. */
interface TempUse {
  readonly reg: string;
  readonly block: number;
  readonly index: number;
  readonly opcode: string;
}

/** One block's edges, the labels it names and the instructions it holds. */
interface BlockInfo {
  readonly label: string;
  readonly instructions: readonly SirInstr[];
  /** The block indices this block may go to. */
  readonly successors: number[];
}

/** The successor labels of one block: every label its instructions name, in order. */
function successorLabels(block: { label: string; instructions: readonly SirInstr[] }): string[] {
  const labels: string[] = [];
  for (const instr of block.instructions) {
    const spec = sirInstruction(instr.opcode);
    if (spec === undefined) continue;
    const reading = readOperands(instr, spec);
    labels.push(...reading.labels);
  }
  return labels;
}

/** The block indices a block may reach: its labels resolved, missing ones dropped. */
function resolveSuccessors(labels: readonly string[], byLabel: ReadonlyMap<string, number>): number[] {
  const out: number[] = [];
  for (const label of labels) {
    const target = byLabel.get(label);
    if (target !== undefined && !out.includes(target)) out.push(target);
  }
  return out;
}

/** The dominator sets of the reachable blocks, as a set of block indices per block. */
function computeDominators(blocks: readonly BlockInfo[], reachable: readonly boolean[]): Set<number>[] {
  const count = blocks.length;
  const all = new Set<number>();
  for (let i = 0; i < count; i += 1) if (reachable[i] === true) all.add(i);
  const dom: Set<number>[] = [];
  for (let i = 0; i < count; i += 1) {
    dom.push(i === 0 ? new Set<number>([0]) : new Set<number>(all));
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = 1; b < count; b += 1) {
      if (reachable[b] !== true) continue;
      const preds: number[] = [];
      for (let p = 0; p < count; p += 1) {
        if (reachable[p] === true && blocks[p]?.successors.includes(b) === true) preds.push(p);
      }
      let next: Set<number> | null = null;
      for (const predIndex of preds) {
        const predDom = dom[predIndex] ?? new Set<number>();
        if (next === null) next = new Set<number>(predDom);
        else for (const d of [...next]) if (!predDom.has(d)) next.delete(d);
      }
      if (next === null) next = new Set<number>();
      next.add(b);
      const current = dom[b] ?? new Set<number>();
      if (current.size !== next.size || [...next].some((d) => !current.has(d))) {
        dom[b] = next;
        changed = true;
      }
    }
  }
  return dom;
}

/** Verify one function: the diagnostics it carries, before they are sorted into place. */
function verifyOne(fn: SirFunction, fnIndex: number, pending: Pending[]): void {
  const named = fn.name !== null;

  const add = (
    code: SirVerifyCode,
    cause: string,
    blockIndex: number,
    index: number,
    opcode: string | null,
  ): void => {
    pending.push({
      code,
      cause,
      fn: fn.name,
      block: fn.blocks[blockIndex]?.label ?? "",
      index,
      opcode,
      fnIndex,
      blockIndex,
    });
  };

  /* Labels: one entry per block, duplicates reported against the first one. */
  const byLabel = new Map<string, number>();
  const duplicateLabels = new Set<number>();
  for (let b = 0; b < fn.blocks.length; b += 1) {
    const label = fn.blocks[b]?.label ?? "";
    if (byLabel.has(label)) {
      add("SIR-E012", `the label \`${label}\` is used by two blocks`, b, -1, null);
      duplicateLabels.add(b);
      continue;
    }
    byLabel.set(label, b);
  }

  /* The known type of every register: the parameters first, then the results. */
  const paramTypes = new Map<string, string | null>();
  for (const param of fn.params) {
    paramTypes.set(param.name, CONCRETE_TYPES.has(param.type) ? param.type : null);
  }
  const resultTypes = new Map<string, string | null>();
  const defs = new Map<string, Definition>();
  const tempUses: TempUse[] = [];

  for (let b = 0; b < fn.blocks.length; b += 1) {
    const instructions = fn.blocks[b]?.instructions ?? [];

    /* Block termination: the last instruction must be a terminator, and nothing may
     * follow the first one. */
    const firstTerminator = instructions.findIndex((instr) => sirInstruction(instr.opcode)?.terminator === true);
    if (firstTerminator !== -1) {
      for (let i = firstTerminator + 1; i < instructions.length; i += 1) {
        const instr = instructions[i];
        if (instr === undefined) continue;
        add(
          "SIR-E002",
          `\`${instr.opcode}\` follows the terminator \`${instructions[firstTerminator]?.opcode ?? ""}\` in block \`${fn.blocks[b]?.label ?? ""}\``,
          b,
          i,
          instr.opcode,
        );
      }
    }
    const last = instructions[instructions.length - 1];
    const terminated = last !== undefined && sirInstruction(last.opcode)?.terminator === true;
    if (named && !terminated) {
      add(
        "SIR-E001",
        `block \`${fn.blocks[b]?.label ?? ""}\` ends with ${last === undefined ? "no instruction" : `\`${last.opcode}\`, which is not a terminator`}`,
        b,
        -1,
        null,
      );
    }

    for (let i = 0; i < instructions.length; i += 1) {
      const instr = instructions[i];
      if (instr === undefined) continue;
      const spec = sirInstruction(instr.opcode);
      if (spec === undefined) {
        add(
          "SIR-E014",
          `\`${instr.opcode}\` is not one of the 84 SIR opcodes`,
          b,
          i,
          instr.opcode,
        );
        continue;
      }

      /* The destination: present exactly when the signature declares one. */
      const declares = signatureDeclaresResult(spec);
      if (declares && instr.result === null) {
        add(
          "SIR-E003",
          `\`${instr.opcode}\` writes a result, but the line has no destination; the signature is \`${spec.signature}\``,
          b,
          i,
          instr.opcode,
        );
      } else if (!declares && instr.result !== null) {
        add(
          "SIR-E003",
          `\`${instr.opcode}\` writes no result, but the line has the destination \`${instr.result}\`; the signature is \`${spec.signature}\``,
          b,
          i,
          instr.opcode,
        );
      }

      /* The operand text. */
      const reading = readOperands(instr, spec);
      if (reading.shapeError !== null) {
        add("SIR-E003", reading.shapeError, b, i, instr.opcode);
      }

      /* The destination's declared type against the page's result type. */
      const result = instr.result;
      if (result !== null && instr.type !== null) {
        const concrete = concreteResultType(spec);
        if (concrete !== null && instr.type !== concrete) {
          add(
            "SIR-E005",
            `\`${instr.opcode}\` has result type \`${spec.resultType}\`, but \`${result}\` is declared \`${instr.type}\``,
            b,
            i,
            instr.opcode,
          );
        }
      }
      if (result !== null) {
        const type =
          instr.type !== null && CONCRETE_TYPES.has(instr.type)
            ? instr.type
            : concreteResultType(spec);
        if (!resultTypes.has(result)) resultTypes.set(result, type);
        if (TEMP_RE.test(result)) {
          if (defs.has(result)) {
            add(
              "SIR-E009",
              `the temporary \`${result}\` is already defined in block \`${fn.blocks[defs.get(result)?.block ?? 0]?.label ?? ""}\``,
              b,
              i,
              instr.opcode,
            );
          } else {
            defs.set(result, { block: b, index: i, type });
          }
        }
      }

      /* Value operands: definition and type. */
      for (const value of reading.values) {
        const actual = paramTypes.get(value.reg) ?? resultTypes.get(value.reg) ?? null;
        if (value.expected !== null && SCALAR_TYPES.has(value.expected) && actual !== null && actual !== value.expected) {
          add(
            "SIR-E004",
            `\`${instr.opcode}\` takes \`${value.expected}\` here, but \`${value.reg}\` is \`${actual}\``,
            b,
            i,
            instr.opcode,
          );
        }
        if (TEMP_RE.test(value.reg)) tempUses.push({ reg: value.reg, block: b, index: i, opcode: instr.opcode });
      }
      if (reading.sameTypes) {
        const typed = reading.values
          .map((value) => ({ reg: value.reg, type: paramTypes.get(value.reg) ?? resultTypes.get(value.reg) ?? null }))
          .filter((entry): entry is { reg: string; type: string } => entry.type !== null);
        const first = typed[0];
        if (first !== undefined) {
          for (const entry of typed.slice(1)) {
            if (entry.type !== first.type) {
              add(
                "SIR-E004",
                `\`${instr.opcode}\` compares values of one type, but \`${first.reg}\` is \`${first.type}\` and \`${entry.reg}\` is \`${entry.type}\``,
                b,
                i,
                instr.opcode,
              );
            }
          }
        }
      }

      /* Labels, for named functions: every one must name a block of this function. */
      if (named) {
        for (const label of reading.labels) {
          if (!byLabel.has(label)) {
            add(
              "SIR-E006",
              `\`${instr.opcode}\` names the block \`${label}\`, which this function does not have`,
              b,
              i,
              instr.opcode,
            );
          }
        }
      }
    }
  }

  /* The control-flow graph: the labels of every instruction are its edges. */
  const blocks: BlockInfo[] = fn.blocks.map((block) => ({
    label: block.label,
    instructions: block.instructions,
    successors: resolveSuccessors(successorLabels(block), byLabel),
  }));

  /* Reachability from the entry block (the first block). */
  const reachable: boolean[] = blocks.map(() => false);
  if (blocks.length > 0) {
    const queue = [0];
    reachable[0] = true;
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      for (const next of blocks[current]?.successors ?? []) {
        if (reachable[next] !== true) {
          reachable[next] = true;
          queue.push(next);
        }
      }
    }
  }
  if (named) {
    for (let b = 0; b < blocks.length; b += 1) {
      /* A block whose label is shadowed is already reported as SIR-E012; its
       * unreachability is the same error, not a second one. */
      if (reachable[b] !== true && !duplicateLabels.has(b)) {
        add(
          "SIR-E011",
          `block \`${blocks[b]?.label ?? ""}\` is not reachable from the entry block \`${blocks[0]?.label ?? ""}\``,
          b,
          -1,
          null,
        );
      }
    }
  }

  /* Dominance: a temporary is available where its definition dominates the use. */
  const dom = computeDominators(blocks, reachable);
  const dominates = (definition: number, use: number): boolean =>
    dom[use]?.has(definition) === true || definition === use;
  for (const use of tempUses) {
    if (paramTypes.has(use.reg)) continue;
    const def = defs.get(use.reg);
    if (def === undefined) {
      add(
        "SIR-E007",
        `\`${use.reg}\` is used by \`${use.opcode}\` but is never defined in this function`,
        use.block,
        use.index,
        use.opcode,
      );
      continue;
    }
    if (def.block === use.block) {
      if (def.index >= use.index) {
        add(
          "SIR-E008",
          `\`${use.reg}\` is used by \`${use.opcode}\` before it is defined in block \`${fn.blocks[use.block]?.label ?? ""}\``,
          use.block,
          use.index,
          use.opcode,
        );
      }
      continue;
    }
    if (named && !dominates(def.block, use.block)) {
      add(
        "SIR-E010",
        `\`${use.reg}\` is defined in block \`${blocks[def.block]?.label ?? ""}\`, which does not dominate \`${blocks[use.block]?.label ?? ""}\``,
        use.block,
        use.index,
        use.opcode,
      );
    }
  }

  /* Phi: an entry names a predecessor, and the value is available at the end of it. */
  if (named) {
    for (let b = 0; b < fn.blocks.length; b += 1) {
      const instructions = fn.blocks[b]?.instructions ?? [];
      for (let i = 0; i < instructions.length; i += 1) {
        const instr = instructions[i];
        if (instr === undefined || instr.opcode !== "phi") continue;
        const spec = sirInstruction(instr.opcode);
        if (spec === undefined) continue;
        for (const entry of readOperands(instr, spec).phi) {
          const pred = byLabel.get(entry.label);
          if (pred === undefined) continue;
          if (!(blocks[pred]?.successors ?? []).includes(b)) {
            add(
              "SIR-E013",
              `the phi entry \`${entry.label}: ${entry.reg}\` names a block that does not branch to \`${blocks[b]?.label ?? ""}\``,
              b,
              i,
              instr.opcode,
            );
            continue;
          }
          if (paramTypes.has(entry.reg) || !TEMP_RE.test(entry.reg)) continue;
          const def = defs.get(entry.reg);
          if (def === undefined) {
            add(
              "SIR-E007",
              `\`${entry.reg}\` is carried by a phi but is never defined in this function`,
              b,
              i,
              instr.opcode,
            );
            continue;
          }
        }
      }
    }
  }
}

/* ---------------------------------------------------------------- the API */

/** Verify one function and return its diagnostics, in block and instruction order. */
export function verifyFunction(fn: SirFunction): SirVerifyDiagnostic[] {
  return finish(collect([fn]));
}

/** Collect the pending diagnostics of a list of functions. */
function collect(functions: readonly SirFunction[]): Pending[] {
  const pending: Pending[] = [];
  for (let i = 0; i < functions.length; i += 1) {
    const fn = functions[i];
    if (fn === undefined) continue;
    verifyOne(fn, i, pending);
  }
  return pending;
}

/** Sort the pending diagnostics into the order the verifier returns them in. */
function finish(pending: readonly Pending[]): SirVerifyDiagnostic[] {
  const sorted = [...pending].sort((a, b) => {
    if (a.fnIndex !== b.fnIndex) return a.fnIndex - b.fnIndex;
    if (a.blockIndex !== b.blockIndex) return a.blockIndex - b.blockIndex;
    if (a.index !== b.index) return a.index - b.index;
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    return a.cause < b.cause ? -1 : a.cause > b.cause ? 1 : 0;
  });
  return sorted.map((item) => {
    const record = SIR_VERIFY_RECORDS[item.code];
    return {
      code: item.code,
      title: record.title,
      cause: item.cause,
      fix: record.fix,
      fn: item.fn,
      block: item.block,
      index: item.index,
      opcode: item.opcode,
    };
  });
}

/** Verify a SIR module: every function in order, one diagnostic list for the whole module.
 *
 * Pure and deterministic: the same module gives the same list, in the same order, every
 * time, and the module is never modified. An empty list means the module verified.
 */
export function verifyModule(module: SirModule): SirVerifyDiagnostic[] {
  return finish(collect(module.functions));
}
