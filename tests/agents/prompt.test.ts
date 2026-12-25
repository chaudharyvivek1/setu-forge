/** WP-075 acceptance test — prompt template checking and rendering (`src/agents/prompt.ts`).
 *
 * WP-075 asks for a prompt template model: a template text with `{{name}}` placeholders, a check
 * that every placeholder is a declared input and every declared input is used, a render that
 * substitutes the inputs, and a typed prompt — a list of system/user/assistant message parts —
 * rendered to a string or to a JSON message list. It asks for the diagnostics to use the plan's
 * codes where they exist (E9005, "Prompt template has an unused input") and documented local
 * codes otherwise.
 *
 * Sections:
 *   1. "agents: prompt template checking and rendering" — the acceptance test itself: an
 *      undeclared placeholder is reported, a valid template renders with the variables, and an
 *      unused declared variable is reported;
 *   2. the fixture inventory: every `.json` fixture under tests/fixtures/agents-prompt/ reports
 *      exactly the codes recorded for it, and the valid ones render to the recorded text;
 *   3. the diagnostic records: E9005 is the plan's Compiler record verbatim, every record
 *      satisfies the style guide (PROC-017), and the provisional codes have no plan page;
 *   4. the template text: parseTemplate's segments, its placeholder names and its malformed
 *      placeholders, the `{{{{` / `}}}}` escape, byte spans and non-ASCII text;
 *   5. the check: an undeclared placeholder once per distinct name, an unused input, a repeated
 *      input, a bad input name, an unknown role, and the part each diagnostic points into;
 *   6. rendering: substitution, a value that is never rescanned, the errors a render throws;
 *   7. the typed prompt: renderPrompt, renderPromptMessages and renderPromptJson;
 *   8. determinism and purity: two runs give deep-equal reports, the text rendering is stable,
 *      and a deep-frozen template is checked and rendered without a throw;
 *   9. the rendered report: one header line, one line per diagnostic, one line when clean.
 *
 * The fixtures live in tests/fixtures/agents-prompt/: one `.json` file per case, each holding a
 * `description`, the `template`, the `expected` codes, and — for a valid template — the `vars` it
 * renders with and the `rendered` text.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  PLAN_CODES,
  PROMPT_DIAGNOSTIC_RECORDS,
  PROMPT_ROLES,
  PROVISIONAL_CODES,
  PromptRenderError,
  checkPrompt,
  checkPromptText,
  checkTemplateText,
  isPromptRole,
  parseTemplate,
  placeholderNames,
  renderPrompt,
  renderPromptJson,
  renderPromptMessages,
  renderPromptReport,
  renderTemplate,
  type PromptCheckReport,
  type PromptPart,
  type PromptTemplate,
} from "../../src/agents/prompt.js";

/** The compiled test runs from dist/tests/agents, so the fixtures and the plan are three levels
 *  up, at the repository root. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "agents-prompt");
const PLAN_DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

// ---- helpers -----------------------------------------------------------------------------------

/** The codes of a report, in order. */
function codesOf(report: PromptCheckReport): readonly string[] {
  return report.diagnostics.map((d) => d.code);
}

/** A one-part template: one user message with the given text and declared inputs. */
function template(text: string, inputs: readonly string[]): PromptTemplate {
  return {
    name: "Explain",
    inputs: inputs.map((name) => ({ name, type: "string" })),
    parts: [{ role: "user", text }],
  };
}

/** The rendered text of one part, with its span's byte range. */
function partSpan(text: string): string {
  const parsed = parseTemplate(text);
  for (const segment of parsed.segments) {
    if (segment.kind === "placeholder") return `${segment.span.start}..${segment.span.end}`;
  }
  return "no placeholder";
}

/** One fixture file's contents. */
interface PromptFixture {
  readonly description: string;
  readonly template: PromptTemplate;
  readonly expected: readonly string[];
  readonly vars?: Readonly<Record<string, string>>;
  readonly rendered?: string;
}

/** Every fixture name, sorted, so the inventory is the same on every run. */
function fixtureNames(): readonly string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

/** One fixture, read and parsed. */
function fixture(name: string): PromptFixture {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as PromptFixture;
}

