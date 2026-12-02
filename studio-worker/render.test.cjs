'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readPsd}=require('ag-psd');
const {render}=require('./render.cjs');
const board=i=>({name:'Slide '+i,role:i===0?'capa':'desenvolvimento',width:500,height:600,
 background:{color:'#FFFFFF'},text_layers:[{name:'Título',content:'Título editável',font_postscript:'DejaVuSans',x:20,y:30,size:34,color:'#000000',width:450}],
 graphic_elements:[{name:'Forma',type:i%2?'ellipse':'rectangle',x:20,y:210,width:120,height:110,color:'#000000',gradient:{start:'#183957',end:'#456789',angle:30,scale:.8,opacity:.8}}]});
for(const quantity of [1,3,4])test(`Renderiza ${quantity} prancheta(s) com forma, degradê e texto editáveis`,()=>{
 const buffer=render({contract_version:'1.0',artboards:Array.from({length:quantity},(_,i)=>board(i))});
 const {children}=readPsd(buffer,{skipLayerImageData:true,skipCompositeImageData:true});
 assert.equal(children.length,quantity);
 for(const b of children){
  assert.deepEqual(b.children.map(x=>x.name),['Fundo','Forma','Título']);
  assert.equal(b.children[2].text.style.font.name,'DejaVuSans');
  assert.equal(b.children[1].vectorMask.paths[0].knots.length,4);
  assert.equal(b.children[1].effects.gradientOverlay[0].enabled,true);
 }
});
test('Fonte inexistente não é substituída',()=>{
 const b=board(0);b.text_layers[0].font_postscript='Inexistente';
 assert.throws(()=>render({contract_version:'1.0',artboards:[b]}),/STUDIO_FONT/);
});
test('Palavra que não cabe no bloco derruba o job com erro de layout',()=>{
 const b=board(0);b.text_layers[0].width=10;
 assert.throws(()=>render({contract_version:'1.0',artboards:[b]}),/STUDIO_LAYOUT/);
});
test('Destaques são armazenados como estilos do texto nativo',()=>{
 const b=board(0);b.text_layers[0].highlights=[{text:'editável',color:'#CA3322'}];
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 assert.ok(psd.children[0].children[2].text.styleRuns.some(r=>Math.round(r.style.fillColor?.r)===202));
});
