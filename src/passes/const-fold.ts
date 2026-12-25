/** Setu SIR - constant folding and propagation (PASS-026, OPT-001, WP-060).
 *
 * Reads a SIR module - the shape `src/sir/text.ts` parses and prints - and returns a new
 * module with two rewrites applied, plus the counts of what it did. It is a pure function of
 * its input: no IO, no clock, no state carried between calls, and the input module is never
 * mutated (every block, function and instruction of the result is a fresh object).
 *
 * ## What it does
 *
 * 1. **Folding.** An instruction whose value operands are all known constants is replaced by
 *    a `const` instruction that defines the same destination register with the result of the
 *    operation: integer arithmetic and comparisons, float arithmetic, boolean logic, the two
 *    numeric casts, `str_len` of a constant string, and a `copy`/`move` of a known constant.
 *    The folded instruction keeps
 *    its ` : T` annotation, and its opcode becomes `const`, so every use of the destination
 *    reads the constant without any other edit.
 *
 * 2. **Propagation.** A register that holds a known constant is propagated into its uses.
 *    The textual form allows a literal only in the operand position of `const` (the
 *    verifier's `SIR-E003` grammar admits `%reg` everywhere else), so propagation here
 *    means two things, both value-preserving:
 *      - a constant reaches a use through `copy`/`move` (that instruction folds to a `const`,
 *        which is how a constant travels through a local);
 *      - a use that names one of two registers holding the same constant is rewritten to the
 *        canonical one: the earliest `const` of that value and type in the use's block, which
 *        is a register that dominates the use by construction.
 *
 * The pass runs to a fixpoint: a folded `const` can feed the instruction after it, and a
 * constant propagated into a `copy` can make that `copy` fold on the next round.
 *
 * ## What it refuses, and why
 *
 * The instruction set's own table (`src/sir/instructions.ts`) decides purity; the pass never
 * guesses it. `mayCarryEffect` says the instruction may carry an effect, and an instruction
 * with an effect is never removed, folded away or merged (IR-001..IR-084, "Optimisations
 * that touch it"). So:
 *
 * - `call`, `call_indirect`, `method_call`, `eq` (`effectKind: "call"`), `str_concat`
 *   (`memory`), `effect_op`/`llm_call`/`tool_call` (`io`), `panic` (`abort`), `assert`
 *   (`trap`), and every other effectful opcode is left exactly as written, even when all its
 *   operands are known constants. `str_concat` of two constant strings is *not* folded: it
 *   allocates, and `eq` is not folded: it runs the Eq impl. A constant string takes part in
 *   the two pure string operations instead - `cmp` (for two ASCII strings, where the order
 *   JavaScript compares in is the order of the UTF-8 bytes) and `str_len` (the UTF-8 byte
 *   length, IR-035).
 *
 * - **`add` and `div` are the one deliberate exception, and it is bounded.** Both are
 *   `effectKind: "trap"` - `add` for the overflow check of debug builds, `div` for division
 *   by zero - so folding them is only sound when the fold removes no possible trap. The pass
 *   folds `add` only when the exact sum fits in the signed 64-bit `int` domain, and `div`
 *   only when the divisor is non-zero and the quotient does not overflow; a fold that could
 *   trap is refused and the instruction is left alone, trap and all. This is what makes the
 *   common `const` + `add` case fold while `const I64_MAX + const 1` does not. Every other
 *   `trap` opcode (`index_get`, `str_slice`, `unbox`, `assert`) needs facts about a runtime
 *   object or a trap condition the pass cannot prove, so none of them is folded.
 *
 * ## What it will not touch
 *
 * - **Named registers are opaque.** Only a temporary (`%` and digits) is tracked: the
 *   verifier checks a temporary for one definition and for dominance (`SIR-E009`, `SIR-E010`),
 *   while a named register is a binding of the source program that the textual form gives no
 *   declaration for. A register defined more than once in a function is not tracked either.
 * - **A `const` with no type annotation** (`type: null`) is not tracked, because the folded
 *   `const` has to carry the type the literal is read at.
 * - **A `const` whose literal this module cannot read** - a symbolic `value`, a `T`, an
 *   escaping string - is not tracked. Reading is strict: `int` must fit in 64 bits, a `float`
 *   must be finite and not `-0`, a `string` must hold no backslash, quote or newline (the
 *   printer has no escape syntax for it).
 * - **A value that does not print back to itself** is refused: the pass re-parses every
 *   literal it is about to write and refuses the fold if it does not get the same value.
 * - **Cross-block folding needs dominance.** A constant defined in one block is used in
 *   another only when the definition's block dominates the use's block, computed over the
 *   successor edges the instructions name; within one block the definition must come first.
 *
 * ## Dead constants
 *
 * The pass never deletes an instruction: a `const` that no longer has a use is left for dead
 * code elimination (PASS-027, `dce.md`). The instruction count of the module is therefore
 * unchanged, and the pass never makes a module fail to verify that verified before.
 *
 * ## Ordering
 *
 * The result is deterministic: blocks and instructions keep their order, the rewrite is a
 * left-to-right walk, and the canonical register of a constant is the earliest `const` of
 * that value and type in the block. Two runs on the same module give the same module and the
 * same counts.
 *
 * Plan: PASS-026 (constant folding), OPT-001 (constant folding), OPT-002 (copy propagation),
 * IR-001 (const), IR-021 (add), WP-060.
 */

