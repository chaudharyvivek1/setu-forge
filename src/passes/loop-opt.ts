/** Setu SIR - the loop optimiser and tail-call conversion (PASS-030, OPT-006, OPT-007, WP-063).
 *
 * Two rewrites, one pass, over a SIR module:
 *
 *   - **tail-call conversion (OPT-006)** - a self-call in tail position, `call %r = %f(a, b)`
 *     followed by `return %r` as the last two instructions of a block, becomes the assignments
 *     `copy %p1 = a`, `copy %p2 = b` and `jump entry`. The recursion becomes a loop, and the call
 *     frame is never built.
 *   - **loop-invariant hoisting (OPT-007)** - a natural loop's pure invariant instruction is moved
 *     out of the loop into a preheader block that runs on every entry to the loop.
 *
 * Purity is not guessed here: it comes from the table in `src/sir/instructions.ts`, exactly as in
 * `cse.ts` and `dce.ts` (OPT-007's guard rail: "the pass runs only on instructions it can prove
 * pure"). An instruction whose `mayCarryEffect` is true is never hoisted - `add`, `div` and `rem`
 * are `trap` in that table, so they stay in the loop even when their operands are invariant.
 *
 * ## The order of the two halves
 *
 * Tail-call conversion runs first, then hoisting. That order is the useful one: the loop a tail
 * call becomes is a loop like any other, so its invariants are hoisted in the same pass. Both
 * halves are deterministic and touch only the blocks they change.
 *
 * ## What a loop is here
 *
 * The control-flow graph is read the way `cse.ts` and `dce.ts` read it: a block's successors are
 * the block labels its instructions name, wherever a label word sits in an operand or in the type
 * annotation. A `phi` is the one exception - its entries name the block's predecessors, not blocks
 * it goes to - so its operand text is not read for edges. What is left over-approximates the edges,
 * which is the safe direction: a dominator of the larger graph dominates the real one, so a back
 * edge found here is a real back edge, and a body computed here is a superset of the real body.
 *
 * A loop is found from a *back edge*: a depth-first search from the entry block (the first block,
 * the one the verifier starts from), and an edge `latch -> header` whose target is still on the
 * search stack, so `header` is an ancestor of `latch` in the search tree. Then:
 *
 *   - **natural** - `header` dominates `latch`. The loop body is `header` plus every block that
 *     reaches `latch` without passing through `header`, and the header is the loop's only entry.
 *   - **not natural** - `header` does not dominate `latch`, so some path reaches the body without
 *     entering at the header. That is a loop with more than one entry, and the pass refuses it:
 *     it reports `LOOP-OPT-MULTI-ENTRY` and rewrites nothing in that loop. A loop whose body has
 *     a block with a predecessor outside the body, or with the function's entry block in it, is
 *     refused the same way; for a natural loop that check never fires, and it is kept as the
 *     standing guard.
 *
 * ## The preheader
 *
 * Hoisted instructions need a block that runs on every path into the loop and dominates it. That
 * block is inserted immediately before the header, and the header's single outside predecessor is
 * pointed at it; the preheader ends in `jump <header>`. Two consequences are handled:
 *
 *   - a `phi` in the header that names that outside predecessor is renamed to the preheader, since
 *     the preheader is now the predecessor the phi entry describes;
 *   - a loop whose header has more than one outside predecessor, or has none and is not the entry
 *     block, is refused with `LOOP-OPT-NO-PREHEADER` rather than given a preheader that would
 *     merge two different edges (and so two different phi values) into one label.
 *
 * ## What is hoisted
 *
 * An instruction is a candidate when it is not a terminator, `mayCarryEffect` is false, it is not
 * a `phi` (a phi reads its predecessors, not a value), it writes a result, and that result is an
 * SSA temporary (`%0`, `%12`) - a named register is a binding of the source program and stays
 * where the program put it. It is *invariant* when every register its operands read is either
 * defined outside the loop or the result of an instruction already hoisted for this loop. That
 * second clause makes the pass a fixpoint: hoisting `const %7 = 2` makes `mul %8 = %7 * %n`
 * invariant, and one call hoists both, `const` first.
 *
 * Hoisting speculates: the instruction now runs on every entry to the loop, even when the block it
 * came from would not have run. That is sound for exactly the instructions the table calls pure,
 * and the table is where the pass takes purity from.
 *
 * ## What the tail call becomes
 *
 * `call %r = %f(%a, %b)` with `return %r` after it is rewritten to the parameter assignments and a
 * jump to the entry block, in the order a parallel assignment needs:
 *
 *   - a `copy` whose destination no later copy reads is emitted first, so
 *     `call %4 = %f(%3, %2)` becomes `copy %n = %3`, `copy %acc = %2`, `jump entry`;
 *   - a copy cycle (`f(%b, %a)`) is broken with a fresh register, so the swap keeps both old
 *     values: `copy %tc0 = %a`, `copy %a = %b`, `copy %b = %tc0`, `jump entry`.
 *
 * A conversion is skipped - the call stays a call - when the callee is not this function, when the
 * argument list is not one register per parameter, when the call's result is read anywhere but
 * that `return`, or when the entry block carries a `phi`: a phi there would read the parameter
 * values of the previous frame, and the copies would already have overwritten them.
 *
 * ## What the pass reports and what it promises
 *
 * Every call returns the rewritten function or module plus the records of what it did: the
 * instructions it hoisted (function, loop header, preheader label, instruction), the tail calls it
 * converted (function, block, callee, number of copies) and the refusals (code, header, latch, the
 * entry blocks, a cause and a fix). A refusal is a report, never a diagnostic: it names a loop the
 * pass chose not to rewrite.
 *
 * The pass is a pure function of its input: no IO, no clock, no state between calls, the input
 * module is never mutated, blocks and instructions keep their order, nothing is reordered, and
 * every label it invents is derived from the header's own label. The same input always gives the
 * same output, byte for byte.
 *
 * It assumes the module it is handed verifies (`verifyModule`). On a verified module the output
 * verifies too: the preheader dominates every use of what it holds, the hoisted results keep
 * their single definition, the phis it renames still name a predecessor, the rewritten terminator
 * still names a block, and the jump it writes in place of a tail call names the entry block.
 *
 * ## What it does not do
 *
 * - No loop unrolling, no strength reduction, no induction-variable analysis (OPT-005, OPT-008).
 * - `try_start` and `throw` name a handler rather than a successor; those edges are not in the
 *   graph, so a loop closed through a handler is not seen as a loop.
 * - A loop header with several outside predecessors is refused, not split (see above).
 * - The codes are this pass's own (`LOOP-OPT-*`), like the `SIR-TEXT-*` of `src/sir/text.ts`:
 *   they are not E-codes of the plan's catalogue, because this pass works on an internal artefact.
 *
 * Plan: PASS-030 (loop optimiser), OPT-006 (tail call to loop), OPT-007 (loop-invariant
 * hoisting), IR-002 (copy), IR-015 (return), IR-016 (jump), IR-017 (branch), IR-020 (phi),
 * WP-063.
 */

