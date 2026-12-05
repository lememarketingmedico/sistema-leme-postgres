'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readPsd}=require('ag-psd');
const {render,loadPngs}=require('./render.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createCanvas}=require('@napi-rs/canvas');
const board=i=>({name:'Slide '+i,role:i===0?'capa':'desenvolvimento',width:500,height:600,
 background:{color:'#FFFFFF'},text_layers:[{name:'Título',content:'Título editável',font_postscript:'DejaVuSans',x:20,y:30,size:34,color:'#000000',width:450}],
 graphic_elements:[{name:'Forma',type:i%2?'ellipse':'rectangle',x:20,y:210,width:120,height:110,color:'#000000',gradient:{start:'#183957',end:'#456789',angle:30,scale:.8,opacity:.8}}]});
test('une chamada e ênfase da capa Fabrício em uma camada de ponto com dois pesos',()=>{
 const b=board(0);
 const text=(name,content,font_postscript,y)=>({name,content,font_postscript,y,x:40,size:25,max_width:420,max_lines:1,alignment:'center',point_text:true});
 b.text_layers=[
  text('Chamada da capa','Vai à praia','DejaVuSans',230),
  text('Ênfase da chamada','depois da','DejaVuSans-Bold',269),
  text('Título principal','bariátrica?','DejaVuSans',328)
 ];
 b.image_layers=[{name:'Seta',asset_key:'fabricio-arraste-para-o-lado',x:210,y:488,width:80,height:20}];
 const img=createCanvas(80,20), images=new Map([['fabricio-arraste-para-o-lado',{image:img,stored:img.toBuffer('image/png')}]]);
 const other={...b,role:'desenvolvimento'};
 const psd=readPsd(render({contract_version:'1.0',artboards:[b,other]},images),{useImageData:true});
 const [cover,body]=psd.children.map(a=>a.children.filter(l=>l.text));
 assert.equal(cover.length,2);
 assert.equal(cover[0].text.text,'Vai à praia depois da');
 assert.equal(cover[0].text.shapeType,'point');
 assert.deepEqual(cover[0].text.styleRuns.map(r=>r.style.font.name),['DejaVuSans','DejaVuSans-Bold']);
 assert.equal(cover[0].text.transform[4],250);
 assert(cover[0].bottom<cover[1].top);
 assert.equal(cover[1].text.text,'bariátrica?');
 assert.equal(body.length,3);
});
test('exporta PSD com ICC sRGB e mantém valores RGB e camadas editáveis',()=>{
 const model=board(0);
 model.background.color='#54718D';
 const bytes=render({contract_version:'1.0',artboards:[model]});
 const section=30+bytes.readUInt32BE(26), end=section+4+bytes.readUInt32BE(section);
 const profiles=[];
 for(let i=section+4;i<end;){
  assert.equal(bytes.toString('ascii',i,i+4),'8BIM');
  const id=bytes.readUInt16BE(i+4);
  const name=1+bytes[i+6];
  i+=6+name+(name%2);
  const size=bytes.readUInt32BE(i);
  if(id===1039)profiles.push(bytes.subarray(i+4,i+4+size));
  if(id===1041)assert.equal(bytes[i+4],0,'PSD marcado como sem perfil');
  i+=4+size+(size%2);
  assert(i<=end);
 }
 assert.equal(profiles.length,1);
 const [profile]=profiles;
 assert.equal(profile.readUInt32BE(0),profile.length);
 assert.equal(profile.toString('ascii',16,20),'RGB ');
 assert.equal(profile.toString('ascii',36,40),'acsp');
 assert(profile.includes(Buffer.from('sRGB built-in','utf16le').swap16()));
 const psd=readPsd(bytes,{useImageData:true});
 assert.deepEqual(Array.from(psd.imageData.data.subarray(0,4)),[84,113,141,255]);
 assert.equal(psd.children[0].children.find(layer=>layer.name==='Título').text.text,'Título editável');
});
test('preserva transparência, recorte, cor e posição do PNG em camada separada',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-png-test-'));
 try{
  const source=createCanvas(12,8),ctx=source.getContext('2d');
  ctx.fillStyle='#FF0000';ctx.fillRect(1,0,6,8);
  fs.writeFileSync(path.join(dir,'tag.png'),source.toBuffer('image/png'));
  const artboards=[board(0),board(1)];
  artboards[1].image_layers=[{asset_key:'tag',name:'Tag PNG',x:21,y:160,width:40,height:40,fit:'stretch',clip:'ellipse',crop:[1,0,8,8],tint:'#1B2A4B',z:16}];
  const contract={contract_version:'1.0',artboards};
  const psd=readPsd(render(contract,await loadPngs(contract,dir)),{useImageData:true,skipCompositeImageData:true});
  const layer=psd.children[1].children.find(l=>l.name==='Tag PNG');
  assert.deepEqual([layer.left,layer.top,layer.imageData.width,layer.imageData.height],[585,160,40,40]);
  const pixel=(x,y)=>Array.from(layer.imageData.data.subarray((y*40+x)*4,(y*40+x)*4+4));
  assert.deepEqual(pixel(20,20),[27,42,75,255]);
  assert.equal(pixel(0,0)[3],0);
  assert.equal(pixel(37,20)[3],0);
  artboards[1].image_layers[0].asset_key='ausente';
  await assert.rejects(()=>loadPngs(contract,dir),/STUDIO_PNG/);
 }finally{
  fs.unlinkSync(path.join(dir,'tag.png'));fs.rmdirSync(dir);
 }
});
test('incorpora PNG azul sem alterações, com sobreposição branca nativa só onde declarada',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-logo-test-'));
 const filename=path.join(dir,'logo.png');
 try{
  const source=createCanvas(12,8),ctx=source.getContext('2d');
  ctx.fillStyle='#1B2A4B';ctx.fillRect(2,1,8,6);
  const original=source.toBuffer('image/png');fs.writeFileSync(filename,original);
  const logo={asset_key:'logo',name:'Logo',x:38,y:38,width:24,height:24,fit:'contain',smart_object:true,color_overlay:'#FFFFFF'};
  for(const count of [1,4]){
   const artboards=Array.from({length:count},(_,i)=>({...board(i),background:{color:'#101010'}}));
   artboards[0].text_layers[0].y=90;
   artboards[0].image_layers=[logo];
   const contract={contract_version:'1.0',artboards};
   const psd=readPsd(render(contract,await loadPngs(contract,dir)),{useImageData:true});
   const layer=psd.children[0].children.find(l=>l.name==='Logo');
   const pixel=(bitmap,x,y)=>Array.from(bitmap.data.subarray((y*bitmap.width+x)*4,(y*bitmap.width+x)*4+4));
   assert.deepEqual(layer.placedLayer.transform,[38,42,62,42,62,58,38,58]);
   assert.deepEqual(Buffer.from(psd.linkedFiles.find(f=>f.id===layer.placedLayer.id).data),original);
   assert.deepEqual(layer.effects.solidFill[0].color,{r:255,g:255,b:255});
   assert.equal(layer.effects.solidFill[0].opacity,1);
   assert.deepEqual(pixel(layer.imageData,12,12),[27,42,75,255]);
   assert.deepEqual(pixel(psd.imageData,50,50),[255,255,255,255]);
   assert.deepEqual(pixel(psd.imageData,38,38),[16,16,16,255]);
   assert(psd.children.slice(1).every(b=>b.children.every(l=>!l.placedLayer)));
  }
 }finally{
  fs.unlinkSync(filename);fs.rmdirSync(dir);
 }
});
test('embute variantes ocultas sem desenhá-las na composição inicial',()=>{
 const source=createCanvas(24,24),ctx=source.getContext('2d');
 ctx.fillStyle='#00FF00';ctx.fillRect(0,0,24,24);
 const bytes=source.toBuffer('image/png'),images=new Map([['logo',{image:source,stored:bytes}]]);
 const b={...board(0),background:{color:'#000000'},text_layers:[],image_layers:[
  {asset_key:'logo',name:'Oculto',x:20,y:30,width:12,height:12,smart_object:true,hidden:true},
  {asset_key:'logo',name:'Visível',x:50,y:30,width:12,height:12,smart_object:true}
 ]};
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]},images),{useImageData:true});
 const l=psd.children[0].children.find(l=>l.name==='Oculto');
 assert.equal(l.hidden,true);
 assert.deepEqual(Buffer.from(psd.linkedFiles.find(f=>f.id===l.placedLayer.id).data),bytes);
 const pixel=(x,y)=>Array.from(psd.imageData.data.slice((y*psd.width+x)*4,(y*psd.width+x)*4+4));
 assert.deepEqual(pixel(26,36),[0,0,0,255]);
 assert.deepEqual(pixel(56,36),[0,255,0,255]);
});
test('preserva traços finos e alfa quando o Objeto Inteligente abre em tamanho pequeno',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-logo-minify-'));
 const filename=path.join(dir,'logo.png');
 try{
  const source=createCanvas(1792,1792),ctx=source.getContext('2d');
  ctx.fillStyle='#1B2A4B';
  for(let x=0;x<1792;x+=16)ctx.fillRect(x,0,1,1792);
  const original=source.toBuffer('image/png');fs.writeFileSync(filename,original);
  const b={...board(0),text_layers:[],background:{color:'#000000'}};
  b.image_layers=[{asset_key:'logo',name:'Logo',x:38,y:38,width:112,height:112,smart_object:true,color_overlay:'#FFFFFF'}];
  const contract={contract_version:'1.0',artboards:[b]};
  const psd=readPsd(render(contract,await loadPngs(contract,dir)),{useImageData:true});
  const layer=psd.children[0].children.find(l=>l.name==='Logo');
  const pixel=(bitmap,x,y)=>Array.from(bitmap.data.subarray((y*bitmap.width+x)*4,(y*bitmap.width+x)*4+4));
  for(const x of [5,45,105]){
   const a=pixel(layer.imageData,x,50)[3];
   assert(Math.abs(a-255/16)<=2,`Traço fino perdeu cobertura no cache: ${a}`);
   assert.deepEqual(pixel(psd.imageData,38+x,88),[a,a,a,255]);
  }
  assert.deepEqual(Buffer.from(psd.linkedFiles.find(f=>f.id===layer.placedLayer.id).data),original);
 }finally{
  fs.unlinkSync(filename);fs.rmdirSync(dir);
 }
});
test('redução não inteira preserva as transições da borda e a cor original',()=>{
 const source=createCanvas(512,512),ctx=source.getContext('2d');
 ctx.fillStyle='#092342';ctx.fillRect(163,0,52,512);
 const b={...board(0),text_layers:[],image_layers:[
  {asset_key:'logo',name:'Logo',x:38,y:38,width:34,height:34,smart_object:true,color_overlay:'#FFFFFF'}
 ]};
 const images=new Map([['logo',{image:source,stored:source.toBuffer('image/png')}]]);
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]},images),{useImageData:true});
 const {data}=psd.children[0].children.find(l=>l.name==='Logo').imageData;
 const pixel=x=>Array.from(data.subarray((16*34+x)*4,(16*34+x)*4+4));
 assert.deepEqual(pixel(11),[9,35,66,255]);
 const edge=pixel(14);
 // The previous mipmap render only retained ~46/255 at this edge.
 assert(edge[3]>=65&&edge[3]<=80);
 assert(edge.slice(0,3).every((channel,i)=>Math.abs(channel-[9,35,66][i])<=3));
 assert(pixel(16)[3]<=5, 'a oscilação do filtro longe da borda deve ser imperceptível');
 assert.equal(pixel(18)[3],0, 'fora do alcance do filtro a camada deve ficar transparente');
});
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
test('ajusta título comprido sem perder palavras ou fonte',()=>{
 const b=board(0);
 Object.assign(b.text_layers[0],{content:'Entrar no mar ajuda a cicatrizar?',size:99,min_size:55,width:340,height:70,line_height:110,alignment:'center'});
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 const lines=psd.children[0].children.filter(l=>l.text);
 assert.equal(lines.length,1);
 assert.equal(lines[0].text.text.replace(/\n/g,' '),'Entrar no mar ajuda a cicatrizar?');
 assert.ok(lines.every(l=>l.text.style.font.name==='DejaVuSans'&&l.text.style.fontSize<99));
});
test('entrelinha fornecida em proporção não impede a renderização',()=>{
 const b=board(0);
 Object.assign(b.text_layers[0],{content:'Primeira linha\nSegunda linha',size:34,height:85,line_height:1.2});
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 assert.ok(psd.children[0].children.filter(l=>l.text).every(l=>l.text.style.fontSize===34));
});
test('grava um bloco nativo com reflow entre palavras e parágrafos, sem hifenizar',()=>{
 const b=board(0);
 const body='A primeira frase é suficientemente comprida para quebrar na caixa.\n\nMais um parágrafo que continua editável.';
 Object.assign(b.text_layers[0],{name:'Corpo',content:body,x:24,y:32,width:280,height:325,size:26,line_height:34,alignment:'center',highlights:[{text:'suficientemente comprida',color:'#CA3322'}]});
 const psd=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true});
 const text=psd.children[0].children.filter(l=>l.text);
 assert.equal(text.length,1);
 const [layer]=text;
 assert.equal(layer.name,'Corpo');
 assert.equal(layer.text.text,body);
 assert.deepEqual(layer.text.boxBounds,[0,0,280,325]);
 assert.deepEqual(layer.text.transform,[1,0,0,1,24,32]);
 assert.equal(layer.text.shapeType,'box');
 assert.equal(layer.text.paragraphStyle.autoHyphenate,false);
 assert.equal(layer.text.paragraphStyle.justification,'center');
 assert.ok(layer.bottom-layer.top>3*34);
 assert.ok(layer.text.styleRuns.some(r=>r.length==='suficientemente comprida'.length&&Math.round(r.style.fillColor?.r)===202));
});
test('usa espaçamento nativo e um bloco com a lista inteira; o painel cresce com mais tópicos',()=>{
 const run=count=>{
  const b=board(0),texts=Array.from({length:count},(_,i)=>'• Tópico '+(i+1));
  Object.assign(b.text_layers[0],{name:'Tópicos',content:texts.join('\n\n'),x:40,y:230,width:300,height:210,size:26,space_after:26.5});
  Object.assign(b.graphic_elements[0],{name:'Painel',x:20,y:210,width:340,height:300,fit_text:{layer:'Tópicos',axis:'height',padding:20,min_height:130}});
  const children=readPsd(render({contract_version:'1.0',artboards:[b]}),{skipLayerImageData:true,skipCompositeImageData:true}).children[0].children;
  const [layer]=children.filter(l=>l.text);
  const panel=children.find(l=>l.name==='Painel');
  assert.equal(children.filter(l=>l.text).length,1);
  assert.equal(layer.text.text,texts.join('\n'));
  assert.equal(layer.text.paragraphStyle.spaceAfter,26.5);
  if(count===5)assert.ok(layer.text.style.fontSize<26);
  assert.equal(layer.text.paragraphStyle.autoHyphenate,false);
  assert.equal(layer.text.shapeType,'box');
  assert.ok(layer.bottom+20<=panel.bottom);
  return panel.bottom-panel.top;
 };
 assert.ok(run(5)>run(3));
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
  assert.equal(t.text.shapeType,'point');
  assert.equal(t.text.boxBounds,undefined);
  assert.equal(t.text.text.split('\n').length,expected[i]);
  assert.equal(t.text.text.replace(/\n/g,' '),content);
  assert.equal(t.text.paragraphStyle.justification,'center');
  assert.ok(t.bottom<=345-8);
 }
});
