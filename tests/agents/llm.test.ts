/** WP-077 acceptance test — LLM call lowering and schema validation (`src/agents/llm.ts`).
 *
 * WP-077 asks for an `llm[T](model, prompt, schema, budget)` call to lower to a small IR — a call
 * record `{ model, messages, responseSchema, budget }` — with validation of the model's reply
 * against the schema (`validateResponse(schema, value) -> { ok, errors[] }`), a retry policy for a
 * schema violation, and a deterministic render of the lowered call. The plan's page (LANG-120)
 * adds the rule the default policy encodes: "A reply that fails validation is repaired once with
 * the validation error, then returned as Err."
 *
 * Sections:
 *   1. "agents: LLM call lowering and schema validation" — the acceptance test itself: a call
 *      lowers to the record, a valid response passes, a response that violates the schema is
 *      reported with the path;
 *   2. lowering: the record's parts, the defaults, and every lowering error in its order;
 *   3. the schema check: the keyword subset, a typo, a bad `type`, a stray `required` name;
 *   4. response validation: types, `required`, a closed schema, `enum`, `items`, nested paths,
 *      and the error order;
 *   5. the retry policy: the LANG-120 default (one repair) and an override;
 *   6. the render: the golden text, determinism, key order, purity on a frozen spec;
 *   7. the fixture inventory: every `.json` fixture is read, and the golden render is the one the
 *      code produces.
 *
 * The fixtures live in tests/fixtures/agents-llm/.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_BUDGET,
  DEFAULT_RETRY_POLICY,
  SCHEMA_KEYWORDS,
  SUPPORTED_SCHEMA_TYPES,
  canonicalJson,
  checkSchema,
  describeValidationError,
  lowerLlmCall,
  renderLlmCall,
  renderValidationErrors,
  validateResponse,
  type JsonSchema,
  type LlmCallRecord,
  type LlmCallSpec,
} from "../../src/agents/llm.js";

/** The compiled test runs from dist/tests/agents, so the fixtures are three levels up, at the
 *  repository root. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "agents-llm");

// ---- helpers -----------------------------------------------------------------------------------

/** One fixture, parsed as JSON. */
function fixtureJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as T;
}

/** One fixture as text. */
function fixtureText(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The spec the fixtures describe: one `Plan` call. */
function planSpec(): LlmCallSpec {
  return fixtureJson<LlmCallSpec>("call-plan.json");
}

/** Lower `spec` and fail the test unless it lowers; returns the record. */
function lowered(spec: LlmCallSpec): LlmCallRecord {
  const result = lowerLlmCall(spec);
  assert.equal(result.ok, true, `the call must lower: ${JSON.stringify(result.errors)}`);
  assert.deepEqual(result.errors, [], "a lowered call reports no errors");
  assert.ok(result.record !== null, "a lowered call has a record");
  return result.record;
}

/** The paths of a validation result, in order. */
function pathsOf(errors: readonly { readonly path: string }[]): readonly string[] {
  return errors.map((e) => e.path);
}

/** Deep-freeze a value, so a function that mutates its input throws. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** A tiny schema used by the validation section. */
const POINT: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["x", "y"],
  properties: { x: { type: "integer" }, y: { type: "number" } },
};

// ---- 1. the acceptance test --------------------------------------------------------------------

