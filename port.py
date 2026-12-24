import sys
a=b"--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate"
b=b"--remote-debugging-port=9222"+(b" --disable-direct-composition" if sys.argv[1]=="nodc" else b"")
assert len(b)<=len(a)
d=open("Patchbay.exe","rb").read(); print("found",d.count(a)); open("Patchbay.exe","wb").write(d.replace(a,b.ljust(len(a))))
