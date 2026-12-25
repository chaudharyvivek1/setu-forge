/** Setu compiler — runtime policy enforcement (WP-081).
 *
 * Plan: LANG-123 / `01-language/reference/guardrail.md` — `policy { deny_tools: [shell],
 * max_file_bytes: 200_000 }`; "policy states what an agent must not do. The runtime enforces it
 * before the tool runs"; "A violated policy stops the task and emits a PolicyDenied event; it is
 * not retried"; "A policy denial is a terminal event with a reason; it is never retried."
 * LANG-103 / `01-language/reference/capability.md` — "capabilities are least-privilege:
 * fs:read:/data does not allow writes". LANG-112 (agent blocks, the `tools` allow-list),
 * LANG-114 (tool bindings), LANG-117 (budget guards, a cap per call), LANG-120 (schema-typed
 * model calls, a `model` id per call), E9003 ("Tool is not in the allow-list"), E9011 ("Model
 * name is not in the model registry").
 * Work package: WP-081 (Runtime: policy enforcement).
 *
 * ## The model
 *
 * A policy is one plain, frozen document, `PolicyDocument`. Every field is optional; a field that
 * is absent is a rule that does not exist:
 *
 *     {
 *       id: "coder-default",                  // a name for the policy, carried through to logs
 *       allowedTools: { coder: ["read_file"] }, // agent -> the tools that agent may call
 *       allowedModels: ["small"],             // the model ids a call may name
 *       denyTools: ["shell"],                 // the tools no agent may call (LANG-123 deny_tools)
 *       allowedPaths: ["/data", "read:/tmp"], // the paths a file access may touch
 *       denyPaths: ["/data/secrets", "**\/.env"], // the paths no access may touch
 *       denyDomains: ["evil.example", "*.tracker.example"], // the hosts no call may reach
 *       maxBudgetPerCall: 4_000,              // the most one call may spend, in budget units
 *       maxFileBytes: 200_000,                // the largest file one access may touch
 *     }
 *
 * A request is one of three shapes — a tool call, an llm call or a file access:
 *
 *     { kind: "tool", agent, tool, domain?, budget? }
 *     { kind: "llm",  agent, model, budget? }
 *     { kind: "file", agent, path, operation?: "read" | "write", bytes? }
 *
 * `checkPolicy(policy, request)` answers `{ allow, reason, ruleId }`. It is a pure function of
 * its two arguments: it reads them, writes neither, keeps no state between calls and consults no
 * clock, no environment and no file. The same policy and the same request always give the same
 * decision, byte for byte.
 *
 * ## The decision order
 *
 * Every request is decided by the first rule that applies, in this order:
 *
 *   1. **the deny list** — an explicit denial always wins, whatever the allow list says:
 *        - a tool named in `denyTools` (rule `deny-tools`);
 *        - a tool call whose `domain` matches a pattern in `denyDomains` (rule `deny-domains`);
 *        - a file access whose `path` matches a pattern in `denyPaths` (rule `deny-paths`).
 *   2. **the allow rule** — the request is permitted only when a rule names it:
 *        - a tool call: the agent's entry in `allowedTools` names the tool
 *          (rule `allow-tools:<agent>`);
 *        - an llm call: `allowedModels` names the model (rule `allow-models`);
 *        - a file access: a pattern in `allowedPaths` covers the path for that operation
 *          (rule `allow-paths`).
 *      A request no allow rule covers is **denied by default** (rule `default-deny`) — the
 *      policy is an allow-list, not a block-list: an agent that is not named in `allowedTools`
 *      may call nothing, a model that is not in `allowedModels` may not be called, and a path
 *      that is not in `allowedPaths` may not be touched.
 *   3. **the caps** — the permitted call must fit the spend the policy allows:
 *        - a tool or llm call that declares a `budget` over `maxBudgetPerCall`
 *          (rule `max-budget-per-call`);
 *        - a file access that declares `bytes` over `maxFileBytes` (rule `max-file-bytes`).
 *
 * A request that declares no `budget` (or no `bytes`) is not measured against its cap: the cap
 * is a ceiling on what the caller says the call will spend, and this module cannot estimate a
 * spend it was not given. That is a stated gap, not an oversight — see "Gaps" below.
 *
 * `ruleId` is never null: every decision, allow or deny, names the rule that made it, and the
 * default denial names `default-deny`. `reason` is one line of plain text that says what was
 * asked for, who asked, and which rule decided it, so a denial is readable on its own in a log:
 *
 *     { allow: false, ruleId: "deny-tools",
 *       reason: 'tool "shell" is denied for agent "coder" by rule deny-tools' }
 *
 * ## Path patterns
 *
 * A path pattern is matched segment by segment against the path, both anchored at the start, so
 * `/data` and `data` name the same place. A segment may be written:
 *
 *   - literally — `data` matches the segment `data`, case-sensitively;
 *   - `*` — any characters inside one segment (`*.txt` matches `notes.txt`, not `a/b.txt`);
 *   - `**` — zero or more whole segments (`**\/.env` matches `/.env` and `/app/.env`).
 *
 * A pattern that names a directory covers everything under it: `allowedPaths: ["/data"]` allows
 * `/data/report.csv`, and `denyPaths: ["/etc"]` denies `/etc/passwd`. That is the same
 * prefix scope the capability check reads in `fs:read:/data` (LANG-103), so a policy and a
 * manifest capability spell a directory the same way. A path is normalised before it is
 * matched — `.`, `..`, a repeated `/` and a trailing `/` are resolved — so `/data/../etc/passwd`
 * is `/etc/passwd` and cannot step out of an allow-listed directory.
 *
 * A pattern may be qualified with the operation it covers, the way LANG-103 qualifies a
 * capability: `read:/tmp/scratch` allows reads under `/tmp/scratch` and no writes, and
 * `write:/tmp/out` the other way round. A pattern without a qualifier covers both operations.
 * A request that names no `operation` is a read (`DEFAULT_FILE_OPERATION`).
 *
 * ## Domain patterns
 *
 * A domain pattern is matched against the request's `domain`, both lowercased and with a
 * trailing dot removed: `evil.example` matches that host and no other; `*.tracker.example`
 * matches any subdomain of `tracker.example` (`ads.tracker.example`, `a.b.tracker.example`) and
 * not the bare `tracker.example`; `*` matches any host.
 *
 * ## PolicyDenied
 *
 * LANG-123 says a violated policy "emits a PolicyDenied event" and that the denial "is never
 * retried". `policyDeniedEvent(decision, request)` answers that event — `null` when the decision
 * allows, and otherwise a frozen record carrying `event: "PolicyDenied"`, the `ruleId`, the
 * `reason`, the `agent`, the `kind`, the `target` (the tool name, the model id or the path) and
 * `retryable: false`. `renderPolicyDecision(decision)` renders one decision as one line.
 *
 * ## Errors
 *
 * A malformed policy document or a malformed request is a programming error in the code that
 * built it, not a run-time outcome, so `checkPolicy` and `policyDocument` throw `PolicyError`
 * with a stable code (`POLICY-BAD-POLICY`, `POLICY-BAD-REQUEST`) and the fix. The wording
 * follows docs/diagnostics/style-guide.md — what was seen, then what to write instead. These
 * codes are this module's own family, like `RUNTIME-*` in the scheduler, not the compiler's
 * `E`-code catalogue.
 *
 * ## Gaps
 *
 *   - `budget` and `bytes` are what the caller declares; a request that declares neither is not
 *     measured against a cap. The runtime that owns the call is what knows its cost.
 *   - Only tools have a deny list (`denyTools`); there is no `denyModels`, because the plan's
 *     `policy` example names a deny list for tools only and `allowedModels` already denies
 *     everything it does not name.
 *   - A file access has no `domain` and a tool call has no `path`; the three request shapes are
 *     the whole of what a policy can be asked about today.
 *   - This module decides; it does not run the tool, stop the task or write the trace. The
 *     caller acts on `allow` (and on the PolicyDenied event) — the scheduler that stops the task
 *     is `src/runtime/scheduler.ts`, which this package does not edit.
 *   - A policy is not read from Setu source here: the `policy { ... }` block of LANG-123 is
 *     lowered by the compiler's own pass, and this module is the enforcement side it lowers to.
 *
 *     const policy = policyDocument({
 *       allowedTools: { coder: ["read_file"] },
 *       denyTools: ["shell"],
 *       maxBudgetPerCall: 4_000,
 *     });
 *     checkPolicy(policy, { kind: "tool", agent: "coder", tool: "read_file", budget: 1_200 });
 *     // { allow: true, reason: '...', ruleId: "allow-tools:coder" }
 *     checkPolicy(policy, { kind: "tool", agent: "coder", tool: "shell" });
 *     // { allow: false, reason: '...', ruleId: "deny-tools" }
 */

