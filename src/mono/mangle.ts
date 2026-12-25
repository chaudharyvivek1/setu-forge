/** Setu compiler — mangled names for monomorphised copies (WP-055, PASS-019).
 *
 * PASS-019 produces "one concrete copy per distinct type-argument combination", and a copy needs
 * a name of its own: `id[int]` becomes `id$int` and `map[string, int]` becomes `map$string$int`.
 * This module is the one place that spells a copy's name, so the pass, its snapshot and the
 * backends agree on it.
 *
 * The name is `base` and then one `$`-separated segment per type argument:
 *
 *     mangleName("id", [int])            ->  id$int
 *     mangleName("map", [string, int])   ->  map$string$int
 *     mangleName("Box", [list[int]])     ->  Box$_l_int
 *     mangleName("pair", [Pair[int, int]]) -> pair$Pair_2_int_int
 *
 * A type argument that is not a primitive needs one segment of its own, so `mangleType` encodes a
 * type as a single atom. The encoding is *injective*: two different types never share an atom,
 * which is what makes two different copies never share a name. A collision here would silently
 * give two instantiations one body, so the encoding is built to be read back:
 *
 *     int  float  string  bool  bytes  unit      a primitive is its own name
 *     never                                      the bottom type (LANG-029)
 *     Name_n_a1_..._an                           a named type and its arity n, then each argument
 *     _l_T                                       list[T]
 *     _o_T                                       T?  (Option[T] normalizes to this, LANG-020)
 *     _tn_a1_..._an                              an n-tuple (LANG-011)
 *     _nn_m1_..._mn                              an n-member union (LANG-021)
 *     _fn_p1_..._pn_r_R                          fn(p1, ..., pn) -> R
 *     _p_Name                                    a rigid type parameter (LANG-017)
 *     _v3                                        a unification variable, by id
 *
 * Every name inside an atom is escaped first (`escapeName`), so the characters the encoding uses
 * as punctuation — `_`, `$` and `.` — can never appear unescaped inside a name: `_` becomes `_u`,
 * `$` becomes `_d` and `.` becomes `_p`. An escaped name therefore never has a bare `_l`, `_o`,
 * `_t`, `_n`, `_f` or `_v` in it, which is what keeps a named type from being read as a list, and
 * the arity keeps `Pair[int, int]` (`Pair_2_int_int`) from being read as `Pair` with one
 * argument (`Pair_1_int_int`).
 *
 * A `$` is not a Setu identifier character (`E1017`: "Identifier contains an invalid character"),
 * so a mangled name can never collide with a name the program wrote.
 *
 * Plan: PASS-019 (monomorphiser), LANG-011, LANG-015, LANG-017, LANG-020, LANG-021, GRAM-007,
 * WP-055.
 */

import type { Type } from "../types/types.js";

/** The separator between the declaration name and each type argument. */
export const MANGLED_NAME_SEPARATOR = "$";

/** Escape a declaration or type name so it can sit inside a mangled name.
 *
 * `_` becomes `_u`, `$` becomes `_d` and `.` becomes `_p` (a qualified name such as `Map.Entry`
 * keeps its dots as `_p`). Every other character is copied. The mapping is injective: `_u`, `_d`
 * and `_p` are the only way a `_` appears, and each is followed by the letter it stands for. */
export function escapeName(name: string): string {
  let out = "";
  for (const ch of name) {
    if (ch === "_") out += "_u";
    else if (ch === "$") out += "_d";
    else if (ch === ".") out += "_p";
    else out += ch;
  }
  return out;
}

/** One atom: a tag, then the parts joined by `_`; a tag with no parts is the tag alone. */
function atom(tag: string, parts: readonly string[]): string {
  return parts.length === 0 ? tag : `${tag}_${parts.join("_")}`;
}

/** Encode a type as one atom of a mangled name (see the module comment for the grammar).
 *
 * The atom contains no `$`, so it is one segment of a mangled name and nothing more. The type is
 * encoded as written: the pass normalizes a type argument before it mangles it, so `Option[T]`
 * arrives here as `T?` (`_o_...`) and `list[T]` as the `list` node (`_l_...`). */
export function mangleType(t: Type): string {
  switch (t.kind) {
    case "prim":
      return t.name;
    case "never":
      return "never";
    case "param":
      return `_p_${escapeName(t.name)}`;
    case "var":
      return `_v${t.id}`;
    case "named": {
      const args = t.args.map(mangleType);
      return atom(`${escapeName(t.name)}_${args.length}`, args);
    }
    case "list":
      return `_l_${mangleType(t.element)}`;
    case "optional":
      return `_o_${mangleType(t.inner)}`;
    case "tuple":
      return atom(`_t${t.elements.length}`, t.elements.map(mangleType));
    case "union":
      return atom(`_n${t.members.length}`, t.members.map(mangleType));
    case "fn":
      return atom(`_f${t.params.length}`, [...t.params.map(mangleType), "_r", mangleType(t.result)]);
  }
}

/** The name of the concrete copy of `base` at `typeArgs`: `id$int`, `map$string$int`.
 *
 * With no type arguments the name is the declaration's own (escaped) name, which is what a
 * generic declaration with no type parameters keeps. */
export function mangleName(base: string, typeArgs: readonly Type[]): string {
  const head = escapeName(base);
  if (typeArgs.length === 0) return head;
  return [head, ...typeArgs.map(mangleType)].join(MANGLED_NAME_SEPARATOR);
}

/** The name a type is matched by when an impl is looked up, or `null` when it has no single name.
 *
 * A named type is its own name, a primitive its own name, `list[T]` is `list` and `T?` is
 * `Option` — the same mapping `typeNameOf` in `src/traits/table.ts` makes for the AST's types,
 * here for the types of `src/types/types.ts`. A union, a tuple, a function type, the bottom type
 * and a type parameter have no name an impl can be matched by, so the answer is `null`. */
export function monoTypeName(t: Type): string | null {
  switch (t.kind) {
    case "prim":
      return t.name;
    case "named":
      return t.name;
    case "list":
      return "list";
    case "optional":
      return "Option";
    case "never":
    case "union":
    case "fn":
    case "tuple":
    case "var":
    case "param":
      return null;
  }
}
