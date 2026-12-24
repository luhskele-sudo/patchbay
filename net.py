A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import wave,multiprocessing as mp
def noise(n,mb):
    w=wave.open(n,'wb'); w.setparams((2,2,44100,0,'NONE','')); [w.writeframes(os.urandom(1<<20)) for _ in range(mb)]; w.close()
BURN='while 1: pass'
async def main():
    M=os.path.join(HERE,'m'); os.makedirs(M,exist_ok=True); [noise(os.path.join(M,f'{x}.wav'),40) for x in 'abc']
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); print(await p.js('return S.version')); time.sleep(1)
    await p.js(f'await c.api("libadd",{{path:{json.dumps(M)}}})'); await p.until('(await c.api("library")).songs.length',3)
    await p.js('window.F=[];for(const s of (await c.api("library")).songs)F.push(await c.api("libopen",{id:s.id}));c.go("spectrum");return 1')
    async def go(tag,n,pair=False):
        for i in range(n):
            t=time.time(); await p.js('const s=S.pages.spectrum;window.R=null;'+('s.pair(F[0],F[1])' if pair else f's.load(F[{i}%3])')+'.then(()=>{window.R=s.loaded?"ok":(document.querySelector(".page[data-tab=spectrum] .busy .bad")?.textContent||"?")},e=>{window.R="threw "+e.message});return 1')
            v=None
            while v is None and time.time()-t<60: v=await p.js('return window.R'); await asyncio.sleep(.2)
            ok(tag,v=='ok',(v,round(time.time()-t,1)))
    await go('idle',3)
    print('play',await p.js('const m=await import("/ui/music.js");window.K=Object.keys(m);return JSON.stringify(K)'))
    await p.js('window.AU=new Audio(c.url("/song/"+(await c.api("library")).songs[0].id));AU.volume=.1;AU.play();return 1'); time.sleep(1); print('t',await p.js('return AU.currentTime'))
    await go('playing',8); await go('playing, two files',6,True)
    b=[subprocess.Popen([sys.executable,'-c',BURN]) for _ in range(os.cpu_count()*2)]
    await go('playing, busy',2); [x.kill() for x in b]
    await p.js('await c.api("convert",{items:F.map(f=>({id:f.id,format:"flac"})),options:{}}).catch(e=>e.message);return 1'); await go('playing, converting',6); shot('n.png'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1
print('BAD',bad); sys.exit(0)
