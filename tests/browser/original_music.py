"""Start the real Freequency host; replace only the engine, which needs a GPU."""
from pathlib import Path
import json
import os
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
host_js = r"""
const {createHost}=require('./src/server.cjs');
const wave=Buffer.alloc(48);wave.write('RIFF');wave.write('WAVE',8);
const engine={
 ready:async()=>{},
 submit:async d=>{
  if(d.taskType!=='text2music'||d.lyrics!=='A new original song')throw Error('Wrong payload');
  return 'fixture';
 },
 status:async()=>({status:1,result:[{file:'output.wav'}]}),
 audio:async()=>wave
};
const h=createHost({dir:process.argv[1],port:0,engine});
h.start().then(console.log);
"""
with TemporaryDirectory() as data:
    (Path(data)/'state.json').write_text(json.dumps({
        'draft': {'taskType':'cover','lyrics':'Lyrics from the old draft','title':'Legacy draft'},
        'settings': {'enginePath':'','interface':'both','songwriterEnabled':False},
        'jobs': []
    }))
    host = subprocess.Popen(['node', '-e', host_js, data], cwd=root,
                            stdout=subprocess.PIPE, text=True)
    try:
        base = host.stdout.readline().strip()
        assert base.startswith('http://127.0.0.1:')
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),
                                  args=['--no-sandbox','--disable-dev-shm-usage'])
            page = b.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(base)
            page.wait_for_function("document.querySelector('#lyrics').value === 'Lyrics from the old draft'")
            for element in ['#taskType','#sourceId','#coverOptions','#importSource','#replaceLyrics']:
                assert page.locator(element).count() == 0
            page.fill('#lyrics', 'A new original song')
            with page.expect_response(lambda r:r.url.endswith('/api/generate')) as submitted:
                page.click('#generateMusic')
            assert submitted.value.status == 202
            page.wait_for_function("async () => (await (await fetch('/api/state')).json()).jobs.some(j=>j.status==='done')")
            assert not errors, errors
            b.close()
    finally:
        host.terminate()
        host.wait(timeout=10)
print('Original generation passed through real browser UI and HTTP host with a simulated ACE-Step engine.')