/** One file operation a path pattern or a file access request may name. */
export type FileOperation = "read" | "write";

/** The operation a file access request names when it names none: a read. */
export const DEFAULT_FILE_OPERATION: FileOperation = "read";

/** The two operations, in the order every list of them is written. */
export const FILE_OPERATIONS: readonly FileOperation[] = ["read", "write"];

/** The stable ids of the rules a policy document states. `allow-tools` is qualified with the
 *  agent it names (`allow-tools:coder`), so two agents' allow lists are told apart in a log. */
export const POLICY_RULE_IDS = Object.freeze({
  /** A tool named in `denyTools`. */
  denyTools: "deny-tools",
  /** A file path matching `denyPaths`. */
  denyPaths: "deny-paths",
  /** A domain matching `denyDomains`. */
  denyDomains: "deny-domains",
  /** A call whose declared budget is over `maxBudgetPerCall`. */
  maxBudgetPerCall: "max-budget-per-call",
  /** A file access whose declared size is over `maxFileBytes`. */
  maxFileBytes: "max-file-bytes",
  /** The base id of the per-agent allow list; the full id is `allow-tools:<agent>`. */
  allowTools: "allow-tools",
  /** The model allow list `allowedModels`. */
  allowModels: "allow-models",
  /** The path allow list `allowedPaths`. */
  allowPaths: "allow-paths",
  /** No rule allowed the request. */
  defaultDeny: "default-deny",
} as const);

