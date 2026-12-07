/** Explicit local lease actions. No runtime/provider control, no automatic takeover. */
import {projectRepo,options,one} from './common.mjs';
import {getLease,leaseView,changeLease,inspectLock,recoverLock} from './state-control.mjs';
import {isDirectRun} from './cli-entry.mjs';
export function runLease(argv,repo=projectRepo()){
  const [action,id,...args]=argv;
  if(action==='lock'){
    if(id==='inspect'&&!args.length)return {lock:inspectLock(repo)};
    if(id==='recover'){
      const opts=options(args,['--nonce','--writer-stopped','--approvalref']);
      return recoverLock(repo,{nonce:one(opts,'--nonce'),writerStopped:one(opts,'--writer-stopped'),approvalRef:one(opts,'--approvalref')});
    }
    throw Error('Usage: lease lock inspect|recover');
  }
  if(action==='inspect'){
    if(args.length)throw Error('Unexpected options');
    return {lease:leaseView(getLease(repo,id))};
  }
  if(!['acquire','renew','transfer','recover','release'].includes(action))throw Error('Usage: lease acquire|inspect|renew|transfer|recover|release <task-id>');
  const opts=options(args,['--agent','--ttl','--epoch','--writer-stopped','--approvalref']);
  const ttl=one(opts,'--ttl',false),epoch=one(opts,'--epoch',false);
  return changeLease(repo,id,action,{agent:one(opts,'--agent',false),ttl:ttl===undefined?undefined:Number(ttl),epoch:epoch===undefined?undefined:Number(epoch),writerStopped:one(opts,'--writer-stopped',false),approvalRef:one(opts,'--approvalref',false)});
}
if(isDirectRun(import.meta.url)){
  try{console.log(JSON.stringify(runLease(process.argv.slice(2))));}
  catch(e){console.error('LEASE BLOCKED: '+e.message);process.exitCode=2;}
}
