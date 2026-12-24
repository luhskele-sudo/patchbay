a=b"--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate"
b=b"--disable-features=msWebOOUI,msPdfOOUI --remote-debugging-port=9222".ljust(len(a))
d=open("Patchbay.exe","rb").read(); print("found",d.count(a)); open("Patchbay.exe","wb").write(d.replace(a,b))
