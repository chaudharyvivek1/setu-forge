/** WP-073 acceptance test — task block and pipeline lowering.
 *
 * Plan: LANG-113 / `01-language/reference/task-block.md` — "task is an agent entry point written
 * as a pipeline of steps with a typed input and output." and "Each step is a callable that must
 * return the step's declared type; the compiler checks the handoff." GRAM-009 (an agent body
 * holds tools, budget, fn and task), GRAM-003 (`pipe = expr '|>' expr`, left-associative),
 * LONG-025 / `11-long-tasks/rollback.md` — "Each ledger line is applied as one atomic change: the
 * edit plus the check that verifies it. If the check fails, the change is reverted to the
 * checkpoint rather than repaired in place." E9020 (`02-compiler/diagnostics/E9020.md`) — "Task
 * pipeline has a step that is not callable".
 * Work package: WP-073 (Task block and pipeline lowering).
 *
 * The acceptance test `tasks: task block and pipeline lowering` walks the two things the work
 * package names: a task with two steps lowers to two step records, and a pipeline of three
 * stages lowers to three calls chained by let bindings.
 *
 * Sections of the test:
 *   1. "tasks: task block and pipeline lowering" — the acceptance test;
 *   2. the task block: name, agent, parameters, return type and the pipeline input;
 *   3. steps: the step count, the rollback record and the checkpoint ids;
 *   4. the pipeline: stages, let-bound calls and the handoff chain;
 *   5. the pipeline: a stage written as a call, and a member chain as the callee;
 *   6. the pipeline: a stage that is not a callable name is E9020;
 *   7. hoisting: a pipeline inside a let initialiser or a call argument;
 *   8. opaque statements and expressions: kept, counted, never dropped;
 *   9. temporaries: per-task numbering and determinism;
 *  10. the entry points: lowerSourceFile, lowerAgent, lowerTask, lowerPipeline;
 *  11. the fixtures in `tests/fixtures/tasks/`;
 *  12. rendering;
 *  13. purity: the AST is not modified and every run is deep-equal.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { SourceFile, TaskDecl } from "../../src/frontend/ast.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import {
  CHECKPOINT_SUFFIX,
  PIPELINE_TEMP_PREFIX,
  ROLLBACK_ON_FAILURE,
  TASK_IR_FORMAT_NAME,
  TASK_IR_FORMAT_VERSION,
  TASK_LOWER_DIAGNOSTIC_RECORDS,
  checkpointId,
  lowerAgent,
  lowerPipeline,
  lowerSourceFile,
  lowerTask,
  renderAstType,
  renderIrExpr,
  renderIrStmt,
  renderTaskIr,
  stepId,
  type IrCall,
  type IrExpr,
  type IrLet,
  type PipelineIr,
  type TaskIr,
  type TaskLowerResult,
  type TaskStep,
} from "../../src/tasks/lower.js";

/** The compiled test runs from dist/tests/tasks, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "tasks");

const FIXTURE_NAMES = [
  "task-two-steps.setu",
  "pipeline-three-stages.setu",
  "pipeline-hoisted.setu",
  "agent-multi-task.setu",
] as const;

/** Read one fixture of `tests/fixtures/tasks/`. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Lex, parse and lower one source text to its AST. Fails the test on any frontend diagnostic. */
function astOf(source: string): SourceFile {
  const tokens = lex(source);
  const tokenList = Array.isArray(tokens) ? tokens : tokens.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the source must parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  return lowered.ast;
}

/** Lower one source text. */
function lowerSource(source: string): TaskLowerResult {
  return lowerSourceFile(astOf(source));
}

/** Lower one fixture. */
function lowerFixture(name: string): TaskLowerResult {
  return lowerSource(fixture(name));
}

/** The one task of a source text, asserting the run is diagnostic-free. */
function taskOf(source: string, name?: string): TaskIr {
  const result = lowerSource(source);
  assert.deepEqual(result.diagnostics, []);
  const task = name === undefined ? result.tasks[0] : result.tasks.find((t) => t.name === name);
  assert.ok(task !== undefined, `expected a task ${name ?? ""} in the source`);
  return task;
}

/** The one pipeline of a source text, asserting the run is diagnostic-free. */
function pipelineOf(source: string): PipelineIr {
  const result = lowerSource(source);
  assert.deepEqual(result.diagnostics, []);
  const pipeline = result.pipelines[0];
  assert.ok(pipeline !== undefined, "expected a pipeline in the source");
  return pipeline;
}

/** The first task declaration of a source text's first agent. */
function taskDeclOf(source: string): TaskDecl {
  const agent = astOf(source).items.find((item) => item.kind === "agentDecl");
  assert.ok(agent !== undefined && agent.kind === "agentDecl", "expected an agent declaration");
  const task = agent.items.find((member) => member.kind === "taskDecl");
  assert.ok(task !== undefined && task.kind === "taskDecl", "expected a task declaration");
  return task;
}

