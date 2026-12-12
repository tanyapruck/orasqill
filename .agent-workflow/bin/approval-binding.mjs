import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lstatSync} from 'node:fs';
import {guardedPath,hashFile,relativePath,SENSITIVE} from './safe-paths.mjs';
import {gitFacts} from './common.mjs';
export const digest=x=>createHash('sha256').update(x).digest('hex');
const raw=(repo,args)=>execFileSync('git',args,{cwd:repo,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'},stdio:['ignore','pipe','pipe'],timeout:6000,maxBuffer:4*1024*1024});
const key=p=>process.platform==='win32'?p.toLowerCase():p;
export function changedFingerprint(repo,base,{scopeOnly=false,baseline=false,allowed=[],forbidden=[],namesOnly=false}={}){
  const facts=gitFacts(repo);
  if(!facts.git_backed)return null;
  const list=args=>raw(repo,args).toString('utf8').split('\0').filter(Boolean);
  const names=[...new Set([...list(['diff','--name-only','-z','--no-renames','--no-ext-diff',base,'--']),...list(['ls-files','--others','--exclude-standard','-z'])])].sort();
  if(names.length>1000)throw Error('SOURCE_FINGERPRINT_LIMIT');
  const rows=Object.create(null);let bytes=0;
  for(const name of names){
    const rel=relativePath(name),parts=rel.split('/'),lower=parts.map(x=>x.toLowerCase());
    if(lower[0]==='.agent-workflow'&&['state','index','routing','config.json'].includes(lower[1]))continue;
    const excluded=lower.some(x=>['.git','node_modules','library','temp','logs','usersettings'].includes(x))||parts.some(x=>SENSITIVE.test(x));
    const outside=forbidden.some(x=>inside(key(rel),x))||(allowed.length>0&&!allowed.some(x=>inside(key(rel),x)));
    if(excluded){
      if(!scopeOnly||baseline&&outside)throw Error('SOURCE_FINGERPRINT_EXCLUDED');
      // Scope membership only, not a content hash or permission to access secrets.
      rows[rel]='NAME_ONLY_EXCLUDED';
      continue;
    }
    const p=guardedPath(repo,rel,{allowMissing:true});
    let st;try{st=lstatSync(p);}catch(e){if(e.code==='ENOENT'){rows[rel]=null;continue;}throw e;}
    if(!st.isFile()||st.isSymbolicLink()||(bytes+=st.size)>128*1024*1024)throw Error('SOURCE_FINGERPRINT_UNAVAILABLE: '+rel);
    rows[rel]=namesOnly?'PRESENT':hashFile(p,{maxBytes:128*1024*1024}).sha256;
  }
  return rows;
}
export function approvedDigest(task,plan){
  const fields=[task.taskId,task.startBranch,task.startHead,task.goal,task.allowed,task.forbidden,task.acceptance,task.risk,task.leaseRequired??false,task.auditBaseline??null,task.approvalEnvelope??null,plan.goal,plan.acceptance,plan.evidenceMode??'reported',plan.steps.map(s=>[s.id,s.text]),plan.findings.filter(f=>f.status==='reported-approved').map(f=>[f.id,f.description,f.approvalRef,f.amendment])];
  if(task.bindingVersion===2)fields.push(2,plan.bindingVersion,plan.scopeVerification,plan.scopeBaseline??null);
  return digest(JSON.stringify(fields));
}
export function assertApprovalBinding(task,plan){
  if(task.bindingVersion!==undefined||plan.bindingVersion!==undefined||Object.hasOwn(plan,'scopeVerification')){
    if(task.bindingVersion!==2||plan.bindingVersion!==2||!Object.hasOwn(plan,'approvedPlanDigest')||
       !['captured','unavailable','not-requested','non-git','manual'].includes(plan.scopeVerification?.status)||
       (plan.scopeVerification?.status==='manual'&&(task.leaseRequired||plan.evidenceMode==='bound'))||
       !Object.hasOwn(plan,'scopeBaseline')||
       (plan.scopeVerification.status==='captured'?(!plan.scopeBaseline||typeof plan.scopeBaseline!=='object'||Array.isArray(plan.scopeBaseline)):plan.scopeBaseline!==null))
      throw Error('APPROVAL_BINDING_MISSING: inspect original checkpoint');
  }
  if(plan.approvedPlanDigest!==undefined&&plan.approvedPlanDigest!==approvedDigest(task,plan))throw Error('APPROVED_PLAN_CHANGED: verify original approval');
}
export function captureScope(repo,task){
  if(!task.allowed.length&&!task.forbidden.length)return {scopeBaseline:null,scopeVerification:{status:'not-requested'}};
  if(!(task.git_backed??Boolean(task.startBranch)))return {scopeBaseline:null,scopeVerification:{status:'non-git'}};
  try{
    const allowed=scopePaths(task.allowed),forbidden=scopePaths(task.forbidden);
    return {scopeBaseline:changedFingerprint(repo,task.startHead,{scopeOnly:true,baseline:true,allowed,forbidden}),scopeVerification:{status:'captured'}};
  }catch(e){
    // Do not read excluded/sensitive files or pretend a names-only list proves their contents did not change.
    return {scopeBaseline:null,scopeVerification:{status:'unavailable',reason:String(e.message).split(':')[0].slice(0,120)}};
  }
}
function scopePaths(values){return values.map(x=>key(relativePath(x.replace(/\/$/,''))));}
function inside(file,root){return file===root||file.startsWith(root+'/');}
export function scopeChanges(repo,task,plan){
  if(!plan.scopeBaseline)return {status:'UNVERIFIED_SCOPE',reason:plan.scopeVerification?.reason??plan.scopeVerification?.status??'legacy'};
  try{
    const allowed=scopePaths(task.allowed),forbidden=scopePaths(task.forbidden);
    const isOutside=n=>forbidden.some(x=>inside(key(n),x))||(allowed.length>0&&!allowed.some(x=>inside(key(n),x)));
    if(Object.entries(plan.scopeBaseline).some(([n,v])=>v==='NAME_ONLY_EXCLUDED'&&isOutside(n)))return {status:'UNVERIFIED_SCOPE',reason:'BASELINE_NAME_ONLY_OUTSIDE_SCOPE'};
    const live=changedFingerprint(repo,task.startHead,{scopeOnly:true,allowed,forbidden});
    if(!live)return {status:'UNVERIFIED_SCOPE'};
    const changed=[...new Set([...Object.keys(plan.scopeBaseline),...Object.keys(live)])].filter(n=>Object.hasOwn(plan.scopeBaseline,n)!==Object.hasOwn(live,n)||plan.scopeBaseline[n]!==live[n]);
    const outside=changed.filter(n=>forbidden.some(x=>inside(key(n),x))||(allowed.length>0&&!allowed.some(x=>inside(key(n),x))));
    return {status:outside.length?'OUT_OF_SCOPE_CHANGES':'WITHIN_RECORDED_SCOPE',outside:outside.slice(0,20),total:outside.length};
  }catch(e){return {status:'UNVERIFIED_SCOPE',reason:String(e.message).split(':')[0].slice(0,120)};}
}
export function assertScope(repo,task,plan){
  const result=scopeChanges(repo,task,plan);
  // Only newly locked manual-scope plans can use manual review; existing
  // captured/unavailable bindings are not downgraded.
  if(plan.scopeVerification?.status==='manual'){assertApprovalBinding(task,plan);return;}
  if(result.status==='OUT_OF_SCOPE_CHANGES')throw Error(result.status+': '+result.outside.join(', '));
  const scopedGit=(task.git_backed??Boolean(task.startBranch))&&(task.allowed.length||task.forbidden.length);
  if(result.status==='UNVERIFIED_SCOPE'&&(plan.scopeBaseline||scopedGit&&(task.bindingVersion===2||Object.hasOwn(plan,'scopeBaseline'))))throw Error('SCOPE_VERIFICATION_REQUIRED: '+(result.reason??'live source unavailable'));
}