// ---- 1. the acceptance test --------------------------------------------------------------------

test("agents: prompt template checking and rendering", () => {
  // A typed prompt: a declared input and a user part that interpolates it.
  const prompt: PromptTemplate = template("Explain this code:\n{{code}}", ["code"]);

  // An undeclared placeholder is reported: `{{snippet}}` is not a declared input.
  const undeclared = checkPrompt({
    name: "Explain",
    inputs: [{ name: "code", type: "string" }],
    parts: [{ role: "user", text: "Explain {{snippet}} in Setu:\n{{code}}" }],
  });
  assert.deepEqual(codesOf(undeclared), ["E9032"]);
  assert.equal(undeclared.errors, 1);
  assert.equal(undeclared.diagnostics[0]?.title, "Prompt placeholder is not a declared input");
  assert.match(undeclared.diagnostics[0]?.cause ?? "", /snippet/);
  assert.equal(undeclared.diagnostics[0]?.part, 0);

  // A valid template checks clean and renders with the variables.
  const report = checkPrompt(prompt);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.errors, 0);
  assert.equal(renderPrompt(prompt, { code: "let x = 1" }), "Explain this code:\nlet x = 1");
  assert.deepEqual(renderPromptMessages(prompt, { code: "let x = 1" }), [
    { role: "user", content: "Explain this code:\nlet x = 1" },
  ]);

  // An unused declared variable is reported: `language` is never interpolated.
  const unused = checkPrompt(template("Explain this code:\n{{code}}", ["code", "language"]));
  assert.deepEqual(codesOf(unused), ["E9005"]);
  assert.equal(unused.diagnostics[0]?.title, "Prompt template has an unused input");
  assert.match(unused.diagnostics[0]?.cause ?? "", /language/);
});

// ---- 2. the fixture inventory ------------------------------------------------------------------

test("agents: every prompt fixture reports the codes recorded for it", () => {
  const names = fixtureNames();
  assert.ok(names.length >= 8, `expected at least 8 fixtures, found ${names.length}`);
  for (const name of names) {
    const f = fixture(name);
    const report = checkPrompt(f.template);
    assert.deepEqual(codesOf(report), f.expected, `${name}: codes (${f.description})`);
    assert.equal(report.errors, f.expected.length, `${name}: every code is an error`);
    assert.equal(report.warnings, 0, `${name}: no code is a warning`);
    if (f.vars !== undefined) {
      assert.equal(renderPrompt(f.template, f.vars), f.rendered, `${name}: rendered text`);
    }
    // A valid fixture renders with its vars; an invalid one has no vars and is not rendered.
    if (f.expected.length === 0) assert.ok(f.vars !== undefined, `${name}: a valid fixture renders`);
  }
});

test("agents: the prompt fixtures cover every code the check can report", () => {
  const covered = new Set<string>();
  for (const name of fixtureNames()) {
    for (const code of fixture(name).expected) covered.add(code);
  }
  assert.deepEqual(
    [...covered].sort(),
    Object.keys(PROMPT_DIAGNOSTIC_RECORDS).sort(),
    "every diagnostic code has a fixture that reports it",
  );
});

// ---- 3. the diagnostic records -----------------------------------------------------------------

test("agents: the prompt plan code is the plan's Compiler record verbatim", () => {
  for (const code of PLAN_CODES) {
    const text = readFileSync(join(PLAN_DIAGNOSTICS, `${code}.md`), "utf8");
    const block = /```json\n([\s\S]*?)```/.exec(text)?.[1];
    assert.ok(block !== undefined, `${code}: the plan page has a Compiler record block`);
    const plan = JSON.parse(block) as Record<string, string>;
    const record = PROMPT_DIAGNOSTIC_RECORDS[code];
    assert.equal(record.code, plan["code"], `${code}: code`);
    assert.equal(record.severity, plan["severity"], `${code}: severity`);
    assert.equal(record.title, plan["title"], `${code}: title`);
    assert.equal(record.cause, plan["cause"], `${code}: cause`);
    assert.equal(record.fix, plan["fix"], `${code}: fix`);
  }
  assert.deepEqual([...PLAN_CODES], ["E9005"]);
});

