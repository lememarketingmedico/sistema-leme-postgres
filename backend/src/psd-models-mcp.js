import crypto from 'node:crypto';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { canUse } from './studio-cloud.js';
import { linkTemplateFonts, maxFontBytes, parseStudioFont, requestedFontNames, studioFontReadiness } from './studio-fonts.js';
import { ensureLemeStudioTables, parseStudioLayoutTemplate, templateUsage } from './leme-studio.js';
import { listStudioPngAssets, parseStudioPng, studioPngKey, studioPngKeys, studioPngLimit } from './studio-png.js';

// MCP dos modelos de PSD: a pessoa manda o PSD na conversa e o Claude cadastra, ajusta e exclui os modelos.
export const PSD_CATEGORIES = ['Post único', 'Carrossel', 'Capa de carrossel', 'Slide de desenvolvimento', 'Slide de destaque', 'Slide de fechamento'];
const TOOLS_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../studio-worker/model-tools.cjs');
const LIMITS = { psd: 60 * 1024 * 1024, png: studioPngLimit, font: maxFontBytes };
const UPLOAD_MINUTES = 20, PSD_DAYS = 30;
const hash = value => crypto.createHash('sha256').update(String(value || '')).digest('hex');
const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const stop = message => { throw new Error(message); };

export const PSD_INSTRUCTIONS = `Modelos de PSD do LEME Studio, da agência LEME (marketing médico, Brasil). Fale em português simples.
A pessoa manda um PSD pronto e você cria o modelo: o ChatGPT depois escreve só os textos e o gerador monta o PSD editável.
Passo a passo:
1. list_clients para achar o cliente e list_models para ver o que já existe. Leia get_model_guide antes de montar o primeiro modelo da conversa.
2. create_upload_link e envie o arquivo do computador com um PUT (ex.: curl -T arquivo.psd "URL"). Um PSD que já está no Studio é lido direto pelo id.
3. read_psd mostra a arte, as camadas, os textos e os avisos. Use essas medidas; não invente posições.
4. export_psd_images transforma em PNG o que não é texto nem forma simples (logo, textura, ícones). Fotos trocadas a cada post viram photo_placeholders.
5. preview_model mostra o resultado. Compare com a arte original e teste também com um título curto e um longo. Ajuste até ficar igual.
6. save_model com "description" dizendo quando usar o modelo (assuntos, tom, tipo de post). É por ela que o ChatGPT escolhe entre os modelos do cliente, para o mês não ficar repetido.
Só exclua (delete_model, delete_image) quando a pessoa pedir aquele item. Alterar e excluir guardam a versão anterior: list_versions e restore_model desfazem.`;

const GUIDE = `CONTRATO DO MODELO (JSON)
{"contract_version":"1.0","artboards":[{ "name","width","height","background":{"color":"#RRGGBB","gradient?":{"start","end","angle","scale","opacity"}},"text_layers":[],"graphic_elements":[],"image_layers":[],"photo_placeholders":[] }]}
Categorias: Post único (1 prancheta), Carrossel (2 a 12) ou uma função isolada (Capa de carrossel, Slide de desenvolvimento, Slide de destaque, Slide de fechamento; 1 prancheta cada). Um Carrossel serve para qualquer número de slides: a primeira prancheta é a capa, a última é o fechamento e as do meio se repetem em ordem. Cores sempre #RRGGBB. Medidas em pixels, relativas à prancheta. z maior fica na frente.

text_layers: {name, content (exemplo real), font_postscript, size, color, x, y (topo da letra), max_width, height, line_height, alignment left|center|right, z, min_size?, max_lines?, tracking? (0-1000), space_after? (0-120), point_text?, fixed?, highlights?:[{text,color}]}
- Nome único e claro em cada prancheta: "Título principal", "Texto de apoio", "Chamada". O ChatGPT preenche pelo nome.
- Nome que começa com "Título" usa a regra de título: até 3 linhas, quebra equilibrada e diminui até min_size. O texto não passa de "height".
- fixed:true para o que nunca muda (CRM, RQE, assinatura). min_size e max_lines dão folga a textos maiores; sem eles o limite é 80% do tamanho e as linhas do exemplo.
- Alinhado ao centro, x e max_width formam a faixa: x = centro - max_width/2. Use a largura que a arte permite, não só a do texto de exemplo.
- No PSD, y do texto é o "y" da camada. Se read_psd trouxer measured_size, prefira esse tamanho.
- line_height menor que 80% do tamanho é aberto até 80% pelo gerador; dê height para isso. horizontal_stretch, faux_bold e faux_italic não são copiados: avise a pessoa.
- Camada com mais de um estilo (styles): use highlights para cor diferente; para fonte diferente, separe em duas camadas.

graphic_elements: {name, type rectangle|ellipse|line, x, y, width, height, color, gradient?, radius?, opacity?, blend_mode? normal|multiply, z, fit_text?}
- fit_text:{layer, padding, min_width} faz a etiqueta acompanhar a largura do texto. Com axis:"height" e min_height, o painel acompanha a altura; "height" vira o máximo.
image_layers: {name, asset_key, x, y, width, height, z, fit contain|cover|stretch, smart_object?, color_overlay?, tint?, clip? "ellipse", hidden?}. asset_key vem de export_psd_images ou de um PNG já enviado. Até 12 PNGs diferentes por PSD, 2 MB e 2048 px cada. Logo: smart_object:true e color_overlay para trocar a cor no Photoshop.
photo_placeholders: {name, x, y, width, height, color, z} marca onde entra a foto do post.

BONS HÁBITOS: tudo dentro da prancheta; teste título de 2 palavras e de 12; confira contraste; crie modelos realmente diferentes entre si (com foto, só texto, pergunta, lista, data comemorativa) em vez de variar só a cor.`;

