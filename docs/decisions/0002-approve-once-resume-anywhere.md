# 0002 — Approve once, resume anywhere, minimize token overhead

- Status: Accepted
- Date: 2026-12-09
- Area: Orasqill product principles and agent workflow
- Decided by: Project owner (approved three principles and requested implementation).
- Applies to: `AGENTS.md`, `.agents/skills/**`, `.agent-workflow/bin/**`, `docs/**`.

## Rules

1. **User-friendly:** the owner approves a bounded plan once; the agent autonomously chooses methods, implements, tests, fixes and validates inside that authorization. No repeated prompts for approved in-scope work. Scope/requirement changes, unapproved protected actions and audit-authority changes still require actual owner approval. Capture exact protected action targets and approval references in the same plan when already authorized; references alone are not authority.
2. **Seamless:** persist the approved goal, scope, plan, pending step, meaningful intra-step progress, blockers, evidence and decisions. Continue the same task after interruption; do not recreate its plan. Owner selects the successor and verifies the prior writer is idle. Recheck actual workspace and source; recover from the last durable checkpoint, not presumed unrecorded work.
3. **Token-efficient:** use deterministic local scripts for mechanical state inspection, checks, projections and navigation; load only relevant instructions and original sources. Never omit binding constraints or replace required verification to meet a token budget. Prefer small optional helpers over mandatory framework stages.
4. **Adaptive:** use a proportionate plan, evidence and test depth for TRIVIAL, STANDARD and HIGH_RISK; even small code changes retain applicable prerequisites and owner authorization. Decision 0001, independent review, protected actions and required validation are unchanged.
5. **Evidence-based acceptance:** compare equivalent tasks with and without Orasqill using the same model/effort, tools, input, starting state and success criteria. Measure observed total input/output tokens (including orchestration/recovery), task success, user interventions, recovery, wall time and violations. Target one approval, zero unnecessary interventions, no plan recreation, no unauthorized expansion, and comparable or lower overall token use; do not claim a reduction from character/byte estimates alone.

## Not decided yet

Exact token savings, cross-provider runtime integrations and benchmark thresholds beyond the design targets require measured evidence. No automatic provider failover, model ranking, new mandatory approval stage, runtime permission grant, or automatic deployment is authorized by this decision.

## History

- 2026-12-09: owner accepted the three design principles and requested the full efficiency/recovery work. Decision 0001 remains in force.
