/** Setu SIR - escape analysis (PASS-029, OPT-009, WP-062).
 *
 * The pass reads a SIR module - the shape `src/sir/text.ts` parses and prints - and decides, for
 * every `alloc` (IR-004), whether the value it allocates can leave the function frame. An `alloc`
 * whose value cannot escape is rewritten to `stack_alloc` (IR-005). It is a pure function of its
 * input: no IO, no clock, no state between calls, and the input module is never mutated.
 *
 * ## What "escapes" means here
 *
 * The frame is the scope, not the basic block: a stack allocation lives as long as the function
 * is running, so a value used from several blocks of the same function is still local. A value
 * escapes when the reference can outlive the frame, which in SIR means one of:
 *
 * | Reason | What trips it |
 * |---|---|
 * | `returned` | `return`, `throw`, `panic` or `handoff` names the value |
 * | `call` | the value is an argument of `call`, `call_indirect`, `method_call`, `closure_call`, `spawn`, `defer_push`, `effect_op`, `llm_call`, `tool_call` or `channel_send` - the callee is unknown, so it may keep the reference |
 * | `captured` | the value appears in the capture list of `closure_new` |
 * | `stored` | the value is written into a container that is not itself a proven-local allocation: a field (`field_set`), an element (`index_set`, `list_push`, `map_set`, `set_add`, `map_del`), a new aggregate (`struct_new`, `enum_new`, `box`, `channel_new`, `handler_install`, `assert`) |
 * | `escapes-through` | the value is stored into another `alloc` that itself escapes |
 * | `unknown-use` | the value is read by an instruction the pass does not recognise as safe |
 * | `malformed` | the `alloc` is not in the `new T` form, so it cannot be rewritten to `stack_alloc` |
 *
 * Everything else is a **safe read**: `field_get`, `tuple_get`, `index_get`, `len`, `list_get`,
 * `list_len`, `list_iter`, `iter_next`, `map_get`, `map_has`, `set_has`, `enum_tag`,
 * `enum_payload`, `unbox` and `drop` look at the object but hand back no reference to it, and the
 * container side of `field_set`, `index_set`, `map_set`, `map_del`, `list_push` and `set_add`
 * writes into the object without the object leaving. A value with no escaping use at all is
 * `local`.
 *
 * ## Conservative by construction
 *
 * When the pass cannot prove that a use is safe it answers `escaped`: an opcode that is not on
 * the safe-read list, a store into anything the pass cannot prove is a local allocation (a
 * parameter, a value produced by some other instruction, a `stack_alloc` that was already in the
 * input), and any register the pass cannot tie to an `alloc` all count as escapes. A wrong
 * `stack_alloc` is a use-after-free, so the pass never guesses in that direction (OPT-009: "the
 * pass runs only on instructions it can prove pure").
 *
 * ## Aliases
 *
 * `copy`, `move` and `phi` do not create a new value - they name the same one. The pass puts the
 * registers they connect into one alias class (union-find, with the lexicographically smaller
 * register as the representative, so the result does not depend on visiting order) and then
 * treats every use of any register in the class as a use of the allocation. Two `alloc`s that
 * end up in one class share a decision.
 *
 * ## The fixpoint
 *
 * A store into another allocation is an edge, not a verdict: `field_set %b.x = %a` makes `%a`
 * escape only if `%b` does. The pass records the edges and then repeats "if the container
 * escapes, the value stored in it escapes" until nothing changes. The edges form a graph over
 * the allocation groups and the rule only ever turns `escaped` on, so the loop terminates: at
 * most one pass per group, and the result does not depend on the order the groups are visited
 * in.
 *
 * ## The rewrite
 *
 * `alloc %0 = new T` becomes `stack_alloc %0 = T` (the `new` keyword is dropped and the type
 * stays), with the destination register and any type annotation kept as they were. An `alloc`
 * whose operands are not `new T` is left alone and reported as `malformed`.
 *
 * Plan: PASS-029 (escape-analysis.md), OPT-009 (escape-analysis.md), IR-004 (`alloc`),
 * IR-005 (`stack_alloc`), WP-062.
 */

