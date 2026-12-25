/** Setu compiler — the minimal LSP server (WP-064: LSP — diagnostics and hover; WP-065: LSP —
 * go to definition and references).
 *
 * One small Language Server Protocol 3.17 server over JSON-RPC 2.0. It offers what an editor
 * needs to be useful on a file it cannot compile yet:
 *
 *   - **diagnostics** — `textDocument/didOpen` and `textDocument/didChange` run the whole front
 *     end (`analyzeSource`, the same pipeline `setuc check` runs) and publish the diagnostics
 *     with `textDocument/publishDiagnostics`. Full text sync (`textDocumentSync: 1`): the editor
 *     sends the whole buffer, so the server keeps no incremental state;
 *   - **hover** — `textDocument/hover` answers with the symbol at the position: its kind, its
 *     declaration signature when the module description has one (`describeModule`, the shape
 *     `setuc explain` prints) and its type from the typed view (`typeCheckProgram`);
 *   - **go to definition** — `textDocument/definition` answers with the `Location` of the
 *     declaration the identifier under the cursor binds to: the span the symbol table recorded
 *     for the symbol (`Symbol.declaration`), in the same document;
 *   - **references** — `textDocument/references` answers with every binding that resolves to the
 *     same symbol id — the declaration and every use — as a list of `Location`s.
 *
 * The surface is deliberately small: `initialize`, `initialized`, `textDocument/didOpen`,
 * `textDocument/didChange`, `textDocument/didClose`, `textDocument/hover`,
 * `textDocument/definition`, `textDocument/references`, `shutdown`, `exit`.
 * A request for any other method is answered with `-32601` (method not found); an unknown
 * notification is ignored, as the protocol requires.
 *
 * ## Single document
 *
 * The server holds the documents the client opened and nothing else: a definition or a
 * reference is answered inside the document the request names, from that document's own symbol
 * table. A symbol declared in another file is not followed — the compiler resolves one file at
 * a time (PASS-006).
 *
 * ## Declaration ranges
 *
 * A `Location` for a declaration carries the span the symbol table records for it, which is the
 * span of the declaring node (`fn add(...) { ... }` for a function, `a: int` for a parameter)
 * and not the name token alone: the AST keeps no span for the name alone. A definition and the
 * declaration entry of a reference list therefore agree.
 *
 * ## Pure core, thin transport
 *
 * `LspServer.handleMessage(message)` is the core: it takes one parsed JSON-RPC message and returns
 * the messages to send back (a response, a `publishDiagnostics` notification, or nothing). It
 * touches no stream, no clock and no filesystem, so a test drives the whole server by handing it
 * parsed messages — that is what `tests/lsp/server.test.ts` does.
 *
 * `serveStdio` is the transport and nothing else: it frames stdin with `Content-Length` headers,
 * hands each parsed message to `handleMessage`, and writes each outgoing message back to stdout
 * with the same framing. `LspMessageReader` holds the framing so the reader can be tested on its
 * own.
 *
 * Positions: LSP counts lines and characters from 0, in UTF-16 code units; the compiler's spans
 * are UTF-8 byte offsets (`src/frontend/token.ts`). `positionAtOffset` and `offsetAtPosition`
 * are the two conversions, and every range the server sends is computed from a span with them.
 *
 * Plan: WP-064 (LSP — diagnostics and hover) and WP-065 (LSP — go to definition and
 * references). Uses PASS-040 (diagnostic record), PASS-006 (symbol table, `resolveNames`),
 * PASS-010 (typed view, `typeCheckProgram`) and WP-047 (`analyzeSource`, `describeModule`).
 */

import { pathToFileURL } from "node:url";

import { SETUC_VERSION, analyzeSource, describeModule, type ModuleDescriptionItem } from "../cli.js";
import { compareDiagnostics, fromDiagnostic, type DiagnosticRecord } from "../diagnostics/record.js";
import type { IdentifierBinding, ResolveResult } from "../frontend/name-resolution.js";
import type { Diagnostic, Severity, Span } from "../frontend/token.js";
import type { SourceFile } from "../frontend/ast.js";
import { SYNTHETIC_SPAN, type Symbol as SetuSymbol } from "../frontend/symbols.js";
import { typeCheckProgram, type ProgramCheckResult } from "../typecheck/decls.js";
import { renderType } from "../types/types.js";

