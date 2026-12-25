/** Setu compiler — LLM call lowering and response-schema validation (WP-077).
 *
 * The plan's construct is `llm[T](model: "small", prompt: p)` (LANG-120, "Schema-typed model
 * calls"): it calls a model, validates the reply against `T`, and only then binds the value. The
 * page's rules are the contract this module implements:
 *
 *   - "Lowered to a runtime call with a JSON schema generated from T." — so a lowered call is a
 *     plain record: the model id, the messages to send, the JSON schema the reply must satisfy,
 *     the budget caps and the retry policy. Nothing in the record is a live object, an AST node or
 *     a closure: it is data a runtime adapter can serialise.
 *   - "A reply that fails validation is repaired once with the validation error, then returned as
 *     Err." — that is the default retry policy below (`DEFAULT_RETRY_POLICY`: one retry, backoff
 *     zero, the validation error fed back to the model). LANG-121 ("Retry and repair policy")
 *     spells the explicit wrapper as `retry(max: 3, backoff: 2s, on: ValidationError)`, so a call
 *     may carry its own policy instead.
 *
 * What this module does NOT do (gaps, stated rather than papered over)
 *   - There is no AST node for an LLM call. `src/frontend/ast.ts` has no `llmCall` declaration and
 *     the grammar (GRAM-009) has no production for `llm[T](...)`, so this lowering takes a call
 *     *spec* (`LlmCallSpec`) built by hand or by a later frontend pass, not an AST node. The
 *     acceptance test therefore drives the lowering with a spec read from a JSON fixture.
 *   - No schema is generated from `T`. "A JSON schema generated from T" needs the type checker's
 *     resolved type of `T`; this package validates and lowers a schema it is handed
 *     (`LlmCallSpec.schema`). A `type -> JSON schema` generator is not in this package's files.
 *   - No SIR instruction is emitted. The `llm_call` opcode and its signature
 *     (`llm_call %0 = llm[T](prompt: %p, budget: %b)`, IR-080) already exist in `src/sir/`; wiring
 *     this record to a HIR/SIR builder needs the HIR lowering for expressions, which this package
 *     does not own.
 *   - WP-074's `src/agents/tools.ts` (`validateArguments`) and WP-075's `src/agents/prompt.ts` are
 *     not in this tree at commit 2b75d62, so there is nothing to reuse: `validateResponse` here is
 *     a self-contained validator over the JSON-schema subset below. When `tools.ts` lands with a
 *     validator of the same shape, this one can delegate to it.
 *
 * The schema subset
 *   A schema is a plain JSON object over the keywords `type`, `properties`, `required`, `items`,
 *   `enum`, `additionalProperties` and `description` — enough for the schema a reply to `llm[T]` is
 *   checked against, and no more. A keyword outside that set, an unknown `type`, a non-boolean
 *   `additionalProperties`, an empty `enum` or a `required` name that `properties` does not declare
 *   is a schema problem (`checkSchema`), reported with a path. An untyped schema accepts any value,
 *   so the root schema of a call is required to declare a `type`: a call whose reply schema is
 *   `{}` would validate nothing.
 *
 * Paths and error wording
 *   Every error carries a path in the JSONPath style the rest of the compiler uses for structured
 *   problems: `$` for the root, `$.name` for a field, `$.items[2].id` for a field of an array
 *   element. `validateResponse` returns `{ ok, errors }`; `errors` is `[]` exactly when `ok` is
 *   true. Errors are emitted in a fixed order — for an object: missing `required` names (sorted),
 *   then declared properties (sorted), then names outside a closed schema (sorted) — so the same
 *   schema and value give the same list, byte for byte, on every run.
 *
 * Purity and determinism
 *   Every exported function is pure: it reads its arguments, writes neither, and holds no state
 *   between calls. `renderLlmCall` writes the schema with object keys in code-point order, so two
 *   equal records render to the same text whatever order their keys were inserted in.
 *
 * Plan: LANG-120 (schema-typed model calls), LANG-121 (retry and repair policy), LANG-117 (budget
 * guards), IR-080 (SIR `llm_call`), E9004, E9011, WP-077.
 */

