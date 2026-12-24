/** Setu frontend — the symbol table (WP-009, PASS-006 support).
 *
 * The symbol table is the data structure PASS-006 (name resolution, `name-resolution.ts`) fills
 * and every later pass reads: symbol ids, scopes, symbol kinds, declaration sites and lookup with
 * shadowing.
 *
 * Plan: PASS-006 ("Binds every identifier to a symbol id and reports shadowing and ambiguity";
 * "Input: resolved AST · Output: AST with symbol ids"), LANG-039 (visibility: "items are
 * module-private unless marked pub. pub(crate) exposes them to the current package only"),
 * E3001 (unresolved name), E3002 (ambiguous name), E3003 (duplicate declaration).
 *
 * Shape
 *   - A `Symbol` is one declared name: its id, name, kind, visibility, declaration site and the
 *     scope it is declared in.
 *   - A `Scope` is one lexical region holding a name → symbol map. Scopes form a tree: every
 *     scope has a parent, and the root is the prelude scope.
 *   - Lookup walks the scope chain from the innermost scope outwards, so an inner declaration
 *     shadows an outer one (shadowing) and a name declared in an outer scope stays visible
 *     (hoisting, when the resolver declares the module's items before it resolves any body).
 *
 * Scope kinds
 *   `prelude`  the root: the primitive types (LANG-015) and the prelude items (LANG-102) that
 *              every module sees. It is a scope of its own so that a module may declare a name
 *              the prelude already has without that being a duplicate declaration.
 *   `module`   one source file: its items, its import aliases and any top-level statement.
 *   `function` one function, method, task, lambda, macro or trait signature: its generics and
 *              its parameters.
 *   `block`    one `{ ... }` block, and the member region of a struct, enum, trait, impl, agent,
 *              match arm or import: the locals, pattern bindings and members declared there.
 *   The brief names module, function and block; `prelude` is the one extra kind, and it is the
 *   root of the tree rather than a region of source.
 *
 * Symbol ids are allocated in declaration order, starting at 1, so a table built from the same
 * input twice has the same ids: the pass is a pure function of its input (PASS-006, "Invariants").
 * A duplicate declaration still gets an id of its own — it is a symbol, just one that never wins
 * a lookup (see `DeclareResult.duplicate`).
 *
 * This module holds no global state; a `SymbolTable` is created, filled and read by one pass.
 */

import type { Span } from "./token.js";

/** A symbol id: 1-based, unique inside one `SymbolTable`, allocated in declaration order. */
export type SymbolId = number;

/** A scope id: 0-based, unique inside one `SymbolTable`, allocated in creation order. */
export type ScopeId = number;

/** The kinds of scope the resolver builds. See the module comment. */
export const SCOPE_KINDS = ["prelude", "module", "function", "block"] as const;

/** One kind of scope. */
export type ScopeKind = (typeof SCOPE_KINDS)[number];

/** Every kind of symbol the resolver declares. */
export const SYMBOL_KINDS = [
  // declarations (GRAM-005, GRAM-009, GRAM-010)
  "fn",
  "method",
  "struct",
  "enum",
  "trait",
  "impl",
  "typeAlias",
  "const",
  "agent",
  "macro",
  "task",
  // members of a type
  "field",
  "variant",
  // bindings
  "param",
  "generic",
  "local",
  "import",
  // built into the language
  "builtinType",
  "preludeItem",
] as const;

/** One kind of symbol. */
export type SymbolKind = (typeof SYMBOL_KINDS)[number];

/** The visibility of a symbol (LANG-039). */
export const VISIBILITIES = ["private", "crate", "public"] as const;

/** `private` is module-private; `crate` is `pub(crate)`, the current package only; `public` is
 *  `pub`. */
export type Visibility = (typeof VISIBILITIES)[number];

/** The declaration site of a symbol that has no place in the source: a builtin type or a
 *  prelude item. Both ends of the span are 0, so it sorts before every real position. */
export const SYNTHETIC_SPAN: Span = { start: 0, end: 0 };

/** One declared name. */
export interface Symbol {
  readonly id: SymbolId;
  readonly name: string;
  readonly kind: SymbolKind;
  readonly visibility: Visibility;
  /** Where the name is declared: the span of the declaring node, or `SYNTHETIC_SPAN` for a
   *  builtin. The AST keeps no span for the name token alone (see summary.md). */
  readonly declaration: Span;
  /** The scope the name is declared in. */
  readonly scope: ScopeId;
}

/** One lexical region. `symbols` holds the names declared in this scope only — lookup walks the
 *  chain from here to the root. */
export interface Scope {
  readonly id: ScopeId;
  readonly kind: ScopeKind;
  readonly parent: ScopeId | null;
  /** The span of the node that introduced the scope (the whole file for the module scope). */
  readonly owner: Span;
  /** The names declared in this scope, mapped to the symbol that wins a lookup. */
  readonly symbols: ReadonlyMap<string, SymbolId>;
  /** Names that more than one import brought into this scope (E3002): a lookup of one of them is
   *  ambiguous rather than resolved. */
  readonly ambiguous: ReadonlySet<string>;
}

/** The outcome of a lookup: the symbol, an ambiguity, or nothing. */
export type LookupResult =
  | { readonly kind: "found"; readonly symbol: Symbol; readonly scope: ScopeId }
  | { readonly kind: "ambiguous"; readonly scope: ScopeId }
  | { readonly kind: "notFound" };

/** The outcome of a declaration: the new symbol, and the symbol that already held the name in
 *  that scope, if any (E3003 / E3002). */
