/** Setu compiler — the cost model (WP-105).
 *
 * Plan: WP-105 ("Cost model in the compiler and the report"), AGT-0058 / perf-agent ("Owns the
 * cost model and the per-target performance ratios") and RES-029 / cost-models.md ("Estimating
 * runtime cost per construct and reporting it in diagnostics").
 *
 * ## What this module is
 *
 * A *static* cost model: it reads a SIR module (`src/sir/text.ts`) and puts a number on what the
 * module costs to run, without running it. The number is not a time in nanoseconds and not a
 * prediction of a particular backend; it is a unitless weight, comparable between two functions
 * of the same module and between two revisions of one function. That is the only thing the plan
 * asks the model for — a construct that is *more expensive* than another, reported so a person
 * can see where the cost is.
 *
 * ## The layer it reads: SIR, not HIR
 *
 * The model is defined over the **SIR** (`SirModule` / `SirFunction` / `SirBlock` / `SirInstr`),
 * for three reasons:
 *
 *   - the SIR is the layer where the cost of a construct is *written down*: `src/sir/instructions.ts`
 *     gives every one of the 84 opcodes an `effectKind` (`memory`, `call`, `trap`, `io`,
 *     `concurrency`, `control`, `abort`), and that table is the single source of truth for the
 *     opcode set. A HIR node (`HirIfStmt`, `HirForStmt`) says what the source meant, not what it
 *     executes;
 *   - a loop is a *back edge* in the SIR's control-flow graph and nothing else. In the HIR a loop
 *     is a tree node; in the SIR it is a block that jumps back, which is what the cost of a loop
 *     actually is;
 *   - the SIR is small and total: 84 opcodes, one instruction per line, a reader that already
 *     exists (`parseModule`). The model needs no front end, no types and no lowering to run, so a
 *     test can hand it a three-line module.
 *
 * The model does not verify the SIR it is given (`src/sir/verify.ts` does that). It is total over
 * any `SirModule`: an unknown block label is dropped, a block with no terminator is taken to fall
 * through to the next block, a loop with no recognisable induction variable gets `tripCount: null`.
 * A malformed module therefore still yields a report, never an exception.
 *
 * ## The weights
 *
 * One weight per cost class (`CostWeights`). The seven the work package names — arithmetic, call,
 * allocation, index, field, string concat, loop back edge — are all here; three more are needed to
 * cover the rest of the 84 opcodes and are named in `COST_CLASS`:
 *
 *     value        1   a constant, a copy, a phi, a length read: no work to speak of
 *     arithmetic   1   add, sub, mul, div, rem, fadd, fdiv, cmp, eq, not, and, or, the two casts
 *     field        2   field_get/field_set, tuple_get, enum_tag, enum_payload, unbox
 *     index        2   index_get/index_set, the list/map/set element ops, str_slice, the iterators
 *     stringConcat 5   str_concat, cast_string: a copy of the whole string, O(n) in its length
 *     allocation   8   alloc, stack_alloc, the collection and struct/enum/closure constructors, box
 *     call         10  call, call_indirect, method_call, closure_call, drop (a destructor call)
 *     control      1   jump, branch, switch_tag, switch_val, return, try/catch/defer/handler
 *     effect       20  io, a task or channel or mutex, an abort, an atomic: the things a hot path
 *                      must not do
 *     loopBackEdge 1   added *on top of* the terminator that closes a loop, per back edge
 *
 * `loopBackEdge` is the one weight that is not a class: it is a surcharge on the instruction that
 * jumps back to a loop header (`jump` or `branch`), so a loop's own edge is priced even though a
 * `jump` out of a loop is not. That is what "a loop back edge costs" means in this model.
 *
 * The class of an opcode is `COST_CLASS`, one entry per opcode of `SIR_OPCODES` — the type
 * `Record<SirOpcode, CostClass>` makes a missing or extra opcode a compile error. `INSTRUCTION_COSTS`
 * is that table priced with `COST_WEIGHTS`: the per-instruction cost table, all 84 rows.
 *
 * Two opcodes are costed by what they *do* rather than by their `effectKind`: `eq` and
 * `cast_string` are both `effectKind: "call"` (the table's note: `eq` through the `Eq` impl,
 * `cast_string` through the `Display` impl). `eq` is priced as arithmetic — the comparison is one
 * operation and the impl call is what a backend may inline — and `cast_string` is priced as a
 * string concat, because what it costs is the formatting of a value into a fresh string.
 *
 * ## The analysis
 *
 * 1. **Control-flow graph.** A block's edges are the labels its *terminator* names (`jump` names
 *    one, `branch` one in its operands and one in its ` : ` annotation, `switch_tag`/`switch_val`/
 *    `catch_tag` one per arm) plus the handler label of a `try_start`. A `phi`'s entries name
 *    *predecessors* and are not edges. A block whose last instruction is not a terminator falls
 *    through to the next block in module order.
 * 2. **Dominators** of the reachable blocks (the entry is block 0).
 * 3. **Loops.** An edge whose target dominates its source is a back edge; the natural loop of a
 *    back edge is its target (the header) plus every block that reaches the source without going
 *    through the header. Back edges to the same header are one loop. A loop's `depth` is 1 plus
 *    the number of other loops whose block set strictly contains it.
 * 4. **Trip count.** A loop's trip count is a number only when the loop is a *counted* loop of a
 *    shape the model recognises, and `null` otherwise — never a guess:
 *
 *        header:  phi %i = [preheader: %v0, ...]        the counter, initialised to a constant
 *                 cmp %c = %i < %bound                  %bound is a `const` integer
 *                 branch %c ? body : exit               exactly one arm inside the loop
 *        body:    add %i' = %i + %step                 %step is a `const` integer (sub: negated)
 *
 *    The trip count is then `ceil((bound - v0) / step)`, reported only when it is at least 1.
 *    Every other loop — a `while` over an iterator, a loop whose bound is a parameter or a call, a
 *    loop with two exits, a loop whose counter is not a `const`-initialised phi — gets `null`, and
 *    a `null` trip count multiplies nothing. (`%i` defined by a `const` outside the loop instead
 *    of a `phi` is accepted too: a module need not be in strict SSA form for the model to read it.)
 * 5. **Cost.** Each block costs the sum of its instruction costs plus `loopBackEdge` per back edge
 *    it holds. A block inside one loop is counted `tripCount` times (once when the trip count is
 *    unknown); inside two nested loops it is counted the product of the two, so an inner loop in
 *    an outer loop costs `outer * inner` iterations of its body and not `outer + inner`.
 *
 *     staticCost     every instruction once, loop or no loop: the size of the code
 *     estimatedCost  the block costs with the loop multipliers applied
 *
 *    The estimate counts the header once per iteration, so a loop that runs N times is priced at
 *    N header checks and not N+1; that is the approximation the model makes, and it is why the
 *    number is called an estimate.
 *
 * ## The report
 *
 * `costOfFunction` and `costOfModule` produce the data; `src/costmodel/report.ts` renders it as
 * markdown (`renderCostReport`) and as JSON (`costReportJson`). A module report carries, in
 * module order, every function's `FunctionCost`; `topFunctions` — the `topN` (default 10) most
 * expensive functions by `estimatedCost`, ties broken by `staticCost` then module order — and
 * `hotLoops` — the `topN` most expensive loops, `bodyCost * (tripCount ?? 1)`, across the module.
 * Nothing in a report is a path, a timestamp or a clock reading: two runs over the same module
 * with the same weights give the same report, byte for byte.
 */

