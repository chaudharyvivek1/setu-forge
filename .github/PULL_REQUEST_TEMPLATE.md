## What this changes

<!-- One or two lines. -->

**Work package:** WP-NNN

## Gate

- [ ] `bash tools/verify.sh` exits 0 (paste the last line: `VERIFY PASSED`)
- [ ] A test fails before this change and passes after it
- [ ] The diff touches only the files the work package page names

## Checklist

- [ ] Conventional commit, work package id in the footer (`WP: WP-NNN`)
- [ ] A `CHANGELOG.md` line under `Unreleased`
- [ ] New diagnostic text follows `docs/diagnostics/style-guide.md`; a new code has its record
- [ ] The docs page for the changed behaviour is updated in this pull request
- [ ] `python3 tools/check_docs.py` reports 0 broken links
- [ ] `docs/setu-plan/**` was not edited

## Notes for the reviewer

<!-- Anything the diff does not show: an open question, a gap, a judgement call. -->
