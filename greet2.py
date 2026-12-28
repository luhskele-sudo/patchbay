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
    p=await up(); ok('version',await p.js('return S.version')=='3.12.1'); ok('launch screen, first time',await p.js('return '+L)); time.sleep(.45); shot('1.png')
    v,t=await p.until('!'+L+'&&!document.querySelector("main").inert',True,6); ok('leaves by itself',v is True,t); ok('marked, so not again',marked()); time.sleep(.6)
    # the update screen in the real window, with the answers made up and the real mouse
    await p.js("""const f=fetch,R=(o)=>new Response(JSON.stringify(o));window.fetch=async(u,o)=>{if(!String(u).endsWith('/api/update'))return f(u,o);const op=JSON.parse(o.body).op;if(op==='check')return R({newest:'3.13.0',old:true,ready:false,news:''});if(op==='notes')return R({text:'## 3.13.0\\n### New\\n- **Player:** a test.\\n'});window.got=1;await new Promise(r=>setTimeout(r,2500));return R({ready:true})};(await import('/ui/update.js')).lookNow()""")
    v,_=await p.until(D,'A new Patchbay is out'); ok('update screen',v=='A new Patchbay is out',v); time.sleep(.8); shot('2.png')
    u=C.windll.user32; h=win32gui.FindWindow(None,'Patchbay'); o=win32gui.ClientToScreen(h,(0,0))
    a,b=json.loads(await p.js('const k=devicePixelRatio,m=(q)=>{const r=document.querySelector(q).getBoundingClientRect();return [(r.x+r.width/2)*k,(r.y+r.height/2)*k]};return JSON.stringify([m(".grab"),m(".uto .next .hole")])'))
    def drag(x,y):
        u.SetCursorPos(int(o[0]+a[0]),int(o[1]+a[1])); time.sleep(.2); u.mouse_event(2,0,0,0,0); time.sleep(.1)
        for i in range(1,21): u.SetCursorPos(int(o[0]+a[0]+(x-a[0])*i/20),int(o[1]+a[1]+(y-a[1])*i/20)); time.sleep(.015)
        time.sleep(.2)
    drag(a[0]+90,a[1]+20); u.mouse_event(4,0,0,0,0); time.sleep(.8); ok('let go halfway: nothing starts',not await p.js('return !!window.got'))
    drag(*b); u.mouse_event(4,0,0,0,0); time.sleep(.5); ok('connected: it starts',await p.js('return !!window.got&&!!document.querySelector(".uto .getting")')); shot('3.png')
    v,_=await p.until(D,'Your update is ready'); ok('ready to restart',v=='Your update is ready' and await p.js('return document.querySelector(".ufoot .main").textContent.trim()')=='Restart now',v); time.sleep(.8); shot('4.png')
    await p.js('document.querySelector("dialog[open]").close()'); quit(); time.sleep(1)
    p=await up(); time.sleep(1); ok('second start: no launch screen',not await p.js('return '+L)); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