/** Assert that an expression is a call of the named callee and return it. */
function assertCall(expr: IrExpr | null, callee: string): IrCall {
  assert.ok(expr !== null, "expected an expression");
  assert.equal(expr.kind, "call");
  const call = expr as IrCall;
  assert.deepEqual(call.callee, { kind: "ref", name: callee });
  return call;
}

/** The argument values of a call, as references to names. */
function argRefs(call: IrCall): readonly string[] {
  return call.args.map((arg) => {
    assert.equal(arg.value.kind, "ref");
    return (arg.value as { name: string }).name;
  });
}

/** A source text with one agent holding one task. */
function inAgent(task: string): string {
  return `agent a {\n  task t(x: Text) -> Text {\n${task}\n  }\n}\n`;
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("tasks: task block and pipeline lowering", () => {
  // ---- a task with two steps lowers to two step records -------------------------------------
  const twoSteps = lowerFixture("task-two-steps.setu");
  assert.deepEqual(twoSteps.diagnostics, []);
  assert.equal(twoSteps.format, TASK_IR_FORMAT_NAME);
  assert.equal(twoSteps.version, TASK_IR_FORMAT_VERSION);
  assert.equal(twoSteps.tasks.length, 1);

  const review = twoSteps.tasks[0];
  assert.ok(review !== undefined);
  assert.equal(review.name, "review");
  assert.equal(review.agent, "reviewer");
  assert.equal(review.stepCount, 2);
  assert.equal(review.steps.length, 2);
  assert.deepEqual(
    review.steps.map((step) => step.kind),
    ["let", "value"],
  );
  assert.deepEqual(
    review.steps.map((step) => step.index),
    [0, 1],
  );
  // step 0 binds `notes` to `check(diff)`; step 1 is the value `score(notes)`.
  assert.equal(review.steps[0]?.binding, "notes");
  assertCall(review.steps[0]?.expression ?? null, "check");
  assert.equal(review.steps[1]?.binding, null);
  const score = assertCall(review.steps[1]?.expression ?? null, "score");
  assert.deepEqual(argRefs(score), ["notes"]);
  // every step is one atomic change with a checkpoint to revert to (LONG-025).
  for (const step of review.steps) {
    assert.equal(step.atomic, true);
    assert.equal(step.rollback, ROLLBACK_ON_FAILURE);
    assert.equal(step.checkpoint, `${review.name}.${step.index}${CHECKPOINT_SUFFIX}`);
  }

  // ---- a pipeline of three stages lowers to three calls chained by let bindings --------------
  const piped = lowerFixture("pipeline-three-stages.setu");
  assert.deepEqual(piped.diagnostics, []);
  const fixBug = piped.tasks[0];
  assert.ok(fixBug !== undefined);
  assert.equal(fixBug.name, "fix_bug");
  assert.equal(piped.pipelines.length, 1);
  const pipeline = piped.pipelines[0];
  assert.ok(pipeline !== undefined);

  // three stages: plan, implement, verify.
  assert.equal(pipeline.stageCount, 3);
  assert.deepEqual(
    pipeline.stages.map((stage) => stage.callee),
    ["plan", "implement", "verify"],
  );
  // three calls, three let bindings, each binding the next stage's argument.
  assert.equal(pipeline.statements.length, 3);
  assert.deepEqual(
    pipeline.statements.map((stmt) => stmt.name),
    ["$p0", "$p1", "$p2"],
  );
  assert.deepEqual(
    pipeline.statements.map(renderIrStmt),
    ["let $p0 = plan(issue)", "let $p1 = implement($p0)", "let $p2 = verify($p1)"],
  );
  assert.deepEqual(
    pipeline.statements.map((stmt) => argRefs(stmt.init as IrCall)),
    [["issue"], ["$p0"], ["$p1"]],
  );
  // the pipeline's value is the last binding, and the task returns it.
  assert.equal(pipeline.result, "$p2");
  assert.deepEqual(fixBug.result, { kind: "ref", name: "$p2" });
  // the three stages are the task's three steps, and the value adds none of its own.
  assert.equal(fixBug.stepCount, 3);
  assert.deepEqual(
    fixBug.steps.map((step) => step.binding),
    ["$p0", "$p1", "$p2"],
  );
});

// ---------------------------------------------------------------------------------------------
// 2. The task block
// ---------------------------------------------------------------------------------------------

test("task block: name, agent, parameters, return type and the pipeline input", () => {
  const task = taskOf(fixture("task-two-steps.setu"));
  assert.equal(task.name, "review");
  assert.equal(task.agent, "reviewer");
  assert.deepEqual(task.params, [{ name: "diff", type: "Text" }]);
  assert.equal(task.returnType, "Verdict");
  // the first parameter is the input the pipeline's first stage receives.
  assert.equal(task.input, "diff");

  // a task with two parameters: the input is still the first one.
  const two = taskOf(inAgent("    f"));
  assert.deepEqual(two.params, [{ name: "x", type: "Text" }]);
  assert.equal(two.input, "x");

  const many = lowerSource(
    "agent a {\n  task t(x: Text, n: Int) -> Text {\n    f\n  }\n}\n",
  );
  assert.deepEqual(many.diagnostics, []);
  assert.deepEqual(many.tasks[0]?.params, [
    { name: "x", type: "Text" },
    { name: "n", type: "Int" },
  ]);
  assert.equal(many.tasks[0]?.input, "x");

  // a task with no parameters has no input: the first stage is called with no arguments.
  const noParams = lowerSource("agent a {\n  task t() -> Text {\n    plan |> verify\n  }\n}\n");
  assert.deepEqual(noParams.diagnostics, []);
  const task0 = noParams.tasks[0];
  assert.ok(task0 !== undefined);
  assert.equal(task0.input, null);
  assert.deepEqual(task0.params, []);
  const first = noParams.pipelines[0]?.statements[0];
  assert.ok(first !== undefined);
  assert.deepEqual(renderIrStmt(first), "let $p0 = plan()");

  // the task's span is the declaration's span: it starts at the `task` keyword.
  assert.ok(task.span.end > task.span.start);

  // the agent's tools and budget items are not this pass's business.
  const multi = lowerFixture("agent-multi-task.setu");
  assert.equal(multi.tasks.length, 2);
  assert.deepEqual(
    multi.tasks.map((t) => t.name),
    ["fix_bug", "review"],
  );
});

// ---------------------------------------------------------------------------------------------
// 3. Steps, the step count and the rollback record
// ---------------------------------------------------------------------------------------------

test("steps: step count, rollback record and checkpoint ids", () => {
  const task = taskOf(fixture("pipeline-hoisted.setu"));
  // let draft = check |> score  ->  let $p0 = check(diff); let $p1 = score($p0); let draft = $p1
  // if draft == none { return none }  ->  one opaque step
  // decide(draft)  ->  the value step
  assert.equal(task.stepCount, 5);
  assert.deepEqual(
    task.steps.map((step) => step.kind),
    ["let", "let", "let", "opaque", "value"],
  );
  assert.equal(task.steps[3]?.astKind, "ifStmt");
  assert.equal(task.steps[3]?.expression, null);

  // the ids are `<task>.<index>`, the checkpoints `<task>.<index>.before`, and all are distinct.
  assert.deepEqual(
    task.steps.map((step) => step.id),
    ["review.0", "review.1", "review.2", "review.3", "review.4"],
  );
  assert.deepEqual(
    task.steps.map((step) => step.checkpoint),
    ["review.0.before", "review.1.before", "review.2.before", "review.3.before", "review.4.before"],
  );
  assert.equal(new Set(task.steps.map((step) => step.id)).size, task.stepCount);
  assert.equal(new Set(task.steps.map((step) => step.checkpoint)).size, task.stepCount);
  for (const step of task.steps) {
    assert.equal(step.atomic, true);
    assert.equal(step.rollback, "revert-to-checkpoint");
    assert.equal(step.checkpoint, checkpointId(task.name, step.index));
    assert.equal(step.id, stepId(task.name, step.index));
  }
  // every step carries the span of the source it came from.
  for (const step of task.steps) assert.ok(step.span.end > step.span.start);

  // a step's span is inside the task's span.
  for (const step of task.steps) {
    assert.ok(step.span.start >= task.span.start && step.span.end <= task.span.end);
  }
});

test("steps: a value that is a bare name is the last binding, not a step of its own", () => {
  // `let d = f(x)` then `d`: the value is the binding the last step made.
  const task = taskOf(inAgent("    let d = f(x)\n    d"));
  assert.equal(task.stepCount, 1);
  assert.deepEqual(
    task.steps.map((step) => step.kind),
    ["let"],
  );
  assert.deepEqual(task.result, { kind: "ref", name: "d" });

  // `f(x)` then `d` — the last statement is not the binding: the value is a step of its own.
  const two = taskOf(inAgent("    let d = f(x)\n    g(d)\n    d"));
  assert.equal(two.stepCount, 3);
  assert.deepEqual(
    two.steps.map((step) => step.kind),
    ["let", "eval", "value"],
  );
  assert.deepEqual(two.result, { kind: "ref", name: "d" });

  // a body that is one name is one value step.
  const bare = taskOf(inAgent("    x"));
  assert.equal(bare.stepCount, 1);
  assert.deepEqual(bare.steps[0]?.kind, "value");
  assert.deepEqual(bare.result, { kind: "ref", name: "x" });

  // a body with no value and no statement has no steps and no result.
  const empty = taskOf(inAgent(""));
  assert.equal(empty.stepCount, 0);
  assert.deepEqual(empty.steps, []);
  assert.equal(empty.result, null);
});

test("steps: a return statement is a step, and a let with no initialiser has no expression", () => {
  const task = taskOf(inAgent("    let d\n    return d"));
  assert.equal(task.stepCount, 2);
  assert.deepEqual(
    task.steps.map((step) => step.kind),
    ["let", "return"],
  );
  assert.equal(task.steps[0]?.expression, null);
  assert.equal(task.steps[0]?.binding, "d");
  assert.deepEqual(task.steps[1]?.expression, { kind: "ref", name: "d" });
  assert.equal(task.result, null);

  // a `let mut` keeps its mutability and its annotation.
  const annotated = taskOf(inAgent("    let mut n: Int = 1\n    n"));
  const body0 = annotated.body[0];
  assert.ok(body0 !== undefined && body0.kind === "let");
  assert.equal(body0.mutable, true);
  assert.equal(body0.type, "Int");
  assert.deepEqual(renderIrStmt(body0), "let mut n: Int = 1");
});

// ---------------------------------------------------------------------------------------------
// 4. The pipeline: stages, let-bound calls and the handoff chain
// ---------------------------------------------------------------------------------------------

test("pipeline: stages lower to a chain of let-bound calls", () => {
  const pipeline = pipelineOf(inAgent("    plan |> implement |> verify"));
  assert.equal(pipeline.stageCount, 3);
  assert.deepEqual(
    pipeline.stages.map((stage) => stage.index),
    [0, 1, 2],
  );
  assert.deepEqual(
    pipeline.stages.map((stage) => stage.binding),
    ["$p0", "$p1", "$p2"],
  );
  assert.deepEqual(pipeline.input, { kind: "ref", name: "x" });
  assert.equal(pipeline.result, "$p2");
  assert.deepEqual(
    pipeline.statements.map(renderIrStmt),
    ["let $p0 = plan(x)", "let $p1 = implement($p0)", "let $p2 = verify($p1)"],
  );
  // the handoff: each stage's single argument is the previous binding, the first the input.
  assert.deepEqual(
    pipeline.statements.map((stmt) => argRefs(stmt.init as IrCall)),
    [["x"], ["$p0"], ["$p1"]],
  );
  // one stage, one binding, one call.
  for (const stmt of pipeline.statements) {
    assert.equal(stmt.kind, "let");
    assert.equal(stmt.mutable, false);
    assert.equal(stmt.type, null);
    assert.equal(stmt.init?.kind, "call");
  }

  // a bare expression is not a pipeline: a pipeline exists where `|>` is written, and the
  // one-stage case is `lowerPipeline`'s (section 10).
  const bare = lowerSource(inAgent("    plan"));
  assert.deepEqual(bare.diagnostics, []);
  assert.equal(bare.pipelines.length, 0);

  // left-associativity: `a |> b |> c` is `Pipe(Pipe(a, b), c)`, so the stages are [a, b, c].
  const three = pipelineOf(inAgent("    a |> b |> c"));
  assert.deepEqual(
    three.stages.map((stage) => stage.callee),
    ["a", "b", "c"],
  );
});

test("pipeline: a stage written as a call keeps its own arguments", () => {
  // the piped value is passed as the first positional argument, the stage's own arguments follow.
  const pipeline = pipelineOf(inAgent("    plan |> verify(threshold: 3)"));
  assert.deepEqual(
    pipeline.stages.map((stage) => stage.callee),
    ["plan", "verify"],
  );
  const last = pipeline.statements[1];
  assert.ok(last !== undefined);
  assert.deepEqual(renderIrStmt(last), "let $p1 = verify($p0, threshold: 3)");
  const call = last.init as IrCall;
  assert.equal(call.args.length, 2);
  assert.deepEqual(call.args[0], { name: null, value: { kind: "ref", name: "$p0" } });
  assert.deepEqual(call.args[1], { name: "threshold", value: { kind: "literal", literalKind: "int", text: "3" } });

  // a stage written as a call in the first position takes the input as its first argument.
  const first = pipelineOf(inAgent("    plan(2) |> verify"));
  assert.deepEqual(first.statements.map(renderIrStmt), ["let $p0 = plan(x, 2)", "let $p1 = verify($p0)"]);
  assert.deepEqual(
    first.stages.map((stage) => stage.callee),
    ["plan", "verify"],
  );
});

test("pipeline: a member chain names the callable", () => {
  const pipeline = pipelineOf(inAgent("    reviewer.plan |> reviewer.verify(1)"));
  assert.deepEqual(
    pipeline.stages.map((stage) => stage.callee),
    ["reviewer.plan", "reviewer.verify"],
  );
  assert.deepEqual(
    pipeline.statements.map(renderIrStmt),
    ["let $p0 = reviewer.plan(x)", "let $p1 = reviewer.verify($p0, 1)"],
  );
  const first = pipeline.statements[0]?.init as IrCall;
  assert.deepEqual(first.callee, {
    kind: "member",
    object: { kind: "ref", name: "reviewer" },
    name: "plan",
  });
});

// ---------------------------------------------------------------------------------------------
// 6. A stage that is not a callable name is E9020
// ---------------------------------------------------------------------------------------------

test("pipeline: a stage that is not a callable name is E9020", () => {
  const result = lowerSource(inAgent("    42 |> verify"));
  assert.equal(result.diagnostics.length, 1);
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.code, "E9020");
  // the message is the plan's cause for E9020, verbatim.
  assert.equal(diagnostic.message, TASK_LOWER_DIAGNOSTIC_RECORDS.E9020.cause);
  assert.equal(diagnostic.message, "A pipeline names a value that is not a function.");
  assert.equal(TASK_LOWER_DIAGNOSTIC_RECORDS.E9020.title, "Task pipeline has a step that is not callable");
  assert.ok(diagnostic.span.end > diagnostic.span.start);

  // the stage is still a stage, still binds a name, and is visibly not lowered.
  const pipeline = result.pipelines[0];
  assert.ok(pipeline !== undefined);
  assert.equal(pipeline.stageCount, 2);
  assert.deepEqual(
    pipeline.stages.map((stage) => stage.callee),
    [null, "verify"],
  );
  assert.deepEqual(
    pipeline.statements.map(renderIrStmt),
    ["let $p0 = <literal>", "let $p1 = verify($p0)"],
  );
  // the chain is unbroken: `verify` still receives the binding the bad stage made.
  assert.deepEqual(argRefs(pipeline.statements[1]?.init as IrCall), ["$p0"]);
  // and the task still has two steps.
  assert.equal(result.tasks[0]?.stepCount, 2);

  // a parenthesised pipeline is not a callable name either.
  const nested = lowerSource(inAgent("    a |> (b |> c)"));
  assert.equal(nested.diagnostics.length, 1);
  assert.equal(nested.diagnostics[0]?.code, "E9020");
  assert.deepEqual(
    nested.pipelines[0]?.stages.map((stage) => stage.callee),
    ["a", null],
  );

  // a lambda is not a callable name in this IR.
  const lambda = lowerSource(inAgent("    a |> fn (y) { y }"));
  assert.equal(lambda.diagnostics.length, 1);
  assert.equal(lambda.diagnostics[0]?.code, "E9020");
});

