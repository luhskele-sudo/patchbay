A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import glob,re
O=os.path.join(HERE,'Ut å'); os.makedirs(O,exist_ok=True); os.environ['PATCHBAY_YTDLP']=os.path.join(HERE,'fake.exe'); os.environ['FAKE_SONG']=os.path.join(HERE,'quiet.webm')
SRC=os.path.getsize('quiet.webm')*.008/40
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); ok('version',v=='3.11.0',v)
    await p.js(f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}})')
    for o,lo,hi in [({'format':'mp3','noup':True},100,SRC),({'format':'m4a','noup':True},100,SRC),({'format':'mp3','noup':True,'louder':9},100,SRC),({'format':'best','noup':True,'louder':9},100,SRC),({'format':'mp3','noup':False,'abitrate':160},156,164),({'format':'mp3','noup':False},315,325)]:
        q={'abitrate':320,'library':False,'proper':False,**o}
        r=json.loads(await p.js('const r=await c.api("grab",{items:[{url:"https://y.t/watch?v=x",title:"Song"}],options:'+json.dumps(q)+'});const id=r.jobs[0].id??r.jobs[0];let j;for(let i=0;i<600;i++){j=c.jobs.get(id);if(j&&["done","failed"].includes(j.state))break;await new Promise(r=>setTimeout(r,100))}return JSON.stringify({s:j.state,n:j.name,note:j.note,e:j.error})'))
        f=os.path.join(O,r['n'] or 'none'); kb=os.path.getsize(f)*.008/40 if os.path.exists(f) else 0; ok(json.dumps(o),r['s']=='done' and lo<=kb<=hi+1.5,(round(SRC),round(kb),r))
    await p.js('c.go("grab");const g=S.pages.grab;g.tool={have:true,version:"1"};g.o.format="mp3";g.found=[{url:"https://y.t/watch?v=x",title:"Song",by:"Me",secs:40}];g.info=null;g.draw()'); time.sleep(1)
    ok('switch in the window',await p.js('const l=[...document.querySelectorAll("[data-tab=grab] label.check")].find(x=>x.textContent.startsWith("Don\'t upscale"));l.click();await new Promise(r=>setTimeout(r,300));return g_()'.replace('g_()','S.pages.grab.o.noup===true'))); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
