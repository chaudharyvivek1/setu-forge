/** WP-065 — the LSP go to definition and references.
 *
 * The tests drive the pure core (`LspServer.handleMessage`) with parsed JSON-RPC messages, and
 * the two pure functions underneath it (`definitionAt`, `referencesAt`), so no stream, no
 * process and no editor is involved.
 *
 * The fixture is `tests/fixtures/lsp/definition.setu`:
 *
 *   - `add(a, b)` is declared on line 3 and called twice on line 8 (`add(1, 2) + add(3, 4)`);
 *   - `total()` is declared on line 7 and called on line 11.
 *
 * The declaration range a `Location` carries is the span the symbol table recorded for the
 * declaration (`Symbol.declaration`), which is the declaring node — the whole `fn add(...) { ... }`
 * for a function, `a: int` for a parameter — and not the name token alone, because the AST keeps
 * no span for the name alone.
 *
 * Plan: WP-065 (LSP — go to definition and references).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  LSP_CAPABILITIES,
  createLspServer,
  definitionAt,
  referencesAt,
  type LspLocation,
  type LspOutgoing,
} from "../../src/lsp/server.js";

/** The compiled test runs from dist/tests/lsp, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "lsp");

const DEFINITION_SOURCE = readFileSync(join(FIXTURES, "definition.setu"), "utf8");
const DEFINITION_URI = "file:///fixtures/definition.setu";

/** A source written inline: `pick` is declared, and a `let` in its body shadows its parameter
 *  `n`, so a use of `n` in the body and a use of `n` in the `let` initialiser are two different
 *  symbols with the same name. */
const SHADOW_SOURCE = [
  "module shadow",
  "",
  "fn pick(n: int) -> int {",
  "  let n = n + 1",
  "  n",
  "}",
  "",
  "fn caller(v: int) -> int {",
  "  pick(v) + pick(v)",
  "}",
  "",
].join("\n");
const SHADOW_URI = "file:///shadow.setu";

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

/** A fresh server that has answered `initialize`. */
function initializedServer(): ReturnType<typeof createLspServer> {
  const server = createLspServer();
  server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { processId: null, rootUri: null, capabilities: {} },
  });
  return server;
}

/** Send `textDocument/didOpen` and check the document publishes no diagnostics. */
function openClean(server: ReturnType<typeof createLspServer>, uri: string, text: string): void {
  const out = server.handleMessage({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri, languageId: "setu", version: 1, text } },
  });
  assert.equal(out.length, 1);
  const notification = out[0];
  assert.ok(notification !== undefined && "method" in notification);
  assert.equal(notification.method, "textDocument/publishDiagnostics");
  const params = notification.params as { readonly diagnostics: readonly unknown[] };
  assert.deepEqual(params.diagnostics, []);
}

/** The result of one request, failing the test when the server answered with an error. */
function resultOf(
  server: ReturnType<typeof createLspServer>,
  id: number,
  method: string,
  params: unknown,
): unknown {
  const out = server.handleMessage({ jsonrpc: "2.0", id, method, params });
  assert.equal(out.length, 1);
  const response = asResponse(out[0]);
  assert.equal(response.id, id);
  assert.equal(response.error, undefined, `${method} answered with an error`);
  return response.result;
}

/** A location of the fixture document. */
function at(startLine: number, startCharacter: number, endLine: number, endCharacter: number): LspLocation {
  return {
    uri: DEFINITION_URI,
    range: {
      start: { line: startLine, character: startCharacter },
      end: { line: endLine, character: endCharacter },
    },
  };
}

