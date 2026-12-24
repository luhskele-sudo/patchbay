import subprocess, os, sys, time, json, asyncio, wave, struct, math, urllib.request, websockets, winreg, shutil, ctypes as C, traceback
import win32gui_struct, win32gui, win32con, win32process, pythoncom
from win32com.shell import shell, shellcon
from PIL import Image, ImageGrab
pythoncom.OleInitialize()
HERE=os.getcwd(); F=os.path.join(HERE,'files, with & odd (names)'); os.makedirs(F,exist_ok=True)
def wav(n,hz):
    p=os.path.join(F,n)
    with wave.open(p,'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(44100); w.writeframes(b''.join(struct.pack('<hh',*(int(9000*math.sin(i*hz/7018)),)*2) for i in range(88200)))
    return p
W3=[wav('a söng.wav',440),wav('b.wav',880),wav('c %1.wav',1200)]
PNG=os.path.join(F,'p.png'); Image.new('RGB',(300,200),'teal').save(PNG)
TS=os.path.join(F,'code.ts'); open(TS,'w').write('let a = 1')
bad=0
def ok(n,c,x=''):
    global bad; bad+=not c; print('PASS' if c else 'FAIL',n,x,flush=True)
def items(h,cm2=None):
    r=[]
    for i in range(win32gui.GetMenuItemCount(h)):
        info,ex=win32gui_struct.EmptyMENUITEMINFO()
        win32gui.GetMenuItemInfo(h,i,True,info); t=win32gui_struct.UnpackMENUITEMINFO(info); r.append((t.text,t.wID,t.hSubMenu,i))
    return r
def popup(cm,sub,pos):      # IContextMenu2::HandleMenuMsg, which pywin32 doesn't have
    import re,uuid
    p=int(re.search(r'obj at 0x([0-9A-Fa-f]+)',repr(cm))[1],16); vt=lambda q,i,*a: C.WINFUNCTYPE(C.c_long,C.c_void_p,*a)(C.cast(C.cast(q,C.POINTER(C.c_void_p))[0],C.POINTER(C.c_void_p))[i])
    iid=(C.c_byte*16)(*[b-256 if b>127 else b for b in uuid.UUID('000214f4-0000-0000-c000-000000000046').bytes_le]); q=C.c_void_p()
    r=vt(p,0,C.c_void_p,C.c_void_p)(p,C.cast(iid,C.c_void_p),C.cast(C.byref(q),C.c_void_p)); assert r==0,hex(r&0xffffffff)
    vt(q.value,6,C.c_uint,C.c_size_t,C.c_ssize_t)(q.value,win32con.WM_INITMENUPOPUP,sub,pos); vt(q.value,2)(q.value)
def ctx(paths):
    d=shell.SHGetDesktopFolder(); _,fp,_=d.ParseDisplayName(0,None,F)[0],d.ParseDisplayName(0,None,F)[1],0
    f=d.BindToObject(fp,None,shell.IID_IShellFolder)
    pid=[f.ParseDisplayName(0,None,os.path.basename(p))[1] for p in paths]
    _,cm=f.GetUIObjectOf(0,pid,shell.IID_IContextMenu,0)
    h=win32gui.CreatePopupMenu(); cm.QueryContextMenu(h,0,1,0x7fff,shellcon.CMF_EXPLORE)
    me=[x for x in items(h) if x[0]=='Patchbay']
    if not me: return cm,h,None
    sub=me[0][2]; popup(cm,sub,me[0][3])
    return cm,h,{t:i for t,i,_,_ in items(sub)}
def pick(paths,word):
    cm,h,m=ctx(paths)
    cm.InvokeCommand((0,0,m[word]-1,None,None,win32con.SW_SHOWNORMAL,0,0))
def procs(): return int(subprocess.run(['powershell','-c','@(Get-Process Patchbay -ea 0).Count'],capture_output=True,text=True).stdout.strip() or 0)
def reg(k):
    try: return winreg.QueryValue(winreg.HKEY_CURRENT_USER,k)
    except OSError: return None
def ps(word,want=20):
    pass
class Page:
    async def on(self):
        for i in range(80):
            try:
                t=[x for x in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json')) if x['type']=='page']
                if t: break
            except Exception: pass
            await asyncio.sleep(.25)
        self.ws=await websockets.connect(t[0]['webSocketDebuggerUrl'],max_size=None); self.n=0; return self
    async def js(self,e):
        self.n+=1; await self.ws.send(json.dumps(dict(id=self.n,method='Runtime.evaluate',params=dict(expression='(async()=>{const c=await import("/ui/core.js"),S=c.S;'+e+'})()',awaitPromise=True,returnByValue=True))))
        while 1:
            r=json.loads(await self.ws.recv())
            if r.get('id')==self.n: return r['result'].get('result',{}).get('value',r['result'].get('exceptionDetails'))
    async def until(self,e,want,secs=20):
        t0=time.time()
        while time.time()-t0<secs:
            v=await self.js('return '+e)
            if v==want: break
            await asyncio.sleep(.15)
        return v,round(time.time()-t0,1)
def quit():
    h=win32gui.FindWindow(None,'Patchbay'); win32gui.PostMessage(h,win32con.WM_CLOSE,0,0)
    for i in range(60):
        if not procs(): return True
        time.sleep(.1)
def shot(n):
    import io,base64; b=io.BytesIO(); ImageGrab.grab().convert('RGB').save(b,'JPEG',quality=70); e=base64.b64encode(b.getvalue()).decode()
    for i in range(0,len(e),4000): print('IMG',n,e[i:i+4000])
TAGS='JSON.stringify([S.tab,(S.pages.tags.rows||[]).map(r=>r.stem).sort()])'
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); print(await p.until('!!S.version',True)); time.sleep(1)
    ok('mark',(reg(r'Software\Classes\Patchbay.menu') or '').endswith('Patchbay.exe'),reg(r'Software\Classes\Patchbay.menu'))
    for n,x in [('one',W3[:1]),('three',W3),('png',[PNG]),('ts',[TS]),('mixed',[W3[0],PNG])]:
        m=ctx(x)[2]; print('   ',n,m and list(m))
    ok('one song menu',list(ctx(W3[:1])[2] or [])==['Play','Edit tags','Edit audio','Spectrum','Convert','Details'])
    ok('ts left alone',ctx([TS])[2] is None)
    other=subprocess.Popen(['notepad.exe']); time.sleep(2)
    pick(W3,'Edit tags'); want=json.dumps(['tags',['a söng','b','c %1']],ensure_ascii=False,separators=(',',':'))
    v,t=await p.until(TAGS,want); ok('tags, three, window open',v==want,(v,t)); time.sleep(1)
    fg=win32gui.GetWindowText(win32gui.GetForegroundWindow()); ok('came to the front',fg=='Patchbay',fg); ok('one process',procs()==1,procs()); shot('1.png')
    win32gui.ShowWindow(win32gui.FindWindow(None,'Patchbay'),win32con.SW_MINIMIZE); time.sleep(1)
    pick(W3[:1],'Spectrum'); v,t=await p.until('S.tab+S.pages.spectrum.files.length+S.pages.spectrum.loaded','spectrum1true'); ok('spectrum, from minimized',v=='spectrum1true',(v,t))
    ok('restored',not win32gui.IsIconic(win32gui.FindWindow(None,'Patchbay'))); shot('2.png')
    pick(W3[:2],'Spectrum'); v,t=await p.until('S.tab+S.pages.spectrum.files.length','spectrum2'); ok('spectrum, two compared',v=='spectrum2',(v,t))
    pick([PNG],'Edit image'); v,t=await p.until('S.tab+S.pages.image.f?.name','imagep.png'); ok('image',v=='imagep.png',(v,t))
    pick(W3[:1],'Play'); v,t=await p.until('S.tab+S.pages.player.now','playertrue'); ok('play',v=='playertrue',(v,t))
    await p.js('await S.pages.tags.clear?.()'); ok('closed',quit())
    t0=time.time(); pick(W3[2:],'Edit audio'); p=await Page().on(); v,t=await p.until('S.tab+S.pages.audio.a.f?.name','audioc %1.wav'); ok('edit audio, was closed',v=='audioc %1.wav',(v,round(time.time()-t0,1)))
    ok('closed',quit()); pick(W3,'Edit tags'); p=await Page().on(); v,t=await p.until(TAGS,want); ok('tags, three, was closed',v==want,(v,t)); time.sleep(1); ok('one process',procs()==1,procs())
    many=[wav(f'm{i:02}.wav',300+i) for i in range(20)]; pick(many,'Convert'); v,t=await p.until('S.tab+S.pages.convert.items.length','convert20'); ok('twenty at once',v=='convert20',(v,t)); time.sleep(1); ok('one process',procs()==1,procs()); shot('4.png')
    # closing and picking at the same moment
    win32gui.PostMessage(win32gui.FindWindow(None,'Patchbay'),win32con.WM_CLOSE,0,0); time.sleep(.05); pick(W3[:1],'Convert'); time.sleep(3); p=await Page().on(); v,t=await p.until('S.tab+S.pages.convert.items.length','convert1'); ok('picked while closing',v=='convert1',(v,t)); ok('closed',quit())
    os.makedirs('moved to',exist_ok=True); shutil.move('Patchbay.exe',r'moved to\PB new.exe'); subprocess.Popen([r'moved to\PB new.exe']); p=await Page().on(); await p.until('!!S.version',True); time.sleep(1)
    ok('follows the exe',reg(r'Software\Classes\Patchbay.menu\audio\shell\2tags\command')==f'"{HERE}\\moved to\\PB new.exe" --open=tags "%1"',reg(r'Software\Classes\Patchbay.menu\audio\shell\2tags\command'))
    pick(W3[:1],'Details'); v,t=await p.until('S.tab','details'); ok('details after moving',v=='details',(v,t))
    await p.js('await c.api("settings",{menu:false})'); ok('off: menu gone',ctx(W3)[2] is None and reg(r'Software\Classes\Patchbay.menu') is None and reg(r'Software\Classes\SystemFileAssociations\.wav\shell') is None)
    await p.js('await c.api("settings",{menu:true})'); ok('on again',bool(ctx(W3)[2]))
    await p.js('S.openSettings();document.querySelectorAll("dialog .grp").forEach(g=>g.textContent.startsWith("Right-click")&&g.scrollIntoView({block:"center"}))'); time.sleep(1); shot('3.png')
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
print('BAD',bad); sys.exit(bad>0)
