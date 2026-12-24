/** WP-010 acceptance test — the type representation and unification.
 *
 * The representation is plain data (`src/types/types.ts`) and unification is a pure function
 * over it (`src/types/unify.ts`). This file pins both down:
 *
 *   1. the type model: the kinds the reference defines, the closed primitive set, and the
 *      constructors that build each one;
 *   2. rendering: the canonical display spelling, including where parentheses are needed;
 *   3. normalization: `Option[T]` is `T?`, `list[T]` is the list node, unions are flat, free
 *      of `never`, de-duplicated and ordered, and normalization is idempotent;
 *   4. equality: two types are equal exactly when their canonical keys are equal;
 *   5. substitution: applying, resolving chains, the free variables and the occurs check;
 *   6. unification of matching types, and the binding of type variables;
 *   7. a mismatch: the typed error says what differs (kind, left, right, reason) and where
 *      (path, pathText, message);
 *   8. the occurs check rejects an infinite type, directly and through the substitution;
 *   9. unions and optionals: member matching in any order, `Option[int]` = `int?`, no
 *      implicit optional widening, `never` unifies with everything;
 *  10. determinism and purity: the same call gives the same result twice, nothing is mutated,
 *      and a failed attempt leaves the caller's substitution alone;
 *  11. the fixture files in tests/fixtures/types/ agree with the recorded results.
 *
 * The fixture data is plain JSON in the shape of the type nodes themselves, so a fixture entry
 * doubles as a serialization check: the same data is what `renderType`, `normalize` and `unify`
 * read.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BOOL,
  BYTES,
  EMPTY_SUBSTITUTION,
  FLOAT,
  INT,
  NEVER,
  PRIMITIVE_NAMES,
  STRING,
  TYPE_KINDS,
  UNIT,
  bindingsOf,
  createVarSupply,
  extendSubstitution,
  fnOf,
  freeVars,
  freshVar,
  isPrimitiveName,
  isType,
  listOf,
  named,
  normalize,
  occursIn,
  optionalOf,
  param,
  prim,
  renderType,
  resolve,
  substitute,
  tupleOf,
  typeKey,
  typesEqual,
  unionOf,
  varOf,
  type Type,
  type VarSupply,
} from "../../src/types/types.js";
import {
  ROOT_PATH_TEXT,
  formatUnifyError,
  renderPath,
  unify,
  unifyAll,
  type UnifyError,
  type UnifyResult,
} from "../../src/types/unify.js";

/** The compiled test runs from dist/tests/types, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "types");

// ---- fixtures ------------------------------------------------------------------------------

interface SpellingCase {
  readonly name: string;
  readonly type: Type;
  readonly rendered: string;
  readonly normalized?: string;
}

interface UnifyCase {
  readonly name: string;
  readonly left: Type;
  readonly right: Type;
  readonly ok: boolean;
  readonly bindings?: readonly (readonly [number, Type])[];
  readonly substitution?: readonly (readonly [number, Type])[];
  readonly error?: {
    readonly kind: string;
    readonly path: string;
    readonly reason: string;
  };
}

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
}

function spellingCases(): readonly SpellingCase[] {
  const raw = readJson("spellings.json");
  assert.ok(Array.isArray(raw), "spellings.json is an array");
  for (const entry of raw as SpellingCase[]) {
    assert.ok(isType(entry.type), `spelling case '${entry.name}' holds a type`);
  }
  return raw as SpellingCase[];
}

function unifyCases(): readonly UnifyCase[] {
  const raw = readJson("unify-cases.json");
  assert.ok(Array.isArray(raw), "unify-cases.json is an array");
  const cases = raw as UnifyCase[];
  for (const entry of cases) {
    assert.ok(isType(entry.left), `unify case '${entry.name}' has a left type`);
    assert.ok(isType(entry.right), `unify case '${entry.name}' has a right type`);
  }
  return cases;
}

/** A substitution built from `[id, type]` pairs. */
function substOf(pairs: readonly (readonly [number, Type])[] | undefined): Map<number, Type> {
  const map = new Map<number, Type>();
  for (const [id, type] of pairs ?? []) map.set(id, type);
  return map;
}

/** The failure of a result that was expected to succeed. */
function errorOf(result: UnifyResult): UnifyError {
  assert.equal(result.ok, false, "expected unification to fail");
  if (result.ok) throw new Error("unreachable");
  return result.error;
}

/** The substitution of a result that was expected to succeed. */
function substitutionOf(result: UnifyResult): Map<number, Type> {
  assert.equal(result.ok, true, "expected unification to succeed");
  if (!result.ok) throw new Error("unreachable");
  return new Map(result.substitution);
}

