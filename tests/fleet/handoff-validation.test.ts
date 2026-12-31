/** WP-137 acceptance test — the fleet's handoff validation against the payload schema.
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "Every handoff names the target agent and
 * the payload type, so a misdirected handoff is a compile error rather than a wasted step."
 * `docs/setu-plan/11-long-tasks/session-handoff.md` — "The payload is typed and its size is
 * capped (about 1,500 tokens) … The handoff is the same record the runtime writes at a
 * checkpoint, so there is one format and one test."
 *
 * Sections:
 *   1. "fleet: handoff validation against the payload schema" — the acceptance test: a handoff
 *      for a known agent of the 1,017-agent registry passes, a handoff for a known work package
 *      passes, an unknown target is a problem, a key file that is not there is a problem, and an
 *      oversized payload is a problem;
 *   2. the schema gate — the problems WP-124 reports (a bad field, a bad ledger summary, bad
 *      JSON) come back with their paths, and the ledger total is reported once, not twice;
 *   3. the fixtures — `tests/fixtures/fleet/handoff` (three agents, three pages and a two-entry
 *      work-package index) pins the exact paths and messages; the `mini` fixture has no
 *      work-package index, so only agent ids are targets there;
 *   4. the value API — `validateFleetHandoffValue` on the parsed object, and the cap measured on
 *      the bytes `renderHandoff` would write.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  FLEET_WORKPACKAGES_PATH,
  renderFleetHandoffProblems,
  validateFleetHandoff,
  validateFleetHandoffValue,
} from "../../process/fleet/handoff-validation.js";
import { loadRegistry } from "../../process/fleet/registry.js";
import { HANDOFF_MAX_BYTES } from "../../process/handoff/schema.js";
import { renderHandoff } from "../../process/handoff/payload.js";
import type { HandoffPayload, HandoffProblem } from "../../process/handoff/schema.js";

/** The compiled test runs from dist/tests/fleet, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "fleet");
const HANDOFF_FIXTURE = join(FIXTURES, "handoff");
const MINI_FIXTURE = join(FIXTURES, "mini");

/** A small valid payload: the shape `build.ts` writes, for a task that can still be named. The
 *  checkpoint names the same task the payload does — the schema requires it — so a test that
 *  changes `taskId` does not have to repeat it in the checkpoint. */
function payload(overrides: Partial<HandoffPayload> = {}): HandoffPayload {
  const taskId = overrides.taskId ?? "AGT-0103";
  const base: HandoffPayload = {
    schemaVersion: 1,
    taskId,
    goal: "Check a handoff payload against the fleet",
    done: ["handoff validation written, npm test green"],
    next: ["run the gate"],
    openQuestions: [],
    keyFiles: [{ path: "process/fleet/registry.ts", why: "the fleet the handoff is checked against" }],
    ledgerSummary: { total: 4, planned: 1, applied: 1, verified: 1, failed: 1 },
    checkpoint: { taskId, step: 7 },
  };
  return { ...base, ...overrides };
}

/** The text a fresh session reads for a payload. */
function text(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** A long line, repeated to push a payload past the 6,000-byte cap. */
const longLine = "a line of the handoff payload that fills the cap up";

/** The `path: message` lines of a problem list, for exact comparisons. */
function lines(problems: readonly HandoffProblem[]): string[] {
  return problems.map((item) => `${item.path}: ${item.message}`);
}

/** Every message, whatever the path. */
function messages(problems: readonly HandoffProblem[]): string[] {
  return problems.map((item) => item.message);
}

/** A copy of the `handoff` fixture in a temp directory, for the index that is not the shipped
 *  one. The caller removes it. */
function handoffFixtureCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), "setu-handoff-"));
  cpSync(HANDOFF_FIXTURE, dir, { recursive: true });
  return dir;
}

