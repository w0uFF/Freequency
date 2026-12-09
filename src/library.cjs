const fs=require('node:fs');
const path=require('node:path');
const extensions={wav:'wav',wav32:'wav',mp3:'mp3',flac:'flac',opus:'opus',aac:'aac'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function managedFile(store,j){const ext=extensions[j.format||'wav'];if(!uuid.test(j.id)||!Object.hasOwn(extensions,j.format||'wav'))throw Error('Not a managed audio file');return path.join(store.dir,j.id+'.'+ext);}
function preflight(store,{id,action,confirm},busy=new Set()){
 const jobs=store.state.jobs;const j=jobs.find(x=>x.id===id);if(!j)throw Error('Unknown song');
 if(!['done','failed','interrupted'].includes(j.status))throw Error('Wait for generation to finish');
 if(busy.has(id))throw Error('Audio is being exported; retry when complete');
 if(action==='remove'||action==='restore')return {j,bytes:0};
 if(action!=='delete'||confirm!==true)throw Error('Explicit permanent deletion confirmation required');
 if(jobs.filter(x=>x.id===id).length!==1)throw Error('Shared audio reference');
 const file=managedFile(store,j);let stat;try{stat=fs.lstatSync(file)}catch(e){if(e.code!=='ENOENT')throw e}
 if(stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1))throw Error('Refusing to delete linked or non-regular audio');
 if(stat&&path.dirname(fs.realpathSync(file))!==fs.realpathSync(store.dir))throw Error('Audio outside managed storage');
 const staged=file+'.deleting';if(fs.existsSync(staged))throw Error('Pending deletion needs recovery');
 return {j,file,stat,staged,bytes:stat?.size||0};
}
function changeLibrary(store,request,busy=new Set()){
 const {action}=request;const jobs=store.state.jobs;const {j,file,stat,staged}=preflight(store,request,busy);
 if(action==='remove'||action==='restore'){
  const old=j.removedAt;if(action==='remove')j.removedAt=old||new Date().toISOString();else delete j.removedAt;
  try{store.save()}catch(e){if(old===undefined)delete j.removedAt;else j.removedAt=old;throw e}return;
 }
 if(stat)fs.renameSync(file,staged);
 const index=jobs.indexOf(j);const collections=store.state.workspace?.collections||[];const previous=collections.map(c=>[c,c.tracks]);const rollback=()=>{for(const [c,tracks] of previous)c.tracks=tracks};for(const c of collections)c.tracks=c.tracks.filter(id=>id!==j.id);jobs.splice(index,1);
 try{store.save()}catch(e){jobs.splice(index,0,j);rollback();if(stat)fs.renameSync(staged,file);throw e}
 if(stat){try{fs.unlinkSync(staged)}catch(e){jobs.splice(index,0,j);rollback();fs.renameSync(staged,file);store.save();throw e}}
}
function recoverDeletions(store){for(const name of fs.readdirSync(store.dir)){const m=/^([0-9a-f-]+)\.(wav|mp3|flac|opus|aac)\.deleting$/i.exec(name);if(!m||!uuid.test(m[1]))continue;const staged=path.join(store.dir,name),original=staged.slice(0,-9);const stat=fs.lstatSync(staged);if(!stat.isFile()||stat.nlink!==1)continue;const job=store.state.jobs.find(j=>j.id===m[1]);if(job&&managedFile(store,job)===original&&!fs.existsSync(original))fs.renameSync(staged,original);/* Unreferenced staged files are retained for manual recovery. */}}
function batchLibrary(store,{ids,action,confirm,preview=false},busy=new Set()){
 if(!Array.isArray(ids)||!ids.length||ids.length>1000||ids.some(id=>typeof id!=='string'))throw Error('Select 1–1000 songs');
 if(!['remove','restore','delete'].includes(action))throw Error('Unknown library action');
 if(action==='delete'&&!preview&&confirm!==true)throw Error('Explicit permanent deletion confirmation required');
 const requests=[...new Set(ids)].map(id=>({id,action,confirm:action==='delete'}));
 const results=requests.map(r=>{try{return {id:r.id,ok:true,bytes:preflight(store,r,busy).bytes}}catch(e){return {id:r.id,ok:false,error:e.message,bytes:0}}});
 if(!preview)for(const result of results){if(!result.ok)continue;try{changeLibrary(store,{id:result.id,action,confirm},busy)}catch(e){result.ok=false;result.error=e.message;result.bytes=0}}
 return {preview,results,bytes:results.reduce((n,r)=>n+r.bytes,0),succeeded:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length};
}
module.exports={changeLibrary,recoverDeletions,batchLibrary};
