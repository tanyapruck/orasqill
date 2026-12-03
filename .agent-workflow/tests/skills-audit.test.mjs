import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditSkills, parseFrontmatter, formatTable } from '../bin/skills-audit.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const orasqill = path.join(repo, '.agent-workflow/bin/orasqill.mjs');
const auditBin = path.join(repo, '.agent-workflow/bin/skills-audit.mjs');

function tempDir(t, prefix = 'orasqill-audit-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeSkill(root, relDir, content) {
  const dir = path.join(root, relDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), content);
}

test('parseFrontmatter reads single-line, folded, literal, and disable-model-invocation flags', () => {
  const folded = parseFrontmatter(
    '---\r\nname: sample-skill\r\ndescription: >-\r\n  Line one\r\n  line two.\r\ndisable-model-invocation: true\r\nuser-invocable: true\r\n---\r\n# Body\r\n'
  );
  assert.equal(folded.hasFrontmatter, true);
  assert.equal(folded.name, 'sample-skill');
  assert.equal(folded.description, 'Line one line two.');
  assert.equal(folded.disableModelInvocation, true);
  assert.equal(folded.userInvocable, true);

  const plain = parseFrontmatter('# No frontmatter\n');
  assert.equal(plain.hasFrontmatter, false);
  assert.equal(plain.disableModelInvocation, false);
});

test('antigravity audit flags monolithic active plugin, cross-agent mismatch, and ignores disabled plugins', t => {
  const home = tempDir(t);
  // Active monolithic plugin (12 skills)
  mkdirSync(path.join(home, '.gemini/config/plugins/heavy-kit'), { recursive: true });
  writeFileSync(path.join(home, '.gemini/config/plugins/heavy-kit/plugin.json'), JSON.stringify({ name: 'heavy-kit' }));
  for (let i = 1; i <= 12; i++) {
    writeSkill(
      home,
      `.gemini/config/plugins/heavy-kit/skills/tool-${i}`,
      `---\nname: tool-${i}\ndescription: Specialized cloud workflow skill number ${i} for deployment tasks.\n---\n# Tool ${i}\n`
    );
  }

  // Disabled plugin via config.json override (must count as 0 active prompt tokens)
  mkdirSync(path.join(home, '.gemini/config/plugins/turned-off'), { recursive: true });
  writeFileSync(path.join(home, '.gemini/config/plugins/turned-off/plugin.json'), JSON.stringify({ name: 'turned-off' }));
  for (let i = 1; i <= 15; i++) {
    writeSkill(
      home,
      `.gemini/config/plugins/turned-off/skills/off-${i}`,
      `---\nname: off-${i}\ndescription: Disabled plugin skill ${i}.\n---\n# Off ${i}\n`
    );
  }
  writeFileSync(
    path.join(home, '.gemini/config/config.json'),
    JSON.stringify({ plugins: { 'turned-off': { enabled: false } } })
  );

  // Compact personal skill
  writeSkill(
    home,
    '.gemini/config/skills/karpathy-guidelines',
    '---\nname: karpathy-guidelines\ndescription: Surgical coding guidelines.\n---\n# Guidelines\n'
  );

  // Cross-agent mismatch skill in ~/.agents/skills (missing disable-model-invocation)
  writeSkill(
    home,
    '.agents/skills/codex-only-helper',
    '---\nname: codex-only-helper\ndescription: Use when the user calls $codex-only-helper (Codex) or /codex-only-helper (Claude Code).\n---\n# Helper\n'
  );

  // Properly guarded user-only skill in ~/.agents/skills (must have 0 prompt weight)
  writeSkill(
    home,
    '.agents/skills/guarded-cmd',
    '---\nname: guarded-cmd\ndescription: User invoked only for Codex and Claude Code.\ndisable-model-invocation: true\n---\n# Guarded\n'
  );

  // Oversized Antigravity global rule (>24KB cap)
  writeFileSync(path.join(home, '.gemini/GEMINI.md'), 'R'.repeat(25000));

  const report = auditSkills({ home, agent: 'agy' });
  assert.equal(report.readOnly, true);
  const agy = report.agents.antigravity;
  assert.ok(agy, 'agy alias must resolve to antigravity');
  assert.equal(agy.summary.activeModelInvocableSkills, 14); // 12 heavy-kit + 1 karpathy + 1 mismatch
  assert.equal(agy.summary.inactiveOrUserOnlySkills, 16); // 15 turned-off + 1 guarded-cmd

  const heavyRec = agy.recommendations.find(r => r.kind === 'plugin' && r.id === 'heavy-kit');
  assert.equal(heavyRec.action, 'disable_recommended');
  assert.match(heavyRec.howToDisable, /customization:\/\/heavy-kit/);
  assert.ok(heavyRec.savingsTokensEst > 0);

  const offRec = agy.recommendations.find(r => r.kind === 'plugin' && r.id === 'turned-off');
  assert.equal(offRec.action, 'keep');
  assert.equal(offRec.active, false);
  assert.equal(offRec.promptTokensEst, 0);

  const mismatchRec = agy.recommendations.find(r => r.kind === 'skill' && r.id === 'codex-only-helper');
  assert.equal(mismatchRec.action, 'disable_recommended');
  assert.ok(mismatchRec.reasons.some(r => r.startsWith('cross_agent_mismatch')));

  const guardedRec = agy.recommendations.find(r => r.kind === 'skill' && r.id === 'guarded-cmd');
  assert.equal(guardedRec.action, 'keep');
  assert.equal(guardedRec.promptTokensEst, 0);

  const keepRec = agy.recommendations.find(r => r.kind === 'skill' && r.id === 'karpathy-guidelines');
  assert.equal(keepRec.action, 'keep');

  assert.equal(agy.rulesBudget.files.length, 1);
  assert.equal(agy.rulesBudget.files[0].exceedsPerFileCap, true);

  // Read-only invariant: files remain untouched
  assert.equal(existsSync(path.join(home, '.agents/skills/codex-only-helper/SKILL.md')), true);
  assert.equal(readFileSync(path.join(home, '.gemini/config/config.json'), 'utf8').includes('turned-off'), true);
});

