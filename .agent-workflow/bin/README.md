# Executable Helper Catalog

All helpers use built-in Node.js modules and Git. They operate on the **current repository root** when invoked through CLI. They do not call models, switch agents, modify Git, prove user approval or grant protected permissions.

- `orasqill plan start <task-id> --goal "..." --step "..." --accept "..."` — initial locked plan and handoff checkpoint.
- `orasqill plan step <task-id> --step S1 --evidence "..."` — complete the **next** step only.
- `orasqill plan finding <task-id> --description "..." --impact "..." --reason "..." --necessary yes|no` — record out-of-plan issue first; essential => approval-required.
- `orasqill plan amend <task-id> --finding F1 --step "..." [--before S2] --approvalref "..."` — add steps after **actual user approval independently verified by the agent**. `--approvalref` alone grants no rights.
- `orasqill plan check <task-id> --status pass|fail|blocked --accept A1 [--accept A2] --result "..."` — record latest acceptance-linked validation status (A1, A2... correspond to `start --accept` order); FAIL/BLOCKED/missing acceptance prevents finish. Old string checks remain unverified history; fresh structured PASS per acceptance is required for legacy recovery.
- `orasqill plan review <task-id> --reviewer "..." --independent yes --result pass|fail --evidence "..."` — record reported independent review; required for HIGH_RISK finish. Identity/evidence still require human verification.
- `orasqill plan report <task-id>` — create a Final Acceptance draft.
- `orasqill plan finish <task-id>` — shared completion gates, finalize plan and report, then close handoff.
- `orasqill handoff resume --brief [task-id]` — read-only summary for an unfinished task on the current branch; preserves full plan/handoff and audit gates.
- `orasqill handoff resume` — find unique unfinished task on current branch and refresh a handoff, no provider launch.
- `orasqill handoff export|finish|checkpoint|start <task-id> ...` — legacy/manual checkpoint commands; direct finish cannot bypass a locked plan.
- `orasqill schedule <scheduler-tasks.json> [--locked-plan <.agent-workflow/state/task-id/plan.json>]` — output an **advisory** schedule; the scheduler `tasks` graph is NOT the locked ledger’s `steps` schema. Use `--locked-plan` to reject tasks not mapped to distinct pending Plan step IDs and exact objectives, to block skipped pending steps, and to require explicit dependencies matching the locked step order. Task risk flags must be recognized; unknown flags fail closed. See `.agent-workflow/examples/task-plan.example.json`. Does not run workers or enforce ownership.

- `orasqill models preview claude-orchestrator|openai-orchestrator|other-orchestrator` — **read-only** inspect a proposed profile; no model launched or file written.
- `orasqill models resolve claude-code|codex|other [--workspace <dir>]` — read-only, selects **only the verified invoking agent's** local route (with matching legacy or bundled fallback); does not switch models.
- `orasqill models validate .agent-workflow/config.json` — **read-only** structural check for a user-approved local model mapping; not proof of available models, permissions or runtime setup. The separate `$configure-models` / `/configure-models` Skill conducts an opt-in interview and requires explicit approval before writing.

- `oranit [--workspace <dir>] [--profile blank|claude-led|openai-led|other] [--dry-run]` — safe workspace bootstrap: shared neutral config and code index, plus two independent agent-local routes by default; `--profile other` optionally creates a third empty custom-model route without changing Claude or Codex. Node alternative: `node .agent-workflow/bin/oranit.mjs`.
- `orasqill status|refresh [--workspace <dir>]` — detect code/index drift and refresh generated locator, never model config.
- `orasqill locate "<symbol-or-feature>" [--workspace <dir>]` — ranked path/line hints only, stale index blocks navigation; inspect live source.

- `orasqill delegate plan <tree.json> --locked-plan <plan.json> [--config <config.json>]` — read-only validate Root→Child→Grandchild packets against the next locked step; no agent launch.
- `orasqill delegate packet <tree.json> <node-id> --locked-plan <plan.json> [--config <config.json>]` — read-only bounded handoff packet; capability blockers remain visible.

- `orasqill install-commands [--dry-run] [--refresh] [--global] [--home <dir>]` — optional user-level installation of only `oranit` and `configure-models` Skill adapters (no global orchestrator); preserves existing differing files unless refresh is requested. With `--global`, installs an idempotent managed rule block into `.codex/AGENTS.md`, `.claude/CLAUDE.md`, and `.gemini/GEMINI.md` (verified for Antigravity App/`agy` CLI/IDE and Gemini CLI).
- `orasqill skills audit [--agent all|antigravity|agy|claude|codex] [--workspace <dir>] [--home <dir>] [--budget <tokens>] [--format json|table]` — **read-only** context-weight auditor across Antigravity (`agy`), Claude Code, and Codex; measures always-loaded prompt metadata tokens, plugin bundles, duplicates, cross-agent mismatches, prefix clusters, and Antigravity rules budget, then ranks `disable_recommended` / `review` / `keep` items without modifying files.