// ---------------------------------------------------------------------------------------------
// 7. Hoisting
// ---------------------------------------------------------------------------------------------

test("hoisting: a pipeline inside a let initialiser is lowered before the let", () => {
  const task = taskOf(fixture("pipeline-hoisted.setu"));
  assert.deepEqual(
    task.body.map(renderIrStmt),
    ["let $p0 = check(diff)", "let $p1 = score($p0)", "let draft = $p1", "<ifStmt>"],
  );
  // the let's initialiser is the reference to the pipeline's last binding.
  const draft = task.body[2];
  assert.ok(draft !== undefined && draft.kind === "let");
  assert.deepEqual(draft.init, { kind: "ref", name: "$p1" });
  assert.equal(draft.name, "draft");
});

test("hoisting: a pipeline inside a call argument is lowered before the call", () => {
  const task = taskOf(inAgent("    combine(plan |> score, verify |> finish)"));
  assert.deepEqual(
    task.body.map(renderIrStmt),
    ["let $p0 = plan(x)", "let $p1 = score($p0)", "let $p2 = verify(x)", "let $p3 = finish($p2)"],
  );
  // the hoisted bindings are numbered in evaluation order, left to right.
  assert.equal(task.stepCount, 5);
  assert.deepEqual(
    task.steps.map((step) => step.kind),
    ["let", "let", "let", "let", "value"],
  );
  // the task's result is the call over the two bindings the pipelines left behind.
  const result = assertCall(task.result, "combine");
  assert.deepEqual(argRefs(result), ["$p1", "$p3"]);
  assert.equal(renderIrExpr(result), "combine($p1, $p3)");
});

