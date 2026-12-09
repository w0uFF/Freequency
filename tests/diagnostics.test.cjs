'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDiagnostics } = require('../src/diagnostics.cjs');
const { createHost } = require('../src/server.cjs');

const secret = 'fixture-token-personal-folder-FictionalLyrics';
function makeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-diagnostics-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('storage and exports use only allowlisted fields and reject injected on-disk fields', t => {
  const dir = makeDir(t);
  const local = createDiagnostics(dir);
  const attempt = local.newAttempt();
  local.add('generation_submit', Error('ACE-Step HTTP 401: ' + secret), attempt);
  local.add('generation_submit', Error('ACE-Step HTTP 401: ' + secret), attempt);
  local.add('not-a-category:' + secret, Error(secret));
  local.add('setup_location', { code: 'EACCES', message: secret }, secret);
  const file = path.join(dir,'diagnostics-local.jsonl');
  const persisted = fs.readFileSync(file, 'utf8');
  assert.ok(!persisted.includes(secret));
  assert.equal(persisted.trim().split('\n').length,2);
  assert.notEqual(local.newAttempt(), attempt);
  const row = { ...JSON.parse(persisted.split('\n')[0]), newField: secret };
  fs.writeFileSync(file, JSON.stringify(row) + '\n' + JSON.stringify({ ...row, reason: secret }));
  const again = createDiagnostics(dir).report();
  assert.ok(!again.includes(secret));
  assert.deepEqual(JSON.parse(again).events.map(({event, reason, attempt: id}) => [event,reason,id]),
    [['generation_submit','auth',attempt]]);
});

test('a failed attempt becomes a diagnostic code, not an uploaded engine response', async t => {
  const dir = makeDir(t);
  const h = createHost({dir, port:0, engine:{
    ready:async()=>{},
    submit:async()=>{throw Error('ACE-Step HTTP 401: ' + secret);},
    stop(){}
  }});
  t.after(()=>h.stop());
  const base = await h.start();
  const post = (url, body, headers = {}) => fetch(base+url,{
    method:'POST', headers:{'Content-Type':'application/json',...headers}, body:JSON.stringify(body)
  });
  const result = await post('/api/generate',{lyrics:secret,style:secret,mode:'easy'});
  assert.equal(result.status,202);
  for (let i=0;i<20;i++) {
    if (h.store.state.jobs[0].status==='failed') break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal((await post('/api/diagnostics/event',{ event:secret })).status,400);
  assert.equal((await post('/api/diagnostics/event',{ event:'renderer_error', details:secret })).status,200);
  assert.equal((await fetch(base+'/api/diagnostics',{headers:{Origin:'https://example.test'}})).status,403);
  const out = await (await fetch(base+'/api/diagnostics')).json();
  assert.ok(!out.report.includes(secret));
  const events = JSON.parse(out.report).events;
  assert.ok(events.some(x=>x.event==='generation_submit'&&x.reason==='auth'&&x.attempt));
  assert.ok(events.some(x=>x.event==='renderer_error'));
});

test('event history is bounded even when many attempts fail', t => {
  const local = createDiagnostics(makeDir(t));
  for (let i=0;i<80;i++) local.add('generation_engine',Error(secret),local.newAttempt());
  assert.equal(JSON.parse(local.report()).events.length,60);
  assert.equal(JSON.parse(local.report(6)).events.length,6);
});
