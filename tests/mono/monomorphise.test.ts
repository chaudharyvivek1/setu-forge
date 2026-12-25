/** WP-055 acceptance test — the monomorphiser (PASS-019, T-017, VER-015).
 *
 * PASS-019 instantiates generic functions and types for each concrete type argument, and names
 * its two checks: "infinite monomorphisation" and "missing trait impl". VER-015 states the claim
 * "generic instantiation always ends or reports a bound" and its method — "a depth bound of 64
 * with a test for the bound" — and T-017 is the test: "a recursive generic hits the bound and
 * reports it". This file pins all of that down.
 *
 * Sections:
 *   1. "monomorphise: generic instantiation" — the acceptance test itself: `id[int]` and
 *      `id[string]` make two copies, a repeated instantiation is deduped to one, a recursive
 *      generic terminates at the bound and reports it, and the checks of the pass report what
 *      they refuse;
 *   2. "monomorphise: the fixtures" — every file in tests/fixtures/mono/ produces what its
 *      `expect` block says;
 *   3. "monomorphise: the diagnostic records" — the records the pass reports with, and the one
 *      code (E4032) it carries for the gap the plan has no page for.
 *
 * The fixtures live in tests/fixtures/mono/ (a directory of its own: the other suites' fixture
 * directories belong to their own tests, which enumerate them). Their format is described in
 * tests/fixtures/mono/README.md.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Span } from "../../src/frontend/token.js";
import { DIAGNOSTIC_RECORDS as NAME_RESOLUTION_RECORDS } from "../../src/frontend/name-resolution.js";
import { DIAGNOSTIC_RECORDS as TYPE_CHECK_RECORDS } from "../../src/typecheck/diagnostics.js";
import {
  MONO_DIAGNOSTIC_CODES,
  MONO_DIAGNOSTIC_RECORDS,
  compareMonoDiagnostics,
  monoDiagnostic,
  type MonoDiagnostic,
} from "../../src/mono/diagnostics.js";
import {
  MONO_TERM_KINDS,
  ZERO_SPAN,
  callTerm,
  fieldValue,
  instantiationRequest,
  letTerm,
  litTerm,
  monoField,
  monoParam,
  monoProgram,
  structNewTerm,
  typeParam,
  varTerm,
  walkTerm,
  type InstantiationRequest,
  type MonoGenericFunction,
  type MonoGenericStruct,
  type MonoImpl,
  type MonoProgram,
  type MonoTerm,
} from "../../src/mono/ir.js";
import { mangleName } from "../../src/mono/mangle.js";
import {
  MONO_DEPTH_BOUND,
  MONO_INSTANCE_BOUND,
  monomorphise,
  substituteParams,
  type MonoFunction,
  type MonoStruct,
  type MonomorphiseResult,
} from "../../src/mono/monomorphise.js";
import { renderMonoProgram, renderTerm } from "../../src/mono/render.js";
import { parseTypeText } from "../../src/mono/type-text.js";
import {
  BOOL,
  INT,
  STRING,
  listOf,
  named,
  optionalOf,
  param,
  renderType,
  unionOf,
  type Type,
} from "../../src/types/types.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "mono");

/** The span of the `id` declaration, used by the cases below. */
const ID_SPAN: Span = { start: 0, end: 20 };

/** `fn id[T](x: T) -> T { x }` — the generic the first two cases instantiate. */
function idFunction(): MonoGenericFunction {
  return {
    name: "id",
    typeParams: [typeParam("T")],
    params: [monoParam("x", param("T"))],
    result: param("T"),
    body: varTerm("x"),
    span: ID_SPAN,
  };
}

/** The copy named `name` among the functions, which must exist. */
function functionNamed(result: MonomorphiseResult, name: string): MonoFunction {
  const found = result.functions.find((fn) => fn.name === name);
  assert.ok(found !== undefined, `no function copy named ${name}`);
  return found;
}

/** The copy named `name` among the structs, which must exist. */
function structNamed(result: MonomorphiseResult, name: string): MonoStruct {
  const found = result.structs.find((struct) => struct.name === name);
  assert.ok(found !== undefined, `no struct copy named ${name}`);
  return found;
}

