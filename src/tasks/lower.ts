/** Setu compiler — task block and pipeline lowering (WP-073).
 *
 *     lowerSourceFile(file: SourceFile) -> TaskLowerResult
 *     lowerAgent(agent: AgentDecl)      -> TaskLowerResult
 *     lowerTask(task: TaskDecl)         -> TaskLowerResult
 *     lowerPipeline(expr: Expr, opts?)  -> PipelineLowering
 *
 * The pass lowers a `task` block (GRAM-009, LANG-113) and the `|>` pipeline it is written as
 * (GRAM-003) to the small task IR defined in this file. It is the bridge between the AST and the
 * runtime state machine LANG-113 says a task is lowered to: this pass fixes the *shape* — the
 * steps, the bindings, the handoffs, the checkpoints — and leaves the state machine itself to a
 * later pass.
 *
 * ## The model
 *
 * A task is a name, a typed input, a typed output and a sequence of **steps**. LANG-113: "task is
 * an agent entry point written as a pipeline of steps with a typed input and output", and "Each
 * step is a callable that must return the step's declared type; the compiler checks the handoff."
 *
 * The IR has five expression nodes and four statement nodes, no more:
 *
 *     IrExpr      ref | literal | member | call | opaque
 *     IrStmt      let | eval | return | opaque
 *     TaskIr      name, agent, params, returnType, input, body, result, steps, stepCount
 *     TaskStep    index, id, kind, binding, expression, astKind, atomic, checkpoint, rollback,
 *                 span
 *     PipelineIr  stages, stageCount, statements, result, input, span
 *
 * `ref` is a name (a parameter, a `let` binding or a generated `$pN` temporary), `literal` keeps
 * the source spelling, `member` is `object.name`, `call` is a callee expression plus arguments
 * that keep their argument name (`IrArg.name` is the name of a named argument, else `null`).
 * `opaque` keeps the AST kind of an expression the IR does not model, so nothing is dropped
 * silently (see "What is not lowered" below).
 *
 * ## Pipelines
 *
 * `a |> b |> c` is left-associative (GRAM-003), so the parser gives `Pipe(Pipe(a, b), c)`; the
 * pass flattens that left spine to the stage list `[a, b, c]` and lowers it to a chain of
 * let-bound calls — three stages, three calls, each one's result the next one's argument:
 *
 *     let $p0 = a(<input>)
 *     let $p1 = b($p0)
 *     let $p2 = c($p1)
 *     result  = $p2
 *
 * **Every stage is a callable** and the value fed to the first stage is the *pipeline input*.
 * In a task that input is the task's first parameter — the "typed input" of LANG-113, which is
 * implicit in the body: the plan's own example is
 *
 *     task fix_bug(issue: Issue) -> Patch { plan -> implement -> verify }
 *
 * where `plan` receives `issue`, `implement` receives what `plan` returned, and `verify` receives
 * what `implement` returned. (That example spells the operator `->`; the grammar's pipe operator
 * is `|>`, GRAM-003, and the parser accepts only `|>`. This pass lowers `|>` and never invents a
 * second operator — see "Gaps".) A task with no parameters has no input: the first stage is then
 * called with no arguments. `lowerPipeline` takes the input explicitly, for a pipeline outside a
 * task.
 *
 * A stage is written as one of three things (a stage that is none of them is E9020, below):
 *   - a name: `plan`, or a member chain `reviewer.plan` — called with the piped value alone;
 *   - a call: `verify(threshold: 3)` — its own arguments are kept and the piped value is passed
 *     as the first positional argument, so the stage becomes `verify($p1, threshold: 3)`;
 *   - anything else (a literal, a lambda, a nested pipeline) is not a callable name: the pass
 *     reports E9020 — "Task pipeline has a step that is not callable" — and the stage's `let`
 *     is initialised with an `opaque` expression, so the stage is still counted and still binds
 *     a name. Nothing vanishes.
 *
 * The temporaries are named `$p0`, `$p1`, … in allocation order, and the counter restarts in each
 * task, so the same source always gives the same names. A `$`-prefixed name is not a legal source
 * identifier (the lexer reports E1016 for it), so a generated name cannot collide with one the
 * programmer wrote.
 *
 * A pipeline that is not the whole body — `let d = check |> score`, `f(plan |> score)` — is
 * **hoisted**: its let-bound calls are emitted before the statement that contains it, in
 * evaluation order (left to right through a call's callee and arguments), and the pipeline itself
 * is replaced by a reference to its last binding. The input of such a pipeline is still the task's
 * input: there is one rule for every pipeline in a task, not two. The same holds for a pipeline
 * written inside a stage's own arguments: `a |> b(plan |> score)` lowers to `let $p0 = a(x)`,
 * `let $p1 = plan(x)`, `let $p2 = score($p1)`, `let $p3 = b($p0, $p2)` — the nested pipeline is
 * lowered after the stages before it and before the stage that holds it, and a stage's `let` is
 * numbered after the temporaries of the pipelines inside its arguments.
 *
 * ## Steps, the step count and rollback
 *
 * LONG-025 (`11-long-tasks/rollback.md`): "Each ledger line is applied as one atomic change: the
 * edit plus the check that verifies it. If the check fails, the change is reverted to the
 * checkpoint rather than repaired in place." A task's steps are that ledger.
 *
 * A **step** is one lowered statement of the task body — one `IrStmt` — plus, when the body's
 * value is an evaluation rather than a name, one final `value` step for it. So:
 *
 *   - `let d = diff(issue)` then `apply(d)` → two steps (`let`, `value`);
 *   - `plan |> implement |> verify` → three steps (`let $p0`, `let $p1`, `let $p2`) and no
 *     fourth: the body's value is the bare reference `$p2`, which is the last step's binding,
 *     not an evaluation of its own.
 *
 * Every step record carries `atomic: true`, the id of the checkpoint that stands for the state
 * *before* it (`<task>.<index>.before`) and `rollback: "revert-to-checkpoint"` — the action
 * LONG-025 names. `TaskIr.stepCount` is `steps.length`; the agent's `budget` item (GRAM-009,
 * `{ steps: 10, time: 60 }`) is not read here, so no comparison of the two is made (see "Gaps").
 *
 * ## What is not lowered
 *
 * `TaskStep.kind` and `IrStmt.kind` cover `let`, `eval`, `return` and `value`; a statement of any
 * other kind (`if`, `for`, `while`, `try`, `throw`, `defer`, `guard`, a nested block) becomes an
 * `opaque` statement that keeps its AST kind and span. It is counted as a step, so the step count
 * and every checkpoint id stay faithful to the source, and it is visibly *not* lowered rather
 * than silently missing. The same holds for the expression kinds the IR does not model: a
 * `binary`, `unary`, `index`, `assign`, `if`, `ifLet`, `match`, `lambda` or `try` expression
 * becomes `opaque`. Groups are dropped, because the tree already carries the grouping they
 * express.
 *
 * No diagnostic is reported for an `opaque` node: it is represented, not lost, and the state
 * machine pass that consumes this IR is where those forms get their lowering. E9019 ("Task step
 * does not return the declared type") is not reported either, because the declared type of a
 * *step* is a type-checker fact — this pass sees the AST, not types (see "Gaps").
 *
 * ## Purity
 *
 * The lowering is a pure function of its input: no module-level state (every call builds its own
 * context), no mutation of the AST, no clock, no random name, no I/O. The same AST gives a
 * deep-equal result, and the nodes that pass through unchanged are shared with the input rather
 * than copied, which is safe because every AST node is readonly.
 *
 * ## Gaps
 *
 *   - E9019 ("Task step does not return the declared type") is a type-checker fact and is not
 *     reported here: this pass has the AST and no type information, so it cannot tell what a
 *     step returns. The handoff check belongs to the pass that runs on typed HIR.
 *   - The agent's `budget` item is not read, so the step count is not compared against the
 *     `steps` of the budget and E9021 ("The static estimate of a task's token cost is above its
 *     budget") is not reported.
 *   - The state machine LANG-113 says a task lowers to is not built here; this pass fixes the
 *     steps, the bindings and the checkpoints the state machine is built from.
 *   - LANG-113's example writes the pipeline operator `->`; the grammar (GRAM-003) defines `|>`
 *     and the parser accepts only `|>`, so `->` is not lowered. Only `|>` is a pipeline here.
 *   - A stage written as a call with a named first argument would receive the piped value as a
 *     positional argument before it; that order is kept in the IR and not checked.
 *
 * Plan: WP-073 (task block and pipeline lowering), LANG-113 (task blocks), GRAM-003 (pipe),
 * GRAM-009 (agents), LONG-025 (atomic steps and rollback), E9020 (a pipeline step that is not
 * callable). The plan's diagnostic catalogue has no page for a step that is not a callable name
 * beyond E9020, so this pass reports that code and no other.
 */

