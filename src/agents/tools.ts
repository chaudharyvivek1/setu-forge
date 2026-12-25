/** Setu compiler — tool binding and JSON schema generation (WP-074).
 *
 * LANG-114 ("Tool bindings") states the contract this module implements: `tool run_tests:
 * fn(suite: string) -> Result[Report, TestError]` "binds a capability to a typed function
 * signature", "the agent may call it only with matching arguments", and the construct is
 * "emitted as a JSON-schema tool definition for the runtime". This module is the pass that
 * turns a Setu signature into that JSON-schema tool definition.
 *
 * What it produces
 *   1. A schema for one type (`schemaForType`), from the type model of `src/types/types.ts`:
 *      `int` → `integer`, `float` → `number`, `string` → `string`, `bool` → `boolean`,
 *      `bytes` → `string` with `contentEncoding: base64`, `unit` → `null`, `list[T]` → an
 *      `array` of the element schema, `T?` → the inner schema with `null` added to its `type`,
 *      a `struct` → an `object` with `properties` (every field) and `required` (the fields
 *      that are not optional), a union → `anyOf`, a tuple → an `array` with `prefixItems` and
 *      a fixed length. The dialect is JSON Schema draft 2020-12, so the draft has no
 *      `nullable` keyword: an optional value is written as `type: ["string", "null"]`.
 *   2. The parameters schema of a signature (`parametersSchema`): an `object` schema over the
 *      parameter names, `required` holding the parameters that are not optional, and
 *      `additionalProperties: false` so that an unknown argument is a rejection and not a
 *      silently ignored key.
 *   3. A tool descriptor (`toolDescriptor`): `{ name, description, parameters }`, the shape a
 *      model runtime reads.
 *   4. A binding table (`ToolBindingTable`), built by `buildToolBindingTable` or
 *      `ToolBindingTable.from`, mapping a tool name to its descriptor, its schema and the Setu
 *      function it binds to, plus the return type and the declared effects. The table is
 *      sorted by tool name and frozen, so it reads the same on every run.
 *   5. A validator (`validateArguments`): a small JSON-schema validator over the keywords this
 *      module emits — `type`, `const`, `enum`, `anyOf`, `properties`, `required`,
 *      `additionalProperties`, `items`, `prefixItems`, `minItems`, `maxItems`, `minimum`,
 *      `maximum`, `minLength`, `maxLength` — that returns `{ ok, errors }` and never throws.
 *      It is written here, not imported, because the compiler has no runtime dependency and
 *      WP-074 asks for none.
 *
 * Where the input comes from
 *   A tool declaration is `ToolDeclaration`: the tool name, the Setu function it binds to, a
 *   description, the parameters and the return type, all in the type model of
 *   `src/types/types.ts`. There is no `tool` declaration in the AST today (GRAM-009 has no
 *   `tool` production and `tool` is not a keyword), so `toolDeclarationsFromAst` reads the
 *   signatures that do exist — every top-level `fn` and every `fn` member of an `agent` block —
 *   and turns each into a `ToolDeclaration` with the tool named after the function.
 *   `toolDeclarationFromFn` does the same for one `FnDecl` with a `DeclEnv` the caller already
 *   built, and `toolDeclaration` builds one by hand.
 *
 * Structs and enums
 *   `schemaContextFromAst` collects, from a `SourceFile`, the fields of every `struct` and the
 *   variants of every `enum`, in the semantic type model (aliases resolved, `T?` normalized to
 *   `Option[T]`, through `typeFromAst` in `src/typecheck/env.ts`). A `struct` becomes an
 *   `object` schema; a payload-free `enum` becomes a `string` schema with an `enum` of the
 *   variant names. An `enum` whose variants carry payloads is left unconstrained (see gaps).
 *
 * Gaps, stated rather than papered over
 *   - A recursive struct is not expanded twice: the field that closes the cycle is emitted as
 *     `{ type: "object" }`, with a `$comment`, because the schema has no `$defs`/`$ref` table.
 *     The validator resolves no `$ref`, so this keeps every schema self-contained.
 *   - An `enum` with a payload variant, a generic type parameter (`T`) and a function type
 *     (`fn(...) -> ...`) have no JSON form; each is emitted as a schema with no `type`, which
 *     accepts any value, and carries a `$comment` naming the type it stands for.
 *   - A parameter with no type annotation (`fn f(x)`) is unconstrained for the same reason.
 *   - `bytes` is a base64 string, and `contentEncoding` is a draft 2020-12 annotation, not an
 *     assertion: `validateArguments` does not decode it.
 *   - The validator is the subset above. It is not a conforming validator: it does not resolve
 *     `$ref`, does not implement `pattern`, `multipleOf`, `uniqueItems`, `not`, `oneOf`,
 *     `allOf`, `if`/`then`/`else`, `dependentRequired` or `format`, and ignores every other
 *     keyword it does not know. It never throws on a malformed schema: an unknown keyword is
 *     ignored and a missing one is not an error.
 *   - No plan diagnostic code covers an argument that fails its schema, so `validateArguments`
 *     reports plain records `{ path, keyword, message }` rather than a coded diagnostic. The
 *     messages are one line, sentence case and end in a period (PROC-017's wording rules), but
 *     they are not registered records and carry no code.
 *   - A description is not recoverable from the AST (comments are trivia and the AST holds
 *     none), so a tool read from a `fn` declaration gets the description
 *     "Calls the Setu function `<name>`." until the language has a doc comment or a `tool`
 *     declaration to carry one.
 *
 * Purity and determinism
 *   Every function here is pure: it reads its arguments and writes neither. Object keys are
 *   built in declaration order, required names in parameter order, and a binding table is
 *   sorted by tool name, so the same input gives the same JSON, byte for byte, on every run.
 *
 * Plan: LANG-114 (tool bindings), LANG-015 (primitive types), LANG-020 (`T?`), LANG-013
 * (`list[T]`), GRAM-009 (agent grammar), PROC-017 (diagnostic message style), WP-074.
 */