test("monomorphise: generic instantiation", async (t) => {
  await t.test("id[int] and id[string] produce two copies", () => {
    const program = monoProgram({
      functions: [idFunction()],
      requests: [
        instantiationRequest("function", "id", [INT], { start: 10, end: 14 }),
        instantiationRequest("function", "id", [STRING], { start: 20, end: 24 }),
      ],
    });
    const result = monomorphise(program);

    // One concrete copy per distinct type-argument combination, named after it.
    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["id$int", "id$string"],
    );
    assert.deepEqual(
      result.structs.map((struct) => struct.name),
      [],
    );

    // Each copy is the declaration with its type parameter substituted: `fn id$int(x: int) -> int { x }`.
    const idInt = functionNamed(result, "id$int");
    assert.equal(idInt.base, "id");
    assert.deepEqual(idInt.typeParams, ["T"]);
    assert.deepEqual(idInt.typeArgs, [INT]);
    assert.deepEqual(
      idInt.params.map((p) => ({ name: p.name, type: p.type })),
      [{ name: "x", type: INT }],
    );
    assert.deepEqual(idInt.result, INT);
    assert.deepEqual(idInt.body, varTerm("x"));
    assert.equal(idInt.depth, 0);
    assert.deepEqual(idInt.span, ID_SPAN);
    assert.equal(renderTerm(idInt.body), "x");

    const idString = functionNamed(result, "id$string");
    assert.deepEqual(idString.params.map((p) => p.type), [STRING]);
    assert.deepEqual(idString.result, STRING);

    // Nothing was refused and no bound was reached.
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.truncated, false);
    assert.deepEqual(result.stats, { requests: 2, instances: 2, cacheHits: 0, refusals: 0 });
    assert.equal(
      renderMonoProgram(result),
      "fn id$int(x: int) -> int { x }\nfn id$string(x: string) -> string { x }\n",
    );
  });

  await t.test("a repeated instantiation is deduped to one copy", () => {
    const program = monoProgram({
      functions: [idFunction()],
      requests: [
        instantiationRequest("function", "id", [INT], { start: 10, end: 14 }),
        instantiationRequest("function", "id", [INT], { start: 20, end: 24 }),
        instantiationRequest("function", "id", [INT], { start: 30, end: 34 }),
        instantiationRequest("function", "id", [STRING], { start: 40, end: 44 }),
      ],
    });
    const result = monomorphise(program);

    // Three requests for id[int] make one copy, not three.
    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["id$int", "id$string"],
    );
    assert.equal(result.stats.instances, 2);
    assert.equal(result.stats.requests, 4);
    assert.equal(result.stats.cacheHits, 2);
    assert.equal(result.truncated, false);
    assert.deepEqual(result.diagnostics, []);

    // A type argument is deduped by its normalized type: `Option[int]` and `int?` are one copy.
    const optionProgram = monoProgram({
      functions: [idFunction()],
      requests: [
        instantiationRequest("function", "id", [named("Option", [INT])]),
        instantiationRequest("function", "id", [optionalOf(INT)]),
      ],
    });
    const optionResult = monomorphise(optionProgram);
    assert.deepEqual(
      optionResult.functions.map((fn) => fn.name),
      ["id$_o_int"],
    );
    assert.equal(optionResult.stats.cacheHits, 1);
  });

  await t.test("a recursive generic that grows its type argument stops at the depth bound", () => {
    // fn grow[T](x: T) -> T { grow[list[T]](x) }
    const grow: MonoGenericFunction = {
      name: "grow",
      typeParams: [typeParam("T")],
      params: [monoParam("x", param("T"))],
      result: param("T"),
      body: callTerm("grow", [listOf(param("T"))], [varTerm("x")], { start: 40, end: 60 }),
      span: ID_SPAN,
    };
    const program = monoProgram({
      functions: [grow],
      requests: [instantiationRequest("function", "grow", [INT], { start: 80, end: 90 })],
    });
    const result = monomorphise(program);

    // VER-015: the bound is 64, and a chain of 64 copies fits inside it.
    assert.equal(MONO_DEPTH_BOUND, 64);
    assert.equal(result.functions.length, 64);
    assert.equal(result.truncated, true);
    assert.deepEqual(result.diagnostics.map((d) => d.code), ["E4032"]);

    // Every step is a new type argument, so every step is a new copy: grow$int, grow$_l_int, ...
    const byDepth = new Map(result.functions.map((fn) => [fn.depth, fn.name]));
    assert.equal(byDepth.get(0), "grow$int");
    assert.equal(byDepth.get(1), "grow$_l_int");
    assert.equal(byDepth.get(2), "grow$_l__l_int");
    assert.equal(byDepth.get(63), `grow$${"_l_".repeat(63)}int`);
    assert.equal(byDepth.has(64), false);

    // The refused copy is reported once, at the call site that asked for it, and says the bound.
    const diagnostic = result.diagnostics[0] as MonoDiagnostic;
    assert.deepEqual(diagnostic.span, { start: 40, end: 60 });
    assert.match(diagnostic.detail, /depth 64 reaches the bound of 64/);
    assert.equal(diagnostic.title, "Monomorphisation bound reached");
    assert.equal(result.stats.refusals, 1);
    assert.equal(result.stats.cacheHits, 0);

    // The bound is the pass's option: lowered, the chain is shorter and still reported.
    const shallow = monomorphise(program, { maxDepth: 3 });
    assert.deepEqual(
      shallow.functions.map((fn) => `${fn.depth}:${fn.name}`),
      ["2:grow$_l__l_int", "1:grow$_l_int", "0:grow$int"],
    );
    assert.equal(shallow.truncated, true);
    assert.deepEqual(shallow.diagnostics.map((d) => d.code), ["E4032"]);
    assert.match((shallow.diagnostics[0] as MonoDiagnostic).detail, /depth 3 reaches the bound of 3/);
  });

  await t.test("a recursive generic that repeats its type argument terminates in the cache", () => {
    // fn dup[T](x: T) -> T { dup[T](x) } — the same instantiation, so the cache answers it.
    const dup: MonoGenericFunction = {
      name: "dup",
      typeParams: [typeParam("T")],
      params: [monoParam("x", param("T"))],
      result: param("T"),
      body: callTerm("dup", [param("T")], [varTerm("x")], { start: 30, end: 40 }),
      span: ID_SPAN,
    };
    const result = monomorphise(
      monoProgram({
        functions: [dup],
        requests: [instantiationRequest("function", "dup", [INT])],
      }),
    );

    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["dup$int"],
    );
    assert.equal(result.stats.cacheHits, 1);
    assert.equal(result.truncated, false);
    assert.deepEqual(result.diagnostics, []);
    // The body calls its own copy, by mangled name, and keeps the type argument.
    assert.deepEqual(
      functionNamed(result, "dup$int").body,
      callTerm("dup$int", [INT], [varTerm("x")], { start: 30, end: 40 }),
    );
  });

  await t.test("the instance bound stops a run that makes too many copies", () => {
    const program = monoProgram({
      functions: [idFunction()],
      requests: [
        instantiationRequest("function", "id", [INT]),
        instantiationRequest("function", "id", [STRING]),
        instantiationRequest("function", "id", [BOOL]),
      ],
    });
    assert.equal(MONO_INSTANCE_BOUND, 4096);

    const result = monomorphise(program, { maxInstances: 2 });
    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["id$int", "id$string"],
    );
    assert.equal(result.truncated, true);
    assert.deepEqual(result.diagnostics.map((d) => d.code), ["E4032"]);
    assert.match((result.diagnostics[0] as MonoDiagnostic).detail, /bound of 2 copies is reached/);
    assert.equal(result.stats.refusals, 1);
  });

  await t.test("a call to another generic instantiates it at the next depth", () => {
    // fn twice[T](x: T) -> T { id[T](x) }
    const twice: MonoGenericFunction = {
      name: "twice",
      typeParams: [typeParam("T")],
      params: [monoParam("x", param("T"))],
      result: param("T"),
      body: callTerm("id", [param("T")], [varTerm("x")], { start: 30, end: 40 }),
      span: ID_SPAN,
    };
    const result = monomorphise(
      monoProgram({
        functions: [idFunction(), twice],
        requests: [instantiationRequest("function", "twice", [INT])],
      }),
    );

    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["id$int", "twice$int"],
    );
    assert.equal(functionNamed(result, "twice$int").depth, 0);
    assert.equal(functionNamed(result, "id$int").depth, 1);
    assert.deepEqual(
      functionNamed(result, "twice$int").body,
      callTerm("id$int", [INT], [varTerm("x")], { start: 30, end: 40 }),
    );
    assert.equal(renderTerm(functionNamed(result, "twice$int").body), "id$int[int](x)");
  });

  await t.test("a generic struct is instantiated once per type argument", () => {
    const box: MonoGenericStruct = {
      name: "Box",
      typeParams: [typeParam("T")],
      fields: [monoField("value", param("T"))],
      span: ID_SPAN,
    };
    // fn boxify[T](x: T) -> Box[T] { Box[T] { value: x } }
    const boxify: MonoGenericFunction = {
      name: "boxify",
      typeParams: [typeParam("T")],
      params: [monoParam("x", param("T"))],
      result: named("Box", [param("T")]),
      body: structNewTerm(
        "Box",
        [param("T")],
        [fieldValue("value", varTerm("x"))],
        { start: 60, end: 80 },
      ),
      span: ID_SPAN,
    };
    const result = monomorphise(
      monoProgram({
        structs: [box],
        functions: [boxify],
        requests: [instantiationRequest("function", "boxify", [INT], { start: 100, end: 106 })],
      }),
    );

    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["boxify$int"],
    );
    assert.deepEqual(
      result.structs.map((struct) => struct.name),
      ["Box$int"],
    );

    // Box[int] is asked for by the result type and again by the construction: one copy, one hit.
    const boxInt = structNamed(result, "Box$int");
    assert.deepEqual(boxInt.typeArgs, [INT]);
    assert.deepEqual(boxInt.fields, [monoField("value", INT)]);
    assert.equal(boxInt.depth, 1);
    assert.equal(result.stats.cacheHits, 1);
    assert.equal(result.truncated, false);

    // The construction names the copy and keeps its type argument.
    assert.deepEqual(
      functionNamed(result, "boxify$int").body,
      structNewTerm("Box$int", [INT], [fieldValue("value", varTerm("x"))], {
        start: 60,
        end: 80,
      }),
    );
    assert.equal(renderTerm(functionNamed(result, "boxify$int").body), "Box$int[int] { value: x }");
    assert.deepEqual(functionNamed(result, "boxify$int").result, named("Box", [INT]));

    // The struct is a root request too: a request of kind "struct" instantiates it directly.
    const root = monomorphise(
      monoProgram({
        structs: [box],
        requests: [instantiationRequest("struct", "Box", [STRING])],
      }),
    );
    assert.deepEqual(
      root.structs.map((struct) => struct.name),
      ["Box$string"],
    );
    assert.equal(structNamed(root, "Box$string").depth, 0);
  });

  await t.test("a struct field naming its own struct is deduped", () => {
    // struct List[T] { head: T, tail: List[T]? }
    const list: MonoGenericStruct = {
      name: "List",
      typeParams: [typeParam("T")],
      fields: [monoField("head", param("T")), monoField("tail", optionalOf(named("List", [param("T")])))],
      span: ID_SPAN,
    };
    const result = monomorphise(
      monoProgram({
        structs: [list],
        requests: [instantiationRequest("struct", "List", [INT])],
      }),
    );

    assert.deepEqual(
      result.structs.map((struct) => struct.name),
      ["List$int"],
    );
    assert.deepEqual(structNamed(result, "List$int").fields, [
      monoField("head", INT),
      monoField("tail", optionalOf(named("List", [INT]))),
    ]);
    // The field asks for List[int], which is the copy being built: one cache hit, no bound.
    assert.equal(result.stats.cacheHits, 1);
    assert.equal(result.truncated, false);
    assert.deepEqual(result.diagnostics, []);
  });

  await t.test("a missing impl is reported and no copy is made", () => {
    // fn show[T: Show](x: T) -> string { x }   with impl Show for int, and no impl for Point.
    const show: MonoGenericFunction = {
      name: "show",
      typeParams: [typeParam("T", "Show")],
      params: [monoParam("x", param("T"))],
      result: STRING,
      body: varTerm("x"),
      span: ID_SPAN,
    };
    const program = monoProgram({
      functions: [show],
      impls: [{ trait: "Show", type: "int" }],
      requests: [
        instantiationRequest("function", "show", [INT], { start: 70, end: 74 }),
        instantiationRequest("function", "show", [named("Point")], { start: 80, end: 86 }),
      ],
    });
    const result = monomorphise(program);

    // PASS-019: "missing trait impl". The copy for Point is not made.
    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["show$int"],
    );
    assert.deepEqual(result.diagnostics.map((d) => d.code), ["E4011"]);
    const diagnostic = result.diagnostics[0] as MonoDiagnostic;
    assert.equal(diagnostic.title, "Type argument does not satisfy bound");
    assert.match(diagnostic.detail, /`Point` has no impl of `Show`/);
    assert.match(diagnostic.detail, /parameter `T` of `show`/);
    assert.deepEqual(diagnostic.span, { start: 80, end: 86 });
    assert.equal(result.stats.refusals, 1);
    assert.equal(result.truncated, false);

    // A type with no single name can satisfy no bound either: `list[int]` is named `list`, and
    // the program has no impl of Show for list; a union has no name at all.
    const union = monomorphise(
      monoProgram({
        functions: [show],
        impls: [{ trait: "Show", type: "list" }],
        requests: [
          instantiationRequest("function", "show", [listOf(INT)]),
          instantiationRequest("function", "show", [unionOf([INT, STRING])]),
        ],
      }),
    );
    assert.deepEqual(
      union.functions.map((fn) => fn.name),
      ["show$_l_int"],
    );
    assert.deepEqual(union.diagnostics.map((d) => d.code), ["E4011"]);
    assert.match((union.diagnostics[0] as MonoDiagnostic).detail, /`int \| string` has no name an impl can be matched by/);
  });

  await t.test("a bound of several traits is checked trait by trait", () => {
    // GRAM-007: "Bounds are traits separated by +".
    const sort: MonoGenericFunction = {
      name: "sort",
      typeParams: [typeParam("T", "Eq + Ord")],
      params: [monoParam("xs", listOf(param("T")))],
      result: listOf(param("T")),
      body: varTerm("xs"),
      span: ID_SPAN,
    };
    const impls: readonly MonoImpl[] = [
      { trait: "Eq", type: "int" },
      { trait: "Ord", type: "int" },
      { trait: "Eq", type: "Point" },
    ];
    const result = monomorphise(
      monoProgram({
        functions: [sort],
        impls,
        requests: [
          instantiationRequest("function", "sort", [INT]),
          instantiationRequest("function", "sort", [named("Point")]),
        ],
      }),
    );

    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["sort$int"],
    );
    assert.deepEqual(result.diagnostics.map((d) => d.code), ["E4011"]);
    // Point has Eq and not Ord: the report names the trait that is missing.
    assert.match((result.diagnostics[0] as MonoDiagnostic).detail, /`Point` has no impl of `Ord`/);
  });

  await t.test("the wrong number of type arguments is reported", () => {
    // A request with two type arguments for a declaration that takes one.
    const request = monomorphise(
      monoProgram({
        functions: [idFunction()],
        requests: [
          instantiationRequest("function", "id", [INT, STRING], { start: 10, end: 20 }),
          instantiationRequest("function", "id", [STRING], { start: 30, end: 34 }),
        ],
      }),
    );
    assert.deepEqual(
      request.functions.map((fn) => fn.name),
      ["id$string"],
    );
    assert.deepEqual(request.diagnostics.map((d) => d.code), ["E4010"]);
    assert.equal(request.diagnostics[0]?.title, "Wrong number of type arguments");
    assert.match((request.diagnostics[0] as MonoDiagnostic).detail, /`id` takes 1 type argument, and the instantiation gives 2/);
    assert.deepEqual(request.diagnostics[0]?.span, { start: 10, end: 20 });

    // A type use with the wrong number of type arguments: a field of type Box[int, string].
    const box: MonoGenericStruct = {
      name: "Box",
      typeParams: [typeParam("T")],
      fields: [monoField("value", param("T"))],
      span: ID_SPAN,
    };
    const typeUse = monomorphise(
      monoProgram({
        structs: [box],
        functions: [
          {
            name: "bad",
            typeParams: [typeParam("T")],
            params: [monoParam("b", named("Box", [param("T"), param("T")]))],
            result: param("T"),
            body: varTerm("b"),
            span: ID_SPAN,
          },
        ],
        requests: [instantiationRequest("function", "bad", [INT])],
      }),
    );
    assert.deepEqual(typeUse.structs, []);
    assert.deepEqual(typeUse.diagnostics.map((d) => d.code), ["E4010"]);
    assert.match((typeUse.diagnostics[0] as MonoDiagnostic).detail, /`Box` takes 1 type argument, and the type use gives 2/);
  });

  await t.test("a call that gives type arguments to a non-generic name is reported", () => {
    // fn bad[T](x: T) -> T { print[int](x) } — print declares no type parameters.
    const bad: MonoGenericFunction = {
      name: "bad",
      typeParams: [typeParam("T")],
      params: [monoParam("x", param("T"))],
      result: param("T"),
      body: callTerm("print", [param("T")], [varTerm("x")], { start: 40, end: 48 }),
      span: ID_SPAN,
    };
    const result = monomorphise(
      monoProgram({
        functions: [bad],
        requests: [instantiationRequest("function", "bad", [INT])],
      }),
    );

    assert.deepEqual(
      result.functions.map((fn) => fn.name),
      ["bad$int"],
    );
    assert.deepEqual(result.diagnostics.map((d) => d.code), ["E4010"]);
    assert.match((result.diagnostics[0] as MonoDiagnostic).detail, /`print` declares no type parameters/);

    // A call with no type arguments to a name the pass does not know as a generic is left alone:
    // resolving it is name resolution's job, not this pass's.
    const plain: MonoGenericFunction = {
      name: "plain",
      typeParams: [typeParam("T")],
      params: [monoParam("x", param("T"))],
      result: param("T"),
      body: callTerm("print", [], [varTerm("x")], { start: 40, end: 48 }),
      span: ID_SPAN,
    };
    const plainResult = monomorphise(
      monoProgram({
        functions: [plain],
        requests: [instantiationRequest("function", "plain", [INT])],
      }),
    );
    assert.deepEqual(plainResult.diagnostics, []);
    assert.deepEqual(
      functionNamed(plainResult, "plain$int").body,
      callTerm("print", [], [varTerm("x")], { start: 40, end: 48 }),
    );
  });

  await t.test("an instantiation request for an undeclared generic is reported", () => {
    const result = monomorphise(
      monoProgram({
        functions: [idFunction()],
        requests: [
          instantiationRequest("function", "nope", [INT], { start: 10, end: 14 }),
          instantiationRequest("struct", "id", [INT], { start: 20, end: 24 }),
        ],
      }),
    );

    assert.deepEqual(result.functions, []);
    assert.deepEqual(result.structs, []);
    assert.deepEqual(result.diagnostics.map((d) => d.code), ["E3001", "E3001"]);
    assert.equal(result.diagnostics[0]?.title, "Unresolved name");
    assert.match((result.diagnostics[0] as MonoDiagnostic).detail, /No generic function named `nope` is declared/);
    assert.match((result.diagnostics[1] as MonoDiagnostic).detail, /No generic struct named `id` is declared/);
  });

  await t.test("the output does not depend on the order of the requests", () => {
    const grow: MonoGenericFunction = {
      name: "grow",
      typeParams: [typeParam("T")],
      params: [monoParam("x", param("T"))],
      result: param("T"),
      body: callTerm("grow", [listOf(param("T"))], [varTerm("x")], { start: 40, end: 60 }),
      span: ID_SPAN,
    };
    const box: MonoGenericStruct = {
      name: "Box",
      typeParams: [typeParam("T")],
      fields: [monoField("value", param("T"))],
      span: ID_SPAN,
    };
    const requests: readonly InstantiationRequest[] = [
      instantiationRequest("function", "id", [STRING], { start: 10, end: 14 }),
      instantiationRequest("function", "grow", [INT], { start: 20, end: 24 }),
      instantiationRequest("struct", "Box", [INT], { start: 30, end: 34 }),
    ];
    const forward = monomorphise(
      monoProgram({ functions: [idFunction(), grow], structs: [box], requests }),
    );
    const backward = monomorphise(
      monoProgram({
        functions: [idFunction(), grow],
        structs: [box],
        requests: [...requests].reverse(),
      }),
    );

    // Copies sorted by mangled name, diagnostics sorted by span, code and detail.
    assert.equal(renderMonoProgram(forward), renderMonoProgram(backward));
    assert.deepEqual(
      forward.functions.map((fn) => fn.name),
      backward.functions.map((fn) => fn.name),
    );
    assert.deepEqual(
      forward.diagnostics.map((d) => `${d.code}@${d.span.start}`),
      backward.diagnostics.map((d) => `${d.code}@${d.span.start}`),
    );
    // The copies are in ascending mangled-name order.
    const names = forward.functions.map((fn) => fn.name);
    assert.deepEqual(names, [...names].sort());
  });

  await t.test("the pass is pure: the program is unchanged and the result repeats", () => {
    const program = monoProgram({
      functions: [idFunction()],
      structs: [
        {
          name: "Box",
          typeParams: [typeParam("T")],
          fields: [monoField("value", param("T"))],
          span: ID_SPAN,
        },
      ],
      requests: [
        instantiationRequest("function", "id", [named("Box", [INT])], { start: 10, end: 14 }),
        instantiationRequest("function", "id", [STRING], { start: 20, end: 24 }),
      ],
    });
    const before = structuredClone(program);

    const first = monomorphise(program);
    const second = monomorphise(program);

    assert.deepEqual(program, before);
    assert.deepEqual(second, first);
    assert.deepEqual(
      first.functions.map((fn) => fn.name),
      ["id$Box_1_int", "id$string"],
    );
    assert.deepEqual(
      first.structs.map((struct) => struct.name),
      ["Box$int"],
    );
  });

  await t.test("substituteParams replaces a type parameter everywhere it appears", () => {
    const params = new Map<string, Type>([["T", INT]]);
    const at = (text: string): Type => parseTypeText(text, ["T"]);

    assert.deepEqual(substituteParams(param("T"), params), INT);
    assert.deepEqual(substituteParams(param("U"), params), param("U"));
    assert.deepEqual(substituteParams(at("list[T]"), params), listOf(INT));
    assert.deepEqual(substituteParams(at("T?"), params), optionalOf(INT));
    assert.deepEqual(substituteParams(at("Option[T]"), params), optionalOf(INT));
    assert.deepEqual(substituteParams(at("Box[T]"), params), named("Box", [INT]));
    assert.deepEqual(substituteParams(at("fn(T) -> T"), params), parseTypeText("fn(int) -> int"));
    assert.deepEqual(substituteParams(at("(T, string)"), params), parseTypeText("(int, string)"));
    assert.deepEqual(substituteParams(at("T | string"), params), parseTypeText("int | string"));
    // The result is normalized, so `list[int]` is the list node, not the named type.
    assert.deepEqual(substituteParams(at("map[string, list[T]]"), params), named("map", [STRING, listOf(INT)]));
    // A type with no parameter in it comes back normalized and unchanged.
    assert.deepEqual(substituteParams(at("list[int]"), params), listOf(INT));
  });
});