import { isSirTerminator, mayCarryEffect } from "../sir/instructions.js";
import type { SirBlock, SirFunction, SirInstr, SirModule } from "../sir/text.js";

/** A register token inside an operand: `%0`, `%a`, `%k`. */
const REGISTER_TOKEN_RE = /%[A-Za-z0-9_]+/g;

/** A word inside an operand or a type: the shape a block label can be found in. */
const WORD_RE = /[A-Za-z0-9_.]+/g;

/** An SSA temporary: the only kind of result this pass hoists. */
const TEMP_RE = /^%[0-9]+$/;

/** A register, as `call` arguments are written. */
const REGISTER_RE = /^%[A-Za-z0-9_]+$/;

/** The operand text of a `call`: `%f(%a, %b)` or `f(%a, %b)`. */
const CALLEE_RE = /^(%?[A-Za-z_][A-Za-z0-9_.]*)\((.*)\)$/;

/** The codes this pass reports. SIR-layer codes, not E-codes of the plan's catalogue. */
export type LoopOptRefusalCode = "LOOP-OPT-MULTI-ENTRY" | "LOOP-OPT-NO-PREHEADER";

/** The title of each refusal code. */
export const LOOP_OPT_REFUSAL_TITLES: Readonly<Record<LoopOptRefusalCode, string>> = {
  "LOOP-OPT-MULTI-ENTRY": "loop has more than one entry",
  "LOOP-OPT-NO-PREHEADER": "loop has no single preheader edge",
};

