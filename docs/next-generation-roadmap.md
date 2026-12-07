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


### Integration increment (this branch)

Combines the existing #24 shared checkpoint/non-Git work and #28 knowledge foundation without duplicating their implementations.

- Foundation: schema v1 compatibility; regression suite, scoped filesystem guards, cooperative checkpoint mutex, bounded outputs and a checkpoint-byte benchmark.
- Knowledge: skill fingerprints/conflicts, optional relative directory map/scaffold, canonical decision-index hints, paginated board, task context, domain route, JSON/Markdown owner/agent reports with protected generated output.
- Workflow: explicit task resume and pre-edit guard; pause/activate/cancel/supersede with history; intra-step progress; recoverable task-owned leases and checkpoint mutex. Decision supersession uses the existing owner-approved decision files rather than a second ledger.
- Quality: explicit shell-free validator command, exit/result evidence, scoped fingerprints and opt-in bound acceptance freshness checks; legacy reported mode retained.
- Workspace: doctor, stable local identity and prepared state-only relocation ticket, scoped snapshot/diff and explicit single-file restore, bundle preview/apply/rollback with backups.
- Integration: deterministic regression fixtures for the above and a compact checkpoint byte comparison. No real-project cutover, independent review, cross-platform CI acceptance or release claimed.

These are first implementations across all phases, not full production acceptance. Cooperative locks cannot fence arbitrary filesystem or old-client writes. No automatic takeover, provider dispatch, permissions, skill activation, cloud synchronization, destructive cleanup or publish. Explicit scopes and trusted human approval are essential. Relocation requires a prepared ticket and absent original path; interrupted journal recovery is manual. Adapters execute explicit commands, not a hosted plugin system. Reports are paginated projections, not live telemetry. Token estimates are not measured provider usage. Full real-project and provider benchmark, runtime-specific enforcement and independent high-risk review remain acceptance work.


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

## Reliability follow-up (owner-approved direction; not a completed implementation)

The Skill now documents current-command/manual fallbacks in `references/session-reliability.md`. Track implementation in #27, after independent review and compatibility validation of the integration preview. Do not implement duplicate registries or force these optional helpers into every task.

| Priority | Core follow-up | Acceptance |
| --- | --- | --- |
| P0 | Unified read-only session entry (`begin`) | Resolve actual project/shared roots and capability availability; show blockers/ambiguous task selection; bounded output; no writes or authority escalation |
| P0 | Nested workspace awareness | Shared CLI/skills/decisions mapped explicitly, project-local task state, no wrong-root references or duplicate canon; fixture with nested Git project |
| P0 | Legacy diagnostics and repair preview | Per-record reason, version/identity checks; read-only minimal diff; apply only with authorization, verified backup and rollback; never fabricate evidence |
| P1 | Sync conflict detection | Detect divergent siblings and logical-ID revisions, retain variants; no timestamp winner or inferred cloud cause; isolate affected tasks |
| P1 | Learning/lesson lookup | Reuse findings/decisions; scoped, evidence-linked proposed/verified/superseded lessons; bounded retrieval and no self-authorizing instructions |
| P1 | Context cache/delta | Fingerprint invalidation; only delta with known receiver baseline; full compact recovery for new agents; retain mandatory constraints; actual workflow cost benchmark |
| P1 | Change impact hints | Trace changed paths to actual references/contracts/tests; flag uncertainty, dynamic edges and partial coverage; preserve high-risk review |

Non-goals: background service, automatic model calls, implicit skill installation, distributed lock claims, automatic repair/deletion, private project data in public fixtures. These are follow-up requirements; no new command is available merely because the Skill describes it.

## Advisory model-autonomy follow-up

Owner direction: the owner chooses the executing agent. A dedicated Capability Registry or model-eligibility scoring system is out of scope. Preserve the existing runtime readiness checks only where required for actual tools, authorization or safety.

The five practices in `references/session-reliability.md` (section 8) are optional guidance, not per-task gates:

| Advisory practice | Reuse | Intended outcome |
| --- | --- | --- |
| Context Waste Detection | Skills audit, index and compact projections | Surface potential redundancy or staleness; no automatic pruning |
| Dependency-aware Planning | Existing plan and scheduler | Optional prerequisite/parallelism hints; no forced DAG or dispatch |
| Contract Awareness | Existing specifications, decisions, impact checks and tests | Locate affected consumers without a duplicate mandatory registry |
| Repeated Failure Awareness | Existing test evidence and fingerprints | Suggest a different hypothesis when useful; no fixed retry cap or forced stop |
| Behavioral Benchmark | Existing regression fixtures and optional provider measurements | Compare task success, judgment and context overhead without ranking or restricting models |

These guidelines are documented now; any automated helper remains a future, optional enhancement and must show a practical benefit before implementation. Model reasoning strategy, depth, tool choice, exploration and iteration remain flexible within authorized scope. Existing approval, safety, plan and acceptance gates remain unchanged. Do not load additional references solely to satisfy these recommendations. Do not grow the always-read SKILL.md for this follow-up.

### Native compatibility and finish-first exploration

The five additional advisory practices in section 9 of `references/session-reliability.md` complement native agent capabilities, scale planning to risk, preserve scoped exploration, prioritize outcomes and encourage proposed improvements without self-modification. They add no execution gate or compulsory tool call.

Owner clarification: finish the approved scope first. Record newly discovered out-of-plan work as a Finding; defer nonessential work and list it in Final Acceptance for a separately authorized follow-up. Only indispensable work may enter the current plan after explicit approval and an amendment using the existing Findings workflow. Exploration is freedom of method within authorized boundaries, not permission to expand implementation scope or automatically start deferred work.

Prefer real-task evaluation and stabilization before further feature expansion. No extra CLI subsystem or always-read Skill growth is required by this guidance.
