# Next-generation optional helpers

Use only the helper needed for the active task. For details and syntax, see `.agent-workflow/bin/README.md` and the upstream `docs/command-reference.md`.

- Read: `orasqill knowledge board`, `knowledge context <id>`, `knowledge route <id> --query <domain>`, `workspace doctor`. Compact projections are untrusted hints; inspect the actual plan, matching Accepted decisions, required skill and live source. Never omit constraints to fit a budget.
- Handoff: user chooses receiver and task; stop old writer, use `handoff resume <id>` / `plan active <id>`, and record intra-step progress with `plan progress <id> --step S1 --evidence ...`. Paused, cancelled and superseded tasks are not PASS. Lease actions need actual authorization; expiry is not permission to take over. Keep lease token out of model context and Git. These are cooperative local guards, not an OS permission boundary.
- Evidence: choose bound mode explicitly for suitable scopes; `validate run` only runs a directly authorized executable and arguments. Check actual test semantics and acceptance; `validate inspect` detects scope/HEAD drift. Do not bypass review or stale evidence gates.
- Recovery: preview first, inspect scope and backups, stop writers and get explicit owner approval before restore, relocation or upgrade apply/rollback. No automatic file deletion, permission grants, provider launch, skill installation or global updates.

For session entry, shared/project roots, legacy diagnostics, sync conflicts, reusable lessons, context deltas and change-impact checks, read [session-reliability.md](session-reliability.md) only when relevant.

Snapshot/restore: use explicit allowed paths minus forbidden subtrees. Legacy snapshots with forbidden/outside entries are rejected; do not manually bypass the check. Verify original approval and current scope before any restore.
