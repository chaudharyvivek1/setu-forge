/** Setu Forge — the fleet duplicate-work detector (WP-138, "Fleet: duplicate work detector (two
 *  agents, one file)").
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md` — "The fleet has three levels. One
 * orchestrator plans and assigns. Group leads own a folder of the documentation set or a stage
 * of the compiler. Unit owners own exactly one document, one pass, one diagnostic code or one
 * backend" and "The rule that keeps it manageable: a unit owner has one job, one input and one
 * typed output. It does not plan and it does not change scope; a scope change is a handoff to
 * the orchestrator." and "The fleet is generated from the same data as the documents: a
 * document without an owner is a build failure, and an agent that owns two documents is a
 * registry error." `docs/setu-plan/05-agents/fleet-registry-agent.md` (AGT-0103) is the agent
 * that owns the registry this module reads: "Owns the agent registry generated from the
 * document data."
 *
 * `process/fleet/registry.ts` (WP-133) answers what the fleet *is*. This module answers what the
 * fleet is *doing right now*, and what it is doing twice. A **claim** is one agent saying "these
 * files are mine for this step, at this time":
 *
 *     { agentId: "AGT-1001", files: ["src/frontend/lexer.ts"], step: "add the string literal", at: "2026-01-01T00:00:00Z" }
 *
 * `step` and `at` are what the agent is doing and when it started; they are carried into the
 * report so a reader can tell two agents apart, and they never decide anything — the file does.
 * The registry says who may touch a file; the claims say who is touching it. When two agents
 * claim one file, the work is duplicated: one of the two is doing a job that is already being
 * done, and the plan's "one job, one input and one typed output" is broken.
 *
 * The detector answers four questions:
 *
 *   1. **the file overlap** — a normalised path that two or more distinct agents claim
 *      (`overlaps`, one record per file, sorted by path). `agents` are the claimant ids, sorted;
 *      `claimants` carry each claim's `step` and `at`; `paths` are the spellings actually
 *      claimed; `size` is how many agents claim the file. Two spellings of one path are one
 *      file: `./src/a.ts`, `src//a.ts`, `src/a.ts` and `src/b/../a.ts` all normalise to
 *      `src/a.ts` (`normalizeWorkPath`), so an overlap on the normalised path is reported even
 *      when neither agent wrote the path the other wrote;
 *   2. **the agent pair** — the same answer from the other side: the two agents and every file
 *      they both claim (`pairs`, sorted by the two ids). `size` is the number of files they
 *      share — the overlap size of that pair. A pair exists only for two distinct agents, and
 *      only when they share at least one file;
 *   3. **two agents with the same doc** — two or more registry agents whose `doc` is one page
 *      (`duplicateDocs`, sorted by path). The plan calls that a registry error: "an agent that
 *      owns two documents is a registry error", read from the document's side. The registry
 *      validator does not refuse it (two ids, one `doc`, is a shape the file alone allows), so
 *      the detector reports it here;
 *   4. **a claim on a file no agent owns** — a claimed path that no registry agent names as its
 *      `doc` and that the caller does not list in `options.ownedPaths` (`unownedClaims`, sorted
 *      by path). A claim is not a right to the file: the owner check (WP-136) is where ownership
 *      is decided, and this list is the claim that has no owner behind it. An agent id that the
 *      registry does not have is reported as `unknownAgents` — it claims files, but it is not
 *      one of the fleet.
 *
 * `ok` is true when there is no overlap, no duplicate doc, no unowned claim and no unknown
 * agent. Every list is sorted, so the report of the same registry and the same set of claims is
 * the same report whatever order the claims were read in: nothing here reads the filesystem,
 * nothing depends on insertion order, and the detector takes the registry or the claims it is
 * given.
 */

import type { FleetRegistry } from "./registry.js";

/** One agent's claim on the files it is working on: the unit this detector reads.
 *
 *  `files` are repo-relative paths as the agent wrote them — normalised by `normalizeWorkPath`
 *  before they are compared, so two spellings of one path are one file. `step` is what the agent
 *  is doing with them and `at` is when the claim was made; both are carried into the report and
 *  neither decides a finding. A claim with an empty `agentId` is ignored: it names nobody. */
export interface WorkClaim {
  readonly agentId: string;
  readonly files: readonly string[];
  /** What the agent is doing with the files: the step of its work package. Optional. */
  readonly step?: string;
  /** When the claim was made, as the caller writes time (an ISO instant, a run id). Optional. */
  readonly at?: string;
}

