/** Setu compiler — a readable rendering of a lowered state machine.
 *
 * `printMachine` writes a `StateMachine` as text: the frame struct's fields, the state enum,
 * the labels and the code, one instruction per line, addressed by pc. It is the form the
 * fixtures under `tests/fixtures/async/` are compared in and the form a reviewer reads.
 *
 * The rendering is a pure function of the machine: no state, no clock, no IO, every list
 * walked in index order. `parseMachine` is not provided — the text is for a reader and for a
 * snapshot comparison, not a second representation to keep in step.
 *
 * Plan: PASS-022 (async lowering), WP-070.
 */

import type { MachineInstr, MachineOp, MachineState, StateMachine } from "./machine.js";

/** One instruction as a line of text. */
export function printOp(op: MachineOp): string {
  switch (op.op) {
    case "const":
      return `${op.dst} = const ${JSON.stringify(op.value)}`;
    case "copy":
      return `${op.dst} = ${op.src}`;
    case "binary":
      return `${op.dst} = ${op.left} ${op.operator} ${op.right}`;
    case "call":
      return `${op.dst} = call ${op.callee}(${op.args.join(", ")})`;
    case "await":
      return op.callee === null
        ? `${op.dst} = await#${op.awaitId} ${op.future ?? "?"}`
        : `${op.dst} = await#${op.awaitId} ${op.callee}(${op.args.join(", ")})`;
    case "jump":
      return `goto ${op.target}`;
    case "branch":
      return `if ${op.condition} goto ${op.then} else goto ${op.otherwise}`;
    case "return":
      return op.value === null ? "return" : `return ${op.value}`;
  }
}

/** One instruction with its pc, padded so a column of pcs lines up. */
export function printInstr(instr: MachineInstr, width: number): string {
  return `${String(instr.index).padStart(width, " ")}  ${printOp(instr.op)}`;
}

/** One state as a line of text. */
export function printState(state: MachineState): string {
  const live = state.liveLocals.length === 0 ? "-" : state.liveLocals.join(", ");
  const head = `state ${state.id}: entry pc ${state.entry}`;
  const resume =
    state.resumedFrom === null ? "" : ` resume of await#${state.resumedFrom} into ${state.resumedInto ?? "?"}`;
  return `${head}${resume} live: ${live}`;
}

/** The whole machine as text. */
export function printMachine(machine: StateMachine): string {
  const lines: string[] = [];
  lines.push(`state machine ${machine.name}`);
  lines.push(`  discriminant: ${machine.discriminant}`);
  lines.push(`  return: ${machine.returnType ?? "null"}`);
  lines.push(`  awaits: ${machine.awaitCount}`);
  lines.push(`  frame (${machine.locals.length} locals):`);
  for (const local of machine.locals) {
    const type = local.type === null ? "" : ` : ${local.type}`;
    const param = local.param ? " (param)" : "";
    lines.push(`    [${local.slot}] ${local.name}${type}${param}`);
  }
  lines.push(`  states (${machine.states.length}):`);
  for (const state of machine.states) lines.push(`    ${printState(state)}`);
  const labels = machine.labels.map((label) => `${label.label} -> ${label.pc}`).join(", ");
  lines.push(`  labels (${machine.labels.length}): ${labels === "" ? "-" : labels}`);
  const width = Math.max(1, String(Math.max(0, machine.instructions.length - 1)).length);
  lines.push("  code:");
  for (const instr of machine.instructions) lines.push(`    ${printInstr(instr, width)}`);
  return `${lines.join("\n")}\n`;
}
