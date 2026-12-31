import subprocess,urllib.request,json,hashlib,re
b=urllib.request.urlopen('https://raw.githubusercontent.com/luhskele-sudo/patchbay/download/Patchbay-3.18.0.exe').read(); open('app.exe','wb').write(b)
ok=hashlib.sha256(b).hexdigest()=='ff8e4ceb886c53287d959c991e409fda58234e2e2d93534115f16d8cc74cab95'; print('PASS' if ok else 'FAIL','file')
p=subprocess.Popen(['app.exe','--no-window'],stdout=subprocess.PIPE,text=True); u=p.stdout.readline().strip(); base,k=u.split('/?k=')
v=json.load(urllib.request.urlopen(urllib.request.Request(base+'/api/state',b'{}',{'X-Key':k})))['version']; print('PASS' if v=='3.18.0' else 'FAIL','runs',v)
c=urllib.request.urlopen(base+'/ui/grab.js').read().decode(); o='grabmatch' in c; print('PASS' if o else 'FAIL','Apple playlists'); p.kill(); raise SystemExit(0 if ok and o and v=='3.18.0' else 1)
