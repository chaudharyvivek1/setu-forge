/** WP-111 acceptance — the progress ledger: format, parser and writer.
 *
 * The acceptance test `ledger: progress ledger format, parser and writer` drives the module over
 * the fixtures in `tests/fixtures/ledger/`: it reads the ledger a real work package would keep
 * (`wp-111.ledger`), checks every field of every line, writes it back as the same bytes, reads the
 * JSON form and writes that back, reports the malformed fixture as an error with its line number,
 * refuses to report done with a line in the applied state, and moves that line to verified only
 * with the check name it names.
 *
 * The tests after it cover the text form (comments, the optional note, escapes), the malformed
 * lines one by one, the applied-state rule and the other issues `validate` reports, the status
 * transitions, the JSON form, and the span grammar.
 *
 * Plan: LONG-016 / 11-long-tasks/progress-ledger.md — "The ledger is the plan for the task,
 * written before the first edit: one line per intended change, with the file, the span, the
 * expected check and the status." The three rules: written before the edit; a line moves to
 * verified only when the named check ran; the task cannot report done with a line in the applied
 * state. WP-111 (Ledger: format, parser and writer).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  LEDGER_FORMAT_NAME,
  LEDGER_FORMAT_VERSION,
  LEDGER_HEADER_LINES,
  LEDGER_STATUSES,
  emptyLedger,
  isLedgerStatus,
  isValidSpan,
  spanStartEnd,
  type LedgerEntry,
  type ProgressLedger,
} from "../../process/ledger/format.js";
import {
  LedgerError,
  canReportDone,
  formatEntry,
  ledgerFromJson,
  ledgerToJson,
  markApplied,
  markFailed,
  markVerified,
  parseEntry,
  parseLedger,
  parseLedgerJson,
  validate,
  writeLedger,
  writeLedgerJson,
} from "../../process/ledger/writer.js";

/** The compiled test runs from dist/tests/ledger, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ledger");

/** Read one fixture of `tests/fixtures/ledger/`. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

const LEDGER_TEXT = fixture("wp-111.ledger");
const LEDGER_JSON_TEXT = fixture("wp-111.ledger.json");

/** A ledger line to start a case from: `L1` on `src/a.ts`, lines 1-10, check `npm test`, planned. */
function entry(overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id: "L1",
    file: "src/a.ts",
    span: "1-10",
    expectedCheck: "npm test",
    status: "planned",
    note: "",
    ...overrides,
  };
}

/** Run `body`, and return the `LedgerError` it throws; fail when it throws anything else or
 *  nothing at all. */
function ledgerError(body: () => unknown): LedgerError {
  try {
    body();
  } catch (error) {
    assert.ok(error instanceof LedgerError, `expected a LedgerError, got ${String(error)}`);
    return error;
  }
  assert.fail("expected a LedgerError, and the call returned");
}

/** The four lines of the WP-111 fixture, as the acceptance test checks them. */
const WP_111_LINES: readonly LedgerEntry[] = [
  {
    id: "L1",
    file: "process/ledger/format.ts",
    span: "1-176",
    expectedCheck: "npm run build",
    status: "verified",
    note: "types, statuses, span grammar and the JSON shape",
  },
  {
    id: "L2",
    file: "process/ledger/writer.ts",
    span: "1-530",
    expectedCheck: "npm test",
    status: "verified",
    note: "parser, writer, validate and the transitions",
  },
  {
    id: "L3",
    file: "tests/ledger/ledger.test.ts",
    span: "1-533",
    expectedCheck: "npm test",
    status: "verified",
    note: "the acceptance test and the rule tests",
  },
  {
    id: "L4",
    file: "tests/fixtures/ledger/wp-111.ledger",
    span: "1-6",
    expectedCheck: "npm test",
    status: "planned",
    note: "the fixture this test reads",
  },
];

