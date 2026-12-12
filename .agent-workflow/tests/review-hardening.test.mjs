import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,rmSync,symlinkSync,truncateSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync,execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {runPlan} from '../bin/plan-ledger.mjs';
import {run as handoff} from '../bin/manual-handoff.mjs';
import {run as workflow,decisionCandidates} from '../bin/workflow-brief.mjs';
import {changeLease,requireLease,recoverLock,inspectLock,withStateLock,getLease} from '../bin/state-control.mjs';
import {executeValidation,evidenceStatus} from '../bin/evidence.mjs';
import {withCheckpoint} from '../bin/checkpoint-transaction.mjs';
import {contentManifest} from '../bin/content-manifest.mjs';
import {sameWorkspace} from '../bin/common.mjs';
import {runValidate} from '../bin/validate.mjs';
import {runHost} from '../bin/host-workflow.mjs';
const cli=fileURLToPath(new URL('../bin/orasqill.mjs',import.meta.url));
const tx=new URL('../bin/checkpoint-transaction.mjs',import.meta.url).href;
function fixture(t,git=false){
  const repo=realpathSync(mkdtempSync(path.join(tmpdir(),'orasqill-hardening-')));
  t.after(()=>rmSync(repo,{recursive:true,force:true}));
  const file=n=>path.join(repo,n),write=(n,s)=>{mkdirSync(path.dirname(file(n)),{recursive:true});writeFileSync(file(n),s);};
  write('src/main.js','const a=1;\n');write('test/config.txt','original');
  write('.gitignore','.agent-workflow/state/\n');
  mkdirSync(file('.agent-workflow'));
  if(git){
    execFileSync('git',['init','-q',repo]);
    execFileSync('git',['-C',repo,'add','.'],{stdio:'ignore'});
    execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','initial']);
  }
  const p=(...a)=>runPlan(a,repo), h=(...a)=>handoff(a,repo), w=(...a)=>workflow(a,repo);
  const state=n=>file('.agent-workflow/state/t1/'+n);
  const json=n=>JSON.parse(readFileSync(state(n),'utf8'));
  const start=(...a)=>p('start','t1','--goal','Fix target','--step','Implement','--accept','Checks pass','--allowed','src','--forbidden','test','--scope-verification','yes',...a);
  const invoke=(args,env={})=>spawnSync(process.execPath,[cli,...args],{cwd:repo,env:{...process.env,...env},encoding:'utf8',shell:false,timeout:20000});
  return {repo,file,write,p,h,w,state,json,start,invoke};
}
test('timeline follows verified receiver records, not audit baseline, and is compact',t=>{
  const f=fixture(t);f.start('--agent','Claude','--model','claude-opus-5-5','--effort','high','--primary-agent','Claude','--primary-runtime','claude-code','--primary-model','claude-opus-5-5','--primary-effort','high','--primary-approvalref','fixture');
  assert.match(f.w('begin').brief,/Current agent: Claude \| claude-opus-5-5 \| high/);
  assert.throws(()=>f.h('receive','t1','--agent','Codex','--model','gpt-6.2-sol','--effort','max','--writer-stopped','no','--approvalref','fixture'),/HANDOFF_REQUIRES/);
  f.h('receive','t1','--agent','Codex','--model','gpt-6.2-sol','--effort','max','--writer-stopped','yes','--approvalref','fixture');
  const brief=f.w('begin').brief;
  assert.match(brief,/Current agent: Codex \| gpt-6.2-sol \| max/);
  assert.match(brief,/Initial primary \(reported\): Claude/);
  const timeline=JSON.parse(f.h('timeline','t1')).timeline;
  assert.deepEqual(timeline.map(x=>[x.agent,x.model,x.effort]),[['Claude','claude-opus-5-5','high'],['Codex','gpt-6.2-sol','max']]);
  assert.equal(f.json('task.json').auditBaseline.agent,'Claude');
  assert.equal(f.json('plan.json').steps[0].status,'pending');
});
test('lease-required writes are fenced, but brief and timeline are readable',t=>{
  const f=fixture(t);f.start('--lease-required','yes');
  assert.match(f.w('begin').brief,/Current agent: UNKNOWN/);
  assert.equal(f.w('begin').structuralReady,false);
  assert.throws(()=>f.p('progress','t1','--step','S1','--evidence','blocked'),/LEASE_REQUIRED/);
  const a=changeLease(f.repo,'t1','acquire',{agent:'Claude',approvalRef:'fixture'});
  const n=changeLease(f.repo,'t1','recover',{agent:'Codex',epoch:a.epoch,writerStopped:'yes',approvalRef:'fixture'});
  assert.throws(()=>requireLease(f.repo,'t1',a.token),/LEASE_FENCE/);
  assert.equal(f.w('begin').fencing,'LEASE_FENCE');
  assert.equal(f.w('begin').structuralReady,false);
  const received=f.invoke(['handoff','receive','t1','--agent','Codex','--model','gpt-6.2-sol','--effort','max','--writer-stopped','yes','--approvalref','fixture'],{ORASQILL_LEASE_TOKEN:n.token});
  assert.equal(received.status,0,received.stderr);
  assert.match(f.w('begin').brief,/Current agent: Codex/);
});
test('host token file avoids stdout token disclosure',t=>{
  const f=fixture(t);f.start('--lease-required','yes');
  const privateDir=mkdtempSync(path.join(tmpdir(),'orasqill-token-fixture-'));t.after(()=>rmSync(privateDir,{recursive:true,force:true}));
  const tokenFile=path.join(privateDir,'lease.txt');
  const out=f.invoke(['lease','acquire','t1','--agent','A','--approvalref','fixture','--token-file',tokenFile]);
  assert.equal(out.status,0,out.stderr);assert.equal(JSON.parse(out.stdout).token,undefined);
  const token=readFileSync(tokenFile,'utf8').trim();assert.ok(token.length>32);assert.ok(!out.stdout.includes(token));
  const cmd=f.invoke(['plan','progress','t1','--step','S1','--evidence','worked'],{ORASQILL_LEASE_TOKEN:'',ORASQILL_LEASE_TOKEN_FILE:tokenFile});
  assert.equal(cmd.status,0,cmd.stderr);
});
test('transaction rollback restores checkpoint after exception and killed process',t=>{
  const f=fixture(t);f.start();
  const initial=readFileSync(f.state('task.json'),'utf8');
  assert.throws(()=>withCheckpoint(f.repo,'t1',()=>{writeFileSync(f.state('task.json'),'broken');throw Error('fixture interruption');}),/fixture interruption/);
  assert.equal(readFileSync(f.state('task.json'),'utf8'),initial);
  const script="import {withCheckpoint} from "+JSON.stringify(tx)+";import {writeFileSync} from 'node:fs';withCheckpoint("+JSON.stringify(f.repo)+",'t1',()=>{writeFileSync("+JSON.stringify(f.state('task.json'))+",'partial');process.exit(91);});";
  const proc=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:f.repo,encoding:'utf8'});
  assert.equal(proc.status,91);
  assert.equal(f.w('begin','t1').status,'RECOVERY_REQUIRED');
  const lock=inspectLock(f.repo);
  assert.ok(lock?.nonce);
  assert.throws(()=>f.p('progress','t1','--step','S1','--evidence','no'),/CHECKPOINT_WRITE_LOCKED/);
  recoverLock(f.repo,{nonce:lock.nonce,writerStopped:'yes',approvalRef:'fixture'});
  assert.equal(f.p('recover','t1','--writer-stopped','yes','--approvalref','fixture').status,'CHECKPOINT_RESTORED');
  assert.equal(readFileSync(f.state('task.json'),'utf8'),initial);
  assert.equal(f.w('begin').nextStep,'S1');
  assert.equal(existsSync(f.state('transaction.json')),false);
});
test('read-only begin diagnoses held writer lock; legacy task and blocked exit codes',t=>{
  const f=fixture(t);
  assert.equal(f.invoke(['begin']).status,3);
  f.h('start','legacy','--goal','Old task');
  assert.equal(f.w('begin','legacy').status,'LEGACY_TASK');
  f.start();
  withStateLock(f.repo,()=>{
    const b=f.w('begin','t1');
    assert.equal(b.lock,'PRESENT');assert.equal(b.structuralReady,false);
    assert.equal(f.invoke(['begin','t1']).status,3);
  });
  f.h('checkpoint','t1','--blocker','temporary quota');
  assert.equal(f.invoke(['begin','t1']).status,3);
  f.h('checkpoint','t1','--resolve-blocker','temporary quota','--reason','quota recovered');
  assert.equal(f.w('begin','t1').structuralReady,true);
  assert.equal(f.json('task.json').resolvedBlockers[0].value,'temporary quota');
});
test('approval binding rejects audit delegation and changed plan; scope blocks outside changes',t=>{
  const f=fixture(t,true);
  assert.throws(()=>f.start('--approvalref','fixture','--authorize','delegate:audit-by-worker'),/INVALID_APPROVAL_ACTION/);
  f.start('--approvalref','fixture');
  const saved=readFileSync(f.state('plan.json'),'utf8'),p=f.json('plan.json');p.steps[0].text='Different work';
  writeFileSync(f.state('plan.json'),JSON.stringify(p));
  assert.throws(()=>f.w('begin','t1'),/APPROVED_PLAN_CHANGED/);
  writeFileSync(f.state('plan.json'),saved);
  f.p('step','t1','--step','S1','--evidence','checked');
  f.p('check','t1','--status','pass','--accept','A1','--result','fixture pass');
  f.write('test/config.txt','out of scope');
  assert.match(f.w('gate','finish').reason,/OUT_OF_SCOPE_CHANGES/);
  assert.throws(()=>f.p('finish','t1'),/OUT_OF_SCOPE_CHANGES/);
  assert.throws(()=>decisionCandidates('| [0001](0001-core.md) | Core | Keep | Accepted (amended) | All |'),/DECISION_INDEX_REQUIRES_FULL_READ/);
});
test('bound Git evidence detects change outside write scope; non-Git dependencies explicit',t=>{
  for(const git of [true,false]){
    const f=fixture(t,git);f.start('--evidence-mode','bound');
    const e=executeValidation(f.repo,'t1',{acceptanceIds:['A1'],label:'fixture',command:'node',args:['-e','process.exit(0)'],approvalRef:'fixture',dependencies:git?[]:['test/config.txt']});
    assert.equal(e.status,'pass');assert.equal(evidenceStatus(f.repo,'t1',e.evidenceId).status,'fresh');
    f.write('test/config.txt','changed');
    assert.equal(evidenceStatus(f.repo,'t1',e.evidenceId).status,'stale');
  }
});

