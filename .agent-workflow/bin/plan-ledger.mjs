/** Plan-locked local ledger. State is untrusted evidence, not approval authority. */
import { readFileSync } from 'node:fs';
import {isDirectRun} from './cli-entry.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {DEFAULT_REPO, projectRepo, options, one, gitFacts, taskDir, readJSON, assertSafeFile, atomic, saveJSON, clean, bullets,sameWorkspace} from './common.mjs';
import {requireLease} from './state-control.mjs';
import {withCheckpoint,readStable,recoverCheckpoint} from './checkpoint-transaction.mjs';
import {evidenceStatus,requireBoundEvidence,assertEvidenceReadiness} from './evidence.mjs';
import {normalizeScope} from './content-manifest.mjs';
import {approvedDigest,assertApprovalBinding,captureScope,assertScope} from './approval-binding.mjs';
import { run as handoff, findCurrentTask, assertPlanCompletion } from './manual-handoff.mjs';
const START=['--agent','--model','--effort','--lease-required','--scope-verification','--authorize','--approvalref','--primary-agent','--primary-runtime','--primary-model','--primary-effort','--primary-approvalref','--goal','--step','--accept','--allowed','--forbidden','--owner','--risk','--evidence-mode'];
const ALL=[...START,'--evidence','--description','--impact','--reason','--necessary','--finding','--before','--result','--status','--reviewer','--independent','--evidence-id'];

