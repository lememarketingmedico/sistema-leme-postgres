
import { once } from 'node:events';
const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
// Stored ZIP with UTF-8 paths, data descriptors and bounded central directory.
export async function writeStudioZip(out,entries,open,signal){
 let offset=0;const directory=[];
 async function write(b){signal?.throwIfAborted();offset+=b.length;if(!out.write(b))await once(out,'drain',{signal});}
 for(const entry of entries){
  const name=Buffer.from(entry.path,'utf8');
  if(!name.length||name.length>1024||entry.path.split('/').some(p=>!p||p==='.'||p==='..'||p.includes('\\')))throw Error('Invalid ZIP path');
  const start=offset;const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0808,6);local.writeUInt16LE(0x21,12);local.writeUInt16LE(name.length,26);
  await write(local);await write(name);
  let crc=0xffffffff,size=0;
  for await(const value of await open(entry)){const b=Buffer.from(value);size+=b.length;if(size>entry.size)throw Error('Object size changed');for(const byte of b)crc=table[(crc^byte)&255]^(crc>>>8);await write(b);}
  if(size!==entry.size)throw Error('Incomplete object');
  crc=(crc^0xffffffff)>>>0;
  const dd=Buffer.alloc(16);dd.writeUInt32LE(0x08074b50,0);dd.writeUInt32LE(crc,4);dd.writeUInt32LE(size,8);dd.writeUInt32LE(size,12);await write(dd);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0808,8);central.writeUInt16LE(0x21,14);central.writeUInt32LE(crc,16);central.writeUInt32LE(size,20);central.writeUInt32LE(size,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(start,42);
  directory.push(central,name);
 }
 const start=offset;for(const b of directory)await write(b);
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(offset-start,12);end.writeUInt32LE(start,16);await write(end);
}
