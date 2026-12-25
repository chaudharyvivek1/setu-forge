/** Setu compiler — the state machine an async function lowers to, and its `step` function.
 *
 * This module is the *output* representation of PASS-022 (`src/async/lower.ts` builds it) and
 * the executor that gives it a meaning. It is what a backend would read: the lowering writes a
 * machine, the backend turns the machine into its own resume form (JS: a generator or a
 * `switch`; Python: `async def`; Go: a goroutine plus a channel — LANG-064).
 *
 * ## The shape of the machine
 *
 * A lowered async function is
 *
 *   - a **state** enum: one discriminant value per suspension point, plus the entry state 0.
 *     `machine.states[i].id` is the discriminant value, `machine.discriminant` its field name;
 *   - a **frame struct**: the locals the machine keeps — `machine.locals`, each with a slot
 *     and, for a parameter, its parameter position. Not every state needs every local: the
 *     **live locals** of a state are `machine.states[i].liveLocals`, and those are exactly
 *     the fields the frame must carry when the machine suspends *into* that state;
 *   - **code**: a flat instruction array, `machine.instructions`, addressed by program
 *     counter (pc). Control flow is explicit: `jump` and `branch` name a label, and
 *     `machine.labels` maps a label to its pc;
 *   - **states as entry points**: `machine.states[i].entry` is the pc the state starts at.
 *     State 0 starts at pc 0 and carries the arguments; state `k+1` starts just after the
 *     await instruction that suspends into it (`resumedFrom` = that await's id, `resumedInto`
 *     = the local that receives the awaited value).
 *
 * The code is flat rather than one block per state because a state's region is not a
 * contiguous range once the function has a loop: an await inside a `while` body suspends and
 * resumes into the same region the loop jumps back to. A flat array with explicit jumps is
 * the honest representation of that, and `step` walks it exactly as a generated `switch`
 * would.
 *
 * ## The `step` function
 *
 * `step(machine, frame, input)` is the transition function: it runs the code from the frame's
 * state entry until the machine either suspends or returns, and reports which of the two
 * happened:
 *
 *   - `{ kind: "pending", frame, awaitId, callee, args, future }` — the machine reached an
 *     await. `frame` is the state to resume, carrying **only** that state's live locals; the
 *     caller resolves the awaited value (call `callee` with `args`, or resolve the future the
 *     `future` field holds) and passes it back as `input` to the next `step`;
 *   - `{ kind: "done", value }` — the machine returned; `value` is the function's result.
 *
 * `input` is the value of the awaited expression. It is ignored when the frame is in the
 * entry state 0 (the arguments are already in the frame) and is bound to `resumedInto` when
 * the frame is in a resume state.
 *
 * `run(machine, args, resolve)` drives `step` to completion for a machine whose awaits a
 * callback can answer; the tests use it to check that a lowered machine computes what the
 * source function says.
 *
 * ## Purity
 *
 * `step` and `run` never mutate the machine, and they copy the frame they are given instead
 * of writing through it: the same machine, frame and input always give the same outcome.
 * `resolve` is the one place a caller can introduce effects — the machine itself has none.
 *
 * Plan: PASS-022 (async lowering), IR-069 (the SIR `await` instruction), LANG-064 (async functions), WP-070.
 */

import type { AirBinaryOperator, AirLiteralValue } from "./ir.js";

/** A runtime value of the machine: the literal kinds the AIR carries. */
export type AsyncValue = AirLiteralValue;

/** One local of the machine — a field of the frame struct. `slot` is its field index in
 *  `machine.locals`; `param` is true for a parameter, in parameter order. */
export interface MachineLocal {
  readonly name: string;
  readonly slot: number;
  readonly type: string | null;
  readonly param: boolean;
}

/** One instruction of the machine. Every operation names its operands by local name, and
 *  writes its result to `dst`. `return` and the control-flow operations write nothing. */