test("agents: LLM call lowering and schema validation", () => {
  // 1. A call lowers to the record: model, messages, responseSchema, budget — plus the type name
  //    T, the record kind and the retry policy.
  const spec = planSpec();
  const result = lowerLlmCall(spec);
  assert.equal(result.ok, true, "the fixture call lowers");
  const record = result.record;
  assert.ok(record !== null, "a lowered call has a record");
  assert.equal(record.kind, "llm_call");
  assert.equal(record.model, "small", "the model id is carried through");
  assert.equal(record.typeName, "Plan", "the type name T is carried through");
  assert.deepEqual(
    record.messages,
    [
      { role: "system", content: "You extract a plan from the request." },
      { role: "user", content: "Ship WP-077: lower an LLM call and validate its reply." },
    ],
    "the system instruction, then the prompt as the user message",
  );
  assert.deepEqual(record.responseSchema, spec.schema, "the response schema is carried through");
  assert.deepEqual(
    record.budget,
    { tokens: 4000, calls: 2, seconds: DEFAULT_BUDGET.seconds },
    "a cap the call leaves out takes the default",
  );
  assert.deepEqual(record.retry, {
    on: "validation_error",
    maxRetries: 2,
    backoffMs: 500,
    repair: true,
  });

  // 2. A valid response passes validation.
  const okResponse: unknown = fixtureJson("response-ok.json");
  const ok = validateResponse(record.responseSchema, okResponse);
  assert.equal(ok.ok, true, "a reply that satisfies the schema passes");
  assert.deepEqual(ok.errors, [], "a passing reply reports nothing");

  // 3. A response that violates the schema is reported with the path.
  const badResponse: unknown = fixtureJson("response-invalid.json");
  const bad = validateResponse(record.responseSchema, badResponse);
  assert.equal(bad.ok, false, "a reply that violates the schema fails");
  assert.deepEqual(
    bad.errors.map(describeValidationError),
    [
      "$.steps[1].id: expected integer, found string",
      "$.steps[1].kind: must be one of \"read\", \"write\"",
      "$.title: expected string, found number",
      "$.extra: is not a field of the schema",
    ],
    "every violation, each with the path of the value that violates it",
  );
  assert.deepEqual(
    pathsOf(bad.errors),
    ["$.steps[1].id", "$.steps[1].kind", "$.title", "$.extra"],
    "the paths name the field and the array element",
  );
  assert.equal(renderValidationErrors(bad.errors).split("\n").length, 4, "one error per line");
});

// ---- 2. lowering -------------------------------------------------------------------------------

