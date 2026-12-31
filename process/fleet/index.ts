/** Setu Forge — the fleet (WP-133, "Fleet: agent registry generated from the document data").
 *
 * `process/fleet/registry.ts` loads, validates and queries `agents/registry.json` — the 1,017-agent
 * fleet `tools/gen_registry.py` writes from the pages in `docs/setu-plan/05-agents/`.
 * `process/fleet/documents.ts` reads those pages back and answers the drift report: does the
 * registry still equal what the documents say.
 *
 * Plan: `docs/setu-plan/00-overview/agent-fleet.md`, `docs/setu-plan/05-agents/INDEX.md`.
 */

export {
  FLEET_AGENT_FIELDS,
  FLEET_ISSUE,
  FLEET_LEVELS,
  FLEET_REGISTRY_PATH,
  FLEET_REQUIRED_AGENT_FIELDS,
  FleetRegistryError,
  countByGroup,
  countByLevel,
  createFleet,
  fleetRepoRoot,
  loadRegistry,
  parseRegistry,
  validateRegistry,
  type Fleet,
  type FleetAgent,
  type FleetIssue,
  type FleetIssueCode,
  type FleetRegistry,
  type LoadFleetOptions,
} from "./registry.js";
export {
  FLEET_COMPARED_FIELDS,
  FLEET_DOCS_DIR,
  FLEET_INDEX_PAGE,
  compareRegistryWithDocuments,
  loadAgentDocuments,
  parseAgentDocument,
  renderFleetDriftReport,
  type AgentDocument,
  type FleetDrift,
  type FleetDriftReport,
} from "./documents.js";
