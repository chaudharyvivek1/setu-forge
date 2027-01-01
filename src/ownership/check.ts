/** Setu compiler — the ownership and borrow checker (PASS-012, WP-068).
 *
 * PASS-012: "Checks that references do not outlive their owners and that mutation is exclusive."
 * Its checks are "use after move", "double move" and "conflicting borrow"; its invariants are that
 * the pass "never accepts a program it should reject" (a false acceptance is a soundness bug), that
 * it "is a pure function of its input" and that "diagnostics carry a stable code, a cause and a
 * fix". T-012 ("Move, double move, borrow outlives owner") is the test case family, and
 * `00-overview/correctness.md` lists the borrow checker's layer as "use after move, conflicting
 * borrow".
 *
 * What the pass reports
 *
 *     E6003  Use after move                  — a place is read after its value moved away;
 *     E6004  Double move of the same value   — a place is moved a second time;
 *     E6005  Moving out of a borrowed value  — a place is moved while a borrow of it is live;
 *     E6001  Borrow outlives its owner       — a borrow of a local is returned, or a borrow is
 *                                              still held after the owner's block ends;
 *     E6002  Mutation while borrowed         — a place is written, or borrowed in a way that
 *                                              conflicts, while a borrow of it is live;
 *     E4027  Cannot take a mutable borrow twice — two mutable borrows of one place are live at
 *                                              the same time.
 *
 * Every code is the plan's own, with the plan's record verbatim: E6001..E6005 from
 * `docs/setu-plan/02-compiler/diagnostics/E6001.md` .. `E6005.md` and E4027 from `E4027.md`
 * ("Two live mutable borrows of the same value exist"). E4027 is the type-check family's page, but
 * it is the only code the plan gives to "two mutable borrows at once", so it is used here and the
 * mapping is recorded in summary.md. No code is invented.
 *
 * The model (why there is no `&` in the surface syntax)
 *   Grammar v0.1 has no reference type, no `&`/`&mut` and no `move` keyword: `grammar/setu.ebnf`
 *   has no production for any of them and the language reference has no page for a reference type.
 *   The plan's pass page is therefore ahead of the language, and this pass has to fix the surface
 *   it reads the ownership events from. It reads three, and nothing else:
 *
 *     1. a *place* is a binding that owns a value — a `let` binding or a parameter of a function;
 *     2. a *borrow* is taken by the two operations `x.borrow()` (shared) and `x.borrow_mut()`
 *        (mutable), and by their free-call forms `borrow(x)` and `borrow_mut(x)`. A member call is
 *        read as a borrow only when its receiver is a place (a local or a parameter), and a free
 *        call only when the callee name resolves to no declaration of the file — so a user
 *        function or a method of another type that happens to be called `borrow` is an ordinary
 *        call;
 *     3. a *move* is `let y = x` from an owned place, and `return x` from an owned place.
 *
 *   A `buffer_view` (WP-4.5.1, `bufferView(parent, offset, length)`) is a *shared borrow of its
 *   parent*: the view reads the parent's bytes and cannot outlive it, so the borrow rules below
 *   apply to a view unchanged (`VIEW_OPERATIONS`). A view taken of a temporary — a parent that is
 *   not a place — is E6001 when the view is bound or returned, because the temporary is dropped
 *   at the end of the statement that made the view (WP-4.5.2).
 *
 *   A place is *owned* — its value can move — when its type annotation names a type outside the
 *   copy primitives `int`, `float`, `bool`, `bytes` and `unit` (`COPY_TYPES`), and also when it has
 *   no annotation but its initializer moves an owned place into it: ownership propagates through a
 *   move. A place whose type the source leaves to inference and which no move reaches is
 *   *untracked*: no move is recorded for it and no use-after-move is reported, because the type
 *   checker owns that inference and guessing would reject valid programs. Borrows are tracked for
 *   every place, copy-typed or not.
 *
 *   A call argument is a *read*, not a move: the AST carries no parameter mode, so the callee's
 *   copy-versus-move decision is not visible here. That is the conservative direction the plan's
 *   invariant asks for (the pass must not reject a program the language accepts) and the cost is
 *   recorded in summary.md.
 *
 * Lifetimes without named lifetimes (RES-007, "ownership without named lifetimes")
 *   A borrow is live from the expression that takes it to the end of the block that holds the
 *   binding it is bound to:
 *     - `let r = a.borrow()` — `r` holds the borrow, and the borrow is live until the end of the
 *       block that declares `r`;
 *     - `r = a.borrow()` — the same, for a binding that already exists;
 *     - a borrow that is not bound to a binding (`print(a.borrow())`) is a *temporary*: it is live
 *       until the end of the statement it appears in, so `f(a.borrow(), a.borrow_mut())` conflicts
 *       and `print(a.borrow())` followed by `a = ...` does not;
 *     - `let s = r` where `r` holds a borrow moves the borrow to `s` (`return s` then returns it);
 *     - a borrow of a local that is returned is E6001; a borrow of a *parameter* may escape,
 *       because the caller owns the value.
 *
 *   A borrow that is still held by an outer binding when the owner's block ends is E6001 as well.
 *
 * Control flow
 *   Branches (`if`/`else`, `match` arms, `try`/`catch`) are checked on a copy of the state and the
 *   results are merged by union: a place moved on one path counts as moved after the branch, which
 *   is what makes a conditional move an error at the next use, as it is in Rust. A loop body is
 *   checked twice — once from the state before the loop and once from the state after it — so a
 *   move on the first iteration is reported at the use on the second. Diagnostics are de-duplicated
 *   by span, code and detail, so the second pass never reports a diagnostic twice.
 *
 * What the pass reads, and what it does not
 *   The AST (`src/frontend/ast.ts`) and the name resolution (`src/frontend/name-resolution.ts`,
 *   PASS-006): the symbol id of a place is what makes two bindings with the same name, in two
 *   scopes, two places. The plan's PASS-012 takes the typed HIR as its input and emits HIR with
 *   lifetimes; the HIR exists (`src/hir/hir.ts`) but carries no lifetimes and no types (its
 *   lowering keeps the annotations as written), and PASS-013 (the effect checker) took the same
 *   route over the AST. The pass therefore runs on the AST and reports the per-function summary in
 *   its result; wiring the borrow records into the HIR is the follow-up work, recorded in
 *   summary.md.
 *
 *   It does not check: a lambda's captured outer places (a lambda body is checked as its own
 *   function, so an outer place is out of scope there); module-level statements; a field behind a
 *   borrow beyond the base place the field belongs to; the copy-versus-move decision of a call
 *   argument; and it reads no type beyond the head name of a `let` or parameter annotation.
 *
 * Ordering and purity
 *   The pass is a pure function of its input: it never mutates the AST or the resolution, holds no
 *   module-level state, and reports the same diagnostics in the same order on every run
 *   (`compareOwnershipDiagnostics`: span start, span end, code, detail). Functions are reported in
 *   source order.
 *
 * Plan: PASS-012 (ownership and borrow checker), T-012 (move, double move, borrow outlives owner),
 * OVR-010 (the borrow checker's layer), RES-007 (lightweight ownership), diagnostics E6001, E6002,
 * E6003, E6004, E6005, E4027, WP-068.
 */