test("agents: every prompt diagnostic record satisfies the style guide", async () => {
  const stylePath = join(ROOT, "tools", "check-diagnostic-style.mjs");
  const style = (await import(pathToFileURL(stylePath).href)) as {
    checkRecord(record: Record<string, unknown>): { rule: string; message: string }[];
  };
  for (const [code, record] of Object.entries(PROMPT_DIAGNOSTIC_RECORDS)) {
    const hits = style.checkRecord({ key: code, ...record });
    assert.deepEqual(hits, [], `${code}: the record follows docs/diagnostics/style-guide.md`);
  }
  assert.deepEqual(
    Object.keys(PROMPT_DIAGNOSTIC_RECORDS).sort(),
    [...PLAN_CODES, ...PROVISIONAL_CODES].sort(),
    "every code is either a plan code or a provisional one",
  );
  for (const code of PROVISIONAL_CODES) {
    assert.ok(!PLAN_CODES.includes(code));
    assert.equal(
      recordExists(join(PLAN_DIAGNOSTICS, `${code}.md`)),
      false,
      `${code}: the plan carries no page for a provisional code`,
    );
  }
});

/** True when the plan has a page at `path`. */
function recordExists(path: string): boolean {
  try {
    readFileSync(path, "utf8");
    return true;
  } catch {
    return false;
  }
}

// ---- 4. the template text ----------------------------------------------------------------------

test("agents: parseTemplate splits a text into text and placeholders", () => {
  const parsed = parseTemplate("Explain {{code}} in {{language}}.");
  assert.deepEqual(parsed.malformed, []);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.placeholders, ["code", "language"]);
  assert.deepEqual(parsed.segments, [
    { kind: "text", text: "Explain ", span: { start: 0, end: 8 } },
    { kind: "placeholder", name: "code", span: { start: 8, end: 16 } },
    { kind: "text", text: " in ", span: { start: 16, end: 20 } },
    { kind: "placeholder", name: "language", span: { start: 20, end: 32 } },
    { kind: "text", text: ".", span: { start: 32, end: 33 } },
  ]);
  // A text with no placeholder is one text segment.
  assert.deepEqual(parseTemplate("You explain code.").segments, [
    { kind: "text", text: "You explain code.", span: { start: 0, end: 17 } },
  ]);
  // A repeated placeholder is kept twice in `placeholders`.
  assert.deepEqual(parseTemplate("{{a}} {{a}}").placeholders, ["a", "a"]);
  // An empty text is no segment at all.
  assert.deepEqual(parseTemplate("").segments, []);
  assert.deepEqual(parseTemplate("").placeholders, []);
});

test("agents: a single brace is text, and a doubled brace pair escapes", () => {
  // A JSON example inside a prompt needs no escaping: single braces are ordinary text.
  const json = parseTemplate('Return {"ok": true}.');
  assert.deepEqual(json.malformed, []);
  assert.deepEqual(json.placeholders, []);
  assert.deepEqual(json.segments, [
    { kind: "text", text: 'Return {"ok": true}.', span: { start: 0, end: 20 } },
  ]);
  // `{{{{` is a literal `{{` and `}}}}` is a literal `}}`.
  const escaped = parseTemplate("{{{{name}}}} is {{name}}");
  assert.deepEqual(escaped.malformed, []);
  assert.deepEqual(escaped.placeholders, ["name"]);
  assert.equal(renderTemplate("{{{{name}}}} is {{name}}", { name: "code" }), "{{name}} is code");
  assert.equal(renderTemplate("a }}}} b", {}), "a }} b");
});