test('scope baseline unavailable refuses plan start without task or plan',t=>{
  const f=fixture(t,true);
  f.write('local.token','fixture-only; must not read');
  assert.throws(()=>f.start('--approvalref','fixture'),/SCOPE_VERIFICATION_UNAVAILABLE: SOURCE_FINGERPRINT_EXCLUDED/);
  assert.equal(existsSync(f.state('task.json')),false);
  assert.equal(existsSync(f.state('plan.json')),false);
  rmSync(f.file('local.token'));f.start('--approvalref','fixture');
  assert.equal(f.w('begin').structuralReady,true);
});
test('scope name-only classification allows excluded in-scope edits; outside blocks',t=>{
  const f=fixture(t,true);f.start();
  f.write('src/auth/token.ts','fixture code; not a secret');
  f.p('step','t1','--step','S1','--evidence','fixture');
  f.p('check','t1','--status','pass','--accept','A1','--result','fixture');
  assert.equal(f.w('gate','finish').structuralReady,true);
  f.write('local.token','out of scope fixture');
  assert.match(f.w('gate','finish').reason,/OUT_OF_SCOPE_CHANGES/);
  assert.throws(()=>f.p('finish','t1'),/OUT_OF_SCOPE_CHANGES/);
});
test('multi-field binding downgrade is rejected',t=>{
  const f=fixture(t,true);f.start();
  const task=f.json('task.json'),plan=f.json('plan.json');
  delete task.bindingVersion;delete plan.bindingVersion;delete plan.approvedPlanDigest;
  writeFileSync(f.state('task.json'),JSON.stringify(task));writeFileSync(f.state('plan.json'),JSON.stringify(plan));
  assert.throws(()=>f.w('begin','t1'),/APPROVAL_BINDING_MISSING/);
});
test('compact brief has typed flags, no duplicate prose and preserves critical constraints',t=>{
  const f=fixture(t);f.start();
  const normal=f.w('begin','t1'),r=f.w('begin','t1','--compact');
  assert.equal(r.readPolicy,'BRIEF_SUFFICIENT');assert.equal(r.brief.fullRecord,false);
  assert.equal(r.brief.approvalNeeded,false);assert.equal(r.brief.blocked,false);
  assert.deepEqual(r.brief.allowed,['src']);assert.deepEqual(r.brief.forbidden,['test']);
  assert.deepEqual(r.brief.next,['S1','Implement']);assert.deepEqual(r.brief.accept,['Checks pass']);
  assert.equal(r.authority,'REPORTED_ONLY');assert.equal(r.brief.records,undefined);
  assert.match(normal.brief,/Do not reopen plan\/handoff/);
  assert.ok(Buffer.byteLength(JSON.stringify(r))<Buffer.byteLength(JSON.stringify(normal)));
  f.p('progress','t1','--step','S1','--evidence','x'.repeat(180)+' critical');
  const truncated=f.w('begin','t1','--compact');
  assert.equal(truncated.brief.fullRecord,true);assert.equal(truncated.structuralReady,false);
  assert.ok(truncated.brief.records.length===2);assert.ok(truncated.brief.why.includes('intra-step progress'));
  f.p('step','t1','--step','S1','--evidence','fixture');
  assert.equal(f.w('begin','t1','--compact').brief.fullRecord,true);
  const high=fixture(t);high.start('--risk','HIGH_RISK');
  assert.equal(high.w('begin','t1','--compact').brief.fullRecord,true);
  assert.equal(high.w('begin','t1','--compact').structuralReady,false);
});
test('marker text in goal does not control machine gate',t=>{
  const f=fixture(t);f.p('start','t1','--goal','Test FULL_RECORD_REQUIRED text','--step','Implement','--accept','Pass','--allowed','src');
  assert.equal(f.w('begin','t1','--compact').readPolicy,'BRIEF_SUFFICIENT');
  assert.equal(f.w('gate','execute','t1').structuralReady,true);
});
test('forbidden-only scope and Windows path casing enforce exclusions',t=>{
  const f=fixture(t,true);
  f.p('start','t1','--goal','Fix target','--step','Implement','--accept','Pass','--forbidden',process.platform==='win32'?'TEST':'test','--scope-verification','yes');
  assert.equal(f.json('plan.json').scopeVerification.status,'captured');
  f.write('src/main.js','const a=2;');
  f.p('step','t1','--step','S1','--evidence','fixture');
  f.p('check','t1','--status','pass','--accept','A1','--result','fixture');
  assert.equal(f.w('gate','finish').structuralReady,true);
  f.write('test/config.txt','out of scope');
  assert.match(f.w('gate','finish').reason,/OUT_OF_SCOPE_CHANGES/);
  assert.throws(()=>f.p('finish','t1'),/OUT_OF_SCOPE_CHANGES/);
});
test('v2 binding detects deleted digest, baseline, marker or plan',t=>{
  const f=fixture(t,true);f.start();
  const file=f.state('plan.json'),raw=readFileSync(file,'utf8');
  for(const key of ['approvedPlanDigest','scopeBaseline','scopeVerification','bindingVersion']){
    const plan=JSON.parse(raw);delete plan[key];writeFileSync(file,JSON.stringify(plan));
    assert.throws(()=>f.w('begin','t1'),/APPROVAL_BINDING_MISSING/);
  }
  const changed=JSON.parse(raw);changed.scopeBaseline={'test/config.txt':'fake'};
  writeFileSync(file,JSON.stringify(changed));
  assert.throws(()=>f.w('begin','t1'),/APPROVED_PLAN_CHANGED/);
  rmSync(file);assert.throws(()=>f.w('begin','t1'),/APPROVAL_BINDING_MISSING/);
  writeFileSync(file,raw);assert.equal(f.w('begin','t1').structuralReady,true);
});
test('legacy receiver duplicates are suppressed and approval stays outside brief',t=>{
  const f=fixture(t);f.start('--agent','Claude','--model','opus','--effort','high');
  const receive=['receive','t1','--agent','Codex','--model','sol','--effort','max','--writer-stopped','yes','--approvalref','fixture-authorized-receiver'];
  f.h(...receive);f.h(...receive);
  const timeline=f.json('task.json').timeline;
  assert.equal(timeline.length,2);assert.equal(timeline[1].approvalRef,'fixture-authorized-receiver');assert.equal(timeline[1].writerStopped,true);
  assert.doesNotMatch(f.w('begin').brief,/fixture-authorized-receiver/);
  assert.equal(JSON.parse(f.h('timeline','t1')).timeline.length,2);
  f.h(...receive.slice(0,-1),'new-approval-ref');
  assert.equal(f.json('task.json').timeline.length,3);
});
test('two processes serialize writes and live journal reports in-progress',t=>{
  const f=fixture(t);f.start();
  withCheckpoint(f.repo,'t1',()=>{
    const r=f.invoke(['begin','t1']);assert.equal(r.status,3);assert.match(r.stdout,/CHECKPOINT_WRITE_IN_PROGRESS/);
    const gate=f.invoke(['gate','execute','t1']);assert.equal(gate.status,3);assert.match(gate.stdout,/CHECKPOINT_WRITE_IN_PROGRESS/);
    const w=f.invoke(['plan','progress','t1','--step','S1','--evidence','contending writer']);
    assert.equal(w.status,2);assert.match(w.stderr,/CHECKPOINT_WRITE_LOCKED/);
    assert.throws(()=>recoverLock(f.repo,{nonce:inspectLock(f.repo).nonce,writerStopped:'yes',approvalRef:'fixture'}),/LOCK_PROCESS_STILL_RUNNING/);
  });
  assert.equal(f.w('begin').structuralReady,true);
});
test('lease renew and transfer through CLI fence old tokens; expiry blocks writes',t=>{
  const f=fixture(t);f.start('--lease-required','yes');
  const a=changeLease(f.repo,'t1','acquire',{agent:'A',approvalRef:'fixture'});
  const renew=f.invoke(['lease','renew','t1','--ttl','60'],{ORASQILL_LEASE_TOKEN:a.token});
  assert.equal(renew.status,0,renew.stderr);
  const transfer=f.invoke(['lease','transfer','t1','--agent','B','--epoch',String(a.epoch),'--writer-stopped','yes','--approvalref','fixture','--print-token','yes'],{ORASQILL_LEASE_TOKEN:a.token});
  assert.equal(transfer.status,0,transfer.stderr);
  const n=JSON.parse(transfer.stdout);assert.throws(()=>requireLease(f.repo,'t1',a.token),/LEASE_FENCE/);
  requireLease(f.repo,'t1',n.token);
  const current=getLease(f.repo,'t1');current.expiresAt=Date.now()-1;writeFileSync(f.state('lease.json'),JSON.stringify(current));
  assert.throws(()=>requireLease(f.repo,'t1',n.token),/LEASE_EXPIRED/);
});
test('unleased overlapping writer blocked and token file must be outside workspace',t=>{
  const f=fixture(t);f.start('--lease-required','yes');
  const denied=f.invoke(['lease','acquire','t1','--agent','A','--approvalref','fixture','--token-file',f.file('lease.txt')]);
  assert.equal(denied.status,2);assert.match(denied.stderr,/TOKEN_FILE_MUST_BE_OUTSIDE_WORKSPACE/);
  assert.equal(existsSync(f.file('lease.txt')),false);
  changeLease(f.repo,'t1','acquire',{agent:'A',approvalRef:'fixture'});
  f.p('start','other','--goal','Other','--step','Work','--accept','Pass','--allowed',process.platform==='win32'?'SRC':'src');
  assert.throws(()=>f.p('progress','other','--step','S1','--evidence','conflict'),/RESOURCE_RESERVED_BY/);
});
test('token output rejects native directory aliases into the workspace but accepts an outside sibling',t=>{
  const f=fixture(t);f.start('--lease-required','yes');
  const outside=f.repo+'-outside';mkdirSync(outside);t.after(()=>rmSync(outside,{recursive:true,force:true}));
  const alias=path.join(outside,'inside');
  symlinkSync(f.file('src'),alias,process.platform==='win32'?'junction':'dir');
  const args=['lease','acquire','t1','--agent','A','--approvalref','fixture','--token-file'];
  for(const parent of [f.repo,f.file('src'),alias]){
    const denied=f.invoke([...args,path.join(parent,'private-lease.txt')]);
    assert.equal(denied.status,2,denied.stderr);
    assert.match(denied.stderr,/TOKEN_FILE_MUST_BE_OUTSIDE_WORKSPACE/);
    assert.equal(existsSync(path.join(parent,'private-lease.txt')),false);
    assert.equal(existsSync(f.state('lease.json')),false);
  }
  const tokenFile=path.join(outside,'private-lease.txt');
  const ok=f.invoke([...args,tokenFile]);
  assert.equal(ok.status,0,ok.stderr);assert.equal(JSON.parse(ok.stdout).token,undefined);
  assert.ok(existsSync(tokenFile));
});
test('excluded scope path and oversized fingerprint fail safely',t=>{
  const f=fixture(t,true);
  f.write('src/logs/test.txt','fixture');assert.throws(()=>contentManifest(f.repo,['src']),/EXCLUDED_SCOPE_PATH: src\/logs/);
  rmSync(f.file('src/logs'),{recursive:true});
  f.write('src/large.bin','x');truncateSync(f.file('src/large.bin'),128*1024*1024+1);
  assert.throws(()=>f.start(),/SCOPE_VERIFICATION_UNAVAILABLE/);
  assert.equal(existsSync(f.state('task.json')),false);
});
test('symlink fingerprint fails closed',t=>{
  const f=fixture(t,true);
  try{symlinkSync(f.file('test/config.txt'),f.file('src/link.txt'),'file');}catch(e){if(['EPERM','EACCES','ENOSYS'].includes(e.code)){t.skip('symlink unavailable');return;}throw e;}
  assert.throws(()=>f.start(),/SCOPE_VERIFICATION_UNAVAILABLE/);
});
test('file-count fingerprint limit cannot silently disable scope',t=>{
  const f=fixture(t,true);for(let i=0;i<1001;i++)f.write('src/many/'+i+'.txt','x');
  assert.throws(()=>f.start(),/SCOPE_VERIFICATION_UNAVAILABLE: SOURCE_FINGERPRINT_LIMIT/);
});
test('fenced validation releases repository lock and hides lease env from child',t=>{
  const f=fixture(t);f.start('--lease-required','yes');
  f.p('start','other','--goal','Other','--step','Work','--accept','Pass','--allowed','test');
  const lease=changeLease(f.repo,'t1','acquire',{agent:'A',approvalRef:'fixture'});
  const old=process.env.ORASQILL_LEASE_TOKEN;process.env.ORASQILL_LEASE_TOKEN=lease.token;
  try{
    const code="if(process.env.ORASQILL_LEASE_TOKEN||process.env.ORASQILL_LEASE_TOKEN_FILE)process.exit(9);const {spawnSync}=require('node:child_process');const r=spawnSync(process.execPath,["+JSON.stringify(cli)+",'plan','progress','other','--step','S1','--evidence','other scope'],{encoding:'utf8'});process.exit(r.status??8);";
    const ev=executeValidation(f.repo,'t1',{acceptanceIds:['A1'],label:'fixture',command:'node',args:['-e',code],approvalRef:'fixture'});
    assert.equal(ev.status,'pass');assert.equal(evidenceStatus(f.repo,'t1',ev.evidenceId).status,'fresh');
    assert.match(readFileSync(f.file('.agent-workflow/state/other/plan.json'),'utf8'),/other scope/);
    const tamper="const fs=require('node:fs');const p='.agent-workflow/state/t1/task.json';const j=JSON.parse(fs.readFileSync(p,'utf8'));j.notes.push('fixture changed checkpoint');fs.writeFileSync(p,JSON.stringify(j));";
    assert.throws(()=>executeValidation(f.repo,'t1',{acceptanceIds:['A1'],label:'fixture',command:'node',args:['-e',tamper],approvalRef:'fixture'}),/VALIDATION_CHECKPOINT_CHANGED/);
  }finally{if(old===undefined)delete process.env.ORASQILL_LEASE_TOKEN;else process.env.ORASQILL_LEASE_TOKEN=old;}
});