import type {
  Assign,
  Block,
  Call,
  Expr,
  ForStmt,
  IfExpr,
  IfLetExpr,
  Lambda,
  LetStmt,
  MatchExpr,
  Param,
  Pattern,
  ReturnStmt,
  SourceFile,
  Stmt,
  TryStmt,
  Type,
} from "../frontend/ast.js";
import { lower } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import {
  resolveNames,
  symbolIdAt,
  type ResolveOptions,
  type ResolveResult,
} from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { SymbolId } from "../frontend/symbols.js";
import type { Diagnostic, Span } from "../frontend/token.js";

/** The diagnostic codes the ownership checker can report. */
export type OwnershipDiagnosticCode = "E6001" | "E6002" | "E6003" | "E6004" | "E6005" | "E4027";

/** The fixed fields of one diagnostic record, in the shape the rest of the compiler uses
 *  (`DiagnosticSpec` in `src/diagnostics/record.ts`). */
export interface OwnershipDiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass, verbatim from the plan's "Compiler record" blocks
 *  (docs/setu-plan/02-compiler/diagnostics/E6001.md .. E6005.md and E4027.md). A record is never
 *  reworded here; the specific names the checker saw go in `detail`. */
export const DIAGNOSTIC_RECORDS: Readonly<Record<OwnershipDiagnosticCode, OwnershipDiagnosticRecord>> =
  Object.freeze({
    E6001: Object.freeze({
      code: "E6001",
      severity: "error" as const,
      title: "Borrow outlives its owner",
      cause: "A reference is used after the value it points to is dropped.",
      fix: "Copy the value or shorten the borrow.",
    }),
    E6002: Object.freeze({
      code: "E6002",
      severity: "error" as const,
      title: "Mutation while borrowed",
      cause: "A value is mutated while a borrow of it is live.",
      fix: "End the borrow before mutating.",
    }),
    E6003: Object.freeze({
      code: "E6003",
      severity: "error" as const,
      title: "Use after move",
      cause: "A value is read after it was moved.",
      fix: "Clone the value or borrow it.",
    }),
    E6004: Object.freeze({
      code: "E6004",
      severity: "error" as const,
      title: "Double move of the same value",
      cause: "The same value is moved twice.",
      fix: "Move it once, or clone.",
    }),
    E6005: Object.freeze({
      code: "E6005",
      severity: "error" as const,
      title: "Moving out of a borrowed value",
      cause: "A field is moved out of a value behind a reference.",
      fix: "Clone the field, or take a mutable borrow.",
    }),
    E4027: Object.freeze({
      code: "E4027",
      severity: "error" as const,
      title: "Cannot take a mutable borrow twice",
      cause: "Two live mutable borrows of the same value exist.",
      fix: "End the first borrow before taking the second.",
    }),
  });

/** The codes this pass can report, in the order the plan numbers them. */
export const OWNERSHIP_CODES: readonly OwnershipDiagnosticCode[] = Object.freeze([
  "E6001",
  "E6002",
  "E6003",
  "E6004",
  "E6005",
  "E4027",
] as const);

/** The types whose value a binding copies instead of owning: a place annotated with one of them is
 *  never moved (LANG-015, the primitive set). `string` is not in the list — a string is a heap
 *  value in every stable target, so it is owned. */
export const COPY_TYPES: readonly string[] = Object.freeze([
  "int",
  "float",
  "bool",
  "bytes",
  "unit",
] as const);

/** How a borrow was taken. */
export type BorrowKind = "shared" | "mutable";

/** The borrow operations the pass recognises, by the name of the operation (see the module
 *  comment: grammar v0.1 has no `&`, so the operation is spelled as a call). */
export const BORROW_OPERATIONS: Readonly<Record<string, BorrowKind>> = Object.freeze({
  borrow: "shared" as const,
  borrow_mut: "mutable" as const,
});

/** The view constructors the pass recognises, by name: `bufferView(parent, offset, length)` of
 *  WP-4.5.1 (`src/stdlib/memory/view.ts`) and its snake_case spelling `buffer_view`. A call to one
 *  is a shared borrow of its parent argument (WP-4.5.2). */