// ---- the fixtures -----------------------------------------------------------------------------

/** A type parameter as a fixture writes it: a name, or a name with a bound. */
interface RawTypeParam {
  readonly name: string;
  readonly bound?: string | null;
}

interface RawFunction {
  readonly name: string;
  readonly typeParams: readonly (string | RawTypeParam)[];
  readonly params: readonly { readonly name: string; readonly type: string }[];
  readonly result: string;
  readonly body: unknown;
}

interface RawStruct {
  readonly name: string;
  readonly typeParams: readonly (string | RawTypeParam)[];
  readonly fields: readonly { readonly name: string; readonly type: string }[];
}

interface RawRequest {
  readonly kind: "function" | "struct";
  readonly callee: string;
  readonly typeArgs: readonly string[];
  readonly span?: readonly [number, number];
}

interface RawExpect {
  readonly functions?: readonly string[] | number;
  readonly structs?: readonly string[] | number;
  readonly diagnostics?: readonly string[];
  readonly truncated?: boolean;
  readonly cacheHits?: number;
  readonly depths?: Readonly<Record<string, number>>;
  readonly refusals?: number;
}

interface RawFixture {
  readonly what?: string;
  readonly functions?: readonly RawFunction[];
  readonly structs?: readonly RawStruct[];
  readonly impls?: readonly MonoImpl[];
  readonly requests?: readonly RawRequest[];
  readonly expect?: RawExpect;
}

