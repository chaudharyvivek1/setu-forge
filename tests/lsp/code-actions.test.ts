/** WP-066 — LSP: code actions from diagnostic fixes.
 *
 * The tests drive the pure core (`LspServer.handleMessage`) with parsed JSON-RPC messages, the
 * way `tests/lsp/server.test.ts` and `tests/lsp/definition.test.ts` do, and the pure helper
 * (`codeActionsAt`) directly. The acceptance test is "lsp: code actions from diagnostic fixes".
 *
 * What the surface promises, and what these tests hold it to:
 *
 *   - `initialize` advertises `codeActionProvider: true` alongside the four capabilities the
 *     server already had;
 *   - `textDocument/codeAction` answers with one `CodeAction` per diagnostic whose range overlaps
 *     the requested range — kind `quickfix`, titled with the record's `fix` text, carrying the
 *     published `LspDiagnostic`;
 *   - the action carries an `edit` when the fix is mechanically derivable (an unterminated
 *     string, raw string or block comment; an unclosed bracket or block; a match arm's missing
 *     `=>`; a character, backslash continuation or BOM to delete; a `\r` to turn into `\n`), and
 *     the edit, applied, clears the diagnostic;
 *   - the action carries `setuc.explainDiagnostic` in place of an edit when the fix is not
 *     mechanically derivable (a type mismatch, a missing annotation);
 *   - the answer comes from the text the server holds, not from `context.diagnostics`;
 *     `context.only` filters by kind.
 *
 * Fixtures: `tests/fixtures/lsp/code-actions/unclosed-block.setu` (E2004),
 * `tests/fixtures/lsp/code-actions/unterminated-string.setu` (E1001), and
 * `tests/fixtures/lsp/error.setu` (E4003, from WP-064).
 *
 * Plan: WP-066 (LSP — code actions from diagnostic fixes).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeSource } from "../../src/cli.js";
import { COMPILER_DIAGNOSTIC_TABLE, fromDiagnostic } from "../../src/diagnostics/record.js";
import { DIAGNOSTIC_RECORDS as TYPE_CHECK_RECORDS } from "../../src/typecheck/diagnostics.js";
import {
  DIAGNOSTIC_HELP_COMMAND,
  LSP_CAPABILITIES,
  LSP_SERVER_NAME,
  QUICKFIX_KIND,
  codeActionsAt,
  createLspServer,
  derivedTextEdits,
  offsetAtPosition,
  type LspCodeAction,
  type LspDiagnostic,
  type LspOutgoing,
  type LspRange,
  type LspTextEdit,
} from "../../src/lsp/server.js";

/** The compiled test runs from dist/tests/lsp, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "lsp");
const CODE_ACTION_FIXTURES = join(FIXTURES, "code-actions");

const UNCLOSED_SOURCE = readFileSync(join(CODE_ACTION_FIXTURES, "unclosed-block.setu"), "utf8");
const UNTERMINATED_SOURCE = readFileSync(
  join(CODE_ACTION_FIXTURES, "unterminated-string.setu"),
  "utf8",
);
const TYPE_ERROR_SOURCE = readFileSync(join(FIXTURES, "error.setu"), "utf8");
const CLEAN_SOURCE = readFileSync(join(FIXTURES, "hover.setu"), "utf8");

const UNCLOSED_URI = "file:///fixtures/code-actions/unclosed-block.setu";
const UNTERMINATED_URI = "file:///fixtures/code-actions/unterminated-string.setu";
const TYPE_ERROR_URI = "file:///fixtures/error.setu";
const CLEAN_URI = "file:///fixtures/hover.setu";

/** The `fix` text of a diagnostic code, from the compiler's own record tables: what a code
 *  action's title has to be. The frontend codes live in `COMPILER_DIAGNOSTIC_TABLE`; the type
 *  checker's (E4xxx) in its own table. */
function fixText(code: string): string {
  const spec = COMPILER_DIAGNOSTIC_TABLE[code] ?? (TYPE_CHECK_RECORDS as Record<string, { readonly fix: string } | undefined>)[code];
  assert.ok(spec !== undefined, `the compiler has no record for ${code}`);
  return spec.fix;
}