test('validate records command evidence and completes only the explicitly named next step',t=>{
  const f=fixture(t,true);f.start('--evidence-mode','bound');
  const invoke=(...a)=>runValidate(['run','t1','--accept','A1','--label','fixture','--approvalref','fixture','--record','yes','--step','S1','--',process.execPath,'-e',...a],f.repo);
  const fail=invoke('process.exit(7)');
  assert.equal(fail.status,'fail');assert.equal(fail.recorded,true);assert.equal(fail.step,null);
  assert.equal(f.json('plan.json').steps[0].status,'pending');
  assert.equal(f.json('plan.json').checks.at(-1).status,'fail');
  const pass=invoke('process.exit(0)');
  assert.equal(pass.status,'pass');assert.equal(pass.step,'S1');
  const plan=f.json('plan.json');assert.equal(plan.steps[0].status,'done');assert.equal(plan.steps[0].evidence,pass.evidenceId);
  assert.equal(plan.checks.at(-1).evidenceId,pass.evidenceId);assert.equal(plan.checks.at(-1).status,'pass');
  assert.equal(plan.status,'active');assert.equal(plan.review,null);
  assert.equal(evidenceStatus(f.repo,'t1',pass.evidenceId).status,'fresh');
  assert.throws(()=>invoke("require('node:fs').writeFileSync('unexpected.txt','x')"),/OUT_OF_PLAN_OR_ORDER/);
  assert.equal(existsSync(f.file('unexpected.txt')),false);
  f.write('src/main.js','const a=9;');assert.throws(()=>f.p('finish','t1'),/BOUND_EVIDENCE_STALE/);
});
test('combined validation honors the approval, blocker and scope gates before command execution',t=>{
  const f=fixture(t,true);f.start();
  const args=['run','t1','--accept','A1','--label','fixture','--approvalref','fixture','--record','yes','--step','S1','--','node','-e',"require('node:fs').writeFileSync('unexpected.txt','x')"];
  f.h('checkpoint','t1','--blocker','hold');
  assert.throws(()=>runValidate(args,f.repo),/BLOCKERS_RECORDED/);
  f.h('checkpoint','t1','--resolve-blocker','hold','--reason','resolved');
  f.write('test/config.txt','changed outside');
  assert.throws(()=>runValidate(args,f.repo),/OUT_OF_SCOPE_CHANGES/);
  assert.equal(existsSync(f.file('unexpected.txt')),false);
});
test('combined fenced validation keeps HIGH_RISK review and rejects stale writer',t=>{
  const f=fixture(t);f.start('--risk','HIGH_RISK','--lease-required','yes','--evidence-mode','bound');
  const a=changeLease(f.repo,'t1','acquire',{agent:'A',approvalRef:'fixture'});
  const n=changeLease(f.repo,'t1','recover',{agent:'B',epoch:a.epoch,writerStopped:'yes',approvalRef:'fixture'});
  const args=['validate','run','t1','--accept','A1','--label','fixture','--approvalref','fixture','--record','yes','--step','S1','--','node','-e','process.exit(0)'];
  const rejected=f.invoke(args,{ORASQILL_LEASE_TOKEN:a.token});
  assert.equal(rejected.status,2);assert.match(rejected.stderr,/LEASE_FENCE/);
  const ok=f.invoke(args,{ORASQILL_LEASE_TOKEN:n.token});assert.equal(ok.status,0,ok.stderr);
  assert.equal(JSON.parse(ok.stdout).recorded,true);
  assert.equal(f.json('plan.json').steps[0].status,'done');
  assert.equal(f.json('plan.json').review,null);
  assert.equal(f.json('plan.json').status,'active');
  const gate=f.invoke(['gate','finish','t1'],{ORASQILL_LEASE_TOKEN:n.token});
  assert.equal(gate.status,3);assert.match(gate.stdout,/INDEPENDENT_REVIEW_REQUIRED/);
});