import { isSirTerminator, type SirOpcode } from "../sir/instructions.js";
import type { SirBlock, SirFunction, SirInstr, SirModule } from "../sir/text.js";

/** The schema string the JSON form of a report carries. */
export const COST_REPORT_SCHEMA = "setu.costmodel/1";

/** How many functions and how many loops the top lists hold when the caller names no `topN`. */
export const DEFAULT_TOP_N = 10;

/** The decimal places a `share` is rounded to. */
export const COST_SHARE_PLACES = 3;

/** The cost classes. One weight each; `loopBackEdge` is a surcharge, not a class. */
export type CostClass =
  | "value"
  | "arithmetic"
  | "field"
  | "index"
  | "stringConcat"
  | "allocation"
  | "call"
  | "control"
  | "effect";

/** The weights of the cost model: one per class, plus the loop back-edge surcharge. */
export interface CostWeights {
  /** A constant, a copy, a phi, a length read. */
  readonly value: number;
  /** add, sub, mul, div, rem, fadd, fdiv, cmp, eq, not, and, or, the two casts. */
  readonly arithmetic: number;
  /** field_get/field_set, tuple_get, enum_tag, enum_payload, unbox. */
  readonly field: number;
  /** index_get/index_set, the list/map/set element ops, str_slice, the iterators. */
  readonly index: number;
  /** str_concat, cast_string. */
  readonly stringConcat: number;
  /** alloc, stack_alloc, the collection and struct/enum/closure constructors, box. */
  readonly allocation: number;
  /** call, call_indirect, method_call, closure_call, drop. */
  readonly call: number;
  /** jump, branch, switch_tag, switch_val, return, try/catch/defer/handler. */
  readonly control: number;
  /** io, a task/channel/mutex, an abort, an atomic. */
  readonly effect: number;
  /** The surcharge on the terminator that closes a loop, per back edge. */
  readonly loopBackEdge: number;
}