/** The span a fixture writes as `[start, end]`, or the zero span when it writes none. */
function spanOf(value: unknown): Span {
  if (Array.isArray(value) && value.length === 2) {
    return { start: value[0] as number, end: value[1] as number };
  }
  return ZERO_SPAN;
}

/** A type parameter of a fixture: `"T"`, or `{ "name": "T", "bound": "Show" }`. */
function typeParamOf(value: string | RawTypeParam) {
  return typeof value === "string" ? typeParam(value) : typeParam(value.name, value.bound ?? null);
}

/** A term of a fixture, read back into the pass's own term language. `inScope` names the type
 *  parameters of the declaration the term belongs to, so `list[T]` reads as a list of the
 *  parameter `T` and not as a list of a named type called `T`. */
function termOf(value: unknown, inScope: readonly string[]): MonoTerm {
  const term = value as { readonly kind?: string } & Record<string, unknown>;
  switch (term["kind"]) {
    case "var":
      return varTerm(term["name"] as string);
    case "lit":
      return litTerm(term["value"] as string, parseTypeText(term["type"] as string, inScope));
    case "let":
      return letTerm(
        term["name"] as string,
        parseTypeText(term["type"] as string, inScope),
        termOf(term["value"], inScope),
        termOf(term["body"], inScope),
      );
    case "call":
      return callTerm(
        term["callee"] as string,
        (term["typeArgs"] as readonly string[]).map((text) => parseTypeText(text, inScope)),
        (term["args"] as readonly unknown[]).map((arg) => termOf(arg, inScope)),
        spanOf(term["span"]),
      );
    case "structNew":
      return structNewTerm(
        term["name"] as string,
        (term["typeArgs"] as readonly string[]).map((text) => parseTypeText(text, inScope)),
        (term["fields"] as readonly { readonly name: string; readonly value: unknown }[]).map(
          (field) => fieldValue(field.name, termOf(field.value, inScope)),
        ),
        spanOf(term["span"]),
      );
    default:
      throw new Error(`unknown term kind ${String(term["kind"])}`);
  }
}

