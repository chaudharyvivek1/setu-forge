/** Setu SIR - drop and defer insertion (PASS-021, WP-057).
 *
 * The pass reads a SIR module - the shape `src/sir/text.ts` parses and prints - and returns the
 * same module with the destructor (`drop`) and deferred (`call`) points made explicit. It is a
 * pure function of its input: no IO, no clock, no state between calls, and the input module is
 * never mutated.
 *
 * ## What the pass does
 *
 * **Drops.** Every value that owns a resource is dropped on every exit path of the block that
 * creates it. The `drop` instruction (IR-078) runs the destructor of a value; `defer_push`
 * (IR-079) schedules a call at block exit.
 *
 * The textual SIR form has no scope syntax, so the **basic block is the scope**: a value owns a
 * resource from the instruction that creates it to the terminator of that block, and the drop is
 * inserted immediately before the terminator, whatever the terminator is. That is "every exit
 * path": the normal end (`jump`, `branch`, `switch_*`, `catch_tag`), `return`, `throw`, `panic`
 * and `handoff`. Values are dropped in reverse creation order.
 *
 * **Defers.** A `defer_push %f(%a)` is lowered to a `call` of the same callee and arguments, at
 * every exit of the block that declares it, in reverse declaration order (LIFO). The
 * `defer_push` instruction itself is consumed - the scheduling is what it said, so leaving it
 * behind would schedule the call a second time at the target.
 *
 * Before the terminator the pass writes, in this order:
 *
 *     1. the deferred calls of the block, last declared first;
 *     2. the drops of the values the block still owns, last created first;
 *     3. the terminator.
 *
 * So a deferred call still sees the values it was declared over, and the destructor runs after
 * everything that asked to run before the scope ended.
 *
 * **Error paths.** A `throw`, `panic` or `handoff` terminator is an exit like any other and gets
 * the drops and the deferred calls in front of it. A protected region (`try_start bb_handler`) is
 * an error edge too: when the block owns a value or has a pending defer at the `try_start`, the
 * handler label is redirected to a new trampoline block `<handler>.drop` that runs the deferred
 * calls, drops those values and jumps to the handler. The trampoline is appended to the function's
 * block list in creation order. It is skipped when the handler block holds a `phi` (its
 * predecessor list would change, and the `phi` entries are the handler's own business) and when
 * the label names no block of the function (that is the verifier's `SIR-E006` to report).
 *
 * ## Which values own a resource
 *
 * | Instruction | Owns when |
 * |---|---|
 * | `alloc`, `stack_alloc` | always - the allocation is the resource |
 * | `list_new`, `map_new`, `set_new`, `box`, `channel_new` | always - a heap container |
 * | `struct_new`, `enum_new` | the constructed type is a resource type |
 * | `copy`, `closure_new` | the declared type (` : T`) is a resource type |
 *
 * A *resource type* is a type with a destructor, and the caller names them: the SIR text carries
 * no `impl Drop` and no type declarations, so `DropOptions.resourceTypes` is where the drop table
 * lives. Nothing else is owned: a parameter is borrowed, a `const` is a value, and a value read
 * out of a field (`field_get`) is not tracked separately from the value that holds it.
 *
 * Ownership ends at:
 *
 * - `drop %v` - the value was released already, so the pass inserts nothing for it (this is what
 *   makes a second run of the pass insert nothing);
 * - `move %d = %v` - the source transfers to the destination, which takes its place in the drop
 *   order;
 * - the value operands of `return`, `throw` and `handoff` - they leave the frame, so they are not
 *   dropped by it.
 *
 * ## Checks
 *
 * The two checks the pass page names, reported as diagnostics on the result (the pass itself
 * never throws and never drops an instruction because of a diagnostic; the driver decides):
 *
 * - `SIR-DROP-BORROWED` - "drop on a borrowed value": a `drop %v` whose register is a parameter of
 *   the function. A parameter is borrowed by the callee, so its destructor is the caller's.
 * - `SIR-DROP-DEFER-CONST` - "defer in a const context": a `defer_push` in a function the caller
 *   named in `DropOptions.constFunctions`. A const value is evaluated at compile time and must be
 *   pure; scheduling a call at exit is not.
 *
 * The codes are the SIR layer's own (`SIR-DROP-*`), like the `SIR-TEXT-*` of `src/sir/text.ts`:
 * they are not E-codes of the plan's catalogue, because this pass works on an internal artefact.
 * Every diagnostic carries a stable code, a title, a cause, a fix and its position.
 *
 * ## What the pass does not do
 *
 * - A block is the scope, so a value that a later block creates and a still-later block leaks is
 *   not tracked across blocks; there is no scope marker in the textual form to key on.
 * - An exception raised by a *call* inside a protected region, after values were created in the
 *   same block, is not covered: the trampoline drops what the block owned when the region began,
 *   not what it acquired inside it. Covering that needs a drop at every may-throw instruction,
 *   which is a split the verifier's own instruction table would have to drive.
 * - A value returned through a field (`return %f.x`) does not transfer ownership of the holder.
 * - `mut`-captured defer semantics (the language reference says a defer sees the value at exit)
 *   are the target's: the pass copies the operand registers of the `defer_push` as written.
 *
 * ## Determinism
 *
 * Blocks are visited in order and instructions in order, so the same input always gives the same
 * module, the same counts and the same diagnostics in the same order. The only names the pass
 * invents are `%_defer<N>` (the discarded destination of a deferred call) and `<label>.drop`
 * (`<label>.drop2`, ... when taken); both are chosen as the first free name, and the names already
 * in the function are read off the function itself.
 *
 * Plan: PASS-021, LANG-053 (defer), IR-078 (drop), IR-079 (defer_push), WP-057.
 */

