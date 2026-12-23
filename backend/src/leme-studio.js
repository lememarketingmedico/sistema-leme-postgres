import crypto from 'node:crypto';
import {ensureStudioPngAssets,listStudioPngAssets,normalizeStudioImageLayers,studioPngKeys} from './studio-png.js';
import {linkTemplateFonts,requestedFontNames,studioFontReadiness} from './studio-fonts.js';
import { psdFormat, fingerprintSql, effectiveStatusSql, editorialView, validateCloudLayout, cloudOverview, canUse } from './studio-cloud.js';

export const STUDIO_JOB_STATUSES = [
  'Aguardando geração', 'Aguardando computador', 'Gerando PSD',
  'PSD preparado', 'Erro na geração', 'Cancelado', 'Enviando ao armazenamento',
  'PSD disponível','Erro de upload','PSD desatualizado','Arquivo expirado','PSD excluído'
];

const ACTIVE_JOB_STATUSES = ['Aguardando geração', 'Aguardando computador', 'Gerando PSD'];
const REFERENCE_CATEGORIES = [
  'Post único', 'Carrossel', 'Capa de carrossel', 'Slide de desenvolvimento',
  'Slide de destaque', 'Slide de fechamento', 'Outros modelos personalizados'
];
const SLIDE_ROLES = ['post_unico', 'capa', 'desenvolvimento', 'destaque', 'fechamento', 'outro'];

export const STUDIO_MCP_TOOLS = [
  {
    name:'get_editorial_identity', description:'Consulta somente os campos editoriais autorizados de um cliente, incluindo tom, exemplos e aprendizados.',
    annotations:{readOnlyHint:true}, inputSchema:{type:'object',required:['client_id'],properties:{client_id:{type:'string'}},additionalProperties:false}
  },
  {
    name:'record_editorial_learning', description:'Registra um aprendizado editorial já aprovado pelo usuário. Nunca inclua dados identificáveis de pacientes ou informações privadas.',
    annotations:{readOnlyHint:false,destructiveHint:false}, inputSchema:{type:'object',required:['client_id','learning','approved'],properties:{client_id:{type:'string'},learning:{type:'string',maxLength:2000},approved:{type:'boolean'}},additionalProperties:false}
  },
  {
    name: 'search_calendar_publications',
    description: 'Consulta publicações de um período em uma única operação, com filtros por cliente, responsável pela arte, formato e status. Retorna dados editoriais, identidade visual e preparação do PSD, nunca credenciais ou contatos.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object', required: ['start_date', 'end_date'],
      properties: {
        start_date: { type: 'string', description: 'YYYY-MM-DD' },
        end_date: { type: 'string', description: 'YYYY-MM-DD; intervalo máximo de 120 dias.' },
        client_id: { type: 'string' }, responsible_id: { type: 'string' },
        format: { type: 'string' }, status: { type: 'string' },
        eligible_only:{type:'boolean'}, psd_status: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200 }
      }, additionalProperties: false
    }
  },
  {
    name: 'list_visual_identities',
    description: 'Lista as identidades visuais cadastradas no LEME Studio, com cliente, versão, status e quantidade de referências.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { client_id: { type: 'string' }, status: { type: 'string' } }, additionalProperties: false }
  },
  {
    name: 'get_visual_identity',
    description: 'Consulta a identidade visual completa de um cliente: fontes, paleta, degradês, tipografia, composição, linguagem, restrições e metadados das referências.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', required: ['client_id'], properties: { client_id: { type: 'string' } }, additionalProperties: false }
  },
  {
    name: 'list_visual_references',
    description: 'Consulta referências e modelos visuais de uma identidade. JSON de layout aprovado fica em composition_metadata.layout_template; use seu id como composition_model_id em cada prancheta. Escolha o modelo de cada publicação por when_to_use (assunto e tipo de post) e varie: recent_use mostra quantas publicações recentes já usaram cada um; não repita o mesmo em publicações seguidas se outro também servir. Pode incluir prévias de imagem pequenas.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object', required: ['client_id'],
      properties: {
        client_id: { type: 'string' }, category: { type: 'string' },
        include_previews: { type: 'boolean', description: 'Inclui data URLs somente para prévias de até 2 MB. Padrão: false.' }
      }, additionalProperties: false
    }
  },
  {
    name: 'list_studio_workstations',
    description: 'Lista as estações do LEME Studio e sua disponibilidade, colaborador vinculado, versão do executor e última comunicação. Nunca retorna chaves de autenticação.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { responsible_id: { type: 'string' }, online_only: { type: 'boolean' } }, additionalProperties: false }
  },
  {
    name: 'enqueue_psd_jobs',
    description: 'Enfileira PSDs em nuvem. instructions: contract_version "1.0", artboards:[{name,role,width,height,background:{color,gradient:{start,end,angle,scale,opacity}},text_layers:[{name,content,font_postscript,x,y,size,color,max_width,line_height,space_after,alignment,z}],graphic_elements:[{name,type,x,y,width,height,color,gradient,z}],photo_placeholders:[]}]. Se houver modelo JSON aprovado, respeite min_size e max_lines e informe composition_model_id e os nomes e conteúdos exatos das camadas. Não quebre linhas visualmente no corpo: use um Enter apenas entre parágrafos reais. Se o modelo prevê uma camada de tópicos, envie todos os itens nela, um por parágrafo, sem linhas vazias. Um modelo Carrossel serve para qualquer número de slides: repita o id em cada prancheta; a 1ª usa a capa, a última o fechamento e as do meio repetem o miolo em ordem. Use template_artboard (1, 2...) para escolher a prancheta do modelo em um slide. Preencha os nomes das camadas da prancheta usada. Coordenadas relativas; y do texto é topo. Formas rectangle, ellipse, line. Respeite slide_count. Não aceita código. force_new_version é só para regeneração explícita.',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: 'object', required: ['jobs'],
      properties: {
        jobs: { type: 'array', minItems: 1, maxItems: 50, items: {
          type: 'object', required: ['publication_id', 'instructions'],
          properties: {
            publication_id: { type: 'string' }, workstation_id: { type: 'string' },
            instructions: { type: 'object' }, force_new_version: { type: 'boolean' }
          }, additionalProperties: false
        } }
      }, additionalProperties: false
    }
  },
  {
    name: 'get_psd_job_status',
    description: 'Consulta o estado, progresso, tentativas, versão, arquivo gerado e erro de demandas do LEME Studio.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object', properties: {
        job_ids: { type: 'array', maxItems: 100, items: { type: 'string' } },
        publication_id: { type: 'string' }, status: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200 }
      }, additionalProperties: false
    }
  },
  {
    name: 'retry_psd_jobs',
    description: 'Solicita reprocessamento controlado de demandas com erro. Por padrão cria uma nova versão e nunca sobrescreve silenciosamente um PSD editado.',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: 'object', required: ['job_ids'],
      properties: { job_ids: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' } }, create_new_version: { type: 'boolean' } },
      additionalProperties: false
    }
  }
];

export const STUDIO_READ_ONLY_TOOLS = new Set([
  'search_calendar_publications', 'list_visual_identities', 'get_visual_identity',
  'list_visual_references', 'list_studio_workstations', 'get_psd_job_status','get_editorial_identity'
]);

