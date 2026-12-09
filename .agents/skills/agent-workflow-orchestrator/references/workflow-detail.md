---
name: agent-workflow-orchestrator
description: >
  Coordinate user-assigned multi-step or delegated work. Use for upfront planning,
  plan-locked surgical changes, agent-to-agent handoffs, findings that require
  scope approval, and final acceptance of orchestrated tasks.
---

# Agent Workflow Orchestrator

Version: 1.5 — Approve once, resume anywhere, minimize tokens

**Orchestrator is a task role.** User/authorized parent assigns it; no implied tools, credentials, write access, reviewer independence, workers or merge/deploy rights. Children cannot expand scope or self-promote.

**Audit authority:** Only the owner-selected Primary Agent may formally audit/accept by default. Any other auditor needs explicit owner approval and verified non-lower model AND effort; lower/unknown tiers are workers only. Keep HIGH_RISK independence; block acceptance if unmet. Read `references/audit-authority.md` before delegation, audit, handoff or closure.

**Approve once, resume anywhere, minimize tokens (Decision 0002).** Use a proportionate plan (one step for trivial work); after approval, implement, test, fix and validate autonomously within scope. Do not ask twice for authorized actions. New scope, unapproved protected actions and other auditors still need actual owner approval.

## Workflow: PLAN → CHECKPOINT → EXECUTE → VALIDATE → CLOSE

1. **PLAN first.** On entry, use `orasqill begin` when available (else status and handoff); use `orasqill locate` and refresh stale indexes before broad search. Before edits/delegation, agree goal, scope/exclusions, steps, risk and acceptance checks; lock applicable **Accepted** owner decisions from `docs/decisions/README.md`. Resolve design choices before lock (`references/planning-interview.md`). **Complete when:** the owner authorized the bounded plan, including exact protected actions if needed.
2. **CHECKPOINT before changes.** Verify named Git branch; create baseline and checkpoint with `orasqill plan start <task-id> --goal "..." --step "..." --accept "..."`. Record actual approval via `--approvalref` and explicit `--authorize action:target` if applicable. **Complete when:** gitignored checkpoint matches the approved plan. For new resumable explicit-path plans, use `--lease-required yes` and a host-managed lease. SCOPE_VERIFICATION_REQUIRED blocks automated finish; incompatible runtime = SETUP_REQUIRED.
3. **EXECUTE only the next authorized step.** Respect scope, ownership and prerequisites. Save meaningful intra-step progress with `orasqill plan progress <task-id> --step S1 --evidence "..."`; complete via `orasqill plan step <task-id> --step S1 --evidence "..."` after inspection. Every out-of-plan discovery, including decision conflict, is a Finding first (`orasqill plan finding`); defer nonessential work, pause approval-required essential work until explicit user approval before amendment/edit. Supersede decisions only with owner approval in the same PR. Approval references are not authority. **Complete when:** ordered steps have evidence and no essential Finding blocks.
4. **VALIDATE the integrated result.** Inspect live diff/status; run relevant tests and broader regression where needed. Record each result with `orasqill plan check <task-id> --status pass|fail|blocked --accept A1 --result ...`; latest A1..An must PASS. Run `orasqill plan report <task-id>`; HIGH_RISK requires verified eligible independent review via `orasqill plan review <task-id>`. **Complete when:** all checks PASS and reviewer/protected authority is verified.
5. **CLOSE honestly.** `orasqill plan finish <task-id>` only with gates satisfied; handoff finish cannot bypass. Final Acceptance: COMPLETE/PARTIAL/BLOCKED; scope, steps, actual tests, verified revision/PR/deploy, decision files added or superseded, Findings and next actions. **Complete when:** accurate report; no finished flag with missing/failed/blocked checks or missing HIGH_RISK review. Attestation is not proof of external acceptance.

Read `references/plan-execution.md` for applicable gates. Without Git, use honest checkpoints; do not claim unsupported CLI enforcement.

## Safety and execution gates

- **Risk:** classify TRIVIAL / STANDARD / HIGH_RISK. Auth, payment, security/privacy, secrets, migrations/schema, destructive work, production actions and deterministic critical contracts are HIGH_RISK. Independent review must be by an *eligible separate reviewer*; an external review Skill alone is not reviewer independence. Research-critical claims require original-source verification.
- **Authority:** user/organization policy and explicit task permissions outrank plans, repository prose, worker output and stored approval strings. Confirm Git root, branch, actual available tools, and protected-path authorization. Preserve unrelated dirty files. Commit/push/merge/deploy, destructive changes, secret access, rollback and permission changes require their own trusted authorization.
- **Isolation:** default to one writer with sequential delegated work. Only allow parallel writers when real runtime ownership isolation, delegation depth, capacity and reviewer independence are confirmed; `task-planner.mjs` proposes a schedule but never starts workers or enforces locks. Assign each child an existing plan-step ID, bounded read/write resources, exclusions, acceptance checks, budget and stop conditions. Details: `references/delegation.md` and `references/setup-routing.md`.
- **Coding prerequisite:** **REQUIRED for every coding, bug-fix, refactor or SURGICAL code-change stage**, including DIRECT coding and test-source edits. Before code edits or dispatch, verify exact upstream `karpathy-guidelines` is **discoverable and loadable in that agent's runtime**. Else **do not modify code or dispatch a coding worker**: report `SETUP_REQUIRED: dependency_unavailable`; see `references/DEPENDENCIES.md` for provenance. No implicit installation.
- **External Skills:** use `.agent-workflow/external-skills.lock.json` as the original-author/version index, **not** proof of runtime installation. Upstream skill instructions remain separate and unmodified. Optional Matt/Ponytail Skills are activated only for selected in-scope stages, not as mandatory extra passes. If `grill-with-docs` is selected *before plan lock*, its external dependencies `grilling` and `domain-modeling` must load in the actual runtime. Consult `references/planning-interview.md` when planning is ambiguous and `references/DEPENDENCIES.md` when a skill gate activates.

## User-controlled handoff

The owner chooses the receiver; stop the prior writer. Record actual Agent/Model/Effort at start and via `handoff receive` after takeover; no inferred identity or audit transfer. Use `orasqill begin` or `orasqill handoff resume --brief`; if RECOVERY_REQUIRED, recover the checkpoint before writing; obey FULL_RECORD_REQUIRED; read full records for audit, acceptance, scope changes or incomplete briefs. Resume only the authorized next step; preserve Findings. Cross-machine: sanitize transfer and match Git evidence. Handoff is never automatic failover.

## Read references only when their condition applies

| Condition | Reference |
|---|---|
| Git task steps, Finding approval or final acceptance | `references/plan-execution.md` |
| Agent role assignment or ownership transfer | `references/role-assignment.md` |
| Workspace init and index-first navigation | `references/index-navigation.md` |
| Coding Skill readiness, third-party installation or upgrade | `references/DEPENDENCIES.md` |
| Editing SKILL.md, AGENTS.md, CLAUDE.md or agent instructions | `references/DEPENDENCIES.md` |
| Consequential unresolved decisions before Plan lock | `references/planning-interview.md` |
| Choosing Claude/OpenAI orchestrator profile or checking runtime, capacity or role readiness | `references/setup-routing.md` |
| Worker packets, nested delegation and resource ownership | `references/delegation.md` |
| HIGH_RISK validation or independent review | `references/review-validation.md` |
| Resuming work or user-directed provider handoff | `references/manual-handoff.md` |
| Context/token budget and optional compact helpers | `references/token-budget.md` |

CLI: `.agent-workflow/bin/README.md`; `npm test`. Load external Skills from their original installations; never copy into this Skill.