const schema = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false });
const client_id = { type: 'string', description: 'Id do cliente, vindo de list_clients.' };
const model = { type: 'object', description: 'JSON do modelo no contrato 1.0. Veja get_model_guide.' };
const texts = { type: 'array', maxItems: 12, description: 'Textos de teste por prancheta, na ordem. Ex.: [{"Título principal":"Um título bem mais longo"}].', items: { type: 'object', additionalProperties: { type: 'string' } } };
const category = { type: 'string', enum: PSD_CATEGORIES };
const tool = (name, description, inputSchema, access = 'read') => ({
  name, description, inputSchema,
  annotations: { readOnlyHint: access === 'read', destructiveHint: access === 'delete' },
  securitySchemes: [{ type: 'oauth2', scopes: access === 'read' ? ['psd-models:read'] : ['psd-models:read', 'psd-models:write'] }]
});
export const PSD_MODEL_TOOLS = [
  tool('get_model_guide', 'Regras do JSON de modelo e boas práticas. Leia antes de montar o primeiro modelo da conversa.', schema({})),
  tool('list_clients', 'Lista os clientes com quantos modelos cada um tem e se esta conta pode alterá-los.', schema({})),
  tool('list_models', 'Lista os modelos, PSDs guardados, imagens e fontes de um cliente, com quando usar e uso recente.', schema({ client_id }, ['client_id'])),
  tool('get_model', 'Mostra o JSON completo e a imagem de um modelo.', schema({ model_id: { type: 'string' } }, ['model_id'])),
  tool('create_upload_link', 'Cria um endereço temporário, de uso único, para enviar um arquivo do computador com PUT. Fontes só com autorização de uso confirmada pela pessoa.', schema({
    client_id, kind: { type: 'string', enum: ['psd', 'png', 'font'] }, file_name: { type: 'string' },
    key: { type: 'string', description: 'Só para png: chave usada em asset_key, com letras minúsculas, números e hífens.' },
    replace: { type: 'boolean', description: 'Só para png: troca a imagem que já usa essa chave.' },
    licensed: { type: 'boolean', description: 'Só para font: true depois que a pessoa confirmar que pode usar a fonte.' }
  }, ['client_id', 'kind', 'file_name']), 'write'),
  tool('read_psd', 'Lê um PSD enviado ou já guardado no Studio: imagem, camadas com posição, textos com fonte e tamanho, formas, efeitos e avisos do que não é copiado.', schema({
    psd_id: { type: 'string' }, artboard: { type: 'integer', minimum: 1, maximum: 12, description: 'Mostra só esta prancheta.' }
  }, ['psd_id'])),
  tool('export_psd_images', 'Recorta camadas do PSD em PNG com transparência e guarda nas imagens do cliente. Devolve a posição exata para usar em image_layers.', schema({
    psd_id: { type: 'string' },
    items: { type: 'array', minItems: 1, maxItems: 12, items: schema({
      key: { type: 'string', description: 'Chave da imagem, ex.: gabriel-logo.' }, artboard: { type: 'integer', minimum: 1, maximum: 12 },
      layers: { type: 'array', minItems: 1, maxItems: 60, items: { type: 'string' }, description: 'Ids das camadas em read_psd. O id de um grupo inclui tudo dentro dele.' },
      full_canvas: { type: 'boolean', description: 'Mantém o tamanho da prancheta em vez de recortar.' },
      without_color: { type: 'boolean', description: 'Tira a sobreposição de cor, para usar color_overlay no modelo.' },
      replace: { type: 'boolean', description: 'Troca a imagem que já usa essa chave.' }
    }, ['key', 'layers']) }
  }, ['psd_id', 'items']), 'write'),
  tool('preview_model', 'Desenha o modelo com o mesmo motor que gera o PSD, sem salvar. Use para comparar com a arte original e testar textos curtos e longos.', schema({
    client_id, model_id: { type: 'string', description: 'Modelo já salvo. Informe este ou model.' }, model, category, texts
  }, ['client_id'])),
  tool('save_model', 'Cadastra um modelo novo ou, com model_id, atualiza um existente mantendo o id. Só salva o que o motor consegue desenhar.', schema({
    client_id, model_id: { type: 'string' }, name: { type: 'string', description: 'Nome curto e reconhecível.' }, category,
    description: { type: 'string', description: 'Quando usar: assuntos, tom e tipo de post. O ChatGPT escolhe por este texto.' },
    model, active: { type: 'boolean', description: 'false deixa o modelo guardado sem o ChatGPT usar. Padrão: true.' }
  }, ['client_id']), 'write'),
  tool('delete_model', 'Exclui um modelo do cliente. Só quando a pessoa pedir a exclusão daquele modelo.', schema({ model_id: { type: 'string' }, confirm: { type: 'boolean' } }, ['model_id', 'confirm']), 'delete'),
  tool('delete_image', 'Exclui uma imagem do cliente que nenhum modelo usa. Não dá para desfazer.', schema({ client_id, key: { type: 'string' }, confirm: { type: 'boolean' } }, ['client_id', 'key', 'confirm']), 'delete'),
  tool('list_versions', 'Lista as versões anteriores guardadas quando um modelo foi alterado ou excluído.', schema({ client_id, model_id: { type: 'string' } }, ['client_id'])),
  tool('restore_model', 'Volta um modelo para uma versão de list_versions, inclusive um modelo excluído.', schema({ version_id: { type: 'integer' } }, ['version_id']), 'write')
];
const ACCESS = new Map(PSD_MODEL_TOOLS.map(item => [item.name, item.securitySchemes[0].scopes]));