export const VIEW_OPERATIONS: readonly string[] = Object.freeze([
  "bufferView",
  "buffer_view",
] as const);

/** A diagnostic of the ownership checker: the record, the span, and the specific cause as text. */
export interface OwnershipDiagnostic extends Diagnostic {
  readonly code: OwnershipDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  is carried beside them. */
export function ownershipDiagnostic(
  code: OwnershipDiagnosticCode,
  span: Span,
  detail: string,
): OwnershipDiagnostic {
  const record = DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as OwnershipDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the checker reports its diagnostics in: by span start, then span end, then code,
 *  then detail, so the list is the same on every run (PASS-012: "the pass is a pure function of
 *  its input"). */
export function compareOwnershipDiagnostics(a: OwnershipDiagnostic, b: OwnershipDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}

/** The options of the pass. Everything is optional: with no options the pass resolves the file
 *  itself (a place is keyed by its symbol, so the resolution is what the pass reads). */
export interface OwnershipCheckOptions {
  /** The name resolution of the file (PASS-006). Given, the pass uses it instead of resolving
   *  the AST itself. */
  readonly resolution?: ResolveResult;
}

/** What the pass found in one function. */
export interface FunctionOwnership {
  /** The function's name: `fn`, `Type.method`, `task`, or the enclosing name for a lambda. */
  readonly name: string;
  readonly span: Span;
  /** How many moves the body performed (a move of a place that was not already moved). */
  readonly moves: number;
  /** How many borrows the body took. */
  readonly borrows: number;
  /** How many diagnostics the function's body produced. */
  readonly diagnostics: number;
}

/** The result of the ownership check of one file. */
export interface OwnershipCheckResult {
  /** The AST that was checked, unchanged. */
  readonly ast: SourceFile;
  /** One record per function, in source order. */
  readonly functions: readonly FunctionOwnership[];
  /** The diagnostics, sorted by span, then code, then detail. */
  readonly diagnostics: readonly OwnershipDiagnostic[];
}

/** The whole front end and the ownership check, for a source text. */
export interface SourceOwnershipCheckResult extends OwnershipCheckResult {
  readonly resolution: ResolveResult;
  /** The diagnostics of the passes before the checker (lexer, parser, lowering, name
   *  resolution), so a caller sees the whole picture in one place. */
  readonly frontendDiagnostics: readonly Diagnostic[];
}

/** Check one file: track every place's moves and borrows and report what the plan's pass page
 *  lists. Pure: the AST is read, never written. */
export function checkOwnership(
  ast: SourceFile,
  options: OwnershipCheckOptions = {},
): OwnershipCheckResult {
  const resolution = options.resolution ?? resolveNames(ast);
  return new OwnershipChecker(ast, resolution).run();
}

/** The whole front end, the name resolution and the ownership check, for a source text. The
 *  convenience entry point for a caller that has a file rather than an AST. */
export function checkOwnershipSource(
  source: string,
  options: OwnershipCheckOptions & ResolveOptions = {},
): SourceOwnershipCheckResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const resolution = options.resolution ?? resolveNames(lowered.ast);
  const result = checkOwnership(lowered.ast, { resolution });
  const frontendDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...resolution.diagnostics,
  ];
  return { ...result, resolution, frontendDiagnostics };
}

/* ------------------------------------------------------------------ the model */

/** One binding that owns a value: a `let` binding or a parameter. */
interface Place {
  readonly symbol: SymbolId;
  readonly name: string;
  /** True when the value can move: an owned type annotation, or a move that reached it. */
  owned: boolean;
  /** True once the value has moved away. */
  moved: boolean;
  /** How it moved, as a phrase: "moved into `b`", "moved out by `return`". `null` when it has
   *  not moved. */
  movedBy: string | null;
  /** The block depth the place was declared at: 0 for a parameter, one more per block. */
  readonly depth: number;
  /** True for a parameter — a borrow of a parameter may escape the function. */
  readonly param: boolean;
}

/** One borrow of a place that is live (or was). */
interface Borrow {
  readonly owner: SymbolId;
  readonly ownerName: string;
  readonly kind: BorrowKind;
  /** The span of the borrow expression, which is where a diagnostic about it points. */
  readonly span: Span;
  /** The binding that holds the borrow, or `null` for a temporary. */
  holder: SymbolId | null;
  holderName: string | null;
  /** The block depth the holder was declared at. */
  readonly holderDepth: number;
  /** True once the borrow has ended. */
  ended: boolean;
}

/** The mutable state of one function body: its places and its borrows. */
interface FnState {
  readonly places: Map<SymbolId, Place>;
  readonly borrows: Borrow[];
}

/** One function of the file, while it is being checked. */
class FnChecker {
  private state: FnState = { places: new Map(), borrows: [] };
  private scopeStack: SymbolId[][] = [];
  private depth = 0;
  private moveCount = 0;
  private borrowCount = 0;

  constructor(
    private readonly file: OwnershipChecker,
    private readonly fnName: string,
    private readonly resolution: ResolveResult,
  ) {}

  /** Check one function: its parameters, then its body. */
  check(params: readonly Param[], body: Block | Expr | null): { moves: number; borrows: number } {
    this.depth = 0;
    this.scopeStack = [[]];
    for (const param of params) {
      const symbol = symbolIdAt(this.resolution, param.span);
      if (symbol === null) continue;
      const annotation = ownedByAnnotation(param.type);
      this.declare(symbol, param.name, annotation === null ? false : annotation, 0, true);
    }
    if (body !== null) {
      if (body.kind === "block") this.enterBlock(body);
      else this.walkExpr(body, false);
    }
    return { moves: this.moveCount, borrows: this.borrowCount };
  }

