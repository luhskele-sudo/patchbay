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
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); print(v); ok('version',v=='3.6.0',v); time.sleep(1)
    await p.js(f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}});await c.api("libadd",{{path:{json.dumps(M)}}})'); await p.until('(await c.api("library")).songs.length',2)
    n=await p.js('c.go("audio");const l=(await c.api("library")).songs,f=[];for(const s of [...l].sort((a,b)=>a.name<b.name?-1:1))f.push(await c.api("libopen",{id:s.id}));await S.pages.audio.accept(f);const s=S.pages.audio.b;return JSON.stringify([S.pages.audio.now===s,s.P.rate,s.P.tracks.map(t=>t.clips.map(c=>[c.name,c.at,c.len]))])'); ok('two songs open the Studio',json.loads(n)==[True,44100,[[['a söng',0,9],['b %1',9,7]]]],n); time.sleep(1); shot('1.png')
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
    J=lambda e: p.js('const s=S.pages.audio.b;return JSON.stringify('+e+')')
    async def st(): return json.loads(await J('{v0:s.v0,v1:s.v1,W:s.W,t:s.t,play:!!s.live?.playing,f:s.following,th:s.th,tr:s.P.tracks.map(t=>t.clips.map(c=>[c.at,c.in,c.len]))}'))
    def click(a): u.SetCursorPos(*a); time.sleep(.25); u.mouse_event(2,0,0,0,0); time.sleep(.03); u.mouse_event(4,0,0,0,0)
    def wheel(n,d): 
        for _ in range(n): u.mouse_event(0x800,0,0,d,0); time.sleep(.05)
    T=lambda v,px: v['v0']+px/v['W']*(v['v1']-v['v0'])
    await p.js('const s=S.pages.audio.b;s.P.snap=false;s.seek(0);return 1'); key(0x20); time.sleep(1)
    a=await at('[r.left+s.x(9),r.top-12]'); click(a); time.sleep(.6); v=await st(); ok('ruler click seeks while playing',v['play'] and 9.2<v['t']<10.6,v)
    a=await at('[r.left+s.x(2),r.top+55]'); click(a); time.sleep(.6); v=await st(); ok('waveform click seeks while playing',v['play'] and 2.2<v['t']<3.6,v)
    a=await at('[r.left+s.x(12),r.top+55]'); u.SetCursorPos(*a); time.sleep(.3); wheel(6,120); time.sleep(1.2); v=await st(); m=json.loads(await J('[s.time(s.mx)]'))[0]; ok('zoom stays at the mouse while it plays',abs(m-12)<.1 and v['v1']-v['v0']<6 and not v['f'] and v['t']<v['v0'],(m,v)); shot('t1.png')
    key(0x46); key(0x43); a=await at('[r.left+s.x(5),r.top+8]'); b=await at('[r.left+s.x(5),r.top+72]'); drag(a,b); v=await st(); c=sorted(v['tr'][0]); ok('slice tool cuts where the line is',len(c)==3 and abs(c[1][0]-5)<.05 and abs(c[1][1]-c[1][0])<1e-6,v)
    key(0x56); a=await at('[r.left+s.x(7),r.top+55]'); b=await at('[r.left+s.x(7),r.top+55+s.th]'); drag(a,b); v=await st(); ok('clip dropped below gets a track, same time',len(v['tr'])==2 and len(v['tr'][1])==1 and abs(v['tr'][1][0][0]-c[1][0])<1e-6,v); shot('t2.png')
    u.keybd_event(0x12,0,0,0); wheel(4,120); u.keybd_event(0x12,0,2,0); time.sleep(.5); shot('alt.png'); w=await asyncio.wait_for(st(),8); ok('Alt and scroll makes tracks taller',w['th']>v['th']+20,(v['th'],w['th']))
    a=await at('[r.left+s.x(3),r.top+60]'); click(a); time.sleep(.6); v=await st(); ok('still plays and seeks',v['play'] and 3.1<v['t']<4.6 and json.loads(await J('s.live.level(s.live.ana)'))>.01,v); key(0x20); v=await st(); ok('stops',not v['play']); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
