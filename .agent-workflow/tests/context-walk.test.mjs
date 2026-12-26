import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,rmSync,symlinkSync,existsSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {walkContext} from '../bin/context-walk.mjs';
import {runKnowledge} from '../bin/knowledge.mjs';

const source=fileURLToPath(new URL('../../',import.meta.url));
const facade=path.join(source,'.agent-workflow/bin/orasqill.mjs');
function fixture(t){
  const workspace=mkdtempSync(path.join(tmpdir(),'orasqill-walk-'));
  t.after(()=>rmSync(workspace,{recursive:true,force:true}));
  mkdirSync(path.join(workspace,'docs'));
  const put=(file,data)=>writeFileSync(path.join(workspace,file),data);
  put('AGENTS.md','# Entry\nUNPRINTABLE_ENTRY_BODY\n');
  put('docs/rules.md','<a id="scope-save"></a>\nUNPRINTABLE_RULE_BODY\n');
  const config={schemaVersion:1,entry:'AGENTS.md',routes:[
    {topic:'save',refs:['docs/rules.md#scope-save']},
    {topic:'art',refs:['docs/art.md']}
  ]};
  put('docs/art.md','UNPRINTABLE_OTHER_BODY\n');
  const write=()=>put('docs/routes.json',JSON.stringify(config));
  write();
  return {workspace,put,config,write,opts:{workspace,map:'docs/routes.json'}};
}
test('normal facade walks uninitialized workspace without writes or body output',t=>{
  const {workspace,opts}=fixture(t);
  const snapshot=()=>Object.fromEntries(['AGENTS.md','docs/rules.md','docs/art.md','docs/routes.json'].map(file=>[file,readFileSync(path.join(workspace,file),'utf8')]));
  const before=snapshot(),rootBefore=readdirSync(workspace).sort(),docsBefore=readdirSync(path.join(workspace,'docs')).sort();
  const proc=spawnSync(process.execPath,[facade,'knowledge','walk','--workspace',workspace,'--map',opts.map,'--topic','save'],{encoding:'utf8'});
  assert.equal(proc.status,0,proc.stderr);
  const result=JSON.parse(proc.stdout);
  assert.equal(result.kind,'context-walk');
  assert.equal(result.readOnly,true);
  assert.equal(result.routesChecked,1);
  assert.equal(result.targetsChecked,2);
  assert.deepEqual(result.refs,['AGENTS.md','docs/rules.md#scope-save']);
  assert.doesNotMatch(proc.stdout,/UNPRINTABLE/);
  assert.deepEqual(snapshot(),before);
  assert.deepEqual(readdirSync(workspace).sort(),rootBefore);
  assert.deepEqual(readdirSync(path.join(workspace,'docs')).sort(),docsBefore);
  assert.equal(existsSync(path.join(workspace,'.agent-workflow')),false);
});
test('one topic opens only its declared refs; checking all fails on absent destination',t=>{
  const {opts,config,write}=fixture(t);
  config.routes[1].refs=['docs/missing.md'];write();
  assert.equal(walkContext({...opts,topic:'save'}).targetsChecked,2);
  assert.throws(()=>walkContext(opts),/MISSING_PATH/);
  assert.throws(()=>walkContext({...opts,topic:'unknown'}),/UNKNOWN_CONTEXT_TOPIC/);
  config.routes[1].refs=['docs/art.md'];write();
  const all=walkContext(opts);
  assert.equal(all.routesChecked,2);
  assert.equal(all.targetsChecked,3);
  assert.equal(all.refs,undefined);
});
test('schema is explicit, bounded and deterministic; no inferred topic or unknown fields',t=>{
  const {opts,config,write}=fixture(t);
  config.routes[1].topic='save';write();
  assert.throws(()=>walkContext(opts),/INVALID_CONTEXT_ROUTE/);
  config.routes[1].topic='art';config.routes[0].unexpected='extra';write();
  assert.throws(()=>walkContext(opts),/INVALID_CONTEXT_ROUTE/);
  delete config.routes[0].unexpected;
  config.routes[0].refs=Array.from({length:9},(_,i)=>'docs/file'+i+'.md');write();
  assert.throws(()=>walkContext(opts),/INVALID_CONTEXT_ROUTE/);
  assert.throws(()=>walkContext({workspace:opts.workspace}),/EXPLICIT_CONTEXT_MAP_REQUIRED/);
  assert.throws(()=>runKnowledge(['walk','--workspace',opts.workspace,'--map',opts.map,'--apply','yes']),/INVALID_OPTION/);
});
test('path escape, caches, sensitive paths and symlinked paths fail closed',t=>{
  const {workspace,opts,config,write,put}=fixture(t);
  put('.env','DO_NOT_READ');
  for(const bad of ['../outside.md','.env','.git/config','docs/../AGENTS.md','https://example.test/source']){
    config.routes[0].refs=[bad];write();
    assert.throws(()=>walkContext({...opts,topic:'save'}),/UNSAFE_RELATIVE_PATH|EXCLUDED_CONTENT_PATH/);
  }
  const target=path.join(workspace,'docs');
  const alias=path.join(workspace,'alias');
  try{symlinkSync(target,alias,process.platform==='win32'?'junction':'dir');}
  catch(e){if(e.code==='EPERM'||e.code==='EACCES')return;throw e;}
  config.routes[0].refs=['alias/rules.md'];write();
  assert.throws(()=>walkContext({...opts,topic:'save'}),/UNSAFE_PATH/);
});
test('anchors use unique explicit IDs, not fenced examples, comments or implicit headings',t=>{
  const {opts,put}=fixture(t);
  for(const text of [
    '# scope-save\n',
    '~~~html\n<a id="scope-save"></a>\n~~~\n',
    '<!--\n<a id="scope-save"></a>\n-->\n',
    '<!-- first --> <!-- second\n<a id="scope-save"></a>\n-->\n',
    '<a id="scope-save"></a>\n<a id="scope-save"></a>\n'
  ]){
    put('docs/rules.md',text);
    assert.throws(()=>walkContext({...opts,topic:'save'}),/CONTEXT_ANCHOR_MISSING_OR_DUPLICATE/);
  }
  put('docs/rules.md',"<a id='scope-save'></a>\n~~~\n<a id='scope-save'></a>\n~~~\n");
  assert.equal(walkContext({...opts,topic:'save'}).targetsChecked,2);
  put('docs/rules.md','x'.repeat(1024*1024+1));
  assert.throws(()=>walkContext({...opts,topic:'save'}),/CONTEXT_ANCHOR_FILE_TOO_LARGE/);
});
test('invalid selected destination gives nonzero CLI result',t=>{
  const {workspace,opts,config,write}=fixture(t);
  config.routes[0].refs=['docs/rules.md#bad'];write();
  const proc=spawnSync(process.execPath,[facade,'knowledge','walk','--workspace',workspace,'--map',opts.map,'--topic','save'],{encoding:'utf8'});
  assert.equal(proc.status,2);
  assert.match(proc.stderr,/CONTEXT_ANCHOR_MISSING_OR_DUPLICATE/);
  assert.doesNotMatch(proc.stderr,/UNPRINTABLE/);
});
test('Lite single-file installation works for either client without runtime state',t=>{
  const {workspace}=fixture(t);
  const installed=[];
  for(const client of ['.agents','.claude']){
    const rel=path.join(client,'skills','orasqill-lite','SKILL.md');
    mkdirSync(path.dirname(path.join(workspace,rel)),{recursive:true});
    copyFileSync(path.join(source,rel),path.join(workspace,rel));
    installed.push(readFileSync(path.join(workspace,rel),'utf8'));
  }
  assert.equal(installed[0],installed[1]);
  assert.match(installed[0],/disable-model-invocation: true/);
  assert.match(installed[0],/Skip for routine solo work and assigned workers/);
  assert.match(installed[0],/does not replace active checkpoints/);
  assert.equal(existsSync(path.join(workspace,'.agent-workflow')),false);
});
