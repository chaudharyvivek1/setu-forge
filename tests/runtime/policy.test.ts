/** WP-081 acceptance test — runtime policy enforcement (`src/runtime/policy.ts`).
 *
 * Plan: LANG-123 (`01-language/reference/guardrail.md`) — `policy { deny_tools: [shell],
 * max_file_bytes: 200_000 }`; "policy states what an agent must not do. The runtime enforces it
 * before the tool runs"; "A violated policy stops the task and emits a PolicyDenied event; it is
 * not retried"; "A policy denial is a terminal event with a reason; it is never retried."
 * LANG-103 (`01-language/reference/capability.md`) — "capabilities are least-privilege:
 * fs:read:/data does not allow writes". LANG-117 (`budget-guard.md`) — a budget "caps the
 * tokens, calls and wall time an agent or task may consume". E9003 ("Tool is not in the
 * allow-list"), E9011 ("Model name is not in the model registry").
 * Work package: WP-081 (Runtime: policy enforcement).
 *
 * The acceptance test `runtime: policy enforcement` walks the three things WP-081 asks for: an
 * allowed tool passes; a denied tool is refused with the rule that refused it; a call over the
 * budget cap is refused — and, beside them, a request no rule allows is denied by default.
 *
 * Sections:
 *   1. "runtime: policy enforcement" — the acceptance test;
 *   2. the document: `policyDocument` fills every absent field and freezes the whole document,
 *      `EMPTY_POLICY` allows nothing, and `validatePolicy` names every malformed field;
 *   3. the decision order: the deny list, then the allow rule, then the caps;
 *   4. the caps: at the cap passes, over it is refused, and a request that declares no spend is
 *      not measured;
 *   5. path patterns: literal segments, a directory prefix, `*`, `**`, `..`, and the
 *      `read:`/`write:` qualifier of LANG-103;
 *   6. domain patterns: an exact host, `*.example.com` for its subdomains only, and `*`;
 *   7. requests and the errors: a malformed request or policy throws `PolicyError` with a code
 *      and a fix;
 *   8. PolicyDenied: the event LANG-123 names, never retried, and the one-line rendering;
 *   9. purity and determinism: a frozen policy and frozen requests are decided, nothing is
 *      written, and two runs agree;
 *  10. the fixtures in tests/fixtures/runtime-policy: each case drives `checkPolicy` and matches
 *      its recorded decision.
 *
 * The fixtures live in tests/fixtures/runtime-policy/: one `.json` file per case family, carrying
 * the policy, the requests and the decision each request must get.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_FILE_OPERATION,
  EMPTY_POLICY,
  FILE_OPERATIONS,
  POLICY_RULE_IDS,
  PolicyError,
  allowToolsRuleId,
  checkPolicy,
  domainMatches,
  parsePathPattern,
  pathPatternMatches,
  policyDeniedEvent,
  policyDocument,
  renderPolicyDecision,
  validatePolicy,
  validateRequest,
  type PolicyDecision,
  type PolicyDocument,
  type PolicyRequest,
} from "../../src/runtime/policy.js";

/** The compiled test runs from dist/tests/runtime, so the fixtures are three levels up, at the
 *  repository root. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "runtime-policy");

// ---- helpers -----------------------------------------------------------------------------------

/** A policy document built through `policyDocument`, so it is validated and frozen. */
function policy(spec: PolicyDocument): PolicyDocument {
  return policyDocument(spec);
}

/** The policy the acceptance test enforces: one agent, one model, one directory, one host, one
 *  of each cap, and one deny entry of each kind. */
const CODER_POLICY: PolicyDocument = policy({
  id: "coder-default",
  allowedTools: { coder: ["read_file", "write_file", "summarize"] },
  allowedModels: ["small"],
  denyTools: ["shell"],
  allowedPaths: ["/data"],
  denyPaths: ["/data/secrets"],
  denyDomains: ["evil.example"],
  maxBudgetPerCall: 4_000,
  maxFileBytes: 200_000,
});

/** A value with every object and array in it frozen, so a function that wrote to any of them
 *  would throw under strict mode rather than passing quietly. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** One fixture file. */
interface PolicyFixture {
  readonly name: string;
  readonly note: string;
  readonly policy: PolicyDocument;
  readonly cases: readonly {
    readonly note: string;
    readonly request: PolicyRequest;
    readonly expected: PolicyDecision;
  }[];
}

/** Every fixture file, in name order. */
function fixtures(): readonly { file: string; fixture: PolicyFixture }[] {
  return readdirSync(FIXTURES)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => ({
      file,
      fixture: JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as PolicyFixture,
    }));
}

