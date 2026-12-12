/** Scoped, verified local snapshots; restoration is explicit and single-file. */
import {copyFileSync,constants,writeFileSync,renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {ID,gitFacts,saveJSON,sameWorkspace} from './common.mjs';
import {contentManifest,manifestDiff,digest,normalizeScope} from './content-manifest.mjs';
import {guardedPath,statMaybe,jsonFile,hashFile,relativePath,contentPath} from './safe-paths.mjs';
import {withStateLock,requireLease} from './state-control.mjs';
import {assertApprovalBinding} from './approval-binding.mjs';
import {assertNoTransaction,readStable} from './checkpoint-transaction.mjs';
function task(repo,id){
  if(!ID.test(id??''))throw Error('INVALID_TASK_ID');
  assertNoTransaction(repo,id);
  const dir='.agent-workflow/state/'+id+'/';
  const t=jsonFile(guardedPath(repo,dir+'task.json'));
  if(t.schemaVersion!==1||t.taskId!==id||!sameWorkspace(t.repo,repo))throw Error('TASK_IDENTITY_MISMATCH');
  const planFile=guardedPath(repo,dir+'plan.json',{allowMissing:true});
  if(statMaybe(planFile)){
    const p=jsonFile(planFile);
    if(p.schemaVersion!==1||p.taskId!==id||!sameWorkspace(p.repo,repo)||p.startHead!==t.startHead||p.startBranch!==t.startBranch)throw Error('PLAN_IDENTITY_MISMATCH');
    assertApprovalBinding(t,p);
  }else if(t.bindingVersion!==undefined)throw Error('APPROVAL_BINDING_MISSING');
  return t;
}
function snapshotScope(t){
  const allowed=normalizeScope(t.allowed);
  if(!Array.isArray(t.forbidden))throw Error('INVALID_FORBIDDEN_SCOPE');
  const forbidden=t.forbidden.length?normalizeScope(t.forbidden):[];
  const key=p=>process.platform==='win32'?p.toLowerCase():p;
  const inside=(file,root)=>key(file)===key(root)||key(file).startsWith(key(root)+'/');
  return {allowed,forbidden,permits:rel=>allowed.some(p=>inside(rel,p))&&!forbidden.some(p=>inside(rel,p))};
}
function scopedManifest(repo,t){
  const scope=snapshotScope(t);
  return contentManifest(repo,scope.allowed,{forbidden:scope.forbidden});
}
function snapRel(id,sid){
  if(!ID.test(id??'')||!ID.test(sid??''))throw Error('INVALID_SNAPSHOT_ID');
  return '.agent-workflow/state/'+id+'/snapshots/'+sid;
}
function manifestFile(repo,id,sid,create=false){
  return guardedPath(repo,snapRel(id,sid)+'/manifest.json',{mkdir:create,allowMissing:create});
}
function readSnapshot(repo,id,sid,t){
  const s=jsonFile(manifestFile(repo,id,sid),{maxBytes:8*1024*1024});
  if(s.schemaVersion!==1||s.taskId!==id||s.id!==sid||!Array.isArray(s.manifest?.entries)||s.manifest.fingerprint!==digest(JSON.stringify(s.manifest.entries))||JSON.stringify(normalizeScope(s.manifest.scope))!==JSON.stringify(s.manifest.scope))throw Error('INVALID_SNAPSHOT_MANIFEST');
  const scope=snapshotScope(t);
  if(JSON.stringify(scope.allowed)!==JSON.stringify(s.manifest.scope))throw Error('SNAPSHOT_SCOPE_MISMATCH');
  // Reject old snapshots that captured forbidden or outside-scope paths before reading backup bytes.
  if(s.manifest.entries.some(r=>!scope.permits(relativePath(r.path))))throw Error('SNAPSHOT_FORBIDDEN_OR_OUTSIDE_SCOPE');
  return s;
}
function copyVerified(src,dst,expected){
  copyFileSync(src,dst,constants.COPYFILE_EXCL);
  if(hashFile(dst).sha256!==expected||hashFile(src).sha256!==expected)throw Error('COPY_FINGERPRINT_MISMATCH');
}
export function createSnapshot(repo,id){
  return withStateLock(repo,()=>{
    const t=task(repo,id);
    if(t.status!=='active')throw Error('TASK_NOT_ACTIVE');
    requireLease(repo,id);
    const facts=gitFacts(repo);
    if(facts.git_backed!==(t.git_backed??Boolean(t.startBranch))||(facts.git_backed&&facts.branch!==t.startBranch))throw Error('BRANCH_OR_WORKSPACE_MISMATCH');
    const manifest=scopedManifest(repo,t);
    const sid='snap-'+randomUUID().replaceAll('-',''),base=snapRel(id,sid);
    const target=manifestFile(repo,id,sid,true);
    for(const row of manifest.entries){
      if(row.kind!=='file')continue;
      const src=contentPath(repo,row.path);
      const dst=guardedPath(repo,base+'/files/'+row.path,{mkdir:true,allowMissing:true});
      copyVerified(src,dst,row.sha256);
    }
    if(scopedManifest(repo,t).fingerprint!==manifest.fingerprint)throw Error('SNAPSHOT_SOURCE_CHANGED: incomplete copy retained for inspection');
    const s={schemaVersion:1,id:sid,taskId:id,git:{backed:facts.git_backed,branch:facts.branch,head:facts.head},manifest,createdAt:new Date().toISOString()};
    writeFileSync(target,JSON.stringify(s,null,2)+'\n',{flag:'wx',mode:0o600});
    return {snapshotId:sid,files:manifest.entries.filter(r=>r.kind==='file').length,bytes:manifest.bytes,fingerprint:manifest.fingerprint};
  });
}
export function previewSnapshot(repo,id,sid,{limit=50,offset=0}={}){
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)throw Error('INVALID_PAGE');
  return readStable(repo,id,()=>{
    const t=task(repo,id),saved=readSnapshot(repo,id,sid,t);
    const current=scopedManifest(repo,t);
    const changes=manifestDiff(saved.manifest,current);
    return {snapshotId:sid,readOnly:true,originalFingerprint:saved.manifest.fingerprint,currentFingerprint:current.fingerprint,total:changes.length,nextOffset:offset+limit<changes.length?offset+limit:null,changes:changes.slice(offset,offset+limit),notice:'Preview only. Forbidden paths excluded. Restore requires one explicit path, current fingerprint and actual owner approval.'};
  });
}
export function restoreSnapshotFile(repo,id,sid,{file,expectedFingerprint,approvalRef,writerStopped}={}){
  if(!approvalRef||writerStopped!=='yes'||!/^[0-9a-f]{64}$/.test(expectedFingerprint??''))throw Error('RESTORE_REQUIRES_EXPECTED_FINGERPRINT_AND_APPROVAL');
  const rel=relativePath(file);
  return withStateLock(repo,()=>{
    const t=task(repo,id);if(t.status!=='active')throw Error('RECOVERY_TASK_MUST_BE_ACTIVE');
    requireLease(repo,id);
    if(!snapshotScope(t).permits(rel))throw Error('SNAPSHOT_FORBIDDEN_OR_OUTSIDE_SCOPE');
    const saved=readSnapshot(repo,id,sid,t);
    const facts=gitFacts(repo);
    if(facts.git_backed!==saved.git.backed||(facts.git_backed&&facts.branch!==saved.git.branch))throw Error('SNAPSHOT_BRANCH_MISMATCH');
    const current=scopedManifest(repo,t);
    if(current.fingerprint!==expectedFingerprint)throw Error('RESTORE_PREVIEW_STALE');
    const old=saved.manifest.entries.find(r=>r.path===rel&&r.kind==='file');
    if(!old)throw Error('RESTORE_FILE_NOT_IN_SNAPSHOT');
    const source=guardedPath(repo,snapRel(id,sid)+'/files/'+rel);
    if(hashFile(source).sha256!==old.sha256)throw Error('SNAPSHOT_BACKUP_CORRUPT');
    const dest=contentPath(repo,rel,{allowMissing:true});
    const currentFile=current.entries.find(r=>r.path===rel&&r.kind==='file');
    if(currentFile?.sha256===old.sha256)return {restored:false,reason:'already_identical'};
    const op='restore-'+randomUUID().replaceAll('-',''),base=snapRel(id,sid)+'/restores/'+op;
    const journal=guardedPath(repo,base+'/journal.json',{mkdir:true,allowMissing:true});
    if(statMaybe(dest)){
      if(!currentFile)throw Error('RESTORE_TARGET_CONFLICT');
      const backup=guardedPath(repo,base+'/before/'+rel,{mkdir:true,allowMissing:true});
      copyVerified(dest,backup,currentFile.sha256);
    }
    const record={schemaVersion:1,taskId:id,snapshotId:sid,file:rel,approvalRef,expectedFingerprint,before:currentFile??null,after:old,status:'prepared'};
    writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
    if(scopedManifest(repo,t).fingerprint!==expectedFingerprint)throw Error('RESTORE_PREVIEW_STALE');
    guardedPath(repo,rel,{mkdir:true,allowMissing:true});
    const tmp=dest+'.orasqill-'+op+'.tmp';
    copyVerified(source,tmp,old.sha256);
    renameSync(tmp,dest);
    if(hashFile(dest).sha256!==old.sha256)throw Error('RESTORE_VERIFY_FAILED');
    saveJSON(journal,{...record,status:'restored',completedAt:new Date().toISOString()});
    return {restored:true,path:rel,sha256:old.sha256,operationId:op,notice:'Original target bytes retained in local ignored operation journal. No other files deleted.'};
  });
}
