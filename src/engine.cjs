const {spawn}=require('node:child_process');
const {existsSync,openSync,closeSync}=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const net=require('node:net');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function listening(port){return new Promise(r=>{const s=net.connect(port,'127.0.0.1');s.setTimeout(500);const done=v=>{s.destroy();r(v)};s.once('connect',()=>done(true));s.once('error',()=>done(false));s.once('timeout',()=>done(false));});}
class AceEngine {
 constructor(data){this.data=data;this.base='http://127.0.0.1:8001';this.token=process.env.ACESTEP_API_KEY||'';this.child=null;}
 async request(route,body){const res=await fetch(this.base+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.token},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(route==='/format_input'?180000:30000),redirect:'error'});const raw=await res.text();if(!res.ok)throw Error(`ACE-Step HTTP ${res.status}: ${raw.slice(0,500).replaceAll(this.token||'\0','[redacted]')}`);const obj=JSON.parse(raw);if(obj.code!==200)throw Error('ACE-Step rejected request: '+String(obj.error));return obj.data;}
 async capabilities(){return require('./capabilities.cjs').probeCapabilities(this.base,this.token);}
 async ready(settings){if(this.starting)return this.starting;this.starting=this.start(settings);try{return await this.starting}finally{this.starting=null}}
 async start(settings){if(await listening(8001)){if((await this.request('/health')).status!=='ok')throw Error('Port 8001 is not a compatible ACE-Step API.');return;}
 if(await listening(7860))throw Error('Close the ACE-Step Gradio console with Ctrl+C before starting generation.');
 const root=settings.enginePath;const app=path.join(root||'','ACE-Step-1.5-main');const uv=path.join(root||'','tools','uv.exe');if(!root||!existsSync(uv)||!existsSync(path.join(app,'.venv')))throw Error('Open the Freequency launcher to install or repair ACE-Step, or select an existing ACE-Step-Local folder in Settings.');
 this.spawnError=null;this.token=randomBytes(32).toString('hex');const fd=openSync(path.join(this.data,'engine.log'),'a');try{this.child=spawn(uv,['run','--no-sync','acestep-api','--api-key',this.token],{cwd:app,windowsHide:true,stdio:['ignore',fd,fd],env:{...process.env,HF_HOME:path.join(root,'hf-cache'),UV_CACHE_DIR:path.join(root,'uv-cache'),UV_PYTHON_INSTALL_DIR:path.join(root,'python'),ACESTEP_API_HOST:'127.0.0.1',ACESTEP_API_PORT:'8001',ACESTEP_API_KEY:this.token,ACESTEP_CONFIG_PATH:'acestep-v15-turbo',ACESTEP_LM_MODEL_PATH:'acestep-5Hz-lm-1.7B',ACESTEP_INIT_LLM:'true',ACESTEP_LM_BACKEND:'pt',ACESTEP_DEVICE:'cuda',ACESTEP_OFFLOAD_TO_CPU:'true'}});this.child.on('error',e=>{this.spawnError=e.message});}finally{closeSync(fd)}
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
 async submit(d){if(d.taskType!==undefined&&d.taskType!=='text2music')throw Error('Only original music generation is supported');let style=d.style.trim();if(!style){const result=await this.request('/format_input',{prompt:'Choose a musical style appropriate for these lyrics',lyrics:d.instrumental?'[Instrumental]':d.lyrics,param_obj:'{}'});style=String(result?.caption||'').trim();if(!style)throw Error('Automatic style generation returned no caption. Enter a style manually or retry.');}const body={prompt:style,lyrics:d.instrumental?'[Instrumental]':d.lyrics,thinking:d.thinking,vocal_language:d.language,audio_format:d.audioFormat||'wav',sample_mode:false,use_format:false,use_cot_caption:false,use_cot_language:false,model:'acestep-v15-turbo',bpm:d.bpm||null,audio_duration:d.duration||null,key_scale:d.key,time_signature:d.timeSignature??'4',inference_steps:d.steps,batch_size:1,use_random_seed:d.seed===-1,seed:d.seed,task_type:'text2music'};if(d.inferenceMethod)body.infer_method=d.inferenceMethod;if(d.thinking){for(const [input,field] of [['lmTemperature','lm_temperature'],['lmTopP','lm_top_p'],['lmTopK','lm_top_k']])if(d[input]!=null)body[field]=d[input];}this.lastRequest={scope:'outgoing-request-only',styleOrigin:d.style.trim()?'user':'native-formatter',transport:'json',taskType:body.task_type,thinking:body.thinking,steps:body.inference_steps,duration:body.audio_duration,model:body.model};const result=await this.request('/release_task',body);return result.task_id;}
 async status(id){return (await this.request('/query_result',{task_id_list:[id]}))[0];}
 async audio(file){const url=new URL(file,this.base);if(url.origin!==this.base||url.pathname!=='/v1/audio')throw Error('Unexpected audio URL');const res=await fetch(url,{headers:{Authorization:'Bearer '+this.token},redirect:'error',signal:AbortSignal.timeout(120000)});if(!res.ok)throw Error('Audio download failed: '+res.status);return Buffer.from(await res.arrayBuffer());}
 stop(){if(this.child&&this.child.exitCode===null){if(process.platform==='win32')spawn('taskkill',['/pid',String(this.child.pid),'/t','/f'],{windowsHide:true});else this.child.kill();}}
}
module.exports={AceEngine,delay};