import type { EnumDecl, FnDecl, Param, SourceFile, StructDecl } from "../frontend/ast.js";
import { buildDeclEnv, typeFromAst, type DeclEnv } from "../typecheck/env.js";
import {
  createVarSupply,
  renderType,
  type PrimitiveName,
  type Type,
} from "../types/types.js";
import { isRegisteredTool } from "./registry.js";

// ---- the JSON schema model -----------------------------------------------------------------

/** The dialect every schema this module emits is written in: JSON Schema draft 2020-12. */
export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

/** The seven type names JSON Schema draft 2020-12 defines. */
export type JsonSchemaTypeName =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "null"
  | "array"
  | "object";

/** A JSON schema: the keywords this module emits, plus the annotations it may carry.
 *
 *  Every field is optional, because a schema may constrain a value through any one of them. A
 *  schema with no `type` accepts every value, which is what this module emits for a type it
 *  cannot express (see the module comment). */
export interface JsonSchema {
  readonly $schema?: string;
  readonly type?: JsonSchemaTypeName | readonly JsonSchemaTypeName[];
  readonly description?: string;
  /** A free-form note; draft 2020-12 defines `$comment` as an annotation, not an assertion. */
  readonly $comment?: string;
  readonly const?: string | number | boolean | null;
  readonly enum?: readonly (string | number | boolean | null)[];
  readonly anyOf?: readonly JsonSchema[];
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly items?: JsonSchema;
  readonly prefixItems?: readonly JsonSchema[];
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  /** Draft 2020-12 annotation, `base64` for `bytes`. Not an assertion; the validator does not
   *  decode it. */
  readonly contentEncoding?: string;
}

/** The `type` keyword of a schema as a list: empty when the schema has no `type`. */
function typeNames(schema: JsonSchema): readonly JsonSchemaTypeName[] {
  const declared = schema.type;
  if (declared === undefined) return [];
  return Array.isArray(declared) ? declared : [declared as JsonSchemaTypeName];
}

// ---- the schema context: the structs and enums a schema may name ---------------------------

/** One field of a struct, in the semantic type model. */
export interface StructField {
  readonly name: string;
  readonly type: Type;
}

/** One struct's shape: its name and its fields in declaration order. */
export interface StructShape {
  readonly name: string;
  readonly fields: readonly StructField[];
}

/** One enum's shape: its name, its variant names and whether every variant is a unit variant
 *  (no payload). Only a unit-only enum has a JSON form — a string with an `enum` of the
 *  variant names. */
export interface EnumShape {
  readonly name: string;
  readonly variants: readonly string[];
  readonly unitOnly: boolean;
}

/** The declarations a schema needs in order to name a struct or an enum. */
export interface SchemaContext {
  readonly structs: ReadonlyMap<string, StructShape>;
  readonly enums: ReadonlyMap<string, EnumShape>;
}