/** What `detectDuplicateWork` reads besides the registry and the claims. */
export interface DuplicateWorkOptions {
  /** Paths that are owned although no registry agent names them as its `doc` — the owners the
   *  owner check (WP-136) reads from the `**Owner:**` field of a page's own front matter. They
   *  are normalised like a claim path, so a claimed `docs/setu-plan/05-agents/../INDEX.md` is
   *  owned when `docs/setu-plan/INDEX.md` is listed. A registry `doc` path is always owned and
   *  needs no entry here. */
  readonly ownedPaths?: readonly string[];
}

/** One agent's claim on one file, as the report carries it: the agent, its step and its time. */
export interface OverlapClaim {
  readonly agentId: string;
  /** The claim's `step`, or `""` when the claim names none. */
  readonly step: string;
  /** The claim's `at`, or `""` when the claim names none. */
  readonly at: string;
}

/** One file two or more agents claim — the duplicate work itself. */
export interface FileOverlap {
  /** The normalised path every claimant wrote, in one spelling: `process/fleet/registry.ts`. */
  readonly file: string;
  /** The distinct agent ids that claim the file, sorted. At least two. */
  readonly agents: readonly string[];
  /** One record per claiming agent, sorted by agent id, then step, then time: the detail the
   *  rendered report prints beside the overlap. */
  readonly claimants: readonly OverlapClaim[];
  /** The spellings of the path that were actually claimed, sorted: `./src/a.ts`, `src/a.ts`. */
  readonly paths: readonly string[];
  /** The overlap size: how many distinct agents claim the file. `agents.length`, at least two. */
  readonly size: number;
}

/** Two agents and every file they both claim — the overlap from the agents' side. */
export interface PairOverlap {
  /** The two agent ids, sorted: `[first, second]`. */
  readonly agents: readonly [string, string];
  /** The normalised paths both agents claim, sorted. */
  readonly files: readonly string[];
  /** The overlap size of the pair: how many files they both claim. `files.length`, at least 1. */
  readonly size: number;
}

/** One registry `doc` path that two or more agents name — the plan's "an agent that owns two
 *  documents is a registry error", read from the document's side. */
export interface DuplicateDoc {
  /** The normalised `doc` path the agents name. */
  readonly doc: string;
  /** The ids of the agents that name it, sorted. At least two. */
  readonly agents: readonly string[];
  /** How many agents name it. `agents.length`, at least two. */
  readonly size: number;
}

/** One claimed file that no agent owns: no registry agent names it as its `doc`, and the caller
 *  did not list it in `options.ownedPaths`. */
export interface UnownedClaim {
  /** The normalised path that was claimed. */
  readonly file: string;
  /** The ids of the agents that claim it, sorted. */
  readonly agents: readonly string[];
}

/** The answer to "is the fleet doing the same work twice". Every list is sorted, and `ok` is
 *  true when all four finding lists are empty. */
export interface DuplicateWorkReport {
  readonly ok: boolean;
  /** Files claimed by two or more distinct agents, sorted by path. */
  readonly overlaps: readonly FileOverlap[];
  /** Agent pairs that share at least one file, sorted by the two ids. */
  readonly pairs: readonly PairOverlap[];
  /** Registry `doc` paths named by two or more agents, sorted by path. */
  readonly duplicateDocs: readonly DuplicateDoc[];
  /** Claimed files that no agent owns, sorted by path. */
  readonly unownedClaims: readonly UnownedClaim[];
  /** Agent ids that claim files but are not in the registry, sorted. */
  readonly unknownAgents: readonly string[];
  /** How many claims were read (a claim with an empty `agentId` is not counted). */
  readonly claims: number;
  /** How many distinct normalised files were claimed. */
  readonly files: number;
  /** How many distinct agents made a claim. */
  readonly claimingAgents: number;
  /** How many agents the registry holds. */
  readonly registryAgents: number;
}

/** Compare two strings by code unit, the order every list in the report is sorted in. */
function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The normalised form of a claimed path: the one spelling the detector compares.
 *
 *  Backslashes become `/`; the surrounding whitespace is dropped; a leading `/` or `./` is
 *  dropped; empty segments (`src//a.ts`) and `.` segments (`src/./a.ts`) are dropped; a `..`
 *  segment removes the segment before it (`src/b/../a.ts` → `src/a.ts`), and a `..` with nothing
 *  before it is kept, because the path is then above the root the caller gave. A trailing `/`
 *  goes with the empty segment it leaves. The answer is `""` for a path that names nothing — the
 *  empty string, `.`, `./`. The comparison is case-sensitive: a path is compared the way the
 *  filesystem the fleet shares spells it. The function is total and pure: the same text always
 *  answers the same path. */