/** The response a message is, failing the test when it is not one. */
function asResponse(message: LspOutgoing | undefined): {
  readonly id: unknown;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
} {
  assert.ok(message !== undefined, "expected a response");
  assert.ok("result" in message || "error" in message, "expected a response message");
  return message;
}

/** The diagnostics a message publishes, failing the test when it is not a publishDiagnostics. */
function publishedDiagnostics(message: LspOutgoing | undefined): readonly LspDiagnostic[] {
  assert.ok(message !== undefined, "expected a publishDiagnostics notification");
  assert.equal("method" in message ? message.method : null, "textDocument/publishDiagnostics");
  const params = ("params" in message ? message.params : null) as
    | { readonly uri: string; readonly diagnostics: readonly LspDiagnostic[] }
    | null;
  assert.ok(params !== null, "expected publishDiagnostics params");
  return params.diagnostics;
}

/** A fresh server that has been initialized. */
function initializedServer(): ReturnType<typeof createLspServer> {
  const server = createLspServer();
  const out = server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { processId: null, rootUri: null, capabilities: {} },
  });
  assert.equal(asResponse(out[0]).error, undefined);
  return server;
}

/** Open a document on a server and return the diagnostics it publishes. */
function openDocument(
  server: ReturnType<typeof createLspServer>,
  uri: string,
  text: string,
): readonly LspDiagnostic[] {
  const out = server.handleMessage({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri, languageId: "setu", version: 1, text } },
  });
  return publishedDiagnostics(out[0]);
}

/** Replace a document's whole text with `didChange` (full sync: the change carries the text). */
function changeDocument(
  server: ReturnType<typeof createLspServer>,
  uri: string,
  text: string,
): readonly LspDiagnostic[] {
  const out = server.handleMessage({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: { textDocument: { uri, version: 2 }, contentChanges: [{ text }] },
  });
  return publishedDiagnostics(out[0]);
}

/** Send a `textDocument/codeAction` request and return the actions it answers with. */
function requestCodeActions(
  server: ReturnType<typeof createLspServer>,
  uri: string,
  range: LspRange,
  context: Record<string, unknown> = {},
): LspCodeAction[] {
  const out = server.handleMessage({
    jsonrpc: "2.0",
    id: 7,
    method: "textDocument/codeAction",
    params: { textDocument: { uri }, range, context },
  });
  const response = asResponse(out[0]);
  assert.equal(response.error, undefined, "codeAction must answer with a result");
  assert.equal(response.id, 7);
  return response.result as LspCodeAction[];
}

/** The range that covers a whole document. */
function wholeDocument(source: string): LspRange {
  const lines = source.split("\n");
  const last = lines[lines.length - 1] ?? "";
  return { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: last.length } };
}

/** The one `TextEdit` an action carries for `uri`, or `null` when it carries no edit. */
function editOf(action: LspCodeAction, uri: string): LspTextEdit | null {
  const edits = action.edit?.changes[uri];
  if (edits === undefined) return null;
  assert.equal(edits.length, 1, "a derived fix is one TextEdit");
  return edits[0] ?? null;
}

/** Apply text edits to a source text, the way an editor would: LSP ranges are converted back to
 *  byte offsets, and the edits are spliced from the end so the earlier offsets stay valid. */
function applyEdits(source: string, edits: readonly LspTextEdit[]): string {
  const ordered = [...edits].sort(
    (left, right) =>
      offsetAtPosition(source, right.range.start) - offsetAtPosition(source, left.range.start),
  );
  let text = source;
  for (const edit of ordered) {
    const buffer = Buffer.from(text, "utf8");
    const start = offsetAtPosition(text, edit.range.start);
    const end = offsetAtPosition(text, edit.range.end);
    text = Buffer.concat([
      buffer.subarray(0, start),
      Buffer.from(edit.newText, "utf8"),
      buffer.subarray(end),
    ]).toString("utf8");
  }
  return text;
}