/** The context with no structs and no enums: every named type is then unconstrained. */
export const EMPTY_SCHEMA_CONTEXT: SchemaContext = Object.freeze({
  structs: new Map<string, StructShape>(),
  enums: new Map<string, EnumShape>(),
});

/** Build the schema context of one source file: every `struct`'s fields and every `enum`'s
 *  variants, read through the type checker's own AST→type bridge (`typeFromAst`), so a field
 *  type is the same type the checker sees. */
export function schemaContextFromAst(ast: SourceFile): SchemaContext {
  const env = buildDeclEnv(ast, createVarSupply());
  const structs = new Map<string, StructShape>();
  const enums = new Map<string, EnumShape>();
  for (const item of ast.items) {
    if (item.kind === "structDecl") {
      const decl: StructDecl = item;
      const fields: StructField[] = [];
      for (const field of decl.fields) {
        fields.push({ name: field.name, type: typeFromAst(field.type, env) });
      }
      structs.set(decl.name, { name: decl.name, fields });
    } else if (item.kind === "enumDecl") {
      const decl: EnumDecl = item;
      const variants: string[] = [];
      let unitOnly = true;
      for (const variant of decl.variants) {
        variants.push(variant.name);
        if (variant.payload.length > 0) unitOnly = false;
      }
      enums.set(decl.name, { name: decl.name, variants, unitOnly });
    }
  }
  return { structs, enums };
}

// ---- types to schemas ----------------------------------------------------------------------

/** The schema of one primitive type (LANG-015). */
function primitiveSchema(name: PrimitiveName): JsonSchema {
  switch (name) {
    case "int":
      return { type: "integer" };
    case "float":
      return { type: "number" };
    case "string":
      return { type: "string" };
    case "bool":
      return { type: "boolean" };
    case "bytes":
      return { type: "string", contentEncoding: "base64" };
    case "unit":
      return { type: "null" };
  }
}

/** The named types the language spells for a primitive: `Text` is a string and `Int` is an
 *  integer in the reference's examples (LANG-015's aliases), so a signature written either way
 *  gives the same schema. */
const PRIMITIVE_ALIASES: ReadonlyMap<string, PrimitiveName> = new Map<string, PrimitiveName>([
  ["Text", "string"],
  ["String", "string"],
  ["Int", "int"],
  ["Integer", "int"],
  ["Float", "float"],
  ["Bool", "bool"],
  ["Boolean", "bool"],
]);

/** Add `null` to a schema's `type`, for a `T?` value (LANG-020). A schema that constrains no
 *  type (an unconstrained or `anyOf` schema) is unioned with `{ type: "null" }` instead. */
function withNull(schema: JsonSchema): JsonSchema {
  const names = typeNames(schema);
  if (names.length === 0) return { anyOf: [schema, { type: "null" }] };
  if (names.includes("null")) return schema;
  return { ...schema, type: [...names, "null"] };
}

/** The schema of one type. `null` — a parameter with no annotation — is unconstrained. */
export function schemaForType(
  type: Type | null,
  context: SchemaContext = EMPTY_SCHEMA_CONTEXT,
): JsonSchema {
  return schemaOf(type, context, new Set<string>());
}

/** `schemaForType`, carrying the names of the structs being expanded so that a recursive
 *  struct is not expanded twice. */
function schemaOf(type: Type | null, context: SchemaContext, expanding: Set<string>): JsonSchema {
  if (type === null) return {};
  switch (type.kind) {
    case "prim":
      return primitiveSchema(type.name);
    case "never":
      return { $comment: "never: no value has this type" };
    case "optional":
      return withNull(schemaOf(type.inner, context, expanding));
    case "list":
      return { type: "array", items: schemaOf(type.element, context, expanding) };
    case "tuple": {
      const prefix = type.elements.map((element) => schemaOf(element, context, expanding));
      return {
        type: "array",
        prefixItems: prefix,
        minItems: prefix.length,
        maxItems: prefix.length,
      };
    }
    case "union":
      return { anyOf: type.members.map((member) => schemaOf(member, context, expanding)) };
    case "fn":
      return { $comment: `fn type ${renderType(type)} has no JSON form` };
    case "var":
      return {};
    case "param":
      return { $comment: `type parameter ${type.name} is unconstrained in JSON` };
    case "named":
      return namedSchema(type.name, type.args, type, context, expanding);
  }
}

