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
test('ajusta título de duas linhas ao espaço vertical sem perder palavras ou fonte',()=>{
 const b=board(0);
 Object.assign(b.text_layers[0],{content:'Entrar no mar ajuda a cicatrizar?',size:99,width:340,height:70,line_height:110,alignment:'center'});
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 const lines=psd.children[0].children.filter(l=>l.text);
 assert.equal(lines.map(l=>l.text.text).join(' '),'Entrar no mar ajuda a cicatrizar?');
 assert.ok(lines.every(l=>l.text.style.font.name==='DejaVuSans'&&l.text.style.fontSize<99));
});
test('entrelinha fornecida em proporção não impede a renderização',()=>{
 const b=board(0);
 Object.assign(b.text_layers[0],{content:'Primeira linha\nSegunda linha',size:34,height:85,line_height:1.2});
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 assert.ok(psd.children[0].children.filter(l=>l.text).every(l=>l.text.style.fontSize===34));
});
test('arredonda forma que toca a borda sem passar do limite',()=>{
 const b=board(0);
 Object.assign(b.graphic_elements[0],{x:350.5,width:149.5});
 assert.doesNotThrow(()=>render({contract_version:'1.0',artboards:[b]}));
});
test('Destaques são armazenados como estilos do texto nativo',()=>{
 const b=board(0);b.text_layers[0].highlights=[{text:'editável',color:'#CA3322'}];
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 assert.ok(psd.children[0].children[2].text.styleRuns.some(r=>Math.round(r.style.fillColor?.r)===202));
});
test('ajusta a forma vetorial ao texto apenas quando o modelo solicita',()=>{
 const b=board(0),e=b.graphic_elements[0];
 e.fit_text={layer:'Título',padding:12,min_width:100};
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 const [,shape,title]=psd.children[0].children;
 assert.ok(shape.vectorFill&&shape.vectorMask);
 assert.ok(shape.left<=title.left&&shape.right>=title.right);
 assert.equal(shape.top,210);
});

test('acomoda títulos de uma, duas e três linhas em uma única camada editável',()=>{
 const samples=['Título curto','Olhar a ferida com atenção agora','Ver a pele com muito mais cuidado agora'];
 const expected=[1,2,3];
 for(const [i,content] of samples.entries()){
  const b=board(0);b.name='Feed - Gabriel José - 07-12-2026 - '+content;
  Object.assign(b.text_layers[0],{content,adaptive_title:true,width:400,height:110,y:230,size:40,min_size:40,max_lines:3,alignment:'center'});
  b.text_layers.push({...b.text_layers[0],name:'Destaque',content:'Destaque',adaptive_title:false,y:345,max_lines:1});
  const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
  assert.equal(psd.children[0].name,b.name);
  const titles=psd.children[0].children.filter(l=>l.name==='Título');
  assert.equal(titles.length,1);
  const [t]=titles;
  assert.equal(t.text.text.split('\n').length,expected[i]);
  assert.equal(t.text.text.replace(/\n/g,' '),content);
  assert.equal(t.text.paragraphStyle.justification,'center');
  assert.ok(t.bottom<=345-8);
 }
});
