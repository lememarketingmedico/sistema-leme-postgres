import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

test('calendário oferece somente download de PSD pronto e usa a versão correta',async()=>{
  const makeSlot=(id,compact)=>({dataset:{studioPsd:id,studioCompact:compact},hidden:true,replaceChildren(child){this.firstChild=child;}});
  const ready=makeSlot('publicação-1','no'), waiting=makeSlot('publicação-2','yes');
  const files=[ready,waiting];
  const savedUrl='blob:arquivo-psd';
  let requested, clicked;
  const ctx={
    document:{
      querySelectorAll:()=>files,
      createElement:tag=>tag==='a'?{click(){clicked={href:this.href,name:this.download};},remove(){}}:{listeners:{},setAttribute(){},addEventListener(type,handler){this.listeners[type]=handler;}},
      body:{append(){}}
    },
    fetchApiJson:async()=>({files:[{publication_id:'publicação-1',id:'job-v2',status:'PSD disponível'},{publication_id:'publicação-2',status:'Gerando PSD'}]}),
    fetch:async(path,options)=>{requested={path,body:JSON.parse(options.body)};return {ok:true,headers:new Map([
      ['Content-Type','image/vnd.adobe.photoshop'],['Content-Disposition',"attachment; filename*=UTF-8''Arte%20v2.psd"]]),blob:async()=>({})};},
    handleAuthResponse:async()=>false,authHeaders:x=>x,URL:{createObjectURL:()=>savedUrl},setTimeout(){},
    setInterval(){},
    toast(message){throw Error(message);}
  };
  runInNewContext(readFileSync(new URL('../../studio-cloud-ui.js',import.meta.url),'utf8'),ctx);
  await ctx.refreshStudioPsdSlots();
  assert.equal(waiting.hidden,true);
  assert.equal(waiting.firstChild,undefined);
  assert.equal(ready.hidden,false);
  assert.match(ready.firstChild.innerHTML,/studio-photoshop\.png.*Baixar PSD/s);
  await ready.firstChild.listeners.click({stopPropagation(){}});
  assert.deepEqual(requested,{path:'/api/studio/publications/publica%C3%A7%C3%A3o-1/download',body:{job_id:'job-v2'}});
  assert.deepEqual(clicked,{href:savedUrl,name:'Arte v2.psd'});
});

test('o editor ativo tem o slot PSD ao lado do Drive e o card não solicita PSD',()=>{
 const editor=readFileSync(new URL('../../v110/carousel-calendar.js',import.meta.url),'utf8');
 const app=readFileSync(new URL('../../app.js',import.meta.url),'utf8');
 const index=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
 assert.match(editor,/studio-post-files[\s\S]*?id="p_drive_folder_url"[\s\S]*?renderStudioPsdSlot\(editing\)/);
 assert.doesNotMatch(app,/renderStudioPsdSlot\(post,\s*true\)/);
 assert.match(index,/\/leme-build-11265\/carousel-calendar\.js/);
});
