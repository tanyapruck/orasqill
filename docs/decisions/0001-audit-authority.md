# 0001 — Owner-selected audit authority

- Status: Accepted
- Date: 2026-12-08
- Area: Orchestration / audit authority
- Decided by: Project owner (explicitly approved in conversation; private discussion not reproduced).
- Applies to: `AGENTS.md`, `.agents/skills/**`, `docs/model-routing.md`, audit/delegation/acceptance workflows.

## Rules
- The owner-selected Primary Agent retains formal audit and final acceptance authority by default.
- Any delegated auditor requires explicit owner approval before assignment.
- Lower-model or lower-effort agents are workers only, never formal auditors.
- Unknown cross-model or effort equivalence is not automatic eligibility.
- HIGH_RISK independent review remains mandatory; block acceptance if no eligible independent reviewer is available.
- Routing preferences, cost savings and worker test results never override audit authority.

## Not decided yet
- A universal cross-provider model ranking or runtime-specific enforcement adapter; neither is assumed.

## History
- 2026-12-08: Owner approved the audit-authority policy; implemented as a mandatory canonical agent rule. See [policy](../../.agents/skills/agent-workflow-orchestrator/references/audit-authority.md).