/** The rule id of one agent's tool allow list: `allow-tools:coder`. */
export function allowToolsRuleId(agent: string): string {
  return `${POLICY_RULE_IDS.allowTools}:${agent}`;
}

/** The policy document: what an agent may do, what it may never do, and what one call may
 *  spend. Every field is optional; an absent field is a rule that does not exist. */
export interface PolicyDocument {
  /** A name for the policy, carried through to logs and reports. */
  readonly id?: string;
  /** The tools each agent may call: agent id -> tool names. An agent that is not named here may
   *  call nothing. */
  readonly allowedTools?: Readonly<Record<string, readonly string[]>>;
  /** The model ids an llm call may name. A model that is not named here may not be called. */
  readonly allowedModels?: readonly string[];
  /** The tools no agent may call (LANG-123: `deny_tools`). A deny beats any allow. */
  readonly denyTools?: readonly string[];
  /** The paths a file access may touch, each optionally qualified `read:` or `write:`. A path
   *  that no pattern here covers may not be touched. */
  readonly allowedPaths?: readonly string[];
  /** The paths no file access may touch, each optionally qualified `read:` or `write:`. A deny
   *  beats any allow. */
  readonly denyPaths?: readonly string[];
  /** The hosts no tool call may reach: an exact host, `*.example.com` for its subdomains, or
   *  `*` for any host. */
  readonly denyDomains?: readonly string[];
  /** The most one tool or llm call may spend, in budget units (tokens). `null` or absent means
   *  the policy states no per-call cap. */
  readonly maxBudgetPerCall?: number | null;
  /** The largest file one access may touch, in bytes (LANG-123: `max_file_bytes`). `null` or
   *  absent means the policy states no file-size cap. */
  readonly maxFileBytes?: number | null;
}

/** A request to call one tool. `domain` is the host the tool would reach when it makes a network
 *  call; `budget` is the budget units the call would spend, when the caller knows them. */
