/** Optional project layout mapping; no moves, overwrites, LLM calls or hidden report writes. */
import {readdirSync,writeFileSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {relativePath,guardedPath,statMaybe,jsonFile} from './safe-paths.mjs';

const KEYS=['docs','admin','decisions','handoffs','questions','discussion'];
const CONFIG='.agent-workflow/knowledge-layout.json';
function matchDir(root,base,name){
  const dir=base?path.join(root,base):root;
  if(!statMaybe(dir))return base?base+'/'+name:name;
  const found=readdirSync(dir,{withFileTypes:true}).filter(e=>e.name.toLowerCase()===name.toLowerCase());
  if(found.length>1)throw Error('AMBIGUOUS_LAYOUT: '+name);
  if(found.length&&(!found[0].isDirectory()||found[0].isSymbolicLink()))throw Error('UNSAFE_LAYOUT: '+name);
  return (base?base+'/':'')+(found[0]?.name??name);
}
export function readLayout(root,overrides={}){
  const file=guardedPath(root,CONFIG,{allowMissing:true});
  const old=statMaybe(file)?jsonFile(file):null;
  if(old&&(old.schemaVersion!==1||!old.paths||Object.keys(old.paths).some(k=>!KEYS.includes(k))||KEYS.some(k=>typeof old.paths[k]!=='string')))throw Error('LAYOUT_SCHEMA_INVALID');
  const docs=overrides.docs??old?.paths.docs??matchDir(root,'','docs');
  guardedPath(root,relativePath(docs),{kind:'dir',allowMissing:true});
  const defaults={docs,admin:matchDir(root,'','Admin'),decisions:matchDir(root,docs,'decisions'),handoffs:matchDir(root,docs,'Handoffs'),questions:matchDir(root,docs,'Questions'),discussion:matchDir(root,docs,'Discussion')};
  const paths={...defaults,...old?.paths,...overrides};
  for(const k of KEYS){
    const rel=relativePath(paths[k]);
    if(rel.split('/').some(s=>s.toLowerCase()==='.git'||s.toLowerCase()==='.agent-workflow'))throw Error('RESERVED_LAYOUT_PATH');
    guardedPath(root,rel,{kind:'dir',allowMissing:true});
  }
  if(new Set(KEYS.map(k=>paths[k].toLowerCase())).size!==KEYS.length)throw Error('LAYOUT_PATH_COLLISION');
  return {schemaVersion:1,paths,configured:Boolean(old)};
}
export function layout(root,{apply=false,overrides={}}={}){
  const map=readLayout(root,overrides);
  const file=guardedPath(root,CONFIG,{allowMissing:true});
  if(map.configured){
    const old=jsonFile(file);
    if(JSON.stringify(old.paths)!==JSON.stringify(map.paths))throw Error('LAYOUT_ALREADY_CONFIGURED: review existing mapping; do not overwrite');
  }
  const descriptions={docs:'Canonical technical references. Read only the relevant sections.',admin:'Owner-facing generated reports and summaries. Not a separate canon.',decisions:'Owner-approved decisions and supersession history. Never invent approval.',handoffs:'Task-specific handoff references; active state belongs in .agent-workflow/state.',questions:'Pending owner decisions; proposals are not approvals.',discussion:'Agent discussion and findings; not authoritative instructions.'};
  const actions=KEYS.map(k=>{
    const rel=map.paths[k]+'/README.md',p=guardedPath(root,rel,{allowMissing:true});
    return {role:k,path:rel,status:statMaybe(p)?'preserved':apply?'create':'would_create'};
  });
  if(apply){
    for(const row of actions){
      if(row.status==='preserved')continue;
      const p=guardedPath(root,row.path,{mkdir:true,allowMissing:true});
      writeFileSync(p,'# '+row.role+'\n\n'+descriptions[row.role]+'\n',{flag:'wx',mode:0o600});
      row.status='created';
    }
    if(!map.configured)writeFileSync(file,JSON.stringify({schemaVersion:1,paths:map.paths},null,2)+'\n',{flag:'wx',mode:0o600});
  }
  return {kind:'knowledge-layout',readOnly:!apply,paths:map.paths,actions,notice:'No files moved; existing documents preserved. Review mappings before apply.'};
}
export function decisions(root,{query='',limit=20,offset=0}={}){
  const map=readLayout(root),index=map.paths.decisions+'/README.md',p=guardedPath(root,index,{allowMissing:true});
  const st=statMaybe(p);
  if(!st)return {kind:'decision-index',index,status:'missing',total:0,rows:[],nextOffset:null};
  if(st.size>1024*1024)throw Error('DECISION_INDEX_TOO_LARGE: inspect canonical index');
  const rows=[];
  for(const line of readFileSync(p,'utf8').split(/\r?\n/)){
    const fields=line.trim().split('|').slice(1,-1).map(s=>s.trim());
    if(fields.length!==5||!/^\[?(?:D-?)?\d{3,8}\b/i.test(fields[0]))continue;
    rows.push({id:fields[0].slice(0,200),area:fields[1].slice(0,200),decision:fields[2].slice(0,300),status:fields[3].slice(0,80),appliesTo:fields[4].slice(0,300)});
  }
  const filtered=rows.filter(r=>!query||JSON.stringify(r).toLowerCase().includes(query.toLowerCase()));
  if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0)throw Error('INVALID_PAGE');
  return {kind:'decision-index',index,status:'hints_only',total:filtered.length,nextOffset:offset+limit<filtered.length?offset+limit:null,rows:filtered.slice(offset,offset+limit),notice:'Parseable index rows only; inspect the canonical index and matching Accepted decision files. Never infer owner approval.'};
}