export interface DeclareResult {
  readonly symbol: Symbol;
  /** The symbol already declared with this name in the same scope, or `null` when the name was
   *  free. A duplicate symbol is created and keeps its id, but the first declaration stays the
   *  one a lookup finds. */
  readonly duplicate: Symbol | null;
  /** True when the name was already declared in this scope by an import and the new symbol is an
   *  import too — the case E3002 describes ("two imports bring the same name into scope"). */
  readonly ambiguousImport: boolean;
}

/** One scope while the pass is filling it in. */
interface MutableScope {
  readonly id: ScopeId;
  readonly kind: ScopeKind;
  readonly parent: ScopeId | null;
  readonly owner: Span;
  readonly symbols: Map<string, SymbolId>;
  readonly ambiguous: Set<string>;
}

/** The symbol table: scopes, symbols and lookup with shadowing. */
export class SymbolTable {
  private readonly scopeList: MutableScope[] = [];
  private readonly symbolList: Symbol[] = [];

  /** Add a scope. `parent` is `null` only for the root (the prelude scope). */
  createScope(kind: ScopeKind, parent: ScopeId | null, owner: Span): ScopeId {
    const id = this.scopeList.length;
    this.scopeList.push({ id, kind, parent, owner, symbols: new Map(), ambiguous: new Set() });
    return id;
  }

  /** Declare a name in a scope. The symbol is always created; when the name is already taken in
   *  that scope, the earlier symbol keeps the name and `duplicate` names it. */
  declare(
    scope: ScopeId,
    name: string,
    kind: SymbolKind,
    declaration: Span,
    visibility: Visibility,
  ): DeclareResult {
    const target = this.mutableScope(scope);
    const existingId = target.symbols.get(name);
    const existing = existingId === undefined ? null : this.symbol(existingId);
    const symbol: Symbol = {
      id: this.symbolList.length + 1,
      name,
      kind,
      visibility,
      declaration,
      scope,
    };
    this.symbolList.push(symbol);
    if (existing === null && !target.ambiguous.has(name)) {
      target.symbols.set(name, symbol.id);
      return { symbol, duplicate: null, ambiguousImport: false };
    }
    const ambiguousImport =
      target.ambiguous.has(name) || (existing !== null && existing.kind === "import" && kind === "import");
    if (ambiguousImport) {
      // Two imports bring the same name into scope: the name resolves to neither of them.
      target.symbols.delete(name);
      target.ambiguous.add(name);
      return { symbol, duplicate: existing, ambiguousImport: true };
    }
    return { symbol, duplicate: existing, ambiguousImport: false };
  }

  /** Mark a name ambiguous in a scope: a lookup of it reports ambiguity instead of a symbol. */
  markAmbiguous(scope: ScopeId, name: string): void {
    const target = this.mutableScope(scope);
    target.symbols.delete(name);
    target.ambiguous.add(name);
  }

  /** True when the name is ambiguous in this scope (not in an outer one). */
  isAmbiguous(scope: ScopeId, name: string): boolean {
    return this.mutableScope(scope).ambiguous.has(name);
  }

  /** Look a name up in one scope only, without walking outwards. */
  lookupIn(scope: ScopeId, name: string): Symbol | null {
    const id = this.mutableScope(scope).symbols.get(name);
    return id === undefined ? null : this.symbol(id);
  }

  /** Look a name up, walking the scope chain from `scope` outwards: an inner declaration shadows
   *  an outer one, and an ambiguous name in an inner scope hides an outer declaration of it. */
  lookup(scope: ScopeId, name: string): LookupResult {
    let current: ScopeId | null = scope;
    while (current !== null) {
      const target = this.mutableScope(current);
      if (target.ambiguous.has(name)) return { kind: "ambiguous", scope: current };
      const id = target.symbols.get(name);
      if (id !== undefined) return { kind: "found", symbol: this.symbol(id), scope: current };
      current = target.parent;
    }
    return { kind: "notFound" };
  }

  /** `lookup`, reduced to the symbol or `null` (an ambiguous name gives `null` too). */
  resolve(scope: ScopeId, name: string): Symbol | null {
    const result = this.lookup(scope, name);
    return result.kind === "found" ? result.symbol : null;
  }

  /** The symbol with this id. Throws for an id the table did not hand out. */
  symbol(id: SymbolId): Symbol {
    const found = this.symbolList[id - 1];
    if (found === undefined) throw new Error(`no symbol with id ${id}`);
    return found;
  }

  /** The scope with this id. Throws for an id the table did not hand out. */
  getScope(id: ScopeId): Scope {
    return this.mutableScope(id);
  }

  /** The scope chain from `scope` to the root, innermost first. */
  scopeChain(scope: ScopeId): Scope[] {
    const chain: Scope[] = [];
    let current: ScopeId | null = scope;
    while (current !== null) {
      const target = this.mutableScope(current);
      chain.push(target);
      current = target.parent;
    }
    return chain;
  }

  /** The scope that encloses `scope`, or `null` for the root. */
  parentScope(scope: ScopeId): ScopeId | null {
    return this.mutableScope(scope).parent;
  }

  /** Every symbol, in id order (that is, declaration order). */
  symbols(): readonly Symbol[] {
    return this.symbolList;
  }

  /** The symbols declared in one scope, in declaration order. */
  symbolsIn(scope: ScopeId): Symbol[] {
    const out: Symbol[] = [];
    for (const symbol of this.symbolList) if (symbol.scope === scope) out.push(symbol);
    return out;
  }

  /** Every scope, in creation order. */
  scopes(): readonly Scope[] {
    return this.scopeList;
  }

  /** How many symbols the table holds. */
  get size(): number {
    return this.symbolList.length;
  }

  private mutableScope(id: ScopeId): MutableScope {
    const found = this.scopeList[id];
    if (found === undefined) throw new Error(`no scope with id ${id}`);
    return found;
  }
}