/** The name the server reports in `serverInfo` and in the `source` field of every diagnostic. */
export const LSP_SERVER_NAME = "setuc-lsp";

/** The version the server reports: the compiler's own (`SETUC_VERSION`). */
export const LSP_SERVER_VERSION = SETUC_VERSION;

/** The one capability set the server advertises. `textDocumentSync: 1` is full sync (the editor
 *  sends the whole document on every change); `hoverProvider: true` is the hover request;
 *  `definitionProvider: true` is `textDocument/definition` and `referencesProvider: true` is
 *  `textDocument/references`. */
export const LSP_CAPABILITIES = Object.freeze({
  textDocumentSync: 1,
  hoverProvider: true,
  definitionProvider: true,
  referencesProvider: true,
});

// ---- JSON-RPC -----------------------------------------------------------------------------------

/** A request or response id: a number or a string, or `null` for a notification the client sent
 *  with no id. */
export type JsonRpcId = number | string | null;

/** A response to a request. `result` and `error` are mutually exclusive in the protocol; the
 *  shape here is a union of the two. */
export type LspResponse =
  | { readonly jsonrpc: "2.0"; readonly id: JsonRpcId; readonly result: unknown }
  | {
      readonly jsonrpc: "2.0";
      readonly id: JsonRpcId;
      readonly error: { readonly code: number; readonly message: string };
    };

/** A notification: a message with a method and no id. */
export interface LspNotification {
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params?: unknown;
}

/** Everything the core can emit: a response to a request or a notification to the client. */
export type LspOutgoing = LspResponse | LspNotification;

/** The JSON-RPC error code for a method the server does not implement. */
export const METHOD_NOT_FOUND = -32601;

/** The JSON-RPC error code for a request that arrives before `initialize`. */
export const SERVER_NOT_INITIALIZED = -32002;

/** The JSON-RPC error code for a message the server cannot read as a request. */
export const INVALID_REQUEST = -32600;

// ---- the LSP data the server reads and writes ---------------------------------------------------

/** A position in a document: 0-based line, and a 0-based character offset in UTF-16 code units,
 *  which is what LSP 3.17 specifies when the client declares no position encoding. */
export interface LspPosition {
  readonly line: number;
  readonly character: number;
}

/** A range in a document: a start and an end position, end-exclusive. */
export interface LspRange {
  readonly start: LspPosition;
  readonly end: LspPosition;
}

/** The severities LSP numbers: 1 error, 2 warning, 3 information, 4 hint. */
export const LSP_SEVERITY = Object.freeze({ error: 1, warning: 2, info: 3, hint: 4 } as const);

/** One diagnostic as the server publishes it. */
export interface LspDiagnostic {
  readonly range: LspRange;
  readonly severity: number;
  readonly code: string;
  readonly source: string;
  readonly message: string;
}

/** The result of `textDocument/hover`: markdown, and the range of the identifier hovered over
 *  when the position landed on one. */
export interface LspHover {
  readonly contents: { readonly kind: "markdown"; readonly value: string };
  readonly range?: LspRange;
}

/** A location in a document: the URI and the range. What `textDocument/definition` answers with
 *  and what `textDocument/references` answers with a list of. */
export interface LspLocation {
  readonly uri: string;
  readonly range: LspRange;
}

/** The options of `textDocument/references`: whether the declaration is part of the answer
 *  (`context.includeDeclaration` in LSP 3.17, true when the client does not say). */
export interface ReferenceOptions {
  readonly includeDeclaration?: boolean;
}

/** The `initialize` result. */
export interface InitializeResult {
  readonly capabilities: typeof LSP_CAPABILITIES;
  readonly serverInfo: { readonly name: string; readonly version: string };
}

/** One open document: the URI the editor knows it by, its version and its whole text. */
interface OpenDocument {
  readonly uri: string;
  readonly version: number;
  readonly text: string;
}

// ---- positions ----------------------------------------------------------------------------------

/** The number of UTF-8 bytes a string takes: the unit the compiler's spans count in. */
function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** The LSP position of a UTF-8 byte offset in `source`.
 *
 * Lines and characters both count from 0, and a character counts UTF-16 code units (so a
 * character outside the basic plane is two). A `\r` is not a column of its own, so a CRLF file
 * gives the same positions as an LF one. An offset past the end clamps to the end.
 */