/** The schema of a named type: a primitive alias, `Option[T]`, a struct, a unit-only enum, or
 *  — for a name the context does not know — a schema that accepts any value. */
function namedSchema(
  name: string,
  args: readonly Type[],
  type: Type,
  context: SchemaContext,
  expanding: Set<string>,
): JsonSchema {
  const alias = PRIMITIVE_ALIASES.get(name);
  if (alias !== undefined && args.length === 0) return primitiveSchema(alias);
  if (name === "Option" && args.length === 1) {
    const inner = args[0];
    if (inner !== undefined) return withNull(schemaOf(inner, context, expanding));
  }
  if (name === "list" && args.length === 1) {
    const element = args[0];
    if (element !== undefined) {
      return { type: "array", items: schemaOf(element, context, expanding) };
    }
  }
  const struct = context.structs.get(name);
  if (struct !== undefined) return structSchema(struct, context, expanding);
  const enumeration = context.enums.get(name);
  if (enumeration !== undefined) {
    if (enumeration.unitOnly) return { type: "string", enum: [...enumeration.variants] };
    return { $comment: `enum ${name} has payload variants and no JSON form` };
  }
  return { $comment: `named type ${renderType(type)} has no JSON mapping` };
}

/** The `object` schema of one struct. Every field is a property; the fields that are not
 *  optional are required, and an unknown field is rejected. */
function structSchema(
  struct: StructShape,
  context: SchemaContext,
  expanding: Set<string>,
): JsonSchema {
  if (expanding.has(struct.name)) {
    return {
      type: "object",
      $comment: `recursive struct ${struct.name} is not expanded a second time`,
    };
  }
  expanding.add(struct.name);
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const field of struct.fields) {
    properties[field.name] = schemaOf(field.type, context, expanding);
    if (field.type.kind !== "optional" && !required.includes(field.name)) {
      required.push(field.name);
    }
  }
  expanding.delete(struct.name);
  return { type: "object", properties, required, additionalProperties: false };
}

// ---- tool declarations ---------------------------------------------------------------------

/** One parameter of a tool: its name, its type and whether the caller may leave it out. */
export interface ToolParam {
  readonly name: string;
  /** The parameter's type, or `null` when the declaration has no annotation for it. */
  readonly type: Type | null;
  /** True when the argument may be left out of the argument object. */
  readonly optional: boolean;
}

/** A tool declaration: the tool's name, the Setu function it binds to, the parameters and the
 *  return type. This is the input of schema generation and of the binding table. */
export interface ToolDeclaration {
  /** The tool name the agent names in its `tools:` list (LANG-112, LANG-114). */
  readonly tool: string;
  /** The Setu function the tool binds to. */
  readonly fn: string;
  readonly description: string;
  readonly params: readonly ToolParam[];
  readonly returnType: Type;
  /** The effect names of the function's `effect[...]` clause, in declaration order. */
  readonly effects: readonly string[];
}

/** What `toolDeclaration` takes: everything but `fn`, the description and the effects, which
 *  have defaults. */
export interface ToolDeclarationInput {
  readonly tool: string;
  readonly fn?: string;
  readonly description?: string;
  readonly params: readonly ToolParam[];
  readonly returnType: Type;
  readonly effects?: readonly string[];
}

/** The description a tool read from a `fn` declaration gets: the AST carries no doc comment
 *  (see the module comment). */
export function defaultDescription(fn: string): string {
  return `Calls the Setu function \`${fn}\`.`;
}

/** Build a `ToolDeclaration`. The function name defaults to the tool name, the description to
 *  `defaultDescription(fn)`, and the effects to none. */
export function toolDeclaration(input: ToolDeclarationInput): ToolDeclaration {
  const fn = input.fn ?? input.tool;
  return {
    tool: input.tool,
    fn,
    description: input.description ?? defaultDescription(fn),
    params: input.params,
    returnType: input.returnType,
    effects: input.effects ?? [],
  };
}

/** One parameter of a `fn` declaration as a `ToolParam`, through the type checker's
 *  AST→type bridge. */
export function toolParamFromAst(param: Param, env: DeclEnv): ToolParam {
  const type = param.type === null ? null : typeFromAst(param.type, env);
  return { name: param.name, type, optional: type !== null && type.kind === "optional" };
}

/** The tool declaration of one `fn` declaration, under the tool name `tool` (the function's
 *  own name when omitted). */
