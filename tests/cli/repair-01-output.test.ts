import assert from "node:assert/strict";
import { test } from "node:test";
import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultIo, run } from "../../src/cli.js";

const main = 'import "math" as m\nprint(m.double(21))\n';
const math = "pub fn double(x: int) -> int { return x * 2 }\n";

function fixture(files: Record<string, string>) {
  const writes: string[] = [];
  const io = {
    ...defaultIo,
    readFile(file: string): string {
      const text = files[file];
      if (text === undefined) throw new Error("No fixture " + file);
      return text;
    },
    writeFile(file: string) { writes.push(file); },
  };
  return { io, writes };
}

for (const [label, entry, out] of [
  ["single source", "print(42)\n", "./main.setu"],
  ["imported source", main, "math.setu"],
  ["another artifact", main, "out/math.mjs"],
] as const) {
  test("build rejects an output overlapping " + label + " before writing", () => {
    const { io, writes } = fixture({ "main.setu": entry, "math.setu": math });
    const r = run(["build", "main.setu", "--target", "js", "--out", out], io);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /collision|overwrite/i);
    assert.deepEqual(writes, []);
  });
}

test("build rejects a hard link to the input", () => {
  const root = mkdtempSync(join(tmpdir(), "setu-output-"));
  try {
    const input = join(root, "main.setu");
    const out = join(root, "out.mjs");
    const source = "print(42)\n";
    writeFileSync(input, source);
    linkSync(input, out);
    const r = run(["build", input, "--target", "js", "--out", out]);
    assert.equal(r.code, 1);
    assert.equal(readFileSync(input, "utf8"), source);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("build refuses a missing --out value without writing the next flag", () => {
  const { io, writes } = fixture({ "main.setu": "print(1)\n" });
  const r = run(["build", "main.setu", "--target", "js", "--out", "--bogus"], io);
  assert.equal(r.code, 2);
  assert.deepEqual(writes, []);
});