import { mayCarryEffect, sirInstruction } from "../sir/instructions.js";
import type { SirBlock, SirFunction, SirInstr, SirModule } from "../sir/text.js";

/* ------------------------------------------------------------------ values */

/** The kind of a constant this pass tracks: one per scalar type of the SIR. */
export type ConstKind = "int" | "float" | "bool" | "string";

/** A compile-time constant, tagged with its kind.
 *
 * An `int` is a `bigint` so that the arithmetic is exact and the 64-bit domain is checkable;
 * a `float` is a `number` (IEEE-754 double), the width SIR `float` is read at.
 */
export type ConstValue =
  | { readonly kind: "int"; readonly value: bigint }
  | { readonly kind: "float"; readonly value: number }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "string"; readonly value: string };

/** The signed 64-bit `int` domain. */
const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;

/** The type name a kind is written as in the ` : T` annotation. */
const TYPE_OF_KIND: Readonly<Record<ConstKind, string>> = {
  int: "int",
  float: "float",
  bool: "bool",
  string: "string",
};

const REGISTER_RE = /^%[A-Za-z0-9_]+$/;
const TEMP_RE = /^%[0-9]+$/;
const INT_LITERAL_RE = /^[+-]?[0-9]+$/;
const FLOAT_LITERAL_RE = /^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const STRING_LITERAL_RE = /^"([^"\\\n]*)"$/;

/** True when `value` is a constant of the given kind. */
function isKind(value: ConstValue, kind: ConstKind): boolean {
  return value.kind === kind;
}

/** The literal text of a constant, or `null` when it has no text the printer can write.
 *
 * The result is re-read before it is returned, so a caller can rely on
 * `parseLiteral(format(v), type) === v`: a float that would print to `-0`, to `NaN` or to a
 * string that does not parse back is refused rather than written.
 */
export function formatLiteral(value: ConstValue): string | null {
  switch (value.kind) {
    case "int":
      return value.value.toString();
    case "bool":
      return value.value ? "true" : "false";
    case "string":
      if (STRING_LITERAL_RE.exec(`"${value.value}"`) === null) return null;
      return `"${value.value}"`;
    case "float": {
      if (!Number.isFinite(value.value)) return null;
      if (Object.is(value.value, -0)) return null;
      const text = value.value.toString();
      const typed = FLOAT_LITERAL_RE.test(text) && /[.eE]/.test(text) ? text : `${text}.0`;
      return Number(typed) === value.value ? typed : null;
    }
  }
}

