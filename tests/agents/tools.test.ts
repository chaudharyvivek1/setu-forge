/** WP-074 acceptance test — tool binding and JSON schema generation (`src/agents/tools.ts`).
 *
 * WP-074 asks for three things: a JSON Schema (draft 2020-12) generated from a Setu signature
 * plus a tool descriptor `{ name, description, parameters }`; a binding table mapping a tool
 * name to its schema and the Setu function it binds to; and a validator
 * `validateArguments(schema, value) -> { ok, errors }`, written in the compiler with no new
 * dependency.
 *
 * Sections:
 *   1. "agents: tool binding and schema generation" — the acceptance test itself: a schema is
 *      generated for a function with typed params, the descriptor carries name, description and
 *      parameters, the binding table maps the tool to the function, and the validator accepts a
 *      good argument object and rejects a bad one;
 *   2. the type mapping: every type of `src/types/types.ts` to its schema, including `T?`,
 *      `list[T]`, a tuple, a union, a struct and a unit-only enum;
 *   3. the parameters schema: `required` in parameter order, an optional parameter left out of
 *      it and nullable, `additionalProperties: false`, the dialect named in `$schema`;
 *   4. the descriptor and the declaration builder: the default description, a given one, the
 *      effects, a parameter with no annotation;
 *   5. the binding table: sorted names, `get`/`has`/`size`, the first row of a repeated tool,
 *      the unregistered list, the empty table;
 *   6. the validator: every keyword the module emits, the path of each failure, the order of
 *      the errors, a schema with no `type`, and a keyword the validator does not know;
 *   7. the fixtures: every `.setu` fixture under tests/fixtures/agents-tools parses clean, and
 *      the descriptors generated from it are the recorded golden JSON, byte for byte;
 *   8. determinism and purity: two runs give deep-equal output, the JSON is stable, a
 *      deep-frozen input is read without a throw and the validated value is not written to.
 *
 * The fixtures live in tests/fixtures/agents-tools/.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  EMPTY_SCHEMA_CONTEXT,
  JSON_SCHEMA_DIALECT,
  ToolBindingTable,
  bindTool,
  buildToolBindingTable,
  defaultDescription,
  parametersSchema,
  renderValidationReport,
  schemaContextFromAst,
  schemaForType,
  toolDeclaration,
  toolDeclarationFromFn,
  toolDeclarationsFromAst,
  toolDescriptor,
  toolParamFromAst,
  validateArguments,
  type EnumShape,
  type JsonSchema,
  type SchemaContext,
  type StructShape,
  type ToolDeclaration,
  type ToolParam,
} from "../../src/agents/tools.js";
import type { FnDecl, Param, SourceFile } from "../../src/frontend/ast.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { buildDeclEnv } from "../../src/typecheck/env.js";
import {
  BOOL,
  BYTES,
  FLOAT,
  INT,
  NEVER,
  STRING,
  UNIT,
  createVarSupply,
  fnOf,
  listOf,
  named,
  optionalOf,
  param as typeParam,
  tupleOf,
  unionOf,
  varOf,
} from "../../src/types/types.js";

/** The compiled test runs from dist/tests/agents, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "agents-tools");

// ---- helpers -----------------------------------------------------------------------------------

/** Lex, parse and lower one source text to its AST. Fails on any frontend diagnostic. */
function astOf(source: string): SourceFile {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics, [], "the source must lex clean");
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics, [], "the source must parse clean");
  const lowered = lower(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower clean");
  return lowered.ast;
}

/** One fixture's text. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The declarations and the binding table of one fixture source. */
function tableOf(name: string): { table: ToolBindingTable; ast: SourceFile } {
  const ast = astOf(fixture(name));
  const table = buildToolBindingTable(toolDeclarationsFromAst(ast), schemaContextFromAst(ast));
  return { table, ast };
}

/** One hand-built parameter. */
function tp(name: string, type: ToolParam["type"], optional = false): ToolParam {
  return { name, type, optional };
}

/** A schema context holding one struct. */
function contextWithStruct(name: string, fields: readonly { name: string; type: ToolParam["type"] }[]): SchemaContext {
  const shape: StructShape = {
    name,
    fields: fields.map((field) => ({ name: field.name, type: field.type as StructShape["fields"][number]["type"] })),
  };
  return { structs: new Map([[name, shape]]), enums: new Map<string, EnumShape>() };
}

