/** Audit finding P1 — the backend toolchain check (tools/check-backends.sh).
 *
 * The audit's P1 item (docs/audit/REPOSITORY_AUDIT.md §4.2) is that 12 of the 17 backend emitters
 * were only ever probed as text: only `js`, `py` and `ts` are BUILD_TARGETS (src/build/targets.ts),
 * so the conformance corpus and the verification gate run those, and the rest of the emitters were
 * checked by reading their output.
 *
 * `tools/check-backends.sh` gives the eleven backends whose toolchain a GitHub `ubuntu-latest`
 * runner image carries, or carries after one `apt-get install` — java, go, rust, cs, php, ruby
 * (all on the image), cpp and swift (also on the image: g++/clang++, swiftc), and lua, wasm, sql
 * (lua5.4, wabt's wat2wasm, sqlite3) — a real compile-and-run check: it emits that backend's
 * probe fixture with its emitter, compiles it with the real toolchain, runs the program and
 * compares its standard output with the JavaScript run of the same fixture. Two of them differ:
 * sql emits no program, so its check is that sqlite3 accepts every emitted statement, and wasm
 * emits the WebAssembly text format, so the check assembles it with wat2wasm and runs it under
 * node through the host in tests/fixtures/backend-toolchain/wasm/host.mjs. A backend whose
 * toolchain is absent is skipped, never failed, so the script is harmless in a sandbox that has
 * node and python3 only — which is where this test runs.
 *
 * What this test asserts:
 *   1. the script names every backend it covers, has a run function and a toolchain probe for
 *      each, and a probe fixture exists for each;
 *   2. the script runs here and exits 0 — every backend either `ok` or `skip`, never `FAIL` — and
 *      it prints exactly one line per backend in the `ok` / `skip` / `FAIL` form;
 *   3. a backend the script does not cover is a usage error, not a silent skip;
 *   4. the workflow `.github/workflows/backends.yml` runs the script on `ubuntu-latest`, on push
 *      to main, on pull_request and on workflow_dispatch;
 *   5. the five backends that need more than the runner image's default toolchain — cpp, swift,
 *      lua, wasm, sql — are named by the script with their own probe fixture, and the workflow
 *      installs what lua, wasm and sql need (lua5.4, wabt, sqlite3).
 *
 * It does NOT assert that any backend was actually compiled: on a machine with none of these
 * toolchains — this sandbox — every line is a skip, and claiming otherwise would be the over-read
 * the audit complained about. The compile-and-run happens in the `backends` workflow, on a runner
 * that has the toolchains.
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

/** Every backend the script covers, in the order its ALL_BACKENDS lists them. */
const BACKENDS = ["java", "go", "rust", "cs", "php", "ruby", "cpp", "swift", "lua", "wasm", "sql"] as const;

/** One backend the script covers. */
type Backend = (typeof BACKENDS)[number];

/** The probe fixtures the script emits for each backend — the same mapping as its
 *  `probe_fixtures` (three probes per backend since audit backlog A-08). */
const PROBE_SETS: Readonly<Record<Backend, readonly string[]>> = {
  java: ["01-arithmetic.setu", "02-expressions.setu", "03-option-result.setu"],
  go: ["01-arithmetic.setu", "02-expressions.setu", "03-option-result.setu"],
  rust: ["01-arithmetic.setu", "02-expressions.setu", "03-option-result.setu"],
  cs: ["01-arithmetic.setu", "02-expressions.setu", "03-option-result.setu"],
  php: ["01-arithmetic.setu", "02-expressions.setu", "03-option-result.setu"],
  ruby: ["01-arithmetic.setu", "02-expressions.setu", "03-option-result.setu"],
  cpp: ["01-basics.setu", "02-option-result.setu", "03-types.setu"],
  swift: ["01-functions.setu", "02-expressions.setu", "03-option-result.setu"],
  lua: ["01-arithmetic.setu", "02-expressions.setu", "03-option-result.setu"],
  wasm: ["01-arithmetic.setu", "02-expressions.setu", "03-struct.setu"],
  sql: ["01-schema.setu", "02-query.setu", "03-query-filters.setu"],
};

/** The backends that need more than the runner image's default toolchain, and their probe. */
const NEW_BACKENDS = ["cpp", "swift", "lua", "wasm", "sql"] as const;