/** Read a `const` instruction's literal at the type it is annotated with, or `null`. */
export function parseLiteral(text: string, type: string | null): ConstValue | null {
  if (type === null) return null;
  if (type === "int") {
    if (!INT_LITERAL_RE.test(text)) return null;
    const value = BigInt(text);
    return value >= I64_MIN && value <= I64_MAX ? { kind: "int", value } : null;
  }
  if (type === "float") {
    if (!FLOAT_LITERAL_RE.test(text)) return null;
    const value = Number(text);
    if (!Number.isFinite(value) || Object.is(value, -0)) return null;
    return { kind: "float", value };
  }
  if (type === "bool") {
    if (text === "true") return { kind: "bool", value: true };
    if (text === "false") return { kind: "bool", value: false };
    return null;
  }
  if (type === "string") {
    const m = STRING_LITERAL_RE.exec(text);
    if (m === null || m[1] === undefined) return null;
    return { kind: "string", value: m[1] };
  }
  return null;
}

/** The constant a `const` instruction defines, or `null` when this pass cannot read it. */
function constOfInstr(instr: SirInstr): ConstValue | null {
  if (instr.opcode !== "const") return null;
  const text = instr.operands.join(" ");
  if (text.length === 0) return null;
  return parseLiteral(text, instr.type);
}

/* ------------------------------------------------------------------ folding */

/** One opcode's folding rule.
 *
 * `pattern` matches the whole operand text (`operands.join(" ")`) exactly as the verifier's
 * `SIR-E003` grammar reads it, with one capture group per value operand, in order. Each
 * captured group is a register; the fold runs when every one of them holds a constant.
 * `evaluate` returns `null` for anything it cannot prove: a wrong operand kind, an overflow,
 * a division by zero. A `null` means "leave the instruction alone".
 */
interface FoldRule {
  readonly pattern: RegExp;
  readonly evaluate: (args: readonly ConstValue[]) => ConstValue | null;
}

/** The operand grammar of a register, as the verifier writes it. */
const REG = String.raw`%[A-Za-z0-9_]+`;

/** An integer result that fits in the signed 64-bit domain, or `null` when it does not. */
function intResult(value: bigint): ConstValue | null {
  return value >= I64_MIN && value <= I64_MAX ? { kind: "int", value } : null;
}

/** A float result that is finite and not `-0`, or `null`. */
function floatResult(value: number): ConstValue | null {
  if (!Number.isFinite(value) || Object.is(value, -0)) return null;
  return { kind: "float", value };
}

/** True when every character of `text` is ASCII, the range where UTF-16 code-unit order is
 *  UTF-8 byte order. */
function isAscii(text: string): boolean {
  return [...text].every((ch) => (ch.codePointAt(0) ?? 0) < 0x80);
}

/** The two operands of a binary rule, or `null` when either is missing. */
function pair(args: readonly ConstValue[]): readonly [ConstValue, ConstValue] | null {
  const a = args[0];
  const b = args[1];
  return a === undefined || b === undefined ? null : [a, b];
}

/** A rule for an integer binary operator, total only when the exact result fits in 64 bits. */
function intBinary(operator: string, op: (a: bigint, b: bigint) => bigint): FoldRule {
  return {
    pattern: new RegExp(String.raw`^(${REG})\s*${operator}\s*(${REG})$`),
    evaluate: (args) => {
      const operands = pair(args);
      if (operands === null) return null;
      const [a, b] = operands;
      if (!isKind(a, "int") || !isKind(b, "int")) return null;
      if (a.kind !== "int" || b.kind !== "int") return null;
      return intResult(op(a.value, b.value));
    },
  };
}

/** A rule for a float binary operator. */
function floatBinary(operator: string, op: (a: number, b: number) => number): FoldRule {
  return {
    pattern: new RegExp(String.raw`^(${REG})\s*${operator}\s*(${REG})$`),
    evaluate: (args) => {
      const operands = pair(args);
      if (operands === null) return null;
      const [a, b] = operands;
      if (a.kind !== "float" || b.kind !== "float") return null;
      return floatResult(op(a.value, b.value));
    },
  };
}