const t0 = varOf(0);
const t1 = varOf(1);

// ---- the acceptance test -------------------------------------------------------------------

test("types: representation and unification", async (t) => {
  await t.test("the type model has the kinds and primitives the reference defines", () => {
    assert.deepEqual([...PRIMITIVE_NAMES], ["int", "float", "string", "bool", "bytes", "unit"]);
    for (const name of PRIMITIVE_NAMES) assert.ok(isPrimitiveName(name), `${name} is a primitive`);
    assert.equal(isPrimitiveName("never"), false, "never is not a primitive (LANG-029)");
    assert.equal(isPrimitiveName("Option"), false);

    assert.deepEqual([...TYPE_KINDS], [
      "prim",
      "never",
      "named",
      "optional",
      "union",
      "fn",
      "tuple",
      "list",
      "var",
      "param",
    ]);

    // Every kind has a constructor and the constructors build that kind.
    assert.equal(INT.kind, "prim");
    assert.equal(NEVER.kind, "never");
    assert.equal(named("User").kind, "named");
    assert.equal(optionalOf(INT).kind, "optional");
    assert.equal(unionOf([INT, STRING]).kind, "union");
    assert.equal(fnOf([INT], BOOL).kind, "fn");
    assert.equal(tupleOf([INT, STRING]).kind, "tuple");
    assert.equal(listOf(INT).kind, "list");
    assert.equal(t0.kind, "var");
    assert.equal(param("T").kind, "param");

    // The primitive singletons are the primitives.
    assert.deepEqual([INT, FLOAT, STRING, BOOL, BYTES, UNIT], [
      prim("int"),
      prim("float"),
      prim("string"),
      prim("bool"),
      prim("bytes"),
      prim("unit"),
    ]);

    // The constructors copy their inputs, so a caller's array cannot change a type later.
    const members = [INT, STRING];
    const union = unionOf(members);
    members.push(BOOL);
    assert.equal(renderType(union), "int | string");

    // An empty union is never and a one-member union is its member.
    assert.deepEqual(unionOf([]), NEVER);
    assert.deepEqual(unionOf([INT]), INT);

    // A qualified name keeps its dots, as the AST's typeRef does.
    assert.equal(renderType(named("Map.Entry")), "Map.Entry");

    // A fresh variable supply counts from zero, deterministically, and hints do not collide.
    const supply: VarSupply = createVarSupply();
    const first = freshVar(supply);
    const second = freshVar(supply, "T");
    assert.deepEqual([first.id, first.hint], [0, null]);
    assert.deepEqual([second.id, second.hint], [1, "T"]);
    assert.equal(supply.next, 2);
    assert.equal(createVarSupply(7).next, 7);
  });

  await t.test("renderType is the canonical display spelling", () => {
    assert.equal(renderType(INT), "int");
    assert.equal(renderType(NEVER), "never");
    assert.equal(renderType(named("User")), "User");
    assert.equal(renderType(named("map", [STRING, INT])), "map[string, int]");
    assert.equal(renderType(optionalOf(INT)), "int?");
    assert.equal(renderType(optionalOf(optionalOf(INT))), "int??");
    assert.equal(renderType(unionOf([INT, STRING])), "int | string");
    assert.equal(renderType(fnOf([INT, STRING], BOOL)), "fn(int, string) -> bool");
    assert.equal(renderType(fnOf([], UNIT)), "fn() -> unit");
    assert.equal(renderType(tupleOf([INT, STRING])), "(int, string)");
    assert.equal(renderType(tupleOf([INT])), "(int,)");
    assert.equal(renderType(listOf(INT)), "list[int]");
    assert.equal(renderType(varOf(3)), "?3");
    assert.equal(renderType(varOf(0, "T")), "T");
    assert.equal(renderType(param("T")), "T");

    // Parentheses where the postfix ? or a union would otherwise read ambiguously.
    assert.equal(renderType(optionalOf(unionOf([INT, STRING]))), "(int | string)?");
    assert.equal(renderType(optionalOf(fnOf([INT], BOOL))), "(fn(int) -> bool)?");
    assert.equal(renderType(unionOf([fnOf([INT], BOOL), INT])), "(fn(int) -> bool) | int");
    assert.equal(renderType(unionOf([unionOf([INT, STRING]), BOOL])), "(int | string) | bool");

    // A hint changes what is printed, never what the type is.
    assert.notEqual(renderType(varOf(0, "T")), renderType(varOf(0, "U")));
    assert.equal(typeKey(varOf(0, "T")), typeKey(varOf(0, "U")));
    assert.equal(typeKey(varOf(0)), "var:0");
    assert.notEqual(typeKey(varOf(0)), typeKey(varOf(1)));
    assert.notEqual(typeKey(optionalOf(INT)), typeKey(INT));
  });

  await t.test("normalize gives the canonical form and is idempotent", () => {
    // Option[T] is T? and list[T] is the list node (LANG-020, LANG-013).
    assert.deepEqual(normalize(named("Option", [INT])), optionalOf(INT));
    assert.deepEqual(normalize(named("list", [INT])), listOf(INT));
    assert.deepEqual(normalize(named("Result", [INT, STRING])), named("Result", [INT, STRING]));

    // A union is flat, free of never, de-duplicated and ordered.
    assert.equal(renderType(normalize(unionOf([INT, NEVER]))), "int");
    assert.equal(renderType(normalize(unionOf([NEVER]))), "never");
    assert.equal(renderType(normalize(unionOf([INT, INT]))), "int");
    assert.equal(renderType(normalize(unionOf([STRING, INT]))), "int | string");
    assert.equal(
      renderType(normalize(unionOf([INT, unionOf([STRING, BOOL])]))),
      "bool | int | string",
    );
    // Two members that are the same type after normalization are one member.
    assert.equal(
      renderType(normalize(unionOf([named("Option", [INT]), optionalOf(INT)]))),
      "int?",
    );
    assert.equal(
      renderType(normalize(unionOf([named("list", [INT]), listOf(INT)]))),
      "list[int]",
    );

    // The canonical form is reached inside every component, not only at the top.
    assert.equal(
      renderType(normalize(listOf(named("Option", [named("list", [INT])])))),
      "list[list[int]?]",
    );
    assert.equal(
      renderType(normalize(fnOf([named("Option", [INT])], unionOf([STRING, NEVER])))),
      "fn(int?) -> string",
    );
    assert.equal(
      renderType(normalize(tupleOf([named("list", [INT]), optionalOf(INT)]))),
      "(list[int], int?)",
    );

    // Idempotence over every spelling fixture and every type a unify fixture mentions.
    const types: Type[] = spellingCases().map((entry) => entry.type);
    for (const entry of unifyCases()) types.push(entry.left, entry.right);
    for (const type of types) {
      const once = normalize(type);
      assert.deepEqual(normalize(once), once, `normalize is idempotent on ${renderType(type)}`);
      assert.equal(typeKey(normalize(once)), typeKey(once));
    }

    // The order of the members does not matter: the canonical form is the same.
    assert.equal(typeKey(normalize(unionOf([INT, STRING]))), typeKey(normalize(unionOf([STRING, INT]))));
  });

  await t.test("typesEqual compares canonical forms", () => {
    assert.ok(typesEqual(INT, prim("int")));
    assert.ok(typesEqual(named("Option", [INT]), optionalOf(INT)));
    assert.ok(typesEqual(named("list", [INT]), listOf(INT)));
    assert.ok(typesEqual(unionOf([INT, STRING]), unionOf([STRING, INT])));
    assert.ok(typesEqual(unionOf([INT, NEVER]), INT));
    assert.ok(typesEqual(varOf(0, "T"), varOf(0, "U")));
    assert.equal(typesEqual(INT, STRING), false);
    assert.equal(typesEqual(optionalOf(INT), INT), false);
    assert.equal(typesEqual(varOf(0), varOf(1)), false);
    assert.equal(typesEqual(param("T"), param("U")), false);
    assert.equal(typesEqual(param("T"), varOf(0, "T")), false);
    assert.equal(typesEqual(fnOf([INT], BOOL), fnOf([INT], BOOL)), true);
    assert.equal(typesEqual(fnOf([INT], BOOL), fnOf([INT], STRING)), false);
  });

  await t.test("substitution applies, resolves chains and finds free variables", () => {
    const s = substOf([
      [0, STRING],
      [1, INT],
    ]);
    assert.equal(renderType(resolve(t0, s)), "string");
    assert.equal(renderType(resolve(t1, s)), "int");
    assert.equal(renderType(resolve(varOf(9), s)), "?9");

    // A chain of variables resolves to the end of the chain.
    const chain = substOf([
      [0, t1],
      [1, INT],
    ]);
    assert.equal(renderType(resolve(t0, chain)), "int");
    // A cycle built outside this module cannot hang the resolver.
    const cyclic = substOf([
      [0, t1],
      [1, t0],
    ]);
    assert.equal(resolve(t0, cyclic).kind, "var");

    // Applying a substitution goes all the way down and normalizes what comes out.
    assert.equal(renderType(substitute(listOf(t0), s)), "list[string]");
    assert.equal(renderType(substitute(fnOf([t0], t1), s)), "fn(string) -> int");
    assert.equal(renderType(substitute(unionOf([INT, t0]), s)), "int | string");
    assert.equal(renderType(substitute(optionalOf(t0), s)), "string?");
    assert.equal(renderType(substitute(named("map", [t0, t1]), s)), "map[string, int]");
    assert.equal(renderType(substitute(tupleOf([t0, t1]), s)), "(string, int)");
    // Substituting never into a union drops that member, so the result is normalized.
    assert.equal(renderType(substitute(unionOf([INT, t0]), substOf([[0, NEVER]]))), "int");
    // An unbound variable is left alone, and an empty substitution changes nothing.
    assert.equal(renderType(substitute(varOf(9), s)), "?9");
    assert.deepEqual(substitute(listOf(INT), EMPTY_SUBSTITUTION), listOf(INT));

    // Free variables are ascending, without repeats.
    assert.deepEqual(freeVars(varOf(3)), [3]);
    assert.deepEqual(freeVars(fnOf([varOf(2), varOf(0)], varOf(2))), [0, 2]);
    assert.deepEqual(freeVars(named("map", [varOf(1), INT])), [1]);
    assert.deepEqual(freeVars(INT), []);
    assert.deepEqual(freeVars(unionOf([varOf(4), listOf(varOf(2))])), [2, 4]);

    // occursIn is the structural check the unifier calls.
    assert.equal(occursIn(varOf(0), 0), true);
    assert.equal(occursIn(optionalOf(varOf(0)), 0), true);
    assert.equal(occursIn(listOf(varOf(1)), 0), false);
    assert.equal(occursIn(fnOf([INT], varOf(0)), 0), true);
    assert.equal(occursIn(tupleOf([varOf(0)]), 0), true);
    assert.equal(occursIn(named("Box", [varOf(0)]), 0), true);
    assert.equal(occursIn(INT, 0), false);

    // Extending a substitution returns a new map and leaves the old one alone.
    const base = substOf([[0, INT]]);
    const extended = extendSubstitution(base, 1, STRING);
    assert.equal(base.size, 1);
    assert.deepEqual(
      bindingsOf(extended).map(([id]) => id),
      [0, 1],
    );
    assert.deepEqual(
      bindingsOf(substOf([
        [2, INT],
        [0, STRING],
      ])).map(([id]) => id),
      [0, 2],
      "bindingsOf is sorted by id",
    );
  });

  await t.test("unify succeeds on matching types and binds type variables", () => {
    // Matching types: no bindings.
    for (const [left, right] of [
      [INT, INT],
      [STRING, STRING],
      [named("User"), named("User")],
      [named("map", [STRING, INT]), named("map", [STRING, INT])],
      [optionalOf(INT), optionalOf(INT)],
      [fnOf([INT, STRING], BOOL), fnOf([INT, STRING], BOOL)],
      [tupleOf([INT, STRING]), tupleOf([INT, STRING])],
      [listOf(INT), listOf(INT)],
      [param("T"), param("T")],
    ] as readonly (readonly [Type, Type])[]) {
      const result = unify(left, right);
      assert.equal(result.ok, true, `${renderType(left)} unifies with ${renderType(right)}`);
      assert.equal(substitutionOf(result).size, 0);
    }

    // A variable binds to a concrete type, on either side.
    assert.deepEqual(bindingsOf(substitutionOf(unify(t0, INT))), [[0, INT]]);
    assert.deepEqual(bindingsOf(substitutionOf(unify(INT, t0))), [[0, INT]]);
    // A variable unifies with itself without binding.
    assert.equal(substitutionOf(unify(t0, varOf(0, "T"))).size, 0);
    // Two variables bind one to the other.
    assert.deepEqual(bindingsOf(substitutionOf(unify(t0, t1))), [[0, t1]]);
    // A variable binds to a compound type.
    const fn = fnOf([INT], BOOL);
    assert.deepEqual(bindingsOf(substitutionOf(unify(t0, fn))), [[0, fn]]);

    // Bindings are threaded through the components: a call signature against its arguments.
    const signature = fnOf([t0, listOf(t1)], named("Result", [t0, STRING]));
    const call = fnOf([INT, listOf(BOOL)], named("Result", [INT, STRING]));
    const callResult = unify(signature, call);
    assert.deepEqual(bindingsOf(substitutionOf(callResult)), [
      [0, INT],
      [1, BOOL],
    ]);

    // A variable bound once is not re-bound to something else.
    const twice = unifyAll([
      [t0, INT],
      [t0, INT],
    ]);
    assert.deepEqual(bindingsOf(substitutionOf(twice)), [[0, INT]]);
    const conflict = errorOf(
      unifyAll([
        [t0, INT],
        [t0, STRING],
      ]),
    );
    assert.equal(conflict.kind, "mismatch");
    assert.equal(conflict.reason, "int is not string");

    // unifyAll keeps the substitution of the pairs that did match and stops at the first
    // failure.
    const partial = unifyAll([
      [t0, STRING],
      [t1, listOf(INT)],
    ]);
    assert.deepEqual(bindingsOf(substitutionOf(partial)), [
      [0, STRING],
      [1, listOf(INT)],
    ]);
    // An empty list of pairs is trivially satisfied.
    assert.equal(substitutionOf(unifyAll([])).size, 0);
  });

  await t.test("a mismatch fails with a typed error that says what differs and where", () => {
    const error = errorOf(unify(INT, STRING));
    assert.equal(error.kind, "mismatch");
    assert.deepEqual(error.left, INT, "the left type is what the value has");
    assert.deepEqual(error.right, STRING, "the right type is what the position wants");
    assert.equal(error.reason, "int is not string");
    assert.equal(error.path.length, 0);
    assert.equal(error.pathText, ROOT_PATH_TEXT);
    assert.equal(error.message, "type mismatch: int is not string");
    assert.equal(formatUnifyError(error), error.message);

    // No implicit widening: int is not float (LANG-015).
    assert.equal(errorOf(unify(INT, FLOAT)).reason, "int is not float");
    // Different kinds.
    assert.equal(errorOf(unify(INT, named("User"))).reason, "int is not User");
    assert.equal(errorOf(unify(named("User"), STRING)).reason, "User is not string");
    assert.equal(errorOf(unify(optionalOf(INT), INT)).reason, "int? is not int");

    // Named types: the name and the arity must match.
    assert.equal(errorOf(unify(named("User"), named("Post"))).reason, "User is not Post");
    assert.equal(
      errorOf(unify(named("map", [STRING, INT]), named("map", [STRING]))).reason,
      "map[string, int] is not map[string]",
    );

    // The path says which part of the type the mismatch is in.
    const arg = errorOf(
      unify(named("map", [STRING, INT]), named("map", [STRING, BOOL])),
    );
    assert.equal(arg.reason, "int is not bool");
    assert.equal(arg.pathText, "type argument 1 of map[string, int]");
    assert.equal(arg.message, "type mismatch: int is not bool (at type argument 1 of map[string, int])");
    assert.deepEqual(
      arg.path.map((step) => [step.kind, step.index]),
      [["arg", 1]],
    );
    assert.deepEqual(arg.path[0]?.parent, named("map", [STRING, INT]));

    const paramStep = errorOf(
      unify(fnOf([INT, STRING], BOOL), fnOf([INT, INT], BOOL)),
    );
    assert.equal(paramStep.reason, "string is not int");
    assert.equal(paramStep.pathText, "parameter 2 of fn(int, string) -> bool");

    const resultStep = errorOf(unify(fnOf([INT], INT), fnOf([INT], STRING)));
    assert.equal(resultStep.pathText, "result of fn(int) -> int");
    assert.equal(resultStep.reason, "int is not string");

    const elementStep = errorOf(unify(tupleOf([INT, STRING]), tupleOf([INT, BOOL])));
    assert.equal(elementStep.pathText, "element 1 of (int, string)");
    assert.equal(elementStep.reason, "string is not bool");

    const listStep = errorOf(unify(listOf(INT), listOf(STRING)));
    assert.equal(listStep.pathText, "element type of list[int]");
    assert.equal(listStep.reason, "int is not string");

    const optionalStep = errorOf(unify(optionalOf(INT), optionalOf(STRING)));
    assert.equal(optionalStep.pathText, "inner type of int?");
    assert.equal(optionalStep.reason, "int is not string");

    // A path runs from the outside in, one label per step.
    const deep = errorOf(
      unify(
        fnOf([listOf(optionalOf(INT))], UNIT),
        fnOf([listOf(optionalOf(STRING))], UNIT),
      ),
    );
    assert.equal(
      renderPath(deep.path),
      "parameter 1 of fn(list[int?]) -> unit → element type of list[int?] → inner type of int?",
    );
    assert.equal(deep.pathText, renderPath(deep.path));
    assert.deepEqual(
      deep.path.map((step) => step.kind),
      ["param", "listElement", "optional"],
    );
    assert.deepEqual(
      deep.path.map((step) => step.index),
      [0, null, null],
    );
    assert.equal(deep.left.kind, "prim");
    assert.equal(deep.right.kind, "prim");

    // The arity of a function type and of a tuple is checked before any part is compared.
    assert.equal(
      errorOf(unify(fnOf([INT], UNIT), fnOf([INT, STRING], UNIT))).reason,
      "fn(int) -> unit is not fn(int, string) -> unit",
    );
    assert.equal(
      errorOf(unify(tupleOf([INT, STRING]), tupleOf([INT]))).reason,
      "(int, string) is not (int,)",
    );
    assert.equal(
      errorOf(unify(tupleOf([INT, STRING]), tupleOf([INT]))).pathText,
      ROOT_PATH_TEXT,
    );

    // A rigid parameter unifies with nothing but a parameter of the same name.
    assert.equal(errorOf(unify(param("T"), param("U"))).reason, "T is not U");
    assert.equal(errorOf(unify(param("T"), INT)).reason, "T is not int");
  });

  await t.test("the occurs check rejects an infinite type", () => {
    const direct = errorOf(unify(t0, optionalOf(t0)));
    assert.equal(direct.kind, "occurs");
    assert.equal(direct.reason, "type variable ?0 occurs in ?0?");
    assert.equal(direct.pathText, ROOT_PATH_TEXT);
    assert.equal(direct.message, "occurs check failed: type variable ?0 occurs in ?0?");
    assert.deepEqual(direct.left, t0);
    assert.deepEqual(direct.right, optionalOf(t0));

    // The check works on the other side and inside a compound type.
    assert.equal(errorOf(unify(optionalOf(t0), t0)).kind, "occurs");
    assert.equal(errorOf(unify(t0, listOf(t0))).reason, "type variable ?0 occurs in list[?0]");
    assert.equal(errorOf(unify(t0, tupleOf([INT, t0]))).kind, "occurs");
    assert.equal(errorOf(unify(t0, fnOf([t0], BOOL))).kind, "occurs");
    assert.equal(errorOf(unify(t0, named("Box", [t0]))).kind, "occurs");

    // The hint is what the message calls the variable.
    const hinted = errorOf(unify(varOf(5, "T"), optionalOf(varOf(5, "T"))));
    assert.equal(hinted.reason, "type variable T occurs in T?");

    // A variable occurs through the substitution too: ?0 cannot become list[?0] by way of ?1.
    const through = errorOf(
      unify(t0, t1, substOf([[1, listOf(t0)]])),
    );
    assert.equal(through.kind, "occurs");
    assert.equal(through.reason, "type variable ?0 occurs in list[?0]");

    // A different variable in the same position is fine: it is not a cycle.
    const fine = unify(t0, listOf(t1));
    assert.deepEqual(bindingsOf(substitutionOf(fine)), [[0, listOf(t1)]]);
  });

  await t.test("unions and optionals unify as the reference says", () => {
    // A union matches the same members in any order.
    assert.equal(unify(unionOf([INT, STRING]), unionOf([STRING, INT])).ok, true);
    assert.equal(unify(unionOf([INT, STRING, BOOL]), unionOf([BOOL, INT, STRING])).ok, true);
    // A union does not match one of its members, and its arity is part of the type.
    assert.equal(errorOf(unify(unionOf([INT, STRING]), INT)).reason, "int | string is not int");
    assert.equal(
      errorOf(unify(unionOf([INT, STRING]), unionOf([INT, STRING, BOOL]))).reason,
      "int | string is not bool | int | string",
    );
    // A member that differs is named by its position in the canonical order.
    const memberError = errorOf(unify(unionOf([INT, STRING]), unionOf([INT, BOOL])));
    assert.equal(memberError.pathText, "member 0 of int | string");
    assert.equal(memberError.reason, "int is not bool");

    // Members are matched one to one, so a variable can be bound by reordering.
    const reordered = unify(
      unionOf([varOf(0, "A"), STRING]),
      unionOf([INT, varOf(1, "B")]),
    );
    assert.deepEqual(bindingsOf(substitutionOf(reordered)), [
      [0, INT],
      [1, STRING],
    ]);

    // A variable member does not rescue a union: no matching leaves every member unbound.
    const noMatch = errorOf(unify(unionOf([INT, t0]), unionOf([STRING, BOOL])));
    assert.equal(noMatch.kind, "mismatch");
    assert.equal(noMatch.pathText, "member 0 of int | ?0");
    assert.equal(noMatch.reason, "int is not bool");

    // A branch of type never is compatible with every other branch (LANG-029).
    assert.equal(unify(NEVER, INT).ok, true);
    assert.equal(unify(INT, NEVER).ok, true);
    assert.equal(unify(NEVER, fnOf([INT], BOOL)).ok, true);
    assert.equal(substitutionOf(unify(NEVER, INT)).size, 0);
    // never is dropped from a union, so `int | never` is int.
    assert.equal(unify(unionOf([INT, NEVER]), INT).ok, true);
    // A variable may be bound to never.
    assert.deepEqual(bindingsOf(substitutionOf(unify(t0, NEVER))), [[0, NEVER]]);

    // T? is sugar for Option[T]: the two are the same type.
    assert.equal(unify(named("Option", [INT]), optionalOf(INT)).ok, true);
    assert.equal(unify(optionalOf(INT), named("Option", [INT])).ok, true);
    // An optional does not unify with its inner type: reading it needs ?? or match (LANG-020).
    assert.equal(errorOf(unify(optionalOf(INT), INT)).reason, "int? is not int");
    // The inner type unifies and binds the variable inside.
    assert.deepEqual(
      bindingsOf(substitutionOf(unify(optionalOf(t0), optionalOf(STRING)))),
      [[0, STRING]],
    );
    // A union of optionals matches in any order, and int? is not int | unit.
    assert.equal(
      unify(unionOf([optionalOf(INT), STRING]), unionOf([STRING, optionalOf(INT)])).ok,
      true,
    );
    assert.equal(errorOf(unify(optionalOf(INT), unionOf([INT, UNIT]))).kind, "mismatch");

    // list[int] and the named spelling are the same list.
    assert.equal(unify(named("list", [INT]), listOf(INT)).ok, true);
  });

  await t.test("unify is deterministic and pure", () => {
    // The same call gives the same result twice, for every fixture case.
    for (const entry of unifyCases()) {
      const substitution = substOf(entry.substitution);
      const first = unify(entry.left, entry.right, substitution);
      const second = unify(entry.left, entry.right, substitution);
      assert.deepEqual(second, first, `unify is deterministic for '${entry.name}'`);
      assert.equal(JSON.stringify(second), JSON.stringify(first));
      if (!first.ok) {
        assert.deepEqual(second.ok ? [] : second.error.path, first.error.path);
      }
    }

    // Nothing the caller passed in is changed: not the substitution, not the types.
    const incoming = substOf([[7, STRING]]);
    const incomingBefore = JSON.stringify(bindingsOf(incoming));
    const leftType = listOf(t0);
    const rightType = listOf(STRING);
    const leftBefore = JSON.stringify(leftType);
    const rightBefore = JSON.stringify(rightType);
    const result = unify(leftType, rightType, incoming);
    assert.equal(result.ok, true);
    assert.equal(JSON.stringify(bindingsOf(incoming)), incomingBefore);
    assert.equal(incoming.size, 1);
    assert.equal(JSON.stringify(leftType), leftBefore);
    assert.equal(JSON.stringify(rightType), rightBefore);
    // The substitution the caller passed in is not the one the result carries.
    if (result.ok) assert.notEqual(result.substitution, incoming);

    // A failed attempt leaves the caller's substitution alone as well, and hands back a
    // substitution that holds only what was already there.
    const beforeFailure = substOf([[0, INT]]);
    const failure = errorOf(unify(t0, STRING, beforeFailure));
    assert.equal(failure.kind, "mismatch");
    assert.equal(failure.reason, "int is not string");
    assert.deepEqual(bindingsOf(beforeFailure), [[0, INT]]);
    // The failure reports the types after the substitution, not the variables as written.
    assert.deepEqual(failure.left, INT);
    assert.deepEqual(failure.right, STRING);

    // The order of the two arguments decides the message, not the verdict: a mismatch stays a
    // mismatch, with the two sides swapped.
    const forward = errorOf(unify(INT, STRING));
    const backward = errorOf(unify(STRING, INT));
    assert.equal(forward.kind, backward.kind);
    assert.equal(backward.reason, "string is not int");
    assert.deepEqual(backward.left, STRING);
    assert.deepEqual(backward.right, INT);

    // The rendering and the canonical key do not depend on the order members were given in.
    assert.equal(renderType(normalize(unionOf([BOOL, INT, STRING]))), renderType(normalize(unionOf([STRING, BOOL, INT]))));
    assert.equal(typeKey(normalize(unionOf([BOOL, INT]))), typeKey(normalize(unionOf([INT, BOOL]))));
  });

  await t.test("isType accepts the types and rejects what is not a type", () => {
    for (const entry of spellingCases()) assert.equal(isType(entry.type), true, entry.name);
    assert.equal(isType(INT), true);
    assert.equal(isType(null), false);
    assert.equal(isType("int"), false);
    assert.equal(isType({ kind: "prim", name: "bigint" }), false);
    assert.equal(isType({ kind: "named", name: "User", args: "int" }), false);
    assert.equal(isType({ kind: "optional", inner: { kind: "nope" } }), false);
    assert.equal(isType({ kind: "var", id: -1, hint: null }), false);
    assert.equal(isType({ kind: "var", id: 0 }), false, "a variable needs its hint field");
    assert.equal(isType({ kind: "union", members: [] }), false);
    assert.equal(isType({ kind: "list" }), false);
    assert.equal(isType({ kind: "fn", params: [], result: INT }), true);
    assert.equal(isType({ kind: "tuple", elements: [] }), true);
    assert.equal(isType({ kind: "wat" }), false);
  });
});

