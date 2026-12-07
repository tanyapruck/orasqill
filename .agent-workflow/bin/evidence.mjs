/** Actual command evidence; explicit invocation only, never execute commands from state/docs. */
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {gitFacts,ID} from './common.mjs';
import {guardedPath,jsonFile,hashFile} from './safe-paths.mjs';
import {contentManifest,digest,normalizeScope} from './content-manifest.mjs';
import {withStateLock,requireLease} from './state-control.mjs';

function file(repo,id,evidenceId,create=false){
  if(!ID.test(id??'')||!ID.test(evidenceId??''))throw Error('INVALID_EVIDENCE_ID');
  return guardedPath(repo,'.agent-workflow/state/'+id+'/evidence/'+evidenceId+'.json',{mkdir:create,allowMissing:create});
}
export function readEvidence(repo,id,evidenceId){
  const record=jsonFile(file(repo,id,evidenceId));
  if(record.schemaVersion!==1||record.taskId!==id||record.id!==evidenceId||!Array.isArray(record.acceptanceIds)||!Array.isArray(record.scope)||!record.source||!record.result)throw Error('INVALID_EVIDENCE');
  return record;
}
function source(repo,scope){
  const git=gitFacts(repo),manifest=contentManifest(repo,scope);
  return {gitBacked:git.git_backed,branch:git.branch,head:git.head,fingerprint:manifest.fingerprint,entries:manifest.entries.length,bytes:manifest.bytes};
}
function sameSource(a,b){
  return a.gitBacked===b.gitBacked&&a.branch===b.branch&&a.head===b.head&&a.fingerprint===b.fingerprint;
}
export function evidenceStatus(repo,id,evidenceId,{task,acceptanceIds}={}){
  const e=readEvidence(repo,id,evidenceId);
  if(task&&JSON.stringify(normalizeScope(task.allowed))!==JSON.stringify(e.scope))return {status:'scope_mismatch'};
  if(acceptanceIds&&!acceptanceIds.every(a=>e.acceptanceIds.includes(a)))return {status:'acceptance_mismatch'};
  if(e.result.status!=='pass'||e.result.exitCode!==0||!sameSource(e.source,e.after))return {status:'not_pass'};
  const current=source(repo,e.scope);
  if(!sameSource(e.source,current))return {status:'stale'};
  if(e.log){
    const log=guardedPath(repo,'.agent-workflow/state/'+id+'/evidence/'+e.id+'.log');
    if(hashFile(log).sha256!==e.log.sha256)return {status:'artifact_mismatch'};
  }
  return {status:'fresh',evidenceId:e.id,source:current};
}
export function requireBoundEvidence(repo,id,plan,task){
  if((plan.evidenceMode??'reported')==='reported')return;
  if(plan.evidenceMode!=='bound')throw Error('UNKNOWN_EVIDENCE_MODE');
  for(let i=1;i<=plan.acceptance.length;i++){
    const a='A'+i;
    const latest=[...plan.checks].reverse().find(x=>x&&typeof x==='object'&&x.acceptanceIds?.includes(a));
    if(latest?.status!=='pass'||!latest.evidenceId)throw Error('BOUND_EVIDENCE_REQUIRED: '+a);
    const status=evidenceStatus(repo,id,latest.evidenceId,{task,acceptanceIds:[a]}).status;
    if(status!=='fresh')throw Error('BOUND_EVIDENCE_'+status.toUpperCase()+': '+a);
  }
}
export function executeValidation(repo,id,{acceptanceIds,label,command,args=[],timeout=120,saveLog=false,approvalRef}={}){
  if(!ID.test(id??'')||!Array.isArray(acceptanceIds)||!acceptanceIds.length||!label||!command||!approvalRef||!Number.isSafeInteger(timeout)||timeout<1||timeout>600)throw Error('VALIDATION_REQUIRES_EXPLICIT_COMMAND_SCOPE_AND_APPROVAL_REFERENCE');
  // No shell, no config-driven execution, no automatic retry. Caller must independently verify authority.
  return withStateLock(repo,()=>{
    const dir='.agent-workflow/state/'+id;
    const task=jsonFile(guardedPath(repo,dir+'/task.json'));
    const plan=jsonFile(guardedPath(repo,dir+'/plan.json'));
    if(task.taskId!==id||plan.taskId!==id||task.schemaVersion!==1||plan.schemaVersion!==1||path.resolve(task.repo)!==path.resolve(repo)||path.resolve(plan.repo)!==path.resolve(repo)||task.status!=='active'||plan.status!=='active'||task.startBranch!==plan.startBranch||task.startHead!==plan.startHead)throw Error('TASK_IDENTITY_MISMATCH');
    if(new Set(acceptanceIds).size!==acceptanceIds.length||acceptanceIds.some(a=>!/^A[1-9]\d*$/.test(a)||Number(a.slice(1))>plan.acceptance.length))throw Error('INVALID_ACCEPTANCE_ID');
    if(plan.findings.some(f=>f.status==='approval-required'))throw Error('APPROVAL_REQUIRED');
    requireLease(repo,id);
    const scope=normalizeScope(task.allowed),before=source(repo,scope);
    if(before.gitBacked!==(task.git_backed??Boolean(task.startBranch))||(before.gitBacked&&before.branch!==task.startBranch))throw Error('BRANCH_OR_WORKSPACE_MISMATCH');
    const began=Date.now();
    const cmd=command==='node'?process.execPath:command;
    const proc=spawnSync(cmd,args,{cwd:repo,shell:false,windowsHide:true,timeout:timeout*1000,maxBuffer:2*1024*1024,encoding:null,stdio:['ignore','pipe','pipe']});
    let after=null,afterError=null;
    try{after=source(repo,scope);}catch(e){afterError='SOURCE_UNREADABLE_AFTER_VALIDATION';}
    const id2='ev-'+randomUUID().replaceAll('-','');
    const stdout=proc.stdout??Buffer.alloc(0),stderr=proc.stderr??Buffer.alloc(0);
    const status=proc.error||!after||!sameSource(before,after)?'blocked':proc.status===0?'pass':'fail';
    const record={schemaVersion:1,id:id2,taskId:id,acceptanceIds,scope,label,approvalRef,source:before,after,afterError,
      command:{executable:path.basename(cmd),argsFingerprint:digest(JSON.stringify(args))},
      result:{status,exitCode:proc.status??null,signal:proc.signal??null,error:proc.error?.code??null,durationMs:Date.now()-began,stdoutBytes:stdout.length,stderrBytes:stderr.length,stdoutHash:digest(stdout),stderrHash:digest(stderr)},recordedAt:new Date().toISOString()};
    const recordPath=file(repo,id,id2,true);
    if(saveLog){
      const log=guardedPath(repo,dir+'/evidence/'+id2+'.log',{allowMissing:true});
      writeFileSync(log,Buffer.concat([stdout,Buffer.from('\n--- stderr ---\n'),stderr]),{flag:'wx',mode:0o600});
      record.log=hashFile(log);
    }
    writeFileSync(recordPath,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
    // Raw args, logs and paths are never printed by default. Exit zero is command success, not independent acceptance.
    return {evidenceId:id2,status,exitCode:record.result.exitCode,source:before,durationMs:record.result.durationMs,notice:'Command evidence only. Record acceptance-linked check and verify test semantics independently.'};
  });
}
