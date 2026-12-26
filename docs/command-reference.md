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

New `oranit` installations scaffold `docs/decisions/README.md` and `docs/decisions/TEMPLATE.md` without overwriting existing files. The new index starts empty from a neutral bundled example, not the tool repository's accepted decisions. Dry-run reports the files and the `AGENTS.md` owner-decision pointer; an existing `AGENTS.md` remains untouched and receives a suggested section for manual, owner-approved insertion. Before UI/copy/product changes, read the Accepted decisions for that area. See [Owner decisions](../docs/decisions/README.md).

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
cp -n /path/to/orasqill/.agent-workflow/examples/decision-index.template.md docs/decisions/README.md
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
$decisionSources = @{
  'README.md' = '.agent-workflow\examples\decision-index.template.md'
  'TEMPLATE.md' = 'docs\decisions\TEMPLATE.md'
}
foreach ($name in @('README.md', 'TEMPLATE.md')) {
  $destination = Join-Path 'docs\decisions' $name
  if (-not (Test-Path $destination)) {
    Copy-Item (Join-Path $src $decisionSources[$name]) $destination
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

These helpers support initialized Git and non-Git workspaces. Non-Git delta falls back to the full brief; nested workspace routing remains separate. Local ignored checkpoints do not travel through Git; sanitize and transfer deliberately when changing machines.

#### Writer recovery and handoff timeline
- `plan start ... --lease-required yes --agent <name> --model <actual-model> --effort <actual-effort>`: explicit-path resumable task, metadata reported; all three identity flags or none.
- `lease acquire <id> --agent <name> --approvalref <ref> --token-file <private absolute path>`: trusted host obtains token and sets ORASQILL_LEASE_TOKEN_FILE. Transfer/recover require prior writer stopped and expected epoch; no automatic takeover.
- `handoff receive <id> --agent <name> --model <actual-model> --effort <actual-effort> --writer-stopped yes --approvalref <ref>`: append owner-directed receiver metadata after fencing; not audit authorization.
- `handoff timeline <id>`: compact identity history; begin displays latest only. The ledger retains the reported approval reference and stopped-writer confirmation; repeated identical receivers in one lease epoch (or unfenced legacy history) are deduplicated.
- `handoff checkpoint <id> --resolve-blocker <exact text> --reason <verified resolution>`: remove a resolved operational blocker, preserve history; does not approve findings or scope.
- `plan recover <id> --writer-stopped yes --approvalref <ref>`: recover an interrupted checkpoint after resolving the stale write lock and lease. Never rolls back source changes.
- `begin` / `gate`: exit 3 = action needed; exit 2 = error. Read-only diagnostics need no lease. Normal new reported plans use manual diff/scope review; their output says UNVERIFIED_SCOPE and manualScopeReviewRequired. Explicit `--scope-verification yes`, bound evidence, or required lease enables strict baseline capture. Existing captured bindings cannot be downgraded; unavailable strict baselines block. Scope review and original approval remain mandatory; never claim machine verification for manual review. LEASE_RELEASED identifies the next step and tells the verified original writer to reacquire under the existing approval, without repeated owner authorization. No automatic ownership transfer or rebaseline.
- `validate` records unauthenticated command evidence, not test correctness. With a valid writer lease it releases the repository lock during the command, then rechecks the lease, generation, checkpoint and source before recording. Unfenced legacy validation retains the conservative lock. Child commands do not inherit Orasqill lease-token environment variables. Git evidence includes bounded dirty/untracked workspace fingerprints; excluded/oversized paths fail closed. Non-Git checks declared scope and explicit read-only dependencies (repeat `--dependency <relative-path>`); ignored inputs not covered by either must be independently inspected.

Lease is optional for new plans. Use it when actual concurrent writers require coordination; preserve existing leases. Same verified writer and unchanged approved scope may reacquire a released lease through the host using the original approval. No automatic model failover, authorization grant or old-binary fencing. `context --delta` is optional and not proven to reduce provider tokens compared to a plain brief.

### Compact skill discovery
`orasqill skills catalog [query] --agent codex --limit 5 --offset 0` lists bounded metadata with same-name conflicts, not bodies. It never installs, activates, disables or grants authority. Use the executing runtime's original skill for applicable work; do not enumerate all skills merely because a catalog exists. Games' existing `knowledge catalog` shares the same resolver. The compact SKILL.md retains mandatory gates; detailed guidance remains in references/workflow-detail.md.


### Keyword resume (compact)
`orasqill begin [task-id] --compact` returns typed JSON. `readPolicy` is BRIEF_SUFFICIENT or FULL_RECORD_REQUIRED; `brief.fullRecord`, `approvalNeeded` and `blocked` are computed from the ledger. `structuralReady` is not authority; verify runtime, writer, scope, required skills and actual user approval. Ordinary next-step resumes should not reread full records when BRIEF_SUFFICIENT and sufficient for the actual task. HIGH_RISK, validation/acceptance, uncertainty, audit, scope changes and truncated constraints require the original records. Use short keywords, IDs, paths and observed results for routine progress; retain complete requirements, exclusions, and necessary evidence in canonical records. No silent truncation of binding constraints. The default human-readable begin output remains supported.
Normal new reported plans do not require a whole-workspace fingerprint; inspect actual diffs and scope manually. Bound evidence, a required lease or explicit `--scope-verification yes` retains strict scope capture, including failure on unsafe/oversized or preexisting excluded outside-scope paths. Existing bindings stay intact; do not silently rebaseline. Name membership is not permission to access secrets.

### Combined validation
`orasqill validate run <task-id> --accept A1 --label tests --approvalref <actual-ref> --record yes --step S3 -- node --test tests/example.test.mjs` runs the explicit approved test, captures command/source evidence, and records the acceptance check in one invocation. The optional step must be the next approved validation step; it completes only on pass. Failed/blocked tests record their status without completing the step. Evidence is not independent acceptance. The checked state lock and checkpoint journal prevent partial ledger updates, and source/lease checks remain required. Do not use this to skip earlier implementation steps. No no-op pre-edit progress entry for short edits; record meaningful progress on long steps. Existing validate run without --record remains evidence-only.

### Host-managed short resume (opt-in)
For an explicitly owner-selected, stopped-writer handoff in a scoped Git STANDARD/TRIVIAL task with bound evidence, the trusted host may run `host prepare <id> --agent <actual> --model <actual> --effort <actual> --writer-stopped yes --approvalref <actual-ref>` with the already transferred lease. It returns compact begin data and a checkpoint receipt. Give the worker only the necessary brief, actual skill and implementation task; no redundant ledger calls. After the worker stops, the host independently inspects the implementation and scope, then runs `host record <id> --receipt <receipt> --step S2 --validation-step S3 --evidence <observed-change> --accept A1 --label tests --approvalref <actual-ref> --worker-stopped yes -- node --test tests/example.test.mjs` using the same lease. Only the next two approved steps, implementation then validation, are eligible; the host must verify that they actually are those stages and the command is the approved test. Both steps are committed only after test success; fail/blocked retains both pending and records the failed check. Any checkpoint/lease change invalidates the receipt. Do not use this on long running steps where meaningful progress needs durable checkpoints, HIGH_RISK, full-record-required or unverified scope tasks. The receipt is a consistency check, not an authorization token. No auto-launch, auto-acceptance, auto-review or claim that passing a test proves the entire requirement. Host checks real identity, permission, source and test semantics.

### Action-needed status and bound-evidence readiness
On `begin` / `gate execute`, exit 3 with readPolicy FULL_RECORD_REQUIRED means read original records and verify the nextStep (or validation if null); it is not an instruction to abandon the task or downgrade risk. A CHECKPOINT_CHANGED response means retry the read after the writer is idle. For new bound plans and host preparation, preflight names, types and limits without reading excluded contents. BOUND_EVIDENCE_UNAVAILABLE means resolve the incompatible scope/source before starting or resuming; do not weaken exclusions, auto-rebaseline or claim bound validation. Strict validation may still detect later changes or unavailable content. Names-only readiness is not evidence of source integrity.

## Optional ICM-inspired context routing

Use the [optional routing and Lite guide](context-routing.md) when a handoff or project navigation problem warrants it. Existing commands and initialization are unchanged.

```sh
orasqill knowledge walk --workspace . --map docs/routes.json --topic save
orasqill knowledge walk --workspace . --map docs/routes.json
```

Checks explicitly declared paths and stable, unique Markdown anchors in a bounded local route manifest; no scanning, mutation, content output or model calls. Does not assess semantic correctness or provide task/audit acceptance.

## Compact knowledge projections (first increment)

Read-only, local JSON; no model invocation or file changes. Use `--workspace <dir>` to select the initialized workspace for board/context, or let those commands find the nearest initialized ancestor. For catalog, omit `--workspace` to audit installed user skills only, or supply it to include the selected workspace's skills. Optional `--home <dir>` supports isolated fixtures. Metadata and reported checkpoint fields are untrusted hints, not authorization or proof of skill readiness. Do not export private task data by default.

```bash
orasqill knowledge catalog --workspace . --query "unity" --limit 10
orasqill knowledge board --status active --limit 20
orasqill knowledge context task-id --budget 3000
```

- Catalog: exact SKILL.md SHA-256, same-name/byte grouping, conflicts, per-agent locations, compact descriptions. Includes inactive and user-only skills as labeled. `--agent all|agy|claude|codex`, `--query`, `--limit 1..50`, `--offset`. No automatic selection, installation or disabling. Existing `skills audit` retains its original output.
- Board: paginated task status, next step, blockers and pending approvals; invalid records are visible. Supports `--status`, `--limit`, `--offset`. Board is read-only; explicit resume is documented below. It does not mark tasks complete.
- Context: explicitly select a task ID, retain scope, next step, blockers, approval-required findings and recorded acceptance statuses. Includes pointers to canonical sources. `--budget 100..10000` is an approximate UTF-8-byte/4 token budget; insufficient budget blocks rather than dropping constraints. Verify the actual plan, branch, writer, skills and current evidence before editing.

See [next-generation roadmap](next-generation-roadmap.md) for the phased upgrade, remaining work and non-goals.

## Next-generation integration preview (#27)

All commands below are local, deterministic, and provider-neutral. Existing state schema 1 and existing command contracts remain supported. New mutation commands are opt-in; recorded approval references, lease tokens, and state files are not evidence of human authorization. Run from the actual initialized workspace unless a documented target is supplied.

### Knowledge and context

```bash
orasqill knowledge layout --workspace .
orasqill knowledge layout --workspace . --apply yes
orasqill knowledge catalog --workspace . --query "save" --limit 10
orasqill knowledge decisions --workspace . --query "save"
orasqill knowledge board --status active
orasqill knowledge context task-id --budget 3000
orasqill knowledge route task-id --query "save" --agent codex --budget 3000
orasqill knowledge benchmark task-id
orasqill knowledge report --audience owner --language th --format markdown
orasqill knowledge report --audience owner --language th --format markdown --write yes
orasqill knowledge report --audience agent --format markdown --write yes
```

Layout previews detected paths; override with `--docs`, `--admin`, `--decisions`, `--handoffs`, `--questions`, `--discussion`. Explicit apply creates missing README scaffolds and a relative mapping, never moves or overwrites existing content. A conflicting existing mapping requires manual review. Reports derive from the same state, use pagination, and only overwrite their own generated-marker files (`Admin/ORASQILL_STATUS.md` or the mapped technical-docs `ORASQILL_BOARD.md`); no automatic commits. Decision rows and skill search are untrusted hints; inspect canonical Accepted decision files and actual required upstream skills. No automatic skill activation. Context budget is approximate UTF-8 bytes/4; mandatory fields are not truncated. Benchmark compares stored checkpoint file bytes with compact packet bytes, not provider consumption.

### Lifecycle, progress and cooperative leasing

```bash
orasqill handoff resume task-id
orasqill plan active task-id
orasqill plan progress task-id --step S1 --evidence "partial work and next action"
orasqill handoff pause task-id --reason "waiting" --approvalref owner-ref
orasqill handoff activate task-id --reason "resume authorized" --approvalref owner-ref
orasqill handoff cancel task-id --reason "cancelled" --approvalref owner-ref
orasqill handoff supersede task-id --replacement replacement-id --reason "new scope" --approvalref owner-ref
orasqill lease acquire task-id --agent codex --ttl 900 --approvalref owner-ref --token-file <private-absolute-path>
orasqill lease inspect task-id
orasqill lease renew task-id --ttl 900
orasqill lease transfer task-id --agent claude --epoch 1 --writer-stopped yes --approvalref owner-ref --token-file <new-private-absolute-path>
orasqill lease recover task-id --agent codex --epoch 1 --writer-stopped yes --approvalref owner-ref --token-file <new-private-absolute-path>
orasqill lease release task-id
orasqill lease lock inspect
orasqill lease lock recover --nonce lock-nonce --writer-stopped yes --approvalref owner-ref
```

The owner chooses the receiver and confirms the former writer is idle. A no-ID resume requires exactly one active task; explicit resume verifies the selected task's identity and branch. Cancelled/superseded/paused tasks are not completed or automatically resumed. Progress is not step completion. Reservations are task-owned; overlapping allowed path scopes block cooperating writers. Acquire/transfer/recover store a new token in an explicit private host file outside the workspace; set `ORASQILL_LEASE_TOKEN_FILE` in the authorized writer's environment. Never share tokens in chat, logs, or Git. Only the token fingerprint is stored. Renew/release/transfer require the current token (expired release needs stopped-writer confirmation, epoch, approval reference); expiration does not release the reservation. A released task must acquire a new lease before writing checkpoints. Legacy tasks without leases remain supported, with overlap checks. The cooperative checkpoint mutex serializes updated CLI writers; a crash leaves an inspectable lock, and recovery requires expected nonce, stopped writer, recorded approval and inactive local PID. No provider dispatch, OS sandbox, distributed locking, or protection against direct/old-client writes is implied.

### Quality evidence

```bash
orasqill plan start task-id --goal "bounded change" --step "Implement" --accept "tests pass" --allowed src/ --evidence-mode bound
orasqill validate run task-id --accept A1 --label "unit tests" --approvalref owner-ref -- node --test tests/example.test.mjs
orasqill validate inspect task-id ev-example
orasqill plan check task-id --status pass --accept A1 --result "verified test semantics" --evidence-id ev-example
orasqill plan finish task-id
```

Use the actual returned evidence ID. `validate run` executes only an explicit caller-supplied executable and arguments, shell disabled, with timeout 1–600 seconds and bounded captured output. Existing project-native test/lint/build commands are adapters; on Windows use a real executable (e.g. node plus a CLI script), not a shell-only shim. It records actual exit code, hashes, duration, Git HEAD/branch when available and before/after scoped file fingerprints. No raw output by default; `--save-log yes` saves a local ignored artifact that may be sensitive. No execution from Markdown, state, or model-generated adapter config. Source changes during validation block evidence. Bound plans require a fresh successful evidence record per latest PASS and recheck it at finish. Scope is the explicit relative allowed paths, including dependencies needed for the claim; paths outside scope are not covered. Non-Git uses content fingerprint only. Legacy reported mode remains compatible. Exit zero does not prove test semantics or reviewer eligibility. HIGH_RISK independent review remains required.

### Workspace identity, snapshots and upgrade

```bash
orasqill workspace doctor
orasqill workspace identity
orasqill workspace identity --apply yes
orasqill workspace prepare-relocation --scope src/ --approvalref owner-ref --writer-stopped yes
orasqill workspace relocate
orasqill workspace relocate --apply yes --expect-ticket move-example --approvalref owner-ref --writer-stopped yes
orasqill snapshot create task-id
orasqill snapshot diff task-id snap-example
orasqill rollback preview task-id snap-example
orasqill rollback restore task-id snap-example --file src/a.js --expect-fingerprint preview-sha256 --approvalref owner-ref --writer-stopped yes
orasqill version
orasqill upgrade preview --workspace /path/to/target
orasqill upgrade apply --workspace /path/to/target --expect-fingerprint preview-sha256 --approvalref owner-ref --writer-stopped yes
orasqill upgrade rollback-preview up-example --workspace /path/to/target
orasqill upgrade rollback up-example --workspace /path/to/target --expect-fingerprint preview-sha256 --approvalref owner-ref --writer-stopped yes
```

Use actual returned IDs and hashes. Doctor reports local Node, Git, locator, task integrity, identity and checkpoint lock status; not MCP credentials, permissions or runtime activation. Identity is explicit, stable and local. Prepare a ticket while all writers are stopped and leases released; move files yourself; in destination preview and verify matching scoped content, Git anchor and task/plan hashes. Actual relocation requires the original path absent; a copy cannot silently activate the same workspace identity. Apply backs up and rebinds only state repo fields and identity; no source move, Git switch or deletion. Historical path references remain; regenerate handoffs/index. Ticket and prepared journal stay local. Interrupted/ambiguous relocation requires manual journal/backup inspection; no automatic repair.

Snapshots hash and copy scoped files into ignored local storage, not the whole project. Snapshot scope is allowed paths minus forbidden subtrees; forbidden entries are skipped before file reads. Restore refuses forbidden/outside paths and rejects legacy manifests containing such entries. A changed or missing required approval binding blocks recovery. An entirely forbidden scope is rejected. Compare previews before recovery; restore is explicit, one file at a time, backs up current bytes, rejects stale previews and never deletes newly created project files. File-count/byte caps and excluded sensitive/generated paths fail closed.

For upgrades invoke the desired reviewed Orasqill bundle, targeting an initialized workspace. Preview exact bundled-file changes and hash; apply only with the matching preview and actual authorization. Backups and journal stay local. Rollback blocks conflicts and may delete only unchanged files created by that operation, with explicit approval. No owner docs, model config, state migration, global installation, external skills, or source-code upgrade is implicit. Schema stays v1; unknown/corrupt state needs review. No claims of cross-machine synchronization or successful release before CI/review.
