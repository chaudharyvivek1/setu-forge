/** WP-018 acceptance test — the diagnostic JSON and SARIF renderers (PASS-040).
 *
 * The tests pin the exact JSON document text and its key order, the SARIF 2.1.0 log's
 * structure (one run, the tool driver, the rules, the results and their physical locations),
 * the stable ordering, the empty input and the region arithmetic against the source span.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SETUC_VERSION } from "../../src/cli.js";
import {
  DIAGNOSTIC_JSON_SCHEMA_VERSION,
  DiagnosticJsonError,
  buildDiagnosticJson,
  parseDiagnosticJson,
  renderDiagnosticJson,
  validateDiagnosticJson,
  type DiagnosticJsonDocument,
} from "../../src/diagnostics/json.js";
import {
  COMPILER_DIAGNOSTIC_TABLE,
  buildDiagnostic,
  locationFromSpan,
  makeLocation,
  type DiagnosticCodeTable,
  type DiagnosticRecord,
} from "../../src/diagnostics/record.js";
import {
  SARIF_SCHEMA_URI,
  SARIF_VERSION,
  buildSarifLog,
  parseSarifLog,
  renderSarifLog,
  sarifLevel,
  validateSarifLog,
  type SarifLog,
} from "../../src/diagnostics/sarif.js";

/** The compiled test runs from dist/tests/diagnostics, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "diagnostics");

const SAMPLE_PATH = "tests/fixtures/diagnostics/sample.setu";

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Byte offset of the first occurrence of `needle` in `text`. */
function byteIndexOf(text: string, needle: string): number {
  const index = text.indexOf(needle);
  assert.notEqual(index, -1, `fixture must contain ${JSON.stringify(needle)}`);
  return Buffer.byteLength(text.slice(0, index), "utf8");
}

/** The compiler's table plus one warning code, so the renderers are exercised on a severity the
 *  frontend tables do not produce yet. */
const TEST_TABLE: DiagnosticCodeTable = {
  ...COMPILER_DIAGNOSTIC_TABLE,
  W3001: {
    code: "W3001",
    severity: "warning",
    title: "Unused binding",
    cause: "The binding is never read.",
    fix: "Remove it or prefix it with '_'.",
  },
  I3002: {
    code: "I3002",
    severity: "info",
    title: "Shadowed binding",
    cause: "The binding shadows an outer name.",
    fix: "Rename one of the two bindings.",
  },
};

/** The known diagnostic list the acceptance test renders: a parser error with a span, a parser
 *  error with no span, and a warning from another file. */
function knownRecords(): DiagnosticRecord[] {
  const source = readFixture("sample.setu");
  const letX = byteIndexOf(source, "let x");
  return [
    buildDiagnostic(
      COMPILER_DIAGNOSTIC_TABLE,
      "E2001",
      locationFromSpan(SAMPLE_PATH, source, { start: letX, end: letX + 5 }),
      "Found '+' where an expression was expected.",
    ),
    buildDiagnostic(
      COMPILER_DIAGNOSTIC_TABLE,
      "E2002",
      makeLocation(SAMPLE_PATH, 3, 1),
      "Found '}' where 'fn' was expected.",
    ),
    buildDiagnostic(TEST_TABLE, "W3001", makeLocation("src/billing/invoice.setu", 14, 5, { start: 100, end: 103 })),
  ];
}

const EXPECTED_JSON =
  `{"schemaVersion":1,"tool":{"name":"setuc","version":"${SETUC_VERSION}"},"diagnostics":[{"code":"W3001","severity":"warning","title":"Unused binding","cause":"The binding is never read.","fix":"Remove it or prefix it with \'_\'.","location":{"file":"src/billing/invoice.setu","line":14,"column":5,"span":{"start":100,"end":103}}},{"code":"E2001","severity":"error","title":"Unexpected token","cause":"The parser found a token that cannot appear at this point. Found \'+\' where an expression was expected.","fix":"Remove the token or check the previous line for a missing operator.","location":{"file":"tests/fixtures/diagnostics/sample.setu","line":2,"column":5,"span":{"start":24,"end":29}}},{"code":"E2002","severity":"error","title":"Expected token","cause":"A specific token (a brace, a colon, a comma) is missing. Found \'}\' where \'fn\' was expected.","fix":"Insert the token shown in the message.","location":{"file":"tests/fixtures/diagnostics/sample.setu","line":3,"column":1,"span":null}}],"summary":{"total":3,"error":2,"warning":1,"info":0}}\n`;

