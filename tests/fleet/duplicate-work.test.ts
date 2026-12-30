/** WP-138 acceptance test — the fleet duplicate work detector: two agents, one file.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-138.md` — "Fleet: duplicate work detector
 * (two agents, one file)". `docs/setu-plan/00-overview/agent-fleet.md` — "The rule that keeps it
 * manageable: a unit owner has one job, one input and one typed output." and "The fleet is
 * generated from the same data as the documents: a document without an owner is a build failure,
 * and an agent that owns two documents is a registry error." `docs/setu-plan/05-agents/
 * fleet-registry-agent.md` (AGT-0103) — "Owns the agent registry generated from the document
 * data."
 *
 * Sections:
 *   1. "fleet: duplicate work detector" — the acceptance test on the shipped fleet and on the
 *      fixture: two agents claiming one file are reported with both agents, the file and the
 *      overlap size; disjoint claims pass; the report is deterministic (the same claims in any
 *      order give the same report, byte for byte); no registry agent of the shipped fleet names
 *      a document another agent names;
 *   2. the normalised path: `./src/a.ts`, `src//a.ts`, `src/./a.ts`, `src/b/../a.ts` and a
 *      backslash spelling are one file, and a path that names nothing is `""`;
 *   3. the overlap record: `agents`, `claimants` with `step` and `at`, the spellings `paths` and
 *      the `size` — two agents, one file; three agents, one file; two files shared by one pair;
 *   4. the agent pairs: the overlap from the agents' side, sorted;
 *   5. duplicate docs: the fixture's AGT-2001 and AGT-2004 both name `alpha.md`;
 *   6. unowned claims and unknown agents: a claim on a file no agent owns, the same file made
 *      owned by `ownedPaths`, and a claim by an id the registry does not have;
 *   7. the rendered report and the one-line summary, and what each says when the report is ok.
 *
 * The fixture lives in tests/fixtures/fleet/duplicate-work/: a 4-agent registry in which two
 * agents name one `doc` path — the case the shipped registry cannot carry.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  detectDuplicateWork,
  duplicateRegistryDocs,
  duplicateWorkSummary,
  normalizeWorkPath,
  renderDuplicateWorkReport,
  type DuplicateWorkReport,
  type WorkClaim,
} from "../../process/fleet/duplicate-work.js";
import { loadRegistry, parseRegistry, type FleetAgent, type FleetRegistry } from "../../process/fleet/registry.js";

/** The compiled test runs from dist/tests/fleet, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const WORK_FIXTURE = join(REPO_ROOT, "tests", "fixtures", "fleet", "duplicate-work");

/** The duplicate work fixture: a registry only, with no document pages beside it. */
function workFixture(): FleetRegistry {
  return parseRegistry(readFileSync(join(WORK_FIXTURE, "agents", "registry.json"), "utf8"));
}

/** The fixture registry without the duplicate doc (AGT-2004), so the claim tests do not repeat
 *  that finding in every expected report: three agents, one `doc` each. */
function cleanFixture(): FleetRegistry {
  const fixture = workFixture();
  const agents = fixture.agents.filter((agent) => agent.id !== "AGT-2004");
  return { ...fixture, count: agents.length, agents };
}

/** One agent of a registry, by id. */
function agentOf(registry: FleetRegistry, id: string): FleetAgent {
  const agent = registry.agents.find((candidate) => candidate.id === id);
  assert.ok(agent !== undefined, `no agent ${id}`);
  return agent;
}

/** A claim on one file: the shape every test below writes. */
function claim(agentId: string, ...files: string[]): WorkClaim {
  return { agentId, files };
}