// ---- 1. the acceptance test --------------------------------------------------------------------

test("runtime: policy enforcement", () => {
  // An allowed tool passes, and the decision names the rule that allowed it (LANG-112's tools
  // allow-list, enforced by the runtime before the tool runs — LANG-123).
  const allowed = checkPolicy(CODER_POLICY, {
    kind: "tool",
    agent: "coder",
    tool: "read_file",
    budget: 1_200,
  });
  assert.deepEqual(allowed, {
    allow: true,
    reason: 'tool "read_file" is allowed for agent "coder" by rule allow-tools:coder',
    ruleId: "allow-tools:coder",
  });

  // A denied tool is refused, and the decision carries the rule that refused it: `shell` is on
  // the policy's deny list (LANG-123: deny_tools).
  const denied = checkPolicy(CODER_POLICY, { kind: "tool", agent: "coder", tool: "shell" });
  assert.deepEqual(denied, {
    allow: false,
    reason: 'tool "shell" is denied for agent "coder" by rule deny-tools',
    ruleId: "deny-tools",
  });

  // A tool no rule allows is denied by default: the policy is an allow-list.
  const unlisted = checkPolicy(CODER_POLICY, { kind: "tool", agent: "coder", tool: "deploy" });
  assert.equal(unlisted.allow, false);
  assert.equal(unlisted.ruleId, "default-deny");
  assert.match(unlisted.reason, /no rule allows tool "deploy" for agent "coder"/);

  // A call over the budget cap is refused, with the cap named in the rule and in the reason.
  const overBudget = checkPolicy(CODER_POLICY, {
    kind: "tool",
    agent: "coder",
    tool: "summarize",
    budget: 4_001,
  });
  assert.equal(overBudget.allow, false);
  assert.equal(overBudget.ruleId, "max-budget-per-call");
  assert.equal(
    overBudget.reason,
    'budget 4001 exceeds the 4000-unit per-call cap for agent "coder" by rule max-budget-per-call',
  );
  // At the cap the same call passes: the cap is a ceiling, not a strict bound.
  assert.equal(
    checkPolicy(CODER_POLICY, { kind: "tool", agent: "coder", tool: "summarize", budget: 4_000 })
      .allow,
    true,
  );

  // An llm call is decided the same way: the model must be allow-listed, then fit the cap.
  assert.equal(
    checkPolicy(CODER_POLICY, { kind: "llm", agent: "coder", model: "small", budget: 2_000 }).allow,
    true,
  );
  assert.equal(
    checkPolicy(CODER_POLICY, { kind: "llm", agent: "coder", model: "small", budget: 9_000 })
      .ruleId,
    "max-budget-per-call",
  );
  assert.equal(
    checkPolicy(CODER_POLICY, { kind: "llm", agent: "coder", model: "large" }).ruleId,
    "default-deny",
  );

  // A file access is decided against the path allow list, the path deny list and the size cap.
  assert.equal(
    checkPolicy(CODER_POLICY, { kind: "file", agent: "coder", path: "/data/report.csv" }).allow,
    true,
  );
  assert.equal(
    checkPolicy(CODER_POLICY, { kind: "file", agent: "coder", path: "/data/secrets/key.txt" })
      .ruleId,
    "deny-paths",
  );
  assert.equal(
    checkPolicy(CODER_POLICY, { kind: "file", agent: "coder", path: "/etc/passwd" }).ruleId,
    "default-deny",
  );
  assert.equal(
    checkPolicy(CODER_POLICY, {
      kind: "file",
      agent: "coder",
      path: "/data/big.bin",
      bytes: 200_001,
    }).ruleId,
    "max-file-bytes",
  );

  // A denied tool call carries LANG-123's PolicyDenied event: terminal, with a reason, never
  // retried. An allowed one carries none.
  const event = policyDeniedEvent(denied, { kind: "tool", agent: "coder", tool: "shell" });
  assert.deepEqual(event, {
    event: "PolicyDenied",
    ruleId: "deny-tools",
    reason: 'tool "shell" is denied for agent "coder" by rule deny-tools',
    retryable: false,
    agent: "coder",
    kind: "tool",
    target: "shell",
  });
  assert.equal(
    policyDeniedEvent(allowed, { kind: "tool", agent: "coder", tool: "read_file" }),
    null,
  );
});

// ---- 2. the document ---------------------------------------------------------------------------

