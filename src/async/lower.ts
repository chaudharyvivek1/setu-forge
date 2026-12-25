/** Setu compiler — async lowering to state machines (WP-070, PASS-022).
 *
 * PASS-022: "Converts async functions into state machines with resume points."
 *
 * ## What the pass does
 *
 * An `async fn` (LANG-064) is a function that may suspend at an `await` (LANG-083). The
 * lowering rewrites it into a machine that never suspends: each await becomes a *state*
 * boundary, and the machine is driven one state at a time by `step` in `src/async/machine.ts`,
 * which either returns the function's value or reports `pending` with the frame to resume.
 *
 * The pass reads the await-aware AIR of `src/async/ir.ts` (see that file for why the pass does
 * not read the HIR: the HIR has no `await` node yet) and produces a `StateMachine`:
 *
 *   - **state enum** — `machine.states`, one discriminant value per await plus the entry
 *     state 0; `machine.discriminant` names the field (`state`);
 *   - **frame struct** — `machine.locals`, every local the machine holds; the *live locals*
 *     of a state are `machine.states[i].liveLocals`, the fields the frame carries when the
 *     machine suspends into that state;
 *   - **code** — a flat instruction array with explicit jumps, and `machine.labels`;
 *   - **`step(state, input)`** — `step` in `src/async/machine.ts`, which runs the code from
 *     the state's entry pc until it suspends or returns.
 *
 * ## How the code is emitted
 *
 * | source | code |
 * |---|---|
 * | `let x = e` | evaluate `e` into `x` |
 * | `x = e` | evaluate `e` into `x` |
 * | `e;` | evaluate `e` into a fresh temporary and drop it |
 * | `return e` | evaluate `e` into a temporary, `return` it |
 * | `if c { a } else { b }` | `branch` on `c`, the two blocks, a `jump` over `b` |
 * | `while c { b }` | a label before `c`, `branch` to the body, a `jump` back |
 * | `f(a…)` | each argument into a temporary, then `call` |
 * | `a op b` | each side into a temporary, then `binary` |
 * | `await f(a…)` | each argument into a temporary, then `await` with the callee |
 * | `await x` | `await` on the future held in `x` |
 *
 * Every expression is evaluated into a **named local** of the frame — there is no expression
 * stack, because a stack cannot be saved across a suspension point. That is what makes the
 * live-locals analysis meaningful: a value that is still needed after an await is a local
 * that is live at the resume state's entry, and the frame carries exactly those.
 *
 * ## Live locals
 *
 * After the code is emitted the pass runs a backward liveness analysis over it (`liveIn` per
 * pc, standard dataflow to a fixed point, successors from the jumps and branches). The live
 * locals of state `k` are the locals live at the state's entry pc. For a resume state that is
 * exactly the set the frame must hold across the await: `step` saves those, and only those,
 * when it reports `pending`.
 *
 * ## State numbering
 *
 * State 0 is the entry. Await ids are assigned in the order the await instructions are
 * emitted, which is pc order, and await `i` resumes into state `i + 1` at the pc after the
 * await instruction. So a function with no await has one state, a function with one await has
 * two (before and after), and a function with `n` awaits has `n + 1`.
 *
 * An await inside a loop body is one await instruction and one resume state: the loop jumps
 * back to the same code, so the machine suspends and resumes at the same pair of states each
 * time round.
 *
 * ## Checks and failures
 *
 * PASS-022 names two: *await outside async* and *await inside a non-movable state*.
 *
 *   - **await outside async** — an `await` in a function whose `async` flag is false. Reported
 *     as E2016, with the plan's own title, cause and fix (`docs/setu-plan/02-compiler/
 *     diagnostics/E2016.md`);
 *   - **await inside a non-movable state** — an `await` in the condition of an `if` or a
 *     `while`. A condition is decided before the state that follows it exists, so the lowering
 *     does not move a suspension point into one; the programmer evaluates the awaited value
 *     into a local first. The plan names this check without a diagnostic code, so the record
 *     carries the pass's own code string, `PASS-022/non-movable-await`.
 *
 * Two more rejections come from the AIR's own contract (see `src/async/ir.ts`): an `await` on
 * an operand that is neither a call nor a local (E5012, "await on a non-future value"), and a
 * local that is used before it is declared or declared twice (`PASS-022/unknown-local`,
 * `PASS-022/duplicate-local`). All of them are errors: when one is reported, `machine` is
 * `null`. The pass never returns a machine for a program it rejected, and never rejects a
 * program it returns a machine for.
 *
 * ## Purity and determinism
 *
 * The pass is a pure function of its input: it mutates nothing it is given (the AIR is
 * read-only), keeps no state between calls, and iterates only over arrays in index order. The
 * same function always gives the same machine — same instruction array, same labels, same
 * states, same live-local sets.
 *
 * ## Gaps
 *
 * These are the parts of the language this work package does not lower, each rejected or
 * documented rather than silently mis-compiled:
 *
 *   - `for`, `match`, `try`/`catch`, `defer`, `guard` statements: not in the AIR;
 *   - `and` / `or` are evaluated on both sides — the AIR has no short-circuit form;
 *   - a call whose callee is an expression (a method, a closure) and a call to an async
 *     function outside an `await` (E5011 is the effect checker's report, not this pass's);
 *   - `spawn` (a task that is never awaited) has no AIR form;
 *   - a function with a `defer` or a drop point: the plan places this pass after the drop
 *     inserter (PASS-021) over the SIR, and the AIR carries neither;
 *   - the machine's synchronous calls resolve to a small set of builtins in `machine.ts`;
 *     a backend supplies the rest.
 *
 * Plan: PASS-022 (async lowering), LANG-064 (async functions), LANG-083 (await), WP-070.
 */