/** Deep-freeze a JSON value, so that any write to it throws in strict mode. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

/** A declaration with the given tool name and one `suite: Text` parameter. */
function simpleDeclaration(tool: string, extra: Partial<ToolDeclaration> = {}): ToolDeclaration {
  return {
    tool,
    fn: extra.fn ?? tool,
    description: extra.description ?? defaultDescription(extra.fn ?? tool),
    params: extra.params ?? [tp("suite", STRING)],
    returnType: extra.returnType ?? STRING,
    effects: extra.effects ?? [],
  };
}

// ---- 1. the acceptance test ---------------------------------------------------------------------

test("agents: tool binding and schema generation", () => {
  const source = fixture("tools-module.setu");
  const ast = astOf(source);
  const context = schemaContextFromAst(ast);
  const table = buildToolBindingTable(toolDeclarationsFromAst(ast), context);

  // a schema is generated for a function with typed params
  const binding = table.get("run_tests");
  assert.ok(binding !== undefined, "the table binds run_tests");
  const parameters = binding.schema;
  assert.equal(parameters.$schema, JSON_SCHEMA_DIALECT);
  assert.equal(parameters.type, "object");
  assert.deepEqual(parameters.properties?.["suite"], { type: "string" });
  assert.deepEqual(parameters.properties?.["mode"], { type: "string", enum: ["Fast", "Full"] });
  assert.deepEqual(parameters.required, ["suite", "mode"]);
  assert.equal(parameters.additionalProperties, false);
  // a struct parameter is an object with properties, and an optional one is nullable
  const filter = parameters.properties?.["filter"];
  assert.equal(filter?.type?.[0], "object");
  assert.deepEqual(filter?.required, ["glob", "max_bytes"]);
  assert.deepEqual(filter?.properties?.["max_bytes"], { type: "integer" });

  // the descriptor is { name, description, parameters }
  const descriptor = binding.descriptor;
  assert.equal(descriptor.name, "run_tests");
  assert.equal(descriptor.description, "Calls the Setu function `run_tests`.");
  assert.deepEqual(descriptor.parameters, parameters);
  assert.ok(binding.schema === descriptor.parameters, "the schema is the descriptor's own object");

  // the table maps the tool name to the Setu function it binds to
  assert.equal(binding.fn, "run_tests");
  assert.equal(binding.returnType, "SuiteReport");
  assert.equal(binding.registered, true);
  assert.deepEqual(table.names(), [
    "read_file",
    "run_tests",
    "search_web",
    "summarise",
    "write_report",
  ]);

  // the validator accepts a good argument object
  const good = validateArguments(parameters, { suite: "unit", mode: "Fast" });
  assert.deepEqual(good, { ok: true, errors: [] });

  // ... and rejects a bad one
  const wrongType = validateArguments(parameters, { suite: 7, mode: "Fast" });
  assert.equal(wrongType.ok, false);
  assert.deepEqual(wrongType.errors, [
    {
      path: "$.suite",
      keyword: "type",
      message: "$.suite is a integer but the schema expects string.",
    },
  ]);

  const missing = validateArguments(parameters, { suite: "unit" });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.errors, [
    {
      path: "$.mode",
      keyword: "required",
      message: "The argument `mode` is missing from $.",
    },
  ]);

  const unknown = validateArguments(parameters, { suite: "unit", mode: "Fast", verbose: true });
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.errors, [
    {
      path: "$.verbose",
      keyword: "additionalProperties",
      message: "The argument `verbose` is not declared by the schema at $.",
    },
  ]);

  const badEnum = validateArguments(parameters, { suite: "unit", mode: "Slow" });
  assert.equal(badEnum.ok, false);
  assert.deepEqual(
    badEnum.errors.map((error) => [error.path, error.keyword]),
    [["$.mode", "enum"]],
  );

  // a bad value nested inside a struct parameter is reported at its own path
  const badStruct = validateArguments(parameters, {
    suite: "unit",
    mode: "Fast",
    filter: { glob: "*.ts", max_bytes: "many" },
  });
  assert.equal(badStruct.ok, false);
  assert.deepEqual(
    badStruct.errors.map((error) => [error.path, error.keyword]),
    [["$.filter.max_bytes", "type"]],
  );

  // and an argument object for a tool that takes no parameters at all
  const empty = validateArguments(parametersSchema([]), {});
  assert.deepEqual(empty, { ok: true, errors: [] });
});