export function positionAtOffset(source: string, byteOffset: number): LspPosition {
  const limit = Math.max(0, byteOffset);
  let line = 0;
  let character = 0;
  let bytes = 0;
  for (const ch of source) {
    if (bytes >= limit) break;
    bytes += byteLength(ch);
    if (ch === "\n") {
      line += 1;
      character = 0;
    } else if (ch !== "\r") {
      character += ch.length;
    }
  }
  return { line, character };
}

/** The UTF-8 byte offset of an LSP position in `source`: the inverse of `positionAtOffset`.
 *
 * A line past the end clamps to the end of the text, a character past the end of its line clamps
 * to the line's end, and a negative value counts as 0.
 */
export function offsetAtPosition(source: string, position: LspPosition): number {
  const targetLine = Math.max(0, Math.floor(position.line));
  const targetCharacter = Math.max(0, Math.floor(position.character));
  let line = 0;
  let index = 0;
  while (line < targetLine && index < source.length) {
    if (source.charAt(index) === "\n") line += 1;
    index += 1;
  }
  let units = 0;
  while (units < targetCharacter && index < source.length) {
    const ch = source.charAt(index);
    if (ch === "\n") break;
    index += 1;
    if (ch === "\r") continue;
    units += 1;
  }
  return byteLength(source.slice(0, index));
}

/** The LSP range of a byte span in `source`. */
export function rangeOfSpan(source: string, span: Span): LspRange {
  return {
    start: positionAtOffset(source, span.start),
    end: positionAtOffset(source, span.end),
  };
}

// ---- diagnostics --------------------------------------------------------------------------------

/** The LSP severity number of a compiler severity. */
function lspSeverity(severity: Severity): number {
  if (severity === "error") return LSP_SEVERITY.error;
  if (severity === "warning") return LSP_SEVERITY.warning;
  return LSP_SEVERITY.info;
}

/** The range of a diagnostic record: its span when the pass recorded one, and otherwise a
 *  one-character range at the line and column the record names (both 1-based there, 0-based
 *  here). */
function rangeOfRecord(source: string, record: DiagnosticRecord): LspRange {
  if (record.location.span !== undefined) return rangeOfSpan(source, record.location.span);
  const line = Math.max(0, record.location.line - 1);
  const character = Math.max(0, record.location.column - 1);
  return { start: { line, character }, end: { line, character: character + 1 } };
}

/** Turn the per-pass diagnostics of a file into the LSP diagnostics the server publishes.
 *
 * Each diagnostic goes through the shared record (`fromDiagnostic`), so the published `code` is
 * the same stable code `setuc check --format sarif` reports, the `message` is the record's title
 * and cause, and the order is the record order (`compareDiagnostics`): file, line, column, code.
 */
export function toLspDiagnostics(
  source: string,
  uri: string,
  diagnostics: readonly Diagnostic[],
): LspDiagnostic[] {
  const records = diagnostics
    .map((diagnostic) => fromDiagnostic(diagnostic, uri, source))
    .sort(compareDiagnostics);
  return records.map((record) => ({
    range: rangeOfRecord(source, record),
    severity: lspSeverity(record.severity),
    code: record.code,
    source: LSP_SERVER_NAME,
    message: `${record.title}: ${record.cause}`,
  }));
}

// ---- hover --------------------------------------------------------------------------------------

/** The symbol kinds `describeModule` describes at module level: the kinds whose item carries a
 *  signature. Every other symbol kind (a parameter, a local, a field) hovers with its type. */
const DESCRIBED_KINDS: readonly string[] = [
  "fn",
  "struct",
  "enum",
  "trait",
  "impl",
  "typeAlias",
  "const",
  "agent",
  "macro",
];

/** The declaration text of one module-description item, or `null` for an item with no signature
 *  (`stmt`, `import`, `module`). */
function itemSignature(item: ModuleDescriptionItem): string | null {
  switch (item.kind) {
    case "fn":
      return item.signature;
    case "struct":
      return `struct ${item.name} { ${item.fields.join(", ")} }`;
    case "enum":
      return `enum ${item.name} { ${item.variants.join(", ")} }`;
    case "trait":
      return `trait ${item.name} { ${item.methods.join(", ")} }`;
    case "impl":
      return `impl ${item.name}${item.forType === null ? "" : ` for ${item.forType}`} { ${item.methods.join(", ")} }`;
    case "typeAlias":
      return `type ${item.name} = ${item.type}`;
    case "const":
      return `const ${item.name}`;
    case "agent":
      return `agent ${item.name} { ${item.items.join(", ")} }`;
    case "macro":
      return `macro ${item.name}(${item.params.join(", ")})`;
    case "module":
    case "import":
    case "stmt":
      return null;
  }
}