import type {
  AgentDecl,
  Expr,
  LiteralKind,
  SourceFile,
  Stmt,
  TaskDecl,
  Type,
} from "../frontend/ast.js";
import type { Span } from "../frontend/token.js";

// ---------------------------------------------------------------------------------------------
// The IR
// ---------------------------------------------------------------------------------------------

/** The name of the format `TaskLowerResult` is written in. */
export const TASK_IR_FORMAT_NAME = "setu.task-ir";

/** The version of the task IR this pass produces. */
export const TASK_IR_FORMAT_VERSION = 1;

/** The prefix of the temporaries a pipeline binds: `$p0`, `$p1`, … */
export const PIPELINE_TEMP_PREFIX = "$p";

/** What a step does when its check fails (LONG-025): revert to the checkpoint, never repair in
 *  place. The only rollback action the IR has today. */
export const ROLLBACK_ON_FAILURE = "revert-to-checkpoint";

/** The suffix of a checkpoint id: the checkpoint of a step is the state before it. */
export const CHECKPOINT_SUFFIX = ".before";

/** The kinds of step a task body lowers to. `value` is the body's final expression when it is an
 *  evaluation of its own rather than the name a step bound; `opaque` is a statement the IR does
 *  not model, kept as a step so the step count stays faithful to the source. */
