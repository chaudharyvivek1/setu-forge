# Crypto constant folding agent

**Doc ID:** AGT-0389 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the crypto constant folding optimisation and its guard rail.

| At a glance | |
|---|---|
| Group | unit-opt |
| Level | unit owner |
| Tools | read_ir, run_pass, diff_ir |
| Budget | 20k tokens, 10 min |
| Inputs | the optimisation spec and its guard rail |
| Outputs | the optimisation page and a property test |
| Owns document | [02-compiler/optimizations/crypto-constant-fold.md](../02-compiler/optimizations/crypto-constant-fold.md) |

## Mission

Owns the crypto constant folding optimisation and its guard rail.

## Definition of done

- The output exists and its own tests pass.
- The change is one work package; scope growth is handed to the orchestrator, not done silently.
- The document or pass it owns is linked from its folder index.

## Handoff

A handoff payload names the files changed, the test evidence and any open question. The next agent reads the payload, not the chat.

## Escalation

- Two failed attempts on the same cause: hand off to the group lead with the trace.
- A scope change, a blocked gate or a budget overrun: hand off to the orchestrator.

---

## Related

- [Folder index](INDEX.md)
- Previous: [JSON shape specialisation agent](opt-json-shape-specialise-agent.md)
- Next: [Prompt deduplication agent](opt-agent-prompt-dedup-agent.md)
