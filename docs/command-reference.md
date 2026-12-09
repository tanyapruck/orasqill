# Command Reference

All Orasqill commands in one place, for developers who need more than the [quick start](../README.md#developer-guide). Run terminal commands from the intended project folder unless a command explicitly names another workspace.


Start workspace setup with **`oranit`**; enter Skill commands inside Claude Code or Codex, not in a terminal.

## 1. Set up a workspace

From the public Orasqill repository:

```sh
git clone https://github.com/tanyapruck/orasqill.git /path/to/orasqill
cd /path/to/orasqill
npm link
cd /path/to/your-workspace
oranit
```

To make user-invoked `/oranit` and `/configure-models` (Claude Code), or `$oranit` and `$configure-models` (Codex), available **before** project initialization, run `orasqill install-commands` after `npm link` and restart the agent session. It installs only those explicit commands at user level; the orchestrator and delegation Skills remain project-local. Check proposed changes with `--dry-run`; existing different files are preserved unless `--refresh` is requested.

| CLI command | Purpose |
|---|---|
| `oranit` | **Initialize only**: shared workspace state and separate Claude Code/Codex model candidates |
| `oranit --profile claude-led` | Create Claude Code's missing candidate only; leave Codex unchanged |
| `oranit --profile openai-led` | Create Codex's missing candidate only; leave Claude unchanged |
| `oranit --profile other` | Create an **optional Other Model** route with no model selected |
| `oranit --workspace /path/to/project` | Target a particular workspace |
| `oranit --dry-run` | Preview initialization without writing files |
| `orasqill install-commands` | Install user-level Claude/Codex invokable Skills; existing different files remain unchanged |
| `orasqill install-commands --dry-run` | Preview without changing user files |
| `orasqill install-commands --refresh` | Explicitly update existing installed user Skills |
| `orasqill install-commands --global [--dry-run] [--home <dir>]` | Install or update managed global instruction blocks in `.codex/AGENTS.md`, `.claude/CLAUDE.md`, and `.gemini/GEMINI.md` (verified for Antigravity App/`agy` CLI/IDE and Gemini CLI) |
| `orasqill skills audit [--agent all\|antigravity\|agy\|claude\|codex] [--budget <tokens>] [--format json\|table]` | Read-only context-weight audit recommending which skills or plugin bundles to disable |
| `orasqill configure` | Interactive mapping interview with preview, explicit approval and per-agent write |
| `orasqill --help` | List supported commands |
| `orasqill status` | Check whether the index matches current source |
| `orasqill locate "keyword"` | Find candidate files, symbols and approximate line numbers |
| `orasqill refresh` | Rebuild the index after source changes, leaving model config untouched |

New `oranit` installations scaffold `docs/decisions/README.md` and `docs/decisions/TEMPLATE.md` without overwriting existing files. Dry-run reports the files and the `AGENTS.md` owner-decision pointer; an existing `AGENTS.md` remains untouched and receives a suggested section for manual, owner-approved insertion. Before UI/copy/product changes, read the Accepted decisions for that area. See [Owner decisions](../docs/decisions/README.md).

When using `orasqill plan` or `orasqill handoff` through the linked CLI, start from the **intended initialized Git project**. Checkpoint files are written under that project's `.agent-workflow/state/`, not the shared Orasqill installation; an uninitialized project is rejected.

Without `npm link`, initialize with the source CLI directly. The `orasqill` command also has a Node entrypoint:

```sh
node /path/to/orasqill/.agent-workflow/bin/oranit.mjs --workspace /path/to/your-workspace
node /path/to/orasqill/.agent-workflow/bin/orasqill.mjs status --workspace /path/to/your-workspace
```

## 2. Commands inside Claude Code and Codex

| Goal | Claude Code | Codex |
|---|---|---|
| Initialize workspace | `/oranit` | `$oranit` |
| Review or change model/effort roles | `/configure-models` | `$configure-models` |
| Propose bounded multi-level delegation | `/delegate-tree` | `$delegate-tree` |

To start with a preset in Claude Code, use `/configure-models claude-led`. Agent execution depends on your connected runtime.

## 3. Inspect model config (read-only)

```sh
orasqill models preview claude-orchestrator
orasqill models preview openai-orchestrator
orasqill models preview other-orchestrator
orasqill models validate .agent-workflow/config.json
orasqill models resolve claude-code --workspace .
orasqill models resolve codex --workspace .
orasqill models resolve other --workspace .
```

To create an **agent-specific** mapping manually (only if that agent's route does not exist):

```sh
# macOS/Linux/Git Bash
mkdir -p .agent-workflow/routing
cp -n .agent-workflow/profiles/claude-orchestrator.json .agent-workflow/routing/claude-code.json
cp -n .agent-workflow/profiles/openai-orchestrator.json .agent-workflow/routing/codex.json
```

```powershell
# Windows PowerShell
New-Item -ItemType Directory -Force '.agent-workflow/routing' | Out-Null
if (-not (Test-Path '.agent-workflow/routing/claude-code.json')) {
  Copy-Item '.agent-workflow/profiles/claude-orchestrator.json' '.agent-workflow/routing/claude-code.json'
}
if (-not (Test-Path '.agent-workflow/routing/codex.json')) {
  Copy-Item '.agent-workflow/profiles/openai-orchestrator.json' '.agent-workflow/routing/codex.json'
}
```

Run `orasqill configure` for an interactive terminal interview: choose `claude-code`, `codex` or `other`, inspect the existing values, propose model/effort changes, then type `yes` to write the selected route. It will keep the profile `unconfirmed` and never launch a model. You can also use the model configuration Skill for the **explicitly selected target**. Claude Code edits only `routing/claude-code.json`, Codex only `routing/codex.json`; Other Model uses `routing/other.json` when the user selects it. The shared `.agent-workflow/config.json` is not a model selector. `resolve` previews candidate mappings without activating or switching agents.

## 4. Plan Ledger: execute and review an approved task

Example workflow for an agreed documentation task. Record actual work and test results.

```sh
orasqill plan start docs-demo \
  --goal "Improve an agreed README sentence" \
  --step "Make the agreed README edit" \
  --step "Inspect the diff" \
  --accept "The agreed README sentence is correct"

# After actually making the approved edit:
orasqill plan step docs-demo --step S1 --evidence "Inspected the modified README"
# After actually checking git diff:
orasqill plan step docs-demo --step S2 --evidence "git diff --check and diff inspection completed"
# Record the real result of the acceptance check (A1 refers to the first --accept):
orasqill plan check docs-demo --status pass --accept A1 --result "Checked the requested README sentence and diff"
orasqill plan report docs-demo
orasqill plan finish docs-demo
```

| Additional command | When to use |
|---|---|
| `orasqill plan finding <task-id> --description "..." --impact "..." --reason "..." --necessary yes\|no` | Log work outside the plan |
| `orasqill plan amend <task-id> --finding F1 --step "..." --approvalref "..."` | Amend **only after real user approval** |
| `orasqill plan review <task-id> --reviewer "..." --independent yes --result pass --evidence "..."` | Record an actual independent HIGH_RISK review |
| `orasqill handoff resume` | Continue a unique unfinished authorized task on the current branch |
| `orasqill handoff start\|checkpoint\|export\|finish <task-id> ...` | Legacy/manual handoff commands; cannot bypass locked-plan gates |

For acceptance checks, see [Plan execution](../.agents/skills/agent-workflow-orchestrator/references/plan-execution.md).

## 5. Nested delegation, task scheduling and handoffs

Use the Delegate Tree Skill, customize the [example tree](../.agent-workflow/examples/nested-tree.example.json) to your task and preview the proposed plan.

```sh
orasqill delegate plan nested-tree.json --locked-plan .agent-workflow/state/<task-id>/plan.json
orasqill delegate packet nested-tree.json otp --locked-plan .agent-workflow/state/<task-id>/plan.json
orasqill schedule <scheduler-tasks.json> --locked-plan .agent-workflow/state/<task-id>/plan.json
```

These commands prepare task proposals; execution depends on your connected agent runtime.

## 6. Verify installation, external Skills and tests

Verify a target project:

```sh
git rev-parse --verify HEAD                      # an initial commit exists
git branch --show-current                       # a nonempty named branch
orasqill deps list
# external-skills.lock.json registry is required for this command.
git check-ignore .agent-workflow/state/install-check/plan.json
# must exit 0: the future local plan file is ignored
```

Inspect external Skill references and audit installed Skill context weight (read-only):

```sh
orasqill deps list
orasqill deps check-updates --source matt
orasqill deps verify-file karpathy-guidelines /path/to/original/SKILL.md
orasqill deps verify-reference writing-for-agents skills/productivity/writing-for-agents/SKILL-MECHANICS.md /path/to/original/SKILL-MECHANICS.md
orasqill skills audit --agent all --format table
orasqill skills audit --agent agy --budget 4000 --format json
```

From the **Orasqill source checkout** (not a minimal destination install), run:

```sh
npm test
```

## 7. Manual installation (only when not using `oranit`)

The commands below are alternatives to `oranit` when you need manual installation. Compare files before replacing them. Keep `.agent-workflow/LICENSE.orasqill.txt` with any copied Orasqill files; the target project's own `LICENSE` must remain untouched.

**macOS, Linux or Git Bash**

```sh
git clone https://github.com/tanyapruck/orasqill.git /path/to/orasqill
cd /path/to/your-project
mkdir -p .agents/skills .agent-workflow
cp -R /path/to/orasqill/.agents/skills/agent-workflow-orchestrator .agents/skills/
cp -R /path/to/orasqill/.agents/skills/configure-models .agents/skills/
cp -R /path/to/orasqill/.agents/skills/oranit .agents/skills/
cp -R /path/to/orasqill/.agents/skills/delegate-tree .agents/skills/
cp -R /path/to/orasqill/.agent-workflow/bin .agent-workflow/
cp /path/to/orasqill/.agent-workflow/external-skills.lock.json .agent-workflow/
cp -n /path/to/orasqill/.agent-workflow/LICENSE.orasqill.txt .agent-workflow/
cp /path/to/orasqill/.agent-workflow/config.example.json .agent-workflow/
cp -R /path/to/orasqill/.agent-workflow/profiles .agent-workflow/
cp -R /path/to/orasqill/.agent-workflow/examples .agent-workflow/
mkdir -p docs/decisions
cp -n /path/to/orasqill/docs/decisions/README.md docs/decisions/
cp -n /path/to/orasqill/docs/decisions/TEMPLATE.md docs/decisions/
```

**Windows PowerShell**

```powershell
$src = 'C:\path\to\orasqill'
New-Item -ItemType Directory -Force '.agents\skills', '.agent-workflow' | Out-Null
Copy-Item -Recurse (Join-Path $src '.agents\skills\agent-workflow-orchestrator') '.agents\skills\'
Copy-Item -Recurse (Join-Path $src '.agents\skills\configure-models') '.agents\skills\'
Copy-Item -Recurse (Join-Path $src '.agents\skills\oranit') '.agents\skills\'
Copy-Item -Recurse (Join-Path $src '.agents\skills\delegate-tree') '.agents\skills\'
Copy-Item -Recurse (Join-Path $src '.agent-workflow\bin') '.agent-workflow\'
Copy-Item (Join-Path $src '.agent-workflow\external-skills.lock.json') '.agent-workflow\'
if (-not (Test-Path '.agent-workflow\LICENSE.orasqill.txt')) {
  Copy-Item (Join-Path $src '.agent-workflow\LICENSE.orasqill.txt') '.agent-workflow\'
}
Copy-Item (Join-Path $src '.agent-workflow\config.example.json') '.agent-workflow\'
Copy-Item -Recurse (Join-Path $src '.agent-workflow\profiles') '.agent-workflow\'
Copy-Item -Recurse (Join-Path $src '.agent-workflow\examples') '.agent-workflow\'
New-Item -ItemType Directory -Force 'docs\decisions' | Out-Null
foreach ($name in @('README.md', 'TEMPLATE.md')) {
  $destination = Join-Path 'docs\decisions' $name
  if (-not (Test-Path $destination)) {
    Copy-Item (Join-Path $src ('docs\decisions\' + $name)) $destination
  }
}
```

To install Claude Code commands manually, copy the [Orchestrator adapter](../.agents/skills/agent-workflow-orchestrator/SKILL.md) and the command adapters into `.claude/skills/`:

```sh
mkdir -p .claude/skills
cp -R /path/to/orasqill/.claude/skills/configure-models .claude/skills/
cp -R /path/to/orasqill/.claude/skills/oranit .claude/skills/
cp -R /path/to/orasqill/.claude/skills/delegate-tree .claude/skills/
```

```powershell
New-Item -ItemType Directory -Force '.claude\skills' | Out-Null
Copy-Item -Recurse (Join-Path $src '.claude\skills\configure-models') '.claude\skills\'
Copy-Item -Recurse (Join-Path $src '.claude\skills\oranit') '.claude\skills\'
Copy-Item -Recurse (Join-Path $src '.claude\skills\delegate-tree') '.claude\skills\'
```

Merge these lines into the destination project's `.gitignore` (keep any existing entries):

```gitignore
.agent-workflow/state/
.agent-workflow/config.json
.agent-workflow/routing/
.agent-workflow/index/
```


### Compact workflow (Decision 0002)

Once the owner approves a bounded plan, execute within it without repeated approvals. Use these optional helpers from the initialized project; they never grant permissions, launch models or change audit eligibility.

```sh
orasqill begin
orasqill plan start task-1 --goal "Fix the behavior" --step "Implement and test" --accept "Relevant tests pass" --allowed src/ --approvalref "Owner approved plan"
orasqill plan progress task-1 --step S1 --evidence "Edit complete; next run tests"
orasqill begin task-1
orasqill gate execute task-1
orasqill evidence brief task-1
orasqill gate finish task-1
```

If an exact protected action was explicitly approved with the plan, record e.g. `--authorize "merge:repo/pr/123"` (repeat for other exact targets). This is reported metadata only; verify actual approval. Audit assignments cannot use this option.

| Optional command | Purpose and limit |
|---|---|
| `orasqill begin [task-id]` | Resolve current branch, index and active task. No task -> PLAN_REQUIRED; ambiguity blocks. Follow the brief or read full records on FULL_RECORD_REQUIRED. |
| `orasqill context [task-id]` | Compact context plus receipt. |
| `orasqill context --delta [task-id] --since <receipt> --same-session yes` | Omit repeated history only when the actual same-session baseline and bounded source/task fingerprint match. Otherwise send full brief. Unreadable, large or unsupported source falls back to full context. Ignored files and runtime activation are not certified. |
| `orasqill gate execute\|audit\|finish [task-id]` | Read-only structural status. Exit 3 for blocked or verification-required gate (2 for errors); never use a structural result as approval. |
| `orasqill decisions resolve [query]` | Rank Accepted decision links; do not omit uncertain matches. Read actual rules. |
| `orasqill skills resolve <query> [--agent codex\|claude\|agy\|all] [--home <path>]` | Installed-skill discovery hints; verify required original skill in executing runtime. |
| `orasqill impact [query]` | Bounded changed-file, text-reference and optional locator hints; not dependency proof. |
| `orasqill evidence brief [task-id]` / `orasqill diagnose [task-id]` | Latest reported checks, missing/failed acceptance and repeated reported failure signatures; inspect actual evidence, not just summaries. |
| `orasqill benchmark [task-id]` | Compare UTF-8 bytes in full records and brief; not a token measurement. |
| `orasqill benchmark compare metrics.json` | Compare reported observed metrics of equivalent baseline/candidate trials. |

For behavioral benchmarks, repeat matched trials using the same task, model, effort, starting state, tools and acceptance criteria, including an interrupted/resumed task. Supply measured total provider tokens including orchestration and recovery; no synthetic estimates. The input schema is `scenario`, `model`, `effort`, `equivalent: true`, and two objects `baseline` / `candidate` each containing nonnegative integers `tokens` (positive), `approvals`, `interventions`, `planRecreations`, `violations`, `wallMs`, and booleans `success`, `recovered`. The comparator does not certify the trial data. Do not replace full audit evidence with a benchmark score.

These helpers support initialized Git and non-Git workspaces. Non-Git delta falls back to the full brief; nested workspace routing and full next-generation integration remain separate. Local ignored checkpoints do not travel through Git; sanitize and transfer deliberately when changing machines.

#### Writer recovery and handoff timeline
- `plan start ... --lease-required yes --agent <name> --model <actual-model> --effort <actual-effort>`: explicit-path resumable task, metadata reported; all three identity flags or none.
- `lease acquire <id> --agent <name> --approvalref <ref> --token-file <private absolute path>`: trusted host obtains token and sets ORASQILL_LEASE_TOKEN_FILE. Transfer/recover require prior writer stopped and expected epoch; no automatic takeover.
- `handoff receive <id> --agent <name> --model <actual-model> --effort <actual-effort> --writer-stopped yes --approvalref <ref>`: append owner-directed receiver metadata after fencing; not audit authorization.
- `handoff timeline <id>`: compact identity history; begin displays latest only. The ledger retains the reported approval reference and stopped-writer confirmation; repeated identical receivers in one lease epoch (or unfenced legacy history) are deduplicated.
- `handoff checkpoint <id> --resolve-blocker <exact text> --reason <verified resolution>`: remove a resolved operational blocker, preserve history; does not approve findings or scope.
- `plan recover <id> --writer-stopped yes --approvalref <ref>`: recover an interrupted checkpoint after resolving the stale write lock and lease. Never rolls back source changes.
- `begin` / `gate`: exit 3 = not ready, exit 2 = error; read-only diagnostics need no lease. Legacy/unfenced tasks and unknown identity must be verified manually. Scope binding v2 detects missing/changed plan metadata and Git changes relative to the original dirty-worktree baseline, including forbidden-only scope. An unavailable baseline refuses a new scoped plan start with SCOPE_VERIFICATION_UNAVAILABLE; existing unverified scoped baselines block automated finish. No automatic override or re-baseline. Resolve unsafe/excluded inputs before starting scoped tasks. If already started, preserve the checkpoint and obtain explicit owner-directed manual reconciliation; do not claim automated scope verification. Ignored files, complex legacy scopes and non-Git dependencies require live inspection. This is cooperative detection, not authorization or tamper-proof security.
- `validate` records unauthenticated command evidence, not test correctness. With a valid writer lease it releases the repository lock during the command, then rechecks the lease, generation, checkpoint and source before recording. Unfenced legacy validation retains the conservative lock. Child commands do not inherit Orasqill lease-token environment variables. Git evidence includes bounded dirty/untracked workspace fingerprints; excluded/oversized paths fail closed. Non-Git checks declared scope and explicit read-only dependencies (repeat `--dependency <relative-path>`); ignored inputs not covered by either must be independently inspected.

Lease is intentionally explicit for backward compatibility; new resumable explicit-path plans must request `--lease-required yes` under the skill. Host setup is required before execution. No automatic model failover, authorization grant or old-binary fencing. `context --delta` is optional and not proven to reduce provider tokens compared to a plain brief.

### Compact skill discovery
`orasqill skills catalog [query] --agent codex --limit 5 --offset 0` lists bounded metadata with same-name conflicts, not bodies. It never installs, activates, disables or grants authority. Use the executing runtime's original skill for applicable work; do not enumerate all skills merely because a catalog exists. Games' existing `knowledge catalog` shares the same resolver. The compact SKILL.md retains mandatory gates; detailed guidance remains in references/workflow-detail.md.


### Keyword resume (compact)
`orasqill begin [task-id] --compact` returns typed JSON. `readPolicy` is BRIEF_SUFFICIENT or FULL_RECORD_REQUIRED; `brief.fullRecord`, `approvalNeeded` and `blocked` are computed from the ledger. `structuralReady` is not authority; verify runtime, writer, scope, required skills and actual user approval. Ordinary next-step resumes should not reread full records when BRIEF_SUFFICIENT and sufficient for the actual task. HIGH_RISK, validation/acceptance, uncertainty, audit, scope changes and truncated constraints require the original records. Use short keywords, IDs, paths and observed results for routine progress; retain complete requirements, exclusions, and necessary evidence in canonical records. No silent truncation of binding constraints. The default human-readable begin output remains supported.
New scoped Git plan starts refuse unavailable baselines before creating task.json or plan.json. Excluded names may be classified within authorized path scope without reading contents; bound evidence remains strict, unsafe/oversized inputs and preexisting excluded outside-scope paths remain blocked. Name membership does not grant authority to read or modify secrets. A task with unverified original baseline must not silently rebaseline.

### Combined validation
`orasqill validate run <task-id> --accept A1 --label tests --approvalref <actual-ref> --record yes --step S3 -- node --test tests/example.test.mjs` runs the explicit approved test, captures command/source evidence, and records the acceptance check in one invocation. The optional step must be the next approved validation step; it completes only on pass. Failed/blocked tests record their status without completing the step. Evidence is not independent acceptance. The checked state lock and checkpoint journal prevent partial ledger updates, and source/lease checks remain required. Do not use this to skip earlier implementation steps. No no-op pre-edit progress entry for short edits; record meaningful progress on long steps. Existing validate run without --record remains evidence-only.

### Host-managed short resume (opt-in)
For an explicitly owner-selected, stopped-writer handoff in a scoped Git STANDARD/TRIVIAL task with bound evidence, the trusted host may run `host prepare <id> --agent <actual> --model <actual> --effort <actual> --writer-stopped yes --approvalref <actual-ref>` with the already transferred lease. It returns compact begin data and a checkpoint receipt. Give the worker only the necessary brief, actual skill and implementation task; no redundant ledger calls. After the worker stops, the host independently inspects the implementation and scope, then runs `host record <id> --receipt <receipt> --step S2 --validation-step S3 --evidence <observed-change> --accept A1 --label tests --approvalref <actual-ref> --worker-stopped yes -- node --test tests/example.test.mjs` using the same lease. Only the next two approved steps, implementation then validation, are eligible; the host must verify that they actually are those stages and the command is the approved test. Both steps are committed only after test success; fail/blocked retains both pending and records the failed check. Any checkpoint/lease change invalidates the receipt. Do not use this on long running steps where meaningful progress needs durable checkpoints, HIGH_RISK, full-record-required or unverified scope tasks. The receipt is a consistency check, not an authorization token. No auto-launch, auto-acceptance, auto-review or claim that passing a test proves the entire requirement. Host checks real identity, permission, source and test semantics.

### Action-needed status and bound-evidence readiness
On `begin` / `gate execute`, exit 3 with readPolicy FULL_RECORD_REQUIRED means read original records and verify the nextStep (or validation if null); it is not an instruction to abandon the task or downgrade risk. A CHECKPOINT_CHANGED response means retry the read after the writer is idle. For new bound plans and host preparation, preflight names, types and limits without reading excluded contents. BOUND_EVIDENCE_UNAVAILABLE means resolve the incompatible scope/source before starting or resuming; do not weaken exclusions, auto-rebaseline or claim bound validation. Strict validation may still detect later changes or unavailable content. Names-only readiness is not evidence of source integrity.
