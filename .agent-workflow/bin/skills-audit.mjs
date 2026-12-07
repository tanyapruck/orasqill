#!/usr/bin/env node
/**
 * Read-only skill context-weight auditor across Antigravity (agy), Claude Code, and Codex.
 * Measures always-loaded prompt footprint, plugin bundles, duplicates, and cross-agent clutter.
 * Never deletes, disables, or edits any skill, plugin, or config file.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import {createHash} from 'node:crypto';
import path from 'node:path';
import { isDirectRun } from './cli-entry.mjs';

const VALID_AGENTS = new Set(['all', 'antigravity', 'agy', 'claude', 'codex']);
const DEFAULT_SKILL_BUDGET_TOKENS = 4000;
const PROMPT_ENTRY_OVERHEAD_BYTES = 40;
const HEAVY_BODY_BYTES = 8500;
const BLOATED_DESC_TOKENS = 250;
const AGY_RULE_FILE_MAX_BYTES = 24000;
const AGY_RULES_BUDGET_TOKENS = 20000;

export function estimateTokens(bytes) {
  return bytes <= 0 ? 0 : Math.ceil(bytes / 4);
}

export function parseFrontmatter(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  const fileBytes = Buffer.byteLength(normalized, 'utf8');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return {
      hasFrontmatter: false,
      name: '',
      description: '',
      disableModelInvocation: false,
      userInvocable: true,
      frontmatterBytes: 0,
      fileBytes,
    };
  }
  const block = match[1];
  const lines = block.split('\n');
  const fields = {};
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    let val = m[2].trim();
    if (/^[>|][+-]?$/.test(val)) {
      const chunks = [];
      let indent = null;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (!next.trim()) {
          chunks.push('');
          i++;
          continue;
        }
        const lead = next.match(/^(\s+)/);
        if (!lead) break;
        if (indent === null) indent = lead[1].length;
        if (lead[1].length < indent) break;
        chunks.push(next.slice(indent));
        i++;
      }
      val = val.startsWith('>') ? chunks.join(' ').replace(/\s+/g, ' ').trim() : chunks.join('\n').trim();
    } else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    fields[key] = val;
  }
  return {
    hasFrontmatter: true,
    name: fields.name || '',
    description: fields.description || '',
    disableModelInvocation: String(fields['disable-model-invocation'] ?? '').toLowerCase() === 'true',
    userInvocable: String(fields['user-invocable'] ?? 'true').toLowerCase() !== 'false',
    frontmatterBytes: Buffer.byteLength(block, 'utf8'),
    fileBytes,
  };
}

function readJsonBestEffort(file) {
  try {
    if (!existsSync(file)) return null;
    const raw = readFileSync(file, 'utf8');
    // Strip simple // comments and trailing commas for JSONC manifests like plugin.json
    const cleaned = raw
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function safeDirEntries(dir) {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function readSkillDir(dir, meta) {
  const skills = [];
  const clutterDirs = [];
  for (const entry of safeDirEntries(dir)) {
    const full = path.join(dir, entry);
    if (entry === '.trash') {
      const trashItems = safeDirEntries(full);
      if (trashItems.length) clutterDirs.push({ path: full, kind: 'trash', itemCount: trashItems.length });
      continue;
    }
    if (meta.skipDirs?.has(entry)) continue;
    let lstat, stat;
    try {
      lstat = lstatSync(full);
      stat = statSync(full);
    } catch {
      continue; // Broken symlink or unreadable entry
    }
    if (!stat.isDirectory()) continue;
    const skillFile = path.join(full, 'SKILL.md');
    if (!existsSync(skillFile)) continue;
    let fileStat;
    try {
      fileStat = statSync(skillFile);
    } catch {
      continue;
    }
    if (!fileStat.isFile()) continue;
    const bytes = readFileSync(skillFile);
    const raw = bytes.toString('utf8');
    const fm = parseFrontmatter(raw);
    const name = fm.name || entry;
    const active = meta.active !== false;
    const modelInvocable = active && !fm.disableModelInvocation;
    const promptBytes = modelInvocable
      ? Buffer.byteLength(`${name}: ${fm.description}`, 'utf8') + PROMPT_ENTRY_OVERHEAD_BYTES
      : 0;
    skills.push({
      name,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      dirName: entry,
      path: skillFile,
      scope: meta.scope,
      sourceType: meta.sourceType,
      bundleId: meta.bundleId || null,
      pluginDir: meta.pluginDir || null,
      isLink: lstat.isSymbolicLink(),
      active,
      disableModelInvocation: fm.disableModelInvocation,
      modelInvocable,
      description: fm.description,
      promptBytes,
      promptTokensEst: estimateTokens(promptBytes),
      fileBytes: fm.fileBytes,
      bodyTokensEst: estimateTokens(fm.fileBytes),
      hasFrontmatter: fm.hasFrontmatter,
    });
  }
  return { skills, clutterDirs };
}

function readAntigravityPluginStates(home) {
  const cfg = readJsonBestEffort(path.join(home, '.gemini', 'config', 'config.json'));
  const overrides = (cfg && typeof cfg.plugins === 'object' && cfg.plugins) ? cfg.plugins : {};
  const pluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const plugins = [];
  for (const dir of safeDirEntries(pluginsRoot)) {
    const pluginPath = path.join(pluginsRoot, dir);
    let stat;
    try { stat = statSync(pluginPath); } catch { continue; }
    if (!stat.isDirectory()) continue;
    const manifest = readJsonBestEffort(path.join(pluginPath, 'plugin.json')) || {};
    const override = overrides[dir];
    const enabled = (override && typeof override.enabled === 'boolean')
      ? override.enabled
      : manifest.disabled !== true;
    plugins.push({
      dir,
      name: manifest.name || dir,
      path: pluginPath,
      skillsDir: path.join(pluginPath, 'skills'),
      enabled,
    });
  }
  return plugins;
}

function auditAntigravityRules(home, workspace) {
  const candidates = [
    path.join(home, '.gemini', 'GEMINI.md'),
    path.join(home, '.gemini', 'AGENTS.md'),
    path.join(home, '.gemini', 'config', 'GEMINI.md'),
    path.join(home, '.gemini', 'config', 'AGENTS.md'),
  ];
  if (workspace) {
    candidates.push(path.join(workspace, 'GEMINI.md'), path.join(workspace, 'AGENTS.md'));
  }
  const files = [];
  let totalBytes = 0;
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const st = statSync(file);
      if (!st.isFile()) continue;
      totalBytes += st.size;
      files.push({
        path: file,
        bytes: st.size,
        tokensEst: estimateTokens(st.size),
        exceedsPerFileCap: st.size > AGY_RULE_FILE_MAX_BYTES,
      });
    } catch {
      continue;
    }
  }
  const totalTokensEst = estimateTokens(totalBytes);
  return {
    files,
    totalBytes,
    totalTokensEst,
    perFileCapBytes: AGY_RULE_FILE_MAX_BYTES,
    budgetTokens: AGY_RULES_BUDGET_TOKENS,
    overBudget: totalTokensEst > AGY_RULES_BUDGET_TOKENS,
  };
}

function isCrossAgentMismatchForAgy(skill) {
  if (skill.scope !== 'shared-home' || !skill.modelInvocable) return false;
  const text = `${skill.name} ${skill.description}`;
  const mentionsOther = /\b(claude code|codex|orasqill)\b|(\$[a-z][a-z0-9-]+.*codex|\/[a-z][a-z0-9-]+.*claude)/i.test(text);
  const mentionsAgy = /\b(antigravity|agy|gemini)\b/i.test(text);
  return mentionsOther && !mentionsAgy;
}

function buildAgentAudit(agentName, skills, clutterDirs, budgetTokens, extra = {}) {
  const activeSkills = skills.filter(s => s.modelInvocable);
  const inactiveSkills = skills.filter(s => !s.modelInvocable);
  const totalPromptBytes = activeSkills.reduce((sum, s) => sum + s.promptBytes, 0);
  const totalPromptTokensEst = activeSkills.reduce((sum, s) => sum + s.promptTokensEst, 0);
  const overBudgetTokensEst = Math.max(0, totalPromptTokensEst - budgetTokens);

  // Share percentages per skill (both share of current total and share of budget)
  for (const s of skills) {
    s.sharePct = totalPromptTokensEst > 0
      ? Number(((s.promptTokensEst / totalPromptTokensEst) * 100).toFixed(1))
      : 0;
    s.budgetSharePct = Number(((s.promptTokensEst / budgetTokens) * 100).toFixed(1));
  }

  // Duplicate active skill names within the same agent
  const seenNames = new Map();
  const duplicatePaths = new Set();
  for (const s of activeSkills) {
    if (seenNames.has(s.name)) duplicatePaths.add(s.path);
    else seenNames.set(s.name, s.path);
  }

  // Standalone topic overlaps (e.g. "blender-animation" alongside "animation") & prefix clusters
  const standaloneActive = activeSkills.filter(s => !s.bundleId);
  const activeNameSet = new Set(standaloneActive.map(s => s.name));
  const prefixMap = new Map();
  for (const s of standaloneActive) {
    const idx = s.name.indexOf('-');
    if (idx > 1) {
      const prefix = s.name.slice(0, idx);
      (prefixMap.get(prefix) ?? prefixMap.set(prefix, []).get(prefix)).push(s);
    }
  }
  const prefixClusters = [...prefixMap.entries()]
    .filter(([, list]) => list.length >= 8)
    .map(([prefix, list]) => {
      const tokens = list.reduce((sum, s) => sum + s.promptTokensEst, 0);
      return {
        prefix: `${prefix}-*`,
        skillCount: list.length,
        promptTokensEst: tokens,
        sharePct: totalPromptTokensEst > 0 ? Number(((tokens / totalPromptTokensEst) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.promptTokensEst - a.promptTokensEst);
  const largePrefixes = new Set(prefixClusters.map(c => c.prefix.slice(0, -2)));

  // Group plugin bundles
  const bundleMap = new Map();
  for (const s of skills) {
    if (!s.bundleId) continue;
    let b = bundleMap.get(s.bundleId);
    if (!b) {
      b = {
        id: s.bundleId,
        pluginDir: s.pluginDir,
        active: s.active,
        skillCount: 0,
        activeSkillCount: 0,
        promptBytes: 0,
        promptTokensEst: 0,
        bodyBytes: 0,
        skills: [],
      };
      bundleMap.set(s.bundleId, b);
    }
    b.skillCount++;
    if (s.modelInvocable) b.activeSkillCount++;
    b.promptBytes += s.promptBytes;
    b.promptTokensEst += s.promptTokensEst;
    b.bodyBytes += s.fileBytes;
    b.skills.push(s.name);
  }
  const bundles = [...bundleMap.values()].map(b => ({
    ...b,
    sharePct: totalPromptTokensEst > 0 ? Number(((b.promptTokensEst / totalPromptTokensEst) * 100).toFixed(1)) : 0,
    budgetSharePct: Number(((b.promptTokensEst / budgetTokens) * 100).toFixed(1)),
  })).sort((a, b) => b.promptTokensEst - a.promptTokensEst);

  // Build candidate recommendation items (plugins as single toggleable unit + standalone skills)
  const items = [];
  for (const b of bundles) {
    if (!b.active || b.activeSkillCount === 0) {
      items.push({
        kind: 'plugin',
        id: b.pluginDir,
        scope: 'plugin',
        active: false,
        skillCount: b.skillCount,
        promptTokensEst: 0,
        sharePct: 0,
        budgetSharePct: 0,
        action: 'keep',
        reasons: ['already_inactive'],
        savingsTokensEst: 0,
        howToDisable: null,
      });
      continue;
    }
    const reasons = [];
    let action = 'keep';
    if (b.activeSkillCount >= 10) {
      action = 'disable_recommended';
      reasons.push(`monolithic_plugin_bundle (${b.activeSkillCount} active skills)`);
    }
    if (b.budgetSharePct >= 30 || (totalPromptTokensEst > budgetTokens && b.sharePct >= 25)) {
      action = 'disable_recommended';
      reasons.push(`heavy_budget_weight (${b.budgetSharePct}% of budget, ${b.sharePct}% of active prompt)`);
    } else if (action === 'keep' && (b.budgetSharePct >= 15 || (b.activeSkillCount >= 4 && b.promptTokensEst >= 300))) {
      action = 'review';
      reasons.push(`moderate_plugin_bundle (${b.activeSkillCount} skills, ${b.budgetSharePct}% of budget)`);
    }
    items.push({
      kind: 'plugin',
      id: b.pluginDir,
      scope: 'plugin',
      active: true,
      skillCount: b.skillCount,
      promptTokensEst: b.promptTokensEst,
      sharePct: b.sharePct,
      budgetSharePct: b.budgetSharePct,
      action,
      reasons: reasons.length ? reasons : ['compact_bundle'],
      savingsTokensEst: action === 'keep' ? 0 : b.promptTokensEst,
      howToDisable: `Disable or uninstall "${b.pluginDir}" in Antigravity Customizations (customization://${b.pluginDir}) or run "agy plugin disable ${b.pluginDir}".`,
    });
  }

  for (const s of skills) {
    if (s.bundleId) continue;
    if (!s.modelInvocable) {
      items.push({
        kind: 'skill',
        id: s.name,
        path: s.path,
        scope: s.scope,
        active: false,
        skillCount: 1,
        promptTokensEst: 0,
        sharePct: 0,
        budgetSharePct: 0,
        fileBytes: s.fileBytes,
        action: 'keep',
        reasons: [s.disableModelInvocation ? 'disable_model_invocation_set' : 'already_inactive'],
        savingsTokensEst: 0,
        howToDisable: null,
      });
      continue;
    }
    const reasons = [];
    let action = 'keep';
    let howToDisable = `Move or remove "${path.dirname(s.path)}", or add "disable-model-invocation: true" to SKILL.md frontmatter.`;

    if (agentName === 'antigravity' && isCrossAgentMismatchForAgy(s)) {
      action = 'disable_recommended';
      reasons.push('cross_agent_mismatch (targets Codex/Claude Code while loaded in Antigravity)');
      howToDisable = `Add "disable-model-invocation: true" to "${s.path}" or remove it from ~/.agents/skills.`;
    }
    if (duplicatePaths.has(s.path)) {
      action = 'disable_recommended';
      reasons.push('duplicate_active_skill_name');
    }
    if (s.promptTokensEst >= BLOATED_DESC_TOKENS) {
      action = 'disable_recommended';
      reasons.push(`bloated_description (~${s.promptTokensEst} tokens in frontmatter)`);
    }

    const dash = s.name.indexOf('-');
    if (dash > 1) {
      const prefix = s.name.slice(0, dash);
      const suffix = s.name.slice(dash + 1);
      if (activeNameSet.has(suffix)) {
        if (action === 'keep') action = 'review';
        reasons.push(`overlapping_topic_with_${suffix}`);
      }
      if (largePrefixes.has(prefix)) {
        if (action === 'keep') action = 'review';
        reasons.push(`large_prefix_cluster (${prefix}-*)`);
      }
    }
    if (s.fileBytes > HEAVY_BODY_BYTES) {
      if (action === 'keep') action = 'review';
      reasons.push(`heavy_skill_body (${s.fileBytes} bytes > ${HEAVY_BODY_BYTES}B progressive-disclosure cap)`);
    }
    if (action === 'keep' && s.promptTokensEst >= 180 && s.budgetSharePct >= 5) {
      action = 'review';
      reasons.push(`high_single_skill_weight (~${s.promptTokensEst} tok, ${s.budgetSharePct}% of budget)`);
    }
    items.push({
      kind: 'skill',
      id: s.name,
      path: s.path,
      scope: s.scope,
      active: true,
      skillCount: 1,
      promptTokensEst: s.promptTokensEst,
      sharePct: s.sharePct,
      budgetSharePct: s.budgetSharePct,
      fileBytes: s.fileBytes,
      action,
      reasons: reasons.length ? reasons : ['compact_skill'],
      savingsTokensEst: action === 'keep' ? 0 : s.promptTokensEst,
      howToDisable,
    });
  }

  // Budget enforcement pass: if projected tokens after disable_recommended still exceed budget,
  // prioritize redundant cluster/overlap items first, then other review items, then heaviest keep items.
  let projectedTokens = totalPromptTokensEst - items
    .filter(x => x.action === 'disable_recommended')
    .reduce((sum, x) => sum + x.promptTokensEst, 0);

  if (projectedTokens > budgetTokens) {
    const trimRank = x => {
      if (x.reasons.some(r => r.startsWith('overlapping_topic_') || r.startsWith('large_prefix_cluster'))) return 0;
      if (x.action === 'review') return 1;
      return 2;
    };
    const candidates = items
      .filter(x => x.active && x.action !== 'disable_recommended' && x.promptTokensEst > 0)
      .sort((a, b) => trimRank(a) - trimRank(b) || b.promptTokensEst - a.promptTokensEst);
    for (const c of candidates) {
      if (projectedTokens <= budgetTokens) break;
      c.action = 'disable_recommended';
      c.reasons = c.reasons.filter(r => r !== 'compact_skill' && r !== 'compact_bundle');
      c.reasons.push(`exceeds_context_budget (agent total ~${totalPromptTokensEst} > ${budgetTokens} est. tokens)`);
      c.savingsTokensEst = c.promptTokensEst;
      projectedTokens -= c.promptTokensEst;
    }
  }

  const order = { disable_recommended: 0, review: 1, keep: 2 };
  items.sort((a, b) =>
    order[a.action] - order[b.action] ||
    b.promptTokensEst - a.promptTokensEst ||
    a.id.localeCompare(b.id)
  );

  const disableItems = items.filter(x => x.action === 'disable_recommended');
  const reviewItems = items.filter(x => x.action === 'review');
  const keepItems = items.filter(x => x.action === 'keep');
  const potentialSavingsTokensEst = disableItems.reduce((sum, x) => sum + x.promptTokensEst, 0);

  return {
    agent: agentName,
    summary: {
      totalSkillsDiscovered: skills.length,
      activeModelInvocableSkills: activeSkills.length,
      inactiveOrUserOnlySkills: inactiveSkills.length,
      totalPromptBytes,
      totalPromptTokensEst,
      budgetTokens,
      overBudgetTokensEst,
      recommendedDisableCount: disableItems.length,
      reviewCount: reviewItems.length,
      keepCount: keepItems.length,
      potentialSavingsTokensEst,
      projectedTokensAfterDisableEst: Math.max(0, totalPromptTokensEst - potentialSavingsTokensEst),
    },
    bundles,
    prefixClusters,
    clutterDirs,
    ...extra,
    recommendations: items,
  };
}

export function auditSkills({
  home = os.homedir(),
  workspace = null,
  agent = 'all',
  budgetTokens = DEFAULT_SKILL_BUDGET_TOKENS,
  includeInventory = false,
} = {}) {
  if (!VALID_AGENTS.has(agent)) throw Error('INVALID_AGENT: use all|antigravity|agy|claude|codex');
  if (!Number.isInteger(budgetTokens) || budgetTokens < 100) throw Error('INVALID_BUDGET: integer >= 100 required');
  const actualHome = realpathSync(home);
  const homeInfo = lstatSync(actualHome);
  if (!homeInfo.isDirectory() || homeInfo.isSymbolicLink()) throw Error('UNSAFE_HOME');

  let actualWorkspace = null;
  if (workspace) {
    const resolved = path.resolve(workspace);
    if (!existsSync(resolved)) throw Error('WORKSPACE_NOT_FOUND: ' + workspace);
    actualWorkspace = realpathSync(resolved);
    const wsInfo = lstatSync(actualWorkspace);
    if (!wsInfo.isDirectory() || wsInfo.isSymbolicLink()) throw Error('UNSAFE_WORKSPACE');
  }

  const target = agent === 'agy' ? 'antigravity' : agent;
  const targets = target === 'all' ? ['antigravity', 'claude', 'codex'] : [target];
  const agents = {};

  for (const name of targets) {
    const skills = [];
    const clutterDirs = [];
    const collect = (dir, meta) => {
      const res = readSkillDir(dir, meta);
      skills.push(...res.skills);
      clutterDirs.push(...res.clutterDirs);
    };

    if (name === 'antigravity') {
      collect(path.join(actualHome, '.gemini', 'config', 'skills'), { scope: 'global', sourceType: 'standalone' });
      for (const plugin of readAntigravityPluginStates(actualHome)) {
        collect(plugin.skillsDir, {
          scope: 'plugin',
          sourceType: 'plugin',
          bundleId: `plugin:${plugin.dir}`,
          pluginDir: plugin.dir,
          active: plugin.enabled,
        });
      }
      collect(path.join(actualHome, '.agents', 'skills'), { scope: 'shared-home', sourceType: 'standalone' });
      if (actualWorkspace) {
        collect(path.join(actualWorkspace, '.agents', 'skills'), { scope: 'workspace', sourceType: 'standalone' });
      }
      agents.antigravity = buildAgentAudit('antigravity', skills, clutterDirs, budgetTokens, {
        rulesBudget: auditAntigravityRules(actualHome, actualWorkspace),
      });
    } else if (name === 'claude') {
      collect(path.join(actualHome, '.claude', 'skills'), { scope: 'global', sourceType: 'standalone' });
      if (actualWorkspace) {
        collect(path.join(actualWorkspace, '.claude', 'skills'), { scope: 'workspace', sourceType: 'standalone' });
      }
      agents.claude = buildAgentAudit('claude', skills, clutterDirs, budgetTokens);
    } else if (name === 'codex') {
      collect(path.join(actualHome, '.codex', 'skills'), {
        scope: 'global',
        sourceType: 'standalone',
        skipDirs: new Set(['.system']),
      });
      collect(path.join(actualHome, '.agents', 'skills'), { scope: 'shared-home', sourceType: 'standalone' });
      if (actualWorkspace) {
        collect(path.join(actualWorkspace, '.agents', 'skills'), { scope: 'workspace', sourceType: 'standalone' });
      }
      agents.codex = buildAgentAudit('codex', skills, clutterDirs, budgetTokens);
    }
    if (includeInventory) agents[name].inventory = skills.map(({name,sha256,description,path,scope,active,modelInvocable})=>({name,sha256,description,path,scope,active,modelInvocable}));
  }

  return {
    command: 'skills audit',
    readOnly: true,
    home: actualHome,
    workspace: actualWorkspace,
    tokenHeuristic: 'ceil(utf8_bytes / 4) approximate prompt metadata weight; does not read provider tokenizers',
    agents,
  };
}

export function formatTable(report) {
  const lines = [];
  for (const [name, data] of Object.entries(report.agents)) {
    const s = data.summary;
    const status = s.overBudgetTokensEst > 0 ? `OVER BUDGET (+~${s.overBudgetTokensEst} tok)` : 'within budget';
    lines.push(`=== ${name.toUpperCase()} ===`);
    lines.push(
      `Active skills: ${s.activeModelInvocableSkills} (inactive/user-only: ${s.inactiveOrUserOnlySkills}) | ` +
      `Prompt weight: ~${s.totalPromptTokensEst} / ${s.budgetTokens} est. tokens (${status}) | ` +
      `Potential savings: ~${s.potentialSavingsTokensEst} tok`
    );
    if (data.bundles?.some(b => !b.active)) {
      const off = data.bundles.filter(b => !b.active).map(b => `${b.pluginDir} (${b.skillCount} skills)`).join(', ');
      lines.push(`Inactive plugins: ${off}`);
    }
    if (data.prefixClusters?.length) {
      const clusters = data.prefixClusters.map(c => `${c.prefix} (${c.skillCount} skills, ~${c.promptTokensEst} tok, ${c.sharePct}%)`).join('; ');
      lines.push(`Large prefix clusters: ${clusters}`);
    }
    if (data.rulesBudget?.files?.length) {
      const rb = data.rulesBudget;
      lines.push(`Global/workspace rules: ${rb.files.length} file(s), ~${rb.totalTokensEst} / ${rb.budgetTokens} est. tokens`);
    }
    if (data.clutterDirs?.length) {
      for (const c of data.clutterDirs) {
        lines.push(`Clutter dir: ${c.path} (${c.kind}, ${c.itemCount} item(s))`);
      }
    }
    const flagged = data.recommendations.filter(r => r.action !== 'keep');
    if (!flagged.length) {
      lines.push('  (No skills or plugins flagged to disable/review)');
    } else {
      const top = flagged.slice(0, 20);
      for (const item of top) {
        const tag = item.action === 'disable_recommended' ? '[DISABLE]' : '[REVIEW ]';
        const count = item.kind === 'plugin' ? ` (${item.skillCount} skills)` : '';
        lines.push(`  ${tag} ${item.kind}:${item.id}${count}  ~${item.promptTokensEst} tok (${item.budgetSharePct}% budget / ${item.sharePct}% active)  - ${item.reasons.join('; ')}`);
      }
      if (flagged.length > top.length) {
        lines.push(`  ... and ${flagged.length - top.length} more flagged item(s) (use --format json for full list)`);
      }
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

export function parseArgs(argv) {
  const [sub, ...rest] = argv;
  if (sub !== 'audit') {
    throw Error('Usage: orasqill skills audit [--agent all|antigravity|agy|claude|codex] [--workspace <dir>] [--home <dir>] [--budget <tokens>] [--format json|table]');
  }
  let agent = 'all', workspace = null, home = os.homedir(), budgetTokens = DEFAULT_SKILL_BUDGET_TOKENS, format = 'json';
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--agent') { if (!rest[i + 1]) throw Error('MISSING_AGENT'); agent = rest[++i]; }
    else if (a === '--workspace') { if (!rest[i + 1]) throw Error('MISSING_WORKSPACE'); workspace = rest[++i]; }
    else if (a === '--home') { if (!rest[i + 1]) throw Error('MISSING_HOME'); home = rest[++i]; }
    else if (a === '--budget') {
      if (!rest[i + 1]) throw Error('MISSING_BUDGET');
      budgetTokens = Number(rest[++i]);
      if (!Number.isInteger(budgetTokens) || budgetTokens < 100) throw Error('INVALID_BUDGET: integer >= 100 required');
    } else if (a === '--format') {
      if (!rest[i + 1]) throw Error('MISSING_FORMAT');
      format = rest[++i];
      if (!['json', 'table'].includes(format)) throw Error('INVALID_FORMAT: use json|table');
    } else {
      throw Error('UNKNOWN_OPTION: ' + a);
    }
  }
  return { agent, workspace, home, budgetTokens, format };
}

export function main(argv = process.argv.slice(2), { output = console.log } = {}) {
  const opts = parseArgs(argv);
  const report = auditSkills(opts);
  output(opts.format === 'table' ? formatTable(report).trimEnd() : JSON.stringify(report, null, 2));
  return 0;
}

if (isDirectRun(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error('SKILLS_AUDIT_ERROR: ' + e.message);
    process.exitCode = 2;
  }
}
