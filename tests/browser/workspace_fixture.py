"""Optional Playwright DOM smoke test: no ACE-Step, no network navigation."""
from pathlib import Path
import json, os, base64
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
web=root/'web'
html=(web/'index.html').read_text()
import re
html=re.sub(r'<script[^>]*></script>|<link[^>]*>', '', html)
for name in ['style.css','appearance.css','workspace.css']:
    html=html.replace('</head>','<style>'+ (web/name).read_text()+'</style></head>')
for asset in ['logo.svg','cover.svg']:
    uri='data:image/svg+xml;base64,'+base64.b64encode((web/asset).read_bytes()).decode()
    html=html.replace('/'+asset,uri)
state={'draft':{'taskType':'text2music','title':'','lyrics':'','style':'','mode':'easy','language':'en','duration':0,'bpm':0,'steps':8,'seed':-1,'thinking':True,'instrumental':False},'settings':{'songwriterEnabled':True},'jobs':[{'id':'demo1','draft':{'title':'Midnight Echoes','lyrics':'[Verse]\nUnder the moon','style':'Alternative rock','mode':'easy','language':'en'},'status':'done','stage':'Ready','format':'wav','favorite':True},{'id':'demo2','draft':{'title':'Open Roads','lyrics':'[Chorus]\nOpen roads','style':'Indie folk','mode':'easy','language':'en'},'status':'done','stage':'Ready','format':'wav'}],'sources':[],'workspace':{'collections':[{'id':'c1','name':'Roadtrip','kind':'playlist','tracks':['demo1','demo2']}],'presets':[]},'resourceStage':'Idle'}
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
    page=b.new_page(viewport={'width':1440,'height':900}); errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
    page.set_default_timeout(4000)
    page.set_content(html)
    page.evaluate('state=>{window.fetch=async()=>({ok:true,json:async()=>state});Object.defineProperty(window,"localStorage",{value:{getItem:()=>null,setItem:()=>{}}})}',state)
    for name in ['playback-queue.js','app.js','appearance.js']:page.add_script_tag(content=(web/name).read_text())
    page.wait_for_timeout(150)
    volume = page.get_by_role('slider', name='Volume', exact=True)
    assert volume.is_visible()
    volume.fill('0.37')
    assert page.locator('#playerVolumeValue').inner_text() == '37%'
    assert page.locator('#player').evaluate('(p) => p.volume') == .37
    page.get_by_role('button', name='Mute', exact=True).click()
    assert page.locator('#playerVolumeValue').inner_text() == '0%'
    assert page.get_by_role('button', name='Unmute', exact=True).get_attribute('aria-pressed') == 'true'
    page.get_by_role('button', name='Unmute', exact=True).click()
    assert page.locator('#playerVolumeValue').inner_text() == '37%'
    volume.focus()
    volume.press('ArrowRight')
    assert page.locator('#playerVolumeValue').inner_text() == '38%'
    for width in (320, 390, 740, 741, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        box = volume.bounding_box()
        assert box and box['x'] >= 0 and box['x'] + box['width'] <= width and box['width'] >= 40, (width, box)
    assert page.locator('#simplePanel').is_visible()
    assert not page.locator('#inspector').is_visible()
    page.get_by_role('button',name='View details for Midnight Echoes').click();assert page.locator('#inspector').is_visible();page.click('#closeInspector');assert not page.locator('#inspector').is_visible()
    # Simulate media state only; no real audio or engine is involved.
    page.evaluate("""()=>{const p=document.querySelector('#player');let paused=true;Object.defineProperty(p,'paused',{get:()=>paused});p.play=()=>{paused=false;p.dispatchEvent(new Event('play'));return Promise.resolve()};p.pause=()=>{paused=true;p.dispatchEvent(new Event('pause'))}}""")
    page.get_by_role('button',name='Play Midnight Echoes').click()
    assert page.locator('.track.playing').count()==1
    assert not page.locator('#inspector').is_visible()
    page.get_by_role('button',name='View details for Open Roads').click()
    assert page.locator('.track.playing').count()==1 and page.locator('.track.active').count()==0
    page.get_by_role('button',name='Pause Midnight Echoes').click()
    assert page.locator('.track.playing').count()==0
    page.click('#selectionToggle');assert page.locator('.track.batchSelected').count()==1
    page.get_by_role('button',name='Select Midnight Echoes',exact=True).click()
    assert page.locator('.track.batchSelected').count()==2
    page.click('#selectionToggle');assert page.locator('.track.batchSelected').count()==0
    page.click('#closeInspector')
    page.click('#favoritesNav');assert page.locator('.track').count()==1;page.click('#createNav');assert page.locator('.track').count()==2
    page.click('#customMode');assert page.locator('#form').is_visible()
    page.click('#instrumental');assert page.locator('#lyrics').is_disabled()
    page.click('#instrumental');assert not page.locator('#lyrics').is_disabled()
    page.click('#libraryNav');assert not page.locator('.editor').is_visible()
    page.click('#createNav');assert page.locator('.editor').is_visible()
    page.click('#simpleMode');page.click('#directGenerate');assert page.locator('#prepareSong').inner_text()=='Prepare draft'
    page.click('#appearanceOpen');assert page.locator('#appearance').is_visible();page.select_option('#themePreset','Midnight');page.click('#themeReset');page.click('#themeClose')
    page.click('#directGenerate')
    page.click('#collapseCollections');assert not page.locator('#collectionNav').is_visible()
    page.click('#collapseCollections');assert page.locator('#collectionNav').is_visible()
    page.get_by_role('button',name='Manage collection Roadtrip').click();assert page.locator('#collectionManage').is_visible();page.click('#collectionManageCancel')
    page.click('#navNewCollection');assert page.locator('#collectionDialog').is_visible();page.click('#collectionCancel')
    assert page.locator('#collectionNav .collectionRow button').count()==2
    assert page.locator('#collapseCollections svg').count()==1
    page.get_by_role('button',name='Manage collection Roadtrip').click();page.click('#collectionPlay');assert page.locator('#now').inner_text()=='Midnight Echoes'
    page.click('#queueOpen');assert page.locator('.queueRow').count()==1;assert 'Open Roads' in page.locator('#queueList').inner_text();page.click('#queueClose')
    page.get_by_role('button',name='Song actions',exact=True).first.click();assert page.locator('#trackMenu').is_visible();page.get_by_role('button',name='Play next',exact=True).click()
    page.click('#queueOpen');assert page.locator('.queueRow').count()==2;page.get_by_role('button',name='Remove from queue').first.click();assert page.locator('.queueRow').count()==1;page.click('#queueClose')
    page.click('#nextTrack');assert page.locator('#now').inner_text()=='Open Roads'
    page.click('#queueOpen');assert page.locator('.queueRow').count()==0;page.click('#queueClose')
    page.click('#playerPlayPause')
    page.get_by_role('button',name='Song actions',exact=True).first.click()
    page.locator('.exportTrigger').hover()
    assert page.locator('#exportSubmenu').is_visible()
    assert page.locator('#exportSubmenu button').all_text_contents()==['MP3','WAV','WAV 32-bit','FLAC','Opus','AAC','Download original']
    bounds=page.locator('#exportSubmenu').bounding_box();assert bounds['x']>=0 and bounds['x']+bounds['width']<=1440
    if os.environ.get('FQ_MENU_SCREENSHOT'):page.screenshot(path=os.environ['FQ_MENU_SCREENSHOT'])
    page.keyboard.press('Escape');assert not page.locator('#exportSubmenu').is_visible()
    page.get_by_role('button',name='View details for Open Roads').click();assert page.locator('.inspectorArtwork').bounding_box()['height']==64
    assert not page.locator('#trackDetails').get_by_text('Track actions',exact=True).count()
    if os.environ.get('FQ_INSPECTOR_SCREENSHOT'):page.screenshot(path=os.environ['FQ_INSPECTOR_SCREENSHOT'])
    page.click('#closeInspector')
    if os.environ.get('FQ_SCREENSHOT'):page.screenshot(path=os.environ['FQ_SCREENSHOT'])
    page.set_viewport_size({'width':390,'height':844});assert not page.locator('.library').is_visible();page.click('#libraryNav');assert page.locator('.library').is_visible();assert not page.locator('.editor').is_visible()
    assert not errors,errors
    print('Isolated browser DOM smoke passed: 1440x900 and 390x844')
    b.close()
