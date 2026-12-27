# viaopus.mp3: 25 s of the Warzone 2100 soundtrack (GPL), Opus to MP3. plain.mp3: made-up noise, never Opus.
A=open('menu.py',encoding='utf-8').read(); exec(A[:A.index('async def main')])
import base64
b=lambda n: base64.b64encode(open(n,'rb').read()).decode()
async def main():
    subprocess.Popen(['Patchbay.exe']); p=await Page().on(); await p.until('!!S.version',True); v=await p.js('return S.version'); ok('version',v=='3.11.0',v); time.sleep(1)
    F=lambda n: f'new File([Uint8Array.from(atob("{b(n)}"),x=>x.charCodeAt(0))],"{n}")'
    await p.js(f'c.go("spectrum");await S.pages.spectrum.accept(await c.upload([{F("viaopus.mp3")},{F("plain.mp3")}]))')
    r,_=await p.until('S.pages.spectrum.loaded',True,40); ok('both read',r is True,r)
    r=await p.js('return JSON.stringify([S.pages.spectrum.files.map(f=>f.opus),S.pages.spectrum.vd.innerText])'); r=json.loads(r); ok('line found only in the Opus one',r[0]==[15600,None] and 'Converted up from Opus' in r[1],r)
    r=json.loads(await p.js('return JSON.stringify(await Promise.all(S.pages.spectrum.files.map(f=>c.api("qualitycheck",{id:f.f.id}))))')); ok('Check many agrees',[x['opus'] for x in r]==[15600,None],r)
    time.sleep(1.5); shot('1.png'); quit()
try: asyncio.run(main())
except Exception: traceback.print_exc(); bad+=1; shot('err.png')
subprocess.run(['taskkill','/f','/im','Patchbay.exe']); print('BAD',bad); sys.exit(bad>0)
