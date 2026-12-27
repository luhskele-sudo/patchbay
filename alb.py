A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
O=os.path.join(HERE,'Ut å'); os.makedirs(O,exist_ok=True)
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); ok('version',v=='3.9.0',v)
    await p.js(f'await c.api("settings",{{outMode:"folder",outDir:{json.dumps(O)}}})')
    r=await p.js('const o=[];for(const id of ["MPREb_mPme7EA0PTv","MPREb_kVTjCl2MN8U"]){const d=await c.api("artistalbum",{id}).catch(e=>({t:e.message,songs:[]}));o.push([d.t,d.songs.length,d.songs.filter(s=>s.mv).length,d.songs[0]?.v])}return JSON.stringify(o)'); r=json.loads(r); ok('album pages lead to the songs',[x[1:3] for x in r]==[[1,0],[14,0]] and r[0][3]=='nqDceiPg-bE',r)
    r=await p.js('return JSON.stringify(await c.api("grabtool",{op:"get"}).catch(e=>e.message))'); print('found tool',r)
    r=await p.js('return JSON.stringify(await c.api("grabfind",{q:"yeat on nothing",album:true}).then(r=>r.found.slice(0,4).map(x=>[x.url.slice(-11),x.album,x.title])).catch(e=>e.message))'); r=json.loads(r); ok('search puts the album version first',r[0][0]=='nqDceiPg-bE',r)
    # YouTube may turn this machine away, so what follows is only reported
    r=await p.js('const n=c.jobs.size;await c.api("grab",{items:["nqDceiPg-bE","Io1kZZZwu7Q"].map(v=>({url:"https://music.youtube.com/watch?v="+v,title:v})),options:{format:"best",library:false,proper:false}});for(let i=0;i<900&&(c.jobs.size<n+2||[...c.jobs.values()].some(j=>["waiting","running"].includes(j.state)));i++)await new Promise(r=>setTimeout(r,100));return JSON.stringify([...c.jobs.values()].map(j=>[j.title,j.state,j.mono,j.note,j.error]))'); print('found real downloads',r)
    await p.js('c.go("grab");await S.pages.grab.ask("yeat on nothing")'); time.sleep(6); shot('1.png'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