import { SIR_TERMINATORS, type SirOpcode } from "../sir/instructions.js";
import type { SirBlock, SirFunction, SirInstr, SirModule } from "../sir/text.js";

/* --------------------------------------------------------------- options */

/** What the pass needs to know about the program that the SIR text cannot say. */
export interface DropOptions {
  /** The type names that carry a destructor: `struct_new`, `enum_new`, `copy` and `closure_new`
   *  of one of these own a resource. Default: none. */
  readonly resourceTypes?: readonly string[];
  /** The names of the functions the caller knows are evaluated at compile time (a const or
   *  comptime context). A `defer_push` in one of them is reported as `SIR-DROP-DEFER-CONST`.
   *  Default: none. */
  readonly constFunctions?: readonly string[];
}

/** The options of a run that names no resource type and no const function. */
export const DEFAULT_DROP_OPTIONS: DropOptions = Object.freeze({});

/* ----------------------------------------------------------- diagnostics */

/** The codes this pass reports. SIR-layer codes, not E-codes of the plan's catalogue. */
export type DropDiagnosticCode = "SIR-DROP-BORROWED" | "SIR-DROP-DEFER-CONST";

/** One finding of the pass, with a stable code, a cause, a fix and a position. */
export interface DropDiagnostic {
  /** `SIR-DROP-BORROWED` or `SIR-DROP-DEFER-CONST`. */
  readonly code: DropDiagnosticCode;
  /** The one-line title: "drop on a borrowed value", "defer in a const context". */
  readonly title: string;
  /** What was found. */
  readonly cause: string;
  /** What to write instead. */
  readonly fix: string;
  /** The function the finding is in, or `null` for an anonymous fragment. */
  readonly fn: string | null;
  /** The label of the block the finding is in. */
  readonly block: string;
  /** The 0-based index of the instruction in the block, in the input module. */
  readonly index: number;
}

/** The title of each diagnostic code. */
export const DROP_DIAGNOSTIC_TITLES: Readonly<Record<DropDiagnosticCode, string>> = Object.freeze({
  "SIR-DROP-BORROWED": "drop on a borrowed value",
  "SIR-DROP-DEFER-CONST": "defer in a const context",
});

/* --------------------------------------------------------------- reports */

/** What the pass did to one function. */
export interface DropFunctionReport {
  /** The function's name, or `null` for an anonymous fragment. */
  readonly fn: string | null;
  /** How many `drop` instructions were inserted. */
  readonly dropsInserted: number;
  /** How many `defer_push` instructions were lowered (and removed). */
  readonly defersLowered: number;
  /** How many deferred `call` instructions were inserted - one per exit of the defer's block. */
  readonly deferredCallsInserted: number;
  /** How many unwind trampoline blocks were added for a `try_start`. */
  readonly trampolinesAdded: number;
  /** The findings, in block and instruction order. */
  readonly diagnostics: readonly DropDiagnostic[];
}

/** One function, rewritten, with its report. */
export interface DropFunctionResult {
  /** The rewritten function. */
  readonly function: SirFunction;
  /** What was inserted. */
  readonly report: DropFunctionReport;
}