function render(plan) {
  const status=plan.status==='finished'?'COMPLETE':plan.findings.some(x=>x.status==='approval-required')?'BLOCKED_AWAITING_APPROVAL':plan.steps.every(x=>x.status==='done')?'READY_FOR_FINAL_CHECKS':'IN_PROGRESS';
  const noGit=!(plan.git_backed??Boolean(plan.startBranch));
  return `# Locked execution plan: ${clean(plan.taskId)} — ${status}\n\nThis is user/agent reported evidence, **not authorization**. Never implement out-of-plan work.\n\n${noGit?'**NON-GIT WORKSPACE: branch, HEAD and diff verification are unavailable. Do not claim Git validation.**\n\n':''}`+
    `## Goal\n\n${clean(plan.goal)}\n\n## Ordered steps\n\n${bullets(plan.steps,s=>`- [${s.status==='done'?'x':' '}] ${s.id}: ${clean(s.text)}${s.evidence?` (evidence: ${clean(s.evidence)})`:''}`)}\n\n`+
    `## Intra-step progress (reported)\n\n${bullets(plan.progress??[],p=>`- ${p.step}: ${clean(p.evidence)}`)}\n\n`+
    `## Acceptance\n\n${bullets(plan.acceptance,(item,i)=>`- A${i+1}: ${clean(item)}`)}\n\n## Findings outside plan\n\n`+
    bullets(plan.findings,x=>`- ${x.id} [${x.status}]: ${clean(x.description)}; impact ${clean(x.impact)}; reason ${clean(x.reason)}; reported approval ${clean(x.approvalRef??'none')} (verify against user message)${x.amendment?`; inserted ${x.amendment.addedStepIds.join(', ')} before ${x.amendment.beforeStepId??'end'}`:''}`)+'\n\n'+
    `## Validation (reported, acceptance-linked)\n\n${bullets(plan.checks,x=>typeof x==='string' ? `- [legacy; unverified]: ${clean(x)}` : `- ${clean(x.acceptanceIds?.join(', '))} [${clean(x.status)}]: ${clean(x.result)}`)}\n\n`+
    `## Independent review (reported, verify separately)\n\n${plan.review?`- ${clean(plan.review.reviewer)} [${clean(plan.review.result)}]; independent claimed: ${plan.review.independent}; evidence: ${clean(plan.review.evidence)}`:'- None'}\n\n`+
    `## Scope verification\n\n- ${plan.scopeVerification?.status==='manual'?'Manual diff review required; machine scope verification not performed.':clean(plan.scopeVerification?.status??'legacy / manual review')}\n\n`+
    `## Workspace identity\n\n- Git-backed: ${!noGit}\n- Branch: ${clean(plan.startBranch??'unavailable (no Git)')}\n- Start HEAD: ${clean(plan.startHead??'unavailable (no Git)')}\n`;
}
function load(repo,id) {
  const dir=taskDir(repo,id);
  const planFile=path.join(dir,'plan.json');
  if(!assertSafeFile(planFile))throw Error('PLAN_REQUIRED: create locked plan before work');
  const plan=readJSON(planFile);
  const task=readJSON(path.join(dir,'task.json'));
  if(plan.schemaVersion!==1||plan.taskId!==id||!sameWorkspace(plan.repo,repo)||!Array.isArray(plan.steps)||!Array.isArray(plan.findings)||task.taskId!==id||task.startBranch!==plan.startBranch||task.status!=='active')throw Error('invalid or closed plan checkpoint: task not active');
  const facts=gitFacts(repo);
  if(facts.git_backed!==(plan.git_backed??Boolean(plan.startBranch)) || facts.git_backed!==(task.git_backed??Boolean(task.startBranch)))throw Error('WORKSPACE_IDENTITY_CHANGED: Git availability differs from locked checkpoint');
  if(facts.git_backed && (!facts.branch||facts.branch!==plan.startBranch))throw Error('BRANCH_MISMATCH: use the original named branch');
  assertApprovalBinding(task,plan);
  return {plan,task,dir};
}
function persist(repo,id,plan) {
  const dir=taskDir(repo,id);
  saveJSON(path.join(dir,'plan.json'),plan);
  atomic(path.join(dir,'plan.md'),render(plan));
  handoff(['export',id],repo); // Incoming agent can discover plan and finding state.
  return path.join(dir,'plan.md');
}
function summary(repo) {
  const git=gitFacts(repo);
  if(!git.git_backed)return '- NON-GIT WORKSPACE: branch/HEAD/diff/status unavailable; verify actual changed files independently.\n';
  return `- Branch: ${git.branch}\n- HEAD: ${git.head}\n- Status (filenames only):\n${bullets(git.status.slice(0,80))}\n`;
}
function report(repo,id,plan,task,complete=false) {
  const dir=taskDir(repo,id);
  let state='INCOMPLETE';
  if (complete) state='PLAN COMPLETE (reported; verify independently)';
  else if (plan.findings.some(x=>x.status==='approval-required')) state='BLOCKED_AWAITING_APPROVAL';
  else {
    try { assertPlanCompletion(plan,{risk:task.risk,owner:task.owner}); requireBoundEvidence(repo,id,plan,task); assertScope(repo,task,plan); state='PLAN_COMPLETE_REQUIRES_VERIFICATION'; }
    catch (err) {
      const reason=String(err.message);
      if (reason.startsWith('INDEPENDENT_REVIEW_REQUIRED')) state='BLOCKED_INDEPENDENT_REVIEW';
      else if (reason.startsWith('VALIDATION')||reason.startsWith('BOUND_EVIDENCE')) state='BLOCKED_VALIDATION';
      else if(reason.startsWith('SCOPE_VERIFICATION_REQUIRED')||reason.startsWith('OUT_OF_SCOPE_CHANGES'))state='BLOCKED_SCOPE';
    }
  }
  const file=path.join(dir,'final-report.md');
  atomic(file,`# Final Acceptance Report: ${id}\n\n**${state}**\n\n${render(plan)}\n\n## Approval envelope (reported; verify actual owner authorization)\n\nReference: ${clean(task.approvalEnvelope?.reference??"none")}\n\n${bullets(task.approvalEnvelope?.actions??[])}\n\n## Live workspace status at report time\n\n${summary(repo)}\n## Required user-facing conclusion\n\nReport original goal, completed step IDs, actual test commands/outcomes, deferred findings, approval-pending findings, original and current SHA, PR/merge/deploy state where verified, and blockers. This file cannot grant approval or prove tests passed.\n`);
  return file;
}
function nextStep(plan,id) {
  const next=plan.steps.find(s=>s.status==='pending');
  if(!next||next.id!==id)throw Error(`OUT_OF_PLAN_OR_ORDER: next permitted step is ${next?.id??'(none)'}`);
  if(plan.findings.some(x=>x.status==='approval-required'))throw Error('APPROVAL_REQUIRED: record user decision before proceeding');
  return next;
}
export function runPlan(argv,repo=DEFAULT_REPO) {
  const [command,id,...args]=argv;
  if(command==='recover'){
    const opts=options(args,['--writer-stopped','--approvalref']);
    return recoverCheckpoint(repo,id,{writerStopped:one(opts,'--writer-stopped'),approvalRef:one(opts,'--approvalref')});
  }
  if(command==='active'){
    const selected=id??findCurrentTask(repo);
    return readStable(repo,selected,()=>runPlanLocked(['active',selected,...args],repo));
  }
  return withCheckpoint(repo,id,()=>runPlanLocked(argv,repo));
}
function runPlanLocked(argv,repo) {
  const [command,id,...args]=argv;
  if(command==='active') {
    if(args.length)throw Error('Usage: plan active [task-id]');
    const currentId=id??findCurrentTask(repo);
    const {plan,dir}=load(repo,currentId);
    if(plan.status!=='active')throw Error('PLAN_REQUIRED: no active unfinished plan');
    for(const [name,prefix] of [['plan.md',`# Locked execution plan: ${currentId}`],['handoff.md',`# Agent task handoff: ${currentId}`]]){
      const file=path.join(dir,name);
      assertSafeFile(file,true);
      if(!readFileSync(file,'utf8').startsWith(prefix))throw Error(`CHECKPOINT_INVALID: ${name} does not match task`);
    }
    // Read-only guard: an on-disk checkpoint is not proof of user approval.
    return path.join(dir,'plan.md');
  }
  const opts=options(args,ALL);
  if(command==='start') {
    for(const key of Object.keys(opts))if(!START.includes(key))throw Error(`unsupported start option ${key}`);
    const goal=one(opts,'--goal'),steps=opts['--step'];
    if(!steps?.length||steps.length>40)throw Error('PLAN_REQUIRED: enter 1-40 plan steps');
    if(!opts['--accept']?.length)throw Error('PLAN_REQUIRED: enter acceptance criteria');
    const facts=gitFacts(repo);
    if(facts.git_backed && !facts.branch)throw Error('DETACHED_HEAD: select named branch before creating plan');
    const dir=taskDir(repo,id);
    if(assertSafeFile(path.join(dir,'plan.json')))throw Error('plan already exists');
    const evidenceMode=one(opts,'--evidence-mode',false)??'reported';
    if(!['reported','bound'].includes(evidenceMode))throw Error('INVALID_EVIDENCE_MODE');
    if(evidenceMode==='bound')assertEvidenceReadiness(repo,normalizeScope(opts['--allowed']));
    const scopeOpt=one(opts,'--scope-verification',false)??'no';
    if(!['yes','no'].includes(scopeOpt))throw Error('INVALID_SCOPE_VERIFICATION');
    const strictScope=scopeOpt==='yes'||evidenceMode==='bound'||one(opts,'--lease-required',false)==='yes';
    // Normal reported plans use the pre-upgrade manual diff review, without
    // mandatory whole-workspace hashing. Explicit strict plans stay strict.
    const hasScope=!!(opts['--allowed']?.length||opts['--forbidden']?.length);
    const scope=facts.git_backed&&hasScope&&!strictScope
      ?{scopeBaseline:null,scopeVerification:{status:'manual'}}
      :captureScope(repo,{git_backed:facts.git_backed,startHead:facts.head,allowed:opts['--allowed']??[],forbidden:opts['--forbidden']??[]});
    if(scope.scopeVerification.status==='unavailable')throw Error('SCOPE_VERIFICATION_UNAVAILABLE: '+scope.scopeVerification.reason);
    const handoffArgs=['start',id,'--goal',goal];
    for(const [key,values] of Object.entries(opts)){
      if(key==='--goal'||key==='--step'||key==='--evidence-mode'||key==='--scope-verification')continue;
      for(const value of values)handoffArgs.push(key,value);
    }
    handoffArgs.push('--next',`S1: ${steps[0]}`);
    handoff(handoffArgs,repo); // Create checkpoint BEFORE implementation/delegation.
    const plan={schemaVersion:1,taskId:id,repo:path.resolve(repo),git_backed:facts.git_backed,startBranch:facts.branch,startHead:facts.head,status:'active',goal,evidenceMode,acceptance:opts['--accept'],steps:steps.map((text,i)=>({id:`S${i+1}`,text,status:'pending',evidence:null})),findings:[],checks:[],review:null,createdAt:new Date().toISOString()};
    const task=readJSON(path.join(taskDir(repo,id),'task.json'));
    task.bindingVersion=2;
    plan.bindingVersion=2;
    Object.assign(plan,scope);
    plan.approvedPlanDigest=approvedDigest(task,plan);
    saveJSON(path.join(dir,'task.json'),task);
    return persist(repo,id,plan);
  }
  const {plan,task}=load(repo,id);
  requireLease(repo,id);
  if(command==='progress') {
    if(Object.keys(opts).some(k=>!['--step','--evidence'].includes(k)))throw Error('unsupported progress option');
    const s=nextStep(plan,one(opts,'--step'));
    const evidence=one(opts,'--evidence');
    (plan.progress??=[]).push({step:s.id,evidence,recordedAt:new Date().toISOString()});
    // Progress belongs to plan.json only; no duplicate task note.
  } else if(command==='step') {
    if(Object.keys(opts).some(k=>!['--step','--evidence'].includes(k)))throw Error('unsupported step option');
    const s=nextStep(plan,one(opts,'--step'));
    s.status='done';s.evidence=one(opts,'--evidence');
    const next=plan.steps.find(x=>x.status==='pending');
    handoff(['checkpoint',id,'--done',`${s.id}: ${s.text}`,'--next',next?`${next.id}: ${next.text}`:'Run final validation'],repo);
  } else if(command==='finding') {
    if(Object.keys(opts).some(k=>!['--description','--impact','--reason','--necessary'].includes(k)))throw Error('unsupported finding option');
    const necessary=one(opts,'--necessary');
    if(!['yes','no'].includes(necessary))throw Error('--necessary must be yes or no');
    plan.findings.push({id:`F${plan.findings.length+1}`,description:one(opts,'--description'),impact:one(opts,'--impact'),reason:one(opts,'--reason'),status:necessary==='yes'?'approval-required':'deferred',approvalRef:null});
  } else if(command==='amend') {
    if(Object.keys(opts).some(k=>!['--finding','--step','--approvalref','--before'].includes(k)))throw Error('unsupported amend option');
    const finding=plan.findings.find(x=>x.id===one(opts,'--finding'));
    if(!finding || finding.status!=='approval-required')throw Error('APPROVAL_REQUIRED: no eligible pending finding');
    const steps=opts['--step'];
    if(!steps?.length||steps.length>10)throw Error('amend requires 1-10 user-approved steps');
    const before=one(opts,'--before',false);
    const index=before?plan.steps.findIndex(x=>x.id===before):plan.steps.length;
    if(index<0||(before&&plan.steps[index].status==='done'))throw Error('--before must identify an unfinished step');
    const ids=[];
    const max=Math.max(...plan.steps.map(x=>Number(x.id.slice(1))));
    const added=steps.map((text,i)=>{const id=`S${max+i+1}`;ids.push(id);return {id,text,status:'pending',evidence:null};});
    plan.steps.splice(index,0,...added);
    finding.status='reported-approved';finding.approvalRef=one(opts,'--approvalref');finding.amendment={beforeStepId:before??null,addedStepIds:ids};
    plan.approvedPlanDigest=approvedDigest(task,plan);
    // This string is an audit reference, NOT verification of user approval.
  } else if(command==='check') {
    if(Object.keys(opts).some(k=>!['--result','--status','--accept','--evidence-id'].includes(k)))throw Error('unsupported check option');
    const status=one(opts,'--status'), acceptanceIds=opts['--accept'];
    if(!['pass','fail','blocked'].includes(status))throw Error('VALIDATION_STATUS_REQUIRED: choose pass, fail or blocked');
    if(!acceptanceIds?.length || new Set(acceptanceIds).size!==acceptanceIds.length ||
       acceptanceIds.some(id=>!/^A[1-9]\d*$/.test(id)||Number(id.slice(1))>plan.acceptance.length)){
      throw Error('VALIDATION_REQUIRED: use valid acceptance IDs A1..An without duplicates');
    }
    const evidenceId=one(opts,'--evidence-id',false);
    if(status==='pass'&&(evidenceId||plan.evidenceMode==='bound')){
      if(!evidenceId)throw Error('BOUND_EVIDENCE_REQUIRED');
      const result=evidenceStatus(repo,id,evidenceId,{task,acceptanceIds}).status;
      if(result!=='fresh')throw Error('BOUND_EVIDENCE_'+result.toUpperCase());
    }
    plan.checks.push({status,acceptanceIds,result:one(opts,'--result'),...(evidenceId?{evidenceId}:{}),recordedAt:new Date().toISOString()});
  } else if(command==='review') {
    if(Object.keys(opts).some(k=>!['--reviewer','--evidence','--independent','--result'].includes(k)))throw Error('unsupported review option');
    const independent=one(opts,'--independent'),result=one(opts,'--result');
    if(independent!=='yes'||!['pass','fail'].includes(result))throw Error('INDEPENDENT_REVIEW_REQUIRED: --independent yes and --result pass|fail');
    plan.review={reviewer:one(opts,'--reviewer'),evidence:one(opts,'--evidence'),result,independent:true,recordedAt:new Date().toISOString()};
    // Attestation only: user/organization must independently verify reviewer eligibility and evidence.
  } else if(command==='report') {
    if(Object.keys(opts).length)throw Error('report takes no options');
    return report(repo,id,plan,task);
  } else if(command==='finish') {
    if(Object.keys(opts).length)throw Error('finish takes no options');
    assertPlanCompletion(plan,{risk:task.risk,owner:task.owner}); // Shared with manual finish; do not drift.
    requireBoundEvidence(repo,id,plan,task);
    assertScope(repo,task,plan);
    if(task.blockers.length)throw Error('BLOCKERS_RECORDED');
    plan.status='finished';
    const location=persist(repo,id,plan); // Persist finalized plan FIRST.
    report(repo,id,plan,task,true); // Write actual report before checkpoint close.
    handoff(['finish',id],repo);
    return location;
  } else throw Error('Usage: plan-ledger active | start|progress|step|finding|amend|check|review|report|finish|recover <task-id>');
  return persist(repo,id,plan);
}
if(isDirectRun(import.meta.url)){
  try{const result=runPlan(process.argv.slice(2),projectRepo());console.log(typeof result==='string'?result:JSON.stringify(result));}catch(e){console.error(`PLAN BLOCKED: ${e.message}`);process.exitCode=2;}
}
