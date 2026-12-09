'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {AceEngine}=require('../src/engine.cjs');
const {createDiagnostics}=require('../src/diagnostics.cjs');

const disconnect=()=>new TypeError('fetch failed',{cause:Object.assign(new Error('private data'),{code:'UND_ERR_SOCKET'})});

test('a known managed process crash is distinct from a local connection loss',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'fq-ace-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const engine=new AceEngine(dir),diagnostics=createDiagnostics(dir);
 const fetch=t.mock.method(globalThis,'fetch',async()=>{throw disconnect()});
 await assert.rejects(engine.status('job'),error=>{
  diagnostics.add('generation_engine',error);
  assert.match(error.message,/Lost connection to the local ACE-Step engine/);
  assert.doesNotMatch(error.message,/private data/);
  return error.code==='ACE_LOCAL_CONNECTION';
 });
 engine.child={exitCode:-1073741819,signalCode:null};
 await assert.rejects(engine.status('job'),error=>{
  diagnostics.add('generation_engine',error);
  assert.match(error.message,/ACE-Step stopped unexpectedly \(0xC0000005\)/);
  assert.doesNotMatch(error.message,/private data/);
  return error.code==='ACE_PROCESS_EXIT';
 });
 assert.equal(fetch.mock.callCount(),2);
 const report=diagnostics.report();
 assert.doesNotMatch(report,/private data|0xC0000005/);
 assert.deepEqual(JSON.parse(report).events.map(row=>row.reason),['engine_connection','engine_exit']);
});

test('the same local failure is actionable if audio breaks after headers',async t=>{
 const engine=new AceEngine('.');
 const broken=new TypeError('terminated',{cause:Object.assign(new Error('private data'),{code:'UND_ERR_SOCKET'})});
 t.mock.method(globalThis,'fetch',async()=>({ok:true,arrayBuffer:async()=>{throw broken}}));
 await assert.rejects(engine.audio('/v1/audio?path=private'),{code:'ACE_LOCAL_CONNECTION'});
 await assert.rejects(engine.audio('https://example.test/v1/audio'),/Unexpected audio URL/);
});

test('ACE health protocol and app errors stay distinct from engine disconnects',async t=>{
 const engine=new AceEngine('.');
 t.mock.method(globalThis,'fetch',async()=>new Response('denied',{status:401}));
 await assert.rejects(engine.request('/health'),/^Error: ACE-Step HTTP 401/);
});

test('the studio host reports a lost engine during generation without submitting twice',async t=>{
 const {createServer}=require('node:http');
 const {once}=require('node:events');
 const {createHost}=require('../src/server.cjs');
 const dir=mkdtempSync(join(tmpdir(),'fq-ace-host-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let submissions=0;
 const upstream=createServer((req,res)=>{
  if(req.url==='/query_result'){req.socket.destroy();return;}
  if(req.url==='/release_task')submissions++;
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({code:200,data:req.url==='/v1/models'?[{name:'acestep-v15-turbo'}]:{task_id:'test'}}));
 }).listen(0,'127.0.0.1');
 t.after(()=>upstream.close());
 await once(upstream,'listening');
 const engine=new AceEngine(dir);
 engine.base='http://127.0.0.1:'+upstream.address().port;
 engine.ready=async()=>{};
 const host=createHost({dir,engine,port:0});
 t.after(()=>host.stop());
 const base=await host.start();
 const response=await fetch(base+'/api/generate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({lyrics:'test',style:'test'})});
 assert.equal(response.status,202);
 let jobs;
 for(let i=0;i<60;i++){
  ({jobs}=await (await fetch(base+'/api/state')).json());
  if(jobs[0]?.status==='failed')break;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.equal(jobs[0]?.status,'failed');
 assert.match(jobs[0].stage,/Lost connection to the local ACE-Step engine/);
 assert.equal(submissions,1);
});