/** The default weights. Documented in the module comment; the numbers are the model. */
export const COST_WEIGHTS: CostWeights = {
  value: 1,
  arithmetic: 1,
  field: 2,
  index: 2,
  stringConcat: 5,
  allocation: 8,
  call: 10,
  control: 1,
  effect: 20,
  loopBackEdge: 1,
};

/** The class of each of the 84 opcodes. The type makes the table complete by construction. */
export const COST_CLASS: Readonly<Record<SirOpcode, CostClass>> = {
  const: "value",
  copy: "value",
  move: "value",
  alloc: "allocation",
  stack_alloc: "allocation",
  field_get: "field",
  field_set: "field",
  tuple_get: "field",
  index_get: "index",
  index_set: "index",
  len: "value",
  call: "call",
  call_indirect: "call",
  method_call: "call",
  return: "control",
  jump: "control",
  branch: "control",
  switch_tag: "control",
  switch_val: "control",
  phi: "value",
  add: "arithmetic",
  sub: "arithmetic",
  mul: "arithmetic",
  div: "arithmetic",
  rem: "arithmetic",
  fadd: "arithmetic",
  fdiv: "arithmetic",
  cmp: "arithmetic",
  eq: "arithmetic",
  not: "arithmetic",
  and: "arithmetic",
  or: "arithmetic",
  cast_int_float: "arithmetic",
  cast_float_int: "arithmetic",
  cast_string: "stringConcat",
  str_concat: "stringConcat",
  str_len: "value",
  str_slice: "index",
  list_new: "allocation",
  list_push: "index",
  list_pop: "index",
  list_get: "index",
  list_len: "value",
  list_iter: "index",
  iter_next: "index",
  map_new: "allocation",
  map_get: "index",
  map_set: "index",
  map_has: "index",
  map_del: "index",
  set_new: "allocation",
  set_add: "index",
  set_has: "index",
  struct_new: "allocation",
  enum_new: "allocation",
  enum_tag: "field",
  enum_payload: "field",
  closure_new: "allocation",
  closure_call: "call",
  box: "allocation",
  unbox: "field",
  try_start: "control",
  try_end: "control",
  throw: "effect",
  catch_tag: "control",
  panic: "effect",
  assert: "effect",
  spawn: "effect",
  await: "effect",
  channel_new: "allocation",
  channel_send: "effect",
  channel_recv: "effect",
  mutex_lock: "effect",
  mutex_unlock: "effect",
  atomic_rmw: "effect",
  effect_op: "effect",
  handler_install: "control",
  drop: "call",
  defer_push: "control",
  llm_call: "effect",
  tool_call: "effect",
  handoff: "effect",
  budget_check: "effect",
  trace_span: "effect",
};

/** Resolve a partial set of weights against `COST_WEIGHTS`. An absent weight keeps its default. */
export function resolveWeights(overrides?: Partial<CostWeights>): CostWeights {
  if (overrides === undefined) return COST_WEIGHTS;
  const pick = (key: keyof CostWeights): number => {
    const value = overrides[key];
    return value === undefined ? COST_WEIGHTS[key] : value;
  };
  return {
    value: pick("value"),
    arithmetic: pick("arithmetic"),
    field: pick("field"),
    index: pick("index"),
    stringConcat: pick("stringConcat"),
    allocation: pick("allocation"),
    call: pick("call"),
    control: pick("control"),
    effect: pick("effect"),
    loopBackEdge: pick("loopBackEdge"),
  };
}

/** The cost of one instruction: the weight of its class under `weights`. */
export function instructionCost(opcode: SirOpcode, weights: CostWeights = COST_WEIGHTS): number {
  return weights[COST_CLASS[opcode]];
}

/** The per-instruction cost table: all 84 opcodes priced with `COST_WEIGHTS`. */
export const INSTRUCTION_COSTS: Readonly<Record<SirOpcode, number>> = Object.freeze(
  Object.fromEntries(
    (Object.keys(COST_CLASS) as SirOpcode[]).map((opcode) => [opcode, instructionCost(opcode)]),
  ) as Record<SirOpcode, number>,
);

/* ------------------------------------------------------------------ the CFG */

/** One edge of a block's control-flow graph. */
interface CfgEdge {
  /** The block the edge leaves. */
  readonly from: number;
  /** The block the edge enters. */
  readonly to: number;
  /** The instruction in `from` that names the target, or -1 for a fall-through edge. */
  readonly instrIndex: number;
  /** The opcode of that instruction, or `null` for a fall-through edge. */
  readonly opcode: SirOpcode | null;
}

/** A back edge of a loop: the block whose terminator closes it. */
export interface LoopBackEdge {
  /** The block that holds the back edge. */
  readonly block: string;
  /** The terminator that closes the loop: `jump` or `branch`. */
  readonly opcode: SirOpcode;
  /** The instruction's index inside its block. */
  readonly index: number;
}