export type MachineOp =
  /** `dst = <literal>` */
  | { readonly op: "const"; readonly dst: string; readonly value: AirLiteralValue }
  /** `dst = src` */
  | { readonly op: "copy"; readonly dst: string; readonly src: string }
  /** `dst = left <operator> right` */
  | {
      readonly op: "binary";
      readonly dst: string;
      readonly operator: AirBinaryOperator;
      readonly left: string;
      readonly right: string;
    }
  /** `dst = callee(args…)` — a synchronous call. */
  | {
      readonly op: "call";
      readonly dst: string;
      readonly callee: string;
      readonly args: readonly string[];
    }
  /** `dst = await …` — the suspension point. The awaited expression is either a call
   *  (`callee` + `args`) or a future held in a local (`future`); the other is `null`.
   *  `awaitId` is the await's index, which also names the state it resumes into. */
  | {
      readonly op: "await";
      readonly dst: string;
      readonly awaitId: number;
      readonly callee: string | null;
      readonly args: readonly string[];
      readonly future: string | null;
    }
  /** `goto target` */
  | { readonly op: "jump"; readonly target: string }
  /** `if condition goto then else goto otherwise` */
  | { readonly op: "branch"; readonly condition: string; readonly then: string; readonly otherwise: string }
  /** `return value`, or `return` when `value` is `null` (unit). */
  | { readonly op: "return"; readonly value: string | null };

/** One instruction with its program counter. */
export interface MachineInstr {
  readonly index: number;
  readonly op: MachineOp;
}

/** A label and the pc it names. */
export interface MachineLabel {
  readonly label: string;
  readonly pc: number;
}

/** One state: a discriminant value, the pc it starts at, and the locals it needs. */
export interface MachineState {
  /** The discriminant value (0 is the entry state). */
  readonly id: number;
  /** The pc execution starts at when the machine is in this state. */
  readonly entry: number;
  /** The locals that must be present in the frame on entry to this state, sorted by name.
   *  For a resume state this is the set the machine carries across the await that leads
   *  here; for state 0 it is the parameters the body reads before writing them. */
  readonly liveLocals: readonly string[];
  /** `entry` for state 0; `resume` for a state that follows an await. */
  readonly kind: "entry" | "resume";
  /** The id of the await that suspends into this state, or `null` for the entry state. */
  readonly resumedFrom: number | null;
  /** The local that receives the awaited value on resume, or `null` for the entry state. */
  readonly resumedInto: string | null;
}

/** A lowered async function: the state enum, the frame struct and the step function's code. */
export interface StateMachine {
  /** The lowered function's name. */
  readonly name: string;
  /** The name of the discriminant field of the state enum. */
  readonly discriminant: string;
  /** The frame struct's fields: every local the machine holds, in slot order. */
  readonly locals: readonly MachineLocal[];
  /** The code, in pc order. */
  readonly instructions: readonly MachineInstr[];
  /** The labels the jumps name. */
  readonly labels: readonly MachineLabel[];
  /** The states, in id order: state 0 then one per await, in await order. */
  readonly states: readonly MachineState[];
  /** How many suspension points the machine has. */
  readonly awaitCount: number;
  /** The lowered function's return type as written, or `null`. */
  readonly returnType: string | null;
}

/** The discriminant field name every machine uses. */
export const STATE_DISCRIMINANT = "state";

/** A suspended machine: the state it is in and the locals that state carries. */
export interface Frame {
  readonly state: number;
  readonly locals: Readonly<Record<string, AsyncValue>>;
}

/** What one `step` did. */
export type StepOutcome =
  | {
      /** The machine suspended at an await and wants the awaited value. */
      readonly kind: "pending";
      /** The frame to resume: the resume state, carrying only its live locals. */
      readonly frame: Frame;
      readonly awaitId: number;
      readonly callee: string | null;
      readonly args: readonly AsyncValue[];
      readonly future: AsyncValue;
    }
  | {
      /** The machine returned. */
      readonly kind: "done";
      readonly value: AsyncValue;
    };

/** The label-to-pc map of a machine. */
export function labelIndex(machine: StateMachine): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const entry of machine.labels) map.set(entry.label, entry.pc);
  return map;
}

