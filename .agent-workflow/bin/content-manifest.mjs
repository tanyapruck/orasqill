/** Bounded, deterministic content manifest for evidence and recovery. No file contents in output. */
import {readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {relativePath,guardedPath,statMaybe,hashFile,SENSITIVE} from './safe-paths.mjs';
const MAX_FILES=10000,MAX_BYTES=2*1024*1024*1024;
const excluded=s=>['.git','.agent-workflow','node_modules','library','temp','logs','usersettings'].includes(s.toLowerCase())||SENSITIVE.test(s);
export const digest=x=>createHash('sha256').update(x).digest('hex');
export function normalizeScope(scope){
  if(!Array.isArray(scope)||!scope.length||scope.length>100)throw Error('EXPLICIT_SCOPE_REQUIRED: 1-100 relative files/directories');
  return [...new Set(scope.map(x=>relativePath(x.replace(/\/$/,''))))].sort();
}
// Optional explicit exclusions apply before any filesystem access to a forbidden subtree.
export function contentManifest(root,scope,{namesOnly=false,forbidden=[]}={}){
  const roots=normalizeScope(scope),rows=new Map();
  if(!Array.isArray(forbidden))throw Error('INVALID_FORBIDDEN_SCOPE');
  const denied=forbidden.length?normalizeScope(forbidden):[];
  const key=p=>process.platform==='win32'?p.toLowerCase():p;
  const excludedByScope=rel=>denied.some(d=>key(rel)===key(d)||key(rel).startsWith(key(d)+'/'));
  if(roots.every(excludedByScope))throw Error('SNAPSHOT_SCOPE_EMPTY');
  let bytes=0;
  function visit(rel){
    if(rows.has(rel)||excludedByScope(rel))return;
    if(rel.split('/').some(excluded))throw Error('EXCLUDED_SCOPE_PATH: '+rel);
    const p=path.join(root,...rel.split('/'));
    const st=statMaybe(p);
    if(!st){
      guardedPath(root,rel,{allowMissing:true});
      rows.set(rel,{path:rel,kind:'missing'});return;
    }
    if(st.isSymbolicLink())throw Error('UNSAFE_SCOPE_PATH: '+rel);
    if(st.isDirectory()){
      guardedPath(root,rel,{kind:'dir'});
      rows.set(rel,{path:rel,kind:'directory'});
      for(const e of readdirSync(p,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
        visit(rel+'/'+e.name);
        if(rows.size>MAX_FILES)throw Error('SCOPE_FILE_LIMIT_EXCEEDED');
      }
      return;
    }
    const file=guardedPath(root,rel);
    const h=namesOnly?{bytes:st.size}:hashFile(file);
    if(namesOnly&&st.size>512*1024*1024)throw Error('UNSAFE_OR_OVERSIZED_FILE');
    bytes+=h.bytes;
    if(bytes>MAX_BYTES||rows.size>=MAX_FILES)throw Error('SCOPE_SIZE_LIMIT_EXCEEDED');
    rows.set(rel,{path:rel,kind:'file',...h});
  }
  for(const rel of roots)visit(rel);
  const entries=[...rows.values()].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {schemaVersion:1,scope:roots,entries,bytes,fingerprint:namesOnly?null:digest(JSON.stringify(entries))};
}
export function manifestDiff(before,after){
  const a=new Map(before.entries.map(x=>[x.path,x])),b=new Map(after.entries.map(x=>[x.path,x]));
  const changes=[];
  for(const p of [...new Set([...a.keys(),...b.keys()])].sort()){
    const old=a.get(p),now=b.get(p);
    const oldPresent=old&&old.kind!=='missing',newPresent=now&&now.kind!=='missing';
    if(!oldPresent&&!newPresent)continue;
    if(!oldPresent)changes.push({path:p,change:'created',after:now});
    else if(!newPresent)changes.push({path:p,change:'deleted',before:old});
    else if(JSON.stringify(old)!==JSON.stringify(now))changes.push({path:p,change:'modified',before:old,after:now});
  }
  return changes;
}

export function assertBoundEvidenceReady(root,scope){
  try{contentManifest(root,scope,{namesOnly:true});}
  catch(e){throw Error('BOUND_EVIDENCE_UNAVAILABLE: '+String(e.message).split(':')[0]);}
}
