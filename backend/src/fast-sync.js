import crypto from 'node:crypto';

// Sincronização das telas: o navegador diz a versão que já tem e recebe só o que mudou.
// As rotas /webhook/listar-* continuam iguais, porque o N8N também usa.
export const SYNC_TABLES = ['colaboradores', 'clientes', 'publicacoes', 'leme_profile', 'eventos', 'trafego_pago', 'prompt_templates'];
export const POST_STATUSES = ['Ideia', 'Em andamento', 'Concluídos', 'Publicado'];

export function tableVersion(hashes) {
  const total = crypto.createHash('sha1');
  for (const id of Object.keys(hashes).sort()) total.update(`${id}:${hashes[id]};`);
  return total.digest('hex').slice(0, 20);
}

// current: { id: marca } do banco. known: o que o navegador já tem. dirty: linhas que ele mexeu e quer conferir.
export function diffTable(current, known, dirty = []) {
  const changed = new Set(Object.keys(current).filter(id => known[id] !== current[id]));
  const removed = new Set(Object.keys(known).filter(id => !(id in current)));
  for (const id of dirty) (id in current ? changed : removed).add(String(id));
  return { changed, removed: [...removed] };
}

export function parseStatusItems(input) {
  if (!Array.isArray(input) || !input.length || input.length > 200) return null;
  const items = new Map();
  for (const item of input) {
    const id = String(item?.registro_id || '').trim();
    if (!id || !POST_STATUSES.includes(item?.status)) return null;
    items.set(id, item.status);
  }
  return [...items];
}

export function registerFastSync(app, { query, ok, fail, sanitizeRows, broadcastRealtime }) {
  const salt = crypto.createHash('sha256').update(`leme-sync-1|${process.env.N8N_LEME_SECRET || ''}`).digest('hex').slice(0, 24);
  // Últimas versões entregues, para responder a diferença numa ida só. Sem elas, o navegador manda o mapa dele.
  const recent = new Map();

  function remember(table, version, hashes) {
    const list = recent.get(table) || new Map();
    list.delete(version);
    list.set(version, hashes);
    if (list.size > 8) list.delete(list.keys().next().value);
    recent.set(table, list);
  }

  async function readTable(table, asked, auth) {
    // Administrador e equipe recebem campos diferentes destas tabelas, então cada nível tem a sua versão.
    const mark = ['colaboradores', 'leme_profile'].includes(table) ? `${salt}|2|${auth?.admin ? 'admin' : 'equipe'}` : salt;
    const marks = await query(`SELECT registro_id, left(md5($1 || data::text), 12) AS marca FROM ${table}`, [mark]);
    const current = Object.fromEntries(marks.rows.map(row => [row.registro_id, row.marca]));
    const version = tableVersion(current);
    remember(table, version, current);

    const known = asked.mapa && typeof asked.mapa === 'object' ? asked.mapa : recent.get(table)?.get(String(asked.versao || ''));
    const dirty = Array.isArray(asked.conferir) ? asked.conferir.map(String) : [];
    if (!dirty.length && asked.versao === version) return { versao: version, igual: true };
    if (asked.parcial && asked.versao && !known) return { precisa_mapa: true };

    if (!asked.parcial || !known) {
      const all = await query(`SELECT registro_id, data FROM ${table} ORDER BY updated_at DESC`);
      return { versao: version, completo: true, linhas: sanitizeRows(table, all.rows, auth), ...(asked.parcial ? { marcas: current } : {}) };
    }
    const { changed, removed } = diffTable(current, known, dirty);
    const rows = changed.size
      ? (await query(`SELECT registro_id, data FROM ${table} WHERE registro_id = ANY($1) ORDER BY updated_at DESC`, [[...changed]])).rows
      : [];
    return {
      versao: version,
      linhas: sanitizeRows(table, rows, auth),
      marcas: Object.fromEntries(rows.map(row => [row.registro_id, current[row.registro_id]])),
      removidos: removed
    };
  }

  app.post('/api/sincronizar', async (req, res) => {
    if (req.auth?.type !== 'session') fail('Sessão obrigatória.', 401);
    const asked = req.body?.tabelas || {};
    const tables = SYNC_TABLES.filter(table => asked[table] && typeof asked[table] === 'object');
    const results = await Promise.all(tables.map(async table => [table, await readTable(table, asked[table], req.auth)]));
    res.set('Cache-Control', 'no-store').json(ok({ tabelas: Object.fromEntries(results) }));
  });

  // Muda só o status. Mandar a publicação inteira pesava no celular e podia apagar a edição de outra pessoa.
  app.post('/api/publicacoes/status', async (req, res) => {
    const items = parseStatusItems(req.body?.itens);
    if (!items) fail('Envie de 1 a 200 publicações com um status válido.');
    const now = new Date().toISOString();
    const saved = await query(
      `UPDATE publicacoes p SET status = novo.status, updated_at = $3::timestamptz,
         data = p.data || jsonb_build_object('status', novo.status, 'updated_at', $3::text)
       FROM unnest($1::text[], $2::text[]) AS novo(id, status)
       WHERE p.registro_id = novo.id RETURNING p.registro_id`,
      [items.map(([id]) => id), items.map(([, status]) => status), now]
    );
    const ids = saved.rows.map(row => row.registro_id);
    if (ids.length) broadcastRealtime('publicacoes', 'updated', ids.join(','));
    res.json(ok({ salvos: ids, faltando: items.map(([id]) => id).filter(id => !ids.includes(id)) }));
  });
}