/** The host the wasm check runs the assembled module with. */
const WASM_HOST = "tests/fixtures/backend-toolchain/wasm/host.mjs";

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
    for (const stem of PROBE_SETS[name]) {
      const path = `tests/fixtures/${name}/${stem}`;
      assert.ok(existsSync(join(ROOT, path)), `the probe fixture ${path} for '${name}' must exist`);
    }
    assert.match(
      script,
      new RegExp(`^\\s*${name}\\) (?:have_tool [^\n]*|for t in )`, "m"),
      `tools/check-backends.sh must probe the toolchain of '${name}' in missing_tool`,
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
        /^skip [a-z]+ \(no [A-Za-z0-9_+.-]+\)$/,
        `a skip line must name the missing toolchain command: '${line}'`,
      );
    }
    if (parts[1] === "ok") {
      assert.match(
        line,
        /^ok [a-z]+ \(\d+\/\d+ probes\)$/,
        `an ok line carries only its probe count: '${line}'`,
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

test("backends: cpp, swift, lua, wasm and sql are named by the script and the workflow installs what they need", () => {
  const script = readFileSync(SCRIPT, "utf8");
  const workflow = readFileSync(WORKFLOW, "utf8");
  const listLine = script.split("\n").find((line) => line.startsWith("ALL_BACKENDS=("));
  assert.ok(listLine !== undefined, "tools/check-backends.sh must declare ALL_BACKENDS=(...)");

  for (const name of NEW_BACKENDS) {
    // The backend is in the list the script iterates.
    assert.match(listLine, new RegExp(`\\b${name}\\b`), `ALL_BACKENDS must list '${name}'`);

    // The script emits its probe fixtures, and each fixture is a file in the repository.
    const stems = PROBE_SETS[name];
    assert.ok(
      script.includes(`${name}) echo "${stems.join(" ")}" ;;`),
      `probe_fixtures must return "${stems.join(" ")}" for '${name}'`,
    );
    assert.equal(stems.length, 3, `${name} has three probes (audit backlog A-08)`);
    for (const stem of stems) {
      const path = `tests/fixtures/${name}/${stem}`;
      assert.ok(existsSync(join(ROOT, path)), `the probe fixture ${path} for '${name}' must exist`);
    }

    // The emitted text is written to a file the toolchain can take, and the emitter is registered
    // in the emit helper the script writes.
    assert.match(
      script,
      new RegExp(`^\\s*${name}\\) echo "\\$2/`, "m"),
      `emitted_path must give '${name}' an output file name`,
    );
    assert.match(
      script,
      new RegExp(`${name}: \\["dist/src/backend/${name}/emit\\.js"`),
      `the emit helper must load the ${name} emitter from dist/`,
    );
  }

  // Each of the five has a real toolchain invocation in its run function, not a text check: the
  // run function is where the compile-and-run happens.
  assert.match(script, /^run_cpp\(\) \{/m, "run_cpp must exist");
  assert.match(script, /-std=c\+\+23/, "run_cpp must compile with -std=c++23 (std::expected)");
  assert.match(script, /^run_swift\(\) \{/m, "run_swift must exist");
  assert.match(script, /swiftc/, "run_swift must use swiftc");
  assert.match(script, /^run_lua\(\) \{/m, "run_lua must exist");
  assert.match(script, /lua5\.4/, "run_lua must use lua5.4 (or a plain lua)");
  assert.match(script, /^run_wasm\(\) \{/m, "run_wasm must exist");
  assert.match(script, /wat2wasm/, "run_wasm must assemble the .wat with wat2wasm");
  assert.match(script, /^run_sql\(\) \{/m, "run_sql must exist");
  assert.match(script, /sqlite3/, "run_sql must hand the emitted sql to the sqlite3 CLI");

  // The wasm backend emits the text format, so the check needs a host to run the assembled
  // module; the script must point at it and the file must be there.
  assert.ok(existsSync(join(ROOT, WASM_HOST)), `${WASM_HOST} must exist`);
  assert.ok(script.includes(WASM_HOST), `tools/check-backends.sh must run the wasm host ${WASM_HOST}`);

  // The workflow installs the three toolchains the runner image does not carry, in one apt-get
  // step, and lists the new toolchains in its inventory step.
  const install = workflow
    .split("\n")
    .filter((line) => line.includes("apt-get install"))
    .join("\n");
  assert.notEqual(install, "", ".github/workflows/backends.yml must install the missing toolchains");
  for (const pkg of ["lua5.4", "wabt", "sqlite3"]) {
    assert.match(
      install,
      new RegExp(`apt-get install -y[^\\n]*\\b${pkg.replace(".", "\\.")}\\b`),
      `.github/workflows/backends.yml must apt-get install ${pkg}`,
    );
  }
  for (const tool of ["g++", "swiftc", "lua5.4", "wat2wasm", "sqlite3"]) {
    assert.ok(
      workflow.includes(tool),
      `.github/workflows/backends.yml must name the ${tool} toolchain it relies on`,
    );
  }
});