/** The rewritten module, the counts and the findings. */
export interface DropResult {
  /** The module with the drop and defer points inserted. */
  readonly module: SirModule;
  /** How many `drop` instructions were inserted, over the whole module. */
  readonly dropsInserted: number;
  /** How many `defer_push` instructions were lowered, over the whole module. */
  readonly defersLowered: number;
  /** How many deferred `call` instructions were inserted, over the whole module. */
  readonly deferredCallsInserted: number;
  /** How many unwind trampolines were added, over the whole module. */
  readonly trampolinesAdded: number;
  /** Every finding, in function, block and instruction order. */
  readonly diagnostics: readonly DropDiagnostic[];
  /** One report per function, in module order. */
  readonly functions: readonly DropFunctionReport[];
}

/* --------------------------------------------------- the ownership table */

/** The opcodes whose result owns a resource whenever it produces one. */
export const OWNING_OPCODES: readonly SirOpcode[] = Object.freeze([
  "alloc",
  "stack_alloc",
  "list_new",
  "map_new",
  "set_new",
  "box",
  "channel_new",
] as const);

/** The opcodes whose result owns a resource only when the type it names is a resource type. */
export const CONDITIONALLY_OWNING_OPCODES: readonly SirOpcode[] = Object.freeze([
  "struct_new",
  "enum_new",
  "closure_new",
  "copy",
] as const);

/** The opcodes that create a value (they write a destination). */
const OWNING: ReadonlySet<string> = new Set<string>([...OWNING_OPCODES, ...CONDITIONALLY_OWNING_OPCODES]);

/** The leading type name of an operand text: `Point { x: %a }` is `Point`, `Shape.Circle(%a)` is
 *  `Shape.Circle`, `File` is `File`. */
function leadingType(text: string): string {
  const trimmed = text.trim();
  const cut = trimmed.search(/[({[\s]/);
  return cut === -1 ? trimmed : trimmed.slice(0, cut);
}

/** The type name an owning instruction constructs, or `null` when the instruction does not
 *  create an owned value. `resourceTypes` is the drop table: the type names with a destructor. */
export function ownedResourceType(instr: SirInstr, resourceTypes: ReadonlySet<string> = new Set()): string | null {
  if (instr.result === null) return null;
  if (!OWNING.has(instr.opcode)) return null;
  const text = instr.operands.join(" ");
  switch (instr.opcode) {
    case "alloc": {
      const m = /^new\s+(\S+)$/.exec(text);
      return m?.[1] ?? null;
    }
    case "stack_alloc":
      return leadingType(text) === "" ? null : leadingType(text);
    case "list_new":
    case "map_new":
    case "set_new":
    case "box":
    case "channel_new":
      return instr.type ?? instr.opcode;
    case "struct_new":
    case "enum_new": {
      const name = leadingType(text);
      return resourceTypes.has(name) ? name : null;
    }
    case "copy":
    case "closure_new": {
      const name = instr.type;
      return name !== null && resourceTypes.has(name) ? name : null;
    }
    default:
      return null;
  }
}

/* --------------------------------------------------------- small helpers */

/** True when `opcode` ends its block. */
function isTerminator(opcode: SirOpcode): boolean {
  return SIR_TERMINATORS.includes(opcode);
}

/** The value operands a terminator transfers out of the frame, so that they are not dropped. */
function transferredOperands(instr: SirInstr): readonly string[] {
  if (instr.opcode === "return" || instr.opcode === "throw" || instr.opcode === "handoff") return instr.operands;
  return [];
}

/** The `drop` instruction for one register. */
function dropInstr(reg: string): SirInstr {
  return { opcode: "drop", result: null, operands: [reg], type: null };
}

/** The `call` instruction a `defer_push` lowers to, with a discarded destination. */
function deferredCallInstr(defer: SirInstr, dest: string): SirInstr {
  return { opcode: "call", result: dest, operands: [...defer.operands], type: null };
}

/** The `jump` that ends an unwind trampoline. */
function jumpInstr(label: string): SirInstr {
  return { opcode: "jump", result: null, operands: [label], type: null };
}

/** Every register name the function mentions, so that an invented name never collides. */
function collectRegisters(fn: SirFunction): Set<string> {
  const taken = new Set<string>();
  for (const param of fn.params) taken.add(param.name);
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.result !== null) taken.add(instr.result);
      for (const operand of instr.operands) {
        for (const m of operand.matchAll(/%[A-Za-z0-9_]+/g)) taken.add(m[0]);
      }
    }
  }
  return taken;
}

/** True when the block holds a `phi`: its predecessor list would change under a trampoline. */
function holdsPhi(block: SirBlock | undefined): boolean {
  return block !== undefined && block.instructions.some((instr) => instr.opcode === "phi");
}

/** True when `block` already ends with the drops of `drops` in order, in front of a `jump` - the
 *  trampoline an earlier run of the pass wrote. That is what makes a second run a no-op. */