/** The diagnostic codes a source text reports. */
function codesOf(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

/** The action for one code in an answer. */
function actionFor(actions: readonly LspCodeAction[], code: string): LspCodeAction {
  const found = actions.find((action) => action.diagnostics[0]?.code === code);
  assert.ok(found !== undefined, `expected an action for ${code}`);
  return found;
}

/** One source text and the diagnostic code its derived edit has to clear. */
interface DerivableCase {
  readonly name: string;
  readonly source: string;
  readonly code: string;
  readonly newText: string;
}

const DERIVABLE_CASES: readonly DerivableCase[] = [
  {
    name: "E1001 unterminated string literal",
    source: 'fn main() -> unit {\n  let s = "hello\n}\n',
    code: "E1001",
    newText: '"',
  },
  {
    name: "E1001 unterminated string literal after a multi-byte comment",
    source: '// नमस्ते — é\nfn main() -> unit {\n  let s = "hello\n}\n',
    code: "E1001",
    newText: '"',
  },
  {
    name: "E1002 unterminated block comment",
    source: "fn main() -> unit {\n  /* open\n}\n",
    code: "E1002",
    newText: "*/",
  },
  {
    name: "E1012 unterminated raw string",
    source: "fn main() -> unit {\n  let s = r'abc\n}\n",
    code: "E1012",
    newText: "'",
  },
  {
    name: "E1014 unexpected character",
    source: "fn main() -> unit {\n  let a = $1\n}\n",
    code: "E1014",
    newText: "",
  },
  {
    name: "E1022 line continuation not allowed here",
    source: "fn main() -> unit {\n  let a = 1 \\\n  let b = 2\n}\n",
    code: "E1022",
    newText: "",
  },
  {
    name: "E1024 byte order mark after the first byte",
    source: "fn main() -> unit {\n  let a = 1\n}\n\uFEFFfn b() -> unit {}\n",
    code: "E1024",
    newText: "",
  },
  {
    name: "E1026 carriage-return-only line ending",
    source: "fn main() -> unit {\r  let a = 1\n}\n",
    code: "E1026",
    // A lone \r is not a column in the LSP position model, so the edit is the whole document
    // with LF line endings rather than a range over the \r.
    newText: "fn main() -> unit {\n  let a = 1\n}\n",
  },
  {
    name: "E2003 unclosed delimiter before the enclosing block's brace",
    source: "fn main() -> unit {\n  let x = (1 + 2\n}\n",
    code: "E2003",
    newText: ")",
  },
  {
    name: "E2004 missing closing brace at the end of the file",
    source: "fn main() -> unit {\n  let a = 1\n",
    code: "E2004",
    newText: "}",
  },
  {
    name: "E2010 match arm missing =>",
    source: "fn main() -> unit {\n  let y = match 1 {\n    1 10\n  }\n}\n",
    code: "E2010",
    newText: "=> ",
  },
];

// ---- the acceptance test ------------------------------------------------------------------------

test("lsp: code actions from diagnostic fixes", () => {
  const server = createLspServer();

  // initialize advertises codeActionProvider alongside the capabilities the server already had.
  const initialized = asResponse(
    server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { processId: null, rootUri: null, capabilities: {} },
    })[0],
  );
  const capabilities = (initialized.result as { readonly capabilities: Record<string, unknown> })
    .capabilities;
  assert.equal(capabilities.codeActionProvider, true);
  assert.equal(capabilities.hoverProvider, true);
  assert.equal(capabilities.definitionProvider, true);
  assert.equal(capabilities.referencesProvider, true);
  assert.equal(capabilities.textDocumentSync, 1);

  // Open the fixture: one E2004 "Missing closing brace", whose fix is mechanically derivable.
  const diagnostics = openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  assert.equal(diagnostics.length, 1);
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.code, "E2004");
  assert.equal(diagnostic.source, LSP_SERVER_NAME);

  // Ask for code actions over the diagnostic's own range.
  const actions = requestCodeActions(server, UNCLOSED_URI, diagnostic.range, {
    diagnostics,
    triggerKind: 1,
  });
  assert.equal(actions.length, 1, "one action per diagnostic overlapping the range");
  const action = actions[0];
  assert.ok(action !== undefined);

  // The title is the diagnostic record's fix text, and the kind is quickfix.
  assert.equal(action.title, fixText("E2004"));
  assert.equal(action.title, "Close the block; the message names the line where it opened.");
  assert.equal(action.kind, QUICKFIX_KIND);
  assert.equal(action.kind, "quickfix");

  // The action carries the diagnostic it fixes — the very diagnostic that was published.
  assert.deepEqual(action.diagnostics, [diagnostic]);

  // The edit is present, because "close the block" is derivable: insert `}` at the end of the
  // document, and the action is the preferred fix.
  assert.equal(action.isPreferred, true);
  const edit = editOf(action, UNCLOSED_URI);
  assert.ok(edit !== null, "the E2004 fix is mechanically derivable: an edit is present");
  assert.equal(edit.newText, "}");
  assert.deepEqual(edit.range.start, edit.range.end, "an insertion is a zero-width range");

  // Applying the edit leaves a document with no diagnostics at all.
  const fixed = applyEdits(UNCLOSED_SOURCE, [edit]);
  assert.deepEqual(analyzeSource(fixed).diagnostics, []);
  assert.equal(fixed.endsWith("}"), true);
});