/** One loop-invariant instruction moved into a preheader. */
export interface LoopOptHoist {
  /** The function name, or `null` for an anonymous fragment. */
  readonly fn: string | null;
  /** The label of the loop header the instruction left. */
  readonly header: string;
  /** The label of the preheader the instruction now sits in. */
  readonly preheader: string;
  /** The instruction, as it was written in the loop. */
  readonly instruction: SirInstr;
}

/** One self-tail-call turned into a loop back edge. */
export interface LoopOptTailCall {
  /** The function name. */
  readonly fn: string | null;
  /** The block the call was in. */
  readonly block: string;
  /** The callee as the call wrote it, e.g. `%fact`. */
  readonly callee: string;
  /** How many `copy` instructions were written to assign the parameters. */
  readonly copies: number;
}

/** A loop the pass chose not to rewrite, with the reason. */
export interface LoopOptRefusal {
  /** The stable code: `LOOP-OPT-MULTI-ENTRY` or `LOOP-OPT-NO-PREHEADER`. */
  readonly code: LoopOptRefusalCode;
  /** The title of the code. */
  readonly title: string;
  /** The function name, or `null` for an anonymous fragment. */
  readonly fn: string | null;
  /** The label of the loop header. */
  readonly header: string;
  /** The label of the block whose edge closes the loop. */
  readonly latch: string;
  /** The labels of the blocks the loop can be entered at, in block order. */
  readonly entries: readonly string[];
  /** What the pass saw. */
  readonly cause: string;
  /** What to write instead. */
  readonly fix: string;
}

/** What one call of `loopOptFunction` did. */
export interface LoopOptFunctionResult {
  /** The rewritten function; the input is left untouched. */
  readonly function: SirFunction;
  /** The instructions that were hoisted, in the order they were moved. */
  readonly hoisted: readonly LoopOptHoist[];
  /** The tail calls that were converted, in block order. */
  readonly tailCalls: readonly LoopOptTailCall[];
  /** The loops that were refused, one record per loop. */
  readonly refusals: readonly LoopOptRefusal[];
}

/** What one call of `loopOptModule` did. */
export interface LoopOptResult {
  /** The rewritten module; the input is left untouched. */
  readonly module: SirModule;
  /** Every hoist across the functions, in function order. */
  readonly hoisted: readonly LoopOptHoist[];
  /** Every converted tail call across the functions, in function order. */
  readonly tailCalls: readonly LoopOptTailCall[];
  /** Every refusal across the functions, in function order. */
  readonly refusals: readonly LoopOptRefusal[];
}

/* ------------------------------------------------------------- the graph */

/** The control-flow graph of a function's blocks, by block index. */
interface Cfg {
  /** Per block, the indices of the blocks it names, in the order it names them. */
  readonly successors: readonly (readonly number[])[];
  /** Per block, the indices of the blocks that name it, in block order. */
  readonly predecessors: readonly (readonly number[])[];
}

/** The registers an instruction reads, from its operands. */
function usedRegisters(instr: SirInstr): string[] {
  const out: string[] = [];
  for (const operand of instr.operands) {
    for (const token of operand.match(REGISTER_TOKEN_RE) ?? []) out.push(token);
  }
  return out;
}

/** The words of a piece of operand or type text, as label candidates. */
function words(text: string): string[] {
  return text.match(WORD_RE) ?? [];
}

