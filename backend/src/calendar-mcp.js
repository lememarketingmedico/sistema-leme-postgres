import crypto from 'node:crypto';
import {
  STUDIO_MCP_TOOLS,
  STUDIO_READ_ONLY_TOOLS,
  callStudioMcpTool,
  ensureLemeStudioTables,
  queryStudioPublications
} from './leme-studio.js';

const MCP_PROTOCOL_VERSION = '2025-06-18';
const MCP_SERVER_INFO = { name: 'leme-calendar', version: '1.3.0' };
const MAX_RANGE_DAYS = 120;
const MAX_BATCH = 100;
const PUBLIC_ORIGIN = String(process.env.PUBLIC_BASE_URL || 'https://sistema.lememarketingmedico.com.br').replace(/\/$/, '');
const MCP_RESOURCE_URL = `${PUBLIC_ORIGIN}/mcp/calendar`;
const OAUTH_ISSUER = PUBLIC_ORIGIN;
const OAUTH_SCOPES = ['calendar:read', 'calendar:write'];
export const GOOGLE_MCP_URL = `${PUBLIC_ORIGIN}/mcp/google-business`;
export const PSD_MCP_URL = `${PUBLIC_ORIGIN}/mcp/psd`;
export const MCP_ORIGIN = PUBLIC_ORIGIN;
const SCREEN_TYPE = 'text/html;profile=mcp-app';
// Cada endereço tem as próprias permissões: a autorização de um não abre o outro.
const RESOURCES = {
  [MCP_RESOURCE_URL]: {
    scopes: OAUTH_SCOPES, metadata: '/.well-known/oauth-protected-resource', denied: 'Conecte sua conta do Sistema LEME para usar os calendários.',
    page: 'Conectar LEME Calendários e Studio', title: 'Conectar calendários e Studio ao ChatGPT', intro: 'O ChatGPT solicita acesso somente à área editorial e à pré-produção de PSDs.',
    permissions: ['Consultar calendários, publicações e responsáveis', 'Consultar identidades e referências visuais', 'Criar e editar conteúdos editoriais', 'Enviar instruções declarativas para a fila de PSDs', 'Acompanhar geração e solicitar reprocessamento'],
    notice: 'Senhas, contatos, financeiro, CRM e credenciais dos clientes permanecem inacessíveis. O ChatGPT não envia código executável às estações.'
  },
  [GOOGLE_MCP_URL]: {
    scopes: ['google-business:read', 'google-business:publish'], metadata: '/.well-known/oauth-protected-resource/mcp/google-business', denied: 'Conecte sua conta do Sistema LEME para analisar o Google Business.',
    page: 'Conectar LEME Google Business', title: 'Conectar o Google Business ao ChatGPT', intro: 'O ChatGPT poderá analisar os perfis do Google dos clientes. Ele só publica respostas e postagens que você aprovar.',
    permissions: ['Ler perfil, avaliações, postagens, fotos e insights', 'Ler as análises do Local Radar e rodar uma nova', 'Comparar com concorrentes, usando dados públicos do Google', 'Guardar sugestões de respostas e postagens e gerar o PDF para o cliente', 'Publicar no Google as respostas e postagens que você marcar como aprovadas'],
    notice: 'Excluir, trocar foto ou mudar dados do perfil continua só no Sistema LEME. Senhas, financeiro, CRM e contatos internos permanecem inacessíveis.'
  },
  [PSD_MCP_URL]: {
    app: 'Claude', scopes: ['psd-models:read', 'psd-models:write'], metadata: '/.well-known/oauth-protected-resource/mcp/psd', denied: 'Conecte sua conta do Sistema LEME para cuidar dos modelos de PSD.',
    page: 'Conectar LEME PSD', title: 'Conectar os modelos de PSD ao Claude', intro: 'O Claude poderá ler os PSDs que você enviar e cadastrar, ajustar e excluir os modelos do LEME Studio.',
    permissions: ['Ver clientes, modelos, fontes e imagens do Studio', 'Ler os PSDs enviados por você', 'Cadastrar e atualizar modelos, imagens e fontes', 'Excluir modelos e imagens quando você pedir'],
    notice: 'Calendários, publicações, senhas, financeiro, CRM e contatos permanecem inacessíveis. Modelos alterados ou excluídos ficam guardados para desfazer.'
  }
};

