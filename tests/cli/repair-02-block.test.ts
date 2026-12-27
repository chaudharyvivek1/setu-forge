import assert from "node:assert/strict";
import { test } from "node:test";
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

for (const command of ["build", "run"]) {
  test(command + " stops on an imported syntax error before writing or executing", () => {
    const { io, writes } = fixture({ "main.setu": main, "math.setu": math + "let =\n" });
    let ran = false;
    const result = run(command === "build"
      ? ["build", "main.setu", "--target", "js", "--out", "out.mjs"]
      : ["run", "main.setu"], {
        ...io,
        runNode() {
          ran = true;
          return { stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null };
        },
      });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /math\.setu:2:.*E2/);
    assert.deepEqual(writes, []);
    assert.equal(ran, false);
  });
}