test("fleet: handoff validation against the payload schema", () => {
  // 1. A valid payload for a known agent passes — the registry the repository ships, the files
  //    it names are there, and the ledger summary adds up.
  const registry = loadRegistry();
  assert.equal(registry.count, 1017);
  assert.equal(registry.agents.find((agent) => agent.id === "AGT-0103")?.name, "Fleet registry agent");

  const good = payload();
  const rendered = renderHandoff(good);
  const ok = validateFleetHandoff(rendered, { registry, root: REPO_ROOT });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.payload, good);

  // The registry is optional: without it, it is loaded from the root.
  const loaded = validateFleetHandoff(rendered, { root: REPO_ROOT });
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.problems, []);

  // A work package is a target too: the payload's taskId may name a known work package.
  const wp = payload({
    taskId: "WP-137",
    checkpoint: { taskId: "WP-137", step: 3 },
    keyFiles: [
      { path: "process/fleet/handoff-validation.ts" },
      { path: "docs/setu-plan/07-engineering/workpackages/WP-137.md" },
    ],
  });
  const wpResult = validateFleetHandoff(text(wp), { registry, root: REPO_ROOT });
  assert.equal(wpResult.ok, true, renderFleetHandoffProblems(wpResult.problems));
  assert.deepEqual(wpResult.problems, []);

  // 2. An unknown agent is a problem: the taskId names no agent and no work package.
  const unknown = payload({ taskId: "AGT-9999", checkpoint: { taskId: "AGT-9999", step: 1 } });
  const unknownResult = validateFleetHandoff(text(unknown), { registry, root: REPO_ROOT });
  assert.equal(unknownResult.ok, false);
  assert.deepEqual(lines(unknownResult.problems), [
    '$.taskId: must name a known agent id or a known work package, not "AGT-9999"',
  ]);
  // The payload's shape was fine, so the caller still gets it to look at.
  assert.deepEqual(unknownResult.payload, unknown);

  // An unknown work package is the same problem.
  const unknownWp = payload({ taskId: "WP-999", checkpoint: { taskId: "WP-999", step: 1 } });
  assert.deepEqual(messages(validateFleetHandoff(text(unknownWp), { registry, root: REPO_ROOT }).problems), [
    'must name a known agent id or a known work package, not "WP-999"',
  ]);

  // 3. A bad path is a problem: a key file that is not under the root, one that is not a file.
  const badPath = payload({
    keyFiles: [
      { path: "process/fleet/registry.ts" },
      { path: "process/fleet/no-such-file.ts" },
      { path: "process/fleet" },
    ],
  });
  const badPathResult = validateFleetHandoff(text(badPath), { registry, root: REPO_ROOT });
  assert.equal(badPathResult.ok, false);
  assert.deepEqual(lines(badPathResult.problems), [
    "$.keyFiles[1].path: does not exist under the repository root: process/fleet/no-such-file.ts",
    "$.keyFiles[2].path: is not a file: process/fleet",
  ]);

  // 4. An oversized payload is a problem: over the 6,000-byte cap of WP-124.
  const oversized = payload({
    goal: "An oversized handoff payload",
    done: Array.from({ length: 120 }, (_item, index) => `${index} ${longLine}`),
  });
  const oversizedText = text(oversized);
  assert.ok(Buffer.byteLength(oversizedText, "utf8") > HANDOFF_MAX_BYTES);
  const oversizedResult = validateFleetHandoff(oversizedText, { registry, root: REPO_ROOT });
  assert.equal(oversizedResult.ok, false);
  assert.equal(oversizedResult.problems.length, 1);
  assert.equal(oversizedResult.problems[0]?.path, "$");
  assert.match(
    oversizedResult.problems[0]?.message ?? "",
    new RegExp(`^is \\d+ bytes, over the ${HANDOFF_MAX_BYTES}-byte cap by \\d+$`),
  );
  // No payload comes back for a text the schema or the cap refused.
  assert.equal("payload" in oversizedResult, false);
});

test("fleet: handoff validation reports the schema problems with their paths", () => {
  const registry = loadRegistry();

  // Not JSON at all.
  const notJson = validateFleetHandoff("{not json", { registry, root: REPO_ROOT });
  assert.equal(notJson.ok, false);
  assert.equal(notJson.problems.length, 1);
  assert.equal(notJson.problems[0]?.path, "$");
  assert.match(notJson.problems[0]?.message ?? "", /^is not valid JSON: /);
  assert.equal("payload" in notJson, false);

  // A field the schema does not have is refused (the schema is closed), and a missing one too.
  const extra = { ...payload(), transcript: "the whole history" } as unknown;
  const extraResult = validateFleetHandoff(text(extra), { registry, root: REPO_ROOT });
  assert.equal(extraResult.ok, false);
  assert.deepEqual(lines(extraResult.problems), ["$.transcript: is not a field of this schema"]);

  const { goal: _goal, ...noGoal } = payload();
  const noGoalResult = validateFleetHandoff(text(noGoal), { registry, root: REPO_ROOT });
  assert.deepEqual(lines(noGoalResult.problems), ["$.goal: must be a non-empty string"]);

  // A ledger summary whose counts do not add up is reported once, not once per layer.
  const ledger = payload({
    ledgerSummary: { total: 9, planned: 1, applied: 1, verified: 1, failed: 1 },
  });
  const ledgerResult = validateFleetHandoff(text(ledger), { registry, root: REPO_ROOT });
  assert.equal(ledgerResult.ok, false);
  assert.deepEqual(lines(ledgerResult.problems), [
    "$.ledgerSummary.total: must be the sum of the status counts (4), not 9",
  ]);

  // A key file path that is not repository-relative is the schema's problem, not the fleet's.
  const absolute = payload({ keyFiles: [{ path: "/etc/passwd" }] });
  const absoluteResult = validateFleetHandoff(text(absolute), { registry, root: REPO_ROOT });
  assert.deepEqual(lines(absoluteResult.problems), [
    "$.keyFiles[0].path: must be a repository-relative path",
  ]);

  // Two problems at once are both reported, in document order: the target, then the key files.
  const both = payload({ taskId: "nobody", keyFiles: [{ path: "src/nope.ts" }] });
  const bothResult = validateFleetHandoff(text(both), { registry, root: REPO_ROOT });
  assert.deepEqual(lines(bothResult.problems), [
    '$.taskId: must name a known agent id or a known work package, not "nobody"',
    "$.keyFiles[0].path: does not exist under the repository root: src/nope.ts",
  ]);
});

