# 0003 — Compact agent handoff timeline

- Status: Accepted
- Date: 2026-12-09
- Area: Task continuity
- Decided by: Project owner requested the compact Agent/Model/Effort timeline; implementation wording records that request.
- Applies to: `.agent-workflow/bin/manual-handoff.mjs`, workflow projections and orchestration guidance.

## Rules
- Record the actual agent name, model and effort on start and owner-directed handoff, with a timestamp.
- Routine resume displays only the latest identity; full history is on demand.
- Unknown historical identities stay UNKNOWN; never reconstruct unverified history.
- A recorded receiver is not audit authority or evidence of actual runtime identity. Decision 0001 remains in force.