  /* ---- places and borrows ---------------------------------------------------------------- */

  private declare(symbol: SymbolId, name: string, owned: boolean, depth: number, param: boolean): Place {
    const place: Place = { symbol, name, owned, moved: false, movedBy: null, depth, param };
    this.state.places.set(symbol, place);
    const scope = this.scopeStack[this.scopeStack.length - 1];
    if (scope !== undefined) scope.push(symbol);
    return place;
  }

  private placeOfSymbol(symbol: SymbolId | null): Place | null {
    if (symbol === null) return null;
    return this.state.places.get(symbol) ?? null;
  }

  /** The place an expression names, when it is a bare identifier (parentheses are transparent). */
  private placeOfIdent(expr: Expr): Place | null {
    const inner = ungroup(expr);
    if (inner.kind !== "ident") return null;
    return this.placeOfSymbol(symbolIdAt(this.resolution, inner.span));
  }

  private liveBorrowsOf(owner: SymbolId): Borrow[] {
    return this.state.borrows.filter((b) => b.owner === owner && !b.ended);
  }

  private liveBorrowsHeldBy(holder: SymbolId): Borrow[] {
    return this.state.borrows.filter((b) => b.holder === holder && !b.ended);
  }

  private endBorrowsHeldBy(holder: SymbolId): void {
    for (const b of this.state.borrows) if (b.holder === holder) b.ended = true;
  }

  /** A temporary borrow ends with the statement that took it. */
  private endTemporaries(): void {
    for (const b of this.state.borrows) if (b.holder === null) b.ended = true;
  }

  private holderText(b: Borrow): string {
    return b.holderName === null
      ? "a temporary borrow of it is live"
      : `\`${b.holderName}\` holds a ${b.kind} borrow of it`;
  }

  /* ---- the three ownership events --------------------------------------------------------- */

  /** A read of a place: E6003 when it has moved, E6002 when a mutable borrow of it is live. */
  private readPlace(place: Place, span: Span): void {
    if (place.moved) {
      this.file.emit(
        "E6003",
        span,
        `\`${place.name}\` is used in \`${this.fnName}\` after it was ${place.movedBy ?? "moved"}.`,
      );
      return;
    }
    const mutable = this.liveBorrowsOf(place.symbol).find((b) => b.kind === "mutable");
    if (mutable !== undefined) {
      this.file.emit(
        "E6002",
        span,
        `\`${place.name}\` is read in \`${this.fnName}\` while ${this.holderText(mutable)}.`,
      );
    }
  }

  /** A move out of a place: E6004 when it has already moved, E6005 when a borrow of it is live.
   *  True when the move happened (the value changed hands). */
  private moveOut(place: Place, movedBy: string, span: Span): boolean {
    if (place.moved) {
      this.file.emit(
        "E6004",
        span,
        `\`${place.name}\` is moved in \`${this.fnName}\` after it was ${place.movedBy ?? "moved"}.`,
      );
      return false;
    }
    const live = this.liveBorrowsOf(place.symbol);
    const borrowed = live[0];
    if (borrowed !== undefined) {
      this.file.emit(
        "E6005",
        span,
        `\`${place.name}\` is moved in \`${this.fnName}\` while ${this.holderText(borrowed)}.`,
      );
      return false;
    }
    place.moved = true;
    place.movedBy = movedBy;
    this.moveCount++;
    return true;
  }

  /** Take a borrow of a place, checking it against the borrows already live on it. */
  private takeBorrow(
    place: Place,
    kind: BorrowKind,
    span: Span,
    holder: { readonly symbol: SymbolId; readonly name: string; readonly depth: number } | null,
    escaping: boolean,
  ): void {
    if (place.moved) {
      this.file.emit(
        "E6003",
        span,
        `\`${place.name}\` is used in \`${this.fnName}\` after it was ${place.movedBy ?? "moved"}.`,
      );
      return;
    }
    const live = this.liveBorrowsOf(place.symbol);
    const mutable = live.find((b) => b.kind === "mutable");
    const shared = live.find((b) => b.kind === "shared");
    if (kind === "mutable") {
      if (mutable !== undefined) {
        this.file.emit(
          "E4027",
          span,
          `\`${place.name}\` is borrowed mutably in \`${this.fnName}\` while ${this.holderText(mutable)}.`,
        );
        return;
      }
      if (shared !== undefined) {
        this.file.emit(
          "E6002",
          span,
          `\`${place.name}\` is borrowed mutably in \`${this.fnName}\` while ${this.holderText(shared)}.`,
        );
        return;
      }
    } else if (mutable !== undefined) {
      this.file.emit(
        "E6002",
        span,
        `\`${place.name}\` is borrowed in \`${this.fnName}\` while ${this.holderText(mutable)}.`,
      );
      return;
    }
    if (escaping) {
      if (!place.param) {
        this.file.emit(
          "E6001",
          span,
          `\`${place.name}\` is borrowed in \`${this.fnName}\` and the borrow is returned, but \`${place.name}\` is a local of \`${this.fnName}\`.`,
        );
      }
      return;
    }
    this.state.borrows.push({
      owner: place.symbol,
      ownerName: place.name,
      kind,
      span,
      holder: holder === null ? null : holder.symbol,
      holderName: holder === null ? null : holder.name,
      holderDepth: holder === null ? this.depth : holder.depth,
      ended: false,
    });
    this.borrowCount++;
  }

  /* ---- scopes ----------------------------------------------------------------------------- */

  private enterBlock(block: Block): void {
    this.depth++;
    this.scopeStack.push([]);
    for (const stmt of block.statements) this.walkStmt(stmt);
    if (block.value !== null) this.walkExpr(block.value, false);
    this.exitScope();
    this.depth--;
  }