test("agents: llm lowering carries the call record and reports what does not lower", () => {
  const spec = planSpec();

  // The record is exactly the shape the work package names, plus the kind, the type name and the
  // retry policy.
  const record = lowered(spec);
  assert.deepEqual(
    Object.keys(record).sort(),
    ["budget", "kind", "messages", "model", "responseSchema", "retry", "typeName"],
    "the record holds the five named parts and no others",
  );
  assert.deepEqual(record.responseSchema, spec.schema);

  // A call with no system instruction has one user message; a call with no type name has null.
  const bare = lowered({ model: "small", prompt: "Say yes.", schema: { type: "string" } });
  assert.deepEqual(bare.messages, [{ role: "user", content: "Say yes." }]);
  assert.equal(bare.typeName, null);
  assert.deepEqual(bare.budget, DEFAULT_BUDGET, "a call with no budget takes the default caps");
  assert.deepEqual(bare.retry, DEFAULT_RETRY_POLICY, "a call with no retry takes the default");

  // An unknown model does not lower: the registry knows `small` only.
  const unknownModel = lowerLlmCall({ ...spec, model: "gpt-9" });
  assert.equal(unknownModel.ok, false);
  assert.equal(unknownModel.record, null);
  assert.deepEqual(unknownModel.errors, [
    { kind: "model", path: "$.model", message: "Model 'gpt-9' is not in the model registry (E9011)." },
  ]);

  // An empty prompt does not lower.
  const emptyPrompt = lowerLlmCall({ ...spec, prompt: "   " });
  assert.equal(emptyPrompt.ok, false);
  assert.deepEqual(emptyPrompt.errors, [
    { kind: "prompt", path: "$.prompt", message: "A call must have a non-empty prompt (LANG-120)." },
  ]);

  // A schema that is not the subset does not lower, and neither does an untyped root schema.
  const badSchema = lowerLlmCall({
    ...spec,
    schema: { type: "object", requird: ["title"] } as unknown as JsonSchema,
  });
  assert.equal(badSchema.ok, false);
  assert.deepEqual(badSchema.errors, [
    { kind: "schema", path: "$.requird", message: "is not a keyword of the schema subset" },
  ]);
  const untyped = lowerLlmCall({ ...spec, schema: { properties: {} } });
  assert.equal(untyped.ok, false);
  assert.deepEqual(untyped.errors, [
    {
      kind: "schema",
      path: "$.schema",
      message: "The response schema must declare a type at its root.",
    },
  ]);

  // A budget that sets one cap takes the other two from the defaults.
  const oneCap = lowered({ ...spec, budget: { tokens: 7 } });
  assert.deepEqual(oneCap.budget, {
    tokens: 7,
    calls: DEFAULT_BUDGET.calls,
    seconds: DEFAULT_BUDGET.seconds,
  });

  // A budget value that is not a positive integer, and a cap name outside the three LANG-117
  // names, are both reported, in the sorted order of the cap names.
  const badBudgetSpec = {
    ...spec,
    budget: { tokens: 0, calls: -1, seconds: 1.5, mem: 4 },
  } as unknown as LlmCallSpec;
  const badBudget = lowerLlmCall(badBudgetSpec);
  assert.equal(badBudget.ok, false);
  assert.deepEqual(badBudget.errors, [
    {
      kind: "budget",
      path: "$.budget.calls",
      message: "A budget value must be a positive integer constant (E9004).",
    },
    { kind: "budget", path: "$.budget.mem", message: "'mem' is not a budget cap (W1051)." },
    {
      kind: "budget",
      path: "$.budget.seconds",
      message: "A budget value must be a positive integer constant (E9004).",
    },
    {
      kind: "budget",
      path: "$.budget.tokens",
      message: "A budget value must be a positive integer constant (E9004).",
    },
  ]);

  // A retry policy with a negative backoff and a non-integer cap does not lower.
  const badRetry = lowerLlmCall({
    ...spec,
    retry: { on: "validation_error", maxRetries: -1, backoffMs: 2.5, repair: true },
  });
  assert.equal(badRetry.ok, false);
  assert.deepEqual(
    badRetry.errors.map((e) => e.path),
    ["$.retry.maxRetries", "$.retry.backoffMs"],
  );

  // Every reason comes back in one pass, in the fixed order: model, prompt, schema, budget, retry.
  const everythingWrong = lowerLlmCall({
    model: "",
    prompt: "",
    schema: { type: "nope" },
    budget: { tokens: 0 },
    retry: { on: "other", maxRetries: 1, backoffMs: 0, repair: true },
  } as unknown as LlmCallSpec);
  assert.equal(everythingWrong.ok, false);
  assert.equal(everythingWrong.record, null);
  assert.deepEqual(
    everythingWrong.errors.map((e) => e.kind),
    ["model", "prompt", "schema", "budget", "retry"],
    "one pass reports every part, in a fixed order",
  );

  // Lowering is pure: a frozen spec lowers without a throw, and the record shares the spec's
  // schema rather than a copy the caller cannot see.
  const frozen = deepFreeze(planSpec());
  const frozenRecord = lowered(frozen);
  assert.deepEqual(frozenRecord.responseSchema, frozen.schema);
  assert.deepEqual(planSpec(), JSON.parse(fixtureText("call-plan.json")), "the spec is unchanged");
});

// ---- 3. the schema check -----------------------------------------------------------------------

