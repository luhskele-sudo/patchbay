import subprocess,urllib.request,json,hashlib,re
b=urllib.request.urlopen('https://raw.githubusercontent.com/luhskele-sudo/patchbay/download/Patchbay-3.17.1.exe').read(); open('app.exe','wb').write(b)
ok=hashlib.sha256(b).hexdigest()=='3614e295712cc4588f72da106248fe2657e96642e879a27f08885c00df0a15bd'; print('PASS' if ok else 'FAIL','file')
p=subprocess.Popen(['app.exe','--no-window'],stdout=subprocess.PIPE,text=True); u=p.stdout.readline().strip(); base,k=u.split('/?k=')
v=json.load(urllib.request.urlopen(urllib.request.Request(base+'/api/state',b'{}',{'X-Key':k})))['version']; print('PASS' if v=='3.17.1' else 'FAIL','runs',v)
c=urllib.request.urlopen(base+'/ui/style.css').read().decode(); o='@property --lit' in c; print('PASS' if o else 'FAIL','new lyrics style'); p.kill(); raise SystemExit(0 if ok and o and v=='3.17.1' else 1)