/** The declaration signature of a symbol from the module description, when it has one.
 *
 * The match is by name and by the line the declaration starts on, so a local that shadows a
 * module item does not pick up the module item's signature.
 */
function signatureOf(ast: SourceFile, source: string, symbol: SetuSymbol): string | null {
  if (!DESCRIBED_KINDS.includes(symbol.kind)) return null;
  const declarationLine = positionAtOffset(source, symbol.declaration.start).line + 1;
  const description = describeModule(ast, source, "");
  for (const item of description.items) {
    if (!("name" in item) || item.name !== symbol.name) continue;
    if (item.kind !== symbol.kind) continue;
    if (item.line !== declarationLine) continue;
    return itemSignature(item);
  }
  return null;
}

/** The type of a binding as text: the type the typed view recorded at its span, and failing that
 *  the type the checker bound to its symbol. `null` when the checker recorded neither (a prelude
 *  item, a builtin type, an enum variant). */
function typeTextOf(checked: ProgramCheckResult, binding: IdentifierBinding): string | null {
  const atSpan = checked.types.typeAtSpan(binding.span);
  if (atSpan !== null) return renderType(atSpan);
  const atSymbol = checked.symbolTypes.get(binding.symbol);
  return atSymbol === undefined ? null : renderType(atSymbol);
}

/** The binding whose span holds `offset`: the narrowest one when spans nest, which is the
 *  identifier the cursor is on rather than the declaration that encloses it.
 *
 * `role` narrows the search to the bindings of one role: a *use* binding's span is exactly the
 *  identifier node, while a *declaration* binding's span is the whole declaring node (a function
 *  declaration's span covers its body), so a use is the more precise answer when both match. */
function bindingAtOffset(
  bindings: readonly IdentifierBinding[],
  offset: number,
  role?: IdentifierBinding["role"],
): IdentifierBinding | null {
  let best: IdentifierBinding | null = null;
  let bestWidth = Number.POSITIVE_INFINITY;
  for (const binding of bindings) {
    if (role !== undefined && binding.role !== role) continue;
    if (binding.span.start > offset || offset >= binding.span.end) continue;
    const width = binding.span.end - binding.span.start;
    if (width < bestWidth || (width === bestWidth && best !== null && binding.span.start > best.span.start)) {
      best = binding;
      bestWidth = width;
    }
  }
  return best;
}

/** True when `ch` can be part of an identifier: the cursor just after one still hovers over it. */
function isIdentifierChar(ch: string): boolean {
  return ch !== "" && /[A-Za-z0-9_]/.test(ch);
}

/** The binding the cursor at `position` is on, or `null` when no identifier is there.
 *
 * A use binding names exactly the identifier under the cursor; a declaration binding covers
 * the whole declaring node, so it is the answer only when no use is there. The cursor just
 * after an identifier still counts as on it.
 */
function bindingAtPosition(
  source: string,
  resolution: ResolveResult,
  position: LspPosition,
): IdentifierBinding | null {
  const offset = offsetAtPosition(source, position);
  const after = isIdentifierChar(source.charAt(offset - 1)) ? offset - 1 : null;
  return (
    bindingAtOffset(resolution.bindings, offset, "use") ??
    (after === null ? null : bindingAtOffset(resolution.bindings, after, "use")) ??
    bindingAtOffset(resolution.bindings, offset) ??
    (after === null ? null : bindingAtOffset(resolution.bindings, after))
  );
}

/** True when a symbol has no declaration in the source: a builtin, a prelude item, a type the
 *  checker synthesised. Its declaration span is `SYNTHETIC_SPAN`, so there is nowhere to go. */
function hasNoSourceDeclaration(symbol: SetuSymbol): boolean {
  return (
    symbol.declaration.start === SYNTHETIC_SPAN.start && symbol.declaration.end === SYNTHETIC_SPAN.end
  );
}

/** The identifier the cursor at `offset` is on in `source`, as text, or `null` when the cursor
 *  is on no identifier (on whitespace, on an operator, on a keyword of its own). A cursor just
 *  after an identifier counts as on it, the rule the hover follows too. */
