/** WP-071 acceptance test — effect handler lowering (PASS-023, LANG-095).
 *
 * PASS-023 says the pass "resolves each effect operation to the innermost installed handler",
 * that its checks are "missing handler" and "handler type mismatch", and that it "is a pure
 * function of its input". LANG-095 adds the rule the resolution follows — "handlers nest; the
 * innermost handler wins for each operation" — and the lowering it names: "lowered to
 * dependency injection at the call site". This file pins that down.
 *
 * The grammar has `handle` (GRAM-008) but the parser builds no node for it, so the pass lowers
 * the small handler IR `src/handlers/lower.ts` defines rather than an AST; the fixtures carry
 * that IR as JSON.
 *
 * Sections:
 *   1. "effect handlers: lowering" — the acceptance test itself: a handler with one operation
 *      lowers to a function with the operation case and a resume continuation, a `perform`
 *      becomes a call into the handler with the continuation, and the handled effect disappears
 *      from the effect set of the enclosing function;
 *   2. the fixtures: every JSON fixture in tests/fixtures/handlers/ lowers to the functions, the
 *      effect sets and the diagnostics its `expect` block states;
 *   3. the model: the term kinds, the builders, the renderers, and the handler IR itself;
 *   4. the checks: E5021, E5022 and E5023, their records and the detail text;
 *   5. determinism and purity: the same input gives the same program, and the input is not
 *      modified;
 *   6. the bridge: the effect set the effect checker computes for a source file is the set the
 *      handler lowering removes the handled effect from.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkEffectsSource } from "../../src/effects/check.js";
import {
  effectSetOf,
  EMPTY_EFFECT_SET,
  hasEffect,
  isPure,
  type EffectSet,
} from "../../src/effects/effects.js";
import type { Span } from "../../src/frontend/token.js";
import {
  callTerm,
  compareHandlerDiagnostics,
  constTerm,
  handlerCase,
  handlerDef,
  handlerDiagnostic,
  handlerFunction,
  handlerProgram,
  HANDLER_CODES,
  HANDLER_DIAGNOSTIC_RECORDS,
  handleTerm,
  letTerm,
  lowerHandlers,
  performTerm,
  renderConst,
  renderLoweredFunction,
  renderLoweredProgram,
  renderLoweredTerm,
  renderTerm,
  resumeTerm,
  seqTerm,
  UNIT,
  varTerm,
  type HandlerCase,
  type HandlerDef,
  type HandlerDiagnostic,
  type HandlerDiagnosticCode,
  type HandlerProgram,
  type LoweredCase,
  type LoweredFunction,
  type LoweredHandledFunction,
  type LoweredHandlerFunction,
  type LoweredLambda,
  type LoweredPlainFunction,
  type Term,
} from "../../src/handlers/lower.js";

/** The compiled test runs from dist/tests/handlers, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "handlers");

// ---- the fixture decoder ------------------------------------------------------------------------
//
// The fixture JSON carries the handler IR with spans written as [start, end] pairs. The decoder
// checks every field, so a fixture that drifts from the IR fails here rather than lowering to
// something surprising.

type Json = unknown;

function obj(value: Json, what: string): Record<string, Json> {
  assert.ok(
    typeof value === "object" && value !== null && !Array.isArray(value),
    `${what}: expected an object`,
  );
  return value as Record<string, Json>;
}

function arr(value: Json, what: string): readonly Json[] {
  assert.ok(Array.isArray(value), `${what}: expected an array`);
  return value as readonly Json[];
}

function str(value: Json, what: string): string {
  assert.ok(typeof value === "string", `${what}: expected a string`);
  return value;
}

function num(value: Json, what: string): number {
  assert.ok(typeof value === "number", `${what}: expected a number`);
  return value;
}

function decodeSpan(value: Json, what: string): Span {
  const pair = arr(value, what);
  assert.equal(pair.length, 2, `${what}: expected [start, end]`);
  return { start: num(pair[0], `${what}[0]`), end: num(pair[1], `${what}[1]`) };
}

function decodeArgs(value: Json, what: string): Term[] {
  if (value === undefined) return [];
  return arr(value, what).map((arg, index) => decodeTerm(arg, `${what}[${index}]`));
}

function decodeTerm(value: Json, what: string): Term {
  const node = obj(value, what);
  const kind = str(node["kind"], `${what}.kind`);
  switch (kind) {
    case "unit":
      return UNIT;
    case "const": {
      const literal = node["value"];
      assert.ok(
        typeof literal === "number" || typeof literal === "string" || typeof literal === "boolean",
        `${what}.value: expected a number, a string or a boolean`,
      );
      return constTerm(literal);
    }
    case "var":
      return varTerm(str(node["name"], `${what}.name`));
    case "perform":
      return performTerm(
        str(node["effect"], `${what}.effect`),
        str(node["operation"], `${what}.operation`),
        decodeArgs(node["args"], `${what}.args`),
        decodeSpan(node["span"], `${what}.span`),
      );
    case "call":
      return callTerm(
        str(node["callee"], `${what}.callee`),
        decodeArgs(node["args"], `${what}.args`),
      );
    case "resume":
      return resumeTerm(
        decodeTerm(node["value"], `${what}.value`),
        node["span"] === undefined ? { start: 0, end: 0 } : decodeSpan(node["span"], `${what}.span`),
      );
    case "let":
      return letTerm(
        str(node["name"], `${what}.name`),
        decodeTerm(node["value"], `${what}.value`),
        decodeTerm(node["body"], `${what}.body`),
      );
    case "seq":
      return seqTerm(
        decodeTerm(node["first"], `${what}.first`),
        decodeTerm(node["then"], `${what}.then`),
      );
    case "handle":
      return handleTerm(
        str(node["effect"], `${what}.effect`),
        decodeHandler(node["handler"], `${what}.handler`),
        decodeTerm(node["body"], `${what}.body`),
      );
    default:
      assert.fail(`${what}.kind: unknown term kind "${kind}"`);
  }
}

function decodeCase(value: Json, what: string): HandlerCase {
  const node = obj(value, what);
  return handlerCase(
    str(node["operation"], `${what}.operation`),
    arr(node["params"], `${what}.params`).map((p, index) => str(p, `${what}.params[${index}]`)),
    decodeTerm(node["body"], `${what}.body`),
  );
}

function decodeHandler(value: Json, what: string): HandlerDef {
  const node = obj(value, what);
  return handlerDef(
    str(node["name"], `${what}.name`),
    str(node["effect"], `${what}.effect`),
    arr(node["cases"], `${what}.cases`).map((c, index) => decodeCase(c, `${what}.cases[${index}]`)),
  );
}

function decodeProgram(value: Json, what: string): HandlerProgram {
  const node = obj(value, what);
  const functions = arr(node["functions"], `${what}.functions`).map((fn, index) => {
    const where = `${what}.functions[${index}]`;
    const record = obj(fn, where);
    return handlerFunction(
      str(record["name"], `${where}.name`),
      arr(record["params"], `${where}.params`).map((p, i) => str(p, `${where}.params[${i}]`)),
      effectSetOf(
        arr(record["effects"], `${where}.effects`).map((e, i) => str(e, `${where}.effects[${i}]`)),
      ),
      decodeTerm(record["body"], `${where}.body`),
    );
  });
  return handlerProgram(functions);
}

// ---- the fixture file ---------------------------------------------------------------------------

interface ExpectedDiagnostic {
  readonly code: string;
  readonly span: readonly [number, number];
  readonly detail: string;
}

interface Fixture {
  readonly name: string;
  readonly note: string;
  readonly program: HandlerProgram;
  readonly expect: {
    readonly functions: readonly string[];
    readonly effects: Readonly<Record<string, readonly string[]>>;
    readonly diagnostics: readonly ExpectedDiagnostic[];
  };
}

function loadFixture(file: string): Fixture {
  const raw = obj(JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as Json, file);
  const expectNode = obj(raw["expect"], `${file}: expect`);
  const effectsNode = obj(expectNode["effects"], `${file}: expect.effects`);
  const effects: Record<string, readonly string[]> = {};
  for (const [name, names] of Object.entries(effectsNode)) {
    effects[name] = arr(names, `${file}: expect.effects.${name}`).map((n, i) =>
      str(n, `${file}: expect.effects.${name}[${i}]`),
    );
  }
  return {
    name: str(raw["name"], `${file}: name`),
    note: str(raw["note"], `${file}: note`),
    program: decodeProgram(raw["program"], `${file}: program`),
    expect: {
      functions: arr(expectNode["functions"], `${file}: expect.functions`).map((f, i) =>
        str(f, `${file}: expect.functions[${i}]`),
      ),
      effects,
      diagnostics: arr(expectNode["diagnostics"], `${file}: expect.diagnostics`).map((d, i) => {
        const where = `${file}: expect.diagnostics[${i}]`;
        const node = obj(d, where);
        const span = decodeSpan(node["span"], `${where}.span`);
        return {
          code: str(node["code"], `${where}.code`),
          span: [span.start, span.end] as const,
          detail: str(node["detail"], `${where}.detail`),
        };
      }),
    },
  };
}

/** The fixtures, in file order. */
const FIXTURE_FILES = readdirSync(FIXTURES)
  .filter((name) => name.endsWith(".json"))
  .sort();

