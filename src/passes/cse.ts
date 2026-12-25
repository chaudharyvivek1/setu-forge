/** Setu SIR - common subexpression elimination (PASS-027, OPT-004, WP-061).
 *
 * Two instructions compute the same value when they carry the same opcode and the same operands.
 * CSE keeps the first and points every use of the second at the first result: the second
 * instruction is removed and the registers it fed are rewritten. Purity is not guessed here - it
 * comes from the table in `src/sir/instructions.ts`, and an instruction whose `mayCarryEffect` is
 * true is never merged (its page says so, and OPT-004 makes it a guard rail).
 *
 * ## What counts as the same expression
 *
 * The key is the opcode and the operand text, joined with a separator that cannot appear in an
 * operand: `mul\u0000%a * %b`. The type annotation is deliberately left out - for a verified
 * module the result type of an instruction follows from its opcode (SIR-E005), so two instructions
 * with the same opcode and operands carry the same type, and leaving it out lets a `: int` on one
 * line merge with an unannotated twin.
 *
 * An instruction is a *candidate* when all three hold:
 *
 *   - it is not a terminator (a terminator has no result to reuse, and CSE never removes one);
 *   - `mayCarryEffect` is false, so the instruction is pure by the table;
 *   - it writes a result (`result !== null`).
 *
 * ## Same block or dominating
 *
 * Availability is the classic must-analysis over the control-flow graph: an expression is
 * available on entry to a block when every predecessor block ends with it available, mapped to the
 * *same* register. The analysis is a fixpoint that starts from the empty map everywhere, so a
 * block with no predecessor (the entry, or an unreachable block) has nothing available and nothing
 * is ever assumed. Because a SIR register is defined once (SIR-E009), the register that carries a
 * key can only be the result of one instruction in one block; a key therefore survives the
 * intersection of two predecessors only when a single instruction computes it on every path, that
 * is, in a block that dominates - or earlier in the same block. So the one analysis covers both
 * cases the pass is allowed to rewrite, and never reaches across two different blocks that each
 * compute the expression on their own path.
 *
 * Within a block the scan runs in order, so `mul %1 = %a * %b` after `mul %0 = %a * %b` merges,
 * and the register a merge frees is never offered as a result itself.
 *
 * ## Rewriting
 *
 * Every kept instruction has its operands rewritten: a `%`-register token that names a merged
 * result is replaced by the register that replaces it, resolved through chains (`%2 -> %1 -> %0`).
 * Tokens are rewritten one at a time, so a compound operand keeps its shape: `%m[%k]`, a phi entry
 * `[entry: %0,` and a call `%f(%a, %b)` are all rewritten in place, and the `type` field - which
 * holds a label in `branch %c ? bb1 : bb2`, not a value - is left alone.
 *
 * A rewrite can expose a new pair (rewriting `%2` to `%1` may make `%3 = %2 * %b` identical to
 * `%1 * %b`), so one call runs the analysis to a fixpoint: each round that merged something is
 * followed by another round, and a round that merges nothing ends the pass. Every round removes at
 * least one instruction, so the loop always terminates.
 *
 * ## What the pass assumes and what it promises
 *
 * The pass is a pure function of its input: no IO, no clock, no state between calls, and the input
 * module is never mutated. The same module always gives the same module back, byte for byte - the
 * blocks stay in order, the instructions of a block stay in order, and nothing is sorted.
 *
 * It assumes the module it is handed verifies. On a verified module the output verifies too: a
 * merged instruction is dropped together with its definition, its uses are dominated by the
 * definition that replaces it (dominance is transitive, and the replacing definition dominates the
 * dropped one), and no register is left undefined. A module that does not verify - an operand used
 * before its definition, a register defined twice - is not repaired here; run `verifyModule` on it
 * instead.
 *
 * Plan: PASS-027 (CSE), OPT-004, IR-021 ("CSE and DCE may rewrite this instruction only when it
 * is pure"), WP-061.
 */

import { isSirTerminator, mayCarryEffect } from "../sir/instructions.js";
import type { SirBlock, SirFunction, SirInstr, SirModule } from "../sir/text.js";

/** The separator between the opcode and the operands in an expression key; never in an operand. */
const KEY_SEP = "\u0000";

/** A register token inside an operand: `%0`, `%a`, `%k`. */
const REGISTER_TOKEN_RE = /%[A-Za-z0-9_]+/g;

/** A word inside an operand or a type: the shape a block label can be found in. */
const WORD_RE = /[A-Za-z0-9_.]+/g;

