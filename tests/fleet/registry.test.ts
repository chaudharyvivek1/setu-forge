/** WP-133 acceptance test — the fleet registry generated from the document data.
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet has three levels. One
 * orchestrator plans and assigns. Group leads own a folder of the documentation set or a stage
 * of the compiler. Unit owners own exactly one document, one pass, one diagnostic code or one
 * backend: about 860 of them." and "The fleet is generated from the same data as the documents:
 * a document without an owner is a build failure, and an agent that owns two documents is a
 * registry error." `docs/setu-plan/05-agents/INDEX.md` — "**Folder:** `05-agents` |
 * **Documents:** 1017". `docs/setu-plan/06-verification/no-duplicate-owner.md` — "Each owner
 * agent appears exactly once in the registry."
 *
 * Sections:
 *   1. "fleet: agent registry from the document data" — the acceptance test: `agents/registry.json`
 *      loads, it is 1,017 agents, the ids are unique, every `doc` path exists, the registry
 *      equals what the 1,017 pages say (no drift, no page without an owner), and the queries
 *      answer;
 *   2. the shape checks — a value that is not a registry is refused with the issue code for what
 *      is wrong, and `validateRegistry` answers the issues without throwing;
 *   3. the document checks — the fixtures: a page that disagrees with its entry is drift, a
 *      document without an owner is an issue, an entry whose page is missing is an issue, and
 *      the small registry that agrees with its pages loads.
 *
 * The fixtures live in tests/fixtures/fleet/: `mini` (three agents and the three pages that
 * agree with them), `drifted` (the same, with `beta.md` saying `Group testing` and `Level unit
 * owner` where the registry says `platform` and `role`) and `broken` (AGT-0003 names
 * `missing.md`, which is not there, and `delta.md` is a page no entry owns).
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  FLEET_DOCS_DIR,
  FLEET_INDEX_PAGE,
  compareRegistryWithDocuments,
  loadAgentDocuments,
  parseAgentDocument,
  renderFleetDriftReport,
} from "../../process/fleet/documents.js";
import {
  FLEET_ISSUE,
  FLEET_LEVELS,
  FLEET_REGISTRY_PATH,
  FleetRegistryError,
  createFleet,
  loadRegistry,
  parseRegistry,
  validateRegistry,
  type FleetRegistry,
} from "../../process/fleet/registry.js";

/** The compiled test runs from dist/tests/fleet, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "fleet");

function fixtureRoot(name: string): string {
  return join(FIXTURES, name);
}

/** The registry the repository ships, as JSON text. */
function registryText(): string {
  return readFileSync(join(REPO_ROOT, FLEET_REGISTRY_PATH), "utf8");
}

/** The codes of the issues a `FleetRegistryError` carries. */
function codesOf(error: unknown): string[] {
  assert.ok(error instanceof FleetRegistryError, `expected a FleetRegistryError, got ${String(error)}`);
  return error.issues.map((issue) => issue.code);
}

