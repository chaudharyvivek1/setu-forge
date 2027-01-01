/** Setu frontend — name resolution (PASS-006).
 *
 * Plan: PASS-006 ("Binds every identifier to a symbol id and reports shadowing and ambiguity";
 * "Input: resolved AST · Output: AST with symbol ids"; checks: unresolved name, ambiguous name,
 * duplicate declaration), T-008 (name resolution scope rules: "shadowing, hoisting and
 * visibility each have cases"), LANG-039 (visibility: "items are module-private unless marked
 * pub. pub(crate) exposes them to the current package only"; "visibility is checked in name
 * resolution and never at runtime"), LANG-015 (the primitive types), LANG-102 (the prelude).
 *
 * The pass is a pure function of its input: `resolveNames(ast, options)` reads the AST, builds a
 * fresh `SymbolTable`, and returns the table, the bindings and the diagnostics. The same input
 * gives the same symbol ids, the same bindings and the same diagnostics, in the same order. It
 * never mutates the AST, never touches the filesystem and holds no module-level state.
 *
 * The resolved view of the AST
 *   The AST is not rewritten: `ResolveResult.bindings` is the resolved view — one
 *   `IdentifierBinding` per identifier, keyed by the span the identifier was written at, giving
 *   the symbol id it binds to. For a declaration the key is the span of the declaring node (the
 *   AST keeps no span for the name token alone); for a use it is the span of the `ident` node.
 *   `bindingAt` and `symbolIdAt` look a binding up by span.
 *
 * Scope rules (the brief and T-008 name shadowing, hoisting and visibility, but the plan states
 * none of the rules — these are the choices this pass makes, see summary.md)
 *   - Scopes: `prelude` (root) → `module` (the whole file) → `function` (a fn, method, task,
 *     lambda, macro or trait signature) → `block` (a `{ ... }` block, a match arm, a `for` or
 *     `catch` body, the members of a struct, enum, trait, impl, agent, or the items an import
 *     brings in).
 *   - Hoisting: module-level items (fn, struct, enum, trait, type alias, const, agent, macro and
 *     import aliases) are declared before any body is resolved, so a body may name an item
 *     declared later in the file. Locals and pattern bindings are not hoisted: a `let` binds
 *     from its own statement onwards, inside its own block.
 *   - Shadowing: an inner declaration hides an outer one — a local hides a parameter or a module
 *     item, a parameter hides a prelude name, a module item hides a prelude name. Shadowing is
 *     allowed and silent; the shadowed symbol stays in the table. E3019 ("shadowing with a
 *     different type") is a type-level check and is not reported here.
 *   - Duplicate declaration: two declarations of the same name in one scope are E3003. A `let`
 *     that re-declares a name in its own block is a duplicate, not a shadow (a shadow needs an
 *     inner scope). Two imports that bring the same name into one scope are E3002 instead.
 *   - Visibility: an item is module-private unless marked `pub` (LANG-039). A private item is not
 *     reachable through an import alias; `pub(crate)` is reachable only from the same package.
 *     Visibility is checked here, at the member access, and never at runtime.
 *
 * Diagnostics (records verbatim from docs/setu-plan/02-compiler/diagnostics/)
 *   E3001  Unresolved name       — no declaration in scope has this name; also a member of an
 *                                  imported module that does not exist or is not visible.
 *   E3002  Ambiguous name        — two imports bring the same name into scope.
 *   E3003  Duplicate declaration — two items in one scope have the same name.
 *   E3008  Type is not in scope  — a type name that resolves to no type declaration. (Beyond the
 *                                  three the brief names, and the code the plan's own page gives
 *                                  for exactly this check: a type name in a signature that is
 *                                  not in scope. A type name that is bound to a *value* is not a
 *                                  type, so it is E3008 too.)
 *
 * What the pass does not do (see summary.md)
 *   - It does not resolve struct fields or enum variants through `.` — a member of a value is a
 *     type-level question (PASS-010). Only a member of an import alias is resolved here.
 *   - It does not model `pub(crate)` from source: grammar v0.1 has no `pub(crate)` production,
 *     so the parser rejects it. `ResolveOptions.itemVisibility` lets the caller supply the
 *     visibility of a module-level item until the grammar gains the form.
 *   - It does not compare an import's path with the module graph: `ResolveOptions.imports` is the
 *     item table the import resolver (PASS-005) already built. Without it an alias is bound but
 *     its members are left alone.
 */

import { astChildren, type AstNode, type Block, type Expr, type FnDecl, type Ident, type Item, type LetStmt, type Param, type Pattern, type SourceFile, type StructPat, type TypeRef } from "./ast.js";
import type { DiagnosticRecord } from "./lexer.js";
import {
  SYNTHETIC_SPAN,
  SymbolTable,
  type ScopeId,
  type Symbol,
  type SymbolId,
  type SymbolKind,
  type Visibility,
} from "./symbols.js";
import type { Diagnostic, Span } from "./token.js";

