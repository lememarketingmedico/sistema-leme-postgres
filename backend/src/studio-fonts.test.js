import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseStudioFont,requestedFontNames} from './studio-fonts.js';

function fixture(name){
 const text=Buffer.from(name,'utf16le').swap16();
 const names=Buffer.alloc(18+text.length);
 names.writeUInt16BE(1,2); names.writeUInt16BE(18,4);
 names.writeUInt16BE(3,6); names.writeUInt16BE(6,12);
 names.writeUInt16BE(text.length,14); text.copy(names,18);
 const header=Buffer.alloc(12+4*16);
 header.write('OTTO');header.writeUInt16BE(4,4);
 ['name','head','maxp','CFF '].forEach((tag,i)=>{
  const offset=12+i*16;header.write(tag,offset);header.writeUInt32BE(header.length,offset+8);
  header.writeUInt32BE(i===0?names.length:0,offset+12);
 });
 return Buffer.concat([header,names]).toString('base64');
}
test('identifies the embedded name, not the uploaded filename',()=>{
 assert.equal(parseStudioFont({name:'unrelated.otf',data:fixture('Poppins-Light')}).postscript,'Poppins-Light');
});
test('rejects malformed bytes and PostScript names with paths',()=>{
 assert.throws(()=>parseStudioFont({data:fixture('../Poppins-Light')}));
 assert.throws(()=>parseStudioFont({data:Buffer.from('fake file').toString('base64')}));
 assert.throws(()=>parseStudioFont({data:fixture(' font with spaces ')}));
});
test('asks the worker only for unique PostScript names used by the job',()=>{
 const artboards=[{text_layers:[{font_postscript:'Poppins-Regular'},{font_postscript:'Poppins-Regular'},{font_postscript:'Fiona-Regular'},{font_postscript:'../../invalid'}]}];
 assert.deepEqual(requestedFontNames({instructions:{artboards}}),['Poppins-Regular','Fiona-Regular']);
});
import {studioFontReadiness} from './studio-fonts.js';

test('distingue fonte da biblioteca vinculada, sem vínculo, ausente e incluída no gerador',async()=>{
 const result=await studioFontReadiness(async(_sql,args)=>{
  assert.equal(args[0],'cliente-1');
  return {rows:[{postscript:'Fiona-Regular',linked:true},{postscript:'Poppins-Light',linked:false}]};
 },'cliente-1',['Fiona-Regular','Poppins-Light','Outra','DejaVuSans']);
 assert.deepEqual(result.map(f=>f.status),['linked','unlinked','missing','bundled']);
});
