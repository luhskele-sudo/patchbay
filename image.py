A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
u=C.windll.user32; O=os.path.join(HERE,'Ut å'); os.makedirs(O,exist_ok=True); shutil.copy('photo.jpg',F)
PH=os.path.join(F,'photo.jpg')
def win(): return win32gui.FindWindow(None,'Patchbay')
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); time.sleep(1); print('version',await p.js('return S.version'))
    await p.js(f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}});return 1')
    E='const E=S.pages.image,D=await import("/ui/pxdoc.js");'
    await p.js('const r=await fetch(c.url("/none")).catch(()=>0);c.go("image");return 1')
    b=__import__('base64').b64encode(open(PH,'rb').read()).decode()
    print('open',await p.js(E+f'const q=Uint8Array.from(atob("{b}"),x=>x.charCodeAt(0));const f=await c.upload([new File([q],"photo.jpg")]);await E.load(f[0]);return 1'))
    ok('picture open',await p.until('S.pages.image.doc?.w',2400)==(2400,) or await p.js('return S.pages.image.doc?.w')==2400); time.sleep(1); shot('1.png')
    win32gui.ShowWindow(win(),win32con.SW_MAXIMIZE); time.sleep(1); win32gui.SetForegroundWindow(win()); s=await p.js('return devicePixelRatio')
    # where the page sits on the screen, found with a real mouse move
    o=win32gui.ClientToScreen(win(),(0,0)); await p.js('window._m=null;addEventListener("pointermove",e=>{window._m=[e.clientX,e.clientY]},true);return 1')
    u.SetCursorPos(o[0]+390,o[1]+300); time.sleep(.2); u.SetCursorPos(o[0]+400,o[1]+300); time.sleep(.4); d=json.loads(await p.js('return JSON.stringify(window._m)')); o=[o[0]+400-d[0]*s,o[1]+300-d[1]*s]
    async def at(x,y):
        r=json.loads(await p.js(f'const E=S.pages.image,r=E.oc.getBoundingClientRect(),v=E.toView({x},{y});return JSON.stringify([r.left+v[0]/E.dpr,r.top+v[1]/E.dpr])')); return int(o[0]+r[0]*s),int(o[1]+r[1]*s)
    px=lambda x,y: p.js(E+f'return [...D.flatten(E.doc).getContext("2d").getImageData({x},{y},1,1).data].join()')
    def key(k,*mod):
        for m in mod: u.keybd_event(m,0,0,0)
        u.keybd_event(k,0,0,0); time.sleep(.04); u.keybd_event(k,0,2,0)
        for m in mod: u.keybd_event(m,0,2,0)
        time.sleep(.3)
    async def drag(a,b2):
        q=[await at(*a),await at(*b2)]; u.SetCursorPos(*q[0]); time.sleep(.2); u.mouse_event(2,0,0,0,0)
        for i in range(1,13): u.SetCursorPos(*(int(q[0][j]+(q[1][j]-q[0][j])*i/12) for j in (0,1))); time.sleep(.02)
        time.sleep(.1); u.mouse_event(4,0,0,0,0); time.sleep(.5)
    was=await px(1200,1000)
    key(0x42); ok('B picks the brush',await p.js('return document.querySelector(".pxbar").textContent.includes("Brush")')); await drag((900,1000),(1500,1000)); now=await px(1200,1000); ok('mouse paints',now!=was,(was,now)); shot('2.png')
    key(0x5A,0x11); ok('Ctrl+Z takes it back',await px(1200,1000)==was); key(0x5A,0x11,0x10); ok('Ctrl+Shift+Z puts it again',await px(1200,1000)==now,now)
    print(await p.js(E+'E.doc.add(D.layer("text","T",{text:D.newText({text:"Windows",size:300,color:"#ffee00"}),m:[1,0,0,1,300,300]}));E.adjust("hue");return E.doc.layers.length')); time.sleep(.7); shot('3.png')
    # the clipboard, both ways
    await p.js('const d=S.pages.image.doc;d.active=d.layers[0].id;d.picked.clear();S.pages.image.panels();return 1'); key(0x56); key(0x41,0x11); key(0x43,0x11); time.sleep(1.5); g=ImageGrab.grabclipboard(); ok('copied to Windows',bool(getattr(g,'size',None)),getattr(g,'size',g))
    np=subprocess.Popen(['notepad.exe']); time.sleep(3); f=win32gui.GetForegroundWindow(); print('in front',win32gui.GetWindowText(f)); ok('another program is in front',f!=win())
    import io,win32clipboard; m=Image.new('RGB',(200,100),(255,0,0)); w=io.BytesIO(); m.save(w,'BMP'); win32clipboard.OpenClipboard(); win32clipboard.EmptyClipboard(); win32clipboard.SetClipboardData(win32clipboard.CF_DIB,w.getvalue()[14:]); win32clipboard.CloseClipboard()
    n=await p.js('return S.pages.image.doc.layers.length'); u.SetCursorPos(*(await at(1200,800))); win32gui.SetForegroundWindow(win()); time.sleep(1); subprocess.run('taskkill /f /im notepad.exe',shell=True,capture_output=True); time.sleep(.5); win32gui.SetForegroundWindow(win()); time.sleep(.5); print('front again',win32gui.GetWindowText(win32gui.GetForegroundWindow())); key(0x56,0x11); time.sleep(1.5); print('layers',n,await p.js('return JSON.stringify(S.pages.image.doc.layers.map(l=>[l.name,l.c?.width]))')); ok('pasted from another app',await p.js('return S.pages.image.doc.layers.some(l=>l.c&&l.c.width===200)')); shot('4.png')
    for f in ['png','jpg','webp','avif','heic','tiff','pdf','psd']: print(f,await p.js(E+f'E.o.format="{f}";E.drawFoot();await E.export();return 1'))
    await p.until('(await c.api("state")).jobs.every(j=>["done","failed"].includes(j.state))',True,90); js=json.loads(await p.js('return JSON.stringify((await c.api("state")).jobs.map(j=>[j.fmt,j.state,j.error||""]))'))
    for j in js: ok('export '+str(j[0]),j[1]=='done',j)
    print(sorted((f,os.path.getsize(os.path.join(O,f))) for f in os.listdir(O)))
    for f in os.listdir(O):
        if f.endswith(('.png','.psd')): ok(f+' size',Image.open(os.path.join(O,f)).size==(2400,1600))
    n=await p.js('return S.pages.image.doc.layers.length'); quit(); ok('closed',procs()==0)
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); time.sleep(1); await p.js('c.go("image");return 1'); time.sleep(1)
    await p.js('[...document.querySelectorAll("button")].find(b=>b.textContent.includes("Pick up where")).click();return 1'); time.sleep(2); v=await p.js('return S.pages.image.doc?.layers.length'); ok('kept after closing',v==n,(v,n)); shot('5.png')
    # the font list last, since Windows may ask first
    B='\'[aria-label="Show every font on this computer"]\''
    await p.js('const E=S.pages.image,d=E.doc;d.active=d.layers.find(l=>l.type==="text").id;d.picked.clear();E.panels();return 1'); win32gui.ShowWindow(win(),win32con.SW_MAXIMIZE); win32gui.SetForegroundWindow(win()); time.sleep(1)
    await p.js('document.querySelector('+B+').scrollIntoView({block:"center"});return 1'); time.sleep(.5)
    await p.js('window._m=null;addEventListener("pointermove",e=>{window._m=[e.clientX,e.clientY]},true);return 1'); o=win32gui.ClientToScreen(win(),(0,0)); u.SetCursorPos(o[0]+390,o[1]+300); time.sleep(.2); u.SetCursorPos(o[0]+400,o[1]+300); time.sleep(.4); d=json.loads(await p.js('return JSON.stringify(window._m)')); o=[o[0]+400-d[0],o[1]+300-d[1]]
    r=json.loads(await p.js('const r=document.querySelector('+B+').getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])')); u.SetCursorPos(int(o[0]+r[0]),int(o[1]+r[1])); time.sleep(.3); u.mouse_event(2,0,0,0,0); time.sleep(.05); u.mouse_event(4,0,0,0,0); time.sleep(3); fn=await p.js('return S.pages.image.fonts.length'); ok('fonts listed without asking',fn>20,fn); shot('6.png'); quit()
try: asyncio.run(asyncio.wait_for(main(),240))
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
print('BAD',bad); sys.exit(bad>0)