import {
  type AirBlock,
  type AirExpr,
  type AirFunction,
  type AirStmt,
  childBlocks,
  exprsOf,
  subExprs,
} from "./ir.js";
import {
  type MachineInstr,
  type MachineLabel,
  type MachineLocal,
  type MachineOp,
  type MachineState,
  type StateMachine,
  STATE_DISCRIMINANT,
} from "./machine.js";

/** A diagnostic this pass reports. The shape follows the style guide's `DiagnosticSpec`
 *  (`docs/diagnostics/style-guide.md`): a stable code, a severity, a title, a cause and a fix.
 *  The AIR carries no spans, so a record names no location (documented gap). */
export interface AsyncDiagnostic {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The result of lowering one function: the machine, or the diagnostics that rejected it. */
export interface AsyncLowering {
  /** The state machine, or `null` when `diagnostics` is non-empty. */
  readonly machine: StateMachine | null;
  /** Every check the function failed, in a deterministic order. */
  readonly diagnostics: readonly AsyncDiagnostic[];
}

/* -------------------------------------------------------------------------- */
/* Diagnostic records.                                                         */
/* -------------------------------------------------------------------------- */

/** E2016, "await outside an async context" — the plan's record, word for word. */
export const AWAIT_OUTSIDE_ASYNC: AsyncDiagnostic = {
  code: "E2016",
  severity: "error",
  title: "await outside an async context",
  cause: "await appears in a function that is not async.",
  fix: "Mark the function async, or remove the await.",
};

/** E5012, "await on a non-future value" — the plan's record, word for word. */
export const AWAIT_NON_FUTURE: AsyncDiagnostic = {
  code: "E5012",
  severity: "error",
  title: "await on a non-future value",
  cause: "The expression after await is not a future.",
  fix: "Remove the await.",
};

/** The pass's own record for the plan's second check, which the catalogue carries no code for. */
export const AWAIT_NON_MOVABLE: AsyncDiagnostic = {
  code: "PASS-022/non-movable-await",
  severity: "error",
  title: "await inside a non-movable state",
  cause: "await appears in the condition of an if or a while.",
  fix: "Evaluate the awaited value into a local before the condition.",
};

/** A name the AIR uses that no parameter or `let` of the function declares. */
export const UNKNOWN_LOCAL: AsyncDiagnostic = {
  code: "PASS-022/unknown-local",
  severity: "error",
  title: "Reference to a local that is not declared",
  cause: "A name is used before any let or parameter of that name declares it.",
  fix: "Declare the local with let before the statement that reads it.",
};

/** A name declared twice in one function body: the frame struct's field names must be unique. */
export const DUPLICATE_LOCAL: AsyncDiagnostic = {
  code: "PASS-022/duplicate-local",
  severity: "error",
  title: "Local declared twice in one async function",
  cause: "A let declares a name that a parameter or an earlier let of the same function declares.",
  fix: "Rename one of the two locals.",
};

/* -------------------------------------------------------------------------- */
/* The check pass: the rejections, decided before any code is emitted.          */
/* -------------------------------------------------------------------------- */

/** Walk the function and report every structural rejection. Deduplicated by code, so a body
 *  with three awaits outside async reports E2016 once. */
function checkFunction(fn: AirFunction): AsyncDiagnostic[] {
  const found: AsyncDiagnostic[] = [];
  const report = (diagnostic: AsyncDiagnostic): void => {
    if (!found.some((d) => d.code === diagnostic.code)) found.push(diagnostic);
  };

  const walkExpr = (expr: AirExpr, inCondition: boolean): void => {
    if (expr.kind === "await") {
      if (!fn.async) report(AWAIT_OUTSIDE_ASYNC);
      if (inCondition) report(AWAIT_NON_MOVABLE);
      const operand = expr.expression;
      if (operand.kind !== "call" && operand.kind !== "ident") report(AWAIT_NON_FUTURE);
    }
    for (const sub of subExprs(expr)) walkExpr(sub, inCondition);
  };

  const walkBlock = (block: AirBlock): void => {
    for (const stmt of block.statements) {
      const condition = stmt.kind === "if" || stmt.kind === "while";
      for (const expr of exprsOf(stmt)) walkExpr(expr, condition);
      for (const child of childBlocks(stmt)) walkBlock(child);
    }
  };

  walkBlock(fn.body);
  return found;
}

/* -------------------------------------------------------------------------- */
/* The emitter.                                                                */
/* -------------------------------------------------------------------------- */

/** The mutable state of one emission. Nothing outside this module sees it. */
interface Builder {
  readonly instrs: MachineOp[];
  readonly labels: MachineLabel[];
  readonly locals: MachineLocal[];
  readonly slots: Map<string, number>;
  readonly diagnostics: AsyncDiagnostic[];
  tempCount: number;
  labelCount: number;
  awaitCount: number;
}

/** A fresh builder. */
function newBuilder(): Builder {
  return {
    instrs: [],
    labels: [],
    locals: [],
    slots: new Map<string, number>(),
    diagnostics: [],
    tempCount: 0,
    labelCount: 0,
    awaitCount: 0,
  };
}

/** Append one instruction. */
function emit(b: Builder, op: MachineOp): void {
  b.instrs.push(op);
}

/** Bind a label to the pc it will name. */
function place(b: Builder, label: string): void {
  b.labels.push({ label, pc: b.instrs.length });
}

/** A fresh label name. */
function newLabel(b: Builder): string {
  const label = `L${b.labelCount}`;
  b.labelCount += 1;
  return label;
}

/** Add a local to the frame struct; reports a duplicate name and returns false. */
function addLocal(b: Builder, name: string, type: string | null, param: boolean): boolean {
  if (b.slots.has(name)) {
    if (!b.diagnostics.some((d) => d.code === DUPLICATE_LOCAL.code)) b.diagnostics.push(DUPLICATE_LOCAL);
    return false;
  }
  b.slots.set(name, b.locals.length);
  b.locals.push({ name, slot: b.locals.length, type, param });
  return true;
}

/** Add a fresh temporary to the frame struct and return its name. */
function newTemp(b: Builder): string {
  const name = `%t${b.tempCount}`;
  b.tempCount += 1;
  b.slots.set(name, b.locals.length);
  b.locals.push({ name, slot: b.locals.length, type: null, param: false });
  return name;
}

/** Require that a name names a declared local; reports it when it does not. */
function requireLocal(b: Builder, name: string): void {
  if (!b.slots.has(name) && !b.diagnostics.some((d) => d.code === UNKNOWN_LOCAL.code)) {
    b.diagnostics.push(UNKNOWN_LOCAL);
  }
}

/** Evaluate an expression into `target`, appending the instructions for it. */
function emitExpr(b: Builder, expr: AirExpr, target: string): void {
  switch (expr.kind) {
    case "literal":
      emit(b, { op: "const", dst: target, value: expr.value });
      return;
    case "ident":
      requireLocal(b, expr.name);
      emit(b, { op: "copy", dst: target, src: expr.name });
      return;
    case "binary": {
      const left = newTemp(b);
      emitExpr(b, expr.left, left);
      const right = newTemp(b);
      emitExpr(b, expr.right, right);
      emit(b, { op: "binary", dst: target, operator: expr.operator, left, right });
      return;
    }
    case "call": {
      const args: string[] = [];
      for (const arg of expr.args) {
        const temp = newTemp(b);
        emitExpr(b, arg, temp);
        args.push(temp);
      }
      emit(b, { op: "call", dst: target, callee: expr.callee, args });
      return;
    }
    case "await": {
      const operand = expr.expression;
      if (operand.kind === "call") {
        const args: string[] = [];
        for (const arg of operand.args) {
          const temp = newTemp(b);
          emitExpr(b, arg, temp);
          args.push(temp);
        }
        const awaitId = b.awaitCount;
        b.awaitCount += 1;
        emit(b, { op: "await", dst: target, awaitId, callee: operand.callee, args, future: null });
        return;
      }
      /* The check pass rejected every other operand, so this is the future-in-a-local case. */
      if (operand.kind === "ident") requireLocal(b, operand.name);
      const future = operand.kind === "ident" ? operand.name : null;
      const awaitId = b.awaitCount;
      b.awaitCount += 1;
      emit(b, { op: "await", dst: target, awaitId, callee: null, args: [], future });
      return;
    }
  }
}

/** Emit a block: its statements, in order. */
function emitBlock(b: Builder, block: AirBlock): void {
  for (const stmt of block.statements) emitStmt(b, stmt);
}

/** Emit one statement. */
function emitStmt(b: Builder, stmt: AirStmt): void {
  switch (stmt.kind) {
    case "let":
      addLocal(b, stmt.name, stmt.type, false);
      if (stmt.initializer === null) emit(b, { op: "const", dst: stmt.name, value: null });
      else emitExpr(b, stmt.initializer, stmt.name);
      return;
    case "assign":
      requireLocal(b, stmt.name);
      emitExpr(b, stmt.value, stmt.name);
      return;
    case "exprStmt": {
      const temp = newTemp(b);
      emitExpr(b, stmt.expression, temp);
      return;
    }
    case "return": {
      if (stmt.value === null) {
        emit(b, { op: "return", value: null });
        return;
      }
      const temp = newTemp(b);
      emitExpr(b, stmt.value, temp);
      emit(b, { op: "return", value: temp });
      return;
    }
    case "if": {
      const condition = newTemp(b);
      emitExpr(b, stmt.condition, condition);
      const thenLabel = newLabel(b);
      const elseLabel = newLabel(b);
      const endLabel = newLabel(b);
      const otherwise = stmt.otherwise === null ? endLabel : elseLabel;
      emit(b, { op: "branch", condition, then: thenLabel, otherwise });
      place(b, thenLabel);
      emitBlock(b, stmt.then);
      emit(b, { op: "jump", target: endLabel });
      if (stmt.otherwise !== null) {
        place(b, elseLabel);
        emitBlock(b, stmt.otherwise);
      }
      place(b, endLabel);
      return;
    }
    case "while": {
      const startLabel = newLabel(b);
      const bodyLabel = newLabel(b);
      const endLabel = newLabel(b);
      place(b, startLabel);
      const condition = newTemp(b);
      emitExpr(b, stmt.condition, condition);
      emit(b, { op: "branch", condition, then: bodyLabel, otherwise: endLabel });
      place(b, bodyLabel);
      emitBlock(b, stmt.body);
      emit(b, { op: "jump", target: startLabel });
      place(b, endLabel);
      return;
    }
    case "block":
      emitBlock(b, stmt.block);
      return;
  }
}

/* -------------------------------------------------------------------------- */
/* Liveness.                                                                   */
/* -------------------------------------------------------------------------- */

/** The pc a control-flow operation transfers to. */
function successorsOf(op: MachineOp, pc: number, labelPc: ReadonlyMap<string, number>): number[] {
  switch (op.op) {
    case "jump": {
      const target = labelPc.get(op.target);
      return target === undefined ? [] : [target];
    }
    case "branch": {
      const out: number[] = [];
      for (const label of [op.then, op.otherwise]) {
        const target = labelPc.get(label);
        if (target !== undefined) out.push(target);
      }
      return out;
    }
    case "return":
      return [];
    default:
      return [pc + 1];
  }
}

/** The locals an instruction reads. */
function usesOf(op: MachineOp): string[] {
  switch (op.op) {
    case "const":
    case "jump":
      return [];
    case "copy":
      return [op.src];
    case "binary":
      return [op.left, op.right];
    case "call":
      return [...op.args];
    case "await":
      return op.future === null ? [...op.args] : [op.future];
    case "branch":
      return [op.condition];
    case "return":
      return op.value === null ? [] : [op.value];
  }
}

/** The locals an instruction writes. */
function defsOf(op: MachineOp): string[] {
  switch (op.op) {
    case "const":
    case "copy":
    case "binary":
    case "call":
    case "await":
      return [op.dst];
    case "jump":
    case "branch":
    case "return":
      return [];
  }
}

/** Whether two sets hold the same names. */
function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

/** The names of a set, sorted, so the result is a function of the set alone. */
function sortedNames(set: ReadonlySet<string>): string[] {
  return [...set].sort();
}

/** The live-in sets of every pc: the locals that may be read before they are written on some
 *  path from that pc. Backward dataflow, iterated from the empty sets to a fixed point. */
function liveInOf(instrs: readonly MachineInstr[], labelPc: ReadonlyMap<string, number>): Map<number, string[]> {
  const liveIn: Set<string>[] = instrs.map(() => new Set<string>());
  let changed = true;
  while (changed) {
    changed = false;
    for (let pc = instrs.length - 1; pc >= 0; pc -= 1) {
      const instr = instrs[pc];
      if (instr === undefined) continue;
      const out = new Set<string>();
      for (const successor of successorsOf(instr.op, pc, labelPc)) {
        const succIn = liveIn[successor];
        if (succIn === undefined) continue;
        for (const name of succIn) out.add(name);
      }
      const inn = new Set(out);
      for (const defined of defsOf(instr.op)) inn.delete(defined);
      for (const used of usesOf(instr.op)) inn.add(used);
      const previous = liveIn[pc];
      if (previous === undefined || !sameSet(previous, inn)) {
        liveIn[pc] = inn;
        changed = true;
      }
    }
  }
  const result = new Map<number, string[]>();
  for (let pc = 0; pc < instrs.length; pc += 1) result.set(pc, sortedNames(liveIn[pc] ?? new Set<string>()));
  return result;
}

/* -------------------------------------------------------------------------- */
/* The pass.                                                                   */
/* -------------------------------------------------------------------------- */

/** Lower one async function to a state machine.
 *
 * Returns the machine, or `null` with the diagnostics that rejected the function. The input
 * is not mutated. */
export function lowerAsyncFunction(fn: AirFunction): AsyncLowering {
  const rejected = checkFunction(fn);
  if (rejected.length > 0) return { machine: null, diagnostics: rejected };

  const b = newBuilder();
  for (const param of fn.params) addLocal(b, param.name, param.type, true);
  emitBlock(b, fn.body);
  const last = b.instrs[b.instrs.length - 1];
  if (last === undefined || last.op !== "return") emit(b, { op: "return", value: null });
  if (b.diagnostics.length > 0) return { machine: null, diagnostics: b.diagnostics };

  const instrs: MachineInstr[] = b.instrs.map((op, index) => ({ index, op }));
  const labelPc = new Map<string, number>();
  for (const entry of b.labels) labelPc.set(entry.label, entry.pc);

  const states = buildStates(instrs, b.awaitCount);
  const liveIn = liveInOf(instrs, labelPc);
  const statesWithLiveness: MachineState[] = states.map((state) => ({
    ...state,
    liveLocals: liveIn.get(state.entry) ?? [],
  }));

  return {
    machine: {
      name: fn.name,
      discriminant: STATE_DISCRIMINANT,
      locals: b.locals,
      instructions: instrs,
      labels: b.labels,
      states: statesWithLiveness,
      awaitCount: b.awaitCount,
      returnType: fn.returnType,
    },
    diagnostics: [],
  };
}

/** Lower a list of functions, in order. */
export function lowerAsyncFunctions(fns: readonly AirFunction[]): readonly AsyncLowering[] {
  return fns.map(lowerAsyncFunction);
}

/** The states of a machine: state 0 at pc 0, then one resume state per await, in await-id
 *  order, starting at the pc after the await instruction. */
function buildStates(instrs: readonly MachineInstr[], awaitCount: number): MachineState[] {
  const states: MachineState[] = [
    { id: 0, entry: 0, liveLocals: [], kind: "entry", resumedFrom: null, resumedInto: null },
  ];
  for (let awaitId = 0; awaitId < awaitCount; awaitId += 1) {
    const awaitInstr = instrs.find((instr) => instr.op.op === "await" && instr.op.awaitId === awaitId);
    const op = awaitInstr?.op;
    if (awaitInstr === undefined || op === undefined || op.op !== "await") continue;
    states.push({
      id: awaitId + 1,
      entry: awaitInstr.index + 1,
      liveLocals: [],
      kind: "resume",
      resumedFrom: awaitId,
      resumedInto: op.dst,
    });
  }
  return states;
}

/** The number of states a machine has, which is one more than its number of awaits. */
export function stateCount(machine: StateMachine): number {
  return machine.states.length;
}