/** Build the control-flow graph of `blocks`, reading edges the way `cse.ts` and `dce.ts` do. */
function buildCfg(blocks: readonly SirBlock[]): Cfg {
  const index = new Map<string, number>();
  for (let b = 0; b < blocks.length; b += 1) {
    const block = blocks[b];
    if (block !== undefined && !index.has(block.label)) index.set(block.label, b);
  }
  const successors: number[][] = blocks.map(() => []);
  const predecessors: number[][] = blocks.map(() => []);
  for (let b = 0; b < blocks.length; b += 1) {
    const block = blocks[b];
    const out = successors[b];
    if (block === undefined || out === undefined) continue;
    for (const instr of block.instructions) {
      /* A `phi` names the predecessors of its own block, not blocks it goes to, so its operand
       * text is not read for edges: `[entry: %0, body: %6]` would otherwise say the block goes
       * to `entry` and `body`. Every real edge is named by the predecessor's own instruction. */
      if (instr.opcode === "phi") continue;
      const texts = instr.type === null ? instr.operands : [...instr.operands, instr.type];
      for (const text of texts) {
        for (const word of words(text)) {
          const target = index.get(word);
          /* A self edge is kept: `branch %c ? loop : done` inside `loop` is how a loop that
           * closes on itself is written. */
          if (target === undefined || out.includes(target)) continue;
          out.push(target);
        }
      }
    }
  }
  for (let b = 0; b < blocks.length; b += 1) {
    for (const s of successors[b] ?? []) {
      const into = predecessors[s];
      if (into !== undefined && !into.includes(b)) into.push(b);
    }
  }
  return { successors, predecessors };
}

/** The dominator set of every block, over the entry block 0. */
function dominators(cfg: Cfg, count: number): Set<number>[] {
  const all = new Set<number>();
  for (let i = 0; i < count; i += 1) all.add(i);
  const dom: Set<number>[] = [];
  for (let i = 0; i < count; i += 1) dom.push(new Set(all));
  if (count > 0) dom[0] = new Set<number>([0]);
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = 1; b < count; b += 1) {
      const preds = cfg.predecessors[b] ?? [];
      const next = new Set<number>();
      if (preds.length > 0) {
        const first = dom[preds[0] ?? 0];
        if (first !== undefined) for (const d of first) next.add(d);
        for (let k = 1; k < preds.length; k += 1) {
          const other = dom[preds[k] ?? 0];
          if (other === undefined) continue;
          for (const d of [...next]) if (!other.has(d)) next.delete(d);
        }
      }
      next.add(b);
      const cur = dom[b];
      if (cur === undefined || next.size !== cur.size || [...next].some((d) => !cur.has(d))) {
        dom[b] = next;
        changed = true;
      }
    }
  }
  return dom;
}

/** An edge that closes a loop: `latch` names `header`, which is an ancestor of it in the search. */
interface BackEdge {
  /** The block whose edge goes back, e.g. the loop's last block. */
  readonly latch: number;
  /** The block the edge goes back to. */
  readonly header: number;
}

/** The back edges of the graph, in the order a depth-first search from block 0 meets them. */
function backEdges(cfg: Cfg, count: number): BackEdge[] {
  /** 0 = not seen, 1 = on the search stack, 2 = finished. */
  const state: number[] = [];
  for (let i = 0; i < count; i += 1) state.push(0);
  const out: BackEdge[] = [];
  for (let root = 0; root < count; root += 1) {
    if (state[root] !== 0) continue;
    state[root] = 1;
    const stack: { block: number; next: number }[] = [{ block: root, next: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top === undefined) break;
      const succs = cfg.successors[top.block] ?? [];
      if (top.next < succs.length) {
        const target = succs[top.next] ?? 0;
        top.next += 1;
        const seen = state[target] ?? 0;
        if (seen === 1) out.push({ latch: top.block, header: target });
        else if (seen === 0) {
          state[target] = 1;
          stack.push({ block: target, next: 0 });
        }
      } else {
        state[top.block] = 2;
        stack.pop();
      }
    }
  }
  return out;
}

/** The blocks of the loop closed by `latch -> header`: the header and every block that reaches
 *  the latch without passing through the header. */
function loopBody(header: number, latch: number, cfg: Cfg): Set<number> {
  const body = new Set<number>();
  if (header === latch) {
    body.add(header);
    return body;
  }
  body.add(latch);
  const stack: number[] = [latch];
  while (stack.length > 0) {
    const b = stack.pop();
    if (b === undefined) continue;
    for (const p of cfg.predecessors[b] ?? []) {
      if (p === header || body.has(p)) continue;
      body.add(p);
      stack.push(p);
    }
  }
  body.add(header);
  return body;
}

