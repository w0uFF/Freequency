"""Verify the in-studio writer shows bytes while a real streaming pull is being parsed."""
from pathlib import Path
import json
import os
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
host_js = r"""
const {createHost}=require('./src/server.cjs');
const {Songwriter}=require('./src/songwriter.cjs');
const engine={};
const writer=new Songwriter(engine,async url=>{
 if(url.endsWith('/pull')){
  const encoder=new TextEncoder();
  return new Response(new ReadableStream({
   start(s){
    function send(completed){s.enqueue(encoder.encode(JSON.stringify({status:'pulling',digest:'fixture',total:2000000000,completed})+'\n'))}
    send(300000000);
    setTimeout(()=>send(500000000),1000);
    setTimeout(()=>{s.enqueue(encoder.encode('{"status":"success"}\n'));s.close();},3500);
   }
  }));
 }
 if(url.endsWith('/tags')||url.endsWith('/ps'))return Response.json({models:[]});
 return Response.json({response:JSON.stringify({lyrics:'A test line',style:'pop'})});
});
const h=createHost({dir:process.argv[1],port:0,engine,songwriter:writer});
h.start().then(console.log);
"""
with TemporaryDirectory() as data:
    (Path(data)/"state.json").write_text(json.dumps({"settings":{"songwriterEnabled":True,"songwriterModel":"qwen3:4b"},"jobs":[]}))
    host = subprocess.Popen(["node","-e",host_js,data],cwd=root,stdout=subprocess.PIPE,text=True)
    try:
        base=host.stdout.readline().strip()
        assert base.startswith("http://127.0.0.1:")
        with sync_playwright() as p:
            b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox","--disable-dev-shm-usage"])
            page=b.new_page()
            page.goto(base)
            page.locator("#customMode").click()
            page.locator("#writerOpen").click()
            page.locator("#writerRun").click()
            expect(page.locator("#writerStatus")).to_contain_text("500 MB / 2 GB")
            expect(page.locator("#writerProgress")).to_have_attribute("value","500000000")
            expect(page.locator("#writerLyrics")).to_have_value("A test line")
            expect(page.locator("#writerProgress")).to_be_hidden()
            b.close()
    finally:
        host.terminate()
        host.wait(timeout=10)
