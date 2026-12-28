// stands in for the Discord app; prints every message it gets as one line of JSON
import net from 'net'; import fs from 'fs';
export function discord(path,log,{ping=false}={}){ if(path[0]=='/')fs.rmSync(path,{force:true}); const socks=new Set();
 const pack=(op,o)=>{const j=Buffer.from(JSON.stringify(o)),b=Buffer.alloc(8);b.writeUInt32LE(op,0);b.writeUInt32LE(j.length,4);return Buffer.concat([b,j])};
 const s=net.createServer(c=>{socks.add(c);let b=Buffer.alloc(0);c.on('error',()=>{});c.on('close',()=>{socks.delete(c);log({op:'gone'})});c.on('data',d=>{b=Buffer.concat([b,d]);while(b.length>=8&&b.length>=8+b.readUInt32LE(4)){const op=b.readUInt32LE(0),n=b.readUInt32LE(4),j=JSON.parse(b.subarray(8,8+n));b=b.subarray(8+n);log({op,j,at:Date.now()});
  if(op==0){const r=pack(1,{cmd:'DISPATCH',evt:'READY',data:{v:1,user:{id:'1',username:'tester',global_name:'Tester ë'}}});c.write(r.subarray(0,11));setTimeout(()=>{c.write(r.subarray(11));if(ping)c.write(pack(3,{hi:1}))},150)}
  if(op==1)c.write(pack(1,{cmd:j.cmd,nonce:j.nonce,evt:null,data:j.args.activity}))}})});
 s.listen(path); return {stop:()=>{socks.forEach(x=>x.destroy());s.close()}}}
if(process.argv[2]){discord(process.argv[2],m=>console.log(JSON.stringify(m)),{ping:true})}
