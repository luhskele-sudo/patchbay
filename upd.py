import subprocess,urllib.request,urllib.error,json,time,hashlib,winreg,os
R='https://raw.githubusercontent.com/luhskele-sudo/patchbay/download/'
def g(u):
    for i in range(6):
        try: return urllib.request.urlopen(u).read()
        except urllib.error.HTTPError as e:
            if e.code<500 or i==5: raise
            print('retry',e,flush=True); time.sleep(8)
new=json.loads(g('https://api.github.com/repos/luhskele-sudo/patchbay/contents/latest.json?ref=download') and g(R+'latest.json'))
t=time.time()
while json.loads(g(R+'latest.json'))['version']!='3.16.0' and time.time()-t<330: time.sleep(10)
want=json.loads(g(R+'latest.json')); print('PASS' if want['version']=='3.16.0' else 'FAIL','latest',want,round(time.time()-t),flush=True)
open('app.exe','wb').write(g(R+'Patchbay-3.13.1.exe'))
def start():
    p=subprocess.Popen(['app.exe','--no-window'],stdout=subprocess.PIPE,text=True); u=p.stdout.readline().strip(); return p,u
def api(u,n,b={}):
    base,k=u.split('/?k='); return json.load(urllib.request.urlopen(urllib.request.Request(f'{base}/api/{n}',json.dumps(b).encode(),{'X-Key':k})))
p,u=start(); print(api(u,'state')['version'],api(u,'update',{'op':'check'})); print(api(u,'update',{'op':'get'}),flush=True); p.kill(); p.wait()
h=hashlib.sha256(open('app.exe','rb').read()).hexdigest(); print('PASS' if h==want['sha256'] else 'FAIL','file replaced')
p,u=start(); v=api(u,'state')['version']; print('PASS' if v=='3.16.0' else 'FAIL','runs',v); time.sleep(1)
k=winreg.QueryValue(winreg.HKEY_CURRENT_USER,r'Software\Classes\Patchbay.menu\audio\shell\2tags\command'); print('PASS' if os.path.abspath('app.exe') in k else 'FAIL','menu',k); p.kill()
time.sleep(2); p,u=start(); n=api(u,'update',{'op':'notes'})['text']; print('PASS' if '## 3.16.0' in n else 'FAIL','notes for the update screen',n[:40]); print('PASS' if api(u,'state').get('from') is not None or os.path.exists('data/settings.json')==False else 'FAIL','rundown due'); p.kill()
