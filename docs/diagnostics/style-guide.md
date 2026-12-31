# Diagnostic message style guide

**Doc ID:** DIAG-STYLE | **Owner:** docs owner | **Work package:** WP-019

> The wording rules for every diagnostic message the Setu compiler prints: the title, the cause,
> the fix and the example.

The plan states the rule in one line: *"Title, cause, fix, example; the wording rules for each
field."* (`docs/setu-plan/09-process/diagnostic-style.md`, PROC-017). This page is the wording
rule itself: what each field says, what it may not say, and how a machine checks it.

Everything here is checked against the compiler's own tables, not against a copy. The rules are
enforced by `tools/check-diagnostic-style.mjs` and by the acceptance test
`tests/diagnostics/style.test.ts` (`diagnostics: message style guide`).

## What a message is

One record per diagnostic code, the shape `DiagnosticSpec` in `src/diagnostics/record.ts`:

| Field | Type | What it is |
|---|---|---|
| `code` | string | The stable code, `E` or `W` and four digits (`E1001`, `W1006`). |
| `severity` | `error` \| `warning` | Must match the code prefix: `E` is an error, `W` is a warning. |
| `title` | string | The name of the failure, on its own, in the index and in the rendered line. |
| `cause` | string | What the compiler saw that makes this the right code. |
| `fix` | string | The one thing the programmer does to make it go away, as an instruction. |

The records live in the per-pass tables: `src/frontend/lexer.ts` (E10xx), `parser.ts` (E20xx),
`cst-to-ast.ts` (E29xx), `name-resolution.ts` and `import-resolver.ts` (E30xx),
`src/typecheck/diagnostics.ts` (E40xx), `src/exhaustiveness/diagnostics.ts` (E4031, W1006),
`src/traits/resolve.ts` (E30xx), `src/option-result/ergonomics.ts` (E40xx),
`src/backend/js/emit.ts` (E89xx) and `src/hir/lower.ts` (E2903). The list of tables the checker
walks is `TABLE_SOURCES` in the tool; a table added to the compiler is added there, and its
records join the catalogue the same day.

The generated catalogue of every message the compiler has today is
[messages.md](messages.md). The plan's per-code pages (320 of them, with the authoritative
`Compiler record` JSON block) are in `docs/setu-plan/02-compiler/diagnostics/`.

## The rules

`DS-01` … `DS-10` are machine-checked: the checker reports a violation and the test fails.
`DS-11` and `DS-12` are reviewed rules — no program can decide them, so the reviewer of the pull
request does.

| Rule | Field | Rule |
|---|---|---|
| DS-01 | record | Every record has `code`, `severity`, `title`, `cause` and `fix`, each a non-empty string. |
| DS-02 | code | The code is `E` or `W` followed by four digits, and the table key is the code. |
| DS-03 | severity | The severity is `error` or `warning` and matches the code prefix: `E` is error, `W` is warning. |
| DS-04 | title | One line, no trailing period, no double or trailing space, at most 60 characters. |
| DS-05 | title | Sentence case: a capital first letter, a digit, or a language token or keyword when that token is the subject; no capital inside a word unless it is a proper noun, a type name, an acronym or a code token. |
| DS-06 | cause | One line, starts with a capital letter, ends with a period, at most 160 characters. |
| DS-07 | cause | Names what the compiler saw: no vague demonstrative opener (This, That, It, These, Those) and no `should`, `will` or `must`. |
| DS-08 | fix | One line, starts with a capital letter, ends with a period, at most 160 characters, no `should`, `will` or `must`. |
| DS-09 | fix | An imperative sentence: the first word is a verb, not a determiner or a pronoun. |
| DS-10 | all | Plain text: no markdown emphasis, no link, no HTML, no tab, no exclamation mark for emphasis. |
| DS-11 | record | The cause states the observation in the present tense and the fix does not restate the cause. |
| DS-12 | record | The wording matches the plan's `Compiler record` for the same code; a record the plan does not carry is reported as a gap. |

### The title

- **Name the failure, not the repair.** "Unterminated string literal", not "Close the quote".
  The title is what a reader sees in a list of diagnostics, with no fix beside it.
- **No trailing period, no second sentence.** The title is a noun phrase: a capital first letter,
  everything else lower case except proper nouns and the language's own names.
- **A token or a keyword may be the subject.** Three codes name the `?` operator and one names
  `if let`, so the title opens with that token in lower case: `? applied to a value that is not a
  Result or Option` (E4034), `if let on a value that is not an Option or Result` (E4036). The
  keywords a title may open with are listed in `TITLE_KEYWORDS` in the checker.
- **At most 60 characters.** The longest title today is 54.

### The cause

- **Say what the compiler saw**, in the present tense, about the source in front of it. "The
  lexer reached the end of the line before the closing quote." — not "This is invalid", not "The
  compiler cannot continue", not a statement about the work package.
- **No vague subject.** "This", "That", "It", "These" and "Those" as the opening word hide the
  observation; name the construct instead. (One record still breaks this: see Deviations.)
- **One sentence, ending with a period**, at most 160 characters. A second sentence belongs in
  the fix.
- **No `should`, `will` or `must`.** The cause reports; the fix instructs.
- **Name the concrete thing when the pass knows it.** The record is a template and the pass
  appends the concrete token, path or name at render time (`buildDiagnostic` in
  `src/diagnostics/record.ts` appends `detail` to the cause). The template says "the literal",
  the detail says which.

### The fix

