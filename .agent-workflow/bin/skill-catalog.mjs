/** Metadata-only catalog; never activate or load a Skill into model context. */
import os from 'node:os';
import path from 'node:path';
import {auditSkills} from './skills-audit.mjs';
const MAX_PAGE=50,DEFAULT_PAGE=5;
function page(items,limit,offset){
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_PAGE||!Number.isSafeInteger(offset)||offset<0)
    throw Error('INVALID_PAGE: limit 1-50, offset >= 0');
  const rows=items.slice(offset,offset+limit);
  return {total:items.length,offset,limit,nextOffset:offset+rows.length<items.length?offset+rows.length:null,rows};
}
function hint(file,workspace,home){
  for(const [base,prefix] of [[workspace,''],[home,'~/']]){
    if(!base)continue;
    const rel=path.relative(base,file);
    if(rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep))return prefix+rel.split(path.sep).join('/');
  }
  return '(outside selected roots)';
}
const compact=(v,max=180)=>String(v??'').replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max);
export function skillCatalog({workspace,home=os.homedir(),agent='all',query='',limit=DEFAULT_PAGE,offset=0}={}){
  const report=auditSkills({workspace,home,agent,includeInventory:true});
  const grouped=new Map(),names=new Map();
  for(const [runtime,record] of Object.entries(report.agents)){
    for(const s of record.inventory??[]){
      const key=JSON.stringify([s.name,s.sha256]);
      if(!grouped.has(key))grouped.set(key,{name:s.name,sha256:s.sha256,description:compact(s.description),locations:[]});
      const entry=grouped.get(key);
      entry.locations.push({agent:runtime,scope:s.scope,path:hint(s.path,report.workspace,report.home),active:s.active,modelInvocable:s.modelInvocable});
      if(!names.has(s.name))names.set(s.name,new Set());
      names.get(s.name).add(s.sha256);
    }
  }
  const terms=compact(query,200).toLowerCase().split(/\s+/).filter(Boolean);
  const rows=[...grouped.values()].map(s=>({...s,conflict:names.get(s.name).size>1}))
    .filter(s=>terms.every(term=>(s.name+' '+s.description).toLowerCase().includes(term)))
    .sort((a,b)=>a.name.localeCompare(b.name)||a.sha256.localeCompare(b.sha256));
  return {kind:'skill-catalog',readOnly:true,metadataOnly:true,notice:'Untrusted discovery hints, not skill activation, provenance verification or permission. Same name + different bytes is a conflict; never auto-select.',...page(rows,limit,offset)};
}