// ---- the capability -----------------------------------------------------------------------------

test("lsp: initialize advertises codeActionProvider and keeps the other capabilities", () => {
  const server = initializedServer();
  const out = server.handleMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: { processId: null, rootUri: null, capabilities: {} },
  });
  const result = asResponse(out[0]).result as {
    readonly capabilities: Record<string, unknown>;
  };
  assert.deepEqual(result.capabilities, LSP_CAPABILITIES);
  assert.equal(result.capabilities.codeActionProvider, true);
});

// ---- the two kinds of action --------------------------------------------------------------------

test("lsp: a derivable fix carries an edit that clears its diagnostic", () => {
  for (const sample of DERIVABLE_CASES) {
    const actions = codeActionsAt(sample.source, "file:///x.setu", wholeDocument(sample.source));
    const action = actionFor(actions, sample.code);
    assert.equal(action.title, fixText(sample.code), `${sample.name}: title is the record's fix`);
    const edit = editOf(action, "file:///x.setu");
    assert.ok(edit !== null, `${sample.name}: expected an edit`);
    assert.equal(edit.newText, sample.newText, `${sample.name}: edit text`);
    assert.equal(action.command, undefined, `${sample.name}: an edit needs no command`);
    const fixed = applyEdits(sample.source, [edit]);
    assert.ok(
      !codesOf(fixed).includes(sample.code),
      `${sample.name}: applying the edit clears ${sample.code} (left: ${codesOf(fixed).join(", ")})`,
    );
  }
});

test("lsp: a fix that is not mechanically derivable is offered with the help command", () => {
  const server = initializedServer();
  const diagnostics = openDocument(server, TYPE_ERROR_URI, TYPE_ERROR_SOURCE);
  assert.equal(diagnostics.length, 1);
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.code, "E4003");

  const actions = requestCodeActions(server, TYPE_ERROR_URI, diagnostic.range, { diagnostics });
  assert.equal(actions.length, 1);
  const action = actions[0];
  assert.ok(action !== undefined);

  // Still a quickfix, still titled with the record's fix text...
  assert.equal(action.title, fixText("E4003"));
  assert.equal(action.title, "Convert the value, or change the return type.");
  assert.equal(action.kind, "quickfix");
  assert.deepEqual(action.diagnostics, [diagnostic]);

  // ...but no edit: the server cannot convert a value or change a type without guessing.
  assert.equal(action.edit, undefined);
  assert.equal("edit" in action, false, "no edit property at all on a non-derivable fix");
  assert.equal(action.isPreferred, undefined);

  // Instead the action opens the diagnostic's help.
  const command = action.command;
  assert.ok(command !== undefined, "expected the help command");
  assert.equal(command.command, DIAGNOSTIC_HELP_COMMAND);
  assert.equal(command.command, "setuc.explainDiagnostic");
  assert.equal(command.title, "Show help for E4003");
  assert.deepEqual(command.arguments, [
    {
      code: "E4003",
      title: "Type mismatch in return",
      cause: "The returned expression does not match the declared return type.",
      fix: "Convert the value, or change the return type.",
      help: "docs/diagnostics/E4003.md",
    },
  ]);
});