const TOOLS = [
  {
    name: 'list_calendar_clients',
    description: 'Lista somente os calendários disponíveis e seus dados editoriais mínimos. Nunca retorna contatos, senhas, acessos ou links privados.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        include_inactive: { type: 'boolean', description: 'Inclui clientes pausados ou encerrados. Padrão: false.' },
        include_leme: { type: 'boolean', description: 'Inclui o calendário interno da LEME. Padrão: true.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_calendar',
    description: 'Lê as publicações de um calendário em um período, incluindo título, formato, status, legenda, roteiro e texto de carrossel.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      required: ['client_id', 'start_date', 'end_date'],
      properties: {
        client_id: { type: 'string' },
        start_date: { type: 'string', description: 'Data inicial YYYY-MM-DD.' },
        end_date: { type: 'string', description: 'Data final YYYY-MM-DD, no máximo 120 dias após o início.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'generate_calendar_month',
    description: 'Aciona a criação das publicações e pastas do Drive para um mês exato. Pode gerar para calendários específicos ou para todos os clientes ativos.',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: 'object',
      required: ['year', 'month'],
      properties: {
        year: { type: 'integer', minimum: 2024, maximum: 2100 },
        month: { type: 'integer', minimum: 1, maximum: 12 },
        client_ids: { type: 'array', maxItems: 100, items: { type: 'string' }, description: 'IDs dos calendários. Omitir para todos os clientes ativos.' },
        include_leme: { type: 'boolean', description: 'Inclui a LEME se o calendário interno estiver ativo. Padrão: false.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'create_calendar_publications',
    description: 'Cria cards de publicações no calendário. Use generate_calendar_month quando também precisar montar toda a estrutura mensal no Drive.',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: 'object',
      required: ['publications'],
      properties: {
        publications: {
          type: 'array', minItems: 1, maxItems: MAX_BATCH,
          items: {
            type: 'object', required: ['client_id', 'date', 'title'],
            properties: {
              client_id: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, title: { type: 'string' },
              theme: { type: 'string' }, format: { type: 'string' }, status: { type: 'string' }, caption: { type: 'string' },
              script: { type: 'string' }, carousel_text: { type: 'string' }, notes: { type: 'string' },
              art_responsible_id: { type: 'string', description: 'Responsável específico pela arte; vazio usa o padrão do cliente.' },
              slide_count: { type: 'integer', minimum: 1, maximum: 30 }
            }, additionalProperties: false
          }
        }
      }, additionalProperties: false
    }
  },
  {
    name: 'update_calendar_publications',
    description: 'Atualiza títulos, temas, datas, formatos, status, legendas, roteiros, textos de carrossel ou observações de publicações existentes.',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: 'object', required: ['publications'],
      properties: {
        publications: {
          type: 'array', minItems: 1, maxItems: MAX_BATCH,
          items: {
            type: 'object', required: ['id'],
            properties: {
              id: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, title: { type: 'string' }, theme: { type: 'string' },
              format: { type: 'string' }, status: { type: 'string' }, caption: { type: 'string' }, script: { type: 'string' },
              carousel_text: { type: 'string' }, notes: { type: 'string' },
              art_responsible_id: { type: 'string', description: 'Responsável específico pela arte; vazio usa o padrão do cliente.' },
              slide_count: { type: 'integer', minimum: 1, maximum: 30 }
            }, additionalProperties: false
          }
        }
      }, additionalProperties: false
    }
  },
  {
    name: 'delete_calendar_publications',
    description: 'Exclui publicações do calendário. Só executa quando confirm=true e os IDs forem informados explicitamente.',
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: {
      type: 'object', required: ['ids', 'confirm'],
      properties: {
        ids: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' } },
        confirm: { type: 'boolean', description: 'Deve ser true após confirmação explícita do usuário.' }
      }, additionalProperties: false
    }
  },
  {
    name: 'set_calendar_preferences',
    description: 'Define a frequência semanal de um calendário. Para a LEME também permite ativar ou desativar a criação automática.',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: 'object', required: ['client_id', 'weekly_posts_count'],
      properties: {
        client_id: { type: 'string' },
        weekly_posts_count: { type: 'integer', minimum: 1, maximum: 5 },
        calendar_enabled: { type: 'boolean', description: 'Válido somente para client_id leme-interno.' }
      }, additionalProperties: false
    }
  },
  ...STUDIO_MCP_TOOLS
];

const READ_ONLY_TOOLS = new Set(['list_calendar_clients', 'get_calendar', ...STUDIO_READ_ONLY_TOOLS]);
for (const tool of TOOLS) {
  tool.securitySchemes = [{
    type: 'oauth2',
    scopes: READ_ONLY_TOOLS.has(tool.name) ? ['calendar:read'] : ['calendar:read', 'calendar:write']
  }];
}

function keyHash(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function pkceChallenge(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('base64url');
}

function scopesFrom(value, resource) {
  // O ChatGPT pode pedir a lista inteira do servidor; só vale o que é deste endereço.
  // Sem pedido de permissão, vale a lista do endereço, que a tela de autorização mostra.
  const scopes = [...new Set((String(value || '').trim() || RESOURCES[resource].scopes.join(' ')).split(/\s+/))].filter(scope => RESOURCES[resource].scopes.includes(scope));
  if (!scopes.length) throw new Error('Escopo OAuth inválido.');
  return scopes;
}

function safeChatGptRedirect(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && ['chatgpt.com', 'www.chatgpt.com'].includes(url.hostname) &&
      (url.pathname === '/connector_platform_oauth_redirect' || url.pathname.startsWith('/connector/oauth/'));
  } catch {
    return false;
  }
}

// Retorno oficial do Claude e, no Claude Code, o endereço do próprio computador.
export function safeClaudeRedirect(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.username || url.password || url.hash) return false;
    return ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'].includes(url.href) ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/callback' && !url.search);
  } catch {
    return false;
  }
}
const safeRedirect = (value, resource) => RESOURCES[resource].app === 'Claude' ? safeClaudeRedirect(value) : safeChatGptRedirect(value);

function oauthChallenge(resource) {
  return `Bearer resource_metadata="${PUBLIC_ORIGIN}${RESOURCES[resource].metadata}", scope="${RESOURCES[resource].scopes.join(' ')}"`;
}

// O ChatGPT mostra o botão de reconectar quando recebe este aviso.
function missingScope(resource, message) {
  return `${oauthChallenge(resource)}, error="insufficient_scope", error_description="${message.replace(/["\\]/g, '')}"`;
}

