"""Check actual Chromium refresh, switching tabs and closing the last studio tab."""
from pathlib import Path
import os
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
host_js = r"""
const {createHost}=require('./src/server.cjs');
const http=require('node:http');
let ended=0;
const studio=createHost({dir:process.argv[1],port:0,onLastBrowserClosed:()=>{ended++;}});
const status=http.createServer((_,response)=>response.end(String(ended)));
studio.start().then(url=>status.listen(0,'127.0.0.1',()=>console.log(url, status.address().port)));
"""
with TemporaryDirectory() as data:
    host = subprocess.Popen(['node', '-e', host_js, data], cwd=root,
                            stdout=subprocess.PIPE, text=True)
    try:
        base, port = host.stdout.readline().strip().split()
        status = 'http://127.0.0.1:' + port
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),
                                  args=['--no-sandbox','--disable-dev-shm-usage'])
            context = b.new_context()
            page = context.new_page()
            def connect(tab, action):
                with tab.expect_response(lambda r:r.url.endswith('/api/browser-presence')) as stream:
                    action()
                assert stream.value.status==200
            connect(page, lambda:page.goto(base+'/?interface=browser'))
            second = context.new_page()
            connect(second, lambda:second.goto(base+'/?interface=browser'))
            page.bring_to_front()
            second.close()
            page.wait_for_timeout(3300)
            assert context.request.get(status).text()=='0'
            connect(page, page.reload)
            page.wait_for_timeout(3300)
            assert context.request.get(status).text()=='0'
            page.close()
            observer=context.new_page()
            observer.goto(status)
            expect(observer.locator('body')).to_have_text('0')
            observer.wait_for_timeout(3300)
            observer.reload()
            expect(observer.locator('body')).to_have_text('1')
            b.close()
    finally:
        host.terminate()
        host.wait(timeout=10)
print('Verified browser presence across focus changes, refresh, and last-tab close.')