/** One loop the model found, with what it costs. */
export interface LoopCost {
  /** The header block's label. */
  readonly header: string;
  /** The header block's index in the function. */
  readonly headerIndex: number;
  /** The back edges into the header. */
  readonly backEdges: readonly LoopBackEdge[];
  /** The loop's blocks, header first, then the rest in module order. */
  readonly blocks: readonly string[];
  /** 1 for an outermost loop, 2 for a loop inside one loop, and so on. */
  readonly depth: number;
  /** The cost of one iteration: the body's block costs, back-edge surcharge included. */
  readonly bodyCost: number;
  /** The constant trip count, or `null` when the loop is not a counted loop of the known shape. */
  readonly tripCount: number | null;
  /** `bodyCost * (tripCount ?? 1)`: what the loop costs over its iterations. */
  readonly estimatedCost: number;
}

/** One block of a function, priced. */
export interface BlockCost {
  /** The block's label. */
  readonly label: string;
  /** The block's index in the function. */
  readonly index: number;
  /** How many instructions it holds. */
  readonly instructions: number;
  /** The static cost: its instructions' costs plus `loopBackEdge` per back edge it holds. */
  readonly cost: number;
  /** How many loops contain the block. */
  readonly loopDepth: number;
  /** The product of the trip counts of those loops; an unknown trip count multiplies by 1. */
  readonly multiplier: number;
  /** `cost * multiplier`. */
  readonly estimatedCost: number;
}

/** One function, priced. */
export interface FunctionCost {
  /** The function's name, or `<anonymous>` for an anonymous block list. */
  readonly name: string;
  /** The function's index in the module, or 0 for a function costed on its own. */
  readonly index: number;
  /** The number of blocks. */
  readonly blocks: number;
  /** The number of instructions. */
  readonly instructions: number;
  /** Every instruction once, loop or no loop: the size of the code. */
  readonly staticCost: number;
  /** The block costs with the loop multipliers applied. */
  readonly estimatedCost: number;
  /** The number of loops. */
  readonly loopCount: number;
  /** The loops, most expensive first; ties keep module order. */
  readonly loops: readonly LoopCost[];
  /** The most expensive loop, or `null` when the function has none. */
  readonly hotLoop: LoopCost | null;
  /** The blocks, in module order. */
  readonly blockCosts: readonly BlockCost[];
}

/** One entry of the module report's top-functions list. */
export interface TopFunction {
  /** 1-based position in the list. */
  readonly rank: number;
  /** The function's name. */
  readonly name: string;
  /** The function's index in the module: the tie-break, and the link back to `functions`. */
  readonly index: number;
  /** The function's static cost. */
  readonly staticCost: number;
  /** The function's estimated cost. */
  readonly estimatedCost: number;
  /** `estimatedCost / the module's estimatedCost`, rounded to `COST_SHARE_PLACES`; 0 when the total is 0. */
  readonly share: number;
}

/** One entry of the module report's hot-loops list. */
export interface HotLoop {
  /** 1-based position in the list. */
  readonly rank: number;
  /** The function the loop is in. */
  readonly function: string;
  /** The function's index in the module. */
  readonly functionIndex: number;
  /** The loop's header label. */
  readonly header: string;
  /** The loop's depth. */
  readonly depth: number;
  /** The cost of one iteration. */
  readonly bodyCost: number;
  /** The constant trip count, or `null`. */
  readonly tripCount: number | null;
  /** `bodyCost * (tripCount ?? 1)`. */
  readonly estimatedCost: number;
}

/** A whole module, priced: the report `src/costmodel/report.ts` renders. */
export interface ModuleCost {
  /** `COST_REPORT_SCHEMA`: the shape of this document. */
  readonly schema: string;
  /** The weights the report was costed with. */
  readonly weights: CostWeights;
  /** How many entries `topFunctions` and `hotLoops` hold at most. */
  readonly topN: number;
  /** Every function, in module order. */
  readonly functions: readonly FunctionCost[];
  /** How many functions the module holds. */
  readonly functionCount: number;
  /** How many blocks the module holds. */
  readonly blockCount: number;
  /** How many instructions the module holds. */
  readonly instructionCount: number;
  /** How many loops the module holds. */
  readonly loopCount: number;
  /** The sum of the functions' static costs. */
  readonly staticCost: number;
  /** The sum of the functions' estimated costs. */
  readonly estimatedCost: number;
  /** The `topN` most expensive functions by estimated cost. */
  readonly topFunctions: readonly TopFunction[];
  /** The `topN` most expensive loops across the module. */
  readonly hotLoops: readonly HotLoop[];
}