test("hoisting: a pipeline inside a stage's own argument is lowered before that stage", () => {
  const task = taskOf(inAgent("    a |> b(plan |> score)"));
  assert.deepEqual(
    task.body.map(renderIrStmt),
    [
      "let $p0 = a(x)",
      "let $p1 = plan(x)",
      "let $p2 = score($p1)",
      "let $p3 = b($p0, $p2)",
    ],
  );
  // the nested pipeline is numbered before the stage that contains it, and the stage still
  // receives the value the previous stage handed over.
  const nested = taskOf(inAgent("    a |> b(plan |> score)"));
  assert.deepEqual(
    nested.steps.map((step) => step.binding),
    ["$p0", "$p1", "$p2", "$p3"],
  );
  assert.deepEqual(nested.result, { kind: "ref", name: "$p3" });
  assert.equal(nested.stepCount, 4);
});

// ---------------------------------------------------------------------------------------------
// 8. Opaque statements and expressions
// ---------------------------------------------------------------------------------------------

test("opaque: a statement the IR does not model is kept as a step, not dropped", () => {
  const task = taskOf(
    inAgent("    for i in items {\n      apply(i)\n    }\n    done(x)"),
  );
  assert.deepEqual(
    task.steps.map((step) => step.kind),
    ["opaque", "value"],
  );
  assert.equal(task.steps[0]?.astKind, "forStmt");
  assert.equal(task.steps[0]?.expression, null);
  assert.deepEqual(task.body.map(renderIrStmt), ["<forStmt>"]);
  // the for's body is not lowered by this pass, and nothing is reported: it is represented.
  assert.equal(task.stepCount, 2);
});

