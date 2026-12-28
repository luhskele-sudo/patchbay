A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
KEY=r'Software\Patchbay session'
def marked():
    try: winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CURRENT_USER,KEY)); return True
    except OSError: return False
L='!!document.querySelector(".launch")'; D='document.querySelector("dialog[open] h2")?.textContent||""'
async def up(exe='Patchbay.exe'):
    subprocess.Popen([exe]); p=await Page().on(); await p.until('!!S.version',True); return p
seen=lambda: json.load(open('data/settings.json')).get('seen')
async def main():
    ok('nothing marked yet',not marked())
    # someone who used 3.11.0, for real
    old=urllib.request.urlopen('https://raw.githubusercontent.com/luhskele-sudo/patchbay/download/Patchbay-3.11.0.exe').read()
    a=b"--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate"; new=open('Patchbay.exe','rb').read()
    open('Patchbay.exe','wb').write(old.replace(a,b"--remote-debugging-port=9222".ljust(len(a))))
    p=await up(); time.sleep(2); ok('3.11.0 ran',await p.js('return S.version')=='3.11.0'); await p.js('await c.api("settings",{parallel:3})'); ok('closed',quit()); time.sleep(1)
    open('Patchbay.exe','wb').write(new)
    p=await up(); ok('launch screen, first time',await p.js('return '+L)); time.sleep(.7); shot('1.png'); time.sleep(3); shot('2.png'); ok('session marked',marked())
    try: winreg.CreateKey(winreg.HKEY_CURRENT_USER,KEY+r'\x'); ok('the mark is gone after signing out',False)
    except OSError as e: ok('the mark is gone after signing out (volatile)',e.winerror==1021,e.winerror)
    await p.js('document.querySelectorAll(".jack")[5].click()'); v,t=await p.until(D,"You're now on Patchbay 3.12.0"); ok('then the rundown',v=="You're now on Patchbay 3.12.0",(v,t)); ok('on the page that was picked',await p.js('return S.tab')=='player' and not await p.js('return '+L)); time.sleep(1); shot('3.png')
    ok('kept settings',await p.js('return S.settings.parallel')==3); ok('not noted before it is closed',seen()!='3.12.0',seen())
    await p.js('document.querySelector("dialog .dh .btn").click()'); time.sleep(1); ok('noted after the X',seen()=='3.12.0',seen())
    await p.js('S.openSettings("open")'); time.sleep(1); ok('right-click setting is there',await p.js('return document.querySelector(".spane").textContent.includes("right-click")')); shot('4.png'); await p.js('document.querySelector("dialog[open]").close()'); ok('closed',quit()); time.sleep(1)
    p=await up(); time.sleep(1.5); ok('second start: no launch screen, no rundown',not await p.js('return '+L) and await p.js('return '+D)=='',await p.js('return '+D)); await p.js('await c.api("settings",{intro:"always"})'); quit(); time.sleep(1)
    p=await up(); ok('every time',await p.js('return '+L)); await p.js('location.reload()'); time.sleep(3); ok('not again after a reload',not await p.js('return '+L)); quit(); time.sleep(1)
    subprocess.Popen(['Patchbay.exe','--open=spectrum',W3[0]]); p=await Page().on(); v,_=await p.until('S.tab+S.pages.spectrum?.files.length','spectrum1'); ok('opened with a file: straight there',v=='spectrum1' and not await p.js('return '+L),v); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
