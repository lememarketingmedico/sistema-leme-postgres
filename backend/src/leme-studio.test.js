import test from 'node:test';
import assert from 'node:assert/strict';
import { STUDIO_MCP_TOOLS, validateStudioContract, parseStudioLayoutTemplate, instantiateStudioTemplate, resolveStudioTemplates, enqueueStudioJobs, prepareStudioArtboards } from './leme-studio.js';

test('aceita contrato declarativo v1.0 com composições diferentes', () => {
  const contract = validateStudioContract({
    contract_version: '1.0',
    artboards: [
      { name: 'Capa', role: 'capa', width: 1080, height: 1350, composition_model_id: 'ref-capa', text_layers: [{ content: 'Título', size: 72 }] },
      { name: 'Desenvolvimento', role: 'desenvolvimento', width: 1080, height: 1350, composition_model_id: 'ref-desenvolvimento', text_layers: [{ content: 'Conteúdo', size: 42 }] }
    ]
  });
  assert.equal(contract.artboards.length, 2);
  assert.equal(contract.artboards[0].composition_model_id, 'ref-capa');
  assert.equal(contract.artboards[1].composition_model_id, 'ref-desenvolvimento');
});

test('rejeita código ou comando arbitrário', () => {
  assert.throws(() => validateStudioContract({
    contract_version: '1.0',
    artboards: [{ role: 'capa', width: 1080, height: 1350, script: 'execute qualquer coisa', text_layers: [] }]
  }), /Campo não permitido/);
});

test('rejeita dimensões fora do contrato', () => {
  assert.throws(() => validateStudioContract({
    contract_version: '1.0', artboards: [{ role: 'capa', width: 10, height: 1350, text_layers: [] }]
  }), /Dimensões inválidas/);
});

test('expõe todas as ferramentas previstas para o Studio', () => {
  const names = new Set(STUDIO_MCP_TOOLS.map(tool => tool.name));
  for (const name of [
    'search_calendar_publications', 'list_visual_identities', 'get_visual_identity', 'list_visual_references',
    'list_studio_workstations', 'enqueue_psd_jobs', 'get_psd_job_status', 'retry_psd_jobs'
  ]) assert.ok(names.has(name), `ferramenta ausente: ${name}`);
});

test('modelo JSON guarda composição e somente substitui texto',()=>{
 const model=parseStudioLayoutTemplate({contract_version:'1.0',artboards:[{name:'Post',width:1080,height:1350,background:{color:'#FFFFFF'},text_layers:[{name:'Título',content:'Exemplo',font_postscript:'Fiona-Regular',size:100,color:'#FFFFFF',x:80,y:900,max_width:920,height:200,alignment:'center'}],graphic_elements:[{name:'Destaque',x:320,y:1100,w:440,h:60,color:'#034A92'}]}]},'Post único').artboards[0];
 assert.equal(model.role,'post_unico');assert.equal(model.text_layers[0].min_size,80);assert.equal(model.text_layers[0].max_lines,1);
 const output=instantiateStudioTemplate({text_layers:[{name:'Título',content:'Novo assunto',x:0,size:8}]},model,'ref-1');
 assert.equal(output.text_layers[0].content,'Novo assunto');
 assert.equal(output.text_layers[0].x,80);assert.equal(output.text_layers[0].size,100);
 assert.deepEqual(output.graphic_elements,model.graphic_elements);
 assert.throws(()=>instantiateStudioTemplate({text_layers:[{name:'Outro',content:'X'}]},model,'ref-1'),/nomes/);
});
test('modelo mantém Objeto Inteligente e Sobreposição de Cor até o contrato final',()=>{
 const logo={name:'Logo',asset_key:'gabriel-logo-azul',x:38,y:38,width:112,height:112,smart_object:true,color_overlay:'#FFFFFF'};
 const input={contract_version:'1.0',artboards:[{name:'Post',width:1080,height:1350,background:{color:'#000000'},
  text_layers:[{name:'Título',content:'Exemplo',font_postscript:'Fiona-Regular',size:100,color:'#FFFFFF',x:80,y:900}],
  image_layers:[logo]}]};
 const model=parseStudioLayoutTemplate(input,'Post único').artboards[0];
 const output=instantiateStudioTemplate({text_layers:[{name:'Título',content:'Novo assunto'}]},model,'ref-1');
 assert.deepEqual(output.image_layers,[{...logo,z:15,fit:'contain'}]);
 for(const invalid of [{fit:'cover'},{crop:[0,0,1,1]},{clip:'ellipse'},{tint:'#FFFFFF'},{color_overlay:'white'},{smart_object:'true'}]){
  input.artboards[0].image_layers=[{...logo,...invalid}];
  assert.throws(()=>parseStudioLayoutTemplate(input,'Post único'));
 }
});
test('modelo conserva logos ocultos e rodapé fixo nas gerações',()=>{
 const input={contract_version:'1.0',artboards:[{name:'Post',width:1080,height:1350,
  text_layers:[{name:'Rodapé',content:'CRM 123',font_postscript:'Poppins-ExtraLight',size:16,color:'#FFFFFF',tracking:360,fixed:true,point_text:true,space_after:26.5}],
  graphic_elements:[{name:'Faixa',x:80,y:80,width:100,height:52,color:'#56371F',radius:26,opacity:.49,blend_mode:'multiply'}],
  image_layers:[{asset_key:'logo',x:38,y:38,width:112,height:112,smart_object:true,hidden:true}]}]};
 const model=parseStudioLayoutTemplate(input,'Post único').artboards[0];
 const output=instantiateStudioTemplate({text_layers:[{name:'Rodapé',content:'Valor diferente'}]},model,'modelo');
 assert.deepEqual(output.text_layers,model.text_layers);
 assert.deepEqual(instantiateStudioTemplate({},model,'modelo').text_layers,model.text_layers);
 assert.equal(output.text_layers[0].point_text,true);
 assert.equal(output.text_layers[0].tracking,360);
 assert.equal(output.image_layers[0].hidden,true);
 assert.equal(output.image_layers[0].smart_object,true);
 assert.equal(output.graphic_elements[0].radius,26);
 assert.equal(output.graphic_elements[0].opacity,.49);
 assert.equal(output.graphic_elements[0].blend_mode,'multiply');
});
test('modelo rejeita categoria e código arbitrário',()=>{
 const input={contract_version:'1.0',artboards:[{width:1080,height:1350,script:'x',text_layers:[]}]};
 assert.throws(()=>parseStudioLayoutTemplate(input,'Carrossel'),/Quantidade/);
 assert.throws(()=>parseStudioLayoutTemplate(input,'Post único'),/Campo não permitido/);
});