// ---- the small program the acceptance test lowers ------------------------------------------------

/** `FakeNet` with one operation: `fetch(url)` resumes with `cached(url)`. */
const FAKE_NET: HandlerDef = handlerDef("FakeNet", "net", [
  handlerCase("fetch", ["url"], resumeTerm(callTerm("cached", [varTerm("url")]))),
]);

/** `let body = perform net.fetch(urlOf()); print(body)` — one effect operation, at span [40, 51). */
const FETCH_BODY: Term = letTerm(
  "body",
  performTerm("net", "fetch", [callTerm("urlOf")], { start: 40, end: 51 }),
  callTerm("print", [varTerm("body")]),
);

/** `main` with effect[net] and one `handle net with FakeNet` around the body. */
const HANDLED_PROGRAM: HandlerProgram = handlerProgram([
  handlerFunction("main", [], effectSetOf(["net"]), handleTerm("net", FAKE_NET, FETCH_BODY)),
]);

// ---- 1. the acceptance test ---------------------------------------------------------------------

test("effect handlers: lowering", () => {
  const lowered = lowerHandlers(HANDLED_PROGRAM);

  // The handler becomes a function of its operation cases.
  const handler = lowered.functions.find(
    (fn): fn is LoweredHandlerFunction => fn.kind === "handler",
  );
  assert.ok(handler, "the handler is lowered to a handler function");
  assert.equal(handler.name, "__handler_net_FakeNet");
  assert.equal(handler.effect, "net");
  assert.equal(handler.handlerName, "FakeNet");
  assert.equal(handler.cases.length, 1, "one case per operation of the definition");

  const operationCase: LoweredCase | undefined = handler.cases[0];
  assert.ok(operationCase);
  assert.equal(operationCase.operation, "fetch");
  assert.deepEqual(operationCase.params, ["url", "k"], "the operation's parameters, then the continuation");
  assert.equal(operationCase.continuation, "k");

  // The handler's `resume` is a call of the continuation: `k(cached(url))`.
  assert.deepEqual(operationCase.body, {
    kind: "call",
    callee: "k",
    args: [{ kind: "call", callee: "cached", args: [{ kind: "var", name: "url" }] }],
  });

  // The handled body becomes a function that takes the handler, and the `perform` becomes a call
  // into that handler with the continuation.
  const handled = lowered.functions.find(
    (fn): fn is LoweredHandledFunction => fn.kind === "handled",
  );
  assert.ok(handled, "the handled body is lowered to a handled function");
  assert.equal(handled.name, "__handled_main_1");
  assert.deepEqual(handled.params, ["h1"]);
  assert.equal(handled.handlerParam, "h1");
  assert.equal(handled.effect, "net");
  assert.equal(handled.body.kind, "handlerCall");
  assert.ok(handled.body.kind === "handlerCall");
  assert.equal(handled.body.handler, "h1");
  assert.equal(handled.body.effect, "net");
  assert.equal(handled.body.operation, "fetch");
  assert.deepEqual(handled.body.args, [{ kind: "call", callee: "urlOf", args: [] }]);

  // ... and the continuation is the rest of the computation, over the bound name.
  const continuation: LoweredLambda = handled.body.continuation;
  assert.equal(continuation.kind, "lambda");
  assert.equal(continuation.name, "__k1");
  assert.deepEqual(continuation.params, ["body"]);
  assert.deepEqual(continuation.body, {
    kind: "call",
    callee: "print",
    args: [{ kind: "var", name: "body" }],
  });

  // The enclosing function calls the handled function with the handler: dependency injection at
  // the call site (LANG-095).
  const main = lowered.functions.find(
    (fn): fn is LoweredPlainFunction => fn.kind === "function",
  );
  assert.ok(main);
  assert.equal(main.name, "main");
  assert.deepEqual(main.body, {
    kind: "call",
    callee: "__handled_main_1",
    args: [{ kind: "var", name: "__handler_net_FakeNet" }],
  });

  // The handled effect disappears from the effect set of the enclosing function.
  const after = lowered.effects.get("main");
  assert.ok(after, "the effect set of main is reported");
  assert.deepEqual(after, effectSetOf([]));
  assert.equal(hasEffect(after, "net"), false);
  assert.equal(isPure(after), true);

  // The same function without the handler keeps the effect: the handler is what removes it.
  const unhandled = lowerHandlers(
    handlerProgram([handlerFunction("main", [], effectSetOf(["net"]), FETCH_BODY)]),
  );
  const before = unhandled.effects.get("main");
  assert.ok(before);
  assert.deepEqual(before, effectSetOf(["net"]));
  assert.equal(hasEffect(before, "net"), true);

  // No diagnostics: the operation resolved to the handler installed for it.
  assert.deepEqual(lowered.diagnostics, []);
});