export interface ToolCallRequest {
  readonly kind: "tool";
  readonly agent: string;
  readonly tool: string;
  readonly domain?: string;
  readonly budget?: number;
}

/** A request to call one model. `budget` is the budget units the call would spend, when the
 *  caller knows them. */
export interface LlmCallRequest {
  readonly kind: "llm";
  readonly agent: string;
  readonly model: string;
  readonly budget?: number;
}

/** A request to touch one file. `operation` defaults to `"read"`; `bytes` is the size of the
 *  file, when the caller knows it. */
export interface FileAccessRequest {
  readonly kind: "file";
  readonly agent: string;
  readonly path: string;
  readonly operation?: FileOperation;
  readonly bytes?: number;
}

/** What a policy is asked about: a tool call, an llm call or a file access. */
export type PolicyRequest = ToolCallRequest | LlmCallRequest | FileAccessRequest;

/** What a policy is about: a tool, a model or a file. */
export type PolicyRequestKind = PolicyRequest["kind"];

/** The answer: may the request proceed, why, and which rule decided. `ruleId` is never null —
 *  the denial of a request no rule allows names `default-deny`. */
export interface PolicyDecision {
  readonly allow: boolean;
  readonly reason: string;
  readonly ruleId: string;
}

/** LANG-123's PolicyDenied event: a terminal event with a reason, never retried. */
export interface PolicyDeniedEvent {
  readonly event: "PolicyDenied";
  readonly ruleId: string;
  readonly reason: string;
  /** LANG-123: a policy denial "is never retried". Always `false`. */
  readonly retryable: false;
  readonly agent: string;
  readonly kind: PolicyRequestKind;
  /** The tool name, the model id or the path that was asked for. */
  readonly target: string;
}

/** A policy document or a request that cannot be used, carrying a stable code and the fix. */
export class PolicyError extends Error {
  /** The stable code: `POLICY-BAD-POLICY`, `POLICY-BAD-REQUEST`. */
  readonly code: string;
  /** The fix: what to pass instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string) {
    super(`${code}: ${message} (fix: ${fix})`);
    this.name = "PolicyError";
    this.code = code;
    this.fix = fix;
  }
}

// ---- the policy document ----------------------------------------------------------------------

/** The problems with a policy document: `[]` when it can be enforced. */
export function validatePolicy(policy: PolicyDocument): readonly string[] {
  const problems: string[] = [];
  if (typeof policy !== "object" || policy === null || Array.isArray(policy)) {
    return ["policy must be a document with at least one rule"];
  }
  const id: unknown = policy.id;
  if (id !== undefined && (typeof id !== "string" || id.trim().length === 0)) {
    problems.push(`policy.id must be a non-empty string, got ${String(id)}`);
  }
  for (const field of ["allowedModels", "denyTools"] as const) {
    problems.push(...validateStringList(field, policy[field]));
  }
  for (const field of ["allowedPaths", "denyPaths"] as const) {
    for (const problem of validateStringList(field, policy[field])) problems.push(problem);
    const patterns = policy[field];
    if (Array.isArray(patterns)) {
      for (const [index, text] of patterns.entries()) {
        if (typeof text !== "string") continue;
        if (parsePathPattern(text).pattern.trim().length === 0) {
          problems.push(`policy.${field}[${index}] must name a path after its read:/write: qualifier`);
        }
      }
    }
  }
  problems.push(...validateStringList("denyDomains", policy.denyDomains));
  const allowedTools: unknown = policy.allowedTools;
  if (allowedTools !== undefined) {
    if (typeof allowedTools !== "object" || allowedTools === null || Array.isArray(allowedTools)) {
      problems.push("policy.allowedTools must be an object mapping an agent id to a list of tool names");
    } else {
      for (const [agent, tools] of Object.entries(allowedTools as Record<string, unknown>)) {
        if (agent.trim().length === 0) {
          problems.push("policy.allowedTools has an empty agent id");
        }
        if (!Array.isArray(tools)) {
          problems.push(`policy.allowedTools["${agent}"] must be a list of tool names`);
          continue;
        }
        for (const [index, tool] of tools.entries()) {
          if (typeof tool !== "string" || tool.trim().length === 0) {
            problems.push(`policy.allowedTools["${agent}"][${index}] must be a non-empty tool name`);
          }
        }
      }
    }
  }
  const budget: unknown = policy.maxBudgetPerCall;
  if (budget !== undefined && budget !== null) {
    if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) {
      problems.push(`policy.maxBudgetPerCall must be a positive number, got ${String(budget)}`);
    }
  }
  const bytes: unknown = policy.maxFileBytes;
  if (bytes !== undefined && bytes !== null) {
    if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes <= 0) {
      problems.push(`policy.maxFileBytes must be a positive whole number of bytes, got ${String(bytes)}`);
    }
  }
  return problems;
}

