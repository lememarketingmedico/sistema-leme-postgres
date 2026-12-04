'use strict';
const {createCanvas}=require('@napi-rs/canvas');

const sinc=x=>x===0?1:Math.sin(Math.PI*x)/(Math.PI*x);
function taps(length,start,count,origin,extent){
 const step=length/extent,radius=3*step;
 return Array.from({length:count},(_,i)=>{
  const center=(start+i+.5-origin)*step-.5,lo=Math.ceil(center-radius),hi=Math.floor(center+radius);
  const first=Math.max(lo,0),weights=new Float64Array(Math.max(0,Math.min(hi,length-1)-first+1));
  let total=0;
  for(let j=lo;j<=hi;j++){
   const x=(j-center)/step,w=sinc(x)*sinc(x/3);
   total+=w;
   if(j>=first&&j<first+weights.length)weights[j-first]=w;
  }
  for(let j=0;j<weights.length;j++)weights[j]/=total;
  return {first,weights};
 });
}

// Resample once from the full source at the exact placement, in premultiplied
// RGBA so transparent pixels cannot introduce dark or colored fringes.
function minifyPng(ctx,image,left,top,width,height){
 const sw=image.width,sh=image.height,source=createCanvas(sw,sh).getContext('2d');
 source.drawImage(image,0,0);
 const {data}=source.getImageData(0,0,sw,sh);
 const x=Math.floor(left),y=Math.floor(top),w=Math.ceil(left+width)-x,h=Math.ceil(top+height)-y;
 const xs=taps(sw,x,w,left,width),ys=taps(sh,y,h,top,height),stride=w*4;
 const horizontal=new Float32Array(sh*stride);
 for(let row=0;row<sh;row++){
  for(let col=0;col<w;col++){
   const {first,weights}=xs[col],out=row*stride+col*4;
   let r=0,g=0,b=0,alpha=0;
   for(let k=0,at=(row*sw+first)*4;k<weights.length;k++,at+=4){
    const a=data[at+3]*weights[k],v=a/255;
    r+=data[at]*v;g+=data[at+1]*v;b+=data[at+2]*v;alpha+=a;
   }
   horizontal[out]=r;horizontal[out+1]=g;horizontal[out+2]=b;horizontal[out+3]=alpha;
  }
 }
 const result=ctx.createImageData(w,h);
 for(let row=0;row<h;row++){
  const {first,weights}=ys[row];
  for(let col=0;col<w;col++){
   let r=0,g=0,b=0,a=0;
   for(let k=0,at=first*stride+col*4;k<weights.length;k++,at+=stride){
    const v=weights[k];
    r+=horizontal[at]*v;g+=horizontal[at+1]*v;b+=horizontal[at+2]*v;a+=horizontal[at+3]*v;
   }
   const out=row*stride+col*4;
   result.data[out+3]=a;
   if(result.data[out+3]){
    result.data[out]=r*255/a;result.data[out+1]=g*255/a;result.data[out+2]=b*255/a;
   }
  }
 }
 ctx.putImageData(result,x,y);
}
module.exports={minifyPng};