test("agents: a malformed placeholder is reported with its reason and span", () => {
  // An empty name.
  const empty = parseTemplate("Hi {{}} there");
  assert.equal(empty.ok, false);
  assert.deepEqual(empty.malformed, [
    { text: "{{}}", span: { start: 3, end: 7 }, reason: "empty" },
  ]);
  // Whitespace or punctuation inside the braces is not an identifier.
  const spaced = parseTemplate("Hi {{ code }} there");
  assert.deepEqual(spaced.malformed, [
    { text: "{{ code }}", span: { start: 3, end: 13 }, reason: "invalid-name" },
  ]);
  assert.deepEqual(spaced.placeholders, []);
  // A `{{` with no `}}` after it runs to the end of the text and keeps nothing after it.
  const unclosed = parseTemplate("Hi {{code there");
  assert.deepEqual(unclosed.malformed, [
    { text: "{{code there", span: { start: 3, end: 15 }, reason: "unclosed" },
  ]);
  assert.deepEqual(unclosed.placeholders, []);
  assert.deepEqual(unclosed.segments, [{ kind: "text", text: "Hi ", span: { start: 0, end: 3 } }]);
  // The inside runs to the next `}}`, so a `{{` inside it is not a placeholder of its own.
  const nested = parseTemplate("Hi {{code there {{x}}");
  assert.deepEqual(nested.malformed, [
    { text: "{{code there {{x}}", span: { start: 3, end: 21 }, reason: "invalid-name" },
  ]);
  assert.deepEqual(nested.placeholders, []);
});

test("agents: spans are UTF-8 byte offsets, so non-ASCII text above a placeholder counts", () => {
  // `é` is two bytes and `→` is three: the placeholder starts at byte 6, not at index 4.
  assert.equal(partSpan("é → {{code}}"), "7..15");
  assert.equal(partSpan("{{code}} é"), "0..8");
});

test("agents: placeholderNames lists the distinct names in first-appearance order", () => {
  assert.deepEqual(placeholderNames("{{b}} {{a}} {{b}} {{c}}"), ["b", "a", "c"]);
  assert.deepEqual(placeholderNames("no placeholders"), []);
  // A malformed placeholder names nothing.
  assert.deepEqual(placeholderNames("{{ }} {{ok}} {{"), ["ok"]);
});

// ---- 5. the check ------------------------------------------------------------------------------

test("agents: checkTemplateText reports an undeclared placeholder once per name", () => {
  const report = checkTemplateText("{{snippet}} then {{snippet}} then {{language}}", ["code"]);
  assert.deepEqual(
    report.map((d) => d.code),
    ["E9032", "E9032"],
  );
  assert.deepEqual(
    report.map((d) => d.span.start),
    [0, 34],
    "each name is reported once, at its first occurrence",
  );
  assert.match(report[0]?.cause ?? "", /Found '\{\{snippet\}\}'\./);
  assert.match(report[1]?.cause ?? "", /Found '\{\{language\}\}'\./);
  // Every placeholder declared: clean.
  assert.deepEqual(checkTemplateText("{{code}}", ["code"]), []);
  // The part index is carried through.
  assert.equal(checkTemplateText("{{x}}", [], 3)[0]?.part, 3);
});

test("agents: checkTemplateText reports a malformed placeholder", () => {
  const report = checkTemplateText("Hi {{}} and {{ code }} and {{unclosed", ["code"]);
  assert.deepEqual(
    report.map((d) => d.code),
    ["E9033", "E9033", "E9033"],
  );
  assert.equal(report[0]?.title, "Prompt placeholder is malformed");
  assert.match(report[2]?.cause ?? "", /no closing '\}\}'/);
  // E9033 is about the text, so it is reported even when every declared input is used.
  assert.deepEqual(
    checkTemplateText("{{code}} {{bad", ["code"]).map((d) => d.code),
    ["E9033"],
  );
});

test("agents: an unused declared input is E9005, once per distinct name", () => {
  const report = checkPrompt(template("{{code}}", ["code", "language", "tone", "language"]));
  assert.deepEqual(codesOf(report), ["E9005", "E9005", "E9035"]);
  const causes = report.diagnostics.map((d) => d.cause);
  assert.deepEqual(causes, [
    "A prompt declares an input it never interpolates. Found 'language'.",
    "A prompt declares an input it never interpolates. Found 'tone'.",
    "The input list names the same input more than once. Found 'language'.",
  ]);
  // An input used by any part is used: the system part counts too.
  const twoParts: PromptTemplate = {
    name: "Explain",
    inputs: [
      { name: "language", type: "string" },
      { name: "code", type: "string" },
    ],
    parts: [
      { role: "system", text: "You explain code in {{language}}." },
      { role: "user", text: "Explain this code:\n{{code}}" },
    ],
  };
  assert.deepEqual(checkPrompt(twoParts).diagnostics, []);
  // A template with no parts uses no input, so every declared input is unused.
  assert.deepEqual(
    codesOf(checkPrompt({ name: "Explain", inputs: [{ name: "code", type: "string" }], parts: [] })),
    ["E9005"],
  );
});