/** The `MonoProgram` a fixture describes. */
function programOf(fixture: RawFixture): MonoProgram {
  return monoProgram({
    functions: (fixture.functions ?? []).map((fn) => {
      const typeParams = fn.typeParams.map(typeParamOf);
      const inScope = typeParams.map((p) => p.name);
      return {
        name: fn.name,
        typeParams,
        params: fn.params.map((p) => monoParam(p.name, parseTypeText(p.type, inScope))),
        result: parseTypeText(fn.result, inScope),
        body: termOf(fn.body, inScope),
        span: ZERO_SPAN,
      };
    }),
    structs: (fixture.structs ?? []).map((struct) => {
      const typeParams = struct.typeParams.map(typeParamOf);
      const inScope = typeParams.map((p) => p.name);
      return {
        name: struct.name,
        typeParams,
        fields: struct.fields.map((f) => monoField(f.name, parseTypeText(f.type, inScope))),
        span: ZERO_SPAN,
      };
    }),
    impls: fixture.impls ?? [],
    requests: (fixture.requests ?? []).map((request) =>
      instantiationRequest(
        request.kind,
        request.callee,
        request.typeArgs.map((text) => parseTypeText(text)),
        spanOf(request.span),
      ),
    ),
  });
}

/** The names a fixture expects: the exact list, or `n` names when it gives a count. */
function expectedNames(expect: readonly string[] | number | undefined): readonly string[] | number {
  return expect ?? [];
}

