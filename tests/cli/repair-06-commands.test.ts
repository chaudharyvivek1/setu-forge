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

for (const cmd of ["duplicates", "explain", "sir"]) {
  test(cmd + " accepts an imported function that checks clean", () => {
    const { io } = fixture({ "main.setu": main, "math.setu": math });
    const r = run([cmd, "main.setu"], io);
    assert.equal(r.code, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /E4019/);
  });
  test(cmd + " locates the syntax error in the imported file", () => {
    const { io } = fixture({ "main.setu": main, "math.setu": math + "let =\n" });
    const r = run([cmd, "main.setu"], io);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /math\.setu:2:.*E2/);
  });
}