test("lsp: derivedTextEdits answers null for a code whose fix is a choice", () => {
  const source = TYPE_ERROR_SOURCE;
  const record = fromDiagnostic(
    { code: "E4003", severity: "error", title: "Type mismatch in return", cause: "c", fix: "f", span: { start: 22, end: 34 } },
    TYPE_ERROR_URI,
    source,
  );
  assert.equal(derivedTextEdits(source, record), null);
  assert.equal(derivedTextEdits(source, { ...record, code: "E4012" }), null);
  assert.equal(derivedTextEdits(source, { ...record, code: "E2006" }), null);
});

// ---- the range ----------------------------------------------------------------------------------

test("lsp: a range with no diagnostic in it returns no actions", () => {
  const server = initializedServer();
  openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);

  // Line 0 of the fixture is a comment: no diagnostic there.
  const onComment = requestCodeActions(server, UNCLOSED_URI, {
    start: { line: 0, character: 0 },
    end: { line: 0, character: 10 },
  });
  assert.deepEqual(onComment, []);

  // A clean file has no diagnostics, so it has no code actions anywhere.
  openDocument(server, CLEAN_URI, CLEAN_SOURCE);
  assert.deepEqual(requestCodeActions(server, CLEAN_URI, wholeDocument(CLEAN_SOURCE)), []);
});

test("lsp: an empty range (a cursor) inside a diagnostic selects it", () => {
  const server = initializedServer();
  const diagnostics = openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);

  // The cursor sits on the `{` the E2004 diagnostic points at: an empty range.
  const cursor = { line: diagnostic.range.start.line, character: diagnostic.range.start.character };
  const actions = requestCodeActions(server, UNCLOSED_URI, { start: cursor, end: cursor });
  assert.equal(actions.length, 1);
  assert.equal(actions[0]?.diagnostics[0]?.code, "E2004");

  // The same cursor one line above selects nothing.
  const above = { line: cursor.line - 1, character: 0 };
  assert.deepEqual(requestCodeActions(server, UNCLOSED_URI, { start: above, end: above }), []);
});

test("lsp: one action per diagnostic overlapping the range, in record order", () => {
  // An unterminated block comment reports E2004 (the block never closed) and E1002 (the comment
  // never closed): two diagnostics, two actions, in record order (line, column, code).
  const source = "fn main() -> unit {\n  /* open\n}\n";
  const actions = codeActionsAt(source, "file:///x.setu", wholeDocument(source));
  const codes = actions.map((action) => action.diagnostics[0]?.code);
  assert.deepEqual(codes, ["E2004", "E1002"]);
  assert.equal(actions[0]?.title, fixText("E2004"));
  assert.equal(actions[1]?.title, fixText("E1002"));

  // Both are derivable, and each edit is for its own diagnostic.
  assert.equal(editOf(actions[0] as LspCodeAction, "file:///x.setu")?.newText, "}");
  assert.equal(editOf(actions[1] as LspCodeAction, "file:///x.setu")?.newText, "*/");
});

test("lsp: a range that touches a diagnostic only at its edge still selects it", () => {
  const server = initializedServer();
  const diagnostics = openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);

  // A range that ends exactly where the diagnostic starts.
  const touching: LspRange = {
    start: { line: 0, character: 0 },
    end: diagnostic.range.start,
  };
  const actions = requestCodeActions(server, UNCLOSED_URI, touching);
  assert.equal(actions.length, 1);
  assert.equal(actions[0]?.diagnostics[0]?.code, "E2004");
});

// ---- context ------------------------------------------------------------------------------------

test("lsp: the answer comes from the text the server holds, not from context.diagnostics", () => {
  const server = initializedServer();
  const diagnostics = openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);

  // A client that sends no diagnostics in the context (or stale ones) still gets the action: the
  // server re-runs the pipeline publishDiagnostics runs.
  const withoutContext = requestCodeActions(server, UNCLOSED_URI, diagnostic.range);
  assert.equal(withoutContext.length, 1);
  const stale = requestCodeActions(server, UNCLOSED_URI, diagnostic.range, {
    diagnostics: [{ ...diagnostic, message: "a stale message" }],
  });
  assert.equal(stale.length, 1);
  assert.deepEqual(stale[0]?.diagnostics, [diagnostic], "the server's own diagnostic is carried");
});

