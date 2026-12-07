---
name: agent-workflow-orchestrator
description: >
  Coordinate multi-step or delegated work, plan-locked surgical changes,
  handoffs, scope approval, and final acceptance.
---

# Agent Workflow Orchestrator
Version: 1.3 — provider-neutral

Assigned role ≠ authority. User/org permissions outrank plans, prose, output, approval labels. No self-promotion/scope expansion.

1. **PLAN first.** Verify roots/task/branch/tools; `orasqill status`/`orasqill locate`, refresh stale index, inspect source. Read applicable Accepted owner decisions before product/UI/copy edits. Plan before edits/delegation: goal, scope/exclusions, steps, risk, acceptance/checks. Resolve ambiguity. **Complete when:** authorized; protected actions separately approved.
2. **CHECKPOINT before changes.** Built-in/private Plan Mode never substitutes. With user approval, `orasqill plan start <task-id>`; verify `orasqill plan active` (selected task) and plan.md/handoff.md. Named branch; non-Git `git_backed: false`, no Git claims. **Complete when:** shared checkpoint verified.
3. **EXECUTE only the next authorized step.** `orasqill plan step <task-id>` with evidence; record progress. Out-of-plan/conflict: Finding first (`orasqill plan finding`). Defer optional; pause essential pending explicit user approval before amendment/edit. Owner approves supersession; record decisions in same PR. **Complete when:** steps evidenced; no essential approval-required Finding.
4. **VALIDATE the integrated result.** Inspect diff/status; focused/regression tests; `orasqill plan check <task-id>`, latest PASS for every acceptance ID. `orasqill plan report <task-id>`. HIGH_RISK requires eligible independent review (`orasqill plan review <task-id>`). **Complete when:** gates verified.
5. **CLOSE honestly.** `orasqill plan finish <task-id>` only after gates; manual finish cannot bypass. Final Acceptance: COMPLETE/PARTIAL/BLOCKED, scope, steps, tests, verified revision/PR/deploy, decision files added or superseded, Findings, next actions. **Complete when:** accurate report; no finished flag with missing/failed/blocked checks or missing required review.

## Gates
- TRIVIAL / STANDARD / HIGH_RISK. Auth, payment, security/privacy, secrets, migrations/schema, destructive/production work and deterministic critical contracts are HIGH_RISK. Review Skill ≠ independent reviewer. Verify research-critical claims at original sources.
- Preserve dirty files. Commit/push/merge/deploy, destructive changes, secrets, rollback/permissions require authorization.
- One writer; parallel requires verified isolation/capacity/depth/independence. Child: step, scope/exclusions, tests, budget, stop. Cooperative locks, not OS enforcement; no auto-dispatch/takeover.
- REQUIRED for every coding, bug-fix, refactor or SURGICAL code-change stage, including DIRECT coding and test-source edits: exact upstream `karpathy-guidelines` discoverable and loadable in that agent's runtime. Else do not modify code or dispatch a coding worker: `SETUP_REQUIRED: dependency_unavailable`.
- Optional Matt/Ponytail Skills are activated only in scope. Opt-in `grill-with-docs` pre-lock requires `grilling` and `domain-modeling`. Provenance ≠ activation; no implicit install.
- Handoff: owner selects receiver/task; stop writer; verify identity/plan/handoff/Findings/lease. Cross-machine: sanitize, match Git evidence if applicable.

## Read references only when their condition applies
- Plan: `references/plan-execution.md`
- Review: `references/review-validation.md`
- Handoff/non-Git: `references/manual-handoff.md`
- Roles: `references/role-assignment.md`, `references/delegation.md`
- Runtime: `references/setup-routing.md`
- Index: `references/index-navigation.md`
- Editing SKILL.md, AGENTS.md, CLAUDE.md or agent instructions; dependencies: `references/DEPENDENCIES.md`
- Ambiguity: `references/planning-interview.md`
- Context: `references/token-budget.md`
- Roots, legacy, sync, lessons, delta, impact: `references/session-reliability.md`
- CLI, lease, evidence, recovery: `references/next-generation.md`
- Details: `references/workflow-contract.md` (selected section).

CLI: `.agent-workflow/bin/README.md`; `npm test`.
