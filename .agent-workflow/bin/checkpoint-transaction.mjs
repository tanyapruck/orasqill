import {readFileSync,unlinkSync,writeFileSync,openSync,fsyncSync,closeSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {hostname} from 'node:os';
import {taskDir,assertSafeFile,readJSON,saveJSON,atomic} from './common.mjs';
import {withStateLock,requireLease,inspectLock} from './state-control.mjs';

const FILES=['task.json','plan.json','plan.md','handoff.md','final-report.md'];
const held=new Set();
const digest=x=>createHash('sha256').update(x).digest('hex');
const journalPath=(repo,id)=>path.join(taskDir(repo,id),'transaction.json');
const versionPath=(repo,id)=>path.join(taskDir(repo,id),'checkpoint-version.json');
function version(repo,id){const p=versionPath(repo,id);return assertSafeFile(p)?readFileSync(p,'utf8'):null;}
function snapshot(repo,id,files=FILES){
  const dir=taskDir(repo,id);
  return Object.fromEntries(files.map(n=>{
    const p=path.join(dir,n);
    return [n,assertSafeFile(p)?readFileSync(p,'utf8'):null];
  }));
}
export function assertNoTransaction(repo,id){
  if(!assertSafeFile(journalPath(repo,id)))return;
  let lock=inspectLock(repo),journal;
  try{journal=readJSON(journalPath(repo,id));}
  catch(e){if(e.code==='ENOENT'||!assertSafeFile(journalPath(repo,id)))throw Error('CHECKPOINT_CHANGED: retry read');throw e;}
  if(!lock)lock=inspectLock(repo);
  if(lock&&journal.lockNonce===lock.nonce&&lock.host===hostname()&&Number.isSafeInteger(lock.pid)&&lock.pid>0){
    let live=true;
    try{process.kill(lock.pid,0);}catch(e){if(e.code==='ESRCH')live=false;}
    if(live)throw Error('CHECKPOINT_WRITE_IN_PROGRESS: '+id);
  }
  throw Error('RECOVERY_REQUIRED: interrupted checkpoint '+id);
}
// Readers do not need a lease or create a write lock. Detect concurrent mutation before returning.
export function readStable(repo,id,fn){
  const initialVersion=version(repo,id);
  assertNoTransaction(repo,id);
  const before=JSON.stringify(snapshot(repo,id,['task.json','plan.json']));
  const result=fn();
  const finalState=JSON.stringify(snapshot(repo,id,['task.json','plan.json']));
  assertNoTransaction(repo,id);
  if(initialVersion!==version(repo,id)||before!==finalState)throw Error('CHECKPOINT_CHANGED: retry read');
  return result;
}
function syncFile(p){const fd=openSync(p,'r+');try{fsyncSync(fd);}finally{closeSync(fd);}}
function restore(repo,id,before){
  const dir=taskDir(repo,id);
  for(const n of FILES){
    const p=path.join(dir,n),old=before[n];
    if(old===null){if(assertSafeFile(p))unlinkSync(p);}
    else {atomic(p,old);syncFile(p);}
  }
}
export function withCheckpoint(repo,id,fn){
  return withStateLock(repo,()=>{
    const file=journalPath(repo,id);
    if(held.has(file))return fn();
    assertNoTransaction(repo,id);
    taskDir(repo,id,true);
    const before=snapshot(repo,id),nonce=randomUUID();
    const entry={schemaVersion:1,taskId:id,nonce,lockNonce:inspectLock(repo)?.nonce,before,digest:digest(JSON.stringify(before)),startedAt:new Date().toISOString()};
    saveJSON(file,entry);syncFile(file);
    saveJSON(versionPath(repo,id),{nonce});syncFile(versionPath(repo,id));
    held.add(file);
    try{
      const result=fn();
      for(const n of FILES){const p=path.join(taskDir(repo,id),n);if(assertSafeFile(p))syncFile(p);}
      saveJSON(versionPath(repo,id),{nonce:randomUUID()});syncFile(versionPath(repo,id));
      unlinkSync(file);
      return result;
    }catch(e){
      // Ordinary exception: restore checkpoint. Process termination leaves journal for explicit recovery.
      restore(repo,id,before);saveJSON(versionPath(repo,id),{nonce:randomUUID()});syncFile(versionPath(repo,id));unlinkSync(file);throw e;
    }finally{held.delete(file);}
  });
}
export function recoverCheckpoint(repo,id,{writerStopped,approvalRef}={}){
  if(writerStopped!=='yes'||!approvalRef)throw Error('RECOVERY_REQUIRES_STOPPED_WRITER_AND_APPROVAL');
  return withStateLock(repo,()=>{
    const file=journalPath(repo,id),j=readJSON(file);
    if(j.schemaVersion!==1||j.taskId!==id||!/^[-0-9a-f]{36}$/.test(j.nonce??'')||
      !j.before||Object.keys(j.before).length!==FILES.length||!FILES.every(n=>j.before[n]===null||typeof j.before[n]==='string')||
      j.digest!==digest(JSON.stringify(j.before)))throw Error('INVALID_TRANSACTION_JOURNAL');
    // A partially started task may have no task file; it has never had a valid lease.
    if(j.before['task.json']!==null){
      const recoveryTask=JSON.parse(j.before['task.json']);
      requireLease(repo,id,undefined,{recoveryTask});
    }
    restore(repo,id,j.before);
    saveJSON(versionPath(repo,id),{nonce:randomUUID()});syncFile(versionPath(repo,id));
    const recovery=path.join(taskDir(repo,id),'recovery-'+j.nonce+'.json');
    writeFileSync(recovery,JSON.stringify({taskId:id,nonce:j.nonce,journalDigest:j.digest,approvalRef,restoredAt:new Date().toISOString(),notice:'Checkpoint only; reconcile actual source.'},null,2),{flag:'wx',mode:0o600});
    unlinkSync(file);
    return {status:'CHECKPOINT_RESTORED',taskId:id,notice:'Verify actual workspace changes before resuming; source was not reverted.'};
  });
}
