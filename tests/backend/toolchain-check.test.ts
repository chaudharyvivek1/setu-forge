/** Audit finding P1 — the backend toolchain check (tools/check-backends.sh).
 *
 * The audit's P1 item (docs/audit/REPOSITORY_AUDIT.md §4.2) is that 12 of the 17 backend emitters
 * were only ever probed as text: only `js`, `py` and `ts` are BUILD_TARGETS (src/build/targets.ts),
 * so the conformance corpus and the verification gate run those, and the rest of the emitters were
 * checked by reading their output.
 *
 * `tools/check-backends.sh` gives the six backends whose toolchain a GitHub `ubuntu-latest` runner
 * image carries — java, go, rust, cs, php, ruby — a real compile-and-run check: it emits that
 * backend's arithmetic fixture with its emitter, compiles it with the real toolchain, runs the
 * program and compares its standard output with the JavaScript run of the same fixture. A backend
 * whose toolchain is absent is skipped, never failed, so the script is harmless in a sandbox that
 * has node and python3 only — which is where this test runs.
 *
 * What this test asserts:
 *   1. the script names every backend it covers, has a run function and a toolchain probe for
 *      each, and a probe fixture exists for each;
 *   2. the script runs here and exits 0 — every backend either `ok` or `skip`, never `FAIL` — and
 *      it prints exactly one line per backend in the `ok` / `skip` / `FAIL` form;
 *   3. a backend the script does not cover is a usage error, not a silent skip;
 *   4. the workflow `.github/workflows/backends.yml` runs the script on `ubuntu-latest`, on push
 *      to main, on pull_request and on workflow_dispatch.
 *
 * It does NOT assert that any backend was actually compiled: on a machine with no JDK, no Go, no
 * Rust, no .NET, no PHP and no Ruby — this sandbox — every line is a skip, and claiming otherwise
 * would be the over-read the audit complained about. The compile-and-run happens in the
 * `backends` workflow, on a runner that has the toolchains.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from dist/tests/backend, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");

const SCRIPT = join(ROOT, "tools", "check-backends.sh");
const WORKFLOW = join(ROOT, ".github", "workflows", "backends.yml");

/** Every backend the script covers: the ones whose toolchain `ubuntu-latest` carries. */
const BACKENDS = ["java", "go", "rust", "cs", "php", "ruby"] as const;

/** One line of the script's output: `ok <name>`, `skip <name> (no <tool>)` or `FAIL <name>: ...`. */
const LINE = /^(ok|skip|FAIL) ([a-z]+)(.*)$/;

test("backends: the toolchain check skips cleanly and the script is in the gate list", (t) => {
  const script = readFileSync(SCRIPT, "utf8");
  const workflow = readFileSync(WORKFLOW, "utf8");

  // 1. The script names every backend it covers, and has the pieces that make each check real.
  const listLine = script.split("\n").find((line) => line.startsWith("ALL_BACKENDS=("));
  assert.ok(listLine !== undefined, "tools/check-backends.sh must declare ALL_BACKENDS=(...)");
  for (const name of BACKENDS) {
    assert.match(listLine, new RegExp(`\\b${name}\\b`), `ALL_BACKENDS must list '${name}'`);
    assert.match(
      script,
      new RegExp(`^run_${name}\\(\\) \\{`, "m"),
      `tools/check-backends.sh must have a run_${name} function that compiles and runs the ` +
        `emitted ${name}`,
    );
    assert.ok(
      existsSync(join(ROOT, "tests", "fixtures", name, "01-arithmetic.setu")),
      `the probe fixture tests/fixtures/${name}/01-arithmetic.setu must exist`,
    );
  }

  // 2. The script runs here. With no toolchain on the PATH every backend is skipped and the
  //    script still exits 0; with a toolchain the backend is `ok` (or `FAIL`, which is a real
  //    finding). What it may never do is exit non-zero because a toolchain was absent.
  const run = spawnSync("bash", [SCRIPT], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.error, undefined, `bash tools/check-backends.sh could not be started: ${run.error}`);
  const lines = run.stdout.split("\n").filter((line) => line.trim() !== "");
  const failures = lines.filter((line) => line.startsWith("FAIL "));
  assert.deepEqual(
    failures,
    [],
    `no backend may fail in this environment:\n${run.stdout}\n${run.stderr}`,
  );
  assert.equal(
    run.status,
    0,
    `bash tools/check-backends.sh must exit 0 when every unavailable backend is skipped ` +
      `(exit ${String(run.status)})\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`,
  );

  // Exactly one line per backend, in the documented form, naming a backend the script covers.
  assert.equal(
    lines.length,
    BACKENDS.length,
    `the script must print one line per backend (${BACKENDS.length}), got:\n${run.stdout}`,
  );
  for (const name of BACKENDS) {
    const matching = lines.filter((line) => {
      const parts = LINE.exec(line);
      return parts !== null && parts[2] === name;
    });
    assert.equal(matching.length, 1, `exactly one line must name '${name}', got:\n${run.stdout}`);
    const line = matching[0] ?? "";
    const parts = LINE.exec(line);
    assert.ok(parts !== null, `the line for '${name}' must be ok/skip/FAIL: '${line}'`);
    if (parts[1] === "skip") {
      assert.match(
        line,
        /^skip [a-z]+ \(no [A-Za-z0-9_]+\)$/,
        `a skip line must name the missing toolchain command: '${line}'`,
      );
    }
    if (parts[1] === "ok") {
      assert.match(
        line,
        /^ok [a-z]+$/,
        `an ok line carries no reason: '${line}'`,
      );
    }
    assert.notEqual(parts[1], "FAIL", `'${name}' must not fail here: '${line}'`);
  }

  // 3. A backend the script does not cover is a usage error, not a silent skip.
  const unknown = spawnSync("bash", [SCRIPT, "kotlin"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(unknown.status, 2, "an uncovered backend name must exit 2");
  assert.match(unknown.stderr, /usage: bash tools\/check-backends\.sh/, "it must print the usage");
  assert.doesNotMatch(unknown.stdout, /^(ok|skip|FAIL) /m, "it must not print a backend line");

  // 4. The workflow runs the script, on the runner image that has the toolchains, on the three
  //    triggers the audit asks for.
  assert.match(
    workflow,
    /bash tools\/check-backends\.sh/,
    ".github/workflows/backends.yml must run tools/check-backends.sh",
  );
  assert.match(workflow, /^\s*runs-on: ubuntu-latest\s*$/m, "the job must run on ubuntu-latest");
  for (const trigger of ["push", "pull_request", "workflow_dispatch"]) {
    assert.match(
      workflow,
      new RegExp(`^\\s*${trigger}:`, "m"),
      `.github/workflows/backends.yml must run on ${trigger}`,
    );
  }
  // The workflow builds the compiler first: the script emits through dist/.
  assert.match(
    workflow,
    /npm run build/,
    ".github/workflows/backends.yml must build the compiler before running the check",
  );
  t.diagnostic(`check-backends.sh here: ${lines.join(" | ")}`);
});