export function normalizeWorkPath(path: string): string {
  const segments: string[] = [];
  for (const segment of path.trim().replace(/\\/g, "/").split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      const previous = segments[segments.length - 1];
      if (previous !== undefined && previous !== "..") segments.pop();
      else segments.push("..");
      continue;
    }
    segments.push(segment);
  }
  return segments.join("/");
}

/** One agent's claims, collected: the agent id, the normalised files it claims, and the claim
 *  details the report carries. */
interface ClaimBucket {
  readonly agentId: string;
  readonly files: Set<string>;
  readonly details: Map<string, OverlapClaim>;
}

/** The text a claimant is rendered as: `AGT-1001`, with its step and its time beside it when
 *  the claim named them. */
function claimantText(claimant: OverlapClaim): string {
  const detail: string[] = [];
  if (claimant.step !== "") detail.push(`step "${claimant.step}"`);
  if (claimant.at !== "") detail.push(`at ${claimant.at}`);
  return detail.length === 0 ? claimant.agentId : `${claimant.agentId} (${detail.join(", ")})`;
}

/** Detect the duplicate work in a set of active claims: two agents on one file, the agent pairs
 *  that share files, two registry agents with the same `doc`, and a claim on a file no agent
 *  owns. `registry` is the fleet the claims are checked against; `claims` is what the fleet is
 *  doing. Nothing is thrown and nothing is read from disk: the report is a reading of the two
 *  arguments, and every list in it is sorted, so the same registry and the same set of claims
 *  give the same report in whatever order the claims arrive.
 *
 *  A claim whose `agentId` is empty is ignored and not counted; a claim whose `files` is empty
 *  counts as a claim and claims no file. A claim by an agent the registry does not have is
 *  still checked for overlap — two unknown agents on one file are duplicate work too — and the
 *  id is reported in `unknownAgents`. */
export function detectDuplicateWork(
  registry: FleetRegistry,
  claims: readonly WorkClaim[],
  options: DuplicateWorkOptions = {},
): DuplicateWorkReport {
  const registryIds = new Set<string>();
  const owned = new Set<string>();
  for (const agent of registry.agents) {
    if (agent.id !== "") registryIds.add(agent.id);
    const doc = normalizeWorkPath(agent.doc);
    if (doc !== "") owned.add(doc);
  }
  for (const path of options.ownedPaths ?? []) {
    const normalised = normalizeWorkPath(path);
    if (normalised !== "") owned.add(normalised);
  }

  // Who claims each file, and which spellings of it were claimed.
  const claimersByFile = new Map<string, Set<string>>();
  const pathsByFile = new Map<string, Set<string>>();
  const buckets = new Map<string, ClaimBucket>();
  const unknown = new Set<string>();
  let counted = 0;

  for (const claim of claims) {
    if (claim.agentId === "") continue;
    counted += 1;
    if (!registryIds.has(claim.agentId)) unknown.add(claim.agentId);

    let bucket = buckets.get(claim.agentId);
    if (bucket === undefined) {
      bucket = { agentId: claim.agentId, files: new Set<string>(), details: new Map<string, OverlapClaim>() };
      buckets.set(claim.agentId, bucket);
    }

    for (const raw of claim.files) {
      const file = normalizeWorkPath(raw);
      if (file === "") continue;
      bucket.files.add(file);

      const detail: OverlapClaim = {
        agentId: claim.agentId,
        step: claim.step ?? "",
        at: claim.at ?? "",
      };
      // One detail per (agent, file): the first the claim names wins, and a claim that names
      // neither step nor time does not displace one that does.
      const previous = bucket.details.get(file);
      if (previous === undefined || (previous.step === "" && previous.at === "" && (detail.step !== "" || detail.at !== ""))) {
        bucket.details.set(file, detail);
      }

      const claimers = claimersByFile.get(file);
      if (claimers === undefined) claimersByFile.set(file, new Set([claim.agentId]));
      else claimers.add(claim.agentId);

      const spellings = pathsByFile.get(file);
      if (spellings === undefined) pathsByFile.set(file, new Set([raw]));
      else spellings.add(raw);
    }
  }

  const files = [...claimersByFile.keys()].sort(byString);

  // The file overlaps, and the pairs they make, in one pass over the files.
  const overlaps: FileOverlap[] = [];
  const pairFiles = new Map<string, { agents: readonly [string, string]; files: Set<string> }>();
  for (const file of files) {
    const claimers = [...(claimersByFile.get(file) ?? new Set<string>())].sort(byString);
    if (claimers.length < 2) continue;

    const claimants: OverlapClaim[] = claimers.map((agentId) => {
      const detail = buckets.get(agentId)?.details.get(file);
      return detail ?? { agentId, step: "", at: "" };
    });

    overlaps.push({
      file,
      agents: claimers,
      claimants,
      paths: [...(pathsByFile.get(file) ?? new Set<string>())].sort(byString),
      size: claimers.length,
    });

    for (let i = 0; i < claimers.length; i += 1) {
      for (let j = i + 1; j < claimers.length; j += 1) {
        const first = claimers[i];
        const second = claimers[j];
        if (first === undefined || second === undefined) continue;
        const key = `${first}\u0000${second}`;
        let entry = pairFiles.get(key);
        if (entry === undefined) {
          entry = { agents: [first, second], files: new Set<string>() };
          pairFiles.set(key, entry);
        }
        entry.files.add(file);
      }
    }
  }

  const pairs: PairOverlap[] = [...pairFiles.values()]
    .map((entry) => {
      const shared = [...entry.files].sort(byString);
      return { agents: entry.agents, files: shared, size: shared.length };
    })
    .sort((a, b) => byString(a.agents[0], b.agents[0]) || byString(a.agents[1], b.agents[1]));

  // Two registry agents with one doc path.
  const agentsByDoc = new Map<string, string[]>();
  for (const agent of registry.agents) {
    const doc = normalizeWorkPath(agent.doc);
    if (doc === "" || agent.id === "") continue;
    const list = agentsByDoc.get(doc);
    if (list === undefined) agentsByDoc.set(doc, [agent.id]);
    else list.push(agent.id);
  }
  const duplicateDocs: DuplicateDoc[] = [...agentsByDoc.entries()]
    .filter(([, ids]) => new Set(ids).size > 1)
    .map(([doc, ids]) => {
      const unique = [...new Set(ids)].sort(byString);
      return { doc, agents: unique, size: unique.length };
    })
    .sort((a, b) => byString(a.doc, b.doc));

  // A claimed file no agent owns.
  const unownedClaims: UnownedClaim[] = [];
  for (const file of files) {
    if (owned.has(file)) continue;
    unownedClaims.push({ file, agents: [...(claimersByFile.get(file) ?? new Set<string>())].sort(byString) });
  }

  const unknownAgents = [...unknown].sort(byString);

  return {
    ok:
      overlaps.length === 0 &&
      duplicateDocs.length === 0 &&
      unownedClaims.length === 0 &&
      unknownAgents.length === 0,
    overlaps,
    pairs,
    duplicateDocs,
    unownedClaims,
    unknownAgents,
    claims: counted,
    files: files.length,
    claimingAgents: buckets.size,
    registryAgents: registry.agents.length,
  };
}