import { BUDGET_FIELDS, isRegisteredModel } from "./registry.js";

// ---- the JSON schema subset --------------------------------------------------------------------

/** The `type` keyword values the subset understands. */
export type JsonSchemaType =
  | "object"
  | "array"
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "null";

/** Every `type` value, in the order error messages list them. */
export const SUPPORTED_SCHEMA_TYPES: readonly JsonSchemaType[] = Object.freeze([
  "object",
  "array",
  "string",
  "number",
  "integer",
  "boolean",
  "null",
]);

const SUPPORTED_TYPE_SET: ReadonlySet<string> = new Set<string>(SUPPORTED_SCHEMA_TYPES);

/** The keywords a schema may use. Any other key is a schema problem, so a typo (`requird`) is
 *  caught when the call is lowered instead of silently accepting every reply. */
export const SCHEMA_KEYWORDS: readonly string[] = Object.freeze([
  "type",
  "properties",
  "required",
  "items",
  "enum",
  "additionalProperties",
  "description",
]);

const SCHEMA_KEYWORD_SET: ReadonlySet<string> = new Set<string>(SCHEMA_KEYWORDS);

/** The values an `enum` keyword may hold: JSON primitives. */
export type JsonPrimitive = string | number | boolean | null;

/** One schema of the subset. Every keyword is optional; a schema with no `type` accepts any
 *  value (see the module comment: the root schema of a call must still declare one). */
export interface JsonSchema {
  readonly type?: JsonSchemaType;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly items?: JsonSchema;
  readonly enum?: readonly JsonPrimitive[];
  readonly additionalProperties?: boolean;
  readonly description?: string;
}

// ---- errors ------------------------------------------------------------------------------------

/** One problem with a value or with a schema: where it is, and what is wrong. `path` is `$` for
 *  the whole value, `$.name` for a field, `$.items[2].id` for a field of an array element. */
export interface LlmValidationError {
  readonly path: string;
  readonly message: string;
}

/** The result of validating a model reply against its schema. `errors` is `[]` exactly when `ok`
 *  is true. */
export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly LlmValidationError[];
}

/** Why a call could not be lowered. `model`, `prompt`, `schema`, `budget` and `retry` are the
 *  five parts of a call spec, checked in that order. */
export type LlmLoweringErrorKind = "model" | "prompt" | "schema" | "budget" | "retry";

/** One reason a call spec does not lower. */
export interface LlmLoweringError {
  readonly kind: LlmLoweringErrorKind;
  readonly path: string;
  readonly message: string;
}

// ---- the lowered record ------------------------------------------------------------------------

/** The budget caps a lowered call carries: the three LANG-117 names, each a positive integer. */
export interface LlmBudgetCaps {
  readonly tokens: number;
  readonly calls: number;
  readonly seconds: number;
}

/** The budget a call may pass; a cap left out takes its default from `DEFAULT_BUDGET`. */
export interface LlmBudgetInput {
  readonly tokens?: number;
  readonly calls?: number;
  readonly seconds?: number;
}

/** The caps LANG-117 spells, used when a call passes no budget of its own:
 *  `{ tokens: 20_000, calls: 40, seconds: 120 }`. */
export const DEFAULT_BUDGET: LlmBudgetCaps = Object.freeze({
  tokens: 20_000,
  calls: 40,
  seconds: 120,
});

/** The retry policy of a lowered call. LANG-121 names the trigger `ValidationError`; the record
 *  writes it `validation_error`. `maxRetries` counts the attempts after the first one, so
 *  `maxRetries: 1` is LANG-120's "repaired once". `repair` says whether the validation error is
 *  sent back to the model with the retry. */
