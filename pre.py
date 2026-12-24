import subprocess,urllib.request,json,time,hashlib,os,wave
R='https://raw.githubusercontent.com/luhskele-sudo/patchbay/download/'; g=lambda u:urllib.request.urlopen(u).read(); bad=0
def ok(n,c,x=''):
    global bad; bad+=not c; print('PASS' if c else 'FAIL',n,x,flush=True)
open('old.exe','wb').write(g(R+'Patchbay-2.5.0.exe')); b=g(R+'Patchbay-3.0.0.exe'); open('new.exe','wb').write(b); ok('published file',hashlib.sha256(b).hexdigest()=='8bb4f72ef46716e82a2d9210a0523511a866c0d8cfb8e19f77c2d037be388568')
M=os.path.abspath('mus'); os.makedirs(M,exist_ok=True)
for n in 'abc':
    w=wave.open(f'{M}/{n}.wav','wb'); w.setparams((2,2,44100,0,'NONE','')); w.writeframes(bytes(n,'ascii')*4*44100*2); w.close()
def start(e):
    p=subprocess.Popen([e,'--no-window'],stdout=subprocess.PIPE,text=True); return p,p.stdout.readline().strip()
def api(u,n,b={}):
    base,k=u.split('/?k='); return json.load(urllib.request.urlopen(urllib.request.Request(f'{base}/api/{n}',json.dumps(b).encode(),{'X-Key':k})))
def lib(u):
    for _ in range(60):
        l=api(u,'library')
        if not l.get('busy') and len(l['songs'])>=3: break
        time.sleep(.3)
    return l
p,u=start('old.exe'); ok('old',api(u,'state')['version']=='2.5.0'); api(u,'libadd',{'path':M}); l=lib(u); i=l['songs'][0]['id']; api(u,'libplayed',{'id':i}); api(u,'settings',{'parallel':3}); time.sleep(3); a=lib(u); p.kill(); p.wait()
p,u=start('new.exe'); s=api(u,'state'); ok('new',s['version']=='3.0.0'); c=lib(u); ok('songs kept',sorted(x['id'] for x in a['songs'])==sorted(x['id'] for x in c['songs']),len(c['songs'])); ok('settings kept',s['settings']['parallel']==3)
x=[y for y in c['songs'] if y['id']==i][0]; o=[y for y in a['songs'] if y['id']==i][0]; ok('song data kept',all(x.get(k)==v for k,v in o.items()),(o,x)); p.kill()
print('BAD',bad); raise SystemExit(bad>0)