test("runtime: policy — the document: defaults, freezing and validation", () => {
  // The empty policy allows nothing at all: a tool, a model and a path are each denied by
  // default, with the rule named.
  const nothing = [
    checkPolicy(EMPTY_POLICY, { kind: "tool", agent: "coder", tool: "read_file" }),
    checkPolicy(EMPTY_POLICY, { kind: "llm", agent: "coder", model: "small" }),
    checkPolicy(EMPTY_POLICY, { kind: "file", agent: "coder", path: "/data/a.txt" }),
  ];
  for (const decision of nothing) {
    assert.equal(decision.allow, false);
    assert.equal(decision.ruleId, POLICY_RULE_IDS.defaultDeny);
    assert.match(decision.reason, /^no rule allows .* by rule default-deny$/);
  }
  assert.deepEqual(EMPTY_POLICY, {
    allowedTools: {},
    allowedModels: [],
    denyTools: [],
    allowedPaths: [],
    denyPaths: [],
    denyDomains: [],
    maxBudgetPerCall: null,
    maxFileBytes: null,
  });

  // policyDocument fills every absent field and freezes the document, its lists and its
  // per-agent tool lists: nothing a caller holds can be written through it.
  const source = { coder: ["read_file"] };
  const built = policyDocument({ id: "built", allowedTools: source, maxBudgetPerCall: 100 });
  assert.deepEqual(built.allowedModels, []);
  assert.deepEqual(built.denyTools, []);
  assert.equal(built.maxFileBytes, null);
  assert.equal(Object.isFrozen(built), true);
  assert.equal(Object.isFrozen(built.allowedModels), true);
  assert.equal(Object.isFrozen(built.allowedTools), true);
  assert.equal(Object.isFrozen(built.allowedTools?.["coder"]), true);
  source.coder.push("shell");
  assert.deepEqual(built.allowedTools?.["coder"], ["read_file"], "the built document is a copy");

  // validatePolicy answers [] for a document that can be enforced, and one problem per
  // malformed field otherwise.
  assert.deepEqual(validatePolicy({}), []);
  assert.deepEqual(validatePolicy(EMPTY_POLICY), []);
  const problems = validatePolicy({
    id: "  ",
    allowedTools: [] as unknown as Record<string, readonly string[]>,
    allowedModels: ["small", ""],
    denyTools: [7 as unknown as string],
    allowedPaths: ["read:"],
    denyPaths: ["/data"],
    denyDomains: [""],
    maxBudgetPerCall: -1,
    maxFileBytes: 1.5,
  });
  const joined = problems.join("\n");
  assert.match(joined, /policy\.id must be a non-empty string/);
  assert.match(joined, /policy\.allowedTools must be an object mapping an agent id/);
  assert.match(joined, /policy\.allowedModels\[1\] must be a non-empty string/);
  assert.match(joined, /policy\.denyTools\[0\] must be a non-empty string/);
  assert.match(joined, /policy\.allowedPaths\[0\] must name a path after its read:\/write: qualifier/);
  assert.match(joined, /policy\.denyDomains\[0\] must be a non-empty string/);
  assert.match(joined, /policy\.maxBudgetPerCall must be a positive number/);
  assert.match(joined, /policy\.maxFileBytes must be a positive whole number of bytes/);
  assert.equal(problems.length, 8);
  assert.deepEqual(validatePolicy(null as unknown as PolicyDocument), [
    "policy must be a document with at least one rule",
  ]);
  assert.match(
    validatePolicy({ allowedTools: { coder: "read_file" as unknown as readonly string[] } }).join(),
    /policy\.allowedTools\["coder"\] must be a list of tool names/,
  );

  // A malformed document throws rather than being enforced with a rule silently missing.
  assert.throws(
    () => policyDocument({ maxBudgetPerCall: 0 }),
    (error: unknown) => {
      assert.ok(error instanceof PolicyError);
      assert.equal(error.code, "POLICY-BAD-POLICY");
      assert.match(error.message, /^POLICY-BAD-POLICY: policy\.maxBudgetPerCall/);
      assert.match(error.fix, /positive numbers/);
      return true;
    },
  );

  // The rule ids and their helpers are stable.
  assert.equal(allowToolsRuleId("coder"), "allow-tools:coder");
  assert.equal(POLICY_RULE_IDS.denyTools, "deny-tools");
  assert.equal(POLICY_RULE_IDS.defaultDeny, "default-deny");
  assert.equal(Object.isFrozen(POLICY_RULE_IDS), true);
});

// ---- 3. the decision order ---------------------------------------------------------------------