export function toolDeclarationFromFn(
  decl: FnDecl,
  env: DeclEnv,
  options: { readonly tool?: string; readonly description?: string } = {},
): ToolDeclaration {
  const input: ToolDeclarationInput = {
    tool: options.tool ?? decl.name,
    fn: decl.name,
    params: decl.params.map((param) => toolParamFromAst(param, env)),
    returnType: typeFromAst(decl.returnType, env),
    effects: decl.effects,
    ...(options.description === undefined ? {} : { description: options.description }),
  };
  return toolDeclaration(input);
}

/** Every tool declaration a source file yields: one per top-level `fn`, then one per `fn`
 *  member of an `agent` block, in document order. */
export function toolDeclarationsFromAst(ast: SourceFile): ToolDeclaration[] {
  const env = buildDeclEnv(ast, createVarSupply());
  const declarations: ToolDeclaration[] = [];
  for (const item of ast.items) {
    if (item.kind === "fnDecl") {
      declarations.push(toolDeclarationFromFn(item, env));
    } else if (item.kind === "agentDecl") {
      for (const member of item.items) {
        if (member.kind === "fnDecl") declarations.push(toolDeclarationFromFn(member, env));
      }
    }
  }
  return declarations;
}

// ---- schemas, descriptors and the binding table --------------------------------------------

/** The `parameters` schema of a signature: an `object` over the parameter names.
 *
 *  The `required` list holds the parameters that are not optional, in parameter order; an
 *  optional parameter is left out of it and its property schema carries `null` in its `type`.
 *  `additionalProperties: false` makes an unknown argument a rejection. The dialect is named in
 *  `$schema`, so the schema is a complete draft 2020-12 document on its own. */
export function parametersSchema(
  params: readonly ToolParam[],
  context: SchemaContext = EMPTY_SCHEMA_CONTEXT,
): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const param of params) {
    properties[param.name] = schemaForType(param.type, context);
    if (!param.optional && !required.includes(param.name)) required.push(param.name);
  }
  return {
    $schema: JSON_SCHEMA_DIALECT,
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
}

/** The descriptor of one tool: `{ name, description, parameters }`, the shape a model runtime
 *  reads. */
export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
}

/** The descriptor of a tool declaration. */
export function toolDescriptor(
  declaration: ToolDeclaration,
  context: SchemaContext = EMPTY_SCHEMA_CONTEXT,
): ToolDescriptor {
  return {
    name: declaration.tool,
    description: declaration.description,
    parameters: parametersSchema(declaration.params, context),
  };
}

/** One row of the binding table: a tool name, the Setu function it binds to, the descriptor and
 *  the schema (`schema` is the descriptor's own `parameters` object, not a copy), the return
 *  type as `renderType` spells it, the declared effects, and whether the tool name is in the
 *  tool registry (`src/agents/registry.ts`). */
export interface ToolBinding {
  readonly tool: string;
  readonly fn: string;
  readonly descriptor: ToolDescriptor;
  readonly schema: JsonSchema;
  readonly returnType: string;
  readonly effects: readonly string[];
  readonly registered: boolean;
}

/** One row of the table for a tool declaration. */
export function bindTool(
  declaration: ToolDeclaration,
  context: SchemaContext = EMPTY_SCHEMA_CONTEXT,
): ToolBinding {
  const descriptor = toolDescriptor(declaration, context);
  return {
    tool: declaration.tool,
    fn: declaration.fn,
    descriptor,
    schema: descriptor.parameters,
    returnType: renderType(declaration.returnType),
    effects: declaration.effects,
    registered: isRegisteredTool(declaration.tool),
  };
}

/** The binding table: a tool name → its binding, kept sorted by tool name.
 *
 *  The table is built once and never changes; `get` returns a binding or `undefined`, so a
 *  caller that wants a definite row asks `has` first or handles the miss. A tool declared twice
 *  keeps its first row, and the repeated name is listed by `duplicates` rather than silently
 *  overwriting the first one. */
export class ToolBindingTable {
  readonly #bindings: ReadonlyMap<string, ToolBinding>;
  readonly #names: readonly string[];
  readonly #duplicates: readonly string[];