test("lsp: go to definition and references", () => {
  const server = initializedServer();

  // initialize advertises both new capabilities, alongside the two the server already had.
  const initialized = server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { processId: null, rootUri: null, capabilities: {} },
  });
  assert.equal(initialized.length, 1);
  const result = asResponse(initialized[0]).result as {
    readonly capabilities: {
      readonly textDocumentSync: number;
      readonly hoverProvider: boolean;
      readonly definitionProvider: boolean;
      readonly referencesProvider: boolean;
    };
  };
  assert.deepEqual(result.capabilities, LSP_CAPABILITIES);
  assert.equal(result.capabilities.definitionProvider, true);
  assert.equal(result.capabilities.referencesProvider, true);
  assert.equal(result.capabilities.hoverProvider, true);
  assert.equal(result.capabilities.textDocumentSync, 1);

  openClean(server, DEFINITION_URI, DEFINITION_SOURCE);

  // Go to definition on the `add` of `add(1, 2)` (line 8, characters 2..5) answers with the
  // declaration of `add`: `fn add(a: int, b: int) -> int {` on line 3 through its closing brace
  // on line 5.
  const definition = resultOf(server, 2, "textDocument/definition", {
    textDocument: { uri: DEFINITION_URI },
    position: { line: 8, character: 3 },
  }) as LspLocation | null;
  assert.ok(definition !== null, "expected a definition for `add`");
  assert.equal(definition.uri, DEFINITION_URI);
  assert.deepEqual(definition.range, {
    start: { line: 3, character: 0 },
    end: { line: 5, character: 1 },
  });
  // The declaration range is the span the symbol table recorded, so the source it names really
  // is the `add` declaration.
  assert.match(
    DEFINITION_SOURCE.slice(
      offsetOf(DEFINITION_SOURCE, definition.range.start),
      offsetOf(DEFINITION_SOURCE, definition.range.end),
    ),
    /^fn add\(a: int, b: int\) -> int \{/,
  );

  // The second call of `add` on the same line answers with the same declaration.
  assert.deepEqual(
    resultOf(server, 3, "textDocument/definition", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 8, character: 15 },
    }),
    definition,
  );

  // A cursor just after an identifier still counts as on it: character 5 is the `(` of `add(`.
  assert.deepEqual(
    resultOf(server, 4, "textDocument/definition", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 8, character: 5 },
    }),
    definition,
  );

  // Go to definition on the declaration itself answers with the declaration.
  assert.deepEqual(
    resultOf(server, 5, "textDocument/definition", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 3, character: 4 },
    }),
    definition,
  );

  // References on the `add` use: the declaration and both uses, in source order.
  const references = resultOf(server, 6, "textDocument/references", {
    textDocument: { uri: DEFINITION_URI },
    position: { line: 8, character: 3 },
    context: { includeDeclaration: true },
  }) as LspLocation[];
  assert.deepEqual(references, [
    at(3, 0, 5, 1),
    at(8, 2, 8, 5),
    at(8, 14, 8, 17),
  ]);

  // References from the declaration give the same list: the match is by symbol, not by
  // position.
  assert.deepEqual(
    resultOf(server, 7, "textDocument/references", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 3, character: 4 },
      context: { includeDeclaration: true },
    }),
    references,
  );

  // `context.includeDeclaration: false` drops the declaration and keeps the uses; a request
  // with no context at all includes it, as LSP specifies.
  assert.deepEqual(
    resultOf(server, 8, "textDocument/references", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 8, character: 3 },
      context: { includeDeclaration: false },
    }),
    [at(8, 2, 8, 5), at(8, 14, 8, 17)],
  );
  assert.deepEqual(
    resultOf(server, 9, "textDocument/references", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 8, character: 3 },
    }),
    references,
  );

  // A parameter: definition on the `a` of the body goes to the parameter declaration
  // (`a: int` on line 3, characters 7..13), and the references are the declaration and that
  // one use.
  assert.deepEqual(
    resultOf(server, 10, "textDocument/definition", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 4, character: 2 },
    }),
    at(3, 7, 3, 13),
  );
  assert.deepEqual(
    resultOf(server, 11, "textDocument/references", {
      textDocument: { uri: DEFINITION_URI },
      position: { line: 4, character: 2 },
      context: { includeDeclaration: true },
    }),
    [at(3, 7, 3, 13), at(4, 2, 4, 3)],
  );

  // A document that is not open has no definition and no references.
  assert.equal(
    resultOf(server, 12, "textDocument/definition", {
      textDocument: { uri: "file:///nowhere.setu" },
      position: { line: 0, character: 0 },
    }),
    null,
  );
  assert.deepEqual(
    resultOf(server, 13, "textDocument/references", {
      textDocument: { uri: "file:///nowhere.setu" },
      position: { line: 0, character: 0 },
      context: { includeDeclaration: true },
    }),
    [],
  );
});

