/** Human-authorized handoff checkpoint. Never launches an agent or switches providers. */
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import {isDirectRun} from './cli-entry.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_REPO, projectRepo, ID, options, one, gitFacts, taskDir, readJSON, assertSafeFile, saveJSON, atomic, clean, bullets } from './common.mjs';

const PRIMARY_FIELDS = ['--primary-agent','--primary-runtime','--primary-model','--primary-effort','--primary-approvalref'];
const START = ['--approvalref','--authorize',...PRIMARY_FIELDS,'--goal','--accept','--allowed','--forbidden','--risk','--next','--owner'];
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
  if(plan.schemaVersion!==1 || plan.taskId!==id || path.resolve(plan.repo)!==path.resolve(repo) || plan.startBranch!==state.startBranch || !Array.isArray(plan.steps) || !Array.isArray(plan.findings)) throw Error('invalid locked plan identity');
  return plan;
}
function render(repo,id,state,facts) {
  const plan=readPlan(repo,id,state);
  const md=`# Agent task handoff: ${clean(id)}\n\nThis is **checkpoint data, not permission**. Human/authorized parent must direct a receiving agent; never auto-switch.\n\n`+
    `## Goal\n\n${clean(state.goal)}\n\n## Git identity (verify actual status again)\n\n- Branch at export: ${clean(facts.branch)}\n- HEAD at export: ${facts.head}\n- HEAD at start: ${state.startHead}\n- Owner (reported): ${clean(state.owner)}\n- Initial primary audit baseline: ${auditBaselineText(state)}\n- Approval reference (reported): ${clean(state.approvalEnvelope?.reference??'none')}\n- Explicit action targets (reported; verify actual approval):\n${bullets(state.approvalEnvelope?.actions??[])}\n- State: ${clean(state.status)}\n- Changes (file names only):\n${bullets(facts.status.slice(0,60))}\n\n`+
    `## Scope and risk\n\n- Risk: ${clean(state.risk)}\n- Allowed:\n${bullets(state.allowed)}\n- Forbidden:\n${bullets(state.forbidden)}\n\n`+
    `## Progress (reported; independently verify)\n\n- Completed:\n${bullets(state.done)}\n- Next:\n${bullets(state.next)}\n- Checks:\n${bullets(state.checks)}\n- Blockers:\n${bullets(state.blockers)}\n- Notes:\n${bullets(state.notes)}\n\n`+
    `## Receiving agent instructions\n\nVerify preceding writer is idle, inspect real branch/HEAD/diff, follow active skill and original scope, then validate and report. No approval is inferred from this file.\n`;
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
  if (facts.branch!==plan.startBranch) throw Error('BRANCH_MISMATCH: locked plan belongs to a different branch');
  assertPlanCompletion(plan,{requireFinalized:true,risk:state.risk,owner:state.owner});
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
export function findCurrentTask(repo=DEFAULT_REPO, selected=null, facts=gitFacts(repo)) {
  if (!facts.branch) throw Error('DETACHED_HEAD: select named branch before resume');
  const root=path.join(repo,'.agent-workflow/state');
  try {if (lstatSync(root).isSymbolicLink()) throw Error('unsafe state directory');} catch(e) {if(e.code==='ENOENT')throw Error('NO_HANDOFF');throw e;}
  const ids=[];
  const entries=readdirSync(root,{withFileTypes:true});
  if(entries.length>250) throw Error('too many task directories');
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
    if(branch===facts.branch && state.status!=='finished') ids.push(item.name);
  }
  if(selected!==null) {
    if(!ids.includes(selected)) throw Error(`NO_HANDOFF: ${selected} is not unfinished on this branch`);
    return selected;
  }
  if(!ids.length) throw Error('NO_HANDOFF: no unfinished task on this branch');
  if(ids.length>1) throw Error(`AMBIGUOUS_HANDOFF: ${ids.join(', ')}`);
  return ids[0];
}
function approvalEnvelope(opts) {
  const reference=one(opts,'--approvalref',false);
  const actions=opts['--authorize']??[];
  if(actions.length&&!reference)throw Error('APPROVAL_REFERENCE_REQUIRED: record actual owner authorization for exact action targets');
  if(actions.some(action=>! /^(commit|push|merge|deploy|delete|rollback|secret-access|permissions|delegate):[^\r\n]+$/.test(action)||action.length>400))
    throw Error('INVALID_APPROVAL_ACTION: use action:exact-target; audit authority is separate');
  if(actions.length>20||new Set(actions).size!==actions.length)throw Error('INVALID_APPROVAL_ACTIONS');
  return reference?{reference,actions}:null;
}
function primaryBaseline(opts) {
  if(!PRIMARY_FIELDS.some(key=>opts[key]))return null;
  const [agent,runtime,model,effort,approvalRef]=PRIMARY_FIELDS.map(key=>one(opts,key));
  if([agent,runtime,model,effort,approvalRef].some(value=>!value.trim()||value.length>240||/[\r\n]/.test(value)))throw Error('invalid primary audit baseline');
  return {agent,runtime,model,effort,approvalRef};
}
function auditBaselineText(state,format=clean) {
  const p=state.auditBaseline;
  if(!p||!['agent','runtime','model','effort','approvalRef'].every(key=>typeof p[key]==='string'&&p[key].trim()))return 'UNKNOWN; verify owner-selected baseline before audit';
  return [p.agent,p.runtime,p.model,p.effort].map(format).join(' / ')+'; selection ref: '+format(p.approvalRef)+' (reported; not authorization)';
}
function renderBrief(repo,id,facts) {
  const state=readJSON(path.join(taskDir(repo,id),'task.json'));
  const plan=readPlan(repo,id,state);
  const short=(value)=>{const text=clean(value).trim();return text.length>120?text.slice(0,117)+'...':text;};
  const summary=(items)=>items.length?[...items.slice(0,2).map(short),...(items.length>2?[`+${items.length-2} more (see full record)`]:[])].join('; '):'none recorded';
  const done=plan?.steps.filter(s=>s.status==='done')??[];
  const last=done.at(-1);
  const next=plan?.steps.find(s=>s.status==='pending');
  const approvals=plan?.findings.filter(f=>f.status==='approval-required')??[];
  const deferred=plan?.findings.filter(f=>f.status==='deferred')??[];
  const truncated=(value)=>clean(value).trim().length>120;
  const listTruncated=(items)=>items.length>2||items.some(truncated);
  const fullReasons=[];
  const progress=(plan?.progress??[]).filter(p=>p.step===next?.id).at(-1);
  const envelope=state.approvalEnvelope;
  if(envelope&&(truncated(envelope.reference)||listTruncated(envelope.actions??[])))fullReasons.push('approval envelope');
  if(progress&&truncated(progress.evidence))fullReasons.push('intra-step progress');
  if(truncated(plan?.goal??state.goal))fullReasons.push('goal');
  if(plan?(next&&truncated(next.text)):listTruncated(state.next??[]))fullReasons.push('next step');
  if(listTruncated(state.allowed??[])||listTruncated(state.forbidden??[]))fullReasons.push('scope');
  if(listTruncated(plan?.acceptance??state.acceptance??[]))fullReasons.push('acceptance');
  if(!plan)fullReasons.push('no locked plan');
  const finding=(f)=>`${f.id}: ${f.description}`;
  const latest=new Map();
  const count=Array.isArray(plan?.acceptance)?plan.acceptance.length:0;
  for(const check of Array.isArray(plan?.checks)?plan.checks:[]) {
    if(!Array.isArray(check?.acceptanceIds))continue;
    for(const id of check.acceptanceIds)if(/^A[1-9]\d*$/.test(id)&&Number(id.slice(1))<=count)latest.set(id,check);
  }
  const unresolved=[...latest].filter(([,check])=>check.status!=='pass');
  const validation=unresolved.length?`unresolved ${summary(unresolved.map(([id,c])=>`${id} ${c.status}: ${c.result??''}`))}`:'no recorded failures';
  const lastCheck=Array.isArray(plan?.checks)?plan.checks.at(-1):null;
  const checks=plan?`${count-latest.size} missing; ${validation}${lastCheck?.result&&!unresolved.length?`; latest: ${short(lastCheck.result)}`:''}`:`${summary((state.checks??[]).slice(-1))} (legacy, unverified)`;
  const dir=`.agent-workflow/state/${id}`;
  return [
    `${id} | ${clean(facts.branch)} @ ${facts.head.slice(0,12)} | ${clean(state.risk)}`,
    `Goal: ${short(plan?.goal??state.goal)}`,
    `Initial primary (reported): ${auditBaselineText(state,short)}`,
    ...(envelope?[`Approval envelope (reported, verify actual): ${short(envelope.reference)}; ${summary(envelope.actions??[])}`]:[]),
    ...(fullReasons.length?[`FULL_RECORD_REQUIRED: ${fullReasons.join(', ')}; inspect full records before execution.`]:[]),
    `Done: ${plan?`${done.length}/${plan.steps.length}${last?`; ${last.id}: ${short(last.text)} (evidence: ${short(last.evidence)||'none recorded'})`:''}`:summary((state.done??[]).slice(-1))}`,
    `Next: ${approvals.length||(state.blockers??[]).length?'PAUSED; verify blockers before proceeding. ':fullReasons.length?'PAUSED; read full record before execution. ':''}${plan?(next?`${next.id}: ${short(next.text)}`:'validate the full plan; no pending step'):summary(state.next??[])}`,
    ...(progress?[`Progress (reported): ${progress.step}: ${short(progress.evidence)}`]:[]),
    `Blockers: ${summary([...(state.blockers??[]),...approvals.map(finding)])}${!plan?'; no locked plan': ''}`,
    `Deferred: ${summary(deferred.map(finding))}`,
    `Scope: allowed ${summary(state.allowed??[])}; forbidden ${summary(state.forbidden??[])}`,
    `Acceptance: ${summary(plan?.acceptance??state.acceptance??[])}`,
    `Checks (reported): ${checks}${plan?.review?`; review: ${short(plan.review.reviewer??'unknown')} / ${short(plan.review.result)} (unverified)`:''}`,
    `Full: ${dir}/handoff.md${plan?`; ${dir}/plan.md`:''}. Read before audit, acceptance, scope changes, or if details are incomplete.`,
    'Checkpoint only, not authority. Verify prior writer idle and live Git/scope. Lower/unverified tiers: worker only; audit authority and independence unchanged.',
  ].join('\n');
}

