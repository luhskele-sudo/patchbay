A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import zipfile
O=os.path.join(HERE,'Ut å'); os.makedirs(O,exist_ok=True); os.environ['PATCHBAY_YTDLP']=os.path.join(HERE,'slow.exe'); os.environ['FAKE_SONG']=os.path.join(HERE,'quiet.webm'); u=C.windll.user32
J='[...c.jobs.values()][0]'
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); ok('version',v=='3.15.0',v); time.sleep(3)
    await p.js(f'document.querySelector(".launch")?.click();await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}});c.go("grab")')
    it=[{'url':'https://y.t/watch?v='+('bad' if i==1 else f'ok{i}'),'title':t,'n':i+1,'dir':'','tags':{'title':t,'artist':'Blå'}} for i,t in enumerate(['Ett','Två','Tre','Fyra','Fem','Sex'])]
    await p.js('await c.api("grab",{zip:"Blå, allt",ref:"",items:'+json.dumps(it)+',options:{format:"best",proper:false}})'); time.sleep(1.2)
    r=json.loads(await p.js('const b=document.querySelector(".tray .grow").getBoundingClientRect();return JSON.stringify([(b.x+b.width/2)*devicePixelRatio,(b.y+b.height/2)*devicePixelRatio])')); h=win32gui.FindWindow(None,'Patchbay'); o=win32gui.ClientToScreen(h,(0,0))
    u.SetCursorPos(int(o[0]+r[0]),int(o[1]+r[1])); time.sleep(.3); u.mouse_event(2,0,0,0,0); u.mouse_event(4,0,0,0,0); time.sleep(1)
    ok('a real click opens the window',await p.js('return document.querySelectorAll(".jwi").length')==6)
    v,_=await p.until(J+'.cur',2); ok('goes on after one that fails',v==2,v); time.sleep(.8); ImageGrab.grab().save('1.png')
    await p.js('document.querySelectorAll(".jwi")[2].querySelector("button").click()'); v,s=await p.until(J+'.cur',3,3); ok('skipping stops the download at once',v==3 and s<1.5,(v,s))
    await p.js('[...document.querySelectorAll(".jww .dh .btn")].find(b=>b.textContent==="Pause").click()'); v,_=await p.until(J+'.step','Paused',12); ok('pauses',v=='Paused',v); ImageGrab.grab().save('2.png'); await p.js('[...document.querySelectorAll(".jww .dh .btn")].find(b=>b.textContent==="Resume").click()')
    v,_=await p.until(J+'.state','done',40); r=json.loads(await p.js('const j='+J+';return JSON.stringify([j.name,j.ok,j.bad,j.note])')); ok('done',v=='done' and r[1:3]==[4,1],r)
    q=zipfile.ZipFile(os.path.join(O,r[0])); ok('zip opens',q.testzip() is None and len(q.namelist())==4,q.namelist()); time.sleep(1); ImageGrab.grab().save('3.png')
    await p.js('document.querySelector(".jww").dispatchEvent(new Event("cancel",{cancelable:true}))'); time.sleep(.8); ok('goes back into the bar',await p.js('return !document.querySelector(".jww")')); ok('closes',quit())
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; ImageGrab.grab().save('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