test("runtime: policy — the deny list beats the allow list, the allow rule beats the caps", () => {
  // A tool on both lists is refused: the deny list is checked first (LANG-123's deny_tools).
  const bothLists = policy({
    allowedTools: { coder: ["read_file", "http_get"] },
    denyTools: ["read_file"],
    allowedPaths: ["/data"],
    denyPaths: ["/data"],
    denyDomains: ["evil.example"],
    allowedModels: ["small"],
    maxBudgetPerCall: 10,
    maxFileBytes: 10,
  });
  assert.equal(
    checkPolicy(bothLists, { kind: "tool", agent: "coder", tool: "read_file" }).ruleId,
    "deny-tools",
  );
  // A denied domain refuses an allowed tool, before the cap is looked at.
  assert.equal(
    checkPolicy(bothLists, {
      kind: "tool",
      agent: "coder",
      tool: "http_get",
      domain: "evil.example",
      budget: 9_999,
    }).ruleId,
    "deny-domains",
  );
  // A denied path refuses an allowed directory, before the size cap is looked at.
  assert.equal(
    checkPolicy(bothLists, { kind: "file", agent: "coder", path: "/data/a.txt", bytes: 9_999 })
      .ruleId,
    "deny-paths",
  );

  // A request no allow rule covers is refused by default, and the cap is not reached: the
  // default denial is the reason, not the spend.
  assert.equal(
    checkPolicy(bothLists, {
      kind: "tool",
      agent: "coder",
      tool: "deploy",
      domain: "api.example.com",
      budget: 9_999,
    }).ruleId,
    "default-deny",
  );
  assert.equal(
    checkPolicy(bothLists, { kind: "file", agent: "coder", path: "/etc/passwd", bytes: 9_999 })
      .ruleId,
    "default-deny",
  );
  assert.equal(
    checkPolicy(bothLists, { kind: "llm", agent: "coder", model: "large", budget: 9_999 }).ruleId,
    "default-deny",
  );

  // A request the allow rule covers but the cap refuses is refused by the cap.
  const allowedPolicy = policy({
    allowedTools: { coder: ["summarize"] },
    allowedModels: ["small"],
    allowedPaths: ["/data"],
    maxBudgetPerCall: 100,
    maxFileBytes: 100,
  });
  assert.equal(
    checkPolicy(allowedPolicy, { kind: "tool", agent: "coder", tool: "summarize", budget: 101 })
      .ruleId,
    "max-budget-per-call",
  );
  assert.equal(
    checkPolicy(allowedPolicy, { kind: "llm", agent: "coder", model: "small", budget: 101 }).ruleId,
    "max-budget-per-call",
  );
  assert.equal(
    checkPolicy(allowedPolicy, { kind: "file", agent: "coder", path: "/data/a.txt", bytes: 101 })
      .ruleId,
    "max-file-bytes",
  );

  // A domain that is not denied and a tool that is allow-listed pass.
  assert.deepEqual(
    checkPolicy(allowedPolicy, { kind: "tool", agent: "coder", tool: "summarize", budget: 100 }),
    {
      allow: true,
      reason: 'tool "summarize" is allowed for agent "coder" by rule allow-tools:coder',
      ruleId: "allow-tools:coder",
    },
  );
});

// ---- 4. the caps -------------------------------------------------------------------------------

test("runtime: policy — the caps: at the cap passes, over it is refused, undeclared spend is not measured", () => {
  const capped = policy({
    allowedTools: { coder: ["summarize"] },
    allowedModels: ["small"],
    allowedPaths: ["/data"],
    maxBudgetPerCall: 4_000,
    maxFileBytes: 200_000,
  });

  // The budget cap: the boundary passes, one unit over is refused, zero costs nothing.
  for (const budget of [0, 1, 3_999.5, 4_000]) {
    assert.equal(
      checkPolicy(capped, { kind: "tool", agent: "coder", tool: "summarize", budget }).allow,
      true,
      `budget ${budget} is within the cap`,
    );
  }
  for (const budget of [4_000.5, 4_001, 1_000_000]) {
    const decision = checkPolicy(capped, { kind: "tool", agent: "coder", tool: "summarize", budget });
    assert.equal(decision.allow, false, `budget ${budget} is over the cap`);
    assert.equal(decision.ruleId, "max-budget-per-call");
    assert.match(decision.reason, new RegExp(`^budget ${budget} exceeds the 4000-unit per-call cap`));
  }

  // A request that declares no budget is not measured against the cap — the cap is what the
  // caller says the call will spend, and this module estimates nothing.
  assert.equal(
    checkPolicy(capped, { kind: "tool", agent: "coder", tool: "summarize" }).allow,
    true,
  );
  assert.equal(checkPolicy(capped, { kind: "llm", agent: "coder", model: "small" }).allow, true);

  // A policy that states no cap refuses nothing on spend.
  const uncapped = policy({ allowedTools: { coder: ["summarize"] }, maxBudgetPerCall: null });
  assert.equal(
    checkPolicy(uncapped, { kind: "tool", agent: "coder", tool: "summarize", budget: 9_999_999 })
      .allow,
    true,
  );
  // A cap of `null` is the same as an absent cap.
  assert.deepEqual(policy({ maxBudgetPerCall: null }), policy({}));

  // The file-size cap (LANG-123: max_file_bytes): the boundary passes, one byte over is refused.
  for (const bytes of [0, 1, 199_999, 200_000]) {
    assert.equal(
      checkPolicy(capped, { kind: "file", agent: "coder", path: "/data/a.bin", bytes }).allow,
      true,
      `${bytes} bytes is within the cap`,
    );
  }
  for (const bytes of [200_001, 2_000_000]) {
    const decision = checkPolicy(capped, {
      kind: "file",
      agent: "coder",
      path: "/data/a.bin",
      bytes,
    });
    assert.equal(decision.allow, false);
    assert.equal(decision.ruleId, "max-file-bytes");
    assert.equal(
      decision.reason,
      `file of ${bytes} bytes exceeds the 200000-byte cap for agent "coder" by rule max-file-bytes`,
    );
  }
  assert.equal(
    checkPolicy(capped, { kind: "file", agent: "coder", path: "/data/a.bin" }).allow,
    true,
    "a file access that declares no size is not measured",
  );
});