test("ledger: progress ledger format, parser and writer", () => {
  // One line per intended change, with the file, the span, the expected check and the status.
  const ledger = parseLedger(LEDGER_TEXT);
  assert.deepEqual(ledger.entries, WP_111_LINES);
  assert.equal(ledger.entries.length, 4);

  // Round trip: the text the writer writes is the fixture, and reading it back is the ledger.
  assert.equal(writeLedger(ledger), LEDGER_TEXT);
  assert.deepEqual(parseLedger(writeLedger(ledger)), ledger);
  // Deterministic: the same ledger is the same bytes on every run.
  assert.equal(writeLedger(parseLedger(LEDGER_TEXT)), LEDGER_TEXT);
  assert.equal(writeLedger({ entries: [...ledger.entries] }), LEDGER_TEXT);

  // The JSON form is the same ledger: the expected check is the key `check`.
  const json = ledgerToJson(ledger);
  assert.equal(json.format, LEDGER_FORMAT_NAME);
  assert.equal(json.version, LEDGER_FORMAT_VERSION);
  assert.deepEqual(json.entries[0], {
    id: "L1",
    file: "process/ledger/format.ts",
    span: "1-176",
    check: "npm run build",
    status: "verified",
    note: "types, statuses, span grammar and the JSON shape",
  });
  assert.deepEqual(parseLedgerJson(LEDGER_JSON_TEXT), ledger);
  assert.equal(writeLedgerJson(ledger), LEDGER_JSON_TEXT);

  // A malformed line is an error: the code, the line number, the cause and the fix.
  const malformed = ledgerError(() => parseLedger(fixture("malformed.ledger")));
  assert.equal(malformed.code, "LEDGER-BAD-STATUS");
  assert.equal(malformed.line, 4);
  assert.ok(malformed.message.startsWith("LEDGER-BAD-STATUS: line 4: the status \"in-progress\" of line L2 "));
  assert.ok(malformed.message.endsWith("(fix: write planned, applied, verified or failed.)"));
  // The lines before the bad one are not returned as a ledger: the read stops.
  assert.throws(() => parseLedger(fixture("malformed.ledger")), LedgerError);

  // The applied-state rule: a ledger with a line in the applied state cannot report done.
  const applied = parseLedger(fixture("applied.ledger"));
  const validation = validate(applied);
  assert.equal(validation.ok, false);
  assert.deepEqual(
    validation.issues.map((issue) => issue.code),
    ["LEDGER-APPLIED"],
  );
  assert.equal(validation.issues[0]?.id, "L2");
  assert.equal(validation.issues[0]?.message, "line L2 is in the applied state");
  assert.equal(validation.issues[0]?.line, null);
  assert.equal(canReportDone(applied), false);

  // A line moves to verified only when the check name it names is given.
  const line = applied.entries[1];
  assert.ok(line !== undefined);
  assert.equal(line.status, "applied");
  assert.equal(ledgerError(() => markVerified(line, null)).code, "LEDGER-CHECK-REQUIRED");
  assert.equal(ledgerError(() => markVerified(line, "npm run build")).code, "LEDGER-CHECK-MISMATCH");
  const verified = markVerified(line, "npm test");
  assert.equal(verified.status, "verified");
  // With the applied line verified, the ledger reports done: the applied line was the blocker.
  const finished: ProgressLedger = { entries: applied.entries.map((e) => (e.id === "L2" ? verified : e)) };
  assert.deepEqual(validate(finished), { ok: true, issues: [] });
  assert.equal(canReportDone(finished), true);
  // And the finished ledger still writes and reads back as itself.
  assert.deepEqual(parseLedger(writeLedger(finished)), finished);
  assert.deepEqual(parseLedgerJson(writeLedgerJson(finished)), finished);

  // A ledger with nothing left to do reports done.
  const done = parseLedger(fixture("done.ledger"));
  assert.deepEqual(validate(done), { ok: true, issues: [] });
  assert.equal(canReportDone(done), true);
});