test("monomorphise: the fixtures", async (t) => {
  const files = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort();

  await t.test("the directory holds exactly the fixtures this suite names", () => {
    assert.deepEqual(files, [
      "01-id-two-instantiations.json",
      "02-dedup-repeated.json",
      "03-recursive-generic-bound.json",
      "04-nested-call.json",
      "05-struct-box.json",
      "06-missing-impl.json",
      "07-wrong-arity.json",
      "08-recursive-struct-dedup.json",
      "09-non-generic-call.json",
      "10-two-type-arguments.json",
      "11-unknown-generic.json",
      "12-literal-and-let.json",
    ]);
  });

  await t.test("every fixture produces what its expect block says", () => {
    for (const file of files) {
      const fixture = JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as RawFixture;
      const result = monomorphise(programOf(fixture));
      const expect = fixture.expect ?? {};

      const functions = expectedNames(expect.functions);
      if (typeof functions === "number") {
        assert.equal(result.functions.length, functions, `${file}: function count`);
      } else {
        assert.deepEqual(
          result.functions.map((fn) => fn.name),
          [...functions],
          `${file}: functions`,
        );
      }
      const structs = expectedNames(expect.structs);
      if (typeof structs === "number") {
        assert.equal(result.structs.length, structs, `${file}: struct count`);
      } else {
        assert.deepEqual(
          result.structs.map((struct) => struct.name),
          [...structs],
          `${file}: structs`,
        );
      }
      assert.deepEqual(
        result.diagnostics.map((d) => d.code),
        [...(expect.diagnostics ?? [])],
        `${file}: diagnostics`,
      );
      assert.equal(result.truncated, expect.truncated ?? false, `${file}: truncated`);
      assert.equal(result.stats.cacheHits, expect.cacheHits ?? 0, `${file}: cache hits`);
      if (expect.refusals !== undefined) {
        assert.equal(result.stats.refusals, expect.refusals, `${file}: refusals`);
      }
      for (const [name, depth] of Object.entries(expect.depths ?? {})) {
        const copy =
          result.functions.find((fn) => fn.name === name) ??
          result.structs.find((struct) => struct.name === name);
        assert.ok(copy !== undefined, `${file}: no copy named ${name}`);
        assert.equal(copy.depth, depth, `${file}: depth of ${name}`);
      }
    }
  });

  await t.test("a literal's type is substituted with the declaration's type parameter", () => {
    const fixture = JSON.parse(
      readFileSync(join(FIXTURES, "12-literal-and-let.json"), "utf8"),
    ) as RawFixture;
    const result = monomorphise(programOf(fixture));
    assert.equal(renderTerm(functionNamed(result, "first$int").body), "let v: int? = none; x");
  });

  await t.test("the fixtures cover every term kind of the IR", () => {
    const kinds = new Set<string>();
    for (const file of files) {
      const fixture = JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as RawFixture;
      for (const fn of fixture.functions ?? []) {
        const inScope = fn.typeParams.map((p) => typeParamOf(p).name);
        walkTerm(termOf(fn.body, inScope), (term) => kinds.add(term.kind));
      }
    }
    assert.deepEqual([...kinds].sort(), [...MONO_TERM_KINDS].sort());
  });

  await t.test("the fixtures cover the checks of the pass", () => {
    // Every code the pass can report appears in at least one fixture's expect block.
    const reported = new Set<string>();
    for (const file of files) {
      const fixture = JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as RawFixture;
      for (const code of fixture.expect?.diagnostics ?? []) reported.add(code);
    }
    for (const code of MONO_DIAGNOSTIC_CODES) {
      assert.ok(reported.has(code), `no fixture reports ${code}`);
    }
  });
});