/** A rule for a boolean binary operator. */
function boolBinary(operator: string, op: (a: boolean, b: boolean) => boolean): FoldRule {
  return {
    pattern: new RegExp(String.raw`^(${REG})\s*${operator}\s*(${REG})$`),
    evaluate: (args) => {
      const operands = pair(args);
      if (operands === null) return null;
      const [a, b] = operands;
      if (a.kind !== "bool" || b.kind !== "bool") return null;
      return { kind: "bool", value: op(a.value, b.value) };
    },
  };
}

/** The folding rules, by opcode.
 *
 * Only opcodes whose operands this pass can know are here; an opcode that is absent is never
 * folded. `add` and `div` are `trap` opcodes: their rules refuse the cases that could trap,
 * which is what makes folding them sound (see the module comment).
 */
const FOLD_RULES: ReadonlyMap<string, FoldRule> = new Map<string, FoldRule>([
  /* A constant through a local: the two copy opcodes. */
  [
    "copy",
    {
      pattern: new RegExp(String.raw`^(${REG})$`),
      evaluate: (args) => args[0] ?? null,
    },
  ],
  [
    "move",
    {
      pattern: new RegExp(String.raw`^(${REG})$`),
      evaluate: (args) => args[0] ?? null,
    },
  ],
  /* Integer arithmetic. `add` and `div` are the trap opcodes: exact result only. */
  ["add", intBinary(String.raw`\+`, (a, b) => a + b)],
  ["sub", intBinary(String.raw`-`, (a, b) => a - b)],
  ["mul", intBinary(String.raw`\*`, (a, b) => a * b)],
  [
    "div",
    {
      pattern: new RegExp(String.raw`^(${REG})\s*/\s*(${REG})$`),
      evaluate: (args) => {
        const operands = pair(args);
        if (operands === null) return null;
        const [a, b] = operands;
        if (a.kind !== "int" || b.kind !== "int") return null;
        /* Division by zero traps; `I64_MIN / -1` overflows. Neither is folded. */
        if (b.value === 0n) return null;
        if (a.value === I64_MIN && b.value === -1n) return null;
        return intResult(a.value / b.value);
      },
    },
  ],
  [
    "rem",
    {
      pattern: new RegExp(String.raw`^(${REG})\s+%\s+(${REG})$`),
      evaluate: (args) => {
        const operands = pair(args);
        if (operands === null) return null;
        const [a, b] = operands;
        if (a.kind !== "int" || b.kind !== "int") return null;
        if (b.value === 0n) return null;
        if (a.value === I64_MIN && b.value === -1n) return null;
        return intResult(a.value % b.value);
      },
    },
  ],
  /* Float arithmetic. `fdiv` by zero gives an infinity, which is refused, not written. */
  ["fadd", floatBinary(String.raw`\+`, (a, b) => a + b)],
  [
    "fdiv",
    {
      pattern: new RegExp(String.raw`^(${REG})\s*/\s*(${REG})$`),
      evaluate: (args) => {
        const operands = pair(args);
        if (operands === null) return null;
        const [a, b] = operands;
        if (a.kind !== "float" || b.kind !== "float") return null;
        if (b.value === 0) return null;
        return floatResult(a.value / b.value);
      },
    },
  ],
  /* Comparison: the two operands must have the same kind, and it must be one of these three. */
  [
    "cmp",
    {
      pattern: new RegExp(String.raw`^(${REG})\s*<\s*(${REG})$`),
      evaluate: (args) => {
        const operands = pair(args);
        if (operands === null) return null;
        const [a, b] = operands;
        if (a.kind !== b.kind) return null;
        if (a.kind === "int" && b.kind === "int") return { kind: "bool", value: a.value < b.value };
        if (a.kind === "float" && b.kind === "float") return { kind: "bool", value: a.value < b.value };
        /* Strings compare in the order of their UTF-8 bytes (IR-029); `cmp` is folded only
         * for two ASCII strings, where the code-unit order JavaScript uses is that order. */
        if (a.kind === "string" && b.kind === "string") {
          if (!isAscii(a.value) || !isAscii(b.value)) return null;
          return { kind: "bool", value: a.value < b.value };
        }
        return null;
      },
    },
  ],
  /* The length of a constant string in UTF-8 bytes (IR-035: "Length in bytes of a UTF-8
   * string"). `str_len` is pure, so this fold removes no effect. */
  [
    "str_len",
    {
      pattern: new RegExp(String.raw`^(${REG})$`),
      evaluate: (args) => {
        const a = args[0];
        if (a === undefined || a.kind !== "string") return null;
        return { kind: "int", value: BigInt(new TextEncoder().encode(a.value).length) };
      },
    },
  ],
  /* Boolean logic. `eq` is deliberately absent: the table gives it `effectKind: "call"`. */
  [
    "not",
    {
      pattern: new RegExp(String.raw`^!(${REG})$`),
      evaluate: (args) => {
        const a = args[0];
        if (a === undefined || a.kind !== "bool") return null;
        return { kind: "bool", value: !a.value };
      },
    },
  ],
  ["and", boolBinary(String.raw`&&`, (a, b) => a && b)],
  ["or", boolBinary(String.raw`\|\|`, (a, b) => a || b)],
  /* The numeric casts. An int past 2^53 has no exact float, so it is not cast. */
  [
    "cast_int_float",
    {
      pattern: new RegExp(String.raw`^(${REG})$`),
      evaluate: (args) => {
        const a = args[0];
        if (a === undefined || a.kind !== "int") return null;
        if (a.value > 9007199254740991n || a.value < -9007199254740991n) return null;
        return floatResult(Number(a.value));
      },
    },
  ],
  [
    "cast_float_int",
    {
      pattern: new RegExp(String.raw`^(${REG})$`),
      evaluate: (args) => {
        const a = args[0];
        if (a === undefined || a.kind !== "float") return null;
        const truncated = Math.trunc(a.value);
        /* Only a value the double can hold exactly is cast: past 2^53 the truncation is a
         * guess, and a guessed integer constant is worse than none. */
        if (!Number.isSafeInteger(truncated)) return null;
        return { kind: "int", value: BigInt(truncated) };
      },
    },
  ],
]);

