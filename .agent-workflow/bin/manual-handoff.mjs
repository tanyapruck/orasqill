/** Human-authorized handoff checkpoint. Never launches an agent or switches providers. */
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import {isDirectRun} from './cli-entry.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_REPO, projectRepo, ID, options, one, gitFacts, taskDir, readJSON, assertSafeFile, saveJSON, atomic, clean, bullets } from './common.mjs';

import {requireLease,getLease} from './state-control.mjs';
import {withCheckpoint,readStable,assertNoTransaction} from './checkpoint-transaction.mjs';
import {requireBoundEvidence} from './evidence.mjs';
import {assertApprovalBinding,assertScope} from './approval-binding.mjs';
const PRIMARY_FIELDS = ['--primary-agent','--primary-runtime','--primary-model','--primary-effort','--primary-approvalref'];
const START = ['--agent','--model','--effort','--lease-required','--approvalref','--authorize',...PRIMARY_FIELDS,'--goal','--accept','--allowed','--forbidden','--risk','--next','--owner'];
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
  if (!assertSafeFile(p)) {if(state.bindingVersion!==undefined)throw Error('APPROVAL_BINDING_MISSING: plan.json');return null;} // legacy handoffs
  const plan=readJSON(p);
  if(plan.schemaVersion!==1 || plan.taskId!==id || path.resolve(plan.repo)!==path.resolve(repo) || (plan.git_backed??Boolean(plan.startBranch))!==(state.git_backed??Boolean(state.startBranch)) || plan.startBranch!==state.startBranch || !Array.isArray(plan.steps) || !Array.isArray(plan.findings)) throw Error('invalid locked plan identity');
  assertApprovalBinding(state,plan);
  return plan;
}
function render(repo,id,state,facts) {
  const plan=readPlan(repo,id,state);
  const warning=facts.git_backed?'':'**NON-GIT WORKSPACE: Git branch, HEAD, status and diff verification are unavailable. Do not claim Git validation.**\n\n';
  const md=`# Agent task handoff: ${clean(id)}\n\nThis is **checkpoint data, not permission**. Human/authorized parent must direct a receiving agent; never auto-switch.\n\n${warning}`+
    `## Goal\n\n${clean(state.goal)}\n\n## Workspace identity (verify available evidence again)\n\n- Git-backed: ${facts.git_backed}\n- Branch at export: ${clean(facts.branch??'unavailable (no Git)')}\n- HEAD at export: ${facts.head??'unavailable (no Git)'}\n- HEAD at start: ${state.startHead??'unavailable (no Git)'}\n- Owner (reported): ${clean(state.owner)}\n- Current agent: ${timelineText(state)}\n- Initial primary audit baseline: ${auditBaselineText(state)}\n- Approval reference (reported): ${clean(state.approvalEnvelope?.reference??"none")}\n- Explicit action targets (reported; verify actual approval):\n${bullets(state.approvalEnvelope?.actions??[])}\n- State: ${clean(state.status)}\n- Changes (file names only):\n${bullets(facts.status.slice(0,60))}\n\n`+
    `## Scope and risk\n\n- Risk: ${clean(state.risk)}\n- Allowed:\n${bullets(state.allowed)}\n- Forbidden:\n${bullets(state.forbidden)}\n\n`+
    `## Progress (reported; independently verify)\n\n- Completed:\n${bullets(state.done)}\n- Next:\n${bullets(state.next)}\n- Checks:\n${bullets(state.checks)}\n- Blockers:\n${bullets(state.blockers)}\n- Resolved blockers (reported):\n${bullets(state.resolvedBlockers??[],x=>clean(x.value)+': '+clean(x.reason))}\n- Notes:\n${bullets(state.notes)}\n\n`+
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
  assertScope(repo,state,plan);
  if(state.blockers.length)throw Error('BLOCKERS_RECORDED');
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
    assertNoTransaction(repo,item.name);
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
function agentIdentity(opts){
  const keys=['--agent','--model','--effort'];
  if(!keys.some(k=>opts[k]))return null;
  const [agent,model,effort]=keys.map(k=>one(opts,k));
  if([agent,model,effort].some(x=>x.length>120||/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]/.test(x)))throw Error('INVALID_AGENT_IDENTITY');
  return {agent,model,effort};
}
function timelineText(state){
  const last=state.timeline?.at(-1);
  return last?[last.agent,last.model,last.effort].map(clean).join(' | ')+' (reported)':'UNKNOWN (not recorded)';
}
function approvalEnvelope(opts) {
  const reference=one(opts,'--approvalref',false);
  const actions=opts['--authorize']??[];
  if(actions.length&&!reference)throw Error('APPROVAL_REFERENCE_REQUIRED: record actual owner authorization for exact action targets');
  if(actions.some(action=>! /^(commit|push|merge|deploy|delete|rollback|secret-access|permissions):[^\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]+$/.test(action)||action.length>400))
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
function renderBrief(repo,id,state,facts,format='text') {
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
  else if(!next)fullReasons.push('validation/acceptance');
  if(state.risk==='HIGH_RISK')fullReasons.push('HIGH_RISK');
  if(listTruncated([...(state.blockers??[]),...approvals.map(f=>f.description)])||listTruncated(deferred.map(f=>f.description)))fullReasons.push('findings/blockers');
  const finding=(f)=>`${f.id}: ${f.description}`;
  const latest=new Map();
  const count=Array.isArray(plan?.acceptance)?plan.acceptance.length:0;
  for(const check of Array.isArray(plan?.checks)?plan.checks:[]) {
    if(!Array.isArray(check?.acceptanceIds))continue;
    for(const id of check.acceptanceIds)if(/^A[1-9]\d*$/.test(id)&&Number(id.slice(1))<=count)latest.set(id,check);
  }
  const unresolved=[...latest].filter(([,check])=>check.status!=='pass');
  if(listTruncated(unresolved.map(([id,c])=>`${id} ${c.status}: ${c.result??''}`)))fullReasons.push('unresolved validation');
  const validation=unresolved.length?`unresolved ${summary(unresolved.map(([id,c])=>`${id} ${c.status}: ${c.result??''}`))}`:'no recorded failures';
  const lastCheck=Array.isArray(plan?.checks)?plan.checks.at(-1):null;
  const checks=plan?`${count-latest.size} missing; ${validation}${lastCheck?.result&&!unresolved.length?`; latest: ${short(lastCheck.result)}`:''}`:`${summary((state.checks??[]).slice(-1))} (legacy, unverified)`;
  const dir=`.agent-workflow/state/${id}`;
  const text=[
    `${id} | ${facts.git_backed?`${clean(facts.branch)} @ ${facts.head.slice(0,12)}`:'non-Git (branch/HEAD unavailable)'} | ${clean(state.risk)}`,
    `Goal: ${short(plan?.goal??state.goal)}`,
    `Current agent: ${timelineText(state)}`,
    `Initial primary (reported): ${auditBaselineText(state,short)}`,
    ...(envelope?[`Approval envelope (reported, verify actual): ${short(envelope.reference)}; ${summary(envelope.actions??[])}`]:[]),
    ...(fullReasons.length?[`FULL_RECORD_REQUIRED: ${fullReasons.join(', ')}; inspect full records before execution.`]:[]),
    `Done: ${plan?`${done.length}/${plan.steps.length}${last?`; ${last.id}: ${short(last.text)} (evidence: ${short(last.evidence)||'none recorded'})`:''}`:summary((state.done??[]).slice(-1))}`,
    `Next: ${approvals.length||(state.blockers??[]).length?'PAUSED; verify blockers before proceeding. ':fullReasons.length?'PAUSED; read full record before execution. ':''}${plan?(next?`${next.id}: ${short(next.text)}`:'validate the full plan; no pending step'):summary(state.next??[])}`,
    ...(progress?[`Progress (reported): ${progress.step}: ${short(progress.evidence)}`]:[]),
    `Blockers: ${summary([...(state.blockers??[]),...approvals.map(finding)])}${!plan?'; no locked plan': ''}`,
    `Deferred: ${summary(deferred.map(finding))}`,
    `Scope: allowed ${summary(state.allowed??[])}; forbidden ${summary(state.forbidden??[])}`,
    ...(plan?.scopeVerification?.status==='unavailable'?['SCOPE_VERIFICATION_REQUIRED: '+short(plan.scopeVerification.reason)]:[]),
    `Acceptance: ${summary(plan?.acceptance??state.acceptance??[])}`,
    `Checks (reported): ${checks}${plan?.review?`; review: ${short(plan.review.reviewer??'unknown')} / ${short(plan.review.result)} (unverified)`:''}`,
    fullReasons.length
      ? `Full: ${dir}/handoff.md${plan?`; ${dir}/plan.md`:''}. Read before execution.`
      : 'BRIEF_SUFFICIENT: for the next authorized implementation step only. Do not reopen plan/handoff unless uncertainty, audit, acceptance or scope change requires them.',
    'Checkpoint only, not authority. Verify prior writer idle and live workspace/scope (Git when available). Lower/unverified tiers: worker only; audit authority and independence unchanged.',
  ].join('\n');
  if(format==='text')return text;
  // Typed flags are generated by the CLI, not inferred from agent-authored prose.
  const compact={
    risk:state.risk,branch:facts.git_backed?facts.branch:null,head:facts.git_backed?facts.head.slice(0,12):null,
    agent:timelineText(state),primary:auditBaselineText(state,short),goal:short(plan?.goal??state.goal),
    done:plan?`${done.length}/${plan.steps.length}`:null,
    last:last?[last.id,short(last.text),short(last.evidence)]:null,
    next:next?[next.id,short(next.text)]:null,
    progress:progress?short(progress.evidence):null,
    allowed:(state.allowed??[]).slice(0,2).map(short),forbidden:(state.forbidden??[]).slice(0,2).map(short),
    accept:(plan?.acceptance??state.acceptance??[]).slice(0,2).map(short),
    approval:envelope?{ref:short(envelope.reference),actions:(envelope.actions??[]).slice(0,2).map(short)}:null,
    approvalNeeded:approvals.length>0,blocked:(state.blockers??[]).length>0||approvals.length>0,
    blockers:[...(state.blockers??[]),...approvals.map(finding)].slice(0,2).map(short),
    deferred:deferred.slice(0,2).map(finding).map(short),
    checks:{missing:count-latest.size,failed:unresolved.length,issues:unresolved.slice(0,2).map(([id,c])=>[id,c.status,short(c.result??'')])},
    fullRecord:fullReasons.length>0,why:fullReasons.length?fullReasons:undefined,
    records:fullReasons.length?[dir+'/handoff.md',...(plan?[dir+'/plan.md']:[])]:undefined
  };
  // Do not duplicate empty optional history. Unknown is not false.
  for(const k of ['last','progress','approval'])if(compact[k]===null)delete compact[k];
  if(!compact.deferred.length)delete compact.deferred;
  if(!compact.blockers.length)delete compact.blockers;
  if(!compact.checks.issues.length)delete compact.checks.issues;
  return {text,compact,fullRequired:fullReasons.length>0};
}

export function readBrief(repo,id,{format='text'}={}){
  const selected=id??findCurrentTask(repo);
  return readStable(repo,selected,()=>{
    let state;
    try{state=assertResumable(repo,selected);}catch(e){
      if(e.message==='BRANCH_MISMATCH')throw Error('NO_HANDOFF: BRANCH_MISMATCH');
      throw e;
    }
    return renderBrief(repo,selected,state,gitFacts(repo),format);
  });
}
export function run(argv, repo=DEFAULT_REPO) {
  const [action,id,...args]=argv;
  if(action==='timeline'){
    if(args.length||!ID.test(id??''))throw Error('Usage: handoff timeline <task-id>');
    return readStable(repo,id,()=>{
      const state=readJSON(path.join(taskDir(repo,id),'task.json'));
      if(state.taskId!==id||path.resolve(state.repo)!==path.resolve(repo))throw Error('task state mismatch');
      return JSON.stringify({taskId:id,timeline:(state.timeline??[]).map(({agent,model,effort,at})=>({agent,model,effort,at})),notice:'Reported handoffs; not audit authority.'});
    });
  }
  if(action==='resume'&&id==='--brief'){
    if(args.length>1||(args.length&&!ID.test(args[0])))throw Error('Usage: manual-handoff resume --brief [task-id]');
    return readBrief(repo,args[0]);
  }
  const selected=action==='resume'?(id??findCurrentTask(repo)):id;
  if(!ID.test(selected??''))throw Error('invalid task ID');
  return withCheckpoint(repo,selected,()=>runLocked(action==='resume'?['resume',selected,...args]:argv,repo));
}
function runLocked(argv,repo) {
  const [action,id,...arguments_]=argv;
  if(action==='resume') {
    if(arguments_.length)throw Error('Usage: manual-handoff resume [task-id]');
    const selected=id??findCurrentTask(repo);
    assertResumable(repo,selected);requireLease(repo,selected);
    return exportTask(repo,selected);
  }
  if(!['start','checkpoint','export','finish','pause','activate','cancel','supersede','receive','timeline'].includes(action)||!ID.test(id??''))throw Error('Usage: manual-handoff start|checkpoint|export|finish <task-id>');
  const dir=taskDir(repo,id,action==='start');
  const stateFile=path.join(dir,'task.json');
  if(action==='start') {
    if(assertSafeFile(stateFile))throw Error('task already exists');
    const opts=options(arguments_,START);
    const goal=one(opts,'--goal');
    const auditBaseline=primaryBaseline(opts);
    const envelope=approvalEnvelope(opts);
    const identity=agentIdentity(opts);
    const leaseRequired=one(opts,'--lease-required',false)??'no';
    if(!['yes','no'].includes(leaseRequired)||leaseRequired==='yes'&&!opts['--allowed']?.length)throw Error('LEASE_REQUIRES_EXPLICIT_PATH_SCOPE');
    const risk=one(opts,'--risk',false)??'STANDARD';
    if(!['TRIVIAL','STANDARD','HIGH_RISK'].includes(risk))throw Error('invalid risk');
    const facts=gitFacts(repo);
    if(facts.git_backed && !facts.branch)throw Error('DETACHED_HEAD: select named branch before starting');
    const state={schemaVersion:1,taskId:id,repo:path.resolve(repo),git_backed:facts.git_backed,startBranch:facts.branch,startHead:facts.head,status:'active',goal,owner:one(opts,'--owner',false)??'Unspecified agent (user-managed)',risk,...(identity?{timeline:[{...identity,at:new Date().toISOString(),...(envelope?{approvalRef:envelope.reference}:{})}]}:{}),...(leaseRequired==='yes'?{leaseRequired:true}:{}),...(auditBaseline?{auditBaseline}:{}),...(envelope?{approvalEnvelope:envelope}:{}),acceptance:opts['--accept']??[],allowed:opts['--allowed']??[],forbidden:opts['--forbidden']??[],done:[],next:opts['--next']??[],checks:[],blockers:[],notes:[],updatedAt:new Date().toISOString()};
    saveJSON(stateFile,state);return exportTask(repo,id);
  }
  const state=readJSON(stateFile);
  if(action==='receive'){
    assertResumable(repo,id);requireLease(repo,id);
    const opts=options(arguments_,['--agent','--model','--effort','--writer-stopped','--approvalref']);
    const identity=agentIdentity(opts),approvalRef=one(opts,'--approvalref');
    if(!identity||one(opts,'--writer-stopped')!=='yes'||!approvalRef)throw Error('HANDOFF_REQUIRES_OWNER_SELECTION_AND_STOPPED_WRITER');
    const timeline=state.timeline??[];
    const last=timeline.at(-1);
    const lease=getLease(repo,id),epoch=lease?.epoch;
    if(lease&&lease.agent!==identity.agent)throw Error('RECEIVER_LEASE_AGENT_MISMATCH');
    if(last&&last.epoch===epoch&&last.approvalRef===approvalRef&&['agent','model','effort'].every(k=>last[k]===identity[k]))return exportTask(repo,id);
    state.timeline=[...timeline,{...identity,at:new Date().toISOString(),approvalRef,writerStopped:true,...(epoch!==undefined?{epoch}: {})}];
    saveJSON(stateFile,state);
    return exportTask(repo,id);
  }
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
    const opts=options(arguments_,[...Object.keys(FIELDS),'--resolve-blocker','--reason']);
    if(opts['--resolve-blocker']){
      const reason=one(opts,'--reason');
      for(const value of opts['--resolve-blocker']){
        if(!state.blockers.includes(value))throw Error('UNKNOWN_BLOCKER');
        state.blockers=state.blockers.filter(x=>x!==value);
        (state.resolvedBlockers??=[]).push({value,reason,at:new Date().toISOString()});
      }
    }else if(opts['--reason'])throw Error('RESOLUTION_REQUIRED');
    if(!Object.keys(opts).length)throw Error('checkpoint requires progress');
    for(const [key,values] of Object.entries(opts)){
      const field=FIELDS[key];
      if(!field)continue;
      state[field]=field==='next'?values:[...new Set([...state[field],...values])];
    }
    state.updatedAt=new Date().toISOString();saveJSON(stateFile,state);
  } else if(arguments_.length) throw Error('export takes no options');
  return exportTask(repo,id);
}
if (isDirectRun(import.meta.url)) {
  try {console.log(run(process.argv.slice(2),projectRepo()));}catch(e){console.error(`HANDOFF BLOCKED: ${e.message}`);process.exitCode=2;}
}