// ---- the diagnostic records -------------------------------------------------------------------

test("monomorphise: the diagnostic records", async (t) => {
  await t.test("E4011, E4010 and E3001 are the plan's records, reused from the tables that carry them", () => {
    assert.deepEqual(MONO_DIAGNOSTIC_RECORDS.E4011, TYPE_CHECK_RECORDS.E4011);
    assert.deepEqual(MONO_DIAGNOSTIC_RECORDS.E4010, TYPE_CHECK_RECORDS.E4010);
    assert.deepEqual(MONO_DIAGNOSTIC_RECORDS.E3001, NAME_RESOLUTION_RECORDS.E3001);
    assert.equal(MONO_DIAGNOSTIC_RECORDS.E4011.title, "Type argument does not satisfy bound");
    assert.equal(MONO_DIAGNOSTIC_RECORDS.E4010.title, "Wrong number of type arguments");
    assert.equal(MONO_DIAGNOSTIC_RECORDS.E3001.title, "Unresolved name");
  });

  await t.test("every record has the five fields, in the style guide's shape", () => {
    for (const code of MONO_DIAGNOSTIC_CODES) {
      const record = MONO_DIAGNOSTIC_RECORDS[code];
      assert.equal(record.code, code);
      assert.equal(record.severity, "error");
      assert.ok(record.title.length > 0 && record.title.length <= 60, `${code}: title length`);
      assert.equal(record.title.endsWith("."), false, `${code}: title ends with a period`);
      assert.ok(record.cause.endsWith("."), `${code}: cause ends with a period`);
      assert.ok(record.fix.endsWith("."), `${code}: fix ends with a period`);
      assert.ok(record.cause.length <= 160 && record.fix.length <= 160, `${code}: length`);
    }
  });

  await t.test("E4032 is this pass's own record for the bound the plan has no page for", () => {
    const record = MONO_DIAGNOSTIC_RECORDS.E4032;
    assert.equal(record.code, "E4032");
    assert.equal(record.severity, "error");
    assert.equal(record.title, "Monomorphisation bound reached");
    // The plan's nearest code, E4024, is a different failure (a type that contains itself by
    // value) and is reported by the type checker; the pass does not borrow it.
    assert.notEqual(record.title, TYPE_CHECK_RECORDS.E4024.title);
  });

  await t.test("a diagnostic carries its record, its span and its detail", () => {
    const span: Span = { start: 4, end: 9 };
    const diagnostic = monoDiagnostic("E4032", span, "`f$int` is not created: the bound of 1 copies is reached.");
    assert.equal(diagnostic.code, "E4032");
    assert.equal(diagnostic.severity, "error");
    assert.equal(diagnostic.title, MONO_DIAGNOSTIC_RECORDS.E4032.title);
    assert.equal(diagnostic.cause, MONO_DIAGNOSTIC_RECORDS.E4032.cause);
    assert.equal(diagnostic.fix, MONO_DIAGNOSTIC_RECORDS.E4032.fix);
    assert.deepEqual(diagnostic.span, span);
    assert.match(diagnostic.detail, /bound of 1 copies/);
  });

  await t.test("diagnostics sort by span, then code, then detail", () => {
    const list: readonly MonoDiagnostic[] = [
      monoDiagnostic("E4011", { start: 20, end: 30 }, "b"),
      monoDiagnostic("E4032", { start: 10, end: 20 }, "c"),
      monoDiagnostic("E4010", { start: 10, end: 20 }, "a"),
      monoDiagnostic("E4010", { start: 10, end: 20 }, "b"),
      monoDiagnostic("E4010", { start: 10, end: 15 }, "z"),
    ];
    const sorted = [...list].sort(compareMonoDiagnostics);
    assert.deepEqual(
      sorted.map((d) => `${d.code}@${d.span.start}-${d.span.end}:${d.detail}`),
      [
        "E4010@10-15:z",
        "E4010@10-20:a",
        "E4010@10-20:b",
        "E4032@10-20:c",
        "E4011@20-30:b",
      ],
    );
  });
});

