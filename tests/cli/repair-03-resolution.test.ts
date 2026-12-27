import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultIo, run } from "../../src/cli.js";

const api = 'import "util" as u\npub fn get() -> int { return u.value() }\n';
const one = "pub fn value() -> int { return 1 }\n";
const two = "pub fn value() -> int { return 2 }\n";

function reader(files: Record<string, string>) {
  return { ...defaultIo, readFile(file: string) {
    const text = files[file];
    if (text === undefined) throw new Error("Missing " + file);
    return text;
  } };
}

test("the module checked and the module run agree, independent of import order", () => {
  for (const order of [
    ['"util" as u', '"lib/util" as l', '"lib/api" as a'],
    ['"lib/api" as a', '"lib/util" as l', '"util" as u'],
  ]) {
    const source = order.map(s => "import " + s + "\n").join("") +
      "print(u.value())\nprint(l.value())\nprint(a.get())\n";
    const io = reader({ "main.setu": source, "util.setu": one, "lib/util.setu": two, "lib/api.setu": api });
    assert.equal(run(["check", "main.setu"], io).code, 0);
    const r = run(["run", "main.setu"], io);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trim(), "1\n2\n2");
  }
});

test("two sibling packages can each import their own util", () => {
  const io = reader({
    "main.setu": 'import "a/api" as a\nimport "b/api" as b\nprint(a.get())\nprint(b.get())\n',
    "a/api.setu": api, "b/api.setu": api, "a/util.setu": one, "b/util.setu": two,
  });
  const r = run(["run", "main.setu"], io);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "1\n2");
});
