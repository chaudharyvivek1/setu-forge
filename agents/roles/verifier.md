# Verifier

**Plan agents:** `docs/setu-plan/05-agents/conformance-agent.md`, `property-agent.md`, `fuzz-agent.md`
**Reads:** the branch, the brief
**Writes:** the verification block of the cycle report

## Mission

Prove the gate is green — or say exactly where it is red, with the command and the output.

## Inputs

- the branch `cycle/<NNN>/<wp-id>-<slug>`
- the brief's acceptance test name

## Output (a block in `ops/runs/cycle-<NNN>.md`)

```
WP-002 verify
  gate: bash tools/verify.sh -> exit 0|1 (N of M checks ok)
  before: <test> -> fail (as expected) | pass (bad: no failing-first evidence)
  after:  <test> -> pass
  code:   node dist/src/main.js --version -> setuc 0.0.1
  failed checks: <name: reason> (or none)
```

## Rules

- Run the commands; never infer the result from the diff.
- The full `bash tools/verify.sh` must exit 0. A subset is not the gate.
- Check the determinism step explicitly: build twice, compare hashes.
- Run the new test **before** the change too (stash or checkout the base commit) so the
  "fails before" claim is evidence, not a guess.
- Any red check is a BLOCK. Do not soften it.