// ---- 2. the type mapping -----------------------------------------------------------------------

test("agents: tool schema type mapping", () => {
  const cases: readonly [string, ToolParam["type"], JsonSchema][] = [
    ["int", INT, { type: "integer" }],
    ["float", FLOAT, { type: "number" }],
    ["string", STRING, { type: "string" }],
    ["bool", BOOL, { type: "boolean" }],
    ["bytes", BYTES, { type: "string", contentEncoding: "base64" }],
    ["unit", UNIT, { type: "null" }],
    ["list[int]", listOf(INT), { type: "array", items: { type: "integer" } }],
    ["string?", optionalOf(STRING), { type: ["string", "null"] }],
    ["list[int]?", optionalOf(listOf(INT)), { type: ["array", "null"], items: { type: "integer" } }],
    ["int | string", unionOf([INT, STRING]), { anyOf: [{ type: "integer" }, { type: "string" }] }],
    [
      "tuple",
      tupleOf([INT, STRING]),
      {
        type: "array",
        prefixItems: [{ type: "integer" }, { type: "string" }],
        minItems: 2,
        maxItems: 2,
      },
    ],
    ["no annotation", null, {}],
    ["type variable", varOf(0, "a"), {}],
  ];
  for (const [label, type, expected] of cases) {
    assert.deepEqual(schemaForType(type, EMPTY_SCHEMA_CONTEXT), expected, label);
  }

  // the named types the language spells for a primitive
  assert.deepEqual(schemaForType(named("Text")), { type: "string" });
  assert.deepEqual(schemaForType(named("Int")), { type: "integer" });
  assert.deepEqual(schemaForType(named("Float")), { type: "number" });
  assert.deepEqual(schemaForType(named("Bool")), { type: "boolean" });
  assert.deepEqual(schemaForType(named("Option", [INT])), { type: ["integer", "null"] });
  assert.deepEqual(schemaForType(named("list", [STRING])), {
    type: "array",
    items: { type: "string" },
  });

  // a name the context does not know accepts any value, and says so
  const unknown = schemaForType(named("Verdict"));
  assert.deepEqual(Object.keys(unknown), ["$comment"]);
  assert.match(unknown.$comment ?? "", /Verdict/);

  // the types with no JSON form carry a $comment and no type
  for (const type of [NEVER, fnOf([INT], STRING), typeParam("T")]) {
    const schema = schemaForType(type);
    assert.equal(schema.type, undefined);
    assert.match(schema.$comment ?? "", /\S/);
  }

  // a struct is an object; its optional field is required neither in `required` nor in `type`
  const point = contextWithStruct("Point", [
    { name: "x", type: INT },
    { name: "y", type: optionalOf(INT) },
  ]);
  assert.deepEqual(schemaForType(named("Point"), point), {
    type: "object",
    properties: { x: { type: "integer" }, y: { type: ["integer", "null"] } },
    required: ["x"],
    additionalProperties: false,
  });

  // a list of structs
  assert.deepEqual(schemaForType(listOf(named("Point")), point), {
    type: "array",
    items: {
      type: "object",
      properties: { x: { type: "integer" }, y: { type: ["integer", "null"] } },
      required: ["x"],
      additionalProperties: false,
    },
  });

  // a recursive struct is not expanded a second time
  const node = contextWithStruct("Node", [
    { name: "label", type: STRING },
    { name: "children", type: listOf(named("Node")) },
  ]);
  const recursive = schemaForType(named("Node"), node);
  assert.deepEqual(recursive.properties?.["children"], {
    type: "array",
    items: { type: "object", $comment: "recursive struct Node is not expanded a second time" },
  });

  // a unit-only enum is a string with the variant names; an enum with a payload has no form
  const enums: SchemaContext = {
    structs: new Map<string, StructShape>(),
    enums: new Map<string, EnumShape>([
      ["Mode", { name: "Mode", variants: ["Fast", "Full"], unitOnly: true }],
      ["Outcome", { name: "Outcome", variants: ["Passed", "Failed"], unitOnly: false }],
    ]),
  };
  assert.deepEqual(schemaForType(named("Mode"), enums), {
    type: "string",
    enum: ["Fast", "Full"],
  });
  assert.deepEqual(schemaForType(named("Outcome"), enums), {
    $comment: "enum Outcome has payload variants and no JSON form",
  });
});

