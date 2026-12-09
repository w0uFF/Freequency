const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {AceEngine}=require('../src/engine.cjs');
const {createHost}=require('../src/server.cjs');
const {draft}=require('../src/store.cjs');

test('legacy Cover drafts migrate without losing lyrics, audio, or completed history',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fq-legacy-draft-'));
 const completed=randomUUID(), queued=randomUUID(), source=randomUUID();
 const legacy={...draft({title:'Original title',lyrics:'A saved verse'}),taskType:'cover',sourceId:source,coverNoise:0.5};
 const wave=Buffer.alloc(48);wave.write('RIFF');wave.write('WAVE',8);
 const state={draft:legacy,settings:{enginePath:'',interface:'both'},sources:[{id:source,name:'Reference.wav'}],workspace:{presets:[{id:'p',name:'Saved preset',draft:legacy}],collections:[]},jobs:[{id:completed,draft:legacy,status:'done',format:'wav'},{id:queued,draft:legacy,status:'queued'}]};
 const ref=path.join(dir,'sources',source+'.wav');
 await fs.mkdir(path.dirname(ref));
 await fs.writeFile(ref,wave);
 await fs.writeFile(path.join(dir,completed+'.wav'),wave);
 await fs.writeFile(path.join(dir,'state.json'),JSON.stringify(state));
 const host=createHost({dir,port:0,engine:{submit:()=>assert.fail('Obsolete queued task submitted')}});
 try{
  const base=await host.start();
  const post=(route,value)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
  const current=await (await fetch(base+'/api/state')).json();
  assert.equal(current.draft.taskType,'text2music');
  assert.equal(current.draft.lyrics,legacy.lyrics);
  assert.equal(current.draft.sourceId,undefined);
  assert.deepEqual(current.workspace.presets[0].draft,current.draft);
  assert.deepEqual(current.jobs[0],state.jobs[0]);
  assert.equal(current.jobs[1].status,'interrupted');
  assert.deepEqual(Buffer.from(await (await fetch(base+'/audio/'+completed)).arrayBuffer()),wave);
  assert.deepEqual(await fs.readFile(ref),wave);
  assert.equal((await post('/api/generate',legacy)).status,400);
  assert.equal((await post('/api/generate',{...legacy,taskType:'remix'})).status,400);
  assert.equal((await post('/api/sources',{})).status,404);
  assert.equal((await fetch(base+'/source/'+source)).status,404);
  assert.doesNotMatch(await (await fetch(base)).text(),/Cover &amp; Remix|Reference recording|coverStrength/);
 }finally{host.stop();await fs.rm(dir,{recursive:true,force:true});}
});

test('ACE-Step submits only text-to-music JSON; original style formatting still works',async()=>{
 const engine=new AceEngine('.');
 const requests=[];
 engine.request=async(route,body)=>{
  requests.push([route,body]);
  return route==='/format_input'?{caption:'A formatted style'}:{task_id:'fixture-task'};
 };
 await assert.rejects(engine.submit({taskType:'cover',style:''}),/Only original music/);
 assert.equal(requests.length,0);
 assert.equal(await engine.submit(draft({lyrics:'A verse'})),'fixture-task');
 assert.deepEqual(requests.map(([route])=>route),['/format_input','/release_task']);
 const body=requests[1][1];
 assert.equal(body.prompt,'A formatted style');
 assert.equal(body.task_type,'text2music');
 for(const k of ['src_audio','audio_cover_strength','cover_noise_strength'])assert.equal(Object.hasOwn(body,k),false);
});