test("fleet: duplicate work detector", () => {
  const registry = loadRegistry();
  assert.equal(registry.agents.length, 1017);

  // 1. No agent of the shipped fleet names a document that another agent names: the plan's
  //    "an agent that owns two documents is a registry error" does not happen in the fleet.
  assert.deepEqual(duplicateRegistryDocs(registry), []);
  const docs = new Set(registry.agents.map((agent) => normalizeWorkPath(agent.doc)));
  assert.equal(docs.size, 1017);

  // An empty claim set is not duplicate work: nothing overlaps, no doc is duplicated, nothing is
  // claimed that nobody owns, and no unknown agent claims anything.
  const quiet = detectDuplicateWork(registry, []);
  assert.equal(quiet.ok, true);
  assert.deepEqual(quiet.overlaps, []);
  assert.deepEqual(quiet.pairs, []);
  assert.deepEqual(quiet.duplicateDocs, []);
  assert.deepEqual(quiet.unownedClaims, []);
  assert.deepEqual(quiet.unknownAgents, []);
  assert.equal(quiet.claims, 0);
  assert.equal(quiet.files, 0);
  assert.equal(quiet.claimingAgents, 0);
  assert.equal(quiet.registryAgents, 1017);
  assert.equal(renderDuplicateWorkReport(quiet), "");

  // 2. Two real agents of the fleet, each on its own document: disjoint claims pass.
  const first = registry.agents[0];
  const second = registry.agents[1];
  assert.ok(first !== undefined && second !== undefined);
  const disjoint = detectDuplicateWork(registry, [claim(first.id, first.doc), claim(second.id, second.doc)]);
  assert.equal(disjoint.ok, true, renderDuplicateWorkReport(disjoint));
  assert.deepEqual(disjoint.overlaps, []);
  assert.deepEqual(disjoint.pairs, []);
  assert.deepEqual(disjoint.unownedClaims, []);
  assert.equal(disjoint.claims, 2);
  assert.equal(disjoint.claimingAgents, 2);
  assert.equal(disjoint.files, 2);
  assert.equal(renderDuplicateWorkReport(disjoint), "");

  // 3. Two agents on one file — the whole point of the package. Both agents, the file and the
  //    overlap size are in the report, and the second agent's own file is not an overlap.
  const shared = detectDuplicateWork(registry, [
    claim(first.id, first.doc, second.doc),
    claim(second.id, second.doc),
  ]);
  assert.equal(shared.ok, false);
  assert.equal(shared.overlaps.length, 1);
  const overlap = shared.overlaps[0];
  assert.ok(overlap !== undefined);
  assert.equal(overlap.file, second.doc);
  assert.deepEqual(overlap.agents, [first.id, second.id].sort());
  assert.equal(overlap.size, 2);
  assert.deepEqual(overlap.paths, [second.doc]);
  assert.equal(shared.pairs.length, 1);
  assert.deepEqual(shared.pairs[0]?.agents, [first.id, second.id].sort());
  assert.deepEqual(shared.pairs[0]?.files, [second.doc]);
  assert.equal(shared.pairs[0]?.size, 1);
  // The file is the second agent's own `doc`, so somebody owns it: no unowned claim.
  assert.deepEqual(shared.unownedClaims, []);
  assert.deepEqual(shared.duplicateDocs, []);
  assert.deepEqual(shared.unknownAgents, []);

  // 4. The same file claimed under two spellings is one file: the overlap is still reported.
  const respelled = detectDuplicateWork(registry, [
    claim(first.id, `./${second.doc}`),
    claim(second.id, `docs/setu-plan/05-agents/../05-agents/${second.doc.slice(second.doc.lastIndexOf("/") + 1)}`),
  ]);
  assert.equal(respelled.ok, false);
  assert.equal(respelled.overlaps.length, 1);
  assert.equal(respelled.overlaps[0]?.file, second.doc);
  assert.equal(respelled.overlaps[0]?.size, 2);
  assert.equal(respelled.overlaps[0]?.paths.length, 2);
  assert.equal(respelled.unownedClaims.length, 0);

  // 5. Determinism: the report is a function of the set of claims, not of the order they arrive
  //    in. Every list is sorted, and the report of a shuffled claim list is the same report.
  const claims: WorkClaim[] = [
    { agentId: first.id, files: [first.doc, second.doc, "./process/fleet/registry.ts"], step: "the first step", at: "2026-01-01T00:00:00Z" },
    { agentId: second.id, files: [second.doc, "process/fleet/registry.ts"], step: "the second step", at: "2026-01-01T00:05:00Z" },
    { agentId: registry.agents[2]?.id ?? "", files: ["process/fleet/duplicate-work.ts"], step: "a third step" },
  ];
  const report = detectDuplicateWork(registry, claims);
  assert.deepEqual(detectDuplicateWork(registry, [...claims].reverse()), report);
  assert.deepEqual(detectDuplicateWork(registry, [claims[2], claims[0], claims[1]] as WorkClaim[]), report);
  assert.equal(JSON.stringify(detectDuplicateWork(registry, [...claims].reverse())), JSON.stringify(report));
  // The same call twice is the same report.
  assert.equal(JSON.stringify(detectDuplicateWork(registry, claims)), JSON.stringify(report));
  // It is not vacuous: this claim set does have an overlap and two unowned claims.
  assert.equal(report.ok, false);
  assert.deepEqual(
    report.overlaps.map((entry) => entry.file),
    ["process/fleet/registry.ts", second.doc].sort(),
  );
  assert.deepEqual(
    report.unownedClaims.map((entry) => entry.file),
    ["process/fleet/duplicate-work.ts", "process/fleet/registry.ts"],
  );

  // 6. The fixture: two agents that name one document as their `doc` — the plan's registry
  //    error, reported from the document's side, and no claim needed to see it.
  const fixture = workFixture();
  assert.equal(fixture.agents.length, 4);
  const fixtureDocs = duplicateRegistryDocs(fixture);
  assert.equal(fixtureDocs.length, 1);
  assert.deepEqual(fixtureDocs[0], {
    doc: "docs/setu-plan/05-agents/alpha.md",
    agents: ["AGT-2001", "AGT-2004"],
    size: 2,
  });
  const docReport = detectDuplicateWork(fixture, []);
  assert.equal(docReport.ok, false);
  assert.deepEqual(docReport.duplicateDocs, fixtureDocs);
  assert.equal(
    renderDuplicateWorkReport(docReport),
    "docs/setu-plan/05-agents/alpha.md: named as doc by 2 registry agents — AGT-2001, AGT-2004",
  );

  // 7. On the fixture, two agents on one file are reported with both agents, the file and the
  //    overlap size; the claim on AGT-2002's own page is owned and passes.
  const fixtureReport = detectDuplicateWork(fixture, [
    claim("AGT-2001", "docs/setu-plan/05-agents/beta.md", "process/fleet/registry.ts"),
    claim("AGT-2002", "docs/setu-plan/05-agents/beta.md"),
    claim("AGT-2003", "docs/setu-plan/05-agents/gamma.md"),
  ]);
  assert.equal(fixtureReport.ok, false);
  assert.equal(fixtureReport.overlaps.length, 1);
  const fixtureOverlap = fixtureReport.overlaps[0];
  assert.ok(fixtureOverlap !== undefined);
  assert.equal(fixtureOverlap.file, "docs/setu-plan/05-agents/beta.md");
  assert.deepEqual(fixtureOverlap.agents, ["AGT-2001", "AGT-2002"]);
  assert.equal(fixtureOverlap.size, 2);
  assert.deepEqual(fixtureReport.pairs, [
    { agents: ["AGT-2001", "AGT-2002"], files: ["docs/setu-plan/05-agents/beta.md"], size: 1 },
  ]);
  // `process/fleet/registry.ts` is claimed by one agent only, so it is not an overlap — but no agent
  // of the fixture owns it, so it is reported as an unowned claim.
  assert.deepEqual(fixtureReport.unownedClaims, [{ file: "process/fleet/registry.ts", agents: ["AGT-2001"] }]);
  assert.deepEqual(fixtureReport.unknownAgents, []);
  assert.equal(fixtureReport.claims, 3);
  assert.equal(fixtureReport.files, 3);
  assert.equal(fixtureReport.claimingAgents, 3);
  assert.equal(fixtureReport.registryAgents, 4);
});