test("agents: an input name that is not an identifier is E9036", () => {
  const report = checkPrompt(template("{{code}}", ["code block", "code"]));
  assert.deepEqual(codesOf(report), ["E9005", "E9036"]);
  const bad = report.diagnostics[1];
  assert.equal(bad?.title, "Prompt input name is not an identifier");
  assert.match(bad?.cause ?? "", /Found 'code block'\./);
  assert.equal(bad?.part, -1, "a template-level diagnostic points at no part");
  assert.deepEqual(bad?.span, { start: 0, end: 0 });
  // The bad name is still a declared input, so it is reported unused as well.
  assert.match(report.diagnostics[0]?.cause ?? "", /Found 'code block'\./);
  // A name that is an identifier passes: letters, digits and `_`, not starting with a digit.
  assert.deepEqual(checkPrompt(template("{{_c0}}", ["_c0"])).diagnostics, []);
});

test("agents: a part whose role is not system, user or assistant is E9034", () => {
  assert.deepEqual([...PROMPT_ROLES], ["system", "user", "assistant"]);
  assert.equal(isPromptRole("system"), true);
  assert.equal(isPromptRole("tool"), false);
  const report = checkPrompt({
    name: "Explain",
    inputs: [],
    parts: [
      { role: "system", text: "You explain code." },
      { role: "tool", text: "Run the checker." },
      { role: "user", text: "Explain this code." },
    ],
  });
  assert.deepEqual(codesOf(report), ["E9034"]);
  assert.equal(report.diagnostics[0]?.part, 1, "the diagnostic points at the offending part");
  assert.match(report.diagnostics[0]?.cause ?? "", /Found 'tool'\./);
});

test("agents: checkPrompt points every diagnostic at its part", () => {
  const report = checkPrompt({
    name: "Explain",
    inputs: [{ name: "code", type: "string" }],
    parts: [
      { role: "system", text: "You explain code." },
      { role: "user", text: "Explain {{code}} and {{snippet}}." },
      { role: "assistant", text: "Here is {{snippet}} again." },
    ],
  });
  assert.deepEqual(
    report.diagnostics.map((d) => [d.code, d.part]),
    [
      ["E9032", 1],
      ["E9032", 2],
    ],
  );
  // The same name twice in two parts is reported once per part.
  assert.equal(report.errors, 2);
});

test("agents: checkPromptText checks a template that is one user part", () => {
  const clean = checkPromptText("Explain this code:\n{{code}}", ["code"]);
  assert.deepEqual(clean.diagnostics, []);
  assert.equal(clean.text, "prompt: 1 part(s), 0 error(s), 0 warning(s)");
  const bad = checkPromptText("Explain {{snippet}}", ["code"]);
  assert.deepEqual(codesOf(bad), ["E9005", "E9032"]);
  assert.match(bad.text, /part 0 \(user\) line 1 {2}error {3}E9032 {2}Prompt placeholder is not a declared input/);
});

// ---- 6. rendering ------------------------------------------------------------------------------

test("agents: renderTemplate substitutes the variables", () => {
  assert.equal(renderTemplate("Explain {{code}} in {{language}}.", { code: "let x = 1", language: "Setu" }), "Explain let x = 1 in Setu.");
  // The same placeholder twice renders its value twice.
  assert.equal(renderTemplate("{{x}}-{{x}}", { x: "a" }), "a-a");
  // A text with no placeholder renders as itself, and extra variables are ignored.
  assert.equal(renderTemplate("You explain code.", { unused: "x" }), "You explain code.");
  // An empty value is a value.
  assert.equal(renderTemplate("[{{x}}]", { x: "" }), "[]");
  // The escaped brace pair renders as literal braces.
  assert.equal(renderTemplate("{{{{x}}}} = {{x}}", { x: "1" }), "{{x}} = 1");
});