/** The problems with one optional list of strings. */
function validateStringList(field: string, value: readonly string[] | undefined): readonly string[] {
  const problems: string[] = [];
  if (value === undefined) return problems;
  if (!Array.isArray(value)) {
    return [`policy.${field} must be a list of strings`];
  }
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      problems.push(`policy.${field}[${index}] must be a non-empty string`);
    }
  }
  return problems;
}

/** The fix every policy-document error carries. */
const POLICY_FIX =
  "pass a policy document whose tools, models, paths and domains are lists of non-empty strings "
  + "and whose caps are positive numbers";

/** Build a policy document from a spec: validate it, fill every absent field, freeze the whole
 *  document, and answer it. A malformed document throws `PolicyError` rather than being enforced
 *  with a rule silently missing. */
export function policyDocument(spec: PolicyDocument): PolicyDocument {
  const problems = validatePolicy(spec);
  const first = problems[0];
  if (first !== undefined) {
    throw new PolicyError("POLICY-BAD-POLICY", first, POLICY_FIX);
  }
  const allowedTools: Record<string, readonly string[]> = {};
  for (const [agent, tools] of Object.entries(spec.allowedTools ?? {})) {
    allowedTools[agent] = Object.freeze([...tools]);
  }
  const document: PolicyDocument = Object.freeze({
    allowedTools: Object.freeze(allowedTools),
    allowedModels: freezeList(spec.allowedModels ?? []),
    denyTools: freezeList(spec.denyTools ?? []),
    allowedPaths: freezeList(spec.allowedPaths ?? []),
    denyPaths: freezeList(spec.denyPaths ?? []),
    denyDomains: freezeList(spec.denyDomains ?? []),
    maxBudgetPerCall: spec.maxBudgetPerCall ?? null,
    maxFileBytes: spec.maxFileBytes ?? null,
    ...(spec.id === undefined ? {} : { id: spec.id }),
  });
  return document;
}

/** The policy that allows nothing: every request is denied by `default-deny`. It is what
 *  `policyDocument({})` answers. */
export const EMPTY_POLICY: PolicyDocument = policyDocument({});

/** A frozen copy of a list of strings. */
function freezeList(values: readonly string[]): readonly string[] {
  return Object.freeze([...values]);
}

// ---- path and domain patterns ------------------------------------------------------------------

/** One path pattern, parsed: the operation it covers (or `null` for both) and its segments. */
export interface PathPattern {
  /** The pattern as written. */
  readonly text: string;
  /** The operation the pattern is qualified with, or `null` when it covers both. */
  readonly operation: FileOperation | null;
  /** The pattern after the qualifier, as written. */
  readonly pattern: string;
  /** The normalised segments of the pattern: `["data", "**", "*.csv"]`. */
  readonly segments: readonly string[];
}

/** Parse one path pattern: an optional `read:` or `write:` qualifier, then a path whose segments
 *  may carry `*` and `**`. */
export function parsePathPattern(text: string): PathPattern {
  let operation: FileOperation | null = null;
  let pattern = text;
  for (const candidate of FILE_OPERATIONS) {
    const prefix = `${candidate}:`;
    if (text.startsWith(prefix)) {
      operation = candidate;
      pattern = text.slice(prefix.length);
      break;
    }
  }
  return { text, operation, pattern, segments: pathSegments(pattern) };
}

