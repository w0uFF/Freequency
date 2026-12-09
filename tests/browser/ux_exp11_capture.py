from pathlib import Path
import os, base64, re
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
web=root/'web'
html=(web/'index.html').read_text()
html=re.sub(r'<script[^>]*></script>|<link[^>]*>', '', html)
for name in ['style.css','appearance.css','workspace.css']:
    html=html.replace('</head>','<style>'+ (web/name).read_text()+'</style></head>')
for asset in ['logo.svg','cover.svg']:
    uri='data:image/svg+xml;base64,'+base64.b64encode((web/asset).read_bytes()).decode()
    html=html.replace('/'+asset,uri)
state={'draft':{'taskType':'text2music','title':'','lyrics':'','style':'','mode':'easy','language':'en','duration':0,'bpm':0,'steps':8,'seed':-1,'thinking':True,'instrumental':False},'settings':{'songwriterEnabled':True},'jobs':[{'id':'demo1','draft':{'title':'Midnight Echoes','lyrics':'[Verse]\nUnder the moon','style':'Alternative rock','mode':'easy','language':'en'},'status':'done','stage':'Ready','format':'wav','favorite':True},{'id':'demo2','draft':{'title':'Open Roads','lyrics':'[Chorus]\nOpen roads','style':'Indie folk','mode':'easy','language':'en'},'status':'done','stage':'Ready','format':'wav'}],'sources':[],'workspace':{'collections':[{'id':'c1','name':'Roadtrip','kind':'playlist','tracks':['demo1']}],'presets':[]},'resourceStage':'Idle'}
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
    page=b.new_page(viewport={'width':1440,'height':900})
    page.set_content(html)
    page.evaluate('state=>{window.fetch=async()=>({ok:true,json:async()=>state,blob:async()=>new Blob(["demo"])});Object.defineProperty(window,"localStorage",{value:{getItem:()=>null,setItem:()=>{}}})}',state)
    for name in ['playback-queue.js','app.js','appearance.js']:
        page.add_script_tag(content=(web/name).read_text())
    page.wait_for_timeout(200)
    page.evaluate("""()=>{const p=document.querySelector('#player');let paused=true;Object.defineProperty(p,'paused',{get:()=>paused});Object.defineProperty(p,'ended',{get:()=>false});Object.defineProperty(p,'duration',{get:()=>185});Object.defineProperty(p,'currentTime',{get:()=>32,set:v=>{}});p.play=()=>{paused=false;p.dispatchEvent(new Event('play'));return Promise.resolve()};p.pause=()=>{paused=true;p.dispatchEvent(new Event('pause'))}}""")
    page.get_by_role('button',name='Play Midnight Echoes').click()
    page.get_by_role('button',name='View details for Midnight Echoes').click()
    page.screenshot(path=str(root/'UX-exp11-inspector.png'))
    page.get_by_role('button',name='Song actions').nth(1).click()
    page.screenshot(path=str(root/'UX-exp11-menu.png'))
    print('Captured UX screenshots')
    b.close()
