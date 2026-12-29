A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
os.makedirs('data',exist_ok=True); LOG='dc.log'; open(LOG,'w').close(); FK=None
def fake():
    global FK; FK=subprocess.Popen(['node','dcfake.mjs',r'\\.\pipe\discord-ipc-0'],stdout=open(LOG,'a',encoding='utf-8'))
def got(): return [json.loads(l) for l in open(LOG,encoding='utf-8').read().splitlines() if l.startswith('{') and l.endswith('}')]
def acts(): return [m['j']['args']['activity'] for m in got() if m['op']==1]
def wait(f,s=15):
    t=time.time()
    while time.time()-t<s:
        if f(): return True
        time.sleep(.1)
    return False
say='return document.querySelector(".spane [role=status]")?.textContent||""'
async def main():
    fake(); time.sleep(1)
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); ok('version',await p.js('return S.version')=='3.13.1')
    await p.js('S.settings.intro="never";c.go("player");const b=await (await fetch("/ui/icon.svg")).blob();return 1'); time.sleep(3)
    r=await p.js('return c.KEY'); u=await p.js('return location.origin')
    q=urllib.request.Request(u+'/upload',data=open('dc.mp3','rb').read(),headers={'X-Key':r,'X-Name':'dc.mp3'}); f=json.load(urllib.request.urlopen(q))
    await p.js('await S.pages.player.accept(['+json.dumps(f)+']);return 1'); time.sleep(1.5)
    ok('off: nothing sent',got()==[],got())
    await p.js('S.openSettings("discord");document.querySelector(".spane .check input").click();return 1')
    ok('card arrives',wait(lambda:acts())); a=(acts() or [{}])[-1] or {}; print(json.dumps(a),flush=True)
    ok('lines',a.get('details')=='Blinding Lights' and a.get('state')=='The Weeknd' and a['assets'].get('large_text')=='After Hours')
    ok('real cover from Apple or Deezer','mzstatic.com' in a['assets']['large_image'] or 'dzcdn' in a['assets']['large_image'])
    c=urllib.request.urlopen(urllib.request.Request(a['assets']['large_image'],headers={'User-Agent':'x'})); ok('cover opens',c.status==200 and c.headers['content-type'].startswith('image/'))
    ok('answered a ping',wait(lambda:any(m['op']==4 for m in got())))
    v,_=await p.until(say[7:],'Connected to Discord as Tester ë'); ok('says who',v=='Connected to Discord as Tester ë',v); time.sleep(1.2); ImageGrab.grab().save('1.png')
    n=len(acts()); await p.js('(await import("/ui/music.js")).music.seek(100);return 1'); ok('seek',wait(lambda:len(acts())>n and abs(time.time()-acts()[-1]['timestamps']['start']-100)<3))
    await p.js('(await import("/ui/music.js")).music.pause();return 1'); ok('pause clears',wait(lambda:acts()[-1] is None))
    FK.kill(); v,_=await p.until('('+say[7:]+').startsWith("Waiting")',True); ok('Discord closed',v is True,v)
    await p.js('(await import("/ui/music.js")).music.play();return 1'); n=len(acts()); time.sleep(1); fake(); ok('Discord back',wait(lambda:len(acts())>n and acts()[-1]))
    q=urllib.request.Request(u+'/upload',data=open('dc2.mp3','rb').read(),headers={'X-Key':r,'X-Name':'dc2.mp3'}); f=json.load(urllib.request.urlopen(q))
    await p.js('await S.pages.player.accept(['+json.dumps(f)+']);return 1'); ok('leak arrives',wait(lambda:(acts()[-1] or {}).get('details')=='WE DONT TRUST YOÜ',30)); a=acts()[-1]; print(json.dumps(a),flush=True)
    ok('leak has the cover of its album','mzstatic.com' in a['assets']['large_image'] or 'dzcdn' in a['assets']['large_image'],a['assets']['large_image'])
    g=await p.js('document.querySelectorAll("dialog").forEach(d=>d.close());c.go("player");S.pages.player.open(false);S.pages.player.mode("artists");const a=S.pages.player.ar,d=await a.record("MPREb_kVTjCl2MN8U");a.toPlaylist(a.songsOf(d));return document.querySelector("dialog[open] h2").textContent'); ok('album: offers the download',g=='Download all 14?',g)
    t=time.time(); h=win32gui.FindWindow(None,'Patchbay'); win32gui.PostMessage(h,win32con.WM_CLOSE,0,0); ok('closes promptly',wait(lambda:procs()==0,8),time.time()-t); ok('and the line with it',wait(lambda:got()[-1]['op']=='gone'))
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; ImageGrab.grab().save('err.png')
FK and FK.kill(); subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
