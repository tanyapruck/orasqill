# Optional context routing and Lite handoff

Use only what helps. Ordinary work does not need to create these files, run a checker, or read this guide every time. Full Orasqill workflows and existing installations remain unchanged.

## Choose the lighter path

For a project that wants a quiet handoff convention instead of a new runtime, the optional [Orasqill Lite skill](../.agents/skills/orasqill-lite/SKILL.md) uses one existing handoff note for a lead and scoped briefs for workers. It needs neither Node nor a daemon. It does not install automatically or supersede an active plan, owner rules, code-writing prerequisites, independent review, or audit authority.

Copy the single SKILL.md into the project-local skill directory **only if that project chooses Lite**. From an Orasqill checkout, replacing `/path/to/project` with the intended workspace:

```sh
project=/path/to/project
# Codex:
mkdir -p "$project/.agents/skills/orasqill-lite"
cp -n .agents/skills/orasqill-lite/SKILL.md "$project/.agents/skills/orasqill-lite/SKILL.md"
# Claude Code (only if used):
mkdir -p "$project/.claude/skills/orasqill-lite"
cp -n .claude/skills/orasqill-lite/SKILL.md "$project/.claude/skills/orasqill-lite/SKILL.md"
```

PowerShell equivalent for one selected agent (choose the same relative path for Claude Code if needed):

```powershell
$source = '.agents/skills/orasqill-lite/SKILL.md'
$target = Join-Path 'C:/path/to/project' $source
if (Test-Path -LiteralPath $target) { throw 'Review existing Lite skill before replacing it' }
New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
Copy-Item -LiteralPath $source -Destination $target
```

In that project's existing agent entry, point **only leads who delegate or hand off unfinished work** to Lite. Routine solo tasks and assigned workers need only their task and relevant source. Do not remove another project's required rules. Provider auto-loading behavior varies; the skill declares user invocation and explicitly tells agents when to skip it. There is no new mandatory CLI call.

## Add routing only when useful

If your root instruction file is becoming a manual, leave universal governance in that entry, move detailed task-specific rules to existing canonical source files or a linked scoped reference, and route by task. Preserve decisions and exact source ownership; a shorter entry is not permission to skip required checks.

For example, in a synthetic project:

```text
AGENTS.md                  universal constraints and routing
docs/
  decisions/README.md      existing decision authority
  guardrails.md            task-specific constraints
  routes.json              optional explicit destinations
  handoffs/                existing task handoff notes
```

`docs/routes.json`:

```json
{
  "schemaVersion": 1,
  "entry": "AGENTS.md",
  "routes": [
    {"topic": "save", "refs": ["docs/decisions/README.md", "docs/guardrails.md#scope-save"]},
    {"topic": "art", "refs": ["docs/guardrails.md#scope-art"]}
  ]
}
```

For the anchored references, add these stable labels immediately before the relevant sections of `docs/guardrails.md`:

```html
<a id="scope-save"></a>
```

```html
<a id="scope-art"></a>
```

With the Orasqill CLI available (no initialization needed for this read-only utility):

```sh
# Inspect one explicit topic. Other route targets are not read.
orasqill knowledge walk --workspace . --map docs/routes.json --topic save
# Validate all destinations listed in the same manifest.
orasqill knowledge walk --workspace . --map docs/routes.json
```

The command checks paths and, for anchored Markdown references, a unique standalone explicit `<a id="..."></a>` outside fenced examples and comments. It does not interpret renderer-specific heading slugs or crawl Markdown links or other files. Use plain paths for whole-document references. The result is pointers only, not file contents; no changes, network calls, models, index rebuilds or project initialization. Explicit map locations must be relative regular files inside the selected workspace. Sensitive/state/cache paths and symlinks are excluded. To keep it bounded, the manifest accepts up to 32 topics, each with up to 8 references; manifest maximum 64 KiB, anchored document maximum 1 MiB. Topics use lowercase letters, digits and hyphens. Unknown topics, invalid schema, missing paths and missing/duplicate explicit anchors fail with a nonzero exit.

A mechanical check is not a cold-agent evaluation. For an important router change, separately ask an unfamiliar agent to find an assigned task's current decision and source files from the entry, identify conflicts and state what remains to verify. Count observed reads and provider tokens only if you are actually measuring comparable trials. Orientation is not full task readiness or formal acceptance.

## Two lightweight documentation patterns

Use the same existing docs and handoff structure; do not create either pattern unless the work warrants it.

- **System map:** A small index of the active components and their owning files. Each record names its current/legacy/stub status, exact source path, dependencies, what changes affect, and areas changes do not affect. Date verified records and link to source rather than creating another specification.
- **Knowledge bundle:** A shelf of notes with source paths, provenance, and clearly marked confirmed facts versus proposals. Keep decisions at their original canonical location. If a note uses a quotation or source claim, verify it against that source before relying on it; never automatically copy private transcripts. A task handoff links only the relevant bundle records.

The optional route manifest can point to either pattern. There is no automatic migration, graph generation, transcript ingestion, publish, or check-per-stage requirement.

## Inspiration and thanks

Thank you to Jake Van Clief (RinDig) and David McDermott for the **Interpretable Context Methodology** and to the contributors of [ICM Architect](https://github.com/RinDig/icm-architect). Their folder-first approach inspired these optional context routes and cold walks. Read the [original paper](https://arxiv.org/abs/2603.16021) and [upstream MIT license](https://github.com/RinDig/icm-architect/blob/main/LICENSE) (copyright 2026 Jake Van Clief). This Orasqill feature is an independent implementation; the upstream skill, code and templates are not bundled or installed. ICM is especially relevant to sequential workflows; Orasqill retains its own explicit team handoff and authorization boundaries.