/** The blocks of `body` the loop can be entered at, in block order. */
function loopEntries(body: ReadonlySet<number>, cfg: Cfg): number[] {
  const out: number[] = [];
  for (const b of [...body].sort((x, y) => x - y)) {
    if (b === 0) {
      out.push(b);
      continue;
    }
    if ((cfg.predecessors[b] ?? []).some((p) => !body.has(p))) out.push(b);
  }
  return out;
}

/* ------------------------------------------------------------ the preheader */

/** Replace `from` with `to` wherever it appears as a whole word. */
function replaceWord(text: string, from: string, to: string): string {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![A-Za-z0-9_.%])${escaped}(?![A-Za-z0-9_.])`, "g");
  return text.replace(re, () => to);
}

/** A block with every label `from` in its terminator rewritten to `to`. */
function rewriteTerminatorLabels(block: SirBlock, from: string, to: string): SirBlock {
  let changed = false;
  const instructions = block.instructions.map((instr) => {
    if (!isSirTerminator(instr.opcode)) return instr;
    const operands = instr.operands.map((operand) => replaceWord(operand, from, to));
    const type = instr.type === null ? null : replaceWord(instr.type, from, to);
    const same = type === instr.type && operands.every((o, i) => o === instr.operands[i]);
    if (same) return instr;
    changed = true;
    return { opcode: instr.opcode, result: instr.result, operands, type };
  });
  return changed ? { label: block.label, instructions } : block;
}

/** A block with every `phi` entry that names the predecessor `from` renamed to `to`. */
function renamePhiPredecessor(block: SirBlock, from: string, to: string): SirBlock {
  let changed = false;
  const instructions = block.instructions.map((instr) => {
    if (instr.opcode !== "phi") return instr;
    const operands = instr.operands.map((operand) => replaceWord(operand, from, to));
    if (operands.every((o, i) => o === instr.operands[i])) return instr;
    changed = true;
    return { opcode: instr.opcode, result: instr.result, operands, type: instr.type };
  });
  return changed ? { label: block.label, instructions } : block;
}

/** A label derived from `base` that no block of `taken` uses yet. */
function freshLabel(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 1; ; n += 1) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/* ------------------------------------------------------------- hoisting */

/** One instruction the pass will move, by the place it holds now. */
interface Invariant {
  /** The index of the block it is in. */
  readonly block: number;
  /** Its index in that block's instruction list. */
  readonly index: number;
  /** The instruction itself. */
  readonly instr: SirInstr;
}

/** True when the instruction may be moved out of a loop at all. */
function isHoistCandidate(instr: SirInstr): boolean {
  if (instr.result === null) return false;
  if (!TEMP_RE.test(instr.result)) return false;
  if (isSirTerminator(instr.opcode)) return false;
  if (instr.opcode === "phi") return false;
  return !mayCarryEffect(instr.opcode);
}

/** The loop-invariant instructions of `body`, in the order they should be hoisted.
 *
 * The fixpoint is what makes a chain hoistable: `const %7 = 2` leaves first, and then
 * `mul %8 = %7 * %n` has no operand left that the loop defines. */
function invariantInstructions(blocks: readonly SirBlock[], body: ReadonlySet<number>): Invariant[] {
  const loopDefined = new Set<string>();
  for (const b of body) {
    const block = blocks[b];
    if (block === undefined) continue;
    for (const instr of block.instructions) {
      if (instr.result !== null) loopDefined.add(instr.result);
    }
  }
  const order = [...body].sort((x, y) => x - y);
  const out: Invariant[] = [];
  const hoisted = new Set<string>();
  const taken = new Set<string>();
  let progress = true;
  while (progress) {
    progress = false;
    for (const b of order) {
      const block = blocks[b];
      if (block === undefined) continue;
      for (let i = 0; i < block.instructions.length; i += 1) {
        const key = `${b}\u0000${i}`;
        if (taken.has(key)) continue;
        const instr = block.instructions[i];
        if (instr === undefined || instr.result === null) continue;
        if (!isHoistCandidate(instr)) continue;
        const used = usedRegisters(instr);
        if (used.some((r) => loopDefined.has(r) && !hoisted.has(r))) continue;
        hoisted.add(instr.result);
        taken.add(key);
        out.push({ block: b, index: i, instr });
        progress = true;
      }
    }
  }
  return out;
}

/** Move `invariants` into a preheader inserted before the header, pointing the single outside
 *  predecessor at it. The input blocks are never mutated. */
function withPreheader(
  blocks: readonly SirBlock[],
  header: number,
  outside: number,
  invariants: readonly Invariant[],
): { blocks: SirBlock[]; label: string } {
  const headerBlock = blocks[header];
  if (headerBlock === undefined) return { blocks: [...blocks], label: "" };
  /* `outside` is -1 when the header is the entry block: nothing points at it from outside. */
  const outsideBlock = outside >= 0 ? blocks[outside] : undefined;
  const labels = new Set<string>();
  for (const block of blocks) labels.add(block.label);
  const label = freshLabel(`${headerBlock.label}.preheader`, labels);

  const drop = new Map<number, Set<number>>();
  for (const inv of invariants) {
    const set = drop.get(inv.block) ?? new Set<number>();
    set.add(inv.index);
    drop.set(inv.block, set);
  }

  const jump: SirInstr = { opcode: "jump", result: null, operands: [headerBlock.label], type: null };
  const preheader: SirBlock = { label, instructions: [...invariants.map((inv) => inv.instr), jump] };

  const out: SirBlock[] = [];
  for (let b = 0; b < blocks.length; b += 1) {
    if (b === header) out.push(preheader);
    const block = blocks[b];
    if (block === undefined) continue;
    let next = block;
    if (b === outside && outsideBlock !== undefined) {
      next = rewriteTerminatorLabels(next, headerBlock.label, label);
    }
    if (b === header && outsideBlock !== undefined) {
      next = renamePhiPredecessor(next, outsideBlock.label, label);
    }
    const dropped = drop.get(b);
    if (dropped !== undefined && dropped.size > 0) {
      next = {
        label: next.label,
        instructions: next.instructions.filter((_, i) => !dropped.has(i)),
      };
    }
    out.push(next);
  }
  return { blocks: out, label };
}

/* -------------------------------------------------------- tail calls */

/** One `dest = src` parameter assignment of a converted tail call. */
interface Copy {
  readonly dest: string;
  readonly src: string;
}

/** Split an argument list on the commas that sit at the top level. */
function splitArgs(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  const last = current.trim();
  if (last.length > 0) out.push(last);
  return out.filter((item) => item.length > 0);
}

/** Order a set of parameter assignments so that no assignment reads a register an earlier one
 *  wrote; a cycle is broken with a fresh register. */
function sequenceCopies(pairs: readonly Copy[], fresh: () => string): Copy[] {
  const pending: { dest: string; src: string }[] = pairs
    .filter((p) => p.dest !== p.src)
    .map((p) => ({ dest: p.dest, src: p.src }));
  const out: Copy[] = [];
  while (pending.length > 0) {
    let pick = -1;
    for (let i = 0; i < pending.length; i += 1) {
      const candidate = pending[i];
      if (candidate === undefined) continue;
      const read = pending.some((other, j) => j !== i && other.src === candidate.dest);
      if (!read) {
        pick = i;
        break;
      }
    }
    if (pick === -1) {
      const first = pending[0];
      if (first === undefined) break;
      const temp = fresh();
      out.push({ dest: temp, src: first.dest });
      for (const other of pending) {
        if (other.src === first.dest) other.src = temp;
      }
      continue;
    }
    const chosen = pending[pick];
    if (chosen === undefined) break;
    out.push(chosen);
    pending.splice(pick, 1);
  }
  return out;
}

/** The instructions of one converted tail call: the parameter assignments and the back jump. */
function tailCallInstructions(copies: readonly Copy[], entryLabel: string): SirInstr[] {
  const out: SirInstr[] = [];
  for (const copy of copies) {
    out.push({ opcode: "copy", result: copy.dest, operands: [copy.src], type: null });
  }
  out.push({ opcode: "jump", result: null, operands: [entryLabel], type: null });
  return out;
}

/** What converting the tail calls of one function did. */
interface TailCallConversion {
  readonly blocks: readonly SirBlock[];
  readonly records: readonly LoopOptTailCall[];
}

/** Convert every self-tail-call of `fn`, block by block. The input blocks are never mutated. */
function convertTailCalls(fn: SirFunction, blocks: readonly SirBlock[]): TailCallConversion {
  const entry = blocks[0];
  if (fn.name === null || entry === undefined) return { blocks, records: [] };
  /* A phi in the entry block reads the values of the previous frame, which the copies of a
   * converted call would already have overwritten; leave the function alone. */
  if (entry.instructions.some((instr) => instr.opcode === "phi")) return { blocks, records: [] };

  const name = fn.name;
  const registers = new Set<string>();
  for (const block of blocks) {
    for (const instr of block.instructions) {
      for (const r of usedRegisters(instr)) registers.add(r);
      if (instr.result !== null) registers.add(instr.result);
    }
  }
  for (const param of fn.params) registers.add(param.name);
  let counter = 0;
  const fresh = (): string => {
    for (;;) {
      const candidate = `%tc${counter}`;
      counter += 1;
      if (!registers.has(candidate)) {
        registers.add(candidate);
        return candidate;
      }
    }
  };

  /* How often each register is read across the whole function. */
  const uses = new Map<string, number>();
  for (const block of blocks) {
    for (const instr of block.instructions) {
      for (const r of usedRegisters(instr)) uses.set(r, (uses.get(r) ?? 0) + 1);
    }
  }

  const out: SirBlock[] = [];
  const records: LoopOptTailCall[] = [];
  for (const block of blocks) {
    const n = block.instructions.length;
    const ret = n >= 2 ? block.instructions[n - 1] : undefined;
    const call = n >= 2 ? block.instructions[n - 2] : undefined;
    if (ret === undefined || call === undefined || ret.opcode !== "return" || call.opcode !== "call") {
      out.push(block);
      continue;
    }
    if (call.result === null || ret.operands.length !== 1 || ret.operands[0] !== call.result) {
      out.push(block);
      continue;
    }
    const m = CALLEE_RE.exec(call.operands.join(" "));
    const callee = m?.[1];
    const argText = m?.[2];
    if (callee === undefined || argText === undefined) {
      out.push(block);
      continue;
    }
    if (callee.replace(/^%/, "") !== name) {
      out.push(block);
      continue;
    }
    const args = splitArgs(argText);
    if (args.length !== fn.params.length || !args.every((arg) => REGISTER_RE.test(arg))) {
      out.push(block);
      continue;
    }
    /* The result of the call may be read by the return and by nothing else. */
    if ((uses.get(call.result) ?? 0) !== 1) {
      out.push(block);
      continue;
    }
    const pairs: Copy[] = [];
    for (let k = 0; k < fn.params.length; k += 1) {
      const param = fn.params[k];
      const arg = args[k];
      if (param === undefined || arg === undefined) continue;
      pairs.push({ dest: param.name, src: arg });
    }
    const copies = sequenceCopies(pairs, fresh);
    const instructions = [
      ...block.instructions.slice(0, n - 2),
      ...tailCallInstructions(copies, entry.label),
    ];
    out.push({ label: block.label, instructions });
    records.push({ fn: name, block: block.label, callee, copies: copies.length });
  }
  return { blocks: out, records };
}

/* --------------------------------------------------------------- the pass */

/** The refusal a loop with more than one entry is reported with. */
function multiEntryRefusal(
  fnName: string | null,
  header: string,
  latch: string,
  entries: readonly string[],
  natural: boolean,
): LoopOptRefusal {
  const list = entries.map((e) => `\`${e}\``).join(", ");
  const cause = natural
    ? `The loop at \`${header}\` closed by \`${latch}\` has ${entries.length} blocks its body can be entered at: ${list}.`
    : `The header \`${header}\` does not dominate the latch \`${latch}\`, so a path reaches the body without entering at the header; the body can be entered at: ${list}.`;
  return {
    code: "LOOP-OPT-MULTI-ENTRY",
    title: LOOP_OPT_REFUSAL_TITLES["LOOP-OPT-MULTI-ENTRY"],
    fn: fnName,
    header,
    latch,
    entries,
    cause,
    fix: "Rewrite the loop so every path into it enters at one header block.",
  };
}

