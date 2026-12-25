# Migrating between Setu language versions

**Doc ID:** GUIDE-003 | **Type:** guide | **Owner:** [WP-108](../setu-plan/07-engineering/workpackages/WP-108.md)

> How a program moves from one language version to the next: the plan's versioning and deprecation
> rules, the register of deprecated forms this repository keeps, and the rewrites the deprecation
> tool performs.

This is the guide the migration agent's note is written from (the plan's
[migration guide agent](../setu-plan/05-agents/migration-agent.md): "a migration note for every
breaking change, with a before and after example"). It has three parts: the rules a migration
follows, the register of deprecated forms, and the tool in `src/migrate/deprecation.ts` that
reports and rewrites them.

The plan is the specification. Where this guide and the plan disagree, the plan wins and the guide
says so — the section [What the tool does not do yet](#what-the-tool-does-not-do-yet) is the list
of places where the tooling is behind the rules.

## The rules a migration follows

Three plan pages set them, and none of the three is this repository's invention:

| Rule | Page | What it says |
|---|---|---|
| Versioning | [Versioning and compatibility](../setu-plan/09-process/versioning.md) (PROC-009) | Semver for the language, the compiler and the standard library **separately**. |
| Deprecation | [Deprecation policy](../setu-plan/09-process/deprecation.md) (PROC-010) | Two minor releases of warning, a migration note, then removal. |
| Breaking changes | [ADR-065](../setu-plan/07-engineering/adr/adr-065.md), [ADR-066](../setu-plan/07-engineering/adr/adr-066.md) | A breaking change needs an ADR, a migration note and a deprecation cycle; a deprecated item warns for two minor releases, then is removed. |

Read together, they give the calendar a migration runs on. A form is deprecated in language version
`X.Y`, warns in `X.Y` and `X.(Y+1)` — two minor releases — and is due for removal in `X.(Y+2)`.
`removedIn` in the register below is that version, and the test
`tests/migrate/deprecation.test.ts` holds every entry to it: a removal version is always two minor
releases after the deprecation version.

The three versions move independently. A compiler release that bumps only its own minor version
changes nothing about the language; a language minor version that deprecates a form does not by
itself change the standard library's version. A migration note therefore names the language
version it is for, and the compiler version that first warns about it.

## The register of deprecated forms

The register is `DEPRECATION_TABLE` in `src/migrate/deprecation.ts`. One `DeprecationEntry` is one
row: the form, the version it is deprecated in, the version it is due for removal, the replacement,
the diagnostic code, and whether the replacement is mechanical or a person's call.

**The register is provisional.** This compiler (0.0.1) deprecates nothing yet: no Setu release has
retired a form, and the plan names no deprecated construct. Every entry below therefore carries
`status: "provisional"` — WP-108 recorded it so the check and the rewrite have real forms to work
on — and every one of them is a form the compiler in this repository accepts **today**, beside its
replacement. That is what makes the rewrite checkable: `tests/fixtures/migrate/03-migrated.setu`,
the rewritten output, is a program `setuc check` accepts with no diagnostic. An entry becomes
`status: "announced"` when it has been through PROC-010 and a migration note is in the release
notes.

| Id | Deprecated form | Deprecated in | Removed in | Replacement | Code | Rewrite |
|---|---|---|---|---|---|---|
| `semicolon-terminator` | a `;` between two statements: `let x = 1; return x` | 0.1 | 0.3 | a newline between the two statements | W1034 | mechanical |
| `option-type-written-out` | the type `Option[T]` written out | 0.1 | 0.3 | the optional type `T?` | W1034 | mechanical |
| `try-catch-rethrow` | a `try` whose `catch` clause only rethrows: `try { read(p) } catch e { throw e }` | 0.1 | 0.3 | the `?` operator on the call | W1034 | manual |

Why each one:

- **`semicolon-terminator`.** The statement grammar separates statements by a newline — `block =
  '{' { stmt } [expr] '}'` in [the statement grammar](../setu-plan/01-language/grammar/statements.md)
  (GRAM-004) has no `;` in it — and the parser of this build still accepts a `;` after a statement.
  A `;` that **discards a block's last value** is not this form: GRAM-004 says a trailing `;`
  discards the value, and that `;` is the language. The check leaves it alone, and leaves alone a
  `;` that is the last token before a `}`.
- **`option-type-written-out`.** [Optional types](../setu-plan/01-language/reference/optional-type.md)
  makes `T?` the shorthand for `Option[T]`. Both spellings typecheck today: `let maybe: int? = none`
  and `fn f(x: Option[int]) -> int` are both accepted.
- **`try-catch-rethrow`.** [Error propagation with ?](../setu-plan/01-language/reference/propagation.md)
  (LANG-068) is the propagation form: `read(p)?` returns early with the error. A `catch` that only
  rethrows is that, written out. The replacement is **manual** because it needs a `From` impl to
  convert the error into the caller's error type (E4023), and the tool cannot check that.

## Moving a program to the next language version

1. **Read the migration note for the release.** It names the language version, the forms it
   deprecates and the before/after example. A release with no note deprecates nothing.
2. **Run the check.** `checkDeprecations(source)` reports every use of a form in the register, in
   source order, with the replacement it names:

   ```js
   import { checkDeprecations } from "./dist/src/migrate/deprecation.js";

   for (const d of checkDeprecations(source)) {
     console.log(`${d.code} ${d.entry}: ${d.fix}`);
     // W1034 option-type-written-out: Switch to the optional type T?.
   }
   ```

   Each diagnostic is the shared record shape (`src/diagnostics/record.ts`): `code`, `severity`,
   `title`, `cause`, `fix` and a `span` of UTF-8 byte offsets, which `positionAt` turns into a line
   and a column. The codes are the plan's own:
   [W1034](../setu-plan/02-compiler/diagnostics/W1034.md) "Deprecated item used" for a form whose
   entry names a replacement, and [W1035](../setu-plan/02-compiler/diagnostics/W1035.md) "Deprecated
   item without a replacement" for an entry that names none. Both are warnings: the compiler still
   accepts every deprecated form, so neither stops a build.
3. **Rewrite what is mechanical.** `migrate(source)` returns the rewritten text, the rewrites it
   made and the diagnostics that are left:

   ```js
   import { migrate } from "./dist/src/migrate/deprecation.js";

   const result = migrate(source);
   result.changed;      // true when something was rewritten
   result.source;       // the new text; the input itself when nothing was
   result.rewrites;     // [{ entry, span, before, after }, ...]
   result.remaining;    // what the rewritten text still reports: the manual replacements
   ```

   A clean source comes back byte for byte: `changed` is `false`, `rewrites` and `diagnostics` are
   empty, and the source is the string you passed in.
4. **Do the manual replacements by hand.** `result.remaining` lists them: the entry's `rewrite` is
   `"manual"`, and the fix names what to write instead. `try-catch-rethrow` is the one in the
   register today.
5. **Re-run the check until it is empty**, then `setuc check` the program. A rewrite never changes
   anything but the spans it names, so a program that compiled before compiles after.

## The mechanical rewrites

`semicolon-terminator` turns a `;` between two statements into a line break. When a line break
already follows the `;` the `;` is deleted; when the next statement is on the same line, the `;` and
the spaces after it become a line break and the indentation of the line the `;` sat on.

```setu
// before
fn first(xs: list[Option[int]]) -> int {
  let x: int = 1; return x
}

// after
fn first(xs: list[int?]) -> int {
  let x: int = 1
  return x
}
```

`option-type-written-out` turns `Option[T]` into `T?`, in a type annotation, a parameter or a
return type — wherever the tokens appear. Two shapes are **reported and left for a person**: a
nested `Option[Option[int]]`, because `T?` cannot nest, and an argument that already ends in `?`.

```setu
// before
fn first(xs: list[Option[int]]) -> int? { none }

// after
fn first(xs: list[int?]) -> int? { none }
```

The rewrite is token-based, not text-based. The check lexes the source with the compiler's own
lexer and matches tokens, so a spelling that appears in a comment, a doc comment or a string
literal is not a use and is not touched:

```setu
// Option[int] and a ; in this comment are not a use.
fn add(a: int, b: int) -> int {
  let note = "Option[int]; try { 1 } catch e { throw e }"
  return a + b
}
```

That source has no diagnostic and `migrate` returns it unchanged.

## What the tool does not do yet

- **It is not wired into `setuc check`.** `src/cli.ts` does not import the module, so the compiler
  reports no deprecation warning on its own today; W1034 and W1035 are reported only by
  `checkDeprecations`. Adding the pass to the CLI is the CLI's work package, not WP-108's.
- **The two codes are not in the message catalogue.** The deprecation table is not in
  `TABLE_SOURCES` in `tools/check-diagnostic-style.mjs` (not WP-108's file), so W1034 and W1035 are
  not in [the message catalogue](../diagnostics/messages.md) yet. Their records follow the
  [diagnostic message style guide](../diagnostics/style-guide.md) and the plan's `Compiler record`
  verbatim.
- **Every entry is provisional.** See the note above the table: no Setu release has deprecated a
  form, and the register is the seed the tool reads.
- **A form whose id has no detector is skipped.** The detectors are keyed by the entry's `id`; a
  table may carry an entry this module does not match yet, and it is reported by nothing.
- **A catch clause is matched as the compiler parses it.** The parser of this build accepts
  `catch e { ... }` and rejects the typed `catch e: IoError { ... }` the
  [try and catch](../setu-plan/01-language/reference/try-catch.md) page shows (E2012); the detector
  accepts a type annotation when one is present, so it works either way.
- **A lint directive is not read.** `@warn(deprecated: "...")`
  ([lint directives](../setu-plan/01-language/reference/lint-directives.md)) marks an item
  deprecated in source, with its replacement in the directive. The check reads the register, not
  the directives; a directive-declared deprecation is not reported by it.

## Related

- [Guides index](README.md)
- [Pitfalls by construct](pitfalls.md)
- [WP-108: Migration guide and deprecation tooling](../setu-plan/07-engineering/workpackages/WP-108.md)
- [Deprecation policy](../setu-plan/09-process/deprecation.md)
- [Versioning and compatibility](../setu-plan/09-process/versioning.md)
- [W1034: Deprecated item used](../setu-plan/02-compiler/diagnostics/W1034.md)
- [W1035: Deprecated item without a replacement](../setu-plan/02-compiler/diagnostics/W1035.md)