function jsonRpc(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } };
}

function contentResult(data, message = '', textOnly = false) {
  // _meta vai só para a tela aberta na conversa; o modelo não lê.
  if (data?._meta) { const { _meta, ...rest } = data; return { ...contentResult(rest, message, textOnly), _meta }; }
  const images=[];
  if(Array.isArray(data?.inline_images)) {
    const {inline_images,...rest}=data;data=rest;
    for(const item of inline_images) images.push({type:'text',text:item.label},{type:'image',mimeType:item.mimeType,data:item.data});
  }
  if(Array.isArray(data?.references)) data={...data,references:data.references.map(({preview_data_url,...ref})=>{
    const match=/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(preview_data_url||'');
    if(match&&images.length<3) {images.push({type:'text',text:`Prévia autorizada: ${ref.name} (${ref.id})`},{type:'image',mimeType:match[1],data:match[2]});return {...ref,preview_included:true};}
    return ref;
  })};
  return {
    content: [{ type: 'text', text: message || JSON.stringify(data, null, 2) },...images],
    // Alguns clientes escondem as imagens quando recebem os dados estruturados.
    ...(textOnly ? {} : { structuredContent: data })
  };
}

function dateOnly(value, field = 'date') {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T00:00:00Z`).getTime())) {
    throw new Error(`${field} deve estar no formato YYYY-MM-DD.`);
  }
  return text;
}

function publicationView(record = {}) {
  return {
    id: String(record.registro_id || record.id || ''),
    client_id: String(record.cliente_id || ''),
    date: String(record.data_publicacao || '').slice(0, 10),
    title: String(record.titulo || ''),
    theme: String(record.tema || ''),
    format: String(record.formato || ''),
    status: String(record.status || ''),
    caption: String(record.legenda || ''),
    script: String(record.roteiro || ''),
    carousel_text: String(record.texto_carrossel || ''),
    notes: String(record.observacoes || ''),
    art_responsible_id: String(record.responsavel_arte_id || record.responsavel_id || ''),
    slide_count: Math.max(1, Math.min(30, Number(record.quantidade_slides || record.slide_count || 1) || 1)),
    updated_at: record.updated_at || null
  };
}

function applyEditorialFields(base, input, creating = false) {
  const result = { ...base };
  const mapping = {
    date: 'data_publicacao', title: 'titulo', theme: 'tema', format: 'formato', status: 'status', caption: 'legenda',
    script: 'roteiro', carousel_text: 'texto_carrossel', notes: 'observacoes',
    art_responsible_id: 'responsavel_arte_id', slide_count: 'quantidade_slides'
  };
  for (const [source, target] of Object.entries(mapping)) {
    if (Object.prototype.hasOwnProperty.call(input, source)) result[target] = input[source];
  }
  if (Object.prototype.hasOwnProperty.call(input, 'date')) result.data_publicacao = dateOnly(input.date);
  if (creating) {
    result.formato = result.formato || 'Post único';
    result.status = result.status || 'Ideia';
    result.legenda = result.legenda || '';
    result.roteiro = result.roteiro || '';
    result.texto_carrossel = result.texto_carrossel || '';
    result.observacoes = result.observacoes || '';
    result.responsavel_arte_id = result.responsavel_arte_id || '';
    result.quantidade_slides = Math.max(1, Math.min(30, Number(result.quantidade_slides || 1) || 1));
  }
  return result;
}

export function registerCalendarMcp(app, deps) {
  const { query, upsertPublicacao, broadcastRealtime, queueCalendarMonth } = deps;

  async function ensureTables() {
    await ensureLemeStudioTables(query);
    await query(`CREATE TABLE IF NOT EXISTS calendar_mcp_keys (
      id text PRIMARY KEY,
      key_hash text UNIQUE NOT NULL,
      label text NOT NULL DEFAULT 'ChatGPT',
      created_by text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      last_used_at timestamptz,
      revoked_at timestamptz
    )`);
    await query(`CREATE TABLE IF NOT EXISTS calendar_mcp_audit (
      id bigserial PRIMARY KEY,
      key_id text,
      tool_name text NOT NULL,
      success boolean NOT NULL,
      summary jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await query(`CREATE TABLE IF NOT EXISTS calendar_mcp_oauth_clients (
      client_id text PRIMARY KEY,
      client_name text NOT NULL DEFAULT 'ChatGPT',
      redirect_uris jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await query(`CREATE TABLE IF NOT EXISTS calendar_mcp_oauth_codes (
      code_hash text PRIMARY KEY,
      client_id text NOT NULL,
      redirect_uri text NOT NULL,
      code_challenge text NOT NULL,
      resource text NOT NULL,
      scopes text[] NOT NULL,
      colaborador_id text NOT NULL,
      usuario text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      used_at timestamptz
    )`);
    await query(`CREATE TABLE IF NOT EXISTS calendar_mcp_oauth_access_tokens (
      id text UNIQUE NOT NULL,
      token_hash text PRIMARY KEY,
      client_id text NOT NULL,
      resource text NOT NULL,
      scopes text[] NOT NULL,
      colaborador_id text NOT NULL,
      usuario text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz
    )`);
    await query(`CREATE TABLE IF NOT EXISTS calendar_mcp_oauth_refresh_tokens (
      token_hash text PRIMARY KEY,
      client_id text NOT NULL,
      resource text NOT NULL,
      scopes text[] NOT NULL,
      colaborador_id text NOT NULL,
      usuario text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz
    )`);
  }

  async function authenticate(req, resource) {
    await ensureTables();
    const auth = String(req.headers.authorization || '');
    const token = auth.toLowerCase().startsWith('bearer ')
      ? auth.slice(7).trim()
      : String(req.headers['x-api-key'] || req.headers['x-leme-calendar-key'] || '').trim();
    if (!token) return null;
    const oauth = await query(`SELECT id,client_id,scopes,colaborador_id,usuario
      FROM calendar_mcp_oauth_access_tokens
      WHERE token_hash=$1 AND resource=$2 AND revoked_at IS NULL AND expires_at>now() LIMIT 1`, [keyHash(token), resource]);
    if (oauth.rows[0]) {
      const row = oauth.rows[0];
      return { id: `oauth:${row.id}`, label: RESOURCES[resource].app || 'ChatGPT Web', type: 'oauth', scopes: row.scopes || [], colaborador_id: row.colaborador_id, usuario: row.usuario };
    }
    // A chave manual antiga é só dos calendários.
    if (resource !== MCP_RESOURCE_URL) return null;
    const found = await query('SELECT id, label FROM calendar_mcp_keys WHERE key_hash=$1 AND revoked_at IS NULL LIMIT 1', [keyHash(token)]);
    const key = found.rows[0] || null;
    if (key) await query('UPDATE calendar_mcp_keys SET last_used_at=now() WHERE id=$1', [key.id]);
    return key;
  }

  async function audit(keyId, toolName, success, summary = {}) {
    try {
      await query('INSERT INTO calendar_mcp_audit (key_id,tool_name,success,summary) VALUES($1,$2,$3,$4)', [keyId || null, toolName, success, summary]);
    } catch {}
  }

  async function calendarExists(clientId) {
    if (clientId === 'leme-interno') {
      const found = await query("SELECT 1 FROM leme_profile WHERE registro_id='leme' LIMIT 1");
      return Boolean(found.rows[0]);
    }
    const found = await query('SELECT 1 FROM clientes WHERE registro_id=$1 LIMIT 1', [clientId]);
    return Boolean(found.rows[0]);
  }

  async function callTool(name, args = {}, key) {
    if (key?.type === 'oauth') {
      const required = READ_ONLY_TOOLS.has(name) ? 'calendar:read' : 'calendar:write';
      if (!Array.isArray(key.scopes) || !key.scopes.includes(required)) throw new Error(`A conexão não possui o escopo ${required}.`);
    }
    if (name === 'list_calendar_clients') {
      const includeInactive = args.include_inactive === true;
      const rows = await query(`SELECT registro_id,nome_cliente,status,
        LEAST(5,GREATEST(1,COALESCE(NULLIF(data->>'weekly_posts_count','')::int,3))) AS weekly_posts_count
        FROM clientes ORDER BY nome_cliente`);
      const clients = rows.rows
        .filter(row => includeInactive || String(row.status || 'Ativo') === 'Ativo')
        .map(row => ({
          id: row.registro_id,
          name: row.nome_cliente || 'Cliente',
          status: row.status || 'Ativo',
          weekly_posts_count: Number(row.weekly_posts_count) || 3,
          calendar_enabled: true,
          is_leme: false
        }));
      if (args.include_leme !== false) {
        const found = await query(`SELECT nome,
          COALESCE(NULLIF(data->>'weekly_posts_count','')::int,3) AS weekly_posts_count,
          COALESCE(NULLIF(data->>'calendar_enabled','')::boolean,false) AS calendar_enabled
          FROM leme_profile WHERE registro_id='leme' LIMIT 1`);
        if (found.rows[0]) {
          clients.push({
            id: 'leme-interno', name: found.rows[0].nome || 'LEME', status: 'Ativo',
            weekly_posts_count: Math.min(5, Math.max(1, Number(found.rows[0].weekly_posts_count) || 3)),
            calendar_enabled: found.rows[0].calendar_enabled === true, is_leme: true
          });
        }
      }
      return { calendars: clients, count: clients.length };
    }

    if (name === 'get_calendar') {
      const clientId = String(args.client_id || '').trim();
      if (!await calendarExists(clientId)) throw new Error('Calendário não encontrado.');
      const start = dateOnly(args.start_date, 'start_date');
      const end = dateOnly(args.end_date, 'end_date');
      const startTime = new Date(`${start}T00:00:00Z`).getTime();
      const endTime = new Date(`${end}T00:00:00Z`).getTime();
      const days = Math.round((endTime - startTime) / 86400000) + 1;
      if (days < 1 || days > MAX_RANGE_DAYS) throw new Error(`O período deve ter entre 1 e ${MAX_RANGE_DAYS} dias.`);
      const publications = await queryStudioPublications(query, { client_id: clientId, start_date: start, end_date: end, limit: 200 });
      return { client_id: clientId, start_date: start, end_date: end, publications, count: publications.length };
    }

    if (name === 'generate_calendar_month') {
      const year = Number(args.year);
      const month = Number(args.month);
      if (!Number.isInteger(year) || year < 2024 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('Ano ou mês inválido.');
      let ids = Array.isArray(args.client_ids) ? [...new Set(args.client_ids.map(String).filter(Boolean))] : [];
      if (!ids.length) {
        const found = await query("SELECT registro_id FROM clientes WHERE COALESCE(status,data->>'status','Ativo')='Ativo' ORDER BY nome_cliente");
        ids = found.rows.map(row => row.registro_id);
      }
      if (args.include_leme === true && !ids.includes('leme-interno')) {
        const leme = await query("SELECT COALESCE(NULLIF(data->>'calendar_enabled','')::boolean,false) AS calendar_enabled FROM leme_profile WHERE registro_id='leme' LIMIT 1");
        if (leme.rows[0]?.calendar_enabled === true) ids.push('leme-interno');
      }
      const queued = [];
      const failed = [];
      for (const clientId of ids.slice(0, MAX_BATCH)) {
        try {
          queued.push(await queueCalendarMonth({ clientId, year, month, requestedBy: `mcp:${key.id}` }));
        } catch (error) {
          failed.push({ client_id: clientId, error: error.message || String(error) });
        }
      }
      return { year, month, queued, failed, queued_count: queued.length, failed_count: failed.length };
    }

    if (name === 'create_calendar_publications') {
      const items = Array.isArray(args.publications) ? args.publications : [];
      if (!items.length || items.length > MAX_BATCH) throw new Error(`Informe de 1 a ${MAX_BATCH} publicações.`);
      const created = [];
      for (const item of items) {
        const clientId = String(item.client_id || '').trim();
        if (!await calendarExists(clientId)) throw new Error(`Calendário não encontrado: ${clientId}`);
        const record = applyEditorialFields({
          id: crypto.randomUUID(), registro_id: crypto.randomUUID(), cliente_id: clientId,
          origem: 'mcp_leme_calendar', created_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }, item, true);
        record.registro_id = record.id;
        const saved = await upsertPublicacao(record);
        broadcastRealtime('publicacoes', 'created', saved.registro_id);
        created.push(publicationView(saved));
      }
      return { created, count: created.length };
    }

    if (name === 'update_calendar_publications') {
      const items = Array.isArray(args.publications) ? args.publications : [];
      if (!items.length || items.length > MAX_BATCH) throw new Error(`Informe de 1 a ${MAX_BATCH} publicações.`);
      const updated = [];
      for (const item of items) {
        const id = String(item.id || '').trim();
        const found = await query('SELECT data FROM publicacoes WHERE registro_id=$1 LIMIT 1', [id]);
        if (!found.rows[0]) throw new Error(`Publicação não encontrada: ${id}`);
        const record = applyEditorialFields({ ...(found.rows[0].data || {}), id, registro_id: id, updated_at: new Date().toISOString() }, item);
        const saved = await upsertPublicacao(record);
        broadcastRealtime('publicacoes', 'updated', saved.registro_id);
        updated.push(publicationView(saved));
      }
      return { updated, count: updated.length };
    }

    if (name === 'delete_calendar_publications') {
      if (args.confirm !== true) throw new Error('A exclusão exige confirm=true após confirmação explícita do usuário.');
      const ids = [...new Set((Array.isArray(args.ids) ? args.ids : []).map(String).filter(Boolean))];
      if (!ids.length || ids.length > 50) throw new Error('Informe de 1 a 50 IDs.');
      const deleted = await query('DELETE FROM publicacoes WHERE registro_id = ANY($1::text[]) RETURNING registro_id', [ids]);
      for (const row of deleted.rows) broadcastRealtime('publicacoes', 'deleted', row.registro_id);
      return { deleted_ids: deleted.rows.map(row => row.registro_id), count: deleted.rowCount };
    }

    if (name === 'set_calendar_preferences') {
      const clientId = String(args.client_id || '').trim();
      const count = Number(args.weekly_posts_count);
      if (!Number.isInteger(count) || count < 1 || count > 5) throw new Error('weekly_posts_count deve estar entre 1 e 5.');
      if (clientId === 'leme-interno') {
        const found = await query("SELECT COALESCE(NULLIF(data->>'calendar_enabled','')::boolean,false) AS calendar_enabled FROM leme_profile WHERE registro_id='leme' LIMIT 1");
        if (!found.rows[0]) throw new Error('Calendário da LEME não encontrado.');
        const enabled = Object.prototype.hasOwnProperty.call(args, 'calendar_enabled')
          ? args.calendar_enabled === true
          : found.rows[0].calendar_enabled === true;
        await query(`UPDATE leme_profile SET
          data=jsonb_set(jsonb_set(COALESCE(data,'{}'::jsonb),'{weekly_posts_count}',to_jsonb($1::int),true),'{calendar_enabled}',to_jsonb($2::boolean),true),
          updated_at=now() WHERE registro_id='leme'`, [count, enabled]);
        broadcastRealtime('leme_profile', 'updated', 'leme');
        return { client_id: clientId, weekly_posts_count: count, calendar_enabled: enabled };
      }
      const found = await query(`UPDATE clientes SET
        data=jsonb_set(COALESCE(data,'{}'::jsonb),'{weekly_posts_count}',to_jsonb($2::int),true),
        updated_at=now() WHERE registro_id=$1 RETURNING registro_id`, [clientId, count]);
      if (!found.rows[0]) throw new Error('Calendário não encontrado.');
      broadcastRealtime('clientes', 'updated', clientId);
      return { client_id: clientId, weekly_posts_count: count, calendar_enabled: true };
    }

    const studio = await callStudioMcpTool(query, name, args, key);
    if (studio.handled) return studio.data;
    throw new Error(`Ferramenta desconhecida: ${name}`);
  }

  for (const [resource, { metadata, scopes }] of Object.entries(RESOURCES)) app.get(metadata, (_req, res) => {
    res.json({
      resource,
      authorization_servers: [OAUTH_ISSUER],
      scopes_supported: scopes,
      resource_documentation: `${PUBLIC_ORIGIN}/#config`
    });
  });

  app.get('/.well-known/oauth-authorization-server', (_req, res) => {
    res.json({
      issuer: OAUTH_ISSUER,
      authorization_endpoint: `${PUBLIC_ORIGIN}/oauth/authorize`,
      token_endpoint: `${PUBLIC_ORIGIN}/oauth/token`,
      registration_endpoint: `${PUBLIC_ORIGIN}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: Object.values(RESOURCES).flatMap(item => item.scopes)
    });
  });

  app.post('/oauth/register', async (req, res) => {
    await ensureTables();
    const redirectUris = Array.isArray(req.body?.redirect_uris) ? [...new Set(req.body.redirect_uris.map(String))] : [];
    if (!redirectUris.length || !(redirectUris.every(safeChatGptRedirect) || redirectUris.every(safeClaudeRedirect))) {
      return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Somente callbacks oficiais do ChatGPT e do Claude são aceitos.' });
    }
    const claude = safeClaudeRedirect(redirectUris[0]);
    if (!claude && req.body?.token_endpoint_auth_method && req.body.token_endpoint_auth_method !== 'none') {
      return res.status(400).json({ error: 'invalid_client_metadata', error_description: 'Este servidor usa cliente público com PKCE.' });
    }
    const clientId = `leme_${claude ? 'claude' : 'chatgpt'}_${crypto.randomBytes(24).toString('base64url')}`;
    const clientName = String(req.body?.client_name || (claude ? 'Claude' : 'ChatGPT')).slice(0, 120);
    await query('INSERT INTO calendar_mcp_oauth_clients(client_id,client_name,redirect_uris) VALUES($1,$2,$3::jsonb)', [clientId, clientName, JSON.stringify(redirectUris)]);
    res.status(201).json({
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    });
  });

  async function validateAuthorization(input = {}) {
    const clientId = String(input.client_id || '');
    const redirectUri = String(input.redirect_uri || '');
    const resource = String(input.resource || '');
    const challenge = String(input.code_challenge || '');
    if (input.response_type !== 'code') throw new Error('response_type inválido.');
    if (input.code_challenge_method !== 'S256' || !challenge) throw new Error('PKCE S256 é obrigatório.');
    if (!Object.hasOwn(RESOURCES, resource)) throw new Error('Recurso OAuth inválido.');
    const client = await query('SELECT redirect_uris FROM calendar_mcp_oauth_clients WHERE client_id=$1 LIMIT 1', [clientId]);
    if (!client.rows[0] || !(client.rows[0].redirect_uris || []).includes(redirectUri) || !safeRedirect(redirectUri, resource)) {
      throw new Error('Cliente ou callback OAuth inválido.');
    }
    const scopes = scopesFrom(input.scope, resource);
    return { clientId, redirectUri, resource, challenge, scopes, state: String(input.state || '') };
  }

  app.get('/oauth/authorize', async (req, res) => {
    await ensureTables();
    let request;
    try {
      request = await validateAuthorization(req.query || {});
    } catch (error) {
      return res.status(400).type('html').send(`<h1>Não foi possível conectar</h1><p>${String(error.message || error).replace(/[<>&]/g, '')}</p>`);
    }
    const payload = JSON.stringify({
      response_type: 'code', client_id: request.clientId, redirect_uri: request.redirectUri,
      resource: request.resource, code_challenge: request.challenge, code_challenge_method: 'S256',
      scope: request.scopes.join(' '), state: request.state
    }).replace(/</g, '\\u003c');
    const about = RESOURCES[request.resource];
    res.set('X-Frame-Options', 'DENY');
    res.set('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${about.page}</title><style>
      :root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1622;color:#fff;font-family:Inter,system-ui,sans-serif}.card{width:min(560px,calc(100% - 40px));background:#132334;border:1px solid #29445f;border-radius:20px;padding:32px;box-shadow:0 24px 80px #0008}.brand{color:#79bff0;font-weight:800;letter-spacing:.08em;text-transform:uppercase;font-size:12px}h1{margin:10px 0 8px;font-size:28px}.muted{color:#b9cee0;line-height:1.55}.permissions{margin:24px 0;padding:18px;background:#0d1b29;border-radius:14px}.permissions strong{display:block;margin-bottom:10px}.permissions li{margin:8px 0;color:#d9e8f4}.notice{font-size:13px;color:#9fb7ca}.actions{display:flex;gap:12px;margin-top:24px}.btn{border:0;border-radius:12px;padding:13px 18px;font-weight:800;cursor:pointer}.primary{background:#2698d4;color:#fff}.secondary{background:#24394d;color:#fff}.btn:disabled{opacity:.45;cursor:not-allowed}.error{color:#ff9b9b;margin-top:14px;min-height:20px}a{color:#79bff0}</style></head><body><main class="card"><div class="brand">LEME Marketing Médico</div><h1>${about.title}</h1><p class="muted">${about.intro}</p><div class="permissions"><strong>Permissões solicitadas</strong><ul>${about.permissions.map(item => `<li>${item}</li>`).join('')}</ul></div><p class="notice">${about.notice}</p><div class="actions"><button id="approve" class="btn primary">Autorizar acesso</button><button class="btn secondary" onclick="window.close()">Cancelar</button></div><div id="status" class="error"></div></main><script>
      const oauth=${payload};const button=document.getElementById('approve');const status=document.getElementById('status');let session=null;try{session=JSON.parse(localStorage.getItem('lemeflow_session_v1')||'null')}catch{}if(!session?.token){button.disabled=true;status.innerHTML='Entre primeiro no <a href="/" target="_blank">Sistema LEME</a> em outra aba e depois recarregue esta página.'}button.onclick=async()=>{button.disabled=true;status.textContent='Autorizando…';try{const response=await fetch('/oauth/authorize/approve',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+session.token},body:JSON.stringify(oauth)});const data=await response.json();if(!response.ok)throw new Error(data.error_description||data.error||'Falha ao autorizar.');location.href=data.redirect}catch(error){status.textContent=error.message;button.disabled=false}};
    </script></body></html>`);
  });

  app.post('/oauth/authorize/approve', async (req, res) => {
    await ensureTables();
    let request;
    try {
      request = await validateAuthorization(req.body || {});
    } catch (error) {
      return res.status(400).json({ error: 'invalid_request', error_description: error.message || String(error) });
    }
    const auth = String(req.headers.authorization || '');
    const sessionToken = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    const session = await query(`SELECT colaborador_id,usuario FROM user_sessions
      WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() LIMIT 1`, [keyHash(sessionToken)]);
    if (!session.rows[0]) return res.status(401).json({ error: 'login_required', error_description: 'Entre novamente no Sistema LEME.' });
    const code = crypto.randomBytes(32).toString('base64url');
    await query(`INSERT INTO calendar_mcp_oauth_codes
      (code_hash,client_id,redirect_uri,code_challenge,resource,scopes,colaborador_id,usuario,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '5 minutes')`, [
      keyHash(code), request.clientId, request.redirectUri, request.challenge, request.resource, request.scopes,
      session.rows[0].colaborador_id, session.rows[0].usuario || ''
    ]);
    const redirect = new URL(request.redirectUri);
    redirect.searchParams.set('code', code);
    if (request.state) redirect.searchParams.set('state', request.state);
    res.json({ redirect: redirect.toString() });
  });

  async function issueOauthTokens(record) {
    const accessToken = `leme_oauth_${crypto.randomBytes(32).toString('base64url')}`;
    const refreshToken = `leme_refresh_${crypto.randomBytes(40).toString('base64url')}`;
    const accessId = crypto.randomUUID();
    await query(`INSERT INTO calendar_mcp_oauth_access_tokens
      (id,token_hash,client_id,resource,scopes,colaborador_id,usuario,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 hour')`, [accessId, keyHash(accessToken), record.client_id, record.resource, record.scopes, record.colaborador_id, record.usuario || '']);
    await query(`INSERT INTO calendar_mcp_oauth_refresh_tokens
      (token_hash,client_id,resource,scopes,colaborador_id,usuario,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,now()+interval '30 days')`, [keyHash(refreshToken), record.client_id, record.resource, record.scopes, record.colaborador_id, record.usuario || '']);
    return { access_token: accessToken, token_type: 'Bearer', expires_in: 3600, refresh_token: refreshToken, scope: (record.scopes || []).join(' ') };
  }

  app.post('/oauth/token', async (req, res) => {
    await ensureTables();
    res.set('Cache-Control', 'no-store');
    const grantType = String(req.body?.grant_type || '');
    const clientId = String(req.body?.client_id || '');
    // O código e a renovação já nascem presos a um endereço; quem não o repete aqui usa o mesmo.
    const [table, secret] = grantType === 'authorization_code' ? ['codes WHERE code_hash', req.body?.code] : ['refresh_tokens WHERE token_hash', req.body?.refresh_token];
    const resource = String(req.body?.resource || '') || (await query(`SELECT resource FROM calendar_mcp_oauth_${table}=$1 LIMIT 1`, [keyHash(secret)])).rows[0]?.resource || '';
    if (!Object.hasOwn(RESOURCES, resource)) return res.status(400).json({ error: 'invalid_target', error_description: 'Recurso OAuth inválido.' });
    if (grantType === 'authorization_code') {
      const code = await query(`SELECT * FROM calendar_mcp_oauth_codes
        WHERE code_hash=$1 AND client_id=$2 AND redirect_uri=$3 AND resource=$4
          AND used_at IS NULL AND expires_at>now() LIMIT 1`, [keyHash(req.body?.code), clientId, String(req.body?.redirect_uri || ''), resource]);
      const record = code.rows[0];
      if (!record || pkceChallenge(req.body?.code_verifier) !== record.code_challenge) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'Código inválido, expirado ou PKCE incorreto.' });
      }
      await query('UPDATE calendar_mcp_oauth_codes SET used_at=now() WHERE code_hash=$1', [record.code_hash]);
      return res.json(await issueOauthTokens(record));
    }
    if (grantType === 'refresh_token') {
      const refreshed = await query(`SELECT * FROM calendar_mcp_oauth_refresh_tokens
        WHERE token_hash=$1 AND client_id=$2 AND resource=$3 AND revoked_at IS NULL AND expires_at>now() LIMIT 1`, [keyHash(req.body?.refresh_token), clientId, resource]);
      const record = refreshed.rows[0];
      if (!record) return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token inválido ou expirado.' });
      await query('UPDATE calendar_mcp_oauth_refresh_tokens SET revoked_at=now() WHERE token_hash=$1', [record.token_hash]);
      return res.json(await issueOauthTokens(record));
    }
    return res.status(400).json({ error: 'unsupported_grant_type' });
  });

  app.get('/api/calendar-mcp/status', async (_req, res) => {
    await ensureTables();
    const result = await query('SELECT id,label,created_by,created_at,last_used_at FROM calendar_mcp_keys WHERE revoked_at IS NULL ORDER BY created_at DESC');
    res.json({ ok: true, endpoint: '/mcp/calendar', keys: result.rows, active_count: result.rowCount });
  });

  app.post('/api/calendar-mcp/key', async (req, res) => {
    await ensureTables();
    await query('UPDATE calendar_mcp_keys SET revoked_at=now() WHERE revoked_at IS NULL');
    const token = `leme_cal_${crypto.randomBytes(32).toString('base64url')}`;
    const id = crypto.randomUUID();
    await query('INSERT INTO calendar_mcp_keys (id,key_hash,label,created_by) VALUES($1,$2,$3,$4)', [
      id, keyHash(token), String(req.body?.label || 'ChatGPT Calendários').slice(0, 80), String(req.auth?.colaborador_id || req.auth?.usuario || '')
    ]);
    res.status(201).json({ ok: true, id, api_key: token, endpoint: `${req.protocol}://${req.get('host')}/mcp/calendar`, warning: 'Copie agora. A chave não será exibida novamente.' });
  });

  app.delete('/api/calendar-mcp/keys', async (_req, res) => {
    await ensureTables();
    const result = await query('UPDATE calendar_mcp_keys SET revoked_at=now() WHERE revoked_at IS NULL RETURNING id');
    res.json({ ok: true, revoked: result.rowCount });
  });

  function mountMcp({ path, resource, serverInfo, instructions, tools, callTool, screens = [], textOnly = false }) {
  app.options(path, (_req, res) => res.status(204).end());
  app.all(path, async (req, res) => {
    if (req.method !== 'POST') return res.status(405).set('Allow', 'POST, OPTIONS').json(rpcError(null, -32000, 'Use POST para este endpoint MCP.'));
    const key = await authenticate(req, resource);
    if (!key) {
      const challenge = oauthChallenge(resource);
      res.set('WWW-Authenticate', challenge);
      return res.status(401).json({
        ...rpcError(req.body?.id, -32001, RESOURCES[resource].denied),
        _meta: { 'mcp/www_authenticate': [challenge] }
      });
    }

    const message = req.body || {};
    if (message.method === 'notifications/initialized') return res.status(202).end();
    if (message.method === 'initialize') {
      return res.json(jsonRpc(message.id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false }, ...(screens.length ? { resources: { listChanged: false }, extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [SCREEN_TYPE] } } } : {}) },
        serverInfo,
        instructions
      }));
    }
    if (message.method === 'ping') return res.json(jsonRpc(message.id, {}));
    if (message.method === 'tools/list') return res.json(jsonRpc(message.id, { tools }));
    if (screens.length && message.method === 'resources/list') return res.json(jsonRpc(message.id, { resources: screens.map(({ uri, name }) => ({ uri, name, mimeType: SCREEN_TYPE })) }));
    if (screens.length && message.method === 'resources/templates/list') return res.json(jsonRpc(message.id, { resourceTemplates: [] }));
    if (screens.length && message.method === 'resources/read') {
      // Conversa antiga pede o endereço de uma versão anterior: recebe a tela atual.
      const uri = String(message.params?.uri || ''), screen = screens.find(item => item.uri === uri || (item.family && uri.startsWith(item.family)));
      if (!screen) return res.json(rpcError(message.id, -32002, 'Tela não encontrada.'));
      return res.json(jsonRpc(message.id, { contents: [{ uri, mimeType: SCREEN_TYPE, text: screen.html, _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } }, 'openai/widgetDescription': screen.description } }] }));
    }
    if (message.method === 'tools/call') {
      const toolName = String(message.params?.name || '');
      try {
        const data = await callTool(toolName, message.params?.arguments || {}, key);
        await audit(key.id, toolName, true, { count: data?.count ?? data?.queued_count ?? null });
        return res.json(jsonRpc(message.id, contentResult(data, '', textOnly)));
      } catch (error) {
        await audit(key.id, toolName, false, { error: String(error.message || error).slice(0, 300) });
        return res.json(jsonRpc(message.id, {
          content: [{ type: 'text', text: error.message || String(error) }],
          ...(error.needsScope ? { _meta: { 'mcp/www_authenticate': [missingScope(resource, error.message)] } } : {}),
          isError: true
        }));
      }
    }
    return res.status(400).json(rpcError(message.id, -32601, `Método MCP não suportado: ${message.method || 'vazio'}`));
  });
  }

  mountMcp({
    path: '/mcp/calendar', resource: MCP_RESOURCE_URL, serverInfo: MCP_SERVER_INFO, tools: TOOLS, callTool,
    instructions: 'Acesso restrito aos calendários editoriais da LEME. Nunca fornece senhas, contatos, tokens, pastas privadas ou demais dados cadastrais.'
  });
  return { mountMcp };
}
