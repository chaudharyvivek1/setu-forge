# Diagnostics documentation

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

The documentation for the Setu compiler's diagnostics: the wording rules, the catalogue of
messages, and the per-family guide.

| Document | What it is |
|---|---|
| [families.md](families.md) | The per-family guide: what each family means, the codes you meet in it, how to read the message, how to fix the typical case. Start here. |
| [style-guide.md](style-guide.md) | The wording rules every diagnostic message follows (title, cause, fix, example). |
| [messages.md](messages.md) | Every record the compiler's diagnostic tables define today, one row per code. Generated. |
| `E*.md` | The generated catalogue: one page per code, 495 pages today (E10xx 30, E20xx 40, E29xx 3, E30xx 26, E40xx 35, E41xx 30, E50xx 24, E60xx 25, E70xx 20, E80xx 30, E88xx 9, E89xx 60, E90xx 36, E91xx 7, E92xx 7, E93xx 13, E94xx 8, E95xx 9, E96xx 10, E97xx 8, E98xx 8, E99xx 8, W10xx 49). Generated. |

Of those 495 pages, 310 are the codes the compiler's record tables define and 185 are plan codes
the compiler does not define yet: the whole E41xx range, the E70xx and E80xx families, and the
parts of E30xx, E40xx, E50xx, E60xx, E90xx and W10xx it has no record for. A page of that second
kind says **Not implemented in this compiler.** at the top and `Implemented | no` in its
at-a-glance table: the cause and the fix on it are the plan's wording, and `setuc check` cannot
print the code. Every code the plan defines has a page here.

## Regenerating

The catalogue pages and the messages catalogue are generated from the compiler's own record
tables. Run the build first; the tools read `dist/`.

```
npm run build
node tools/check-diagnostic-style.mjs --write        # writes messages.md
node tools/gen-diagnostic-catalogue.mjs              # writes the E10xx and E20xx pages
node tools/gen-diagnostic-catalogue-e3-e4.mjs        # writes the E30xx and E40xx pages
node tools/gen-diagnostic-catalogue-new.mjs          # writes the E29xx, E40xx (E4027, E4032), E50xx, E60xx, E88xx, E89xx, E9xxx and W10xx pages, and the plan-only pages
```

The last of the three also writes the 185 plan-only pages — one for every code the plan defines
and no record table does — from the plan pages, marked not implemented. Its `--out <dir>` form
writes the record pages only.

Each generator also takes `--check`, which exits non-zero when the pages on disk are out of date;
`tools/verify.sh` runs all three checks, and the plan-only pages are inside the scope of the third
one. Do not edit a generated page by hand.

The plan's 320 diagnostic pages live under `docs/setu-plan/02-compiler/diagnostics/`. They are the
specification: read them, never edit them from here. Every one of them now has a page in this
folder; `tests/docs/catalogue-plan-codes.test.ts` pins that.
