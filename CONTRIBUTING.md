# Contributing to Setu Forge

Thanks for your interest. This repository builds the Setu language and the `setuc` compiler
from the plan in `docs/setu-plan/`. The rules below are what keep 150 work packages moving
without breaking `main`.

## The four rules

1. **The plan is the spec.** `docs/setu-plan/**` is never edited to make a check pass. If the
   code and the plan disagree, the code is wrong; a real defect in the plan is recorded in
   `ops/runs/` and left for a human.
2. **One work package, one branch.** Branch from `main`; do one package per branch; the
   package page (`docs/setu-plan/07-engineering/workpackages/WP-NNN.md`) says what it is.
3. **`main` is always green.** Nothing merges unless `bash tools/verify.sh` exits 0 on the
   branch and again after the merge.
4. **A test fails before the change and passes after it.** A package without that evidence is
   not done.

## Set up

```bash
git clone https://github.com/chaudharyvivek1/setu-forge.git
cd setu-forge
npm install
bash tools/verify.sh          # typecheck, build, tests, docs, determinism
```

Node 20 and Python 3.12 are needed (the gate runs `tools/*.py`). No other dependency.

## Pick work

```bash
python3 tools/ledger.py status          # counts by phase and status
python3 tools/ledger.py next --limit 3  # the next pending packages
```

A package moves `pending → briefed → implemented → verified → reviewed → merged` (or
`needs-fix`, `blocked`). Record a status change:

```bash
python3 tools/ledger.py set WP-002 in-progress --branch <branch>
python3 tools/ledger.py set WP-002 merged --note "…"
```

## Code conventions

- TypeScript strict (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`);
  ESM imports end in `.js`.
- Tests use `node:test` + `node:assert/strict`; fixtures live under `tests/fixtures/<area>/`.
- One module per area under `src/<area>/`; a pass is a pure function of its input.
- A diagnostic has a code, a cause and a fix, and follows
  [`docs/diagnostics/style-guide.md`](docs/diagnostics/style-guide.md).
- Do not add a dependency without a reason in the pull request.

## Commits

Conventional commits, work package id in the footer:

```
feat(frontend): lexer — tokens, spans and E10xx diagnostics

WP: WP-002
```

Commits are authored as the owner in `ops/owner.json`; run `bash tools/git-identity.sh`
once per clone (it also installs the pre-commit guard).

## Pull request checklist

- [ ] One work package; the diff touches only the files its page names.
- [ ] `bash tools/verify.sh` exits 0.
- [ ] A test fails before the change and passes after it.
- [ ] New diagnostic text follows the style guide; a new code has its record.
- [ ] A line in `CHANGELOG.md` under `Unreleased`.
- [ ] The docs page for the changed behaviour is updated in the same pull request.
- [ ] `python3 tools/check_docs.py` still reports 0 broken links.

## Reporting

- Bug or feature request: open an issue (templates in `.github/ISSUE_TEMPLATE/`).
- Security issue: do **not** open an issue — see [`SECURITY.md`](SECURITY.md).
- Behaviour: see [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
