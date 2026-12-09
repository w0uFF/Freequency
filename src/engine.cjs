const {spawn}=require('node:child_process');
const {openSync,closeSync}=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const net=require('node:net');
const {findRuntime,launchSpec}=require('./ace-runtime.cjs');
const {loadedMusicModels,selectedMusicModel}=require('./music-models.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function listening(port){return new Promise(r=>{const s=net.connect(port,'127.0.0.1');s.setTimeout(500);const done=v=>{s.destroy();r(v)};s.once('connect',()=>done(true));s.once('error',()=>done(false));s.once('timeout',()=>done(false));});}
class AceEngine {
 constructor(data){this.data=data;this.base='http://127.0.0.1:8001';this.token=process.env.ACESTEP_API_KEY||'';this.child=null;}
 async exchange(url, options, read){
  const child=this.child;
  try{
   const response=await fetch(url,options);
   return await read(response);
  }catch(error){
   if(error.name==="TimeoutError")throw new Error("The local ACE-Step request timed out. Check that the local engine is running before trying again.",{cause:error});
   const code=error.cause?.code;
   const disconnected=error instanceof TypeError&&(error.message==="fetch failed"||error.message==="terminated"||
    ["ECONNREFUSED","ECONNRESET","EPIPE","UND_ERR_SOCKET"].includes(code));
   if(!disconnected)throw error;
   if(child&&(child.exitCode!=null||child.signalCode!=null)){
    const status=Number.isInteger(child.exitCode)&&((child.exitCode>>>0)>=0xC0000000)
     ?" (0x"+(child.exitCode>>>0).toString(16).toUpperCase()+")":"";
    throw Object.assign(new Error("ACE-Step stopped unexpectedly"+status+". Start a new generation to restart the local engine.",{cause:error}),{code:"ACE_PROCESS_EXIT"});
   }
   throw Object.assign(new Error("Lost connection to the local ACE-Step engine. Check that it is still running before trying again.",{cause:error}),{code:"ACE_LOCAL_CONNECTION"});
  }
 }
 async request(route,body){
  const [res,raw]=await this.exchange(this.base+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.token},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(route==='/format_input'?180000:30000),redirect:'error'},async res=>[res,await res.text()]);
  if(!res.ok)throw Error(`ACE-Step HTTP ${res.status}: ${raw.slice(0,500).replaceAll(this.token||'\0','[redacted]')}`);
  const obj=JSON.parse(raw);
  if(obj.code!==200)throw Error('ACE-Step rejected request: '+String(obj.error));
  return obj.data;
 }
 async loadedModels(){return loadedMusicModels(await this.request('/v1/models'));}
 async capabilities(){return require('./capabilities.cjs').probeCapabilities(this.base,this.token);}
 async ready(settings){if(this.starting)return this.starting;this.starting=this.start(settings);try{return await this.starting}finally{this.starting=null}}
 async start(settings){if(await listening(8001)){if((await this.request('/health')).status!=='ok')throw Error('Port 8001 is not a compatible ACE-Step API.');return;}
 if(await listening(7860))throw Error('Close the ACE-Step Gradio console with Ctrl+C before starting generation.');
 const runtime=await findRuntime(settings.enginePath,{kind:settings.engineRuntime});if(!runtime)throw Error('Open the Freequency launcher to install the music engine or select a working ACE-Step runtime.');
 this.runtimeKind=runtime.kind;this.spawnError=null;this.token=randomBytes(32).toString('hex');const spec=launchSpec(runtime,this.token);const fd=openSync(path.join(this.data,'engine.log'),'a');try{this.child=spawn(spec.command,spec.args,{cwd:runtime.app,windowsHide:true,stdio:['ignore',fd,fd],env:{...process.env,...spec.env}});this.child.on('error',e=>{this.spawnError=e.message});}finally{closeSync(fd)}
 for(let i=0;i<600;i++){if(this.spawnError||this.child.exitCode!==null)throw Error('Engine startup failed. Inspect engine.log. '+(this.spawnError||''));try{if((await this.request('/health')).status==='ok')return;}catch{}await delay(2000)}throw Error('Engine startup timed out. Inspect engine.log.');}
 async releaseForSongwriter(){
  if(this.starting)await this.starting;
  if(!await listening(8001))return;
  if(!this.child||this.child.exitCode!==null)throw Error('External ACE-Step API is running; close it manually before AI songwriting. Freequency cannot verify its GPU residency.');
  const child=this.child;
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{cleanup();reject(Error('Managed ACE-Step shutdown timed out'));},30000);
   const cleanup=()=>{clearTimeout(timer);child.removeListener('exit',done);};
   const done=()=>{cleanup();resolve();};
   child.once('exit',done);
   if(child.exitCode!==null){done();return;}
   this.stop();
  });
  for(let i=0;i<40;i++){if(!await listening(8001)){this.child=null;this.spawnError=null;return;}await delay(250);}
  throw Error('ACE-Step API still reachable after managed shutdown; songwriting blocked.');
 }
 async submit(d, musicModel){if(d.taskType!==undefined&&d.taskType!=='text2music')throw Error('Only original music generation is supported');const model=await selectedMusicModel(route=>this.request(route),musicModel);let style=d.style.trim();if(!style&&this.runtimeKind==='cpu')style=d.instrumental?'Melodic instrumental, steady groove':'Melodic pop, clear vocals';if(!style){const result=await this.request('/format_input',{prompt:'Choose a musical style appropriate for these lyrics',lyrics:d.instrumental?'[Instrumental]':d.lyrics,param_obj:'{}'});style=String(result?.caption||'').trim();if(!style)throw Error('Automatic style generation returned no caption. Enter a style manually or retry.');}const body={prompt:style,lyrics:d.instrumental?'[Instrumental]':d.lyrics,thinking:this.runtimeKind!=='cpu'&&d.thinking,vocal_language:d.language,audio_format:d.audioFormat||'wav',sample_mode:false,use_format:false,use_cot_caption:false,use_cot_language:false,model,bpm:d.bpm||null,audio_duration:d.duration||null,key_scale:d.key,time_signature:d.timeSignature??'4',inference_steps:d.steps,batch_size:1,use_random_seed:d.seed===-1,seed:d.seed,task_type:'text2music'};if(d.inferenceMethod)body.infer_method=d.inferenceMethod;if(body.thinking){for(const [input,field] of [['lmTemperature','lm_temperature'],['lmTopP','lm_top_p'],['lmTopK','lm_top_k']])if(d[input]!=null)body[field]=d[input];}this.lastRequest={scope:'outgoing-request-only',styleOrigin:d.style.trim()?'user':this.runtimeKind==='cpu'?'cpu-default':'native-formatter',transport:'json',taskType:body.task_type,thinking:body.thinking,steps:body.inference_steps,duration:body.audio_duration,model:body.model};const result=await this.request('/release_task',body);return result.task_id;}
 async status(id){return (await this.request('/query_result',{task_id_list:[id]}))[0];}
 async audio(file){
  const url=new URL(file,this.base);
  if(url.origin!==this.base||url.pathname!=='/v1/audio')throw Error('Unexpected audio URL');
  return this.exchange(url,{headers:{Authorization:'Bearer '+this.token},redirect:'error',signal:AbortSignal.timeout(120000)},async res=>{
   if(!res.ok)throw Error('Audio download failed: '+res.status);
   return Buffer.from(await res.arrayBuffer());
  });
 }
 stop(){if(this.child&&this.child.exitCode===null){if(process.platform==='win32')spawn('taskkill',['/pid',String(this.child.pid),'/t','/f'],{windowsHide:true});else this.child.kill();}}
}
module.exports={AceEngine,delay};