/** True when this opcode may be folded at all, by the instruction table's own classification.
 *
 * A pure instruction is foldable. A `trap` instruction is foldable only through a rule that
 * proves the trap cannot fire - which `FOLD_RULES` does for `add` and `div` and for nothing
 * else. Any other effect kind (`memory`, `call`, `io`, `concurrency`, `control`, `abort`) is
 * never folded, and an opcode with no rule is never folded whatever its kind.
 */
function foldRuleFor(opcode: string): FoldRule | null {
  const spec = sirInstruction(opcode);
  if (spec === undefined) return null;
  const rule = FOLD_RULES.get(opcode);
  if (rule === undefined) return null;
  if (!mayCarryEffect(opcode)) return rule;
  return spec.effectKind === "trap" ? rule : null;
}

/** The value operands of one instruction: the registers its operand text captures, in order.
 *
 * `null` when the operand text does not match the rule's grammar, which means this pass does
 * not understand the instruction well enough to fold it.
 */
function valueOperands(instr: SirInstr, rule: FoldRule): string[] | null {
  const m = rule.pattern.exec(instr.operands.join(" "));
  if (m === null) return null;
  const out: string[] = [];
  for (let g = 1; g < m.length; g += 1) {
    const reg = m[g];
    if (reg === undefined) return null;
    out.push(reg);
  }
  return out;
}

/* ------------------------------------------------------- dominance of blocks */

