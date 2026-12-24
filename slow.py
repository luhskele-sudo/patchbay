# reads Spectrum's sound stream slowly, the way a busy window does
import subprocess,socket,time,threading,json,os,wave,sys,urllib.request
b=os.urandom(1<<20)
w=wave.open('n.wav','wb'); w.setparams((2,2,44100,0,'NONE','')); [w.writeframes(b) for _ in range(20)]; w.close()
total=20*(1<<20)*2
p=subprocess.Popen(['Patchbay.exe','--no-window'],stdout=subprocess.PIPE,text=True); u=''
while 'http' not in u: u=p.stdout.readline()
u=u[u.index('http'):].strip(); port=int(u.split(':')[2].split('/')[0]); key=u.split('k=')[1]
def api(n,b): return json.load(urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{port}/api/{n}',json.dumps(b).encode(),{'X-Key':key})))
def up():
    d=open('n.wav','rb').read(); return json.load(urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{port}/upload',d,{'X-Key':key,'X-Name':'n.wav'})))['id']
fid=up(); print('id',fid); bad=0
def one(name,left,pause,slow,rb):
    global bad
    s=socket.socket(); 
    if rb: s.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,rb)
    s.connect(('127.0.0.1',port)); s.sendall(f'GET /pcm/{fid}?k={key} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n'.encode()); got=0; tail=b''; last=0; t=time.time(); paused=False; e=''
    try:
        while 1:
            d=s.recv(1<<16)
            if not d: break
            got+=len(d); last=time.time()-t; tail=(tail+d)[-5:]
            if slow: time.sleep(slow)
            if pause and not paused and got>=total-left: paused=True; time.sleep(pause)
    except OSError as x: e=repr(x)
    good=not e and got>=total and tail==b'0\r\n\r\n' and time.time()-t-last<2; bad+=not good; print('PASS' if good else 'FAIL',name,'left',left,'pause',pause,'slow',slow,'rcvbuf',rb,'| got',got,'of',total,round(time.time()-t,1),'s, last data at',round(last,1),e,flush=True)
T=[threading.Thread(target=one,args=a) for a in [('plain',0,0,0,0),('steady slow',0,0,.04,0),('steady slow small',0,0,.04,65536)]+[('end pause',l,q,0,r) for l in (100000,1000000) for q in (3,10,25,50) for r in (0,65536)]+[('middle pause',30000000,40,0,0)]]
[t.start() for t in T]; [t.join() for t in T]; p.kill(); print('BAD',bad)