function identifierTextAt(source: string, offset: number): string | null {
  const isChar = (index: number): boolean => isIdentifierChar(source.charAt(index));
  let start: number;
  let end: number;
  if (isChar(offset)) {
    start = offset;
    end = offset + 1;
  } else if (isChar(offset - 1)) {
    start = offset - 1;
    end = offset;
  } else {
    return null;
  }
  while (start > 0 && isChar(start - 1)) start -= 1;
  while (end < source.length && isChar(end)) end += 1;
  return source.slice(start, end);
}

/** The binding of the identifier the cursor at `position` is on, for definition and references.
 *
 * The lookup is the hover's (`bindingAtPosition`), with one more rule: a *declaration* binding's
 * span is the whole declaring node, so a cursor anywhere inside that node would otherwise match
 * it — the cursor on the `+` of a function body would report the enclosing function. A
 * declaration binding therefore counts only when the cursor is on an identifier and that
 * identifier is the declared name. A use binding needs no such rule: its span is the identifier
 * itself.
 */
function bindingForNavigation(
  source: string,
  resolution: ResolveResult,
  position: LspPosition,
): IdentifierBinding | null {
  const binding = bindingAtPosition(source, resolution, position);
  if (binding === null) return null;
  if (binding.role === "declaration") {
    const symbol = resolution.symbols.symbol(binding.symbol);
    const text = identifierTextAt(source, offsetAtPosition(source, position));
    if (text !== symbol.name) return null;
  }
  return binding;
}

/** The markdown a hover shows: the symbol's kind and name, its declaration signature when the
 *  module description has one, and its type when the checker recorded one. */
function renderHover(symbol: SetuSymbol, signature: string | null, typeText: string | null): string {
  const lines: string[] = [`\`${symbol.kind}\` \`${symbol.name}\``];
  if (signature !== null) lines.push("", "```setu", signature, "```");
  if (typeText !== null) lines.push("", `type: \`${typeText}\``);
  return lines.join("\n");
}

/** The hover for a position in a source text, or `null` when no identifier is there.
 *
 * The position is converted to a byte offset, the offset is looked up among the identifier
 * bindings of name resolution (`resolveNames`, which `typeCheckProgram` runs), and the symbol it
 * binds to supplies the hover: kind, declaration signature and type. A cursor at the end of an
 * identifier (just after its last character) hovers over that identifier too.
 */
export function hoverAt(source: string, position: LspPosition): LspHover | null {
  const checked = typeCheckProgram(source);
  const resolution: ResolveResult = checked.resolution;
  const binding = bindingAtPosition(source, resolution, position);
  if (binding === null) return null;
  const symbol = resolution.symbols.symbol(binding.symbol);
  const signature = signatureOf(checked.ast, source, symbol);
  const typeText = typeTextOf(checked, binding);
  return {
    contents: { kind: "markdown", value: renderHover(symbol, signature, typeText) },
    range: rangeOfSpan(source, binding.span),
  };
}

// ---- go to definition and references ------------------------------------------------------------

/** The definition of the identifier at `position`: the declaration of the symbol the identifier
 *  binds to, as a `Location` in `uri`.
 *
 * `null` when no identifier is there, and `null` when the symbol has no declaration in the
 * source — a builtin type, a prelude item, a type the checker synthesised: its declaration span
 * is `SYNTHETIC_SPAN`, so a jump would land on the start of the file for no reason.
 *
 * The range is the span the symbol table recorded for the declaration (`Symbol.declaration`):
 * the declaring node, which for a function is the whole `fn ... { ... }` (the AST keeps no span
 * for the name token alone).
 */
export function definitionAt(source: string, position: LspPosition, uri: string): LspLocation | null {
  const checked = typeCheckProgram(source);
  const resolution: ResolveResult = checked.resolution;
  const binding = bindingForNavigation(source, resolution, position);
  if (binding === null) return null;
  const symbol = resolution.symbols.symbol(binding.symbol);
  if (hasNoSourceDeclaration(symbol)) return null;
  return { uri, range: rangeOfSpan(source, symbol.declaration) };
}

