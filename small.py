A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import ctypes
u=C.windll.user32
M=os.path.join(HERE,'Musik ü'); os.makedirs(M,exist_ok=True); W3=[shutil.copy(p,os.path.join(M,os.path.basename(p))) for p in W3]; shutil.copy(W3[0],os.path.join(M,'a söng - Copy.wav'))
def win(): return win32gui.FindWindow(None,'Patchbay')
def style(): h=win(); return win32gui.GetWindowLong(h,-16),win32gui.GetWindowLong(h,-20)
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); print(await p.js('return S.version')); time.sleep(1)
    await p.js(f'await c.api("libadd",{{path:{json.dumps(M)}}})'); v,_=await p.until('(await c.api("library")).songs.length',4); ok('library',v==4,v)
    await p.js('const m=await import("/ui/music.js");await m.loadLibrary();c.go("player");m.music.start([...m.lib.songs.keys()],0,false)'); time.sleep(1.5)
    r0=win32gui.GetWindowRect(win()); top=lambda: bool(style()[1]&8)
    ok('button is there',await p.js('return S.pages.player.smB.offsetWidth>0'))
    await p.js('S.small(true)'); time.sleep(1.2); r=win32gui.GetWindowRect(win()); inner=await p.js('return innerWidth+"x"+innerHeight'); ok('strip',inner=='400x92',(inner,r)); ok('on top',top()); cr=win32gui.GetClientRect(win()); ok('no frame around it',cr[2:]==(r[2]-r[0],r[3]-r[1])==(400,92),(cr,r)); shot('1.png')
    other=subprocess.Popen(['notepad.exe']); time.sleep(2); n=win32gui.GetForegroundWindow(); win32gui.ShowWindow(n,3); time.sleep(1); h=win32gui.WindowFromPoint((r[0]+200,r[1]+40)); ok('stays above a maximized window',win32gui.GetAncestor(h,2)==win(),win32gui.GetWindowText(win32gui.GetAncestor(h,2))); time.sleep(.5); shot('2.png')
    # drag it with the real mouse
    x,y=r[0]+150,r[1]+30; u.SetCursorPos(x,y); time.sleep(.3); u.mouse_event(2,0,0,0,0); time.sleep(.1)
    for k in range(1,31): u.SetCursorPos(x-10*k,y-8*k); time.sleep(.02)
    time.sleep(.3); u.mouse_event(4,0,0,0,0); time.sleep(.5); q=win32gui.GetWindowRect(win()); ok('drags',q[0]<r[0]-200 and q[1]<r[1]-150 and q[2]-q[0]==r[2]-r[0],(r,q)); shot('3.png')
    u.SetCursorPos(600,300); time.sleep(.5); q2=win32gui.GetWindowRect(win()); ok('lets go',q2==q,(q,q2))
    await p.js('document.querySelector(".smallp .sq").click()'); time.sleep(1); ok('cover shape',await p.js('return innerWidth+"x"+innerHeight')=='280x280'); shot('4.png')
    await p.js('S.small(false)'); time.sleep(1.2); b=win32gui.GetWindowRect(win()); ok('back to the same place',b==r0,(b,r0)); ok('not on top any more',not top()); ok('title bar back',bool(style()[0]&0xC00000)); shot('5.png')
    # from maximized
    win32gui.ShowWindow(win(),3); time.sleep(.8); await p.js('S.small(true)'); time.sleep(1); ok('small from maximized',await p.js('return innerWidth')==280); q=win32gui.GetWindowRect(win())
    subprocess.Popen(['Patchbay.exe']).wait(12); time.sleep(1.5); ok('second start brings the whole window',win32gui.GetWindowPlacement(win())[1]==3 and await p.js('return !document.body.classList.contains("tiny")'))
    await p.js('S.small(true)'); time.sleep(1); ok('closed while small',quit()); w=json.load(open('data/window.json')); ok('remembers the big window',w['max'] is True and w['w']>300 and w['h']>300 and w['sx'] is not None,w)
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); time.sleep(1.5); ok('opens whole and maximized',win32gui.GetWindowPlacement(win())[1]==3); 
    # duplicates into the real Recycle Bin
    v,_=await p.until('(await c.api("library")).songs.length',4)
    await p.js('S.pages.player.show({k:"twins"})'); await asyncio.sleep(4); g=await p.js('return JSON.stringify(S.pages.player.twins.gs.map(g=>[S.pages.player.twins.best(g).name,g.length]))'); ok('finds the copy',json.loads(g)==[['a söng',2]],g); shot('6.png')
    r=await p.js('const m=await import("/ui/music.js");const x=[...m.lib.songs.values()].find(s=>s.name.includes("Copy"));return JSON.stringify(await c.api("libbin",{ids:[x.id]}))'); ok('moved to the bin',json.loads(r)=={'kept':0} and not os.path.exists(os.path.join(M,'a söng - Copy.wav')),r)
    b=subprocess.run(['powershell','-c',"[Console]::OutputEncoding=[Text.Encoding]::UTF8;(New-Object -ComObject Shell.Application).Namespace(10).Items() | % { $_.Name }"],capture_output=True).stdout.decode('utf8','ignore'); ok('and is in the Recycle Bin','a söng - Copy' in b,b)
    # sound, played by the real engine
    r=await p.js('const m=(await import("/ui/music.js")).music,f=await import("/ui/fx.js");await m.play();for(const [n,,o] of f.EFFECTS){m.shape({...o});await new Promise(r=>setTimeout(r,260));if(!m.rack.sig&&m.sound.speed===1)return n}m.shape({...f.PLAIN,pitch:3});await new Promise(r=>setTimeout(r,500));return m.rack.sig+" "+m.playing'); ok('effects run',r=='pitch True' or r=='pitch true',r)
    r=await p.js('const m=await import("/ui/music.js");return JSON.stringify(await c.api("libloud",{id:m.music.song.id}))'); ok('loudness',-40<json.loads(r)['lufs']<0,r); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
print('BAD',bad); sys.exit(bad>0)
