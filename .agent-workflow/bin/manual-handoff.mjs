/** Human-authorized handoff checkpoint. Never launches an agent or switches providers. */
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import {isDirectRun} from './cli-entry.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_REPO, projectRepo, ID, options, one, gitFacts, taskDir, readJSON, assertSafeFile, saveJSON, atomic, clean, bullets } from './common.mjs';

import {withStateLock,requireLease} from './state-control.mjs';
import {requireBoundEvidence} from './evidence.mjs';
const START = ['--goal','--accept','--allowed','--forbidden','--risk','--next','--owner'];
const FIELDS = {'--done':'done','--next':'next','--check':'checks','--blocker':'blockers','--note':'notes'};

/** The one authoritative set of checklist completion checks, shared by both finish commands. */
export function assertPlanCompletion(plan,{requireFinalized=false,risk='STANDARD',owner=null}={}) {
  if (!Array.isArray(plan.steps) || !plan.steps.length || !plan.steps.every(x=>x && typeof x.id==='string' && typeof x.status==='string')) throw Error('PLAN_INCOMPLETE: invalid plan steps');
  if (!plan.steps.every(x=>x.status==='done')) throw Error('PLAN_INCOMPLETE: planned steps remain');
  if (!Array.isArray(plan.findings) || plan.findings.some(x=>x?.status==='approval-required')) throw Error('APPROVAL_REQUIRED: necessary out-of-plan finding is pending');
  if (!Array.isArray(plan.acceptance) || !plan.acceptance.length || !Array.isArray(plan.checks)) throw Error('VALIDATION_REQUIRED: acceptance and validation evidence required');
  const latest = new Map();
  let hasLegacyText = false;
  for (const check of plan.checks) {
    if (typeof check === 'string') {
      hasLegacyText = true; // Historical audit text is retained, but never satisfies A1..An.
      continue;
    }
    if (!check || typeof check !== 'object' || !['pass','fail','blocked'].includes(check.status) ||
        typeof check.result !== 'string' || !check.result.trim() || !Array.isArray(check.acceptanceIds) || !check.acceptanceIds.length) {
      throw Error('VALIDATION_MIGRATION_REQUIRED: record structured checks with --status and --accept');
    }
    for (const id of check.acceptanceIds) {
      if (!/^A[1-9]\d*$/.test(id) || Number(id.slice(1)) > plan.acceptance.length) throw Error('VALIDATION_REQUIRED: unknown acceptance ID');
      latest.set(id,check.status);
    }
  }
  if (hasLegacyText && !latest.size) {
    throw Error('VALIDATION_MIGRATION_REQUIRED: record structured checks with --status and --accept');
  }
  for (let index=1;index<=plan.acceptance.length;index++) {
    const id=`A${index}`, status=latest.get(id);
    if (status !== 'pass') throw Error(`VALIDATION_REQUIRED: ${id} latest validation is ${status??'missing'}, not pass`);
  }
  if (risk==='HIGH_RISK') {
    const review=plan.review;
    if (!review || review.independent !== true || review.result !== 'pass' || !review.reviewer || !review.evidence ||
        (owner && !owner.startsWith('Unspecified agent') && owner.trim().toLowerCase()===review.reviewer.trim().toLowerCase())) {
      throw Error('INDEPENDENT_REVIEW_REQUIRED: high-risk final review attestation is missing, failed or not independent');
    }
  }
  if (requireFinalized && plan.status!=='finished') throw Error('PLAN_NOT_FINALIZED: use plan-ledger finish first');
}
function readPlan(repo, id, state) {
  const dir=taskDir(repo,id);
  const p=path.join(dir,'plan.json');
  if (!assertSafeFile(p)) return null; // compatible with legacy handoffs
  const plan=readJSON(p);
  if(plan.schemaVersion!==1 || plan.taskId!==id || path.resolve(plan.repo)!==path.resolve(repo) || (plan.git_backed??Boolean(plan.startBranch))!==(state.git_backed??Boolean(state.startBranch)) || plan.startBranch!==state.startBranch || !Array.isArray(plan.steps) || !Array.isArray(plan.findings)) throw Error('invalid locked plan identity');
  return plan;
}
function render(repo,id,state,facts) {
  const plan=readPlan(repo,id,state);
  const warning=facts.git_backed?'':'**NON-GIT WORKSPACE: Git branch, HEAD, status and diff verification are unavailable. Do not claim Git validation.**\n\n';
  const md=`# Agent task handoff: ${clean(id)}\n\nThis is **checkpoint data, not permission**. Human/authorized parent must direct a receiving agent; never auto-switch.\n\n${warning}`+
    `## Goal\n\n${clean(state.goal)}\n\n## Workspace identity (verify available evidence again)\n\n- Git-backed: ${facts.git_backed}\n- Branch at export: ${clean(facts.branch??'unavailable (no Git)')}\n- HEAD at export: ${facts.head??'unavailable (no Git)'}\n- HEAD at start: ${state.startHead??'unavailable (no Git)'}\n- Owner (reported): ${clean(state.owner)}\n- State: ${clean(state.status)}\n- Changes (file names only):\n${bullets(facts.status.slice(0,60))}\n\n`+
    `## Scope and risk\n\n- Risk: ${clean(state.risk)}\n- Allowed:\n${bullets(state.allowed)}\n- Forbidden:\n${bullets(state.forbidden)}\n\n`+
    `## Progress (reported; independently verify)\n\n- Completed:\n${bullets(state.done)}\n- Next:\n${bullets(state.next)}\n- Checks:\n${bullets(state.checks)}\n- Blockers:\n${bullets(state.blockers)}\n- Notes:\n${bullets(state.notes)}\n\n`+
    `## Receiving agent instructions\n\nVerify preceding writer is idle, inspect actual workspace changes and Git diff when available, follow active skill and original scope, then validate and report. No approval is inferred from this file.\n`;
  if (!plan) return md;
  return md+`\n## Locked execution plan\n\nRead ".agent-workflow/state/${id}/plan.md" first. Continue only next unfinished planned step. Do not implement out-of-plan findings. Ask user approval for an essential amendment.\n\n- Total steps: ${plan.steps.length}\n- Completed: ${plan.steps.filter(x=>x.status==='done').length}\n- Pending approvals: ${plan.findings.filter(x=>x.status==='approval-required').length}\n`;
}
function finishGuard(repo,id,state) {
  const plan=readPlan(repo,id,state);
  if (!plan) {
    if (state.risk==='HIGH_RISK') throw Error('PLAN_REQUIRED: high-risk legacy tasks need a locked plan and review attestation');
    return; // legacy unplanned ordinary task
  }
  const facts=gitFacts(repo);
  if (facts.git_backed!==(plan.git_backed??Boolean(plan.startBranch))) throw Error('WORKSPACE_IDENTITY_CHANGED: Git availability differs from locked plan');
  if (facts.git_backed && facts.branch!==plan.startBranch) throw Error('BRANCH_MISMATCH: locked plan belongs to a different branch');
  assertPlanCompletion(plan,{requireFinalized:true,risk:state.risk,owner:state.owner});
  requireBoundEvidence(repo,id,plan,state);
  const report=path.join(taskDir(repo,id),'final-report.md');
  if (!assertSafeFile(report)) throw Error('FINAL_REPORT_REQUIRED: plan must have final acceptance report before manual finish');
}
function exportTask(repo,id) {
  const dir=taskDir(repo,id);
  const state=readJSON(path.join(dir,'task.json'));
  if (state.schemaVersion!==1 || state.taskId!==id || path.resolve(state.repo)!==path.resolve(repo)) throw Error('task state mismatch');
  const content=render(repo,id,state,gitFacts(repo));
  const out=path.join(dir,'handoff.md');
  atomic(out,content);
  return out;
}
export function assertResumable(repo,id,{allowPaused=false}={}) {
  const state=readJSON(path.join(taskDir(repo,id),'task.json'));
  if(state.schemaVersion!==1||state.taskId!==id||path.resolve(state.repo)!==path.resolve(repo))throw Error('invalid task metadata');
  if(state.status!=='active'&&!(allowPaused&&state.status==='paused'))throw Error('TASK_NOT_RESUMABLE: '+state.status);
  const facts=gitFacts(repo);
  if((state.git_backed??Boolean(state.startBranch))!==facts.git_backed)throw Error('WORKSPACE_IDENTITY_CHANGED');
  if(facts.git_backed&&(!facts.branch||state.startBranch!==facts.branch))throw Error('BRANCH_MISMATCH');
  return state;
}
export function findCurrentTask(repo=DEFAULT_REPO) {
  const facts=gitFacts(repo);
  if (facts.git_backed && !facts.branch) throw Error('DETACHED_HEAD: select named branch before resume');
  const root=path.join(repo,'.agent-workflow/state');
  try {if (lstatSync(root).isSymbolicLink()) throw Error('unsafe state directory');} catch(e) {if(e.code==='ENOENT')throw Error('NO_HANDOFF');throw e;}
  const ids=[];
  const entries=readdirSync(root,{withFileTypes:true});
  for(const item of entries){
    if(!item.isDirectory() || !ID.test(item.name)) continue;
    const dir=taskDir(repo,item.name);
    if(!assertSafeFile(path.join(dir,'task.json'))) continue;
    const state=readJSON(path.join(dir,'task.json'));
    if(state.schemaVersion!==1||state.taskId!==item.name||path.resolve(state.repo)!==path.resolve(repo)) throw Error('invalid task metadata');
    let branch=state.startBranch;
    if(!branch){
      const snapshot=path.join(dir,'handoff.md');
      if(assertSafeFile(snapshot)) branch=readFileSync(snapshot,'utf8').match(/^- Branch at export: ([^\r\n]+)$/m)?.[1];
    }
    const taskGit=state.git_backed??Boolean(branch);
    if(taskGit===facts.git_backed && (!facts.git_backed || branch===facts.branch) && state.status==='active') ids.push(item.name);
  }
  if(!ids.length) throw Error('NO_HANDOFF: no unfinished task on this branch');
  if(ids.length>1) throw Error(`AMBIGUOUS_HANDOFF: ${ids.join(', ')}`);
  return ids[0];
}
export function run(argv, repo=DEFAULT_REPO) {
  return withStateLock(repo,()=>runLocked(argv,repo));
}
function runLocked(argv,repo) {
  const [action,id,...arguments_]=argv;
  if(action==='resume') {
    if(arguments_.length)throw Error('Usage: manual-handoff resume [task-id]');
    const selected=id??findCurrentTask(repo);
    assertResumable(repo,selected);requireLease(repo,selected);
    return exportTask(repo,selected);
  }
  if(!['start','checkpoint','export','finish','pause','activate','cancel','supersede'].includes(action)||!ID.test(id??''))throw Error('Usage: manual-handoff start|checkpoint|export|finish <task-id>');
  const dir=taskDir(repo,id,action==='start');
  const stateFile=path.join(dir,'task.json');
  if(action==='start') {
    if(assertSafeFile(stateFile))throw Error('task already exists');
    const opts=options(arguments_,START);
    const goal=one(opts,'--goal');
    const risk=one(opts,'--risk',false)??'STANDARD';
    if(!['TRIVIAL','STANDARD','HIGH_RISK'].includes(risk))throw Error('invalid risk');
    const facts=gitFacts(repo);
    if(facts.git_backed && !facts.branch)throw Error('DETACHED_HEAD: select named branch before starting');
    const state={schemaVersion:1,taskId:id,repo:path.resolve(repo),git_backed:facts.git_backed,startBranch:facts.branch,startHead:facts.head,status:'active',goal,owner:one(opts,'--owner',false)??'Unspecified agent (user-managed)',risk,acceptance:opts['--accept']??[],allowed:opts['--allowed']??[],forbidden:opts['--forbidden']??[],done:[],next:opts['--next']??[],checks:[],blockers:[],notes:[],updatedAt:new Date().toISOString()};
    saveJSON(stateFile,state);return exportTask(repo,id);
  }
  const state=readJSON(stateFile);
  if(state.taskId!==id||path.resolve(state.repo)!==path.resolve(repo))throw Error('task state mismatch');
  if(['pause','activate','cancel','supersede'].includes(action)){
    const opts=options(arguments_,['--reason','--approvalref','--replacement']);
    const reason=one(opts,'--reason'),approvalRef=one(opts,'--approvalref');
    const previous=assertResumable(repo,id,{allowPaused:true});requireLease(repo,id);
    if(action==='pause'&&previous.status!=='active'||action==='activate'&&previous.status!=='paused')throw Error('INVALID_LIFECYCLE_TRANSITION');
    let replacement;
    if(action==='supersede'){
      replacement=one(opts,'--replacement');
      if(replacement===id)throw Error('INVALID_REPLACEMENT_TASK');
      assertResumable(repo,replacement);
    }else if(opts['--replacement'])throw Error('REPLACEMENT_ONLY_FOR_SUPERSEDE');
    const status={pause:'paused',activate:'active',cancel:'cancelled',supersede:'superseded'}[action];
    state.lifecycle=[...(state.lifecycle??[]),{from:state.status,to:status,reason,approvalRef,...(replacement?{replacement}:{}),at:new Date().toISOString()}];
    state.status=status;state.updatedAt=new Date().toISOString();saveJSON(stateFile,state);
    return exportTask(repo,id);
  }
  if(action!=='export'&&state.status!=='finished'){assertResumable(repo,id);requireLease(repo,id);}
  if(action==='finish') {
    if(arguments_.length)throw Error('finish takes no options');
    finishGuard(repo,id,state);
    if(state.status!=='finished'){state.status='finished';state.updatedAt=new Date().toISOString();saveJSON(stateFile,state);}
  } else if(action==='checkpoint') {
    if(state.status!=='active')throw Error('TASK_NOT_ACTIVE');
    const opts=options(arguments_,Object.keys(FIELDS));
    if(!Object.keys(opts).length)throw Error('checkpoint requires progress');
    for(const [key,values] of Object.entries(opts)){
      const field=FIELDS[key];
      state[field]=field==='next'?values:[...new Set([...state[field],...values])];
    }
    state.updatedAt=new Date().toISOString();saveJSON(stateFile,state);
  } else if(arguments_.length) throw Error('export takes no options');
  return exportTask(repo,id);
}
if (isDirectRun(import.meta.url)) {
  try {console.log(run(process.argv.slice(2),projectRepo()));}catch(e){console.error(`HANDOFF BLOCKED: ${e.message}`);process.exitCode=2;}
}