test("opaque: an expression the IR does not model is kept as its AST kind", () => {
  const task = taskOf(inAgent("    let d = a + b\n    apply(d)"));
  const step = task.steps[0];
  assert.ok(step !== undefined);
  assert.deepEqual(step.expression, { kind: "opaque", astKind: "binary" });
  assert.equal(renderIrExpr(step.expression as IrExpr), "<binary>");

  // the call around an opaque argument is still a call, with the argument kept.
  const wrapped = taskOf(inAgent("    f(a + b)"));
  const call = assertCall(wrapped.result, "f");
  assert.deepEqual(call.args[0]?.value, { kind: "opaque", astKind: "binary" });

  // a group is dropped: the tree already carries the grouping it expresses.
  const grouped = taskOf(inAgent("    f((x))"));
  const groupedCall = assertCall(grouped.result, "f");
  assert.deepEqual(groupedCall.args[0]?.value, { kind: "ref", name: "x" });
});

// ---------------------------------------------------------------------------------------------
// 9. Temporaries: per-task numbering and determinism
// ---------------------------------------------------------------------------------------------

test("temporaries: numbering restarts in each task", () => {
  const result = lowerFixture("agent-multi-task.setu");
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.tasks.length, 2);
  const [fixBug, review] = result.tasks;
  assert.ok(fixBug !== undefined && review !== undefined);

  // both tasks start at $p0, so the names of one task never depend on the other.
  assert.deepEqual(
    fixBug.steps.map((step) => step.binding),
    ["$p0", "$p1", "$p2"],
  );
  assert.deepEqual(
    review.steps.map((step) => step.binding),
    ["notes", null],
  );

  // two pipelines in one task continue the numbering rather than restarting it.
  const twoPipelines = lowerSource(inAgent("    wrap(f |> g)\n    wrap(h |> i)"));
  assert.deepEqual(
    twoPipelines.pipelines.map((pipeline) => pipeline.statements.map((stmt) => stmt.name)),
    [["$p0", "$p1"], ["$p2", "$p3"]],
  );
  // the second `wrap` is the body's value (the last expression of a block, no `;`), so it is the
  // result rather than a statement, and it is the last step.
  assert.deepEqual(
    twoPipelines.tasks[0]?.body.map(renderIrStmt),
    ["let $p0 = f(x)", "let $p1 = g($p0)", "wrap($p1)", "let $p2 = h(x)", "let $p3 = i($p2)"],
  );
  assert.equal(renderIrExpr(twoPipelines.tasks[0]?.result ?? { kind: "opaque", astKind: "?" }), "wrap($p3)");
  assert.equal(twoPipelines.tasks[0]?.stepCount, 6);

  // every temporary is named with the `$p` prefix the IR documents.
  for (const pipeline of twoPipelines.pipelines) {
    for (const stmt of pipeline.statements) assert.ok(stmt.name.startsWith(PIPELINE_TEMP_PREFIX));
  }
});