// ---- 5. path patterns --------------------------------------------------------------------------

test("runtime: policy — path patterns: segments, directories, globs, .. and the read:/write: qualifier", () => {
  // An exact path, and the same path spelled with a relative path or a trailing slash.
  assert.equal(pathPatternMatches("/data/a.txt", "/data/a.txt"), true);
  assert.equal(pathPatternMatches("data/a.txt", "/data/a.txt"), true);
  assert.equal(pathPatternMatches("/data/a.txt/", "/data/a.txt"), true);
  assert.equal(pathPatternMatches("/data/a.txt", "/data/b.txt"), false);

  // A directory pattern covers everything under it, and nothing beside it.
  assert.equal(pathPatternMatches("/data", "/data/report.csv"), true);
  assert.equal(pathPatternMatches("/data", "/data/a/b/c.txt"), true);
  assert.equal(pathPatternMatches("/data", "/database/report.csv"), false);
  assert.equal(pathPatternMatches("/data", "/data"), true);
  // The root pattern covers every path.
  assert.equal(pathPatternMatches("/", "/anything/at/all.txt"), true);

  // `*` covers any characters inside one segment and does not cross a `/`.
  assert.equal(pathPatternMatches("/data/*.csv", "/data/report.csv"), true);
  assert.equal(pathPatternMatches("/data/*.csv", "/data/sub/report.csv"), false);
  assert.equal(pathPatternMatches("/data/rep*", "/data/report.csv"), true);
  assert.equal(pathPatternMatches("/data/*", "/data/report.csv"), true);
  // A `.` in a literal segment is a literal, not a regular-expression wildcard.
  assert.equal(pathPatternMatches("/data/a.txt", "/data/axtxt"), false);

  // `**` covers zero or more whole segments.
  assert.equal(pathPatternMatches("**/.env", "/.env"), true);
  assert.equal(pathPatternMatches("**/.env", "/app/.env"), true);
  assert.equal(pathPatternMatches("**/.env", "/srv/app/.env"), true);
  assert.equal(pathPatternMatches("**/.env", "/app/.env.local"), false);
  assert.equal(pathPatternMatches("/data/**/secrets", "/data/secrets"), true);
  assert.equal(pathPatternMatches("/data/**/secrets", "/data/a/b/secrets"), true);

  // A path is normalised before it is matched, so `..` cannot step out of an allow-listed
  // directory and a doubled slash or a `.` segment changes nothing.
  assert.equal(pathPatternMatches("/data", "/data/../etc/passwd"), false);
  assert.equal(pathPatternMatches("/data", "/data//./a.txt"), true);
  assert.equal(pathPatternMatches("/etc", "/data/../etc/passwd"), true);

  // The read:/write: qualifier (LANG-103: fs:read:/data does not allow writes).
  assert.equal(pathPatternMatches("read:/tmp/scratch", "/tmp/scratch/a.txt", "read"), true);
  assert.equal(pathPatternMatches("read:/tmp/scratch", "/tmp/scratch/a.txt", "write"), false);
  assert.equal(pathPatternMatches("write:/tmp/out", "/tmp/out/a.txt", "write"), true);
  assert.equal(pathPatternMatches("write:/tmp/out", "/tmp/out/a.txt", "read"), false);
  // A pattern with no qualifier covers both operations.
  assert.equal(pathPatternMatches("/data", "/data/a.txt", "write"), true);
  assert.equal(pathPatternMatches("/data", "/data/a.txt", "read"), true);
  // The default operation of a file access is a read.
  assert.equal(DEFAULT_FILE_OPERATION, "read");
  assert.equal(pathPatternMatches("read:/data", "/data/a.txt"), true);
  assert.equal(pathPatternMatches("write:/data", "/data/a.txt"), false);
  assert.deepEqual([...FILE_OPERATIONS], ["read", "write"]);

  // parsePathPattern splits the qualifier from the pattern and the pattern into segments.
  assert.deepEqual(parsePathPattern("read:/tmp/scratch"), {
    text: "read:/tmp/scratch",
    operation: "read",
    pattern: "/tmp/scratch",
    segments: ["tmp", "scratch"],
  });
  assert.deepEqual(parsePathPattern("**/.env"), {
    text: "**/.env",
    operation: null,
    pattern: "**/.env",
    segments: ["**", ".env"],
  });
  assert.deepEqual(parsePathPattern("/").segments, []);
});