test("fleet: handoff validation reads the fixture fleet and its work-package index", () => {
  const registry = loadRegistry({ root: HANDOFF_FIXTURE });
  assert.equal(registry.count, 3);

  const fixturePayload = payload({
    taskId: "AGT-0002",
    checkpoint: { taskId: "AGT-0002", step: 2 },
    keyFiles: [
      { path: "docs/setu-plan/05-agents/beta.md", why: "the agent's own page" },
      { path: FLEET_WORKPACKAGES_PATH },
    ],
  });

  // The known agent passes; the known work package of the fixture index passes too.
  const agentOk = validateFleetHandoff(text(fixturePayload), { registry, root: HANDOFF_FIXTURE });
  assert.deepEqual(agentOk.problems, []);
  assert.equal(agentOk.ok, true);

  const wp = payload({
    taskId: "WP-001",
    checkpoint: { taskId: "WP-001", step: 1 },
    keyFiles: [{ path: "docs/setu-plan/05-agents/alpha.md" }],
  });
  assert.equal(validateFleetHandoff(text(wp), { registry, root: HANDOFF_FIXTURE }).ok, true);

  // A work package that is not in the fixture index is not a target.
  const wpMissing = payload({
    taskId: "WP-150",
    keyFiles: [{ path: "docs/setu-plan/05-agents/alpha.md" }],
  });
  assert.deepEqual(
    lines(validateFleetHandoff(text(wpMissing), { registry, root: HANDOFF_FIXTURE }).problems),
    ['$.taskId: must name a known agent id or a known work package, not "WP-150"'],
  );

  // An agent of the repository's registry is not an agent of the fixture registry: the check is
  // against the registry in hand, not against the fleet on disk.
  const foreign = payload({
    taskId: "AGT-0103",
    checkpoint: { taskId: "AGT-0103", step: 1 },
    keyFiles: [{ path: "docs/setu-plan/05-agents/alpha.md" }],
  });
  assert.equal(validateFleetHandoff(text(foreign), { registry, root: HANDOFF_FIXTURE }).ok, false);

  // The key files resolve under the root given: a repository file is not in the fixture root.
  const repoFile = payload({
    taskId: "AGT-0001",
    checkpoint: { taskId: "AGT-0001", step: 1 },
    keyFiles: [{ path: "process/fleet/registry.ts" }],
  });
  assert.deepEqual(
    lines(validateFleetHandoff(text(repoFile), { registry, root: HANDOFF_FIXTURE }).problems),
    ["$.keyFiles[0].path: does not exist under the repository root: process/fleet/registry.ts"],
  );

  // The `mini` fixture has no work-package index: only agent ids are targets there, and the
  // absence of the index is not itself a problem.
  const miniRegistry = loadRegistry({ root: MINI_FIXTURE });
  const miniAgent = payload({
    taskId: "AGT-0003",
    checkpoint: { taskId: "AGT-0003", step: 1 },
    keyFiles: [{ path: "docs/setu-plan/05-agents/gamma.md" }],
  });
  assert.deepEqual(validateFleetHandoff(text(miniAgent), { registry: miniRegistry, root: MINI_FIXTURE }).problems, []);
  const miniWp = payload({
    taskId: "WP-001",
    checkpoint: { taskId: "WP-001", step: 1 },
    keyFiles: [{ path: "docs/setu-plan/05-agents/gamma.md" }],
  });
  assert.deepEqual(
    lines(validateFleetHandoff(text(miniWp), { registry: miniRegistry, root: MINI_FIXTURE }).problems),
    ['$.taskId: must name a known agent id or a known work package, not "WP-001"'],
  );
});