test("duplicate work: the normalised path", () => {
  // One file, many spellings.
  assert.equal(normalizeWorkPath("src/a.ts"), "src/a.ts");
  assert.equal(normalizeWorkPath("./src/a.ts"), "src/a.ts");
  assert.equal(normalizeWorkPath("src//a.ts"), "src/a.ts");
  assert.equal(normalizeWorkPath("src/./a.ts"), "src/a.ts");
  assert.equal(normalizeWorkPath("src/b/../a.ts"), "src/a.ts");
  assert.equal(normalizeWorkPath("src\\a.ts"), "src/a.ts");
  assert.equal(normalizeWorkPath("  src/a.ts  "), "src/a.ts");
  assert.equal(normalizeWorkPath("/src/a.ts"), "src/a.ts");
  assert.equal(normalizeWorkPath("src/a.ts/"), "src/a.ts");

  // A path that names nothing.
  assert.equal(normalizeWorkPath(""), "");
  assert.equal(normalizeWorkPath("."), "");
  assert.equal(normalizeWorkPath("./"), "");
  assert.equal(normalizeWorkPath("   "), "");

  // Above the root the caller gave, the `..` is kept: two such paths are still comparable.
  assert.equal(normalizeWorkPath("../a.ts"), "../a.ts");
  assert.equal(normalizeWorkPath("../../a.ts"), "../../a.ts");
  assert.equal(normalizeWorkPath("a/../../b.ts"), "../b.ts");

  // The comparison is case-sensitive, and a path keeps its characters.
  assert.notEqual(normalizeWorkPath("Src/A.ts"), normalizeWorkPath("src/a.ts"));
  assert.equal(normalizeWorkPath("src/Ünicode name.ts"), "src/Ünicode name.ts");
});