function hostFixture(t,risk='STANDARD'){
  const f=fixture(t,true);
  f.p('start','t1','--goal','Fix target','--step','Implement','--step','Run tests','--accept','Checks pass','--allowed','src','--forbidden','test','--risk',risk,'--evidence-mode','bound','--lease-required','yes');
  const a=changeLease(f.repo,'t1','acquire',{agent:'A',approvalRef:'fixture'});
  const n=changeLease(f.repo,'t1','recover',{agent:'B',epoch:a.epoch,writerStopped:'yes',approvalRef:'fixture'});
  const env={ORASQILL_LEASE_TOKEN:n.token};
  const prepare=()=>f.invoke(['host','prepare','t1','--agent','B','--model','fixture-model','--effort','medium','--writer-stopped','yes','--approvalref','fixture'],env);
  const record=(receipt,code,extra=[])=>f.invoke(['host','record','t1','--receipt',receipt,'--step','S1','--validation-step','S2','--evidence','observed implementation','--accept','A1','--label','fixture tests','--approvalref','fixture','--worker-stopped','yes',...extra,'--','node','-e',code],env);
  return {...f,prepare,record,env,old:a.token};
}
test('host prepare supplies one compact receipt; record validates and commits both steps atomically',t=>{
  const f=hostFixture(t);
  const q=f.prepare();assert.equal(q.status,0,q.stderr);
  const r=JSON.parse(q.stdout);assert.equal(r.nextStep,'S1');assert.equal(r.readPolicy,'BRIEF_SUFFICIENT');assert.equal(r.epoch,2);
  assert.match(r.brief.agent,/B \| fixture-model \| medium/);
  f.write('src/main.js','const a=2;');
  const result=f.record(r.receipt,'process.exit(0)');assert.equal(result.status,0,result.stderr);
  const out=JSON.parse(result.stdout);assert.deepEqual(out.steps,['S1','S2']);
  const plan=f.json('plan.json');assert.deepEqual(plan.steps.map(s=>s.status),['done','done']);assert.equal(plan.status,'active');assert.equal(plan.review,null);
  assert.equal(evidenceStatus(f.repo,'t1',out.evidenceId).status,'fresh');
  assert.match(f.record(r.receipt,'process.exit(0)').stderr,/HOST_CHECKPOINT_CHANGED/);
});
test('host failed tests keep implementation and validation pending; check is recorded',t=>{
  const f=hostFixture(t),r=JSON.parse(f.prepare().stdout);
  f.write('src/main.js','const a=2;');
  const fail=f.record(r.receipt,'process.exit(1)');assert.equal(fail.status,1,fail.stderr);
  const plan=f.json('plan.json');assert.deepEqual(plan.steps.map(s=>s.status),['pending','pending']);assert.equal(plan.checks.at(-1).status,'fail');
  assert.match(f.record(r.receipt,'process.exit(0)').stderr,/HOST_CHECKPOINT_CHANGED/);
});
test('host refuses HIGH_RISK, stale checkpoint and source outside approved scope before test execution',t=>{
  const high=hostFixture(t,'HIGH_RISK');assert.match(high.prepare().stderr,/HOST_FULL_WORKFLOW_REQUIRED/);
  assert.equal(high.json('task.json').timeline,undefined);
  const f=hostFixture(t),r=JSON.parse(f.prepare().stdout);
  const q=f.invoke(['plan','progress','t1','--step','S1','--evidence','other checkpoint'],f.env);assert.equal(q.status,0,q.stderr);
  const code="require('node:fs').writeFileSync('unexpected.txt','x')";
  assert.match(f.record(r.receipt,code).stderr,/HOST_CHECKPOINT_CHANGED/);assert.equal(existsSync(f.file('unexpected.txt')),false);
  const n=JSON.parse(f.prepare().stdout);f.write('test/config.txt','outside');
  assert.match(f.record(n.receipt,code).stderr,/OUT_OF_SCOPE_CHANGES/);assert.equal(existsSync(f.file('unexpected.txt')),false);
});

