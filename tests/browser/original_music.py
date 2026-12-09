"""Start the real Freequency host; replace only the engine, which needs a GPU."""
from pathlib import Path
import json
import os
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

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
            # Simulate default dialog visibility leaking into the stylesheet cascade.
            page.route("**/style.css", lambda route: route.fulfill(
                response=(response := route.fetch()), body="dialog { display: block }\n" + response.text(),
            ))
            page.reload()
            page.wait_for_function("document.querySelector('#lyrics').value === 'Lyrics from the old draft'")
            for width in (960, 1280):
                page.set_viewport_size({"width": width, "height": 720})
                assert page.locator("dialog").evaluate_all(
                    "items => items.every(el => !el.open && getComputedStyle(el).display === 'none')"
                )
                expect(page.locator("#lyrics")).to_be_visible()
            page.get_by_role("button", name="Settings", exact=True).click()
            expect(page.locator("#settings")).to_be_visible()
            page.locator("#dismiss").click()
            expect(page.locator("#settings")).to_be_hidden()
            page.unroute("**/style.css")
            layouts = [(round(3840 / scale), round(2160 / scale), scale)
                       for scale in (1, 1.25, 1.5, 2)]
            layouts += [(1280, 720, 1), (1024, 600, 1), (800, 600, 1), (640, 480, 1), (390, 844, 1), (320, 568, 1)]
            for width, height, scale in layouts:
                context = b.new_context(
                    viewport={"width": width, "height": height},
                    device_scale_factor=scale,
                )
                wide = context.new_page()
                wide.goto(base)
                expect(wide.get_by_role("heading", name="Create", exact=True)).to_be_visible()
                songs = wide.get_by_role("heading", name="Songs", exact=True)
                if width < 1000:
                    wide.get_by_role("button", name="Library", exact=True).click()
                expect(songs).to_be_visible()
                expect(wide.get_by_role("slider", name="Volume", exact=True)).to_be_visible()
                assert wide.locator("dialog").evaluate_all(
                    "items => items.every(el => !el.open && getComputedStyle(el).display === 'none')"
                ), f"Closed dialogs visible at {width}×{height}, scale {scale}"
                assert wide.evaluate("document.documentElement.scrollWidth <= innerWidth"), (
                    width, height, scale, wide.evaluate("document.documentElement.scrollWidth")
                )
                context.close()
            for element in ['#taskType','#sourceId','#coverOptions','#importSource','#replaceLyrics']:
                assert page.locator(element).count() == 0
            page.fill('#lyrics', 'A new original song')
            with page.expect_response(lambda r:r.url.endswith('/api/generate')) as submitted:
                page.click('#generateMusic')
            assert submitted.value.status == 202
            page.wait_for_function("async () => (await (await fetch('/api/state')).json()).jobs.some(j=>j.status==='done')")
            assert not page.locator('#generationSettings').evaluate('el => el.open')
            page.locator('#generationSettings summary').first.click()
            page.locator('#timeSignature').select_option('6')
            page.locator('#inferenceMethod').select_option('sde')
            page.locator('#plannerTuning summary').click()
            with page.expect_response(lambda r:r.url.endswith('/api/draft')) as saved:
                page.locator('#lmTemperature').fill('0.72')
            assert saved.value.status == 200
            assert saved.value.json()['lmTemperature'] == 0.72
            assert saved.value.json()['timeSignature'] == '6'
            page.reload()
            expect(page.locator('#timeSignature')).to_have_value('6')
            assert page.locator('#inferenceMethod').input_value() == 'sde'
            page.locator('#resetGeneration').click()
            assert page.locator('#timeSignature').input_value() == '4'
            assert page.locator('#lmTemperature').input_value() == ''
            assert page.locator('#lyrics').input_value() == 'A new original song'
            page.wait_for_function("async () => (await (await fetch('/api/state')).json()).draft.lmTemperature===null")
            second = b.new_page()
            second.goto(base)
            second.wait_for_function("async () => (await (await fetch('/api/state')).json()).jobs.some(j=>j.status==='done')")
            expect(second.locator('#lyrics')).to_have_value('A new original song')
            second.locator('#settingsNav').click()
            assert second.locator('#interface').input_value() == 'desktop'
            second.locator('#interface').select_option('web')
            second.locator('#settingsForm').get_by_role('button', name='Save', exact=True).click()
            page.wait_for_function("async () => (await (await fetch('/api/state')).json()).settings.interface==='web'")
            second.locator('#lyrics').fill('Private fixture lyrics that must not appear in reports')
            with second.expect_response(lambda r:r.url.endswith('/api/generate')) as failed_submission:
                second.click('#generateMusic')
            assert failed_submission.value.status == 202
            expect(second.get_by_text('failed · Wrong payload', exact=True)).to_be_visible(timeout=7000)
            second.get_by_role('button', name='Settings', exact=True).click()
            second.locator('#diagnosticsSection summary').click()
            expect(second.get_by_role('button', name='View diagnostic report')).to_be_visible()
            with second.expect_response(lambda r:r.url.endswith('/api/diagnostics')) as preview:
                second.get_by_role('button', name='View diagnostic report').click()
            report = preview.value.json()['report']
            assert 'generation_submit' in report and 'Private fixture lyrics' not in report
            expect(second.locator('#diagnosticReport')).to_be_visible()
            expect(second.get_by_role('link', name='Open public GitHub issue')).to_have_attribute('href', 'https://github.com/w0uFF/Freequency/issues/new')
            assert not errors, errors
            b.close()
    finally:
        host.terminate()
        host.wait(timeout=10)
print('Original generation passed through real browser UI and HTTP host with a simulated ACE-Step engine.')
