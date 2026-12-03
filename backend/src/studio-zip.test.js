
import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import {writeStudioZip} from './studio-zip.js';
test('ZIP UTF-8 contém caminho, CRC e diretório central',async()=>{
 const output=new PassThrough(),chunks=[];output.on('data',c=>chunks.push(c));
 const path='Gabriel José/2026/12/07-12/teste.psd';
 await writeStudioZip(output,[{path,size:9}],async()=>[Buffer.from('123456789')]);
 const b=Buffer.concat(chunks),name=Buffer.from(path),dd=30+name.length+9;
 assert.equal(b.readUInt32LE(0),0x04034b50);assert.equal(b.subarray(30,30+name.length).toString(),path);
 assert.equal(b.readUInt32LE(dd),0x08074b50);assert.equal(b.readUInt32LE(dd+4),0xcbf43926);
 assert.equal(b.readUInt32LE(b.length-22),0x06054b50);assert.equal(b.readUInt16LE(b.length-12),1);
});
test('ZIP rejeita caminho inseguro',async()=>{
 await assert.rejects(writeStudioZip(new PassThrough(),[{path:'../x',size:1}],async()=>[Buffer.from('x')]),/Invalid ZIP path/);
});
