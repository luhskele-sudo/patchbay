import ctypes as C, ctypes.wintypes as W, json, time, urllib.request, sys, asyncio, websockets
u=C.WinDLL('user32'); u.SetProcessDpiAwarenessContext(C.c_void_p(-4))
u.WindowFromPoint.argtypes=[W.POINT]; u.WindowFromPoint.restype=W.HWND
u.GetAncestor.restype=W.HWND; u.GetAncestor.argtypes=[W.HWND,C.c_uint]
u.LoadCursorW.restype=C.c_void_p; u.LoadCursorW.argtypes=[C.c_void_p,C.c_void_p]
u.SendMessageW.argtypes=[W.HWND,C.c_uint,C.c_size_t,C.c_ssize_t]
u.GetWindowLongW.argtypes=[W.HWND,C.c_int]
u.GetForegroundWindow.restype=W.HWND
class CI(C.Structure): _fields_=[('cb',W.DWORD),('fl',W.DWORD),('h',C.c_void_p),('p',W.POINT)]
names={u.LoadCursorW(None,v):k for k,v in dict(ARROW=32512,IBEAM=32513,HAND=32649,NWSE=32642,NESW=32643,WE=32644,NS=32645,SIZEALL=32646,WAIT=32514,APPSTART=32650).items()}
def cls(h): b=C.create_unicode_buffer(99); u.GetClassNameW(W.HWND(h),b,99); return b.value
def cur():
    c=CI(); c.cb=C.sizeof(c); u.GetCursorInfo(C.byref(c)); return names.get(c.h, 'NONE' if not c.h else hex(c.h)), c.fl, (c.p.x,c.p.y)
SW,SH=u.GetSystemMetrics(0),u.GetSystemMetrics(1)
def mv(x,y): u.mouse_event(0x8001,int((x*65535+SW/2)/SW)+1,int((y*65535+SH/2)/SH)+1,0,0)
def click(): u.mouse_event(2,0,0,0,0); time.sleep(.05); u.mouse_event(4,0,0,0,0)
def top():
    r=[]
    @C.WINFUNCTYPE(C.c_bool,W.HWND,W.LPARAM)
    def f(h,l):
        t=C.create_unicode_buffer(99); u.GetWindowTextW(W.HWND(h),t,99)
        if t.value=='Patchbay' and u.IsWindowVisible(W.HWND(h)): r.append(h)
        return True
    u.EnumWindows(f,0); return r[0]
def rect(h):
    r=W.RECT(); u.GetWindowRect(W.HWND(h),C.byref(r)); c=W.RECT(); u.GetClientRect(W.HWND(h),C.byref(c)); return (r.left,r.top,r.right,r.bottom),(c.right,c.bottom)
def spot(H,x,y):
    w=u.WindowFromPoint(W.POINT(x,y)); return cls(w), u.SendMessageW(H,0x84,0,(y<<16)|(x&0xffff)), u.GetAncestor(w,2)==H
async def main():
    for i in range(60):
        try:
            t=[x for x in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json')) if x['type']=='page']
            if t: break
        except Exception as e: err=e
        await asyncio.sleep(1)
    else: print('no devtools',err); return
    ws=await websockets.connect(t[0]['webSocketDebuggerUrl'],max_size=None); n=0
    async def js(e):
        nonlocal n; n+=1
        await ws.send(json.dumps(dict(id=n,method='Runtime.evaluate',params=dict(expression=e,awaitPromise=True,returnByValue=True))))
        while 1:
            r=json.loads(await ws.recv())
            if r.get('id')==n: return r['result'].get('result',{}).get('value', r['result'].get('exceptionDetails'))
    H=top(); print('screen',SW,SH,'window',rect(H),'fg',cls(u.GetForegroundWindow()))
    print(await js("""(async()=>{const c=await import('/ui/core.js'),m=await import('/ui/music.js');window.T=c.S;Object.defineProperty(m.music,'playing',{get:()=>true,configurable:true});c.go('player');await new Promise(r=>setTimeout(r,1500));
      window.L={n:0};addEventListener('pointermove',e=>{L.n++;L.x=e.screenX;L.y=e.screenY},true);T.pages.player.open(true);return document.body.className+' '+c.S.native+' '+navigator.userAgent})()"""))
    async def st(tag):
        x,y=cur()[2]; print('%-34s'%tag,cur(),spot(H,x,y),'page',await js("JSON.stringify([L.n,L.x,L.y,document.body.className])"),'fg',u.GetForegroundWindow()==H,flush=True)
    async def sweep(mode):
        r=rect(H)[0]; print('==',mode,rect(H),'style',hex(u.GetWindowLongW(W.HWND(H),-16)&0xffffffff))
        cx,cy=(r[0]+r[2])//2,(r[1]+r[3])//2
        for name,ex,ey in [('top',cx,r[1]),('left',r[0],cy),('right',r[2]-1,cy),('bottom',cx,r[3]-1)]:
            mv(cx,cy); await asyncio.sleep(.2); mv(cx+3,cy); await asyncio.sleep(4.2); await st(name+' idle at centre')
            for k in range(1,41):
                mv(cx+(ex-cx)*k//40,cy+(ey-cy)*k//40); await asyncio.sleep(.02)
                if k in(2,20,36,38,39,40): await asyncio.sleep(.15); await st(f'{name} step {k}/40')
            for d in(2,5,8,11,16): 
                mv(ex+(0 if ex==cx else d if ex<cx else -d),ey+(0 if ey==cy else d if ey<cy else -d)); await asyncio.sleep(.2); await st(f'{name} {d}px in')
            await asyncio.sleep(4); await st(f'{name} rested near edge')
            mv(ex,ey); await asyncio.sleep(4); await st(f'{name} rested ON edge')
            for k in(4,12,40,120): mv(ex+(cx-ex)*k//400,ey+(cy-ey)*k//400); await asyncio.sleep(.2); await st(f'{name} back {k}')
    await sweep('windowed, now playing')
    await js("T.pages.player.wide(true)"); await asyncio.sleep(1.5); await sweep('full screen (F)')
    await js("T.pages.player.wide(false)"); await asyncio.sleep(1.5); await sweep('windowed again')
    u.ShowWindow(W.HWND(H),3); await asyncio.sleep(1); await js("T.pages.player.wide(true)"); await asyncio.sleep(1.5); await sweep('full screen from maximised')
asyncio.run(main())
