import {projectRepo,options,one} from './common.mjs';
import {executeValidation,evidenceStatus} from './evidence.mjs';
import {isDirectRun} from './cli-entry.mjs';
import {runPlan} from './plan-ledger.mjs';
import {withCheckpoint} from './checkpoint-transaction.mjs';
export function runValidate(argv,repo=projectRepo()){
  const [action,id,...rest]=argv;
  if(action==='inspect'){
    if(rest.length!==1)throw Error('Usage: validate inspect <task-id> <evidence-id>');
    return evidenceStatus(repo,id,rest[0]);
  }
  if(action!=='run')throw Error('Usage: validate run <task-id> --accept A1 --label text --approvalref ref [--timeout seconds] [--save-log yes] [--dependency path] [--record yes] [--step S3] -- executable args');
  const split=rest.indexOf('--');
  if(split<0||split===rest.length-1)throw Error('EXPLICIT_COMMAND_REQUIRED');
  const opts=options(rest.slice(0,split),['--accept','--label','--approvalref','--timeout','--save-log','--dependency','--record','--step']);
  const timeout=one(opts,'--timeout',false),save=one(opts,'--save-log',false)??'no';
  if(!['yes','no'].includes(save))throw Error('INVALID_SAVE_LOG');
  const record=one(opts,'--record',false)??'no',step=one(opts,'--step',false);
  if(!['yes','no'].includes(record)||step&&(record!=='yes'||!/^S[1-9]\d*$/.test(step)))throw Error('INVALID_VALIDATION_RECORD_OPTIONS');
  const acceptanceIds=opts['--accept'];
  // The engine calls this under the same checked state lock, after command evidence is durable.
  // A single journal transaction covers step + check. On failure the evidence remains inspectable,
  // but no partial ledger completion survives. Never record a review or finish the task.
  const recordCheck=record==='yes'?result=>withCheckpoint(repo,id,()=>{
    const check=['check',id,'--status',result.status,'--result',one(opts,'--label')+': '+result.status,'--evidence-id',result.evidenceId];
    for(const a of acceptanceIds)check.push('--accept',a);
    if(step&&result.status==='pass')runPlan(['step',id,'--step',step,'--evidence',result.evidenceId],repo);
    runPlan(check,repo);
    return {evidenceId:result.evidenceId,status:result.status,exitCode:result.exitCode,recorded:true,step:step&&result.status==='pass'?step:null,accept:acceptanceIds,durationMs:result.durationMs,authority:'REPORTED_ONLY'};
  }):undefined;
  return executeValidation(repo,id,{recordStep:step,recordCheck,acceptanceIds,label:one(opts,'--label'),approvalRef:one(opts,'--approvalref'),timeout:timeout===undefined?undefined:Number(timeout),saveLog:save==='yes',dependencies:opts['--dependency']??[],command:rest[split+1],args:rest.slice(split+2)});
}
if(isDirectRun(import.meta.url)){
  try{const result=runValidate(process.argv.slice(2));console.log(JSON.stringify(result));if(['fail','blocked'].includes(result.status))process.exitCode=1;}
  catch(e){console.error('VALIDATION BLOCKED: '+e.message);process.exitCode=2;}
}
