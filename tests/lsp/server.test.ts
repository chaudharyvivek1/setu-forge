/** WP-064 — the minimal LSP server: diagnostics and hover.
 *
 * The tests drive the pure core (`LspServer.handleMessage`) with parsed JSON-RPC messages, so no
 * stream, no process and no editor is involved. The stdio transport is tested on its own, through
 * `LspMessageReader` and `encodeMessage`, with the framing LSP specifies.
 *
 * The fixtures live in `tests/fixtures/lsp/`:
 *
 *   - `hover.setu` — a function `add` and a call `print(add(1, 2))`, for the hover request;
 *   - `error.setu` — a type error (E4003), for the diagnostics;
 *   - `syntax-error.setu` — a parser error (E2004), for the diagnostics of another pass.
 *
 * Plan: WP-064 (LSP — diagnostics and hover).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  LSP_CAPABILITIES,
  LSP_SERVER_NAME,
  METHOD_NOT_FOUND,
  SERVER_NOT_INITIALIZED,
  createLspServer,
  encodeMessage,
  hoverAt,
  LspMessageReader,
  offsetAtPosition,
  positionAtOffset,
  toLspDiagnostics,
  type LspDiagnostic,
  type LspHover,
  type LspOutgoing,
} from "../../src/lsp/server.js";
import { analyzeSource } from "../../src/cli.js";

/** The compiled test runs from dist/tests/lsp, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "lsp");

const HOVER_SOURCE = readFileSync(join(FIXTURES, "hover.setu"), "utf8");
const ERROR_SOURCE = readFileSync(join(FIXTURES, "error.setu"), "utf8");
const SYNTAX_SOURCE = readFileSync(join(FIXTURES, "syntax-error.setu"), "utf8");

const HOVER_URI = "file:///fixtures/hover.setu";
const ERROR_URI = "file:///fixtures/error.setu";
const SYNTAX_URI = "file:///fixtures/syntax-error.setu";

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

/** Open a document on a fresh server that has been initialized. */
function openDocument(server: ReturnType<typeof createLspServer>, uri: string, text: string): readonly LspDiagnostic[] {
  const out = server.handleMessage({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri, languageId: "setu", version: 1, text } },
  });
  assert.equal(out.length, 1);
  return publishedDiagnostics(out[0]);
}

test("lsp: diagnostics and hover", () => {
  const server = createLspServer();

  // initialize answers with the two capabilities the server offers.
  const initialized = server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { processId: null, rootUri: null, capabilities: {} },
  });
  assert.equal(initialized.length, 1);
  const response = asResponse(initialized[0]);
  assert.equal(response.id, 1);
  assert.equal(response.error, undefined);
  const result = response.result as {
    readonly capabilities: { readonly textDocumentSync: number; readonly hoverProvider: boolean };
    readonly serverInfo: { readonly name: string; readonly version: string };
  };
  assert.deepEqual(result.capabilities, LSP_CAPABILITIES);
  assert.equal(result.capabilities.textDocumentSync, 1);
  assert.equal(result.capabilities.hoverProvider, true);
  assert.equal(result.serverInfo.name, LSP_SERVER_NAME);

  // initialized is a notification: it is answered with nothing.
  assert.deepEqual(
    server.handleMessage({ jsonrpc: "2.0", method: "initialized", params: {} }),
    [],
  );

  // didOpen on a file with an error publishes that error, with its code and its range.
  const errorDiagnostics = openDocument(server, ERROR_URI, ERROR_SOURCE);
  const typeError = errorDiagnostics.find((diagnostic) => diagnostic.code === "E4003");
  assert.ok(typeError !== undefined, "expected an E4003 diagnostic");
  assert.equal(typeError.severity, 1);
  assert.equal(typeError.source, LSP_SERVER_NAME);
  // `"not an int"` is on line 3 (0-based 2), from column 3 (0-based 2) to the end of the literal.
  assert.deepEqual(typeError.range, {
    start: { line: 2, character: 2 },
    end: { line: 2, character: 14 },
  });
  assert.match(typeError.message, /Type mismatch in return/);

  // A parser error from another pass publishes too, with its own code.
  const syntaxDiagnostics = openDocument(server, SYNTAX_URI, SYNTAX_SOURCE);
  assert.deepEqual(
    syntaxDiagnostics.map((diagnostic) => diagnostic.code),
    ["E2004"],
  );

  // hover on the `add` of `print(add(1, 2))` returns its signature and its type.
  openDocument(server, HOVER_URI, HOVER_SOURCE);
  const hover = server.handleMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "textDocument/hover",
    params: { textDocument: { uri: HOVER_URI }, position: { line: 7, character: 7 } },
  });
  assert.equal(hover.length, 1);
  const hoverResponse = asResponse(hover[0]);
  assert.equal(hoverResponse.id, 2);
  assert.equal(hoverResponse.error, undefined);
  const hoverResult = hoverResponse.result as LspHover;
  assert.equal(hoverResult.contents.kind, "markdown");
  assert.match(hoverResult.contents.value, /`fn` `add`/);
  assert.match(hoverResult.contents.value, /fn add\(a: int, b: int\) -> int/);
  assert.match(hoverResult.contents.value, /type: `fn\(int, int\) -> int`/);
  assert.deepEqual(hoverResult.range, {
    start: { line: 7, character: 6 },
    end: { line: 7, character: 9 },
  });

  // shutdown answers with null, and exit is a notification.
  const shutdown = server.handleMessage({ jsonrpc: "2.0", id: 3, method: "shutdown" });
  assert.equal(asResponse(shutdown[0]).result, null);
  assert.deepEqual(server.handleMessage({ jsonrpc: "2.0", method: "exit" }), []);
  assert.equal(server.hasExited, true);
});

