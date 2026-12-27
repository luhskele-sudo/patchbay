A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import base64
O=os.path.join(HERE,'Ut å'); os.makedirs(O,exist_ok=True)
b=lambda n: base64.b64encode(open(os.path.join('sv',n),'rb').read()).decode()
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); ok('version',v=='3.8.0',v); time.sleep(1)
    await p.js(f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}});c.go("video")')
    f=','.join(f'new File([Uint8Array.from(atob("{b(n)}"),x=>x.charCodeAt(0))],"{t}")' for n,t in [('song.mp3','Blå natt.mp3'),('t2.flac','02 Track.flac'),('plain.m4a','Third.m4a'),('dusk.png','dusk.png')])
    await p.js(f'await S.pages.video.accept(await c.upload([{f}]))'); r,_=await p.until('S.pages.video.now.ready&&S.pages.video.now.items.length===3&&S.pages.video.now.same',True); ok('three songs, one picture',r is True,r); time.sleep(1); shot('1.png')
    exp='const s=S.pages.video.now,n=c.jobs.size;s.o.size=480;%s;s.drawFoot();await s.export();while(c.jobs.size<n+%d||[...c.jobs.values()].some(j=>!["done","failed"].includes(j.state)))await new Promise(r=>setTimeout(r,50));return JSON.stringify([...c.jobs.values()].map(j=>[j.state,j.name,j.error]))'
    import zipfile
    r=await p.js(exp%('s.o.zip=true',1)); print(r); z=[f for f in os.listdir(O) if f.endswith('.zip')]; l=[]
    if z: q=zipfile.ZipFile(os.path.join(O,z[0])); l=[q.testzip()]+sorted((i.filename,i.file_size>20000) for i in q.infolist())
    ok('one zip with three videos',l==[None,('02 Track.mp4',True),('Blå natt.mp4',True),('Third.mp4',True)],[z,l])
    await p.js('const s=S.pages.video.now;s.each();await s.select(s.items[1])'); time.sleep(1); shot('2.png')
    r=await p.js(exp%('s.o.zip=false;s.o.format="webm"',3)); print(r); l=sorted(f for f in os.listdir(O) if f.endswith('.webm')); ok('three separate files',l==['02 Track.webm','Blå natt.webm','Third.webm'],l); time.sleep(1); shot('3.png'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
