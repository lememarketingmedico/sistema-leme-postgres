import crypto from 'node:crypto';

const MCP_PROTOCOL_VERSION = '2025-06-18';
const MCP_SERVER_INFO = { name: 'leme-calendar', version: '1.0.0' };
const MAX_RANGE_DAYS = 120;
const MAX_BATCH = 100;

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
              script: { type: 'string' }, carousel_text: { type: 'string' }, notes: { type: 'string' }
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
              carousel_text: { type: 'string' }, notes: { type: 'string' }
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
  }
];

function keyHash(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function jsonRpc(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } };
}

function contentResult(data, message = '') {
  return {
    content: [{ type: 'text', text: message || JSON.stringify(data, null, 2) }],
    structuredContent: data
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
    updated_at: record.updated_at || null
  };
}

function applyEditorialFields(base, input, creating = false) {
  const result = { ...base };
  const mapping = {
    date: 'data_publicacao', title: 'titulo', theme: 'tema', format: 'formato', status: 'status', caption: 'legenda',
    script: 'roteiro', carousel_text: 'texto_carrossel', notes: 'observacoes'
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
  }
  return result;
}

export function registerCalendarMcp(app, deps) {
  const { query, upsertPublicacao, broadcastRealtime, queueCalendarMonth } = deps;

  async function ensureTables() {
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
  }

  async function authenticate(req) {
    await ensureTables();
    const auth = String(req.headers.authorization || '');
    const token = auth.toLowerCase().startsWith('bearer ')
      ? auth.slice(7).trim()
      : String(req.headers['x-api-key'] || req.headers['x-leme-calendar-key'] || '').trim();
    if (!token) return null;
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
      const found = await query('SELECT registro_id,data FROM publicacoes WHERE cliente_id=$1 AND data_publicacao BETWEEN $2::date AND $3::date ORDER BY data_publicacao,registro_id', [clientId, start, end]);
      const publications = found.rows.map(row => publicationView({ ...(row.data || {}), registro_id: row.registro_id }));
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

    throw new Error(`Ferramenta desconhecida: ${name}`);
  }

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

  app.options('/mcp/calendar', (_req, res) => res.status(204).end());
  app.all('/mcp/calendar', async (req, res) => {
    if (req.method !== 'POST') return res.status(405).set('Allow', 'POST, OPTIONS').json(rpcError(null, -32000, 'Use POST para este endpoint MCP.'));
    const key = await authenticate(req);
    if (!key) {
      res.set('WWW-Authenticate', 'Bearer realm="LEME Calendar MCP"');
      return res.status(401).json(rpcError(req.body?.id, -32001, 'Chave do MCP Calendários ausente ou inválida.'));
    }

    const message = req.body || {};
    if (message.method === 'notifications/initialized') return res.status(202).end();
    if (message.method === 'initialize') {
      return res.json(jsonRpc(message.id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: MCP_SERVER_INFO,
        instructions: 'Acesso restrito aos calendários editoriais da LEME. Nunca fornece senhas, contatos, tokens, pastas privadas ou demais dados cadastrais.'
      }));
    }
    if (message.method === 'ping') return res.json(jsonRpc(message.id, {}));
    if (message.method === 'tools/list') return res.json(jsonRpc(message.id, { tools: TOOLS }));
    if (message.method === 'tools/call') {
      const toolName = String(message.params?.name || '');
      try {
        const data = await callTool(toolName, message.params?.arguments || {}, key);
        await audit(key.id, toolName, true, { count: data?.count ?? data?.queued_count ?? null });
        return res.json(jsonRpc(message.id, contentResult(data)));
      } catch (error) {
        await audit(key.id, toolName, false, { error: String(error.message || error).slice(0, 300) });
        return res.json(jsonRpc(message.id, {
          content: [{ type: 'text', text: error.message || String(error) }],
          isError: true
        }));
      }
    }
    return res.status(400).json(rpcError(message.id, -32601, `Método MCP não suportado: ${message.method || 'vazio'}`));
  });
}