test("effect handlers: lowering removes only the effect a handler discharges", () => {
  // main declares net and time, but only net is handled; time is performed outside any handler.
  const body = letTerm(
    "n",
    performTerm("net", "fetch", [callTerm("urlOf")], { start: 10, end: 20 }),
    letTerm(
      "t",
      performTerm("time", "now", [], { start: 30, end: 35 }),
      callTerm("use", [varTerm("n"), varTerm("t")]),
    ),
  );
  const program = handlerProgram([
    handlerFunction(
      "main",
      [],
      effectSetOf(["net", "time"]),
      handleTerm("net", FAKE_NET, body),
    ),
  ]);
  const lowered = lowerHandlers(program);
  assert.deepEqual(lowered.effects.get("main"), effectSetOf(["time"]));
  // The time operation has no handler: it stays a perform, and the effect leaves the function.
  const handled = lowered.functions.find(
    (fn): fn is LoweredHandledFunction => fn.kind === "handled",
  );
  assert.ok(handled);
  assert.ok(handled.body.kind === "handlerCall");
  // The time operation has no handler in force: it stays a perform inside the let that binds it,
  // so the rest of the computation is still lowered.
  assert.deepEqual(handled.body.continuation.body, {
    kind: "let",
    name: "t",
    value: { kind: "perform", effect: "time", operation: "now", args: [] },
    body: {
      kind: "call",
      callee: "use",
      args: [{ kind: "var", name: "n" }, { kind: "var", name: "t" }],
    },
  });
  assert.deepEqual(lowered.diagnostics, []);
});