test("lsp: definition follows the binding, not the name", () => {
  // `let n = n + 1` in the body of `pick`: the `n` of the initialiser is the parameter, the `n`
  // of the next line is the new local. Same name, two symbols, so definition and references
  // tell them apart.
  const bodyN = { line: 4, character: 2 };
  const initN = { line: 3, character: 10 };

  assert.deepEqual(definitionAt(SHADOW_SOURCE, bodyN, SHADOW_URI), {
    uri: SHADOW_URI,
    range: { start: { line: 3, character: 2 }, end: { line: 3, character: 15 } },
  });
  assert.deepEqual(referencesAt(SHADOW_SOURCE, bodyN, SHADOW_URI), [
    { uri: SHADOW_URI, range: { start: { line: 3, character: 2 }, end: { line: 3, character: 15 } } },
    { uri: SHADOW_URI, range: { start: { line: 4, character: 2 }, end: { line: 4, character: 3 } } },
  ]);

  assert.deepEqual(definitionAt(SHADOW_SOURCE, initN, SHADOW_URI), {
    uri: SHADOW_URI,
    range: { start: { line: 2, character: 8 }, end: { line: 2, character: 14 } },
  });
  assert.deepEqual(referencesAt(SHADOW_SOURCE, initN, SHADOW_URI), [
    { uri: SHADOW_URI, range: { start: { line: 2, character: 8 }, end: { line: 2, character: 14 } } },
    { uri: SHADOW_URI, range: { start: { line: 3, character: 10 }, end: { line: 3, character: 11 } } },
  ]);

  // A module-level function used twice: the declaration and both uses.
  assert.deepEqual(referencesAt(SHADOW_SOURCE, { line: 8, character: 3 }, SHADOW_URI), [
    { uri: SHADOW_URI, range: { start: { line: 2, character: 0 }, end: { line: 5, character: 1 } } },
    { uri: SHADOW_URI, range: { start: { line: 8, character: 2 }, end: { line: 8, character: 6 } } },
    { uri: SHADOW_URI, range: { start: { line: 8, character: 12 }, end: { line: 8, character: 16 } } },
  ]);
  // With no declaration, the uses alone, in source order.
  assert.deepEqual(referencesAt(SHADOW_SOURCE, { line: 8, character: 3 }, SHADOW_URI, { includeDeclaration: false }), [
    { uri: SHADOW_URI, range: { start: { line: 8, character: 2 }, end: { line: 8, character: 6 } } },
    { uri: SHADOW_URI, range: { start: { line: 8, character: 12 }, end: { line: 8, character: 16 } } },
  ]);
});

test("lsp: definition is null where there is nothing to jump to", () => {
  // A builtin type has no declaration in the source (`SYNTHETIC_SPAN`): no definition, while
  // its uses are still references of one symbol.
  assert.equal(definitionAt(DEFINITION_SOURCE, { line: 3, character: 11 }, DEFINITION_URI), null);
  assert.deepEqual(
    referencesAt(DEFINITION_SOURCE, { line: 3, character: 11 }, DEFINITION_URI),
    [
      at(3, 10, 3, 13),
      at(3, 18, 3, 21),
      at(3, 26, 3, 29),
      at(7, 14, 7, 17),
    ],
  );

  // A position on a blank line, and one on an operator: no identifier is there, so nothing to
  // jump to. (A declaration binding's span covers its whole node, so the cursor on the `+` of
  // the body must not report the enclosing `add`.)
  assert.equal(definitionAt(DEFINITION_SOURCE, { line: 2, character: 0 }, DEFINITION_URI), null);
  assert.deepEqual(referencesAt(DEFINITION_SOURCE, { line: 2, character: 0 }, DEFINITION_URI), []);
  assert.equal(definitionAt(DEFINITION_SOURCE, { line: 4, character: 4 }, DEFINITION_URI), null);
  assert.deepEqual(referencesAt(DEFINITION_SOURCE, { line: 4, character: 4 }, DEFINITION_URI), []);

  // The cursor inside the declared name itself still answers: `add` on line 3, character 5.
  assert.deepEqual(definitionAt(DEFINITION_SOURCE, { line: 3, character: 5 }, DEFINITION_URI), at(3, 0, 5, 1));

  // A document with a parse error still answers from what name resolution bound.
  const broken = "module broken\n\nfn f(x: int) -> int {\n  x\n";
  assert.deepEqual(definitionAt(broken, { line: 3, character: 2 }, "file:///broken.setu"), {
    uri: "file:///broken.setu",
    range: { start: { line: 2, character: 5 }, end: { line: 2, character: 11 } },
  });
});

/** The byte offset of an LSP position in `source`, in the compiler's own UTF-8 units. */
function offsetOf(source: string, position: { readonly line: number; readonly character: number }): number {
  let line = 0;
  let index = 0;
  while (line < position.line && index < source.length) {
    if (source.charAt(index) === "\n") line += 1;
    index += 1;
  }
  return Buffer.byteLength(source.slice(0, index + position.character), "utf8");
}