const EXPECTED_SARIF =
  `{"$schema":"https://json.schemastore.org/sarif-2.1.0.json","version":"2.1.0","runs":[{"tool":{"driver":{"name":"setuc","version":"${SETUC_VERSION}","rules":[` +
  '{"id":"E2001","shortDescription":{"text":"Unexpected token"},"fullDescription":{"text":"The parser found a token that cannot appear at this point. Found \'+\' where an expression was expected."},"help":{"text":"Remove the token or check the previous line for a missing operator.","markdown":"**Unexpected token**\\n\\nRemove the token or check the previous line for a missing operator."},"defaultConfiguration":{"level":"error"},"properties":{"severity":"error"}},' +
  '{"id":"E2002","shortDescription":{"text":"Expected token"},"fullDescription":{"text":"A specific token (a brace, a colon, a comma) is missing. Found \'}\' where \'fn\' was expected."},"help":{"text":"Insert the token shown in the message.","markdown":"**Expected token**\\n\\nInsert the token shown in the message."},"defaultConfiguration":{"level":"error"},"properties":{"severity":"error"}},' +
  '{"id":"W3001","shortDescription":{"text":"Unused binding"},"fullDescription":{"text":"The binding is never read."},"help":{"text":"Remove it or prefix it with \'_\'.","markdown":"**Unused binding**\\n\\nRemove it or prefix it with \'_\'."},"defaultConfiguration":{"level":"warning"},"properties":{"severity":"warning"}}' +
  ']}},"columnKind":"unicodeCodePoints","results":[' +
  '{"ruleId":"W3001","level":"warning","message":{"text":"Unused binding: The binding is never read."},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"src/billing/invoice.setu"},"region":{"startLine":14,"startColumn":5,"endLine":14,"endColumn":8,"byteOffset":100,"byteLength":3}}}],"properties":{"severity":"warning"}},' +
  '{"ruleId":"E2001","level":"error","message":{"text":"Unexpected token: The parser found a token that cannot appear at this point. Found \'+\' where an expression was expected."},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"tests/fixtures/diagnostics/sample.setu"},"region":{"startLine":2,"startColumn":5,"endLine":2,"endColumn":10,"byteOffset":24,"byteLength":5}}}],"properties":{"severity":"error"}},' +
  '{"ruleId":"E2002","level":"error","message":{"text":"Expected token: A specific token (a brace, a colon, a comma) is missing. Found \'}\' where \'fn\' was expected."},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"tests/fixtures/diagnostics/sample.setu"},"region":{"startLine":3,"startColumn":1,"endLine":3,"endColumn":1}}}],"properties":{"severity":"error"}}' +
  ']}]}\n';