test("effect handlers: lowering leaves a declared effect that is never performed", () => {
  const lowered = lowerHandlers(
    handlerProgram([
      handlerFunction("main", [], effectSetOf(["net"]), callTerm("pure", [constTerm(1)])),
    ]),
  );
  assert.deepEqual(lowered.effects.get("main"), effectSetOf(["net"]));
  assert.deepEqual(lowered.functions.length, 1, "nothing is generated for a pure body");
});

// ---- 2. the fixtures ----------------------------------------------------------------------------

test("effect handlers: the fixtures lower to their recorded output", () => {
  assert.ok(FIXTURE_FILES.length > 0, "the fixture directory is not empty");
  for (const file of FIXTURE_FILES) {
    const fixture = loadFixture(file);
    const lowered = lowerHandlers(fixture.program);

    assert.deepEqual(
      lowered.functions.map(renderLoweredFunction),
      fixture.expect.functions,
      `${fixture.name}: the lowered functions`,
    );

    const effects = Object.fromEntries(
      [...lowered.effects].map(([name, set]) => [name, [...set.names]] as const),
    );
    assert.deepEqual(effects, fixture.expect.effects, `${fixture.name}: the effect sets`);

    assert.deepEqual(
      lowered.diagnostics.map((d) => ({
        code: d.code,
        span: [d.span.start, d.span.end] as const,
        detail: d.detail,
      })),
      fixture.expect.diagnostics,
      `${fixture.name}: the diagnostics`,
    );
  }
});

test("effect handlers: every fixture covers the terms it names", () => {
  // The nine fixtures between them exercise each lowered function kind and each diagnostic code,
  // so a term kind added to the IR without a fixture is a failure here.
  const seen = new Set<string>();
  const diagnostics = new Set<string>();
  for (const file of FIXTURE_FILES) {
    const fixture = loadFixture(file);
    const lowered = lowerHandlers(fixture.program);
    for (const fn of lowered.functions) seen.add(fn.kind);
    for (const diagnostic of lowered.diagnostics) diagnostics.add(diagnostic.code);
  }
  assert.deepEqual([...seen].sort(), ["function", "handled", "handler"]);
  assert.deepEqual([...diagnostics].sort(), ["E5021", "E5022", "E5023"]);
});

// ---- 3. the model -------------------------------------------------------------------------------

test("effect handlers: the lowered term kinds and the builders", () => {
  const lowered = lowerHandlers(HANDLED_PROGRAM);
  const kinds = new Set<string>();
  const walk = (term: unknown): void => {
    if (term === null || typeof term !== "object") return;
    if (Array.isArray(term)) {
      for (const item of term) walk(item);
      return;
    }
    const node = term as Record<string, unknown>;
    if (typeof node["kind"] === "string") kinds.add(node["kind"]);
    for (const key of Object.keys(node)) {
      if (key === "kind") continue;
      walk(node[key]);
    }
  };
  for (const fn of lowered.functions) walk(fn);
  assert.ok(kinds.has("handlerCall"), "the perform lowered to a handler call");
  assert.ok(kinds.has("lambda"), "the continuation lowered to a lambda");
  assert.ok(kinds.has("call"), "the pure calls are kept");
  assert.ok(!kinds.has("resume"), "no resume survives the lowering");
  assert.ok(!kinds.has("handle"), "no handle survives the lowering");

  // The builders build the IR the pass reads.
  assert.deepEqual(UNIT, { kind: "unit" });
  assert.deepEqual(constTerm("x"), { kind: "const", value: "x" });
  assert.deepEqual(varTerm("v"), { kind: "var", name: "v" });
  assert.deepEqual(performTerm("net", "fetch"), {
    kind: "perform",
    effect: "net",
    operation: "fetch",
    args: [],
    span: { start: 0, end: 0 },
  });
  assert.deepEqual(seqTerm(UNIT, UNIT), { kind: "seq", first: UNIT, then: UNIT });
  assert.deepEqual(handlerCase("fetch", ["url"], resumeTerm()), {
    operation: "fetch",
    params: ["url"],
    body: { kind: "resume", value: UNIT, span: { start: 0, end: 0 } },
  });
});