/** The diagnostic codes this pass reports. */
export type ResolutionDiagnosticCode = "E3001" | "E3002" | "E3003" | "E3008";

/** The diagnostic records of this pass, verbatim from the plan's "Compiler record" blocks
 *  (docs/setu-plan/02-compiler/diagnostics/E3001.md, E3002.md, E3003.md, E3008.md). */
export const DIAGNOSTIC_RECORDS: Readonly<Record<ResolutionDiagnosticCode, DiagnosticRecord>> = {
  E3001: {
    code: "E3001",
    severity: "error",
    title: "Unresolved name",
    cause: "No declaration in scope has this name.",
    fix: "Check the spelling, add the import, or declare the item.",
  },
  E3002: {
    code: "E3002",
    severity: "error",
    title: "Ambiguous name",
    cause: "Two imports bring the same name into scope.",
    fix: "Qualify the name with its module, or alias one import.",
  },
  E3003: {
    code: "E3003",
    severity: "error",
    title: "Duplicate declaration",
    cause: "Two items in one scope have the same name.",
    fix: "Rename one of them.",
  },
  E3008: {
    code: "E3008",
    severity: "error",
    title: "Type is not in scope",
    cause: "A type name used in a signature is not imported.",
    fix: "Import the type.",
  },
};

/** The primitive types (LANG-015: "the primitive set is closed: int, float, string, bool,
 *  bytes, unit"). They are declared in the prelude scope, so a module may still shadow one. */
export const PRIMITIVE_TYPES: readonly string[] = ["int", "float", "string", "bool", "bytes", "unit"];

/** The prelude items (LANG-102: "auto-imported: Option, Result, list, map, print, panic,
 *  assert"), declared in the prelude scope so a module may still shadow one. */
export const PRELUDE_ITEMS: readonly string[] = [
  "Option",
  "Result",
  "Some",
  "None",
  "Ok",
  "Err",
  "list",
  "map",
  "print",
  "panic",
  "assert",
  // the explicit numeric conversions (primitive-types.md): float(x) and int(x)
  "float",
  "int",
  // std.math (STD-005): the numeric functions the JS backend lowers to Math.*
  "abs",
  "min",
  "max",
  "floor",
  "ceil",
  "round",
  "sqrt",
  "ln",
  "cos",
  "sin",
  // LANG-077 (WP-5.4.1): `atomic[T]`, the atomic type of atomic.md, is a standard generic
  // type in the prelude scope like `list` and `map`, so `let counter: atomic[int] = 0` resolves.
  // Last in the list, so the symbol ids of the items above do not move.
  "atomic",
  // LANG-077 (WP-5.4.2): the namespace of the three orderings an atomic method takes as its
  // optional argument — `memory_order.relaxed`, `.acquire_release`, `.seq_cst`. Last again,
  // so the symbol ids of the items above do not move.
  "memory_order",
];

/** One item an imported module exports, as the import resolver (PASS-005) records it. */
export interface ImportedItem {
  readonly name: string;
  readonly kind: SymbolKind;
  /** LANG-039: `private` is module-private, `crate` is `pub(crate)`, `public` is `pub`. */
  readonly visibility: Visibility;
}

/** One imported module's item table. `path` is matched against `ImportDecl.path` with its quotes
 *  stripped; `samePackage` (default true) says whether the module is in the current package, which
 *  is what decides whether a `pub(crate)` item is visible (LANG-039). */
export interface ImportedModule {
  readonly path: string;
  readonly items: readonly ImportedItem[];
  readonly samePackage?: boolean;
}

/** The options of PASS-006. Everything is optional: with no options the pass resolves a single
 *  module on its own. */
export interface ResolveOptions {
  /** The item tables of the modules this file imports, keyed by import path. */
  readonly imports?: readonly ImportedModule[];
  /** Visibility of module-level items, by name, for a declaration whose visibility the AST does
   *  not carry (grammar v0.1 has no `pub(crate)` production; see the module comment). An entry
   *  here overrides `exported`. */
  readonly itemVisibility?: Readonly<Record<string, Visibility>>;
  /** How a member of an import alias that the imported module does not export is reported.
   *
   *  `"name-resolution"` (the default) reports E3001 here, the pass's own code: a member that
   *  does not exist and a member that is not visible are both unresolved names. `"import-resolver"`
   *  leaves the diagnostic to the caller, which reports the import resolver's own codes (E3004
   *  private item imported, E3006 unknown import item, PASS-005) from the same item table, so one
   *  mistake gives one diagnostic and the code the plan gives it. The member is bound exactly as
   *  before either way. */
  readonly importItemDiagnostics?: "name-resolution" | "import-resolver";
  /** False to leave the prelude scope empty (no primitive types, no prelude items). */
  readonly prelude?: boolean;
}

/** One identifier, bound: what it is called, where it is written, which symbol it names and
 *  whether it declares that symbol or uses it. */
export interface IdentifierBinding {
  readonly name: string;
  /** The span the binding is keyed by: the `ident` node's span for a use, the declaring node's
   *  span for a declaration (see the module comment). */
  readonly span: Span;
  readonly symbol: SymbolId;
  readonly role: "declaration" | "use";
  /** The scope the identifier was resolved in. */
  readonly scope: ScopeId;
}