/** The refusal a loop that cannot be given a preheader is reported with. */
function noPreheaderRefusal(
  fnName: string | null,
  header: string,
  latch: string,
  entries: readonly string[],
  outsideCount: number,
): LoopOptRefusal {
  return {
    code: "LOOP-OPT-NO-PREHEADER",
    title: LOOP_OPT_REFUSAL_TITLES["LOOP-OPT-NO-PREHEADER"],
    fn: fnName,
    header,
    latch,
    entries,
    cause: `The loop at \`${header}\` closed by \`${latch}\` has ${outsideCount} edges into its header from outside the loop.`,
    fix: "Merge the edges into the header into one block that jumps to it.",
  };
}

/** Run the loop optimiser over one function: tail calls first, then invariant hoisting. */
export function loopOptFunction(fn: SirFunction): LoopOptFunctionResult {
  const hoisted: LoopOptHoist[] = [];
  const refusals: LoopOptRefusal[] = [];
  const refused = new Set<string>();

  /* 1. Tail-call conversion. */
  const converted = convertTailCalls(fn, fn.blocks);
  let blocks: readonly SirBlock[] = converted.blocks;
  const tailCalls: LoopOptTailCall[] = [...converted.records];

  /* 2. Invariant hoisting, one loop per round, to a fixpoint. Every round that hoists something
   *    moves an instruction out of a loop, so the round count is bounded; the bound is the
   *    safety net, not the reason the loop ends. */
  let instructions = 0;
  for (const block of blocks) instructions += block.instructions.length;
  const limit = instructions * instructions + instructions + 16;

  for (let round = 0; round <= limit; round += 1) {
    const cfg = buildCfg(blocks);
    const dom = dominators(cfg, blocks.length);
    let changed = false;
    for (const edge of backEdges(cfg, blocks.length)) {
      const headerBlock = blocks[edge.header];
      const latchBlock = blocks[edge.latch];
      if (headerBlock === undefined || latchBlock === undefined) continue;
      const body = loopBody(edge.header, edge.latch, cfg);
      const entries = loopEntries(body, cfg).map((b) => blocks[b]?.label ?? "");
      const natural = edge.header === edge.latch || (dom[edge.latch]?.has(edge.header) ?? false);

      if (!natural || entries.length !== 1) {
        const key = `multi\u0000${edge.header}\u0000${edge.latch}`;
        if (!refused.has(key)) {
          refused.add(key);
          refusals.push(multiEntryRefusal(fn.name, headerBlock.label, latchBlock.label, entries, natural));
        }
        continue;
      }

      const invariants = invariantInstructions(blocks, body);
      if (invariants.length === 0) continue;

      const outside = (cfg.predecessors[edge.header] ?? []).filter((p) => !body.has(p));
      if (outside.length > 1 || (outside.length === 0 && edge.header !== 0)) {
        const key = `preheader\u0000${edge.header}\u0000${edge.latch}`;
        if (!refused.has(key)) {
          refused.add(key);
          refusals.push(
            noPreheaderRefusal(fn.name, headerBlock.label, latchBlock.label, entries, outside.length),
          );
        }
        continue;
      }

      const outsideIndex = outside[0] ?? -1;
      const built = withPreheader(blocks, edge.header, outsideIndex, invariants);
      if (built.label.length === 0) continue;
      blocks = built.blocks;
      for (const inv of invariants) {
        hoisted.push({
          fn: fn.name,
          header: headerBlock.label,
          preheader: built.label,
          instruction: inv.instr,
        });
      }
      changed = true;
      break;
    }
    if (!changed) break;
  }

  return {
    function: { name: fn.name, params: fn.params, result: fn.result, blocks },
    hoisted,
    tailCalls,
    refusals,
  };
}

/** Run the loop optimiser over every function of a module, in order. The input is never mutated. */
export function loopOptModule(module: SirModule): LoopOptResult {
  const functions: SirFunction[] = [];
  const hoisted: LoopOptHoist[] = [];
  const tailCalls: LoopOptTailCall[] = [];
  const refusals: LoopOptRefusal[] = [];
  for (const fn of module.functions) {
    const done = loopOptFunction(fn);
    functions.push(done.function);
    hoisted.push(...done.hoisted);
    tailCalls.push(...done.tailCalls);
    refusals.push(...done.refusals);
  }
  return { module: { functions }, hoisted, tailCalls, refusals };
}
