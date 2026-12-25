/** Setu SIR - dead code elimination (PASS-028, OPT-003, WP-061).
 *
 * Two things go: an instruction whose result nobody reads and which has no effect, and a block no
 * path from the entry can reach. Purity is not guessed here - it comes from the table in
 * `src/sir/instructions.ts`, and an instruction whose `mayCarryEffect` is true is always kept
 * (OPT-003: "impure code must not be removed").
 *
 * ## The order of the two halves
 *
 * Unreachable blocks are removed first, then dead instructions. The order matters: a use sitting
 * in a block that is about to be deleted must not keep its definition alive. Both halves then
 * repeat to a fixpoint, because removing one instruction can make another dead - drop the only use
 * of `mul %0 = %a * %b` and `%0` becomes unused in the next round.
 *
 * ## What is kept
 *
 * An instruction is removed only when all of these hold:
 *
 *   - it is not a terminator (`isSirTerminator`), so no block is ever left without its end;
 *   - `mayCarryEffect` is false, so it is pure by the table;
 *   - no instruction of a surviving block names its result - or it has no result at all, in which
 *     case nothing can ever read it;
 *   - it is not the last instruction left in its block. A verified block ends in a terminator,
 *     which the first rule already protects; this fourth rule keeps a block that did not verify
 *     from being emptied, so the pass never turns one broken block into a differently broken one.
 *
 * ## Reachability
 *
 * The entry is the first block of the function, the same block the verifier starts from. A block's
 * successors are the block labels its instructions name. The reading of "names" is deliberately
 * loose: any word in an operand or in the type annotation that is also a block label counts as an
 * edge. That over-approximates the graph - a `phi` entry names a predecessor rather than a
 * successor, and a word that merely looks like a label counts too - and an over-approximation can
 * only keep a block that might be reachable, never delete one that is.
 *
 * ## Reading a use
 *
 * A register is used when a `%`-register token appears in an operand: `%a` in `mul %0 = %a * %b`,
 * but equally the two inside `%m[%k]`, the `%0` in a phi entry `[entry: %0,` and the `%v` inside
 * `%a.fetch_add(%v)`. The `type` field is not read for uses, because it holds a type or a label
 * (`branch %c ? bb1 : bb2`), never a value. This over-approximates too: a word in a string literal
 * that happens to look like a register keeps its definition alive, which costs an optimisation and
 * never a wrong answer.
 *
 * ## What the pass promises
 *
 * It is a pure function of its input: no IO, no clock, no state between calls, the input module is
 * never mutated, blocks and instructions keep their order, and nothing is sorted. On a module that
 * verifies the output verifies: the surviving blocks are reachable, the terminator of each is
 * still its last instruction, no removed instruction is read by anything that is left, and no
 * label a surviving block names has been dropped - a block named by a surviving block is reachable
 * by definition.
 *
 * Plan: PASS-028 (DCE), OPT-003, IR-021 ("CSE and DCE may rewrite this instruction only when it
 * is pure"), WP-061.
 */

import { isSirTerminator, mayCarryEffect } from "../sir/instructions.js";
import type { SirBlock, SirFunction, SirInstr, SirModule } from "../sir/text.js";

/** A register token inside an operand: `%0`, `%a`, `%k`. */
const REGISTER_TOKEN_RE = /%[A-Za-z0-9_]+/g;

/** A word inside an operand or a type: the shape a block label can be found in. */
const WORD_RE = /[A-Za-z0-9_.]+/g;

/** What one call of `dceFunction` did. */
export interface DceFunctionResult {
  /** The trimmed function; the input is left untouched. */
  readonly function: SirFunction;
  /** How many dead instructions were removed. */
  readonly removedInstructions: number;
  /** How many unreachable blocks were removed. */
  readonly removedBlocks: number;
}

/** What one call of `dceModule` did. */
export interface DceResult {
  /** The trimmed module; the input is left untouched. */
  readonly module: SirModule;
  /** How many dead instructions were removed across every function. */
  readonly removedInstructions: number;
  /** How many unreachable blocks were removed across every function. */
  readonly removedBlocks: number;
}