test("duplicate work: the overlap record — two agents, one file", () => {
  const registry = cleanFixture();

  const report = detectDuplicateWork(registry, [
    { agentId: "AGT-2001", files: ["process/fleet/registry.ts"], step: "write the detector", at: "2026-01-01T00:00:00Z" },
    { agentId: "AGT-2002", files: ["./process/fleet/registry.ts"], step: "review the detector", at: "2026-01-01T00:10:00Z" },
  ]);

  assert.equal(report.ok, false);
  assert.equal(report.overlaps.length, 1);
  const overlap = report.overlaps[0];
  assert.ok(overlap !== undefined);
  assert.equal(overlap.file, "process/fleet/registry.ts");
  assert.equal(overlap.size, 2);
  assert.deepEqual(overlap.agents, ["AGT-2001", "AGT-2002"]);
  // Both spellings the agents actually wrote, sorted, and the one path they normalise to.
  assert.deepEqual(overlap.paths, ["./process/fleet/registry.ts", "process/fleet/registry.ts"]);
  // Both claimants with the step and the time their claim named.
  assert.deepEqual(overlap.claimants, [
    { agentId: "AGT-2001", step: "write the detector", at: "2026-01-01T00:00:00Z" },
    { agentId: "AGT-2002", step: "review the detector", at: "2026-01-01T00:10:00Z" },
  ]);
  // No agent of the fixture owns `process/fleet/registry.ts`, so the report names that too.
  assert.equal(
    renderDuplicateWorkReport(report),
    "process/fleet/registry.ts: claimed by 2 agents — AGT-2001 (step \"write the detector\", at 2026-01-01T00:00:00Z), " +
      "AGT-2002 (step \"review the detector\", at 2026-01-01T00:10:00Z)\n" +
      "process/fleet/registry.ts: claimed by AGT-2001, AGT-2002 but no agent owns it",
  );
  assert.deepEqual(report.unownedClaims, [{ file: "process/fleet/registry.ts", agents: ["AGT-2001", "AGT-2002"] }]);
});

