import path from 'node:path';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {projectRepo,options,one,taskDir,readJSON,assertSafeFile,ID} from './common.mjs';
import {withStateLock,getLease,requireLease} from './state-control.mjs';
import {withCheckpoint,readStable} from './checkpoint-transaction.mjs';
import {assertApprovalBinding,assertScope} from './approval-binding.mjs';
import {run as handoff} from './manual-handoff.mjs';
import {runPlan} from './plan-ledger.mjs';
import {begin} from './workflow-brief.mjs';
import {executeValidation,assertEvidenceReadiness} from './evidence.mjs';
import {isDirectRun} from './cli-entry.mjs';

function state(repo,id){
  const dir=taskDir(repo,id),task=readJSON(path.join(dir,'task.json')),plan=readJSON(path.join(dir,'plan.json'));
  assertApprovalBinding(task,plan);
  const lease=getLease(repo,id);
  if(!lease||lease.status!=='reserved')throw Error('HOST_LEASE_REQUIRED');
  requireLease(repo,id);
  if(task.status!=='active'||plan.status!=='active'||task.risk==='HIGH_RISK'||task.blockers.length||plan.findings.some(f=>f.status==='approval-required'))throw Error('HOST_FULL_WORKFLOW_REQUIRED');
  if(task.bindingVersion!==2||plan.evidenceMode!=='bound'||plan.scopeVerification?.status!=='captured')throw Error('HOST_VERIFIED_GIT_SCOPE_AND_BOUND_EVIDENCE_REQUIRED');
  assertScope(repo,task,plan);
  assertEvidenceReadiness(repo,task.allowed);
  const vf=path.join(dir,'checkpoint-version.json');
  if(!assertSafeFile(vf))throw Error('HOST_CHECKPOINT_VERSION_REQUIRED');
  const receipt=createHash('sha256').update(JSON.stringify([repo,id,lease.epoch,task,plan,readFileSync(vf,'utf8')])).digest('hex');
  return {task,plan,lease,receipt};
}
export function runHost(argv,repo=projectRepo()){
  const [action,id,...rest]=argv;
  if(!ID.test(id??''))throw Error('INVALID_TASK_ID');
  if(action==='prepare'){
    const o=options(rest,['--agent','--model','--effort','--writer-stopped','--approvalref']);
    const agent=one(o,'--agent'),model=one(o,'--model'),effort=one(o,'--effort'),ref=one(o,'--approvalref');
    if(one(o,'--writer-stopped')!=='yes')throw Error('HOST_STOPPED_WRITER_REQUIRED');
    const first=readStable(repo,id,()=>({projection:begin(repo,id,{compact:true}),...state(repo,id)}));
    if(!first.projection.structuralReady||first.projection.readPolicy!=='BRIEF_SUFFICIENT')throw Error('HOST_FULL_WORKFLOW_REQUIRED: '+first.projection.status);
    if(first.lease.agent!==agent)throw Error('RECEIVER_LEASE_AGENT_MISMATCH');
    withStateLock(repo,()=>{
      if(state(repo,id).receipt!==first.receipt)throw Error('HOST_CHECKPOINT_CHANGED');
      handoff(['receive',id,'--agent',agent,'--model',model,'--effort',effort,'--writer-stopped','yes','--approvalref',ref],repo);
    });
    return readStable(repo,id,()=>{
      const projection=begin(repo,id,{compact:true}),s=state(repo,id);
      const last=s.task.timeline?.at(-1);
      if(!projection.structuralReady||projection.readPolicy!=='BRIEF_SUFFICIENT'||last?.agent!==agent||last?.model!==model||last?.effort!==effort||last?.epoch!==s.lease.epoch||last?.approvalRef!==ref)throw Error('HOST_CHECKPOINT_CHANGED');
      return {...projection,receipt:s.receipt,epoch:s.lease.epoch};
    });
  }
  if(action!=='record')throw Error('Usage: host prepare|record <task-id>');
  const split=rest.indexOf('--');
  if(split<0||split===rest.length-1)throw Error('EXPLICIT_COMMAND_REQUIRED');
  const o=options(rest.slice(0,split),['--receipt','--step','--validation-step','--evidence','--accept','--label','--approvalref','--worker-stopped','--timeout','--dependency']);
  if(one(o,'--worker-stopped')!=='yes')throw Error('HOST_STOPPED_WORKER_REQUIRED');
  const receipt=one(o,'--receipt'),step=one(o,'--step'),validation=one(o,'--validation-step'),evidence=one(o,'--evidence'),label=one(o,'--label'),acceptanceIds=o['--accept'];
  if(!/^[a-f0-9]{64}$/.test(receipt)||!/^S[1-9]\d*$/.test(step)||!/^S[1-9]\d*$/.test(validation)||step===validation)throw Error('HOST_INVALID_RECEIPT_OR_STEPS');
  const preflight=()=>{
    const s=state(repo,id),pending=s.plan.steps.filter(x=>x.status==='pending');
    if(s.receipt!==receipt)throw Error('HOST_CHECKPOINT_CHANGED');
    if(pending[0]?.id!==step||pending[1]?.id!==validation)throw Error('OUT_OF_PLAN_OR_ORDER');
  };
  // Host explicitly attests observed implementation evidence, not merely worker exit.
  // Failed tests record only the check; both steps remain pending. No formal closure.
  const recordCheck=r=>withCheckpoint(repo,id,()=>{
    if(r.status==='pass'){
      runPlan(['step',id,'--step',step,'--evidence',evidence],repo);
      runPlan(['step',id,'--step',validation,'--evidence',r.evidenceId],repo);
    }
    const check=['check',id,'--status',r.status,'--result',label+': '+r.status,'--evidence-id',r.evidenceId];
    for(const a of acceptanceIds)check.push('--accept',a);
    runPlan(check,repo);
    return {status:r.status,evidenceId:r.evidenceId,steps:r.status==='pass'?[step,validation]:[],accept:acceptanceIds,authority:'REPORTED_ONLY'};
  });
  return executeValidation(repo,id,{acceptanceIds,label,approvalRef:one(o,'--approvalref'),command:rest[split+1],args:rest.slice(split+2),timeout:Number(one(o,'--timeout',false)??120),dependencies:o['--dependency']??[],recordStep:step,recordCheck,preflight});
}
if(isDirectRun(import.meta.url)){
 try{const r=runHost(process.argv.slice(2));console.log(JSON.stringify(r));if(['fail','blocked'].includes(r.status))process.exitCode=1;}
 catch(e){console.error('HOST BLOCKED: '+e.message);process.exitCode=2;}
}
