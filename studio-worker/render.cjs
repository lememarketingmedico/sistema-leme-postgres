'use strict';
// Motor do piloto v0.3: os bitmaps são caches; camadas vetoriais e texto permanecem nativos.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {minifyPng}=require('./png-minify.cjs');
const {embedSrgb}=require('./psd-color-profile.cjs');
const {createCanvas,GlobalFonts,loadImage}=require('@napi-rs/canvas');
const {initializeCanvas,writePsdBuffer,readPsd}=require('ag-psd');
initializeCanvas(createCanvas);
const px=value=>({units:'Pixels',value});
const rgb=h=>({r:parseInt(h.slice(1,3),16),g:parseInt(h.slice(3,5),16),b:parseInt(h.slice(5,7),16)});
const validColor=v=>typeof v==='string'&&/^#[\da-f]{6}$/i.test(v);
const palette=(value,fallback)=>{const c=value===''||value==null?fallback:value;assert(validColor(c),'Cor inválida');return c;};
const fonts=new Map();
for(const ps of ['DejaVuSans','DejaVuSans-Bold']){
 const installed='/usr/share/fonts/truetype/dejavu/'+ps+'.ttf';
 if(fs.existsSync(installed)&&GlobalFonts.registerFromPath(installed,ps))fonts.set(ps,ps);
}
let aliasNumber=0;
for(const dir of [process.env.STUDIO_FONTS_DIR||'/fonts',process.env.STUDIO_JOB_FONTS_DIR].filter(Boolean)){
 if(!fs.existsSync(path.join(dir,'fonts.json')))continue;
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'fonts.json'),'utf8'));
 for(const [postscript,file] of Object.entries(manifest)){
  assert(typeof file==='string'&&path.basename(file)===file&&/\.(otf|ttf)$/i.test(file),'Arquivo de fonte inválido');
  const alias='LEME_'+aliasNumber++;
  if(GlobalFonts.registerFromPath(path.join(dir,file),alias)) fonts.set(postscript,alias);
 }
}
function rect(name,x,y,w,h,color,gradient,shape='rectangle',radius=0){
 const c=createCanvas(w,h),ctx=c.getContext('2d');
 const corners=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
 let points=corners.map(([a,b])=>({linked:false,points:[a,b,a,b,a,b]}));
 ctx.beginPath();
 if(shape==='ellipse'){
  const rx=w/2,ry=h/2,a=x+rx,b=y+ry,k=.55228475;
  points=[
   [a-k*rx,y,a,y,a+k*rx,y],[x+w,b-k*ry,x+w,b,x+w,b+k*ry],
   [a+k*rx,y+h,a,y+h,a-k*rx,y+h],[x,b+k*ry,x,b,x,b-k*ry]
  ].map(points=>({linked:true,points}));
  ctx.ellipse(rx,ry,rx,ry,0,0,Math.PI*2);
 }else if(radius>0){
  const r=Math.min(radius,w/2,h/2),k=r*.5522847498,R=x+w,B=y+h;
  points=[
   [x+r-k,y,x+r,y,x+r,y],[R-r,y,R-r,y,R-r+k,y],
   [R,y+r-k,R,y+r,R,y+r],[R,B-r,R,B-r,R,B-r+k],
   [R-r+k,B,R-r,B,R-r,B],[x+r,B,x+r,B,x+r-k,B],
   [x,B-r+k,x,B-r,x,B-r],[x,y+r,x,y+r,x,y+r-k],
  ].map(points=>({linked:false,points}));
  ctx.roundRect(0,0,w,h,r);
 }else ctx.rect(0,0,w,h);
 const layer={name,left:x,top:y,canvas:c,vectorFill:{type:'color',color:rgb(color)},
  vectorMask:{fillStartsWithAllPixels:false,paths:[{open:false,operation:'combine',fillRule:'non-zero',knots:points}]},
  vectorStroke:{strokeEnabled:false,fillEnabled:true}};
 if(shape!=='ellipse'){
  const r=px(Math.min(radius,w/2,h/2));
  layer.vectorOrigination={keyDescriptorList:[{keyShapeInvalidated:false,keyOriginType:radius?2:1,keyOriginResolution:72,keyOriginShapeBoundingBox:{top:px(y),left:px(x),bottom:px(y+h),right:px(x+w)},
   ...(radius?{keyOriginRRectRadii:{topLeft:r,topRight:r,bottomLeft:r,bottomRight:r}}:{}),keyOriginBoxCorners:corners.map(([x,y])=>({x,y})),transform:[1,0,0,1,0,0]}]};
 }
 ctx.fillStyle=color;ctx.fill();
 if(gradient){
  const angle=Number(gradient.angle??0),scale=Number(gradient.scale??1),opacity=Number(gradient.opacity??1);
  const start=palette(gradient.start,color),end=palette(gradient.end);
  assert(Number.isFinite(angle)&&scale>=.1&&scale<=3&&opacity>=0&&opacity<=1,'Degradê inválido');
  const rad=angle*Math.PI/180,dx=Math.cos(rad)*w*scale/2,dy=-Math.sin(rad)*h*scale/2;
  const g=ctx.createLinearGradient(w/2-dx,h/2-dy,w/2+dx,h/2+dy);g.addColorStop(0,start);g.addColorStop(1,end);ctx.fillStyle=g;ctx.globalAlpha=opacity;ctx.fill();
  layer.effects={scale:1,gradientOverlay:[{present:true,showInDialog:true,enabled:true,blendMode:'normal',opacity,align:true,scale,angle,type:'linear',gradient:{name:'LEME — degradê',type:'solid',smoothness:1,colorStops:[{color:rgb(start),location:0,midpoint:.5},{color:rgb(end),location:1,midpoint:.5}],opacityStops:[{opacity:1,location:0,midpoint:.5},{opacity:1,location:1,midpoint:.5}]}}]};
 }
 return layer;
}
function titleGeometry(t,neighbors,W,H){
 const gap=Math.max(8,Math.round(t.size*.18)), left=t.x, right=left+(t.max_width||t.width||W-left);
 const peers=neighbors.filter(n=>n!==t&&n.x<right&&n.x+(n.max_width||n.width||W-n.x)>left);
 const next=Math.min(H,...peers.filter(n=>n.y>t.y).map(n=>n.y));
 const previous=Math.max(0,...peers.filter(n=>n.y<t.y).map(n=>Math.min(t.y,n.y+(n.height||n.size*1.2)+gap)));
 if(next<H&&t.height&&next<=t.y+t.height+2*t.size){
  const end=Math.min(t.y+t.height,next-gap);
  const y=Math.min(t.y,Math.max(previous,end-Math.max(t.height,Math.ceil(t.size*3.75))));
  return end>y?{...t,y,height:end-y,vertically:'bottom'}:t;
 }
 const available=Math.max(1,next-t.y-(next<H?gap:0));
 return {...t,height:Math.min(available,Math.max(t.height||0,Math.ceil(t.size*3.75)))};
}
function balancedTitle(words,maxWidth,maxLines,metrics){
 if(words.length>64)return null;
 const memo=new Map();
 function split(start,lines){
  const key=start+':'+lines;
  if(memo.has(key))return memo.get(key);
  if(!lines)return start===words.length?{lines:[],cost:0}:null;
  let best=null,text='';
  for(let i=start;i<=words.length-lines;i++){
   text+=(i===start?'':' ')+words[i];const w=metrics(text).width;
   if(w>maxWidth)break;
   if(lines===1&&i!==words.length-1)continue;
   const rest=split(i+1,lines-1);if(!rest)continue;
   const cost=(maxWidth-w)**2+rest.cost;
   if(!best||cost<best.cost)best={lines:[text,...rest.lines],cost};
  }
  memo.set(key,best);return best;
 }
 for(let n=1;n<=Math.min(maxLines,words.length);n++){const result=split(0,n);if(result)return result.lines;}
 return null;
}
function textLayers(t,x,W,H){
 const postscript=t.font_postscript||t.font, family=fonts.get(postscript);
 assert(family,'STUDIO_FONT');
 const color=palette(t.color,'#000000'), left=Math.round(t.x),top=Math.round(t.y);
 const maxWidth=Math.floor(Math.min(W-left,t.max_width||t.width||W-left)),requested=Math.round(t.size);
 const height=Math.floor(Math.min(H-top,t.height||H-top));
 const minSize=t.min_size??(t.adaptive_title?Math.ceil(requested*.8):8),maxLines=t.max_lines??Infinity;
 assert(Number.isInteger(minSize)&&minSize>=8&&minSize<=requested&&(maxLines===Infinity||Number.isInteger(maxLines)&&maxLines>=1),'STUDIO_LAYOUT limites tipográficos inválidos');
 assert(requested>=8&&requested<=400&&left>=0&&top>=0&&maxWidth>0&&height>0,'STUDIO_LAYOUT texto: caixa inválida');
 const ctx=createCanvas(1,1).getContext('2d');
 const content=t.content.replace(/\u00ad/g,'').replace(/\r\n?/g,'\n');
 const authoredSpaceAfter=t.space_after;
 const tracking=t.tracking??0;
 assert(Number.isInteger(tracking)&&tracking>=0&&tracking<=1000,'STUDIO_LAYOUT tracking inválido');
 assert(authoredSpaceAfter==null||(Number.isFinite(authoredSpaceAfter)&&authoredSpaceAfter>=0&&authoredSpaceAfter<=120),'STUDIO_LAYOUT espaçamento após parágrafo inválido');
 const paragraphs=content.split('\n').map(p=>p.trim().replace(/[^\S\n]+/g,' ')).filter(p=>authoredSpaceAfter==null||p);
 const configuredLeading=Number(t.line_height)||0;
 const ratio=configuredLeading>0&&configuredLeading<=4?configuredLeading:configuredLeading/requested||1.25;
 const metrics=line=>{
  const m=ctx.measureText(line||'Mg');
  const inset=Math.max(0,Math.ceil(m.actualBoundingBoxLeft||0));
  return {inset,width:Math.max(1,inset+Math.ceil(Math.max(m.width,m.actualBoundingBoxRight||0))),
   ascent:Math.max(1,Math.ceil(m.actualBoundingBoxAscent||0)),descent:Math.max(0,Math.ceil(m.actualBoundingBoxDescent||0))};
 };
 function measure(size){
  ctx.font=`${size}px "${family}"`;
  if(tracking)ctx.letterSpacing=`${size*tracking/1000}px`;
  const lines=t.adaptive_title?balancedTitle(content.trim().split(/\s+/),maxWidth,maxLines,metrics):[];
  const paragraphEnds=new Set();
  if(!lines)return null;
  if(!t.adaptive_title)for(const paragraph of paragraphs){
   if(!paragraph){lines.push('');continue;}
   let line='';
   for(const word of paragraph.split(' ')){
    if(metrics(word).width>maxWidth)return null;
    if(line&&metrics(line+' '+word).width>maxWidth){lines.push(line);line=word;}
    else line+=(line?' ':'')+word;
   }
   lines.push(line);
   paragraphEnds.add(lines.length-1);
  }
  if(lines.length>maxLines)return null;
  const sizes=lines.map(metrics), baseline=Math.max(...sizes.map(m=>m.ascent));
  const trackHeight=baseline+Math.max(...sizes.map(m=>m.descent));
  const requestedLeading=Math.ceil(size*Math.max(.8,Math.min(ratio,4)));
  // An intentionally tight headline uses its authored baseline spacing. Ink
  // on an earlier line must not be counted as descent on the last line.
  const tightTitle=t.adaptive_title&&configuredLeading>0&&ratio<1;
  const leading=tightTitle?requestedLeading:Math.max(trackHeight,requestedLeading);
  // Keep the authored Photoshop point value even when fitting the font size.
  const spaceAfter=authoredSpaceAfter??0;
  let y=0;
  const offsets=lines.map((_,i)=>{const start=y;y+=leading+(paragraphEnds.has(i)?spaceAfter:0);return start;});
  const totalHeight=tightTitle?Math.max(...offsets.map((offset,i)=>offset+baseline+sizes[i].descent)):offsets.at(-1)+trackHeight;
  if(!Number.isFinite(totalHeight)||totalHeight>height)return null;
  return {size,lines,sizes,baseline,leading,spaceAfter,offsets,totalHeight};
 }
 // Keep the requested size if it fits. Otherwise find the largest size that fits
 // the box using the actual font metrics, without trimming or replacing the text.
 let fit=measure(requested);
 if(!fit){
  let lo=minSize,hi=requested-1;
  while(lo<=hi){const mid=Math.floor((lo+hi)/2),candidate=measure(mid);if(candidate){fit=candidate;lo=mid+1;}else hi=mid-1;}
 }
 assert(fit,`STUDIO_LAYOUT texto: limite de ${maxWidth}×${height}px, fonte mínima ${minSize}px${maxLines===Infinity?'':', até '+maxLines+' linhas'}`);
 const {size,lines,sizes,baseline,leading,spaceAfter,offsets,totalHeight}=fit;
 const originY=Math.round(top+(t.vertically==='bottom'?height-totalHeight:t.vertically==='middle'?(height-totalHeight)/2:0));
 ctx.font=`${size}px "${family}"`;
 if(tracking)ctx.letterSpacing=`${size*tracking/1000}px`;
 const align=['left','center','right'].includes(t.alignment)?t.alignment:'left';
 const body=t.adaptive_title?lines.join('\n'):paragraphs.join('\n');
 const marks=(t.highlights||[]).flatMap(h=>{
  if(!h.text)return [];
  const found=[];let index=-h.text.length;
  while((index=body.indexOf(h.text,index+h.text.length))!==-1)found.push({start:index,end:index+h.text.length,color:palette(h.color,color)});
  return found;
 }).sort((a,b)=>a.start-b.start);
 const ranges=[];let cursor=0;
 for(const h of marks){
  if(h.start<cursor)continue;
  ranges.push(h);cursor=h.end;
 }
 const runs=[];cursor=0;
 for(const h of ranges){
  if(h.start>cursor)runs.push({length:h.start-cursor,style:{fillColor:rgb(color)}});
  runs.push({length:h.end-h.start,style:{fillColor:rgb(h.color)}});cursor=h.end;
 }
 if(runs.length&&cursor<body.length)runs.push({length:body.length-cursor,style:{fillColor:rgb(color)}});
 let searchStart=0;
 const layouts=lines.map((line,i)=>{
  if(!line)return null;
  const start=body.indexOf(line,searchStart);
  assert(start>=0,'STUDIO_LAYOUT índices de texto inválidos');
  searchStart=start+line.length;
  const {width,inset}=sizes[i],offset=Math.floor(align==='right'?maxWidth-width:align==='center'?(maxWidth-width)/2:0);
  return {line,start,width,inset,offset,y:offsets[i]+baseline};
 }).filter(Boolean);
 const start=Math.min(...layouts.map(l=>l.offset)),end=Math.max(...layouts.map(l=>l.offset+l.width));
 const canvas=createCanvas(end-start,Math.ceil(totalHeight)),out=canvas.getContext('2d');out.font=ctx.font;
 if(tracking)out.letterSpacing=ctx.letterSpacing;
 for(const l of layouts){
  const drawX=l.offset-start+l.inset;
  out.fillStyle=color;out.fillText(l.line,drawX,l.y);
  for(const h of ranges){
   const from=Math.max(0,h.start-l.start),to=Math.min(l.line.length,h.end-l.start);
   if(to<=from)continue;
   out.fillStyle=h.color;out.fillText(l.line.slice(from,to),drawX+ctx.measureText(l.line.slice(0,from)).width,l.y);
  }
 }
 const boxHeight=Math.min(top+height-originY,t.height?height:totalHeight+leading);
 const anchor=x+left+(align==='center'?maxWidth/2:align==='right'?maxWidth:0);
 // Photoshop paragraph boxes may overflow on recompose despite the cached preview.
 // Headlines use point text and only the measured line breaks; body copy still reflows.
 const geometry=t.adaptive_title||t.point_text
  ?{shapeType:'point',pointBase:[0,0],transform:[1,0,0,1,anchor,originY+baseline]}
  :{shapeType:'box',boxBounds:[0,0,maxWidth,boxHeight],transform:[1,0,0,1,x+left,originY]};
 return [{name:t.name,left:x+left+start,top:originY,canvas,
  text:{text:body,...geometry,
   style:{font:{name:postscript},fontSize:size,fillColor:rgb(color),autoLeading:false,leading,...(tracking?{tracking}:{})},
   ...(runs.length?{styleRuns:runs}:{}),paragraphStyle:{justification:align,autoHyphenate:false,spaceAfter}}}];
}
function joinCoverCallout(board,definitions,rendered,offset,width){
 // The Fabrício carousel template supplies the lead and emphasis separately.
 // Keep that input contract, but emit a single editable point-text line.
 if(board.role!=='capa'||!(board.image_layers||[]).some(l=>l.asset_key==='fabricio-arraste-para-o-lado'))return;
 const index=name=>definitions.findIndex(t=>t.name===name);
 const lead=index('Chamada da capa'), emphasis=index('Ênfase da chamada'), heading=index('Título principal');
 if([lead,emphasis,heading].some(i=>i<0))return;
 const [a]=rendered[lead], [b]=rendered[emphasis], [title]=rendered[heading];
 if(!a||!b||!title||a.text.shapeType!=='point'||b.text.shapeType!=='point')return;
 assert(!/[\r\n]/.test(a.text.text+b.text.text),'STUDIO_LAYOUT chamada da capa deve caber em uma linha');
 const gap=Math.round(a.text.style.fontSize*.27);
 const lineWidth=a.canvas.width+gap+b.canvas.width;
 const ascent=Math.max(...[a,b].map(l=>l.text.transform[5]-l.top));
 const descent=Math.max(...[a,b].map(l=>l.top+l.canvas.height-l.text.transform[5]));
 const baseline=title.top-Math.max(descent+3,Math.round(a.text.style.fontSize/3));
 const top=baseline-ascent;
 assert(lineWidth<=width&&top>=0,'STUDIO_LAYOUT chamada da capa fora da prancheta');
 const canvas=createCanvas(lineWidth,ascent+descent), ctx=canvas.getContext('2d');
 ctx.drawImage(a.canvas,0,ascent-(a.text.transform[5]-a.top));
 ctx.drawImage(b.canvas,a.canvas.width+gap,ascent-(b.text.transform[5]-b.top));
 rendered[lead]=[{...a,canvas,top,left:offset+Math.round((width-lineWidth)/2),text:{
  ...a.text,text:a.text.text+' '+b.text.text,transform:[1,0,0,1,offset+width/2,baseline],
  styleRuns:[{length:a.text.text.length+1,style:a.text.style},{length:b.text.text.length,style:b.text.style}]
 }}];
 rendered[emphasis]=[];
}
async function loadPngs(contract,dir=process.env.STUDIO_JOB_FONTS_DIR){
 const images=new Map(),keys=new Set(contract.artboards.flatMap(b=>(b.image_layers||[]).map(e=>e.asset_key)));
 assert(keys.size<=12,'STUDIO_PNG');
 for(const key of keys){
  try{
   assert(typeof key==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(key));
   const stored=fs.readFileSync(path.join(dir,key+'.png'));
   assert(stored.length<=2097152&&stored.length>=45&&stored.subarray(0,8).toString('hex')==='89504e470d0a1a0a');
   assert(stored.readUInt32BE(16)<=2048&&stored.readUInt32BE(20)<=2048);
   const image=await loadImage(stored);
   assert(image.width>0&&image.height>0&&image.width<=2048&&image.height<=2048);
   images.set(key,{image,stored});
  }catch{throw Error('STUDIO_PNG');}
 }
 return images;
}
function pngLayer(el,offset,W,H,images,embedded){
 const {x,y,width,height,asset_key:key}=el;
 assert(images.has(key)&&[x,y,width,height].every(Number.isInteger)&&x>=0&&y>=0&&width>0&&height>0&&x+width<=W&&y+height<=H,'STUDIO_PNG');
 const {image,stored}=images.get(key),[sx,sy,sw,sh]=el.crop||[0,0,image.width,image.height];
 assert([sx,sy,sw,sh].every(Number.isInteger)&&sx>=0&&sy>=0&&sw>0&&sh>0&&sx+sw<=image.width&&sy+sh<=image.height,'STUDIO_PNG recorte fora da imagem');
 const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
 if(el.clip==='ellipse'){ctx.beginPath();ctx.ellipse(width/2,height/2,width/2,height/2,0,0,2*Math.PI);ctx.clip();}
 const scale=el.fit==='cover'?Math.max(width/sw,height/sh):Math.min(width/sw,height/sh);
 const dw=el.fit==='stretch'?width:sw*scale,dh=el.fit==='stretch'?height:sh*scale;
 const dx=(width-dw)/2,dy=(height-dh)/2;
 if(el.smart_object){
  assert(!el.crop&&!el.clip&&!el.tint&&el.fit!=='cover','STUDIO_PNG objeto inteligente requer o PNG inteiro');
 }
 // Generate a sharper placement cache without changing the embedded original.
 if(el.smart_object&&dw<=sw/2&&dh<=sh/2)minifyPng(ctx,image,dx,dy,dw,dh);
 else{
  if(el.smart_object&&dw<sw&&dh<sh)ctx.imageSmoothingQuality='medium';
  ctx.drawImage(image,sx,sy,sw,sh,dx,dy,dw,dh);
 }
 if(el.tint){assert(validColor(el.tint),'STUDIO_PNG');ctx.globalCompositeOperation='source-in';ctx.fillStyle=el.tint;ctx.fillRect(0,0,width,height);}
 const layer={name:el.name,left:x+offset,top:y,canvas,png:true,...(el.hidden?{hidden:true}:{})};
 if(el.smart_object){
  if(!embedded.has(key))embedded.set(key,{id:randomUUID(),name:key+'.png',type:'PNGf',data:stored});
  const left=layer.left+(width-dw)/2,top=y+(height-dh)/2;
  layer.placedLayer={id:embedded.get(key).id,placed:randomUUID(),type:'raster',width:image.width,height:image.height,
   transform:[left,top,left+dw,top,left+dw,top+dh,left,top+dh]};
 }
 if(el.color_overlay){
  assert(validColor(el.color_overlay)&&!el.tint,'STUDIO_PNG sobreposição inválida');
  layer.effects={scale:1,solidFill:[{present:true,enabled:true,showInDialog:true,blendMode:'normal',opacity:1,color:rgb(el.color_overlay)}]};
  layer.previewColor=el.color_overlay;
 }
 return layer;
}
function render(contract,images=new Map(),onPreview){
 assert(contract.contract_version==='1.0','Versão inválida');
 let x=0,totalLayers=0,totalPixels=0;const layers=contract.artboards;
 assert(layers.length>=1&&layers.length<=12,'Limite de pranchetas');
 const width=layers.reduce((n,b)=>n+b.width+64,-64),height=Math.max(...layers.map(b=>b.height));
 assert(width<=30000&&height<=3000&&width*height<=18000000,'Limite de canvas');
 const preview=createCanvas(width,height),ctx=preview.getContext('2d'),embedded=new Map();
 const boards=layers.map((b,boardIndex)=>{
  const W=b.width,H=b.height;
  const children=[rect('Fundo',x,0,W,H,palette(b.background?.color,'#FFFFFF'),b.background?.gradient)];
  const make=(el,placeholder=false)=>{
   const ex=Number(el.x),ey=Number(el.y),ew=Number(el.w??el.width),eh=Number(el.h??el.height);
   assert(ex>=0&&ey>=0&&ew>0&&eh>0&&ex+ew<=W+1e-7&&ey+eh<=H+1e-7,'STUDIO_LAYOUT elemento: fora da prancheta');
   const a=Math.min(W-1,Math.round(ex)),y=Math.min(H-1,Math.round(ey));
   const w=Math.max(1,Math.min(W,Math.round(ex+ew))-a),h=Math.max(1,Math.min(H,Math.round(ey+eh))-y);
   const type=el.type||'rectangle';assert(['rectangle','ellipse','line'].includes(type),'Forma não suportada');
   const shape=rect(el.name|| (placeholder?'Espaço para foto':'Forma'),x+a,y,w,h,palette(el.color,placeholder?'#D3E4EF':'#000000'),el.gradient,type,el.radius);
   if(el.opacity!=null)shape.opacity=el.opacity;
   if(el.blend_mode!=null)shape.blendMode=el.blend_mode;
   return shape;
  };
  const fontsInBoard=b.text_layers||[];
  const rendered=fontsInBoard.map((t,layerIndex)=>{
   try{
    const title=t.adaptive_title===true||/^(t[ií]tulo|headline|manchete)(?:\s|$)/i.test(t.name);
    const accent=!title&&t.height>0&&t.max_lines===1&&/destaque/i.test(t.name);
    const headlineNeighbors=title?[...fontsInBoard.filter(n=>n!==t),...(b.image_layers||[]).filter(n=>!n.hidden)]:null;
    return textLayers(title?titleGeometry({...t,adaptive_title:true,max_lines:3},headlineNeighbors,W,H):accent?{...t,vertically:'middle'}:t,x,W,H);
   }
   catch(e){
    const code=String(e.message).startsWith('STUDIO_FONT')?'FONT':String(e.message).startsWith('STUDIO_LAYOUT')?'LAYOUT':'';
    if(code){
     const detail={board:boardIndex,layer:layerIndex,reason:code==='FONT'?'':String(e.message).replace(/^STUDIO_LAYOUT /,'')};
     throw Error('STUDIO_'+code+' '+JSON.stringify(detail));
    }
    throw e;
   }
  });
  joinCoverCallout(b,fontsInBoard,rendered,x,W);
  function fitted(el){
   if(!el.fit_text)return el;
   const related=rendered[fontsInBoard.findIndex(t=>t.name===el.fit_text.layer)];
   assert(related?.length,'STUDIO_LAYOUT destaque sem texto');
   if(el.fit_text.axis==='height'){
    const [layer]=related;
    const desired=Math.max(el.fit_text.min_height,layer.top+layer.canvas.height-el.y+el.fit_text.padding);
    assert(layer.text.shapeType==='box'&&layer.top>=el.y&&desired<=el.height,'STUDIO_LAYOUT lista fora do painel');
    layer.text.boxBounds[3]=Math.min(layer.text.boxBounds[3],Math.floor(el.y+desired-el.fit_text.padding-layer.top));
    return {...el,h:desired,height:desired};
   }
   const min=Math.min(...related.map(l=>l.left-x))-el.fit_text.padding;
   const max=Math.max(...related.map(l=>l.left-x+l.canvas.width))+el.fit_text.padding;
   const desired=Math.max(max-min,el.fit_text.min_width);
   const left=Math.min(Math.max(0,(min+max-desired)/2),W-desired);
   assert(desired<=W,'STUDIO_LAYOUT destaque fora da prancheta');
   return {...el,x:left,w:desired,width:desired};
  }
  const top=[...(b.photo_placeholders||[]).map(el=>({layer:make(el,true),z:el.z??0})),...(b.graphic_elements||[]).map(el=>({layer:make(fitted(el)),z:el.z??10})),
   ...(b.image_layers||[]).map(el=>({layer:pngLayer(el,x,W,H,images,embedded),z:el.z??15})),
   ...rendered.flatMap((list,i)=>list.map(layer=>({layer,z:fontsInBoard[i].z??20})))].sort((a,b)=>a.z-b.z);
  children.push(...top.map(o=>o.layer));
  totalLayers+=children.length;totalPixels+=children.reduce((n,l)=>n+l.canvas.width*l.canvas.height,0);
  assert(totalLayers<=180&&totalPixels<=28000000,'Composição excede orçamento');
  for(const l of children){
   if(l.hidden)continue;
   if(!l.previewColor){
    if(l.opacity!=null||l.blendMode){
     ctx.save();ctx.globalAlpha=l.opacity??1;ctx.globalCompositeOperation=l.blendMode==='multiply'?'multiply':'source-over';
     ctx.drawImage(l.canvas,l.left,l.top);ctx.restore();
    }else ctx.drawImage(l.canvas,l.left,l.top);
    continue;
   }
   const overlay=createCanvas(l.canvas.width,l.canvas.height),fx=overlay.getContext('2d');
   fx.drawImage(l.canvas,0,0);fx.globalCompositeOperation='source-in';
   fx.fillStyle=l.previewColor;fx.fillRect(0,0,overlay.width,overlay.height);
   ctx.drawImage(overlay,l.left,l.top);
  }
  const board={name:b.name,opened:true,artboard:{rect:{left:x,top:0,right:x+W,bottom:H},color:rgb('#FFFFFF'),backgroundType:1},children};
  x+=W+64;return board;
 });
 onPreview?.(preview);
 const buffer=embedSrgb(writePsdBuffer({width,height,canvas:preview,artboards:{count:boards.length,autoExpandEnabled:true,autoNestEnabled:true,autoPositionEnabled:true},children:boards,
  ...(embedded.size?{linkedFiles:[...embedded.values()]}:{})},{invalidateTextLayers:true}));
 assert(buffer.length<=64*1024*1024,'PSD muito grande');
 const parsed=readPsd(buffer,{skipLayerImageData:true,skipCompositeImageData:true,skipThumbnail:true});
 assert.equal(parsed.children.length,boards.length);
 for(const [i,b] of parsed.children.entries()){
  assert.equal(b.name,boards[i].name);
  assert.deepEqual(b.artboard.rect,boards[i].artboard.rect);
  assert.deepEqual(b.children.map(l=>l.name),boards[i].children.map(l=>l.name));
  for(const [k,l] of b.children.entries()){
   const expected=boards[i].children[k];
   assert.equal(Boolean(l.hidden),Boolean(expected.hidden));
   if(expected.text){
    assert.equal(l.text.text,expected.text.text);
    const mixedFonts=expected.text.styleRuns?.some(r=>r.style.font?.name&&r.style.font.name!==expected.text.style.font.name);
    if(mixedFonts){
     const fontNames=t=>t.styleRuns.map(r=>r.style.font?.name??t.style.font?.name);
     assert.deepEqual(fontNames(l.text),fontNames(expected.text));
    }else assert.equal(l.text.style.font.name,expected.text.style.font.name);
    assert.equal(l.text.shapeType,expected.text.shapeType);
    assert.equal(l.text.paragraphStyle.autoHyphenate,false);
   }
   else if(expected.png)assert(l.right-l.left===expected.canvas.width&&l.bottom-l.top===expected.canvas.height);
   else assert(l.vectorMask&&l.vectorFill);
   if(expected.placedLayer)assert.equal(l.placedLayer?.id,expected.placedLayer.id);
   if(expected.effects?.gradientOverlay)assert(l.effects?.gradientOverlay?.[0]?.enabled);
   if(expected.previewColor){
    assert(l.effects?.solidFill?.[0]?.enabled);
    assert.deepEqual(l.effects.solidFill[0].color,rgb(expected.previewColor));
   }
  }
 }
 return buffer;
}
module.exports={render,loadPngs,fonts};
if(require.main===module)(async()=>{
 const contract=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 fs.writeFileSync(process.argv[3],render(contract,await loadPngs(contract)),{flag:'wx',mode:0o600});
})().catch(error=>{console.error(error);process.exitCode=1;});