/** Every binding that resolves to the same symbol as the identifier at `position`, as
 *  `Location`s in `uri`: the declaration and each use.
 *
 * The match is by symbol id, so a use of a shadowing declaration is not in the list and a use
 * of the shadowed symbol is. Two bindings on one span are reported once, and the list is in
 * source order (by start offset, then by end). An empty list when no identifier is there.
 *
 * `options.includeDeclaration` (the client's `context.includeDeclaration`) drops the
 * declaration from the list when it is false; it is true when the client does not say.
 */
export function referencesAt(
  source: string,
  position: LspPosition,
  uri: string,
  options: ReferenceOptions = {},
): LspLocation[] {
  const includeDeclaration = options.includeDeclaration ?? true;
  const checked = typeCheckProgram(source);
  const resolution: ResolveResult = checked.resolution;
  const binding = bindingForNavigation(source, resolution, position);
  if (binding === null) return [];
  const symbolId = binding.symbol;
  const spans: Span[] = [];
  const seen = new Set<string>();
  const add = (span: Span): void => {
    if (span.start === SYNTHETIC_SPAN.start && span.end === SYNTHETIC_SPAN.end) return;
    const key = `${span.start}:${span.end}`;
    if (seen.has(key)) return;
    seen.add(key);
    spans.push(span);
  };
  for (const candidate of resolution.bindings) {
    if (candidate.symbol !== symbolId) continue;
    if (!includeDeclaration && candidate.role === "declaration") continue;
    add(candidate.span);
  }
  // A symbol the table has no binding for (it should not happen: every binding names a symbol)
  // still has a declaration to point at.
  if (spans.length === 0) {
    const symbol = resolution.symbols.symbol(symbolId);
    if (includeDeclaration && !hasNoSourceDeclaration(symbol)) add(symbol.declaration);
  }
  spans.sort((left, right) => left.start - right.start || left.end - right.end);
  return spans.map((span) => ({ uri, range: rangeOfSpan(source, span) }));
}

// ---- the core -----------------------------------------------------------------------------------

/** Read a value as a plain object, or `null` when it is not one. */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** A string property of a record, or `null`. */
function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

/** A boolean property of a record, or `null`. */
function booleanField(record: Record<string, unknown>, key: string): boolean | null {
  const value = record[key];
  return typeof value === "boolean" ? value : null;
}

/** A number property of a record, or `null`. */
function numberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The `textDocument` object of `params`, or `null`. */
function textDocumentOf(params: unknown): Record<string, unknown> | null {
  const record = asRecord(params);
  if (record === null) return null;
  return asRecord(record.textDocument);
}

/** A position of a request, or `null` when the params carry no readable position. */
function positionOf(params: unknown): LspPosition | null {
  const record = asRecord(params);
  if (record === null) return null;
  const position = asRecord(record.position);
  if (position === null) return null;
  const line = numberField(position, "line");
  const character = numberField(position, "character");
  if (line === null || character === null) return null;
  return { line, character };
}

/** A successful response to a request. */
function result(id: JsonRpcId, value: unknown): LspResponse {
  return { jsonrpc: "2.0", id, result: value };
}

/** An error response to a request. */
function errorResponse(id: JsonRpcId, code: number, message: string): LspResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** The id of a message when it is a request, and `null` when it is a notification. */
function idOf(message: Record<string, unknown>): JsonRpcId | null {
  if (!("id" in message)) return null;
  const id = message.id;
  if (typeof id === "number" || typeof id === "string") return id;
  return null;
}

/** The LSP server: the document store and the message handler. One instance serves one client.
 *
 * `handleMessage` is the whole protocol. It is a pure function of the message and the state the
 * earlier messages left, and it returns every message the server should send in reply — a
 * response for a request, a `publishDiagnostics` notification for an open or changed document,
 * or an empty list for a notification it answers with nothing.
 */
export class LspServer {
  private readonly documents = new Map<string, OpenDocument>();
  private initialized = false;
  private shutdownRequested = false;
  private exited = false;

  /** True once `initialize` has been answered. */
  get isInitialized(): boolean {
    return this.initialized;
  }

  /** True once `shutdown` has been received: the client expects only `exit` afterwards. */
  get isShutdownRequested(): boolean {
    return this.shutdownRequested;
  }

  /** True once `exit` has been received: the transport should stop reading. */
  get hasExited(): boolean {
    return this.exited;
  }

  /** The URIs of the documents the client has open, in the order they were opened. */
  openDocuments(): readonly string[] {
    return [...this.documents.keys()];
  }

