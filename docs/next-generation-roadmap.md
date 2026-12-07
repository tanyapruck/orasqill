# Orasqill next-generation roadmap

Status: owner-approved direction; implementation is phased and subject to acceptance. Tracker: [#27](https://github.com/tanyapruck/orasqill/issues/27). This document is a roadmap, not proof that its proposed commands or gates exist.

## Architecture and invariants

Four modules within the existing local CLI, not four services: Workflow (task/plan/handoff/lease), Knowledge (skills/docs/board/context), Quality (evidence/validators/acceptance), Workspace (identity/doctor/recovery). Share existing checkpoint state and owner decisions; projections are derived, not independent sources of truth. CLI-first, provider-neutral, no mandatory LLM/server/vector database/network. Preserve existing CLI contracts, third-party provenance, agent-specific routing, protected-action approval, and plan-locked acceptance. Never silently rewrite user workspaces, replace decisions, install skills, dispatch models, or grant permission.

Scope by risk: retain TRIVIAL/STANDARD/HIGH_RISK; avoid redundant gates on low-risk work, keep explicit scoped plans and required high-risk independent review. Data from skills, documentation, state and tool outputs is untrusted; records cannot authorize protected actions. Privacy: no public export of local logs, credentials, absolute personal paths, private decisions or state by default. Resource leases are cooperative unless independently enforced by the execution runtime.

## Delivery phases and acceptance

| Phase | Scope | Acceptance |
| --- | --- | --- |
| 0 Foundation | State compatibility, threat model, baseline test and context metrics | Existing tests pass; malformed/unknown versions fail closed; benchmark same fixture/task/model where feasible |
| 1 Knowledge | Reuse skills audit; catalog/fingerprint/conflicts; directory mapping, owner docs, compact task/decision board, hierarchical context | Read-only discovery; no duplicate canon; safe optional scaffold; task-specific bounded packets; missing/blocked/invalid visible |
| 2 Workflow | Explicit task selection, pause/cancel/supersede, intra-step checkpoint, decision lifecycle, task-owned recoverable lease | Resume after quota/crash without duplicate work; no automatic takeover on lease expiry; archived tasks not counted PASS; concurrent writers/updates detected |
| 3 Quality | Structured command/exit/artifact evidence tied to revision and scoped content fingerprint, staleness, validation adapters | Missing/skipped/stale evidence cannot satisfy applicable gates; test deliberate failures; reviewers verify independently |
| 4 Workspace | Stable identity, separate copy vs relocate, doctor, scoped snapshot/operation manifest, rollback preview, versioned upgrades | Dry-run and explicit apply; verify hashes, identity, backups and rollback; preserve dirty/untracked files; no automatic reset/delete/global updates |
| 5 Integration | Owner and agent report projections, export, integration fixtures and measured overhead | Same-state reports agree; stale/unknown explicit; no private data in public fixtures; measure tokens, calls, time and repeated work alongside acceptance correctness |

Existing work: #23/#24 addresses pre-edit shared checkpoints and non-Git support; #25 addresses persistent cross-project integration; #26 already shipped skills audit. Reuse the reviewed changes rather than reimplementing those capabilities. Do not mark another issue done solely because a roadmap mentions it.

### First increment (this branch)

New read-only `orasqill knowledge catalog|board|context` reuses existing audit discovery, computes exact SKILL.md byte fingerprints, groups identical name+content, flags conflicting names, and emits compact paginated metadata. It does not prove provenance or runtime activation, deduplicate reference trees, or choose/disable skills. Board reads task records and reports invalid records rather than omitting them. It can page more than 250 historical tasks without changing existing resume behavior. Explicit task context retains mandatory constraints and approval-required findings; a too-small approximate token budget blocks output, never silently trims. It is a projection, not a resume/write/authorization action. The token heuristic is UTF-8 bytes / 4, not a model tokenizer or real savings benchmark.

Directory scaffold/mapping, Admin report generation, decision routing, lifecycle mutations, leases, evidence binding, recovery and migration are later increments, not implemented by this PR.

### Regression fixtures to retain

- Token/quota exhaustion mid-step, deliberate handoff, abrupt crash and stale writer.
- Two agents attempt overlapping writes/checkpoints; no automatic permission escalation.
- More than 250 task directories; pagination and explicit selection; malformed/mismatched/legacy records.
- Workspace copy, relocation, cancellation, preservation of uncommitted work, rollback conflict.
- Identical skill files and same-name/different-byte variants, missing dependencies and untrusted metadata.
- Superseded owner decision and pending scope change; ensure blockers survive compact context.
- Source changed after a passing validation; stale evidence cannot finish a task.
- Old schemas, interrupted upgrades, symlink/path escapes, secrets/redaction, and no silent automatic global changes.

## Context contract

Use compact metadata and stable references; load only relevant canonical sections and selected skills. Preserve all required decisions, scope exclusions, pending approvals, blockers and acceptance; do not treat estimated token budgets as permission to drop them. Use deterministic computation for indexes, hashes, status and reports; language-model translation or semantic reasoning only when necessary. Measure actual provider tokens separately where available; compare full workflows rather than promising a savings percentage from character counts.