test("agents: the schema check accepts the subset and reports what is outside it", () => {
  assert.deepEqual(checkSchema(planSpec().schema), [], "the fixture schema is in the subset");
  assert.deepEqual(
    checkSchema({ type: "object", properties: { a: { type: "string" } }, description: "x" }),
    [],
    "every keyword of the subset is accepted",
  );
  assert.deepEqual(SUPPORTED_SCHEMA_TYPES.slice(0, 3), ["object", "array", "string"]);
  assert.ok(SCHEMA_KEYWORDS.includes("additionalProperties"), "a closed schema is a keyword");

  // Not a schema at all.
  assert.deepEqual(checkSchema(42), [{ path: "$", message: "is not a schema object (found number)" }]);

  // An unknown type.
  assert.deepEqual(checkSchema({ type: "int" }), [
    {
      path: "$.type",
      message: "must be one of object, array, string, number, integer, boolean, null",
    },
  ]);

  // `required` naming a field that `properties` does not declare is a typo, not a requirement.
  assert.deepEqual(checkSchema({ type: "object", properties: { a: {} }, required: ["b"] }), [
    {
      path: "$.required",
      message: "names 'b', which properties does not declare",
    },
  ]);

  // A nested property, an items schema and an enum are each checked at their own path.
  const nested = checkSchema({
    type: "object",
    properties: { list: { type: "array", items: { type: "strng" } } },
    enum: [],
  });
  assert.deepEqual(nested, [
    { path: "$.properties.list.items.type", message: "must be one of object, array, string, number, integer, boolean, null" },
    { path: "$.enum", message: "must be a non-empty list of values" },
  ]);

  // A non-boolean additionalProperties and an enum holding an object.
  assert.deepEqual(
    checkSchema({ type: "object", additionalProperties: "yes", enum: [{ a: 1 }] }),
    [
      { path: "$.enum", message: "must hold JSON primitives only" },
      { path: "$.additionalProperties", message: "must be true or false (found string)" },
    ],
  );

  // A list of schemas is checked in code-point order, so the report is the same on every run.
  const many = checkSchema({
    type: "object",
    properties: { b: { type: "x" }, a: { type: "y" }, c: { type: "z" } },
  });
  assert.deepEqual(
    pathsOf(many),
    ["$.properties.a.type", "$.properties.b.type", "$.properties.c.type"],
    "properties are checked in sorted order",
  );
});

// ---- 4. response validation --------------------------------------------------------------------

test("agents: validateResponse checks the JSON types and reports the path", () => {
  // Every type of the subset.
  assert.equal(validateResponse({ type: "string" }, "s").ok, true);
  assert.equal(validateResponse({ type: "number" }, 1.5).ok, true);
  assert.equal(validateResponse({ type: "integer" }, 3).ok, true);
  assert.equal(validateResponse({ type: "boolean" }, false).ok, true);
  assert.equal(validateResponse({ type: "null" }, null).ok, true);
  assert.equal(validateResponse({ type: "array" }, []).ok, true);
  assert.equal(validateResponse({ type: "object" }, {}).ok, true);

  // A mismatch is reported once, at the value's path, and nothing below it is read.
  assert.deepEqual(validateResponse({ type: "integer" }, 3.5).errors, [
    { path: "$", message: "expected integer, found number" },
  ]);
  assert.deepEqual(validateResponse({ type: "object" }, []).errors, [
    { path: "$", message: "expected object, found array" },
  ]);
  assert.deepEqual(validateResponse({ type: "string" }, null).errors, [
    { path: "$", message: "expected string, found null" },
  ]);
  assert.deepEqual(validateResponse({ type: "string" }, undefined).errors, [
    { path: "$", message: "expected string, found nothing" },
  ]);
  assert.deepEqual(validateResponse({ type: "number" }, Number.NaN).errors, [
    { path: "$", message: "expected number, found non-finite number" },
  ]);
  // A schema with no type accepts any value.
  assert.equal(validateResponse({}, { anything: [1, 2] }).ok, true);

  // `required` names what is missing, at the field's own path.
  assert.deepEqual(validateResponse(POINT, { x: 1 }).errors, [
    { path: "$.y", message: "is required but missing" },
  ]);

  // A closed schema reports a name it does not declare; an open one does not.
  assert.deepEqual(validateResponse(POINT, { x: 1, y: 2, z: 3 }).errors, [
    { path: "$.z", message: "is not a field of the schema" },
  ]);
  const open: JsonSchema = { type: "object", properties: { x: { type: "integer" } } };
  assert.equal(validateResponse(open, { x: 1, z: 3 }).ok, true);

  // `enum` reports the values it allows.
  assert.deepEqual(validateResponse({ type: "string", enum: ["a", "b"] }, "c").errors, [
    { path: "$", message: 'must be one of "a", "b"' },
  ]);
  assert.equal(validateResponse({ type: "string", enum: ["a", "b"] }, "b").ok, true);
  assert.equal(validateResponse({ enum: [1, 2, null] }, null).ok, true);

  // `items` validates each element at its index.
  assert.deepEqual(validateResponse({ type: "array", items: { type: "integer" } }, [1, "two", 3]).errors, [
    { path: "$[1]", message: "expected integer, found string" },
  ]);

  // Nested paths: a field of an array element, and a field of a nested object.
  const nested: JsonSchema = {
    type: "object",
    properties: {
      rows: {
        type: "array",
        items: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "integer" } },
        },
      },
    },
  };
  assert.deepEqual(validateResponse(nested, { rows: [{ id: 1 }, {}] }).errors, [
    { path: "$.rows[1].id", message: "is required but missing" },
  ]);

  // The error order for an object: missing required names, then declared properties, then names
  // outside a closed schema — each group in code-point order.
  const ordered = validateResponse(POINT, { b: "x", a: "y" });
  assert.deepEqual(pathsOf(ordered.errors), ["$.x", "$.y", "$.a", "$.b"]);
  assert.equal(ordered.ok, false);
  assert.equal(ordered.errors.length, 4);

  // Two runs on the same input give the same list, and a frozen value validates without a throw.
  const value = deepFreeze({ b: "x", a: "y" });
  assert.deepEqual(validateResponse(POINT, value), validateResponse(POINT, value));
});