  constructor(bindings: readonly ToolBinding[]) {
    const byTool = new Map<string, ToolBinding>();
    const duplicates: string[] = [];
    for (const binding of bindings) {
      if (byTool.has(binding.tool)) {
        if (!duplicates.includes(binding.tool)) duplicates.push(binding.tool);
        continue;
      }
      byTool.set(binding.tool, binding);
    }
    const names = [...byTool.keys()].sort();
    this.#names = names;
    this.#bindings = byTool;
    this.#duplicates = duplicates.sort();
  }

  /** The binding table of a list of tool declarations, sorted by tool name. */
  static from(
    declarations: readonly ToolDeclaration[],
    context: SchemaContext = EMPTY_SCHEMA_CONTEXT,
  ): ToolBindingTable {
    return new ToolBindingTable(declarations.map((one) => bindTool(one, context)));
  }

  /** How many tools the table binds. */
  get size(): number {
    return this.#names.length;
  }

  /** Every tool name, sorted. */
  names(): readonly string[] {
    return this.#names;
  }

  /** True when the table binds `tool`. */
  has(tool: string): boolean {
    return this.#bindings.has(tool);
  }

  /** The binding of `tool`, or `undefined` when the table does not bind it. */
  get(tool: string): ToolBinding | undefined {
    return this.#bindings.get(tool);
  }

  /** Every binding, in sorted tool-name order. */
  list(): readonly ToolBinding[] {
    const rows: ToolBinding[] = [];
    for (const name of this.#names) {
      const row = this.#bindings.get(name);
      if (row !== undefined) rows.push(row);
    }
    return rows;
  }

  /** Every descriptor, in sorted tool-name order. */
  descriptors(): readonly ToolDescriptor[] {
    return this.list().map((row) => row.descriptor);
  }

  /** The names of the tools the table binds that are not in the tool registry
   *  (`src/agents/registry.ts`), sorted. The table binds them anyway: a binding is not a
   *  permission, and `checkAgent` reports E9003 for the `tools:` list. */
  unregistered(): readonly string[] {
    return this.#names.filter((name) => {
      const row = this.#bindings.get(name);
      return row !== undefined && !row.registered;
    });
  }

  /** The tool names that were declared more than once, sorted. */
  duplicates(): readonly string[] {
    return this.#duplicates;
  }
}

/** The binding table of a list of tool declarations. */
export function buildToolBindingTable(
  declarations: readonly ToolDeclaration[],
  context: SchemaContext = EMPTY_SCHEMA_CONTEXT,
): ToolBindingTable {
  return ToolBindingTable.from(declarations, context);
}

// ---- argument validation -------------------------------------------------------------------

/** One way an argument object failed its schema.
 *
 *  `path` is the position of the failing value: `$` for the whole value, `$.suite` for a
 *  property, `$.files[2]` for an element. `keyword` is the schema keyword that rejected it.
 *  `message` is one line, sentence case, ending in a period. */
export interface ValidationError {
  readonly path: string;
  readonly keyword: string;
  readonly message: string;
}

/** The result of validating one value against one schema. */
export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly ValidationError[];
}

/** The JSON type of a value, or `other` for something that is not a JSON value (undefined, a
 *  function, a symbol, a bigint). */
type ValueType = JsonSchemaTypeName | "other";

function jsonTypeOf(value: unknown): ValueType {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "string":
      return "string";
    case "boolean":
      return "boolean";
    case "number":
      return Number.isInteger(value) ? "integer" : "number";
    case "object":
      return "object";
    default:
      return "other";
  }
}

/** True when `value` has one of the declared types. An `integer` value also satisfies
 *  `number`, which is what draft 2020-12 says. */
function matchesType(types: readonly JsonSchemaTypeName[], value: unknown): boolean {
  const actual = jsonTypeOf(value);
  if (actual === "other") return false;
  if (types.includes(actual)) return true;
  return actual === "integer" && types.includes("number");
}

/** Deep equality over JSON values, for `const` and `enum`. */
function sameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((item, at) => sameJsonValue(item, right[at]))
    );
  }
  if (
    typeof left === "object" &&
    left !== null &&
    typeof right === "object" &&
    right !== null &&
    !Array.isArray(left) &&
    !Array.isArray(right)
  ) {
    const a = left as Record<string, unknown>;
    const b = right as Record<string, unknown>;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((key) => sameJsonValue(a[key], b[key]));
  }
  return false;
}

/** A plain object: not null, not an array. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The number of code points in a string, which is the unit `minLength`/`maxLength` count. */
function codePointLength(value: string): number {
  return [...value].length;
}

