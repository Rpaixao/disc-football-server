from playwright.sync_api import sync_playwright
URL='http://127.0.0.1:8091/'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def mk():
        c=b.new_context(viewport={'width':1000,'height':580}); c.add_init_script("window.DF_TEST=1;"); pg=c.new_page(); pg.errs=[]
        pg.on('pageerror',lambda e:pg.errs.append(str(e))); pg.goto(URL); pg.wait_for_timeout(400); return pg
    A=mk()
    A.click('#online'); A.click('#lbHost'); A.wait_for_function("document.getElementById('lbShow').textContent.length==4",timeout=8000)
    code=A.inner_text('#lbShow'); print('code',code)
    # guest uses invite link
    c2=b.new_context(viewport={'width':1000,'height':580}); c2.add_init_script('window.DF_TEST=1;'); B=c2.new_page(); B.errs=[]; B.on('pageerror',lambda e:B.errs.append(str(e))); B.goto(URL+'#'+code); B.wait_for_function("window.__dfNet&&window.__dfNet.net.on",timeout=8000)
    A.wait_for_function("window.__dfNet.net.on",timeout=8000); print('connected',A.evaluate("window.__dfNet.net.id"),B.evaluate("window.__dfNet.net.id"))
    A.wait_for_timeout(3200)
    B.keyboard.down('ArrowDown'); B.wait_for_timeout(1200); B.keyboard.up('ArrowDown')
    A.keyboard.down('ArrowRight'); A.wait_for_timeout(2500)
    ev="(()=>{const m=window.__dfNet.m(),n=window.__dfNet.net;return {ph:m.phase,fr:m.frames,ball:[Math.round(m.ball.x),Math.round(m.ball.y)],hum:m.players.filter(p=>p.human).map(p=>[p.human,Math.round(p.x),Math.round(p.y)]),rtt:n.rtt}})()"
    for i in range(3):
        print('A',A.evaluate(ev)); print('B',B.evaluate(ev)); A.wait_for_timeout(500)
    A.screenshot(path='./n3_host.png'); B.screenshot(path='./n3_guest.png')
    A.keyboard.up('ArrowRight')
    # force end: server side not accessible -> skip; test leave
    B.click('#mbtn'); A.wait_for_timeout(800)
    print('host after guest leaves:',A.inner_text('#lbMsg'))
    # wrong code
    C=mk(); C.click('#online'); C.fill('#lbCode','ZZZZ'); C.click('#lbJoin'); C.wait_for_timeout(1000); print('wrong:',C.inner_text('#lbMsg'))
    print('errs',A.errs,B.errs,C.errs)
    b.close()
