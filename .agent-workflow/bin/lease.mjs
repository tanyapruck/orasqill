/** Explicit local lease actions. No runtime/provider control, no automatic takeover. */
import {projectRepo,options,one} from './common.mjs';
import {openSync,writeFileSync,fsyncSync,closeSync,unlinkSync,realpathSync} from 'node:fs';
import path from 'node:path';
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
  const opts=options(args,['--agent','--ttl','--epoch','--writer-stopped','--approvalref','--token-file','--print-token']);
  const ttl=one(opts,'--ttl',false),epoch=one(opts,'--epoch',false);
  const tokenFile=one(opts,'--token-file',false),printToken=one(opts,'--print-token',false);
  const creates=['acquire','recover','transfer'].includes(action);
  if(printToken!==undefined&&printToken!=='yes'||tokenFile&&printToken||!creates&&(tokenFile||printToken))throw Error('INVALID_TOKEN_OUTPUT');
  if(creates&&!tokenFile&&!printToken)throw Error('HOST_TOKEN_FILE_REQUIRED: use a private host file, not model output');
  let fd,filename,completed=false;
  try{
    if(tokenFile){
      if(!path.isAbsolute(tokenFile))throw Error('ABSOLUTE_HOST_TOKEN_FILE_REQUIRED');
      // Resolve both sides with the same native filesystem API. Windows short
      // paths, junctions and drive-letter spelling must not hide containment.
      const root=realpathSync.native(repo);
      const parent=realpathSync.native(path.dirname(tokenFile));
      filename=path.join(parent,path.basename(tokenFile));
      const rel=path.relative(root,parent);
      if(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel))throw Error('TOKEN_FILE_MUST_BE_OUTSIDE_WORKSPACE');
      fd=openSync(filename,'wx',0o600);
    }
    const result=changeLease(repo,id,action,{agent:one(opts,'--agent',false),ttl:ttl===undefined?undefined:Number(ttl),epoch:epoch===undefined?undefined:Number(epoch),writerStopped:one(opts,'--writer-stopped',false),approvalRef:one(opts,'--approvalref',false)});
    if(fd!==undefined){
      const {token,...publicResult}=result;
      writeFileSync(fd,token+'\n');fsyncSync(fd);completed=true;
      return {...publicResult,notice:'Token stored in private host file. Host sets ORASQILL_LEASE_TOKEN_FILE; never read it into model context.'};
    }
    return result;
  }finally{
    if(fd!==undefined){closeSync(fd);if(!completed)unlinkSync(filename);}
  }
}
if(isDirectRun(import.meta.url)){
  try{console.log(JSON.stringify(runLease(process.argv.slice(2))));}
  catch(e){console.error('LEASE BLOCKED: '+e.message);process.exitCode=2;}
}
