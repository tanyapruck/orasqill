import {projectRepo,options,one} from './common.mjs';
import {createSnapshot,previewSnapshot,restoreSnapshotFile} from './snapshot.mjs';
import {isDirectRun} from './cli-entry.mjs';
export function runRecovery(argv,repo=projectRepo()){
  const [kind,action,id,sid,...args]=argv;
  if(kind==='snapshot'&&action==='create'&&!sid&&!args.length)return createSnapshot(repo,id);
  if((kind==='snapshot'&&action==='diff')||(kind==='rollback'&&action==='preview')){
    const opts=options(args,['--limit','--offset']);
    return previewSnapshot(repo,id,sid,{limit:Number(one(opts,'--limit',false)??50),offset:Number(one(opts,'--offset',false)??0)});
  }
  if(kind==='rollback'&&action==='restore'){
    const opts=options(args,['--file','--expect-fingerprint','--approvalref','--writer-stopped']);
    return restoreSnapshotFile(repo,id,sid,{file:one(opts,'--file'),expectedFingerprint:one(opts,'--expect-fingerprint'),approvalRef:one(opts,'--approvalref'),writerStopped:one(opts,'--writer-stopped')});
  }
  throw Error('Usage: snapshot create <task> | snapshot diff <task> <snapshot> | rollback preview|restore <task> <snapshot>');
}
if(isDirectRun(import.meta.url)){
  try{console.log(JSON.stringify(runRecovery(process.argv.slice(2))));}
  catch(e){console.error('RECOVERY BLOCKED: '+e.message);process.exitCode=2;}
}