test("fleet: agent registry from the document data", () => {
  // 1. The registry loads and it is the fleet the plan names.
  const registry = loadRegistry();
  assert.equal(registry.generatedBy, "tools/gen_registry.py");
  assert.equal(registry.source, FLEET_DOCS_DIR);
  assert.equal(registry.count, 1017);
  assert.equal(registry.agents.length, 1017);

  // The plan's three levels, counted: 888 unit owners, 117 roles, 12 group leads.
  assert.deepEqual(registry.byLevel, { "group lead": 12, role: 117, "unit owner": 888 });
  assert.deepEqual([...new Set(registry.agents.map((agent) => agent.level))].sort(), [...FLEET_LEVELS].sort());
  assert.equal(registry.byGroup["unit-diag"], 320);

  // Every agent carries the five fields the registry is required to have, non-empty.
  for (const agent of registry.agents) {
    for (const field of ["id", "name", "doc", "group", "level"] as const) {
      assert.notEqual(agent[field], "", `${agent.id} has no ${field}`);
    }
    assert.match(agent.id, /^AGT-\d{4}$/);
    assert.ok(agent.tools.length > 0, `${agent.id} has no tools`);
  }

  // The ids are unique and no document has two owners.
  assert.equal(new Set(registry.agents.map((agent) => agent.id)).size, 1017);
  assert.equal(new Set(registry.agents.map((agent) => agent.doc)).size, 1017);

  // Every doc path exists, and the folder holds one page per agent plus its index.
  for (const agent of registry.agents) {
    assert.equal(existsSync(join(REPO_ROOT, agent.doc)), true, `${agent.id} names ${agent.doc}, which does not exist`);
  }
  const documents = loadAgentDocuments(REPO_ROOT);
  assert.equal(documents.length, 1017);

  // The registry's count is the count the folder's index page claims.
  const indexPage = readFileSync(join(REPO_ROOT, FLEET_DOCS_DIR, FLEET_INDEX_PAGE), "utf8");
  assert.equal(/\*\*Documents:\*\*\s*(\d+)/.exec(indexPage)?.[1], "1017");

  // 2. The registry equals what the documents say: no drift, no missing page, no unowned page.
  const report = compareRegistryWithDocuments(registry, documents);
  assert.deepEqual(report.drift, [], renderFleetDriftReport(report));
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.unowned, []);
  assert.equal(report.documents, 1017);
  assert.equal(report.ok, true);
  assert.equal(renderFleetDriftReport(report), "");

  // The page of one agent, read back, is the registry entry — field for field.
  const page = parseAgentDocument(
    readFileSync(join(REPO_ROOT, "docs/setu-plan/05-agents/agent-protocol-agent.md"), "utf8"),
    "docs/setu-plan/05-agents/agent-protocol-agent.md",
  );
  const entry = registry.agents.find((agent) => agent.id === "AGT-0073");
  assert.deepEqual(entry, {
    id: page.id,
    name: page.name,
    doc: page.path,
    type: page.type,
    group: page.group,
    level: page.level,
    tools: page.tools,
    budget: page.budget,
    inputs: page.inputs,
    outputs: page.outputs,
    mission: page.mission,
  });
  assert.equal(entry?.name, "Agent protocol researcher");
  assert.equal(entry?.group, "research");
  assert.equal(entry?.level, "role");
  assert.deepEqual(entry?.tools, ["search_web", "read_paper", "write_note"]);

  // 3. The queries answer.
  const fleet = createFleet(registry);
  assert.equal(fleet.byId("AGT-0073")?.name, "Agent protocol researcher");
  assert.equal(fleet.byId("AGT-0000"), undefined);
  assert.equal(fleet.byGroup("research").length, 8);
  assert.deepEqual(
    fleet.byGroup("research").map((agent) => agent.id),
    ["AGT-0073", "AGT-0074", "AGT-0076", "AGT-0072", "AGT-0075", "AGT-0071", "AGT-0070", "AGT-0069"],
  );
  assert.deepEqual(fleet.byGroup("no-such-group"), []);
  assert.equal(fleet.byLevel("group lead").length, 12);
  assert.equal(fleet.byLevel("role").length, 117);
  assert.equal(fleet.byLevel("unit owner").length, 888);
  assert.deepEqual(fleet.byLevel("orchestrator"), []);
  assert.equal(fleet.byDoc("docs/setu-plan/05-agents/agent-protocol-agent.md")?.id, "AGT-0073");
  assert.equal(fleet.byDoc("docs/setu-plan/05-agents/nothing.md"), undefined);
  assert.equal(fleet.groups().length, 24);
  assert.deepEqual(fleet.levels(), ["group lead", "role", "unit owner"]);
  assert.deepEqual(fleet.search("agent protocol").map((agent) => agent.id).slice(0, 1), ["AGT-0073"]);
  assert.equal(fleet.search("agent protocol").length, 5);
  assert.equal(fleet.search("LEXER").length, fleet.search("lexer").length);
  assert.deepEqual(fleet.search("   "), []);
});