// ---- 3. the parameters schema ------------------------------------------------------------------

test("agents: tool parameters schema", () => {
  const params: readonly ToolParam[] = [
    tp("suite", STRING),
    tp("lines", optionalOf(INT), true),
    tp("limit", INT),
  ];
  const schema = parametersSchema(params);
  assert.deepEqual(schema, {
    $schema: JSON_SCHEMA_DIALECT,
    type: "object",
    properties: {
      suite: { type: "string" },
      lines: { type: ["integer", "null"] },
      limit: { type: "integer" },
    },
    required: ["suite", "limit"],
    additionalProperties: false,
  });
  // the property order is the parameter order
  assert.deepEqual(Object.keys(schema.properties ?? {}), ["suite", "lines", "limit"]);

  // a parameter repeated in the signature is one property and one required name
  const repeated = parametersSchema([tp("suite", STRING), tp("suite", STRING)]);
  assert.deepEqual(Object.keys(repeated.properties ?? {}), ["suite"]);
  assert.deepEqual(repeated.required, ["suite"]);

  // no parameters: an empty object, and nothing required
  assert.deepEqual(parametersSchema([]), {
    $schema: JSON_SCHEMA_DIALECT,
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
  });

  // an untyped parameter is present, unconstrained and required
  const untyped = parametersSchema([tp("x", null)]);
  assert.deepEqual(untyped.properties?.["x"], {});
  assert.deepEqual(untyped.required, ["x"]);
});

// ---- 4. the descriptor and the declaration builder ---------------------------------------------

test("agents: tool descriptor and declaration", () => {
  const built = toolDeclaration({ tool: "run_tests", params: [tp("suite", STRING)], returnType: INT });
  assert.equal(built.fn, "run_tests", "the function defaults to the tool name");
  assert.equal(built.description, "Calls the Setu function `run_tests`.");
  assert.deepEqual(built.effects, []);

  const bound = toolDeclaration({
    tool: "read_file",
    fn: "readFile",
    description: "Reads one file from the workspace.",
    params: [tp("path", STRING)],
    returnType: STRING,
    effects: ["io"],
  });
  assert.equal(bound.fn, "readFile");
  assert.equal(bound.description, "Reads one file from the workspace.");
  assert.deepEqual(bound.effects, ["io"]);

  const descriptor = toolDescriptor(bound);
  assert.equal(descriptor.name, "read_file");
  assert.equal(descriptor.description, "Reads one file from the workspace.");
  assert.equal(descriptor.parameters.type, "object");
  assert.deepEqual(descriptor.parameters.required, ["path"]);

  // the description of a tool read from a `fn` declaration can be given by the caller
  const ast = astOf(fixture("tools-module.setu"));
  const env = buildDeclEnv(ast, createVarSupply());
  const fn = ast.items.find(
    (item): item is FnDecl => item.kind === "fnDecl" && item.name === "search_web",
  );
  assert.ok(fn !== undefined, "the fixture declares search_web");
  const described = toolDeclarationFromFn(fn, env, {
    tool: "search_web",
    description: "Searches the web for one query.",
  });
  assert.equal(described.description, "Searches the web for one query.");
  assert.deepEqual(
    described.params.map((one) => [one.name, one.optional]),
    [["query", false], ["limit", false]],
  );
  assert.equal(described.fn, "search_web");

  // a parameter with no type annotation is unconstrained
  const untyped: Param = { kind: "param", span: { start: 0, end: 1 }, name: "x", type: null };
  assert.deepEqual(toolParamFromAst(untyped, env), { name: "x", type: null, optional: false });
});

// ---- 5. the binding table ----------------------------------------------------------------------