export type TaskStepKind = "let" | "eval" | "return" | "value" | "opaque";

/** A name: a task parameter, a `let` binding or a generated `$pN` temporary. */
export interface IrRef {
  readonly kind: "ref";
  readonly name: string;
}

/** A literal, with its source spelling kept. */
export interface IrLiteral {
  readonly kind: "literal";
  readonly literalKind: LiteralKind;
  readonly text: string;
}

/** `object.name`. */
export interface IrMember {
  readonly kind: "member";
  readonly object: IrExpr;
  readonly name: string;
}

/** One argument of a call: `name` is the argument name of a named argument, else `null`. */
export interface IrArg {
  readonly name: string | null;
  readonly value: IrExpr;
}

/** A call of a callee expression. */
export interface IrCall {
  readonly kind: "call";
  readonly callee: IrExpr;
  readonly args: readonly IrArg[];
}

/** An expression the IR does not model, kept as the AST kind it was. It is represented, not
 *  dropped: a later pass reads `astKind` and decides how to lower it. */
export interface IrOpaque {
  readonly kind: "opaque";
  readonly astKind: string;
}

/** A value expression of the task IR. */
export type IrExpr = IrRef | IrLiteral | IrMember | IrCall | IrOpaque;

/** `let name [: type] = init` — a binding, whether the source wrote it or a pipeline hoisted it.
 *  `init` is `null` for a `let` the source left without an initialiser, and `type` is `null` for
 *  one the source left unannotated. */
export interface IrLet {
  readonly kind: "let";
  readonly name: string;
  readonly mutable: boolean;
  readonly type: string | null;
  readonly init: IrExpr | null;
  readonly span: Span;
}

/** An expression evaluated for its effects. */
export interface IrEval {
  readonly kind: "eval";
  readonly expression: IrExpr;
  readonly span: Span;
}

/** `return [value]`. */
export interface IrReturn {
  readonly kind: "return";
  readonly value: IrExpr | null;
  readonly span: Span;
}

/** A statement of the task body the IR does not model, kept as the AST kind it was. */
export interface IrOpaqueStmt {
  readonly kind: "opaque";
  readonly astKind: string;
  readonly span: Span;
}

/** A statement of a task body. */
export type IrStmt = IrLet | IrEval | IrReturn | IrOpaqueStmt;

/** One step of a task: one ledger line, applied as one atomic change (LONG-025). */
export interface TaskStep {
  /** Position in the task, 0-based, in source order. */
  readonly index: number;
  /** The step's stable id within its task: `<task>.<index>`. */
  readonly id: string;
  readonly kind: TaskStepKind;
  /** The name the step binds, for a `let` step; `null` for any other step. */
  readonly binding: string | null;
  /** The expression the step evaluates: the `let`'s initialiser, the evaluated expression, the
   *  returned value, or the body's value. `null` for a `let` with no initialiser, a `return`
   *  with no value, and an `opaque` step. */
  readonly expression: IrExpr | null;
  /** For an `opaque` step, the AST kind of the statement it came from (`ifStmt`, `forStmt`, …);
   *  `null` for every other step. */
  readonly astKind: string | null;
  /** Every step is one atomic change (LONG-025). */
  readonly atomic: true;
  /** The id of the checkpoint that is the state before the step: `<task>.<index>.before`. */
  readonly checkpoint: string;
  /** What happens to the step when its check fails. */
  readonly rollback: typeof ROLLBACK_ON_FAILURE;
  readonly span: Span;
}

