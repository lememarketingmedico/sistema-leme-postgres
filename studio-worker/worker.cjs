'use strict';
const {mkdtemp,readFile,rm,statfs,writeFile}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {createHash}=require('node:crypto');
const base=new URL(process.env.STUDIO_SYSTEM_URL||'https://sistema.lememarketingmedico.com.br');
const token=process.env.STUDIO_WORKER_TOKEN||'';
if(token.length<32 || (base.protocol!=='https:' && !(base.protocol==='http:' && process.env.STUDIO_ALLOW_PRIVATE_HTTP==='true'))) throw Error('Configuração do gerador incompleta.');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const timeout=Math.max(10,Math.min(110,Number(process.env.STUDIO_RENDER_TIMEOUT_SECONDS)||90))*1000;
async function api(route,body){
 const r=await fetch(new URL('/api/studio/cloud-worker/'+route,base),{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
 if(!r.ok) throw Error('Servidor retornou '+r.status);
 return r.json();
}
async function run(job){
 const route=encodeURIComponent(job.id);
 let tmp,code='contract',detail;
 try{
  const disk=await statfs(tmpdir());
  if(disk.bavail*disk.bsize<160*1024*1024) throw Error('Espaço temporário insuficiente');
  tmp=await mkdtemp(path.join(tmpdir(),'leme-psd-'));
  const input=path.join(tmp,'job.json'), output=path.join(tmp,'output.psd');
  await writeFile(input,JSON.stringify(job.instructions),{mode:0o600});
  const names=[...new Set(job.instructions.artboards.flatMap(a=>(a.text_layers||[]).map(t=>t.font_postscript)).filter(n=>typeof n==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(n)))];
  if(names.length>30)throw Error('Muitas fontes na demanda');
  const manifest=Object.create(null);
  for(let start=0;start<names.length;start+=4){
    await Promise.all(names.slice(start,start+4).map(async (name,offset)=>{
      const index=start+offset;
      const {font}=await api(route+'/fonts',{lease:job.lease,index});
      if(!font)return;
      if(font.postscript!==name||!['otf','ttf'].includes(font.extension)||typeof font.data!=='string'||font.data.length>2796204)throw Error('Fonte fora do contrato');
      const file=`client-${index}.${font.extension}`;
      await writeFile(path.join(tmp,file),Buffer.from(font.data,'base64'),{mode:0o600});
      manifest[name]=file;
    }));
  }
  const manifestPath=path.join(tmp,'fonts.json');
  await writeFile(manifestPath,JSON.stringify(manifest),{mode:0o600});
  const pngs=Object.keys(job.instructions.png_versions||{});
  if(pngs.length>12)throw Error('Muitos PNGs na demanda');
  if(pngs.length){
    code='png';
    for(let start=0;start<pngs.length;start+=3)await Promise.all(pngs.slice(start,start+3).map(async key=>{
      if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(key))throw Error('Chave PNG inválida');
      const image=await api(route+'/png',{lease:job.lease,key});
      if(image.key!==key||typeof image.data!=='string'||image.data.length>2796204)throw Error('PNG fora do contrato');
      await writeFile(path.join(tmp,key+'.png'),Buffer.from(image.data,'base64'),{mode:0o600});
    }));
    code='contract';
  }
  const env={...process.env,STUDIO_JOB_FONTS_DIR:tmp};
  delete env.STUDIO_WORKER_TOKEN;
  try{await promisify(execFile)(process.execPath,['--max-old-space-size=384',path.join(__dirname,'render.cjs'),input,output],{timeout,killSignal:'SIGKILL',maxBuffer:16384,env});}
  catch(e){
   code=e.killed?'timeout':/STUDIO_PNG/.test(e.stderr)?'png':/STUDIO_FONT/.test(e.stderr)?'font':/STUDIO_LAYOUT/.test(e.stderr)?'layout':'contract';
   const marker=String(e.stderr||'').match(/^Error: STUDIO_(?:FONT|LAYOUT) (\{[^\r\n]+\})$/m);
   if(marker)try{detail=JSON.parse(marker[1]);}catch{}
   throw Error('Geração recusada');
  }
  const body=await readFile(output);
  const upload=await api(route+'/upload',{lease:job.lease,bytes:body.length,sha256:createHash('sha256').update(body).digest('hex')});
  const url=new URL(upload.url);
  if(url.protocol!=='https:') throw Error('Destino de armazenamento inválido');
  const put=await fetch(url,{method:'PUT',headers:upload.headers,body,redirect:'error',signal:AbortSignal.timeout(60000)});
  if(!put.ok) throw Error('R2 recusou o envio');
  await api(route+'/complete',{lease:job.lease});
  console.log('PSD enviado',job.id);
 }catch{
  try{await api(route+'/error',{lease:job.lease,code,detail});}catch{}
  console.error('Demanda não concluída',job.id);
 }finally{if(tmp) await rm(tmp,{recursive:true,force:true});}
}
(async()=>{
 for(;;){
  try{const {job}=await api('reserve',{png_layers:true});if(job) await run(job);else await wait(5000);}
  catch(e){console.error('Gerador aguardando servidor:',e.message);await wait(15000);}
 }
})();