  private exitScope(): void {
    const declared = this.scopeStack.pop() ?? [];
    const declaredSet = new Set(declared);
    for (const b of this.state.borrows) {
      if (b.ended) continue;
      if (declaredSet.has(b.owner)) {
        if (b.holder !== null && b.holderDepth < this.depth) {
          this.file.emit(
            "E6001",
            b.span,
            `\`${b.holderName ?? "the holder"}\` holds a borrow of \`${b.ownerName}\` in \`${this.fnName}\` after \`${b.ownerName}\`'s block ends.`,
          );
        }
        b.ended = true;
      } else if (b.holder !== null && declaredSet.has(b.holder)) {
        b.ended = true;
      }
    }
  }

  /** Bind the names a pattern introduces, as untracked places of the current scope. */
  private declarePattern(pattern: Pattern): void {
    switch (pattern.kind) {
      case "identPat": {
        const symbol = symbolIdAt(this.resolution, pattern.span);
        if (symbol !== null && !this.state.places.has(symbol)) {
          this.declare(symbol, pattern.name, false, this.depth, false);
        }
        return;
      }
      case "atPat": {
        const symbol = symbolIdAt(this.resolution, pattern.span);
        if (symbol !== null && !this.state.places.has(symbol)) {
          this.declare(symbol, pattern.name, false, this.depth, false);
        }
        this.declarePattern(pattern.pattern);
        return;
      }
      case "structPat":
        for (const field of pattern.fields) {
          if (field.pattern !== null) this.declarePattern(field.pattern);
        }
        return;
      case "tuplePat":
      case "listPat":
        for (const element of pattern.elements) this.declarePattern(element);
        return;
      case "orPat":
        this.declarePattern(pattern.left);
        this.declarePattern(pattern.right);
        return;
      case "guardPat":
        this.declarePattern(pattern.pattern);
        return;
      default:
        return;
    }
  }

  /* ---- statements ------------------------------------------------------------------------- */

  private walkStmt(stmt: Stmt): void {
    switch (stmt.kind) {
      case "letStmt":
        this.walkLet(stmt);
        this.endTemporaries();
        return;
      case "exprStmt":
        this.walkExpr(stmt.expression, false);
        this.endTemporaries();
        return;
      case "ifStmt":
        this.walkExpr(stmt.condition, false);
        this.endTemporaries();
        this.walkBranches([
          () => this.enterBlock(stmt.then),
          ...(stmt.else === null
            ? []
            : [
                (): void => {
                  if (stmt.else === null) return;
                  if (stmt.else.kind === "block") this.enterBlock(stmt.else);
                  else this.walkStmt(stmt.else);
                },
              ]),
        ]);
        return;
      case "forStmt":
        this.walkFor(stmt);
        return;
      case "whileStmt":
        this.walkExpr(stmt.condition, false);
        this.endTemporaries();
        this.walkLoop(() => this.enterBlock(stmt.body));
        return;
      case "returnStmt":
        this.walkReturn(stmt);
        this.endTemporaries();
        return;
      case "tryStmt":
        this.walkTry(stmt);
        return;
      case "throwStmt":
        this.walkExpr(stmt.value, true);
        this.endTemporaries();
        return;
      case "deferStmt":
        if (stmt.body.kind === "block") this.enterBlock(stmt.body);
        else this.walkStmt(stmt.body);
        this.endTemporaries();
        return;
      case "guardStmt":
        this.walkExpr(stmt.condition, false);
        this.endTemporaries();
        this.walkBranches([() => this.enterBlock(stmt.body)]);
        return;
      case "breakStmt":
      case "continueStmt":
        // Neither names a value, so the ownership walk has nothing to do (GAP-17).
        return;
      case "block":
        this.enterBlock(stmt);
        return;
      default: {
        const never: never = stmt;
        return never;
      }
    }
  }

  private walkLet(stmt: LetStmt): void {
    const symbol = symbolIdAt(this.resolution, stmt.span);
    const annotation = ownedByAnnotation(stmt.type);
    let owned = annotation === true;
    const init = stmt.initializer;
    if (init !== null) {
      const borrow = this.borrowOperationOfExpr(init);
      if (borrow !== null) {
        this.takeBorrow(
          borrow.place,
          borrow.kind,
          init.span,
          symbol === null ? null : { symbol, name: stmt.name, depth: this.depth },
          false,
        );
      } else {
        if (this.viewOfTemporary(init)) this.reportTemporaryView(init.span);
        const source = this.placeOfIdent(init);
        if (source === null) {
          this.walkExpr(init, false);
        } else {
          const held = source.moved ? [] : this.liveBorrowsHeldBy(source.symbol);
          if (held.length > 0) {
            // `let s = r` where `r` holds a borrow: the borrow moves to `s`.
            if (symbol !== null) {
              for (const b of held) {
                b.holder = symbol;
                b.holderName = stmt.name;
              }
            }
          }
          if (source.owned) {
            // A move: E6004 when it already moved, E6005 when a borrow of it is live. Ownership
            // follows the value into the new binding, even when the new binding has no annotation.
            if (this.moveOut(source, `moved into \`${stmt.name}\``, init.span)) owned = true;
          } else {
            this.readPlace(source, init.span);
          }
        }
      }
    }
    if (symbol !== null) this.declare(symbol, stmt.name, owned, this.depth, false);
  }