/** A diagnostic of this pass: the plan's record, the span, and the specific cause as text. */
export interface ResolutionDiagnostic extends Diagnostic {
  readonly detail: string;
}

/** The result of PASS-006 over one file: the AST, the symbol table, the bindings and the
 *  diagnostics. Every list is in a deterministic order. */
export interface ResolveResult {
  /** The AST the pass was given, unchanged. The resolved view is `bindings`. */
  readonly ast: SourceFile;
  readonly symbols: SymbolTable;
  /** Every identifier, in the order the pass bound it: the module-level declarations first (pass
   *  A), then the bodies in source order. */
  readonly bindings: readonly IdentifierBinding[];
  /** The bindings keyed by `spanKey(span)`. */
  readonly bySpan: ReadonlyMap<string, IdentifierBinding>;
  /** The diagnostics, sorted by span, then by code. */
  readonly diagnostics: readonly ResolutionDiagnostic[];
}

/** The key a binding is stored under: `"start:end"` of its span. */
export function spanKey(span: Span): string {
  return `${span.start}:${span.end}`;
}

/** The binding written at `span`, or `null` when no identifier was bound there. */
export function bindingAt(result: ResolveResult, span: Span): IdentifierBinding | null {
  return result.bySpan.get(spanKey(span)) ?? null;
}

/** The symbol id written at `span`, or `null` when no identifier was bound there. */
export function symbolIdAt(result: ResolveResult, span: Span): SymbolId | null {
  return bindingAt(result, span)?.symbol ?? null;
}

/** Resolve every identifier of `ast` (PASS-006). Pure: the same input gives the same output. */
export function resolveNames(ast: SourceFile, options: ResolveOptions = {}): ResolveResult {
  return new Resolver(options).run(ast);
}

/** The resolver: one instance per call, holding the table it fills. */
class Resolver {
  private readonly table = new SymbolTable();
  private readonly bindings: IdentifierBinding[] = [];
  private readonly diagnostics: ResolutionDiagnostic[] = [];
  private readonly importedModules: readonly ImportedModule[];
  private readonly itemVisibility: Readonly<Record<string, Visibility>>;
  private readonly usePrelude: boolean;
  /** True when a missing or invisible import member is left to the caller to report (E3004,
   *  E3006 from the import resolver) instead of being reported here as E3001. */
  private readonly externalImportItemDiagnostics: boolean;
  /** The member scope of an import, by the id of the import alias symbol. */
  private readonly importScopes = new Map<SymbolId, ScopeId>();
  /** Whether the imported module of a member scope is in the current package. */
  private readonly samePackage = new Map<ScopeId, boolean>();
  private moduleScope: ScopeId = 0;

  constructor(options: ResolveOptions) {
    this.importedModules = options.imports ?? [];
    this.itemVisibility = options.itemVisibility ?? {};
    this.usePrelude = options.prelude !== false;
    this.externalImportItemDiagnostics = options.importItemDiagnostics === "import-resolver";
  }

  run(file: SourceFile): ResolveResult {
    this.moduleScope = this.buildScopes(file);
    this.hoist(file);
    for (const item of file.items) this.resolveItem(item, this.moduleScope);
    const bySpan = new Map<string, IdentifierBinding>();
    for (const binding of this.bindings) bySpan.set(spanKey(binding.span), binding);
    return {
      ast: file,
      symbols: this.table,
      bindings: this.bindings,
      bySpan,
      diagnostics: [...this.diagnostics].sort(
        (a, b) => a.span.start - b.span.start || a.span.end - b.span.end || a.code.localeCompare(b.code),
      ),
    };
  }

  // ---- scopes and declarations ---------------------------------------------------------------

  /** The prelude scope (the root) and the module scope (the whole file). */
  private buildScopes(file: SourceFile): ScopeId {
    const prelude = this.table.createScope("prelude", null, SYNTHETIC_SPAN);
    if (this.usePrelude) {
      for (const name of PRIMITIVE_TYPES) {
        this.table.declare(prelude, name, "builtinType", SYNTHETIC_SPAN, "public");
      }
      for (const name of PRELUDE_ITEMS) {
        this.table.declare(prelude, name, "preludeItem", SYNTHETIC_SPAN, "public");
      }
    }
    return this.table.createScope("module", prelude, file.span);
  }