test("diagnostics: JSON and SARIF renderers", () => {
  const source = readFixture("sample.setu");
  const sources = { [SAMPLE_PATH]: source };
  const records = knownRecords();
  const reversed = records.slice().reverse();

  // --- the JSON document: exact text, exact key order -------------------------------
  const json = renderDiagnosticJson(records);
  assert.equal(json, EXPECTED_JSON, "the JSON document text is pinned");
  assert.equal(renderDiagnosticJson(reversed), EXPECTED_JSON, "order does not depend on input order");
  assert.equal(renderDiagnosticJson(records), json, "rendering twice gives the same bytes");

  const document = JSON.parse(json) as DiagnosticJsonDocument;
  assert.deepEqual(Object.keys(document), ["schemaVersion", "tool", "diagnostics", "summary"]);
  assert.equal(document.schemaVersion, DIAGNOSTIC_JSON_SCHEMA_VERSION);
  assert.deepEqual(document.tool, { name: "setuc", version: SETUC_VERSION });
  assert.equal(document.diagnostics.length, 3);
  assert.deepEqual(
    document.diagnostics.map((d) => [d.code, d.location.file, d.location.line]),
    [
      ["W3001", "src/billing/invoice.setu", 14],
      ["E2001", "tests/fixtures/diagnostics/sample.setu", 2],
      ["E2002", "tests/fixtures/diagnostics/sample.setu", 3],
    ],
    "sorted by file, line, column, code",
  );
  for (const diagnostic of document.diagnostics) {
    assert.deepEqual(Object.keys(diagnostic), [
      "code",
      "severity",
      "title",
      "cause",
      "fix",
      "location",
    ]);
    assert.deepEqual(Object.keys(diagnostic.location), ["file", "line", "column", "span"]);
  }
  assert.deepEqual(document.diagnostics[1]?.location.span, { start: 24, end: 29 });
  assert.equal(document.diagnostics[2]?.location.span, null, "a record with no span carries null");
  assert.deepEqual(document.summary, { total: 3, error: 2, warning: 1, info: 0 });
  assert.deepEqual(validateDiagnosticJson(document), []);

  // --- the SARIF log: exact text, and its structure --------------------------------
  const sarifText = renderSarifLog(records, { sources });
  assert.equal(sarifText, EXPECTED_SARIF, "the SARIF log text is pinned");
  assert.equal(
    renderSarifLog(reversed, { sources }),
    EXPECTED_SARIF,
    "order does not depend on input order",
  );
  assert.equal(renderSarifLog(records, { sources }), sarifText, "rendering twice gives the same bytes");

  const log = JSON.parse(sarifText) as SarifLog;
  assert.deepEqual(Object.keys(log), ["$schema", "version", "runs"]);
  assert.equal(log.$schema, SARIF_SCHEMA_URI);
  assert.equal(log.version, SARIF_VERSION);
  assert.equal(log.version, "2.1.0");
  assert.equal(log.runs.length, 1, "one run");

  const run = log.runs[0];
  assert.ok(run !== undefined);
  assert.equal(run.tool.driver.name, "setuc");
  assert.equal(run.tool.driver.version, SETUC_VERSION);
  assert.equal(run.columnKind, "unicodeCodePoints");

  assert.deepEqual(
    run.tool.driver.rules.map((rule) => rule.id),
    ["E2001", "E2002", "W3001"],
    "one rule per distinct code, in code order",
  );
  for (const rule of run.tool.driver.rules) {
    assert.ok(rule.shortDescription.text.length > 0, `${rule.id} has a shortDescription`);
    assert.ok(rule.help.text.length > 0, `${rule.id} has a help/fix text`);
    assert.equal(rule.help.text, rule.help.text.trim());
  }
  assert.equal(run.tool.driver.rules[0]?.shortDescription.text, "Unexpected token");
  assert.equal(
    run.tool.driver.rules[0]?.help.text,
    "Remove the token or check the previous line for a missing operator.",
  );

  assert.deepEqual(
    run.results.map((result) => [result.ruleId, result.level]),
    [
      ["W3001", "warning"],
      ["E2001", "error"],
      ["E2002", "error"],
    ],
    "results keep the diagnostic order and map severity to SARIF level",
  );
  for (const result of run.results) {
    assert.ok(result.message.text.length > 0, "every result has a message");
    assert.equal(result.locations.length, 1);
    const physical = result.locations[0]?.physicalLocation;
    assert.ok(physical !== undefined);
    assert.ok(physical.artifactLocation.uri.length > 0);
    const region = physical.region;
    assert.ok(region.startLine >= 1 && region.startColumn >= 1);
    assert.ok(region.endLine >= region.startLine);
    assert.ok(
      region.endLine > region.startLine || region.endColumn >= region.startColumn,
      "the region ends at or after it starts",
    );
    assert.ok(
      run.tool.driver.rules.some((rule) => rule.id === result.ruleId),
      `result ${result.ruleId} names a rule the driver declares`,
    );
  }
  assert.deepEqual(run.results[1]?.locations[0]?.physicalLocation.region, {
    startLine: 2,
    startColumn: 5,
    endLine: 2,
    endColumn: 10,
    byteOffset: 24,
    byteLength: 5,
  });
  assert.deepEqual(validateSarifLog(log), []);

  // --- empty input: an empty but valid document -----------------------------------
  assert.equal(
    renderDiagnosticJson([]),
    `{"schemaVersion":1,"tool":{"name":"setuc","version":"${SETUC_VERSION}"},"diagnostics":[],"summary":{"total":0,"error":0,"warning":0,"info":0}}\n`,
  );
  const emptyDocument = buildDiagnosticJson([]);
  assert.deepEqual(emptyDocument.diagnostics, []);
  assert.deepEqual(emptyDocument.summary, { total: 0, error: 0, warning: 0, info: 0 });
  assert.deepEqual(validateDiagnosticJson(emptyDocument), []);
  assert.deepEqual(parseDiagnosticJson(renderDiagnosticJson([])), emptyDocument);

  assert.equal(
    renderSarifLog([]),
    `{"$schema":"https://json.schemastore.org/sarif-2.1.0.json","version":"2.1.0","runs":[{"tool":{"driver":{"name":"setuc","version":"${SETUC_VERSION}","rules":[]}},"columnKind":"unicodeCodePoints","results":[]}]}\n`,
  );
  const emptyLog = buildSarifLog([]);
  assert.equal(emptyLog.runs.length, 1);
  assert.deepEqual(emptyLog.runs[0]?.tool.driver.rules, []);
  assert.deepEqual(emptyLog.runs[0]?.results, []);
  assert.deepEqual(validateSarifLog(emptyLog), []);
  assert.deepEqual(parseSarifLog(renderSarifLog([])), emptyLog);
});