/** One declared parameter of a task. `type` is the rendered type, or `null` when the source
 *  left it out (a task parameter without a type is E2007 in the parser, so a task that reached
 *  this pass with one has an untyped parameter). */
export interface TaskParam {
  readonly name: string;
  readonly type: string | null;
}

/** One stage of a pipeline. */
export interface PipelineStage {
  /** Position in the pipeline, 0-based, in source order. */
  readonly index: number;
  /** The callable the stage names (`plan`, `reviewer.plan`), or `null` when the stage is not a
   *  callable name — the case E9020 reports. */
  readonly callee: string | null;
  /** The temporary the stage's result is bound to: `$p0`, `$p1`, … */
  readonly binding: string;
  readonly span: Span;
}

/** A pipeline lowered to a chain of let-bound calls. */
export interface PipelineIr {
  readonly stages: readonly PipelineStage[];
  readonly stageCount: number;
  /** The let-bound calls, in order: one per stage, each one's result the next one's argument. */
  readonly statements: readonly IrLet[];
  /** The name of the binding that holds the pipeline's value: the last stage's `binding`. */
  readonly result: string;
  /** The value fed to the first stage, or `null` when the pipeline has no input. */
  readonly input: IrExpr | null;
  readonly span: Span;
}

/** A lowered task block. */
export interface TaskIr {
  readonly name: string;
  /** The agent the task is declared in, or `null` when the task was lowered on its own. */
  readonly agent: string | null;
  readonly params: readonly TaskParam[];
  /** The declared return type, rendered. */
  readonly returnType: string;
  /** The name of the value the pipeline input comes from: the first parameter, else `null`. */
  readonly input: string | null;
  /** The lowered statements of the body, in order. */
  readonly body: readonly IrStmt[];
  /** The body's value, or `null` when the body has none. */
  readonly result: IrExpr | null;
  readonly steps: readonly TaskStep[];
  /** The number of steps: `steps.length`. */
  readonly stepCount: number;
  readonly span: Span;
}

/** One diagnostic the lowering reports. */
export interface TaskLowerDiagnostic {
  readonly code: TaskLowerDiagnosticCode;
  readonly message: string;
  readonly span: Span;
}

/** The diagnostic codes this pass reports. E9020 is the plan's: "Task pipeline has a step that is
 *  not callable" (`docs/setu-plan/02-compiler/diagnostics/E9020.md`). */
export type TaskLowerDiagnosticCode = "E9020";

/** The record for every code this pass reports, worded as the plan's compiler record words it. */
export const TASK_LOWER_DIAGNOSTIC_RECORDS: Readonly<
  Record<TaskLowerDiagnosticCode, { readonly severity: "error"; readonly title: string; readonly cause: string; readonly fix: string }>
> = {
  E9020: {
    severity: "error",
    title: "Task pipeline has a step that is not callable",
    cause: "A pipeline names a value that is not a function.",
    fix: "Call the step or pass a function.",
  },
};

/** The result of a lowering run. */
export interface TaskLowerResult {
  readonly format: typeof TASK_IR_FORMAT_NAME;
  readonly version: typeof TASK_IR_FORMAT_VERSION;
  /** The lowered tasks, in source order. */
  readonly tasks: readonly TaskIr[];
  /** Every pipeline the run lowered, in the order it was lowered. */
  readonly pipelines: readonly PipelineIr[];
  /** The diagnostics, in source order. */
  readonly diagnostics: readonly TaskLowerDiagnostic[];
}

/** What `lowerPipeline` needs to know about the pipeline it is lowering. */
export interface PipelineOptions {
  /** The value fed to the first stage. Absent or `null`: the first stage is called with no
   *  arguments. */
  readonly input?: IrExpr | null;
  /** The number the first temporary gets. Default 0 (`$p0`). */
  readonly startIndex?: number;
}

/** The result of `lowerPipeline`. */
export interface PipelineLowering {
  readonly pipeline: PipelineIr;
  readonly diagnostics: readonly TaskLowerDiagnostic[];
}

// ---------------------------------------------------------------------------------------------
// The ids
// ---------------------------------------------------------------------------------------------

/** The id of a step within its task: `<task>.<index>`. */
export function stepId(taskName: string, index: number): string {
  return `${taskName}.${index}`;
}

/** The id of the checkpoint that stands for the state before a step: `<task>.<index>.before`. */
export function checkpointId(taskName: string, index: number): string {
  return `${stepId(taskName, index)}${CHECKPOINT_SUFFIX}`;
}

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

/** Render an AST type as source-shaped text: `Text`, `list[Issue]`, `Patch?`,
 *  `fn(Text) -> Verdict`, `Issue | none`. */