function cleanText(value, max = 10000) { return String(value ?? '').trim().slice(0, max); }
function asObject(value, fallback = {}) { return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback; }
function asArray(value) { return Array.isArray(value) ? value : []; }
function sha(value) { return crypto.createHash('sha256').update(String(value || '')).digest('hex'); }
function dateOnly(value, label = 'data') {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) throw new Error(`${label} deve estar em YYYY-MM-DD.`);
  return text;
}
function bufferFromBase64(value, maxBytes = 14 * 1024 * 1024) {
  if (!value) return null;
  const raw = String(value).replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(raw, 'base64');
  if (!buffer.length || buffer.length > maxBytes) throw new Error(`Arquivo inválido ou acima de ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  return buffer;
}
function referenceMime(bytes) {
  if(!bytes)return '';
  if(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'image/png';
  if(bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex')))return 'image/jpeg';
  if(bytes.subarray(0,6).equals(Buffer.from('384250530001','hex')))return 'image/vnd.adobe.photoshop';
  return '';
}

export async function ensureLemeStudioTables(query) {
  await ensureStudioPngAssets(query);
  await query(`CREATE TABLE IF NOT EXISTS studio_visual_identities (
    id text PRIMARY KEY, client_id text NOT NULL UNIQUE REFERENCES clientes(registro_id) ON DELETE CASCADE,
    version integer NOT NULL DEFAULT 1, status text NOT NULL DEFAULT 'Ativa',
    primary_fonts jsonb NOT NULL DEFAULT '[]'::jsonb, secondary_fonts jsonb NOT NULL DEFAULT '[]'::jsonb,
    palette jsonb NOT NULL DEFAULT '[]'::jsonb, gradients jsonb NOT NULL DEFAULT '[]'::jsonb,
    typography jsonb NOT NULL DEFAULT '{}'::jsonb, layout_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
    assets jsonb NOT NULL DEFAULT '[]'::jsonb, visual_characteristics text NOT NULL DEFAULT '',
    language_preferences text NOT NULL DEFAULT '', text_instructions text NOT NULL DEFAULT '',
    composition_instructions text NOT NULL DEFAULT '', restrictions text NOT NULL DEFAULT '',
    created_by text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS studio_visual_references (
    id text PRIMARY KEY, identity_id text NOT NULL REFERENCES studio_visual_identities(id) ON DELETE CASCADE,
    category text NOT NULL, name text NOT NULL DEFAULT '', description text NOT NULL DEFAULT '',
    mime_type text NOT NULL DEFAULT '', file_name text NOT NULL DEFAULT '', file_size bigint NOT NULL DEFAULT 0,
    file_content bytea, preview_mime_type text NOT NULL DEFAULT '', preview_content bytea,
    composition_metadata jsonb NOT NULL DEFAULT '{}'::jsonb, sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS studio_workstations (
    id text PRIMARY KEY, name text NOT NULL, collaborator_id text NOT NULL DEFAULT '', token_hash text UNIQUE NOT NULL,
    status text NOT NULL DEFAULT 'Offline', available boolean NOT NULL DEFAULT false,
    executor_version text NOT NULL DEFAULT '', capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
    last_seen_at timestamptz, registered_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS studio_jobs (
    id text PRIMARY KEY, publication_id text NOT NULL REFERENCES publicacoes(registro_id) ON DELETE CASCADE,
    client_id text NOT NULL REFERENCES clientes(registro_id) ON DELETE CASCADE, responsible_id text NOT NULL DEFAULT '',
    workstation_id text REFERENCES studio_workstations(id) ON DELETE SET NULL, publication_date date,
    title text NOT NULL DEFAULT '', format text NOT NULL DEFAULT '', artboard_count integer NOT NULL DEFAULT 1,
    identity_id text REFERENCES studio_visual_identities(id) ON DELETE SET NULL, identity_version integer NOT NULL DEFAULT 1,
    contract_version text NOT NULL DEFAULT '1.0', instructions jsonb NOT NULL,
    status text NOT NULL DEFAULT 'Aguardando geração', progress integer NOT NULL DEFAULT 0,
    attempts integer NOT NULL DEFAULT 0, output_version integer NOT NULL DEFAULT 1,
    output_policy text NOT NULL DEFAULT 'new_version', generated_file_name text NOT NULL DEFAULT '',
    generated_file_fingerprint text NOT NULL DEFAULT '', error_message text NOT NULL DEFAULT '',
    dedupe_key text NOT NULL, locked_by text NOT NULL DEFAULT '', lock_expires_at timestamptz,
    created_by text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz, completed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await query(`CREATE TABLE IF NOT EXISTS studio_job_events (
    id bigserial PRIMARY KEY, job_id text NOT NULL REFERENCES studio_jobs(id) ON DELETE CASCADE,
    event_type text NOT NULL, message text NOT NULL DEFAULT '', data jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await query('CREATE INDEX IF NOT EXISTS idx_studio_identity_client ON studio_visual_identities(client_id)');
  await query('CREATE INDEX IF NOT EXISTS idx_studio_reference_identity_category ON studio_visual_references(identity_id,category,sort_order)');
  await query('CREATE INDEX IF NOT EXISTS idx_studio_jobs_queue ON studio_jobs(status,workstation_id,responsible_id,created_at)');
  await query('CREATE INDEX IF NOT EXISTS idx_studio_jobs_publication ON studio_jobs(publication_id,created_at DESC)');
  await query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_jobs_active_dedupe ON studio_jobs(dedupe_key)
    WHERE status IN ('Aguardando geração','Aguardando computador','Gerando PSD')`);
}

export function validateStudioContract(input) {
  const contract = asObject(input);
  const forbidden = /(^|_)(code|script|command|execute|javascript|powershell|shell|jsx|eval)($|_)/i;
  const scan = (value, path = 'instructions') => {
    if (Array.isArray(value)) return value.forEach((item, index) => scan(item, `${path}[${index}]`));
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (forbidden.test(key)) throw new Error(`Campo não permitido no contrato declarativo: ${path}.${key}`);
      scan(child, `${path}.${key}`);
    }
  };
  scan(contract);
  if (cleanText(contract.contract_version, 10) !== '1.0') throw new Error('contract_version deve ser 1.0.');
  const artboards = asArray(contract.artboards);
  if (!artboards.length || artboards.length > 30) throw new Error('Informe de 1 a 30 pranchetas.');
  const normalized = artboards.map((artboard, index) => {
    const item = asObject(artboard);
    const width = Number(item.width); const height = Number(item.height);
    if (!Number.isInteger(width) || width < 64 || width > 10000 || !Number.isInteger(height) || height < 64 || height > 10000) throw new Error(`Dimensões inválidas na prancheta ${index + 1}.`);
    const role = cleanText(item.role, 40) || 'outro';
    if (!SLIDE_ROLES.includes(role)) throw new Error(`Função inválida na prancheta ${index + 1}.`);
    const textLayers = asArray(item.text_layers);
    if (textLayers.length > 50) throw new Error(`A prancheta ${index + 1} excede 50 camadas de texto.`);
    return {
      name: cleanText(item.name, 120) || `Prancheta ${index + 1}`, role, width, height,
      composition_model_id: cleanText(item.composition_model_id, 160),
      background: asObject(item.background),
      text_layers: textLayers.map((layer, layerIndex) => {
        const text = asObject(layer); const size = Number(text.size || 0);
        const spaceAfter=text.space_after;
        const tracking=text.tracking;
        if(tracking!=null&&(!Number.isInteger(tracking)||tracking<0||tracking>1000))throw Error('Tracking deve ser um inteiro entre 0 e 1000.');
        for(const flag of ['fixed','point_text'])if(text[flag]!=null&&typeof text[flag]!=='boolean')throw Error(flag+' deve ser verdadeiro ou falso.');
        if(spaceAfter!=null&&(!Number.isFinite(spaceAfter)||spaceAfter<0||spaceAfter>120))throw Error('Espaçamento após parágrafo deve estar entre 0 e 120 pt.');
        if (!cleanText(text.content, 5000)) throw new Error(`Texto vazio na camada ${layerIndex + 1} da prancheta ${index + 1}.`);
        if (size && (!Number.isFinite(size) || size < 1 || size > 1000)) throw new Error('Tamanho tipográfico inválido.');
        return {
          name: cleanText(text.name, 120) || `Texto ${layerIndex + 1}`, content: cleanText(text.content, 5000),
          font: cleanText(text.font, 200), font_postscript: cleanText(text.font_postscript, 200), size,
          color: cleanText(text.color, 32), x: Number(text.x || 0), y: Number(text.y || 0),
          width: Number(text.width || 0), height: Number(text.height || 0), alignment: cleanText(text.alignment, 20) || 'left',
          line_height: Number(text.line_height || 0), max_width: Number(text.max_width || 0), ...(spaceAfter!=null?{space_after:spaceAfter}:{}), ...(tracking!=null?{tracking}:{}),
          ...(text.fixed?{fixed:true}:{}),...(text.point_text?{point_text:true}:{}),
          ...(text.min_size!=null?{min_size:Number(text.min_size)}:{}), ...(text.max_lines!=null?{max_lines:Number(text.max_lines)}:{}), highlights: asArray(text.highlights),z:Number(text.z??20)
        };
      }),
      image_layers: normalizeStudioImageLayers(item.image_layers),
      graphic_elements: asArray(item.graphic_elements).slice(0, 100).map(element => asObject(element)),
      photo_placeholders: asArray(item.photo_placeholders).slice(0, 30).map(element => asObject(element))
    };
  });
  return { contract_version: '1.0', document: asObject(contract.document), artboards: normalized };
}


const TEMPLATE_ROLES = {'Post único':'post_unico','Capa de carrossel':'capa','Slide de desenvolvimento':'desenvolvimento','Slide de destaque':'destaque','Slide de fechamento':'fechamento'};
export function parseStudioLayoutTemplate(raw, category){
  if(!raw || raw.contract_version!=='1.0' || !Array.isArray(raw.artboards))throw Error('O JSON precisa conter contract_version 1.0 e artboards.');
  if(!TEMPLATE_ROLES[category] && category!=='Carrossel')throw Error('Selecione Post único, Carrossel ou uma função de slide para importar o modelo.');
  if(category==='Carrossel' ? raw.artboards.length<2||raw.artboards.length>12 : raw.artboards.length!==1)throw Error('Quantidade de pranchetas incompatível com a categoria.');
  const normalized=validateStudioContract({...raw,artboards:raw.artboards.map((b,i)=>({...b,role:TEMPLATE_ROLES[category]||(i===0?'capa':(['desenvolvimento','destaque','fechamento'].includes(b.role)?b.role:'desenvolvimento'))}))});
  const color=c=>{if(typeof c!=='string'||!/^#[\da-f]{6}$/i.test(c))throw Error('Use cores HEX de seis dígitos no modelo.');return c;};
  const gradient=g=>{
    if(g==null)return undefined;
    const angle=Number(g.angle??0),scale=Number(g.scale??1),opacity=Number(g.opacity??1);
    if(!Number.isFinite(angle)||!Number.isFinite(scale)||scale<.1||scale>3||!Number.isFinite(opacity)||opacity<0||opacity>1)throw Error('Degradê inválido.');
    return {start:color(g.start),end:color(g.end),angle,scale,opacity};
  };
  const shape=e=>({name:cleanText(e.name,120),type:e.type||'rectangle',x:Number(e.x),y:Number(e.y),width:Number(e.w??e.width),height:Number(e.h??e.height),color:color(e.color),gradient:gradient(e.gradient),z:Number(e.z??10),
    ...(e.radius!=null?{radius:e.radius}:{}),...(e.opacity!=null?{opacity:e.opacity}:{}),...(e.blend_mode!=null?{blend_mode:e.blend_mode}:{}),
    ...(e.fit_text?{fit_text:{layer:cleanText(e.fit_text.layer,120),padding:Number(e.fit_text.padding??16),
      ...(e.fit_text.axis==='height'?{axis:'height',min_height:Number(e.fit_text.min_height??1)}:{min_width:Number(e.fit_text.min_width??1)})}}:{})});
  const artboards=normalized.artboards.map(b=>{
    const names=b.text_layers.map(t=>t.name);
    if(!names.length||new Set(names).size!==names.length)throw Error('Cada prancheta precisa de camadas de texto com nomes únicos.');
    const text_layers=b.text_layers.map(t=>({...t,min_size:t.min_size??Math.max(8,Math.ceil(t.size*.8)),max_lines:t.max_lines??Math.max(1,t.content.split('\n').length),color:color(t.color),highlights:t.highlights.map(h=>({text:cleanText(h.text,5000),color:color(h.color)}))}));
    if(text_layers.some(t=>![t.x,t.y,t.width,t.height,t.max_width,t.line_height,t.z].every(Number.isFinite)||t.width<0||t.height<0||t.max_width<0||t.line_height<0||!['left','center','right'].includes(t.alignment)))throw Error('Caixa de texto inválida.');
    const graphic_elements=b.graphic_elements.map(shape),photo_placeholders=b.photo_placeholders.map(e=>shape({...e,z:e.z??0}));
    if([...graphic_elements,...photo_placeholders].some(e=>!Number.isFinite(e.z)))throw Error('Ordem de camada inválida.');
    if(photo_placeholders.some(e=>e.fit_text)||graphic_elements.some(e=>e.fit_text&&
      (e.type!=='rectangle'||!names.includes(e.fit_text.layer)||!Number.isFinite(e.fit_text.padding)||e.fit_text.padding<0||e.fit_text.padding>200||
        (e.fit_text.axis==='height'?(!Number.isFinite(e.fit_text.min_height)||e.fit_text.min_height<1||e.fit_text.min_height>e.height):
        (!Number.isFinite(e.fit_text.min_width)||e.fit_text.min_width<1||e.fit_text.min_width>e.width)))))throw Error('Ajuste de destaque inválido: indique uma camada de texto deste modelo e limites válidos.');
    return {name:b.name,role:b.role,width:b.width,height:b.height,background:{color:color(b.background.color||'#FFFFFF'),gradient:gradient(b.background.gradient)},text_layers,graphic_elements,photo_placeholders,image_layers:b.image_layers};
  });
  const contract={contract_version:'1.0',artboards};validateCloudLayout(contract);return contract;
}
export function instantiateStudioTemplate(board, model, modelId){
  const provided=asArray(board?.text_layers);
  const texts=new Map(provided.map(t=>[t.name,t.content]));
  const names=new Set(model.text_layers.map(t=>t.name));
  if(texts.size!==provided.length||provided.some(t=>!names.has(t.name))||model.text_layers.some(t=>!t.fixed&&!cleanText(texts.get(t.name),5000)))throw Error('Preencha os textos variáveis do modelo usando exatamente os nomes das camadas cadastradas.');
  return {...model,composition_model_id:modelId,text_layers:model.text_layers.map(t=>{
    const content=t.fixed?t.content:cleanText(texts.get(t.name),5000);
    return {...t,content,highlights:t.highlights.filter(h=>content.includes(h.text))};
  })};
}
// Um carrossel serve para qualquer número de slides: capa, miolo que se repete e fechamento.
export function carouselArtboard(total,index,count){
  if(total===count)return index;
  if(index===0)return 0;
  if(index===count-1)return total-1;
  const middle=Math.max(1,total-2);
  return Math.min(total-1,1+(index-1)%middle);
}
// Quantas publicações recentes usaram cada modelo, para o ChatGPT variar.
export async function templateUsage(query,clientId){
  const {rows}=await query(`SELECT a->>'composition_model_id' AS id,count(DISTINCT j.publication_id)::int AS posts,to_char(max(j.publication_date),'YYYY-MM-DD') AS last_post
    FROM studio_jobs j CROSS JOIN LATERAL jsonb_array_elements(j.instructions->'artboards') a
    WHERE j.client_id=$1 AND j.created_at>now()-interval '60 days' AND COALESCE(a->>'composition_model_id','')<>'' GROUP BY 1`,[clientId]);
  return new Map(rows.map(r=>[r.id,{posts:r.posts,last_post:r.last_post}]));
}
export async function resolveStudioTemplates(query, identityId, format, input){
  if(input?.contract_version!=='1.0')throw Error('contract_version deve ser 1.0.');
  const boards=asArray(input.artboards);
  const {rows}=await query(`SELECT id,name,category,composition_metadata->'layout_template' AS template FROM studio_visual_references
    WHERE identity_id=$1 AND mime_type='application/json' AND mcp_approved=true ORDER BY created_at DESC`,[identityId]);
  if(!rows.length){
    if(boards.some(b=>b?.composition_model_id))throw Error('Modelo JSON não aprovado, inexistente ou pertencente a outro cliente.');
    return input;
  }
  const post=String(format).toLowerCase()==='post único';
  const roles={'post_unico':'Post único','capa':'Capa de carrossel','desenvolvimento':'Slide de desenvolvimento','destaque':'Slide de destaque','fechamento':'Slide de fechamento'};
  return {...input,artboards:boards.map((b,i)=>{
    const role=post?'post_unico':(i===0?'capa':(['desenvolvimento','destaque','fechamento'].includes(b.role)?b.role:'desenvolvimento'));
    const explicit=cleanText(b.composition_model_id,160);
    const applicable=rows.filter(r=>r.category===roles[role]||(!post&&r.category==='Carrossel'&&(r.template?.artboards?.length===boards.length||r.id===explicit)));
    const selected=explicit?applicable.find(r=>r.id===explicit):applicable.length===1?applicable[0]:null;
    if(explicit&&!selected)throw Error('Modelo JSON não aprovado, incompatível ou pertencente a outro cliente.');
    if(!selected&&applicable.length>1)throw Error('Há vários modelos disponíveis: '+applicable.map(r=>`${r.name} (${r.id})`).join('; ')+'. Escolha pela descrição e informe composition_model_id.');
    if(!selected&&rows.some(r=>post?r.category==='Post único':r.category==='Carrossel'))throw Error('Informe composition_model_id com um modelo de carrossel. Ele serve para qualquer número de slides.');
    if(!selected)return b;
    const total=selected.template.artboards.length, wanted=b.template_artboard;
    if(wanted!=null&&(!Number.isInteger(wanted)||wanted<1||wanted>total))throw Error('template_artboard deve ser uma prancheta do modelo, de 1 a '+total+'.');
    const model=selected.template.artboards[wanted!=null?wanted-1:selected.category==='Carrossel'?carouselArtboard(total,i,boards.length):0];
    if(!model)throw Error('Modelo sem prancheta correspondente.');
    return instantiateStudioTemplate(b,model,selected.id);
  })};
}

function identityView(row, references = []) {
  if (!row) return null;
  return {
    id: row.id, client_id: row.client_id, client_name: row.client_name || '', version: Number(row.version || 1), status: row.status,
    primary_fonts: row.primary_fonts || [], secondary_fonts: row.secondary_fonts || [], palette: row.palette || [], gradients: row.gradients || [],
    typography: row.typography || {}, layout_rules: row.layout_rules || {}, assets: row.assets || [],
    visual_characteristics: row.visual_characteristics || '', language_preferences: row.language_preferences || '',
    text_instructions: row.text_instructions || '', composition_instructions: row.composition_instructions || '', restrictions: row.restrictions || '',
    reference_count: Number(row.reference_count || references.length || 0), references, updated_at: row.updated_at
  };
}

function referenceView(row, includePreview = false) {
  const mime=includePreview&&referenceMime(row.preview_content);
  const preview = (mime==='image/png'||mime==='image/jpeg') && Number(row.preview_size || 0) <= 2 * 1024 * 1024
    ? `data:${mime};base64,${Buffer.from(row.preview_content).toString('base64')}` : '';
  return {
    id: row.id, identity_id: row.identity_id, category: row.category, name: row.name, description: row.description,
    mime_type: row.mime_type, file_name: row.file_name, file_size: Number(row.file_size || 0),
    preview_available: Boolean(row.has_preview||row.preview_content), preview_data_url: preview,mcp_approved:row.mcp_approved===true,
    composition_metadata: row.composition_metadata || {}, sort_order: Number(row.sort_order || 0), created_at: row.created_at
  };
}

function workstationView(row) {
  return {
    id: row.id, name: row.name, collaborator_id: row.collaborator_id, collaborator_name: row.collaborator_name || '',
    status: row.status, available: row.available === true, online: Boolean(row.last_seen_at && Date.now() - new Date(row.last_seen_at).getTime() < 120000),
    executor_version: row.executor_version || '', capabilities: row.capabilities || {}, last_seen_at: row.last_seen_at, updated_at: row.updated_at
  };
}

function jobView(row) {
  return {
    id: row.id, publication_id: row.publication_id, client_id: row.client_id, client_name: row.client_name || '',
    responsible_id: row.responsible_id, responsible_name: row.responsible_name || '', workstation_id: row.workstation_id,
    workstation_name: row.workstation_name || '', publication_date: row.publication_date, title: row.title, format: row.format,
    artboard_count: Number(row.artboard_count || 1), identity_id: row.identity_id, identity_version: Number(row.identity_version || 1),
    contract_version: row.contract_version, ...(row.execution_mode==='cloud'?{}:{instructions:row.instructions}), status: row.display_status||row.status, progress: Number(row.progress || 0),
    execution_mode:row.execution_mode||'local',file_bytes:Number(row.file_bytes||0),expires_at:row.expires_at||null,
    attempts: Number(row.attempts || 0), output_version: Number(row.output_version || 1), output_policy: row.output_policy,
    generated_file_name: row.generated_file_name, error_message: row.error_message, created_at: row.created_at,
    started_at: row.started_at, completed_at: row.completed_at, updated_at: row.updated_at
  };
}

export async function queryStudioPublications(query, filters = {}) {
  const values = []; const where = [];
  const add = (sql, value) => { values.push(value); where.push(sql.replace('?', `$${values.length}`)); };
  if (filters.start_date) add('p.data_publicacao>=?::date', dateOnly(filters.start_date, 'start_date'));
  if (filters.end_date) add('p.data_publicacao<=?::date', dateOnly(filters.end_date, 'end_date'));
  if (filters.client_id) add('p.cliente_id=?', cleanText(filters.client_id, 160));
  if (filters.responsible_id) add(`COALESCE(NULLIF(p.data->>'responsavel_arte_id',''),NULLIF(p.responsavel_id,''),c.responsavel_id)=?`, cleanText(filters.responsible_id, 160));
  if (filters.format) add('lower(p.formato)=lower(?)', cleanText(filters.format, 80));
  if (filters.status) add('lower(p.status)=lower(?)', cleanText(filters.status, 80));
  if (filters.psd_status) add("COALESCE(j.status,'Não preparado')=?", cleanText(filters.psd_status, 80));
  if (filters.eligible_only===true) where.push("vi.id IS NOT NULL AND lower(p.formato) IN ('post único','carrossel')");
  const limit = Math.min(200, Math.max(1, Number(filters.limit || 200)));
  values.push(limit);
  const rows = await query(`SELECT p.registro_id,p.cliente_id,p.data_publicacao,p.titulo,p.formato,p.status,p.responsavel_id,p.data,p.updated_at,
    c.nome_cliente,c.especialidade,c.responsavel_id AS client_responsible_id,
    cr.nome AS client_responsible_name,ar.nome AS art_responsible_name,
    vi.id AS identity_id,vi.version AS identity_version,j.id AS psd_job_id,j.status AS psd_status,j.progress AS psd_progress
    FROM publicacoes p LEFT JOIN clientes c ON c.registro_id=p.cliente_id
    LEFT JOIN colaboradores cr ON cr.registro_id=c.responsavel_id
    LEFT JOIN colaboradores ar ON ar.registro_id=COALESCE(NULLIF(p.data->>'responsavel_arte_id',''),NULLIF(p.responsavel_id,''),c.responsavel_id)
    LEFT JOIN studio_visual_identities vi ON vi.client_id=p.cliente_id AND vi.status='Ativa'
    LEFT JOIN LATERAL (SELECT id,${effectiveStatusSql('sj','p')} AS status,progress FROM studio_jobs sj WHERE sj.publication_id=p.registro_id ORDER BY created_at DESC LIMIT 1) j ON true
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.data_publicacao,p.registro_id LIMIT $${values.length}`, values);
  return rows.rows.map(row => ({
    id: row.registro_id, client_id: row.cliente_id, client_name: row.nome_cliente || '', specialty: row.especialidade || '',
    title: row.titulo || '', theme: row.data?.tema || '', date: row.data_publicacao instanceof Date?row.data_publicacao.toISOString().slice(0,10):String(row.data_publicacao || '').slice(0, 10), format: row.formato || '', status: row.status || '',
    client_responsible_id: row.client_responsible_id || '', client_responsible_name: row.client_responsible_name || '',
    art_responsible_id: row.data?.responsavel_arte_id || row.responsavel_id || row.client_responsible_id || '', art_responsible_name: row.art_responsible_name || '',
    slide_count: Math.max(1, Number(row.data?.quantidade_slides || row.data?.slide_count || (String(row.formato).toLowerCase().includes('carrossel') ? 4 : 1)) || 1),
    caption: row.data?.legenda || '', script: row.data?.roteiro || '', carousel_text: row.data?.texto_carrossel || '', notes: row.data?.observacoes || '',
    identity_id: row.identity_id || '', identity_version: row.identity_version || null,
    psd_job_id: row.psd_job_id || '', psd_status: row.psd_status || 'Não preparado', psd_progress: Number(row.psd_progress || 0), updated_at: row.updated_at
  }));
}

async function listIdentities(query, filters = {}) {
  const values = []; const where = [];
  if (filters.client_id) { values.push(cleanText(filters.client_id, 160)); where.push(`vi.client_id=$${values.length}`); }
  if (filters.status) { values.push(cleanText(filters.status, 40)); where.push(`vi.status=$${values.length}`); }
  const rows = await query(`SELECT vi.*,c.nome_cliente,(SELECT COUNT(*) FROM studio_visual_references r WHERE r.identity_id=vi.id)::int AS reference_count
    FROM studio_visual_identities vi JOIN clientes c ON c.registro_id=vi.client_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.nome_cliente`, values);
  return rows.rows.map(row => identityView({ ...row, client_name: row.nome_cliente }));
}

async function getIdentity(query, clientId, includePreviews = false, category = '', approvedOnly=false) {
  const found = await query(`SELECT vi.*,c.nome_cliente FROM studio_visual_identities vi JOIN clientes c ON c.registro_id=vi.client_id WHERE vi.client_id=$1 LIMIT 1`, [clientId]);
  if (!found.rows[0]) return null;
  const params = [found.rows[0].id]; let filter = '';
  if (category) { params.push(category); filter = ' AND category=$2'; }
  if(approvedOnly) filter+=' AND mcp_approved=true';
  const refs = await query(`SELECT id,identity_id,category,name,description,mime_type,file_name,file_size,preview_mime_type,
    CASE WHEN ${includePreviews?'octet_length(preview_content)<=2097152':'false'} THEN preview_content END AS preview_content,
    (preview_content IS NOT NULL) AS has_preview,octet_length(preview_content) AS preview_size,
    mcp_approved,composition_metadata,sort_order,created_at FROM studio_visual_references WHERE identity_id=$1${filter} ORDER BY category,sort_order,created_at LIMIT 100`, params);
  const references=refs.rows.map(row=>referenceView(row,includePreviews));
  const templates=references.filter(r=>r.mime_type==='application/json'&&r.composition_metadata.layout_template);
  const names=[...new Set(templates.flatMap(r=>requestedFontNames({instructions:r.composition_metadata.layout_template})))];
  const fonts=await studioFontReadiness(query,clientId,names);
  for(const r of templates){
    const required=new Set(requestedFontNames({instructions:r.composition_metadata.layout_template}));
    r.required_fonts=fonts.filter(f=>required.has(f.postscript));
    r.ready=r.mcp_approved&&r.required_fonts.every(f=>['linked','bundled'].includes(f.status));
  }
  return identityView({ ...found.rows[0], client_name: found.rows[0].nome_cliente }, references);
}

async function listWorkstations(query, filters = {}) {
  const values = []; const where = [];
  if (filters.responsible_id) { values.push(filters.responsible_id); where.push(`w.collaborator_id=$${values.length}`); }
  if (filters.online_only) where.push(`w.last_seen_at>now()-interval '2 minutes'`);
  const rows = await query(`SELECT w.*,c.nome AS collaborator_name FROM studio_workstations w LEFT JOIN colaboradores c ON c.registro_id=w.collaborator_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY w.name`, values);
  return rows.rows.map(workstationView);
}

async function listJobs(query, filters = {}) {
  const values = []; const where = [];
  const add = (column, value) => { values.push(value); where.push(`${column}=$${values.length}`); };
  if (filters.status) add(effectiveStatusSql('j','p'), filters.status);
  if (filters.cloud_only) where.push("j.execution_mode='cloud'");
  if (filters.publication_id) add('j.publication_id', filters.publication_id);
  if (filters.client_id) add('j.client_id', filters.client_id);
  if (filters.responsible_id) add('j.responsible_id', filters.responsible_id);
  if (filters.workstation_id) add('j.workstation_id', filters.workstation_id);
  if (filters.format) { values.push(cleanText(filters.format, 80)); where.push(`lower(j.format)=lower($${values.length})`); }
  if (filters.start_date) { values.push(dateOnly(filters.start_date, 'start_date')); where.push(`j.publication_date>=$${values.length}::date`); }
  if (filters.end_date) { values.push(dateOnly(filters.end_date, 'end_date')); where.push(`j.publication_date<=$${values.length}::date`); }
  if (Array.isArray(filters.job_ids) && filters.job_ids.length) { values.push(filters.job_ids); where.push(`j.id=ANY($${values.length}::text[])`); }
  values.push(Math.min(200, Math.max(1, Number(filters.limit || 100))));
  const rows = await query(`SELECT j.*,c.nome_cliente AS client_name,r.nome AS responsible_name,w.name AS workstation_name,${effectiveStatusSql('j','p')} AS display_status
    FROM studio_jobs j JOIN publicacoes p ON p.registro_id=j.publication_id LEFT JOIN clientes c ON c.registro_id=j.client_id LEFT JOIN colaboradores r ON r.registro_id=j.responsible_id
    LEFT JOIN studio_workstations w ON w.id=j.workstation_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY j.created_at DESC LIMIT $${values.length}`, values);
  return rows.rows.map(jobView);
}

export function prepareStudioArtboards(instructions,publication){
  const plain=value=>String(value??'').replace(/\s+/g,' ').trim();
  const date=(publication.data_publicacao instanceof Date?publication.data_publicacao.toISOString():String(publication.data_publicacao)).slice(0,10).split('-').reverse().join('-');
  const suffix=[plain(publication.nome_cliente)||'Cliente',date,plain(publication.titulo)||'Sem título'].join(' - ');
  const carousel=String(publication.formato).toLowerCase()==='carrossel';
  const isTitle=t=> /^(t[ií]tulo|headline|manchete)(?:\s|$)/i.test(t.name);
  return {...instructions,artboards:instructions.artboards.map((b,i)=>({
    ...b,name:(carousel?'Feed '+(i+1):'Feed')+' - '+suffix,
    text_layers:b.text_layers.map(t=>isTitle(t)?{...t,adaptive_title:true,max_lines:3}:t),
  }))};
}

export async function enqueueStudioJobs(query, items, actor = 'sistema') {
  if (!Array.isArray(items) || !items.length || items.length > 50) throw new Error('Informe de 1 a 50 demandas.');
  const created = []; const skipped = [];
  for (const item of items) {
    const publicationId = cleanText(item?.publication_id, 160);
    const found = await query(`SELECT p.registro_id,p.cliente_id,p.data_publicacao,p.titulo,p.formato,p.responsavel_id,p.data,c.nome_cliente,c.responsavel_id AS client_responsible_id,
      vi.id AS identity_id,vi.version AS identity_version,${fingerprintSql('p')} AS fingerprint FROM publicacoes p JOIN clientes c ON c.registro_id=p.cliente_id
      LEFT JOIN studio_visual_identities vi ON vi.client_id=p.cliente_id AND vi.status='Ativa' WHERE p.registro_id=$1 LIMIT 1`, [publicationId]);
    const publication = found.rows[0];
    if (!publication || !psdFormat(publication.formato) || !publication.identity_id || !publication.data_publicacao) {
      skipped.push({publication_id:publicationId,reason:'Publicação não elegível: confira formato, data e identidade visual ativa.'}); continue;
    }
    let instructions;
    try { instructions=validateStudioContract(await resolveStudioTemplates(query,publication.identity_id,publication.formato,item?.instructions)); validateCloudLayout(instructions); }
    catch(e) { skipped.push({publication_id:publicationId,reason:e.message}); continue; }
    if(instructions.artboards.length!==(publication.formato.toLowerCase()==='carrossel'?Number(publication.data?.quantidade_slides||publication.data?.slide_count||4):1)) {
      skipped.push({publication_id:publicationId,reason:'Quantidade de pranchetas diferente da publicação.'}); continue;
    }
    instructions=prepareStudioArtboards(instructions,publication);
    const keys=studioPngKeys(instructions);
    if(keys.length){
      const {rows}=await query('SELECT key,sha256 FROM studio_png_assets WHERE client_id=$1 AND key=ANY($2::text[])',[publication.cliente_id,keys]);
      const versions=Object.fromEntries(rows.map(a=>[a.key,a.sha256]));
      const missing=keys.filter(name=>!Object.hasOwn(versions,name));
      if(missing.length){skipped.push({publication_id:publicationId,reason:'PNG não cadastrado neste cliente: '+missing.join(', ')});continue;}
      instructions.png_versions=versions;
    }
    const responsibleId = publication.data?.responsavel_arte_id || publication.responsavel_id || publication.client_responsible_id || '';
    if(!responsibleId || !(await query('SELECT 1 FROM colaboradores WHERE registro_id=$1',[responsibleId])).rows.length){
      skipped.push({publication_id:publicationId,reason:'Defina um responsável pela arte ou pelo cliente antes de gerar.'});continue;
    }
    const valid=await query(`SELECT id FROM studio_jobs WHERE publication_id=$1 AND status='PSD disponível' AND expires_at>now() AND publication_fingerprint=$2 LIMIT 1`,[publicationId,publication.fingerprint]);
    if(valid.rows[0]&&item.force_new_version!==true){skipped.push({publication_id:publicationId,job_id:valid.rows[0].id,reason:'PSD válido já disponível.'});continue;}
    const fonts=await studioFontReadiness(query,publication.cliente_id,requestedFontNames({instructions}));
    const unavailable=fonts.filter(f=>f.status==='missing'||f.status==='unlinked');
    if(unavailable.length){
      skipped.push({publication_id:publicationId,reason:'Fontes indisponíveis: '+unavailable.map(f=>f.postscript+(f.status==='missing'?' (envie à biblioteca)':' (vincule ao cliente)')).join(', ')+'.',fonts:unavailable});
      continue;
    }
    const latest = await query('SELECT COALESCE(MAX(output_version),0)::int AS version FROM studio_jobs WHERE publication_id=$1', [publicationId]);
    const outputVersion = Math.max(1, Number(latest.rows[0]?.version || 0) + 1);
    const dedupeKey = sha(`cloud:${publicationId}:${publication.identity_id}:${publication.identity_version}:${JSON.stringify(instructions)}`);
    const active = await query('SELECT id,status FROM studio_jobs WHERE dedupe_key=$1 AND status=ANY($2::text[]) LIMIT 1', [dedupeKey, ACTIVE_JOB_STATUSES]);
    if (active.rows[0]) { skipped.push({ publication_id: publicationId, job_id: active.rows[0].id, reason: 'Demanda equivalente já está ativa.' }); continue; }
    const id = `studio_job_${crypto.randomUUID()}`;
    const saved = await query(`INSERT INTO studio_jobs(id,publication_id,client_id,responsible_id,workstation_id,publication_date,title,format,artboard_count,
      identity_id,identity_version,contract_version,instructions,status,output_version,output_policy,dedupe_key,created_by,execution_mode,publication_fingerprint)
      VALUES($1,$2,$3,$4,NULL,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,'Aguardando geração',$13,'new_version',$14,$15,'cloud',$16) ON CONFLICT DO NOTHING RETURNING *`,
      [id, publicationId, publication.cliente_id, responsibleId, publication.data_publicacao, publication.titulo, publication.formato,
        instructions.artboards.length, publication.identity_id, publication.identity_version,instructions.contract_version,JSON.stringify(instructions),outputVersion,dedupeKey,actor,publication.fingerprint]);
    if(!saved.rows[0]){skipped.push({publication_id:publicationId,reason:'Já há uma geração concorrente. Consulte a fila.'});continue;}
    await query(`INSERT INTO studio_job_events(job_id,event_type,message,data) VALUES($1,'queued','Demanda adicionada à fila',$2::jsonb)`, [id, JSON.stringify({ actor })]);
    created.push(jobView(saved.rows[0]));
  }
  return { created, skipped, count: created.length };
}

async function retryJobs(query, ids, actor, createNewVersion = true) {
  const result = [];
  for (const id of [...new Set(asArray(ids).map(String).filter(Boolean))].slice(0, 50)) {
    const found = await query(`SELECT * FROM studio_jobs WHERE id=$1 LIMIT 1`, [id]);
    const old = found.rows[0];
    if (!old) throw new Error(`Demanda não encontrada: ${id}`);
    if(old.execution_mode==='cloud'){
      if(!['Erro na geração','Erro de upload','Arquivo expirado','Cancelado'].includes(old.status)&&!(old.expires_at&&new Date(old.expires_at)<new Date())) throw new Error('Demanda não pode ser reprocessada no estado atual.');
      const current=(await query(`SELECT ${fingerprintSql('p')} AS fingerprint FROM publicacoes p WHERE registro_id=$1`,[old.publication_id])).rows[0];
      if(current?.fingerprint!==old.publication_fingerprint) throw new Error('A publicação mudou. Envie instruções atualizadas.');
      const job=await enqueueStudioJobs(query,[{publication_id:old.publication_id,instructions:old.instructions,force_new_version:true}],actor);
      result.push(...job.created); continue;
    }
    if (old.status !== 'Erro na geração' && old.status !== 'Cancelado') throw new Error(`A demanda ${id} não pode ser reprocessada no status atual.`);
    const outputVersion = createNewVersion === false ? old.output_version : Number(old.output_version || 1) + 1;
    const newId = `studio_job_${crypto.randomUUID()}`;
    const dedupeKey = sha(`${old.publication_id}:${old.identity_id}:${old.identity_version}:${JSON.stringify(old.instructions)}:${outputVersion}:${newId}`);
    const saved = await query(`INSERT INTO studio_jobs(id,publication_id,client_id,responsible_id,workstation_id,publication_date,title,format,artboard_count,
      identity_id,identity_version,contract_version,instructions,status,output_version,output_policy,dedupe_key,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'Aguardando geração',$14,'new_version',$15,$16) RETURNING *`,
      [newId,old.publication_id,old.client_id,old.responsible_id,old.workstation_id,old.publication_date,old.title,old.format,old.artboard_count,
        old.identity_id,old.identity_version,old.contract_version,JSON.stringify(old.instructions),outputVersion,dedupeKey,actor]);
    await query(`INSERT INTO studio_job_events(job_id,event_type,message,data) VALUES($1,'retried','Reprocessamento solicitado',$2::jsonb)`, [newId, JSON.stringify({ source_job_id: id, actor })]);
    result.push(jobView(saved.rows[0]));
  }
  return result;
}

export async function callStudioMcpTool(query, name, args = {}, key = {}) {
  await ensureLemeStudioTables(query);
  if(name==='get_editorial_identity'){
    const row=(await query('SELECT content,updated_at FROM studio_editorial_identities WHERE client_id=$1',[cleanText(args.client_id,160)])).rows[0];
    return {handled:true,data:{client_id:args.client_id,identity:row?editorialView(row.content):null,updated_at:row?.updated_at||null}};
  }
  if(name==='record_editorial_learning'){
    const learning=cleanText(args.learning,2000);
    if(args.approved!==true||!learning) throw new Error('Informe um aprendizado aprovado explicitamente.');
    await query(`INSERT INTO studio_editorial_identities(client_id,content) VALUES($1,jsonb_build_object('aprendizados',$2::text))
      ON CONFLICT(client_id) DO UPDATE SET content=jsonb_set(studio_editorial_identities.content,'{aprendizados}',
       to_jsonb(right(concat_ws(E'\\n',studio_editorial_identities.content->>'aprendizados',$2),12000))),updated_at=now()`,[cleanText(args.client_id,160),learning]);
    return {handled:true,data:{saved:true,client_id:args.client_id}};
  }
  if (name === 'search_calendar_publications') {
    const start = dateOnly(args.start_date, 'start_date'); const end = dateOnly(args.end_date, 'end_date');
    const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
    if (days < 1 || days > 120) throw new Error('O período deve ter entre 1 e 120 dias.');
    const publications = await queryStudioPublications(query, args); return { handled: true, data: { publications, count: publications.length } };
  }
  if (name === 'list_visual_identities') { const identities = await listIdentities(query, args); return { handled: true, data: { identities, count: identities.length } }; }
  if (name === 'get_visual_identity') {
    const identity = await getIdentity(query, cleanText(args.client_id, 160),false,'',true);
    if (!identity) throw new Error('Identidade visual não encontrada.');
    const fonts=await query('SELECT postscript FROM studio_client_font_links WHERE client_id=$1 ORDER BY postscript',[identity.client_id]);
    return { handled: true, data: { identity:{...identity,installed_fonts:fonts.rows.map(f=>f.postscript),png_assets:await listStudioPngAssets(query,identity.client_id)} } };
  }
  if (name === 'list_visual_references') {
    const identity = await getIdentity(query, cleanText(args.client_id, 160), args.include_previews === true, cleanText(args.category, 80),true);
    if (!identity) throw new Error('Identidade visual não encontrada.');
    const usage = await templateUsage(query, identity.client_id);
    const references = identity.references.map(ref => ref.composition_metadata.layout_template ? { ...ref, when_to_use: ref.description, recent_use: usage.get(ref.id) || { posts: 0 } } : ref);
    return { handled: true, data: { client_id: identity.client_id, references, count: references.length } };
  }
  if (name === 'list_studio_workstations') { const workstations = await listWorkstations(query, { responsible_id: args.responsible_id, online_only: args.online_only === true }); return { handled: true, data: { workstations, count: workstations.length } }; }
  if (name === 'enqueue_psd_jobs') return { handled: true, data: await enqueueStudioJobs(query, args.jobs, `mcp:${key.id || 'unknown'}`) };
  if (name === 'get_psd_job_status') { const jobs = await listJobs(query, args); return { handled: true, data: { jobs, count: jobs.length } }; }
  if (name === 'retry_psd_jobs') { const jobs = await retryJobs(query, args.job_ids, `mcp:${key.id || 'unknown'}`, args.create_new_version !== false); return { handled: true, data: { jobs, count: jobs.length } }; }
  return { handled: false };
}

export function registerLemeStudio(app, deps) {
  const { query, pool, ok, fail, broadcastRealtime } = deps;

  const ready = () => ensureLemeStudioTables(query);
  async function executorAuth(req) {
    await ready();
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() || cleanText(req.headers['x-leme-studio-key'], 500);
    const stationId = cleanText(req.body?.workstation_id || req.query?.workstation_id || req.headers['x-leme-studio-workstation'], 160);
    if (!token || !stationId) return null;
    const found = await query('SELECT * FROM studio_workstations WHERE id=$1 AND token_hash=$2 LIMIT 1', [stationId, sha(token)]);
    return found.rows[0] || null;
  }
  const requireExecutor = handler => async (req, res) => {
    const station = await executorAuth(req);
    if (!station) return res.status(401).json({ ok: false, error: 'Estação ou chave inválida.' });
    req.studioStation = station; return handler(req, res);
  };

  app.get('/api/studio/overview', async (req, res) => {
    await ready();
    const filters = req.query || {};
    const [identities,jobs,cloud]=await Promise.all([listIdentities(query),listJobs(query,{...filters,cloud_only:true}),cloudOverview(query)]);
    res.json(ok({ identities, jobs, cloud, statuses: STUDIO_JOB_STATUSES, reference_categories: REFERENCE_CATEGORIES }));
  });
  app.get('/api/studio/visual-identities', async (req, res) => { await ready(); const identities = await listIdentities(query, req.query); res.json(ok({ identities })); });
  app.get('/api/studio/visual-identities/:clientId', async (req, res) => {
    await ready(); const identity = await getIdentity(query, req.params.clientId); if (!identity) fail('Identidade visual não encontrada.', 404); res.json(ok({ identity }));
  });
  app.put('/api/studio/visual-identities/:clientId', async (req, res) => {
    await ready();
    const clientId = cleanText(req.params.clientId, 160); const client = await query('SELECT registro_id FROM clientes WHERE registro_id=$1 LIMIT 1', [clientId]);
    if (!client.rows[0]) fail('Cliente não encontrado.', 404);
    const body = asObject(req.body); const current = await query('SELECT * FROM studio_visual_identities WHERE client_id=$1 LIMIT 1', [clientId]);
    const id = current.rows[0]?.id || `studio_identity_${crypto.randomUUID()}`;
    const version = current.rows[0] ? Number(current.rows[0].version || 1) + 1 : 1;
    await query(`INSERT INTO studio_visual_identities(id,client_id,version,status,primary_fonts,secondary_fonts,palette,gradients,typography,layout_rules,assets,
      visual_characteristics,language_preferences,text_instructions,composition_instructions,restrictions,created_by)
      VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13,$14,$15,$16,$17)
      ON CONFLICT(client_id) DO UPDATE SET version=$3,status=$4,primary_fonts=$5::jsonb,secondary_fonts=$6::jsonb,palette=$7::jsonb,gradients=$8::jsonb,
      typography=$9::jsonb,layout_rules=$10::jsonb,assets=$11::jsonb,visual_characteristics=$12,language_preferences=$13,text_instructions=$14,
      composition_instructions=$15,restrictions=$16,updated_at=now()`, [id,clientId,version,cleanText(body.status,40)||'Ativa',JSON.stringify(asArray(body.primary_fonts)),
        JSON.stringify(asArray(body.secondary_fonts)),JSON.stringify(asArray(body.palette)),JSON.stringify(asArray(body.gradients)),JSON.stringify(asObject(body.typography)),
        JSON.stringify(asObject(body.layout_rules)),JSON.stringify(asArray(body.assets)),cleanText(body.visual_characteristics),cleanText(body.language_preferences),
        cleanText(body.text_instructions),cleanText(body.composition_instructions),cleanText(body.restrictions),req.auth?.colaborador_id || req.auth?.usuario || 'sistema']);
    const identity = await getIdentity(query, clientId); broadcastRealtime('studio_visual_identities','updated',identity.id,{client_id:clientId}); res.json(ok({ identity }));
  });
  app.post('/api/studio/templates/:clientId',async(req,res)=>{
    await ready();
    const clientId=cleanText(req.params.clientId,160);
    const owner=(await query('SELECT responsavel_id AS owner_id FROM clientes WHERE registro_id=$1',[clientId])).rows[0];
    if(!owner||!canUse(req,owner))fail('Somente o responsável pelo cliente ou administrador pode importar modelos.',403);
    const body=asObject(req.body),category=cleanText(body.category,80);
    if(body.approved!==true)fail('Confirme a autorização para uso do modelo.');
    const raw=JSON.stringify(body.model??null);
    if(Buffer.byteLength(raw)>512*1024)fail('O modelo deve ter até 512 KB.');
    let template;try{template=parseStudioLayoutTemplate(body.model,category);}catch(e){fail('Modelo inválido: '+e.message);}
    const fileName=cleanText(body.file_name,200).split(/[/\\]/).pop()||'modelo.json';
    const refId='studio_ref_'+crypto.randomUUID();
    const tx=await pool.connect();
    let vi;
    try{
      await tx.query('BEGIN');
      await tx.query("SET LOCAL lock_timeout='5s'");
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('studio-client-fonts:'||$1::text,0))",[clientId]);
      await tx.query(`INSERT INTO studio_visual_identities(id,client_id,status,created_by) VALUES($1,$2,'Ativa',$3) ON CONFLICT(client_id) DO NOTHING`,['studio_identity_'+crypto.randomUUID(),clientId,req.auth.colaborador_id]);
      vi=(await tx.query('SELECT id,status FROM studio_visual_identities WHERE client_id=$1',[clientId])).rows[0];
      if(!vi||vi.status!=='Ativa')fail('Ative a identidade do cliente antes de importar modelos.',409);
      await tx.query(`INSERT INTO studio_visual_references(id,identity_id,category,name,mime_type,file_name,file_size,file_content,composition_metadata,mcp_approved)
        VALUES($1,$2,$3,$4,'application/json',$5,$6,$7,$8::jsonb,true)`,[refId,vi.id,category,fileName.replace(/\.json$/i,''),fileName,Buffer.byteLength(raw),Buffer.from(raw),JSON.stringify({layout_template:template})]);
      await linkTemplateFonts(tx.query.bind(tx),clientId,requestedFontNames({instructions:template}));
      await tx.query('COMMIT');
    }catch(e){await tx.query('ROLLBACK');throw e;}finally{tx.release();}
    broadcastRealtime('studio_visual_references','created',refId,{identity_id:vi.id});
    const identity=await getIdentity(query,clientId);
    const fonts=identity.references.find(r=>r.id===refId)?.required_fonts
      ||await studioFontReadiness(query,clientId,requestedFontNames({instructions:template}));
    res.status(201).json(ok({identity,missing_fonts:fonts.filter(f=>['missing','unlinked'].includes(f.status)).map(f=>f.postscript)}));
  });
  app.post('/api/studio/visual-identities/:identityId/references', async (req, res) => {
    await ready(); const identityId = cleanText(req.params.identityId, 160); const identity = await query('SELECT id FROM studio_visual_identities WHERE id=$1 LIMIT 1',[identityId]);
    if (!identity.rows[0]) fail('Identidade visual não encontrada.',404);
    const body=asObject(req.body); const category=cleanText(body.category,80); if(!REFERENCE_CATEGORIES.includes(category)) fail('Categoria de referência inválida.');
    const file=bufferFromBase64(body.file_base64); let fileMime=referenceMime(file); let metadata=asObject(body.composition_metadata);
    if(file&&/\.json$/i.test(cleanText(body.file_name,240))){
      const owner=(await query('SELECT c.responsavel_id AS owner_id FROM studio_visual_identities vi JOIN clientes c ON c.registro_id=vi.client_id WHERE vi.id=$1',[identityId])).rows[0];
      if(!owner||!canUse(req,owner))fail('Sem permissão para cadastrar modelos deste cliente.',403);
      if(file.length>512*1024)fail('O modelo JSON deve ter até 512 KB.');
      try{metadata={layout_template:parseStudioLayoutTemplate(JSON.parse(file.toString('utf8')),category)};}catch(e){fail('Modelo JSON inválido: '+e.message);}
      fileMime='application/json';
    }
    const preview=bufferFromBase64(body.preview_base64,3*1024*1024)||(['image/png','image/jpeg'].includes(fileMime)&&file.length<=3*1024*1024?file:null);
    const previewMime=referenceMime(preview);
    if((!file&&!preview)||(file&&!fileMime)||(preview&&!['image/png','image/jpeg'].includes(previewMime))) fail('Envie PNG, JPG, PSD ou modelo JSON; use somente PNG ou JPG na prévia.');
    const id=`studio_ref_${crypto.randomUUID()}`;
    const saved=await query(`INSERT INTO studio_visual_references(id,identity_id,category,name,description,mime_type,file_name,file_size,file_content,preview_mime_type,preview_content,composition_metadata,sort_order,mcp_approved)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14) RETURNING *,octet_length(preview_content) AS preview_size`,[id,identityId,category,cleanText(body.name,200)||cleanText(body.file_name,200),
        cleanText(body.description,2000),fileMime,cleanText(body.file_name,240),file?.length||0,file,previewMime,preview,
        JSON.stringify(metadata),Number(body.sort_order||0),body.mcp_approved===true]);
    broadcastRealtime('studio_visual_references','created',id,{identity_id:identityId}); res.status(201).json(ok({reference:referenceView(saved.rows[0])}));
  });
  async function checkTemplateOwner(req){
    const row=(await query(`SELECT r.mime_type,c.responsavel_id AS owner_id FROM studio_visual_references r JOIN studio_visual_identities vi ON vi.id=r.identity_id JOIN clientes c ON c.registro_id=vi.client_id WHERE r.id=$1`,[req.params.referenceId])).rows[0];
    if(row?.mime_type==='application/json'&&!canUse(req,row))fail('Sem permissão para alterar o modelo deste cliente.',403);
  }
  app.delete('/api/studio/references/:referenceId',async(req,res)=>{await ready();await checkTemplateOwner(req);const removed=await query('DELETE FROM studio_visual_references WHERE id=$1 RETURNING id',[req.params.referenceId]);if(!removed.rows[0])fail('Referência não encontrada.',404);res.json(ok({deleted:true,id:removed.rows[0].id}));});
  app.patch('/api/studio/references/:referenceId',async(req,res)=>{
    await checkTemplateOwner(req);
    const saved=await query('UPDATE studio_visual_references SET mcp_approved=$2 WHERE id=$1 RETURNING id',[req.params.referenceId,req.body?.mcp_approved===true]);
    if(!saved.rowCount)fail('Referência não encontrada.',404);
    res.json(ok());
  });
  app.get('/api/studio/references/:referenceId/:kind(file|preview)',async(req,res)=>{
    await ready();await checkTemplateOwner(req);const found=await query('SELECT file_content,mime_type,file_name,preview_content,preview_mime_type FROM studio_visual_references WHERE id=$1 LIMIT 1',[req.params.referenceId]);
    if(!found.rows[0])fail('Referência não encontrada.',404);const preview=req.params.kind==='preview';const content=preview?found.rows[0].preview_content:found.rows[0].file_content;
    const mime=referenceMime(content);
    if(!content||(preview&&!['image/png','image/jpeg'].includes(mime)))fail('Arquivo não disponível.',404);
    res.set('Cache-Control','private, no-store').type(preview?mime:'application/octet-stream');
    if(!preview)res.attachment((cleanText(found.rows[0].file_name,200).split(/[/\\]/).pop()||'referencia')).type('application/octet-stream');res.send(content);
  });
  app.get('/api/studio/workstations',async(req,res)=>{await ready();res.json(ok({workstations:await listWorkstations(query,req.query)}));});
  app.post('/api/studio/workstations',async(req,res)=>{
    await ready();const body=asObject(req.body);const collaboratorId=cleanText(body.collaborator_id,160);const collaborator=await query('SELECT registro_id FROM colaboradores WHERE registro_id=$1 LIMIT 1',[collaboratorId]);
    if(!collaborator.rows[0])fail('Colaborador não encontrado.',404);const id=`studio_pc_${crypto.randomUUID()}`;const token=crypto.randomBytes(32).toString('base64url');
    const saved=await query(`INSERT INTO studio_workstations(id,name,collaborator_id,token_hash,status,available,capabilities) VALUES($1,$2,$3,$4,'Offline',false,$5::jsonb) RETURNING *`,
      [id,cleanText(body.name,160)||'Nova estação',collaboratorId,sha(token),JSON.stringify(asObject(body.capabilities))]);
    res.status(201).json(ok({workstation:workstationView(saved.rows[0]),enrollment_token:token,warning:'Copie a chave agora. Ela não será exibida novamente.'}));
  });
  app.patch('/api/studio/workstations/:id',async(req,res)=>{
    await ready();const body=asObject(req.body);const saved=await query(`UPDATE studio_workstations SET name=COALESCE(NULLIF($2,''),name),collaborator_id=COALESCE(NULLIF($3,''),collaborator_id),
      available=COALESCE($4,available),status=COALESCE(NULLIF($5,''),status),updated_at=now() WHERE id=$1 RETURNING *`,[req.params.id,cleanText(body.name,160),cleanText(body.collaborator_id,160),
        Object.prototype.hasOwnProperty.call(body,'available')?body.available===true:null,cleanText(body.status,40)]);if(!saved.rows[0])fail('Estação não encontrada.',404);res.json(ok({workstation:workstationView(saved.rows[0])}));
  });
  app.get('/api/studio/jobs',async(req,res)=>{await ready();res.json(ok({jobs:await listJobs(query,req.query)}));});
  app.post('/api/studio/jobs',async(req,res)=>{await ready();const result=await enqueueStudioJobs(query,asArray(req.body?.jobs),req.auth?.colaborador_id||req.auth?.usuario||'sistema');broadcastRealtime('studio_jobs','queued','',{count:result.count});res.status(201).json(ok(result));});
  app.post('/api/studio/jobs/retry',async(req,res)=>{
    await ready();
    const ids=asArray(req.body?.job_ids).map(String).slice(0,50);
    const rows=(await query(`SELECT j.id,COALESCE(NULLIF(p.data->>'responsavel_arte_id',''),NULLIF(p.responsavel_id,''),c.responsavel_id) AS owner_id
      FROM studio_jobs j JOIN publicacoes p ON p.registro_id=j.publication_id JOIN clientes c ON c.registro_id=p.cliente_id WHERE j.id=ANY($1::text[])`,[ids])).rows;
    if(!ids.length||rows.length!==new Set(ids).size||rows.some(row=>!canUse(req,row)))fail('Sem permissão para reprocessar a demanda.',403);
    const jobs=await retryJobs(query,ids,req.auth.colaborador_id,req.body?.create_new_version!==false);
    if(!jobs.length)fail('Não foi possível enfileirar outra versão.',409);
    broadcastRealtime('studio_jobs','retried','',{count:jobs.length});res.json(ok({jobs,count:jobs.length}));
  });

  app.post('/api/studio/executor/register',requireExecutor(async(req,res)=>{
    const station=req.studioStation;const version=cleanText(req.body?.executor_version,80);const saved=await query(`UPDATE studio_workstations SET status='Online',available=true,executor_version=$2,
      capabilities=$3::jsonb,registered_at=COALESCE(registered_at,now()),last_seen_at=now(),updated_at=now() WHERE id=$1 RETURNING *`,[station.id,version,JSON.stringify(asObject(req.body?.capabilities))]);
    res.json(ok({workstation:workstationView(saved.rows[0]),contract_version:'1.0',heartbeat_seconds:45,lease_seconds:300}));
  }));
  app.post('/api/studio/executor/heartbeat',requireExecutor(async(req,res)=>{
    const available=req.body?.available!==false;await query(`UPDATE studio_workstations SET status='Online',available=$2,executor_version=COALESCE(NULLIF($3,''),executor_version),last_seen_at=now(),updated_at=now() WHERE id=$1`,
      [req.studioStation.id,available,cleanText(req.body?.executor_version,80)]);res.json(ok({server_time:new Date().toISOString(),next_heartbeat_seconds:45}));
  }));
  app.post('/api/studio/executor/jobs/reserve',requireExecutor(async(req,res)=>{
    const station=req.studioStation;if(!station.available) return res.json(ok({job:null,message:'Estação indisponível.'}));
    await query(`UPDATE studio_jobs SET status='Aguardando geração',locked_by='',lock_expires_at=NULL,error_message='Reserva expirada; devolvida à fila.',updated_at=now()
      WHERE execution_mode='local' AND status='Gerando PSD' AND lock_expires_at<now()`);
    const reserved=await query(`UPDATE studio_jobs SET status='Gerando PSD',locked_by=$1,lock_expires_at=now()+interval '5 minutes',started_at=COALESCE(started_at,now()),
      attempts=attempts+1,updated_at=now() WHERE id=(SELECT id FROM studio_jobs WHERE execution_mode='local' AND status IN ('Aguardando geração','Aguardando computador')
      AND (workstation_id IS NULL OR workstation_id=$1) AND (responsible_id='' OR responsible_id=$2) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[station.id,station.collaborator_id]);
    const job=reserved.rows[0];if(job)await query(`INSERT INTO studio_job_events(job_id,event_type,message,data) VALUES($1,'reserved','Demanda reservada pela estação',$2::jsonb)`,[job.id,JSON.stringify({workstation_id:station.id})]);
    res.json(ok({job:job?jobView(job):null,lease_seconds:300}));
  }));
  app.post('/api/studio/executor/jobs/:jobId/renew',requireExecutor(async(req,res)=>{
    const saved=await query(`UPDATE studio_jobs SET lock_expires_at=now()+interval '5 minutes',updated_at=now() WHERE id=$1 AND locked_by=$2 AND status='Gerando PSD' RETURNING id,lock_expires_at`,[req.params.jobId,req.studioStation.id]);
    if(!saved.rows[0])fail('Reserva não encontrada ou expirada.',409);res.json(ok(saved.rows[0]));
  }));
  app.post('/api/studio/executor/jobs/:jobId/progress',requireExecutor(async(req,res)=>{
    const progress=Math.min(99,Math.max(0,Number(req.body?.progress||0)));const saved=await query(`UPDATE studio_jobs SET progress=$3,lock_expires_at=now()+interval '5 minutes',updated_at=now()
      WHERE id=$1 AND locked_by=$2 AND status='Gerando PSD' RETURNING id,progress`,[req.params.jobId,req.studioStation.id,progress]);if(!saved.rows[0])fail('Reserva não encontrada.',409);res.json(ok(saved.rows[0]));
  }));
  app.post('/api/studio/executor/jobs/:jobId/complete',requireExecutor(async(req,res)=>{
    const name=cleanText(req.body?.generated_file_name,240);if(!name.toLowerCase().endsWith('.psd'))fail('Informe o nome do PSD gerado.');
    if(req.body?.existing_file_modified===true&&req.body?.created_new_version!==true)fail('O arquivo existente foi editado manualmente. Gere uma nova versão.',409);
    const saved=await query(`UPDATE studio_jobs SET status='PSD preparado',progress=100,generated_file_name=$3,generated_file_fingerprint=$4,error_message='',completed_at=now(),
      lock_expires_at=NULL,updated_at=now() WHERE id=$1 AND locked_by=$2 AND status='Gerando PSD' RETURNING *`,[req.params.jobId,req.studioStation.id,name,cleanText(req.body?.file_fingerprint,200)]);
    if(!saved.rows[0])fail('Reserva não encontrada.',409);await query(`INSERT INTO studio_job_events(job_id,event_type,message,data) VALUES($1,'completed','PSD preparado',$2::jsonb)`,[req.params.jobId,JSON.stringify({file:name})]);
    broadcastRealtime('studio_jobs','completed',req.params.jobId);res.json(ok({job:jobView(saved.rows[0])}));
  }));
  app.post('/api/studio/executor/jobs/:jobId/error',requireExecutor(async(req,res)=>{
    const message=cleanText(req.body?.error_message,4000)||'Erro não especificado';const saved=await query(`UPDATE studio_jobs SET status='Erro na geração',error_message=$3,lock_expires_at=NULL,updated_at=now()
      WHERE id=$1 AND locked_by=$2 AND status='Gerando PSD' RETURNING *`,[req.params.jobId,req.studioStation.id,message]);if(!saved.rows[0])fail('Reserva não encontrada.',409);
    await query(`INSERT INTO studio_job_events(job_id,event_type,message,data) VALUES($1,'error',$2,'{}'::jsonb)`,[req.params.jobId,message]);broadcastRealtime('studio_jobs','error',req.params.jobId);res.json(ok({job:jobView(saved.rows[0])}));
  }));
}