// ---- 6. domain patterns ------------------------------------------------------------------------

test("runtime: policy — domain patterns: an exact host, a subdomain wildcard and *", () => {
  // An exact host, case-insensitively, with or without a trailing dot.
  assert.equal(domainMatches("evil.example", "evil.example"), true);
  assert.equal(domainMatches("evil.example", "EVIL.Example"), true);
  assert.equal(domainMatches("evil.example", "evil.example."), true);
  assert.equal(domainMatches("evil.example", "evil.example.com"), false);
  assert.equal(domainMatches("evil.example", "api.example.com"), false);

  // `*.host` covers its subdomains and not the bare host.
  assert.equal(domainMatches("*.tracker.example", "ads.tracker.example"), true);
  assert.equal(domainMatches("*.tracker.example", "a.b.tracker.example"), true);
  assert.equal(domainMatches("*.tracker.example", "tracker.example"), false);
  assert.equal(domainMatches("*.tracker.example", "notracker.example"), false);
  assert.equal(domainMatches("*.tracker.example", "tracker.example.evil"), false);

  // `*` covers any host, and an empty host is never covered.
  assert.equal(domainMatches("*", "anything.at.all"), true);
  assert.equal(domainMatches("*", ""), false);
  assert.equal(domainMatches("evil.example", ""), false);

  // A policy's deny list of domains refuses the tool call that names a denied host.
  const noTracker = policy({
    allowedTools: { coder: ["http_get"] },
    denyDomains: ["*.tracker.example"],
  });
  assert.equal(
    checkPolicy(noTracker, {
      kind: "tool",
      agent: "coder",
      tool: "http_get",
      domain: "ads.tracker.example",
    }).ruleId,
    "deny-domains",
  );
  assert.equal(
    checkPolicy(noTracker, {
      kind: "tool",
      agent: "coder",
      tool: "http_get",
      domain: "tracker.example",
    }).allow,
    true,
  );
  // A tool call that names no host is not asked about domains at all.
  assert.equal(checkPolicy(noTracker, { kind: "tool", agent: "coder", tool: "http_get" }).allow, true);
});

// ---- 7. requests and the errors ----------------------------------------------------------------