  private walkReturn(stmt: ReturnStmt): void {
    const value = stmt.value;
    if (value === null) return;
    const inner = ungroup(value);
    if (inner.kind === "ident") {
      const place = this.placeOfSymbol(symbolIdAt(this.resolution, inner.span));
      if (place === null) return;
      const held = this.liveBorrowsHeldBy(place.symbol);
      if (held.length > 0) {
        for (const b of held) this.reportEscapingBorrow(b);
        return;
      }
      if (place.owned) this.moveOut(place, "moved out by `return`", value.span);
      else this.readPlace(place, value.span);
      return;
    }
    this.walkExpr(value, true);
  }

  private reportEscapingBorrow(b: Borrow): void {
    if (b.holderName === null) return;
    this.file.emit(
      "E6001",
      b.span,
      `\`${b.ownerName}\` is borrowed in \`${this.fnName}\` and the borrow is returned through \`${b.holderName}\`, but \`${b.ownerName}\` is a local of \`${this.fnName}\`.`,
    );
  }

  private walkFor(stmt: ForStmt): void {
    this.walkExpr(stmt.iterable, false);
    this.endTemporaries();
    this.walkLoop(() => {
      this.depth++;
      this.scopeStack.push([]);
      this.declarePattern(stmt.pattern);
      this.enterBlock(stmt.body);
      this.exitScope();
      this.depth--;
    });
  }

  private walkTry(stmt: TryStmt): void {
    const branches: (() => void)[] = [() => this.enterBlock(stmt.body)];
    for (const clause of stmt.catches) {
      branches.push(() => {
        this.depth++;
        this.scopeStack.push([]);
        if (clause.name !== null) {
          const symbol = symbolIdAt(this.resolution, clause.span);
          if (symbol !== null && !this.state.places.has(symbol)) {
            this.declare(symbol, clause.name, false, this.depth, false);
          }
        }
        this.enterBlock(clause.body);
        this.exitScope();
        this.depth--;
      });
    }
    this.walkBranches(branches);
  }

  /* ---- control flow ----------------------------------------------------------------------- */

  private cloneState(): FnState {
    const places = new Map<SymbolId, Place>();
    for (const [symbol, place] of this.state.places) places.set(symbol, { ...place });
    return { places, borrows: this.state.borrows.map((b) => ({ ...b })) };
  }

  private mergeStates(left: FnState, right: FnState): FnState {
    const places = new Map<SymbolId, Place>();
    for (const [symbol, place] of left.places) places.set(symbol, { ...place });
    for (const [symbol, place] of right.places) {
      const other = places.get(symbol);
      if (other === undefined) {
        places.set(symbol, { ...place });
        continue;
      }
      if (!other.moved && place.moved) {
        other.moved = true;
        other.movedBy = place.movedBy;
      }
      other.owned = other.owned || place.owned;
    }
    const borrows = left.borrows.map((b) => ({ ...b }));
    const key = (b: Borrow): string => `${b.owner}:${b.kind}:${b.span.start}:${b.span.end}`;
    const byKey = new Map<string, Borrow>();
    for (const b of borrows) byKey.set(key(b), b);
    for (const b of right.borrows) {
      const existing = byKey.get(key(b));
      if (existing === undefined) {
        const copy = { ...b };
        borrows.push(copy);
        byKey.set(key(copy), copy);
      } else if (existing.ended && !b.ended) {
        existing.ended = false;
      }
    }
    return { places, borrows };
  }

  /** Walk each branch on a copy of the state and merge the results by union: a place moved on one
   *  path counts as moved afterwards. */
  private walkBranches(branches: readonly (() => void)[]): void {
    const base = this.cloneState();
    let merged = this.cloneState();
    for (const run of branches) {
      this.state = this.cloneStateOf(base);
      run();
      merged = this.mergeStates(merged, this.state);
    }
    this.state = merged;
  }

  private cloneStateOf(state: FnState): FnState {
    const saved = this.state;
    this.state = state;
    const copy = this.cloneState();
    this.state = saved;
    return copy;
  }

  /** Walk a loop body twice: once from the state before the loop and once from the state the
   *  first pass left, so a move on the first iteration is reported at the use on the second. */
  private walkLoop(run: () => void): void {
    const before = this.cloneState();
    run();
    const after = this.mergeStates(before, this.state);
    this.state = after;
    run();
    this.state = this.mergeStates(after, this.state);
  }

  /* ---- expressions ------------------------------------------------------------------------ */

  private walkExpr(expr: Expr, escaping: boolean): void {
    switch (expr.kind) {
      case "literal":
        return;
      case "ident": {
        const place = this.placeOfSymbol(symbolIdAt(this.resolution, expr.span));
        if (place !== null) this.readPlace(place, expr.span);
        return;
      }
      case "group":
        this.walkExpr(expr.expression, escaping);
        return;
      case "call":
        this.walkCall(expr, escaping);
        return;
      case "binary":
        this.walkExpr(expr.left, escaping);
        this.walkExpr(expr.right, escaping);
        return;
      case "unary":
        this.walkExpr(expr.operand, escaping);
        return;
      case "ifExpr":
        this.walkIfExpr(expr, escaping);
        return;
      case "ifLetExpr":
        this.walkIfLetExpr(expr, escaping);
        return;
      case "tryExpr":
        this.walkExpr(expr.operand, escaping);
        return;
      case "matchExpr":
        this.walkMatch(expr, escaping);
        return;
      case "lambda":
        this.checkLambda(expr);
        return;
      case "pipe":
        this.walkExpr(expr.left, escaping);
        this.walkExpr(expr.right, escaping);
        return;
      case "assign":
        this.walkAssign(expr, escaping);
        return;
      case "member":
        this.walkExpr(expr.object, escaping);
        return;
      case "index":
        this.walkExpr(expr.object, escaping);
        this.walkExpr(expr.index, escaping);
        return;
      case "listLiteral":
        for (const element of expr.elements) this.walkExpr(element, escaping);
        return;
      default: {
        const never: never = expr;
        return never;
      }
    }
  }

