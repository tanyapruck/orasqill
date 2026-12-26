/** Optional, explicit context routing check. Never searches the tree or prints file contents. */
import {readFileSync,lstatSync} from 'node:fs';
import path from 'node:path';
import {relativePath,contentPath,jsonFile} from './safe-paths.mjs';

const TOPIC=/^[a-z0-9][a-z0-9-]{0,63}$/;
const ANCHOR=/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/;
const MAX_MAP_BYTES=64*1024;
const MAX_ANCHOR_FILE_BYTES=1024*1024;
const ownKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));

function reference(value){
  if(typeof value!=='string')throw Error('INVALID_CONTEXT_REFERENCE');
  const [file,anchor,...extra]=value.split('#');
  relativePath(file);
  if(extra.length||anchor!==undefined&&(!ANCHOR.test(anchor)||!/\.(?:md|markdown)$/i.test(file)))throw Error('INVALID_CONTEXT_ANCHOR');
  return {file,anchor};
}

// Deliberately verify only explicit standalone HTML anchors, not renderer-generated headings.
// Ignore fenced examples and HTML comments: examples are not navigation targets.
function anchorCount(text,anchor){
  let fence=null,comment=false,count=0;
  for(const line of text.split(/\r?\n/)){
    const marker=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if(fence){
      if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence=null;
      continue;
    }
    if(!comment&&marker){fence=marker[1];continue;}
    if(comment||line.includes('<!--')){
      for(const tag of line.matchAll(/<!--|-->/g)){
        if(!comment&&tag[0]==='<!--')comment=true;
        else if(comment&&tag[0]==='-->')comment=false;
      }
      continue;
    }
    const match=/^ {0,3}<a id=(["'])([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99})\1><\/a>[ \t]*$/.exec(line);
    if(match?.[2]===anchor)count++;
  }
  return count;
}

export function walkContext({workspace,map,topic}={}){
  if(typeof map!=='string'||!map.endsWith('.json'))throw Error('EXPLICIT_CONTEXT_MAP_REQUIRED');
  const root=path.resolve(workspace??process.cwd());
  const config=jsonFile(contentPath(root,map),{maxBytes:MAX_MAP_BYTES});
  if(!ownKeys(config,['schemaVersion','entry','routes'])||config.schemaVersion!==1||
    typeof config.entry!=='string'||!/\.(md|markdown)$/i.test(config.entry)||config.entry.includes('#')||
    !Array.isArray(config.routes)||config.routes.length<1||config.routes.length>32)throw Error('INVALID_CONTEXT_MAP');
  reference(config.entry);
  const topics=new Set();
  for(const route of config.routes){
    if(!ownKeys(route,['topic','refs'])||typeof route.topic!=='string'||!TOPIC.test(route.topic)||topics.has(route.topic)||
      !Array.isArray(route.refs)||route.refs.length<1||route.refs.length>8||new Set(route.refs).size!==route.refs.length)throw Error('INVALID_CONTEXT_ROUTE');
    topics.add(route.topic);
    route.refs.forEach(reference);
  }
  if(topic!==undefined&&(typeof topic!=='string'||!topics.has(topic)))throw Error('UNKNOWN_CONTEXT_TOPIC');
  const selected=topic===undefined?config.routes:config.routes.filter(route=>route.topic===topic);
  const refs=[...new Set([config.entry,...selected.flatMap(route=>route.refs)])];
  for(const ref of refs){
    const {file,anchor}=reference(ref);
    const target=contentPath(root,file);
    if(anchor!==undefined){
      if(lstatSync(target).size>MAX_ANCHOR_FILE_BYTES)throw Error('CONTEXT_ANCHOR_FILE_TOO_LARGE: '+file);
      if(anchorCount(readFileSync(target,'utf8'),anchor)!==1)throw Error('CONTEXT_ANCHOR_MISSING_OR_DUPLICATE: '+ref);
    }
  }
  return {kind:'context-walk',readOnly:true,map,entry:config.entry,routesChecked:selected.length,targetsChecked:refs.length,
    ...(topic===undefined?{}:{topic,refs}),
    notice:'Explicit route destinations and anchors checked only. Not a full link scan, semantic review, approval, or proof of task readiness.'};
}