test("runtime: policy — requests are checked, and a malformed request or policy throws", () => {
  assert.deepEqual(validateRequest({ kind: "tool", agent: "coder", tool: "read_file" }), []);
  assert.deepEqual(
    validateRequest({ kind: "llm", agent: "coder", model: "small", budget: 0 }),
    [],
  );
  assert.deepEqual(
    validateRequest({ kind: "file", agent: "coder", path: "/data/a.txt", operation: "write" }),
    [],
  );

  const problems = validateRequest({
    kind: "tool",
    agent: "",
    tool: "",
    budget: -1,
    domain: "",
  } as unknown as PolicyRequest).join("\n");
  assert.match(problems, /request\.agent must be a non-empty agent id/);
  assert.match(problems, /request\.tool must be a non-empty tool name/);
  assert.match(problems, /request\.budget must be a non-negative number/);
  assert.match(problems, /request\.domain must be a non-empty host/);

  const fileProblems = validateRequest({
    kind: "file",
    agent: "coder",
    path: "",
    operation: "append",
    bytes: 1.5,
  } as unknown as PolicyRequest).join("\n");
  assert.match(fileProblems, /request\.path must be a non-empty path/);
  assert.match(fileProblems, /request\.operation must be read or write/);
  assert.match(fileProblems, /request\.bytes must be a whole number of bytes/);

  assert.deepEqual(validateRequest({ kind: "net", agent: "coder" } as unknown as PolicyRequest), [
    "request.kind must be tool, llm or file, got net",
  ]);
  assert.deepEqual(validateRequest(null as unknown as PolicyRequest), [
    "request must be an object with a kind of tool, llm or file",
  ]);
  assert.match(
    validateRequest({ kind: "llm", agent: "coder", model: "" } as PolicyRequest).join(),
    /request\.model must be a non-empty model id/,
  );

  // checkPolicy throws rather than guessing at a request or a policy it cannot read.
  assert.throws(
    () => checkPolicy(EMPTY_POLICY, { kind: "tool", agent: "", tool: "read_file" }),
    (error: unknown) => {
      assert.ok(error instanceof PolicyError);
      assert.equal(error.name, "PolicyError");
      assert.equal(error.code, "POLICY-BAD-REQUEST");
      assert.match(error.message, /^POLICY-BAD-REQUEST: request\.agent/);
      assert.match(error.fix, /kind tool, llm or file/);
      return true;
    },
  );
  assert.throws(
    () => checkPolicy({ denyTools: ["shell", ""] }, { kind: "tool", agent: "coder", tool: "ls" }),
    (error: unknown) => {
      assert.ok(error instanceof PolicyError);
      assert.equal(error.code, "POLICY-BAD-POLICY");
      assert.match(error.message, /policy\.denyTools\[1\]/);
      return true;
    },
  );
  // A policy document that is not an object is refused too.
  assert.throws(
    () => checkPolicy(null as unknown as PolicyDocument, { kind: "llm", agent: "a", model: "m" }),
    (error: unknown) => error instanceof PolicyError && error.code === "POLICY-BAD-POLICY",
  );
});

// ---- 8. PolicyDenied ---------------------------------------------------------------------------

test("runtime: policy — PolicyDenied carries the rule, the reason and the target, never retried", () => {
  // An allowed decision has no event.
  const allowed = checkPolicy(CODER_POLICY, { kind: "tool", agent: "coder", tool: "read_file" });
  assert.equal(allowed.allow, true);
  assert.equal(
    policyDeniedEvent(allowed, { kind: "tool", agent: "coder", tool: "read_file" }),
    null,
  );

  // One event per kind of request, each naming the target that was refused.
  const toolRequest: PolicyRequest = { kind: "tool", agent: "coder", tool: "shell" };
  const toolEvent = policyDeniedEvent(checkPolicy(CODER_POLICY, toolRequest), toolRequest);
  assert.deepEqual(toolEvent, {
    event: "PolicyDenied",
    ruleId: "deny-tools",
    reason: 'tool "shell" is denied for agent "coder" by rule deny-tools',
    retryable: false,
    agent: "coder",
    kind: "tool",
    target: "shell",
  });

  const llmRequest: PolicyRequest = { kind: "llm", agent: "coder", model: "large" };
  assert.deepEqual(policyDeniedEvent(checkPolicy(CODER_POLICY, llmRequest), llmRequest), {
    event: "PolicyDenied",
    ruleId: "default-deny",
    reason: 'no rule allows model "large" for agent "coder" by rule default-deny',
    retryable: false,
    agent: "coder",
    kind: "llm",
    target: "large",
  });

  const fileRequest: PolicyRequest = { kind: "file", agent: "coder", path: "/data/secrets/key.txt" };
  assert.deepEqual(policyDeniedEvent(checkPolicy(CODER_POLICY, fileRequest), fileRequest), {
    event: "PolicyDenied",
    ruleId: "deny-paths",
    reason: 'path "/data/secrets/key.txt" (read) is denied for agent "coder" by rule deny-paths',
    retryable: false,
    agent: "coder",
    kind: "file",
    target: "/data/secrets/key.txt",
  });

  // The event is frozen, so nothing downstream can rewrite a terminal event.
  assert.ok(toolEvent !== null);
  assert.equal(Object.isFrozen(toolEvent), true);

  // A decision renders as one line, allow or deny, with the rule at the end.
  assert.equal(
    renderPolicyDecision(allowed),
    'allow tool "read_file" is allowed for agent "coder" by rule allow-tools:coder',
  );
  assert.equal(
    renderPolicyDecision(checkPolicy(CODER_POLICY, toolRequest)),
    'deny tool "shell" is denied for agent "coder" by rule deny-tools',
  );
});

// ---- 9. purity and determinism -----------------------------------------------------------------