test("fleet: a registry that is not a registry is refused", () => {
  // Not JSON, and not an object with an agents list.
  assert.throws(() => parseRegistry("{ not json"), (error) => codesOf(error).includes(FLEET_ISSUE.invalidJson));
  assert.deepEqual(
    validateRegistry([]).map((issue) => issue.code),
    [FLEET_ISSUE.badShape],
  );
  assert.deepEqual(
    validateRegistry({ count: 0 }).map((issue) => issue.code),
    [FLEET_ISSUE.badShape],
  );

  const valid = JSON.parse(registryText()) as { agents: Record<string, unknown>[] };
  assert.deepEqual(validateRegistry(valid), []);
  const rawSmall = JSON.parse(readFileSync(join(fixtureRoot("mini"), FLEET_REGISTRY_PATH), "utf8")) as Record<
    string,
    unknown
  >;
  const small = rawSmall as unknown as FleetRegistry;
  assert.deepEqual(validateRegistry(small), []);
  assert.deepEqual(parseRegistry(JSON.stringify(small)).agents, small.agents);

  // A required field that is missing or empty is named, and the field is named with it.
  const missing = structuredClone(small) as unknown as { agents: Record<string, unknown>[] };
  delete missing.agents[1]?.["group"];
  const missingIssues = validateRegistry(missing);
  assert.deepEqual(
    missingIssues
      .filter((issue) => issue.code === FLEET_ISSUE.missingField)
      .map((issue) => [issue.field, issue.agentId]),
    [["group", "AGT-0002"]],
  );
  // The agent's group is now the empty string, so the by_group table is off too.
  assert.ok(missingIssues.some((issue) => issue.code === FLEET_ISSUE.aggregateMismatch));
  assert.throws(() => parseRegistry(JSON.stringify(missing)), (error) =>
    codesOf(error).includes(FLEET_ISSUE.missingField),
  );

  // A duplicate id: "Each owner agent appears exactly once in the registry."
  const duplicate = structuredClone(small) as unknown as { agents: Record<string, unknown>[] };
  const first = duplicate.agents[0];
  assert.ok(first !== undefined);
  duplicate.agents[2] = { ...(duplicate.agents[2] ?? {}), id: "AGT-0001" };
  const duplicateIssues = validateRegistry(duplicate);
  assert.ok(duplicateIssues.some((issue) => issue.code === FLEET_ISSUE.duplicateId && issue.agentId === "AGT-0001"));
  assert.throws(() => parseRegistry(JSON.stringify(duplicate)), (error) =>
    codesOf(error).includes(FLEET_ISSUE.duplicateId),
  );

  // A level that is not one of the three the plan names.
  const badLevel = structuredClone(small) as unknown as { agents: Record<string, unknown>[] };
  const third = badLevel.agents[2];
  assert.ok(third !== undefined);
  third["level"] = "orchestrator";
  assert.deepEqual(
    validateRegistry(badLevel).map((issue) => [issue.code, issue.field]),
    [
      [FLEET_ISSUE.unknownLevel, "level"],
      [FLEET_ISSUE.aggregateMismatch, "by_level"],
    ],
  );

  // `count` is the number of agents, and the two tables are the counts they claim to be.
  const badCount = { ...rawSmall, count: 4 };
  assert.deepEqual(
    validateRegistry(badCount).map((issue) => [issue.code, issue.field]),
    [[FLEET_ISSUE.countMismatch, "count"]],
  );
  const badGroup = { ...rawSmall, by_group: { platform: 3 } };
  assert.deepEqual(
    validateRegistry(badGroup).map((issue) => [issue.code, issue.field]),
    [[FLEET_ISSUE.aggregateMismatch, "by_group"]],
  );

  // A tools list that is not a list of strings, and a field of the wrong type.
  const badTools = structuredClone(small) as unknown as { agents: Record<string, unknown>[] };
  const beta = badTools.agents[1];
  assert.ok(beta !== undefined);
  beta["tools"] = "read_trace";
  beta["budget"] = 30;
  assert.deepEqual(
    validateRegistry(badTools).map((issue) => [issue.code, issue.field]),
    [
      [FLEET_ISSUE.badField, "budget"],
      [FLEET_ISSUE.badField, "tools"],
    ],
  );

  // The file is missing from a root that has no registry: the loader says which file.
  assert.throws(
    () => loadRegistry({ root: join(FIXTURES, "no-such-root") }),
    (error) => codesOf(error).includes(FLEET_ISSUE.missingRegistry),
  );

  // `checkDocuments: false` reads the file alone: the broken fixture's shape is valid.
  const shapeOnly = loadRegistry({ root: fixtureRoot("broken"), checkDocuments: false });
  assert.equal(shapeOnly.count, 3);
});

