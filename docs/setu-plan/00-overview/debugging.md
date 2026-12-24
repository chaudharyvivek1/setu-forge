# Debugging: what the agent sees when something is wrong

**Doc ID:** OVR-011 | **Type:** overview | **Owner:** spec-writer-agent

> Debugging: what the agent sees when something is wrong.

A Setu diagnostic is a structured record. The same record renders as text for a person,
as JSON for a tool and as SARIF for CI.

```json
{
  "code": "E4102",
  "severity": "error",
  "title": "Type mismatch in let binding: string to int",
  "span": {"file": "src/billing/invoice.setu", "line": 14, "col": 5, "len": 22},
  "cause": "A value of type string is used where int is required (assignment).",
  "fix": "Convert it: int.parse(s) or change the annotation to string.",
  "example": "let x: int = int.parse(s)",
  "related": ["E4001", "E4029"]
}
```

**Source maps across targets.** Every backend writes a source map from the generated
position back to the Setu position. A runtime stack trace in JavaScript, Python or Java
is rewritten to the Setu frame by `setu trace`. The agent reads one frame list in one
format regardless of target.

**Replay.** Because time, randomness and network are effects, a test run can record the
handlers it used and replay them exactly. A failing run can be re-run without a model
call. This is the main tool for debugging an agent task.

---

## Related

- [Folder index](INDEX.md)
