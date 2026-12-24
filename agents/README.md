# The agent fleet

The plan gives every document an owner. `agents/registry.json` is that fleet, generated from
the plan documents by `tools/gen_registry.py` — a document without an owner is a build
failure and an agent that owns two documents is a registry error (plan:
`docs/setu-plan/00-overview/agent-fleet.md`).

| | Count |
|---|---:|
| Sub-agents in the registry | 1,017 |
| Unit owners (one document each) | 888 |
| Roles | 117 |
| Group leads | 12 |

Each entry in `agents/registry.json`:

```json
{
 "id": "AGT-0028",
 "name": "Reviewer agent",
 "doc": "docs/setu-plan/05-agents/reviewer-agent.md",
 "group": "platform",
 "level": "role",
 "tools": ["read_trace", "read_task", "call_agent", "write_report"],
 "budget": "30k tokens, 10 min",
 "inputs": "the task from the orchestrator",
 "outputs": "a decision or a handoff payload",
 "mission": "Reviews a patch against the spec, the lint set and the test evidence."
}
```

## Two layers

1. **The plan fleet** (1,017 agents) — who owns which document. It is the map of the project;
   the cycle reads it to find the owner of the thing it is about to change.
2. **The cycle roles** (`agents/roles/`, 7 files) — what a cycle actually spawns as
   sub-agents: researcher, implementer, verifier, reviewer, bug-fixer, documentarian,
   integrator. Each role names the plan agents it stands in for.

## Regenerate

```bash
python3 tools/gen_registry.py           # write agents/registry.json
python3 tools/gen_registry.py --check   # fail if it is out of date (run by tools/verify.sh)
```