- **An imperative sentence.** It opens with a verb and ends with a period: "Close the quote, or
  write a raw string r'...' when the text contains quotes." Never "The quote should be closed",
  never "You can close the quote".
- **One thing to do**, with the alternative in the same sentence when there is a real choice.
- **Do not restate the cause.** The reader has read the cause; the fix is the next action.
- **Point at the language, not at the compiler.** "Declare the effect, or fix the spelling." —
  not "Report this as a compiler defect" except for the one record that *is* a defect
  (`unknownDiagnosticRecord`).
- **At most 160 characters**, one line, plain text.

### The example

PROC-017 names four fields: title, cause, fix **and example**. The record shape has three text
fields. The example is not part of the record — it lives beside it, in the plan:

- the plan page for the code carries the worked case and the "How to see it" command
  (`docs/setu-plan/02-compiler/diagnostics/E1001.md`), and
- the golden test named on that page (`G-E1001`) pins the exact message the compiler prints.

So the rule for the example is a rule about the plan page, not about the table: a message may not
ship without the plan page that shows it (DS-12), and the example must show a source that
produces that code and that code only. **This is a conflict inside the plan itself** — PROC-017
asks for four fields, and the plan's own `Compiler record` JSON block on every diagnostic page
carries three (`title`, `cause`, `fix`). It is recorded in `summary.md` for WP-019; the plan
(`docs/setu-plan/**`) is the spec and is not edited.

### Words that may carry a capital

A capital letter inside a word is allowed only for a proper noun, the language's own names, an
acronym, or a code token. The checker accepts the words in `IDENTIFIER_WORDS`:

`API`, `AST`, `BOM`, `CR`, `CRLF`, `FFFF`, `HIR`, `JavaScript`, `LF`, `Option`, `PascalCase`,
`Result`, `Setu`, `SIR`, `UTF`, `xNN`

A token that contains a digit or a hyphen (`0-9a-fA-F`, `UTF-8`) is a code token and is skipped.
A new proper noun or a new type name is added to that list in the same pull request that needs
it — never by loosening the rule.

### Plain text

The record is rendered by the text renderer and serialised by the JSON and SARIF renderers, in a
terminal, in an editor and in CI. It carries no markdown: no `**emphasis**`, no
`[link](target)`, no HTML tag, no tab, and no exclamation mark for emphasis. A code token is
written in backticks (`` `pub` ``) or in plain ASCII quotes (`'...'`), both of which the existing
messages use.

## Deviations

A record that breaks a rule is a defect. It is fixed in the work package that owns the message,
not by weakening the rule. Where a record breaks a rule today and WP-019 does not own the file
(`src/**` and `docs/setu-plan/**` are outside it), the deviation is listed here and in
`DEVIATIONS` in the checker, so the test stays green and the defect stays visible.

| Code | Rule | Deviation | Where |
|---|---|---|---|
| E8901 | DS-07 | The cause opens with "This" and describes the work package, not the source: *"This work package emits functions, constants, structs, enums and type aliases only."* The cause should name the declaration the backend cannot emit. | `src/backend/js/emit.ts`; the plan has no E8901 page |
| SUM-W001 | DS-02 | The summary-format record is coded `SUM-W001`, its own namespace, not `E`/`W` + four digits. | `process/summary/format.ts`; internal code, no plan page |
| SUM-W002 | DS-02 | The summary-format record is coded `SUM-W002`, its own namespace, not `E`/`W` + four digits. | `process/summary/format.ts`; internal code, no plan page |
| SUM-W003 | DS-02 | The summary-format record is coded `SUM-W003`, its own namespace, not `E`/`W` + four digits. | `process/summary/format.ts`; internal code, no plan page |
| SUM-W004 | DS-02 | The summary-format record is coded `SUM-W004`, its own namespace, not `E`/`W` + four digits. | `process/summary/format.ts`; internal code, no plan page |

An entry is valid only while the record still breaks the rule: the test fails if a listed
deviation has been fixed and the entry left behind, and it fails if a record outside the list
breaks a rule. The list is five codes long today (E8901 and the four SUM-W records).

## Duplicate codes

Five codes are defined in two tables — `E4004`, `E4011`, `E4016`, `E4017` and `E4021` appear in
`src/typecheck/diagnostics.ts` and again in `src/option-result/ergonomics.ts` (or
`src/traits/resolve.ts`). The copies carry identical text, so the reader sees the same message
whichever table answers; the checker reports a duplicate whose copies differ. The tables are
owned by other work packages, so WP-019 records the overlap rather than merging it.

## Running the check

```bash
npm run build                                   # the checker reads dist/src
node tools/check-diagnostic-style.mjs           # check every record; exit 1 on a violation
node tools/check-diagnostic-style.mjs --write   # regenerate docs/diagnostics/messages.md, then check
node --test dist/tests/                         # the acceptance test, with the rest of the suite
```

The tool is plain Node 20 ESM with no dependency, so it runs in CI without a build step of its
own. It also fails when `docs/diagnostics/messages.md` is out of date: the catalogue is a
generated file, and a message that changes without the catalogue changing fails the check.

## Adding a message

1. Take the wording from the plan page for the code (the `Compiler record` JSON block). If the
   page does not exist, the code is a gap — record it, do not invent the page.
2. Put the record in the pass's table, in code order, with the code as the key.
3. Check the four fields against DS-01 … DS-10 by eye, then run the checker.
4. Run `node tools/check-diagnostic-style.mjs --write` and commit the regenerated
   `docs/diagnostics/messages.md` in the same change.
5. Add the golden test the plan page names, and the example that goes with it.
