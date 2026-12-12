import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,realpathSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runPlan} from '../bin/plan-ledger.mjs';
import {run as workflow,decisionCandidates,evidenceRows,compareTrials} from '../bin/workflow-brief.mjs';
import {parseCommand} from '../bin/orasqill.mjs';

function setup(t){
  const repo=realpathSync(mkdtempSync(path.join(tmpdir(),'orasqill-brief-')));
  t.after(()=>rmSync(repo,{recursive:true,force:true}));
  const write=(name,text)=>{const f=path.join(repo,name);mkdirSync(path.dirname(f),{recursive:true});writeFileSync(f,text);};
  execFileSync('git',['init','-q',repo]);
  write('.gitignore','.agent-workflow/state/\n');
  write('src/Widget.js','export const Widget=1;\n');
  write('src/main.js',"import {Widget} from './Widget.js';\n");
  write('docs/decisions/README.md','| ID | Area | Decision | Status | Applies to |\n| [0001](0001-core.md) | Core | Keep authority | Accepted | All |\n| [0002](0002-save.md) | Save | Save compatibility | Accepted | src/save |\n| [0003](0003-old.md) | Old | Retired | Superseded | src |\n');
  execFileSync('git',['-C',repo,'add','.']);
  execFileSync('git',['-C',repo,'-c','user.email=test@example.invalid','-c','user.name=Test','commit','-qm','initial']);
  mkdirSync(path.join(repo,'.agent-workflow'),{recursive:true});
  const plan=(...a)=>runPlan(a,repo), w=(...a)=>workflow(a,repo);
  const file=n=>path.join(repo,'.agent-workflow/state/t1',n);
  const read=n=>readFileSync(file(n),'utf8');
  const start=(...a)=>plan('start','t1','--goal','Fix Widget','--step','Implement target','--step','Validate target','--accept','Works','--allowed','src','--forbidden','secrets',...a);
  return {repo,write,plan,w,file,read,start};
}

test('facade preserves old commands and routes compact helpers',()=>{
  for(const cmd of ['begin','gate','context','decisions','impact','evidence','diagnose','benchmark'])
    assert.equal(parseCommand([cmd]).tool,'workflow-brief.mjs');
  assert.equal(parseCommand(['skills','resolve','save']).tool,'workflow-brief.mjs');
  assert.equal(parseCommand(['skills','audit']).tool,'skills-audit.mjs');
});

test('begin without a task returns plan required; an existing task resumes read-only',t=>{
  const f=setup(t);
  assert.equal(f.w('begin').status,'PLAN_REQUIRED');
  f.start();
  const before=['task.json','plan.json','handoff.md','plan.md'].map(f.read);
  const b=f.w('begin');
  assert.equal(b.taskId,'t1');assert.equal(b.nextStep,'S1');
  assert.match(b.brief,/forbidden secrets/);
  assert.deepEqual(['task.json','plan.json','handoff.md','plan.md'].map(f.read),before);
  assert.throws(()=>f.w('begin','other'),/NO_HANDOFF/);
});

test('approval envelope records exact authorized targets without granting audit authority',t=>{
  const f=setup(t);
  assert.throws(()=>f.start('--authorize','merge:repo/pr/1'),/APPROVAL_REFERENCE_REQUIRED/);
  assert.throws(()=>f.start('--approvalref','owner message','--authorize','audit:any'),/INVALID_APPROVAL_ACTION/);
  assert.equal(existsSync(f.file('task.json')),false);
  f.start('--approvalref','owner message','--authorize','merge:repo/pr/1');
  const state=JSON.parse(f.read('task.json'));
  assert.deepEqual(state.approvalEnvelope,{reference:'owner message',actions:['merge:repo/pr/1']});
  assert.match(f.w('begin').brief,/merge:repo\/pr\/1/);
  assert.equal(f.w('gate','audit','t1').structuralReady,false);
  assert.equal(f.w('gate','audit','t1').baseline,'UNKNOWN');
});

test('progress survives a fresh resume without completing or recreating a step',t=>{
  const f=setup(t);f.start();
  f.plan('progress','t1','--step','S1','--evidence','Widget edited; next inspect tests');
  assert.match(f.w('begin','t1').brief,/Widget edited; next inspect tests/);
  assert.equal(JSON.parse(f.read('plan.json')).steps[0].status,'pending');
  assert.match(f.read('plan.md'),/Intra-step progress/);
  assert.throws(()=>f.plan('progress','t1','--step','S2','--evidence','skip'),/OUT_OF_PLAN_OR_ORDER/);
  f.plan('step','t1','--step','S1','--evidence','checked');
  assert.equal(f.w('begin').nextStep,'S2');
});

test('required finding blocks execute and progress; long context requires full record',t=>{
  const f=setup(t);f.start();
  f.plan('progress','t1','--step','S1','--evidence','x'.repeat(200));
  assert.equal(f.w('gate','execute').status,'FULL_RECORD_REQUIRED');
  f.plan('finding','t1','--description','outside scope','--impact','required','--reason','missing API','--necessary','yes');
  assert.equal(f.w('gate','execute').status,'APPROVAL_REQUIRED');
  assert.throws(()=>f.plan('progress','t1','--step','S1','--evidence','work'),/APPROVAL_REQUIRED/);
});

