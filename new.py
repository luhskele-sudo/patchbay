A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
M=os.path.join(HERE,'Musik ü'); E1=os.path.join(M,'Yeat','Era 1'); E2=os.path.join(M,'Yeat','Era 2'); os.makedirs(E1); os.makedirs(E2)
for i in range(4): shutil.copy(W3[i%3],os.path.join(E1 if i<2 else E2,f'song {i}.wav'))
L='const l=await c.api("library");'
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); print(await p.js('return S.version')); time.sleep(1)
    j=lambda x: json.dumps(x)
    await p.js(f'await c.api("libadd",{{path:{j(M)}}})'); v,_=await p.until('(await c.api("library")).songs.length',4); ok('library',v==4,v)
    await p.js('c.go("player")'); time.sleep(1)
    await p.js('document.querySelector(".ltools button[data-v=folders]").click()'); time.sleep(1); shot('1.png')
    v=await p.js('return JSON.stringify(S.pages.player.gather().folders.map(f=>[f.name,f.songs.length]))'); ok('folder tree',json.loads(v)==[['Musik ü',4],['Yeat',4],['Era 1',2],['Era 2',2]] or sorted(json.loads(v))==sorted([['Musik ü',4],['Yeat',4],['Era 1',2],['Era 2',2]]),v)
    # second plain start
    other=subprocess.Popen(['notepad.exe']); time.sleep(2); t=time.time(); q=subprocess.Popen(['Patchbay.exe']); q.wait(12); ok('second start leaves',procs()==1,round(time.time()-t,1)); time.sleep(.5)
    fg=win32gui.GetWindowText(win32gui.GetForegroundWindow()); ok('window comes forward',fg=='Patchbay',fg); ok('page stays',await p.js('return S.tab')=='player')
    # watcher: added, moved, deleted
    shutil.copy(W3[0],os.path.join(E2,'new one.wav')); v,t=await p.until('[...(await import("/ui/music.js")).lib.songs.values()].some(s=>s.name=="new one")',True); ok('new file noticed',v is True,t)
    await p.js(L+'const s=l.songs.find(s=>s.name=="song 0");await c.api("liblike",{id:s.id,on:true});await c.api("liblists",{lists:[{id:"p",name:"P",songs:[s.id]}]})')
    os.replace(os.path.join(E1,'song 0.wav'),os.path.join(E2,'song 0.wav')); v,t=await p.until('(await c.api("library")).songs.filter(s=>s.name=="song 0"&&s.k&&s.dir.endsWith("Era 2")).length',1); ok('moved song keeps its like',v==1,(v,t)); ok('and playlist',await p.js(L+'return l.lists[0].songs.length==1&&l.songs.some(s=>s.id==l.lists[0].songs[0])'))
    os.remove(os.path.join(E2,'new one.wav')); v,t=await p.until('(await c.api("library")).songs.length',4); ok('deleted file leaves',v==4,(v,t))
    # rename on the Tags page, only the case, then undo
    r=await p.js(L+'const s=l.songs.find(s=>s.name=="song 0");const f=(await c.api("taguse",{ids:[(await c.api("libopen",{id:s.id})).id]})).files[0];await c.api("tagrename",{batch:"b",rows:[{id:f.id,stem:"Ünew Näme"}]});let m=await c.api("library");const a=m.songs.find(s=>s.k)?.name+(m.lists[0].songs[0]==m.songs.find(s=>s.k)?.id);await c.api("tagundo",{batch:"b"});m=await c.api("library");return a+"|"+m.songs.find(s=>s.k)?.name+(m.lists[0].songs[0]==m.songs.find(s=>s.k)?.id)'); ok('rename and undo',r=='Ünew Nämetrue|song 0true',r)
    r=await p.js(L+'const s=l.songs.find(s=>s.name=="song 1");await c.api("libforget",{ids:[s.id]});await c.api("libscan");await new Promise(r=>setTimeout(r,2500));const m=await c.api("library");return m.songs.length+" "+m.skipped'); ok('removed song stays out',r=='3 1',r)
    ok('its file is still there',os.path.exists(os.path.join(E1,'song 1.wav')))
    # drag with the real page events is covered elsewhere; the watcher must not hold the folder
    try: shutil.rmtree(os.path.join(M,'Yeat')); ok('folder can be deleted while watched',not os.path.exists(os.path.join(M,'Yeat')))
    except OSError as e: ok('folder can be deleted while watched',False,e)
    ok('closed',quit()); t=time.time(); subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); ok('opens again',procs()==1,round(time.time()-t,1)); shot('2.png'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
print('BAD',bad); sys.exit(bad>0)