test("duplicate work: three agents on one file, and one pair on two files", () => {
  const registry = cleanFixture();

  // Three agents on one file: one overlap of size 3, and three pairs of size 1.
  const three = detectDuplicateWork(registry, [
    claim("AGT-2001", "process/fleet/registry.ts"),
    claim("AGT-2002", "process/fleet/registry.ts"),
    claim("AGT-2003", "process/fleet/registry.ts"),
  ]);
  assert.equal(three.overlaps.length, 1);
  assert.equal(three.overlaps[0]?.size, 3);
  assert.deepEqual(three.overlaps[0]?.agents, ["AGT-2001", "AGT-2002", "AGT-2003"]);
  assert.deepEqual(three.pairs, [
    { agents: ["AGT-2001", "AGT-2002"], files: ["process/fleet/registry.ts"], size: 1 },
    { agents: ["AGT-2001", "AGT-2003"], files: ["process/fleet/registry.ts"], size: 1 },
    { agents: ["AGT-2002", "AGT-2003"], files: ["process/fleet/registry.ts"], size: 1 },
  ]);
  // A claim that names no step and no time is rendered as the agent id alone.
  assert.deepEqual(three.overlaps[0]?.claimants, [
    { agentId: "AGT-2001", step: "", at: "" },
    { agentId: "AGT-2002", step: "", at: "" },
    { agentId: "AGT-2003", step: "", at: "" },
  ]);
  assert.equal(
    renderDuplicateWorkReport(three),
    "process/fleet/registry.ts: claimed by 3 agents — AGT-2001, AGT-2002, AGT-2003\n" +
      "process/fleet/registry.ts: claimed by AGT-2001, AGT-2002, AGT-2003 but no agent owns it",
  );

  // One pair on two files: two overlaps of size 2, one pair of size 2 — the overlap size of the
  // pair is the number of files they share.
  const two = detectDuplicateWork(registry, [
    claim("AGT-2001", "process/fleet/registry.ts", "process/fleet/duplicate-work.ts"),
    claim("AGT-2002", "process/fleet/duplicate-work.ts", "process/fleet/registry.ts"),
    claim("AGT-2003", "process/fleet/budget.ts"),
  ]);
  assert.equal(two.overlaps.length, 2);
  assert.deepEqual(
    two.overlaps.map((entry) => entry.file),
    ["process/fleet/duplicate-work.ts", "process/fleet/registry.ts"],
  );
  for (const overlap of two.overlaps) assert.equal(overlap.size, 2);
  assert.deepEqual(two.pairs, [
    {
      agents: ["AGT-2001", "AGT-2002"],
      files: ["process/fleet/duplicate-work.ts", "process/fleet/registry.ts"],
      size: 2,
    },
  ]);

  // One agent claiming the same file twice, under two spellings, is not duplicate work: the
  // same agent doing it twice is one agent.
  const alone = detectDuplicateWork(registry, [
    { agentId: "AGT-2001", files: ["process/fleet/registry.ts", "./process/fleet/registry.ts", "process//fleet/registry.ts"] },
  ]);
  assert.deepEqual(alone.overlaps, []);
  assert.deepEqual(alone.pairs, []);
  assert.equal(alone.files, 1);
  assert.equal(alone.claims, 1);
  assert.equal(alone.claimingAgents, 1);
  assert.deepEqual(alone.unownedClaims, [{ file: "process/fleet/registry.ts", agents: ["AGT-2001"] }]);
  assert.equal(alone.ok, false, "the file is unowned, so the report is not ok");
});

