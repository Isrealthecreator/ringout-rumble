import sys
sys.path.insert(0,'/home/claude/game')
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch();pg=b.new_page(viewport={'width':1280,'height':800});errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/rumble-site/public/index.html');pg.wait_for_timeout(500)
    pg.click('#toMaps');pg.click('#fight');pg.wait_for_timeout(9000)
    print('offline vs CPU: frame',pg.evaluate('M.frame'),'pct',pg.evaluate('M.f.map(f=>Math.round(f.pct))'),'sin check',pg.evaluate('[Math.sin(1),Math.cos(2),Math.atan2(1,2),Math.hypot(3,4)]'))
    print('errors',errs);b.close()
