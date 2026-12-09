/** Relative, explicit local paths. Never follow symlinks or read excluded sensitive stores. */
import {lstatSync,mkdirSync,readFileSync,openSync,readSync,closeSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
export const SENSITIVE=/(^\.env($|\.)|secret|credential|private.?key|(^|[._-])token([._-]|$)|\.(pem|p12|pfx|key|sqlite|db)$)/i;
export function relativePath(input){
  if(typeof input!=='string'||!input||input.length>1000||input.includes('\\')||input.includes(':')||input.startsWith('/')||/[\u0000-\u001f*?"<>|]/.test(input))throw Error('UNSAFE_RELATIVE_PATH');
  const segments=input.split('/');
  if(segments.some(s=>!s||s==='.'||s==='..'||/[. ]$/.test(s)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))throw Error('UNSAFE_RELATIVE_PATH');
  return segments.join('/');
}
export function statMaybe(p){try{return lstatSync(p);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
export function guardedPath(root,rel,{mkdir=false,kind='file',allowMissing=false}={}){
  const parts=relativePath(rel).split('/');
  const r=lstatSync(root);
  if(!r.isDirectory()||r.isSymbolicLink())throw Error('UNSAFE_ROOT');
  let current=root;
  for(let i=0;i<parts.length;i++){
    current=path.join(current,parts[i]);
    const last=i===parts.length-1,dir=!last||kind==='dir';
    let st=statMaybe(current);
    if(!st&&mkdir&&dir){mkdirSync(current,{mode:0o700});st=lstatSync(current);}
    if(!st){if(allowMissing)continue;throw Error('MISSING_PATH: '+rel);}
    if(st.isSymbolicLink()||(dir?!st.isDirectory():!st.isFile()))throw Error('UNSAFE_PATH: '+rel);
  }
  return current;
}
export function contentPath(root,rel,{allowMissing=false}={}){
  rel=relativePath(rel);
  if(rel.split('/').some(s=>['.git','.agent-workflow','node_modules','library','temp','logs','usersettings'].includes(s.toLowerCase())||SENSITIVE.test(s)))throw Error('EXCLUDED_CONTENT_PATH: '+rel);
  return guardedPath(root,rel,{allowMissing});
}
export function hashFile(file,{maxBytes=512*1024*1024}={}){
  const start=lstatSync(file);
  if(!start.isFile()||start.isSymbolicLink()||start.size>maxBytes)throw Error('UNSAFE_OR_OVERSIZED_FILE');
  const fd=openSync(file,'r'),hash=createHash('sha256'),buf=Buffer.allocUnsafe(64*1024);
  try{let n;while((n=readSync(fd,buf,0,buf.length,null))>0)hash.update(buf.subarray(0,n));}finally{closeSync(fd);}
  const end=lstatSync(file);
  if(start.size!==end.size||start.mtimeMs!==end.mtimeMs||start.ino!==end.ino)throw Error('FILE_CHANGED_DURING_READ');
  return {bytes:start.size,sha256:hash.digest('hex')};
}
export function jsonFile(file,{maxBytes=2*1024*1024}={}){
  const s=lstatSync(file);
  if(s.isSymbolicLink()||!s.isFile()||s.size>maxBytes)throw Error('UNSAFE_OR_OVERSIZED_JSON');
  return JSON.parse(readFileSync(file,'utf8'));
}