test("duplicate work: a claim on a file no agent owns, and an unknown agent", () => {
  const registry = cleanFixture();

  // A file no agent owns: no registry `doc` names it.
  const unowned = detectDuplicateWork(registry, [claim("AGT-2001", "process/fleet/registry.ts")]);
  assert.deepEqual(unowned.unownedClaims, [{ file: "process/fleet/registry.ts", agents: ["AGT-2001"] }]);
  assert.equal(unowned.ok, false);
  assert.equal(
    renderDuplicateWorkReport(unowned),
    "process/fleet/registry.ts: claimed by AGT-2001 but no agent owns it",
  );

  // The caller may declare it owned — the owners the owner check reads from the `**Owner:**`
  // field of a page's front matter. The path is normalised like a claim path.
  const owned = detectDuplicateWork(registry, [claim("AGT-2001", "process/fleet/registry.ts")], {
    ownedPaths: ["./process/fleet/registry.ts"],
  });
  assert.deepEqual(owned.unownedClaims, []);
  assert.equal(owned.ok, true);

  // A registry `doc` path is owned without the caller listing it, and a claim on a path that
  // normalises to a `doc` is a claim on an owned file.
  const ownDoc = detectDuplicateWork(registry, [claim("AGT-2001", "docs/setu-plan/05-agents/beta.md")]);
  assert.deepEqual(ownDoc.unownedClaims, []);
  assert.equal(ownDoc.ok, true);

  // An agent the registry does not have: reported, and still checked for overlap.
  const unknown = detectDuplicateWork(registry, [
    claim("AGT-9999", "process/fleet/registry.ts"),
    claim("AGT-2001", "process/fleet/registry.ts"),
  ]);
  assert.deepEqual(unknown.unknownAgents, ["AGT-9999"]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.overlaps.length, 1);
  assert.deepEqual(unknown.overlaps[0]?.agents, ["AGT-2001", "AGT-9999"]);
  assert.equal(
    renderDuplicateWorkReport(unknown),
    [
      "process/fleet/registry.ts: claimed by 2 agents — AGT-2001, AGT-9999",
      "process/fleet/registry.ts: claimed by AGT-2001, AGT-9999 but no agent owns it",
      "agent AGT-9999: claims files but is not in the registry",
    ].join("\n"),
  );

  // A claim that names no agent is ignored, and not counted.
  const nameless = detectDuplicateWork(registry, [claim("", "process/fleet/registry.ts"), claim("AGT-2001", "")]);
  assert.equal(nameless.claims, 1);
  assert.equal(nameless.files, 0);
  assert.deepEqual(nameless.overlaps, []);
  assert.deepEqual(nameless.unknownAgents, []);
  assert.equal(nameless.ok, true);
});

test("duplicate work: the summary line", () => {
  const clean = cleanFixture();
  const registry = workFixture();

  assert.equal(
    duplicateWorkSummary(detectDuplicateWork(clean, [])),
    "duplicate work: 0 claims from 0 agents over 0 files, 0 file overlap, 0 agent pair, 0 duplicate doc, " +
      "0 unowned, 0 unknown agent, 3 registry agents: ok",
  );

  const busy = detectDuplicateWork(registry, [
    claim("AGT-2001", "process/fleet/registry.ts", "docs/setu-plan/05-agents/beta.md"),
    claim("AGT-2002", "process/fleet/registry.ts", "docs/setu-plan/05-agents/beta.md"),
    claim("AGT-9999", "process/fleet/registry.ts"),
  ]);
  assert.equal(
    duplicateWorkSummary(busy),
    "duplicate work: 3 claims from 3 agents over 2 files, 2 file overlap, 3 agent pair, 1 duplicate doc, " +
      "1 unowned, 1 unknown agent, 4 registry agents: FAILED",
  );

  // The report the summary describes: the two overlaps, the three pairs of three agents on one
  // of them, the duplicate doc of the fixture and the unknown agent.
  const report: DuplicateWorkReport = busy;
  assert.deepEqual(
    report.overlaps.map((entry) => `${entry.file} x${entry.size}`),
    ["docs/setu-plan/05-agents/beta.md x2", "process/fleet/registry.ts x3"],
  );
  assert.deepEqual(
    report.pairs.map((entry) => `${entry.agents.join("+")} x${entry.size}`),
    [
      "AGT-2001+AGT-2002 x2",
      "AGT-2001+AGT-9999 x1",
      "AGT-2002+AGT-9999 x1",
    ],
  );
  assert.equal(report.duplicateDocs.length, 1);
  assert.equal(report.duplicateDocs[0]?.doc, "docs/setu-plan/05-agents/alpha.md");
  assert.equal(report.ok, false);

  // The fixture's duplicate doc is found even with no claims at all.
  assert.equal(agentOf(registry, "AGT-2004").doc, agentOf(registry, "AGT-2001").doc);
});