test("runtime: policy — purity and determinism: nothing is written and two runs agree", () => {
  const frozenPolicy = deepFreeze(
    policy({
      id: "frozen",
      allowedTools: { coder: ["read_file"] },
      allowedModels: ["small"],
      denyTools: ["shell"],
      allowedPaths: ["/data", "read:/tmp/scratch"],
      denyPaths: ["**/.env"],
      denyDomains: ["*.tracker.example"],
      maxBudgetPerCall: 100,
      maxFileBytes: 50,
    }),
  );
  const requests: readonly PolicyRequest[] = deepFreeze([
    { kind: "tool", agent: "coder", tool: "read_file", budget: 10 },
    { kind: "tool", agent: "coder", tool: "shell" },
    { kind: "llm", agent: "coder", model: "small" },
    { kind: "file", agent: "coder", path: "/data/a.txt" },
    { kind: "file", agent: "coder", path: "/data/a.txt", bytes: 51 },
    { kind: "tool", agent: "coder", tool: "http_get", domain: "ads.tracker.example" },
  ]);
  const before = JSON.stringify(frozenPolicy);

  // A frozen policy and frozen requests are decided without writing to either.
  const decisions = requests.map((request) => checkPolicy(frozenPolicy, request));
  assert.equal(JSON.stringify(frozenPolicy), before, "the policy is unchanged");
  assert.deepEqual(
    decisions.map((decision) => decision.ruleId),
    [
      "allow-tools:coder",
      "deny-tools",
      "allow-models",
      "allow-paths",
      "max-file-bytes",
      "deny-domains",
    ],
  );

  // The same request decided again gives the same decision, object for object, and the order
  // the requests are decided in changes nothing.
  const again = requests.map((request) => checkPolicy(frozenPolicy, request));
  assert.deepEqual(again, decisions);
  const reversed = [...requests].reverse().map((request) => checkPolicy(frozenPolicy, request));
  assert.deepEqual(reversed.reverse(), decisions);
  for (const decision of decisions) {
    assert.equal(Object.isFrozen(decision), true, "a decision is frozen");
    assert.equal(renderPolicyDecision(decision), renderPolicyDecision(decision));
  }

  // Two identical documents answer identically, and a decision is always three fields.
  const one = policy({ allowedTools: { coder: ["read_file"] } });
  const two = policy({ allowedTools: { coder: ["read_file"] } });
  assert.deepEqual(one, two);
  assert.deepEqual(
    checkPolicy(one, { kind: "tool", agent: "coder", tool: "read_file" }),
    checkPolicy(two, { kind: "tool", agent: "coder", tool: "read_file" }),
  );
  for (const decision of decisions) {
    assert.deepEqual(Object.keys(decision).sort(), ["allow", "reason", "ruleId"]);
    assert.equal(typeof decision.ruleId, "string");
    assert.ok(decision.ruleId.length > 0);
    assert.equal(typeof decision.reason, "string");
    assert.ok(decision.reason.length > 0);
  }
});

// ---- 10. the fixtures --------------------------------------------------------------------------

test("runtime: policy — the fixtures in tests/fixtures/runtime-policy match their recorded decisions", () => {
  const files = fixtures();
  assert.deepEqual(
    files.map((entry) => entry.file),
    [
      "wp-081.budget.json",
      "wp-081.domains.json",
      "wp-081.files.json",
      "wp-081.tools.json",
    ],
  );

  let cases = 0;
  let allowed = 0;
  let denied = 0;
  for (const { file, fixture } of files) {
    assert.ok(fixture.name.length > 0, `${file} names its case family`);
    assert.ok(fixture.note.length > 0, `${file} says what it records`);
    assert.ok(fixture.cases.length > 0, `${file} carries at least one case`);
    const document = policyDocument(fixture.policy);
    for (const fixtureCase of fixture.cases) {
      assert.ok(fixtureCase.note.length > 0, `${file} explains each case`);
      const decision = checkPolicy(document, fixtureCase.request);
      assert.deepEqual(decision, fixtureCase.expected, `${file}: ${fixtureCase.note}`);
      cases += 1;
      if (decision.allow) allowed += 1;
      else denied += 1;
    }
  }
  // Every fixture case is decided, and the set covers both answers and every rule family.
  assert.equal(cases, 27);
  assert.equal(allowed, 10);
  assert.equal(denied, 17);

  const ruleIds = new Set<string>();
  for (const { fixture } of files) {
    const document = policyDocument(fixture.policy);
    for (const fixtureCase of fixture.cases) {
      ruleIds.add(checkPolicy(document, fixtureCase.request).ruleId);
    }
  }
  for (const ruleId of [
    "deny-tools",
    "deny-domains",
    "deny-paths",
    "max-budget-per-call",
    "max-file-bytes",
    "allow-tools:coder",
    "allow-models",
    "allow-paths",
    "default-deny",
  ]) {
    assert.ok(ruleIds.has(ruleId), `the fixtures exercise the rule ${ruleId}`);
  }
});
