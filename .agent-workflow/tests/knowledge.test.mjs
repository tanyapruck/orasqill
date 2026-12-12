import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {skillCatalog,taskBoard,taskContext,runKnowledge} from '../bin/knowledge.mjs';
import {auditSkills} from '../bin/skills-audit.mjs';
import {parseCommand} from '../bin/orasqill.mjs';

function fixture(t){
  const root=mkdtempSync(path.join(tmpdir(),'orasqill-knowledge-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const home=path.join(root,'home'),workspace=path.join(root,'workspace');
  mkdirSync(home);mkdirSync(path.join(workspace,'.agent-workflow','state'),{recursive:true});
  return {home,workspace};
}
function putSkill(base,dir,name,desc,body='BODY_DO_NOT_PRINT'){
  const target=path.join(base,dir,name);
  mkdirSync(target,{recursive:true});
  writeFileSync(path.join(target,'SKILL.md'),'---\nname: '+name+'\ndescription: '+desc+'\n---\n'+body);
}
function putTask(workspace,id,extra={},withPlan=true){
  const dir=path.join(workspace,'.agent-workflow','state',id);
  mkdirSync(dir,{recursive:true});
  const task={schemaVersion:1,repo:workspace,taskId:id,startBranch:'main',startHead:'a'.repeat(40),
    status:'active',risk:'STANDARD',owner:'owner-reported',goal:'Fix save persistence',allowed:['src/'],
    forbidden:['secrets/'],done:[],next:['S1'],checks:[],blockers:['verify writer idle'],notes:[],
    acceptance:['tests pass'],updatedAt:'2026-01-01T00:00:00Z',...extra};
  writeFileSync(path.join(dir,'task.json'),JSON.stringify(task));
  if(withPlan){
    const plan={schemaVersion:1,repo:workspace,taskId:id,startBranch:task.startBranch,startHead:task.startHead,status:'active',
      steps:[{id:'S1',status:'pending',text:'Validate change',evidence:null}],
      findings:[{id:'F1',status:'approval-required',description:'scope conflict'}],acceptance:['tests pass'],
      checks:[{acceptanceIds:['A1'],status:'pass'},{acceptanceIds:['A1'],status:'blocked'}]};
    writeFileSync(path.join(dir,'plan.json'),JSON.stringify(plan));
  }
  return dir;
}

test('catalog reuses discovery, groups exact content and flags same-name different bytes',t=>{
  const {home,workspace}=fixture(t);
  putSkill(home,'.codex/skills','save-helper','save fixture');
  putSkill(home,'.claude/skills','save-helper','save fixture');
  putSkill(workspace,'.agents/skills','save-helper','save fixture','OTHER_BODY');
  putSkill(home,'.codex/skills','unrelated','art fixture');
  const opts={home,workspace,query:'save',limit:1};
  const first=skillCatalog(opts),second=skillCatalog({...opts,offset:first.nextOffset});
  assert.equal(first.total,2);
  const all=[...first.rows,...second.rows];
  assert.ok(all.every(s=>s.conflict));
  assert.ok(all.some(s=>s.locations.some(l=>l.agent==='codex')&&s.locations.some(l=>l.agent==='claude')));
  assert.doesNotMatch(JSON.stringify(all),/BODY_DO_NOT_PRINT|OTHER_BODY/);
  assert.ok(all.every(s=>/^[0-9a-f]{64}$/.test(s.sha256)));
  assert.equal(auditSkills({home,workspace,agent:'codex'}).agents.codex.inventory,undefined);
  assert.throws(()=>skillCatalog({...opts,limit:51}),/INVALID_PAGE/);
});
test('empty and 260-task histories paginate without the legacy resume cap',t=>{
  const {workspace}=fixture(t);
  assert.equal(taskBoard({workspace}).total,0);
  for(let i=0;i<260;i++)putTask(workspace,'task-'+String(i).padStart(3,'0'),{status:i%2?'finished':'active'},false);
  const board=taskBoard({workspace,status:'active',limit:10});
  assert.equal(board.total,130);
  assert.equal(board.counts.finished,130);
  assert.equal(board.nextOffset,10);
  assert.equal(board.rows.length,10);
  assert.equal(taskBoard({workspace,status:'active',offset:120,limit:10}).nextOffset,null);
});
test('context preserves constraints and pending findings; blocks insufficient budgets',t=>{
  const {workspace}=fixture(t);
  const dir=putTask(workspace,'save-fix');
  const planFile=path.join(dir,'plan.json'),before=readFileSync(planFile);
  const context=taskContext({workspace,id:'save-fix'});
  assert.deepEqual(context.allowed,['src/']);
  assert.deepEqual(context.forbidden,['secrets/']);
  assert.deepEqual(context.blockers,['verify writer idle']);
  assert.equal(context.pendingFindings[0].id,'F1');
  assert.equal(context.acceptance[0].recordedStatus,'blocked');
  assert.equal(context.currentStep.id,'S1');
  assert.equal(context.planLocked,true);
  assert.equal(context.estimatedTokens,Math.ceil(Buffer.byteLength(JSON.stringify(context)+'\n','utf8')/4));
  assert.throws(()=>taskContext({workspace,id:'save-fix',budget:100}),/CONTEXT_BUDGET_EXCEEDED/);
  assert.deepEqual(readFileSync(planFile),before);
});
test('legacy handoff is visibly unplanned; malformed/mismatched state cannot be resumed from context',t=>{
  const {workspace}=fixture(t);
  putTask(workspace,'legacy',{},false);
  assert.equal(taskContext({workspace,id:'legacy'}).currentStep,null);
  assert.equal(taskContext({workspace,id:'legacy'}).planLocked,false);
  putTask(workspace,'mismatch',{repo:path.join(workspace,'other')});
  const dir=putTask(workspace,'broken');
  writeFileSync(path.join(dir,'plan.json'),'{');
  putTask(workspace,'missing-scope',{allowed:null});
  assert.equal(taskBoard({workspace}).counts.invalid,3);
  assert.throws(()=>taskContext({workspace,id:'missing-scope'}),/INVALID_TASK_CONSTRAINTS/);
  assert.throws(()=>taskContext({workspace,id:'mismatch'}),/TASK_IDENTITY_MISMATCH/);
  assert.throws(()=>taskContext({workspace,id:'../legacy'}),/INVALID_TASK_ID/);
  assert.throws(()=>taskContext({workspace,id:'broken'}));
});
test('facade supports knowledge and rejects unexpected options',()=>{
  assert.equal(parseCommand(['knowledge','board']).tool,'knowledge.mjs');
  assert.throws(()=>runKnowledge(['board','--unknown','x']),/INVALID_OPTION/);
  assert.throws(()=>runKnowledge(['board','--status','active','--status','finished']),/INVALID_OPTION/);
});