/** Normalise a path into its segments: `/data/../etc//passwd/` is `["etc", "passwd"]`. A `.`
 *  segment is dropped, a `..` segment pops the one before it, and a leading or trailing `/` adds
 *  nothing — so the comparison is anchored at the start and a path cannot step out of a
 *  directory an allow list names. */
function pathSegments(path: string): readonly string[] {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment.length === 0 || segment === ".") continue;
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return segments;
}

/** True when one pattern segment covers one path segment: `*` covers any characters inside the
 *  segment, every other character is literal. */
function segmentMatches(pattern: string, segment: string): boolean {
  if (pattern === "*") return true;
  if (!pattern.includes("*")) return pattern === segment;
  const parts = pattern.split("*").map(escapeRegExp);
  return new RegExp(`^${parts.join(".*")}$`).test(segment);
}

/** Escape one literal piece of a pattern segment for a regular expression. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `pattern` covers `path`: every pattern segment is consumed against the start of the
 *  path, `**` consuming zero or more whole segments, and a path that continues past the last
 *  pattern segment is inside the directory the pattern names. */
function segmentsCover(pattern: readonly string[], path: readonly string[]): boolean {
  const step = (pi: number, si: number): boolean => {
    if (pi === pattern.length) return true;
    const segment = pattern[pi];
    if (segment === undefined) return true;
    if (segment === "**") {
      for (let next = si; next <= path.length; next += 1) {
        if (step(pi + 1, next)) return true;
      }
      return false;
    }
    const candidate = path[si];
    if (candidate === undefined) return false;
    if (!segmentMatches(segment, candidate)) return false;
    return step(pi + 1, si + 1);
  };
  return step(0, 0);
}

/** True when the pattern covers the path for the operation: the operation matches the pattern's
 *  qualifier (or the pattern has none) and the segments cover the path. */
export function pathPatternMatches(
  pattern: string,
  path: string,
  operation: FileOperation = DEFAULT_FILE_OPERATION,
): boolean {
  const parsed = parsePathPattern(pattern);
  if (parsed.operation !== null && parsed.operation !== operation) return false;
  return segmentsCover(parsed.segments, pathSegments(path));
}

/** True when a domain pattern covers a host: the exact host, `*.example.com` for its subdomains
 *  (not the bare `example.com`), or `*` for any host. Both sides are lowercased and a trailing
 *  dot is removed. */
export function domainMatches(pattern: string, host: string): boolean {
  const want = normalizeHost(pattern);
  const got = normalizeHost(host);
  if (got.length === 0) return false;
  if (want === "*") return true;
  if (want.startsWith("*.")) {
    const base = want.slice(2);
    return base.length > 0 && got.endsWith(`.${base}`);
  }
  return want === got;
}

/** A host as compared: trimmed, lowercased, without a trailing dot. */
function normalizeHost(host: string): string {
  let text = host.trim().toLowerCase();
  while (text.endsWith(".")) text = text.slice(0, -1);
  return text;
}

// ---- the request -------------------------------------------------------------------------------

/** The problems with a request: `[]` when `checkPolicy` can decide it. */
export function validateRequest(request: PolicyRequest): readonly string[] {
  const problems: string[] = [];
  if (typeof request !== "object" || request === null) {
    return ["request must be an object with a kind of tool, llm or file"];
  }
  const kind: unknown = request.kind;
  if (kind !== "tool" && kind !== "llm" && kind !== "file") {
    return [`request.kind must be tool, llm or file, got ${String(kind)}`];
  }
  if (typeof request.agent !== "string" || request.agent.trim().length === 0) {
    problems.push("request.agent must be a non-empty agent id");
  }
  if (request.kind === "tool") {
    if (typeof request.tool !== "string" || request.tool.trim().length === 0) {
      problems.push("request.tool must be a non-empty tool name");
    }
    problems.push(...validateBudget(request.budget));
    if (request.domain !== undefined && request.domain.trim().length === 0) {
      problems.push("request.domain must be a non-empty host when it is given");
    }
  } else if (request.kind === "llm") {
    if (typeof request.model !== "string" || request.model.trim().length === 0) {
      problems.push("request.model must be a non-empty model id");
    }
    problems.push(...validateBudget(request.budget));
  } else {
    if (typeof request.path !== "string" || request.path.trim().length === 0) {
      problems.push("request.path must be a non-empty path");
    }
    if (request.operation !== undefined && !FILE_OPERATIONS.includes(request.operation)) {
      problems.push(`request.operation must be read or write, got ${String(request.operation)}`);
    }
    const bytes: unknown = request.bytes;
    if (bytes !== undefined && (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0)) {
      problems.push(`request.bytes must be a whole number of bytes, got ${String(bytes)}`);
    }
  }
  return problems;
}