export interface LlmRetryPolicy {
  readonly on: "validation_error";
  readonly maxRetries: number;
  readonly backoffMs: number;
  readonly repair: boolean;
}

/** The policy LANG-120 states: "A reply that fails validation is repaired once with the validation
 *  error, then returned as Err." */
export const DEFAULT_RETRY_POLICY: LlmRetryPolicy = Object.freeze({
  on: "validation_error",
  maxRetries: 1,
  backoffMs: 0,
  repair: true,
});

/** One message of a lowered call. */
export interface LlmMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

/** What a caller hands the lowering: the four parts of `llm[T](model: ..., prompt: ...)` plus the
 *  optional system instruction, the type name `T` and a retry policy of its own. */
export interface LlmCallSpec {
  readonly model: string;
  readonly prompt: string;
  readonly schema: JsonSchema;
  readonly budget?: LlmBudgetInput;
  readonly system?: string;
  readonly typeName?: string;
  readonly retry?: LlmRetryPolicy;
}

/** The lowered call: `{ model, messages, responseSchema, budget }` plus the record kind, the type
 *  name `T` when the call names one, and the retry policy. */
export interface LlmCallRecord {
  readonly kind: "llm_call";
  readonly model: string;
  readonly typeName: string | null;
  readonly messages: readonly LlmMessage[];
  readonly responseSchema: JsonSchema;
  readonly budget: LlmBudgetCaps;
  readonly retry: LlmRetryPolicy;
}

/** The outcome of lowering one call: the record, or the reasons there is none. */
export interface LlmLowering {
  readonly ok: boolean;
  readonly record: LlmCallRecord | null;
  readonly errors: readonly LlmLoweringError[];
}

// ---- small helpers -----------------------------------------------------------------------------

/** True when `value` is a plain record (an object that is neither null nor an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The JSON type name of a value, for an "expected X, found Y" message. */
function foundType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && !Number.isFinite(value)) return "non-finite number";
  if (typeof value === "undefined") return "nothing";
  return typeof value;
}

/** `path` with `key` appended: `$` + `name` is `$.name`, `$.a` + `name` is `$.a.name`. */
function fieldPath(path: string, key: string): string {
  return `${path}.${key}`;
}

/** `path` with the array index `index` appended: `$` + `0` is `$[0]`, `$.a` + `0` is `$.a[0]`. */
function indexPath(path: string, index: number): string {
  return `${path}[${index}]`;
}

/** Code-point order, so two key sets sort the same on every machine. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---- the schema check --------------------------------------------------------------------------

/** Every problem with a candidate schema, `[]` when it is a schema of the subset. Takes `unknown`
 *  so a schema read from JSON is checked before it is trusted. */
export function checkSchema(schema: unknown): readonly LlmValidationError[] {
  const errors: LlmValidationError[] = [];
  checkSchemaAt(schema, "$", errors);
  return errors;
}