/** The options `costOfFunction` and `costOfModule` take. */
export interface CostOptions {
  /** Weights to override; an absent weight keeps its default from `COST_WEIGHTS`. */
  readonly weights?: Partial<CostWeights>;
  /** How many entries the top lists hold. Default `DEFAULT_TOP_N`. */
  readonly topN?: number;
}

/* ------------------------------------------------------- the CFG, in detail */

const LABEL_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const REG_RE = /^%[A-Za-z0-9_]+$/;

/** The block labels one instruction names as a target: its terminator labels, or `try_start`'s. */
function targetLabelsOf(instr: SirInstr): string[] {
  const text = instr.operands.join(" ");
  switch (instr.opcode) {
    case "jump": {
      const target = instr.operands[0];
      return target !== undefined && LABEL_RE.test(target) ? [target] : [];
    }
    case "branch": {
      const labels: string[] = [];
      const m = /^(\S+)\s+\?\s+(\S+)$/.exec(text);
      if (m !== null && m[2] !== undefined && LABEL_RE.test(m[2])) labels.push(m[2]);
      if (instr.type !== null && LABEL_RE.test(instr.type)) labels.push(instr.type);
      return labels;
    }
    case "switch_tag":
    case "switch_val":
    case "catch_tag":
      return armLabels(text);
    case "try_start": {
      const target = instr.operands[0];
      return target !== undefined && LABEL_RE.test(target) ? [target] : [];
    }
    default:
      return [];
  }
}

/** The labels of a `%v { 1 => one, _ => done }` arm list. */
function armLabels(text: string): string[] {
  const body = /\{(.*)\}/.exec(text);
  if (body === null || body[1] === undefined) return [];
  const labels: string[] = [];
  for (const arm of body[1].split(",")) {
    const m = /=>\s*([A-Za-z_][A-Za-z0-9_.]*)\s*$/.exec(arm);
    if (m !== null && m[1] !== undefined) labels.push(m[1]);
  }
  return labels;
}

/** The control-flow edges of one function: the labels its blocks name, resolved. */
function buildEdges(blocks: readonly SirBlock[]): CfgEdge[] {
  const byLabel = new Map<string, number>();
  blocks.forEach((block, index) => {
    if (!byLabel.has(block.label)) byLabel.set(block.label, index);
  });
  const edges: CfgEdge[] = [];
  blocks.forEach((block, from) => {
    const seen = new Set<number>();
    block.instructions.forEach((instr, instrIndex) => {
      for (const label of targetLabelsOf(instr)) {
        const to = byLabel.get(label);
        if (to === undefined || seen.has(to)) continue;
        seen.add(to);
        edges.push({ from, to, instrIndex, opcode: instr.opcode });
      }
    });
    /* A block with no terminator falls through to the next block in module order. */
    const last = block.instructions[block.instructions.length - 1];
    if (last === undefined || !isSirTerminator(last.opcode)) {
      const next = from + 1;
      if (next < blocks.length && !seen.has(next)) {
        edges.push({ from, to: next, instrIndex: -1, opcode: null });
      }
    }
  });
  return edges;
}

/** The block indices reachable from block 0, over `successors`. */
function reachableFrom(successors: readonly (readonly number[])[]): boolean[] {
  const reachable = successors.map(() => false);
  if (successors.length === 0) return reachable;
  const stack = [0];
  reachable[0] = true;
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    for (const next of successors[current] ?? []) {
      if (reachable[next] === true) continue;
      reachable[next] = true;
      stack.push(next);
    }
  }
  return reachable;
}

/** The dominator sets of the reachable blocks: for each block, the blocks that dominate it. */
function dominators(successors: readonly (readonly number[])[], reachable: readonly boolean[]): Set<number>[] {
  const count = successors.length;
  const universe = new Set<number>();
  for (let i = 0; i < count; i += 1) if (reachable[i] === true) universe.add(i);

  const predecessors: number[][] = successors.map(() => []);
  successors.forEach((targets, from) => {
    if (reachable[from] !== true) return;
    for (const to of targets) {
      if (reachable[to] === true) predecessors[to]?.push(from);
    }
  });

  const dom: Set<number>[] = [];
  for (let i = 0; i < count; i += 1) {
    dom.push(i === 0 ? new Set<number>([0]) : new Set<number>(universe));
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = 0; b < count; b += 1) {
      if (reachable[b] !== true || b === 0) continue;
      const preds = predecessors[b] ?? [];
      if (preds.length === 0) continue;
      let intersection: Set<number> | null = null;
      for (const p of preds) {
        const pd = dom[p];
        if (pd === undefined) continue;
        if (intersection === null) intersection = new Set<number>(pd);
        else for (const v of [...intersection]) if (!pd.has(v)) intersection.delete(v);
      }
      const next = new Set<number>(intersection ?? []);
      next.add(b);
      const current = dom[b];
      if (current === undefined) continue;
      if (next.size !== current.size || [...next].some((v) => !current.has(v))) {
        dom[b] = next;
        changed = true;
      }
    }
  }
  return dom;
}