test("agents: a substituted value is never rescanned for placeholders", () => {
  const out = renderTemplate("{{a}}", { a: "{{b}}", b: "leaked" });
  assert.equal(out, "{{b}}", "the value of a is text, not a placeholder");
  // And a value holding a malformed brace pair does not make the render fail.
  assert.equal(renderTemplate("{{a}}", { a: "{{" }), "{{");
});

test("agents: renderTemplate throws E9032 for a placeholder with no value", () => {
  assert.throws(
    () => renderTemplate("{{a}} {{b}} {{c}}", { b: "x" }),
    (error: unknown) => {
      assert.ok(error instanceof PromptRenderError);
      assert.equal(error.code, "E9032");
      assert.equal(error.name, "PromptRenderError");
      assert.deepEqual([...error.names], ["a", "c"], "every missing name, in template order");
      assert.match(error.message, /no value for 'a', 'c'/);
      return true;
    },
  );
  // A name declared but not supplied is missing all the same.
  assert.throws(() => renderPrompt(template("{{code}}", ["code"]), {}), PromptRenderError);
});

test("agents: renderTemplate throws E9033 for a malformed placeholder", () => {
  assert.throws(
    () => renderTemplate("Hi {{}} there", {}),
    (error: unknown) => {
      assert.ok(error instanceof PromptRenderError);
      assert.equal(error.code, "E9033");
      assert.deepEqual([...error.names], ["{{}}"]);
      return true;
    },
  );
  assert.throws(() => renderTemplate("Hi {{unclosed", {}), PromptRenderError);
});

// ---- 7. the typed prompt -----------------------------------------------------------------------

test("agents: renderPrompt joins the rendered parts with a blank line", () => {
  const prompt: PromptTemplate = {
    name: "Explain",
    inputs: [
      { name: "language", type: "string" },
      { name: "code", type: "string" },
    ],
    parts: [
      { role: "system", text: "You explain code in {{language}}." },
      { role: "user", text: "Explain this code:\n{{code}}" },
    ],
  };
  assert.equal(
    renderPrompt(prompt, { language: "Setu", code: "let x = 1" }),
    "You explain code in Setu.\n\nExplain this code:\nlet x = 1",
  );
});

test("agents: renderPromptMessages returns the role and content of every part", () => {
  const prompt: PromptTemplate = {
    name: "Explain",
    inputs: [{ name: "code", type: "string" }],
    parts: [
      { role: "system", text: "You explain code." },
      { role: "user", text: "Explain:\n{{code}}" },
      { role: "assistant", text: "Sure." },
    ],
  };
  assert.deepEqual(renderPromptMessages(prompt, { code: "let x = 1" }), [
    { role: "system", content: "You explain code." },
    { role: "user", content: "Explain:\nlet x = 1" },
    { role: "assistant", content: "Sure." },
  ]);
  // No parts: no messages and an empty prompt.
  const empty: PromptTemplate = { name: "Empty", inputs: [], parts: [] };
  assert.deepEqual(renderPromptMessages(empty, {}), []);
  assert.equal(renderPrompt(empty, {}), "");
});

test("agents: renderPromptJson is the JSON message list", () => {
  const prompt = template("Explain:\n{{code}}", ["code"]);
  const json = renderPromptJson(prompt, { code: 'let s = "hi"' });
  assert.equal(json, '[{"role":"user","content":"Explain:\\nlet s = \\"hi\\""}]');
  assert.deepEqual(JSON.parse(json), [{ role: "user", content: 'Explain:\nlet s = "hi"' }]);
  assert.equal(
    renderPromptJson({ name: "Two", inputs: [], parts: [{ role: "system", text: "a" }, { role: "user", text: "b" }] }, {}),
    '[{"role":"system","content":"a"},{"role":"user","content":"b"}]',
  );
});

test("agents: renderPromptMessages throws E9034 for a role the runtime does not know", () => {
  const prompt: PromptTemplate = {
    name: "Explain",
    inputs: [],
    parts: [{ role: "tool", text: "Run the checker." }],
  };
  assert.throws(
    () => renderPromptMessages(prompt, {}),
    (error: unknown) => {
      assert.ok(error instanceof PromptRenderError);
      assert.equal(error.code, "E9034");
      assert.deepEqual([...error.names], ["tool"]);
      return true;
    },
  );
  assert.throws(() => renderPrompt(prompt, {}), PromptRenderError);
  assert.throws(() => renderPromptJson(prompt, {}), PromptRenderError);
});