export function renderAstType(type: Type): string {
  switch (type.kind) {
    case "typeRef":
      return type.args.length === 0 ? type.name : `${type.name}[${type.args.map(renderAstType).join(", ")}]`;
    case "typeUnion":
      return `${renderAstType(type.left)} | ${renderAstType(type.right)}`;
    case "typeOptional":
      return `${renderAstType(type.inner)}?`;
    case "fnType":
      return `fn(${type.params.map(renderAstType).join(", ")}) -> ${renderAstType(type.result)}`;
  }
}

/** Render an IR expression as text. `opaque` renders as `<astKind>`, so a reader can see what the
 *  IR did not lower. */
export function renderIrExpr(expr: IrExpr): string {
  switch (expr.kind) {
    case "ref":
      return expr.name;
    case "literal":
      return expr.text;
    case "member":
      return `${renderIrExpr(expr.object)}.${expr.name}`;
    case "call":
      return `${renderIrExpr(expr.callee)}(${expr.args.map(renderIrArg).join(", ")})`;
    case "opaque":
      return `<${expr.astKind}>`;
  }
}

/** Render one argument of an IR call: `value`, or `name: value` for a named argument. */
export function renderIrArg(arg: IrArg): string {
  return arg.name === null ? renderIrExpr(arg.value) : `${arg.name}: ${renderIrExpr(arg.value)}`;
}

/** Render one IR statement. */
export function renderIrStmt(stmt: IrStmt): string {
  switch (stmt.kind) {
    case "let": {
      const keyword = stmt.mutable ? "let mut" : "let";
      const annotation = stmt.type === null ? "" : `: ${stmt.type}`;
      const init = stmt.init === null ? "" : ` = ${renderIrExpr(stmt.init)}`;
      return `${keyword} ${stmt.name}${annotation}${init}`;
    }
    case "eval":
      return renderIrExpr(stmt.expression);
    case "return":
      return stmt.value === null ? "return" : `return ${renderIrExpr(stmt.value)}`;
    case "opaque":
      return `<${stmt.astKind}>`;
  }
}

/** Render a lowered task as text: one line per step, then the result and the step count.
 *
 *     task fix_bug(issue: Issue) -> Patch [agent reviewer] steps=3
 *       0  let $p0 = plan(issue)      checkpoint fix_bug.0.before
 *       ...
 *       result $p2
 *
 * The rendering is for a reader and for a test: the IR itself is the `TaskIr` value. */
