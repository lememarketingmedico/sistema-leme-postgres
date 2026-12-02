import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

test('calendário oferece somente download de PSD pronto e usa a versão correta',async()=>{
  const makeSlot=(id,compact)=>({dataset:{studioPsd:id,studioCompact:compact},hidden:true,replaceChildren(child){this.firstChild=child;}});
  const ready=makeSlot('publicação-1','no'), waiting=makeSlot('publicação-2','yes');
  const files=[ready,waiting];
  const signed='https://example.invalid/arquivo.psd?assinatura=teste';
  let requested, clicked;
  const ctx={
    document:{
      querySelectorAll:()=>files,
      createElement:tag=>tag==='a'?{click(){clicked=this.href;},remove(){}}:{listeners:{},setAttribute(){},addEventListener(type,handler){this.listeners[type]=handler;}},
      body:{append(){}}
    },
    fetchApiJson:async(path,options)=>{
      if(path.endsWith('/psd-status'))return {files:[{publication_id:'publicação-1',id:'job-v2',status:'PSD disponível'},{publication_id:'publicação-2',status:'Gerando PSD'}]};
      requested={path,body:JSON.parse(options.body)};return {url:signed};
    },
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
  assert.equal(clicked,signed);
});