/** Check one schema at `path`, pushing what is wrong onto `errors`. */
function checkSchemaAt(schema: unknown, path: string, errors: LlmValidationError[]): void {
  if (!isRecord(schema)) {
    errors.push({ path, message: `is not a schema object (found ${foundType(schema)})` });
    return;
  }
  for (const key of Object.keys(schema).sort(compareText)) {
    if (!SCHEMA_KEYWORD_SET.has(key)) {
      errors.push({ path: fieldPath(path, key), message: "is not a keyword of the schema subset" });
    }
  }
  const type = schema["type"];
  if (type !== undefined && (typeof type !== "string" || !SUPPORTED_TYPE_SET.has(type))) {
    errors.push({
      path: fieldPath(path, "type"),
      message: `must be one of ${SUPPORTED_SCHEMA_TYPES.join(", ")}`,
    });
  }
  const properties = schema["properties"];
  if (properties !== undefined) {
    if (!isRecord(properties)) {
      errors.push({
        path: fieldPath(path, "properties"),
        message: `must be a record of schemas (found ${foundType(properties)})`,
      });
    } else {
      for (const name of Object.keys(properties).sort(compareText)) {
        checkSchemaAt(properties[name], fieldPath(fieldPath(path, "properties"), name), errors);
      }
    }
  }
  const required = schema["required"];
  if (required !== undefined) {
    if (!Array.isArray(required) || required.some((name) => typeof name !== "string")) {
      errors.push({
        path: fieldPath(path, "required"),
        message: "must be a list of field names",
      });
    } else {
      const declared = isRecord(properties) ? properties : null;
      for (const name of required as readonly string[]) {
        if (declared !== null && !Object.prototype.hasOwnProperty.call(declared, name)) {
          errors.push({
            path: fieldPath(path, "required"),
            message: `names '${name}', which properties does not declare`,
          });
        }
      }
    }
  }
  const items = schema["items"];
  if (items !== undefined) checkSchemaAt(items, fieldPath(path, "items"), errors);
  const enumValues = schema["enum"];
  if (enumValues !== undefined) {
    if (!Array.isArray(enumValues) || enumValues.length === 0) {
      errors.push({
        path: fieldPath(path, "enum"),
        message: "must be a non-empty list of values",
      });
    } else if (enumValues.some((value) => !isPrimitive(value))) {
      errors.push({
        path: fieldPath(path, "enum"),
        message: "must hold JSON primitives only",
      });
    }
  }
  const additional = schema["additionalProperties"];
  if (additional !== undefined && typeof additional !== "boolean") {
    errors.push({
      path: fieldPath(path, "additionalProperties"),
      message: `must be true or false (found ${foundType(additional)})`,
    });
  }
  const description = schema["description"];
  if (description !== undefined && typeof description !== "string") {
    errors.push({
      path: fieldPath(path, "description"),
      message: `must be a string (found ${foundType(description)})`,
    });
  }
}

/** True when `value` is a JSON primitive (`string`, `number`, `boolean` or `null`). */
function isPrimitive(value: unknown): value is JsonPrimitive {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "number"
  );
}

// ---- response validation -----------------------------------------------------------------------

/** Validate a model reply against its schema. Returns `{ ok: true, errors: [] }` when the value
 *  satisfies the schema, and otherwise `{ ok: false, errors }` with one entry per violation, each
 *  carrying the path of the value that violates it. */
export function validateResponse(schema: JsonSchema, value: unknown): ValidationResult {
  const errors: LlmValidationError[] = [];
  validateAt(schema, value, "$", errors);
  return { ok: errors.length === 0, errors };
}

/** Validate one value at `path`, pushing every violation onto `errors`. */
function validateAt(
  schema: JsonSchema,
  value: unknown,
  path: string,
  errors: LlmValidationError[],
): void {
  const type = schema.type;
  if (type !== undefined && !matchesType(type, value)) {
    errors.push({ path, message: `expected ${type}, found ${foundType(value)}` });
    // The value is not of the declared type, so a keyword below it (`properties`, `items`) has
    // nothing to read: report the type once and stop.
    return;
  }
  const allowed = schema.enum;
  if (allowed !== undefined && !allowed.some((candidate) => candidate === value)) {
    errors.push({
      path,
      message: `must be one of ${allowed.map((candidate) => JSON.stringify(candidate)).join(", ")}`,
    });
  }
  if (isRecord(value)) {
    const properties = schema.properties ?? {};
    for (const name of schema.required ?? []) {
      if (!Object.prototype.hasOwnProperty.call(value, name)) {
        errors.push({ path: fieldPath(path, name), message: "is required but missing" });
      }
    }
    for (const name of Object.keys(properties).sort(compareText)) {
      if (!Object.prototype.hasOwnProperty.call(value, name)) continue;
      const propertySchema = properties[name];
      if (propertySchema === undefined) continue;
      validateAt(propertySchema, value[name], fieldPath(path, name), errors);
    }
    if (schema.additionalProperties === false) {
      for (const name of Object.keys(value).sort(compareText)) {
        if (Object.prototype.hasOwnProperty.call(properties, name)) continue;
        errors.push({ path: fieldPath(path, name), message: "is not a field of the schema" });
      }
    }
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    for (const [index, item] of value.entries()) {
      validateAt(schema.items, item, indexPath(path, index), errors);
    }
  }
}

