import {existsSync,lstatSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {isDirectRun} from './cli-entry.mjs';
import {auditSkills,estimateTokens} from './skills-audit.mjs';
import {ID,atomic} from './common.mjs';
import {withStateLock} from './state-control.mjs';
import {guardedPath,statMaybe} from './safe-paths.mjs';
import {layout,readLayout,decisions} from './knowledge-layout.mjs';

const MAX_STATE_BYTES=2*1024*1024;
const MAX_PAGE=50;
const DEFAULT_PAGE=20;
const safeDir=p=>{const s=lstatSync(p);return s.isDirectory()&&!s.isSymbolicLink();};
const own=(obj,key)=>Object.hasOwn(obj,key);
function workspaceRoot(input){
  let root=path.resolve(input??process.cwd());
  if(input){
    if(!safeDir(root))throw Error('UNSAFE_WORKSPACE');
    if(!existsSync(path.join(root,'.agent-workflow')))throw Error('WORKSPACE_NOT_INITIALIZED');
  }else{
    while(!existsSync(path.join(root,'.agent-workflow'))){
      const parent=path.dirname(root);
      if(parent===root)throw Error('WORKSPACE_NOT_INITIALIZED: run oranit');
      root=parent;
    }
  }
  root=realpathSync(root);
  if(!safeDir(path.join(root,'.agent-workflow')))throw Error('UNSAFE_WORKSPACE_STATE');
  return root;
}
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
const textArray=value=>Array.isArray(value)&&value.every(x=>typeof x==='string');
const statuses=new Set(['active','finished','paused','cancelled','superseded','planned']);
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
function stateFile(file){
  const info=lstatSync(file);
  if(!info.isFile()||info.isSymbolicLink()||info.size>MAX_STATE_BYTES)throw Error('UNSAFE_OR_OVERSIZED_STATE');
  return JSON.parse(readFileSync(file,'utf8'));
}
function sameRoot(a,b){
  if(typeof a!=='string')return false;
  const x=path.resolve(a),y=path.resolve(b);
  return process.platform==='win32'?x.toLowerCase()===y.toLowerCase():x===y;
}
function loadTask(root,id){
  if(!ID.test(id??''))throw Error('INVALID_TASK_ID');
  const state=path.join(root,'.agent-workflow','state');
  const dir=path.join(state,id);
  if(!safeDir(state)||!safeDir(dir))throw Error('UNSAFE_STATE_DIRECTORY');
  const task=stateFile(path.join(dir,'task.json'));
  if(task.schemaVersion!==1||task.taskId!==id||!sameRoot(task.repo,root))throw Error('TASK_IDENTITY_MISMATCH');
  if(!statuses.has(task.status)||typeof task.goal!=='string'||!['allowed','forbidden','blockers','next','notes','acceptance'].every(key=>textArray(task[key])))throw Error('INVALID_TASK_CONSTRAINTS');
  const planPath=path.join(dir,'plan.json');
  const plan=existsSync(planPath)?stateFile(planPath):null;
  if(plan&&(plan.schemaVersion!==1||plan.taskId!==id||!sameRoot(plan.repo,root)||plan.startBranch!==task.startBranch||plan.startHead!==task.startHead||!Array.isArray(plan.steps)||!Array.isArray(plan.findings)||!Array.isArray(plan.checks)||!Array.isArray(plan.acceptance)))throw Error('PLAN_IDENTITY_MISMATCH');
  return {task,plan};
}
function summary(id,task,plan){
  const pending=plan?.steps.find(s=>s.status==='pending')??null;
  return {id,status:task.status,risk:task.risk??'unknown',owner:compact(task.owner,100),branch:task.startBranch??null,nextStep:pending?.id??null,completed:plan?plan.steps.filter(s=>s.status==='done').length:null,totalSteps:plan?.steps.length??null,blockerCount:Array.isArray(task.blockers)?task.blockers.length:null,pendingApprovals:plan?plan.findings.filter(f=>f.status==='approval-required').length:null,updatedAt:task.updatedAt??null};
}
export function taskBoard({workspace,limit=DEFAULT_PAGE,offset=0,status}={}){
  const root=workspaceRoot(workspace),state=path.join(root,'.agent-workflow','state');
  const mapping=readLayout(root);
  const items=[],counts=Object.create(null);
  if(existsSync(state)){
    if(!safeDir(state))throw Error('UNSAFE_STATE_DIRECTORY');
    for(const entry of readdirSync(state,{withFileTypes:true})){
      if(!ID.test(entry.name))continue;
      try{
        const {task,plan}=loadTask(root,entry.name);
        items.push(summary(entry.name,task,plan));
      }catch{
        items.push({id:entry.name,status:'invalid',blockerCount:null,notice:'Unreadable, unsafe or mismatched state. Inspect before resuming.'});
      }
    }
  }
  for(const row of items)counts[row.status??'unknown']=(counts[row.status??'unknown']??0)+1;
  const filtered=items.filter(row=>!status||row.status===status)
    .sort((a,b)=>String(b.updatedAt??'').localeCompare(String(a.updatedAt??''))||a.id.localeCompare(b.id));
  return {kind:'task-board',readOnly:true,notice:'Reported local checkpoint state; not completion, approval or current evidence verification.',counts,decisionIndex:mapping.paths.decisions+'/README.md',...page(filtered,limit,offset)};
}
export function taskContext({workspace,id,budget=3000}={}){
  if(!Number.isSafeInteger(budget)||budget<100||budget>10000)throw Error('INVALID_BUDGET: 100-10000 estimated tokens');
  const root=workspaceRoot(workspace);
  const {task,plan}=loadTask(root,id);
  const mapping=readLayout(root);
  const current=plan?.steps.find(s=>s.status==='pending')??null;
  const recorded=Object.create(null);
  for(const check of plan?.checks??[]){
    if(check&&typeof check==='object'&&Array.isArray(check.acceptanceIds)){
      for(const key of check.acceptanceIds)if(/^A[1-9]\d*$/.test(key))recorded[key]=check.status;
    }
  }
  const packet={kind:'task-context',readOnly:true,notice:'Reported checkpoint only. Verify live source, scope, decisions, writer and runtime. Recorded checks are not fresh or independently verified.',
    ...summary(id,task,plan),planLocked:plan!==null,startHead:task.startHead??null,goal:task.goal,allowed:task.allowed,forbidden:task.forbidden,blockers:task.blockers,
    currentStep:current,next:task.next,notes:task.notes,
    pendingFindings:plan?.findings.filter(f=>f.status==='approval-required')??[],
    acceptance:plan?.acceptance.map((criterion,i)=>({id:'A'+(i+1),criterion,recordedStatus:recorded['A'+(i+1)]??'missing'}))??task.acceptance,
    refs:['AGENTS.md',mapping.paths.decisions+'/README.md','.agent-workflow/state/'+id+'/handoff.md',...(plan?['.agent-workflow/state/'+id+'/plan.md']:[])]};
  packet.tokenHeuristic='ceil(utf8_bytes/4), approximate only';
  // Count the returned packet including its own estimate. Never trim mandatory context.
  packet.estimatedTokens=0;
  while(true){const estimate=estimateTokens(Buffer.byteLength(JSON.stringify(packet)+'\n','utf8'));if(estimate===packet.estimatedTokens)break;packet.estimatedTokens=estimate;}
  if(packet.estimatedTokens>budget)throw Error('CONTEXT_BUDGET_EXCEEDED: inspect the referenced task plan and handoff; request a larger budget, never omit constraints');
  return packet;
}
const USAGE='Usage: orasqill knowledge layout|decisions|report | catalog [--agent all|agy|claude|codex] [--home dir] [--workspace dir] [--query text] [--limit n] [--offset n] | board [--workspace dir] [--status value] [--limit n] [--offset n] | context <task-id> [--workspace dir] [--budget n]';
export function reportProjection({workspace,audience='owner',language='en',limit=20,offset=0}={}){
  if(!['owner','agent'].includes(audience)||!['en','th'].includes(language))throw Error('INVALID_REPORT_PROFILE');
  const board=taskBoard({workspace,limit,offset});
  const title=language==='th'?'สถานะงาน (ข้อมูลรายงาน ไม่ใช่ผลตรวจรับใหม่)':'Task status (reported, not new acceptance)';
  const fields=audience==='agent'?board.rows:board.rows.map(({id,status,risk,nextStep,blockerCount,pendingApprovals})=>({id,status,risk,nextStep,blockerCount,pendingApprovals}));
  return {kind:'report-projection',audience,language,title,counts:board.counts,decisionIndex:board.decisionIndex,total:board.total,nextOffset:board.nextOffset,rows:fields,notice:board.notice};
}
function markdownReport(report){
  const th=report.language==='th',esc=v=>String(v??'—').replace(/[\r\n|<>]/g,' ');
  const labels=th?['งาน','สถานะ','ความเสี่ยง','ขั้นถัดไป','ปัญหาค้าง','รออนุมัติ']:['Task','Status','Risk','Next step','Blockers','Pending approvals'];
  const stateLabels=th?{active:'กำลังดำเนินงาน',paused:'พัก',finished:'ปิดตามรายงาน',cancelled:'ยกเลิก',superseded:'ถูกแทนที่',invalid:'ข้อมูลไม่ถูกต้อง',planned:'วางแผน'}:{};
  const lines=['<!-- ORASQILL_GENERATED_REPORT_V1 -->','# '+report.title,'',th?'ข้อมูลจากสถานะงานที่บันทึกไว้ ไม่ใช่การรับรองผลทดสอบใหม่':'Derived from recorded task state, not new validation.','',
    ...Object.entries(report.counts).map(([key,n])=>'- '+esc(stateLabels[key]??key)+': '+n),'',
    '| '+labels.join(' | ')+' |','| '+labels.map(()=>'---').join(' | ')+' |',
    ...report.rows.map(r=>'| '+[r.id,stateLabels[r.status]??r.status,r.risk,r.nextStep,r.blockerCount,r.pendingApprovals].map(esc).join(' | ')+' |'),
    '',(th?'ดัชนีมติ: ':'Decision index: ')+esc(report.decisionIndex),
    ...(report.nextOffset===null?[]:[(th?'ยังมีรายการถัดไป; offset: ':'More rows; offset: ')+report.nextOffset])];
  return lines.join('\n')+'\n';
}
function reportCommand(opts){
  const {format='json',write='no',...rest}=opts;
  if(!['json','markdown'].includes(format)||!['yes','no'].includes(write))throw Error('INVALID_REPORT_OUTPUT');
  const report=reportProjection(rest);
  if(write==='no')return format==='markdown'?markdownReport(report):report;
  if(format!=='markdown')throw Error('REPORT_WRITE_REQUIRES_MARKDOWN');
  const root=workspaceRoot(rest.workspace),mapping=readLayout(root);
  return withStateLock(root,()=>{
    const rel=report.audience==='agent'?mapping.paths.docs+'/ORASQILL_BOARD.md':mapping.paths.admin+'/ORASQILL_STATUS.md';
    const target=guardedPath(root,rel,{allowMissing:true});
    const previous=statMaybe(target);
    if(previous&&(previous.size>2*1024*1024||!readFileSync(target,'utf8').startsWith('<!-- ORASQILL_GENERATED_REPORT_V1 -->\n')))throw Error('REPORT_TARGET_NOT_OWNED');
    guardedPath(root,rel,{mkdir:true,allowMissing:true});
    atomic(target,markdownReport(reportProjection(rest)));
    return {written:rel,notice:'Generated projection only. Never commit private task reports automatically.'};
  });
}
export function benchmarkContext({workspace,id,budget=3000}={}){
  const root=workspaceRoot(workspace),packet=taskContext({workspace:root,id,budget});
  const dir=path.join(root,'.agent-workflow','state',id);
  const files=['task.json','plan.json','plan.md','handoff.md'];
  let bytes=0,readable=0;
  for(const name of files){
    const st=statMaybe(path.join(dir,name));
    if(st){if(!st.isFile()||st.isSymbolicLink())throw Error('UNSAFE_BENCHMARK_INPUT');bytes+=st.size;readable++;}
  }
  return {kind:'context-benchmark',taskId:id,rawCheckpointFiles:readable,rawCheckpointBytes:bytes,rawCheckpointTokensEstimate:estimateTokens(bytes),compactPacketBytes:Buffer.byteLength(JSON.stringify(packet)+'\n','utf8'),compactPacketTokensEstimate:packet.estimatedTokens,notice:'UTF-8 bytes/4 comparison of existing checkpoint files versus a compact projection; not actual provider usage or proof that raw files would all be loaded.'};
}
function routeContext({workspace,id,query,agent='all',home,budget=3000}={}){
  if(typeof query!=='string'||!query.trim())throw Error('EXPLICIT_DOMAIN_QUERY_REQUIRED');
  const root=workspaceRoot(workspace);
  const task=taskContext({workspace:root,id,budget});
  const mapping=readLayout(root);
  const refs=[...task.refs,mapping.paths.docs+'/README.md',mapping.paths.handoffs+'/README.md'];
  const skills=skillCatalog({workspace:root,home,agent,query,limit:5});
  const decisionHints=decisions(root,{query,limit:10});
  const packet={kind:'knowledge-route',task,refs:[...new Set(refs)],skillHints:skills.rows,moreSkills:skills.nextOffset!==null,decisionHints:decisionHints.rows,moreDecisionHints:decisionHints.nextOffset!==null,notice:'Hints only; load matching Accepted decisions and required upstream skills in actual runtime. No automatic selection, approval or execution.'};
  if(estimateTokens(Buffer.byteLength(JSON.stringify(packet)+'\n','utf8'))>budget)throw Error('CONTEXT_BUDGET_EXCEEDED: use task context and inspect hints separately');
  return packet;
}
export function runKnowledge(argv){
  const [action,...rest]=argv;
  if(!['catalog','board','context','layout','decisions','report','benchmark','route'].includes(action))throw Error(USAGE);
  const args=[...rest],id=['context','benchmark','route'].includes(action)?args.shift():undefined;
  const names=action==='catalog'?['workspace','home','agent','query','limit','offset']:action==='board'?['workspace','status','limit','offset']:['context','benchmark'].includes(action)?['workspace','budget']:action==='route'?['workspace','query','agent','home','budget']:action==='layout'?['workspace','apply','docs','admin','decisions','handoffs','questions','discussion']:action==='decisions'?['workspace','query','limit','offset']:['workspace','audience','language','limit','offset','format','write'];
  if(args.length%2)throw Error(USAGE);
  const opts={};
  for(let i=0;i<args.length;i+=2){
    const name=args[i].slice(2),value=args[i+1];
    if(!args[i].startsWith('--')||!names.includes(name)||own(opts,name)||!value||value.startsWith('--'))throw Error('INVALID_OPTION: '+args[i]);
    opts[name]=['limit','offset','budget'].includes(name)?Number(value):value;
  }
  if(action==='catalog')return skillCatalog(opts);
  if(action==='board')return taskBoard(opts);
  if(action==='context')return taskContext({...opts,id});
  if(action==='benchmark')return benchmarkContext({...opts,id});
  if(action==='route')return routeContext({...opts,id});
  const root=workspaceRoot(opts.workspace);
  if(action==='layout'){
    const {workspace,apply='no',...overrides}=opts;
    if(!['yes','no'].includes(apply))throw Error('APPLY_MUST_BE_yes_or_no');
    return apply==='yes'?withStateLock(root,()=>layout(root,{apply:true,overrides})):layout(root,{overrides});
  }
  if(action==='decisions')return decisions(root,opts);
  return reportCommand(opts);
}
if(isDirectRun(import.meta.url)){
  try{const result=runKnowledge(process.argv.slice(2));console.log(typeof result==='string'?result:JSON.stringify(result));}
  catch(e){console.error('KNOWLEDGE BLOCKED: '+e.message);process.exitCode=2;}
}