test("lsp: a clean file publishes no diagnostics and hover on a parameter gives its type", () => {
  const server = createLspServer();
  server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } });

  const clean = openDocument(server, HOVER_URI, HOVER_SOURCE);
  assert.deepEqual(clean, []);

  // `a` in the body of `add` (the `  a + b` line, 0-based line 4, character 2).
  const hover = hoverAt(HOVER_SOURCE, { line: 4, character: 2 });
  assert.ok(hover !== null, "expected a hover on the parameter");
  assert.match(hover.contents.value, /`param` `a`/);
  assert.match(hover.contents.value, /type: `int`/);

  // The cursor just after an identifier still hovers over it.
  assert.match(hoverAt(HOVER_SOURCE, { line: 4, character: 3 })?.contents.value ?? "", /`param` `a`/);

  // A position on a blank line has no hover.
  assert.equal(hoverAt(HOVER_SOURCE, { line: 2, character: 0 }), null);
});

test("lsp: didChange republishes the diagnostics of the new text", () => {
  const server = createLspServer();
  server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } });

  const first = openDocument(server, ERROR_URI, ERROR_SOURCE);
  assert.equal(first.length, 1);

  // The editor sends the whole buffer (full sync): a fixed source has no diagnostics left.
  const fixed = ERROR_SOURCE.replace('"not an int"', "42");
  const changed = server.handleMessage({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: {
      textDocument: { uri: ERROR_URI, version: 2 },
      contentChanges: [{ text: fixed }],
    },
  });
  assert.equal(changed.length, 1);
  assert.deepEqual(publishedDiagnostics(changed[0]), []);

  // didClose clears the diagnostics the client holds.
  const closed = server.handleMessage({
    jsonrpc: "2.0",
    method: "textDocument/didClose",
    params: { textDocument: { uri: ERROR_URI } },
  });
  assert.deepEqual(publishedDiagnostics(closed[0]), []);
  assert.deepEqual(server.openDocuments(), []);
});

test("lsp: the protocol errors", () => {
  const server = createLspServer();

  // A request before initialize is refused with SERVER_NOT_INITIALIZED.
  const early = server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "textDocument/hover",
    params: { textDocument: { uri: HOVER_URI }, position: { line: 0, character: 0 } },
  });
  assert.equal(asResponse(early[0]).error?.code, SERVER_NOT_INITIALIZED);

  server.handleMessage({ jsonrpc: "2.0", id: 2, method: "initialize", params: { capabilities: {} } });

  // An unknown request is refused with METHOD_NOT_FOUND; an unknown notification is ignored.
  const unknown = server.handleMessage({ jsonrpc: "2.0", id: 3, method: "textDocument/rename", params: {} });
  assert.equal(asResponse(unknown[0]).error?.code, METHOD_NOT_FOUND);
  assert.deepEqual(server.handleMessage({ jsonrpc: "2.0", method: "textDocument/didSave", params: {} }), []);

  // Hover on a document that is not open, and on a position with no identifier, is null.
  const notOpen = server.handleMessage({
    jsonrpc: "2.0",
    id: 4,
    method: "textDocument/hover",
    params: { textDocument: { uri: "file:///nowhere.setu" }, position: { line: 0, character: 0 } },
  });
  assert.equal(asResponse(notOpen[0]).result, null);

  // A message that is not an object is ignored rather than thrown.
  assert.deepEqual(server.handleMessage(null), []);
  assert.deepEqual(server.handleMessage("not a message"), []);
});

test("lsp: positions, ranges and the diagnostic conversion", () => {
  // Position and offset are inverses on a plain source.
  const offset = offsetAtPosition(HOVER_SOURCE, { line: 7, character: 6 });
  assert.deepEqual(positionAtOffset(HOVER_SOURCE, offset), { line: 7, character: 6 });

  // The diagnostics conversion carries the code, the severity and the source.
  const analysis = analyzeSource(ERROR_SOURCE);
  const diagnostics = toLspDiagnostics(ERROR_SOURCE, ERROR_URI, analysis.diagnostics);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]?.code, "E4003");
  assert.equal(diagnostics[0]?.severity, 1);
  assert.equal(diagnostics[0]?.source, LSP_SERVER_NAME);
});

test("lsp: the stdio framing round-trips a message split across chunks", () => {
  const server = createLspServer();
  const request = { jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } };
  const framed = encodeMessage(request as LspOutgoing).toString("utf8");
  assert.match(framed, /^Content-Length: \d+\r\n\r\n\{/);

  const reader = new LspMessageReader();
  const middle = Math.floor(framed.length / 2);
  assert.deepEqual(reader.push(framed.slice(0, middle)), []);
  const messages = reader.push(framed.slice(middle));
  assert.deepEqual(messages, [request]);

  // The server answers the message the reader produced.
  const out = server.handleMessage(messages[0]);
  assert.equal(out.length, 1);
  assert.equal(asResponse(out[0]).id, 1);
});