test('workspace identity accepts native Windows path aliases and refuses distinct roots',t=>{
  const f=fixture(t,true),other=fixture(t,true);
  assert.equal(sameWorkspace(f.repo,other.repo),false);
  assert.equal(sameWorkspace(f.repo,'relative'),false);
  if(process.platform!=='win32')return;
  f.start('--evidence-mode','bound','--lease-required','yes');
  const alias=f.repo.replace(/^[a-z]:/i,m=>m[0]===m[0].toUpperCase()?m.toLowerCase():m.toUpperCase());
  assert.equal(sameWorkspace(alias,f.repo),true);
  for(const n of ['task.json','plan.json']){
    const j=f.json(n);j.repo=alias;writeFileSync(f.state(n),JSON.stringify(j));
  }
  const a=changeLease(f.repo,'t1','acquire',{agent:'B',approvalRef:'fixture'});
  const env={ORASQILL_LEASE_TOKEN:a.token};
  const begin=f.invoke(['begin','t1','--compact'],env);assert.equal(begin.status,0,begin.stderr);
  const val=f.invoke(['validate','run','t1','--accept','A1','--label','tests','--approvalref','fixture','--record','yes','--step','S1','--','node','-e','process.exit(0)'],env);
  assert.equal(val.status,0,val.stderr);
});
test('bound scope exclusions refuse plan start before durable task creation',t=>{
  const f=fixture(t,true);
  f.write('src/components/SecretField.tsx','fixture');
  execFileSync('git',['-C',f.repo,'add','src/components/SecretField.tsx'],{stdio:'ignore'});
  execFileSync('git',['-C',f.repo,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','tracked fixture']);
  assert.throws(()=>f.start('--evidence-mode','bound'),/BOUND_EVIDENCE_UNAVAILABLE: EXCLUDED_SCOPE_PATH/);
  assert.equal(existsSync(f.state('task.json')),false);
  assert.equal(existsSync(f.state('plan.json')),false);
  f.start(); // reported evidence still supports this declared path scope
  assert.equal(f.w('begin').structuralReady,true);
});
test('bound dirty excluded paths and mid-task excluded files block preflight',t=>{
  const f=fixture(t,true);
  f.write('local.token','fixture');
  assert.throws(()=>f.start('--evidence-mode','bound'),/BOUND_EVIDENCE_UNAVAILABLE: SOURCE_FINGERPRINT_EXCLUDED/);
  const h=hostFixture(t);
  h.write('src/auth/token.ts','fixture');
  assert.match(h.prepare().stderr,/BOUND_EVIDENCE_UNAVAILABLE: EXCLUDED_SCOPE_PATH/);
  assert.equal(h.json('task.json').timeline,undefined);
  const other=hostFixture(t);const r=JSON.parse(other.prepare().stdout);
  other.write('src/auth/token.ts','fixture');
  const blocked=other.record(r.receipt,"require('node:fs').writeFileSync('unexpected.txt','x')");
  assert.equal(blocked.status,2);assert.match(blocked.stderr,/BOUND_EVIDENCE_UNAVAILABLE/);
  assert.equal(existsSync(other.file('unexpected.txt')),false);
});
test('full record required identifies next action and completed steps lead to validation',t=>{
  const f=fixture(t);f.start('--risk','HIGH_RISK');
  const q=f.w('begin','t1','--compact');
  assert.equal(q.status,'FULL_RECORD_REQUIRED');assert.equal(q.nextStep,'S1');
  assert.equal(q.readPolicy,'FULL_RECORD_REQUIRED');assert.equal(q.nextAction,'READ_FULL_RECORD_THEN_VERIFY');
  assert.equal(q.structuralReady,false);
  f.p('step','t1','--step','S1','--evidence','fixture');
  const r=f.invoke(['begin','t1','--compact']);assert.equal(r.status,3,r.stderr);
  const v=JSON.parse(r.stdout);assert.equal(v.status,'VALIDATION_REQUIRED');assert.equal(v.nextStep,null);
  assert.equal(v.readPolicy,'FULL_RECORD_REQUIRED');
});
test('combined validation rolls back a completed step when recording the check throws',t=>{
  const f=fixture(t,true);f.start('--evidence-mode','bound');
  const names=['task.json','plan.json','plan.md','handoff.md'],before=names.map(n=>readFileSync(f.state(n),'utf8'));
  // Valid label length, but the suffix added to the check exceeds the ledger text limit.
  assert.throws(()=>runValidate(['run','t1','--accept','A1','--label','x'.repeat(4000),'--approvalref','fixture','--record','yes','--step','S1','--','node','-e','process.exit(0)'],f.repo),/invalid option or value: --result/);
  assert.deepEqual(names.map(n=>readFileSync(f.state(n),'utf8')),before);
  assert.equal(f.json('plan.json').steps[0].status,'pending');assert.equal(f.json('plan.json').checks.length,0);
});
test('host atomic record rolls back both steps and check after a ledger failure',t=>{
  const f=hostFixture(t),q=f.prepare();assert.equal(q.status,0,q.stderr);
  const r=JSON.parse(q.stdout);f.write('src/main.js','const a=2;');
  const names=['task.json','plan.json','plan.md','handoff.md'],before=names.map(n=>readFileSync(f.state(n),'utf8'));
  const result=f.invoke(['host','record','t1','--receipt',r.receipt,'--step','S1','--validation-step','S2','--evidence','observed implementation','--accept','A1','--label','x'.repeat(4000),'--approvalref','fixture','--worker-stopped','yes','--','node','-e','process.exit(0)'],f.env);
  assert.equal(result.status,2);assert.match(result.stderr,/invalid option or value: --result/);
  assert.deepEqual(names.map(n=>readFileSync(f.state(n),'utf8')),before);
});
test('host test command that changes source records blocked and leaves both steps pending',t=>{
  const f=hostFixture(t),q=f.prepare();assert.equal(q.status,0,q.stderr);
  const r=JSON.parse(q.stdout);
  const result=f.record(r.receipt,"require('node:fs').writeFileSync('src/main.js','const a=9;')");
  assert.equal(result.status,1,result.stderr);
  assert.equal(JSON.parse(result.stdout).status,'blocked');
  const p=f.json('plan.json');assert.deepEqual(p.steps.map(s=>s.status),['pending','pending']);assert.equal(p.checks.at(-1).status,'blocked');
});
test('approval-required finding blocks host prepare and combined test execution',t=>{
  const f=hostFixture(t),q=f.invoke(['plan','finding','t1','--description','new scope','--impact','change','--reason','required','--necessary','yes'],f.env);
  assert.equal(q.status,0,q.stderr);assert.match(f.prepare().stderr,/HOST_FULL_WORKFLOW_REQUIRED/);
  const result=f.invoke(['validate','run','t1','--accept','A1','--label','tests','--approvalref','fixture','--record','yes','--step','S1','--','node','-e',"require('node:fs').writeFileSync('unexpected.txt','x')"],f.env);
  assert.equal(result.status,2);assert.match(result.stderr,/APPROVAL_REQUIRED/);assert.equal(existsSync(f.file('unexpected.txt')),false);
});

test('ordinary reported plan uses pre-upgrade manual scope, no mandatory lease or whole-tree hash',t=>{
  const f=fixture(t,true);
  for(let i=0;i<1001;i++)f.write('src/many/'+i+'.txt','fixture');
  f.p('start','t1','--goal','Fix target','--step','Implement','--accept','Pass','--allowed','src','--forbidden','test');
  assert.equal(f.json('task.json').leaseRequired,undefined);
  assert.equal(f.json('plan.json').scopeVerification.status,'manual');
  assert.equal(f.w('begin','t1','--compact').manualScopeReviewRequired,true);
  f.p('step','t1','--step','S1','--evidence','fixture');
  f.p('check','t1','--status','pass','--accept','A1','--result','fixture');
  const gate=f.w('gate','finish','t1');
  assert.equal(gate.manualScopeReviewRequired,true);
  assert.equal(gate.scope,'UNVERIFIED_SCOPE');
  assert.match(readFileSync(f.state('plan.md'),'utf8'),/Manual diff review required/);
});
test('same writer can resume a released lease using existing approval without changing the plan',t=>{
  const f=fixture(t);f.start('--lease-required','yes');
  const a=changeLease(f.repo,'t1','acquire',{agent:'Primary',approvalRef:'original owner approval'});
  const env={ORASQILL_LEASE_TOKEN:a.token};
  assert.equal(f.invoke(['lease','release','t1'],env).status,0);
  const before=readFileSync(f.state('plan.json'),'utf8');
  const r=f.w('begin','t1','--compact');
  assert.equal(r.status,'LEASE_RELEASED');
  assert.equal(r.nextStep,'S1');
  assert.equal(r.nextAction,'REACQUIRE_ORIGINAL_WRITER_WITH_EXISTING_APPROVAL');
  const n=changeLease(f.repo,'t1','acquire',{agent:'Primary',approvalRef:'original owner approval'});
  assert.equal(n.epoch,a.epoch+1);
  assert.throws(()=>requireLease(f.repo,'t1',a.token),/LEASE_FENCE/);
  assert.equal(readFileSync(f.state('plan.json'),'utf8'),before);
  assert.equal(f.invoke(['plan','progress','t1','--step','S1','--evidence','continued'],{ORASQILL_LEASE_TOKEN:n.token}).status,0);
});
