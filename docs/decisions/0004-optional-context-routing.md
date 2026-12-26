# 0004 — Optional context routing and Lite handoff

- Status: Accepted
- Date: 2026-12-27
- Area: Agent context economy and workspace navigation
- Decided by: Project owner (requested and approved the GitHub upgrade and attribution; private conversation not published).
- Applies to: `.agents/skills/orasqill-lite/**`, `.claude/skills/orasqill-lite/**`, `.agent-workflow/bin/context-walk.mjs`, `.agent-workflow/bin/knowledge.mjs`, `docs/context-routing.md`, `README.md`.

## Rules

- Lite is an opt-in project-local lead handoff convention, not a new mandatory stage for routine solo tasks or assigned workers.
- Keep existing full workflows, active checkpoints, owner decisions, coding prerequisites, permissions, and audit authority unchanged.
- Optional context maps point to existing sources; the explicit walk utility checks bounded route destinations without mutating or executing content.
- Credit the ICM Architect project and its authors; do not automatically install or copy third-party skills.
- File size or estimated token comparisons do not establish provider-token savings.

## Not decided yet

Automatic migration, replacement of existing installations, new workflow gates, graph automation and provider-token savings claims are not approved here.

## History

- This scoped implementation adds the optional feature and project-local Lite profile. Decisions 0001–0003 are unaffected.
