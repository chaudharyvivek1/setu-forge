/** Setu compiler — the monomorphiser's text form (WP-055, PASS-019).
 *
 * A deterministic rendering of what the pass produced: one line per copy, the body written the
 * way the source wrote it. It exists so a test can pin a run's whole output with one string
 * comparison, and so a reviewer can read the copies a run made.
 *
 * The rendering keeps the type arguments of a call (`id[int](x)`): the IR keeps them for
 * diagnostics (`docs/setu-plan/01-language/reference/generic-type.md`), and a copy that lost them
 * would hide which instantiation a body calls.
 *
 * Plan: PASS-019, WP-055.
 */

import { renderType, type Type } from "../types/types.js";
import type { MonoTerm } from "./ir.js";
import type { MonoFunction, MonomorphiseResult, MonoStruct } from "./monomorphise.js";

/** A type argument list as a call writes it: `[int]`, or nothing when there is none. */
function typeArgsText(typeArgs: readonly Type[]): string {
  return typeArgs.length === 0 ? "" : `[${typeArgs.map(renderType).join(", ")}]`;
}

/** A term as source-like text: `x`, `id[int](x)`, `let y: int = x; y`, `Box[int] { value: x }`. */
export function renderTerm(term: MonoTerm): string {
  switch (term.kind) {
    case "var":
      return term.name;
    case "lit":
      return term.value;
    case "let":
      return `let ${term.name}: ${renderType(term.type)} = ${renderTerm(term.value)}; ${renderTerm(term.body)}`;
    case "call":
      return `${term.callee}${typeArgsText(term.typeArgs)}(${term.args.map(renderTerm).join(", ")})`;
    case "structNew": {
      const fields = term.fields.map((field) => `${field.name}: ${renderTerm(field.value)}`).join(", ");
      return `${term.name}${typeArgsText(term.typeArgs)} {${fields === "" ? "" : ` ${fields} `}}`;
    }
  }
}

/** One concrete function, on one line: `fn id$int(x: int) -> int { x }`. */
export function renderMonoFunction(fn: MonoFunction): string {
  const params = fn.params.map((param) => `${param.name}: ${renderType(param.type)}`).join(", ");
  return `fn ${fn.name}(${params}) -> ${renderType(fn.result)} { ${renderTerm(fn.body)} }`;
}

/** One concrete struct, on one line: `struct Box$int { value: int }`. */
export function renderMonoStruct(struct: MonoStruct): string {
  const fields = struct.fields.map((field) => `${field.name}: ${renderType(field.type)}`).join(", ");
  return `struct ${struct.name} {${fields === "" ? "" : ` ${fields} `}}`;
}

/** A whole run as text: the functions, then the structs, then a line per diagnostic. The result
 *  is already sorted by the pass, so the same run always renders the same text. */
export function renderMonoProgram(result: MonomorphiseResult): string {
  const lines: string[] = [];
  for (const fn of result.functions) lines.push(renderMonoFunction(fn));
  for (const struct of result.structs) lines.push(renderMonoStruct(struct));
  for (const diagnostic of result.diagnostics) {
    lines.push(`${diagnostic.code} [${diagnostic.span.start},${diagnostic.span.end}] ${diagnostic.detail}`);
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}
