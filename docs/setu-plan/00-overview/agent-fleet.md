# The agent fleet: about a thousand sub-agents

**Doc ID:** OVR-016 | **Type:** overview | **Owner:** spec-writer-agent

> The agent fleet: about a thousand sub-agents.

The fleet has three levels. One orchestrator plans and assigns. Group leads own a folder of
the documentation set or a stage of the compiler. Unit owners own exactly one document, one
pass, one diagnostic code or one backend: about 860 of them.

The rule that keeps it manageable: a unit owner has one job, one input and one typed output.
It does not plan and it does not change scope; a scope change is a handoff to the
orchestrator. Every handoff names the target agent and the payload type, so a misdirected
handoff is a compile error rather than a wasted step.

The fleet is generated from the same data as the documents: a document without an owner is
a build failure, and an agent that owns two documents is a registry error. That is what
keeps a fleet of a thousand from becoming a list nobody maintains.

---

## Related

- [Folder index](INDEX.md)