  /** Pass A: declare every module-level name before any body is resolved (hoisting). */
  private hoist(file: SourceFile): void {
    for (const item of file.items) {
      switch (item.kind) {
        case "fnDecl":
          this.declareModuleName(item, item.name, "fn", this.fnVisibility(item));
          break;
        case "structDecl":
          this.declareModuleName(item, item.name, "struct", this.itemVisibilityOf(item.name));
          break;
        case "enumDecl":
          this.declareModuleName(item, item.name, "enum", this.itemVisibilityOf(item.name));
          break;
        case "traitDecl":
          this.declareModuleName(item, item.name, "trait", this.itemVisibilityOf(item.name));
          break;
        case "typeAlias":
          this.declareModuleName(item, item.name, "typeAlias", this.itemVisibilityOf(item.name));
          break;
        case "constDecl":
          this.declareModuleName(item, item.name, "const", this.itemVisibilityOf(item.name));
          break;
        case "agentDecl":
          this.declareModuleName(item, item.name, "agent", this.itemVisibilityOf(item.name));
          break;
        case "macroDecl":
          this.declareModuleName(item, item.name, "macro", this.itemVisibilityOf(item.name));
          break;
        case "importDecl":
          this.declareImport(item);
          break;
        default:
          // moduleDecl names the module itself, and a statement declares only its own locals,
          // which pass B declares in source order.
          break;
      }
    }
  }

  /** The visibility of a module-level item: the caller's override, else `pub` → public, else
   *  module-private (LANG-039). */
  private itemVisibilityOf(name: string): Visibility {
    return this.itemVisibility[name] ?? "private";
  }

  /** A function's visibility: `exported` is the `pub` marker the lowering records. */
  private fnVisibility(node: FnDecl): Visibility {
    return this.itemVisibility[node.name] ?? (node.exported ? "public" : "private");
  }

  /** Declare one module-level item in the module scope, and report a duplicate (E3003). */
  private declareModuleName(node: AstNode, name: string, kind: SymbolKind, visibility: Visibility): Symbol {
    const result = this.table.declare(this.moduleScope, name, kind, node.span, visibility);
    this.bind(node.span, name, result.symbol.id, "declaration", this.moduleScope);
    if (result.duplicate !== null) {
      this.report("E3003", node.span, `\`${name}\` is already declared in this module as a ${result.duplicate.kind}`);
    }
    return result.symbol;
  }

  /** Declare an import's alias in the module scope, and its items in the alias's member scope.
   *  Two imports that bring the same name into scope are E3002. */
  private declareImport(node: Item & { readonly kind: "importDecl" }): void {
    const alias = node.alias;
    if (alias === null) return; // `import "path"` binds no name
    const result = this.table.declare(this.moduleScope, alias, "import", node.span, "private");
    this.bind(node.span, alias, result.symbol.id, "declaration", this.moduleScope);
    if (result.duplicate !== null) {
      if (result.ambiguousImport) {
        this.report("E3002", node.span, `two imports bring \`${alias}\` into scope`);
      } else {
        this.report("E3003", node.span, `\`${alias}\` is already declared in this module as a ${result.duplicate.kind}`);
      }
    }
    const imported = this.importedModule(node.path);
    if (imported === undefined) return;
    const memberScope = this.table.createScope("block", this.moduleScope, node.span);
    this.importScopes.set(result.symbol.id, memberScope);
    this.samePackage.set(memberScope, imported.samePackage !== false);
    for (const item of imported.items) {
      this.table.declare(memberScope, item.name, item.kind, node.span, item.visibility);
    }
  }

  /** The item table of an imported module, matched on the import path with its quotes stripped. */
  private importedModule(path: string): ImportedModule | undefined {
    const wanted = unquote(path);
    return this.importedModules.find((module) => unquote(module.path) === wanted);
  }

  /** Record a binding. */
  private bind(span: Span, name: string, symbol: SymbolId, role: "declaration" | "use", scope: ScopeId): void {
    this.bindings.push({ name, span, symbol, role, scope });
  }