test("fleet: a document that disagrees with the registry is drift", () => {
  // The mini fixture agrees with its pages: it loads.
  const mini = loadRegistry({ root: fixtureRoot("mini") });
  assert.equal(mini.count, 3);
  assert.deepEqual(mini.byLevel, { "group lead": 1, role: 1, "unit owner": 1 });
  const miniReport = compareRegistryWithDocuments(mini, loadAgentDocuments(fixtureRoot("mini")));
  assert.equal(miniReport.ok, true);
  assert.equal(miniReport.documents, 3);
  assert.deepEqual(miniReport.drift, []);

  // The drifted fixture's `beta.md` says Group testing, Level unit owner; the registry does not.
  const drifted = loadRegistry({ root: fixtureRoot("drifted"), checkDocuments: false });
  const driftedReport = compareRegistryWithDocuments(drifted, loadAgentDocuments(fixtureRoot("drifted")));
  assert.equal(driftedReport.ok, false);
  assert.equal(driftedReport.documents, 3);
  assert.deepEqual(driftedReport.drift, [
    {
      doc: "docs/setu-plan/05-agents/beta.md",
      id: "AGT-0002",
      field: "group",
      registry: "platform",
      document: "testing",
    },
    {
      doc: "docs/setu-plan/05-agents/beta.md",
      id: "AGT-0002",
      field: "level",
      registry: "role",
      document: "unit owner",
    },
  ]);
  assert.deepEqual(driftedReport.missing, []);
  assert.deepEqual(driftedReport.unowned, []);
  assert.equal(
    renderFleetDriftReport(driftedReport),
    [
      'AGT-0002 docs/setu-plan/05-agents/beta.md: group is "platform" in the registry and "testing" in the document',
      'AGT-0002 docs/setu-plan/05-agents/beta.md: level is "role" in the registry and "unit owner" in the document',
    ].join("\n"),
  );

  // The loader refuses it: a registry that has drifted from its documents is not the fleet.
  assert.throws(
    () => loadRegistry({ root: fixtureRoot("drifted") }),
    (error) => {
      assert.ok(error instanceof FleetRegistryError);
      assert.deepEqual(
        error.issues.map((issue) => [issue.code, issue.agentId, issue.field]),
        [
          [FLEET_ISSUE.documentDrift, "AGT-0002", "group"],
          [FLEET_ISSUE.documentDrift, "AGT-0002", "level"],
        ],
      );
      assert.equal(error.issues[0]?.registry, "platform");
      assert.equal(error.issues[0]?.document, "testing");
      return true;
    },
  );
});

test("fleet: a page without an owner and an entry without a page", () => {
  // The broken fixture: AGT-0003 names a page that is not there; `delta.md` is a page no entry
  // owns — the plan's "a document without an owner is a build failure".
  const broken = loadRegistry({ root: fixtureRoot("broken"), checkDocuments: false });
  const documents = loadAgentDocuments(fixtureRoot("broken"));
  assert.deepEqual(
    documents.map((document) => document.path),
    [
      "docs/setu-plan/05-agents/alpha.md",
      "docs/setu-plan/05-agents/beta.md",
      "docs/setu-plan/05-agents/delta.md",
    ],
  );

  const report = compareRegistryWithDocuments(broken, documents);
  assert.equal(report.ok, false);
  assert.equal(report.documents, 3);
  assert.deepEqual(report.drift, []);
  assert.deepEqual(report.missing, ["docs/setu-plan/05-agents/missing.md"]);
  assert.deepEqual(report.unowned, ["docs/setu-plan/05-agents/delta.md"]);
  assert.equal(
    renderFleetDriftReport(report),
    [
      "docs/setu-plan/05-agents/missing.md: named by the registry but not in the folder",
      "docs/setu-plan/05-agents/delta.md: in the folder but not in the registry",
    ].join("\n"),
  );

  // The loader names both, one issue each, in that order.
  assert.throws(
    () => loadRegistry({ root: fixtureRoot("broken") }),
    (error) => {
      assert.ok(error instanceof FleetRegistryError);
      assert.deepEqual(
        error.issues.map((issue) => [issue.code, issue.doc]),
        [
          [FLEET_ISSUE.missingDocument, "docs/setu-plan/05-agents/missing.md"],
          [FLEET_ISSUE.unlistedDocument, "docs/setu-plan/05-agents/delta.md"],
        ],
      );
      return true;
    },
  );

});

test("fleet: the count is the number of documents in the folder", () => {
  // A root whose registry says three and whose folder holds two pages: the count is the number
  // of pages in docs/setu-plan/05-agents/ (INDEX.md aside), not only the length of the list.
  const root = mkdtempSync(join(tmpdir(), "setu-fleet-"));
  try {
    cpSync(fixtureRoot("mini"), root, { recursive: true });
    rmSync(join(root, FLEET_DOCS_DIR, "gamma.md"));

    assert.throws(
      () => loadRegistry({ root }),
      (error) => {
        assert.ok(error instanceof FleetRegistryError);
        assert.deepEqual(
          error.issues.map((issue) => [issue.code, issue.field ?? ""]),
          [
            [FLEET_ISSUE.missingDocument, ""],
            [FLEET_ISSUE.countMismatch, "count"],
          ],
        );
        assert.match(error.issues[1]?.message ?? "", /has 3 agents but docs\/setu-plan\/05-agents has 2 documents/);
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
