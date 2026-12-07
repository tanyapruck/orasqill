/** Scoped, verified local snapshots; restoration is explicit and single-file. */
import {copyFileSync,constants,writeFileSync,renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {ID,gitFacts,saveJSON} from './common.mjs';
import {contentManifest,manifestDiff,digest,normalizeScope} from './content-manifest.mjs';
import {guardedPath,statMaybe,jsonFile,hashFile,relativePath,contentPath} from './safe-paths.mjs';
import {withStateLock,requireLease} from './state-control.mjs';
function task(repo,id){
  if(!ID.test(id??''))throw Error('INVALID_TASK_ID');
  const t=jsonFile(guardedPath(repo,'.agent-workflow/state/'+id+'/task.json'));
  if(t.schemaVersion!==1||t.taskId!==id||path.resolve(t.repo)!==path.resolve(repo))throw Error('TASK_IDENTITY_MISMATCH');
  return t;
}
function snapRel(id,sid){
  if(!ID.test(id??'')||!ID.test(sid??''))throw Error('INVALID_SNAPSHOT_ID');
  return '.agent-workflow/state/'+id+'/snapshots/'+sid;
}
function manifestFile(repo,id,sid,create=false){
  return guardedPath(repo,snapRel(id,sid)+'/manifest.json',{mkdir:create,allowMissing:create});
}
function readSnapshot(repo,id,sid){
  task(repo,id);
  const s=jsonFile(manifestFile(repo,id,sid),{maxBytes:8*1024*1024});
  if(s.schemaVersion!==1||s.taskId!==id||s.id!==sid||!Array.isArray(s.manifest?.entries)||s.manifest.fingerprint!==digest(JSON.stringify(s.manifest.entries))||JSON.stringify(normalizeScope(s.manifest.scope))!==JSON.stringify(s.manifest.scope))throw Error('INVALID_SNAPSHOT_MANIFEST');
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
    const manifest=contentManifest(repo,t.allowed);
    const sid='snap-'+randomUUID().replaceAll('-',''),base=snapRel(id,sid);
    const target=manifestFile(repo,id,sid,true);
    for(const row of manifest.entries){
      if(row.kind!=='file')continue;
      const src=contentPath(repo,row.path);
      const dst=guardedPath(repo,base+'/files/'+row.path,{mkdir:true,allowMissing:true});
      copyVerified(src,dst,row.sha256);
    }
    if(contentManifest(repo,manifest.scope).fingerprint!==manifest.fingerprint)throw Error('SNAPSHOT_SOURCE_CHANGED: incomplete copy retained for inspection');
    const s={schemaVersion:1,id:sid,taskId:id,git:{backed:facts.git_backed,branch:facts.branch,head:facts.head},manifest,createdAt:new Date().toISOString()};
    writeFileSync(target,JSON.stringify(s,null,2)+'\n',{flag:'wx',mode:0o600});
    return {snapshotId:sid,files:manifest.entries.filter(r=>r.kind==='file').length,bytes:manifest.bytes,fingerprint:manifest.fingerprint};
  });
}
export function previewSnapshot(repo,id,sid,{limit=50,offset=0}={}){
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)throw Error('INVALID_PAGE');
  const saved=readSnapshot(repo,id,sid);
  const current=contentManifest(repo,saved.manifest.scope);
  const changes=manifestDiff(saved.manifest,current);
  return {snapshotId:sid,readOnly:true,originalFingerprint:saved.manifest.fingerprint,currentFingerprint:current.fingerprint,total:changes.length,nextOffset:offset+limit<changes.length?offset+limit:null,changes:changes.slice(offset,offset+limit),notice:'Preview only. No files deleted. Restore requires one explicit path, current fingerprint and actual owner approval.'};
}
export function restoreSnapshotFile(repo,id,sid,{file,expectedFingerprint,approvalRef,writerStopped}={}){
  if(!approvalRef||writerStopped!=='yes'||!/^[0-9a-f]{64}$/.test(expectedFingerprint??''))throw Error('RESTORE_REQUIRES_EXPECTED_FINGERPRINT_AND_APPROVAL');
  const rel=relativePath(file);
  return withStateLock(repo,()=>{
    const t=task(repo,id);if(t.status!=='active')throw Error('RECOVERY_TASK_MUST_BE_ACTIVE');
    requireLease(repo,id);
    const saved=readSnapshot(repo,id,sid);
    if(JSON.stringify(normalizeScope(t.allowed))!==JSON.stringify(saved.manifest.scope))throw Error('SNAPSHOT_SCOPE_MISMATCH');
    const facts=gitFacts(repo);
    if(facts.git_backed!==saved.git.backed||(facts.git_backed&&facts.branch!==saved.git.branch))throw Error('SNAPSHOT_BRANCH_MISMATCH');
    const current=contentManifest(repo,saved.manifest.scope);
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
    if(contentManifest(repo,saved.manifest.scope).fingerprint!==expectedFingerprint)throw Error('RESTORE_PREVIEW_STALE');
    guardedPath(repo,rel,{mkdir:true,allowMissing:true});
    const tmp=dest+'.orasqill-'+op+'.tmp';
    copyVerified(source,tmp,old.sha256);
    renameSync(tmp,dest);
    if(hashFile(dest).sha256!==old.sha256)throw Error('RESTORE_VERIFY_FAILED');
    saveJSON(journal,{...record,status:'restored',completedAt:new Date().toISOString()});
    return {restored:true,path:rel,sha256:old.sha256,operationId:op,notice:'Original target bytes retained in local ignored operation journal. No other files deleted.'};
  });
}