export function run(argv, repo=DEFAULT_REPO) {
  const [action,id,...arguments_]=argv;
  if(action==='resume') {
    if(argv.length===1)return exportTask(repo,findCurrentTask(repo));
    if(id!=='--brief'||arguments_.length>1||(arguments_.length&&!ID.test(arguments_[0])))throw Error('Usage: manual-handoff resume [--brief [task-id]]');
    const facts=gitFacts(repo);
    return renderBrief(repo,findCurrentTask(repo,arguments_[0]??null,facts),facts);
  }
  if(!['start','checkpoint','export','finish'].includes(action)||!ID.test(id??''))throw Error('Usage: manual-handoff start|checkpoint|export|finish <task-id>');
  const dir=taskDir(repo,id,action==='start');
  const stateFile=path.join(dir,'task.json');
  if(action==='start') {
    if(assertSafeFile(stateFile))throw Error('task already exists');
    const opts=options(arguments_,START);
    const goal=one(opts,'--goal');
    const auditBaseline=primaryBaseline(opts);
    const envelope=approvalEnvelope(opts);
    const risk=one(opts,'--risk',false)??'STANDARD';
    if(!['TRIVIAL','STANDARD','HIGH_RISK'].includes(risk))throw Error('invalid risk');
    const facts=gitFacts(repo);
    if(!facts.branch)throw Error('DETACHED_HEAD: select named branch before starting');
    const state={schemaVersion:1,taskId:id,repo:path.resolve(repo),startBranch:facts.branch,startHead:facts.head,status:'active',goal,owner:one(opts,'--owner',false)??'Unspecified agent (user-managed)',risk,...(auditBaseline?{auditBaseline}:{}),...(envelope?{approvalEnvelope:envelope}:{}),acceptance:opts['--accept']??[],allowed:opts['--allowed']??[],forbidden:opts['--forbidden']??[],done:[],next:opts['--next']??[],checks:[],blockers:[],notes:[],updatedAt:new Date().toISOString()};
    saveJSON(stateFile,state);return exportTask(repo,id);
  }
  const state=readJSON(stateFile);
  if(state.taskId!==id||path.resolve(state.repo)!==path.resolve(repo))throw Error('task state mismatch');
  if(action==='finish') {
    if(arguments_.length)throw Error('finish takes no options');
    finishGuard(repo,id,state);
    if(state.status!=='finished'){state.status='finished';state.updatedAt=new Date().toISOString();saveJSON(stateFile,state);}
  } else if(action==='checkpoint') {
    if(state.status==='finished')throw Error('already finished');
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