export function renderTaskIr(task: TaskIr): string {
  const params = task.params.map((p) => (p.type === null ? p.name : `${p.name}: ${p.type}`)).join(", ");
  const agent = task.agent === null ? "" : ` [agent ${task.agent}]`;
  const lines: string[] = [`task ${task.name}(${params}) -> ${task.returnType}${agent} steps=${task.stepCount}`];
  task.steps.forEach((step, index) => {
    const where = step.binding === null ? "" : ` ${step.binding}`;
    const what =
      step.expression !== null
        ? ` = ${renderIrExpr(step.expression)}`
        : step.astKind === null
          ? ""
          : ` <${step.astKind}>`;
    lines.push(`  ${index}  ${step.kind}${where}${what}  checkpoint ${step.checkpoint}`);
  });
  if (task.result !== null) lines.push(`  result ${renderIrExpr(task.result)}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// The lowering
// ---------------------------------------------------------------------------------------------

/** The state one lowering run carries. Every call builds its own, so the pass has no module
 *  state and two runs over the same AST cannot see each other. */
interface LowerContext {
  /** The agent the task is declared in, or `null`. */
  readonly agent: string | null;
  /** The value fed to the first stage of every pipeline in the task, or `null`. */
  readonly input: IrExpr | null;
  /** How many `$pN` temporaries have been allocated in this task. */
  tempCount: number;
  readonly pipelines: PipelineIr[];
  readonly diagnostics: TaskLowerDiagnostic[];
}

/** A stage's callable part: the name it is called by, the callee expression and the stage's own
 *  arguments. */
interface StageCallable {
  readonly name: string;
  readonly callee: Expr;
  readonly args: readonly { readonly name: string | null; readonly value: Expr }[];
}

/** Strip `group` nodes: the tree already carries the grouping they express. */
function unwrapGroup(expr: Expr): Expr {
  let current = expr;
  while (current.kind === "group") current = current.expression;
  return current;
}

/** The dotted name an expression is: `f`, `a.b`, `(a.b).c`; `null` when it is not a name. */
function dottedName(expr: Expr): string | null {
  const inner = unwrapGroup(expr);
  if (inner.kind === "ident") return inner.name;
  if (inner.kind === "member") {
    const object = dottedName(inner.object);
    return object === null ? null : `${object}.${inner.name}`;
  }
  return null;
}

/** The callable a stage names, or `null` when the stage is not a callable name (E9020). */
function stageCallable(expr: Expr): StageCallable | null {
  const inner = unwrapGroup(expr);
  if (inner.kind === "call") {
    const name = dottedName(inner.callee);
    if (name === null) return null;
    return { name, callee: inner.callee, args: inner.args.map((arg) => ({ name: arg.name, value: arg.value })) };
  }
  const name = dottedName(inner);
  if (name === null) return null;
  return { name, callee: inner, args: [] };
}

/** The stages of a pipeline: the left spine of `|>` nodes, flattened. `a |> b |> c` parses as
 *  `Pipe(Pipe(a, b), c)` and flattens to `[a, b, c]`. A right operand that is itself a pipe (only
 *  reachable through a group) stays one stage, and so is reported as not a callable name. */
function flattenPipe(expr: Expr): readonly Expr[] {
  const stages: Expr[] = [];
  let current: Expr = expr;
  while (current.kind === "pipe") {
    stages.push(current.right);
    current = current.left;
  }
  stages.push(current);
  stages.reverse();
  return stages;
}

/** Lower one expression, hoisting the let-bound calls of any pipeline inside it into `sink`. */
function lowerExpr(ctx: LowerContext, expr: Expr, sink: IrLet[]): IrExpr {
  switch (expr.kind) {
    case "literal":
      return { kind: "literal", literalKind: expr.literalKind, text: expr.text };
    case "ident":
      return { kind: "ref", name: expr.name };
    case "group":
      return lowerExpr(ctx, expr.expression, sink);
    case "member":
      return { kind: "member", object: lowerExpr(ctx, expr.object, sink), name: expr.name };
    case "call": {
      const callee = lowerExpr(ctx, expr.callee, sink);
      const args: IrArg[] = expr.args.map((arg) => ({ name: arg.name, value: lowerExpr(ctx, arg.value, sink) }));
      return { kind: "call", callee, args };
    }
    case "pipe":
      return lowerPipeInto(ctx, expr, sink);
    default:
      // The IR models no node for this expression kind; keep the kind so it is visibly not
      // lowered rather than missing.
      return { kind: "opaque", astKind: expr.kind };
  }
}

/** Lower a pipeline into `sink` and return the reference to its value. One stage, one let-bound
 *  call, one binding; each stage's binding is the next stage's argument. */
function lowerPipeInto(ctx: LowerContext, expression: Expr, sink: IrLet[]): IrExpr {
  const stageExprs = flattenPipe(expression);
  const stages: PipelineStage[] = [];
  const statements: IrLet[] = [];
  const input = ctx.input;
  let previous: IrExpr | null = input;

  stageExprs.forEach((stageExpr, index) => {
    const callable = stageCallable(stageExpr);
    let init: IrExpr;
    let calleeName: string | null = null;
    if (callable === null) {
      const record = TASK_LOWER_DIAGNOSTIC_RECORDS.E9020;
      ctx.diagnostics.push({ code: "E9020", message: record.cause, span: stageExpr.span });
      init = { kind: "opaque", astKind: stageExpr.kind };
    } else {
      // The callee and the stage's own arguments may themselves hold a pipeline; lowering them
      // hoists its lets before this stage's own, in evaluation order.
      const callee = lowerExpr(ctx, callable.callee, sink);
      const args: IrArg[] = [];
      if (previous !== null) args.push({ name: null, value: previous });
      for (const arg of callable.args) args.push({ name: arg.name, value: lowerExpr(ctx, arg.value, sink) });
      init = { kind: "call", callee, args };
      calleeName = callable.name;
    }
    // The binding is allocated after the stage's own callee and arguments are lowered, so the
    // temporaries of a pipeline nested inside them are numbered before this stage's.
    const binding = `${PIPELINE_TEMP_PREFIX}${ctx.tempCount}`;
    ctx.tempCount += 1;
    stages.push({ index, callee: calleeName, binding, span: stageExpr.span });
    const statement: IrLet = { kind: "let", name: binding, mutable: false, type: null, init, span: stageExpr.span };
    statements.push(statement);
    // The stage's `let` goes into the sink at the point it is built, so a pipeline nested inside
    // a later stage's arguments is lowered after the stages before it and before the stage that
    // holds it.
    sink.push(statement);
    previous = { kind: "ref", name: binding };
  });

  const last = statements[statements.length - 1];
  // `flattenPipe` always yields at least one stage, so there is always at least one statement.
  if (last === undefined) throw new Error("a pipeline has no stages");
  ctx.pipelines.push({
    stages,
    stageCount: stages.length,
    statements,
    result: last.name,
    input,
    span: expression.span,
  });
  return { kind: "ref", name: last.name };
}

/** Lower one statement of a task body. Hoisted pipeline bindings are pushed before the
 *  statement they belong to. */
function lowerStmt(ctx: LowerContext, stmt: Stmt, body: IrStmt[]): void {
  switch (stmt.kind) {
    case "letStmt": {
      const sink: IrLet[] = [];
      const init = stmt.initializer === null ? null : lowerExpr(ctx, stmt.initializer, sink);
      body.push(...sink);
      body.push({
        kind: "let",
        name: stmt.name,
        mutable: stmt.mutable,
        type: stmt.type === null ? null : renderAstType(stmt.type),
        init,
        span: stmt.span,
      });
      return;
    }
    case "exprStmt": {
      const sink: IrLet[] = [];
      const expression = lowerExpr(ctx, stmt.expression, sink);
      body.push(...sink);
      body.push({ kind: "eval", expression, span: stmt.span });
      return;
    }
    case "returnStmt": {
      const sink: IrLet[] = [];
      const value = stmt.value === null ? null : lowerExpr(ctx, stmt.value, sink);
      body.push(...sink);
      body.push({ kind: "return", value, span: stmt.span });
      return;
    }
    default:
      // A statement kind the IR does not model: kept as a step, with its AST kind.
      body.push({ kind: "opaque", astKind: stmt.kind, span: stmt.span });
  }
}

/** The step kind of one lowered statement. */
function stepKindOf(stmt: IrStmt): TaskStepKind {
  switch (stmt.kind) {
    case "let":
      return "let";
    case "eval":
      return "eval";
    case "return":
      return "return";
    case "opaque":
      return "opaque";
  }
}

/** The expression a step evaluates, or `null` when the step evaluates none. */
function stepExpressionOf(stmt: IrStmt): IrExpr | null {
  switch (stmt.kind) {
    case "let":
      return stmt.init;
    case "eval":
      return stmt.expression;
    case "return":
      return stmt.value;
    case "opaque":
      return null;
  }
}

/** One step record for one lowered statement. */
function stepOf(taskName: string, stmt: IrStmt, index: number): TaskStep {
  return {
    index,
    id: stepId(taskName, index),
    kind: stepKindOf(stmt),
    binding: stmt.kind === "let" ? stmt.name : null,
    expression: stepExpressionOf(stmt),
    astKind: stmt.kind === "opaque" ? stmt.astKind : null,
    atomic: true,
    checkpoint: checkpointId(taskName, index),
    rollback: ROLLBACK_ON_FAILURE,
    span: stmt.span,
  };
}

/** The steps of a task: one per lowered statement, then the body's value when the value is an
 *  evaluation of its own rather than the binding the last statement made. `resultSpan` is the
 *  span of the body's value expression, or `null` when the body has no value. */
function stepsOf(
  taskName: string,
  body: readonly IrStmt[],
  result: IrExpr | null,
  resultSpan: Span | null,
): readonly TaskStep[] {
  const steps: TaskStep[] = body.map((stmt, index) => stepOf(taskName, stmt, index));
  if (result === null) return steps;
  const lastStmt = body[body.length - 1];
  const valueIsLastBinding =
    result.kind === "ref" && lastStmt !== undefined && lastStmt.kind === "let" && lastStmt.name === result.name;
  if (valueIsLastBinding) return steps;
  const index = steps.length;
  steps.push({
    index,
    id: stepId(taskName, index),
    kind: "value",
    binding: null,
    expression: result,
    astKind: null,
    atomic: true,
    checkpoint: checkpointId(taskName, index),
    rollback: ROLLBACK_ON_FAILURE,
    span: resultSpan ?? { start: 0, end: 0 },
  });
  return steps;
}

/** Lower one task declaration. */
function lowerTaskDecl(ctx: LowerContext, task: TaskDecl): TaskIr {
  const params: TaskParam[] = task.params.map((param) => ({
    name: param.name,
    type: param.type === null ? null : renderAstType(param.type),
  }));
  const first = params[0];
  const body: IrStmt[] = [];
  for (const stmt of task.body.statements) lowerStmt(ctx, stmt, body);
  const sink: IrLet[] = [];
  const valueExpr = task.body.value;
  const result = valueExpr === null ? null : lowerExpr(ctx, valueExpr, sink);
  body.push(...sink);
  const steps = stepsOf(task.name, body, result, valueExpr === null ? null : valueExpr.span);
  return {
    name: task.name,
    agent: ctx.agent,
    params,
    returnType: renderAstType(task.returnType),
    input: first === undefined ? null : first.name,
    body,
    result,
    steps,
    stepCount: steps.length,
    span: task.span,
  };
}

/** The context of a run that lowers the tasks of one agent, or one task on its own. */
function contextFor(agent: string | null, input: IrExpr | null): LowerContext {
  return { agent, input, tempCount: 0, pipelines: [], diagnostics: [] };
}

// ---------------------------------------------------------------------------------------------
// The entry points
// ---------------------------------------------------------------------------------------------

/** Lower one task declaration, and every pipeline in it.
 *
 *  `options.agent` names the agent the task is declared in; the IR records it and nothing else
 *  depends on it. The pipeline input is the task's first parameter, or `null` when the task has
 *  none. Temporary numbering starts at `$p0` in every task. */
export function lowerTask(task: TaskDecl, options: { readonly agent?: string | null } = {}): TaskLowerResult {
  const ctx = contextFor(options.agent ?? null, firstParamRef(task));
  const lowered = lowerTaskDecl(ctx, task);
  return {
    format: TASK_IR_FORMAT_NAME,
    version: TASK_IR_FORMAT_VERSION,
    tasks: [lowered],
    pipelines: ctx.pipelines,
    diagnostics: ctx.diagnostics,
  };
}

/** Lower every `task` in an agent body, in source order. The agent's `tools`, `budget` and `fn`
 *  items are not this pass's business and are left alone. */
export function lowerAgent(agent: AgentDecl): TaskLowerResult {
  const tasks: TaskIr[] = [];
  const pipelines: PipelineIr[] = [];
  const diagnostics: TaskLowerDiagnostic[] = [];
  for (const member of agent.items) {
    if (member.kind !== "taskDecl") continue;
    // Each task is its own lowering unit: its own input, its own `$pN` numbering.
    const ctx = contextFor(agent.name, firstParamRef(member));
    tasks.push(lowerTaskDecl(ctx, member));
    pipelines.push(...ctx.pipelines);
    diagnostics.push(...ctx.diagnostics);
  }
  return {
    format: TASK_IR_FORMAT_NAME,
    version: TASK_IR_FORMAT_VERSION,
    tasks,
    pipelines,
    diagnostics,
  };
}

/** Lower every task in every agent of a source file, in source order. Module-level items other
 *  than an agent declaration hold no task (a `task` is an agent member only, GRAM-009) and are
 *  left alone. */
export function lowerSourceFile(file: SourceFile): TaskLowerResult {
  const tasks: TaskIr[] = [];
  const pipelines: PipelineIr[] = [];
  const diagnostics: TaskLowerDiagnostic[] = [];
  for (const item of file.items) {
    if (item.kind !== "agentDecl") continue;
    const lowered = lowerAgent(item);
    tasks.push(...lowered.tasks);
    pipelines.push(...lowered.pipelines);
    diagnostics.push(...lowered.diagnostics);
  }
  return {
    format: TASK_IR_FORMAT_NAME,
    version: TASK_IR_FORMAT_VERSION,
    tasks,
    pipelines,
    diagnostics,
  };
}

/** Lower one pipeline expression to a chain of let-bound calls: one stage, one call, one
 *  binding, each binding the next stage's argument.
 *
 *  `options.input` is the value fed to the first stage (`null` or absent: the first stage is
 *  called with no arguments). `options.startIndex` is the number the first temporary gets, so a
 *  caller that is lowering a larger body can continue the numbering. A non-pipe expression is a
 *  pipeline of one stage. */
export function lowerPipeline(expression: Expr, options: PipelineOptions = {}): PipelineLowering {
  const input = options.input ?? null;
  const ctx = contextFor(null, input);
  ctx.tempCount = options.startIndex ?? 0;
  const sink: IrLet[] = [];
  lowerPipeInto(ctx, expression, sink);
  const pipeline = ctx.pipelines[0];
  if (pipeline === undefined) throw new Error("a pipeline lowers to exactly one pipeline record");
  return { pipeline, diagnostics: ctx.diagnostics };
}

/** The reference a task's pipeline input is: its first parameter, or `null` when it has none. */
function firstParamRef(task: TaskDecl): IrExpr | null {
  const first = task.params[0];
  return first === undefined ? null : { kind: "ref", name: first.name };
}
