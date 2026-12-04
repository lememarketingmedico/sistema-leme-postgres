import crypto from 'node:crypto';
import {ensureStudioPngAssets,listStudioPngAssets,parseStudioPng,studioPngKey,studioPngKeys} from './studio-png.js';
import {pipeline} from 'node:stream/promises';
import {writeStudioZip} from './studio-zip.js';
import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {maxFontBatch,maxClientFonts,parseStudioFont,studioFontView,requestedFontNames} from './studio-fonts.js';

export const CLOUD_ACTIVE = ['Aguardando geração','Gerando PSD','Enviando ao armazenamento'];
export const psdFormat = value => ['post único','carrossel'].includes(String(value).toLowerCase());
export const editorialFields = ['tom_de_voz','estilo','linguagem','legendas_aprovadas','carrosseis_aprovados','titulos','ganchos','texto_por_slide','estruturas','ctas','temas','correcoes','evitar','aprendizados','prompts'];
export const editorialView = value => Object.fromEntries(editorialFields.map(k => [k, typeof value?.[k] === 'string' ? value[k].slice(0,12000) : '']));
export function validateCloudLayout(contract){
  const boards=contract.artboards;
  if(requestedFontNames({instructions:contract}).length>30)throw Error('Use até 30 fontes diferentes por PSD.');
  if(studioPngKeys(contract).length>12)throw Error('Use até 12 PNGs diferentes por PSD.');
  const width=boards.reduce((n,b)=>n+b.width+64,-64),height=Math.max(...boards.map(b=>b.height));
  if(boards.length>12||width>30000||height>3000||width*height>18000000) throw Error('O PSD excede os limites de dimensão ou pranchetas.');
  let pixels=0,layers=0;
  for(const b of boards){
    pixels+=b.width*b.height;layers+=1;
    for(const e of b.image_layers||[]){
      if(e.x+e.width>b.width||e.y+e.height>b.height)throw Error('PNG fora da prancheta.');
      pixels+=e.width*e.height;layers++;
    }
    for(const e of [...b.graphic_elements,...b.photo_placeholders]){
      const w=e.w??e.width,h=e.h??e.height;
      if(![e.x,e.y,w,h].every(Number.isFinite)||e.x<0||e.y<0||w<1||h<1||e.x+w>b.width||e.y+h>b.height||!['rectangle','ellipse','line'].includes(e.type||'rectangle')) throw Error('Forma inválida ou fora da prancheta.');
      if(e.radius!=null&&((e.type||'rectangle')!=='rectangle'||!Number.isFinite(e.radius)||e.radius<0||e.radius>Math.min(w,h)/2))throw Error('Raio dos cantos inválido.');
      if(e.opacity!=null&&(!Number.isFinite(e.opacity)||e.opacity<0||e.opacity>1))throw Error('Opacidade da forma inválida.');
      if(e.blend_mode!=null&&!['normal','multiply'].includes(e.blend_mode))throw Error('Modo de mesclagem inválido.');
      pixels+=w*h;layers++;
    }
    for(const t of b.text_layers){
      if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(t.font_postscript)||t.size<8||t.size>400||!Number.isFinite(t.size)||!Number.isFinite(t.x)||!Number.isFinite(t.y)||t.x<0||t.y<0||t.x>=b.width||t.y>=b.height) throw Error('Informe a fonte PostScript e a posição/tamanho válidos para cada texto.');
      if(t.min_size!=null&&(!Number.isInteger(t.min_size)||t.min_size<8||t.min_size>t.size))throw Error('Tamanho mínimo da fonte inválido.');
      if(t.max_lines!=null&&(!Number.isInteger(t.max_lines)||t.max_lines<1||t.max_lines>40))throw Error('Limite de linhas inválido.');
      if(t.highlights.length>20||t.highlights.some(h=>typeof h?.text!=='string'||!h.text||!t.content.includes(h.text)||!/^#[\da-f]{6}$/i.test(h.color))) throw Error('Destaque inválido: indique texto presente na camada e cor em HEX.');
      layers++;pixels+=Math.min(b.width-t.x,t.max_width||t.width||b.width)*Math.min(b.height-t.y,t.height||b.height);
    }
  }
  if(layers>160||pixels>28000000) throw Error('A composição excede o orçamento de camadas ou memória.');
}
export const fingerprintSql = p => `md5(jsonb_build_array(${p}.cliente_id,${p}.titulo,${p}.formato,${p}.data_publicacao,${p}.data->>'tema',${p}.data->>'legenda',${p}.data->>'texto_carrossel',${p}.data->>'observacoes',${p}.data->>'quantidade_slides')::text)`;
export const effectiveStatusSql = (j,p) => `CASE WHEN ${j}.status='PSD disponível' AND ${j}.expires_at<=now() THEN 'Arquivo expirado' WHEN ${j}.status='PSD disponível' AND ${j}.publication_fingerprint<>${fingerprintSql(p)} THEN 'PSD desatualizado' ELSE ${j}.status END`;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_ATTEMPTS = 3;
let r2;
function storage() {
  if (process.env.R2_ENABLED !== 'true' || !['R2_ENDPOINT','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY'].every(k=>process.env[k])) return null;
  return r2 ||= new S3Client({endpoint:process.env.R2_ENDPOINT,region:process.env.R2_REGION||'auto',forcePathStyle:true,
    requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',
    credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY}});
}
const bucket = () => process.env.R2_BUCKET;
const PSD_DELETED='PSD excluído';
const removablePsd=j=>!!j.object_key&&['PSD disponível','Arquivo expirado','PSD desatualizado'].includes(j.status);
async function removePsdObject(key){
  const client=storage();
  if(!client)throw Error('Armazenamento indisponível.');
  try{await client.send(new DeleteObjectCommand({Bucket:bucket(),Key:key}),{abortSignal:AbortSignal.timeout(10000)});}
  catch(error){if(error.$metadata?.httpStatusCode!==404)throw error;}
}
const pathSegment = value => Buffer.from(String(value)).toString('base64url');
const safeName = s => String(s||'').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g,' ').trim();
const dayString = d => d instanceof Date ? d.toISOString().slice(0,10) : String(d).slice(0,10);
const fileName = j => `${safeName(j.client_name).slice(0,70)} - ${dayString(j.publication_date).split('-').reverse().join('-')} - ${safeName(j.title).slice(0,95)} - v${j.output_version}.psd`;
const ttl = () => Math.max(30,Math.min(300,Number(process.env.R2_DOWNLOAD_EXPIRY_SECONDS)||300));
const downloadHeader = name => "attachment; filename=\"publicacao.psd\"; filename*=UTF-8''"+encodeURIComponent(name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
function tokenMatches(header) {
  const expected = process.env.STUDIO_WORKER_TOKEN || '';
  const hash = v => crypto.createHash('sha256').update(v).digest();
  return expected.length >= 32 && crypto.timingSafeEqual(hash('Bearer '+expected), hash(String(header||'')));
}
export const canUse = (req, row) => req.auth?.type === 'session' && !!req.auth.colaborador_id &&
  (row.owner_id === req.auth.colaborador_id || String(process.env.STUDIO_ADMIN_COLLABORATOR_IDS||'').split(',').map(x=>x.trim()).includes(req.auth.colaborador_id));
const fileView = j => ({id:j.id,publication_id:j.publication_id,status:j.display_status||j.status,size:Number(j.file_bytes||0),
  version:j.output_version,artboards:j.artboard_count,created_at:j.completed_at,expires_at:j.expires_at,error:j.error_message||'',can_delete:removablePsd(j)});
export async function cloudOverview(query){
  return {...(await query(`SELECT
    (SELECT count(*)::int FROM studio_editorial_identities) AS editorial,
    COALESCE((SELECT last_seen_at>now()-interval '3 minutes' FROM studio_cloud_worker_state WHERE id=true),false) AS worker_online,
    count(*) FILTER(WHERE j.status='Aguardando geração')::int AS queued,
    count(*) FILTER(WHERE j.status IN ('Gerando PSD','Enviando ao armazenamento'))::int AS running,
    count(*) FILTER(WHERE ${effectiveStatusSql('j','p')}='PSD disponível')::int AS available,
    count(*) FILTER(WHERE j.status IN ('Erro na geração','Erro de upload'))::int AS failed,
    count(*) FILTER(WHERE j.status='PSD disponível' AND j.expires_at BETWEEN now() AND now()+interval '3 days')::int AS expiring,
    COALESCE(sum(j.file_bytes) FILTER(WHERE j.completed_at IS NOT NULL AND j.expires_at>now()),0) AS bytes
    FROM studio_jobs j JOIN publicacoes p ON p.registro_id=j.publication_id WHERE j.execution_mode='cloud'`)).rows[0],r2_configured:!!storage()};
}

export function registerStudioCloud(app,{query,pool,fail,ok,enqueue,deletePsdObject=removePsdObject}) {
  async function fontTransaction(clientId,run){
    const tx=await pool.connect();
    try{
      await tx.query('BEGIN');
      await tx.query("SET LOCAL lock_timeout='5s'");
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('studio-client-fonts:'||$1::text,0))",[clientId]);
      const result=await run(tx);
      await tx.query('COMMIT');
      return result;
    }catch(e){await tx.query('ROLLBACK');throw e;}
    finally{tx.release();}
  }
  async function fontsOwner(req,resource='suas fontes'){
    const owner=(await query('SELECT responsavel_id AS owner_id FROM clientes WHERE registro_id=$1',[req.params.clientId])).rows[0];
    if(!owner||!canUse(req,owner))fail('Somente o responsável por este cliente ou administrador do Studio pode gerenciar '+resource+'.',403);
  }
  app.get('/api/studio/client-pngs/:clientId',async(req,res)=>{
    await fontsOwner(req,'seus elementos PNG');
    await ensureStudioPngAssets(query);
    res.set('Cache-Control','no-store').json(ok({assets:await listStudioPngAssets(query,req.params.clientId)}));
  });
  app.post('/api/studio/client-pngs/:clientId',async(req,res)=>{
    await fontsOwner(req,'seus elementos PNG');
    await ensureStudioPngAssets(query);
    const key=req.body?.key;
    if(typeof key!=='string'||!studioPngKey.test(key))fail('Use uma chave com letras minúsculas, números e hífens.');
    let a;try{a=parseStudioPng(req.body?.data);}catch(error){fail(error.message);}
    const name=String(req.body?.file_name||key+'.png').split(/[/\\]/).pop().slice(0,120);
    await fontTransaction(req.params.clientId,async tx=>{
      const count=(await tx.query('SELECT count(*)::int AS n FROM studio_png_assets WHERE client_id=$1 AND key<>$2',[req.params.clientId,key])).rows[0].n;
      if(count>=40)fail('Limite de 40 PNGs por cliente.',409);
      const saved=await tx.query(`INSERT INTO studio_png_assets(client_id,key,file_name,content,width,height,sha256)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(client_id,key) DO UPDATE
        SET file_name=EXCLUDED.file_name,content=EXCLUDED.content,width=EXCLUDED.width,height=EXCLUDED.height,sha256=EXCLUDED.sha256,updated_at=now()
        WHERE $8 OR studio_png_assets.sha256=EXCLUDED.sha256 RETURNING key`,
        [req.params.clientId,key,name,a.bytes,a.width,a.height,a.sha256,req.body?.replace===true]);
      if(!saved.rows.length)fail('Essa chave já existe. Marque a opção de substituir para trocar a imagem.',409);
    });
    res.status(201).json(ok({assets:await listStudioPngAssets(query,req.params.clientId)}));
  });
  app.get('/api/studio/client-fonts/:clientId',async(req,res)=>{
    await fontsOwner(req);
    const {rows}=await query(`SELECT l.postscript,l.extension,octet_length(l.content) AS bytes,
      EXISTS(SELECT 1 FROM studio_client_font_links f WHERE f.client_id=$1 AND f.postscript=l.postscript) AS selected
      FROM studio_font_library l ORDER BY l.postscript`,[req.params.clientId]);
    res.json(ok({fonts:rows.map(f=>({...studioFontView(f),selected:f.selected}))}));
  });
  app.put('/api/studio/client-fonts/:clientId',async(req,res)=>{
    await fontsOwner(req);
    const keys=req.body?.postscript_names;
    if(!Array.isArray(keys)||keys.length>maxClientFonts||keys.some(k=>typeof k!=='string'||k.length>63)||new Set(keys).size!==keys.length)fail('Selecione até 30 fontes da biblioteca.');
    const id=req.params.clientId;
    await fontTransaction(id,async tx=>{
      const {rows}=await tx.query('SELECT postscript FROM studio_font_library WHERE postscript=ANY($1::text[])',[keys]);
      if(rows.length!==keys.length)fail('Alguma fonte selecionada não está na biblioteca.',409);
      await tx.query('DELETE FROM studio_client_font_links WHERE client_id=$1 AND NOT (postscript=ANY($2::text[]))',[id,keys]);
      await tx.query('INSERT INTO studio_client_font_links(client_id,postscript) SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING',[id,keys]);
    });
    res.json(ok({count:keys.length}));
  });
  app.post('/api/studio/client-fonts/:clientId',async(req,res)=>{
    await fontsOwner(req);
    if(req.body?.licensed!==true)fail('Confirme a autorização para usar estas fontes no servidor.');
    const entries=req.body?.files;
    if(!Array.isArray(entries)||!entries.length||entries.length>maxFontBatch)fail('Selecione de 1 a 6 fontes por envio.');
    let files;
    try{files=entries.map(parseStudioFont);}catch(e){fail(e.message);}
    const keys=files.map(f=>f.postscript);
    if(new Set(keys).size!==keys.length)fail('Há dois arquivos com o mesmo nome PostScript no lote.');
    const id=req.params.clientId;
    const fonts=await fontTransaction(id,async tx=>{
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('studio-shared-fonts',0))");
      const quota=await tx.query('SELECT count(*)::int AS n FROM studio_client_font_links WHERE client_id=$1 AND NOT(postscript=ANY($2::text[]))',[id,keys]);
      if(quota.rows[0].n+keys.length>maxClientFonts)fail('Limite de 30 fontes por cliente.',409);
      const total=(await tx.query('SELECT count(*)::int AS n FROM studio_font_library WHERE NOT(postscript=ANY($1::text[]))',[keys])).rows[0].n;
      if(total+keys.length>600)fail('A biblioteca atingiu o limite de 600 fontes.',409);
      const stored=[];
      for(const f of files){
        const {rows}=await tx.query(`INSERT INTO studio_font_library(postscript,extension,content,added_by) VALUES($1,$2,$3,$4)
          ON CONFLICT(postscript) DO UPDATE SET postscript=EXCLUDED.postscript WHERE studio_font_library.content=EXCLUDED.content
          RETURNING postscript,extension,octet_length(content) AS bytes`,[f.postscript,f.extension,f.data,req.auth.colaborador_id]);
        if(!rows.length)fail(`Já existe outro arquivo chamado ${f.postscript}. Selecione o que está na biblioteca; nada foi substituído.`,409);
        stored.push(studioFontView(rows[0]));
      }
      await tx.query('INSERT INTO studio_client_font_links(client_id,postscript) SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING',[id,keys]);
      return stored;
    });
    res.json(ok({fonts}));
  });
  app.get('/api/studio/editorial/:clientId',async(req,res)=>{
    const row=(await query('SELECT content FROM studio_editorial_identities WHERE client_id=$1',[req.params.clientId])).rows[0];
    res.json(ok({identity:editorialView(row?.content)}));
  });
  app.put('/api/studio/editorial/:clientId',async(req,res)=>{
    const owner=(await query('SELECT responsavel_id AS owner_id FROM clientes WHERE registro_id=$1',[req.params.clientId])).rows[0];
    if(!owner||!canUse(req,owner)) fail('Sem permissão para editar esta identidade.',403);
    const identity=editorialView(req.body?.identity);
    await query(`INSERT INTO studio_editorial_identities(client_id,content) VALUES($1,$2)
      ON CONFLICT(client_id) DO UPDATE SET content=EXCLUDED.content,updated_at=now()`,[req.params.clientId,identity]);
    res.json(ok({identity}));
  });
  const worker = fn => async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(!tokenMatches(req.headers.authorization)) fail('Gerador não autorizado.',401);
    return fn(req,res);
  };
  const readJob = async(id,publication=false,preferAvailable=false) => (await query(`SELECT j.*,c.nome_cliente AS client_name,
    COALESCE(NULLIF(p.data->>'responsavel_arte_id',''),NULLIF(p.responsavel_id,''),c.responsavel_id) AS owner_id,
    ${effectiveStatusSql('j','p')} AS display_status FROM studio_jobs j JOIN publicacoes p ON p.registro_id=j.publication_id
    JOIN clientes c ON c.registro_id=p.cliente_id WHERE j.execution_mode='cloud' AND ${publication?'j.publication_id':'j.id'}=$1
    ORDER BY ${preferAvailable ? `CASE WHEN ${effectiveStatusSql('j','p')}='PSD disponível' THEN 0 ELSE 1 END, ` : ''}j.output_version DESC LIMIT 1`,[id])).rows[0];
  const uploaded = async j => {
    try { return await storage().send(new HeadObjectCommand({Bucket:bucket(),Key:j.object_key}),{abortSignal:AbortSignal.timeout(10000)}); }
    catch(e) {
      if(e.$metadata?.httpStatusCode===404) return null;
      fail('Não foi possível confirmar o arquivo no armazenamento.',503);
    }
  };
  app.post('/api/studio/cloud-worker/reserve',worker(async(req,res)=>{
    if(!storage()) fail('Armazenamento indisponível.',503);
    await query(`INSERT INTO studio_cloud_worker_state(id,last_seen_at) VALUES(true,now()) ON CONFLICT(id) DO UPDATE SET last_seen_at=now()`);
    await query(`UPDATE studio_jobs SET status=CASE WHEN attempts>=$1 THEN 'Erro na geração' ELSE 'Aguardando geração' END,
      locked_by='',lock_expires_at=NULL,error_message='A geração excedeu o prazo.' WHERE execution_mode='cloud'
      AND status IN ('Gerando PSD','Enviando ao armazenamento') AND lock_expires_at<=now()`,[MAX_ATTEMPTS]);
    const lease=crypto.randomUUID();
    const {rows}=await query(`WITH guard AS MATERIALIZED (SELECT pg_try_advisory_xact_lock(137908) AS locked),
      next AS (SELECT id FROM studio_jobs WHERE execution_mode='cloud' AND status='Aguardando geração' AND (SELECT locked FROM guard)
        AND ($2 OR NOT (instructions ? 'png_versions'))
        AND NOT EXISTS(SELECT 1 FROM studio_jobs WHERE execution_mode='cloud' AND status IN ('Gerando PSD','Enviando ao armazenamento'))
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE studio_jobs SET status='Gerando PSD', locked_by=$1,lock_expires_at=now()+interval '5 minutes',attempts=attempts+1,
        started_at=now(),error_message='',updated_at=now() WHERE id IN (SELECT id FROM next) RETURNING id,instructions`,[lease,req.body?.png_layers===true]).catch(e=>{if(e.code==='23505')return {rows:[]};throw e;});
    res.json(ok({job:rows[0]?{...rows[0],lease}:null}));
  }));
  const claim = async(req,states)=>{
    const j=(await query(`SELECT * FROM studio_jobs WHERE id=$1 AND execution_mode='cloud' AND locked_by=$2
      AND lock_expires_at>now() AND status=ANY($3::text[])`,[req.params.id,String(req.body?.lease||''),states])).rows[0];
    if(!j) fail('Reserva inválida ou expirada.',409);
    return j;
  };
  app.post('/api/studio/cloud-worker/:id/fonts',worker(async(req,res)=>{
    const j=await claim(req,['Gerando PSD']);
    const names=requestedFontNames(j);
    const index=Number(req.body?.index);
    if(!Number.isInteger(index)||index<0||index>=names.length)fail('Índice inválido.');
    const {rows}=await query(`SELECT l.postscript,l.extension,l.content FROM studio_font_library l
      JOIN studio_client_font_links f ON f.postscript=l.postscript WHERE f.client_id=$1 AND l.postscript=$2`,[j.client_id,names[index]]);
    const font=rows[0];
    res.json(ok({font:font?{postscript:font.postscript,extension:font.extension,data:Buffer.from(font.content).toString('base64')}:null}));
  }));
  app.post('/api/studio/cloud-worker/:id/png',worker(async(req,res)=>{
    const j=await claim(req,['Gerando PSD']),key=req.body?.key;
    const assets=j.instructions?.png_versions||{};
    if(typeof key!=='string'||!studioPngKey.test(key)||!Object.hasOwn(assets,key))fail('PNG não pertence à demanda.',404);
    const {rows}=await query('SELECT content FROM studio_png_assets WHERE client_id=$1 AND key=$2 AND sha256=$3',[j.client_id,key,assets[key]]);
    if(!rows[0])fail('PNG alterado após o envio da demanda. Gere uma nova versão.',409);
    res.json(ok({key,data:Buffer.from(rows[0].content).toString('base64')}));
  }));
  app.post('/api/studio/cloud-worker/:id/upload',worker(async(req,res)=>{
    const j=await claim(req,['Gerando PSD']);
    const bytes=req.body?.bytes; const digest=String(req.body?.sha256||'');
    if(!Number.isSafeInteger(bytes)||bytes<26||bytes>MAX_BYTES||!/^[a-f0-9]{64}$/.test(digest)) fail('Metadados do PSD inválidos.');
    const prefix=(process.env.R2_PSD_PREFIX||'psds/').replace(/\/+$/,'')+'/';
    const key=`${prefix}${pathSegment(j.client_id)}/${dayString(j.publication_date).slice(0,7).replace('-','/')}/${pathSegment(j.publication_id)}/v${j.output_version}-${j.locked_by}.psd`;
    const command=new PutObjectCommand({Bucket:bucket(),Key:key,ContentLength:bytes,IfNoneMatch:'*',Metadata:{sha256:digest}});
    const headers=new Set(['content-length','if-none-match','x-amz-meta-sha256']);
    const url=await getSignedUrl(storage(),command,{expiresIn:120,signableHeaders:headers,unhoistableHeaders:new Set(['x-amz-meta-sha256'])});
    if(!(await query(`UPDATE studio_jobs SET status='Enviando ao armazenamento',object_key=$3,file_bytes=$4,generated_file_fingerprint=$5,updated_at=now()
      WHERE id=$1 AND locked_by=$2 AND lock_expires_at>now() AND status='Gerando PSD'`,[j.id,j.locked_by,key,bytes,digest])).rowCount) fail('Reserva expirada.',409);
    res.json(ok({url,headers:{'Content-Length':String(bytes),'If-None-Match':'*','x-amz-meta-sha256':digest}}));
  }));
  app.post('/api/studio/cloud-worker/:id/complete',worker(async(req,res)=>{
    const j=await claim(req,['Enviando ao armazenamento']);
    const head=await uploaded(j);
    if(!head || Number(head.ContentLength)!==Number(j.file_bytes) || head.Metadata?.sha256!==j.generated_file_fingerprint) fail('Objeto ausente ou divergente.',409);
    const full=await readJob(j.id);
    const filename=fileName(full);
    const days=Math.max(1,Math.min(30,Number(process.env.R2_RETENTION_DAYS)||30));
    if(!(await query(`UPDATE studio_jobs SET status='PSD disponível',progress=100,generated_file_name=$3,completed_at=now(),error_message='',
      updated_at=now(),expires_at=now()+$4::int*interval '1 day',locked_by='',lock_expires_at=NULL WHERE id=$1 AND locked_by=$2 AND lock_expires_at>now()
      AND status='Enviando ao armazenamento'`,[j.id,j.locked_by,filename,days])).rowCount) fail('Reserva expirada.',409);
    res.json(ok());
  }));
  app.post('/api/studio/cloud-worker/:id/error',worker(async(req,res)=>{
    const j=await claim(req,['Gerando PSD','Enviando ao armazenamento']);
    const uploading=j.status==='Enviando ao armazenamento';
    const safeErrors={'font':'Fonte indisponível no gerador.','png':'PNG inválido, indisponível ou alterado após envio. Confira os PNGs do cliente e gere uma nova versão.','layout':'O texto ou elemento não cabe na prancheta.','contract':'O contrato contém uma composição não suportada.','timeout':'O gerador excedeu o prazo.'};
    const code=req.body?.code,d=req.body?.detail,b=Number.isInteger(d?.board)?j.instructions?.artboards?.[d.board]:null;
    const t=Number.isInteger(d?.layer)?b?.text_layers?.[d.layer]:null;
    const label=t?` Prancheta ${d.board+1}, camada “${t.name}”.`:'';
    const diagnosis=code==='font'&&t?` Fonte: ${t.font_postscript}. O arquivo não foi recebido ou registrado; verifique o vínculo e o arquivo OTF/TTF.`
      :code==='layout'&&t?` Caixa: ${t.max_width||t.width||b.width-t.x} × ${t.height||b.height-t.y}px; tamanho mínimo: ${t.min_size??8}px.`:'';
    const error=uploading?'Falha ao enviar ou confirmar o arquivo no R2.':(safeErrors[code]||'Falha ao gerar o PSD.')+label+diagnosis;
    const status=uploading?(j.attempts<MAX_ATTEMPTS?'Aguardando geração':'Erro de upload'):'Erro na geração';
    await query(`UPDATE studio_jobs SET status=$3,error_message=$4,locked_by='',lock_expires_at=NULL,updated_at=now()
      WHERE id=$1 AND locked_by=$2 AND lock_expires_at>now()`,[j.id,j.locked_by,status,error]);
    res.json(ok());
  }));

  const archiveOwner = "COALESCE(NULLIF(p.data->>'responsavel_arte_id',''),NULLIF(p.responsavel_id,''),c.responsavel_id)";
  async function archiveRows(req){
    if(req.auth?.type!=='session'||!req.auth.colaborador_id)fail('Sessão obrigatória.',401);
    const month=String(req.query.month||'');
    if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))fail('Informe o mês no formato AAAA-MM.');
    const admin=String(process.env.STUDIO_ADMIN_COLLABORATOR_IDS||'').split(',').map(x=>x.trim()).includes(req.auth.colaborador_id);
    const {rows}=await query(`SELECT j.id,p.registro_id AS publication_id,j.output_version,j.file_bytes,j.expires_at,j.artboard_count,j.error_message,j.generated_file_name,j.object_key,j.status,p.formato AS format,
      p.cliente_id AS client_id,p.data_publicacao AS publication_date,p.titulo AS title,c.nome_cliente AS client_name,
      ${archiveOwner} AS owner_id,c.responsavel_id AS client_responsible_id,r.nome AS client_responsible_name,${effectiveStatusSql('j','p')} AS display_status
      FROM publicacoes p JOIN clientes c ON c.registro_id=p.cliente_id
      LEFT JOIN studio_jobs j ON j.publication_id=p.registro_id AND j.execution_mode='cloud'
      LEFT JOIN colaboradores r ON r.registro_id=c.responsavel_id
      WHERE lower(p.formato) IN ('post único','carrossel') AND p.data_publicacao>=($1||'-01')::date AND p.data_publicacao<($1||'-01')::date+interval '1 month'
      AND ($2='' OR p.cliente_id=$2) AND ($3='' OR c.responsavel_id=$3) AND ($4 OR ${archiveOwner}=$5)
      ORDER BY p.data_publicacao,p.registro_id,j.output_version DESC LIMIT 5001`,
      [month,String(req.query.client_id||''),String(req.query.responsible_id||''),admin,req.auth.colaborador_id]);
    if(rows.length>5000)fail('Muitas versões neste mês. Filtre por cliente ou responsável.',400);
    return rows.filter(r=>canUse(req,r));
  }
  function archiveGroups(rows){
    const grouped=new Map();
    for(const j of rows){
      if(!grouped.has(j.publication_id))grouped.set(j.publication_id,[]);
      grouped.get(j.publication_id).push(j);
    }
    return [...grouped.values()].map(rows=>({latest:rows[0],ready:rows.find(j=>j.display_status==='PSD disponível'),versions:rows.filter(j=>j.id)}));
  }
  app.get('/api/studio/archive',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const groups=archiveGroups(await archiveRows(req));
    const view=j=>({...fileView(j),status:j.id?j.display_status:'Sem PSD',format:j.format,title:j.title,client_id:j.client_id,client_name:j.client_name,responsible_id:j.client_responsible_id,responsible_name:j.client_responsible_name,publication_date:dayString(j.publication_date)});
    res.json(ok({publications:groups.map(g=>({latest:view(g.latest),ready:g.ready?view(g.ready):null,versions:g.versions.map(view)}))}));
  });
  app.get('/api/studio/archive/zip',async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(!req.query.client_id)fail('Selecione um cliente.');
    if(!storage())fail('Armazenamento indisponível.',503);
    const jobs=archiveGroups(await archiveRows(req)).map(g=>g.ready).filter(Boolean);
    if(!jobs.length)fail('Nenhum PSD disponível neste mês.',404);
    if(jobs.length>200||jobs.reduce((n,j)=>n+Number(j.file_bytes),0)>512*1024*1024)fail('O mês excede 200 arquivos ou 512 MB. Baixe os PSDs individualmente.',413);
    const used=new Set();
    const part=(s,fallback)=>safeName(s).replace(/^\.+|\.+$/g,'').slice(0,180)||fallback;
    const entries=[];
    for(const j of jobs){
      const head=await uploaded(j);
      const size=Number(j.file_bytes);
      if(!head||Number(head.ContentLength)!==size||!Number.isSafeInteger(size)||size<26)fail('Um PSD não está mais disponível. Atualize ou regenere antes de baixar o mês.',409);
      const [year,month,day]=dayString(j.publication_date).split('-');
      const folder=part(j.client_name,'Cliente')+'/'+year+'/'+month+'/'+day+'-'+month+'/';
      const name=part(j.generated_file_name,'publicacao.psd');
      let path=folder+name,counter=2;while(used.has(path.toLowerCase()))path=folder+name.replace(/\.psd$/i,'')+' ('+counter+++').psd';
      used.add(path.toLowerCase());entries.push({path,size,key:j.object_key});
    }
    const archiveName=part(jobs[0].client_name,'Cliente')+' - '+req.query.month+'.zip';
    res.set('Content-Type','application/zip');
    res.set('Content-Disposition',"attachment; filename=\"psds.zip\"; filename*=UTF-8''"+encodeURIComponent(archiveName).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)));
    const abort=new AbortController();res.on('close',()=>abort.abort());
    try{
      await writeStudioZip(res,entries,async entry=>(await storage().send(new GetObjectCommand({Bucket:bucket(),Key:entry.key}),{abortSignal:abort.signal})).Body,abort.signal);
      res.end();
    }catch(e){if(res.headersSent)res.destroy();else throw e;}
  });

  app.post('/api/studio/psd-status',async(req,res)=>{
    if(req.auth?.type!=='session') fail('Sessão obrigatória.',401);
    res.set('Cache-Control','no-store');
    const ids=Array.isArray(req.body?.ids)?req.body.ids.filter(v=>typeof v==='string'&&v.length<=160).slice(0,200):[];
    const {rows}=await query(`SELECT DISTINCT ON (j.publication_id) j.id,j.publication_id,j.status,j.output_version,j.file_bytes,j.artboard_count,j.expires_at,j.completed_at,j.error_message,j.object_key,
      COALESCE(NULLIF(p.data->>'responsavel_arte_id',''),NULLIF(p.responsavel_id,''),c.responsavel_id) AS owner_id,
      ${effectiveStatusSql('j','p')} AS display_status FROM studio_jobs j JOIN publicacoes p ON p.registro_id=j.publication_id
      JOIN clientes c ON c.registro_id=p.cliente_id WHERE j.execution_mode='cloud' AND j.publication_id=ANY($1::text[])
      ORDER BY j.publication_id,CASE WHEN ${effectiveStatusSql('j','p')}='PSD disponível' THEN 0 ELSE 1 END,j.output_version DESC`,[ids]);
    res.json(ok({files:rows.filter(j=>canUse(req,j)).map(fileView)}));
  });
  app.delete('/api/studio/publications/:id/psds/:jobId',async(req,res)=>{
    if(req.auth?.type!=='session'||!req.auth.colaborador_id)fail('Sessão obrigatória.',401);
    const tx=await pool.connect();
    try{
      await tx.query('BEGIN');
      await tx.query("SET LOCAL lock_timeout='5s'");
      const {rows}=await tx.query(`SELECT j.id,j.status,j.object_key,j.output_version,
        COALESCE(NULLIF(p.data->>'responsavel_arte_id',''),NULLIF(p.responsavel_id,''),c.responsavel_id) AS owner_id
        FROM studio_jobs j JOIN publicacoes p ON p.registro_id=j.publication_id JOIN clientes c ON c.registro_id=p.cliente_id
        WHERE j.id=$1 AND j.publication_id=$2 AND j.execution_mode='cloud' FOR UPDATE OF j`,[req.params.jobId,req.params.id]);
      const j=rows[0];
      if(!j||!canUse(req,j))fail('PSD não encontrado para este usuário.',404);
      if(j.status!==PSD_DELETED){
        if(!removablePsd(j))fail('A versão selecionada não contém um PSD que possa ser excluído.',409);
        await tx.query(`UPDATE studio_jobs SET status=$2,object_key='',file_bytes=0,generated_file_name='',
          generated_file_fingerprint='',expires_at=NULL,error_message='',updated_at=now() WHERE id=$1`,[j.id,PSD_DELETED]);
        await tx.query(`INSERT INTO studio_job_events(job_id,event_type,message,data)
          VALUES($1,'psd_deleted','Arquivo PSD excluído',$2::jsonb)`,[j.id,JSON.stringify({actor:req.auth.colaborador_id,version:j.output_version})]);
        try{await deletePsdObject(j.object_key);}catch{fail('Não foi possível excluir o PSD do armazenamento. Tente novamente.',503);}
      }
      await tx.query('COMMIT');
      res.set('Cache-Control','private, no-store').json(ok({id:j.id,status:PSD_DELETED}));
    }catch(error){await tx.query('ROLLBACK');throw error;}
    finally{tx.release();}
  });
  app.post('/api/studio/publications/:id/download',async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    const j=await readJob(req.body?.job_id||req.params.id,!req.body?.job_id,!req.body?.job_id);
    if(!j||j.publication_id!==req.params.id||!canUse(req,j)) fail('PSD não encontrado para este usuário.',404);
    if(j.display_status!=='PSD disponível') fail(j.display_status,409);
    if(!storage()) fail('Armazenamento indisponível.',503);
    const head=await uploaded(j);
    if(!head||Number(head.ContentLength)!==Number(j.file_bytes)) {
      await query("UPDATE studio_jobs SET status='Arquivo expirado' WHERE id=$1 AND status='PSD disponível'",[j.id]);
      fail('Arquivo expirado. Gere uma nova versão.',410);
    }
    const abort=new AbortController();res.on('close',()=>abort.abort());
    let object;
    try{object=await storage().send(new GetObjectCommand({Bucket:bucket(),Key:j.object_key}),{abortSignal:AbortSignal.any([abort.signal,AbortSignal.timeout(120000)])});}
    catch{fail('Não foi possível ler o PSD no armazenamento.',503);}
    if(!object.Body||Number(object.ContentLength)!==Number(j.file_bytes)){object.Body?.destroy();fail('O arquivo armazenado está incompleto.',503);}
    res.set({'Content-Type':'image/vnd.adobe.photoshop','Content-Length':String(j.file_bytes),'Content-Disposition':downloadHeader(j.generated_file_name)});
    try{await pipeline(object.Body,res,{signal:abort.signal});}
    catch{if(!res.destroyed)res.destroy();}
  });
  app.post('/api/studio/publications/:id/regenerate',async(req,res)=>{
    const jobId=req.body?.job_id;
    const j=await readJob(jobId||req.params.id,!jobId);
    if(!j||j.publication_id!==req.params.id||!canUse(req,j)) fail('PSD não encontrado para este usuário.',404);
    if(!['Arquivo expirado','Erro na geração','Erro de upload',PSD_DELETED].includes(j.display_status)) fail('Use o projeto do cliente para gerar instruções atualizadas.',409);
    const current=(await query(`SELECT ${fingerprintSql('p')} AS fingerprint FROM publicacoes p WHERE registro_id=$1`,[j.publication_id])).rows[0];
    if(current?.fingerprint!==j.publication_fingerprint) fail('O conteúdo mudou. Gere instruções atualizadas no ChatGPT.',409);
    const result=await enqueue(query,[{publication_id:j.publication_id,instructions:j.instructions,force_new_version:true}],req.auth.colaborador_id);
    if(!result.count)fail(result.skipped?.[0]?.reason||'Não foi possível gerar uma nova versão.',409);
    res.json(ok(result));
  });
}