  /** Handle one parsed JSON-RPC message and return everything to send back. */
  handleMessage(message: unknown): LspOutgoing[] {
    const record = asRecord(message);
    if (record === null) return [];
    const method = stringField(record, "method");
    if (method === null) return []; // a response from the client: the server sends no requests
    const id = idOf(record);

    if (!this.initialized && method !== "initialize" && method !== "exit") {
      return id === null
        ? []
        : [errorResponse(id, SERVER_NOT_INITIALIZED, "The server has not been initialized.")];
    }

    switch (method) {
      case "initialize":
        return [this.initialize(id)];
      case "initialized":
        return [];
      case "shutdown":
        this.shutdownRequested = true;
        return [result(id, null)];
      case "exit":
        this.exited = true;
        return [];
      case "textDocument/didOpen":
        return this.didOpen(record.params);
      case "textDocument/didChange":
        return this.didChange(record.params);
      case "textDocument/didClose":
        return this.didClose(record.params);
      case "textDocument/hover":
        return [this.hover(id, record.params)];
      case "textDocument/definition":
        return [this.definition(id, record.params)];
      case "textDocument/references":
        return [this.references(id, record.params)];
      default:
        return id === null ? [] : [errorResponse(id, METHOD_NOT_FOUND, `Unknown method: ${method}`)];
    }
  }

  /** `initialize`: answer with the capabilities and the server's name and version. */
  private initialize(id: JsonRpcId | null): LspResponse {
    this.initialized = true;
    const result: InitializeResult = {
      capabilities: LSP_CAPABILITIES,
      serverInfo: { name: LSP_SERVER_NAME, version: LSP_SERVER_VERSION },
    };
    return { jsonrpc: "2.0", id, result };
  }

  /** `textDocument/didOpen`: store the text and publish its diagnostics. */
  private didOpen(params: unknown): LspOutgoing[] {
    const document = textDocumentOf(params);
    if (document === null) return [];
    const uri = stringField(document, "uri");
    const text = stringField(document, "text");
    if (uri === null || text === null) return [];
    const version = numberField(document, "version") ?? 0;
    this.documents.set(uri, { uri, version, text });
    return [this.publishDiagnostics(uri, text)];
  }

  /** `textDocument/didChange`: full sync, so the last change carries the whole text. */
  private didChange(params: unknown): LspOutgoing[] {
    const document = textDocumentOf(params);
    if (document === null) return [];
    const uri = stringField(document, "uri");
    if (uri === null) return [];
    const record = asRecord(params);
    const changes = record === null ? null : record["contentChanges"];
    const list = Array.isArray(changes) ? changes : [];
    const last = list.length === 0 ? null : asRecord(list[list.length - 1]);
    const text = last === null ? null : stringField(last, "text");
    if (text === null) return [];
    const version = numberField(document, "version") ?? (this.documents.get(uri)?.version ?? 0);
    this.documents.set(uri, { uri, version, text });
    return [this.publishDiagnostics(uri, text)];
  }

  /** `textDocument/didClose`: forget the document and clear its diagnostics. */
  private didClose(params: unknown): LspOutgoing[] {
    const document = textDocumentOf(params);
    if (document === null) return [];
    const uri = stringField(document, "uri");
    if (uri === null) return [];
    this.documents.delete(uri);
    return [
      {
        jsonrpc: "2.0",
        method: "textDocument/publishDiagnostics",
        params: { uri, diagnostics: [] },
      },
    ];
  }

  /** `textDocument/hover`: the hover at the position, or `null` when there is none. */
  private hover(id: JsonRpcId | null, params: unknown): LspResponse {
    if (id === null) return result(null, null);
    const document = textDocumentOf(params);
    const uri = document === null ? null : stringField(document, "uri");
    const position = positionOf(params);
    if (uri === null || position === null) return result(id, null);
    const open = this.documents.get(uri);
    if (open === undefined) return result(id, null);
    return result(id, hoverAt(open.text, position));
  }

  /** `textDocument/definition`: the declaration of the identifier at the position, or `null` when
   *  there is none, the document is not open, or the symbol has no declaration in the source. */
  private definition(id: JsonRpcId | null, params: unknown): LspResponse {
    if (id === null) return result(null, null);
    const document = textDocumentOf(params);
    const uri = document === null ? null : stringField(document, "uri");
    const position = positionOf(params);
    if (uri === null || position === null) return result(id, null);
    const open = this.documents.get(uri);
    if (open === undefined) return result(id, null);
    return result(id, definitionAt(open.text, position, uri));
  }