test("agents: tool binding table", () => {
  const table = buildToolBindingTable([
    simpleDeclaration("run_tests"),
    simpleDeclaration("read_file", { fn: "readFile", returnType: named("Result", [STRING, STRING]) }),
  ]);
  assert.equal(table.size, 2);
  assert.deepEqual(table.names(), ["read_file", "run_tests"], "sorted by tool name");
  assert.equal(table.has("read_file"), true);
  assert.equal(table.has("write_report"), false);
  assert.equal(table.get("write_report"), undefined);

  const read = table.get("read_file");
  assert.ok(read !== undefined);
  assert.equal(read.fn, "readFile");
  assert.equal(read.returnType, "Result[string, string]");
  assert.equal(read.registered, true);
  assert.deepEqual(
    table.list().map((row) => row.tool),
    ["read_file", "run_tests"],
  );
  assert.deepEqual(
    table.descriptors().map((one) => one.name),
    ["read_file", "run_tests"],
  );
  assert.deepEqual(table.unregistered(), []);
  assert.deepEqual(table.duplicates(), []);

  // a tool bound twice keeps its first row, and the repeat is listed rather than hidden
  const repeated = buildToolBindingTable([
    simpleDeclaration("run_tests", { description: "The first one." }),
    simpleDeclaration("run_tests", { description: "The second one." }),
  ]);
  assert.equal(repeated.size, 1);
  assert.equal(repeated.get("run_tests")?.descriptor.description, "The first one.");
  assert.deepEqual(repeated.duplicates(), ["run_tests"]);

  // a tool name outside the registry is bound, and listed as unregistered
  const outside = buildToolBindingTable([simpleDeclaration("not_a_tool"), simpleDeclaration("run_tests")]);
  assert.equal(outside.size, 2);
  assert.deepEqual(outside.unregistered(), ["not_a_tool"]);
  assert.equal(outside.get("not_a_tool")?.registered, false);

  // an empty table binds nothing
  const empty = new ToolBindingTable([]);
  assert.equal(empty.size, 0);
  assert.deepEqual(empty.names(), []);
  assert.deepEqual(empty.list(), []);

  // bindTool is the one-row form of the same thing
  const row = bindTool(simpleDeclaration("run_tests"), EMPTY_SCHEMA_CONTEXT);
  assert.ok(row.schema === row.descriptor.parameters);
  assert.deepEqual(row.schema, parametersSchema([tp("suite", STRING)]));
});

// ---- 6. the validator ---------------------------------------------------------------------------