// Um desenho por vez, em processo separado: um PSD pesado não derruba nem trava o sistema.
let line = Promise.resolve();
export function runModelTool(command, input, files = {}) {
  const job = line.then(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'leme-modelo-'));
    try {
      await writeFile(path.join(dir, 'input.json'), JSON.stringify(input));
      for (const [name, content] of Object.entries(files)) await writeFile(path.join(dir, name), content);
      const failed = await new Promise(resolve => execFile(process.execPath, ['--max-old-space-size=512', TOOLS_SCRIPT, command, dir],
        { timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP } }, error => resolve(error)));
      if (failed) {
        const detail = await readFile(path.join(dir, 'error.json'), 'utf8').then(JSON.parse, () => null);
        if (failed.killed) stop('O arquivo demorou demais para ser processado. Tente um PSD menor.');
        if (!detail) console.error('Ferramenta de modelos:', failed.message);
        throw Object.assign(new Error(detail?.message || 'Não foi possível processar o arquivo.'), { known: detail?.known === true });
      }
      const output = JSON.parse(await readFile(path.join(dir, 'output.json'), 'utf8'));
      const read = name => readFile(path.join(dir, path.basename(name)));
      return { output, files: Object.fromEntries(await Promise.all([...new Set([...(output.images || []).map(item => item.file || item), output.sheet, ...(output.artboards || []).map(item => item.image)].filter(Boolean))].map(async name => [name, await read(name)]))) };
    } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  });
  line = job.catch(() => {});
  return job;
}

// Traduz o erro do motor para algo que dê para corrigir no JSON.
export function renderProblem(message, contract) {
  const found = /^STUDIO_(FONT|LAYOUT) (\{.*\})$/.exec(message);
  if (found) {
    let detail = {}; try { detail = JSON.parse(found[2]); } catch {}
    const layer = contract.artboards[detail.board]?.text_layers?.[detail.layer], where = `Prancheta ${detail.board + 1}, camada “${layer?.name || ''}”`;
    return found[1] === 'FONT' ? `${where}: a fonte ${layer?.font_postscript} não está na biblioteca.` : `${where}: o texto não cabe (${detail.reason}). Aumente max_width, height ou max_lines, ou diminua min_size.`;
  }
  if (/^STUDIO_PNG/.test(message)) return 'Alguma imagem está fora da prancheta, com medida quebrada ou com chave errada. Confira image_layers.';
  if (/^STUDIO_LAYOUT/.test(message)) return message.replace(/^STUDIO_LAYOUT /, 'Composição: ');
  return `O motor recusou o modelo: ${message}`;
}

export function fillTexts(contract, list = []) {
  return { ...contract, artboards: contract.artboards.map((board, index) => {
    const wanted = list[index] || {}, names = new Set(board.text_layers.map(layer => layer.name));
    const unknown = Object.keys(wanted).filter(name => !names.has(name));
    if (unknown.length) stop(`Prancheta ${index + 1} não tem a camada de texto: ${unknown.join(', ')}. Existem: ${[...names].join(', ')}.`);
    return { ...board, text_layers: board.text_layers.map(layer => {
      const content = text(wanted[layer.name], 5000) || layer.content;
      return { ...layer, content, highlights: (layer.highlights || []).filter(item => content.includes(item.text)) };
    }) };
  }) };
}