/** The state with the given discriminant value, or `undefined`. */
export function stateOf(machine: StateMachine, id: number): MachineState | undefined {
  return machine.states.find((s) => s.id === id);
}

/** The frame struct's fields for one state: the locals that state carries. This is the
 *  per-state view of the struct — the same names `liveLocals` holds, in slot order. */
export function frameLayout(machine: StateMachine, stateId: number): readonly MachineLocal[] {
  const state = stateOf(machine, stateId);
  if (state === undefined) return [];
  const live = new Set(state.liveLocals);
  return machine.locals.filter((local) => live.has(local.name));
}

/** The frame a call starts with: state 0, and the arguments in the parameter locals. */
export function initialFrame(machine: StateMachine, args: readonly AsyncValue[]): Frame {
  const params = machine.locals.filter((local) => local.param);
  if (params.length !== args.length) {
    throw new RangeError(
      `machine ${machine.name} takes ${params.length} argument(s), got ${args.length}`,
    );
  }
  const locals: Record<string, AsyncValue> = {};
  for (let i = 0; i < params.length; i += 1) {
    const param = params[i];
    if (param === undefined) continue;
    const value = args[i];
    locals[param.name] = value === undefined ? null : value;
  }
  return { state: 0, locals };
}

/** How many instructions one `step` may run before the machine is declared stuck. A machine
 *  that has not suspended or returned after this many instructions is a lowering bug (a jump
 *  that never leaves the state), and the executor refuses to hang on it. */
const STEP_BUDGET = 1_000_000;

/** The error a malformed machine raises: a pc that leaves the code, a label that is not
 *  defined, or a local the machine does not hold. The lowering never produces one; this is
 *  the executor refusing to guess. */
export class MachineError extends Error {
  override readonly name = "MachineError";
}

/** Run the machine from `frame` until it suspends or returns.
 *
 * `input` is the value of the awaited expression: ignored for the entry state, bound to the
 * resume state's `resumedInto` local otherwise. The frame given is not mutated. */
export function step(machine: StateMachine, frame: Frame, input: AsyncValue = null): StepOutcome {
  const state = stateOf(machine, frame.state);
  if (state === undefined) throw new MachineError(`machine ${machine.name} has no state ${frame.state}`);
  const env: Record<string, AsyncValue> = { ...frame.locals };
  const known = new Set(machine.locals.map((local) => local.name));
  const read = (name: string): AsyncValue => {
    if (!known.has(name)) throw new MachineError(`machine ${machine.name} has no local ${name}`);
    const value = env[name];
    return value === undefined ? null : value;
  };
  const write = (name: string, value: AsyncValue): void => {
    if (!known.has(name)) throw new MachineError(`machine ${machine.name} has no local ${name}`);
    env[name] = value;
  };
  if (state.resumedInto !== null) write(state.resumedInto, input);

  const labels = labelIndex(machine);
  const jump = (label: string): number => {
    const pc = labels.get(label);
    if (pc === undefined) throw new MachineError(`machine ${machine.name} has no label ${label}`);
    return pc;
  };

  let pc = state.entry;
  let executed = 0;
  for (;;) {
    executed += 1;
    if (executed > STEP_BUDGET) {
      throw new MachineError(
        `machine ${machine.name} ran ${STEP_BUDGET} instructions without suspending or returning`,
      );
    }
    const instr = machine.instructions[pc];
    if (instr === undefined) throw new MachineError(`machine ${machine.name} ran off the code at pc ${pc}`);
    const op = instr.op;
    switch (op.op) {
      case "const":
        write(op.dst, op.value);
        pc += 1;
        break;
      case "copy":
        write(op.dst, read(op.src));
        pc += 1;
        break;
      case "binary":
        write(op.dst, applyBinary(op.operator, read(op.left), read(op.right)));
        pc += 1;
        break;
      case "call":
        write(op.dst, callSync(op.callee, op.args.map(read)));
        pc += 1;
        break;
      case "await": {
        const resume = machine.states.find((s) => s.resumedFrom === op.awaitId);
        if (resume === undefined) {
          throw new MachineError(`machine ${machine.name} has no resume state for await ${op.awaitId}`);
        }
        const saved: Record<string, AsyncValue> = {};
        for (const name of resume.liveLocals) saved[name] = read(name);
        const future = op.future === null ? null : read(op.future);
        return {
          kind: "pending",
          frame: { state: resume.id, locals: saved },
          awaitId: op.awaitId,
          callee: op.callee,
          args: op.args.map(read),
          future,
        };
      }
      case "jump":
        pc = jump(op.target);
        break;
      case "branch":
        pc = truthy(read(op.condition)) ? jump(op.then) : jump(op.otherwise);
        break;
      case "return":
        return { kind: "done", value: op.value === null ? null : read(op.value) };
    }
  }
}