// ---------------------------------------------------------------------------------------------
// 10. The entry points
// ---------------------------------------------------------------------------------------------

test("entry points: lowerSourceFile, lowerAgent, lowerTask and lowerPipeline", () => {
  // lowerSourceFile walks every agent in the file.
  const file = astOf(fixture("agent-multi-task.setu"));
  const fromFile = lowerSourceFile(file);
  assert.deepEqual(fromFile.diagnostics, []);
  assert.equal(fromFile.tasks.length, 2);
  assert.equal(fromFile.pipelines.length, 1);

  // lowerAgent lowers the same agent directly: the result is the same.
  const agent = file.items[0];
  assert.ok(agent !== undefined && agent.kind === "agentDecl");
  assert.deepEqual(lowerAgent(agent), fromFile);

  // a source file with no agent has no task and reports nothing.
  const bare = lowerSource("fn main() -> Int {\n  1\n}\n");
  assert.deepEqual(bare.tasks, []);
  assert.deepEqual(bare.pipelines, []);
  assert.deepEqual(bare.diagnostics, []);

  // lowerTask lowers one task declaration on its own; the agent name is the option's.
  const decl = taskDeclOf(fixture("pipeline-three-stages.setu"));
  const alone = lowerTask(decl);
  assert.equal(alone.tasks.length, 1);
  assert.equal(alone.tasks[0]?.name, "fix_bug");
  assert.equal(alone.tasks[0]?.agent, null);
  assert.equal(alone.pipelines.length, 1);
  const named = lowerTask(decl, { agent: "reviewer" });
  assert.equal(named.tasks[0]?.agent, "reviewer");
  assert.deepEqual(named.tasks[0]?.body, alone.tasks[0]?.body);

  // lowerPipeline lowers one pipeline expression, with the input given explicitly.
  const expr = astOf("plan |> verify\n").items[0];
  assert.ok(expr !== undefined && expr.kind === "exprStmt");
  const lowered = lowerPipeline(expr.expression, { input: { kind: "ref", name: "issue" } });
  assert.deepEqual(lowered.diagnostics, []);
  assert.equal(lowered.pipeline.stageCount, 2);
  assert.deepEqual(lowered.pipeline.statements.map(renderIrStmt), [
    "let $p0 = plan(issue)",
    "let $p1 = verify($p0)",
  ]);

  // no input: the first stage is called with no arguments.
  const noInput = lowerPipeline(expr.expression);
  assert.deepEqual(noInput.pipeline.statements.map(renderIrStmt), [
    "let $p0 = plan()",
    "let $p1 = verify($p0)",
  ]);
  assert.equal(noInput.pipeline.input, null);

  // startIndex continues the numbering of a larger body.
  const continued = lowerPipeline(expr.expression, { input: null, startIndex: 7 });
  assert.deepEqual(continued.pipeline.statements.map((stmt) => stmt.name), ["$p7", "$p8"]);

  // a non-pipe expression is a pipeline of one stage.
  const one = astOf("plan\n").items[0];
  assert.ok(one !== undefined && one.kind === "exprStmt");
  const single = lowerPipeline(one.expression, { input: { kind: "ref", name: "issue" } });
  assert.equal(single.pipeline.stageCount, 1);
  assert.deepEqual(single.pipeline.statements.map(renderIrStmt), ["let $p0 = plan(issue)"]);
});