export function registerPsdModelsMcp({ app, mountMcp, query, pool, origin, resource, broadcastRealtime = () => {} }) {
  let prepared;
  const ready = () => prepared ||= (async () => {
    await ensureLemeStudioTables(query);
    await query(`CREATE TABLE IF NOT EXISTS studio_model_uploads (
      id text PRIMARY KEY, client_id text NOT NULL REFERENCES clientes(registro_id) ON DELETE CASCADE, kind text NOT NULL,
      file_name text NOT NULL DEFAULT '', options jsonb NOT NULL DEFAULT '{}'::jsonb, token_hash text UNIQUE, content bytea,
      created_by text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL)`);
    await query(`CREATE TABLE IF NOT EXISTS studio_model_versions (
      id bigserial PRIMARY KEY, model_id text NOT NULL, client_id text NOT NULL REFERENCES clientes(registro_id) ON DELETE CASCADE,
      reason text NOT NULL, category text NOT NULL, name text NOT NULL, description text NOT NULL DEFAULT '', template jsonb NOT NULL,
      created_by text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now())`);
    await query('CREATE INDEX IF NOT EXISTS idx_studio_model_versions ON studio_model_versions(client_id,model_id,id DESC)');
  })().catch(error => { prepared = null; throw error; });

  const may = (key, owner) => canUse({ auth: { type: 'session', colaborador_id: key.colaborador_id } }, { owner_id: owner });
  async function client(id, key, write = false) {
    const row = (await query('SELECT registro_id AS id,nome_cliente AS name,responsavel_id AS owner_id FROM clientes WHERE registro_id=$1', [text(id, 160)])).rows[0];
    if (!row) stop('Cliente não encontrado. Use o id de list_clients.');
    if (!may(key, row.owner_id)) stop(`Só o responsável por ${row.name} ou um administrador do Studio pode ${write ? 'alterar' : 'ver'} os modelos dele.`);
    return row;
  }
  async function stored(id, key) {
    const row = (await query(`SELECT r.id,r.category,r.name,r.description,r.mime_type,r.mcp_approved,r.composition_metadata->'layout_template' AS template,r.preview_content,
      r.identity_id,vi.client_id FROM studio_visual_references r JOIN studio_visual_identities vi ON vi.id=r.identity_id WHERE r.id=$1`, [text(id, 160)])).rows[0];
    if (!row?.template) stop('Modelo não encontrado. Use o id de list_models.');
    return { ...row, client: await client(row.client_id, key) };
  }
  async function psdFile(id, key) {
    const wanted = text(id, 160);
    const row = (await query(`SELECT client_id,content,file_name FROM studio_model_uploads WHERE id=$1 AND kind='psd' AND expires_at>now()
      UNION ALL SELECT vi.client_id,r.file_content,r.file_name FROM studio_visual_references r JOIN studio_visual_identities vi ON vi.id=r.identity_id
      WHERE r.id=$1 AND r.mime_type='image/vnd.adobe.photoshop'`, [wanted])).rows[0];
    if (!row) stop('PSD não encontrado ou expirado. Envie de novo com create_upload_link.');
    if (!row.content) stop('O link foi criado, mas o arquivo ainda não foi enviado.');
    return { ...row, client: await client(row.client_id, key) };
  }
  async function fontFiles(names) {
    const { rows } = await query('SELECT postscript,extension,content FROM studio_font_library WHERE postscript=ANY($1::text[])', [names]);
    const files = {}, manifest = {};
    rows.forEach((font, index) => { const name = `font-${index}.${font.extension}`; files[name] = font.content; manifest[font.postscript] = name; });
    return { files: { ...files, 'fonts.json': JSON.stringify(manifest) }, found: new Set(rows.map(font => font.postscript)) };
  }
  function parse(raw, wanted) {
    if (!PSD_CATEGORIES.includes(wanted)) stop(`Informe category: ${PSD_CATEGORIES.join(', ')}.`);
    if (Buffer.byteLength(JSON.stringify(raw ?? null)) > 512 * 1024) stop('O modelo deve ter até 512 KB.');
    try { return parseStudioLayoutTemplate(raw, wanted); } catch (error) { return stop(`Modelo inválido: ${error.message}`); }
  }
  async function draw(clientId, contract) {
    const names = requestedFontNames({ instructions: contract }), keys = studioPngKeys(contract);
    const { files, found } = await fontFiles(names);
    const missing = names.filter(name => !found.has(name) && !/^DejaVuSans(-Bold)?$/.test(name));
    if (missing.length) stop(`Fontes que faltam na biblioteca: ${missing.join(', ')}. Envie com create_upload_link (font).`);
    const { rows } = await query('SELECT key,content FROM studio_png_assets WHERE client_id=$1 AND key=ANY($2::text[])', [clientId, keys]);
    const absent = keys.filter(name => !rows.some(row => row.key === name));
    if (absent.length) stop(`Imagens que faltam neste cliente: ${absent.join(', ')}.`);
    for (const row of rows) files[`${row.key}.png`] = row.content;
    try { return await runModelTool('preview', { contract }, files); }
    catch (error) { return stop(error.known ? error.message : renderProblem(error.message, contract)); }
  }
  const pictures = (files, names, labels) => names.map((name, index) => ({ label: labels[index] || `Prancheta ${index + 1}`, mimeType: 'image/jpeg', data: files[name].toString('base64') }));
  const keep = (tx, row, reason, key) => tx.query(`INSERT INTO studio_model_versions(model_id,client_id,reason,category,name,description,template,created_by) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [row.id, row.client_id, reason, row.category, row.name, row.description, JSON.stringify(row.template), key.colaborador_id]);
  async function transaction(clientId, run) {
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN'); await tx.query("SET LOCAL lock_timeout='5s'");
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('studio-client-fonts:'||$1::text,0))", [clientId]);
      const result = await run(tx); await tx.query('COMMIT'); return result;
    } catch (error) { await tx.query('ROLLBACK').catch(() => {}); throw error; } finally { tx.release(); }
  }
  async function savePng(tx, clientId, key, name, image, replace) {
    const count = (await tx.query('SELECT count(*)::int AS n FROM studio_png_assets WHERE client_id=$1 AND key<>$2', [clientId, key])).rows[0].n;
    if (count >= 40) stop('Limite de 40 imagens por cliente. Exclua as que não são mais usadas.');
    const saved = await tx.query(`INSERT INTO studio_png_assets(client_id,key,file_name,content,width,height,sha256) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(client_id,key) DO UPDATE SET file_name=EXCLUDED.file_name,content=EXCLUDED.content,width=EXCLUDED.width,height=EXCLUDED.height,sha256=EXCLUDED.sha256,updated_at=now()
      WHERE $8 OR studio_png_assets.sha256=EXCLUDED.sha256 RETURNING key`, [clientId, key, name, image.bytes, image.width, image.height, image.sha256, replace === true]);
    if (!saved.rows.length) stop(`Já existe uma imagem com a chave ${key}. Use outra chave ou replace:true.`);
  }
  const checkKey = key => studioPngKey.test(text(key, 80)) ? text(key, 80) : stop('Use uma chave com letras minúsculas, números e hífens.');

  const run = {
    async get_model_guide() { return { guide: GUIDE }; },
    async list_clients(_args, key) {
      const { rows } = await query(`SELECT c.registro_id AS client_id,c.nome_cliente AS name,c.responsavel_id AS owner_id,
        count(r.id) FILTER (WHERE r.mime_type='application/json')::int AS models, count(r.id) FILTER (WHERE r.mime_type='application/json' AND r.mcp_approved)::int AS active_models
        FROM clientes c LEFT JOIN studio_visual_identities vi ON vi.client_id=c.registro_id LEFT JOIN studio_visual_references r ON r.identity_id=vi.id
        GROUP BY c.registro_id,c.nome_cliente,c.responsavel_id ORDER BY c.nome_cliente`);
      return { clients: rows.map(({ owner_id, ...row }) => ({ ...row, can_edit: may(key, owner_id) })), count: rows.length };
    },
    async list_models(args, key) {
      const owner = await client(args.client_id, key);
      const { rows } = await query(`SELECT r.id,r.category,r.name,r.description,r.mime_type,r.mcp_approved,r.created_at,r.updated_at,r.composition_metadata->'layout_template' AS template,(r.preview_content IS NOT NULL) AS has_preview
        FROM studio_visual_references r JOIN studio_visual_identities vi ON vi.id=r.identity_id WHERE vi.client_id=$1 ORDER BY r.category,r.created_at`, [owner.id]);
      const usage = await templateUsage(query, owner.id);
      const models = await Promise.all(rows.filter(row => row.template).map(async row => {
        const fonts = await studioFontReadiness(query, owner.id, requestedFontNames({ instructions: row.template }));
        return { id: row.id, name: row.name, category: row.category, description: row.description, active: row.mcp_approved, artboards: row.template.artboards.length,
          text_layers: row.template.artboards.map(board => board.text_layers.filter(layer => !layer.fixed).map(layer => layer.name)), has_preview: row.has_preview,
          fonts_pending: fonts.filter(font => ['missing', 'unlinked'].includes(font.status)).map(font => font.postscript), recent_use: usage.get(row.id) || { posts: 0 }, updated_at: row.updated_at };
      }));
      const uploads = await query(`SELECT id,file_name,created_at,expires_at FROM studio_model_uploads WHERE client_id=$1 AND kind='psd' AND content IS NOT NULL AND expires_at>now() ORDER BY created_at DESC`, [owner.id]);
      const fonts = await query('SELECT postscript,EXISTS(SELECT 1 FROM studio_client_font_links f WHERE f.client_id=$1 AND f.postscript=l.postscript) AS linked FROM studio_font_library l ORDER BY postscript', [owner.id]);
      return { client: owner.name, models, count: models.length, images: await listStudioPngAssets(query, owner.id),
        psds: [...uploads.rows, ...rows.filter(row => row.mime_type === 'image/vnd.adobe.photoshop').map(row => ({ id: row.id, file_name: row.name, created_at: row.created_at }))],
        fonts: fonts.rows };
    },
    async get_model(args, key) {
      const row = await stored(args.model_id, key);
      let image = row.preview_content?.toString('base64'), note;
      if (!image) try { const { output, files } = await draw(row.client_id, row.template); image = files[output.sheet].toString('base64'); } catch (error) { note = error.message; }
      return { id: row.id, client: row.client.name, name: row.name, category: row.category, description: row.description, active: row.mcp_approved, model: row.template,
        ...(note ? { preview_problem: note } : {}), ...(image ? { inline_images: [{ label: row.name, mimeType: 'image/jpeg', data: image }] } : {}) };
    },
    async create_upload_link(args, key) {
      const owner = await client(args.client_id, key, true), kind = args.kind;
      if (!Object.hasOwn(LIMITS, kind)) stop('kind deve ser psd, png ou font.');
      if (kind === 'font' && args.licensed !== true) stop('Confirme com a pessoa que a fonte pode ser usada no sistema e envie licensed:true.');
      const options = kind === 'png' ? { key: checkKey(args.key), replace: args.replace === true } : {};
      await query("DELETE FROM studio_model_uploads WHERE expires_at<now()");
      const id = `studio_psd_${crypto.randomUUID()}`, token = crypto.randomBytes(32).toString('base64url');
      await query(`INSERT INTO studio_model_uploads(id,client_id,kind,file_name,options,token_hash,created_by,expires_at) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,now()+$8::int*interval '1 minute')`,
        [id, owner.id, kind, text(args.file_name).split(/[/\\]/).pop(), JSON.stringify(options), hash(token), key.colaborador_id, UPLOAD_MINUTES]);
      return { upload_url: `${origin}/studio-upload/${token}`, method: 'PUT', max_mb: LIMITS[kind] / 1024 / 1024, valid_minutes: UPLOAD_MINUTES, ...(kind === 'psd' ? { psd_id: id } : {}), example: `curl -sS -T "arquivo" "${origin}/studio-upload/…"` };
    },
    async read_psd(args, key) {
      const file = await psdFile(args.psd_id, key);
      const fonts = await query('SELECT postscript FROM studio_client_font_links WHERE client_id=$1', [file.client_id]);
      const { output, files } = await runModelTool('inspect', {}, { 'file.psd': file.content, ...(await fontFiles(fonts.rows.map(row => row.postscript))).files });
      const boards = args.artboard ? output.artboards.filter(board => board.index === args.artboard) : output.artboards;
      if (!boards.length) stop(`O PSD tem ${output.artboards.length} prancheta(s).`);
      const names = [...new Set(output.artboards.flatMap(board => board.layers.map(layer => layer.text?.font_postscript).filter(Boolean)))];
      return { client: file.client.name, file_name: file.file_name, artboards_total: output.artboards.length, fonts: await studioFontReadiness(query, file.client_id, names),
        artboards: boards.map(({ image, ...board }) => board), inline_images: pictures(files, boards.map(board => board.image), boards.map(board => `Arte original, prancheta ${board.index}`)) };
    },
    async export_psd_images(args, key) {
      const file = await psdFile(args.psd_id, key), items = (args.items || []).map(item => ({ ...item, key: checkKey(item.key) }));
      await client(file.client_id, key, true);
      if (!items.length || items.length > 12 || new Set(items.map(item => item.key)).size !== items.length) stop('Informe de 1 a 12 imagens com chaves diferentes.');
      const { output, files } = await runModelTool('export', { items }, { 'file.psd': file.content });
      await transaction(file.client_id, async tx => {
        for (const [index, image] of output.images.entries()) await savePng(tx, file.client_id, image.key, `${image.key}.png`, parseStudioPng(files[image.file].toString('base64')), items[index].replace);
      });
      return { images: output.images.map(({ file: name, bytes, key: asset_key, ...image }) => ({ asset_key, ...image, kb: Math.round(bytes / 1024) })), count: output.images.length };
    },
    async preview_model(args, key) {
      const owner = await client(args.client_id, key);
      let contract;
      if (args.model_id) { const row = await stored(args.model_id, key); if (row.client_id !== owner.id) stop('Este modelo é de outro cliente.'); contract = row.template; }
      else contract = parse(args.model, args.category);
      const { output, files } = await draw(owner.id, fillTexts(contract, args.texts));
      return { ok: true, artboards: contract.artboards.length, inline_images: pictures(files, output.images, output.images.length === 1 && contract.artboards.length > 1 ? ['Todas as pranchetas'] : []) };
    },
    async save_model(args, key) {
      const owner = await client(args.client_id, key, true), before = args.model_id ? await stored(args.model_id, key) : null;
      if (before && before.client_id !== owner.id) stop('Este modelo é de outro cliente.');
      const chosen = args.category || before?.category, name = text(args.name, 120) || before?.name, description = text(args.description, 2000) || before?.description;
      if (!name) stop('Informe o nome do modelo.');
      if (!description) stop('Informe description dizendo quando usar o modelo. É por ela que o ChatGPT escolhe.');
      if (!args.model && !before) stop('Informe o JSON em model.');
      const template = args.model || chosen !== before.category ? parse(args.model || before.template, chosen) : before.template;
      const { output, files } = await draw(owner.id, template), raw = JSON.stringify(template), sheet = files[output.sheet];
      const id = before?.id || `studio_ref_${crypto.randomUUID()}`, active = args.active ?? before?.mcp_approved ?? true;
      await transaction(owner.id, async tx => {
        await tx.query("INSERT INTO studio_visual_identities(id,client_id,status,created_by) VALUES($1,$2,'Ativa',$3) ON CONFLICT(client_id) DO NOTHING", [`studio_identity_${crypto.randomUUID()}`, owner.id, key.colaborador_id]);
        const identity = (await tx.query('SELECT id,status FROM studio_visual_identities WHERE client_id=$1', [owner.id])).rows[0];
        if (identity.status !== 'Ativa') stop('A identidade visual deste cliente está desativada no Studio.');
        const values = [id, chosen, name, description, `${name.replace(/[^\p{L}\p{N} _-]/gu, '')}.json`, Buffer.byteLength(raw), Buffer.from(raw), sheet, JSON.stringify({ layout_template: template }), active];
        if (before) {
          await keep(tx, before, 'alterado', key);
          const saved = await tx.query(`UPDATE studio_visual_references SET category=$2,name=$3,description=$4,file_name=$5,file_size=$6,file_content=$7,preview_mime_type='image/jpeg',preview_content=$8,
            composition_metadata=composition_metadata||$9::jsonb,mcp_approved=$10,updated_at=now() WHERE id=$1`, values);
          if (!saved.rowCount) stop('O modelo foi excluído enquanto era alterado. Salve como novo.');
        } else await tx.query(`INSERT INTO studio_visual_references(id,identity_id,category,name,description,mime_type,file_name,file_size,file_content,preview_mime_type,preview_content,composition_metadata,mcp_approved)
          VALUES($1,$11,$2,$3,$4,'application/json',$5,$6,$7,'image/jpeg',$8,$9::jsonb,$10)`, [...values, identity.id]);
        await linkTemplateFonts(tx.query.bind(tx), owner.id, requestedFontNames({ instructions: template }));
      });
      broadcastRealtime('studio_visual_references', before ? 'updated' : 'created', id, { client_id: owner.id });
      const fonts = await studioFontReadiness(query, owner.id, requestedFontNames({ instructions: template }));
      return { saved: true, id, name, category: chosen, description, active, created: !before, fonts_pending: fonts.filter(font => ['missing', 'unlinked'].includes(font.status)).map(font => font.postscript),
        inline_images: [{ label: `${name} salvo`, mimeType: 'image/jpeg', data: sheet.toString('base64') }] };
    },
    async delete_model(args, key) {
      if (args.confirm !== true) stop('Confirme com a pessoa e envie confirm:true.');
      const row = await stored(args.model_id, key);
      await transaction(row.client_id, async tx => { await keep(tx, row, 'excluído', key); await tx.query('DELETE FROM studio_visual_references WHERE id=$1', [row.id]); });
      broadcastRealtime('studio_visual_references', 'deleted', row.id, { client_id: row.client_id });
      return { deleted: true, id: row.id, name: row.name, undo: 'A versão ficou guardada. Use list_versions e restore_model para trazer de volta.' };
    },
    async delete_image(args, key) {
      if (args.confirm !== true) stop('Confirme com a pessoa e envie confirm:true.');
      const owner = await client(args.client_id, key, true), name = checkKey(args.key);
      const used = (await query(`SELECT r.name FROM studio_visual_references r JOIN studio_visual_identities vi ON vi.id=r.identity_id
        WHERE vi.client_id=$1 AND jsonb_path_exists(r.composition_metadata,'$.layout_template.artboards[*].image_layers[*] ? (@.asset_key==$key)',jsonb_build_object('key',$2::text))`, [owner.id, name])).rows;
      if (used.length) stop(`A imagem é usada em: ${used.map(row => row.name).join(', ')}.`);
      const waiting = await query("SELECT 1 FROM studio_jobs WHERE client_id=$1 AND status IN ('Aguardando geração','Gerando PSD') AND instructions->'png_versions' ? $2 LIMIT 1", [owner.id, name]);
      if (waiting.rows.length) stop('Há um PSD na fila usando esta imagem. Espere terminar.');
      if (!(await query('DELETE FROM studio_png_assets WHERE client_id=$1 AND key=$2', [owner.id, name])).rowCount) stop('Imagem não encontrada.');
      return { deleted: true, key: name };
    },
    async list_versions(args, key) {
      const owner = await client(args.client_id, key);
      const { rows } = await query(`SELECT id::int AS version_id,model_id,reason,category,name,description,created_at FROM studio_model_versions
        WHERE client_id=$1 AND ($2='' OR model_id=$2) ORDER BY id DESC LIMIT 60`, [owner.id, text(args.model_id, 160)]);
      return { versions: rows, count: rows.length };
    },
    async restore_model(args, key) {
      const version = (await query('SELECT * FROM studio_model_versions WHERE id=$1', [Number(args.version_id) || 0])).rows[0];
      if (!version) stop('Versão não encontrada.');
      await client(version.client_id, key, true);
      const exists = (await query('SELECT 1 FROM studio_visual_references WHERE id=$1', [version.model_id])).rows.length > 0;
      return run.save_model({ client_id: version.client_id, ...(exists ? { model_id: version.model_id } : {}), name: version.name, category: version.category,
        description: version.description || 'Modelo restaurado; descreva quando usar.', model: version.template }, key);
    }
  };

  async function callTool(name, args = {}, key) {
    const needs = ACCESS.get(name);
    if (!needs) stop(`Ferramenta desconhecida: ${name}`);
    if (!needs.every(scope => key?.scopes?.includes(scope))) throw Object.assign(new Error('Reconecte o LEME PSD e autorize as permissões.'), { needsScope: true });
    await ready();
    return run[name](args, key);
  }

  // O endereço vale uma vez, por poucos minutos, e só para o arquivo combinado.
  app.put('/studio-upload/:token', async (req, res, next) => {
    try {
      await ready();
      req.upload = (await query('UPDATE studio_model_uploads SET token_hash=NULL WHERE token_hash=$1 AND expires_at>now() AND content IS NULL RETURNING *', [hash(req.params.token)])).rows[0];
      if (!req.upload) return res.status(404).json({ ok: false, error: 'Endereço inválido, usado ou vencido. Crie outro.' });
      express.raw({ type: () => true, limit: LIMITS[req.upload.kind] })(req, res, next);
    } catch (error) { next(error); }
  }, async (req, res) => {
    const { id, client_id: owner, kind, file_name: name, options, created_by: actor } = req.upload, bytes = req.body;
    try {
      if (!Buffer.isBuffer(bytes) || !bytes.length) stop('O arquivo chegou vazio.');
      if (kind === 'psd') {
        if (bytes.subarray(0, 4).toString('latin1') !== '8BPS') stop('O arquivo não é um PSD.');
        await query("UPDATE studio_model_uploads SET content=$2,expires_at=now()+$3::int*interval '1 day' WHERE id=$1", [id, bytes, PSD_DAYS]);
        return res.json({ ok: true, psd_id: id, bytes: bytes.length });
      }
      const result = await transaction(owner, async tx => {
        if (kind === 'png') { const image = parseStudioPng(bytes.toString('base64')); await savePng(tx, owner, options.key, name, image, options.replace); return { asset_key: options.key, width: image.width, height: image.height }; }
        const font = parseStudioFont({ data: bytes.toString('base64') });
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('studio-shared-fonts',0))");
        const saved = await tx.query(`INSERT INTO studio_font_library(postscript,extension,content,added_by) VALUES($1,$2,$3,$4)
          ON CONFLICT(postscript) DO UPDATE SET postscript=EXCLUDED.postscript WHERE studio_font_library.content=EXCLUDED.content RETURNING postscript`, [font.postscript, font.extension, font.data, actor]);
        if (!saved.rows.length) stop(`Já existe outro arquivo da fonte ${font.postscript} na biblioteca. Nada foi trocado.`);
        await linkTemplateFonts(tx.query.bind(tx), owner, [font.postscript]);
        return { font_postscript: font.postscript };
      });
      await query('DELETE FROM studio_model_uploads WHERE id=$1', [id]);
      res.json({ ok: true, ...result });
    } catch (error) { res.status(400).json({ ok: false, error: error.message }); }
  });

  mountMcp({ path: '/mcp/psd', resource, serverInfo: { name: 'leme-psd', title: 'LEME PSD', version: '1.0.0' }, instructions: PSD_INSTRUCTIONS, tools: PSD_MODEL_TOOLS, callTool, textOnly: true });
  return { callTool };
}
