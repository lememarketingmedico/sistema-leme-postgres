'use strict';
// Ferramentas dos modelos de PSD, usadas pelo MCP em um processo separado.
// node model-tools.cjs <inspect|export|preview> <pasta com input.json>
const fs=require('node:fs');
const path=require('node:path');
const [,,command,dir]=process.argv;
process.env.STUDIO_JOB_FONTS_DIR=dir;
const {createCanvas}=require('@napi-rs/canvas');
const {initializeCanvas,readPsd}=require('ag-psd');
const {render,loadPngs,fonts}=require('./render.cjs');
initializeCanvas(createCanvas);
class ToolError extends Error{}
const stop=message=>{throw new ToolError(message);};
const input=JSON.parse(fs.readFileSync(path.join(dir,'input.json'),'utf8'));
const hex=c=>'#'+['r','g','b'].map(k=>Math.max(0,Math.min(255,Math.round(c?.[k]??0))).toString(16).padStart(2,'0')).join('').toUpperCase();
const rgba=(c,a=1)=>`rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${a})`;
const canvas=(w,h)=>{const c=createCanvas(Math.max(1,Math.round(w)),Math.max(1,Math.round(h)));return [c,c.getContext('2d')];};
const BLEND={normal:'source-over',multiply:'multiply',screen:'screen',overlay:'overlay',darken:'darken',lighten:'lighten','color dodge':'color-dodge','color burn':'color-burn','hard light':'hard-light','soft light':'soft-light',difference:'difference',exclusion:'exclusion',hue:'hue',saturation:'saturation',color:'color',luminosity:'luminosity','linear dodge':'lighter'};
const on=list=>(Array.isArray(list)?list:list?[list]:[]).filter(e=>e&&e.enabled!==false&&e.present!==false);
const effects=l=>l.effects&&!l.effects.disabled?l.effects:{};

function boards(psd){
 const own=(psd.children||[]).map((l,i)=>({l,i})).filter(({l})=>l.artboard);
 if(!own.length)return [{name:'Prancheta 1',x:0,y:0,w:psd.width,h:psd.height,children:psd.children||[],base:''}];
 return own.map(({l,i})=>{const r=l.artboard.rect;return {name:l.name,x:r.left,y:r.top,w:r.right-r.left,h:r.bottom-r.top,children:l.children||[],base:i+'.',color:l.artboard.backgroundType===3?null:l.artboard.color,bg:l.artboard.backgroundType};});
}
// Cada camada recebe um endereço estável: posição dentro da prancheta.
const each=(list,run,base='',parents=[])=>list.forEach((l,i)=>{const id=base+i;run(l,id,parents);if(l.children)each(l.children,run,id+'.',[...parents,l]);});

