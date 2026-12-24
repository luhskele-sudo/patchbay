A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import ctypes, wave, struct, math, random
u=C.windll.user32
M=os.path.join(HERE,'Musik ü'); O=os.path.join(HERE,'Ut å'); os.makedirs(M,exist_ok=True); os.makedirs(O,exist_ok=True); random.seed(4); RAW=[]
for k,(n,d) in enumerate([('a söng',9),('b %1',7)]):
    b=b''.join(struct.pack('<hh',v,-v//2) for i in range(44100*d) for v in [int(9000*math.sin(i*.03*(k+1))*(1-(i%22050)/22050)+random.randint(-900,900))]); RAW.append(b)
    w=wave.open(os.path.join(M,n+'.wav'),'wb'); w.setparams((2,2,44100,0,'NONE','')); w.writeframes(b); w.close()
def win(): return win32gui.FindWindow(None,'Patchbay')
def key(k): u.keybd_event(k,0,0,0); time.sleep(.05); u.keybd_event(k,0,2,0); time.sleep(.5)
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); print(v); ok('version',v=='3.3.0',v); time.sleep(1)
    await p.js(f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}});await c.api("libadd",{{path:{json.dumps(M)}}})'); await p.until('(await c.api("library")).songs.length',2)
    n=await p.js('c.go("audio");const l=(await c.api("library")).songs,f=[];for(const s of [...l].sort((a,b)=>a.name<b.name?-1:1))f.push(await c.api("libopen",{id:s.id}));await S.pages.audio.accept(f);const s=S.pages.audio.b;return JSON.stringify([S.pages.audio.now===s,s.P.rate,s.P.tracks.map(t=>t.clips.map(c=>[c.name,c.at,c.len]))])'); ok('two songs open the Studio',json.loads(n)==[True,44100,[[['a söng',0,9],['b %1',9,7]]]],n); time.sleep(1); shot('1.png')
    exp='const s=S.pages.audio.b;s.o={format:"%s",depth:"16",abitrate:320,normalize:false,part:false};s.drawFoot();await s.export();return 1'
    async def saved(fmt,k):
        await p.js(exp%fmt); v,_=await p.until('[...c.jobs.values()].filter(j=>j.state==="done").length',k); await p.js('c.openTray(false)'); f=sorted((os.path.join(O,x) for x in os.listdir(O)),key=os.path.getmtime); return f[-1] if f else ''
    f=await saved('wav',1); w=wave.open(f); ok('joined file is the originals',w.readframes(w.getnframes())==b''.join(RAW),(f,w.getnframes()))
    # real mouse: play, drag a clip, split by key
    win32gui.SetForegroundWindow(win()); o=win32gui.ClientToScreen(win(),(0,0)); s=await p.js('return devicePixelRatio')
    async def at(js): r=json.loads(await p.js('const s=S.pages.audio.b,r=s.over.getBoundingClientRect();return JSON.stringify('+js+')')); return int(o[0]+r[0]*s),int(o[1]+r[1]*s)
    def drag(a,b):
        u.SetCursorPos(*a); time.sleep(.3); u.mouse_event(2,0,0,0,0); time.sleep(.1)
        for k in range(1,21): u.SetCursorPos(a[0]+(b[0]-a[0])*k//20,a[1]+(b[1]-a[1])*k//20); time.sleep(.02)
        time.sleep(.2); u.mouse_event(4,0,0,0,0); time.sleep(.6)
    # the page can sit below a title bar that isn't part of it, so measure where a click lands
    off=await p.js('window._m=null;addEventListener("pointermove",e=>{window._m=[e.clientX,e.clientY]});return 0'); a=await at('[r.left+200,r.top+50]'); u.SetCursorPos(a[0]-9,a[1]); time.sleep(.2); u.SetCursorPos(*a); time.sleep(.3)
    d=json.loads(await p.js('const r=S.pages.audio.b.over.getBoundingClientRect();return JSON.stringify([r.left+200-window._m[0],r.top+50-window._m[1]])')); o=(o[0]+int(d[0]*s),o[1]+int(d[1]*s)); print('offset',d)
    drag(await at('[r.left+s.x(12),r.top+50]'),await at('[r.left+s.x(9),r.top+50]')); v=await p.js('return JSON.stringify(S.pages.audio.b.P.tracks[0].clips.map(c=>c.at))'); ok('dragging overlaps them',abs(max(json.loads(v))-6)<.4,v); shot('2.png')
    a=await at('[r.left+s.x(3),r.top-12]'); u.SetCursorPos(*a); time.sleep(.2); u.mouse_event(2,0,0,0,0); u.mouse_event(4,0,0,0,0); time.sleep(.4); key(0x53); v=await p.js('return S.pages.audio.b.P.tracks[0].clips.length'); ok('S splits',v==3,v)
    key(0x20); time.sleep(2); v=json.loads(await p.js('const s=S.pages.audio.b;return JSON.stringify([s.live.playing,s.live.t,s.live.level(s.live.ana)])')); ok('Space plays it',v[0] and v[1]>4 and v[2]>.02,v); key(0x20); ok('and stops',not await p.js('return S.pages.audio.b.live.playing'))
    await p.js('S.pages.audio.b.seek(0);S.pages.audio.b.addBeat()'); time.sleep(.8); await p.js('const s=S.pages.audio.b,c=s.P.tracks[0].clips[0];Object.assign(s.P.tracks[0].fx,{reverb:.3});s.respeed(c,{speed:.85});s.commit()'); time.sleep(2.5); shot('3.png')
    f=await saved('mp3',2); ok('mix with beat, speed and reverb',f.endswith('.mp3') and os.path.getsize(f)>300000,(f,f and os.path.getsize(f)))
    v=await p.js('const s=S.pages.audio.b;s.P.name="Mitt ü";await c.api("mixsave",{name:"Mitt ü",...s.body()});return JSON.stringify((await c.api("mixlist")).projects.map(x=>x.name))'); ok('project saved',json.loads(v)==['Mitt ü'],v)
    v=await p.js('const r=await c.api("mixopen",{name:"Mitt ü"});return JSON.stringify([Object.keys(r.files).length,r.lost])'); ok('project opens',json.loads(v)==[2,[]],v); time.sleep(1); was=await p.js('return S.pages.audio.b.P.tracks.map(t=>t.clips.length).join()')
    ok('closes',quit()); subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); time.sleep(1); await p.js('c.go("audio");S.pages.audio.swap(S.pages.audio.b);return 1'); time.sleep(2.5); v=await p.js('return S.pages.audio.b.P.tracks.map(t=>t.clips.length).join()'); ok('mix is back after a restart',v==was,(v,was)); shot('4.png')
    await p.js('c.go("video");S.pages.video.swap(S.pages.video.b);return 1'); time.sleep(.8); shot('5.png'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
print('BAD',bad); sys.exit(bad>0)
