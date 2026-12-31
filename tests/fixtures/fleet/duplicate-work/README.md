# fleet duplicate work fixture

`agents/registry.json` is a 4-agent registry written for WP-138 (`process/fleet/duplicate-work.ts`).
It carries the one case the shipped `agents/registry.json` cannot: two agents that name one
document as their `doc`, which the plan calls a registry error ("an agent that owns two
documents is a registry error") and which `parseRegistry` accepts, because the shape of the file
alone allows it.

| Agent | Group | `doc` |
|---|---|---|
| `AGT-2001` | `platform` | `docs/setu-plan/05-agents/alpha.md` |
| `AGT-2002` | `platform` | `docs/setu-plan/05-agents/beta.md` |
| `AGT-2003` | `docs` | `docs/setu-plan/05-agents/gamma.md` |
| `AGT-2004` | `docs` | `docs/setu-plan/05-agents/alpha.md` |

`AGT-2001` and `AGT-2004` share `alpha.md`: the detector reports it as a duplicate doc of size 2.

The fixture is a registry only: it has no `docs/setu-plan/05-agents/` pages, so the test reads it
with `parseRegistry`, not `loadRegistry` (which would check the registry against the documents).
Every agent's `doc` names a page that is not in the fixture. The claims the tests check are
written in `tests/fleet/duplicate-work.test.ts`, not here: a claim is what the fleet is doing at
a moment, and the moment is the test's.
