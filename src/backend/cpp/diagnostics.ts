/** Setu compiler — the C++ backend's diagnostic records (WP-090).
 *
 * One record per code the C++ emitter reports: E9301-E9313. E93xx is the free block after the
 * ranges the other backends own (the TypeScript backend's E8951-E8961, the Python backend's
 * E8971-E8975, the Java backend's E8981-E8987 and the Go backend's E8991-E8997), and no other
 * module in the compiler uses it. Title, cause and fix follow the diagnostic style guide
 * (`docs/diagnostics/style-guide.md`): what is wrong, why, and what to do about it.
 *
 * The records live here, apart from the emitter, so that a later piece of the backend (a type
 * writer, a `match` writer) can share one table with `emit.ts` without importing it. `emit.ts`
 * re-exports both the code type and the table, so `CPP_BACKEND_DIAGNOSTIC_RECORDS` is the
 * emitter's public name for them too.
 *
 * Plan: BACK-008 (C++20 backend), WP-090.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the C++ emitter reports. */
export type CppBackendDiagnosticCode =
  | "E9301"
  | "E9302"
  | "E9303"
  | "E9304"
  | "E9305"
  | "E9306"
  | "E9307"
  | "E9308"
  | "E9309"
  | "E9310"
  | "E9311"
  | "E9312"
  | "E9313";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const CPP_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<CppBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9301: {
    code: "E9301",
    severity: "error",
    title: "Declaration not emitted by the C++ backend yet",
    cause:
      "The declaration is a kind the C++ backend does not emit: it emits functions, constants, structs, enums and type aliases. A trait, an impl, an agent and a task are left out.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E9302: {
    code: "E9302",
    severity: "error",
    title: "Construct not emitted by the C++ backend yet",
    cause:
      "The construct has no C++ form among the expressions and statements this backend covers. `try`, `catch` and `throw` are left out because the plan maps Setu exceptions to std::expected, and an `async fn` is left out because the async mapping is a later work package.",
    fix: "Rewrite the construct with the forms this backend emits — return `Result[T, E]` instead of throwing — or wait for the work package that covers it.",
  },
  E9303: {
    code: "E9303",
    severity: "error",
    title: "Import not mapped by the C++ backend",
    cause:
      "The standard library and the program modules are not lowered to C++ yet, so the import is kept as a comment only and the emitted file has no declaration for what it names.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps modules.",
  },
  E9304: {
    code: "E9304",
    severity: "error",
    title: "Operator has no C++ mapping",
    cause: "The operator is not one of the operators the C++ backend maps.",
    fix: "Use an operator from the precedence table that the C++ target maps: + - * / % == != < <= > >= and or, unary - !, and the assignments = += -=.",
  },
  E9305: {
    code: "E9305",
    severity: "error",
    title: "Name has no C++ form",
    cause:
      "The name is not a local binding, a function this module declares, a constant, a struct constructor, an enum variant, a lambda binding or a builtin the backend maps — or it is a method the backend does not map.",
    fix: "Declare the name in this module, or call a function the backend maps, and wait for the work package that maps the standard library.",
  },
  E9306: {
    code: "E9306",
    severity: "error",
    title: "Named argument dropped by the C++ backend",
    cause:
      "C++ has no named arguments, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E9307: {
    code: "E9307",
    severity: "error",
    title: "Pattern has no C++ form",
    cause:
      "The pattern is one the C++ backend cannot test: a tuple pattern, a list pattern, an or-pattern that binds a name, or a struct pattern whose field the struct does not declare. The arm is emitted inert so the file still compiles.",
    fix: "Rewrite the arm with a pattern the backend emits: a literal, a name, `_`, `Enum.Variant`, `Name { field }` or an or-pattern of literals.",
  },
  E9308: {
    code: "E9308",
    severity: "error",
    title: "Type has no C++ mapping",
    cause:
      "The type is a union (`A | B`), or it names a type this module does not declare and the backend does not know. It is written as the erased runtime value so the file still compiles.",
    fix: "Name a primitive (int, float, string, bool, bytes, unit), a constructor (Option, Result, list, map, set), or a struct or enum this module declares.",
  },
  E9309: {
    code: "E9309",
    severity: "error",
    title: "Parameter type not annotated",
    cause:
      "The parameter has no type annotation and C++ needs one for a function parameter. The parameter is written as the erased runtime value, so the function still compiles.",
    fix: "Annotate the parameter, for example `x: int`.",
  },
  E9310: {
    code: "E9310",
    severity: "error",
    title: "Generic parameter bound cannot be expressed in C++",
    cause:
      "The bound names a trait, and traits are not emitted as C++ concepts in this work package, so the bound is dropped from the template parameter.",
    fix: "Drop the bound, or wait for the work package that emits traits as concepts.",
  },
  E9311: {
    code: "E9311",
    severity: "error",
    title: "Type constructor applied to the wrong number of type arguments",
    cause:
      "The built-in type constructor does not have this arity: Option takes 1, Result takes 2, list and set take 1, map takes 2, and a primitive takes none.",
    fix: "Apply the type constructor to its own arity: Option[T], Result[T, E], list[T], map[K, V], set[T].",
  },
  E9312: {
    code: "E9312",
    severity: "error",
    title: "Struct field cannot be laid out by value",
    cause:
      "The struct reaches itself through this field — directly, or through other structs that contain it by value — and a C++ struct cannot contain itself by value.",
    fix: "Hold the value behind an indirection (for example `list[T]`) or break the cycle between the two structs.",
  },
  E9313: {
    code: "E9313",
    severity: "error",
    title: "Member access has no C++ form",
    cause:
      "The receiver's type is not a struct this module declares, so the backend cannot know whether the member is a field. The access goes through the runtime's `field` helper, which fails at run time.",
    fix: "Annotate the receiver with the struct's type, or wait for the work package that maps the standard library's methods.",
  },
};
