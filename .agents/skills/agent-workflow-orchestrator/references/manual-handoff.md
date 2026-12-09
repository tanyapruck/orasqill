# Manual Agent-to-Agent Handoff

No quota daemon, provider launcher, automatic switch or unapproved ownership transfer. User (or authorized parent with corresponding scope) selects the receiving agent. First writer stops before the receiver edits. From the same named-branch Git worktree:

```sh
orasqill handoff resume
```

The resolver finds **exactly one** unfinished task for the current branch, refreshes its `handoff.md` and reports a path. Read it together with `plan.md`, including pending steps and approval-required findings. Verify actual branch/HEAD/status/diff and source task objective. If ambiguous, ask which task rather than selecting the newest. For another computer/worktree, the local ignored checkpoint does not transfer through Git: deliberately provide a sanitized handoff and the matching Git changes.

For a read-only summary, use `orasqill handoff resume --brief [task-id]`. It shows the latest recorded progress, next step, blockers, scope and source paths without refreshing either file. Specify the task ID only to disambiguate unfinished tasks on the current branch. Use the brief for routine continuation; inspect the full record before changing scope, deciding audit or acceptance, or whenever details are truncated, incomplete or contradictory. Verify the prior writer, live Git identity and actual authorization regardless of format.

Manual CLI also offers `start`, `checkpoint`, `export`, `finish`; on orchestrated work the preferred start and finish go through `orasqill plan`. The two finish entrypoints share Plan Completion Gates so an unfinished plan cannot vanish from `resume`. Legacy unplanned TRIVIAL/STANDARD tasks are closable for compatibility. **Legacy HIGH_RISK handoffs without a locked plan stay blocked**: `orasqill plan start` cannot attach a plan to an existing task ID and must not overwrite historical evidence. Preserve the original checkpoint. If work must continue, obtain explicit user authorization to establish a *new* locked task ID and plan on the verified branch, carrying forward the original scope and unresolved risks. Validate and obtain independent eligible review there. This does not retroactively finish the original legacy handoff.

Example optional user utterance addressed to Claude: `Codex เต็ม ทำงานต่อเลย`. This is **not a global provider preference**; it authorizes taking over an already-authorized Codex task only after the former writer is idle. Load any project-specific Claude L2 supplement if present; this generic package does not auto-install one.

**Brief safety:** `FULL_RECORD_REQUIRED` means the goal, next step, scope, acceptance criteria or locked plan is incomplete; stop execution and inspect full records. The initial primary baseline is reported metadata, not proof of active runtime or approval; UNKNOWN blocks formal audit until verified.

For Decision 0002, prefer `orasqill begin [task-id]` when available. Record meaningful intra-step progress through `plan progress` before a quota/context limit; resume the same task, not a new plan. If abrupt interruption occurred between checkpoints, recover only from recorded evidence and actual live diff. An initial approval envelope records exact action targets but never proves authorization; do not ask again for an already verified in-scope authorization. A successor does not inherit audit authority automatically.