/** The blocks of a natural loop: the header plus every block that reaches `from` without it. */
function naturalLoop(header: number, from: number, predecessors: readonly (readonly number[])[]): Set<number> {
  const loop = new Set<number>([header]);
  if (from === header) return loop;
  const stack = [from];
  loop.add(from);
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    for (const p of predecessors[current] ?? []) {
      if (loop.has(p)) continue;
      loop.add(p);
      stack.push(p);
    }
  }
  return loop;
}

/* ------------------------------------------------------ the constant reading */

/** An integer literal: the whole operand text of a `const`, or `null` when it is not one. */
function intLiteral(operands: readonly string[]): number | null {
  const text = operands.join(" ").trim();
  if (!/^-?[0-9]+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

/** Every register a `const` instruction defines to an integer literal, in the function. */
function constInts(fn: SirFunction): Map<string, number> {
  const out = new Map<string, number>();
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.opcode !== "const" || instr.result === null) continue;
      const value = intLiteral(instr.operands);
      if (value !== null && !out.has(instr.result)) out.set(instr.result, value);
    }
  }
  return out;
}

/** The `phi` entries of a header: `[entry: %0, body: %4]` becomes `entry -> %0`. */
function phiEntries(instr: SirInstr): { label: string; reg: string }[] {
  const body = /^\[(.*)\]$/.exec(instr.operands.join(" "));
  if (body === null || body[1] === undefined) return [];
  const out: { label: string; reg: string }[] = [];
  for (const item of body[1].split(",")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_.]*)\s*:\s*(%[A-Za-z0-9_]+)\s*$/.exec(item);
    if (m !== null && m[1] !== undefined && m[2] !== undefined) out.push({ label: m[1], reg: m[2] });
  }
  return out;
}

/** The two targets of a `branch`: one in the operands, one in the ` : ` annotation. */
function branchTargets(instr: SirInstr): string[] {
  const labels: string[] = [];
  const m = /^(\S+)\s+\?\s+(\S+)$/.exec(instr.operands.join(" "));
  if (m !== null && m[2] !== undefined) labels.push(m[2]);
  if (instr.type !== null) labels.push(instr.type);
  return labels;
}

/* ---------------------------------------------------------- the trip count */

/** Read the trip count of a counted loop off the header and the body, or `null` when the loop is
 *  not one of the shape the module comment (step 4) describes. */
function readTripCount(
  header: SirBlock,
  bodyBlocks: readonly SirBlock[],
  inLoop: (label: string) => boolean,
  constants: ReadonlyMap<string, number>,
): number | null {
  const branch = header.instructions.find((instr) => instr.opcode === "branch");
  if (branch === undefined) return null;
  const targets = branchTargets(branch);
  if (targets.length !== 2) return null;
  const inside = targets.filter((label) => inLoop(label)).length;
  if (inside !== 1) return null;

  const cond = branch.operands[0];
  if (cond === undefined || !REG_RE.test(cond)) return null;

  const cmp = header.instructions.find((instr) => instr.opcode === "cmp" && instr.result === cond);
  if (cmp === undefined) return null;
  const m = /^(%[A-Za-z0-9_]+)\s*<\s*(%[A-Za-z0-9_]+)$/.exec(cmp.operands.join(" "));
  if (m === null || m[1] === undefined || m[2] === undefined) return null;
  const counter = m[1];
  const bound = constants.get(m[2]);
  if (bound === undefined) return null;

  /* The step: an add (or sub) in the loop that moves the counter by a constant. */
  let step: number | null = null;
  for (const block of [header, ...bodyBlocks]) {
    for (const instr of block.instructions) {
      if (instr.opcode !== "add" && instr.opcode !== "sub") continue;
      const op = instr.opcode === "add" ? "\\+" : "-";
      const mm = new RegExp(`^(%[A-Za-z0-9_]+)\\s*${op}\\s*(%[A-Za-z0-9_]+)$`).exec(instr.operands.join(" "));
      if (mm === null || mm[1] === undefined || mm[2] === undefined) continue;
      const [left, right] = [mm[1], mm[2]];
      if (instr.opcode === "add") {
        if (left === counter) step = constants.get(right) ?? step;
        else if (right === counter) step = constants.get(left) ?? step;
      } else if (left === counter) {
        const value = constants.get(right);
        if (value !== undefined) step = -value;
      }
    }
  }
  if (step === null || step <= 0) return null;

  /* The initial value: the counter's phi entry from outside the loop, or a `const` of it. */
  let init: number | null = null;
  const phi = header.instructions.find((instr) => instr.opcode === "phi" && instr.result === counter);
  if (phi !== undefined) {
    const entries = phiEntries(phi).filter((entry) => !inLoop(entry.label));
    if (entries.length !== 1 || entries[0] === undefined) return null;
    init = constants.get(entries[0].reg) ?? null;
  } else {
    init = constants.get(counter) ?? null;
  }
  if (init === null) return null;
  if (bound <= init) return null;

  const trip = Math.ceil((bound - init) / step);
  return trip < 1 ? null : trip;
}

