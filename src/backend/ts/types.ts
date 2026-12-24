/** Setu compiler — the TypeScript backend's type emission (WP-039).
 *
 * One Setu type in, one TypeScript type out. This module is the type half of the TypeScript
 * backend, apart from the module emitter (`emit.ts`), so that the type mapping can be read,
 * tested and called on its own: `emitTsType(type)` renders one `HirType` as TypeScript source
 * text and returns the diagnostics the rendering reported, and `TsTypeWriter` is the same
 * rendering bound to the caller's diagnostic sink (the module emitter owns one).
 *
 * ## The mapping
 *
 *   int, float        number
 *   string            string
 *   bool              boolean
 *   bytes             number      (the JS backend's byte literal emits a number too)
 *   unit              void
 *   T?                Option<T>
 *   A | B             A | B       (a function type on either side is parenthesised)
 *   fn(A, B) -> C     (p0: A, p1: B) => C
 *   Option<T>         Option<T>
 *   Result<T, E>      Result<T, E>
 *   list<T>, queue<T> Array<T>
 *   map<K, V>         Map<K, V>
 *   set<T>            Set<T>
 *   anything else     the Setu name it is — a struct, an enum, a type alias or a type parameter
 *                     — applied to its type arguments: `Box<T>`, `Either<L, R>`
 *
 * The names are the ones the emitted module itself declares: a struct is an `interface` plus a
 * factory of the same name, an enum is a `type` (a discriminated union) plus a namespace of the
 * same name, and `Option`/`Result` are the two type aliases the runtime shim declares. A type
 * name that the emitted module does not declare is written through unchanged, and the TypeScript
 * compiler is what reports it (`TS2304`) — the type writer keeps no symbol table.
 *
 * ## What is reported
 *
 * `E8959` when a built-in type constructor is applied to a number of type arguments it does not
 * have: `Option<int, string>`, `Result<int>`, `list<int, string>`. The type is then written as
 * `unknown`, which type-checks in any position, so one wrong application does not cascade into a
 * screenful of TypeScript errors. A user type applied to any number of arguments is written
 * through as written: the writer does not know how many parameters the declaration has.
 *
 * Plan: BACK-002 (TypeScript backend), WP-039.
 */

import type { Diagnostic, Span } from "../../frontend/token.js";
import type { HirType, HirTypeRef } from "../../hir/hir.js";
import { TS_BACKEND_DIAGNOSTIC_RECORDS, type TsBackendDiagnosticCode } from "./diagnostics.js";

/** The primitive types (LANG-015) and the TypeScript type each is written as. */
export const PRIMITIVE_TYPES: Readonly<Record<string, string>> = Object.freeze({
  int: "number",
  float: "number",
  string: "string",
  bool: "boolean",
  bytes: "number",
  unit: "void",
});

/** The built-in type constructors, with the arity the target has for each and the TypeScript
 *  type name they are written as. A constructor applied to another arity is E8959. */
export interface TypeConstructor {
  readonly arity: number;
  readonly ts: string;
}

/** The built-in type constructors. `List`, `Map` and `Set` are the capitalised spellings the
 *  grammar also accepts; the lower-case ones are the ones the plan's type names use. */
export const TYPE_CONSTRUCTORS: Readonly<Record<string, TypeConstructor>> = Object.freeze({
  Option: { arity: 1, ts: "Option" },
  Result: { arity: 2, ts: "Result" },
  list: { arity: 1, ts: "Array" },
  List: { arity: 1, ts: "Array" },
  map: { arity: 2, ts: "Map" },
  Map: { arity: 2, ts: "Map" },
  set: { arity: 1, ts: "Set" },
  Set: { arity: 1, ts: "Set" },
  queue: { arity: 1, ts: "Array" },
  deque: { arity: 1, ts: "Array" },
});

/** The type text of a type constructor applied to the wrong number of arguments: a type that
 *  fits anywhere, so the E8959 does not turn into a cascade of TypeScript errors. */
export const UNKNOWN_TYPE = "unknown";

/** Where a type writer sends the diagnostics it reports. The module emitter passes its own
 *  `report`; `emitTsType` collects them. */
export type TsTypeReport = (code: TsBackendDiagnosticCode, span: Span, detail: string) => void;

/** The result of rendering one type: the TypeScript type text and the diagnostics it reported. */
export interface TsTypeEmission {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

/** The type writer: one `HirType` as TypeScript source text, one diagnostic sink.
 *
 * Stateless between calls — the same type always gives the same text and the same diagnostics —
 * so one writer can render a whole module. */
export class TsTypeWriter {
  constructor(private readonly report: TsTypeReport) {}

  /** A Setu type as TypeScript source.
   *
   * Every type the HIR carries reaches the emitted text: the primitives are mapped (see
   * `PRIMITIVE_TYPES`), `T?` is `Option<T>`, a union is a union, a function type is a function
   * type, the built-in constructors are applied, and any other name is written through as the
   * Setu name it is (a struct, an enum, an alias, a type parameter). */
  text(type: HirType): string {
    switch (type.kind) {
      case "typeRef":
        return this.typeRef(type);
      case "typeUnion": {
        const left = this.unionSide(type.left);
        const right = this.unionSide(type.right);
        return `${left} | ${right}`;
      }
      case "typeOptional":
        return `Option<${this.text(type.inner)}>`;
      case "fnType": {
        const params = type.params.map((param, i) => `p${i}: ${this.text(param)}`).join(", ");
        return `(${params}) => ${this.text(type.result)}`;
      }
    }
  }

  /** One side of a union: a function type needs parentheses inside a union, because `A => B | C`
   *  would read as a function returning `B | C`. */
  private unionSide(type: HirType): string {
    const text = this.text(type);
    return type.kind === "fnType" ? `(${text})` : text;
  }

  private typeRef(type: HirTypeRef): string {
    const primitive = PRIMITIVE_TYPES[type.name];
    if (primitive !== undefined) return primitive;
    const args = type.args.map((arg) => this.text(arg));
    const ctor = TYPE_CONSTRUCTORS[type.name];
    if (ctor !== undefined) {
      if (args.length !== ctor.arity) {
        this.report(
          "E8959",
          type.span,
          `type '${type.name}' applied to ${args.length} type argument(s)`,
        );
        return UNKNOWN_TYPE;
      }
      return `${ctor.ts}<${args.join(", ")}>`;
    }
    return args.length === 0 ? type.name : `${type.name}<${args.join(", ")}>`;
  }
}

/** Render one Setu type as TypeScript source text, with the diagnostics the rendering reported.
 *
 * Pure: the same type always gives the same text and the same diagnostics, and nothing is
 * emitted to disk. A type the writer can express gives `diagnostics: []`; the only diagnostic it
 * reports today is E8959, a built-in type constructor applied to the wrong number of type
 * arguments. */
export function emitTsType(type: HirType): TsTypeEmission {
  const diagnostics: Diagnostic[] = [];
  const writer = new TsTypeWriter((code, span, detail) => {
    const record = TS_BACKEND_DIAGNOSTIC_RECORDS[code];
    diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  });
  const code = writer.text(type);
  return { code, diagnostics };
}