import type { SirOpcode } from "../sir/instructions.js";
import { printInstr, type SirBlock, type SirFunction, type SirInstr, type SirModule } from "../sir/text.js";

/** A register token inside an operand: `%0`, `%a`, `%k`. `%0.x` yields `%0`. */
const REGISTER_TOKEN_RE = /%[A-Za-z0-9_]+/g;

/** The operands of an `alloc` in the form the instruction page writes it: `new T`. */
const ALLOC_FORM_RE = /^new\s+(\S+)$/;

/** The leading parameter list of a `closure_new`: `fn(%a, %b)`. */
const CLOSURE_PARAMS_RE = /^fn\(([^)]*)\)/;

/** Whether a decision lets the value stay on the stack. */
export type EscapeStatus = "escaped" | "stack";

/** Why the pass decided what it decided. */
export type EscapeReason =
  /** No use lets the reference out of the frame. */
  | "local"
  /** Returned, thrown, panicked or handed off. */
  | "returned"
  /** Passed to a call, a spawn, a defer or a channel send the pass cannot see into. */
  | "call"
  /** Captured by a closure. */
  | "captured"
  /** Written into a container that is not a proven-local allocation. */
  | "stored"
  /** Stored into another allocation that itself escapes. */
  | "escapes-through"
  /** Read by an instruction the pass does not recognise as safe. */
  | "unknown-use"
  /** The `alloc` is not in the `new T` form, so it cannot be rewritten. */
  | "malformed";

/** One `alloc` and what the pass decided about it. */
export interface EscapeDecision {
  /** The function the allocation is in, or `null` for the anonymous block list of a page example. */
  readonly fn: string | null;
  /** The label of the block the allocation is in. */
  readonly block: string;
  /** The 0-based index of the `alloc` inside its block. */
  readonly index: number;
  /** The register the `alloc` defines: `%0`. */
  readonly result: string;
  /** The allocated type from `new T`, or `null` when the `alloc` is not in that form. */
  readonly type: string | null;
  /** `stack` when the allocation was rewritten to `stack_alloc`, `escaped` when it was kept. */
  readonly status: EscapeStatus;
  /** Why the pass decided that. */
  readonly reason: EscapeReason;
  /** The instruction that made the decision, in SIR text, or the reason it is local. */
  readonly detail: string;
}

/** The decisions and the counts: what `escapeReport` needs to print. */
export interface EscapeCounts {
  /** One decision per `alloc`, in function, block and instruction order. */
  readonly decisions: readonly EscapeDecision[];
  /** How many allocations escape and were left as `alloc`. */
  readonly escaped: number;
  /** How many allocations do not escape and became `stack_alloc`. */
  readonly stack: number;
}

/** What one call of `escapeFunction` did. */
export interface EscapeFunctionResult extends EscapeCounts {
  /** The rewritten function; the input is left untouched. */
  readonly function: SirFunction;
}

/** What one call of `escapeModule` did. */
export interface EscapeResult extends EscapeCounts {
  /** The rewritten module; the input is left untouched. */
  readonly module: SirModule;
}

/* ------------------------------------------------------------------ the safe lists */

/** Opcodes that read the object and hand back no reference to it.
 *
 * Every register operand of these is a safe read: `field_get %d = %s.0` looks at a field, it
 * does not let `%s` out. `drop` destroys the value, which is the opposite of letting it out.
 */
export const ESCAPE_SAFE_READ_OPCODES: ReadonlySet<SirOpcode> = new Set<SirOpcode>([
  "field_get",
  "tuple_get",
  "index_get",
  "len",
  "list_get",
  "list_len",
  "list_iter",
  "iter_next",
  "map_get",
  "map_has",
  "set_has",
  "enum_tag",
  "enum_payload",
  "unbox",
  "drop",
]);

/** Opcodes with a container operand and a value operand, and the separator between them.
 *
 * The register before the separator is the container the value is written into; a register
 * after it is the value being stored (or, for `map_del`, the key, which the pass treats as a
 * value because it cannot prove otherwise).
 */
