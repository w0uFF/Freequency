const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../web/app.js'),'utf8');
test('entering bulk selection seeds only the visible inspected song',()=>{
 const button={};const state={multi:false,selectedId:'a',visibleIds:['a','b'],chosen:new Set(),anchor:null,$:()=>button,redrawSelection(){},clearSelection(exit){state.chosen.clear();state.multi=!exit;state.anchor=null}};
 const line=source.split('\n').find(l=>l.startsWith("$('selectionToggle').onclick="));
 assert.ok(line);vm.runInNewContext(line,state);
 button.onclick();assert.equal(state.multi,true);assert.deepEqual([...state.chosen],['a']);assert.equal(state.anchor,'a');
 state.chosen.delete('a');assert.equal(state.chosen.size,0);
 button.onclick();assert.equal(state.multi,false);
 state.selectedId='hidden';button.onclick();assert.equal(state.chosen.size,0);
});
test('generation submission reports errors, accepts original music without style, and prevents double submission',async()=>{
 const start=source.indexOf('let submitting=false;');const end=source.indexOf('function el(',start);assert.ok(start>=0&&end>start);
 const button={},form={querySelectorAll:()=>[]},messages=[],calls=[];let data={lyrics:'original',style:'',instrumental:false};let fail=false,release;
 const state={$:id=>({generateMusic:button,form,variations:{value:'1'}}[id]),read:()=>data,report:m=>messages.push(m),clearTimeout(){},timer:null,refresh:async()=>{},api:async(p,x)=>{calls.push([p,x]);if(p==='generate'){if(fail)throw Error('engine unavailable');await new Promise(r=>release=r);return {ids:['1']}}}};
 vm.runInNewContext(source.slice(start,end),state);const event={preventDefault(){}};
 data.lyrics='';await form.onsubmit(event);assert.match(messages.at(-1),/Enter lyrics/);assert.equal(calls.length,0);
 data.lyrics='original';const pending=form.onsubmit(event);await Promise.resolve();assert.equal(button.disabled,true);await form.onsubmit(event);assert.equal(calls.filter(x=>x[0]==='generate').length,1);release();await pending;assert.match(messages.at(-1),/Added to generation queue/);assert.equal(button.disabled,false);
 fail=true;await form.onsubmit(event);assert.match(messages.at(-1),/Generation not submitted: engine unavailable/);assert.equal(button.disabled,false);
 data={...data,taskType:'text2music'};await form.onsubmit(event);assert.match(messages.at(-1),/Generation not submitted: engine unavailable/);assert.equal(calls.at(-1)[1].style,'');
});

test('About explains local pricing and independence from Suno', () => {
  const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '../web/index.html'), 'utf8');
  assert.match(page, /id="aboutFreequency"[\s\S]*?About Freequency[\s\S]*?not Suno[\s\S]*?not affiliated with them[\s\S]*?No subscription, no credits/);
});