  private walkCall(call: Call, escaping: boolean): void {
    const borrow = this.borrowOperationOfExpr(call);
    if (borrow !== null) {
      this.takeBorrow(borrow.place, borrow.kind, call.span, null, escaping);
      return;
    }
    if (escaping && this.viewOfTemporary(call)) this.reportTemporaryView(call.span);
    this.walkExpr(call.callee, escaping);
    for (const arg of call.args) this.walkExpr(arg.value, escaping);
  }

  private walkIfExpr(expr: IfExpr, escaping: boolean): void {
    this.walkExpr(expr.condition, false);
    this.endTemporaries();
    this.walkBranches([
      () => this.enterBlock(expr.then),
      () => {
        if (expr.else.kind === "block") this.enterBlock(expr.else);
        else this.walkExpr(expr.else, escaping);
      },
    ]);
  }

  private walkIfLetExpr(expr: IfLetExpr, escaping: boolean): void {
    this.walkExpr(expr.value, false);
    this.endTemporaries();
    const branches: (() => void)[] = [
      () => {
        this.depth++;
        this.scopeStack.push([]);
        this.declarePattern(expr.pattern);
        this.enterBlock(expr.then);
        this.exitScope();
        this.depth--;
      },
    ];
    if (expr.else !== null) {
      branches.push(() => {
        const otherwise = expr.else;
        if (otherwise === null) return;
        if (otherwise.kind === "block") this.enterBlock(otherwise);
        else if (otherwise.kind === "ifExpr") this.walkIfExpr(otherwise, escaping);
        else this.walkIfLetExpr(otherwise, escaping);
      });
    }
    this.walkBranches(branches);
  }

  private walkMatch(expr: MatchExpr, escaping: boolean): void {
    this.walkExpr(expr.subject, false);
    this.endTemporaries();
    this.walkBranches(
      expr.arms.map((arm) => (): void => {
        this.depth++;
        this.scopeStack.push([]);
        this.declarePattern(arm.pattern);
        this.walkExpr(arm.body, escaping);
        this.exitScope();
        this.depth--;
      }),
    );
  }

  /** A lambda body is checked as its own function: its parameters are the only places in scope. */
  private checkLambda(expr: Lambda): void {
    const nested = new FnChecker(this.file, this.fnName, this.resolution);
    nested.check(expr.params, expr.body);
  }

  private walkAssign(expr: Assign, escaping: boolean): void {
    const target = ungroup(expr.target);
    const place = target.kind === "ident" ? this.placeOfSymbol(symbolIdAt(this.resolution, target.span)) : null;
    if (place !== null) {
      // Reassignment releases the borrow the binding held before the new value is taken.
      this.endBorrowsHeldBy(place.symbol);
      if (expr.op !== "=") {
        // A compound assignment reads the place before it writes it.
        this.readPlace(place, target.span);
      }
      const borrow = this.borrowOperationOfExpr(expr.value);
      if (borrow !== null) {
        this.takeBorrow(
          borrow.place,
          borrow.kind,
          expr.value.span,
          { symbol: place.symbol, name: place.name, depth: place.depth },
          escaping,
        );
      } else {
        if (this.viewOfTemporary(expr.value)) this.reportTemporaryView(expr.value.span);
        this.walkExpr(expr.value, escaping);
      }
      const live = this.liveBorrowsOf(place.symbol);
      const borrowed = live[0];
      if (borrowed !== undefined) {
        this.file.emit(
          "E6002",
          expr.span,
          `\`${place.name}\` is assigned in \`${this.fnName}\` while ${this.holderText(borrowed)}.`,
        );
      }
      place.moved = false;
      place.movedBy = null;
      return;
    }
    const base = this.basePlaceOf(target);
    if (base !== null) {
      if (base.moved) {
        this.readPlace(base, expr.span);
      } else {
        const live = this.liveBorrowsOf(base.symbol);
        const borrowed = live[0];
        if (borrowed !== undefined) {
          this.file.emit(
            "E6002",
            expr.span,
            `\`${base.name}\` is assigned in \`${this.fnName}\` while ${this.holderText(borrowed)}.`,
          );
        }
      }
    }
    this.walkExpr(target, escaping);
    this.walkExpr(expr.value, escaping);
  }

  /** The place a member or index target is a part of: `a.x` and `a[i]` are mutations of `a`. */
  private basePlaceOf(expr: Expr): Place | null {
    let current = ungroup(expr);
    for (;;) {
      if (current.kind === "member") current = ungroup(current.object);
      else if (current.kind === "index") current = ungroup(current.object);
      else break;
    }
    return this.placeOfIdent(current);
  }

  /* ---- the borrow operations -------------------------------------------------------------- */

  /** Recognise a borrow expression: `x.borrow()`, `x.borrow_mut()`, `borrow(x)`, `borrow_mut(x)`. */
  private borrowOperationOfExpr(expr: Expr): { readonly place: Place; readonly kind: BorrowKind } | null {
    const inner = ungroup(expr);
    if (inner.kind !== "call") return null;
    return this.borrowOperation(inner);
  }