test("lsp: context.only filters by kind", () => {
  const server = initializedServer();
  const diagnostics = openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);
  const range = diagnostic.range;

  assert.equal(requestCodeActions(server, UNCLOSED_URI, range, { only: ["quickfix"] }).length, 1);
  assert.equal(
    requestCodeActions(server, UNCLOSED_URI, range, { only: ["quickfix", "source.fixAll"] }).length,
    1,
  );
  assert.deepEqual(requestCodeActions(server, UNCLOSED_URI, range, { only: ["refactor"] }), []);
  assert.deepEqual(
    requestCodeActions(server, UNCLOSED_URI, range, { only: ["quickfix.setuc"] }),
    [],
    "a more specific kind under quickfix is not what the server offers",
  );
  // An empty `only` means no filter, as in LSP.
  assert.equal(requestCodeActions(server, UNCLOSED_URI, range, { only: [] }).length, 1);
});

test("lsp: codeActionsAt honours the only filter directly", () => {
  const source = UNCLOSED_SOURCE;
  const range = wholeDocument(source);
  assert.equal(codeActionsAt(source, "file:///x.setu", range, { only: ["quickfix"] }).length, 1);
  assert.deepEqual(codeActionsAt(source, "file:///x.setu", range, { only: ["source.organizeImports"] }), []);
});

// ---- the document store -------------------------------------------------------------------------

test("lsp: code actions follow the document's current text", () => {
  const server = initializedServer();
  const diagnostics = openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(requestCodeActions(server, UNCLOSED_URI, diagnostic.range).length, 1);

  // The editor fixes the file (the block is closed): the next code action request sees the new
  // text and finds nothing.
  const fixed = `${UNCLOSED_SOURCE}}\n`;
  assert.deepEqual(codesOf(fixed), []);
  assert.deepEqual(changeDocument(server, UNCLOSED_URI, fixed), []);
  assert.deepEqual(requestCodeActions(server, UNCLOSED_URI, diagnostic.range), []);
});

test("lsp: a code action request for a document that is not open answers with an empty list", () => {
  const server = initializedServer();
  assert.deepEqual(
    requestCodeActions(server, "file:///never/opened.setu", wholeDocument(UNCLOSED_SOURCE)),
    [],
  );
});

test("lsp: a code action request with no readable range answers with an empty list", () => {
  const server = initializedServer();
  openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  const out = server.handleMessage({
    jsonrpc: "2.0",
    id: 9,
    method: "textDocument/codeAction",
    params: { textDocument: { uri: UNCLOSED_URI }, context: {} },
  });
  const response = asResponse(out[0]);
  assert.equal(response.error, undefined);
  assert.deepEqual(response.result, []);
});

test("lsp: a codeAction message with no id never sends an error", () => {
  const server = initializedServer();
  openDocument(server, UNCLOSED_URI, UNCLOSED_SOURCE);
  const out = server.handleMessage({
    jsonrpc: "2.0",
    method: "textDocument/codeAction",
    params: { textDocument: { uri: UNCLOSED_URI }, range: wholeDocument(UNCLOSED_SOURCE) },
  });
  // The core answers a request without an id the way it answers hover, definition and
  // references: with `result(null, [])`. It never throws and never sends an error.
  for (const message of out) {
    assert.equal("error" in message, false);
    assert.deepEqual(asResponse(message).result, []);
  }
});

// ---- the fixture pair ---------------------------------------------------------------------------

test("lsp: the code-action fixtures each report the one diagnostic they are named for", () => {
  assert.deepEqual(codesOf(UNCLOSED_SOURCE), ["E2004"]);
  assert.deepEqual(codesOf(UNTERMINATED_SOURCE), ["E1001"]);

  // The unterminated string fixture: the edit closes the quote the literal opened with.
  const actions = codeActionsAt(
    UNTERMINATED_SOURCE,
    UNTERMINATED_URI,
    wholeDocument(UNTERMINATED_SOURCE),
  );
  assert.equal(actions.length, 1);
  const action = actions[0];
  assert.ok(action !== undefined);
  assert.equal(action.title, fixText("E1001"));
  const edit = editOf(action, UNTERMINATED_URI);
  assert.ok(edit !== null);
  assert.equal(edit.newText, '"');
  const fixed = applyEdits(UNTERMINATED_SOURCE, [edit]);
  assert.deepEqual(codesOf(fixed), []);
});