**Oranit only initializes**: `oranit [--workspace <dir>] [--profile blank|claude-led|openai-led|other] [--dry-run]`. To change the mapping after init, run `orasqill configure [--agent claude-code|codex|other]` and explicitly approve the preview. Use `orasqill plan|handoff|delegate|schedule` for workflow helpers.

Tests: `node --test .agent-workflow/tests/*.test.mjs`.

## Third-party skill provenance (read-only)

- `orasqill deps list` — list the original authors, exact source paths and activation for each external Skill from `../external-skills.lock.json`.
- `orasqill deps verify-file <id> <path-to-installed-SKILL.md>` — compare the installed Skill file's Git blob fingerprint to the reviewed upstream blob.
- `orasqill deps verify-reference <id> <upstream-path> <local-reference.md>` — independently verify tracked sibling references (for example, `writing-for-agents/SKILL-MECHANICS.md`); neither fingerprint proves an Agent loaded the material.
- `orasqill deps check-updates [--source matt|ponytail|karpathy]` — read-only GitHub commit/tree lookup, with per-Skill and tracked reference-file `unchanged`, `changed` or `missing_upstream`; API errors return `unknown`. No downloading, installing, vendoring, source edits or automatic lockfile bump.

External skills are third-party-owned; use `.agents/skills/agent-workflow-orchestrator/references/DEPENDENCIES.md` and `.agent-workflow/external-skills.lock.json` rather than inlining their instructions into the canonical Orchestrator.

Optional `plan start` / `handoff start` provenance: all of `--primary-agent`, `--primary-runtime`, `--primary-model`, `--primary-effort`, `--primary-approvalref`, or none. Brief resume emits FULL_RECORD_REQUIRED on incomplete critical context; inspect full records before execution.

## Optional compact workflow helpers (Decision 0002)

- `orasqill begin [task-id]` — current Git workspace, index status, locked task and compact handoff. A new task needs the normal plan; ambiguous tasks block.
- `orasqill plan start ... --approvalref "owner message" --authorize "merge:repo/pr/123"` — optional reported exact action targets; verify real authority. No automatic permission.
- `orasqill plan progress <task-id> --step S1 --evidence "..."` — durable progress for the current step without completing it.
- `orasqill gate execute|audit|finish [task-id]` — inspect structural gates, never authenticate authority. Audit needs full records and real eligibility verification.
- `orasqill context [task-id]` and `orasqill context --delta [task-id] --since <receipt> --same-session yes` — omit repeated history only on matching bounded source and task fingerprints; otherwise return full brief. Keep critical constraints.
- `orasqill decisions resolve [query]`, `orasqill skills resolve <query> [--agent codex|claude|agy|all]`, `orasqill impact [query]` — conservative discovery; inspect source and required Skills/decisions.
- `orasqill evidence brief [task-id]`, `orasqill diagnose [task-id]` — latest reported checks and repeated reported failures, not independent validation.
- `orasqill benchmark [task-id]`, `orasqill benchmark compare metrics.json` — actual byte sizes or caller-provided observed comparative metrics, not invented token estimates.

Use only relevant helpers. See `docs/command-reference.md` for limits and examples.

Recovery: use `plan recover` after verified stopped-writer/lock/lease recovery. Record actual identity with `handoff receive`; `handoff timeline` lists history. `begin` shows latest identity and fencing status only; no authority granted. See the command reference.

`orasqill skills catalog [query] --agent <runtime> --limit 5 --offset 0`: metadata-only discovery, not activation or permission. Read only the original selected Skill.

`orasqill begin --compact [task-id]` returns keyword/Boolean JSON for ordinary resumes. Full records remain mandatory for HIGH_RISK, audit, acceptance, scope change, uncertainty and incomplete briefs. See command reference.

- `orasqill knowledge catalog|board|context` — read-only compact skill metadata, paginated task board, or explicit task context with approximate budget; see `docs/command-reference.md`. No permission grants.

## Next-generation integration preview

- `knowledge layout|decisions|route|report|benchmark` — mapped docs, decision hints, compact reports and approximate byte benchmark. Writes require explicit apply/write.
- `handoff pause|activate|cancel|supersede <id>`, `handoff resume <id>`, `plan active <id>`, `plan progress <id>` — explicit lifecycle and intra-step recovery.
- `lease acquire|inspect|renew|transfer|recover|release|lock` — cooperative reservation and checkpoint mutex; no OS enforcement.
- `validate run|inspect` and `plan start --evidence-mode bound` — explicit command evidence and scoped freshness.
- `workspace doctor|identity|prepare-relocation|relocate`, `snapshot create|diff`, `rollback preview|restore`, `version`, `upgrade preview|apply|rollback-preview|rollback` — local verified operations; preview and actual authorization before mutations.

Read upstream `docs/command-reference.md` for exact flags, constraints and limits.
