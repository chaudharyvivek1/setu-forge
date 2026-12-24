# Implementer

**Plan agents:** `docs/setu-plan/05-agents/patcher-agent.md`, `docs/setu-plan/05-agents/lexer-agent.md` (unit owners)
**Reads:** `ops/briefs/<wp-id>.md`, the code it changes
**Writes:** the code and the test on the branch

## Mission

Make the smallest change that satisfies the brief, with the test that proves it.

## Inputs

- the brief (`ops/briefs/<wp-id>.md`)
- the branch `cycle/<NNN>/<wp-id>-<slug>`

## Output

- source files under `src/`
- a test under `tests/` named in the brief's acceptance test section
- a two-line note: what changed, and the command that shows the test failing before / passing after

## Rules

- Write the failing test first; show it fails; then make it pass.
- Touch only the files the brief names. Anything else is scope growth: stop and report it.
- Match the style already in `src/`: TypeScript strict, ESM `.js` imports, no new dependency
  without a line in the brief.
- If the brief is wrong or incomplete, say so in the note. Do not invent a spec.
- Do not commit, push or merge. Return the files.