test("diagnostics: the JSON document round-trips and rejects a broken shape", () => {
  const records = knownRecords();
  const document = buildDiagnosticJson(records);
  assert.deepEqual(parseDiagnosticJson(renderDiagnosticJson(records)), document);
  assert.deepEqual(
    parseDiagnosticJson(renderDiagnosticJson(records, { pretty: true })),
    document,
    "pretty output parses to the same document",
  );

  const pretty = renderDiagnosticJson([], { pretty: true });
  assert.equal(
    pretty,
    [
      "{",
      '  "schemaVersion": 1,',
      '  "tool": {',
      '    "name": "setuc",',
      `    "version": "${SETUC_VERSION}"`,
      "  },",
      '  "diagnostics": [],',
      '  "summary": {',
      '    "total": 0,',
      '    "error": 0,',
      '    "warning": 0,',
      '    "info": 0',
      "  }",
      "}",
      "",
    ].join("\n"),
  );

  assert.equal(renderDiagnosticJson(records, { toolVersion: "9.9.9" }).includes('"version":"9.9.9"'), true);

  // The input array is not modified by the renderer.
  const before = records.map((record) => record.code);
  renderDiagnosticJson(records);
  renderSarifLog(records);
  assert.deepEqual(records.map((record) => record.code), before);

  assert.throws(
    () => parseDiagnosticJson("not json"),
    (error: unknown) => error instanceof DiagnosticJsonError && error.name === "DiagnosticJsonError",
  );

  const broken = JSON.parse(renderDiagnosticJson(records)) as Record<string, unknown>;
  broken["schemaVersion"] = 2;
  const problems = validateDiagnosticJson(broken);
  assert.ok(problems.some((problem) => problem.includes("schemaVersion")), problems.join("; "));
  assert.throws(() => parseDiagnosticJson(JSON.stringify(broken)), DiagnosticJsonError);

  const badSummary = JSON.parse(renderDiagnosticJson(records)) as {
    summary: { total: number; error: number; warning: number; info: number };
  };
  badSummary.summary.total = 99;
  assert.ok(
    validateDiagnosticJson(badSummary).some((problem) => problem.includes("summary.total")),
    "summary.total must equal diagnostics.length",
  );

  const badSpan = JSON.parse(renderDiagnosticJson(records)) as {
    diagnostics: { location: { span: { start: number; end: number } | null } }[];
  };
  const firstSpan = badSpan.diagnostics[0]?.location.span;
  assert.ok(firstSpan !== null && firstSpan !== undefined);
  firstSpan.end = firstSpan.start - 1;
  assert.ok(
    validateDiagnosticJson(badSpan).some((problem) => problem.includes("span.end")),
    "span.end must not be before span.start",
  );

  const badSeverity = JSON.parse(renderDiagnosticJson(records)) as {
    diagnostics: { severity: string }[];
  };
  const firstDiagnostic = badSeverity.diagnostics[0];
  assert.ok(firstDiagnostic !== undefined);
  firstDiagnostic.severity = "fatal";
  assert.ok(
    validateDiagnosticJson(badSeverity).some((problem) => problem.includes("severity")),
    "severity must be one of error, warning, info",
  );
});