/** The schema and the value, checked keyword by keyword; failures are appended to `errors` in
 *  a fixed order, so the report is the same on every run. */
function validateNode(
  schema: JsonSchema,
  value: unknown,
  path: string,
  errors: ValidationError[],
): void {
  const types = typeNames(schema);
  if (types.length > 0 && !matchesType(types, value)) {
    const actual = jsonTypeOf(value);
    const saw = actual === "other" ? "not a JSON value" : `a ${actual}`;
    errors.push({
      path,
      keyword: "type",
      message: `${path} is ${saw} but the schema expects ${types.join(" or ")}.`,
    });
    return;
  }

  if (schema.const !== undefined && !sameJsonValue(schema.const, value)) {
    errors.push({
      path,
      keyword: "const",
      message: `${path} is not the one value the schema allows.`,
    });
  }

  if (schema.enum !== undefined && !schema.enum.some((one) => sameJsonValue(one, value))) {
    errors.push({
      path,
      keyword: "enum",
      message: `${path} is not one of the ${schema.enum.length} values the schema allows.`,
    });
  }

  if (schema.anyOf !== undefined) {
    const matched = schema.anyOf.some((sub) => validateArguments(sub, value).ok);
    if (!matched) {
      errors.push({
        path,
        keyword: "anyOf",
        message: `${path} matches none of the ${schema.anyOf.length} forms the schema allows.`,
      });
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push({
        path,
        keyword: "minimum",
        message: `${path} is ${value}, below the minimum ${schema.minimum}.`,
      });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push({
        path,
        keyword: "maximum",
        message: `${path} is ${value}, above the maximum ${schema.maximum}.`,
      });
    }
  }

  if (typeof value === "string") {
    const length = codePointLength(value);
    if (schema.minLength !== undefined && length < schema.minLength) {
      errors.push({
        path,
        keyword: "minLength",
        message: `${path} has ${length} characters, fewer than the minimum ${schema.minLength}.`,
      });
    }
    if (schema.maxLength !== undefined && length > schema.maxLength) {
      errors.push({
        path,
        keyword: "maxLength",
        message: `${path} has ${length} characters, more than the maximum ${schema.maxLength}.`,
      });
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push({
        path,
        keyword: "minItems",
        message: `${path} has ${value.length} items, fewer than the minimum ${schema.minItems}.`,
      });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push({
        path,
        keyword: "maxItems",
        message: `${path} has ${value.length} items, more than the maximum ${schema.maxItems}.`,
      });
    }
    const prefix = schema.prefixItems;
    let prefixCount = 0;
    if (prefix !== undefined) {
      prefixCount = Math.min(prefix.length, value.length);
      for (let at = 0; at < prefixCount; at += 1) {
        const sub = prefix[at];
        if (sub !== undefined) validateNode(sub, value[at], `${path}[${at}]`, errors);
      }
    }
    if (schema.items !== undefined) {
      for (let at = prefixCount; at < value.length; at += 1) {
        validateNode(schema.items, value[at], `${path}[${at}]`, errors);
      }
    }
  }

  if (isPlainObject(value)) {
    const properties = schema.properties ?? {};
    if (schema.required !== undefined) {
      for (const name of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, name)) {
          errors.push({
            path: `${path}.${name}`,
            keyword: "required",
            message: `The argument \`${name}\` is missing from ${path}.`,
          });
        }
      }
    }
    for (const key of Object.keys(value)) {
      const sub = properties[key];
      if (sub !== undefined) {
        validateNode(sub, value[key], `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push({
          path: `${path}.${key}`,
          keyword: "additionalProperties",
          message: `The argument \`${key}\` is not declared by the schema at ${path}.`,
        });
      }
    }
  }
}

/** Validate one argument object against one schema.
 *
 *  The validator covers the keywords `parametersSchema` and `schemaForType` emit (see the
 *  module comment). It is pure: it reads the schema and the value, writes neither, holds no
 *  state and never throws. An empty `errors` list is the whole of `ok`. */
export function validateArguments(schema: JsonSchema, value: unknown): ValidationResult {
  const errors: ValidationError[] = [];
  validateNode(schema, value, "$", errors);
  return { ok: errors.length === 0, errors };
}

/** The validation report as one line per error, for a test or a log. */
export function renderValidationReport(result: ValidationResult): string {
  if (result.ok) return "ok";
  return result.errors.map((error) => `${error.path}: ${error.message}`).join("\n");
}