test('delta only reuses unchanged same-session context and retains constraints',t=>{
  const f=setup(t);f.start();
  const a=f.w('context','t1');assert.equal(a.mode,'full');assert.match(a.receipt,/^[a-f0-9]{64}$/);
  assert.equal(f.w('context','--delta','t1','--since',a.receipt).mode,'full');
  const b=f.w('context','--delta','t1','--since',a.receipt,'--same-session','yes');
  assert.equal(b.mode,'delta');assert.match(b.brief,/forbidden secrets/);assert.match(b.brief,/Acceptance:/);assert.match(b.brief,/Blockers:/);
  f.write('src/Widget.js','export const Widget=2;\n');
  assert.equal(f.w('context','--delta','t1','--since',a.receipt,'--same-session','yes').mode,'full');
  const c=f.w('context','t1');
  f.write('src/Widget.js','export const Widget=3;\n');
  assert.equal(f.w('context','--delta','t1','--since',c.receipt,'--same-session','yes').mode,'full');
});

test('latest evidence overrides older passes and repeated failures stay advisory',t=>{
  const f=setup(t);f.start();
  f.plan('check','t1','--status','pass','--accept','A1','--result','initial pass');
  for(let i=0;i<2;i++)f.plan('check','t1','--status','fail','--accept','A1','--result','Widget failed');
  const r=f.w('evidence','brief');
  assert.equal(r.rows[0].status,'fail');assert.equal(r.allReportedPass,false);assert.equal(r.fullRecordRequired,true);
  assert.equal(f.w('diagnose').repeatedReportedFailures[0].count,2);
  assert.equal(f.w('gate','finish').structuralReady,false);
  assert.throws(()=>evidenceRows({acceptance:['a'],checks:[{status:'pass',acceptanceIds:['A9'],result:'wrong'}]}),/INVALID_ACCEPTANCE_ID/);
});

test('HIGH_RISK completion still requires independent review and verified authority',t=>{
  const f=setup(t);f.start('--risk','HIGH_RISK','--owner','writer');
  f.plan('step','t1','--step','S1','--evidence','observed');
  f.plan('step','t1','--step','S2','--evidence','observed');
  f.plan('check','t1','--status','pass','--accept','A1','--result','tests passed');
  assert.equal(f.w('gate','finish').structuralReady,false);
  assert.match(f.w('gate','finish').reason,/INDEPENDENT_REVIEW_REQUIRED/);
  assert.equal(f.w('gate','audit').independenceRequired,true);
  assert.throws(()=>f.plan('finish','t1'),/INDEPENDENT_REVIEW_REQUIRED/);
});

test('decision ranking never drops accepted candidates; impact includes reference hints',t=>{
  const f=setup(t);
  const r=f.w('decisions','resolve','save');assert.deepEqual(r.candidates.map(x=>x.id),['0002','0001']);
  assert.throws(()=>decisionCandidates('| [0001](../private.md) | Core | Rule | Accepted | All |'),/DECISION_INDEX_REQUIRES_FULL_READ/);
  f.write('src/Widget.js','export const Widget=2;\n');
  const impact=f.w('impact');assert.ok(impact.changed.includes('src/Widget.js'));
  assert.ok(impact.callers.some(x=>x.candidates.includes('src/main.js')));
});

test('skill resolution is discovery only and does not drop required coding skill',t=>{
  const f=setup(t),home=path.join(f.repo,'fake-home');
  f.write('fake-home/.codex/skills/karpathy-guidelines/SKILL.md','---\nname: karpathy-guidelines\ndescription: Required coding guidance\n---\nBody\n');
  f.write('fake-home/.codex/skills/widget/SKILL.md','---\nname: widget\ndescription: Widget work\n---\nBody\n');
  const r=f.w('skills','resolve','widget','--agent','codex','--home',home);
  assert.ok(r.candidates.some(x=>x.name==='karpathy-guidelines'));
  assert.ok(r.candidates.some(x=>x.name==='widget'));
  assert.match(r.notice,/Discovery only/);
});

test('benchmark distinguishes byte savings from real observed token comparison',t=>{
  const f=setup(t);f.start();
  const b=f.w('benchmark');assert.ok(b.fullRecordBytes>0&&b.briefBytes>0);assert.match(b.notice,/not provider tokens/);
  const baseline={tokens:1000,approvals:1,interventions:1,planRecreations:1,violations:0,wallMs:1000,success:true,recovered:true};
  const candidate={...baseline,tokens:900,interventions:0,planRecreations:0};
  const r=compareTrials({scenario:'resume',model:'same',effort:'same',equivalent:true,baseline,candidate});
  assert.equal(r.tokenChangePct,-10);assert.equal(r.qualityNotWorse,true);
  assert.throws(()=>compareTrials({scenario:'resume',model:'same',effort:'same',baseline,candidate}),/EQUIVALENT_TRIALS_REQUIRED/);
});