/** What one call of `cseFunction` did. */
export interface CseFunctionResult {
  /** The rewritten function; the input is left untouched. */
  readonly function: SirFunction;
  /** How many instructions were dropped because their expression was already computed. */
  readonly merged: number;
  /** How many operand register tokens were pointed at the earlier result. */
  readonly operandsRewritten: number;
}

/** What one call of `cseModule` did. */
export interface CseResult {
  /** The rewritten module; the input is left untouched. */
  readonly module: SirModule;
  /** How many instructions were dropped across every function. */
  readonly merged: number;
  /** How many operand register tokens were rewritten across every function. */
  readonly operandsRewritten: number;
}

/** An expression key to the register that holds it. */
type Availability = ReadonlyMap<string, string>;

/** The key of an instruction that CSE may merge, or `null` when the instruction is not a candidate.
 *
 * The three conditions are the pass's whole purity rule: no terminator, no effect, a result. */
function candidateKey(instr: SirInstr): string | null {
  if (instr.result === null) return null;
  if (isSirTerminator(instr.opcode)) return null;
  if (mayCarryEffect(instr.opcode)) return null;
  return `${instr.opcode}${KEY_SEP}${instr.operands.join(" ")}`;
}

/** The words of a piece of operand or type text, as label candidates. */
function words(text: string): string[] {
  return text.match(WORD_RE) ?? [];
}

/** The labels a block's instructions name, in order and without repeats.
 *
 * This is a deliberately loose reading of the operands: any word that is also a block label
 * counts, wherever it sits in the line. It over-approximates the edges of the graph (a `phi`
 * entry names a predecessor, a word that happens to be a label in a type annotation names a
 * block that is not really a successor), which only makes availability smaller - never larger -
 * and so can only make the pass merge less, not more. */
function namedLabels(block: SirBlock, labels: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const add = (text: string): void => {
    for (const word of words(text)) {
      if (labels.has(word) && !out.includes(word)) out.push(word);
    }
  };
  for (const instr of block.instructions) {
    for (const operand of instr.operands) add(operand);
    if (instr.type !== null) add(instr.type);
  }
  return out;
}

/** The block indices a block may go to, missing labels dropped and repeats removed. */
function successorsOf(block: SirBlock, labels: ReadonlySet<string>, index: ReadonlyMap<string, number>): number[] {
  const out: number[] = [];
  for (const label of namedLabels(block, labels)) {
    const target = index.get(label);
    if (target !== undefined && !out.includes(target)) out.push(target);
  }
  return out;
}

/** The predecessors of every block, in block order. */
function predecessorsOf(blocks: readonly SirBlock[], successors: readonly (readonly number[])[]): number[][] {
  const preds: number[][] = blocks.map(() => []);
  for (let b = 0; b < blocks.length; b += 1) {
    for (const target of successors[b] ?? []) {
      const list = preds[target];
      if (list !== undefined && !list.includes(b)) list.push(b);
    }
  }
  return preds;
}

/** Two availability maps are equal when they hold the same keys to the same registers. */
function sameAvailability(a: Availability, b: Availability): boolean {
  if (a.size !== b.size) return false;
  for (const [key, reg] of a) if (b.get(key) !== reg) return false;
  return true;
}

/** The expressions available on entry to every block: the fixpoint of the must-analysis. */
function availabilityOnEntry(blocks: readonly SirBlock[]): Availability[] {
  const count = blocks.length;
  const labels = new Set<string>();
  for (const block of blocks) labels.add(block.label);
  const index = new Map<string, number>();
  for (let b = 0; b < count; b += 1) {
    const block = blocks[b];
    if (block !== undefined && !index.has(block.label)) index.set(block.label, b);
  }
  const successors = blocks.map((block) => successorsOf(block, labels, index));
  const preds = predecessorsOf(blocks, successors);

  const entry: Availability[] = blocks.map(() => new Map<string, string>());
  const exit: Map<string, string>[] = blocks.map(() => new Map<string, string>());
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = 0; b < count; b += 1) {
      const block = blocks[b];
      if (block === undefined) continue;
      let next: Map<string, string>;
      const blockPreds = preds[b] ?? [];
      if (b === 0 || blockPreds.length === 0) {
        /* The entry has nothing available, and a block no path reaches proves nothing. */
        next = new Map<string, string>();
      } else {
        next = new Map<string, string>(exit[blockPreds[0] ?? 0] ?? new Map<string, string>());
        for (const pred of blockPreds.slice(1)) {
          const other = exit[pred] ?? new Map<string, string>();
          for (const [key, reg] of [...next]) if (other.get(key) !== reg) next.delete(key);
        }
      }
      if (!sameAvailability(entry[b] ?? new Map<string, string>(), next)) {
        entry[b] = next;
        changed = true;
      }
      const out = new Map<string, string>(next);
      for (const instr of block.instructions) {
        const key = candidateKey(instr);
        if (key === null || instr.result === null) continue;
        if (!out.has(key)) out.set(key, instr.result);
      }
      if (!sameAvailability(exit[b] ?? new Map<string, string>(), out)) {
        exit[b] = out;
        changed = true;
      }
    }
  }
  return entry;
}