/* --------------------------------------------------------- the cost of a fn */

/** Cost one function. */
export function costOfFunction(fn: SirFunction, options: CostOptions = {}): FunctionCost {
  return costFunctionAt(fn, 0, options, fn.name ?? "<anonymous>");
}

/** Cost one function at its index in a module, under a name the caller has settled. */
function costFunctionAt(fn: SirFunction, index: number, options: CostOptions, name: string): FunctionCost {
  const weights = resolveWeights(options.weights);
  const blocks = fn.blocks;

  const edges = buildEdges(blocks);
  const successors: number[][] = blocks.map(() => []);
  const predecessors: number[][] = blocks.map(() => []);
  for (const edge of edges) {
    if (!(successors[edge.from] ?? []).includes(edge.to)) successors[edge.from]?.push(edge.to);
    if (!(predecessors[edge.to] ?? []).includes(edge.from)) predecessors[edge.to]?.push(edge.from);
  }
  const reachable = reachableFrom(successors);
  const dom = dominators(successors, reachable);

  /* Back edges: an edge whose target dominates its source. */
  const backEdges = edges.filter(
    (edge) => reachable[edge.from] === true && (dom[edge.from]?.has(edge.to) ?? false),
  );

  /* One loop per header: the union of the natural loops of its back edges. */
  const byHeader = new Map<number, { blockSet: Set<number>; edges: CfgEdge[] }>();
  for (const edge of backEdges) {
    const slot = byHeader.get(edge.to) ?? { blockSet: new Set<number>([edge.to]), edges: [] };
    for (const b of naturalLoop(edge.to, edge.from, predecessors)) slot.blockSet.add(b);
    slot.edges.push(edge);
    byHeader.set(edge.to, slot);
  }

  /* The back-edge surcharge: one `loopBackEdge` per back edge instruction. */
  const surcharge: number[] = blocks.map(() => 0);
  for (const edge of backEdges) {
    if (edge.opcode === null || edge.instrIndex < 0) continue;
    surcharge[edge.from] = (surcharge[edge.from] ?? 0) + weights.loopBackEdge;
  }

  /* Each block's static cost. */
  const blockCosts: BlockCost[] = blocks.map((block, i) => {
    const instrCost = block.instructions.reduce((sum, instr) => sum + instructionCost(instr.opcode, weights), 0);
    const cost = instrCost + (surcharge[i] ?? 0);
    return {
      label: block.label,
      index: i,
      instructions: block.instructions.length,
      cost,
      loopDepth: 0,
      multiplier: 1,
      estimatedCost: cost,
    };
  });

  /* The loops, with their trip counts. */
  const constants = constInts(fn);
  const labelIndex = new Map<string, number>();
  blocks.forEach((block, i) => {
    if (!labelIndex.has(block.label)) labelIndex.set(block.label, i);
  });

  interface FoundLoop {
    headerIndex: number;
    blockSet: Set<number>;
    edges: CfgEdge[];
  }
  const found: FoundLoop[] = [...byHeader.entries()]
    .map(([headerIndex, slot]) => ({ headerIndex, blockSet: slot.blockSet, edges: slot.edges }))
    .sort((a, b) => a.headerIndex - b.headerIndex);

  const loops: LoopCost[] = found.map((loop) => {
    const header = blocks[loop.headerIndex];
    const headerLabel = header?.label ?? "";
    const inLoop = (label: string): boolean => {
      const i = labelIndex.get(label);
      return i !== undefined && loop.blockSet.has(i);
    };
    const rest = [...loop.blockSet]
      .filter((i) => i !== loop.headerIndex)
      .sort((a, b) => a - b)
      .map((i) => blocks[i])
      .filter((b): b is SirBlock => b !== undefined);
    const tripCount = header === undefined ? null : readTripCount(header, rest, inLoop, constants);
    const bodyCost = [...loop.blockSet].reduce((sum, i) => sum + (blockCosts[i]?.cost ?? 0), 0);
    const depth =
      1 +
      found.filter(
        (other) =>
          other.headerIndex !== loop.headerIndex &&
          other.blockSet.size > loop.blockSet.size &&
          [...loop.blockSet].every((i) => other.blockSet.has(i)),
      ).length;
    return {
      header: headerLabel,
      headerIndex: loop.headerIndex,
      backEdges: loop.edges
        .filter((edge) => edge.opcode !== null)
        .map((edge) => ({
          block: blocks[edge.from]?.label ?? "",
          opcode: edge.opcode as SirOpcode,
          index: edge.instrIndex,
        })),
      blocks: [headerLabel, ...rest.map((b) => b.label)],
      depth,
      bodyCost,
      tripCount,
      estimatedCost: bodyCost * (tripCount ?? 1),
    };
  });

  /* The loop multipliers: a block is counted once per iteration of every loop that holds it. */
  const withMultipliers: BlockCost[] = blockCosts.map((cost) => {
    const containing = loops.filter((loop) => loop.blocks.includes(cost.label));
    const multiplier = containing.reduce((product, loop) => product * (loop.tripCount ?? 1), 1);
    return {
      ...cost,
      loopDepth: containing.length,
      multiplier,
      estimatedCost: cost.cost * multiplier,
    };
  });

  const sortedLoops = [...loops].sort((a, b) => b.estimatedCost - a.estimatedCost || a.headerIndex - b.headerIndex);
  const hotLoop = sortedLoops[0] ?? null;
  const staticCost = withMultipliers.reduce((sum, block) => sum + block.cost, 0);
  const estimatedCost = withMultipliers.reduce((sum, block) => sum + block.estimatedCost, 0);

  return {
    name,
    index,
    blocks: blocks.length,
    instructions: blocks.reduce((sum, block) => sum + block.instructions.length, 0),
    staticCost,
    estimatedCost,
    loopCount: loops.length,
    loops: sortedLoops,
    hotLoop,
    blockCosts: withMultipliers,
  };
}