test("diagnostics: SARIF regions follow the source span", () => {
  const source = readFixture("multibyte.setu");
  const path = "tests/fixtures/diagnostics/multibyte.setu";
  const literal = '"héllo {name}"';
  const literalStart = byteIndexOf(source, literal);
  const literalEnd = literalStart + Buffer.byteLength(literal, "utf8");

  // A single-line span in a multi-byte file: the columns count code points, so "é" is one
  // column wide even though it is two bytes. The region ends at the character after the span.
  const single = buildDiagnostic(
    COMPILER_DIAGNOSTIC_TABLE,
    "E2001",
    locationFromSpan(path, source, { start: literalStart, end: literalEnd }),
  );
  const withSource = buildSarifLog([single], { sources: { [path]: source } });
  assert.deepEqual(withSource.runs[0]?.results[0]?.locations[0]?.physicalLocation.region, {
    startLine: 4,
    startColumn: 12,
    endLine: 4,
    endColumn: 26,
    byteOffset: 86,
    byteLength: 15,
  });

  // Without the source text the renderer cannot see the line breaks or the multi-byte
  // characters inside the span: it counts bytes as columns, which is one too wide here.
  const withoutSource = buildSarifLog([single]);
  assert.deepEqual(withoutSource.runs[0]?.results[0]?.locations[0]?.physicalLocation.region, {
    startLine: 4,
    startColumn: 12,
    endLine: 4,
    endColumn: 27,
    byteOffset: 86,
    byteLength: 15,
  });

  // A span that runs over two lines reports the end on the second line.
  const multiStart = byteIndexOf(source, "let price");
  const multiEnd = byteIndexOf(source, "fn greet") + 2;
  const multi = buildDiagnostic(
    COMPILER_DIAGNOSTIC_TABLE,
    "E2002",
    locationFromSpan(path, source, { start: multiStart, end: multiEnd }),
  );
  const multiLog = buildSarifLog([multi], { sources: { [path]: source } });
  assert.deepEqual(multiLog.runs[0]?.results[0]?.locations[0]?.physicalLocation.region, {
    startLine: 2,
    startColumn: 1,
    endLine: 3,
    endColumn: 3,
    byteOffset: 26,
    byteLength: 16,
  });

  // A record with no span is a zero-length region at its line and column, with no byte range.
  const noSpan = buildDiagnostic(COMPILER_DIAGNOSTIC_TABLE, "E2004", makeLocation(path, 5, 2));
  const noSpanRegion = buildSarifLog([noSpan], { sources: { [path]: source } }).runs[0]?.results[0]
    ?.locations[0]?.physicalLocation.region;
  assert.deepEqual(noSpanRegion, { startLine: 5, startColumn: 2, endLine: 5, endColumn: 2 });
  assert.equal(noSpanRegion?.byteOffset, undefined, "a record with no span has no byte offset");
});