export const ESCAPE_CONTAINER_SPLIT: ReadonlyMap<SirOpcode, "=" | ","> = new Map<SirOpcode, "=" | ",">([
  ["field_set", "="],
  ["index_set", "="],
  ["map_set", "="],
  ["list_push", ","],
  ["set_add", ","],
  ["map_del", ","],
]);

/** Opcodes that make a register escape even when it is the container, and why. */
const ESCAPE_OPCODE_REASONS: ReadonlyMap<SirOpcode, EscapeReason> = new Map<SirOpcode, EscapeReason>([
  ["return", "returned"],
  ["throw", "returned"],
  ["panic", "returned"],
  ["handoff", "returned"],
  ["call", "call"],
  ["call_indirect", "call"],
  ["method_call", "call"],
  ["closure_call", "call"],
  ["spawn", "call"],
  ["defer_push", "call"],
  ["effect_op", "call"],
  ["llm_call", "call"],
  ["tool_call", "call"],
  ["channel_send", "call"],
  ["struct_new", "stored"],
  ["enum_new", "stored"],
  ["box", "stored"],
  ["channel_new", "stored"],
  ["handler_install", "stored"],
  ["assert", "stored"],
]);

/** Opcodes that copy a reference without making a new value. */
const ALIAS_OPCODES: ReadonlySet<SirOpcode> = new Set<SirOpcode>(["copy", "move", "phi"]);

/* ------------------------------------------------------------------ helpers */

/** Every register token in a piece of operand text, in the order written. */
function registersIn(text: string): string[] {
  return text.match(REGISTER_TOKEN_RE) ?? [];
}

/** The type of an `alloc` in the `new T` form, or `null` when the operands are not that form. */
function allocatedTypeOf(instr: SirInstr): string | null {
  const match = ALLOC_FORM_RE.exec(instr.operands.join(" "));
  return match?.[1] ?? null;
}

/** Union-find over register names, so `copy`, `move` and `phi` aliases share one decision.
 *
 * The representative is always the lexicographically smaller of the two roots, so the classes -
 * and therefore the output - do not depend on the order the unions are made in.
 */
class Aliases {
  private readonly parent = new Map<string, string>();

  /** The representative of the class `name` is in: `name` itself when it is in none. */
  find(name: string): string {
    let root = name;
    for (;;) {
      const next = this.parent.get(root);
      if (next === undefined || next === root) break;
      root = next;
    }
    let cursor = name;
    while (cursor !== root) {
      const next = this.parent.get(cursor) ?? root;
      this.parent.set(cursor, root);
      cursor = next;
    }
    return root;
  }

