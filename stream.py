A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); print(await p.js('return S.version')); time.sleep(1)
    print('tool',await p.js('return JSON.stringify(await c.api("grabtool",{op:"get"}).catch(e=>({ERR:e.message})))'))
    L='const {lib,music}=await import("/ui/music.js");const nap=t=>new Promise(r=>setTimeout(r,t));'
    st=lambda: p.js(L+'const v=S.pages.player.film.v;return JSON.stringify({id:music.song?.id,t:music.el?.currentTime,dur:music.dur,p:music.playing,w:music.waiting,vt:v.currentTime,vh:v.videoHeight,off:v.currentTime-(music.el?.currentTime||0)})')
    for v in ['dQw4w9WgXcQ','34Na4j8AVgA']:
        t=time.time(); r=await p.js(f'return JSON.stringify(await c.api("streamopen",{{v:"{v}"}}).catch(e=>({{ERR:e.message}})))'); print('open',v,r,round(time.time()-t,1))
    real='ERR' not in r; ok('YouTube answers this computer',real,r)
    if real:
        await p.js('c.go("player");'+L+'for(const [i,v] of [["a","dQw4w9WgXcQ"],["b","34Na4j8AVgA"]])for(const k of [0,1])lib.songs.set(i+k,{id:i+k,web:v,vid:!!k,loose:true,t:"Song "+i,a:"x",l:0});music.start(["a0","b0"],0,false)')
        time.sleep(6); s=json.loads(await st()); ok('real song plays',s['p'] and s['t']>2,s)
        await p.js(L+'music.seek(150)'); time.sleep(4); s=json.loads(await st()); ok('real song seeks',s['t']>151,s)
        for q in ['false','true']:
            await p.js(L+'S.settings.ui={...S.settings.ui,artists:{...S.settings.ui?.artists,hd:'+q+'}};S.pages.player.open(true);music.start(["a1","b1"],0,false)'); time.sleep(9); s=json.loads(await st()); ok('real video '+q,s['p'] and s['vh']>=(720 if q=='true' else 200) and abs(s['off'])<.12,s); shot(f'v{q}.png')
            await p.js(L+'music.seek(100)'); time.sleep(7); s=json.loads(await st()); ok('real video skips '+q,s['t']>102 and abs(s['off'])<.12,s)
            await p.js(L+'music.clear()')
    # artist page and themes in the real window
    print(await p.js('const a=S.pages.player.ar;S.pages.player.open(false);S.pages.player.mode("artists");const r=await c.api("artistfind",{q:"Rick Astley"}).catch(e=>({ERR:e.message}));if(r.found?.[0])a.show(r.found[0]);return JSON.stringify(r).slice(0,200)')); time.sleep(5)
    await p.js('S.openLooks("theme")'); time.sleep(1); await p.js('[...document.querySelectorAll(".looks .btn")].find(b=>b.textContent.includes("Surprise")).click()'); time.sleep(2); ok('surprise on Windows',await p.js('return document.documentElement.dataset.skin')=='surprise'); shot('theme.png')
    time.sleep(1); ok('closed',quit()); subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); ok('surprise is still on',await p.js('return document.documentElement.dataset.skin')=='surprise'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
print('BAD',bad); sys.exit(bad>0)
