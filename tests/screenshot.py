from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_page(viewport={'width':1100,'height':620},device_scale_factor=1.2)
    errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file://'+__import__('os').path.abspath(__import__('os').path.join(__import__('os').path.dirname(__file__),'..','index.html'))+''); pg.wait_for_timeout(1200)
    pg.screenshot(path='./t_menu.png')
    pg.keyboard.press('Enter'); pg.wait_for_timeout(2500)
    pg.screenshot(path='./t_kick.png')
    pg.keyboard.down('ArrowRight'); pg.wait_for_timeout(3500)
    pg.screenshot(path='./t_play1.png')
    pg.keyboard.up('ArrowRight'); pg.keyboard.down('ArrowDown'); pg.wait_for_timeout(2500)
    pg.screenshot(path='./t_play2.png')
    print(errs); b.close()