  /** A view constructor call: `bufferView(parent, offset, length)` or `buffer_view(parent, offset,
   *  length)`, and the qualified `std.memory.bufferView(...)` / `std.memory.buffer_view(...)`. A
   *  callee name that resolves to a declaration of the file is a user function, not the
   *  constructor, and a member call is the constructor only on the `std.memory` module path. The
   *  constructor takes three arguments (parent, offset, length): a call of another arity is not
   *  one. */
  private isViewCall(call: Call): boolean {
    if (call.args.length !== 3) return false;
    const callee = ungroup(call.callee);
    if (callee.kind === "member") {
      if (!VIEW_OPERATIONS.includes(callee.name)) return false;
      const receiver = ungroup(callee.object);
      if (receiver.kind !== "member" || receiver.name !== "memory") return false;
      const module = ungroup(receiver.object);
      return module.kind === "ident" && module.name === "std";
    }
    if (callee.kind !== "ident") return false;
    if (!VIEW_OPERATIONS.includes(callee.name)) return false;
    return symbolIdAt(this.resolution, callee.span) === null;
  }

  /** True when `expr` is a view taken of a temporary: the parent argument is not a place, so the
   *  temporary is dropped at the end of the statement that made the view (E6001). A projection of
   *  a live place (`a.x`, `a[i]`) is a place (`basePlaceOf`), not a temporary. */
  private viewOfTemporary(expr: Expr): boolean {
    const inner = ungroup(expr);
    if (inner.kind !== "call" || !this.isViewCall(inner)) return false;
    const parent = inner.args[0];
    return parent !== undefined && this.basePlaceOf(parent.value) === null;
  }

  private reportTemporaryView(span: Span): void {
    this.file.emit(
      "E6001",
      span,
      `the view in \`${this.fnName}\` is taken of a temporary, which is dropped at the end of the statement.`,
    );
  }

  private borrowOperation(call: Call): { readonly place: Place; readonly kind: BorrowKind } | null {
    const callee = ungroup(call.callee);
    if (this.isViewCall(call)) {
      // A view is a shared borrow of its parent: the first argument is the parent place.
      const parent = call.args[0];
      if (parent === undefined) return null;
      const place = this.basePlaceOf(parent.value);
      return place === null ? null : { place, kind: "shared" };
    }
    if (callee.kind === "member") {
      const kind = BORROW_OPERATIONS[callee.name];
      if (kind === undefined || call.args.length !== 0) return null;
      const place = this.placeOfIdent(callee.object);
      return place === null ? null : { place, kind };
    }
    if (callee.kind === "ident") {
      const kind = BORROW_OPERATIONS[callee.name];
      if (kind === undefined || call.args.length !== 1) return null;
      // A name that resolves to a declaration of the file is a user function, not the operation.
      if (symbolIdAt(this.resolution, callee.span) !== null) return null;
      const arg = call.args[0];
      if (arg === undefined) return null;
      const place = this.placeOfIdent(arg.value);
      return place === null ? null : { place, kind };
    }
    return null;
  }
}

/* ------------------------------------------------------------------ the file */

/** The checker of one file: collects the diagnostics of every function and orders them. */
class OwnershipChecker {
  private readonly diagnostics: OwnershipDiagnostic[] = [];
  private readonly seen = new Set<string>();
  private readonly functions: FunctionOwnership[] = [];

  constructor(
    private readonly ast: SourceFile,
    private readonly resolution: ResolveResult,
  ) {}

  run(): OwnershipCheckResult {
    for (const item of this.ast.items) {
      if (item.kind === "fnDecl") {
        this.checkFunction(item.name, item.span, item.params, item.body);
      } else if (item.kind === "implDecl") {
        for (const method of item.methods) {
          this.checkFunction(`${item.name}.${method.name}`, method.span, method.params, method.body);
        }
      } else if (item.kind === "agentDecl") {
        for (const member of item.items) {
          if (member.kind === "taskDecl") {
            this.checkFunction(`${item.name}.${member.name}`, member.span, member.params, member.body);
          } else if (member.kind === "fnDecl") {
            this.checkFunction(`${item.name}.${member.name}`, member.span, member.params, member.body);
          }
        }
      }
    }
    this.diagnostics.sort(compareOwnershipDiagnostics);
    return { ast: this.ast, functions: this.functions, diagnostics: this.diagnostics };
  }

  /** Record a diagnostic. The same span, code and detail is recorded once, so a loop body that is
   *  walked twice reports once. */
  emit(code: OwnershipDiagnosticCode, span: Span, detail: string): void {
    const key = `${span.start}:${span.end}:${code}:${detail}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.diagnostics.push(ownershipDiagnostic(code, span, detail));
  }

  private checkFunction(
    name: string,
    span: Span,
    params: readonly Param[],
    body: Block | Expr,
  ): void {
    const before = this.diagnostics.length;
    const checker = new FnChecker(this, name, this.resolution);
    const counts = checker.check(params, body);
    this.functions.push({
      name,
      span,
      moves: counts.moves,
      borrows: counts.borrows,
      diagnostics: this.diagnostics.length - before,
    });
  }
}

/* ------------------------------------------------------------------ helpers */

/** Strip the `group` nodes the AST keeps for parentheses. */
function ungroup(expr: Expr): Expr {
  let current = expr;
  while (current.kind === "group") current = current.expression;
  return current;
}

/** The head type name of a type expression: `list[int]` and `Point?` give `list` and `Point`;
 *  `null` when the type is a union, a function type, or absent. */
function typeHeadName(type: Type | null): string | null {
  let current = type;
  for (;;) {
    if (current === null) return null;
    if (current.kind === "typeOptional") {
      current = current.inner;
      continue;
    }
    if (current.kind === "typeRef") return current.name;
    return null;
  }
}

/** Whether a place with this annotation owns its value: `true` for an owned type, `false` for a
 *  copy primitive, `null` when the source gives no annotation to read (the type is inferred). */
function ownedByAnnotation(type: Type | null): boolean | null {
  if (type === null) return null;
  const head = typeHeadName(type);
  if (head === null) return true;
  return !COPY_TYPES.includes(head);
}