  /** `textDocument/references`: every binding of the symbol at the position, or an empty list.
   *  `context.includeDeclaration` is read from the request when the client sends it. */
  private references(id: JsonRpcId | null, params: unknown): LspResponse {
    if (id === null) return result(null, []);
    const document = textDocumentOf(params);
    const uri = document === null ? null : stringField(document, "uri");
    const position = positionOf(params);
    if (uri === null || position === null) return result(id, []);
    const open = this.documents.get(uri);
    if (open === undefined) return result(id, []);
    const record = asRecord(params);
    const context = record === null ? null : asRecord(record.context);
    const includeDeclaration =
      context === null ? true : booleanField(context, "includeDeclaration") ?? true;
    return result(id, referencesAt(open.text, position, uri, { includeDeclaration }));
  }

  /** The `textDocument/publishDiagnostics` notification for a document's text. */
  private publishDiagnostics(uri: string, text: string): LspNotification {
    const analysis = analyzeSource(text);
    return {
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri, diagnostics: toLspDiagnostics(text, uri, analysis.diagnostics) },
    };
  }
}

/** A fresh server: one document store, no client yet. */
export function createLspServer(): LspServer {
  return new LspServer();
}

// ---- the transport ------------------------------------------------------------------------------

/** Frame one message the way LSP does: a `Content-Length` header, a blank line, then the JSON
 *  body, with the length counted in bytes. */
export function encodeMessage(message: LspOutgoing): Buffer {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
  return Buffer.concat([header, body]);
}

/** Reads `Content-Length` framed messages out of a stream of chunks.
 *
 * `push` takes one chunk and returns every message that became complete with it; a message split
 * across chunks is held until the rest arrives. A body that is not valid JSON is skipped rather
 * than thrown, so one bad message does not take the connection down. */
export class LspMessageReader {
  private buffer: Buffer = Buffer.alloc(0);

  /** Feed one chunk (a `Buffer` or a string) and get the messages it completed, in order. */
  push(chunk: Buffer | string): unknown[] {
    this.buffer = Buffer.concat([
      this.buffer,
      typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk,
    ]);
    const messages: unknown[] = [];
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) break;
      const header = this.buffer.subarray(0, headerEnd).toString("ascii");
      const length = contentLengthOf(header);
      if (length === null) {
        // A header with no usable length: drop it and start again after it.
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + length) break;
      const body = this.buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
      this.buffer = this.buffer.subarray(bodyStart + length);
      try {
        messages.push(JSON.parse(body));
      } catch {
        // Not JSON: ignore the message and keep reading.
      }
    }
    return messages;
  }
}

/** The `Content-Length` of a header block, or `null` when it names no usable length. */
function contentLengthOf(header: string): number | null {
  for (const line of header.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name !== "content-length") continue;
    const value = Number.parseInt(line.slice(colon + 1).trim(), 10);
    if (Number.isInteger(value) && value >= 0) return value;
  }
  return null;
}

/** The stdio transport: read framed messages from `input`, answer them with the core, and write
 *  the replies to `output`. Resolves when the input ends (or after `exit`).
 *
 * This is the only part of the module that touches a stream. The defaults are the process
 * streams, so `node dist/src/lsp/server.js` is a working stdio server; a test can pass its own
 * streams. */
export function serveStdio(
  server: LspServer = createLspServer(),
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<void> {
  return new Promise((resolve) => {
    const reader = new LspMessageReader();
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      input.off("data", onData);
      input.off("end", finish);
      input.off("error", finish);
      resolve();
    };
    const onData = (chunk: Buffer | string): void => {
      for (const message of reader.push(chunk)) {
        for (const outgoing of server.handleMessage(message)) {
          output.write(encodeMessage(outgoing));
        }
      }
      if (server.hasExited) {
        // The client said `exit`: stop reading, so the process can end even when the client
        // keeps the pipe open.
        finish();
        (input as { destroy?: () => void }).destroy?.();
      }
    };
    input.on("data", onData);
    input.on("end", finish);
    input.on("error", finish);
  });
}

// Run as a stdio server when this file is the process entry point.
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  void serveStdio();
}