test("fleet: handoff validation reports an index it cannot read and a registry it cannot load", () => {
  const registry = loadRegistry({ root: HANDOFF_FIXTURE });

  // A work-package index that is not JSON is a problem at its path, not an exception.
  const dir = handoffFixtureCopy();
  try {
    writeFileSync(join(dir, FLEET_WORKPACKAGES_PATH), "{not json", "utf8");
    const result = validateFleetHandoff(
      text(
        payload({
          taskId: "AGT-0001",
          checkpoint: { taskId: "AGT-0001", step: 1 },
          keyFiles: [{ path: "docs/setu-plan/05-agents/alpha.md" }],
        }),
      ),
      { registry, root: dir },
    );
    assert.equal(result.ok, false);
    assert.equal(result.problems.length, 1);
    assert.equal(result.problems[0]?.path, FLEET_WORKPACKAGES_PATH);
    assert.match(result.problems[0]?.message ?? "", /^is not valid JSON: /);
    // The payload itself was valid and in cap, so it is still returned.
    assert.equal(result.payload?.taskId, "AGT-0001");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // A root with no registry at all: the registry cannot be loaded, and that is the problem.
  const empty = mkdtempSync(join(tmpdir(), "setu-handoff-empty-"));
  try {
    const result = validateFleetHandoff(text(payload({ keyFiles: [] })), { root: empty });
    assert.equal(result.ok, false);
    assert.equal(result.problems[0]?.path, "$");
    assert.match(result.problems[0]?.message ?? "", /^the fleet registry could not be loaded: /);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("fleet: handoff validation of a parsed payload value", () => {
  const registry = loadRegistry();

  // The same payload, as a value: valid, and the payload comes back as it was given.
  const good = payload();
  const ok = validateFleetHandoffValue(good, { registry, root: REPO_ROOT });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.payload, good);

  // The fleet checks answer the same problems on the value as on the text.
  const unknown = payload({ taskId: "AGT-9999", keyFiles: [{ path: "src/nope.ts" }] });
  assert.deepEqual(
    lines(validateFleetHandoffValue(unknown, { registry, root: REPO_ROOT }).problems),
    lines(validateFleetHandoff(text(unknown), { registry, root: REPO_ROOT }).problems),
  );

  // A value that is not a payload is refused by the schema, with the schema's paths only.
  assert.deepEqual(lines(validateFleetHandoffValue("nope", { registry, root: REPO_ROOT }).problems), [
    "$: must be a handoff payload object",
  ]);
  assert.deepEqual(
    lines(validateFleetHandoffValue({ ...payload(), extra: 1 }, { registry, root: REPO_ROOT }).problems),
    ["$.extra: is not a field of this schema"],
  );

  // The cap is measured on the bytes `renderHandoff` would write, not on the caller's object.
  const oversized = payload({
    goal: "An oversized handoff payload",
    done: Array.from({ length: 120 }, (_item, index) => `${index} ${longLine}`),
  });
  const sized = validateFleetHandoffValue(oversized, { registry, root: REPO_ROOT });
  assert.equal(sized.ok, false);
  assert.equal(sized.problems.length, 1);
  assert.equal(sized.problems[0]?.path, "$");
  assert.match(
    sized.problems[0]?.message ?? "",
    new RegExp(`^is \\d+ bytes, over the ${HANDOFF_MAX_BYTES}-byte cap by \\d+$`),
  );
  // The payload is still returned: the shape was fine, the size was not.
  assert.equal(sized.payload, oversized);
});

test("fleet: handoff validation is deterministic and its problem list reads as text", () => {
  const registry = loadRegistry({ root: HANDOFF_FIXTURE });
  const bad = payload({
    taskId: "AGT-9999",
    keyFiles: [{ path: "docs/setu-plan/05-agents/alpha.md" }, { path: "nope/missing.md" }],
  });
  const once = validateFleetHandoff(text(bad), { registry, root: HANDOFF_FIXTURE });
  const twice = validateFleetHandoff(text(bad), { registry, root: HANDOFF_FIXTURE });
  assert.deepEqual(once, twice);
  assert.equal(once.ok, false);
  assert.equal(
    renderFleetHandoffProblems(once.problems),
    [
      '$.taskId: must name a known agent id or a known work package, not "AGT-9999"',
      "$.keyFiles[1].path: does not exist under the repository root: nope/missing.md",
    ].join("\n"),
  );
  assert.equal(renderFleetHandoffProblems([]), "");

  // The fixture registry is the one on disk: loading it twice gives the same fleet.
  assert.equal(readFileSync(join(HANDOFF_FIXTURE, FLEET_WORKPACKAGES_PATH), "utf8").includes("WP-137"), true);
});