test("agents: tool argument validation", () => {
  const ok = (schema: JsonSchema, value: unknown): void => {
    assert.deepEqual(validateArguments(schema, value), { ok: true, errors: [] }, JSON.stringify(value));
  };
  const fails = (schema: JsonSchema, value: unknown, path: string, keyword: string): void => {
    const result = validateArguments(schema, value);
    assert.equal(result.ok, false, JSON.stringify(value));
    assert.deepEqual(
      result.errors.map((error) => [error.path, error.keyword]),
      [[path, keyword]],
      JSON.stringify(value),
    );
  };

  // type
  ok({ type: "integer" }, 3);
  fails({ type: "integer" }, 3.5, "$", "type");
  fails({ type: "integer" }, "3", "$", "type");
  ok({ type: "number" }, 3);
  ok({ type: "number" }, 3.5);
  fails({ type: "number" }, "3", "$", "type");
  ok({ type: "string" }, "x");
  fails({ type: "string" }, true, "$", "type");
  ok({ type: "boolean" }, false);
  fails({ type: "boolean" }, 0, "$", "type");
  ok({ type: "null" }, null);
  fails({ type: "null" }, 0, "$", "type");
  ok({ type: "object" }, { a: 1 });
  fails({ type: "object" }, [1], "$", "type");
  fails({ type: "object" }, null, "$", "type");
  ok({ type: "array" }, []);
  fails({ type: "array" }, {}, "$", "type");
  // a value that is not JSON at all satisfies no type
  fails({ type: "null" }, undefined, "$", "type");
  fails({ type: "object" }, undefined, "$", "type");
  fails({ type: "string" }, () => "x", "$", "type");
  // a list of types is a union of them
  ok({ type: ["string", "null"] }, null);
  ok({ type: ["string", "null"] }, "x");
  fails({ type: ["string", "null"] }, 1, "$", "type");
  ok({ type: ["integer", "null"] }, 2);
  // a schema with no type accepts anything
  ok({}, undefined);
  ok({}, { anything: [1, "two"] });
  // a keyword the validator does not know is ignored
  ok({ type: "string", pattern: "^a" } as JsonSchema, "zzz");

  // const and enum
  ok({ const: "Fast" }, "Fast");
  fails({ const: "Fast" }, "Full", "$", "const");
  ok({ enum: ["Fast", "Full"] }, "Full");
  fails({ enum: ["Fast", "Full"] }, "Slow", "$", "enum");
  fails({ enum: ["Fast"] }, null, "$", "enum");

  // anyOf
  ok({ anyOf: [{ type: "integer" }, { type: "string" }] }, "x");
  fails({ anyOf: [{ type: "integer" }, { type: "string" }] }, true, "$", "anyOf");

  // numbers
  ok({ type: "integer", minimum: 1, maximum: 3 }, 3);
  fails({ type: "integer", minimum: 1, maximum: 3 }, 0, "$", "minimum");
  fails({ type: "integer", minimum: 1, maximum: 3 }, 4, "$", "maximum");

  // strings, counted in code points
  ok({ type: "string", minLength: 2, maxLength: 2 }, "ab");
  ok({ type: "string", minLength: 2, maxLength: 2 }, "😀😀");
  fails({ type: "string", minLength: 2 }, "a", "$", "minLength");
  fails({ type: "string", maxLength: 2 }, "abc", "$", "maxLength");

  // arrays: items, prefixItems, length
  ok({ type: "array", items: { type: "integer" } }, [1, 2]);
  fails({ type: "array", items: { type: "integer" } }, [1, "two"], "$[1]", "type");
  fails({ type: "array", minItems: 1 }, [], "$", "minItems");
  fails({ type: "array", maxItems: 1 }, [1, 2], "$", "maxItems");
  ok(
    { type: "array", prefixItems: [{ type: "integer" }, { type: "string" }], minItems: 2, maxItems: 2 },
    [1, "x"],
  );
  fails(
    { type: "array", prefixItems: [{ type: "integer" }, { type: "string" }] },
    [1, 2],
    "$[1]",
    "type",
  );
  // prefixItems types the prefix, items types what follows it
  ok({ type: "array", prefixItems: [{ type: "integer" }], items: { type: "string" } }, [1, "a", "b"]);
  fails(
    { type: "array", prefixItems: [{ type: "integer" }], items: { type: "string" } },
    [1, "a", 3],
    "$[2]",
    "type",
  );

  // objects: required, properties, additionalProperties
  const object: JsonSchema = {
    type: "object",
    properties: { a: { type: "integer" }, b: { type: "string" } },
    required: ["a"],
    additionalProperties: false,
  };
  ok(object, { a: 1 });
  ok(object, { a: 1, b: "x" });
  fails(object, {}, "$.a", "required");
  fails(object, { a: "one" }, "$.a", "type");
  fails(object, { a: 1, c: 2 }, "$.c", "additionalProperties");
  // without additionalProperties: false an extra key is accepted
  ok({ type: "object", properties: { a: { type: "integer" } } }, { a: 1, c: 2 });
  // a property named in the schema is not reported as additional
  ok({ type: "object", properties: { a: {} }, additionalProperties: false }, { a: [1] });

  // every failure is reported, in a fixed order
  const many = validateArguments(object, { b: 2, c: 3 });
  assert.deepEqual(
    many.errors.map((error) => [error.path, error.keyword]),
    [
      ["$.a", "required"],
      ["$.b", "type"],
      ["$.c", "additionalProperties"],
    ],
  );

  // a deeply nested path
  const nested: JsonSchema = {
    type: "object",
    properties: {
      files: { type: "array", items: { type: "object", properties: { size: { type: "integer" } } } },
    },
  };
  fails(nested, { files: [{ size: 1 }, { size: "big" }] }, "$.files[1].size", "type");

  // every message is one line, ends in a period and carries no tab
  const report = validateArguments(nested, { files: [{ size: "big" }] });
  for (const error of report.errors) {
    assert.match(error.message, /\.$/);
    assert.equal(/\n|\t/.test(error.message), false);
  }

  // the rendered report: "ok" or one line per error
  assert.equal(renderValidationReport({ ok: true, errors: [] }), "ok");
  assert.equal(
    renderValidationReport(report),
    "$.files[0].size: $.files[0].size is a string but the schema expects integer.",
  );
});

// ---- 7. the fixtures ----------------------------------------------------------------------------

