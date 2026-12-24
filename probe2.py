import sys; A=sys.argv; src=open('probe.py').read(); exec(src[:src.index('async def main')])
import ctypes as C
scale,how=int(A[1]),A[2]
class DM(C.Structure): _fields_=[('n',C.c_wchar*32),('sv',W.WORD),('dv',W.WORD),('size',W.WORD),('ex',W.WORD),('fields',W.DWORD),('px',C.c_long),('py',C.c_long),('o',W.DWORD),('fo',W.DWORD),('a',C.c_short*5),('form',C.c_wchar*32),('lp',W.WORD),('bpp',W.DWORD),('w',W.DWORD),('h',W.DWORD),('fl',W.DWORD),('hz',W.DWORD),('rest',W.DWORD*8)]
def res(w,h):
    d=DM(); d.size=C.sizeof(d); d.w,d.h=w,h; d.fields=0x180000; return u.ChangeDisplaySettingsW(C.byref(d),0)
class LU(C.Structure): _fields_=[('l',W.DWORD),('h',C.c_long)]
class HD(C.Structure): _fields_=[('type',C.c_int),('size',W.DWORD),('ad',LU),('id',W.DWORD)]
class GS(C.Structure): _fields_=[('hd',HD),('mn',C.c_int),('cur',C.c_int),('mx',C.c_int)]
class SS(C.Structure): _fields_=[('hd',HD),('rel',C.c_int)]
def setscale(p):
    n,m=W.DWORD(),W.DWORD(); u.GetDisplayConfigBufferSizes(2,C.byref(n),C.byref(m)); P=(C.c_ubyte*(72*n.value))(); M=(C.c_ubyte*(64*m.value))()
    r=u.QueryDisplayConfig(2,C.byref(n),P,C.byref(m),M,None); ad=LU.from_buffer_copy(bytes(P[:8])); sid=int.from_bytes(bytes(P[8:12]),'little')
    g=GS(); g.hd=HD(-3,C.sizeof(GS),ad,sid); a=u.DisplayConfigGetDeviceInfo(C.byref(g)); L=[100,125,150,175,200,225,250,300,350]
    s=SS(); s.hd=HD(-4,C.sizeof(SS),ad,sid); s.rel=g.mn+L.index(p); b=u.DisplayConfigSetDeviceInfo(C.byref(s)); print('scale',r,a,(g.mn,g.cur,g.mx),b)
if A[3:]==['setup']:
    print('res',res(1920,1080)); time.sleep(1); setscale(scale); time.sleep(1); sys.exit()