/** The labels a block's instructions name as successors. */
function successorLabels(block: SirBlock): string[] {
  const out: string[] = [];
  for (const instr of block.instructions) {
    const text = instr.operands.join(" ");
    switch (instr.opcode) {
      case "jump":
      case "try_start": {
        const label = instr.operands[0];
        if (label !== undefined && !label.startsWith("%")) out.push(label);
        break;
      }
      case "branch": {
        const taken = instr.operands[2];
        if (taken !== undefined && !taken.startsWith("%")) out.push(taken);
        if (instr.type !== null) out.push(instr.type);
        break;
      }
      case "switch_tag":
      case "switch_val":
      case "catch_tag": {
        for (const m of text.matchAll(/=>\s*([A-Za-z_][A-Za-z0-9_.]*)/g)) {
          const label = m[1];
          if (label !== undefined) out.push(label);
        }
        break;
      }
      case "phi": {
        for (const m of text.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*:\s*%[A-Za-z0-9_]+/g)) {
          const label = m[1];
          if (label !== undefined) out.push(label);
        }
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** The blocks a function may move between: for each block, the indices it can reach. */
function successorsOf(fn: SirFunction): number[][] {
  const byLabel = new Map<string, number>();
  for (let b = 0; b < fn.blocks.length; b += 1) {
    const label = fn.blocks[b]?.label;
    if (label !== undefined && !byLabel.has(label)) byLabel.set(label, b);
  }
  return fn.blocks.map((block) => {
    const out: number[] = [];
    for (const label of successorLabels(block)) {
      const target = byLabel.get(label);
      if (target !== undefined && !out.includes(target)) out.push(target);
    }
    return out;
  });
}

/** The dominance relation of one function's blocks.
 *
 * `reachable[b]` is true when block `b` is reachable from block 0, the entry. `dominates(a, b)`
 * is true when every path from the entry to `b` goes through `a`; a block that is not
 * reachable dominates nothing, so an unreachable definition is never propagated out of its
 * own block.
 */
interface Dominance {
  readonly reachable: readonly boolean[];
  readonly dom: readonly ReadonlySet<number>[];
  dominates(a: number, b: number): boolean;
}

function computeDominance(fn: SirFunction): Dominance {
  const count = fn.blocks.length;
  const successors = successorsOf(fn);
  const reachable: boolean[] = new Array<boolean>(count).fill(false);
  if (count > 0) {
    const queue: number[] = [0];
    reachable[0] = true;
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      for (const next of successors[current] ?? []) {
        if (reachable[next] === true) continue;
        reachable[next] = true;
        queue.push(next);
      }
    }
  }
  const dom: Set<number>[] = [];
  for (let b = 0; b < count; b += 1) {
    const set = new Set<number>();
    if (b === 0) set.add(0);
    else if (reachable[b] === true) for (let i = 0; i < count; i += 1) if (reachable[i] === true) set.add(i);
    dom.push(set);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = 1; b < count; b += 1) {
      if (reachable[b] !== true) continue;
      const preds: number[] = [];
      for (let p = 0; p < count; p += 1) {
        if (reachable[p] === true && (successors[p] ?? []).includes(b)) preds.push(p);
      }
      let next: Set<number> | null = null;
      for (const p of preds) {
        const predDom = dom[p] ?? new Set<number>();
        if (next === null) next = new Set<number>(predDom);
        else for (const d of [...next]) if (!predDom.has(d)) next.delete(d);
      }
      const computed = next ?? new Set<number>();
      computed.add(b);
      const current = dom[b] ?? new Set<number>();
      if (current.size !== computed.size || [...computed].some((d) => !current.has(d))) {
        dom[b] = computed;
        changed = true;
      }
    }
  }
  return {
    reachable,
    dom,
    dominates(a: number, b: number): boolean {
      if (a === b) return true;
      if (reachable[a] !== true || reachable[b] !== true) return false;
      return (dom[b] ?? new Set<number>()).has(a);
    },
  };
}

/* ------------------------------------------------------------- the analysis */

/** Where one register's constant comes from: the block and index of its `const`. */
interface ConstDef {
  readonly value: ConstValue;
  readonly block: number;
  readonly index: number;
}

/** The constants a function's `const` instructions define, by register.
 *
 * Only a temporary (`%0`, `%1`, ...) with exactly one definition in the function is tracked:
 * a temporary is what the verifier checks for one definition and for dominance, and a
 * register defined twice has no single value at its uses.
 */
function constDefs(fn: SirFunction): Map<string, ConstDef> {
  const seen = new Map<string, number>();
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      const result = instr.result;
      if (result === null || !TEMP_RE.test(result)) continue;
      seen.set(result, (seen.get(result) ?? 0) + 1);
    }
  }
  for (const param of fn.params) seen.set(param.name, (seen.get(param.name) ?? 0) + 1);
  const out = new Map<string, ConstDef>();
  for (let b = 0; b < fn.blocks.length; b += 1) {
    const instructions = fn.blocks[b]?.instructions ?? [];
    for (let i = 0; i < instructions.length; i += 1) {
      const instr = instructions[i];
      if (instr === undefined) continue;
      const result = instr.result;
      if (result === null || !TEMP_RE.test(result)) continue;
      if (seen.get(result) !== 1) continue;
      const value = constOfInstr(instr);
      if (value === null) continue;
      out.set(result, { value, block: b, index: i });
    }
  }
  return out;
}