/** The problems with a request's declared budget: `[]` when it is absent or a non-negative
 *  number. */
function validateBudget(budget: number | undefined): readonly string[] {
  if (budget === undefined) return [];
  if (typeof budget !== "number" || !Number.isFinite(budget) || budget < 0) {
    return [`request.budget must be a non-negative number, got ${String(budget)}`];
  }
  return [];
}

// ---- the decision ------------------------------------------------------------------------------

/** A reason with its rule appended, so a denial reads as a rule on its own in a log. */
function withRule(text: string, ruleId: string): string {
  return `${text} by rule ${ruleId}`;
}

/** An allowing decision. */
function allowBy(ruleId: string, text: string): PolicyDecision {
  return Object.freeze({ allow: true, reason: withRule(text, ruleId), ruleId });
}

/** A refusing decision. */
function denyBy(ruleId: string, text: string): PolicyDecision {
  return Object.freeze({ allow: false, reason: withRule(text, ruleId), ruleId });
}

/** True when any pattern in `patterns` covers the path for the operation. */
function anyPathMatches(
  patterns: readonly string[],
  path: string,
  operation: FileOperation,
): boolean {
  return patterns.some((pattern) => pathPatternMatches(pattern, path, operation));
}

/** True when any pattern in `patterns` covers the host. */
function anyDomainMatches(patterns: readonly string[], host: string): boolean {
  return patterns.some((pattern) => domainMatches(pattern, host));
}

/** The allow list of one agent, or `[]` when the policy names no tools for it. */
function allowedToolsOf(policy: PolicyDocument, agent: string): readonly string[] {
  const allowed = policy.allowedTools?.[agent];
  return allowed ?? [];
}

/** The per-call budget cap, or `null` when the policy states none. */
function budgetCapOf(policy: PolicyDocument): number | null {
  return policy.maxBudgetPerCall ?? null;
}

/** The file-size cap, or `null` when the policy states none. */
function fileBytesCapOf(policy: PolicyDocument): number | null {
  return policy.maxFileBytes ?? null;
}

/** Decide one request under one policy: `{ allow, reason, ruleId }`.
 *
 *  The rules apply in the order the module comment sets out — the deny list, then the allow
 *  rule, then the caps — and the first one that applies decides. A request no allow rule covers
 *  is denied by `default-deny`. The function is pure: it reads its two arguments, writes neither
 *  and keeps no state between calls. A malformed policy or request throws `PolicyError`. */