  /** Record a diagnostic, with the plan's record and the specific cause. */
  private report(code: ResolutionDiagnosticCode, span: Span, detail: string): void {
    const record = DIAGNOSTIC_RECORDS[code];
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: record.cause,
      fix: record.fix,
      span,
      detail,
    });
  }

  // ---- pass B: resolve the items ---------------------------------------------------------------

  private resolveItem(node: Item, scope: ScopeId): void {
    switch (node.kind) {
      case "moduleDecl":
      case "importDecl":
        return; // the module's own name is not a binding; the import was declared in pass A
      case "fnDecl":
        this.fnBody(node, scope);
        return;
      case "structDecl":
        this.structBody(node, scope);
        return;
      case "enumDecl":
        this.enumBody(node, scope);
        return;
      case "traitDecl":
        this.traitBody(node, scope);
        return;
      case "implDecl":
        this.implBody(node, scope);
        return;
      case "typeAlias":
        this.visit(node.type, scope);
        return;
      case "constDecl":
        this.visit(node.value, scope);
        return;
      case "agentDecl":
        this.agentBody(node, scope);
        return;
      case "macroDecl":
        this.macroBody(node, scope);
        return;
      default:
        this.visit(node, scope);
    }
  }

  /** A function: generics and parameters in the function scope, the return type and the body
   *  below it. */
  private fnBody(node: FnDecl, scope: ScopeId): void {
    const fnScope = this.table.createScope("function", scope, node.span);
    for (const generic of node.generics) {
      this.declareName(fnScope, generic.name, "generic", generic.span, "generic parameter");
      if (generic.bound !== null) this.useTypeName(generic.bound, tailSpan(generic.bound, generic.span), fnScope);
    }
    for (const param of node.params) this.param(param, fnScope);
    this.visit(node.returnType, fnScope);
    this.block(node.body, fnScope);
  }

  private param(node: Param, scope: ScopeId): void {
    if (node.type !== null) this.visit(node.type, scope);
    this.declareName(scope, node.name, "param", node.span, "parameter");
  }

  private structBody(node: Item & { readonly kind: "structDecl" }, scope: ScopeId): void {
    const typeScope = this.table.createScope("block", scope, node.span);
    for (const generic of node.generics) {
      this.declareName(typeScope, generic.name, "generic", generic.span, "generic parameter");
      if (generic.bound !== null) this.useTypeName(generic.bound, tailSpan(generic.bound, generic.span), typeScope);
    }
    for (const field of node.fields) {
      // A field is a member of the struct, not a name in the module: it is declared in the
      // type's own scope and never wins a lookup from outside. A duplicate field is E3013's
      // check, so it is not reported here.
      const result = this.table.declare(typeScope, field.name, "field", field.span, "private");
      this.bind(field.span, field.name, result.symbol.id, "declaration", typeScope);
      this.visit(field.type, typeScope);
    }
  }

  private enumBody(node: Item & { readonly kind: "enumDecl" }, scope: ScopeId): void {
    const typeScope = this.table.createScope("block", scope, node.span);
    for (const generic of node.generics) {
      this.declareName(typeScope, generic.name, "generic", generic.span, "generic parameter");
      if (generic.bound !== null) this.useTypeName(generic.bound, tailSpan(generic.bound, generic.span), typeScope);
    }
    for (const variant of node.variants) {
      // A duplicate variant is E3015's check, so it is not reported here.
      const result = this.table.declare(typeScope, variant.name, "variant", variant.span, "private");
      this.bind(variant.span, variant.name, result.symbol.id, "declaration", typeScope);
      for (const payload of variant.payload) this.visit(payload, typeScope);
    }
  }

  private traitBody(node: Item & { readonly kind: "traitDecl" }, scope: ScopeId): void {
    const traitScope = this.table.createScope("block", scope, node.span);
    for (const generic of node.generics) {
      this.declareName(traitScope, generic.name, "generic", generic.span, "generic parameter");
      if (generic.bound !== null) this.useTypeName(generic.bound, tailSpan(generic.bound, generic.span), traitScope);
    }
    for (const signature of node.signatures) {
      this.declareName(traitScope, signature.name, "fn", signature.span, "trait method");
      const fnScope = this.table.createScope("function", traitScope, signature.span);
      for (const param of signature.params) this.param(param, fnScope);
      this.visit(signature.returnType, fnScope);
    }
  }

  private implBody(node: Item & { readonly kind: "implDecl" }, scope: ScopeId): void {
    this.useTypeName(node.name, node.span, scope);
    if (node.forType !== null) this.visit(node.forType, scope);
    const implScope = this.table.createScope("block", scope, node.span);
    for (const method of node.methods) {
      this.declareName(implScope, method.name, "method", method.span, "method");
      this.fnBody(method, implScope);
    }
  }

  private agentBody(node: Item & { readonly kind: "agentDecl" }, scope: ScopeId): void {
    const agentScope = this.table.createScope("block", scope, node.span);
    for (const member of node.items) {
      switch (member.kind) {
        case "fnDecl":
          this.declareName(agentScope, member.name, "fn", member.span, "agent function");
          this.fnBody(member, agentScope);
          break;
        case "taskDecl": {
          this.declareName(agentScope, member.name, "task", member.span, "task");
          const taskScope = this.table.createScope("function", agentScope, member.span);
          for (const param of member.params) this.param(param, taskScope);
          this.visit(member.returnType, taskScope);
          this.block(member.body, taskScope);
          break;
        }
        default:
          // `tools` and `budget` are fixed labels of the agent block, not names in scope, and
          // their values (`[...]`, `{...}`) are kept as raw text by the lowering.
          break;
      }
    }
  }

  private macroBody(node: Item & { readonly kind: "macroDecl" }, scope: ScopeId): void {
    const fnScope = this.table.createScope("function", scope, node.span);
    for (const param of node.params) {
      // A macro parameter is a bare string in the AST (GRAM-010) with no span of its own, so it
      // is declared in the scope — a use of it in the body resolves — but it has no binding
      // entry: there is no span to key it by.
      const result = this.table.declare(fnScope, param, "param", node.span, "private");
      if (result.duplicate !== null) {
        this.report("E3003", node.span, `\`${param}\` is already declared in this scope as a macro parameter`);
      }
    }
    this.block(node.body, fnScope);
  }

  /** Declare a name in a scope, bind it, and report a duplicate declaration (E3003). */
  private declareName(scope: ScopeId, name: string, kind: SymbolKind, span: Span, what: string): Symbol {
    const result = this.table.declare(scope, name, kind, span, "private");
    this.bind(span, name, result.symbol.id, "declaration", scope);
    if (result.duplicate !== null) {
      this.report("E3003", span, `\`${name}\` is already declared in this scope as a ${what}`);
    }
    return result.symbol;
  }

  // ---- names in use -----------------------------------------------------------------------------

  private useIdent(node: Ident, scope: ScopeId): void {
    const result = this.table.lookup(scope, node.name);
    if (result.kind === "found") {
      this.bind(node.span, node.name, result.symbol.id, "use", scope);
      return;
    }
    if (result.kind === "ambiguous") {
      this.report("E3002", node.span, `\`${node.name}\` is ambiguous here: two imports bring it into scope`);
      return;
    }
    this.report("E3001", node.span, `no declaration in scope has the name \`${node.name}\``);
  }

  private useTypeRef(node: TypeRef, scope: ScopeId): void {
    for (const arg of node.args) this.visit(arg, scope);
    const head = node.name.includes(".") ? node.name.slice(0, node.name.indexOf(".")) : node.name;
    this.useTypeName(head, node.span, scope);
  }

  /** Resolve a name used as a type. A name bound to a type is a binding; a name bound to a value
   *  is not a type (E3008); an unknown name is E3008 too. */
  private useTypeName(name: string, span: Span, scope: ScopeId): void {
    const result = this.table.lookup(scope, name);
    if (result.kind === "found") {
      const kind = result.symbol.kind;
      if (kind === "struct" || kind === "enum" || kind === "trait" || kind === "typeAlias" || kind === "generic" || kind === "builtinType" || kind === "import" || kind === "preludeItem") {
        this.bind(span, name, result.symbol.id, "use", scope);
        return;
      }
      this.report("E3008", span, `\`${name}\` is a ${kind}, not a type`);
      return;
    }
    if (result.kind === "ambiguous") {
      this.report("E3002", span, `\`${name}\` is ambiguous here: two imports bring it into scope`);
      return;
    }
    this.report("E3008", span, `the type \`${name}\` is not in scope`);
  }

  // ---- statements and expressions ---------------------------------------------------------------

  private block(node: Block, scope: ScopeId): void {
    const inner = this.table.createScope("block", scope, node.span);
    for (const statement of node.statements) this.visit(statement, inner);
    if (node.value !== null) this.visit(node.value, inner);
  }

  private letStmt(node: LetStmt, scope: ScopeId): void {
    // The initializer and the type are resolved before the name is declared, so
    // `let x = x` reads the outer x: that is what makes a shadowing `let` work.
    if (node.initializer !== null) this.visit(node.initializer, scope);
    if (node.type !== null) this.visit(node.type, scope);
    this.declareName(scope, node.name, "local", node.span, "local binding");
  }

  private forStmt(node: Item & { readonly kind: "forStmt" }, scope: ScopeId): void {
    this.visit(node.iterable, scope);
    const loopScope = this.table.createScope("block", scope, node.span);
    this.bindPattern(node.pattern, loopScope);
    this.block(node.body, loopScope);
  }

  private tryStmt(node: Item & { readonly kind: "tryStmt" }, scope: ScopeId): void {
    this.block(node.body, scope);
    for (const clause of node.catches) {
      const catchScope = this.table.createScope("block", scope, clause.span);
      if (clause.name !== null) this.declareName(catchScope, clause.name, "local", clause.span, "catch binding");
      this.block(clause.body, catchScope);
    }
  }

  /** `if let pat = value { then } [else ...]`: the value is resolved in the enclosing scope, the
   *  pattern's bindings live in a scope of their own around the `then` block (so `if let n = n`
   *  reads the outer `n`, as a `let` does), and the `else` branch is resolved in the enclosing
   *  scope: its names are not the pattern's. */
  private ifLetExpr(node: Expr & { readonly kind: "ifLetExpr" }, scope: ScopeId): void {
    this.visit(node.value, scope);
    const thenScope = this.table.createScope("block", scope, node.then.span);
    this.bindPattern(node.pattern, thenScope);
    this.block(node.then, thenScope);
    if (node.else === null) return;
    if (node.else.kind === "block") this.block(node.else, scope);
    else this.visit(node.else, scope);
  }

  private matchExpr(node: Expr & { readonly kind: "matchExpr" }, scope: ScopeId): void {
    this.visit(node.subject, scope);
    for (const arm of node.arms) {
      const armScope = this.table.createScope("block", scope, arm.span);
      this.bindPattern(arm.pattern, armScope);
      this.visit(arm.body, armScope);
    }
  }

  private lambda(node: Expr & { readonly kind: "lambda" }, scope: ScopeId): void {
    const fnScope = this.table.createScope("function", scope, node.span);
    for (const param of node.params) this.param(param, fnScope);
    if (node.body.kind === "block") this.block(node.body, fnScope);
    else this.visit(node.body, fnScope);
  }

  /** Bind a member access: the object is a name in use; when the object is an import alias the
   *  member is resolved against the imported module's items, with the visibility check of
   *  LANG-039. A member of any other value is a type-level question (PASS-010). */
  private member(node: Expr & { readonly kind: "member" }, scope: ScopeId): void {
    this.visit(node.object, scope);
    if (node.object.kind !== "ident") return;
    const object = this.table.lookup(scope, node.object.name);
    if (object.kind !== "found" || object.symbol.kind !== "import") return;
    const memberScope = this.importScopes.get(object.symbol.id);
    if (memberScope === undefined) return; // the module's items were not supplied
    const span = tailSpan(node.name, node.span);
    const item = this.table.lookupIn(memberScope, node.name);
    if (item === null) {
      if (!this.externalImportItemDiagnostics) {
        this.report("E3001", span, `the imported module has no item named \`${node.name}\``);
      }
      return;
    }
    if (item.visibility === "private") {
      if (!this.externalImportItemDiagnostics) {
        this.report("E3001", span, `\`${node.name}\` is private to its module; mark it pub to use it here`);
      }
      return;
    }
    if (item.visibility === "crate" && this.samePackage.get(memberScope) !== true) {
      if (!this.externalImportItemDiagnostics) {
        this.report("E3001", span, `\`${node.name}\` is pub(crate): it is visible inside its own package only`);
      }
      return;
    }
    this.bind(span, node.name, item.id, "use", scope);
  }

  /** Bind the names a pattern introduces, and resolve the names it uses. */
  private bindPattern(pattern: Pattern, scope: ScopeId): void {
    switch (pattern.kind) {
      case "wildcardPat":
      case "literalPat":
        return;
      case "identPat":
        this.declareName(scope, pattern.name, "local", pattern.span, "pattern binding");
        return;
      case "atPat":
        this.declareName(scope, pattern.name, "local", pattern.span, "pattern binding");
        this.bindPattern(pattern.pattern, scope);
        return;
      case "enumPat":
        this.useTypeName(pattern.enumName, pattern.span, scope);
        return;
      case "structPat":
        this.structPat(pattern, scope);
        return;
      case "tuplePat":
      case "listPat":
        for (const element of pattern.elements) this.bindPattern(element, scope);
        return;
      case "orPat":
        this.bindPattern(pattern.left, scope);
        this.bindPattern(pattern.right, scope);
        return;
      case "guardPat":
        this.bindPattern(pattern.pattern, scope);
        this.visit(pattern.guard, scope);
        return;
    }
  }

  private structPat(pattern: StructPat, scope: ScopeId): void {
    this.useTypeName(pattern.structName, pattern.span, scope);
    for (const field of pattern.fields) {
      if (field.pattern === null) {
        // `Point { x }` binds x: the shorthand declares the name as a local.
        this.declareName(scope, field.name, "local", field.span, "pattern binding");
      } else {
        this.bindPattern(field.pattern, scope);
      }
    }
  }

  /** Visit one node. Every node kind is listed, so a new kind in `ast.ts` is a type error here
   *  until this pass says what to do with it. */
  private visit(node: AstNode, scope: ScopeId): void {
    switch (node.kind) {
      // ---- the whole file, and declarations reached outside pass A ----
      case "sourceFile":
        for (const item of node.items) this.resolveItem(item, scope);
        return;
      case "moduleDecl":
      case "importDecl":
      case "fieldDecl":
      case "variantDecl":
      case "agentItem":
      case "genericParam":
      case "patField":
      case "fnSig":
        return; // handled by their owner; they carry no name in use
      case "fnDecl":
        this.declareName(scope, node.name, "fn", node.span, "function");
        this.fnBody(node, scope);
        return;
      case "taskDecl": {
        this.declareName(scope, node.name, "task", node.span, "task");
        const taskScope = this.table.createScope("function", scope, node.span);
        for (const param of node.params) this.param(param, taskScope);
        this.visit(node.returnType, taskScope);
        this.block(node.body, taskScope);
        return;
      }
      case "structDecl":
        this.structBody(node, scope);
        return;
      case "enumDecl":
        this.enumBody(node, scope);
        return;
      case "traitDecl":
        this.traitBody(node, scope);
        return;
      case "implDecl":
        this.implBody(node, scope);
        return;
      case "typeAlias":
        this.visit(node.type, scope);
        return;
      case "constDecl":
        this.visit(node.value, scope);
        return;
      case "agentDecl":
        this.agentBody(node, scope);
        return;
      case "macroDecl":
        this.macroBody(node, scope);
        return;
      case "param":
        this.param(node, scope);
        return;

      // ---- types ----
      case "typeRef":
        this.useTypeRef(node, scope);
        return;
      case "typeUnion":
        this.visit(node.left, scope);
        this.visit(node.right, scope);
        return;
      case "typeOptional":
        this.visit(node.inner, scope);
        return;
      case "fnType":
        for (const param of node.params) this.visit(param, scope);
        this.visit(node.result, scope);
        return;

      // ---- patterns ----
      case "wildcardPat":
      case "literalPat":
      case "identPat":
      case "enumPat":
      case "structPat":
      case "tuplePat":
      case "listPat":
      case "orPat":
      case "atPat":
      case "guardPat":
        this.bindPattern(node, scope);
        return;

      // ---- statements ----
      case "letStmt":
        this.letStmt(node, scope);
        return;
      case "exprStmt":
        this.visit(node.expression, scope);
        return;
      case "ifStmt":
        this.visit(node.condition, scope);
        this.block(node.then, scope);
        if (node.else !== null) {
          if (node.else.kind === "block") this.block(node.else, scope);
          else this.visit(node.else, scope);
        }
        return;
      case "forStmt":
        this.forStmt(node, scope);
        return;
      case "whileStmt":
        this.visit(node.condition, scope);
        this.block(node.body, scope);
        return;
      case "returnStmt":
        if (node.value !== null) this.visit(node.value, scope);
        return;
      case "tryStmt":
        this.tryStmt(node, scope);
        return;
      case "catchClause": {
        const catchScope = this.table.createScope("block", scope, node.span);
        if (node.name !== null) this.declareName(catchScope, node.name, "local", node.span, "catch binding");
        this.block(node.body, catchScope);
        return;
      }
      case "throwStmt":
        this.visit(node.value, scope);
        return;
      case "deferStmt":
        this.visit(node.body, scope);
        return;
      case "guardStmt":
        this.visit(node.condition, scope);
        this.block(node.body, scope);
        return;
      case "breakStmt":
      case "continueStmt":
        // `break` and `continue` (LANG-048) name no variable: the loop they belong to is the type
        // checker's question (E2013/E2014), not a name. The label of `break outer` (LANG-049) is
        // a loop label, not a symbol: it is not declared in any scope of the symbol table and is
        // checked against the enclosing labelled loops by the type checker too (E3020/E3021).
        return;
      case "block":
        this.block(node, scope);
        return;

      // ---- expressions ----
      case "literal":
      case "recordLiteral":
        return;
      case "listLiteral":
        // `[a, b, c]` (GAP-7): the elements are expressions, so the names in them are used here.
        // An agent's `tools: [...]` item shares the kind but carries no elements (`elements` is
        // empty), so nothing is visited for it.
        for (const element of node.elements) this.visit(element, scope);
        return;
      case "ident":
        this.useIdent(node, scope);
        return;
      case "call":
        this.visit(node.callee, scope);
        for (const arg of node.args) this.visit(arg, scope);
        return;
      case "arg":
        this.visit(node.value, scope);
        return;
      case "binary":
        this.visit(node.left, scope);
        this.visit(node.right, scope);
        return;
      case "unary":
        this.visit(node.operand, scope);
        return;
      case "ifExpr":
        this.visit(node.condition, scope);
        this.block(node.then, scope);
        if (node.else.kind === "block") this.block(node.else, scope);
        else this.visit(node.else, scope);
        return;
      case "matchExpr":
        this.matchExpr(node, scope);
        return;
      case "ifLetExpr":
        this.ifLetExpr(node, scope);
        return;
      case "tryExpr":
        this.visit(node.operand, scope);
        return;
      case "matchArm":
        this.bindPattern(node.pattern, scope);
        this.visit(node.body, scope);
        return;
      case "lambda":
        this.lambda(node, scope);
        return;
      case "pipe":
        this.visit(node.left, scope);
        this.visit(node.right, scope);
        return;
      case "group":
        this.visit(node.expression, scope);
        return;
      case "assign":
        this.visit(node.target, scope);
        this.visit(node.value, scope);
        return;
      case "member":
        this.member(node, scope);
        return;
      case "index":
        this.visit(node.object, scope);
        this.visit(node.index, scope);
        return;
      default: {
        // No kind left: a new node kind in ast.ts is a type error above until it is handled.
        const unreachable: never = node;
        throw new Error(`name resolution: unhandled node kind ${(unreachable as AstNode).kind}`);
      }
    }
  }
}

/** The span of a name the AST keeps as a string: the tail of the node's span. A member name
 *  (`object.name`) and a generic bound (`T: bound`) are the last token of their node, so the name
 *  is the last `name.length` bytes of that span (the lowering's spans exclude trivia). */
function tailSpan(name: string, span: Span): Span {
  const start = span.end - name.length;
  return start >= span.start ? { start, end: span.end } : span;
}

/** An import path without its quotes: `ImportDecl.path` is the string's source spelling. */
function unquote(path: string): string {
  if (path.length >= 2 && path.startsWith("\"") && path.endsWith("\"")) return path.slice(1, -1);
  return path;
}

/** Every identifier node of the AST that has no binding in `result` — a helper for the
 *  acceptance test ("every identifier in a resolved program carries a symbol id"). */
export function unboundIdents(result: ResolveResult, node: AstNode = result.ast): Ident[] {
  const out: Ident[] = [];
  const visit = (current: AstNode): void => {
    if (current.kind === "ident" && bindingAt(result, current.span) === null) out.push(current);
    for (const child of astChildren(current)) visit(child);
  };
  visit(node);
  return out;
}