/** The constant a register holds at (block, index), or `null` when it is not known there. */
function constantAt(
  defs: ReadonlyMap<string, ConstDef>,
  dominance: Dominance,
  reg: string,
  block: number,
  index: number,
): ConstValue | null {
  const def = defs.get(reg);
  if (def === undefined) return null;
  if (def.block === block) return def.index < index ? def.value : null;
  return dominance.dominates(def.block, block) ? def.value : null;
}

/** The canonical register of a constant within one block: the earliest `const` of that value
 *  and type in the block, up to and including `before`. */
function canonicalRegister(
  instructions: readonly SirInstr[],
  before: number,
  value: ConstValue,
): string | null {
  for (let i = 0; i < before; i += 1) {
    const instr = instructions[i];
    if (instr === undefined) continue;
    const result = instr.result;
    if (result === null || !TEMP_RE.test(result)) continue;
    const def = constOfInstr(instr);
    if (def === null) continue;
    if (def.kind !== value.kind) continue;
    if (def.value !== value.value) continue;
    return result;
  }
  return null;
}

/* ------------------------------------------------------------------ counts */

/** What the pass did to one function, or to the whole module. */
export interface ConstFoldCounts {
  /** Instructions replaced by a `const`. */
  readonly folded: number;
  /** Operand occurrences rewritten to the canonical register of the same constant. */
  readonly propagated: number;
}

/** The result for one function. */
export interface ConstFoldFunctionResult {
  /** The rewritten function; the input function is not mutated. */
  readonly fn: SirFunction;
  /** What the pass did to it. */
  readonly counts: ConstFoldCounts;
}

/** The result for one module. */
export interface ConstFoldResult {
  /** The rewritten module; the input module is not mutated. */
  readonly module: SirModule;
  /** The total over every function: the two numbers the pass reports. */
  readonly counts: ConstFoldCounts;
  /** The per-function counts, in the module's function order. */
  readonly functions: readonly { readonly name: string | null; readonly counts: ConstFoldCounts }[];
}

/* -------------------------------------------------------------------- pass */

/** One rewrite round over a function: fold what is foldable, propagate what is propagable.
 *
 * Returns the new blocks and what changed; the caller repeats until nothing changes, because
 * a fold can make the next instruction foldable.
 */
