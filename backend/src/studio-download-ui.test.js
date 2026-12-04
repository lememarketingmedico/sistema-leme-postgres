import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerStudioCloud} from './studio-cloud.js';

test('arquivos agrupam pelo responsável cadastrado do cliente sem mudar acesso da arte',async()=>{
 const routes={};let result;
 const app={get:(path,handler)=>{routes[path]=handler;},post(){},put(){},delete(){}};
 const query=async(sql,params)=>{
   assert.match(sql,/c\.responsavel_id AS client_responsible_id/);
   assert.match(sql,/\(\$3='' OR c\.responsavel_id=\$3\)/);
   assert.match(sql,/\(\$4 OR COALESCE\(NULLIF\(p\.data->>'responsavel_arte_id'/);
   assert.deepEqual(params.slice(0,3),['2026-12','','cadastro']);
   return {rows:[{publication_id:'p1',client_id:'c1',publication_date:'2026-12-04',owner_id:'arte',client_responsible_id:'cadastro',client_responsible_name:'Responsável cadastrado'}]};
 };
 registerStudioCloud(app,{query,ok:x=>x,fail:message=>{throw Error(message);}});
 const res={set(){},json(x){result=x;}};
 await routes['/api/studio/archive']({auth:{type:'session',colaborador_id:'arte'},query:{month:'2026-12',responsible_id:'cadastro'}},res);
 assert.equal(result.publications[0].latest.responsible_id,'cadastro');
 await routes['/api/studio/archive']({auth:{type:'session',colaborador_id:'sem-acesso'},query:{month:'2026-12',responsible_id:'cadastro'}},res);
 assert.deepEqual(result.publications,[]);
});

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
 assert.match(index,/\/leme-build-11270\/carousel-calendar\.js/);
});

test('confirma a exclusão no editor e envia somente o id da versão selecionada',async()=>{
 const calls=[];let approved=false;
 const ctx={setInterval(){},window:{confirm:()=>approved},document:{querySelectorAll:()=>[]},
  fetchApiJson:async(url,options)=>calls.push({url,method:options.method}),toast(){}};
 runInNewContext(readFileSync(new URL('../../studio-cloud-ui.js',import.meta.url),'utf8'),ctx);
 const button={disabled:false,closest:()=>null};
 await ctx.deleteStudioPsd(button,'post-1','psd-v2',2);
 assert.deepEqual(calls,[]);
 approved=true;
 await ctx.deleteStudioPsd(button,'post-1','psd-v2',2);
 assert.deepEqual(calls,[{url:'/api/studio/publications/post-1/psds/psd-v2',method:'DELETE'}]);
 assert.equal(button.disabled,false);
});

test('exclusão só aparece dentro do menu fechado; botão direito abre sem excluir',()=>{
 const other={open:true},menu={open:false,querySelector:()=>({focus(){}})};
 let suppressed=false;
 const ctx={setInterval(){},escapeAttr:String,document:{querySelectorAll:()=>[other]}};
 runInNewContext(readFileSync(new URL('../../studio-cloud-ui.js',import.meta.url),'utf8'),ctx);
 assert.match(ctx.studioPsdOptions({id:'v2',publication_id:'post',version:2}),/^<details class="studio-psd-menu"><summary[\s\S]*Excluir PSD/);
 ctx.openStudioPsdOptions({preventDefault(){suppressed=true;},stopPropagation(){}},menu);
 assert.ok(suppressed&&menu.open&&!other.open);
});
