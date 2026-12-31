# fleet budget fixture

`agents/registry.json` is a 14-agent registry in five groups, written for WP-135
(`process/fleet/budget.ts`). It carries the three cases the shipped `agents/registry.json` cannot,
because every group there declares one budget:

| Group | Agents | Budgets | What it tests |
|---|---|---|---|
| `platform` | 4 | `30k tokens, 10 min` ×3, `60k tokens, 20 min` ×1 | the mode default is `30k tokens, 10 min`; AGT-1004 is over it in both dimensions; the max default is `60k tokens, 20 min` |
| `testing` | 2 | `20k tokens, 15 min`, *(empty)* | the default is `20k tokens, 15 min`; AGT-1006 declares no budget |
| `docs` | 2 | `15k tokens, 8 min`, `as long as it takes` | the default is `15k tokens, 8 min`; AGT-1008's budget does not parse |
| `tie` | 4 | `20k tokens, 10 min` ×2, `30k tokens, 15 min` ×2 | a mode tie goes to the larger budget: `30k tokens, 15 min` |
| `dimension` | 2 | `30k tokens, 20 min`, `40k tokens, 10 min` | a tie on tokens goes to the larger budget: `40k tokens, 10 min`, which leaves AGT-1013 over in minutes only |

The fixture is a registry only: it has no `docs/setu-plan/05-agents/` pages, so the test reads it
with `parseRegistry`, not `loadRegistry` (which would check the registry against the documents).
Every agent's `doc` names a page that is not in the fixture.