// ---------------------------------------------------------------------------------------------
// 11. The fixtures
// ---------------------------------------------------------------------------------------------

test("fixtures: each fixture lowers as documented", () => {
  const expected: Record<string, { tasks: number; pipelines: number; steps: readonly number[] }> = {
    "task-two-steps.setu": { tasks: 1, pipelines: 0, steps: [2] },
    "pipeline-three-stages.setu": { tasks: 1, pipelines: 1, steps: [3] },
    "pipeline-hoisted.setu": { tasks: 1, pipelines: 1, steps: [5] },
    "agent-multi-task.setu": { tasks: 2, pipelines: 1, steps: [3, 2] },
  };
  for (const name of FIXTURE_NAMES) {
    const want = expected[name];
    assert.ok(want !== undefined, `no expectation for ${name}`);
    const result = lowerFixture(name);
    assert.deepEqual(result.diagnostics, [], `${name} must lower without a diagnostic`);
    assert.equal(result.tasks.length, want.tasks, `${name}: task count`);
    assert.equal(result.pipelines.length, want.pipelines, `${name}: pipeline count`);
    assert.deepEqual(
      result.tasks.map((task) => task.stepCount),
      want.steps,
      `${name}: step counts`,
    );
    // the step count always equals the number of step records.
    for (const task of result.tasks) assert.equal(task.stepCount, task.steps.length);
    // every fixture names its agent, and every task belongs to it.
    for (const task of result.tasks) assert.equal(task.agent, "reviewer");
  }
});

// ---------------------------------------------------------------------------------------------
// 12. Rendering
// ---------------------------------------------------------------------------------------------

