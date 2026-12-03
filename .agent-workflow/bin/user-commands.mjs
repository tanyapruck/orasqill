/** Install only explicitly user-invoked skills. Never enable orchestrators globally. */
import {existsSync,lstatSync,mkdirSync,readFileSync,writeFileSync,realpathSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const files=[
  '.agents/skills/oranit/SKILL.md',
  '.agents/skills/configure-models/SKILL.md',
  '.claude/skills/oranit/SKILL.md',
  '.claude/skills/configure-models/SKILL.md'
];
const GLOBAL_BEGIN='<!-- ORASQILL GLOBAL BEGIN -->';
const GLOBAL_END='<!-- ORASQILL GLOBAL END -->';
const GLOBAL_TARGETS=['.codex/AGENTS.md','.claude/CLAUDE.md','.gemini/GEMINI.md'];

function safeHome(home){
  const actual=realpathSync(home),info=lstatSync(actual);
  if(!info.isDirectory()||info.isSymbolicLink())throw Error('UNSAFE_HOME');
  return actual;
}
function checkSafeParents(base,rel){
  let parent=base;
  for(const part of path.dirname(rel).split('/')){
    parent=path.join(parent,part);
    if(existsSync(parent)){
      const st=lstatSync(parent);
      if(!st.isDirectory()||st.isSymbolicLink())throw Error('UNSAFE_SKILL_DIRECTORY: '+parent);
    }
  }
}

export function installUserCommands({home=os.homedir(),refresh=false,dryRun=false}={}){
  const actual=safeHome(home);
  const actions=[];
  for(const rel of files){
    const src=path.join(root,rel),dst=path.join(actual,rel);
    const content=readFileSync(src);
    checkSafeParents(actual,rel);
    let operation='install';
    if(existsSync(dst)){
      const st=lstatSync(dst);
      if(!st.isFile()||st.isSymbolicLink())throw Error('UNSAFE_SKILL_FILE: '+dst);
      if(readFileSync(dst).equals(content))operation='unchanged';
      else operation=refresh?'update':'preserved';
    }
    actions.push({file:rel,operation});
  }
  if(!dryRun){
    for(const item of actions){
      if(!['install','update'].includes(item.operation))continue;
      const dst=path.join(actual,item.file),dir=path.dirname(dst);
      mkdirSync(dir,{recursive:true,mode:0o700});
      writeFileSync(dst,readFileSync(path.join(root,item.file)),{mode:0o600,flag:item.operation==='install'?'wx':'w'});
    }
  }
  return {home:actual,dryRun,actions,note:'Only explicit user-invoked commands installed; restart your agent session to discover them. Existing differing files are preserved unless --refresh is specified.'};
}

export function installGlobal({home=os.homedir(),dryRun=false}={}){
  const actual=safeHome(home);
  const block=[GLOBAL_BEGIN,
    'For substantive coding tasks, automatically use Orasqill in the current project.',
    'Check orasqill on PATH. In a Git workspace, run oranit from the project root if not initialized, then use orasqill status and read project AGENTS.md and the orchestrator Skill. Respect project instructions and approval boundaries. Never initialize the home directory or unrelated repositories. In non-Git directories use workflow principles without creating a repository.',
    'Keep plans and handoffs project-local. Do not reinstall per repository. Report missing CLI or initialization failures.',
    GLOBAL_END].join('\n');
  const pending=[];
  for(const rel of GLOBAL_TARGETS){
    const dst=path.join(actual,rel),dir=path.dirname(dst);
    checkSafeParents(actual,rel);
    let old='',existed=false;
    if(existsSync(dst)){
      const st=lstatSync(dst);
      if(!st.isFile()||st.isSymbolicLink())throw Error('UNSAFE_FILE: '+dst);
      old=readFileSync(dst,'utf8');
      existed=true;
    }
    const a=old.indexOf(GLOBAL_BEGIN),b=old.indexOf(GLOBAL_END);
    if((a<0)!==(b<0)||(a>=0&&b<a))throw Error('INVALID_MANAGED_BLOCK: '+dst);
    const next=a<0
      ?(old?old+(old.endsWith('\n')?'\n':'\n\n')+block+'\n':block+'\n')
      :old.slice(0,a)+block+old.slice(b+GLOBAL_END.length);
    const operation=old===next?'unchanged':existed?'update':'install';
    pending.push({rel,dst,dir,old,next,operation});
  }
  if(!dryRun){
    for(const p of pending){
      if(p.operation==='unchanged')continue;
      mkdirSync(p.dir,{recursive:true,mode:0o700});
      writeFileSync(p.dst,p.next,{mode:0o600});
    }
  }
  return {
    home:actual,
    dryRun,
    actions:pending.map(p=>({file:p.rel,operation:p.operation})),
    note:'Restart Codex and Claude Code sessions; Antigravity reloads ~/.gemini/GEMINI.md on the next turn. Verified for Antigravity (App, agy CLI, IDE) and Gemini CLI global rules. Personal Antigravity skills live in ~/.gemini/config/skills/.'
  };
}

export function run(argv){
  let refresh=false,dryRun=false,global=false,home;
  for(let i=0;i<argv.length;i++){
    const a=argv[i];
    if(a==='--global')global=true;
    else if(a==='--refresh')refresh=true;
    else if(a==='--dry-run')dryRun=true;
    else if(a==='--home'){
      if(!argv[i+1]||argv[i+1].startsWith('--'))throw Error('MISSING_HOME: pass a directory after --home');
      home=argv[++i];
    }
    else throw Error('Usage: orasqill install-commands [--dry-run] [--refresh] [--global] [--home <dir>]');
  }
  const opts={...(home?{home}:{}),dryRun};
  return global?installGlobal(opts):installUserCommands({...opts,refresh});
}