function foldRound(
  fn: SirFunction,
  blocks: readonly SirBlock[],
  dominance: Dominance,
): { blocks: SirBlock[]; folded: number; propagated: number } {
  const defs = constDefs({ ...fn, blocks });
  let folded = 0;
  let propagated = 0;
  const out: SirBlock[] = [];
  for (let b = 0; b < blocks.length; b += 1) {
    const block = blocks[b];
    if (block === undefined) continue;
    const instructions: SirInstr[] = [];
    for (let i = 0; i < block.instructions.length; i += 1) {
      const instr = block.instructions[i];
      if (instr === undefined) continue;

      /* 1. Fold: every value operand is a known constant, and the operation is total. */
      const rule = foldRuleFor(instr.opcode);
      if (rule !== null && instr.result !== null && instr.type !== null) {
        const operands = valueOperands(instr, rule);
        if (operands !== null) {
          const args: ConstValue[] = [];
          let known = true;
          for (const reg of operands) {
            const value = constantAt(defs, dominance, reg, b, i);
            if (value === null) {
              known = false;
              break;
            }
            args.push(value);
          }
          const result = known ? rule.evaluate(args) : null;
          const literal = result === null ? null : formatLiteral(result);
          if (result !== null && literal !== null && TYPE_OF_KIND[result.kind] === instr.type) {
            instructions.push({
              opcode: "const",
              result: instr.result,
              operands: [literal],
              type: instr.type,
            });
            folded += 1;
            continue;
          }
        }
      }

      /* 2. Propagate: a plain register operand that holds a constant is rewritten to the
       *    block's canonical `const` of the same value and type. Only a whole operand token
       *    that is a register is rewritten; a register inside a larger token is left. */
      let rewritten: SirInstr | null = null;
      for (let o = 0; o < instr.operands.length; o += 1) {
        const token = instr.operands[o];
        if (token === undefined || !REGISTER_RE.test(token)) continue;
        const value = constantAt(defs, dominance, token, b, i);
        if (value === null) continue;
        const canonical = canonicalRegister(block.instructions, i, value);
        if (canonical === null || canonical === token) continue;
        const nextOperands: string[] = rewritten === null ? [...instr.operands] : [...rewritten.operands];
        nextOperands[o] = canonical;
        rewritten = { ...instr, operands: nextOperands };
        propagated += 1;
      }
      instructions.push(rewritten ?? instr);
    }
    out.push({ label: block.label, instructions });
  }
  return { blocks: out, folded, propagated };
}

/** Fold and propagate the constants of one function.
 *
 * Pure: the input function is not mutated, and the same input gives the same output and the
 * same counts. Runs to a fixpoint, so a folded constant feeds the instruction after it.
 */
export function constFoldFunction(fn: SirFunction): ConstFoldFunctionResult {
  const dominance = computeDominance(fn);
  let blocks: readonly SirBlock[] = fn.blocks;
  let folded = 0;
  let propagated = 0;
  const instructionCount = fn.blocks.reduce((n, block) => n + block.instructions.length, 0);
  /* Each round changes at least one instruction, and a fold is irreversible, so the fixpoint
   * is reached within one round per instruction; the bound is a guard, not a budget. */
  for (let round = 0; round <= instructionCount; round += 1) {
    const next = foldRound(fn, blocks, dominance);
    if (next.folded === 0 && next.propagated === 0) break;
    blocks = next.blocks;
    folded += next.folded;
    propagated += next.propagated;
  }
  return {
    fn: { name: fn.name, params: fn.params, result: fn.result, blocks },
    counts: { folded, propagated },
  };
}

/** Fold and propagate the constants of every function of a module.
 *
 * Pure: the input module is not mutated, and the same input gives the same output and the
 * same counts. The two counts are the numbers the pass reports: how many instructions were
 * folded to a `const`, and how many operand uses a constant was propagated into.
 */
export function constFoldModule(module: SirModule): ConstFoldResult {
  const functions: { name: string | null; counts: ConstFoldCounts }[] = [];
  const out: SirFunction[] = [];
  let folded = 0;
  let propagated = 0;
  for (const fn of module.functions) {
    const result = constFoldFunction(fn);
    out.push(result.fn);
    functions.push({ name: fn.name, counts: result.counts });
    folded += result.counts.folded;
    propagated += result.counts.propagated;
  }
  return { module: { functions: out }, counts: { folded, propagated }, functions };
}