/* --------------------------------------------------------- the cost of a module */

/** Round a number to `COST_SHARE_PLACES` decimal places. */
function roundShare(value: number): number {
  const factor = 10 ** COST_SHARE_PLACES;
  return Math.round(value * factor) / factor;
}

/** Cost a whole module: every function, the top functions and the hot loops. */
export function costOfModule(module: SirModule, options: CostOptions = {}): ModuleCost {
  const weights = resolveWeights(options.weights);
  const topN = options.topN === undefined ? DEFAULT_TOP_N : Math.max(0, Math.floor(options.topN));

  const functions = module.functions.map((fn, index) =>
    costFunctionAt(fn, index, { weights, topN }, fn.name ?? `fn#${index}`),
  );

  const staticCost = functions.reduce((sum, fn) => sum + fn.staticCost, 0);
  const estimatedCost = functions.reduce((sum, fn) => sum + fn.estimatedCost, 0);

  const topFunctions: TopFunction[] = [...functions]
    .sort((a, b) => b.estimatedCost - a.estimatedCost || b.staticCost - a.staticCost || a.index - b.index)
    .slice(0, topN)
    .map((fn, position) => ({
      rank: position + 1,
      name: fn.name,
      index: fn.index,
      staticCost: fn.staticCost,
      estimatedCost: fn.estimatedCost,
      share: estimatedCost > 0 ? roundShare(fn.estimatedCost / estimatedCost) : 0,
    }));

  const allLoops: HotLoop[] = functions
    .flatMap((fn) =>
      fn.loops.map((loop) => ({
        function: fn.name,
        functionIndex: fn.index,
        header: loop.header,
        headerIndex: loop.headerIndex,
        depth: loop.depth,
        bodyCost: loop.bodyCost,
        tripCount: loop.tripCount,
        estimatedCost: loop.estimatedCost,
      })),
    )
    .sort(
      (a, b) =>
        b.estimatedCost - a.estimatedCost ||
        a.functionIndex - b.functionIndex ||
        a.headerIndex - b.headerIndex,
    )
    .slice(0, topN)
    .map((loop, position) => ({
      rank: position + 1,
      function: loop.function,
      functionIndex: loop.functionIndex,
      header: loop.header,
      depth: loop.depth,
      bodyCost: loop.bodyCost,
      tripCount: loop.tripCount,
      estimatedCost: loop.estimatedCost,
    }));

  return {
    schema: COST_REPORT_SCHEMA,
    weights,
    topN,
    functions,
    functionCount: functions.length,
    blockCount: functions.reduce((sum, fn) => sum + fn.blocks, 0),
    instructionCount: functions.reduce((sum, fn) => sum + fn.instructions, 0),
    loopCount: functions.reduce((sum, fn) => sum + fn.loopCount, 0),
    staticCost,
    estimatedCost,
    topFunctions,
    hotLoops: allLoops,
  };
}
