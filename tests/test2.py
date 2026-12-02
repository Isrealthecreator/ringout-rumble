import json,urllib.request
from playwright.sync_api import sync_playwright
URL='http://localhost:8099/'
def post(path,o):
    try:
        r=urllib.request.urlopen(urllib.request.Request(URL+path,json.dumps(o).encode(),{'content-type':'application/json'}));return r.status,json.load(r)
    except urllib.error.HTTPError as e:return e.code,json.load(e)
print('dup name',post('api/register',{'name':'alpha_one','password':'abcdefgh12'}))
print('bad pw',post('api/login',{'name':'Alpha_One','password':'nope-nope'}))
print('short pw',post('api/register',{'name':'Gamma','password':'abc'}))
print('good login',post('api/login',{'name':'ALPHA_ONE','password':'hunter2hunter2'})[0])
with sync_playwright() as p:
    b=p.chromium.launch();pgs=[]
    for name in ['Alpha_One','Beta_Two']:
        pg=b.new_context(viewport={'width':1280,'height':800}).new_page();pg.goto(URL);pg.wait_for_timeout(300)
        pg.click('#mode button[data-v=online]');pg.fill('#auName',name);pg.fill('#auPw','hunter2hunter2');pg.click('#auLogin')
        pg.wait_for_selector('#onAcct:not([hidden])');pgs.append(pg)
    print('rank after login',pgs[0].inner_text('#acRank'),pgs[1].inner_text('#acRank'))
    # friendly room
    pgs[0].click('#onCreate');pgs[0].wait_for_function('ONL.code');code=pgs[0].evaluate('ONL.code');print('code',code)
    pgs[1].fill('#onCode',code.lower());pgs[1].click('#onJoin')
    for pg in pgs:pg.wait_for_function('ONL.peer',timeout=5000)
    print('guest tomaps:',pgs[1].inner_text('#toMaps'),pgs[1].is_disabled('#toMaps'),'| host:',pgs[0].inner_text('#toMaps'))
    pgs[0].click('#toMaps');pgs[0].click('#fight')
    for pg in pgs:pg.wait_for_function('ONL.match',timeout=5000)
    pgs[0].wait_for_timeout(1500)
    print('room match F',[pg.evaluate('ONL.F') for pg in pgs],'ranked',pgs[0].evaluate('ONL.ranked'))
    # guest leaves casual: no rating change
    pgs[1].evaluate('toMenu()');pgs[0].wait_for_timeout(600)
    print('host sees:',pgs[0].inner_text('#overlay').replace('\n',' | '))
    pgs[0].click('#overlay button');pgs[0].wait_for_timeout(300)
    print('hiddenAttr',[pg.evaluate("[document.getElementById('onLeave').hidden, document.getElementById('onAcct').hidden, getComputedStyle(document.getElementById('online')).display, document.body.className]") for pg in pgs])
    print('roles',[pg.evaluate('[ONL.role,ONL.code,ONL.peer,ONL.state]') for pg in pgs])
    pgs[0].click('#onLeave');pgs[1].wait_for_function('!ONL.role',timeout=5000);print('guest after host left:',pgs[1].inner_text('#onStatus'))
    # ranked forfeit
    for pg in pgs:pg.click('#onQuick')
    for pg in pgs:pg.wait_for_function('ONL.peer',timeout=8000)
    for pg in pgs:pg.click('#toMaps')
    for pg in pgs:pg.wait_for_function('ONL.match',timeout=8000)
    pgs[0].wait_for_timeout(1500)
    pgs[0].evaluate('toMenu()')       # Alpha forfeits
    pgs[1].wait_for_function('ONL.rated',timeout=6000)
    print('forfeit: Beta rated',pgs[1].evaluate('ONL.rated'))
    pgs[0].wait_for_function('ONL.rated',timeout=6000);print('Alpha rated',pgs[0].evaluate('ONL.rated'))
    b.close()
print(urllib.request.urlopen(URL+'api/leaderboard').read().decode())