test("ledger: the text form", () => {
  // A blank line and a comment line are skipped; the header is a comment.
  const ledger = parseLedger("\n# setu-ledger v1\n\n# a comment\nL1 | src/a.ts | 12 | npm test | planned\n\n");
  assert.deepEqual(ledger.entries, [entry({ span: "12" })]);

  // The header is the format and its version, then the columns.
  assert.deepEqual([...LEDGER_HEADER_LINES], [
    "# setu-ledger v1",
    "# id | file | span | check | status | note",
  ]);

  // The note is the sixth field and is written only when it is not empty.
  assert.equal(formatEntry(entry()), "L1 | src/a.ts | 1-10 | npm test | planned");
  assert.equal(formatEntry(entry({ note: "why" })), "L1 | src/a.ts | 1-10 | npm test | planned | why");
  assert.equal(parseEntry("L1 | src/a.ts | 1-10 | npm test | planned | ").note, "");
  assert.equal(parseEntry("L1 | src/a.ts | 1-10 | npm test | planned |  why  ").note, "why");

  // A bar, a backslash, a newline and a tab in a field survive the round trip through the escapes.
  const tricky = entry({ note: "a | b \\ c\nd\te" });
  assert.equal(formatEntry(tricky), "L1 | src/a.ts | 1-10 | npm test | planned | a \\| b \\\\ c\\nd\\te");
  assert.deepEqual(parseEntry(formatEntry(tricky)), tricky);
  // The escapes hold in every field, not only the note.
  const trickyFile = entry({ file: "src/a|b.ts", expectedCheck: "npm test\t--silent" });
  assert.deepEqual(parseEntry(formatEntry(trickyFile)), trickyFile);

  // CRLF text reads as LF text.
  assert.deepEqual(parseLedger(LEDGER_TEXT.replace(/\n/g, "\r\n")), parseLedger(LEDGER_TEXT));

  // An empty ledger writes the header and reads back empty.
  assert.equal(writeLedger(emptyLedger()), `${LEDGER_HEADER_LINES.join("\n")}\n`);
  assert.deepEqual(parseLedger(writeLedger(emptyLedger())), emptyLedger());
  assert.deepEqual(parseLedger("# setu-ledger v1\n"), emptyLedger());

  // The writer refuses a field it cannot write back as it read: the parser trims a field.
  const padded = ledgerError(() => writeLedger({ entries: [entry({ note: " a note" })] }));
  assert.equal(padded.code, "LEDGER-BAD-FIELD");
  assert.equal(padded.line, null);
  assert.equal(ledgerError(() => formatEntry(entry({ file: "src/a.ts " }))).code, "LEDGER-BAD-FIELD");
  assert.equal(ledgerError(() => formatEntry(entry({ expectedCheck: " npm test" }))).code, "LEDGER-BAD-FIELD");
  assert.equal(ledgerError(() => formatEntry(entry({ note: "\tnote" }))).code, "LEDGER-BAD-FIELD");
});

