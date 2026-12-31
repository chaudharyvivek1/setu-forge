/** WP-112 acceptance — `setuc ledger`, the CLI to add and verify a ledger line.
 *
 * The acceptance test `cli: ledger add and verify` drives the command surface over the fixtures
 * in `tests/fixtures/cli-ledger/`: it adds a planned line, reads it back with `status`, refuses
 * the move to verified when the check name is not the one the line names, makes the move when it
 * is, and reports that the task cannot report done while a line is applied.
 *
 * The tests after it cover the rest of the surface: creating a ledger that does not exist yet, the
 * ledger that can report done, the usage errors, the malformed ledger, and the command driven
 * through a fake `CliIo` with no disk at all.
 *
 * Plan: WP-112 (Ledger: CLI to add and verify a line), LONG-016 /
 * 11-long-tasks/progress-ledger.md — the ledger is written before the edit, a line moves to
 * verified only when the named check ran, and the task cannot report done with a line in the
 * applied state.
 */

import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { LEDGER_SUBCOMMANDS, USAGE, run, type CliIo } from "../src/cli.js";
import { LEDGER_HEADER_LINES } from "../process/ledger/format.js";
import { parseLedger, writeLedger } from "../process/ledger/writer.js";

/** The compiled test runs from dist/tests, so the fixtures are two levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "cli-ledger");

const EMPTY = join(FIXTURES, "empty.ledger");
const APPLIED = join(FIXTURES, "applied.ledger");
const DONE = join(FIXTURES, "done.ledger");
const MALFORMED = join(FIXTURES, "malformed.ledger");

/** Run `body` over a scratch copy of one fixture, and remove the directory afterwards. */
function withCopy<T>(fixture: string, name: string, body: (path: string) => T): T {
  const directory = mkdtempSync(join(tmpdir(), "setuc-ledger-"));
  try {
    const path = join(directory, name);
    copyFileSync(fixture, path);
    return body(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** The ledger a path holds, parsed with the format's own parser. */
function readLedger(path: string) {
  return parseLedger(readFileSync(path, "utf8"));
}

/** The status of one line of a ledger, by id. */
function statusOf(path: string, id: string): string | undefined {
  return readLedger(path).entries.find((entry) => entry.id === id)?.status;
}

test("cli: ledger add and verify", () => {
  withCopy(APPLIED, "work.ledger", (path) => {
    // Before the edit: status reads the ledger and reports that it cannot report done, because
    // L2 is still applied.
    const before = run(["ledger", "status", path]);
    assert.equal(before.code, 1);
    assert.equal(before.stderr, "");
    assert.match(before.stdout, /: 2 line\(s\) \(planned 0, applied 1, verified 1, failed 0\)\n/);
    assert.match(before.stdout, /: cannot report done \(1 issue\(s\)\)\n/);
    assert.match(before.stdout, /^ {2}LEDGER-APPLIED: line L2 is in the applied state \(fix: .+\)$/m);

    // add appends a planned line: the intended change, written before the edit.
    const added = run([
      "ledger",
      "add",
      path,
      "--file",
      "tests/cli-ledger.test.ts",
      "--check",
      "npm test",
      "--span",
      "1-20",
      "--note",
      "the acceptance test",
    ]);
    assert.equal(added.code, 0, added.stderr);
    assert.equal(added.stderr, "");
    assert.equal(added.stdout, `setuc ledger add: ${path}: added L3 (planned)\n`);

    const afterAdd = readLedger(path);
    assert.equal(afterAdd.entries.length, 3);
    assert.deepEqual(afterAdd.entries[2], {
      id: "L3",
      file: "tests/cli-ledger.test.ts",
      span: "1-20",
      expectedCheck: "npm test",
      status: "planned",
      note: "the acceptance test",
    });
    // The lines already in the ledger are untouched, in the order they were written.
    assert.deepEqual(afterAdd.entries.slice(0, 2), parseLedger(readFileSync(APPLIED, "utf8")).entries);

    // status shows the planned line it just added, and still cannot report done.
    const afterStatus = run(["ledger", "status", path]);
    assert.equal(afterStatus.code, 1);
    assert.match(afterStatus.stdout, /: 3 line\(s\) \(planned 1, applied 1, verified 1, failed 0\)\n/);
    assert.match(afterStatus.stdout, /: cannot report done \(1 issue\(s\)\)\n/);
    assert.equal(afterStatus.stderr, "");

    // verify with a check name the line does not name is an error, and changes nothing.
    const textBefore = readFileSync(path, "utf8");
    const wrongCheck = run(["ledger", "verify", path, "L2", "--check", "npm run build"]);
    assert.equal(wrongCheck.code, 1);
    assert.equal(wrongCheck.stdout, "");
    assert.match(wrongCheck.stderr, /^setuc ledger verify: LEDGER-CHECK-MISMATCH: /);
    assert.match(wrongCheck.stderr, /fix: /);
    assert.equal(readFileSync(path, "utf8"), textBefore);
    assert.equal(statusOf(path, "L2"), "applied");

    // verify with the check the line names moves it to verified.
    const verified = run(["ledger", "verify", path, "L2", "--check", "npm test"]);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(verified.stderr, "");
    assert.equal(verified.stdout, `setuc ledger verify: ${path}: L2 verified (npm test)\n`);
    assert.equal(statusOf(path, "L2"), "verified");
    assert.equal(statusOf(path, "L1"), "verified");
    assert.equal(statusOf(path, "L3"), "planned");

    // With no line applied, the ledger can report done: the planned line does not block it.
    const done = run(["ledger", "status", path]);
    assert.equal(done.code, 0, done.stderr);
    assert.equal(done.stderr, "");
    assert.match(done.stdout, /: 3 line\(s\) \(planned 1, applied 0, verified 2, failed 0\)\n/);
    assert.match(done.stdout, /: can report done\n/);
    assert.ok(!done.stdout.includes("LEDGER-APPLIED"), "no issue is left to report");
  });
});

test("cli: ledger add creates a ledger that does not exist yet", () => {
  const directory = mkdtempSync(join(tmpdir(), "setuc-ledger-"));
  try {
    const path = join(directory, "new.ledger");
    const added = run(["ledger", "add", path, "--file", "src/cli.ts", "--check", "npm run build"]);
    assert.equal(added.code, 0, added.stderr);
    assert.equal(added.stdout, `setuc ledger add: ${path}: added L1 (planned)\n`);

    // The span defaults to the whole file and the note to none; the writer's header is written.
    const text = readFileSync(path, "utf8");
    assert.ok(text.startsWith(`${LEDGER_HEADER_LINES.join("\n")}\n`));
    assert.deepEqual(parseLedger(text).entries, [
      { id: "L1", file: "src/cli.ts", span: "*", expectedCheck: "npm run build", status: "planned", note: "" },
    ]);

    // A second add takes the next free id, and --id names the line explicitly.
    const second = run(["ledger", "add", path, "--file", "src/cli.ts", "--check", "npm test"]);
    assert.equal(second.code, 0, second.stderr);
    assert.equal(second.stdout, `setuc ledger add: ${path}: added L2 (planned)\n`);

    const named = run([
      "ledger",
      "add",
      path,
      "--file",
      "tests/cli-ledger.test.ts",
      "--check",
      "npm test",
      "--id",
      "T1",
    ]);
    assert.equal(named.code, 0, named.stderr);
    assert.equal(named.stdout, `setuc ledger add: ${path}: added T1 (planned)\n`);
    assert.deepEqual(
      readLedger(path).entries.map((entry) => entry.id),
      ["L1", "L2", "T1"],
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("cli: ledger status reports a ledger that can report done", () => {
  const r = run(["ledger", "status", DONE]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.equal(
    r.stdout,
    `setuc ledger status: ${DONE}: 2 line(s) (planned 0, applied 0, verified 2, failed 0)\n` +
      `setuc ledger status: ${DONE}: can report done\n`,
  );

  // An empty ledger has nothing applied either, so it too can report done.
  const empty = run(["ledger", "status", EMPTY]);
  assert.equal(empty.code, 0, empty.stderr);
  assert.match(empty.stdout, /: 0 line\(s\) \(planned 0, applied 0, verified 0, failed 0\)\n/);
  assert.match(empty.stdout, /: can report done\n/);
});

test("cli: ledger verify refuses a line that is not applied", () => {
  withCopy(APPLIED, "work.ledger", (path) => {
    // L1 is verified already: a line moves to verified once.
    const again = run(["ledger", "verify", path, "L1", "--check", "npm run build"]);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /^setuc ledger verify: LEDGER-TRANSITION: line L1 is verified /);
    assert.equal(statusOf(path, "L1"), "verified");

    // A line that is only planned is applied first.
    const added = run(["ledger", "add", path, "--file", "src/cli.ts", "--check", "npm test"]);
    assert.equal(added.code, 0, added.stderr);
    const early = run(["ledger", "verify", path, "L3", "--check", "npm test"]);
    assert.equal(early.code, 1);
    assert.match(early.stderr, /^setuc ledger verify: LEDGER-TRANSITION: line L3 is planned /);
    assert.equal(statusOf(path, "L3"), "planned");
  });
});

test("cli: ledger verify reports an id the ledger does not have", () => {
  withCopy(APPLIED, "work.ledger", (path) => {
    const r = run(["ledger", "verify", path, "L9", "--check", "npm test"]);
    assert.equal(r.code, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /^setuc ledger verify: LEDGER-UNKNOWN-ID: /);
    assert.match(r.stderr, /fix: /);
  });
});

test("cli: a malformed ledger is an error in every subcommand", () => {
  withCopy(MALFORMED, "bad.ledger", (path) => {
    const before = readFileSync(path, "utf8");
    for (const argv of [
      ["ledger", "status", path],
      ["ledger", "add", path, "--file", "src/cli.ts", "--check", "npm test"],
      ["ledger", "verify", path, "L1", "--check", "npm run build"],
    ]) {
      const r = run(argv);
      assert.equal(r.code, 1, `${argv.join(" ")} must exit 1`);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, /^setuc ledger (status|add|verify): LEDGER-BAD-STATUS: line 4: /);
      assert.match(r.stderr, /fix: /);
    }
    assert.equal(readFileSync(path, "utf8"), before);
  });
});

test("cli: ledger usage errors exit 2", () => {
  const cases: readonly (readonly string[])[] = [
    ["ledger"],
    ["ledger", "frobnicate", DONE],
    ["ledger", "status"],
    ["ledger", "status", DONE, "extra"],
    ["ledger", "status", DONE, "--bogus"],
    ["ledger", "status", join(FIXTURES, "no-such-file.ledger")],
    ["ledger", "add"],
    ["ledger", "add", EMPTY],
    ["ledger", "add", EMPTY, "--file", "src/cli.ts"],
    ["ledger", "add", EMPTY, "--check", "npm test"],
    ["ledger", "add", EMPTY, "--file", "src/cli.ts", "--check", "npm test", "--span", "40-12"],
    ["ledger", "add", EMPTY, "--file", "src/cli.ts", "--check", "npm test", "--span", "0"],
    ["ledger", "add", DONE, "--file", "src/cli.ts", "--check", "npm test", "--id", "L1"],
    ["ledger", "add", EMPTY, "--file", "src/cli.ts", "--check", "npm test", "extra"],
    ["ledger", "verify"],
    ["ledger", "verify", DONE],
    ["ledger", "verify", DONE, "L1"],
    ["ledger", "verify", DONE, "L1", "--check", "npm test", "extra"],
    ["ledger", "verify", join(FIXTURES, "no-such-file.ledger"), "L1", "--check", "npm test"],
  ];
  for (const argv of cases) {
    const r = run(argv);
    assert.equal(r.code, 2, `${argv.join(" ")} must be a usage error (got ${r.code}: ${r.stderr})`);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /^setuc ledger/);
  }
});

test("cli: ledger is in the usage and takes --help", () => {
  assert.ok(USAGE.includes("setuc ledger add <ledger-file> --file <path> --check <name>"));
  assert.ok(USAGE.includes("setuc ledger verify <ledger-file> <id> --check <name>"));
  assert.ok(USAGE.includes("setuc ledger status <ledger-file>"));
  for (const subcommand of LEDGER_SUBCOMMANDS) {
    assert.ok(USAGE.includes(subcommand), `usage must mention ${subcommand}`);
  }
  for (const argv of [["ledger", "--help"], ["ledger", "add", "--help"], ["ledger", "status", "--help"]]) {
    const r = run(argv);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, USAGE);
    assert.equal(r.stderr, "");
  }
});

/** A `CliIo` over an in-memory map: the command surface with no disk and no process. */
function memoryIo(files: Record<string, string>): { io: CliIo; files: Record<string, string> } {
  const store: Record<string, string> = { ...files };
  const io: CliIo = {
    readFile(path: string): string {
      const text = store[path];
      if (text === undefined) {
        throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), {
          code: "ENOENT",
        });
      }
      return text;
    },
    writeFile(path: string, content: string): void {
      store[path] = content;
    },
    makeTempDir(): string {
      throw new Error("ledger never makes a temporary directory");
    },
    removeDir(): void {
      throw new Error("ledger never removes a directory");
    },
    runNode(): never {
      throw new Error("ledger never spawns node");
    },
  };
  return { io, files: store };
}

test("cli: ledger runs through the injected io with no disk", () => {
  const { io, files } = memoryIo({ "task.ledger": `${LEDGER_HEADER_LINES.join("\n")}\n` });

  const added = run(["ledger", "add", "task.ledger", "--file", "src/cli.ts", "--check", "npm run build"], io);
  assert.equal(added.code, 0, added.stderr);
  assert.equal(added.stdout, "setuc ledger add: task.ledger: added L1 (planned)\n");

  const status = run(["ledger", "status", "task.ledger"], io);
  assert.equal(status.code, 0, status.stderr);
  assert.match(status.stdout, /: 1 line\(s\) \(planned 1, applied 0, verified 0, failed 0\)\n/);

  // A ledger that does not exist yet is created through the same io, never the real disk.
  const created = run(["ledger", "add", "fresh.ledger", "--file", "src/cli.ts", "--check", "npm test"], io);
  assert.equal(created.code, 0, created.stderr);
  assert.equal(
    files["fresh.ledger"],
    writeLedger(parseLedger(`${LEDGER_HEADER_LINES.join("\n")}\nL1 | src/cli.ts | * | npm test | planned\n`)),
  );
});
