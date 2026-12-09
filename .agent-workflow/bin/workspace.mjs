/** Workspace identity/doctor and explicit state-only relocation. Never moves or deletes project data. */
import {randomUUID} from 'node:crypto';
import {readdirSync,writeFileSync,copyFileSync,constants} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {projectRepo,gitFacts,ID,saveJSON,options,one} from './common.mjs';
import {guardedPath,statMaybe,jsonFile,hashFile} from './safe-paths.mjs';
import {contentManifest,digest} from './content-manifest.mjs';
import {withStateLock,inspectLock,getLease} from './state-control.mjs';
import {taskBoard} from './knowledge.mjs';
import {scanWorkspace,compareIndex} from './repo-index.mjs';
import {isDirectRun} from './cli-entry.mjs';
const identityRel='.agent-workflow/state/_workspace.json';
const ticketRel='.agent-workflow/state/_relocation-ticket.json';
const local=(repo,rel,create=false)=>guardedPath(repo,rel,{mkdir:create,allowMissing:true});
function readIdentity(repo){
  const p=local(repo,identityRel);
  if(!statMaybe(p))return null;
  const i=jsonFile(p);
  if(i.schemaVersion!==1||typeof i.workspaceId!=='string'||!/^[0-9a-f-]{36}$/.test(i.workspaceId)||typeof i.boundRoot!=='string'||typeof i.instanceId!=='string')throw Error('INVALID_WORKSPACE_IDENTITY');
  return i;
}
export function identity(repo,{apply=false}={}){
  const i=readIdentity(repo);
  if(i)return {configured:true,workspaceId:i.workspaceId,instanceId:i.instanceId,bound:path.resolve(i.boundRoot)===path.resolve(repo)};
  if(!apply)return {configured:false,bound:false,notice:'Explicit initialization required; legacy workspaces remain supported.'};
  return withStateLock(repo,()=>{
    if(readIdentity(repo))throw Error('IDENTITY_ALREADY_INITIALIZED');
    const record={schemaVersion:1,workspaceId:randomUUID(),instanceId:randomUUID(),boundRoot:repo,createdAt:new Date().toISOString()};
    writeFileSync(local(repo,identityRel,true),JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
    return {configured:true,workspaceId:record.workspaceId,instanceId:record.instanceId,bound:true};
  });
}
function stateRecords(repo,expectedRoot,{requireIdle=true}={}){
  const dir=guardedPath(repo,'.agent-workflow/state',{kind:'dir',allowMissing:true});
  if(!statMaybe(dir))return [];
  const out=[];
  for(const e of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    if(!ID.test(e.name))continue;
    if(!e.isDirectory()||e.isSymbolicLink())throw Error('UNSAFE_STATE_DIRECTORY');
    const lease=getLease(repo,e.name);
    if(requireIdle&&lease?.status==='reserved')throw Error('RELEASE_LEASE_BEFORE_RELOCATION: '+e.name);
    let task=null;
    for(const name of ['task.json','plan.json']){
      const rel='.agent-workflow/state/'+e.name+'/'+name,p=local(repo,rel);
      if(!statMaybe(p)){if(name==='task.json')throw Error('TASK_STATE_MISSING: '+e.name);continue;}
      const j=jsonFile(p);
      if(j.schemaVersion!==1||j.taskId!==e.name||typeof j.repo!=='string'||path.resolve(j.repo)!==path.resolve(expectedRoot))throw Error('STATE_IDENTITY_MISMATCH: '+e.name);
      if(name==='task.json')task=j;
      else if(j.startBranch!==task.startBranch||j.startHead!==task.startHead)throw Error('PLAN_IDENTITY_MISMATCH: '+e.name);
      out.push({path:rel,sha256:hashFile(p).sha256});
    }
  }
  return out;
}
function gitAnchor(repo){
  const g=gitFacts(repo);
  // Hash remote config; do not return remote URLs that could contain credentials.
  let remoteHash=null;
  if(g.git_backed){
    const r=spawnSync('git',['-C',repo,'config','--get','remote.origin.url'],{encoding:'utf8',shell:false,windowsHide:true,timeout:6000});
    if(r.status===0)remoteHash=digest(r.stdout.trim());
  }
  return {gitBacked:g.git_backed,head:g.head,branch:g.branch,remoteHash};
}
export function prepareRelocation(repo,{scope,approvalRef,writerStopped}={}){
  if(!approvalRef||writerStopped!=='yes')throw Error('RELOCATION_PREPARE_REQUIRES_APPROVAL_AND_STOPPED_WRITERS');
  return withStateLock(repo,()=>{
    const i=readIdentity(repo);
    if(!i||path.resolve(i.boundRoot)!==path.resolve(repo))throw Error('INITIALIZE_OR_REBIND_WORKSPACE_IDENTITY_FIRST');
    const target=local(repo,ticketRel,true);
    if(statMaybe(target))throw Error('RELOCATION_TICKET_EXISTS: inspect/archive previous ticket manually');
    const manifest=contentManifest(repo,scope),anchor=gitAnchor(repo);
    if(anchor.gitBacked&&!anchor.branch)throw Error('NAMED_BRANCH_REQUIRED');
    const records=stateRecords(repo,repo);
    const ticket={schemaVersion:1,id:'move-'+randomUUID().replaceAll('-',''),workspaceId:i.workspaceId,from:repo,scope:manifest.scope,fingerprint:manifest.fingerprint,anchor,records,approvalRef,createdAt:new Date().toISOString()};
    writeFileSync(target,JSON.stringify(ticket,null,2)+'\n',{flag:'wx',mode:0o600});
    return {ticketId:ticket.id,records:records.length,fingerprint:ticket.fingerprint,notice:'Ticket is local/private. Stop all writers; move workspace outside Orasqill. Copies remain non-active until verified.'};
  });
}
function relocationPreview(repo){
  const i=readIdentity(repo),t=jsonFile(local(repo,ticketRel));
  if(!i||t.schemaVersion!==1||!ID.test(t.id??'')||t.workspaceId!==i.workspaceId||path.resolve(t.from)!==path.resolve(i.boundRoot)||path.resolve(repo)===path.resolve(t.from)||!Array.isArray(t.records))throw Error('INVALID_RELOCATION_IDENTITY');
  if(!path.isAbsolute(t.from))throw Error('INVALID_ORIGINAL_PATH');
  const current=contentManifest(repo,t.scope);
  const records=stateRecords(repo,t.from);
  if(current.fingerprint!==t.fingerprint||JSON.stringify(gitAnchor(repo))!==JSON.stringify(t.anchor)||JSON.stringify(records)!==JSON.stringify(t.records))throw Error('RELOCATION_BASELINE_MISMATCH');
  const originalPresent=Boolean(statMaybe(t.from));
  return {ticket:t,identity:i,originalPresent};
}
export function relocate(repo,{apply=false,expectedTicket,approvalRef,writerStopped}={}){
  if(!apply){
    const p=relocationPreview(repo);
    return {readOnly:true,ticketId:p.ticket.id,workspaceId:p.ticket.workspaceId,records:p.ticket.records.length,originalPresent:p.originalPresent,eligible:!p.originalPresent,notice:'State-only rebind; a copied workspace is not a move. Original must be absent before apply.'};
  }
  if(!expectedTicket||!approvalRef||writerStopped!=='yes')throw Error('RELOCATION_REQUIRES_EXPECTED_TICKET_AND_APPROVAL');
  return withStateLock(repo,()=>{
    const p=relocationPreview(repo),t=p.ticket;
    if(t.id!==expectedTicket)throw Error('RELOCATION_TICKET_CHANGED');
    if(p.originalPresent)throw Error('ORIGINAL_STILL_PRESENT: do not activate a clone with copied task identity');
    const base='.agent-workflow/state/_relocations/'+t.id;
    const journal=guardedPath(repo,base+'/journal.json',{mkdir:true,allowMissing:true});
    if(statMaybe(journal))throw Error('RELOCATION_RECOVERY_REQUIRED');
    const changes=t.records.map(r=>{
      const f=guardedPath(repo,r.path);
      const bak=guardedPath(repo,base+'/before/'+r.path,{mkdir:true,allowMissing:true});
      copyFileSync(f,bak,constants.COPYFILE_EXCL);
      if(hashFile(bak).sha256!==r.sha256||hashFile(f).sha256!==r.sha256)throw Error('RELOCATION_BACKUP_MISMATCH');
      return {file:f,record:jsonFile(f)};
    });
    const idfile=local(repo,identityRel);
    copyFileSync(idfile,guardedPath(repo,base+'/identity-before.json',{allowMissing:true}),constants.COPYFILE_EXCL);
    const rec={schemaVersion:1,ticketId:t.id,approvalRef,status:'prepared',records:t.records};
    writeFileSync(journal,JSON.stringify(rec,null,2)+'\n',{flag:'wx',mode:0o600});
    for(const c of changes)saveJSON(c.file,{...c.record,repo});
    saveJSON(idfile,{...p.identity,boundRoot:repo,relocatedAt:new Date().toISOString()});
    saveJSON(journal,{...rec,status:'applied',completedAt:new Date().toISOString()});
    // Preserve the original ticket in the journal area; it is not a reusable authority.
    saveJSON(local(repo,ticketRel),{...t,status:'applied'});
    return {applied:true,workspaceId:t.workspaceId,records:changes.length,notice:'Only task/plan repo fields and local identity rebound. Historical paths retained. Regenerate handoff/index; verify real project before edits.'};
  },{allowUnbound:true});
}
export function doctor(repo){
  const checks=[];
  const add=(name,status,detail)=>checks.push({name,status,detail});
  try{const f=gitFacts(repo);add('git',f.git_backed?(f.branch?'ready':'blocked'):'not_applicable',f.git_backed?{branch:f.branch,head:f.head,dirty:f.status.length>0}:'Non-Git workspace');}catch{add('git','blocked','Git facts unavailable');}
  try{const i=identity(repo);add('workspace_identity',i.configured?(i.bound?'ready':'blocked'):'legacy',i);}catch{add('workspace_identity','blocked','Invalid identity');}
  try{const b=taskBoard({workspace:repo,limit:1});add('task_state',b.counts.invalid?'blocked':'ready',{counts:b.counts});}catch{add('task_state','blocked','Invalid task registry');}
  try{add('checkpoint_lock',inspectLock(repo)?'blocked':'ready','No automatic recovery');}catch{add('checkpoint_lock','blocked','Unreadable lock');}
  try{const idx=jsonFile(guardedPath(repo,'.agent-workflow/index/codebase-map.json'),{maxBytes:32*1024*1024});const drift=compareIndex(idx,scanWorkspace(repo,{maxFiles:idx.limits?.maxFiles,maxTotalBytes:idx.limits?.maxTotalBytes}));add('locator',drift.stale?'stale':'ready',{added:drift.added.length,removed:drift.removed.length,changed:drift.changed.length,partial:drift.partial});}catch{add('locator','unknown','Index missing/unreadable; run oranit or refresh');}
  add('node',Number(process.versions.node.split('.')[0])>=20?'ready':'blocked',process.versions.node);
  return {kind:'workspace-doctor',readOnly:true,checks,notice:'Local facts only. Does not test write permissions, agent activation, MCP credentials, external services or reviewer authority.'};
}
export function runWorkspace(argv,repo=projectRepo()){
  const [action,...args]=argv,opts=options(args,['--apply','--scope','--approvalref','--writer-stopped','--expect-ticket']);
  if(action==='doctor'){if(args.length)throw Error('Unexpected options');return doctor(repo);}
  const apply=one(opts,'--apply',false)??'no';
  if(!['yes','no'].includes(apply))throw Error('INVALID_APPLY');
  if(action==='identity')return identity(repo,{apply:apply==='yes'});
  if(action==='prepare-relocation')return prepareRelocation(repo,{scope:opts['--scope'],approvalRef:one(opts,'--approvalref'),writerStopped:one(opts,'--writer-stopped')});
  if(action==='relocate')return relocate(repo,{apply:apply==='yes',expectedTicket:one(opts,'--expect-ticket',false),approvalRef:one(opts,'--approvalref',false),writerStopped:one(opts,'--writer-stopped',false)});
  throw Error('Usage: workspace doctor|identity|prepare-relocation|relocate');
}
if(isDirectRun(import.meta.url)){
  try{console.log(JSON.stringify(runWorkspace(process.argv.slice(2))));}
  catch(e){console.error('WORKSPACE BLOCKED: '+e.message);process.exitCode=2;}
}
