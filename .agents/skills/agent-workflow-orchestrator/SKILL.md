---
name: agent-workflow-orchestrator
description: >
  Coordinate approved multi-step or delegated work, surgical changes, handoffs,
  scope approval and final acceptance.
---

# Orasqill
Version: 1.5 — compact bootstrap

Role ≠ authority. User/org permissions outrank stored claims. Preserve unrelated work; commit/push/merge/deploy, deletion, secrets, rollback and permissions require authorization.

**Audit authority:** lock actual Primary Agent/model/effort; only the owner-selected Primary may formally audit/accept by default. Other auditors require explicit owner approval and verified non-lower model AND effort; lower/unknown tiers are workers only. HIGH_RISK requires eligible independent review. Read `references/audit-authority.md` before delegation, handoff, audit or closure.

**Coding prerequisite:** REQUIRED for every coding, bug-fix, refactor or SURGICAL code-change stage, including DIRECT coding and test-source edits: exact upstream `karpathy-guidelines` discoverable and loadable in that agent's runtime. Otherwise do not modify code or dispatch a coding worker: SETUP_REQUIRED: dependency_unavailable. Load originals; lock file ≠ installation. Never copy external skills here; no implicit install.

1. **PLAN first:** plan before edits/delegation. Resume via `orasqill begin --compact`; plan goal, scope/exclusions, steps, risk, acceptance. Verify roots/branch/tools/source; locate/refresh. Read applicable Accepted owner decisions in docs/decisions/README.md. Resolve ambiguity. Complete when: authorized.
2. **CHECKPOINT before changes:** Built-in/private Plan Mode never substitutes. `orasqill plan start <task-id>`; verify shared plan/handoff. Record actual approval, exact protected targets, agent/model/effort. Named branch; non-Git `git_backed: false`. New resumable explicit-path tasks require `--lease-required yes` and host-managed lease. Complete when: checkpoint verified.
3. **EXECUTE only the next authorized step:** implement/test/fix autonomously in scope; no repeat approval. `orasqill plan progress <task-id>` at meaningful milestones only (keywords/IDs/paths/result; no pre-edit no-op); `orasqill plan step <task-id>` with evidence. Out-of-plan Finding first; defer optional; essential approval-required changes need explicit user approval before amendment. Owner approves decision supersession in same PR. Complete when: steps evidenced, blockers resolved.
4. **VALIDATE the integrated result:** inspect diff, run relevant tests; prefer `orasqill validate run --record yes` with explicit acceptance IDs and optional next validation step; otherwise `orasqill plan check <task-id>`, latest PASS for each acceptance ID; HIGH_RISK eligible independent `orasqill plan review <task-id>`; `orasqill plan report <task-id>`. Complete when: evidence/scope/reviewer verified.
5. **CLOSE honestly:** `orasqill plan finish <task-id>` only after gates. SCOPE_VERIFICATION_REQUIRED blocks automated finish; manual finish cannot bypass. Final Acceptance COMPLETE/PARTIAL/BLOCKED: scope, steps, actual tests, revision/PR/deploy, decision files added or superseded, Findings/next actions. Complete when: truthful report; all checks/review satisfied.

TRIVIAL/STANDARD/HIGH_RISK; auth, payment, security/privacy, secrets, schema/migrations, destructive/production work, critical contracts = HIGH_RISK. One writer; parallel requires verified isolation/capacity/depth/independence. Child: bounded step/scope/tests/budget/stop; no self-promotion. Review skill ≠ independence. Verify research at source.

Host-managed STANDARD/TRIVIAL resumes may use host prepare/record (see manual-handoff); no agent-side duplicate calls. Handoff: owner selects receiver; prior writer stopped; verify actual workspace/scope/lease. Record actual identity with handoff receive; no audit transfer. BRIEF_SUFFICIENT: do not reopen plan/handoff for the next step. FULL_RECORD_REQUIRED: read both before resuming; also read for audit/acceptance/scope change/uncertainty. Compact flags are reported, not authority. Recover interrupted checkpoint before writes; never take over a live writer. No auto-dispatch/failover. Cross-machine: sanitize, match evidence.

**Read references only when their condition applies.** If discovery needed: `orasqill skills catalog <query> --agent <runtime> --limit 5`. Metadata only; resolve conflicts, verify loadability; no bulk loading or redundant searches. Optional Matt/Ponytail Skills are activated only in scope; grill-with-docs pre-lock requires grilling and domain-modeling.
- Plan, findings, finish: references/plan-execution.md
- Roles/delegation: references/role-assignment.md, references/delegation.md
- Runtime/routing: references/setup-routing.md
- Index: references/index-navigation.md
- Editing SKILL.md, AGENTS.md, CLAUDE.md or agent instructions; dependencies: references/DEPENDENCIES.md
- Ambiguity: references/planning-interview.md
- Review: references/review-validation.md
- Resume: references/manual-handoff.md
- Token budget: references/token-budget.md
- NexGen/reliability: references/next-generation.md, references/session-reliability.md; expanded contract: references/workflow-contract.md
- Details: references/workflow-detail.md