  /** Put two registers in one class. */
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

/** What a use of an allocation's register does to the reference. */
type UseKind =
  | { readonly kind: "safe" }
  | { readonly kind: "alias" }
  | { readonly kind: "escape"; readonly reason: EscapeReason; readonly detail: string }
  | { readonly kind: "store"; readonly container: string; readonly detail: string };

/** Classify one register's appearance in one instruction. */
function classifyRegisterUse(instr: SirInstr, register: string): UseKind {
  const opcode = instr.opcode;
  if (ALIAS_OPCODES.has(opcode)) return { kind: "alias" };
  if (opcode === "closure_new") return classifyClosureCapture(instr, register);
  if (ESCAPE_SAFE_READ_OPCODES.has(opcode)) return { kind: "safe" };

  const separator = ESCAPE_CONTAINER_SPLIT.get(opcode);
  if (separator !== undefined) {
    const text = instr.operands.join(" ");
    const cut = text.indexOf(separator);
    if (cut !== -1) {
      const containerText = text.slice(0, cut);
      const valueText = text.slice(cut + separator.length);
      if (registersIn(containerText).includes(register)) return { kind: "safe" };
      if (registersIn(valueText).includes(register)) {
        const detail = `stored by \`${printInstr(instr)}\``;
        const container = registersIn(containerText)[0];
        if (container === undefined) return { kind: "escape", reason: "stored", detail };
        return { kind: "store", container, detail };
      }
      return { kind: "safe" };
    }
  }

  const reason = ESCAPE_OPCODE_REASONS.get(opcode) ?? "unknown-use";
  return { kind: "escape", reason, detail: `used by \`${printInstr(instr)}\`` };
}

/** A `closure_new`: its own parameters are not uses, its capture list is an escape. */
function classifyClosureCapture(instr: SirInstr, register: string): UseKind {
  const text = instr.operands.join(" ");
  const params = CLOSURE_PARAMS_RE.exec(text);
  const rest = params === null ? text : text.slice(params[0].length);
  if (params !== null && registersIn(params[1] ?? "").includes(register)) return { kind: "safe" };
  if (registersIn(rest).includes(register)) {
    return { kind: "escape", reason: "captured", detail: `captured by \`${printInstr(instr)}\`` };
  }
  return { kind: "safe" };
}

/* ------------------------------------------------------------------ the analysis */

/** One `alloc` found in a function, and where it sits. */
interface AllocSite {
  readonly block: string;
  readonly blockIndex: number;
  readonly index: number;
  readonly result: string;
  readonly type: string | null;
}

/** What the analysis knows about one alias class of allocations. */
interface AllocGroup {
  readonly rep: string;
  readonly sites: number[];
  escapes: boolean;
  reason: EscapeReason;
  detail: string;
  /** Container groups this group is stored into, with the instruction that stored it. */
  readonly edges: Map<string, string>;
}

/** Run escape analysis over one function. The input function is never mutated. */
export function escapeFunction(fn: SirFunction): EscapeFunctionResult {
  /* 1. Every `alloc` with a destination is a candidate. */
  const sites: AllocSite[] = [];
  for (let b = 0; b < fn.blocks.length; b += 1) {
    const block = fn.blocks[b];
    if (block === undefined) continue;
    for (let i = 0; i < block.instructions.length; i += 1) {
      const instr = block.instructions[i];
      if (instr === undefined || instr.opcode !== "alloc" || instr.result === null) continue;
      sites.push({
        block: block.label,
        blockIndex: b,
        index: i,
        result: instr.result,
        type: allocatedTypeOf(instr),
      });
    }
  }

  /* 2. Aliases: `copy`, `move` and `phi` name the same value. */
  const aliases = new Aliases();
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.result === null || !ALIAS_OPCODES.has(instr.opcode)) continue;
      for (const register of registersIn(instr.operands.join(" "))) aliases.union(instr.result, register);
    }
  }

  /* 3. One group per alias class that holds at least one allocation. */
  const groups = new Map<string, AllocGroup>();
  for (let i = 0; i < sites.length; i += 1) {
    const site = sites[i];
    if (site === undefined) continue;
    const rep = aliases.find(site.result);
    const existing = groups.get(rep);
    if (existing !== undefined) {
      existing.sites.push(i);
      continue;
    }
    groups.set(rep, { rep, sites: [i], escapes: false, reason: "local", detail: "", edges: new Map<string, string>() });
  }

  /* 4. Every use of every register in a group: safe read, alias, store or escape. */
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.opcode === "alloc") continue;
      const seen = new Set<string>();
      for (const operand of instr.operands) {
        for (const register of registersIn(operand)) {
          if (seen.has(register)) continue;
          seen.add(register);
          const group = groups.get(aliases.find(register));
          if (group === undefined) continue;
          const use = classifyRegisterUse(instr, register);
          if (use.kind === "safe" || use.kind === "alias") continue;
          if (use.kind === "escape") {
            if (!group.escapes) {
              group.escapes = true;
              group.reason = use.reason;
              group.detail = use.detail;
            }
            continue;
          }
          /* A store: an escape unless the container is itself a local allocation. */
          const containerRep = aliases.find(use.container);
          if (groups.has(containerRep)) {
            if (!group.edges.has(containerRep)) group.edges.set(containerRep, use.detail);
          } else if (!group.escapes) {
            group.escapes = true;
            group.reason = "stored";
            group.detail = `${use.detail} into ${use.container}`;
          }
        }
      }
    }
  }

  /* 5. The fixpoint: a value stored into an escaping allocation escapes too. */
  for (;;) {
    let changed = false;
    for (const group of groups.values()) {
      if (group.escapes) continue;
      for (const [containerRep, detail] of group.edges) {
        const container = groups.get(containerRep);
        if (container === undefined || !container.escapes) continue;
        group.escapes = true;
        group.reason = "escapes-through";
        group.detail = `${detail} into ${containerRep}, which escapes`;
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }

  /* 6. Decide every site and rewrite the ones that stay local. */
  const status = new Map<number, { status: EscapeStatus; reason: EscapeReason; detail: string }>();
  for (const group of groups.values()) {
    for (const siteIndex of group.sites) {
      const site = sites[siteIndex];
      if (site === undefined) continue;
      if (group.escapes) {
        status.set(siteIndex, { status: "escaped", reason: group.reason, detail: group.detail });
      } else if (site.type === null) {
        status.set(siteIndex, {
          status: "escaped",
          reason: "malformed",
          detail: "the alloc is not in the `new T` form, so it cannot be rewritten",
        });
      } else {
        status.set(siteIndex, { status: "stack", reason: "local", detail: "no use lets the reference out" });
      }
    }
  }

  const byPlace = new Map<string, number>();
  for (let i = 0; i < sites.length; i += 1) {
    const site = sites[i];
    if (site !== undefined) byPlace.set(`${site.blockIndex}:${site.index}`, i);
  }

  const blocks: SirBlock[] = fn.blocks.map((block, b) => {
    const instructions = block.instructions.map((instr, i) => {
      const siteIndex = byPlace.get(`${b}:${i}`);
      if (siteIndex === undefined) return instr;
      const site = sites[siteIndex];
      const decided = status.get(siteIndex);
      if (site === undefined || decided === undefined || decided.status !== "stack") return instr;
      if (site.type === null) return instr;
      const rewritten: SirInstr = {
        opcode: "stack_alloc",
        result: instr.result,
        operands: [site.type],
        type: instr.type,
      };
      return rewritten;
    });
    const unchanged = instructions.every((instr, i) => instr === block.instructions[i]);
    return unchanged ? block : { label: block.label, instructions };
  });

  const decisions: EscapeDecision[] = [];
  let stack = 0;
  let escaped = 0;
  for (let i = 0; i < sites.length; i += 1) {
    const site = sites[i];
    const decided = status.get(i);
    if (site === undefined || decided === undefined) continue;
    decisions.push({
      fn: fn.name,
      block: site.block,
      index: site.index,
      result: site.result,
      type: site.type,
      status: decided.status,
      reason: decided.reason,
      detail: decided.detail,
    });
    if (decided.status === "stack") stack += 1;
    else escaped += 1;
  }

  return {
    function: { name: fn.name, params: fn.params, result: fn.result, blocks },
    decisions,
    escaped,
    stack,
  };
}

/** Run escape analysis over every function of a module, in order. The input is never mutated. */
export function escapeModule(module: SirModule): EscapeResult {
  const functions: SirFunction[] = [];
  const decisions: EscapeDecision[] = [];
  let escaped = 0;
  let stack = 0;
  for (const fn of module.functions) {
    const done = escapeFunction(fn);
    functions.push(done.function);
    decisions.push(...done.decisions);
    escaped += done.escaped;
    stack += done.stack;
  }
  return { module: { functions }, decisions, escaped, stack };
}

/** The decisions and the counts as text: one header line, then one line per allocation.
 *
 * ```
 * escape analysis: 2 alloc(s), 1 stack, 1 escaped
 * local/entry#0 %0 T: stack (local: no use lets the reference out)
 * keep/entry#0 %0 T: escaped (returned: used by `return %0`)
 * ```
 */
export function escapeReport(result: EscapeCounts): string {
  const lines = [
    `escape analysis: ${result.decisions.length} alloc(s), ${result.stack} stack, ${result.escaped} escaped`,
  ];
  for (const decision of result.decisions) {
    const where = `${decision.fn ?? "<anonymous>"}/${decision.block}#${decision.index}`;
    const type = decision.type ?? "?";
    lines.push(`${where} ${decision.result} ${type}: ${decision.status} (${decision.reason}: ${decision.detail})`);
  }
  return `${lines.join("\n")}\n`;
}
