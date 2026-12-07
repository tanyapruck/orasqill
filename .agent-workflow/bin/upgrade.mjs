/** Explicit, previewed, journaled upgrade of bundled Orasqill files, not project data. */
import {readdirSync,copyFileSync,constants,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {projectRepo,ID,options,one,saveJSON} from './common.mjs';
import {guardedPath,statMaybe,jsonFile,hashFile,relativePath} from './safe-paths.mjs';
import {digest} from './content-manifest.mjs';
import {withStateLock,getLease} from './state-control.mjs';
import {isDirectRun} from './cli-entry.mjs';
const SOURCE=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const TREES=['.agent-workflow/bin','.agent-workflow/profiles','.agent-workflow/examples',...['.agents','.claude'].flatMap(d=>['agent-workflow-orchestrator','configure-models','oranit','delegate-tree'].map(k=>d+'/skills/'+k))];
const FILES=['.agent-workflow/config.example.json','.agent-workflow/external-skills.lock.json','.agent-workflow/LICENSE.orasqill.txt'];
function allowed(rel){
  relativePath(rel);
  return FILES.includes(rel)||TREES.some(p=>rel.startsWith(p+'/'));
}
function listBundle(source){
  const rows=[];
  function walk(rel){
    const dir=guardedPath(source,rel,{kind:'dir'});
    for(const e of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      const name=rel+'/'+e.name;
      if(e.isSymbolicLink())throw Error('UNSAFE_BUNDLE_PATH: '+name);
      if(e.isDirectory())walk(name);
      else if(e.isFile())rows.push({path:name,...hashFile(guardedPath(source,name))});
      else throw Error('UNSAFE_BUNDLE_PATH: '+name);
      if(rows.length>2000)throw Error('BUNDLE_LIMIT_EXCEEDED');
    }
  }
  for(const rel of TREES)walk(rel);
  for(const rel of FILES)rows.push({path:rel,...hashFile(guardedPath(source,rel))});
  return rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}
function currentHash(repo,rel){
  const file=guardedPath(repo,rel,{allowMissing:true});
  return statMaybe(file)?hashFile(file).sha256:null;
}
function preview(repo,source){
  const bundle=listBundle(source);
  const rows=bundle.map(r=>{
    const before=currentHash(repo,r.path);
    return {path:r.path,before,after:r.sha256,bytes:r.bytes,action:before===r.sha256?'preserve':before?'replace':'create'};
  });
  return {rows,fingerprint:digest(JSON.stringify(rows)),bundleFingerprint:digest(JSON.stringify(bundle))};
}
export function versionInfo(source=SOURCE){
  let version=null;
  const pkg=guardedPath(source,'package.json',{allowMissing:true});
  if(statMaybe(pkg)){const p=jsonFile(pkg);if(typeof p.name==='string'&&(p.name==='agent-workflow-orchestrator-standalone'||/orasqill/i.test(p.name)))version=p.version??null;}
  return {version,bundleFingerprint:digest(JSON.stringify(listBundle(source))),stateSchema:1,capabilities:'next-generation-preview',notice:'Bundle fingerprint is the exact file identity; no release or compatibility guarantee inferred.'};
}
export function previewUpgrade(repo,{source=SOURCE,limit=50,offset=0}={}){
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)throw Error('INVALID_PAGE');
  const p=preview(repo,source),changes=p.rows.filter(r=>r.action!=='preserve');
  return {readOnly:true,fingerprint:p.fingerprint,bundleFingerprint:p.bundleFingerprint,preserved:p.rows.length-changes.length,total:changes.length,nextOffset:offset+limit<changes.length?offset+limit:null,changes:changes.slice(offset,offset+limit),notice:'Review every changed file including customizations. Apply needs matching preview fingerprint and actual authorization. No state/routing/owner docs changed.'};
}
function idle(repo){
  const state=guardedPath(repo,'.agent-workflow/state',{kind:'dir',allowMissing:true});
  if(!statMaybe(state))return;
  for(const e of readdirSync(state,{withFileTypes:true})){
    if(!ID.test(e.name))continue;
    if(!e.isDirectory()||e.isSymbolicLink())throw Error('UNSAFE_STATE_DIRECTORY');
    if(getLease(repo,e.name)?.status==='reserved')throw Error('RELEASE_LEASE_BEFORE_UPGRADE: '+e.name);
  }
}
function copyVerified(src,dest,sha){
  copyFileSync(src,dest,constants.COPYFILE_EXCL);
  if(hashFile(src).sha256!==sha||hashFile(dest).sha256!==sha)throw Error('UPGRADE_COPY_MISMATCH');
}
function journalPath(repo,id,create=false){
  if(!ID.test(id??''))throw Error('INVALID_UPGRADE_ID');
  return guardedPath(repo,'.agent-workflow/state/_upgrades/'+id+'/journal.json',{mkdir:create,allowMissing:create});
}
function backupPath(repo,id,rel,create=false){
  if(!allowed(rel))throw Error('UNSAFE_UPGRADE_PATH');
  return guardedPath(repo,'.agent-workflow/state/_upgrades/'+id+'/before/'+rel,{mkdir:create,allowMissing:create});
}
function guardApproval(expected,approvalRef,writerStopped){
  if(!/^[0-9a-f]{64}$/.test(expected??'')||!approvalRef||writerStopped!=='yes')throw Error('UPGRADE_REQUIRES_EXPECTED_FINGERPRINT_AND_APPROVAL');
}
export function applyUpgrade(repo,{source=SOURCE,expectedFingerprint,approvalRef,writerStopped}={}){
  guardApproval(expectedFingerprint,approvalRef,writerStopped);
  return withStateLock(repo,()=>{
    idle(repo);
    const p=preview(repo,source);
    if(p.fingerprint!==expectedFingerprint)throw Error('UPGRADE_PREVIEW_STALE');
    const changes=p.rows.filter(r=>r.action!=='preserve');
    if(!changes.length)return {applied:false,reason:'already_identical'};
    const id='up-'+randomUUID().replaceAll('-',''),journal=journalPath(repo,id,true);
    for(const row of changes){
      if(row.before)copyVerified(guardedPath(repo,row.path),backupPath(repo,id,row.path,true),row.before);
    }
    const record={schemaVersion:1,id,status:'prepared',fingerprint:p.fingerprint,approvalRef,changes,createdAt:new Date().toISOString()};
    writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
    if(preview(repo,source).fingerprint!==expectedFingerprint)throw Error('UPGRADE_PREVIEW_STALE');
    for(const row of changes){
      if(currentHash(repo,row.path)!==row.before)throw Error('UPGRADE_TARGET_CHANGED');
      const dest=guardedPath(repo,row.path,{mkdir:true,allowMissing:true});
      const tmp=dest+'.orasqill-'+id+'.tmp';
      copyVerified(guardedPath(source,row.path),tmp,row.after);
      renameSync(tmp,dest);
      if(currentHash(repo,row.path)!==row.after)throw Error('UPGRADE_VERIFY_FAILED');
    }
    saveJSON(journal,{...record,status:'applied',completedAt:new Date().toISOString()});
    return {applied:true,operationId:id,files:changes.length,fingerprint:p.fingerprint,notice:'Previous bytes retained in ignored local journal. Verify current workspace; no state migration or global changes.'};
  });
}
function rollbackPlan(repo,id){
  const j=jsonFile(journalPath(repo,id),{maxBytes:8*1024*1024});
  if(j.schemaVersion!==1||j.id!==id||!['prepared','applied'].includes(j.status)||!Array.isArray(j.changes)||j.changes.length>2000)throw Error('INVALID_OR_CLOSED_UPGRADE_JOURNAL');
  const seen=new Set();
  const rows=j.changes.map(r=>{
    if(!allowed(r.path)||seen.has(r.path)||!(/^[0-9a-f]{64}$/.test(r.after??''))||!(r.before===null||/^[0-9a-f]{64}$/.test(r.before)))throw Error('INVALID_UPGRADE_RECORD');
    seen.add(r.path);
    const current=currentHash(repo,r.path);
    if(r.before&&hashFile(backupPath(repo,id,r.path)).sha256!==r.before)throw Error('UPGRADE_BACKUP_CORRUPT');
    return {...r,current,rollback:current===r.before?'unchanged':current===r.after?(r.before?'restore':'remove_created'):'conflict'};
  });
  return {journal:j,rows,fingerprint:digest(JSON.stringify(rows))};
}
export function previewUpgradeRollback(repo,id,{limit=50,offset=0}={}){
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)throw Error('INVALID_PAGE');
  const p=rollbackPlan(repo,id);
  return {readOnly:true,operationId:id,fingerprint:p.fingerprint,conflicts:p.rows.filter(r=>r.rollback==='conflict').length,total:p.rows.length,nextOffset:offset+limit<p.rows.length?offset+limit:null,changes:p.rows.slice(offset,offset+limit),notice:'Conflict blocks all rollback writes. Created files removed only if unchanged and explicitly approved.'};
}
export function rollbackUpgrade(repo,id,{expectedFingerprint,approvalRef,writerStopped}={}){
  guardApproval(expectedFingerprint,approvalRef,writerStopped);
  return withStateLock(repo,()=>{
    idle(repo);
    const p=rollbackPlan(repo,id);
    if(p.fingerprint!==expectedFingerprint||p.rows.some(r=>r.rollback==='conflict'))throw Error('UPGRADE_ROLLBACK_CONFLICT_OR_STALE');
    for(const r of p.rows){
      if(r.rollback==='unchanged')continue;
      if(currentHash(repo,r.path)!==r.after)throw Error('UPGRADE_ROLLBACK_TARGET_CHANGED');
      const dest=guardedPath(repo,r.path);
      if(r.rollback==='remove_created')unlinkSync(dest);
      else{
        const tmp=dest+'.rollback-'+id+'.tmp';
        copyVerified(backupPath(repo,id,r.path),tmp,r.before);renameSync(tmp,dest);
      }
      if(currentHash(repo,r.path)!==r.before)throw Error('UPGRADE_ROLLBACK_VERIFY_FAILED');
    }
    saveJSON(journalPath(repo,id),{...p.journal,status:'rolled_back',rollbackApprovalRef:approvalRef,rolledBackAt:new Date().toISOString()});
    return {rolledBack:true,operationId:id,files:p.rows.filter(r=>r.rollback!=='unchanged').length};
  });
}
export function runUpgrade(argv){
  const [kind,action,...rest]=argv;
  if(kind==='version'&&!action)return versionInfo();
  if(kind!=='upgrade'||!['check','preview','apply','rollback-preview','rollback'].includes(action))throw Error('Usage: upgrade check|preview|apply|rollback-preview|rollback [operation-id] --workspace dir');
  const args=[...rest],id=action.startsWith('rollback')?args.shift():undefined;
  const opts=options(args,['--workspace','--limit','--offset','--expect-fingerprint','--approvalref','--writer-stopped']);
  const workspace=one(opts,'--workspace',false),repo=projectRepo(workspace??process.cwd());
  const page={limit:Number(one(opts,'--limit',false)??50),offset:Number(one(opts,'--offset',false)??0)};
  const approval={expectedFingerprint:one(opts,'--expect-fingerprint',false),approvalRef:one(opts,'--approvalref',false),writerStopped:one(opts,'--writer-stopped',false)};
  if(action==='check'||action==='preview')return previewUpgrade(repo,page);
  if(action==='apply')return applyUpgrade(repo,approval);
  if(action==='rollback-preview')return previewUpgradeRollback(repo,id,page);
  return rollbackUpgrade(repo,id,approval);
}
if(isDirectRun(import.meta.url)){
  try{console.log(JSON.stringify(runUpgrade(process.argv.slice(2))));}
  catch(e){console.error('UPGRADE BLOCKED: '+e.message);process.exitCode=2;}
}