// ---- 8. determinism and purity -----------------------------------------------------------------

test("agents: the check and the render are deterministic and do not modify the template", () => {
  const prompt: PromptTemplate = {
    name: "Explain",
    inputs: [
      { name: "code", type: "string" },
      { name: "language", type: "string" },
    ],
    parts: [
      { role: "system", text: "You explain {{language}}." },
      { role: "user", text: "Explain {{code}} and {{snippet}}." },
    ],
  };
  const first = checkPrompt(prompt);
  const second = checkPrompt(prompt);
  assert.deepEqual(first, second);
  assert.equal(first.text, second.text);
  const vars = { code: "x", language: "Setu", snippet: "y" };
  assert.equal(renderPrompt(prompt, vars), renderPrompt(prompt, vars));
  assert.equal(renderPrompt(prompt, vars), "You explain Setu.\n\nExplain x and y.");
  assert.deepEqual(prompt.inputs.map((i) => i.name), ["code", "language"], "the template is unchanged");
});

test("agents: a deep-frozen template is checked and rendered without a throw", () => {
  const deepFreeze = <T>(value: T): T => {
    if (value !== null && typeof value === "object") {
      for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
      Object.freeze(value);
    }
    return value;
  };
  const prompt = deepFreeze<PromptTemplate>({
    name: "Explain",
    inputs: [
      { name: "code", type: "string" },
      { name: "language", type: "string" },
    ],
    parts: [
      { role: "system", text: "You explain {{language}}." },
      { role: "user", text: "Explain {{code}} and {{snippet}}." },
    ],
  });
  const report = checkPrompt(prompt);
  assert.deepEqual(codesOf(report), ["E9032"]);
  assert.equal(
    renderPrompt(prompt, { code: "x", language: "Setu", snippet: "y" }),
    "You explain Setu.\n\nExplain x and y.",
  );
  assert.deepEqual(Object.isFrozen(prompt), true);
});

test("agents: the diagnostic order is part, then span, then code", () => {
  const report = checkPrompt({
    name: "Explain",
    inputs: [
      { name: "code", type: "string" },
      { name: "code", type: "string" },
    ],
    parts: [
      { role: "user", text: "{{snippet}} and {{code}} and {{other}}" },
      { role: "user", text: "{{snippet}}" },
    ],
  });
  assert.deepEqual(
    report.diagnostics.map((d) => [d.part, d.code, d.span.start]),
    [
      [-1, "E9035", 0],
      [0, "E9032", 0],
      [0, "E9032", 29],
      [1, "E9032", 0],
    ],
  );
});

// ---- 9. the rendered report --------------------------------------------------------------------

test("agents: the report is one header line and one line per diagnostic", () => {
  const prompt: PromptTemplate = {
    name: "Explain",
    inputs: [{ name: "code", type: "string" }],
    parts: [
      { role: "system", text: "You explain code." },
      { role: "user", text: "Explain:\n{{snippet}} in {{language}}" },
    ],
  };
  const report = checkPrompt(prompt);
  const lines = report.text.split("\n");
  assert.equal(lines.length, report.diagnostics.length + 1);
  assert.equal(lines[0], "prompt: 2 part(s), 3 error(s), 0 warning(s)");
  assert.equal(
    lines[1],
    "  template  error   E9005  Prompt template has an unused input",
  );
  assert.equal(
    lines[2],
    "  part 1 (user) line 2  error   E9032  Prompt placeholder is not a declared input",
  );
  assert.equal(
    lines[3],
    "  part 1 (user) line 2  error   E9032  Prompt placeholder is not a declared input",
  );
  // A clean template is the header line alone.
  assert.equal(checkPrompt(template("{{code}}", ["code"])).text, "prompt: 1 part(s), 0 error(s), 0 warning(s)");
  // The renderer is exported and takes the diagnostics and the parts directly.
  assert.equal(renderPromptReport([], [] as readonly PromptPart[]), "prompt: 0 part(s), 0 error(s), 0 warning(s)");
});