test("ledger: a malformed line is an error", () => {
  // The field count: five fields, or six with a note.
  const fields = ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 | npm test | planned | note | extra"));
  assert.equal(fields.code, "LEDGER-BAD-LINE");
  assert.match(fields.message, /has 7 fields, and a ledger line has 5 or 6/);
  assert.equal(ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 | npm test")).code, "LEDGER-BAD-LINE");
  // A bar in a field that is not escaped splits the field, so the count is wrong.
  assert.equal(ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 | npm test | planned | a | b")).code, "LEDGER-BAD-LINE");
  // An empty line and a comment are not lines for parseEntry.
  assert.match(ledgerError(() => parseEntry("   ")).message, /the line is empty/);
  assert.match(ledgerError(() => parseEntry("# a comment")).message, /a comment is not a ledger line/);

  // The line number is the 1-based line in the text, comments counted.
  const numbered = ledgerError(() =>
    parseLedger(`${LEDGER_HEADER_LINES.join("\n")}\nL1 | src/a.ts | 1-10 | npm test | verified | ok\nL2 | src/a.ts | 1-10 | npm test | done | x\n`),
  );
  assert.equal(numbered.code, "LEDGER-BAD-STATUS");
  assert.equal(numbered.line, 4);
  assert.ok(numbered.message.startsWith('LEDGER-BAD-STATUS: line 4: the status "done" of line L2 '));
  // With no line to report, the message has no line number.
  assert.equal(ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 | npm test | wip")).line, null);
  assert.ok(ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 | npm test | wip")).message.startsWith("LEDGER-BAD-STATUS: the status "));

  // An empty field: the id, the file, the span and the check are all required.
  assert.equal(ledgerError(() => parseEntry(" | src/a.ts | 1-10 | npm test | planned")).code, "LEDGER-EMPTY-FIELD");
  assert.equal(ledgerError(() => parseEntry("L1 |  | 1-10 | npm test | planned")).code, "LEDGER-EMPTY-FIELD");
  assert.equal(ledgerError(() => parseEntry("L1 | src/a.ts |  | npm test | planned")).code, "LEDGER-EMPTY-FIELD");
  assert.equal(ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 |  | planned")).code, "LEDGER-EMPTY-FIELD");
  assert.equal(ledgerError(() => parseEntry(" | src/a.ts | 1-10 | npm test | planned")).message.includes("the id field is empty"), true);
  assert.equal(ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 |  | planned")).message.includes("the check field is empty"), true);

  // A span the format does not define.
  for (const span of ["0-10", "40-12", "12-", "12:1-40:2", "all", "1,2"]) {
    const bad = ledgerError(() => parseEntry(`L1 | src/a.ts | ${span} | npm test | planned`));
    assert.equal(bad.code, "LEDGER-BAD-SPAN", span);
    assert.ok(bad.message.includes(`the span ${JSON.stringify(span)} of line L1`), span);
  }
  // The spans it does define.
  for (const span of ["*", "12", "12-40"]) {
    assert.equal(parseEntry(`L1 | src/a.ts | ${span} | npm test | planned`).span, span);
  }

  // An id outside letters, digits and . _ : -.
  for (const id of ["L 1", "L/1", "-L1", "L1!"]) {
    assert.equal(ledgerError(() => parseEntry(`${id} | src/a.ts | 1-10 | npm test | planned`)).code, "LEDGER-BAD-ID", id);
  }

  // A backslash that is not one of the five escapes, and a backslash at the end of the line.
  const escape = ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 | npm test | planned | a \\q"));
  assert.equal(escape.code, "LEDGER-BAD-ESCAPE");
  assert.ok(escape.message.includes("the escape \\q is not one the format defines"));
  const dangling = ledgerError(() => parseEntry("L1 | src/a.ts | 1-10 | npm test | planned | a \\"));
  assert.equal(dangling.code, "LEDGER-BAD-ESCAPE");
  assert.ok(dangling.message.includes("the line ends with a backslash"));

  // An id used twice is an error, with the line of the second one and the first in the message.
  const duplicate = ledgerError(() =>
    parseLedger("L1 | src/a.ts | 1-10 | npm test | planned\nL1 | src/b.ts | 1-10 | npm test | planned\n"),
  );
  assert.equal(duplicate.code, "LEDGER-DUPLICATE-ID");
  assert.equal(duplicate.line, 2);
  assert.ok(duplicate.message.startsWith("LEDGER-DUPLICATE-ID: line 2: the id L1 is already on line 1"));

  // Every error carries the code at the front and the fix at the end.
  for (const text of ["", "L1", "L1 | src/a.ts | 1-10 | npm test | done", "L1 | src/a.ts | 1-10 |  | planned"]) {
    const error = ledgerError(() => parseEntry(text));
    assert.match(error.message, /^LEDGER-[A-Z-]+: (line \d+: )?.*\(fix: .*\.\)$/s, text);
    assert.equal(error.name, "LedgerError");
    assert.ok(error.fix.length > 0);
  }
});

test("ledger: the applied-state rule", () => {
  // The rule: a task cannot report done with a line in the applied state.
  const ledger: ProgressLedger = {
    entries: [
      entry({ id: "L1", status: "verified" }),
      entry({ id: "L2", status: "applied" }),
      entry({ id: "L3", status: "planned" }),
    ],
  };
  const validation = validate(ledger);
  assert.equal(validation.ok, false);
  assert.deepEqual(
    validation.issues.map((issue) => issue.code),
    ["LEDGER-APPLIED"],
  );
  assert.deepEqual(validation.issues[0], {
    code: "LEDGER-APPLIED",
    message: "line L2 is in the applied state",
    fix: "run the check the line names and mark it verified, or mark it failed.",
    id: "L2",
    line: null,
  });
  assert.equal(canReportDone(ledger), false);

  // Verify the applied line and the ledger reports done.
  const verified = { entries: ledger.entries.map((e) => (e.id === "L2" ? markVerified(e, "npm test") : e)) };
  assert.deepEqual(validate(verified), { ok: true, issues: [] });
  assert.equal(canReportDone(verified), true);

  // A planned line is not a blocker: the rule names the applied state.
  assert.equal(canReportDone({ entries: [entry({ status: "planned" })] }), true);
  // A failed line is not a blocker either.
  assert.equal(canReportDone({ entries: [entry({ status: "failed" })] }), true);
  // An empty ledger reports done.
  assert.equal(canReportDone(emptyLedger()), true);

  // The other issues validate reports: the line's own fields, a duplicate id, a field the text
  // form cannot carry.
  const duplicate = validate({ entries: [entry({ id: "L1" }), entry({ id: "L1" })] });
  assert.deepEqual(
    duplicate.issues.map((issue) => issue.code),
    ["LEDGER-DUPLICATE-ID"],
  );
  assert.equal(duplicate.issues[0]?.id, "L1");
  assert.equal(duplicate.ok, false);
  assert.equal(canReportDone({ entries: [entry({ id: "L1" }), entry({ id: "L1" })] }), false);

  assert.deepEqual(
    validate({ entries: [entry({ span: "40-12" })] }).issues.map((issue) => issue.code),
    ["LEDGER-BAD-SPAN"],
  );
  assert.deepEqual(
    validate({ entries: [entry({ status: "wip" as LedgerEntry["status"] })] }).issues.map((issue) => issue.code),
    ["LEDGER-BAD-STATUS"],
  );
  assert.deepEqual(
    validate({ entries: [entry({ note: " a note" })] }).issues.map((issue) => issue.code),
    ["LEDGER-BAD-FIELD"],
  );
  assert.deepEqual(
    validate({ entries: [entry({ expectedCheck: "" })] }).issues.map((issue) => issue.code),
    ["LEDGER-EMPTY-FIELD"],
  );

  // One line can carry more than one issue: the fields in field order, then the duplicate id,
  // then the applied state; and the lines come in line order.
  const both = validate({
    entries: [entry({ id: "L1", status: "applied" }), entry({ id: "L1", status: "applied", span: "x" })],
  });
  assert.deepEqual(
    both.issues.map((issue) => issue.code),
    ["LEDGER-APPLIED", "LEDGER-BAD-SPAN", "LEDGER-DUPLICATE-ID", "LEDGER-APPLIED"],
  );
  assert.equal(both.issues[1]?.id, "L1");
  assert.equal(both.issues[2]?.id, "L1");
});

test("ledger: status transitions", () => {
  const planned = entry({ status: "planned" });

  // planned -> applied, and the input is left as it was.
  const applied = markApplied(planned);
  assert.equal(applied.status, "applied");
  assert.equal(planned.status, "planned");
  assert.deepEqual(applied, { ...planned, status: "applied" });

  // applied -> verified, only with the check name the line names.
  const verified = markVerified(applied, "npm test");
  assert.equal(verified.status, "verified");
  assert.deepEqual(verified, { ...applied, status: "verified" });
  assert.equal(markVerified(applied, " npm test ").status, "verified");
  assert.equal(ledgerError(() => markVerified(applied, null)).code, "LEDGER-CHECK-REQUIRED");
  assert.equal(ledgerError(() => markVerified(applied, "")).code, "LEDGER-CHECK-REQUIRED");
  assert.equal(ledgerError(() => markVerified(applied, "   ")).code, "LEDGER-CHECK-REQUIRED");
  assert.equal(ledgerError(() => markVerified(applied, "npm run build")).code, "LEDGER-CHECK-MISMATCH");

  // verified is reachable from applied only.
  assert.equal(ledgerError(() => markVerified(planned, "npm test")).code, "LEDGER-TRANSITION");
  assert.equal(ledgerError(() => markVerified(verified, "npm test")).code, "LEDGER-TRANSITION");

  // applied -> failed, with a note that says why; a note given replaces the old one.
  const failed = markFailed(applied, "the suite is red");
  assert.equal(failed.status, "failed");
  assert.equal(failed.note, "the suite is red");
  assert.equal(markFailed(applied).note, applied.note);
  assert.equal(markFailed(planned).status, "failed");

  // failed -> applied is the retry after the fix.
  assert.equal(markApplied(failed).status, "applied");

  // A verified line is terminal, and an applied line is applied already.
  assert.equal(ledgerError(() => markFailed(verified)).code, "LEDGER-TRANSITION");
  assert.equal(ledgerError(() => markApplied(verified)).code, "LEDGER-TRANSITION");
  assert.equal(ledgerError(() => markApplied(applied)).code, "LEDGER-TRANSITION");

  // The errors name the line and the move that is refused.
  assert.ok(
    ledgerError(() => markVerified(planned, "npm test")).message.startsWith(
      "LEDGER-TRANSITION: line L1 is planned and cannot move to verified (fix: ",
    ),
  );
  assert.ok(
    ledgerError(() => markApplied(verified)).message.startsWith("LEDGER-TRANSITION: line L1 is verified and cannot move to applied"),
  );
  assert.equal(ledgerError(() => markVerified(applied, null)).line, null);

  // A moved line still writes and reads back as itself.
  const ledger: ProgressLedger = {
    entries: [
      markApplied(entry({ id: "L1" })),
      markFailed(entry({ id: "L2", status: "applied" }), "red"),
      markVerified(entry({ id: "L3", status: "applied" }), "npm test"),
    ],
  };
  assert.deepEqual(ledger.entries.map((e) => e.status), ["applied", "failed", "verified"]);
  assert.deepEqual(parseLedger(writeLedger(ledger)), ledger);
  assert.deepEqual(parseLedgerJson(writeLedgerJson(ledger)), ledger);
});

test("ledger: the JSON form", () => {
  const ledger: ProgressLedger = { entries: [entry({ note: "kept | as is" }), entry({ id: "L2", status: "applied" })] };
  const json = ledgerToJson(ledger);

  // The key order is fixed: the format, the version, the entries; and the fields of an entry.
  assert.deepEqual(Object.keys(json), ["format", "version", "entries"]);
  assert.deepEqual(Object.keys(json.entries[0] ?? {}), ["id", "file", "span", "check", "status", "note"]);
  assert.equal(json.entries[0]?.check, "npm test");
  assert.equal(json.entries[0]?.note, "kept | as is");

  // Round trip: the value reads back as the ledger, and so does the text of the value.
  assert.deepEqual(ledgerFromJson(json), ledger);
  assert.deepEqual(parseLedgerJson(writeLedgerJson(ledger)), ledger);
  assert.deepEqual(ledgerFromJson(JSON.parse(writeLedgerJson(ledger))), ledger);

  // A missing note reads as the empty note.
  const noNote = ledgerFromJson({
    format: LEDGER_FORMAT_NAME,
    version: LEDGER_FORMAT_VERSION,
    entries: [{ id: "L1", file: "src/a.ts", span: "1-10", check: "npm test", status: "planned" }],
  });
  assert.deepEqual(noNote.entries, [entry()]);

  // The JSON form carries a field value verbatim: a padded note is held, and validate says the
  // text form cannot write it.
  const padded = ledgerFromJson({
    format: LEDGER_FORMAT_NAME,
    version: LEDGER_FORMAT_VERSION,
    entries: [{ id: "L1", file: "src/a.ts", span: "1-10", check: "npm test", status: "planned", note: " a note " }],
  });
  assert.equal(padded.entries[0]?.note, " a note ");
  assert.equal(validate(padded).issues[0]?.code, "LEDGER-BAD-FIELD");

  // What the reader refuses, and where it says the fault is.
  assert.equal(ledgerError(() => ledgerFromJson(null)).code, "LEDGER-BAD-JSON");
  assert.equal(ledgerError(() => ledgerFromJson([])).code, "LEDGER-BAD-JSON");
  assert.equal(ledgerError(() => ledgerFromJson("a ledger")).code, "LEDGER-BAD-JSON");
  assert.match(ledgerError(() => ledgerFromJson({ format: "other", version: 1, entries: [] })).message, /^LEDGER-BAD-JSON: the format is "other"/);
  assert.match(ledgerError(() => ledgerFromJson({ format: LEDGER_FORMAT_NAME, version: 2, entries: [] })).message, /^LEDGER-BAD-JSON: the version is 2/);
  assert.match(ledgerError(() => ledgerFromJson({ format: LEDGER_FORMAT_NAME, version: 1, entries: {} })).message, /entries of the ledger are not a list/);
  assert.match(
    ledgerError(() => ledgerFromJson({ format: LEDGER_FORMAT_NAME, version: 1, entries: ["L1"] })).message,
    /^LEDGER-BAD-JSON: entries\[0\] is not a JSON object/,
  );
  const missing = ledgerError(() =>
    ledgerFromJson({ format: LEDGER_FORMAT_NAME, version: 1, entries: [{ id: "L1", file: "src/a.ts", span: "1-10", status: "planned" }] }),
  );
  assert.equal(missing.code, "LEDGER-BAD-JSON");
  assert.match(missing.message, /entries\[0\]\.check is not a string/);
  const badStatus = ledgerError(() =>
    ledgerFromJson({
      format: LEDGER_FORMAT_NAME,
      version: 1,
      entries: [{ id: "L1", file: "src/a.ts", span: "1-10", check: "npm test", status: "wip" }],
    }),
  );
  assert.equal(badStatus.code, "LEDGER-BAD-STATUS");
  assert.equal(ledgerError(() => parseLedgerJson("{")).code, "LEDGER-BAD-JSON");

  // The writer refuses a line that breaks a line's own rule, in the JSON form as in the text form.
  assert.equal(ledgerError(() => ledgerToJson({ entries: [entry({ span: "40-12" })] })).code, "LEDGER-BAD-SPAN");
  assert.equal(ledgerError(() => writeLedgerJson({ entries: [entry({ id: "L 1" })] })).code, "LEDGER-BAD-ID");
});

test("ledger: the span grammar and the statuses", () => {
  // A span covers a run of lines, one line, or the whole file.
  assert.deepEqual(spanStartEnd("12"), { start: 12, end: 12 });
  assert.deepEqual(spanStartEnd("12-40"), { start: 12, end: 40 });
  assert.equal(spanStartEnd("*"), null);
  assert.equal(spanStartEnd("40-12"), null);

  for (const span of ["*", "1", "1-1", "12-40", "100-200", "9-10"]) assert.equal(isValidSpan(span), true, span);
  for (const span of ["", "0", "0-10", "40-12", "12-", "-12", "12:1-40:2", "1,2", "all", "01", "1-2-3", " 1"])
    assert.equal(isValidSpan(span), false, span);

  // The four statuses, in the order a line passes through them.
  assert.deepEqual([...LEDGER_STATUSES], ["planned", "applied", "verified", "failed"]);
  for (const status of LEDGER_STATUSES) assert.equal(isLedgerStatus(status), true);
  for (const value of ["done", "in-progress", "", "Planned", 1, null, undefined]) assert.equal(isLedgerStatus(value), false);
});
