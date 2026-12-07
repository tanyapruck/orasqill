# Session reliability and reusable lessons

Apply only the section relevant to the active task. These practices work with the existing CLI; the proposed automation in the roadmap is not yet implemented. Check actual installed capabilities before invoking a command.

## 1. Session entry (P0)

- Resolve the intended project, shared workspace, actual CLI path, current branch/HEAD (or non-Git), and owner-selected task. Use the existing `status` and `workspace doctor` where available, then `knowledge board --status active` and `knowledge context <id>` for a selected task. Do not select an ambiguous task by recency.
- Use a short session brief: project, workspace root, task ID, risk, index freshness, current step, blockers/approvals, canonical decision and skill references. Read the actual plan and handoff before edits; compact hints never replace required rules.
- Future `orasqill begin` should combine these read-only checks, not install tools, grant authority, or claim a writer is stopped.

## 2. Nested workspace and project boundaries (P0)

- Resolve shared CLI/skills/decisions independently from the project root that owns source, Git identity and task state. Confirm each from actual files and root instructions; never infer permission from an ancestor directory.
- Use the installed CLI's verified absolute or relative path; point navigation at the shared index workspace when appropriate, and board/context/checkpoints at the intended project. Use the actual shared decision index when a project-local index is absent. Inspect matching Accepted decision files; do not generate a duplicate canon to satisfy a default path.
- Keep tasks, evidence, snapshots and locks isolated by project. Inherit shared instructions only where applicable; do not silently switch repositories or install another bundle. Cross-root mappings are not fully supported in the current CLI; follow the verified project/parent routers manually.

## 3. Legacy diagnostics and repair (P0)

- A doctor or board invalid-state result is a finding, not permission to edit. Identify exact record, schema, missing field, identity, path or malformed data using read-only inspection; distinguish legacy format from corruption. Keep active unrelated tasks unchanged.
- For an authorized repair, preserve original bytes, record hashes and preview a minimal diff; verify matching task/plan identities and scope, retain history, and independently recheck resume/acceptance. Never fabricate missing evidence, promote invalid tasks to finished, or reset state to make a dashboard green. If unresolved, mark blocked.
- A future repair preview must be read-only; apply requires separate owner authorization, stopped writers and verified rollback. Unknown schema versions fail closed.

## 4. Sync conflict awareness (P1)

- Inspect relevant source, docs and task state for divergent siblings (e.g. `name (1).ext`), same logical IDs with different bytes, and unexpected checkpoint revisions. Use exact paths, hashes and canonical references; don't assume cloud sync caused the difference.
- Block only affected work where safe isolation exists. Preserve both versions, record evidence, and ask for the canonical choice if uncertain. For asset/metadata pairs preserve identity and importer/dependency evidence. Do not select by timestamp, rewrite identifiers or delete files automatically.
- Local cooperative locks are not distributed locks. Cloud synchronization, old clients and direct writers may bypass them. Confirm actual writer isolation and sync state before mutation.

## 5. Reusable learning (P1)

- Reuse existing decision, review, finding and retrospective records. When a recurring error is demonstrated, propose a short lesson: stable ID, domain/tags, observed failure, verified evidence reference, prevention/check, scope and status (proposed/verified/superseded).
- Search relevant lessons before similar work; load the source only if needed. Verified lessons are guidance, not new owner decisions or authority. Record conflicting evidence and supersession; no automatic self-modification of the Skill, memory claims, or promotion of model guesses.
- Avoid a new document for every run. Maintain a small project-owned index only when authorized; use canonical decision references instead of duplicated rules.

## 6. Context cache and delta (P1)

- Prefer compact CLI projections and stable references. Reuse prior context only in a session that demonstrably holds the matching baseline. Key cached hints by workspace/project, task/step, source fingerprint, relevant decision and skill fingerprints; invalidate on drift or unknown freshness.
- A delta must retain current blockers, forbidden scope, required decisions, pending approvals and acceptance. A new/unknown receiver gets a self-contained recovery packet, not a delta alone. Escalate the budget rather than drop constraints.
- Do not persist private model context or secrets in public files. Compare actual provider tokens/tool calls/time where available; byte/4 estimates are only proxy measurements.

## 7. Change impact and focused validation (P1)

- Use Git diff/status (when available), the locator, actual imports/callers, symbol references, contracts and tests. Start with direct changed interfaces and their dependent behaviors; for dynamic/runtime dependencies use project-specific checks. Record uncertain or unexamined edges.
- Build a bounded impact map: changed resource -> dependent contract -> required check; broaden validation for shared, security-sensitive or high-risk contracts. Do not infer exhaustive coverage from a heuristic index. In non-Git workspaces use explicit scoped content fingerprints.
- Run appropriate focused/regression tests, link results to acceptance and verify freshness. Existing independent review and protected-action gates still apply; no narrower test set may bypass them.

## 8. Adaptive efficiency and model autonomy (advisory)

These five practices are recommendations, not additional execution gates. The owner selects the agent; no capability registry, model ranking or eligibility score is required. Let the executing model choose its reasoning strategy, tools, depth, test scope and iteration count within existing authorized scope and safety/acceptance requirements. Prefer the simplest useful method; skip optional steps for straightforward work. Neither a warning nor an absent advisory record prevents legitimate work. Never treat efficiency targets as a reason to omit required context, evidence or validation.

- **Context waste:** Reuse `skills audit`, compact indexes and existing context projections when useful. Look for duplicate instructions, oversized always-read documents, stale references and irrelevant skill loads. Fingerprints and size estimates are hints, not semantic proof; preserve distinct constraints. Suggest consolidation rather than automatically rewriting documents or suppressing useful context.
- **Task dependencies:** For genuinely interdependent steps, optionally identify prerequisites and integration points using the existing plan/scheduler. A small DAG can reveal independent work, cycles or blocked prerequisites. Do not require a graph for simple tasks, force a rigid decomposition, launch agents automatically or replace the owner's choice. Existing ownership and protected-action rules still apply.
- **Contracts:** Reuse canonical specifications, schemas, decision IDs, interfaces, consumers and regression tests. For a changed contract, consider affected callers and migration/compatibility needs; integrate with section 7 rather than create a second mandatory registry. Record uncertainty and inspect real dependencies. Avoid inventing a contract or requiring extra approval for an already authorized in-scope change.
- **Repeated failures:** When the same command, relevant input fingerprint and normalized error recur without meaningful progress, consider a different hypothesis, better diagnostics, or reporting a blocker. Retry may be appropriate for transient errors, nondeterminism, controlled experiments or newly available evidence. No fixed retry limit, forced termination, automatic handoff, or mandatory error-log collection; the agent decides when to continue.
- **Behavioral benchmark:** For deliberate skill evaluation, compare old/new guidance with equivalent tasks, model/runtime settings and repeated trials where practical. Measure task success, plan/scope/decision compliance, recovery, evidence quality, token/tool-call/time overhead and unnecessary interruptions. Include creative/exploratory and routine tasks to detect overconstraint. Keep raw provider usage separate from byte estimates; mark unavailable metrics unknown. Use results to improve guidance, not rank or restrict the owner's chosen agent. No mandatory benchmark per task or claim of behavior parity from static CLI tests.

Optional future CLI helpers should be read-only/advisory by default, bounded, reusable and demand-driven. Existing approval, trust, data preservation and acceptance gates are unchanged. Do not implement a new subsystem merely to automate a simple recommendation.