export function checkPolicy(policy: PolicyDocument, request: PolicyRequest): PolicyDecision {
  const policyProblem = validatePolicy(policy)[0];
  if (policyProblem !== undefined) {
    throw new PolicyError("POLICY-BAD-POLICY", policyProblem, POLICY_FIX);
  }
  const requestProblem = validateRequest(request)[0];
  if (requestProblem !== undefined) {
    throw new PolicyError(
      "POLICY-BAD-REQUEST",
      requestProblem,
      "pass checkPolicy a request of kind tool, llm or file with a non-empty agent and target",
    );
  }

  const denyTools = policy.denyTools ?? [];
  const denyDomains = policy.denyDomains ?? [];
  const denyPaths = policy.denyPaths ?? [];
  const allowedModels = policy.allowedModels ?? [];
  const allowedPaths = policy.allowedPaths ?? [];
  const budgetCap = budgetCapOf(policy);
  const bytesCap = fileBytesCapOf(policy);

  if (request.kind === "tool") {
    const agent = request.agent;
    const tool = request.tool;
    // 1. the deny list.
    if (denyTools.includes(tool)) {
      return denyBy(
        POLICY_RULE_IDS.denyTools,
        `tool "${tool}" is denied for agent "${agent}"`,
      );
    }
    if (request.domain !== undefined && anyDomainMatches(denyDomains, request.domain)) {
      return denyBy(
        POLICY_RULE_IDS.denyDomains,
        `domain "${request.domain}" is denied for agent "${agent}"`,
      );
    }
    // 2. the allow rule.
    const allowRule = allowToolsRuleId(agent);
    if (!allowedToolsOf(policy, agent).includes(tool)) {
      return denyBy(
        POLICY_RULE_IDS.defaultDeny,
        `no rule allows tool "${tool}" for agent "${agent}"`,
      );
    }
    // 3. the cap.
    if (budgetCap !== null && request.budget !== undefined && request.budget > budgetCap) {
      return denyBy(
        POLICY_RULE_IDS.maxBudgetPerCall,
        `budget ${request.budget} exceeds the ${budgetCap}-unit per-call cap for agent "${agent}"`,
      );
    }
    return allowBy(allowRule, `tool "${tool}" is allowed for agent "${agent}"`);
  }

  if (request.kind === "llm") {
    const agent = request.agent;
    const model = request.model;
    // 1. the deny list: the policy states none for models.
    // 2. the allow rule.
    if (!allowedModels.includes(model)) {
      return denyBy(
        POLICY_RULE_IDS.defaultDeny,
        `no rule allows model "${model}" for agent "${agent}"`,
      );
    }
    // 3. the cap.
    if (budgetCap !== null && request.budget !== undefined && request.budget > budgetCap) {
      return denyBy(
        POLICY_RULE_IDS.maxBudgetPerCall,
        `budget ${request.budget} exceeds the ${budgetCap}-unit per-call cap for agent "${agent}"`,
      );
    }
    return allowBy(POLICY_RULE_IDS.allowModels, `model "${model}" is allowed for agent "${agent}"`);
  }

  const agent = request.agent;
  const path = request.path;
  const operation: FileOperation = request.operation ?? DEFAULT_FILE_OPERATION;
  // 1. the deny list.
  if (anyPathMatches(denyPaths, path, operation)) {
    return denyBy(
      POLICY_RULE_IDS.denyPaths,
      `path "${path}" (${operation}) is denied for agent "${agent}"`,
    );
  }
  // 2. the allow rule.
  if (!anyPathMatches(allowedPaths, path, operation)) {
    return denyBy(
      POLICY_RULE_IDS.defaultDeny,
      `no rule allows path "${path}" (${operation}) for agent "${agent}"`,
    );
  }
  // 3. the cap.
  if (bytesCap !== null && request.bytes !== undefined && request.bytes > bytesCap) {
    return denyBy(
      POLICY_RULE_IDS.maxFileBytes,
      `file of ${request.bytes} bytes exceeds the ${bytesCap}-byte cap for agent "${agent}"`,
    );
  }
  return allowBy(
    POLICY_RULE_IDS.allowPaths,
    `path "${path}" (${operation}) is allowed for agent "${agent}"`,
  );
}

/** LANG-123's PolicyDenied event for a refusing decision, or `null` when the decision allows.
 *  The event is frozen and carries `retryable: false`: "a policy denial is a terminal event with
 *  a reason; it is never retried". */
export function policyDeniedEvent(
  decision: PolicyDecision,
  request: PolicyRequest,
): PolicyDeniedEvent | null {
  if (decision.allow) return null;
  const target =
    request.kind === "tool"
      ? request.tool
      : request.kind === "llm"
        ? request.model
        : request.path;
  return Object.freeze({
    event: "PolicyDenied",
    ruleId: decision.ruleId,
    reason: decision.reason,
    retryable: false,
    agent: request.agent,
    kind: request.kind,
    target,
  });
}

/** One decision as one line of text: `allow ...` or `deny ...`, then the rule that decided. */
export function renderPolicyDecision(decision: PolicyDecision): string {
  return `${decision.allow ? "allow" : "deny"} ${decision.reason}`;
}
