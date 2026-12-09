const {test}=require('node:test'),assert=require('node:assert/strict');const {Songwriter}=require('../src/songwriter.cjs');const {draft}=require('../src/store.cjs');
test('six native formats and legacy default',()=>{for(const audioFormat of ['wav','wav32','mp3','flac','opus','aac'])assert.equal(draft({audioFormat}).audioFormat,audioFormat);assert.equal(draft({}).audioFormat,'wav');assert.throws(()=>draft({audioFormat:'../bad'}))});
test('ACE example and formatting are separate endpoints',async()=>{let route;const s=new Songwriter({ready:async()=>{},request:async r=>{route=r;return {lyrics:'example',caption:'rock'}}});assert.deepEqual(await s.run({action:'example'},{}),{lyrics:'example',style:'rock'});assert.equal(route,'/create_random_sample');await s.run({action:'format'},{});assert.equal(route,'/format_input')});
test('Ollama unload verified before returning',async()=>{const calls=[];const s=new Songwriter({},async(url,options)=>{calls.push([url,options.body&&JSON.parse(options.body)]);return {ok:true,json:async()=>url.endsWith('/tags')?{models:[{name:'qwen3:4b'}]}:url.endsWith('/ps')?{models:[]}: {response:'{"lyrics":"new","style":"rock"}'}}});assert.equal((await s.run({action:'generate'},{})).lyrics,'new');assert.equal(calls[1][1].keep_alive,0);assert.equal(calls[2][1].prompt,'');assert.equal(s.unsafe,false)});
test('unverified unload blocks music',async()=>{const s=new Songwriter({},async(url)=>({ok:true,json:async()=>url.endsWith('/tags')||url.endsWith('/ps')?{models:[{name:'qwen3:4b'}]}:{response:'{}'}}));await assert.rejects(s.run({action:'generate'},{}),/still loaded/);assert.equal(s.unsafe,true)});
test('missing model is pulled with measured progress before inference',async()=>{
  const calls=[],transfers=[];
  const s=new Songwriter({},async(url,options)=>{
    calls.push(url);
    if(url.endsWith('/pull')){
      assert.equal(JSON.parse(options.body).stream,true);
      return new Response('{"status":"pulling","digest":"fixture","total":2000,"completed":500}\n{"status":"success"}\n');
    }
    return {ok:true,json:async()=>url.endsWith('/tags')||url.endsWith('/ps')?{models:[]}:{response:'{"lyrics":"flower","style":"pop"}'}};
  });
  s.onStage=(stage,metrics)=>{if(metrics)transfers.push({stage,bytes:metrics.bytes,total:metrics.total});};
  assert.equal((await s.run({action:'generate'},{})).lyrics,'flower');
  assert.ok(calls[1].endsWith('/pull'));
  assert.ok(calls[2].endsWith('/generate'));
  assert.deepEqual(transfers,[{stage:'Downloading Songwriter model',bytes:500,total:2000}]);
  assert.equal(s.unsafe,false);
});