u.GetDpiForWindow.argtypes=[W.HWND]
async def main():
    for i in range(60):
        try:
            t=[x for x in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json')) if x['type']=='page']
            if t: break
        except Exception as e: pass
        await asyncio.sleep(.5)
    ws=await websockets.connect(t[0]['webSocketDebuggerUrl'],max_size=None); n=0
    async def js(e):
        nonlocal n; n+=1
        await ws.send(json.dumps(dict(id=n,method='Runtime.evaluate',params=dict(expression=e,awaitPromise=True,returnByValue=True))))
        while 1:
            r=json.loads(await ws.recv())
            if r.get('id')==n: return r['result'].get('result',{}).get('value', r['result'].get('exceptionDetails'))
    H=top(); await asyncio.sleep(1); print('screen',SW,SH,'dpi',u.GetDpiForWindow(H),rect(H))
    print(await js("""(async()=>{const c=await import('/ui/core.js'),m=await import('/ui/music.js'),th=await import('/ui/themes.js'),nv=await import('/ui/nav.js');window.T=c.S;window.nav=(k)=>{th.keep({nav:k});nv.fits()};nav('top');Object.defineProperty(m.music,'playing',{get:()=>true,configurable:true});c.go('player');await new Promise(r=>setTimeout(r,1200));window.L={n:0};addEventListener('pointermove',e=>{L.n++;L.x=e.clientX*devicePixelRatio;L.y=e.clientY*devicePixelRatio},true);T.pages.player.open(true);await new Promise(r=>setTimeout(r,900));return devicePixelRatio+' '+innerWidth+'x'+innerHeight+' '+document.body.className})()"""))
    async def enter():
        if how=='f': u.keybd_event(0x46,0,0,0); u.keybd_event(0x46,0,2,0)
        elif how=='dbl':
            r=rect(H)[0]; mv((r[0]+r[2])//2,r[1]+(r[3]-r[1])//4); await asyncio.sleep(.2); click(); time.sleep(.06); click()
        else:
            b=json.loads(await js("(()=>{const r=T.pages.player.fullB.getBoundingClientRect(),d=devicePixelRatio;return JSON.stringify([(r.x+r.width/2)*d,(r.y+r.height/2)*d])})()")); p=W.POINT(0,0); u.ClientToScreen(W.HWND(H),C.byref(p)); mv(p.x+int(b[0]),p.y+int(b[1])); await asyncio.sleep(.3); click()
        await asyncio.sleep(1.5)
    bad=tot=0
    async def look(tag,moved=True,show=False):
        nonlocal bad,tot
        name,fl,(x,y)=cur(); s=spot(H,x,y); nn,px,py,k=json.loads(await js("JSON.stringify([L.n,L.x,L.y,document.body.className])")); tot+=1
        ok=s[0]=='Chrome_RenderWidgetHostHWND' and (not moved or (abs(px-x)<3 and abs(py-y)<3 and 'idle' not in k and name!='NONE'))
        if not ok: bad+=1
        if show or not ok: print('ok ' if ok else 'BAD',tag,(name,fl,x,y),s,[nn,px,py,k],flush=True)
    for turn in (1,2):
        await enter(); print('turn',turn,'full:',await js("T.pages.player.full+' '+innerWidth+'x'+innerHeight+' '+document.body.className"),rect(H),hex(u.GetWindowLongW(H,-16)&0xffffffff),'webview',rect(u.FindWindowExW(W.HWND(H),None,None,None)))
        r=rect(H)[0]; cx,cy=(r[0]+r[2])//2,(r[1]+r[3])//2
        for E,ex,ey in [('top',cx,r[1]),('left',r[0],cy),('right',r[2]-1,cy),('bottom',cx,r[3]-1)]:
            mv(cx,cy); await asyncio.sleep(.1)
            for k in range(1,31): mv(round(cx+(ex-cx)*k/30),round(cy+(ey-cy)*k/30)); await asyncio.sleep(.012)
            for k in range(6): u.mouse_event(1,(ex>cx)*40-(ex<cx)*40,(ey>cy)*40-(ey<cy)*40,0,0); await asyncio.sleep(.03)
            await asyncio.sleep(.15); await look(E+' pushed against edge'); await asyncio.sleep(3.6); await look(E+' rested',False,turn==1)
            for d in(3,8,14,40): mv(ex+(0 if ex==cx else d if ex<cx else -d),ey+(0 if ey==cy else d if ey<cy else -d)); await asyncio.sleep(.12); await look(f'{E} {d}px in after rest')
        if turn==1: await js("T.pages.player.wide(false)"); await asyncio.sleep(1.2)
    from PIL import ImageGrab
    async def shot(t): im=ImageGrab.grab().convert('RGB').resize((192,108)); print('SHOT',t,'colours',len(set(im.getdata())),'mean',[round(sum(c)/len(c)) for c in zip(*im.getdata())])
    await shot('full'); print('frames/s',await js("new Promise(r=>{let n=0;const t=performance.now();(function f(){n++;performance.now()-t<3000?requestAnimationFrame(f):r(n/3)})()})"))
    await js("T.pages.player.wide(false)"); await asyncio.sleep(1.2); await shot('windowed'); print('gone back',rect(H))
    print('cmdline', await js("navigator.userAgent"))
    print('gaps',await js("""(async()=>{const o={};for(const k of ['panel','compact','flush','islands','top','dock','tuck']){nav(k);await new Promise(r=>setTimeout(r,450));const w=innerWidth,h=innerHeight,s=new Set();for(let f=.02;f<1;f+=.02)for(const d of [0,2,5,9,14])for(const [x,y] of [[w*f,d],[w*f,h-1-d],[d,h*f],[w-1-d,h*f]]){const e=document.elementFromPoint(x,y);if(!e?.closest('.player'))s.add(`${e?.tagName}.${e?.className}@${x|0},${y|0}`)}o[k]=[s.size,...[...s].slice(0,3)]}return JSON.stringify(o)})()"""))
    print('TOTAL',tot,'BAD',bad)
asyncio.run(main())