/** True when `value` is of the JSON type `type`. A non-finite number is not a JSON number. */
function matchesType(type: JsonSchemaType, value: unknown): boolean {
  switch (type) {
    case "object":
      return isRecord(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
  }
}

/** The one-line text of a validation error: `$.title: expected string, found null`. */
export function describeValidationError(error: LlmValidationError): string {
  return `${error.path}: ${error.message}`;
}

/** The validation error as the text a repair retry sends back to the model: one error per line,
 *  in the order `validateResponse` reported them, and an empty string when there is none. */
export function renderValidationErrors(errors: readonly LlmValidationError[]): string {
  return errors.map(describeValidationError).join("\n");
}

// ---- lowering ----------------------------------------------------------------------------------

/** Lower an LLM call to its record. Checks the five parts of the spec in a fixed order — model,
 *  prompt, schema, budget, retry — and returns `{ ok: false, record: null, errors }` when any of
 *  them is wrong, so a caller gets every reason in one pass rather than one per attempt. */
export function lowerLlmCall(spec: LlmCallSpec): LlmLowering {
  const errors: LlmLoweringError[] = [];

  // 1. the model id — one registered model (E9011 is the agent-block check for the same table).
  if (typeof spec.model !== "string" || spec.model.length === 0) {
    errors.push({
      kind: "model",
      path: "$.model",
      message: "A call must name a model (LANG-120).",
    });
  } else if (!isRegisteredModel(spec.model)) {
    errors.push({
      kind: "model",
      path: "$.model",
      message: `Model '${spec.model}' is not in the model registry (E9011).`,
    });
  }

  // 2. the prompt — a prompt of nothing but whitespace is not a prompt.
  if (typeof spec.prompt !== "string" || spec.prompt.trim().length === 0) {
    errors.push({
      kind: "prompt",
      path: "$.prompt",
      message: "A call must have a non-empty prompt (LANG-120).",
    });
  }

  // 3. the response schema — a schema of the subset, with a type at its root.
  if (!isRecord(spec.schema)) {
    errors.push({
      kind: "schema",
      path: "$.schema",
      message: `The response schema must be a schema object (found ${foundType(spec.schema)}).`,
    });
  } else {
    for (const problem of checkSchema(spec.schema)) {
      errors.push({ kind: "schema", path: problem.path, message: problem.message });
    }
    if (spec.schema.type === undefined) {
      errors.push({
        kind: "schema",
        path: "$.schema",
        message: "The response schema must declare a type at its root.",
      });
    }
  }

  // 4. the budget caps — positive integers, the three LANG-117 names.
  const budget = resolveBudget(spec.budget, errors);

  // 5. the retry policy.
  const retry = resolveRetry(spec.retry, errors);

  if (errors.length > 0) return { ok: false, record: null, errors };

  const messages: LlmMessage[] = [];
  if (spec.system !== undefined) messages.push({ role: "system", content: spec.system });
  messages.push({ role: "user", content: spec.prompt });

  return {
    ok: true,
    record: {
      kind: "llm_call",
      model: spec.model,
      typeName: spec.typeName ?? null,
      messages,
      responseSchema: spec.schema,
      budget,
      retry,
    },
    errors: [],
  };
}

/** Resolve the budget caps: the defaults of `DEFAULT_BUDGET`, each overridden by the spec. A cap
 *  that is not a positive integer is E9004's rule ("Budget value must be a positive constant"); a
 *  name that is not one of `tokens`, `calls` and `seconds` is W1051. */
function resolveBudget(input: LlmBudgetInput | undefined, errors: LlmLoweringError[]): LlmBudgetCaps {
  const caps = { tokens: DEFAULT_BUDGET.tokens, calls: DEFAULT_BUDGET.calls, seconds: DEFAULT_BUDGET.seconds };
  if (input === undefined) return caps;
  const record = input as Readonly<Record<string, unknown>>;
  for (const name of Object.keys(record).sort(compareText)) {
    const value = record[name];
    if (!BUDGET_FIELDS.includes(name)) {
      errors.push({
        kind: "budget",
        path: fieldPath("$.budget", name),
        message: `'${name}' is not a budget cap (W1051).`,
      });
      continue;
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      errors.push({
        kind: "budget",
        path: fieldPath("$.budget", name),
        message: "A budget value must be a positive integer constant (E9004).",
      });
      continue;
    }
    if (name === "tokens") caps.tokens = value;
    else if (name === "calls") caps.calls = value;
    else if (name === "seconds") caps.seconds = value;
  }
  return caps;
}

/** Resolve the retry policy: `DEFAULT_RETRY_POLICY`, overridden field by field by the spec. */
function resolveRetry(
  input: LlmRetryPolicy | undefined,
  errors: LlmLoweringError[],
): LlmRetryPolicy {
  const policy = {
    on: DEFAULT_RETRY_POLICY.on,
    maxRetries: DEFAULT_RETRY_POLICY.maxRetries,
    backoffMs: DEFAULT_RETRY_POLICY.backoffMs,
    repair: DEFAULT_RETRY_POLICY.repair,
  };
  if (input === undefined) return policy;
  if (input.on !== "validation_error") {
    errors.push({
      kind: "retry",
      path: "$.retry.on",
      message: "A call's retry policy triggers on validation_error only (LANG-121).",
    });
  }
  if (!Number.isInteger(input.maxRetries) || input.maxRetries < 0) {
    errors.push({
      kind: "retry",
      path: "$.retry.maxRetries",
      message: "maxRetries must be a non-negative integer (LANG-121).",
    });
  }
  if (!Number.isInteger(input.backoffMs) || input.backoffMs < 0) {
    errors.push({
      kind: "retry",
      path: "$.retry.backoffMs",
      message: "backoffMs must be a non-negative integer (LANG-121).",
    });
  }
  if (typeof input.repair !== "boolean") {
    errors.push({
      kind: "retry",
      path: "$.retry.repair",
      message: "repair must be true or false (LANG-120).",
    });
  }
  return {
    on: input.on,
    maxRetries: input.maxRetries,
    backoffMs: input.backoffMs,
    repair: input.repair,
  };
}

// ---- rendering ---------------------------------------------------------------------------------

/** The canonical JSON text of a value: object keys in code-point order, no spaces. Used for the
 *  schema in a render, so two equal schemas render the same whatever order their keys were
 *  inserted in. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const entries: string[] = [];
  for (const key of Object.keys(record).sort(compareText)) {
    entries.push(`${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  }
  return `{${entries.join(",")}}`;
}

/** The deterministic text of a lowered call: one header line, one line per message, then the
 *  schema, the budget and the retry policy. The same record always renders to the same text. */
export function renderLlmCall(record: LlmCallRecord): string {
  const lines: string[] = [];
  lines.push(
    record.typeName === null
      ? `llm_call ${record.model}`
      : `llm_call ${record.model} -> ${record.typeName}`,
  );
  for (const message of record.messages) {
    lines.push(`  message ${message.role} ${JSON.stringify(message.content)}`);
  }
  lines.push(`  responseSchema ${canonicalJson(record.responseSchema)}`);
  lines.push(
    `  budget tokens=${record.budget.tokens} calls=${record.budget.calls} seconds=${record.budget.seconds}`,
  );
  lines.push(
    `  retry on=${record.retry.on} maxRetries=${record.retry.maxRetries} backoffMs=${record.retry.backoffMs} repair=${record.retry.repair}`,
  );
  return lines.join("\n");
}