// ---- 5. the retry policy -----------------------------------------------------------------------

test("agents: the retry policy retries a schema violation and defaults to one repair", () => {
  // LANG-120: "A reply that fails validation is repaired once with the validation error, then
  // returned as Err."
  assert.deepEqual(DEFAULT_RETRY_POLICY, {
    on: "validation_error",
    maxRetries: 1,
    backoffMs: 0,
    repair: true,
  });

  // A call may carry its own policy, field by field.
  const spec = planSpec();
  const record = lowered(spec);
  assert.deepEqual(record.retry, { on: "validation_error", maxRetries: 2, backoffMs: 500, repair: true });

  // A retry that does not repair sends the same prompt again: `repair: false` is recorded, not lost.
  const noRepair = lowered({
    ...spec,
    retry: { on: "validation_error", maxRetries: 3, backoffMs: 2000, repair: false },
  });
  assert.deepEqual(noRepair.retry, { on: "validation_error", maxRetries: 3, backoffMs: 2000, repair: false });

  // A policy that triggers on something other than a validation error is not a policy this
  // lowering can express (LANG-121 names ValidationError).
  const otherTrigger = lowerLlmCall({
    ...spec,
    retry: { on: "timeout", maxRetries: 1, backoffMs: 0, repair: true },
  } as unknown as LlmCallSpec);
  assert.equal(otherTrigger.ok, false);
  assert.deepEqual(otherTrigger.errors, [
    {
      kind: "retry",
      path: "$.retry.on",
      message: "A call's retry policy triggers on validation_error only (LANG-121).",
    },
  ]);

  // The repair text is the validation error, one line per violation.
  const bad = validateResponse(record.responseSchema, fixtureJson("response-invalid.json"));
  assert.equal(
    renderValidationErrors(bad.errors),
    [
      '$.steps[1].id: expected integer, found string',
      '$.steps[1].kind: must be one of "read", "write"',
      "$.title: expected string, found number",
      "$.extra: is not a field of the schema",
    ].join("\n"),
  );
  assert.equal(renderValidationErrors([]), "", "no errors, no repair text");
});