function applyMask(ctx,l,b){
 const m=l.mask;if(!m||m.disabled||!m.canvas&&m.defaultColor==null)return;
 const [c,x]=canvas(b.w,b.h);x.fillStyle=m.defaultColor===255?'#fff':'#000';x.fillRect(0,0,b.w,b.h);
 if(m.canvas)x.drawImage(m.canvas,(m.left||0)-b.x,(m.top||0)-b.y);
 const d=x.getImageData(0,0,b.w,b.h);for(let i=0;i<d.data.length;i+=4)d.data[i+3]=d.data[i];
 x.putImageData(d,0,0);ctx.globalCompositeOperation='destination-in';ctx.drawImage(c,0,0);ctx.globalCompositeOperation='source-over';
}
function gradient(ctx,g,box){
 const stops=g.gradient?.colorStops;if(!stops?.length)return null;
 const a=(g.angle||0)*Math.PI/180,s=g.scale??1,cx=box.x+box.w/2,cy=box.y+box.h/2;
 // No Photoshop o degradê alinhado cobre a caixa inteira na direção do ângulo.
 const len=(Math.abs(Math.cos(a))*box.w+Math.abs(Math.sin(a))*box.h)*s/2,dx=Math.cos(a)*len,dy=-Math.sin(a)*len;
 const fill=g.type==='radial'?ctx.createRadialGradient(cx,cy,0,cx,cy,Math.max(box.w,box.h)*s/2):ctx.createLinearGradient(cx-dx,cy-dy,cx+dx,cy+dy);
 const alpha=t=>{const o=g.gradient.opacityStops||[];if(!o.length)return 1;let p=o[0];for(const n of o){if(n.location>=t){const span=n.location-p.location;return span>0?p.opacity+(n.opacity-p.opacity)*(t-p.location)/span:n.opacity;}p=n;}return p.opacity;};
 const points=[...stops.map(p=>p.location),...(g.gradient.opacityStops||[]).map(p=>p.location)].sort((p,q)=>p-q);
 const colorAt=t=>{let p=stops[0];for(const n of stops){if(n.location>=t){const span=n.location-p.location,k=span>0?(t-p.location)/span:1;return {r:p.color.r+(n.color.r-p.color.r)*k,g:p.color.g+(n.color.g-p.color.g)*k,b:p.color.b+(n.color.b-p.color.b)*k};}p=n;}return p.color;};
 for(const t of points){const at=g.reverse?1-t:t;fill.addColorStop(Math.max(0,Math.min(1,at)),rgba(colorAt(t),alpha(t)));}
 return fill;
}
function layerCanvas(l,b,keep){
 const [c,ctx]=canvas(b.w,b.h);
 if(l.children)paint(ctx,l.children,b,keep);
 else if(l.canvas){ctx.globalAlpha=l.fillOpacity??1;ctx.drawImage(l.canvas,l.left-b.x,l.top-b.y);ctx.globalAlpha=1;}
 else return null;
 const fx=effects(l),box={x:(l.left||0)-b.x,y:(l.top||0)-b.y,w:(l.right-l.left)||b.w,h:(l.bottom-l.top)||b.h};
 ctx.globalCompositeOperation='source-atop';
 for(const g of on(fx.gradientOverlay)){const f=gradient(ctx,g,box);if(f){ctx.globalAlpha=g.opacity??1;ctx.fillStyle=f;ctx.fillRect(0,0,b.w,b.h);}}
 for(const s of on(fx.solidFill)){ctx.globalAlpha=s.opacity??1;ctx.fillStyle=rgba(s.color||{r:0,g:0,b:0});ctx.fillRect(0,0,b.w,b.h);}
 ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
 applyMask(ctx,l,b);
 const shadows=on(fx.dropShadow);
 if(!shadows.length)return c;
 const [out,o]=canvas(b.w,b.h);
 for(const s of shadows){const a=(s.angle??120)*Math.PI/180,d=s.distance?.value??0;o.save();o.shadowColor=rgba(s.color||{r:0,g:0,b:0},s.opacity??.75);o.shadowBlur=s.size?.value??0;o.shadowOffsetX=-Math.cos(a)*d;o.shadowOffsetY=Math.sin(a)*d;o.drawImage(c,0,0);o.restore();}
 o.drawImage(c,0,0);return out;
}
const kept=(l,keep)=>!keep||keep.has(l)||!!l.children?.some(x=>kept(x,keep));
function paint(ctx,list,b,keep){
 for(let i=0;i<list.length;i++){
  const base=list[i];let j=i+1;while(j<list.length&&list[j].clipping)j++;
  const clips=list.slice(i+1,j);i=j-1;
  if(base.hidden||!kept(base,keep))continue;
  const through=base.children&&!clips.length&&(!base.blendMode||base.blendMode==='pass through')&&(base.opacity??1)===1&&!base.mask&&!Object.keys(effects(base)).length;
  if(through){paint(ctx,base.children,b,keep);continue;}
  const c=layerCanvas(base,b,keep);if(!c)continue;
  const own=clips.filter(l=>!l.hidden&&kept(l,keep));
  if(own.length){
   const [group,g]=canvas(b.w,b.h);
   for(const l of own){const k=layerCanvas(l,b,keep);if(k){g.globalAlpha=l.opacity??1;g.globalCompositeOperation=BLEND[l.blendMode]||'source-over';g.drawImage(k,0,0);}}
   g.globalAlpha=1;g.globalCompositeOperation='destination-in';g.drawImage(c,0,0);c.getContext('2d').drawImage(group,0,0);
  }
  ctx.globalAlpha=base.opacity??1;ctx.globalCompositeOperation=BLEND[base.blendMode]||'source-over';ctx.drawImage(c,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
 }
}
function compose(b,keep){const [c,ctx]=canvas(b.w,b.h);if(!keep&&b.color&&b.bg!==3){ctx.fillStyle=rgba(b.color);ctx.fillRect(0,0,b.w,b.h);}paint(ctx,b.children,b,keep);return c;}
function trim(c){
 const {width:w,height:h}=c,d=c.getContext('2d').getImageData(0,0,w,h).data;let l=w,t=h,r=-1,bt=-1;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(d[(y*w+x)*4+3]>2){if(x<l)l=x;if(x>r)r=x;if(y<t)t=y;bt=y;}
 if(r<0)return null;const [o,ctx]=canvas(r-l+1,bt-t+1);ctx.drawImage(c,-l,-t);return {canvas:o,x:l,y:t,width:o.width,height:o.height};
}
const shrink=(c,w)=>{const k=Math.min(1,w/c.width),[o,ctx]=canvas(c.width*k,c.height*k);ctx.imageSmoothingQuality='high';ctx.fillStyle='#fff';ctx.fillRect(0,0,o.width,o.height);ctx.drawImage(c,0,0,o.width,o.height);return o;};
function sheet(list,width){
 const small=list.map(c=>shrink(c,width)),[o,ctx]=canvas(small.reduce((n,c)=>n+c.width+16,-16),Math.max(...small.map(c=>c.height)));
 ctx.fillStyle='#e9eef3';ctx.fillRect(0,0,o.width,o.height);let x=0;for(const c of small){ctx.drawImage(c,x,0);x+=c.width+16;}return o;
}
const jpeg=(name,c,q=84)=>{fs.writeFileSync(path.join(dir,name),c.toBuffer('image/jpeg',q));return name;};
function difference(a,b){
 const s=c=>{const [o,x]=canvas(108,135);x.fillStyle='#fff';x.fillRect(0,0,108,135);x.drawImage(c,0,0,108,135);return x.getImageData(0,0,108,135).data;},p=s(a),q=s(b);let n=0;
 for(let i=0;i<p.length;i++)if(i%4!==3)n+=Math.abs(p[i]-q[i]);return Math.round(n/(p.length*.75)/255*1000)/10;
}

function shapeOf(l){
 if(!l.vectorFill||!l.vectorMask)return null;
 const o=l.vectorOrigination?.keyDescriptorList?.[0],box=o?.keyOriginShapeBoundingBox;
 const type={1:'rectangle',2:'rectangle',5:'ellipse'}[o?.keyOriginType];
 const f=l.vectorFill,out={kind:type||'forma livre'};
 if(f.type==='color')out.color=hex(f.color);
 else if(f.colorStops)out.gradient={type:f.style||'linear',angle:f.angle||0,scale:f.scale??1,stops:f.colorStops.map(s=>({at:Math.round(s.location*100),color:hex(s.color)}))};
 if(box&&(l.vectorOrigination.keyDescriptorList.length===1)){const [l,t,r,b]=[box.left,box.top,box.right,box.bottom].map(v=>v?.value??0);out.box=[l,t,r-l,b-t].map(Math.round);}
 if(o?.keyOriginRRectRadii)out.radius=Math.round(o.keyOriginRRectRadii.topLeft?.value||0);
 if(l.vectorStroke?.strokeEnabled)out.stroke={width:l.vectorStroke.lineWidth?.value,color:l.vectorStroke.content?.color?hex(l.vectorStroke.content.color):undefined};
 return out;
}
function textOf(l,drawn){
 const t=l.text,runs=t.styleRuns?.length?t.styleRuns:null,first={...t.style,...runs?.[0]?.style},p={...t.paragraphStyle,...t.paragraphStyleRuns?.[0]?.style},m=t.transform||[1,0,0,1,0,0];
 const scale=Math.hypot(m[2],m[3])||1,
  // O painel Caractere pode esticar a letra: o tamanho que se vê é o da fonte vezes a escala vertical.
  size=(first.fontSize||12)*scale*(first.verticalScale||1),stretch=(first.horizontalScale||1)/(first.verticalScale||1),font=first.font?.name||'';
 const content=t.text.replace(/\r\n?|\u0003/g,'\n').replace(/\n+$/,'');
 const out={text:content,font_postscript:font,size:Math.round(size*10)/10,color:hex(first.fillColor),alignment:/center/.test(p.justification||'')?'center':/right/.test(p.justification||'')?'right':'left',
  line_height:Math.round((first.autoLeading===false&&first.leading?first.leading*scale:(first.fontSize||12)*scale*(p.autoLeading||1.2))*10)/10,box:t.shapeType==='box'};
 if(first.tracking>0)out.tracking=Math.round(first.tracking);
 if(first.fontCaps===2)out.caps=true;
 if(first.fauxBold)out.faux_bold=true;
 if(first.fauxItalic)out.faux_italic=true;
 if(Math.abs(stretch-1)>.02)out.horizontal_stretch=Math.round(stretch*100)/100;
 if(p.spaceAfter>0)out.space_after=Math.round(p.spaceAfter*scale*10)/10;
 if(runs?.length>1){let at=0;const parts=runs.map(r=>{const s=t.text.slice(at,at+r.length);at+=r.length;return {text:s.replace(/\r/g,' ').trim(),color:hex(r.style.fillColor||first.fillColor),font:r.style.font?.name||font,size:Math.round((r.style.fontSize||first.fontSize||12)*scale*(r.style.verticalScale||first.verticalScale||1))};}).filter(x=>x.text);
  if(new Set(parts.map(x=>x.color+x.font+x.size)).size>1)out.styles=parts;}
 // Com a fonte na biblioteca, confere o tamanho pela largura que o Photoshop desenhou.
 const family=fonts.get(font);
 if(family&&l.canvas&&!out.box){const [,ctx]=canvas(1,1);ctx.font=`${size}px "${family}"`;if(out.tracking)ctx.letterSpacing=size*out.tracking/1000+'px';
  const wide=Math.max(...(out.caps?content.toUpperCase():content).split('\n').map(s=>{const k=ctx.measureText(s.trim());return (k.actualBoundingBoxRight||0)+(k.actualBoundingBoxLeft||0);}));
  if(wide>0){const real=Math.round(size*(drawn||l.right-l.left)/wide/stretch*10)/10;if(Math.abs(real-size)>size*.04)out.measured_size=real;}}
 return out;
}
const NOT_COPIED={innerShadow:'sombra interna',outerGlow:'brilho externo',innerGlow:'brilho interno',bevel:'chanfro',satin:'acetinado',stroke:'traçado (efeito)',patternOverlay:'estampa'};
function inspect(){
 const bytes=fs.readFileSync(path.join(dir,'file.psd'));
 if(bytes.readUInt16BE(4)!==1)stop('Arquivo PSB não é aceito. Salve como PSD.');
 if(bytes.readUInt16BE(22)!==8)stop('Salve o PSD em 8 bits por canal.');
 if(bytes.readUInt16BE(24)!==3)stop('Salve o PSD em RGB.');
 const psd=readPsd(bytes),list=boards(psd);
 if(list.length>12)stop('O PSD tem mais de 12 pranchetas. Separe em arquivos menores.');
 const out=list.map((b,index)=>{
  const layers=[],warnings=[];
  each(b.children,(l,id,parents)=>{
   const hidden=l.hidden||parents.some(p=>p.hidden),fx=effects(l),kind=l.children?'grupo':l.text?'texto':l.adjustment?'ajuste':l.placedLayer?'objeto inteligente':l.vectorFill?'forma':l.canvas?'imagem':'vazia';
   const item={id,name:l.name,kind,...(hidden?{hidden:true}:{})};
   if(!l.children&&l.canvas)Object.assign(item,{x:l.left-b.x,y:l.top-b.y,width:l.right-l.left,height:l.bottom-l.top});
   if((l.opacity??1)<1)item.opacity=Math.round(l.opacity*100)/100;
   if(l.blendMode&&!['normal','pass through'].includes(l.blendMode))item.blend=l.blendMode;
   if(l.clipping)item.clipped=true;if(l.mask&&!l.mask.disabled)item.mask=true;
   if(l.text){
    // A posição do texto é a da letra desenhada, sem a borda vazia que alguns PSDs guardam.
    const ink=l.canvas&&trim(l.canvas);if(ink)Object.assign(item,{x:item.x+ink.x,y:item.y+ink.y,width:ink.width,height:ink.height});
    item.text=textOf(l,ink?.width);
   }
   const s=shapeOf(l);if(s){if(s.box)s.box=[s.box[0]-b.x,s.box[1]-b.y,s.box[2],s.box[3]];item.shape=s;}
   const active=Object.keys(fx).filter(k=>Array.isArray(fx[k])?on(fx[k]).length:fx[k]&&typeof fx[k]==='object'&&on(fx[k]).length);
   if(active.length)item.effects=active.map(k=>k==='solidFill'?'cor '+hex(on(fx.solidFill)[0].color):k==='gradientOverlay'?'degradê '+(on(fx.gradientOverlay)[0].gradient?.colorStops||[]).map(x=>hex(x.color)).join('→'):k==='dropShadow'?'sombra':NOT_COPIED[k]||k);
   if(!hidden){for(const k of active)if(NOT_COPIED[k])warnings.push(`“${l.name}”: ${NOT_COPIED[k]} não é copiado.`);if(l.adjustment)warnings.push(`“${l.name}”: camada de ajuste não é copiada.`);if(BLEND[l.blendMode||'normal']===undefined&&l.blendMode!=='pass through')warnings.push(`“${l.name}”: modo de mesclagem ${l.blendMode} vira normal.`);}
   layers.push(item);
  },b.base);
  const mine=compose(b);let shown=mine,diff=null;
  if(psd.canvas){const [c,ctx]=canvas(b.w,b.h);ctx.drawImage(psd.canvas,-b.x,-b.y);diff=difference(mine,c);shown=c;}
  return {index:index+1,name:b.name,width:b.w,height:b.h,...(b.color&&b.bg!==3?{background:hex(b.color)}:{}),layers,warnings:[...new Set(warnings)],copy_difference_percent:diff,image:jpeg(`board-${index+1}.jpg`,shrink(shown,720))};
 });
 return {width:psd.width,height:psd.height,artboards:out};
}
function exportLayers(){
 const list=boards(readPsd(fs.readFileSync(path.join(dir,'file.psd')),{skipCompositeImageData:true,skipThumbnail:true}));
 return {images:input.items.map((item,n)=>{
  const b=list[(item.artboard||1)-1];if(!b)stop(`Prancheta ${item.artboard} não existe no PSD.`);
  const want=new Set(item.layers.map(String)),keep=new Set();
  each(b.children,(l,id)=>{if(!want.has(id))return;want.delete(id);const add=x=>{keep.add(x);x.children?.forEach(add);};add(l);if(l.hidden)l.hidden=false;},b.base);
  if(want.size)stop(`Camada não encontrada na prancheta ${item.artboard||1}: ${[...want].join(', ')}.`);
  // Só os efeitos de cor saem quando a cor vai virar sobreposição editável no modelo.
  if(item.without_color)for(const l of keep)if(l.effects)delete l.effects.solidFill;
  let c;
  if(item.full_canvas){const k=compose(b,keep);c={canvas:k,x:0,y:0,width:k.width,height:k.height};}else c=trim(compose(b,keep));
  if(!c)stop(`As camadas de “${item.key}” estão vazias ou fora da prancheta.`);
  if(c.width>2048||c.height>2048)stop(`“${item.key}” passa de 2048 pixels.`);
  const png=c.canvas.toBuffer('image/png');
  if(png.length>2097152)stop(`“${item.key}” ficou com ${(png.length/1048576).toFixed(1)} MB e o limite é 2 MB. Separe em partes ou use um espaço de foto.`);
  const file=`export-${n}.png`;fs.writeFileSync(path.join(dir,file),png);
  return {key:item.key,file,x:c.x,y:c.y,width:c.width,height:c.height,bytes:png.length};
 })};
}
async function preview(){
 let composite;const contract=input.contract;
 render(contract,await loadPngs(contract,dir),c=>{composite=c;});
 let x=0;const list=contract.artboards.map(b=>{const [c,ctx]=canvas(b.width,b.height);ctx.drawImage(composite,-x,0);x+=b.width+64;return c;});
 return {images:list.length<=4?list.map((c,i)=>jpeg(`board-${i+1}.jpg`,shrink(c,720))):[jpeg('boards.jpg',sheet(list,420))],sheet:jpeg('sheet.jpg',sheet(list,480),80)};
}
(async()=>{
 const run={inspect,export:exportLayers,preview}[command];if(!run)stop('Comando inválido.');
 fs.writeFileSync(path.join(dir,'output.json'),JSON.stringify(await run()));
})().catch(error=>{
 fs.writeFileSync(path.join(dir,'error.json'),JSON.stringify({known:error instanceof ToolError,message:String(error.message||error).slice(0,600)}));
 console.error(error);process.exitCode=1;
});