test("agents: tool schema fixtures", () => {
  const names = readdirSync(FIXTURES).sort();
  assert.deepEqual(names, [
    "expected-descriptors.json",
    "expected-recursive-descriptors.json",
    "recursive-agent.setu",
    "tools-module.setu",
  ]);

  // every fixture parses and lowers clean
  for (const name of names.filter((one) => one.endsWith(".setu"))) {
    astOf(fixture(name));
  }

  // the descriptors generated from each module are the recorded golden JSON
  const module = tableOf("tools-module.setu");
  assert.deepEqual(
    JSON.parse(fixture("expected-descriptors.json")) as unknown,
    module.table.descriptors() as unknown,
  );
  assert.equal(JSON.stringify(module.table.descriptors(), null, 2), fixture("expected-descriptors.json").trimEnd());

  // the tool names of the module, and the one that is not in the registry
  assert.deepEqual(module.table.names(), [
    "read_file",
    "run_tests",
    "search_web",
    "summarise",
    "write_report",
  ]);
  assert.deepEqual(module.table.unregistered(), ["summarise"]);

  // a `task` member of an agent is not a tool: only the `fn` members are read
  const agent = tableOf("recursive-agent.setu");
  assert.deepEqual(agent.table.names(), ["walk"]);
  assert.equal(agent.table.get("inspect"), undefined);
  assert.equal(agent.table.get("walk")?.returnType, "int");
  assert.deepEqual(
    JSON.parse(fixture("expected-recursive-descriptors.json")) as unknown,
    agent.table.descriptors() as unknown,
  );

  // the golden descriptors validate as their own schema: a good object passes, a bad one fails
  const runTests = module.table.get("run_tests");
  assert.ok(runTests !== undefined);
  assert.equal(
    validateArguments(runTests.schema, {
      suite: "unit",
      mode: "Full",
      filter: { glob: "*.ts", max_bytes: 1024 },
    }).ok,
    true,
  );
  assert.equal(validateArguments(runTests.schema, { suite: "unit", mode: "Full" }).ok, true);
  assert.equal(validateArguments(runTests.schema, { suite: "unit", mode: "Full" }).ok, true);
  assert.equal(
    validateArguments(runTests.schema, { suite: "unit", mode: "Full", filter: { glob: "*.ts" } }).ok,
    false,
    "a struct field that is not optional is required",
  );
});

// ---- 8. determinism and purity ------------------------------------------------------------------

test("agents: tool schema determinism and purity", () => {
  const source = fixture("tools-module.setu");
  const first = buildToolBindingTable(
    toolDeclarationsFromAst(astOf(source)),
    schemaContextFromAst(astOf(source)),
  );
  const second = buildToolBindingTable(
    toolDeclarationsFromAst(astOf(source)),
    schemaContextFromAst(astOf(source)),
  );
  assert.deepEqual(first.descriptors(), second.descriptors());
  assert.equal(JSON.stringify(first.descriptors()), JSON.stringify(second.descriptors()));

  // the schema context of the same source is the same twice
  const contextA = schemaContextFromAst(astOf(source));
  const contextB = schemaContextFromAst(astOf(source));
  assert.deepEqual([...contextA.structs.keys()], [...contextB.structs.keys()]);
  assert.deepEqual([...contextA.enums.keys()], [...contextB.enums.keys()]);

  // a deep-frozen declaration is read without a throw
  const frozen = deepFreeze(simpleDeclaration("run_tests", { effects: ["io"] }));
  const binding = bindTool(frozen, EMPTY_SCHEMA_CONTEXT);
  assert.equal(binding.tool, "run_tests");
  assert.equal(binding.schema.type, "object");
  assert.deepEqual(frozen.effects, ["io"], "the declaration is not written to");

  // the validated value is not written to
  const value = deepFreeze({ suite: "unit", mode: "Fast" });
  const before = JSON.stringify(value);
  const result = validateArguments(
    parametersSchema([tp("suite", STRING), tp("mode", STRING)]),
    value,
  );
  assert.deepEqual(result, { ok: true, errors: [] });
  assert.equal(JSON.stringify(value), before);

  // a validation result is the same twice
  const schema = parametersSchema([tp("suite", STRING)]);
  assert.deepEqual(validateArguments(schema, { suite: 1 }), validateArguments(schema, { suite: 1 }));
});
