'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setupDownload,writerDownload,updateDownload}=require('../launcher/download-activity.cjs');

test('activity shows measured updates, current-file scope and unknown totals accurately',()=>{
  assert.deepEqual(setupDownload('Downloading music models',false,{bytes:3500,estimatedTotal:20000,rate:900.4,scope:'disk',path:'private'}),
    {label:'ACE-Step models',phase:'Downloading',bytes:3500,total:20000,estimated:true,rate:900,scope:'disk'});
  const unknown=writerDownload('Downloading Songwriter model',{bytes:500,rate:90,total:0});
  assert.equal(unknown.bytes,500);
  assert.equal(unknown.total,null);
  assert.equal(unknown.rate,90);
  assert.equal(updateDownload({phase:'verifying',bytes:1234,total:1234}).phase,'Verifying');
});
test('idle, failed, rejected and non-download stages stop advertising transfers',()=>{
  assert.equal(setupDownload('Downloading music models',true, {bytes:10}),null);
  assert.equal(setupDownload('Checking setup',false),null);
  assert.equal(writerDownload('Idle'),null);
  assert.equal(updateDownload({phase:'download-error'}),null);
  assert.equal(updateDownload({phase:'available'}),null);
});