/** Follow a chain of replacements to the register that finally holds the value. */
function resolveRegister(register: string, subst: ReadonlyMap<string, string>): string {
  let current = register;
  const seen = new Set<string>([current]);
  for (;;) {
    const next = subst.get(current);
    if (next === undefined || seen.has(next)) return current;
    seen.add(next);
    current = next;
  }
}

/** Rewrite one instruction's operand registers through `subst`, counting the tokens changed. */
function rewriteInstr(instr: SirInstr, subst: ReadonlyMap<string, string>, onRewrite: () => void): SirInstr {
  let touched = false;
  const operands = instr.operands.map((operand) =>
    operand.replace(REGISTER_TOKEN_RE, (token) => {
      const target = resolveRegister(token, subst);
      if (target === token) return token;
      touched = true;
      onRewrite();
      return target;
    }),
  );
  return touched ? { opcode: instr.opcode, result: instr.result, operands, type: instr.type } : instr;
}

/** One round of CSE over a function: the merged map, the kept instructions and the counts. */
function cseRound(fn: SirFunction): {
  blocks: SirBlock[];
  merged: number;
  operandsRewritten: number;
} {
  const blocks = fn.blocks;
  const entry = availabilityOnEntry(blocks);
  const subst = new Map<string, string>();
  const keptPerBlock: SirInstr[][] = [];
  let merged = 0;

  for (let b = 0; b < blocks.length; b += 1) {
    const block = blocks[b];
    if (block === undefined) continue;
    const available = new Map<string, string>(entry[b] ?? new Map<string, string>());
    const kept: SirInstr[] = [];
    for (const instr of block.instructions) {
      const key = candidateKey(instr);
      if (key !== null && instr.result !== null) {
        const existing = available.get(key);
        if (existing !== undefined && existing !== instr.result) {
          /* The same expression is already computed; this instruction is dropped and its result
           * is replaced everywhere by the one that came first. */
          subst.set(instr.result, existing);
          merged += 1;
          continue;
        }
        if (existing === undefined) available.set(key, instr.result);
      }
      kept.push(instr);
    }
    keptPerBlock.push(kept);
  }

  let operandsRewritten = 0;
  const rewritten: SirBlock[] = [];
  for (let b = 0; b < blocks.length; b += 1) {
    const block = blocks[b];
    if (block === undefined) continue;
    const instructions = (keptPerBlock[b] ?? []).map((instr) =>
      rewriteInstr(instr, subst, () => {
        operandsRewritten += 1;
      }),
    );
    rewritten.push({ label: block.label, instructions });
  }
  return { blocks: rewritten, merged, operandsRewritten };
}

/** Run CSE over one function, to a fixpoint. The input function is never mutated. */
export function cseFunction(fn: SirFunction): CseFunctionResult {
  let blocks: readonly SirBlock[] = fn.blocks;
  let merged = 0;
  let operandsRewritten = 0;
  for (;;) {
    const round = cseRound({ ...fn, blocks });
    merged += round.merged;
    operandsRewritten += round.operandsRewritten;
    blocks = round.blocks;
    if (round.merged === 0) break;
  }
  return {
    function: { name: fn.name, params: fn.params, result: fn.result, blocks },
    merged,
    operandsRewritten,
  };
}

/** Run CSE over every function of a module, in order. The input module is never mutated. */
export function cseModule(module: SirModule): CseResult {
  let merged = 0;
  let operandsRewritten = 0;
  const functions: SirFunction[] = [];
  for (const fn of module.functions) {
    const done = cseFunction(fn);
    merged += done.merged;
    operandsRewritten += done.operandsRewritten;
    functions.push(done.function);
  }
  return { module: { functions }, merged, operandsRewritten };
}
