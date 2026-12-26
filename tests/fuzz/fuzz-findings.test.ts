// Fuzz findings — what the sweep (audit batch 5) found, pinned as regressions.
//
// Plan: WP-100 (differential fuzzer), T-038, T-039.
//
// The sweep ran ~7,000 generated programs on the JavaScript and Python targets and compared the
// output. It found **no backend bug** in the constructs the generator writes, and it showed two
// things that are pinned here:
//
//   1. `%` on a negative int is no longer a divergence — the Python backend truncates like
//      JavaScript (audit P1), so the exclusion and the generator's silence about `%` were stale.
//      The generator writes `%` again and the two targets agree on every sign.
//   2. the `ints past 2^53` exclusion is real: a computed int can pass 2^53 even though the
//      generator never writes a large literal (about 1 program in 15,000). It stays excluded.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { EXCLUDED_CONSTRUCTS, generateProgram } from "../../src/fuzz/generator.js";
import { defaultTargets } from "../../src/fuzz/targets.js";

/** Run both targets on one source and return their stdout, in target order. */
function bothTargets(source: string): string[] {
  const directory = mkdtempSync(join(tmpdir(), "setu-fuzz-findings-"));
  return defaultTargets().map(
    (target) => target.evaluate(source, { directory, timeoutMs: 10_000, programIndex: 0 }).stdout,
  );
}

test("fuzz: the recorded divergences and exclusions are accurate", async (t) => {
  await t.test("the exclusion list no longer claims `%` disagrees", () => {
    assert.ok(
      !EXCLUDED_CONSTRUCTS.some((text) => text.includes("`%`")),
      "`%` is not an exclusion any more: the two targets truncate the same way",
    );
    assert.ok(
      EXCLUDED_CONSTRUCTS.some((text) => text.includes("2^53")),
      "ints past 2^53 are still a real, excluded difference",
    );
  });

  await t.test("the generator writes %, and both targets agree on its sign", () => {
    const sources = Array.from({ length: 60 }, (_, index) => generateProgram(index + 1).source);
    assert.ok(sources.some((source) => source.includes(" % ")), "the generator must write %");
    const program = [
      "print(-7 % 3)",
      "print(7 % -3)",
      "print(-7 % -3)",
      "print(5 % 2)",
      "",
    ].join("\n");
    const outputs = bothTargets(program);
    assert.equal(outputs.length, 2);
    assert.equal(outputs[0], outputs[1], "js and py must print the same remainders");
    assert.equal(outputs[0], "-1\n1\n-1\n1\n", "truncated toward zero, like JavaScript");
  });
});