// ---- 6. the render -----------------------------------------------------------------------------

test("agents: renderLlmCall renders the lowered call deterministically", () => {
  const record = lowered(planSpec());

  // The golden render: the text in the fixture is the text the code produces.
  assert.equal(renderLlmCall(record), fixtureText("call-plan.rendered.txt").replace(/\n$/, ""));

  // The same record renders the same text on every run.
  assert.equal(renderLlmCall(record), renderLlmCall(lowered(planSpec())));

  // The schema's keys are written in code-point order, so a schema built with its keys in another
  // order renders the same.
  const reordered = lowered({
    model: "small",
    prompt: "Ship WP-077: lower an LLM call and validate its reply.",
    system: "You extract a plan from the request.",
    typeName: "Plan",
    schema: {
      properties: {
        owner: { type: "string" },
        steps: {
          items: {
            properties: { kind: { enum: ["read", "write"], type: "string" }, id: { type: "integer" } },
            required: ["id", "kind"],
            type: "object",
          },
          type: "array",
        },
        title: { type: "string" },
      },
      required: ["title", "steps"],
      additionalProperties: false,
      type: "object",
    },
    budget: { calls: 2, tokens: 4000 },
    retry: { repair: true, backoffMs: 500, maxRetries: 2, on: "validation_error" },
  });
  assert.equal(renderLlmCall(reordered), renderLlmCall(record), "key order does not change the render");

  // A call with no type name and no system message renders the short header and one message.
  const bare = lowered({ model: "small", prompt: "Say yes.", schema: { type: "string" } });
  assert.equal(
    renderLlmCall(bare),
    [
      "llm_call small",
      '  message user "Say yes."',
      '  responseSchema {"type":"string"}',
      "  budget tokens=20000 calls=40 seconds=120",
      "  retry on=validation_error maxRetries=1 backoffMs=0 repair=true",
    ].join("\n"),
  );

  // A message with a newline in it stays one line, quoted.
  const quoted = lowered({ model: "small", prompt: "line one\nline two", schema: { type: "string" } });
  assert.equal(quoted.messages[0]?.content, "line one\nline two");
  assert.equal(renderLlmCall(quoted).split("\n").length, 5, "the newline does not split the render");

  // canonicalJson sorts keys and leaves no spaces.
  assert.equal(canonicalJson({ b: 1, a: [2, { d: null, c: true }] }), '{"a":[2,{"c":true,"d":null}],"b":1}');
  assert.equal(canonicalJson(null), "null");

  // Rendering does not mutate the record.
  const frozen = deepFreeze(lowered(planSpec()));
  assert.equal(renderLlmCall(frozen), renderLlmCall(record));
});

// ---- 7. the fixture inventory ------------------------------------------------------------------

test("agents: every agents-llm fixture is used, and the golden render matches the code", () => {
  const names = readdirSync(FIXTURES).sort();
  assert.deepEqual(names, [
    "call-plan.json",
    "call-plan.rendered.txt",
    "response-invalid.json",
    "response-ok.json",
  ]);
  for (const name of names) {
    assert.ok(readFileSync(join(FIXTURES, name), "utf8").length > 0, `${name} is not empty`);
  }

  // The golden render is the render of the lowered fixture call, and it is the whole file (a
  // trailing newline aside), so a stale golden fails here.
  const record = lowered(planSpec());
  assert.equal(renderLlmCall(record), fixtureText("call-plan.rendered.txt").replace(/\n$/, ""));

  // The golden's schema line is the canonical JSON of the fixture schema.
  const schemaLine = fixtureText("call-plan.rendered.txt")
    .split("\n")
    .find((line) => line.trimStart().startsWith("responseSchema "));
  assert.ok(schemaLine !== undefined, "the golden has a responseSchema line");
  assert.equal(schemaLine, `  responseSchema ${canonicalJson(planSpec().schema)}`);
});