function alreadyUnwinds(block: SirBlock | undefined, drops: readonly string[]): boolean {
  if (block === undefined || drops.length === 0) return false;
  const instructions = block.instructions;
  const last = instructions[instructions.length - 1];
  if (last === undefined || last.opcode !== "jump") return false;
  const tail = instructions.slice(instructions.length - 1 - drops.length, instructions.length - 1);
  if (tail.length !== drops.length) return false;
  return tail.every((instr, i) => instr.opcode === "drop" && instr.operands[0] === drops[i]);
}

/** The first free label among `base`, `base2`, `base3`, ...; recorded in `labels`. */
function freshLabel(base: string, labels: Set<string>): string {
  if (!labels.has(base)) {
    labels.add(base);
    return base;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${base}${n}`;
    if (!labels.has(candidate)) {
      labels.add(candidate);
      return candidate;
    }
  }
}

/** The position of a register in an owned list, or -1. */
function indexOfOwned(owned: readonly string[], reg: string): number {
  return owned.indexOf(reg);
}

/** Remove a register from an owned list, when it is there. */
function release(owned: string[], reg: string): void {
  const at = indexOfOwned(owned, reg);
  if (at !== -1) owned.splice(at, 1);
}

/* ------------------------------------------------------------ the pass */

/** A counter block the pass fills in while it walks one function. */
interface Counter {
  dropsInserted: number;
  defersLowered: number;
  deferredCallsInserted: number;
  trampolinesAdded: number;
}

/** Insert the drop and defer points of one function. Pure: the input function is not touched. */
export function insertDropsInFunction(fn: SirFunction, options: DropOptions = DEFAULT_DROP_OPTIONS): DropFunctionResult {
  const resourceTypes: ReadonlySet<string> = new Set<string>(options.resourceTypes ?? []);
  const constFunctions: readonly string[] = options.constFunctions ?? [];
  const isConst = fn.name !== null && constFunctions.includes(fn.name);

  const taken = collectRegisters(fn);
  const labels = new Set<string>(fn.blocks.map((block) => block.label));
  const byLabel = new Map<string, SirBlock>();
  for (const block of fn.blocks) if (!byLabel.has(block.label)) byLabel.set(block.label, block);

  let nextDefer = 0;
  const freshDeferDestination = (): string => {
    for (;;) {
      const name = `%_defer${nextDefer}`;
      nextDefer += 1;
      if (!taken.has(name)) {
        taken.add(name);
        return name;
      }
    }
  };

  const diagnostics: DropDiagnostic[] = [];
  const report = (code: DropDiagnosticCode, block: string, index: number, cause: string, fix: string): void => {
    diagnostics.push({ code, title: DROP_DIAGNOSTIC_TITLES[code], cause, fix, fn: fn.name, block, index });
  };

  const counts: Counter = { dropsInserted: 0, defersLowered: 0, deferredCallsInserted: 0, trampolinesAdded: 0 };
  const blocks: SirBlock[] = [];
  const trampolines: SirBlock[] = [];

  for (const block of fn.blocks) {
    /** The registers the block owns at the current point, in creation order. */
    const owned: string[] = [];
    /** The `defer_push` instructions pending at the current point, in declaration order. */
    const pending: SirInstr[] = [];
    const out: SirInstr[] = [];

    let terminatorAt = block.instructions.findIndex((instr) => isTerminator(instr.opcode));
    if (terminatorAt === -1) terminatorAt = block.instructions.length;

    /** The instructions an exit writes before its terminator: the deferred calls, last declared
     *  first, then the drops of the values the exit does not transfer, last created first. */
    const exitInstrs = (ownedNow: readonly string[], pendingNow: readonly SirInstr[], transferred: readonly string[]): SirInstr[] => {
      const exit: SirInstr[] = [];
      for (const defer of [...pendingNow].reverse()) {
        exit.push(deferredCallInstr(defer, freshDeferDestination()));
        counts.deferredCallsInserted += 1;
      }
      for (const reg of [...ownedNow].reverse()) {
        if (transferred.includes(reg)) continue;
        exit.push(dropInstr(reg));
        counts.dropsInserted += 1;
      }
      return exit;
    };

    for (let i = 0; i < block.instructions.length; i += 1) {
      const instr = block.instructions[i];
      if (instr === undefined) continue;

      /* The exit: the deferred calls (last first), then the drops (last created first), then
       * the terminator itself. Instructions after the terminator are copied through untouched. */
      if (i === terminatorAt) {
        out.push(...exitInstrs(owned, pending, transferredOperands(instr)));
        out.push(instr);
        continue;
      }

      if (i > terminatorAt) {
        out.push(instr);
        continue;
      }

      switch (instr.opcode) {
        case "drop": {
          const reg = instr.operands[0];
          if (reg !== undefined) {
            if (fn.params.some((param) => param.name === reg)) {
              report(
                "SIR-DROP-BORROWED",
                block.label,
                i,
                `\`drop ${reg}\` releases the parameter \`${reg}\`, which the function only borrows`,
                `drop the value where it is owned, or take it as an owned parameter and let the caller keep it`,
              );
            }
            release(owned, reg);
          }
          out.push(instr);
          continue;
        }
        case "defer_push": {
          if (isConst) {
            report(
              "SIR-DROP-DEFER-CONST",
              block.label,
              i,
              `\`${fn.name ?? "<anonymous>"}\` is a const context and \`defer_push ${instr.operands.join(" ")}\` schedules a call at exit`,
              "evaluate the value at compile time with a pure expression, or move the defer into a runtime function",
            );
          }
          pending.push(instr);
          counts.defersLowered += 1;
          continue;
        }
        case "move": {
          const dest = instr.result;
          const src = instr.operands[0];
          const at = src === undefined ? -1 : indexOfOwned(owned, src);
          if (dest !== null) {
            if (at !== -1 && src !== undefined) {
              owned[at] = dest;
            } else if (instr.type !== null && resourceTypes.has(instr.type)) {
              owned.push(dest);
            }
          }
          out.push(instr);
          continue;
        }
        case "try_start": {
          const handler = instr.operands[0];
          const drops = [...owned].reverse();
          const defers = [...pending].reverse();
          const target = handler === undefined ? undefined : byLabel.get(handler);
          if (
            handler !== undefined &&
            target !== undefined &&
            !holdsPhi(target) &&
            !alreadyUnwinds(target, drops) &&
            (drops.length > 0 || defers.length > 0)
          ) {
            const label = freshLabel(`${handler}.drop`, labels);
            const instructions: SirInstr[] = [];
            for (const defer of defers) {
              instructions.push(deferredCallInstr(defer, freshDeferDestination()));
              counts.deferredCallsInserted += 1;
            }
            for (const reg of drops) {
              instructions.push(dropInstr(reg));
              counts.dropsInserted += 1;
            }
            instructions.push(jumpInstr(handler));
            trampolines.push({ label, instructions });
            counts.trampolinesAdded += 1;
            out.push({ ...instr, operands: [label] });
            continue;
          }
          out.push(instr);
          continue;
        }
        default: {
          if (ownedResourceType(instr, resourceTypes) !== null && instr.result !== null) owned.push(instr.result);
          out.push(instr);
          continue;
        }
      }
    }

    /* A block with no terminator - invalid SIR, which the verifier reports - still exits at its
     * end: the deferred calls and the drops go there. */
    if (terminatorAt === block.instructions.length) out.push(...exitInstrs(owned, pending, []));

    blocks.push({ label: block.label, instructions: out });
  }

  const rewritten: SirFunction = {
    name: fn.name,
    params: fn.params,
    result: fn.result,
    blocks: [...blocks, ...trampolines],
  };

  return {
    function: rewritten,
    report: {
      fn: fn.name,
      dropsInserted: counts.dropsInserted,
      defersLowered: counts.defersLowered,
      deferredCallsInserted: counts.deferredCallsInserted,
      trampolinesAdded: counts.trampolinesAdded,
      diagnostics,
    },
  };
}

/** Insert the drop and defer points of a module. Pure: the input module is not touched. */
export function insertDrops(module: SirModule, options: DropOptions = DEFAULT_DROP_OPTIONS): DropResult {
  const functions: SirFunction[] = [];
  const reports: DropFunctionReport[] = [];
  const diagnostics: DropDiagnostic[] = [];
  let dropsInserted = 0;
  let defersLowered = 0;
  let deferredCallsInserted = 0;
  let trampolinesAdded = 0;

  for (const fn of module.functions) {
    const result = insertDropsInFunction(fn, options);
    functions.push(result.function);
    reports.push(result.report);
    diagnostics.push(...result.report.diagnostics);
    dropsInserted += result.report.dropsInserted;
    defersLowered += result.report.defersLowered;
    deferredCallsInserted += result.report.deferredCallsInserted;
    trampolinesAdded += result.report.trampolinesAdded;
  }

  return {
    module: { functions },
    dropsInserted,
    defersLowered,
    deferredCallsInserted,
    trampolinesAdded,
    diagnostics,
    functions: reports,
  };
}