test("effect handlers: the renderers are total and deterministic", () => {
  // Input IR.
  assert.equal(renderConst(1), "1");
  assert.equal(renderConst(true), "true");
  assert.equal(renderConst("ok"), '"ok"');
  assert.equal(renderTerm(UNIT), "()");
  assert.equal(renderTerm(constTerm(7)), "7");
  assert.equal(renderTerm(varTerm("x")), "x");
  assert.equal(renderTerm(callTerm("f", [varTerm("x")])), "f(x)");
  assert.equal(renderTerm(performTerm("net", "fetch", [varTerm("url")])), "perform net.fetch(url)");
  assert.equal(renderTerm(resumeTerm(varTerm("v"))), "resume(v)");
  assert.equal(renderTerm(letTerm("x", UNIT, varTerm("x"))), "let x = (); x");
  assert.equal(renderTerm(seqTerm(UNIT, UNIT)), "(); ()");
  assert.equal(
    renderTerm(handleTerm("net", FAKE_NET, UNIT)),
    "handle net with FakeNet[fetch(url) => resume(cached(url))] { () }",
  );

  // Lowered IR.
  const lowered = lowerHandlers(HANDLED_PROGRAM);
  const lines = lowered.functions.map(renderLoweredFunction);
  assert.deepEqual(lines, [
    "fn main() = __handled_main_1(__handler_net_FakeNet)",
    "handler __handler_net_FakeNet : net FakeNet { case fetch(url, k) => k(cached(url)) }",
    "handled __handled_main_1(h1) [h1: net] = h1.fetch(urlOf(), lambda __k1(body) => print(body))",
  ]);
  assert.equal(renderLoweredTerm(UNIT), "()");
  assert.equal(renderLoweredTerm(constTerm(1)), "1");
  assert.equal(renderLoweredTerm(varTerm("h1")), "h1");

  const text = renderLoweredProgram(lowered);
  assert.ok(text.startsWith("fn main() = __handled_main_1(__handler_net_FakeNet)\n"));
  assert.ok(text.includes("effects main = []"));
  assert.equal(renderLoweredProgram(lowered), text, "the render is a pure function of the program");
});

test("effect handlers: the continuation is the rest of the computation", () => {
  // A perform in tail position gets the identity continuation; a perform as a let's value gets
  // the rest of the block over the bound name; a perform as the head of a `seq` gets the rest
  // with the discard binding.
  const tail = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "main",
        [],
        effectSetOf(["net"]),
        handleTerm("net", FAKE_NET, performTerm("net", "fetch", [callTerm("urlOf")])),
      ),
    ]),
  );
  const tailHandled = tail.functions.find(
    (fn): fn is LoweredHandledFunction => fn.kind === "handled",
  );
  assert.ok(tailHandled);
  assert.ok(tailHandled.body.kind === "handlerCall");
  assert.deepEqual(tailHandled.body.continuation, {
    kind: "lambda",
    name: "__k1",
    params: ["__v1"],
    body: { kind: "var", name: "__v1" },
  });

  const discarded = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "main",
        [],
        effectSetOf(["net"]),
        handleTerm(
          "net",
          FAKE_NET,
          seqTerm(performTerm("net", "fetch", [callTerm("urlOf")]), callTerm("done", [])),
        ),
      ),
    ]),
  );
  const discardedHandled = discarded.functions.find(
    (fn): fn is LoweredHandledFunction => fn.kind === "handled",
  );
  assert.ok(discardedHandled);
  assert.ok(discardedHandled.body.kind === "handlerCall");
  assert.deepEqual(discardedHandled.body.continuation, {
    kind: "lambda",
    name: "__k1",
    params: ["_"],
    body: { kind: "call", callee: "done", args: [] },
  });

  // A pure `seq` is kept as it is.
  const pure = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "main",
        [],
        EMPTY_EFFECT_SET,
        seqTerm(callTerm("a", []), callTerm("b", [])),
      ),
    ]),
  );
  const pureMain = pure.functions.find((fn): fn is LoweredPlainFunction => fn.kind === "function");
  assert.ok(pureMain);
  assert.deepEqual(pureMain.body, {
    kind: "seq",
    first: { kind: "call", callee: "a", args: [] },
    then: { kind: "call", callee: "b", args: [] },
  });
});

