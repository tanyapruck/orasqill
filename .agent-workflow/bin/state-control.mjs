/** Cooperative local checkpoint mutex and lease fencing, not an OS permission boundary. */
import {createHash,randomUUID} from 'node:crypto';
import {writeFileSync,unlinkSync,readdirSync,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {hostname} from 'node:os';
import path from 'node:path';
import {guardedPath,statMaybe,jsonFile,relativePath} from './safe-paths.mjs';
import {saveJSON,ID} from './common.mjs';
const held=new Set();
const sha=t=>createHash('sha256').update(t).digest('hex');
const clock=()=>Date.now();
function lockPath(repo){return guardedPath(repo,'.agent-workflow/state/_write.lock',{allowMissing:true});}
export function inspectLock(repo){
  const file=lockPath(repo);return statMaybe(file)?jsonFile(file):null;
}
export function withStateLock(repo,fn,{allowUnbound=false}={}){
  const file=lockPath(repo);
  if(held.has(file))return fn();
  guardedPath(repo,'.agent-workflow/state',{kind:'dir',mkdir:true});
  const lock={schemaVersion:1,nonce:randomUUID(),pid:process.pid,host:hostname(),startedAt:new Date().toISOString()};
  try{writeFileSync(file,JSON.stringify(lock),{flag:'wx',mode:0o600});}
  catch(e){if(e.code==='EEXIST')throw Error('CHECKPOINT_WRITE_LOCKED: inspect lock; no automatic takeover');throw e;}
  held.add(file);
  try{
    const identityFile=guardedPath(repo,'.agent-workflow/state/_workspace.json',{allowMissing:true});
    if(!allowUnbound&&statMaybe(identityFile)){
      const i=jsonFile(identityFile);
      if(i.schemaVersion!==1||typeof i.boundRoot!=='string'||path.resolve(i.boundRoot)!==path.resolve(repo))throw Error('WORKSPACE_IDENTITY_UNBOUND: inspect relocation before writes');
    }
    return fn();
  }
  finally{
    held.delete(file);
    const current=inspectLock(repo);
    if(current?.nonce!==lock.nonce)throw Error('CHECKPOINT_LOCK_CHANGED');
    unlinkSync(file);
  }
}
export function recoverLock(repo,{nonce,writerStopped,approvalRef}){
  const file=lockPath(repo),lock=inspectLock(repo);
  if(!lock||lock.nonce!==nonce||!/^[-0-9a-f]{36}$/.test(lock.nonce)||!Number.isSafeInteger(lock.pid)||lock.pid<1||writerStopped!=='yes'||!approvalRef)throw Error('LOCK_RECOVERY_REQUIRES_EXPECTED_NONCE_AND_OWNER_APPROVAL');
  // A human must verify the former writer is stopped, including on other machines.
  if(!lock.host||lock.host===hostname()){try{process.kill(lock.pid,0);throw Error('LOCK_PROCESS_STILL_RUNNING_OR_PID_REUSED');}catch(e){if(e.code==='EPERM')throw Error('LOCK_PROCESS_STATUS_UNVERIFIED: do not recover while liveness is uncertain');if(e.code!=='ESRCH')throw e;}}
  const record=guardedPath(repo,'.agent-workflow/state/_lock-recovery-'+lock.nonce+'.json',{allowMissing:true});
  writeFileSync(record,JSON.stringify({lock,approvalRef,recoveredAt:new Date().toISOString()}),{flag:'wx',mode:0o600});
  if(inspectLock(repo)?.nonce!==nonce)throw Error('CHECKPOINT_LOCK_CHANGED');
  unlinkSync(file);
  return {recovered:true};
}
function leasePath(repo,id){
  if(!ID.test(id??''))throw Error('INVALID_TASK_ID');
  return guardedPath(repo,'.agent-workflow/state/'+id+'/lease.json',{allowMissing:true});
}
export function getLease(repo,id){
  const p=leasePath(repo,id);
  if(!statMaybe(p))return null;
  const record=jsonFile(p);
  if(record.schemaVersion!==1||record.taskId!==id||!Number.isSafeInteger(record.epoch)||record.epoch<1||!Array.isArray(record.resources)||record.resources.some(x=>typeof x!=='string'||normalizeResource(x)!==x)||!['reserved','released'].includes(record.status)||!/^[0-9a-f]{64}$/.test(record.tokenHash??'')||!Number.isFinite(record.expiresAt))throw Error('INVALID_LEASE');
  return record;
}
export function leaseView(l){
  if(!l)return null;
  const {tokenHash,...view}=l;
  return {...view,expired:l.status==='reserved'&&l.expiresAt<=clock()};
}
export function hostToken(){
  if(process.env.ORASQILL_LEASE_TOKEN)return process.env.ORASQILL_LEASE_TOKEN;
  const file=process.env.ORASQILL_LEASE_TOKEN_FILE;
  if(!file)return undefined;
  const st=lstatSync(file);
  if(!path.isAbsolute(file)||!st.isFile()||st.isSymbolicLink()||st.size>256||
     (process.platform!=='win32'&&(st.mode&0o077)!==0))throw Error('UNSAFE_HOST_TOKEN_FILE');
  return readFileSync(file,'utf8').trim();
}
export function requireLease(repo,id,token=hostToken(),{recoveryTask}={}){
  const l=getLease(repo,id);
  if(l?.status==='released')throw Error('LEASE_RELEASED: acquire a new lease before checkpoint writes');
  if(!l){
    const task=recoveryTask??jsonFile(guardedPath(repo,'.agent-workflow/state/'+id+'/task.json'));
    if(task.schemaVersion!==1||task.taskId!==id||path.resolve(task.repo)!==path.resolve(repo))throw Error('TASK_IDENTITY_MISMATCH');
    if(task.leaseRequired)throw Error('LEASE_REQUIRED: acquire a writer lease');
    let resources;try{resources=(task.allowed??[]).map(normalizeResource);}catch{resources=[];}
    const state=guardedPath(repo,'.agent-workflow/state',{kind:'dir'});
    for(const other of taskEntries(state)){
      if(other===id||!ID.test(other))continue;
      const reserved=getLease(repo,other);
      if(reserved?.status==='reserved'&&(!resources.length||reserved.resources.some(a=>resources.some(b=>overlap(a,b)))))throw Error('RESOURCE_RESERVED_BY: '+other);
    }
    return;
  }
  if(l.expiresAt<=clock())throw Error('LEASE_EXPIRED: recovery required; reservation retained');
  if(!token||sha(token)!==l.tokenHash)throw Error('LEASE_FENCE: current holder token required');
}
function normalizeResource(p){return relativePath(p.replace(/\/$/,'')).toLowerCase();}
function overlap(a,b){return a===b||a.startsWith(b+'/')||b.startsWith(a+'/');}
export function changeLease(repo,id,action,{agent,ttl=900,epoch,writerStopped,approvalRef,token=hostToken()}={}){
  if(!ID.test(id??''))throw Error('INVALID_TASK_ID');
  return withStateLock(repo,()=>{
    const task=jsonFile(guardedPath(repo,'.agent-workflow/state/'+id+'/task.json'));
    if(task.taskId!==id||task.schemaVersion!==1||path.resolve(task.repo)!==path.resolve(repo))throw Error('TASK_IDENTITY_MISMATCH');
    const old=getLease(repo,id);
    const file=leasePath(repo,id);
    if(action==='release'){
      if(!old||old.status!=='reserved')throw Error('LEASE_NOT_RESERVED');
      if(old.expiresAt<=clock()){
        if(writerStopped!=='yes'||!approvalRef||epoch!==old.epoch)throw Error('LEASE_RECOVERY_REQUIRED');
      }else requireLease(repo,id,token);
      saveJSON(file,{...old,status:'released',releasedAt:clock()});
      return leaseView(getLease(repo,id));
    }
    if(task.status!=='active'&&task.status!=='paused')throw Error('TASK_NOT_RESUMABLE');
    if(!Number.isSafeInteger(ttl)||ttl<30||ttl>3600)throw Error('LEASE_TTL_30_TO_3600_SECONDS');
    if(action==='renew'){
      if(!old||old.status!=='reserved')throw Error('LEASE_NOT_RESERVED');
      requireLease(repo,id,token);
      saveJSON(file,{...old,expiresAt:clock()+ttl*1000});
      return leaseView(getLease(repo,id));
    }
    if(!['acquire','recover','transfer'].includes(action)||!agent||!approvalRef)throw Error('LEASE_AGENT_AND_APPROVAL_REFERENCE_REQUIRED');
    if(action==='acquire'&&old?.status==='reserved')throw Error('LEASE_ALREADY_RESERVED');
    if(action!=='acquire'){
      if(!old||old.status!=='reserved'||epoch!==old.epoch||writerStopped!=='yes')throw Error('LEASE_RECOVERY_REQUIRES_EXPECTED_EPOCH_AND_STOPPED_WRITER');
      if(action==='transfer')requireLease(repo,id,token);
    }
    // Empty or unrepresentable scope cannot safely coexist with other writers.
    const resources=(task.allowed??[]).map(normalizeResource);
    if(!resources.length)throw Error('LEASE_REQUIRES_EXPLICIT_PATH_SCOPE');
    const state=guardedPath(repo,'.agent-workflow/state',{kind:'dir'});
    for(const other of (taskEntries(state))){
      if(other===id||!ID.test(other))continue;
      const l=getLease(repo,other);
      if(l?.status==='reserved'&&l.resources.some(a=>resources.some(b=>overlap(a,b))))throw Error('RESOURCE_RESERVED_BY: '+other);
    }
    const nextToken=randomUUID()+randomUUID();
    const record={schemaVersion:1,taskId:id,status:'reserved',epoch:(old?.epoch??0)+1,agent,resources,tokenHash:sha(nextToken),expiresAt:clock()+ttl*1000,approvalRef,updatedAt:new Date().toISOString()};
    // Retain prior lease history, without its fencing token.
    if(old){
      const history=guardedPath(repo,'.agent-workflow/state/'+id+'/lease-'+old.epoch+'-'+randomUUID()+'.json',{allowMissing:true});
      writeFileSync(history,JSON.stringify(leaseView(old)),{flag:'wx',mode:0o600});
    }
    saveJSON(file,record);
    return {...leaseView(record),token:nextToken,notice:'Keep this token local. Set ORASQILL_LEASE_TOKEN for the selected writer. Cooperative fencing only.'};
  });
}
function taskEntries(p){return readdirSync(p,{withFileTypes:true}).filter(e=>e.isDirectory()&&!e.isSymbolicLink()).map(e=>e.name);}