test('codex audit detects prefix clusters, overlapping topics, and trims over-budget total', t => {
  const home = tempDir(t);
  writeSkill(home, '.codex/skills/animation', '---\nname: animation\ndescription: Generic 3D animation workflow.\n---\n# Anim\n');
  for (let i = 1; i <= 9; i++) {
    const suffix = i === 1 ? 'animation' : `topic-${i}`;
    writeSkill(
      home,
      `.codex/skills/blender-${suffix}`,
      `---\nname: blender-${suffix}\ndescription: ${'Detailed Blender pipeline guidance '.repeat(4)}for ${suffix}.\n---\n# Blender\n`
    );
  }

  const report = auditSkills({ home, agent: 'codex', budgetTokens: 300 });
  const codex = report.agents.codex;
  assert.ok(codex.summary.overBudgetTokensEst > 0);
  assert.equal(codex.prefixClusters.length, 1);
  assert.equal(codex.prefixClusters[0].prefix, 'blender-*');
  assert.equal(codex.prefixClusters[0].skillCount, 9);
  assert.ok(codex.summary.projectedTokensAfterDisableEst <= 300);
  const overlap = codex.recommendations.find(r => r.id === 'blender-animation');
  assert.equal(overlap.action, 'disable_recommended');
  assert.ok(overlap.reasons.some(r => r.includes('overlapping_topic_with_animation')));
});

test('claude audit flags duplicate active names and reports .trash clutter directory', t => {
  const home = tempDir(t);
  const ws = tempDir(t, 'orasqill-ws-');
  mkdirSync(path.join(home, '.claude/skills/.trash/old-entry'), { recursive: true });
  writeSkill(home, '.claude/skills/shared-skill', '---\nname: shared-skill\ndescription: Global copy.\n---\n# Global\n');
  writeSkill(ws, '.claude/skills/shared-skill', '---\nname: shared-skill\ndescription: Workspace copy.\n---\n# Workspace\n');

  const report = auditSkills({ home, workspace: ws, agent: 'claude' });
  const claude = report.agents.claude;
  assert.equal(claude.clutterDirs.length, 1);
  assert.equal(claude.clutterDirs[0].kind, 'trash');
  assert.equal(claude.clutterDirs[0].itemCount, 1);
  const dup = claude.recommendations.find(r => r.reasons.includes('duplicate_active_skill_name'));
  assert.ok(dup);
  assert.equal(dup.action, 'disable_recommended');

  const table = formatTable(report);
  assert.match(table, /=== CLAUDE ===/);
  assert.match(table, /\[DISABLE\] skill:shared-skill/);
  assert.match(table, /Clutter dir:/);
});

test('CLI works through orasqill facade and direct entrypoint and rejects invalid arguments', t => {
  const home = tempDir(t);
  writeSkill(home, '.gemini/config/skills/tiny', '---\nname: tiny\ndescription: Small skill.\n---\n# Tiny\n');

  const viaFacade = spawnSync(
    process.execPath,
    [orasqill, 'skills', 'audit', '--agent', 'antigravity', '--home', home, '--format', 'json'],
    { encoding: 'utf8' }
  );
  assert.equal(viaFacade.status, 0, viaFacade.stderr);
  const parsed = JSON.parse(viaFacade.stdout);
  assert.equal(parsed.command, 'skills audit');
  assert.equal(parsed.agents.antigravity.summary.activeModelInvocableSkills, 1);

  const directTable = spawnSync(
    process.execPath,
    [auditBin, 'audit', '--agent', 'agy', '--home', home, '--format', 'table'],
    { encoding: 'utf8' }
  );
  assert.equal(directTable.status, 0, directTable.stderr);
  assert.match(directTable.stdout, /=== ANTIGRAVITY ===/);

  const badAgent = spawnSync(process.execPath, [orasqill, 'skills', 'audit', '--agent', 'unknown'], { encoding: 'utf8' });
  assert.equal(badAgent.status, 2);
  assert.match(badAgent.stderr, /INVALID_AGENT/);

  const badBudget = spawnSync(process.execPath, [orasqill, 'skills', 'audit', '--budget', '10'], { encoding: 'utf8' });
  assert.equal(badBudget.status, 2);
  assert.match(badBudget.stderr, /INVALID_BUDGET/);
});