test('não ignora modelo explícito inexistente ou de outro cliente',async()=>{
 await assert.rejects(resolveStudioTemplates(async()=>({rows:[]}),'identidade','Post único',
  {contract_version:'1.0',artboards:[{composition_model_id:'outro-cliente'}]}),/pertencente a outro cliente/);
});

test('não cria demanda se a fonte do contrato final não estiver disponível',async()=>{
 const model={contract_version:'1.0',artboards:[{name:'Post',role:'post_unico',width:1080,height:1350,text_layers:[
  {name:'Título',content:'Texto',font_postscript:'Poppins-Light',size:42,x:80,y:800,color:'#FFFFFF'}]}]};
 const calls=[];
 const query=async(sql)=>{
  calls.push(sql);
  if(sql.includes('p.registro_id,p.cliente_id'))return {rows:[{cliente_id:'cliente',formato:'Post único',identity_id:'identidade',data_publicacao:'2026-12-07',responsavel_id:'pessoa'}]};
  if(sql.includes('SELECT 1 FROM colaboradores'))return {rows:[{}]};
  return {rows:[]};
 };
 const result=await enqueueStudioJobs(query,[{publication_id:'post',instructions:model}]);
 assert.equal(result.count,0);
 assert.match(result.skipped[0].reason,/Poppins-Light.*envie/);
 assert.ok(!calls.some(sql=>sql.includes('INSERT INTO studio_jobs')));
});

test('nomeia cada prancheta pelo cliente, data e título da publicação',()=>{
 const board={name:'Modelo',text_layers:[{name:'Título principal',max_lines:1},{name:'Pergunta em destaque',max_lines:1}]};
 const post={nome_cliente:'Gabriel José',data_publicacao:new Date('2026-12-07T00:00:00Z'),titulo:'Entrar no mar ajuda a cicatrizar?',formato:'Post único'};
 const [single]=prepareStudioArtboards({artboards:[board]},post).artboards;
 assert.equal(single.name,'Feed - Gabriel José - 07-12-2026 - Entrar no mar ajuda a cicatrizar?');
 assert.equal(single.text_layers[0].max_lines,3);
 assert.equal(single.text_layers[1].max_lines,1);
 assert.deepEqual(prepareStudioArtboards({artboards:[board,board,board]},{...post,formato:'Carrossel'}).artboards.map(b=>b.name),
  [1,2,3].map(n=>'Feed '+n+' - Gabriel José - 07-12-2026 - Entrar no mar ajuda a cicatrizar?'));
});