// ---- the names ---------------------------------------------------------------------------------

test("monomorphise: the mangled names", async (t) => {
  await t.test("a copy is named after its declaration and its type arguments", () => {
    assert.equal(mangleName("id", [INT]), "id$int");
    assert.equal(mangleName("id", [STRING]), "id$string");
    assert.equal(mangleName("map", [STRING, INT]), "map$string$int");
    assert.equal(mangleName("Box", [INT]), "Box$int");
    assert.equal(mangleName("id", []), "id");
    assert.equal(mangleName("id", [listOf(INT)]), "id$_l_int");
    assert.equal(mangleName("id", [named("Pair", [INT, STRING])]), "id$Pair_2_int_string");
    assert.equal(mangleName("id", [optionalOf(INT)]), "id$_o_int");
  });

  await t.test("two different instantiations never share a name", () => {
    const types: readonly Type[] = [
      INT,
      STRING,
      BOOL,
      listOf(INT),
      optionalOf(INT),
      named("Point"),
      named("Pair", [INT, STRING]),
      named("Pair", [INT, STRING, BOOL]),
      named("Pair", [named("Pair", [INT, STRING])]),
      named("int_string"),
      named("int", []),
      named("Map.Entry", [INT]),
      named("Map_Entry", [INT]),
      parseTypeText("(int, string)"),
      parseTypeText("fn(int) -> bool"),
      parseTypeText("int | string"),
      parseTypeText("list[list[int]]"),
      parseTypeText("list[Pair[int, string]]"),
      parseTypeText("fn(int, string) -> list[int]"),
      parseTypeText("(int, (string, bool))"),
      param("T"),
      named("_l_int"),
      named("never"),
    ];
    const seen = new Map<string, Type>();
    for (const type of types) {
      const name = mangleName("f", [type]);
      const clash = seen.get(name);
      assert.equal(clash, undefined, `two types mangle to ${name}`);
      seen.set(name, type);
    }
    assert.equal(seen.size, types.length);
  });

  await t.test("the type text a fixture writes reads back and renders as it was written", () => {
    for (const text of [
      "int",
      "string",
      "list[int]",
      "Pair[int, string]",
      "T?",
      "fn(int) -> bool",
      "(int, string)",
      "map[string, list[int]]",
      "never",
      "int | string",
      "Map.Entry",
    ]) {
      assert.equal(renderType(parseTypeText(text)), text);
    }
    assert.throws(() => parseTypeText("list["), /expected a type/);
    assert.throws(() => parseTypeText("int int"), /unexpected `int` after a type/);
  });
});
