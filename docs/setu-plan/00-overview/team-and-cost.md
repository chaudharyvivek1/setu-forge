# Team and cost estimate

**Doc ID:** OVR-013 | **Type:** overview | **Owner:** spec-writer-agent

> Team and cost estimate.

Sized for a team in India, in rupees, with a 18-month horizon.

| Role | Count | Cost per year (Rs) | Notes |
|---|---|---|---|
| Compiler engineer | 4 | 18-30 lakh | Type checker, IR, backends |
| Backend engineer | 3 | 15-25 lakh | One per target group |
| Runtime and agent engineer | 2 | 18-28 lakh | Agent runtime, traces, budget |
| Verification engineer | 1 | 15-25 lakh | Conformance corpus, fuzzing |
| Technical writer | 1 | 8-14 lakh | Spec, reference, diagnostics |
| Product and community | 1 | 12-20 lakh | Roadmap, users, releases |

**Annual run cost** is about Rs 1.6 to 2.6 crore for the team, plus about Rs 25 lakh a
year for model API calls used by the evaluation harness, CI machines and a documentation
site. The first 12 months need about Rs 1.2 crore, because the team starts at 6 people.

**Cheapest first step.** Phase 0 and 1 need three engineers, one writer and no runtime
work: about Rs 45 lakh for five months. That buys a working compiler to JavaScript with a
typed core and 300 documented diagnostics, which is enough to run the token benchmark.

---

## Related

- [Folder index](INDEX.md)
