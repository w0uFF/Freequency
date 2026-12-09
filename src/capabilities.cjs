'use strict';
// Schema evidence is not runtime inference evidence. Never start the engine to probe it.
function inspectSchema(doc) {
 const unknown={status:'unknown',reason:'No inspectable release_task request schema',features:{}};
 const operation=doc?.paths?.['/release_task']?.post;
 const resolve=(s,seen=new Set())=>{if(!s||typeof s!=='object')return null;if(!s.$ref)return s;const ref=s.$ref;if(!ref.startsWith('#/')||seen.has(ref))return null;const next=new Set(seen).add(ref);return resolve(ref.slice(2).split('/').reduce((o,k)=>o?.[k.replace(/~1/g,'/').replace(/~0/g,'~')],doc),next)};
 const properties={};let inspected=false;
 for(const [type,media] of Object.entries(resolve(operation?.requestBody)?.content||{})){
  if(!['application/json','multipart/form-data','application/x-www-form-urlencoded'].includes(type))continue;
  const schema=resolve(media.schema);if(!schema?.properties)continue;inspected=true;for(const [k,v] of Object.entries(schema.properties)) (properties[k]??=[]).push(resolve(v)||{});
 }
 if(!inspected)return unknown;
 const field=k=>properties[k]?'advertised':'unknown';
 const enums=(s)=>[...(Array.isArray(s.enum)?s.enum:[]),...(s.const===undefined?[]:[s.const]),...[...(s.anyOf||[]),...(s.oneOf||[])].flatMap(x=>{const r=resolve(x);return r?enums(r):[]})];
 const tasks=(properties.task_type||[]).flatMap(enums);
 return {status:'inspected',reason:'Request schema only; inference behavior unverified',features:{analysis:field('analysis_only'),audioCodes:field('audio_code_string'),repaint:tasks.includes('repaint')?'advertised':'unknown',flowEdit: 'unknown'},runtimeVerified:false};
}
async function probeCapabilities(base,token,fetcher=fetch){try{const r=await fetcher(new URL('/openapi.json',base),{headers:token?{Authorization:'Bearer '+token}:{},redirect:'error',signal:AbortSignal.timeout(3000)});if(!r.ok)return {status:'unknown',reason:'OpenAPI HTTP '+r.status,features:{}};return inspectSchema(await r.json());}catch{return {status:'unknown',reason:'Engine unavailable or OpenAPI inaccessible',features:{}}}}
module.exports={inspectSchema,probeCapabilities};