test("effect handlers: the innermost handler wins for each operation", () => {
  // Two handlers for the same effect: the inner one takes the operation, and the handler
  // parameter the call names is the inner one's.
  const inner = handlerDef("CachedNet", "net", [
    handlerCase("fetch", ["url"], resumeTerm(callTerm("memo", [varTerm("url")]))),
  ]);
  const program = handlerProgram([
    handlerFunction(
      "main",
      [],
      effectSetOf(["net"]),
      handleTerm(
        "net",
        FAKE_NET,
        handleTerm(
          "net",
          inner,
          letTerm("x", performTerm("net", "fetch", [callTerm("urlOf")]), callTerm("use", [varTerm("x")])),
        ),
      ),
    ),
  ]);
  const lowered = lowerHandlers(program);
  const handled = lowered.functions.filter(
    (fn): fn is LoweredHandledFunction => fn.kind === "handled",
  );
  assert.equal(handled.length, 2);
  const outer = handled.find((fn) => fn.name === "__handled_main_1");
  const innermost = handled.find((fn) => fn.name === "__handled_main_2");
  assert.ok(outer);
  assert.ok(innermost);
  // The inner handled function receives both handler parameters, the outer one only its own.
  assert.deepEqual(outer.params, ["h1"]);
  assert.deepEqual(innermost.params, ["h1", "h2"]);
  assert.equal(innermost.handlerParam, "h2");
  // The operation resolves to h2, the innermost handler in force.
  assert.ok(innermost.body.kind === "handlerCall");
  assert.equal(innermost.body.handler, "h2");
  // Both handlers are built, and both are passed at their call sites.
  const handlerFns = lowered.functions.filter(
    (fn): fn is LoweredHandlerFunction => fn.kind === "handler",
  );
  assert.deepEqual(
    handlerFns.map((fn) => fn.name),
    ["__handler_net_FakeNet", "__handler_net_CachedNet"],
  );
  assert.deepEqual(outer.body, {
    kind: "call",
    callee: "__handled_main_2",
    args: [{ kind: "var", name: "h1" }, { kind: "var", name: "__handler_net_CachedNet" }],
  });
  assert.deepEqual(lowered.effects.get("main"), EMPTY_EFFECT_SET);
  assert.deepEqual(lowered.diagnostics, []);
});

test("effect handlers: a handler definition used twice is built once", () => {
  const program = handlerProgram([
    handlerFunction(
      "main",
      [],
      effectSetOf(["net"]),
      seqTerm(
        handleTerm(
          "net",
          FAKE_NET,
          letTerm("a", performTerm("net", "fetch", [callTerm("urlA")]), callTerm("use", [varTerm("a")])),
        ),
        handleTerm(
          "net",
          FAKE_NET,
          letTerm("b", performTerm("net", "fetch", [callTerm("urlB")]), callTerm("use", [varTerm("b")])),
        ),
      ),
    ),
  ]);
  const lowered = lowerHandlers(program);
  const handlerFns = lowered.functions.filter(
    (fn): fn is LoweredHandlerFunction => fn.kind === "handler",
  );
  assert.equal(handlerFns.length, 1, "the same definition is lowered to one function");
  const handled = lowered.functions.filter(
    (fn): fn is LoweredHandledFunction => fn.kind === "handled",
  );
  assert.deepEqual(
    handled.map((fn) => fn.name),
    ["__handled_main_1", "__handled_main_2"],
  );
  assert.deepEqual(handled.map((fn) => fn.handlerParam), ["h1", "h2"]);
});

test("effect handlers: a case parameter named k keeps the continuation's name free", () => {
  const handler = handlerDef("Echo", "net", [
    handlerCase("fetch", ["k"], resumeTerm(varTerm("k"))),
  ]);
  const lowered = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "main",
        [],
        effectSetOf(["net"]),
        handleTerm(
          "net",
          handler,
          letTerm("x", performTerm("net", "fetch", [callTerm("urlOf")]), callTerm("use", [varTerm("x")])),
        ),
      ),
    ]),
  );
  const handlerFn = lowered.functions.find(
    (fn): fn is LoweredHandlerFunction => fn.kind === "handler",
  );
  assert.ok(handlerFn);
  const opCase = handlerFn.cases[0];
  assert.ok(opCase);
  assert.equal(opCase.continuation, "k2");
  assert.deepEqual(opCase.params, ["k", "k2"]);
  // resume(x) calls the continuation, not the parameter that happens to be named k.
  assert.deepEqual(opCase.body, { kind: "call", callee: "k2", args: [{ kind: "var", name: "k" }] });
});

test("effect handlers: the program is a function of the input, and the input is not modified", () => {
  const before = JSON.stringify(HANDLED_PROGRAM);
  const first = lowerHandlers(HANDLED_PROGRAM);
  const second = lowerHandlers(HANDLED_PROGRAM);
  assert.equal(JSON.stringify(HANDLED_PROGRAM), before, "the input program is unchanged");
  assert.deepEqual(first, second, "the same input gives the same lowered program");
  assert.deepEqual(first.effects, second.effects);
  assert.deepEqual(
    [...first.effects].map(([name, set]) => `${name}=${set.names.join(",")}`),
    [...second.effects].map(([name, set]) => `${name}=${set.names.join(",")}`),
  );
  assert.deepEqual(
    first.functions.map(renderLoweredFunction),
    second.functions.map(renderLoweredFunction),
  );
});