test("diagnostics: SARIF levels and rules cover each code once", () => {
  assert.equal(sarifLevel("error"), "error");
  assert.equal(sarifLevel("warning"), "warning");
  assert.equal(sarifLevel("info"), "note", "SARIF has no info level; info maps to note");

  const info = buildDiagnostic(TEST_TABLE, "I3002", makeLocation("a.setu", 1, 1));
  const first = buildDiagnostic(
    TEST_TABLE,
    "W3001",
    makeLocation("a.setu", 2, 1, { start: 10, end: 12 }),
    "The binding 'x' is never read.",
  );
  const second = buildDiagnostic(TEST_TABLE, "W3001", makeLocation("a.setu", 3, 1, { start: 20, end: 22 }));
  const log = buildSarifLog([second, first, info]);

  const run = log.runs[0];
  assert.ok(run !== undefined);
  assert.deepEqual(
    run.tool.driver.rules.map((rule) => rule.id),
    ["I3002", "W3001"],
    "two codes, two rules, in code order",
  );
  assert.deepEqual(
    run.tool.driver.rules.map((rule) => rule.defaultConfiguration.level),
    ["note", "warning"],
  );
  assert.equal(
    run.tool.driver.rules[1]?.fullDescription.text,
    "The binding is never read. The binding 'x' is never read.",
    "the rule takes the first record of its code (the earliest in sorted order)",
  );

  assert.deepEqual(
    run.results.map((result) => [result.ruleId, result.level, result.properties.severity]),
    [
      ["I3002", "note", "info"],
      ["W3001", "warning", "warning"],
      ["W3001", "warning", "warning"],
    ],
    "one result per diagnostic, both W3001 diagnostics kept",
  );
  assert.equal(run.results[1]?.message.text, "Unused binding: The binding is never read. The binding 'x' is never read.");
  assert.equal(run.results[2]?.message.text, "Unused binding: The binding is never read.");

  // Round-trip and shape validation.
  assert.deepEqual(parseSarifLog(renderSarifLog([second, first, info])), log);
  assert.deepEqual(validateSarifLog(log), []);

  const broken = JSON.parse(renderSarifLog([first])) as {
    version: string;
    runs: { results: { level: string; locations: unknown[] }[] }[];
  };
  broken.version = "2.0.0";
  assert.ok(validateSarifLog(broken).some((problem) => problem.includes("version")));

  const brokenLevel = JSON.parse(renderSarifLog([first])) as {
    runs: { results: { level: string; locations: unknown[] }[] }[];
  };
  const brokenResult = brokenLevel.runs[0]?.results[0];
  assert.ok(brokenResult !== undefined);
  brokenResult.level = "fatal";
  assert.ok(validateSarifLog(brokenLevel).some((problem) => problem.includes("level")));

  const noLocations = JSON.parse(renderSarifLog([first])) as {
    runs: { results: { level: string; locations: unknown[] }[] }[];
  };
  const noLocationResult = noLocations.runs[0]?.results[0];
  assert.ok(noLocationResult !== undefined);
  noLocationResult.locations = [];
  assert.ok(validateSarifLog(noLocations).some((problem) => problem.includes("locations")));

  const emptyRuns = { $schema: SARIF_SCHEMA_URI, version: SARIF_VERSION, runs: [] };
  assert.ok(validateSarifLog(emptyRuns).some((problem) => problem.includes("runs")));

  assert.throws(() => parseSarifLog("{}"), /not a SARIF log/);
  assert.throws(() => parseSarifLog("not json"), /not a SARIF log/);

  assert.equal(renderSarifLog([first], { toolVersion: "9.9.9" }).includes('"version":"9.9.9"'), true);
});