test("rendering: the task IR renders as one line per step", () => {
  const task = taskOf(fixture("pipeline-three-stages.setu"));
  assert.equal(
    renderTaskIr(task),
    [
      "task fix_bug(issue: Issue) -> Patch [agent reviewer] steps=3",
      "  0  let $p0 = plan(issue)  checkpoint fix_bug.0.before",
      "  1  let $p1 = implement($p0)  checkpoint fix_bug.1.before",
      "  2  let $p2 = verify($p1)  checkpoint fix_bug.2.before",
      "  result $p2",
    ].join("\n"),
  );

  // an opaque step shows the AST kind it kept.
  const opaque = taskOf(fixture("pipeline-hoisted.setu"));
  assert.ok(renderTaskIr(opaque).includes("  opaque <ifStmt>  checkpoint review.3.before"));

  // a task with no steps renders its header alone.
  const empty = taskOf(inAgent(""));
  assert.equal(renderTaskIr(empty), "task t(x: Text) -> Text [agent a] steps=0");

  // an agent-less task has no agent bracket.
  const alone = lowerTask(taskDeclOf(fixture("task-two-steps.setu")));
  assert.ok(renderTaskIr(alone.tasks[0] as TaskIr).startsWith("task review(diff: Text) -> Verdict steps=2"));

  // expressions and arguments render as source-shaped text.
  assert.equal(renderIrExpr({ kind: "ref", name: "x" }), "x");
  assert.equal(renderIrExpr({ kind: "literal", literalKind: "int", text: "3" }), "3");
  assert.equal(
    renderIrExpr({ kind: "member", object: { kind: "ref", name: "a" }, name: "b" }),
    "a.b",
  );
  assert.equal(renderIrExpr({ kind: "opaque", astKind: "matchExpr" }), "<matchExpr>");
  assert.equal(
    renderIrExpr({
      kind: "call",
      callee: { kind: "ref", name: "f" },
      args: [
        { name: null, value: { kind: "ref", name: "x" } },
        { name: "n", value: { kind: "literal", literalKind: "int", text: "1" } },
      ],
    }),
    "f(x, n: 1)",
  );
  assert.equal(renderIrStmt({ kind: "return", value: null, span: { start: 0, end: 0 } }), "return");

  // types render as source-shaped text.
  const types = astOf("agent a {\n  task t(x: list[Issue]) -> fn(Text) -> Patch? {\n    x\n  }\n}\n");
  const task0 = lowerSourceFile(types).tasks[0];
  assert.ok(task0 !== undefined);
  assert.deepEqual(task0.params, [{ name: "x", type: "list[Issue]" }]);
  assert.equal(task0.returnType, "fn(Text) -> Patch?");
  const union = astOf("agent a {\n  task t(x: Text | Patch) -> Text {\n    x\n  }\n}\n");
  assert.equal(lowerSourceFile(union).tasks[0]?.params[0]?.type, "Text | Patch");
  assert.equal(
    renderAstType({ kind: "typeRef", name: "Issue", args: [], span: { start: 0, end: 0 } }),
    "Issue",
  );
});

// ---------------------------------------------------------------------------------------------
// 13. Purity
// ---------------------------------------------------------------------------------------------

/** Freeze every object and array of a value, so a write to it throws in strict mode. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

test("purity: the AST is not modified and every run is deep-equal", () => {
  for (const name of FIXTURE_NAMES) {
    const file = astOf(fixture(name));
    const before = JSON.stringify(file);
    const first = lowerSourceFile(file);
    const second = lowerSourceFile(file);
    // the same AST gives the same result, twice.
    assert.deepEqual(second, first, `${name}: two runs must be deep-equal`);
    // and the AST is untouched.
    assert.equal(JSON.stringify(file), before, `${name}: the AST must not be modified`);
  }

  // a frozen AST lowers the same way: the pass writes to no node it was given.
  const frozen = deepFreeze(astOf(fixture("agent-multi-task.setu")));
  const fromFrozen = lowerSourceFile(frozen);
  assert.equal(fromFrozen.tasks.length, 2);
  assert.deepEqual(fromFrozen, lowerSource(fixture("agent-multi-task.setu")));

  // the step records are fresh objects on every run, not shared between runs.
  const a = lowerSource(fixture("task-two-steps.setu"));
  const b = lowerSource(fixture("task-two-steps.setu"));
  const stepA: TaskStep | undefined = a.tasks[0]?.steps[0];
  const stepB: TaskStep | undefined = b.tasks[0]?.steps[0];
  assert.ok(stepA !== undefined && stepB !== undefined);
  assert.notEqual(stepA, stepB);
  assert.deepEqual(stepA, stepB);
  // and the pipeline's let statements are fresh too.
  const p1 = lowerSource(fixture("pipeline-three-stages.setu")).pipelines[0];
  const p2 = lowerSource(fixture("pipeline-three-stages.setu")).pipelines[0];
  const letA: IrLet | undefined = p1?.statements[0];
  const letB: IrLet | undefined = p2?.statements[0];
  assert.ok(letA !== undefined && letB !== undefined);
  assert.notEqual(letA, letB);
  assert.deepEqual(letA, letB);
});