/** Answer one await: the value `callee(args…)` (or the future) resolves to. */
export type AwaitResolver = (
  callee: string | null,
  args: readonly AsyncValue[],
  future: AsyncValue,
) => AsyncValue;

/** Drive a machine to completion, answering each await with `resolve`.
 *
 * Throws `MachineError` if the machine suspends more times than it has awaits — a machine
 * that loops for ever on a resume is a lowering bug, not a program. */
export function run(machine: StateMachine, args: readonly AsyncValue[], resolve: AwaitResolver): AsyncValue {
  let frame = initialFrame(machine, args);
  let input: AsyncValue = null;
  let steps = 0;
  const limit = (machine.awaitCount + 1) * 64 + 64;
  for (;;) {
    const outcome = step(machine, frame, input);
    steps += 1;
    if (outcome.kind === "done") return outcome.value;
    if (steps > limit) throw new MachineError(`machine ${machine.name} did not finish within ${limit} steps`);
    input = resolve(outcome.callee, outcome.args, outcome.future);
    frame = outcome.frame;
  }
}

/** Truthiness for a branch: `false`, `null`, `0` and `""` are false, everything else is true. */
function truthy(value: AsyncValue): boolean {
  return !(value === false || value === null || value === 0 || value === "");
}

/** A synchronous call of a named function. The machine does not know the callee: the calls
 *  the AIR carries are the language's pure operations plus whatever the driver provides, so
 *  the machine's own builtins are the arithmetic-free ones below. */
function callSync(callee: string, args: readonly AsyncValue[]): AsyncValue {
  switch (callee) {
    case "len":
      return typeof args[0] === "string" ? args[0].length : 0;
    case "to_string":
      return String(args[0] ?? "");
    case "abs": {
      const n = args[0];
      return typeof n === "number" ? Math.abs(n) : null;
    }
    default:
      throw new MachineError(`the machine has no synchronous callee ${callee}`);
  }
}

/** The meaning of the binary operators on machine values. */
export function applyBinary(operator: AirBinaryOperator, left: AsyncValue, right: AsyncValue): AsyncValue {
  switch (operator) {
    case "and":
      return truthy(left) && truthy(right);
    case "or":
      return truthy(left) || truthy(right);
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case "+":
      if (typeof left === "string" || typeof right === "string") return `${left ?? ""}${right ?? ""}`;
      return numberOf(left) + numberOf(right);
    case "-":
      return numberOf(left) - numberOf(right);
    case "*":
      return numberOf(left) * numberOf(right);
    case "/":
      return numberOf(left) / numberOf(right);
    case "%":
      return numberOf(left) % numberOf(right);
    case "<":
      return compare(left, right) < 0;
    case "<=":
      return compare(left, right) <= 0;
    case ">":
      return compare(left, right) > 0;
    case ">=":
      return compare(left, right) >= 0;
  }
}

/** A value read as a number: `null` and `false` are 0, `true` is 1, a string parses. */
function numberOf(value: AsyncValue): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const n = Number(value);
    return Number.isNaN(n) ? 0 : n;
  }
  return 0;
}

/** Ordering: numbers numerically, strings by code unit, everything else by number. */
function compare(left: AsyncValue, right: AsyncValue): number {
  if (typeof left === "string" && typeof right === "string") {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  const a = numberOf(left);
  const b = numberOf(right);
  return a < b ? -1 : a > b ? 1 : 0;
}