/** The `doc` paths of a registry that two or more agents name, sorted — the detector's third
 *  question on its own, for a caller that holds no claims. An agent with no `doc` is skipped: it
 *  names no document to share. */
export function duplicateRegistryDocs(registry: FleetRegistry): readonly DuplicateDoc[] {
  const report = detectDuplicateWork(registry, []);
  return report.duplicateDocs;
}

/** One line per finding of a duplicate-work report, for a test message or a log line. Empty
 *  when the report is ok. */
export function renderDuplicateWorkReport(report: DuplicateWorkReport): string {
  const lines: string[] = [];
  for (const overlap of report.overlaps) {
    lines.push(
      `${overlap.file}: claimed by ${overlap.size} agents — ${overlap.claimants.map(claimantText).join(", ")}`,
    );
  }
  for (const doc of report.duplicateDocs) {
    lines.push(`${doc.doc}: named as doc by ${doc.size} registry agents — ${doc.agents.join(", ")}`);
  }
  for (const claim of report.unownedClaims) {
    lines.push(`${claim.file}: claimed by ${claim.agents.join(", ")} but no agent owns it`);
  }
  for (const id of report.unknownAgents) {
    lines.push(`agent ${id}: claims files but is not in the registry`);
  }
  return lines.join("\n");
}

/** The counts of a duplicate-work report on one line, for the gate log. */
export function duplicateWorkSummary(report: DuplicateWorkReport): string {
  return (
    `duplicate work: ${report.claims} claims from ${report.claimingAgents} agents over ${report.files} files, ` +
    `${report.overlaps.length} file overlap, ${report.pairs.length} agent pair, ` +
    `${report.duplicateDocs.length} duplicate doc, ` +
    `${report.unownedClaims.length} unowned, ${report.unknownAgents.length} unknown agent, ` +
    `${report.registryAgents} registry agents: ${report.ok ? "ok" : "FAILED"}`
  );
}
