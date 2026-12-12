/** Optional read-only workflow projections. State is reported evidence, never authority. */
import {createHash} from 'node:crypto';
import {readFileSync,lstatSync} from 'node:fs';
import path from 'node:path';
import {isDirectRun} from './cli-entry.mjs';
import {projectRepo,gitFacts,git,taskDir,readJSON,assertSafeFile,ID,options,one,sameWorkspace} from './common.mjs';
import {findCurrentTask,readBrief,assertPlanCompletion} from './manual-handoff.mjs';
import {execute as navigation} from './oranit.mjs';
import {auditSkills} from './skills-audit.mjs';
import {skillCatalog} from './skill-catalog.mjs';
import {requireBoundEvidence,evidenceStatus} from './evidence.mjs';
import {getLease,inspectLock,requireLease} from './state-control.mjs';
import {readStable} from './checkpoint-transaction.mjs';
import {assertApprovalBinding,assertScope,scopeChanges,changedFingerprint} from './approval-binding.mjs';

const NOTICE='Reported only; verify authority, source and writer. Audit rules unchanged.';
const digest=value=>createHash('sha256').update(value).digest('hex');
const short=(value,n=160)=>String(value??'').replace(/[\r\n\u0000-\u001f\u007f]+/g,' ').slice(0,n);
function selected(repo,id){
  if(id!==undefined&&!ID.test(id))throw Error('INVALID_TASK_ID');
  const taskId=id??findCurrentTask(repo);
  return readStable(repo,taskId,()=>selectedStable(repo,taskId));
}
function selectedStable(repo,taskId){
  const facts=gitFacts(repo),dir=taskDir(repo,taskId);
  if(!assertSafeFile(path.join(dir,'task.json')))throw Error('NO_HANDOFF: '+taskId);
  if(!assertSafeFile(path.join(dir,'plan.json'))){if(readJSON(path.join(dir,'task.json')).bindingVersion!==undefined)throw Error('APPROVAL_BINDING_MISSING: plan.json');throw Error('LEGACY_TASK: use handoff resume --brief');}
  const task=readJSON(path.join(dir,'task.json'));
  const plan=readJSON(path.join(dir,'plan.json'));
  if(task.status!=='active'||plan.status!=='active'||task.taskId!==taskId||plan.taskId!==taskId||
     task.schemaVersion!==1||plan.schemaVersion!==1||!sameWorkspace(task.repo,repo)||
     !sameWorkspace(plan.repo,repo)||task.startBranch!==facts.branch||
     (task.git_backed??Boolean(task.startBranch))!==facts.git_backed||
     (plan.git_backed??Boolean(plan.startBranch))!==facts.git_backed||
     plan.startBranch!==task.startBranch||plan.startHead!==task.startHead||plan.goal!==task.goal||
     !['TRIVIAL','STANDARD','HIGH_RISK'].includes(task.risk)||
     ![task.allowed,task.forbidden,task.blockers,plan.steps,plan.findings,plan.acceptance,plan.checks].every(Array.isArray)||
     !plan.steps.length||!plan.steps.every(s=>s&&/^S[1-9]\d*$/.test(s.id)&&typeof s.text==='string'&&['pending','done'].includes(s.status))||
     new Set(plan.steps.map(s=>s.id)).size!==plan.steps.length||!plan.acceptance.length||
     ![task.allowed,task.forbidden,task.blockers,plan.acceptance].every(a=>a.every(x=>typeof x==='string'))||
     !plan.findings.every(f=>f&&typeof f.status==='string'))
    throw Error('INVALID_OR_INACTIVE_CHECKPOINT');
  for(const name of ['plan.md','handoff.md'])assertSafeFile(path.join(dir,name),true);
  // Preserve the canonical handoff check and truncation/authority warning.
  assertApprovalBinding(task,plan);
  const projection=readBrief(repo,taskId,{format:'both'});
  return {repo,taskId,dir,task,plan,facts,brief:projection.text,compact:projection.compact,fullRequired:projection.fullRequired};
}
function indexHint(repo){
  try{
    const r=navigation(['status','--workspace',repo]);
    return {status:r.stale?'STALE':'CURRENT',partial:!!r.partial,filesIndexed:r.filesIndexed};
  }catch{return {status:'UNKNOWN_OR_UNAVAILABLE',action:'Inspect/refresh index before broad navigation'};}
}
export function evidenceRows(plan){
  if(!Array.isArray(plan.acceptance)||!plan.acceptance.length||!Array.isArray(plan.checks))throw Error('VALIDATION_REQUIRED');
  const latest=new Map();
  let legacy=0;
  for(const check of plan.checks){
    if(typeof check==='string'){legacy++;continue;}
    if(!check||!['pass','fail','blocked'].includes(check.status)||typeof check.result!=='string'||!check.result.trim()||
       !Array.isArray(check.acceptanceIds)||!check.acceptanceIds.length)throw Error('VALIDATION_MIGRATION_REQUIRED');
    for(const id of check.acceptanceIds){
      if(!/^A[1-9]\d*$/.test(id)||Number(id.slice(1))>plan.acceptance.length)throw Error('INVALID_ACCEPTANCE_ID');
      latest.set(id,check);
    }
  }
  const rows=plan.acceptance.map((_,i)=>{
    const id='A'+(i+1), c=latest.get(id);
    return {id,status:c?.status??'missing',result:c?short(c.result):undefined,resultTruncated:!!c&&c.result.length>160,evidenceId:c?.evidenceId};
  });
  return {rows,legacy,allReportedPass:rows.every(r=>r.status==='pass'),fullRecordRequired:rows.some(r=>r.status!=='pass'||r.resultTruncated),freshness:'UNVERIFIED; inspect actual evidence'};
}
export function gateResult(stage,{task,plan,fullRequired,repo,taskId}){
  if(!['execute','audit','finish'].includes(stage))throw Error('Usage: gate execute|audit|finish [task-id]');
  const next=plan.steps.find(s=>s.status==='pending');
  if(plan.findings.some(f=>f.status==='approval-required'))return {status:'APPROVAL_REQUIRED',structuralReady:false};
  if(task.blockers.length)return {status:'BLOCKERS_RECORDED',structuralReady:false};
  const lock=inspectLock(repo);
  if(lock)return {status:'CHECKPOINT_WRITE_LOCKED',structuralReady:false};
  if(stage!=='audit'){try{requireLease(repo,taskId);}catch(e){
    const status=e.message.split(':')[0];
    return {status,structuralReady:false,nextStep:next?.id??null,
      ...(status==='LEASE_RELEASED'?{nextAction:'REACQUIRE_ORIGINAL_WRITER_WITH_EXISTING_APPROVAL',notice:'Same verified writer and unchanged approved scope only; host reacquires using original approval. No new owner prompt or automatic transfer.'}:{})};
  }}
  if(stage==='execute'){
    if(plan.scopeVerification?.status==='unavailable'||(task.git_backed??Boolean(task.startBranch))&&(task.allowed.length||task.forbidden.length)&&Object.hasOwn(plan,'scopeBaseline')&&plan.scopeBaseline===null&&plan.scopeVerification?.status!=='manual')return {status:'SCOPE_VERIFICATION_REQUIRED',structuralReady:false};
    if(fullRequired)return {status:next?'FULL_RECORD_REQUIRED':'VALIDATION_REQUIRED',structuralReady:false,nextStep:next?.id??null,readPolicy:'FULL_RECORD_REQUIRED',nextAction:'READ_FULL_RECORD_THEN_VERIFY'};
    return {status:next?'NEXT_STEP_AVAILABLE':'VALIDATION_REQUIRED',structuralReady:!!next,nextStep:next?.id??null};
  }
  if(stage==='audit')return {status:'VERIFY_AUTHORITY_AND_FULL_RECORD',structuralReady:false,
    baseline:task.auditBaseline?'REPORTED_ONLY':'UNKNOWN',independenceRequired:task.risk==='HIGH_RISK'};
  try{
    assertPlanCompletion(plan,{risk:task.risk,owner:task.owner});
    requireBoundEvidence(repo,taskId,plan,task);
    assertScope(repo,task,plan);
    return {status:'STRUCTURAL_GATES_MET_VERIFY_AUTHORITY',structuralReady:true,scope:scopeChanges(repo,task,plan).status,
      baseline:task.auditBaseline?'REPORTED_ONLY':'UNKNOWN',independenceRequired:task.risk==='HIGH_RISK',
      ...(plan.scopeVerification?.status==='manual'?{manualScopeReviewRequired:true}:{})};
  }catch(e){return {status:'BLOCKED',structuralReady:false,reason:short(e.message,240)};}
}
export function begin(repo,id,{compact=false}={}){
  let s;
  try{s=selected(repo,id);}catch(e){
    const message=String(e.message);
    if(id===undefined&&message.startsWith('NO_HANDOFF'))return {status:'PLAN_REQUIRED',structuralReady:false,index:indexHint(repo)};
    if(message.startsWith('LEGACY_TASK'))return {status:'LEGACY_TASK',structuralReady:false,brief:readBrief(repo,id)};
    if(/^(RECOVERY_REQUIRED|CHECKPOINT_WRITE_IN_PROGRESS|CHECKPOINT_CHANGED):/.test(message))return {status:message.split(':')[0],structuralReady:false,reason:message};
    throw e;
  }
  const gate=gateResult('execute',s);
  const lease=getLease(repo,s.taskId);
  let fencing='ABSENT';
  if(lease||s.task.leaseRequired){try{requireLease(repo,s.taskId);fencing='HELD';}catch(e){fencing=e.message.split(':')[0];}}
  const lock=inspectLock(repo);
  const ready=gate.structuralReady&&!lock&&(!lease&&!s.task.leaseRequired||fencing==='HELD');
  const result={taskId:s.taskId,...gate,structuralReady:ready,fencing,lock:lock?'PRESENT':undefined,readPolicy:s.fullRequired?'FULL_RECORD_REQUIRED':'BRIEF_SUFFICIENT',...(s.plan.scopeVerification?.status==='manual'?{manualScopeReviewRequired:true}:{})};
  return compact?{...result,brief:s.compact,authority:'REPORTED_ONLY'}:{...result,brief:s.brief};
}
function sourceStamp(repo,facts){
  if(!facts.git_backed)return null;
  try{
    // Ignored inputs are not proven by a Git receipt; only reuse in the same verified session.
    const rows=changedFingerprint(repo,facts.head);
    return digest(JSON.stringify([facts.head,facts.branch,rows]));
  }catch{return null;}
}
export function contextProjection(s,{since,sameSession=false}={}){
  const source=sourceStamp(s.repo,s.facts);
  const receipt=source?digest(JSON.stringify([s.repo,s.taskId,source,s.task,s.plan,s.brief])):null;
  const unchanged=!!(sameSession&&receipt&&since===receipt&&!s.fullRequired);
  // Keep current constraints visible even when repeated history is omitted.
  const brief=unchanged?s.brief.split('\n').filter(x=>!/^Done:/.test(x)).join('\n'):s.brief;
  return {taskId:s.taskId,mode:unchanged?'delta':'full',receipt,brief,
    notice:'Same session only; ignored inputs unverified.'};
}
export function decisionCandidates(text,query=''){
  const terms=query.toLowerCase().split(/\s+/).filter(Boolean);
  return text.split(/\r?\n/).flatMap(line=>{
    const columns=line.split('|').slice(1,-1).map(x=>x.trim());
    if(!/^\s*\|/.test(line)||!/^\[?\d{4}/.test(columns[0]??''))return [];
    if(columns.length!==5)throw Error('DECISION_INDEX_REQUIRES_FULL_READ');
    const status=columns[3].toLowerCase();
    if(/^superseded(?: by \d{4})?$/.test(status))return [];
    if(status!=='accepted')throw Error('DECISION_INDEX_REQUIRES_FULL_READ');
    const match=columns[0].match(/^\[(\d{4})\]\((\d{4}-[a-z0-9-]+\.md)\)$/i);
    if(!match||!match[2].startsWith(match[1]+'-'))throw Error('DECISION_INDEX_REQUIRES_FULL_READ');
    return [{id:match[1],file:'docs/decisions/'+match[2],area:columns[1],applies:columns[4],
      relevantHint:terms.length>0&&terms.every(term=>line.toLowerCase().includes(term))}];
  }).sort((a,b)=>Number(b.relevantHint)-Number(a.relevantHint)||a.id.localeCompare(b.id));
}
function decisions(repo,query){
  const index=path.join(repo,'docs/decisions/README.md');
  assertSafeFile(index,true);
  const candidates=decisionCandidates(readFileSync(index,'utf8'),query);
  return {total:candidates.length,candidates:candidates.slice(0,30),truncated:candidates.length>30,
    notice:'Ranked hints only. Read all matching or ambiguous Accepted decisions; no candidate is excluded by query. If truncated, read the index.'};
}
function impact(repo,query){
  if(!gitFacts(repo).git_backed)return {status:'NON_GIT',notice:'No Git diff; use explicit source fingerprints and inspect actual changed files.'};
  const tracked=git(repo,['diff','--name-only','--no-ext-diff','HEAD','--']).split('\n').filter(Boolean);
  const untracked=git(repo,['ls-files','--others','--exclude-standard']).split('\n').filter(Boolean);
  const changed=[...new Set([...tracked,...untracked])];
  let locations=[];
  if(query){
    const result=navigation(['locate',query,'--workspace',repo]);
    locations=(result.matches??[]).slice(0,10);
  }
  const callers=[];
  for(const file of changed.slice(0,8)){
    const name=path.basename(file,path.extname(file));
    if(!/^[A-Za-z_$][A-Za-z0-9_$]{2,80}$/.test(name))continue;
    try{
      const matches=git(repo,['grep','-l','-F','-e',name,'--']).split('\n').filter(x=>x&&x!==file);
      callers.push({file,term:name,candidates:matches.slice(0,10),truncated:matches.length>10});
    }catch(e){if(e.status!==1)callers.push({file,status:'SEARCH_UNAVAILABLE'});}
  }
  return {changedCount:changed.length,changed:changed.slice(0,30),truncated:changed.length>30,locations,callers,
    notice:'Changed paths, tracked text-reference and locator hints only; not exhaustive dependency coverage. Inspect actual callers, dynamic dependencies and relevant tests.'};
}
function skillCandidates(repo,query,agent,home){
  const r=auditSkills({workspace:repo,agent,home});
  const terms=query.toLowerCase().split(/\s+/).filter(Boolean);
  const candidates=Object.entries(r.agents).flatMap(([runtime,a])=>
    [...a.recommendations.filter(x=>x.kind==='skill'&&x.active).map(x=>({runtime,name:x.id,path:x.path})),
     ...a.bundles.filter(x=>x.active).flatMap(b=>b.skills.map(name=>({runtime,name,bundle:b.pluginDir})))]);
  const matched=candidates.filter(x=>x.name==='karpathy-guidelines'||terms.every(t=>x.name.toLowerCase().includes(t)));
  return {total:matched.length,candidates:matched.slice(0,20),truncated:matched.length>20,requiredForCoding:'karpathy-guidelines',
    notice:'Discovery only; exact original skill must be discoverable and loaded by the actual executor. No activation, installation or automatic disabling.'};
}
export function repeatedFailures(plan){
  const latest=new Map(), repeats=new Map();
  for(const c of plan.checks){
    if(typeof c==='string'||!Array.isArray(c?.acceptanceIds))continue;
    for(const id of c.acceptanceIds){
      const signature=JSON.stringify([c.status,String(c.result??'').trim().replace(/\s+/g,' ')]);
      const n=latest.get(id)===signature?(repeats.get(id)?.count??1)+1:1;
      latest.set(id,signature);repeats.set(id,{id,status:c.status,count:n,result:short(c.result)});
    }
  }
  return [...repeats.values()].filter(r=>r.status!=='pass'&&r.count>1);
}
function benchmark(s){
  const bytes=['plan.md','handoff.md'].reduce((n,file)=>n+lstatSync(path.join(s.dir,file)).size,0);
  const briefBytes=Buffer.byteLength(s.brief,'utf8');
  return {fullRecordBytes:bytes,briefBytes,byteReductionPct:bytes?Number((100*(1-briefBytes/bytes)).toFixed(1)):null,
    notice:'UTF-8 bytes only; not provider tokens or behavioral success. FULL_RECORD_REQUIRED may entail full reads.'};
}
export function compareTrials(input){
  const {scenario,model,effort,equivalent,baseline,candidate}=input??{};
  if(![scenario,model,effort].every(x=>typeof x==='string'&&x.trim())||equivalent!==true)throw Error('EQUIVALENT_TRIALS_REQUIRED');
  const nums=['tokens','approvals','interventions','planRecreations','violations','wallMs'];
  for(const trial of [baseline,candidate])if(!trial||!nums.every(k=>Number.isSafeInteger(trial[k])&&trial[k]>=0)||
    trial.tokens===0||typeof trial.success!=='boolean'||typeof trial.recovered!=='boolean')throw Error('INVALID_TRIAL_METRICS');
  return {scenario,model,effort,tokenChangePct:Number((100*(candidate.tokens/baseline.tokens-1)).toFixed(1)),
    comparableOrLowerTokens:candidate.tokens<=baseline.tokens,
    qualityNotWorse:(!baseline.success||candidate.success)&&(!baseline.recovered||candidate.recovered)&&candidate.violations<=baseline.violations&&candidate.approvals<=baseline.approvals&&candidate.interventions<=baseline.interventions,
    targets:{successful:candidate.success,oneApproval:candidate.approvals<=1,noExtraInterventions:candidate.interventions===0,
      noRecreation:candidate.planRecreations===0,noViolations:candidate.violations===0},
    baseline,candidate,notice:'Caller-supplied observed metrics; equivalence and authenticity require independent verification. Repeat trials.'};
}
export function run(argv,repo=projectRepo()){
  const [cmd,...args]=argv;
  if(cmd==='begin'){
    const compact=args.includes('--compact'),ids=args.filter(x=>x!=='--compact');
    if(ids.length>1||args.length>ids.length+1||ids.some(x=>x.startsWith('--')))throw Error('Usage: begin [task-id] [--compact]');
    return begin(repo,ids[0],{compact});
  }
  if(cmd==='gate'){
    if(args.length<1||args.length>2)throw Error('Usage: gate execute|audit|finish [task-id]');
    try{return {...gateResult(args[0],selected(repo,args[1])),notice:NOTICE};}
    catch(e){if(/^(RECOVERY_REQUIRED|CHECKPOINT_WRITE_IN_PROGRESS|CHECKPOINT_CHANGED):/.test(e.message))return {status:e.message.split(':')[0],structuralReady:false};throw e;}
  }
  if(cmd==='context'){
    const delta=args[0]==='--delta';if(delta)args.shift();
    const id=args[0]&&!args[0].startsWith('--')?args.shift():undefined;
    const opts=options(args,['--since','--same-session']);
    const since=one(opts,'--since',false), same=one(opts,'--same-session',false);
    if((since!==undefined||same!==undefined)&&!delta)throw Error('DELTA_FLAG_REQUIRED');
    if(since!==undefined&&!/^[a-f0-9]{64}$/.test(since)||same!==undefined&&same!=='yes')throw Error('INVALID_DELTA_BASELINE');
    return contextProjection(selected(repo,id),{since,sameSession:delta&&same==='yes'});
  }
  if(cmd==='evidence'){if(args[0]!=='brief'||args.length>2)throw Error('Usage: evidence brief [task-id]');const s=selected(repo,args[1]), report=evidenceRows(s.plan);if(s.plan.evidenceMode==='bound'){for(const row of report.rows){if(row.status==='pass'&&row.evidenceId){try{row.freshness=evidenceStatus(repo,s.taskId,row.evidenceId,{task:s.task,acceptanceIds:[row.id]}).status;}catch{row.freshness='unverified';}}else row.freshness='missing_or_not_pass';}report.freshness=report.rows.every(r=>r.freshness==='fresh')?'fresh':'not_all_fresh';report.fullRecordRequired ||= report.freshness!=='fresh';}return {...report,review:s.plan.review?'REPORTED_ONLY':'MISSING',notice:NOTICE};}
  if(cmd==='decisions'){if(args[0]!=='resolve'||args.length>2)throw Error('Usage: decisions resolve [query]');return decisions(repo,args[1]??'');}
  if(cmd==='impact'){if(args.length>1)throw Error('Usage: impact [query]');return impact(repo,args[0]);}
  if(cmd==='skills'&&args[0]==='catalog'){
    const rest=args.slice(1),query=rest[0]&&!rest[0].startsWith('--')?rest.shift():'';
    const opts=options(rest,['--agent','--home','--limit','--offset']);
    return skillCatalog({workspace:repo,query,agent:one(opts,'--agent',false)??'all',home:one(opts,'--home',false),limit:Number(one(opts,'--limit',false)??5),offset:Number(one(opts,'--offset',false)??0)});
  }
  if(cmd==='skills'){if(args[0]!=='resolve'||!args[1])throw Error('Usage: skills resolve query [--agent codex|claude|agy|all] [--home path]');const opts=options(args.slice(2),['--agent','--home']);return skillCandidates(repo,args[1],one(opts,'--agent',false)??'all',one(opts,'--home',false));}
  if(cmd==='diagnose'){if(args.length>1)throw Error('Usage: diagnose [task-id]');const s=selected(repo,args[0]);return {repeatedReportedFailures:repeatedFailures(s.plan),notice:'Reported patterns only, not proof of identical inputs. Agent chooses retry, investigation or blocker.'};}
  if(cmd==='benchmark'){
    if(args[0]==='compare'&&args.length===2){assertSafeFile(args[1],true);if(lstatSync(args[1]).size>1024*1024)throw Error('BENCHMARK_INPUT_TOO_LARGE');return compareTrials(JSON.parse(readFileSync(args[1],'utf8')));}
    if(args.length>1||args[0]==='compare')throw Error('Usage: benchmark [task-id] | benchmark compare metrics.json');
    return benchmark(selected(repo,args[0]));
  }
  throw Error('UNKNOWN_WORKFLOW_PROJECTION');
}
if(isDirectRun(import.meta.url)){
  try{
    const result=run(process.argv.slice(2));
    console.log(JSON.stringify(result));
    if(['gate','begin'].includes(process.argv[2])&&!result.structuralReady)process.exitCode=3;
  }catch(e){console.error('WORKFLOW BLOCKED: '+e.message);process.exitCode=2;}
}