// ---- the fixtures --------------------------------------------------------------------------

test("types: the fixture spellings render and normalize as recorded", () => {
  const cases = spellingCases();
  assert.ok(cases.length >= 30, "the spelling fixtures cover every kind");
  for (const entry of cases) {
    assert.equal(renderType(entry.type), entry.rendered, `render of '${entry.name}'`);
    if (entry.normalized !== undefined) {
      assert.equal(renderType(normalize(entry.type)), entry.normalized, `normalize of '${entry.name}'`);
    }
  }
  // Every type kind appears in the fixtures.
  const kinds = new Set(cases.flatMap((entry) => collectKinds(entry.type)));
  for (const kind of TYPE_KINDS) {
    assert.ok(kinds.has(kind), `the spelling fixtures cover the '${kind}' kind`);
  }
});

test("types: the fixture unify cases agree with the recorded results", () => {
  const cases = unifyCases();
  assert.ok(cases.length >= 40, "the unify fixtures cover the rules");
  for (const entry of cases) {
    const substitution = substOf(entry.substitution);
    const result = unify(entry.left, entry.right, substitution);
    if (entry.ok) {
      assert.equal(result.ok, true, `'${entry.name}' should unify: ${describe(result)}`);
      assert.deepEqual(
        bindingsOf(substitutionOf(result)),
        entry.bindings ?? [],
        `bindings of '${entry.name}'`,
      );
      assert.equal(entry.error, undefined, `'${entry.name}' records no error`);
    } else {
      assert.equal(result.ok, false, `'${entry.name}' should not unify`);
      const error = errorOf(result);
      const expected = entry.error;
      assert.ok(expected !== undefined, `'${entry.name}' records the expected error`);
      assert.equal(error.kind, expected.kind, `kind of '${entry.name}'`);
      assert.equal(error.pathText, expected.path, `path of '${entry.name}'`);
      assert.equal(error.reason, expected.reason, `reason of '${entry.name}'`);
      // The message carries both the reason and the path.
      assert.ok(error.message.includes(error.reason), `message of '${entry.name}' names the reason`);
      if (error.pathText === ROOT_PATH_TEXT) {
        // A failure at the top level has no "at ..." clause to add.
        assert.equal(
          error.message,
          `${error.kind === "occurs" ? "occurs check failed" : "type mismatch"}: ${error.reason}`,
        );
      } else {
        assert.ok(error.message.includes(error.pathText), `message of '${entry.name}' names the path`);
      }
    }
  }
});

function describe(result: UnifyResult): string {
  return result.ok ? "ok" : result.error.message;
}

function collectKinds(type: Type): readonly Type["kind"][] {
  switch (type.kind) {
    case "named":
      return [type.kind, ...type.args.flatMap(collectKinds)];
    case "optional":
      return [type.kind, ...collectKinds(type.inner)];
    case "list":
      return [type.kind, ...collectKinds(type.element)];
    case "union":
      return [type.kind, ...type.members.flatMap(collectKinds)];
    case "fn":
      return [type.kind, ...type.params.flatMap(collectKinds), ...collectKinds(type.result)];
    case "tuple":
      return [type.kind, ...type.elements.flatMap(collectKinds)];
    default:
      return [type.kind];
  }
}
