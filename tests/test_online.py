import sys,time,json
from playwright.sync_api import sync_playwright
URL='http://localhost:8099/'
RAND="""()=>{let s=%d;const r=()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296};let held={},t=0;
 window.readInput=function(i){t++;if(t%%12===0){held={l:r()<.3,r:r()<.5,u:r()<.15,d:r()<.1,jump:r()<.2,atk:r()<.5,spc:r()<.25,shd:r()<.15};if(%d)held.r=true}return Object.assign({},held)}}"""
with sync_playwright() as p:
    b=p.chromium.launch();pages=[]
    errs=[]
    for n,name in enumerate(['Alpha_One','Beta_Two']):
        ctx=b.new_context(viewport={'width':1280,'height':800});pg=ctx.new_page()
        pg.on('pageerror',lambda e,n=n:errs.append((n,str(e))))
        pg.on('console',lambda m,n=n:errs.append((n,m.text)) if m.type=='error' else None)
        pg.goto(URL);pg.wait_for_timeout(400)
        pg.click('#mode button[data-v=online]');pg.fill('#auName',name);pg.fill('#auPw','hunter2hunter2');pg.click('#auSignup')
        pg.wait_for_selector('#onAcct:not([hidden])',timeout=5000)
        print(name,'rank chip:',pg.inner_text('#acRank'))
        pages.append(pg)
    for pg in pages:pg.click('#onQuick')
    for pg in pages:pg.wait_for_function('ONL.peer',timeout=8000)
    print('status',pages[0].inner_text('#onStatus'))
    pages[0].click('#grid .tile:nth-child(3)');pages[1].click('#grid .tile:nth-child(9)')
    pages[0].wait_for_timeout(300)
    print('who1',pages[0].inner_text('#info1 .who'),'| opp name',pages[0].inner_text('#info1 .nm'))
    for pg in pages:pg.click('#toMaps')
    for pg in pages:pg.wait_for_function('ONL.match',timeout=8000)
    print('match started; stage',pages[0].evaluate('M.stage.name'),pages[1].evaluate('M.stage.name'))
    for i,pg in enumerate(pages):pg.evaluate(RAND%(1234+i,1 if i==0 else 0))
    t0=time.time();last=0
    while time.time()-t0<240:
        pages[0].wait_for_timeout(5000)
        st=[pg.evaluate('({F:ONL.F,o:!!M.over,h:simHash(),s:M.f.map(f=>f.stocks),d:ONL.desync})') for pg in pages]
        print(int(time.time()-t0),st)
        if all(s['o'] for s in st):break
    for pg in pages:pg.wait_for_function('ONL.rated',timeout=8000)
    print('rated A',pages[0].evaluate('ONL.rated'),'| B',pages[1].evaluate('ONL.rated'))
    pages[0].wait_for_timeout(2000)
    print('overlay A:',pages[0].inner_text('#overlay').replace('\n',' | '))
    print('errors',errs)
    b.close()
