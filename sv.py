A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import base64
O=os.path.join(HERE,'Ut å'); os.makedirs(O,exist_ok=True)
b=lambda n: base64.b64encode(open(os.path.join('sv',n),'rb').read()).decode()
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); ok('version',v=='3.7.0',v); time.sleep(1)
    await p.js(f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}});c.go("video")')
    add=lambda n,t: p.js(f'const f=new File([Uint8Array.from(atob("{b(n)}"),x=>x.charCodeAt(0))],"{t}");await S.pages.video.accept(await c.upload([f]));return S.pages.video.now.constructor.name')
    r=await add('song.mp3','Blå natt.mp3'); ok('a song opens the page',r=='SongVideo',r)
    r,_=await p.until('S.pages.video.now.own&&S.pages.video.now.ready',True); ok('starts with the cover',r is True,r)
    await p.js('const s=S.pages.video.now;s.set({shape:"16:9"});s.side();s.drawFoot()'); time.sleep(1); shot('1.png')
    exp='''const s=S.pages.video.now,m=new Set(c.jobs.keys());await s.export();let j;while(!(j=[...c.jobs.values()].find(j=>!m.has(j.id))))await new Promise(r=>setTimeout(r,30));j=await c.whenDone(j);if(j.state!=="done")return JSON.stringify(j);const f=await c.api("useresult",{job:j.id});return JSON.stringify([f.w,f.h,f.vcodec,f.acodec,f.duration,j.name,j.took,j.note])'''
    r=await p.js(exp); print(r); r=json.loads(r); ok('cover to MP4',isinstance(r,list) and r[:4]==[1920,1080,'h264','aac'] and abs(r[4]-20)<.3,r)
    await add('clip.mp4','clip.mp4'); r,_=await p.until('S.pages.video.now.ready&&S.pages.video.now.pic.name==="clip.mp4"',True); ok('video behind it',r is True)
    await p.js('const s=S.pages.video.now;s.set({shape:"1:1"});s.side();s.drawFoot();s.player.play()'); time.sleep(7); r=json.loads(await p.js('const s=S.pages.video.now;return JSON.stringify([s.player.playing,s.player.t,s.v.currentTime,s.v.paused])')); d=abs(r[2]-r[1]%5); ok('plays in step, second time round',r[0] and not r[3] and r[1]>5 and min(d,5-d)<.35,r); shot('2.png')
    await p.js('S.pages.video.now.player.pause()')
    for f in ['wmv','webm']:
        r=await p.js(f'S.pages.video.now.o.format="{f}";S.pages.video.now.o.size=480;S.pages.video.now.drawFoot();'+exp); r=json.loads(r); ok('video to '+f,isinstance(r,list) and r[:2]==[480,480] and abs(r[4]-20)<.4,r)
    shot('3.png'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
