import {projectRepo,options,one} from './common.mjs';
import {executeValidation,evidenceStatus} from './evidence.mjs';
import {isDirectRun} from './cli-entry.mjs';
export function runValidate(argv,repo=projectRepo()){
  const [action,id,...rest]=argv;
  if(action==='inspect'){
    if(rest.length!==1)throw Error('Usage: validate inspect <task-id> <evidence-id>');
    return evidenceStatus(repo,id,rest[0]);
  }
  if(action!=='run')throw Error('Usage: validate run <task-id> --accept A1 --label text --approvalref ref [--timeout seconds] [--save-log yes] -- executable args');
  const split=rest.indexOf('--');
  if(split<0||split===rest.length-1)throw Error('EXPLICIT_COMMAND_REQUIRED');
  const opts=options(rest.slice(0,split),['--accept','--label','--approvalref','--timeout','--save-log']);
  const timeout=one(opts,'--timeout',false),save=one(opts,'--save-log',false)??'no';
  if(!['yes','no'].includes(save))throw Error('INVALID_SAVE_LOG');
  return executeValidation(repo,id,{acceptanceIds:opts['--accept'],label:one(opts,'--label'),approvalRef:one(opts,'--approvalref'),timeout:timeout===undefined?undefined:Number(timeout),saveLog:save==='yes',command:rest[split+1],args:rest.slice(split+2)});
}
if(isDirectRun(import.meta.url)){
  try{const result=runValidate(process.argv.slice(2));console.log(JSON.stringify(result));if(['fail','blocked'].includes(result.status))process.exitCode=1;}
  catch(e){console.error('VALIDATION BLOCKED: '+e.message);process.exitCode=2;}
}
