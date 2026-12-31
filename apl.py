A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
O=os.path.join(HERE,'Ut å'); os.makedirs(O,exist_ok=True); G='S.pages.grab'
async def note(p): return await p.js(f'return {G}.note.innerText')
async def found(p,secs):
    t=time.time()
    while time.time()-t<secs:
        n=await note(p)
        if n and not n.startswith('Looking'): break
        await asyncio.sleep(.3)
    return n,round(time.time()-t,1),await p.js(f'const f={G}.found||[];return JSON.stringify([f.length,f.filter(x=>x.url).length,f.filter(x=>x.far||x.none||x.err).map(x=>[x.title,x.by,x.err||(x.far?"far":"none")])])')
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); ok('version',v=='3.18.0',v)
    await p.js('document.querySelector(".launch")?.remove();'+f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}})')
    print('tool',await p.js('return JSON.stringify(await c.api("grabtool",{op:"get"}).catch(e=>e.message))'))
    await p.js(f'c.go("grab");{G}.tool=null;await {G}.enter();{G}.ask("https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb")')
    n,t,f=await found(p,90); r=json.loads(f); ok('Today\'s Hits read and matched',r[0]>=40 and r[1]>=r[0]*.9,[n,t,f]); shot('1.png')
    # YouTube may turn this machine away, so what a real save does is only reported
    print('save',await p.js(f'const g={G},x=g.found.find(x=>x.v);await g.grab([x]);for(let i=0;i<450&&["waiting","running"].includes(x.job?.state);i++)await new Promise(r=>setTimeout(r,100));return JSON.stringify([x.title,x.job?.state,x.job?.note,x.job?.error])'))
    r=await p.js('return JSON.stringify(await c.api("findcovers",{}).catch(e=>e.message))')
    await p.js(f'{G}.ask("https://music.apple.com/gb/playlist/x/pl.c125e4b2998a4015abbe6b9ae90d5479")'); await asyncio.sleep(3)
    n,t,f=await found(p,270); r=json.loads(f); ok('300 songs, says that is the most',r[0]>=290 and r[1]>=r[0]*.95 and '300' in n,[n,t,f]); shot('2.png')
    await p.js(f'{G}.ask("https://music.apple.com/us/playlist/x/pl.u-doesnotexist123")'); await asyncio.sleep(4); n=await note(p); ok('missing one',"doesn't show a playlist" in n,n); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