/** The registers an instruction reads, from its operands. */
function usedRegisters(instr: SirInstr): string[] {
  const out: string[] = [];
  for (const operand of instr.operands) {
    for (const token of operand.match(REGISTER_TOKEN_RE) ?? []) out.push(token);
  }
  return out;
}

/** How many times every register is read across `blocks`. */
function useCounts(blocks: readonly SirBlock[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const block of blocks) {
    for (const instr of block.instructions) {
      for (const register of usedRegisters(instr)) counts.set(register, (counts.get(register) ?? 0) + 1);
    }
  }
  return counts;
}

/** The words of a piece of operand or type text, as label candidates. */
function words(text: string): string[] {
  return text.match(WORD_RE) ?? [];
}

/** The blocks reachable from the entry (the first block), as block indices in block order. */
function reachableBlocks(blocks: readonly SirBlock[]): number[] {
  if (blocks.length === 0) return [];
  const index = new Map<string, number>();
  for (let b = 0; b < blocks.length; b += 1) {
    const block = blocks[b];
    if (block !== undefined && !index.has(block.label)) index.set(block.label, b);
  }
  const seen = new Set<number>([0]);
  const queue: number[] = [0];
  while (queue.length > 0) {
    const b = queue.shift() ?? 0;
    const block = blocks[b];
    if (block === undefined) continue;
    for (const instr of block.instructions) {
      const texts = instr.type === null ? instr.operands : [...instr.operands, instr.type];
      for (const text of texts) {
        for (const word of words(text)) {
          const target = index.get(word);
          if (target !== undefined && !seen.has(target)) {
            seen.add(target);
            queue.push(target);
          }
        }
      }
    }
  }
  return [...seen].sort((a, b) => a - b);
}

/** True when the instruction is a candidate for removal given the current use counts. */
function isDead(instr: SirInstr, counts: ReadonlyMap<string, number>): boolean {
  if (isSirTerminator(instr.opcode)) return false;
  if (mayCarryEffect(instr.opcode)) return false;
  if (instr.result === null) return true;
  return (counts.get(instr.result) ?? 0) === 0;
}

/** One round of dead-instruction removal over the blocks that survive. */
function removeDeadOnce(blocks: readonly SirBlock[]): { blocks: SirBlock[]; removed: number } {
  const counts = useCounts(blocks);
  let removed = 0;
  const out: SirBlock[] = [];
  for (const block of blocks) {
    const kept: SirInstr[] = [];
    for (const instr of block.instructions) {
      if (isDead(instr, counts)) {
        removed += 1;
        continue;
      }
      kept.push(instr);
    }
    /* Never empty a block: keep its last instruction, the terminator of a verified block. */
    if (kept.length === 0 && block.instructions.length > 0) {
      const last = block.instructions[block.instructions.length - 1];
      if (last !== undefined) {
        kept.push(last);
        removed -= 1;
      }
    }
    out.push(kept.length === block.instructions.length ? block : { label: block.label, instructions: kept });
  }
  return { blocks: out, removed };
}

/** Run DCE over one function, to a fixpoint. The input function is never mutated. */
export function dceFunction(fn: SirFunction): DceFunctionResult {
  const reachable = reachableBlocks(fn.blocks);
  const reachableSet = new Set<number>(reachable);
  let blocks: readonly SirBlock[] = fn.blocks.filter((_, b) => reachableSet.has(b));
  const removedBlocks = fn.blocks.length - blocks.length;

  let removedInstructions = 0;
  for (;;) {
    const round = removeDeadOnce(blocks);
    blocks = round.blocks;
    removedInstructions += round.removed;
    if (round.removed === 0) break;
  }

  return {
    function: { name: fn.name, params: fn.params, result: fn.result, blocks },
    removedInstructions,
    removedBlocks,
  };
}

/** Run DCE over every function of a module, in order. The input module is never mutated. */
export function dceModule(module: SirModule): DceResult {
  let removedInstructions = 0;
  let removedBlocks = 0;
  const functions: SirFunction[] = [];
  for (const fn of module.functions) {
    const done = dceFunction(fn);
    removedInstructions += done.removedInstructions;
    removedBlocks += done.removedBlocks;
    functions.push(done.function);
  }
  return { module: { functions }, removedInstructions, removedBlocks };
}