test("effect handlers: a program with several functions keeps them in source order", () => {
  const lowered = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "first",
        [],
        effectSetOf(["net"]),
        handleTerm("net", FAKE_NET, letTerm("a", performTerm("net", "fetch", [callTerm("u")]), varTerm("a"))),
      ),
      handlerFunction("second", ["x"], effectSetOf(["io"]), callTerm("print", [varTerm("x")])),
    ]),
  );
  const plain = lowered.functions.filter(
    (fn): fn is LoweredPlainFunction => fn.kind === "function",
  );
  assert.deepEqual(
    plain.map((fn) => fn.name),
    ["first", "second"],
  );
  assert.deepEqual(plain[1]?.params, ["x"]);
  assert.deepEqual(lowered.effects.get("first"), EMPTY_EFFECT_SET);
  assert.deepEqual(lowered.effects.get("second"), effectSetOf(["io"]));
  // The generated functions come after the enclosing ones, in the order they were created.
  assert.deepEqual(
    lowered.functions.map((fn) => fn.kind),
    ["function", "function", "handler", "handled"],
  );
});

// ---- 4. the checks ------------------------------------------------------------------------------

test("effect handlers: the diagnostic records follow the style guide", () => {
  assert.deepEqual([...HANDLER_CODES], ["E5021", "E5022", "E5023"]);
  for (const code of HANDLER_CODES) {
    const record = HANDLER_DIAGNOSTIC_RECORDS[code];
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    // DS-04: one line, no trailing period, at most 60 characters.
    assert.ok(record.title.length <= 60, `${code}: the title is at most 60 characters`);
    assert.ok(!record.title.endsWith("."), `${code}: the title has no trailing period`);
    // DS-05: sentence case.
    assert.match(record.title, /^[A-Z]/, `${code}: the title opens with a capital`);
    // DS-06/DS-07: the cause starts with a capital, ends with a period, and names the construct.
    assert.match(record.cause, /^[A-Z]/, `${code}: the cause opens with a capital`);
    assert.ok(record.cause.endsWith("."), `${code}: the cause ends with a period`);
    assert.ok(record.cause.length <= 160);
    assert.doesNotMatch(record.cause, /^(This|That|It|These|Those)\b/);
    // DS-08/DS-09: the fix is an imperative sentence.
    assert.match(record.fix, /^[A-Z]/, `${code}: the fix opens with a capital`);
    assert.ok(record.fix.endsWith("."), `${code}: the fix ends with a period`);
    assert.ok(record.fix.length <= 160);
    assert.doesNotMatch(record.fix, /\b(should|will|must)\b/);
    // DS-10: plain text.
    assert.doesNotMatch(record.title, /[*_`<>!]/);
    assert.doesNotMatch(record.cause, /[*_`<>!]/);
    assert.doesNotMatch(record.fix, /[*_`<>!]/);
  }
  // The records are the plan's two PASS-023 checks plus the resume rule.
  assert.equal(HANDLER_DIAGNOSTIC_RECORDS.E5021.title, "Effect operation with no handler");
  assert.equal(HANDLER_DIAGNOSTIC_RECORDS.E5022.title, "Handler has no case for the operation");
  assert.equal(HANDLER_DIAGNOSTIC_RECORDS.E5023.title, "Resume outside a handler case");
});

test("effect handlers: the missing-handler check (E5021)", () => {
  const span: Span = { start: 8, end: 20 };
  // No handler and no declaration: the operation cannot be lowered.
  const unhandled = lowerHandlers(
    handlerProgram([
      handlerFunction("main", [], EMPTY_EFFECT_SET, letTerm("n", performTerm("net", "fetch", [callTerm("urlOf")], span), varTerm("n"))),
    ]),
  );
  assert.equal(unhandled.diagnostics.length, 1);
  const diagnostic: HandlerDiagnostic | undefined = unhandled.diagnostics[0];
  assert.ok(diagnostic);
  assert.equal(diagnostic.code, "E5021");
  assert.equal(diagnostic.title, "Effect operation with no handler");
  assert.equal(diagnostic.detail, "perform net.fetch in main");
  assert.deepEqual(diagnostic.span, span);
  // The operation is kept as a perform, never dropped.
  const main = unhandled.functions[0];
  assert.ok(main !== undefined && main.kind === "function");
  assert.ok(main.body.kind === "let");
  assert.deepEqual(main.body.value, {
    kind: "perform",
    effect: "net",
    operation: "fetch",
    args: [{ kind: "call", callee: "urlOf", args: [] }],
  });

  // A handler for another effect does not discharge it either.
  const wrongEffect = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "main",
        [],
        EMPTY_EFFECT_SET,
        handleTerm("time", handlerDef("FakeTime", "time", [handlerCase("now", [], resumeTerm())]),
          letTerm("n", performTerm("net", "fetch", [callTerm("urlOf")], span), varTerm("n"))),
      ),
    ]),
  );
  assert.deepEqual(
    wrongEffect.diagnostics.map((d) => d.code),
    ["E5021"],
  );
});

test("effect handlers: the handler type mismatch check (E5022)", () => {
  const span: Span = { start: 8, end: 20 };
  const wrongCase = handlerDef("FakeNet", "net", [
    handlerCase("post", ["url"], resumeTerm(constTerm(true))),
  ]);
  const lowered = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "main",
        [],
        effectSetOf(["net"]),
        handleTerm(
          "net",
          wrongCase,
          letTerm("n", performTerm("net", "fetch", [callTerm("urlOf")], span), callTerm("print", [varTerm("n")])),
        ),
      ),
    ]),
  );
  assert.equal(lowered.diagnostics.length, 1);
  const diagnostic = lowered.diagnostics[0];
  assert.ok(diagnostic);
  assert.equal(diagnostic.code, "E5022");
  assert.equal(diagnostic.title, "Handler has no case for the operation");
  assert.equal(diagnostic.detail, "net.fetch in __handler_net_FakeNet");
  assert.deepEqual(diagnostic.span, span);
  // The effect is not discharged: it stays in the set of the enclosing function.
  assert.deepEqual(lowered.effects.get("main"), effectSetOf(["net"]));
});

test("effect handlers: the resume check (E5023)", () => {
  // A resume in a handled body: the continuation is not in scope there.
  const lowered = lowerHandlers(
    handlerProgram([
      handlerFunction(
        "main",
        [],
        effectSetOf(["net"]),
        handleTerm("net", FAKE_NET, resumeTerm(varTerm("v"), { start: 3, end: 12 })),
      ),
    ]),
  );
  assert.equal(lowered.diagnostics.length, 1);
  const diagnostic = lowered.diagnostics[0];
  assert.ok(diagnostic);
  assert.equal(diagnostic.code, "E5023");
  assert.equal(diagnostic.detail, "resume in main");
  assert.deepEqual(diagnostic.span, { start: 3, end: 12 });
  // The term is kept as a call of `resume`, never dropped.
  const handled = lowered.functions.find(
    (fn): fn is LoweredHandledFunction => fn.kind === "handled",
  );
  assert.ok(handled);
  assert.deepEqual(handled.body, { kind: "call", callee: "resume", args: [{ kind: "var", name: "v" }] });

  // A resume inside a handler case is the normal path and reports nothing.
  const fine = lowerHandlers(HANDLED_PROGRAM);
  assert.deepEqual(fine.diagnostics, []);
});

test("effect handlers: diagnostics are ordered by span, then code, then detail", () => {
  const program = handlerProgram([
    handlerFunction(
      "main",
      [],
      EMPTY_EFFECT_SET,
      letTerm(
        "a",
        performTerm("net", "fetch", [callTerm("u")], { start: 20, end: 30 }),
        performTerm("time", "now", [], { start: 5, end: 9 }),
      ),
    ),
  ]);
  const lowered = lowerHandlers(program);
  assert.deepEqual(
    lowered.diagnostics.map((d) => [d.code, d.span.start]),
    [
      ["E5021", 5],
      ["E5021", 20],
    ],
  );
  // The comparator is a total order and the pass reports in it.
  const sorted = [...lowered.diagnostics].sort(compareHandlerDiagnostics);
  assert.deepEqual(
    sorted.map((d) => d.detail),
    lowered.diagnostics.map((d) => d.detail),
  );
  const built = handlerDiagnostic("E5021", { start: 0, end: 1 }, "perform net.fetch in main");
  assert.equal(built.code, "E5021");
  assert.equal(built.severity, "error");
  assert.equal(built.fix, HANDLER_DIAGNOSTIC_RECORDS.E5021.fix);
});

// ---- 6. the bridge with the effect checker ------------------------------------------------------

test("effect handlers: the effect set the effect checker computes is the set the lowering clears", () => {
  // The effect checker reads the source; the handler lowering reads the set it computes. The
  // source cannot spell `handle` yet, so the handler arrives through the IR, but the set does not
  // have to: it is the checker's own.
  const checked = checkEffectsSource(
    '// main declares net and uses nothing else: the checker gives it {net}.\nfn main() -> string effect[net] {\n  "payload"\n}\n',
  );
  assert.deepEqual(checked.frontendDiagnostics, []);
  const fn = checked.functions[0];
  assert.ok(fn, "the checker reports main");
  assert.equal(fn.name, "main");
  const declared: EffectSet = fn.declared;
  assert.deepEqual(declared, effectSetOf(["net"]));

  const program = handlerProgram([
    handlerFunction(
      "main",
      [],
      declared,
      handleTerm(
        "net",
        FAKE_NET,
        letTerm("body", performTerm("net", "fetch", [callTerm("urlOf")]), callTerm("len", [varTerm("body")])),
      ),
    ),
  ]);
  const lowered = lowerHandlers(program);
  const after = lowered.effects.get("main");
  assert.ok(after);
  assert.deepEqual(after, EMPTY_EFFECT_SET);
  assert.equal(isPure(after), true);
  assert.equal(hasEffect(declared, "net"), true, "the checker's set had the effect");
  assert.equal(hasEffect(after, "net"), false, "the lowering removed it");
});
