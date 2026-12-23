// Relatório mensal completo: coleta cada fonte por conta própria, tenta de novo o que falhou
// e entrega um único PDF com tudo o que o cliente tem conectado.
import crypto from 'crypto';
import { healthText, reportHealth } from './report-health.js';
import { buildReportHtml, periodLabel } from './report-layout.js';

export const REPORT_SOURCES = {
  instagram: 'Instagram',
  google_business: 'Google Business',
  local_radar: 'Local Radar',
  site_analytics: 'Analytics do site'
};
const SOURCE_KEYS = Object.keys(REPORT_SOURCES);
const CONFIG_FIELD = {
  instagram: 'include_instagram', google_business: 'include_google_business',
  local_radar: 'include_local_radar', site_analytics: 'include_site_analytics'
};
const DEFAULT_REPORT_WEBHOOK = 'https://n8n.adati.app.br/webhook/leme-relatorio-integrado';
const DEFAULT_INSTAGRAM_WEBHOOK = 'https://n8n.adati.app.br/webhook/leme-instagram-recoletar';
const HOUR = 60 * 60 * 1000;

// Dias em que o relatório pode sair. Até o prazo, espera o que está conectado e ainda falta;
// do prazo em diante, sai com o que existir.
export function reportWindow(reportDay = 6) {
  const start = Math.min(28, Math.max(1, Number(reportDay) || 6));
  const deadline = Math.min(28, Math.max(10, start + 3));
  return { start, deadline, end: Math.min(28, deadline + 5) };
}

export function splitSections(sections = {}) {
  const ready = [], missing = [];
  for (const key of SOURCE_KEYS) {
    const item = sections[key];
    if (!item) continue;
    if (item.state === 'ready') ready.push({ key, label: REPORT_SOURCES[key] });
    else if (['waiting', 'failed'].includes(item.state)) missing.push({ key, label: REPORT_SOURCES[key], reason: item.reason });
  }
  return { ready, missing };
}

export function reportDecision({ day, time, config = {}, sections = {} }) {
  const window = reportWindow(config.report_day);
  if (config.enabled === false) return 'off';
  if (day < window.start || day > window.end || time < String(config.report_time || '10:00').slice(0, 5)) return 'out_of_window';
  const { ready, missing } = splitSections(sections);
  if (!ready.length) return 'empty';
  if (missing.length && day < window.deadline) return 'waiting';
  return 'send';
}

// Conectado = o cliente tem como fornecer o dado. Só o conectado pode segurar o envio.
export function sectionState({ selected, available, connected, status }) {
  if (!selected) return 'off';
  if (available) return 'ready';
  if (!connected) return 'not_connected';
  return status === 'failed' ? 'failed' : 'waiting';
}

// O que o botão "Enviar todos" faz com cada cliente. Nunca repete quem já recebeu nem quem ficou em dúvida.
export function sendAllState({ canSend, alreadySent, delivery }) {
  if (alreadySent) return 'sent';
  if (['pending', 'processing'].includes(delivery?.status)) return 'busy';
  if (['whatsapp_uncertain', 'timeout'].includes(delivery?.error_code)) return 'check';
  return canSend ? 'send' : 'empty';
}

// Nome do arquivo baixado, sem acento nem símbolo que o Windows recuse.
export function reportFileName(name = '', competence = '', kind = 'Completo') {
  const plain = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 -]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `Relatorio ${plain(kind)} - ${plain(name) || 'Cliente'} - ${competence}.pdf`;
}

const joinNames = names => names.length > 1 ? names.slice(0, -1).join(', ') + ' e ' + names.at(-1) : names[0] || '';

// Partes escolhidas no relatório específico, sempre na mesma ordem. Vazio = relatório completo.
export function chosenSections(value) {
  const asked = Array.isArray(value) ? value.map(String) : String(value || '').split(',');
  return SOURCE_KEYS.filter(key => asked.includes(key));
}

// Texto que acompanha o PDF no grupo.
export function reportCaption({ clientName, competence, included, missing = [], specific = false }) {
  const names = joinNames(included.map(item => item.label)), month = periodLabel(competence);
  return (specific ? `📄 *Relatório de ${names} — ${month}*\n\nSegue o relatório de *${clientName}*.` : `📊 *Relatório mensal completo — ${month}*\n\nSegue o relatório de *${clientName}*, com ${names} em um único PDF.`)
    + (missing.length ? `\n\n⚠️ Aviso interno: ficou de fora ${joinNames(missing.map(item => item.label))}, porque os dados não chegaram a tempo.` : '') + '\n\nLEME Marketing Médico';
}

// O N8N às vezes devolve o erro embrulhado, como 409 - "{\"ok\":false,\"error\":\"...\"}". Mostra só o texto.
export function readableError(message = '') {
  const text = String(message || '');
  const inner = text.replace(/\\+"/g, '"').match(/"error"\s*:\s*"([^"]+)"/);
  return inner ? inner[1] : text;
}

export function registerMonthlyReports(app, deps) {
  const {
    query, ok, fail, asJson, nowIso, dateOnly, booleanValue, saoPauloParts, broadcastRealtime, fetchWithTimeout,
    getClientRow, getClientIntegration, analyticsBundleForReport,
    ensureLocalRadarTables, localRadarExactMonthRange, localRadarResolveCompetence, localRadarClosedCompetenceKey, localRadarShiftMonthKey,
    googleBusinessPerformanceForClient, googleBusinessProfileSnapshotForClient, googleBusinessReviewsSnapshotForClient, googleBusinessConnectionState,
    radarRunScan, localRadarCanonicalizeScan, localRadarBuildMonthlySnapshot, fetchLocalRadarStaticMap, localRadarStaticMapPoint, radarAddRatings
  } = deps;

  function reportRange(competence = '') {
    const key = localRadarResolveCompetence(competence);
    const range = /^\d{4}-(0[1-9]|1[0-2])$/.test(key) ? localRadarExactMonthRange(key) : null;
    if (!range) fail('Competência inválida. Use AAAA-MM.');
    return { competence: key, startDate: range.start_date, endDate: range.end_date };
  }

  function configPublic(row = {}) {
    return {
      client_id: String(row.client_id || ''),
      enabled: row.enabled !== false,
      report_day: Number(row.report_day || 6),
      report_time: String(row.report_time || '10:00').slice(0, 5),
      include_instagram: row.include_instagram !== false,
      include_google_business: row.include_google_business !== false,
      include_local_radar: row.include_local_radar !== false,
      include_site_analytics: row.include_site_analytics !== false,
      deadline_day: reportWindow(row.report_day).deadline,
      updated_at: row.updated_at || null
    };
  }

  async function reportConfig(clientId) {
    const found = await query('SELECT * FROM integrated_report_configs WHERE client_id=$1 LIMIT 1', [clientId]);
    return configPublic({ ...(found.rows[0] || {}), client_id: clientId });
  }

  function deliveryPublic(row = {}) {
    return {
      id: String(row.id || ''), client_id: String(row.client_id || ''), competence: String(row.competence || ''),
      start_date: dateOnly(row.start_date), end_date: dateOnly(row.end_date), trigger_type: String(row.trigger_type || ''),
      status: String(row.status || ''), requested_by: String(row.requested_by || ''),
      n8n_execution_id: String(row.n8n_execution_id || ''), error_code: String(row.error_code || ''),
      error_message: readableError(row.error_message), file_reference: String(row.file_reference || ''),
      drive_file_id: String(row.drive_file_id || ''), attempts: Number(row.attempts || 0),
      missing: Array.isArray(row.missing) ? row.missing : [],
      sections: chosenSections(row.sections).map(key => REPORT_SOURCES[key]),
      sent_at: row.sent_at || null, created_at: row.created_at || null, updated_at: row.updated_at || null
    };
  }

  // ---------------------------------------------------------------- situação de cada fonte
  async function setSourceStatus(clientId, competence, source, status, detail = '', { attempt = true } = {}) {
    await query(
      `INSERT INTO integrated_source_status (client_id,competence,source,status,detail,attempts,last_attempt_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,now(),now())
       ON CONFLICT (client_id,competence,source) DO UPDATE SET status=$4,detail=$5,attempts=integrated_source_status.attempts+$6,last_attempt_at=now(),updated_at=now()`,
      [clientId, competence, source, status, String(detail || '').slice(0, 600), attempt ? 1 : 0]
    );
    broadcastRealtime('integrated_source_status', 'updated', String(clientId), { client_id: clientId, competence, source, status });
  }

  async function radarSnapshot(clientId, competence) {
    const result = await query(
      `SELECT s.* FROM local_radar_monthly_snapshots s
       LEFT JOIN local_radar_configs c ON c.client_id=s.client_id
       WHERE s.client_id=$1 AND s.competence=$2
       ORDER BY CASE WHEN s.keyword=COALESCE(c.keyword,'') THEN 0 ELSE 1 END, s.generated_at DESC LIMIT 1`,
      [clientId, competence]
    );
    return result.rows[0] || null;
  }

  async function availability(clientId, competence, config) {
    await ensureLocalRadarTables();
    const range = reportRange(competence);
    const [instagramRow, instagramEver, googleRow, radar, radarConfigRow, integration, siteRow, statusRows, client] = await Promise.all([
      query('SELECT * FROM integrated_instagram_snapshots WHERE client_id=$1 AND competence=$2 LIMIT 1', [clientId, range.competence]),
      query('SELECT 1 FROM integrated_instagram_snapshots WHERE client_id=$1 LIMIT 1', [clientId]),
      query('SELECT * FROM integrated_google_snapshots WHERE client_id=$1 AND competence=$2 LIMIT 1', [clientId, range.competence]),
      radarSnapshot(clientId, range.competence),
      query('SELECT place_id,keyword,gbp_location_name,monthly_enabled,monthly_day FROM local_radar_configs WHERE client_id=$1 LIMIT 1', [clientId]),
      getClientIntegration(clientId, false),
      query('SELECT data FROM analytics_snapshots WHERE client_id=$1 AND start_date=$2 AND end_date=$3 AND is_closed=true LIMIT 1', [clientId, range.startDate, range.endDate]),
      query('SELECT * FROM integrated_source_status WHERE client_id=$1 AND competence=$2', [clientId, range.competence]),
      getClientRow(clientId)
    ]);
    const status = Object.fromEntries(statusRows.rows.map(row => [row.source, row]));
    const radarConfig = radarConfigRow.rows[0] || {};
    const instagram = instagramRow.rows[0]?.data || null;
    const legacyGoogle = radar?.gbp?.available === true
      ? { performance: radar.gbp, keywords: radar.search_keywords || [], profile: radar.profile || {}, reviews: radar.reviews || {} } : null;
    const google = googleRow.rows[0]?.data || legacyGoogle;
    const gridReady = Array.isArray(radar?.radar?.points) && radar.radar.points.length > 0;
    const site = siteRow.rows[0]?.data || null;
    const hasInstagramUser = Boolean(client.usuario_instagram || client.conta_instagram || client.instagram || client.instagram_login || client.instagram_asset_id);

    const facts = {
      instagram: {
        available: Boolean(instagram),
        connected: status.instagram ? status.instagram.status !== 'not_connected' : Boolean(instagramEver.rows[0] || hasInstagramUser),
        off: 'Instagram sem acesso liberado para a Leme na Meta.', wait: 'O Instagram deste mês ainda não foi coletado.'
      },
      google_business: {
        available: Boolean(google), connected: Boolean(radarConfig.gbp_location_name),
        off: 'Perfil do Google não está ligado à conta Google da Leme.', wait: 'Os números do Google deste mês ainda não foram coletados.'
      },
      local_radar: {
        available: gridReady, connected: Boolean(radarConfig.place_id && radarConfig.keyword),
        off: 'Local Radar sem perfil ou palavra-chave configurada.', wait: 'O Local Radar deste mês ainda não foi rodado.'
      },
      site_analytics: {
        available: Boolean(site), connected: Boolean(integration?.site_url && integration?.analytics_key_encrypted),
        off: 'O site não está ligado ao LEME Analytics.', wait: 'Os acessos do site deste mês ainda não foram coletados.'
      }
    };
    const sections = {};
    for (const key of SOURCE_KEYS) {
      const fact = facts[key], row = status[key];
      const selected = config[CONFIG_FIELD[key]] !== false;
      const state = sectionState({ selected, available: fact.available, connected: fact.connected, status: row?.status });
      const running = row?.status === 'running' && Date.now() - new Date(row.updated_at).getTime() < 10 * 60 * 1000;
      const reason = state === 'not_connected' ? (key === 'instagram' && row?.detail ? row.detail : fact.off)
        : state === 'failed' ? (row?.detail || fact.wait)
          : state === 'waiting' ? fact.wait : '';
      sections[key] = {
        label: REPORT_SOURCES[key], selected, has_data: fact.available, available: state === 'ready', connected: fact.connected, state, running, reason,
        warning: state === 'ready' && ['warning', 'failed'].includes(row?.status) ? row.detail : '',
        last_attempt_at: row?.last_attempt_at || null
      };
    }
    return {
      range, sections, ...splitSections(sections), status, client, integration, radar, radarConfig,
      data: { instagram, google, site }, google_final: Boolean(googleRow.rows[0]?.is_final)
    };
  }

  // ---------------------------------------------------------------- coletas
  const running = new Set();
  async function guarded(clientId, competence, source, task) {
    const key = [clientId, competence, source].join('|');
    if (running.has(key)) return { ok: false, running: true };
    running.add(key);
    try {
      await setSourceStatus(clientId, competence, source, 'running', '', { attempt: false });
      const result = await task();
      await setSourceStatus(clientId, competence, source, result.status || 'ok', result.detail || '');
      return { ok: !['failed', 'not_connected'].includes(result.status), ...result };
    } catch (error) {
      const detail = String(error?.message || 'Falha na coleta.');
      console.warn('Relatório mensal:', source, clientId, detail);
      await setSourceStatus(clientId, competence, source, 'failed', detail).catch(() => {});
      return { ok: false, status: 'failed', detail };
    } finally { running.delete(key); }
  }

  const collectors = {
    async google_business(clientId, competence) {
      const range = reportRange(competence);
      const performance = await googleBusinessPerformanceForClient(clientId, range.competence);
      if (!performance || performance.available === false) {
        const linked = await query("SELECT 1 FROM local_radar_configs WHERE client_id=$1 AND gbp_location_name <> '' LIMIT 1", [clientId]);
        return { status: linked.rows[0] ? 'failed' : 'not_connected', detail: performance?.reason || 'O Google não devolveu os dados.' };
      }
      const [profile, reviews] = await Promise.all([
        googleBusinessProfileSnapshotForClient(clientId),
        googleBusinessReviewsSnapshotForClient(clientId, range.startDate, range.endDate)
      ]);
      // O Google só fecha os últimos dias do mês alguns dias depois.
      const settled = range.competence !== localRadarClosedCompetenceKey() || saoPauloParts().day >= 5;
      const isFinal = settled && !performance.stale;
      const data = { performance, keywords: performance.search_keywords || [], profile, reviews };
      await query(
        `INSERT INTO integrated_google_snapshots (client_id,competence,data,is_final,updated_at) VALUES ($1,$2,$3::jsonb,$4,now())
         ON CONFLICT (client_id,competence) DO UPDATE SET data=$3::jsonb,is_final=$4,updated_at=now()`,
        [clientId, range.competence, JSON.stringify(data), isFinal]
      );
      // A tela do Local Radar guardava "não vinculado" para sempre; agora recebe os números.
      await query(
        `UPDATE local_radar_monthly_snapshots SET gbp=$3::jsonb,search_keywords=$4::jsonb,profile=$5::jsonb,reviews=$6::jsonb
         WHERE client_id=$1 AND competence=$2 AND COALESCE(gbp->>'available','false')='false'`,
        [clientId, range.competence, JSON.stringify(performance), JSON.stringify(data.keywords), JSON.stringify(profile || {}), JSON.stringify(reviews || {})]
      );
      return performance.stale ? { status: 'warning', detail: performance.warning } : { status: 'ok' };
    },

    async site_analytics(clientId, competence, { force = false } = {}) {
      const range = reportRange(competence);
      const integration = await getClientIntegration(clientId, true);
      await analyticsBundleForReport(clientId, integration, range.startDate, range.endDate, { force });
      return { status: 'ok' };
    },

    async local_radar(clientId, competence, { force = false } = {}) {
      const range = reportRange(competence);
      const config = (await query('SELECT * FROM local_radar_configs WHERE client_id=$1 LIMIT 1', [clientId])).rows[0];
      if (!config?.place_id || !config?.keyword) return { status: 'not_connected', detail: 'Configure o perfil e a palavra-chave no Local Radar.' };
      const current = range.competence === localRadarClosedCompetenceKey();
      let scan = null;
      if (!force || !current) {
        // Aproveita uma análise recente em vez de pagar outra ao Google.
        const nextMonth = localRadarShiftMonthKey(range.competence, 1) + '-01';
        const found = await query(
          `SELECT * FROM local_radar_scans WHERE client_id=$1 AND place_id=$2 AND keyword=$3 AND grid_size=$4 AND radius_km=$5
             AND created_at >= ${current ? "now()-interval '7 days'" : '$6::date'} ${current ? '' : "AND created_at < $6::date + interval '1 month'"}
           ORDER BY created_at DESC LIMIT 1`,
          [clientId, config.place_id, config.keyword, config.grid_size, config.radius_km, ...(current ? [] : [nextMonth])]
        );
        const row = found.rows[0];
        if (row) scan = { ...row, center: { lat: Number(row.center_lat), lng: Number(row.center_lng) } };
      }
      if (!scan) {
        if (!current) fail('O Local Radar mostra a posição de hoje, então não dá para refazer um mês que já passou.', 409);
        scan = await radarRunScan({ client_id: clientId });
      }
      await localRadarBuildMonthlySnapshot(clientId, await localRadarCanonicalizeScan(scan), range.competence, { refresh: true });
      return { status: 'ok' };
    }
  };

  const n8nHeaders = () => ({
    'Content-Type': 'application/json',
    ...(process.env.N8N_LEME_SECRET ? { 'X-LEME-N8N-KEY': String(process.env.N8N_LEME_SECRET).trim() } : {}),
    ...(process.env.N8N_API_KEY ? { 'x-api-key': String(process.env.N8N_API_KEY).trim() } : {})
  });

  async function collectInstagram(clientId, competence) {
    const url = String(process.env.N8N_INSTAGRAM_RECOLLECT_WEBHOOK || DEFAULT_INSTAGRAM_WEBHOOK).trim();
    await setSourceStatus(clientId, competence, 'instagram', 'running', '', { attempt: false });
    let message = '';
    try {
      const response = await fetchWithTimeout(url, { method: 'POST', headers: n8nHeaders(), body: JSON.stringify({ client_id: clientId, competence }) }, 15000);
      if (response.ok) return { ok: true, running: true };
      message = 'O N8N recusou o pedido de coleta do Instagram (' + response.status + ').';
    } catch { message = 'O N8N não respondeu ao pedido de coleta do Instagram.'; }
    await setSourceStatus(clientId, competence, 'instagram', 'failed', message);
    return { ok: false, status: 'failed', detail: message };
  }

  function collectSource(clientId, competence, source, options = {}) {
    if (source === 'instagram') return collectInstagram(clientId, competence);
    return guarded(clientId, competence, source, () => collectors[source](clientId, competence, options));
  }

  async function activeClients() {
    return (await query("SELECT registro_id,nome_cliente FROM clientes WHERE status='Ativo' ORDER BY lower(nome_cliente)")).rows;
  }

  let collecting = false;
  async function collectDue() {
    if (collecting) return;
    collecting = true;
    try {
      await query(
        `UPDATE integrated_report_deliveries SET status='failed',error_code='timeout',error_message='O N8N não confirmou o envio. Confira o grupo antes de gerar de novo.',updated_at=now()
         WHERE status IN ('pending','processing') AND updated_at < now()-interval '3 hours'`
      );
      const day = saoPauloParts().day, competence = localRadarClosedCompetenceKey();
      for (const row of await activeClients()) {
        const clientId = row.registro_id;
        try {
          const config = await reportConfig(clientId);
          if (!config.enabled || day > reportWindow(config.report_day).end) continue;
          const source = await availability(clientId, competence, config);
          for (const key of ['site_analytics', 'local_radar', 'google_business']) {
            const section = source.sections[key], status = source.status[key];
            if (!section.selected) continue;
            const outdatedGoogle = key === 'google_business' && section.available && !source.google_final && day >= 5;
            if (section.available && !outdatedGoogle) continue;
            const tryLink = key === 'google_business' && !section.connected && Boolean(source.radarConfig.place_id);
            if (!section.connected && !tryLink) continue;
            if (key !== 'site_analytics' && day < Math.min(3, config.report_day)) continue;
            // Quem já tem o Local Radar automático roda no dia dele; a coleta só cobre se passar do dia.
            if (key === 'local_radar') {
              const ownDay = Number(source.radarConfig.monthly_day || 1);
              if (source.radarConfig.monthly_enabled && day <= ownDay && day < config.report_day - 1) continue;
              if (Number(status?.attempts || 0) >= 6) continue;
            }
            const wait = tryLink ? 24 * HOUR : 3 * HOUR;
            if (status?.last_attempt_at && Date.now() - new Date(status.last_attempt_at).getTime() < wait) continue;
            await collectSource(clientId, competence, key);
          }
        } catch (error) { console.error('Relatório mensal, coleta:', clientId, error.message); }
      }
    } finally { collecting = false; }
  }

  // Google sem vínculo também entra: o sistema tenta ligar o perfil sozinho pelo cadastro do Local Radar.
  const canLinkGoogle = source => source.sections.google_business.state === 'not_connected' && Boolean(source.radarConfig.place_id);

  async function collectGoogle(competence = localRadarClosedCompetenceKey()) {
    const pending = [];
    for (const row of await activeClients()) {
      const source = await availability(row.registro_id, competence, await reportConfig(row.registro_id));
      if (['waiting', 'failed'].includes(source.sections.google_business.state) || canLinkGoogle(source)) pending.push(row.registro_id);
    }
    for (const clientId of pending) await collectSource(clientId, competence, 'google_business');
    return pending.length;
  }

  // ---------------------------------------------------------------- montagem do conteúdo
  async function mapPayload(scan = {}) {
    if (!Array.isArray(scan.points) || !scan.points.length) return null;
    let staticMap = null;
    for (let attempt = 0; attempt < 3 && !staticMap; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 1000));
      staticMap = await fetchLocalRadarStaticMap(scan).catch(() => null);
    }
    if (!staticMap) return { available: false, reason: 'Mapa-base indisponível; confira GOOGLE_MAPS_BACKEND_KEY.', points: [] };
    const grid = Math.max(1, Number(scan.grid_size || 5));
    return {
      available: true, mime_type: 'image/png', data_base64: staticMap.buffer.toString('base64'),
      width: staticMap.width, height: staticMap.height, grid_size: Number(scan.grid_size || 0),
      points: scan.points.map((point, index) => {
        const pos = localRadarStaticMapPoint(staticMap, point);
        return {
          row: Number(point.row ?? Math.floor(index / grid)), col: Number(point.col ?? index % grid),
          position: point.position == null ? null : Number(point.position),
          x_percent: Math.max(0, Math.min(100, pos.x / staticMap.width * 100)),
          y_percent: Math.max(0, Math.min(100, pos.y / staticMap.height * 100))
        };
      })
    };
  }

  // Perfil, concorrentes com avaliação e mudança de lugar, e mapa: usado no mensal e nos PDFs do Local Radar.
  async function radarSource({ scan = {}, competitors = [], comparison = {} }) {
    const before = new Map((comparison.competitors || []).map(item => [String(item.placeId || ''), item.previous_rank]));
    const rated = await radarAddRatings(competitors, scan.id).catch(error => { console.warn('Local Radar, avaliações:', error.message); return competitors; });
    return {
      radar: scan, comparison: comparison.radar || {}, map: await mapPayload(scan),
      competitors: rated.map((item, index) => ({ ...item, current_rank: index + 1, previous_rank: before.get(String(item.placeId || '')) ?? null }))
    };
  }

  // Números do mês anterior, para mostrar o que subiu e o que caiu.
  async function previousSources(clientId, competence) {
    const range = reportRange(localRadarShiftMonthKey(competence, -1));
    const [instagram, google, radar, site] = await Promise.all([
      query('SELECT data FROM integrated_instagram_snapshots WHERE client_id=$1 AND competence=$2 LIMIT 1', [clientId, range.competence]),
      query('SELECT data FROM integrated_google_snapshots WHERE client_id=$1 AND competence=$2 LIMIT 1', [clientId, range.competence]),
      radarSnapshot(clientId, range.competence),
      query('SELECT data FROM analytics_snapshots WHERE client_id=$1 AND start_date=$2 AND end_date=$3 AND is_closed=true LIMIT 1', [clientId, range.startDate, range.endDate])
    ]);
    return {
      instagram: instagram.rows[0]?.data || {}, site_analytics: site.rows[0]?.data || {},
      google_business: google.rows[0]?.data || (radar?.gbp?.available === true ? { performance: radar.gbp } : {})
    };
  }

  // No relatório específico vale o que foi escolhido na hora, sem mexer na composição do automático.
  const withSections = (config, sections) => sections.length ? { ...config, ...Object.fromEntries(SOURCE_KEYS.map(key => [CONFIG_FIELD[key], sections.includes(key)])) } : config;

  async function reportContext(delivery) {
    const sections = chosenSections(delivery.sections), config = withSections(await reportConfig(delivery.client_id), sections);
    let source = await availability(delivery.client_id, delivery.competence, config);
    // O site é rápido: vale uma última tentativa na hora de montar.
    if (source.sections.site_analytics.connected && ['waiting', 'failed'].includes(source.sections.site_analytics.state)) {
      await collectSource(delivery.client_id, source.range.competence, 'site_analytics');
      source = await availability(delivery.client_id, delivery.competence, config);
    }
    if (!source.ready.length) {
      const error = new Error('Nenhuma fonte conectada tem dados deste mês.');
      error.status = 409; error.code = 'no_sources'; throw error;
    }
    const has = key => source.sections[key].state === 'ready';
    const { client, radar, data } = source, competence = source.range.competence;
    const sources = {
      instagram: has('instagram') ? data.instagram : null,
      google_business: has('google_business') ? data.google : null,
      local_radar: has('local_radar') ? await radarSource({ scan: radar.radar, competitors: radar.competitors || [], comparison: radar.comparison || {} }) : null,
      site_analytics: has('site_analytics') ? data.site : null
    };
    const html = buildReportHtml({ client, competence, sources, previous: await previousSources(delivery.client_id, competence) });
    // O mapa já está dentro do HTML; não precisa viajar duas vezes.
    if (sources.local_radar?.map) delete sources.local_radar.map.data_base64;
    return {
      html, file_name: reportFileName(client.nome_cliente, competence, sections.length ? joinNames(source.ready.map(item => item.label)) : 'Completo'),
      caption: reportCaption({ clientName: client.nome_cliente || 'cliente', competence, included: source.ready, missing: source.missing, specific: sections.length > 0 }),
      // Só o relatório completo vai para a pasta do mês no Drive.
      save_to_drive: !sections.length && delivery.trigger_type !== 'download',
      delivery: deliveryPublic(delivery), config,
      period: { competence: source.range.competence, start_date: source.range.startDate, end_date: source.range.endDate },
      client: {
        id: delivery.client_id, nome_cliente: client.nome_cliente || '', especialidade: client.especialidade || '', cidade: client.cidade || '',
        instagram: client.instagram || client.conta_instagram || '', site_url: source.integration?.site_url || client.site_url || '',
        drive_folder_id: client.drive_folder_id || client.banco_google || '', logo_url: client.logo_url || '', telefone: client.telefone_doutor || client.telefone || ''
      },
      sources, included: source.ready, missing: source.missing, availability: source.sections, generated_at: nowIso()
    };
  }

  // ---------------------------------------------------------------- entregas
  async function updateDelivery(deliveryId, patch = {}) {
    const status = String(patch.status || '');
    if (!['pending', 'processing', 'sent', 'failed'].includes(status)) fail('Status de relatório integrado inválido.');
    if (!/^[0-9a-f-]{36}$/i.test(String(deliveryId || ''))) fail('Execução do relatório integrado não encontrada.', 404);
    // Um aviso atrasado nunca desfaz um envio que já foi confirmado.
    const result = await query(
      `UPDATE integrated_report_deliveries SET status=CASE WHEN status='sent' THEN 'sent' ELSE $2 END,
       n8n_execution_id=COALESCE(NULLIF($3,''),n8n_execution_id),
       error_code=CASE WHEN status='sent' THEN error_code ELSE $4 END,error_message=CASE WHEN status='sent' THEN error_message ELSE $5 END,
       file_reference=COALESCE(NULLIF($6,''),file_reference),drive_file_id=COALESCE(NULLIF($7,''),drive_file_id),
       missing=COALESCE($8::jsonb,missing),
       sent_at=CASE WHEN $2='sent' THEN COALESCE(sent_at,now()) ELSE sent_at END,updated_at=now() WHERE id=$1 RETURNING *`,
      [deliveryId, status, String(patch.n8n_execution_id || ''), String(patch.error_code || ''), String(patch.error_message || '').slice(0, 1000),
        String(patch.file_reference || '').slice(0, 2000), String(patch.drive_file_id || '').slice(0, 300), patch.missing ? JSON.stringify(patch.missing) : null]
    );
    if (!result.rows[0]) fail('Execução do relatório integrado não encontrada.', 404);
    broadcastRealtime('integrated_report_deliveries', 'updated', String(deliveryId), { client_id: result.rows[0].client_id, status: result.rows[0].status });
    return result.rows[0];
  }

  // Cria a entrega do mês ou retoma a que falhou. O banco garante que só um pedido por vez leva.
  // Quando não dá para saber se o WhatsApp entregou, não repete: a equipe confere o grupo.
  async function claimScheduled(clientId, range) {
    const claimed = await query(
      `INSERT INTO integrated_report_deliveries (client_id,competence,start_date,end_date,trigger_type,requested_by,status,dedupe_key,attempts)
       VALUES ($1,$2,$3,$4,'scheduled','n8n_schedule','pending',$5,1)
       ON CONFLICT (dedupe_key) DO UPDATE SET status='pending',attempts=integrated_report_deliveries.attempts+1,error_code='',error_message='',updated_at=now()
       WHERE (integrated_report_deliveries.status='failed' AND integrated_report_deliveries.attempts < 8
           AND integrated_report_deliveries.error_code NOT IN ('whatsapp_uncertain','timeout')
           AND integrated_report_deliveries.updated_at < now()-interval '60 minutes')
         OR (integrated_report_deliveries.status IN ('pending','processing') AND integrated_report_deliveries.attempts < 3
           AND integrated_report_deliveries.updated_at < now()-interval '45 minutes')
       RETURNING *`,
      [clientId, range.competence, range.startDate, range.endDate, 'integrated:scheduled:' + clientId + ':' + range.competence]
    );
    return claimed.rows[0] || null;
  }

  async function dueReports() {
    const local = saoPauloParts(), range = reportRange(localRadarClosedCompetenceKey()), reports = [];
    // Pedido manual que o N8N não recebeu na hora sai aqui, na checagem de 15 em 15 minutos.
    const manual = await query(
      `UPDATE integrated_report_deliveries SET attempts=attempts+1,updated_at=now()
       WHERE trigger_type IN ('manual','specific') AND status='pending' AND attempts < 3 AND created_at > now()-interval '1 day'
         AND updated_at < now()-interval '2 minutes' RETURNING *`
    );
    for (const row of manual.rows) reports.push({ delivery_id: String(row.id), client_id: row.client_id, competence: row.competence });
    for (const client of await activeClients()) {
      const clientId = client.registro_id;
      try {
        const config = await reportConfig(clientId), window = reportWindow(config.report_day);
        if (!config.enabled || local.day < window.start || local.day > window.end) continue;
        const done = await query("SELECT 1 FROM integrated_report_deliveries WHERE client_id=$1 AND competence=$2 AND status='sent' AND (trigger_type='scheduled' OR (trigger_type='manual' AND missing='[]'::jsonb)) LIMIT 1", [clientId, range.competence]);
        if (done.rows[0]) continue;
        const { sections } = await availability(clientId, range.competence, config);
        if (reportDecision({ day: local.day, time: local.time, config, sections }) !== 'send') continue;
        const delivery = await claimScheduled(clientId, range);
        if (delivery) reports.push({ delivery_id: String(delivery.id), client_id: clientId, competence: range.competence });
      } catch (error) { console.error('Relatório mensal, envio:', clientId, error.message); }
    }
    return { date: local.date, time: local.time, reports };
  }

  // Confere se dá para montar. No específico, tudo o que foi escolhido precisa ter dados.
  async function readySource(clientId, competence, sections) {
    const source = await availability(clientId, competence, withSections(await reportConfig(clientId), sections));
    const absent = sections.filter(key => source.sections[key].state !== 'ready').map(key => REPORT_SOURCES[key]);
    if (absent.length) fail('Ainda não há dados deste mês de ' + joinNames(absent) + '.', 409);
    if (!source.ready.length) fail('Ainda não há dados deste mês para montar o relatório.', 409);
    return source;
  }

  async function requestDelivery(clientId, competence, { allowPartial = false, requestedBy = 'sistema', sections = [] } = {}) {
    const range = reportRange(competence), source = await readySource(clientId, range.competence, sections), type = sections.length ? 'specific' : 'manual';
    if (source.missing.length && !allowPartial) fail('Ainda falta: ' + source.missing.map(item => item.label).join(', ') + '.', 409);
    const busy = await query("SELECT 1 FROM integrated_report_deliveries WHERE client_id=$1 AND competence=$2 AND status IN ('pending','processing') AND updated_at > now()-interval '10 minutes' AND sections=$3::jsonb LIMIT 1", [clientId, range.competence, JSON.stringify(sections)]);
    if (busy.rows[0]) fail('Este relatório já está sendo gerado. Aguarde alguns minutos.', 409);
    const created = await query(
      `INSERT INTO integrated_report_deliveries (id,client_id,competence,start_date,end_date,trigger_type,requested_by,status,sections)
       VALUES ($1,$2,$3,$4,$5,$7,$6,'pending',$8::jsonb) RETURNING *`,
      [crypto.randomUUID(), clientId, range.competence, range.startDate, range.endDate, requestedBy, type, JSON.stringify(sections)]
    );
    const delivery = created.rows[0];
    const url = String(process.env.N8N_INTEGRATED_REPORT_WEBHOOK || DEFAULT_REPORT_WEBHOOK).trim();
    try {
      const response = await fetchWithTimeout(url, { method: 'POST', headers: n8nHeaders(), body: JSON.stringify({
        action: 'generate_integrated_report', delivery_id: String(delivery.id), client_id: clientId, competence: range.competence, trigger: 'manual'
      }) }, 15000);
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.ok !== false) {
        // O N8N já pode ter começado: só avança quem ainda está na fila.
        await query("UPDATE integrated_report_deliveries SET status='processing',n8n_execution_id=$2,updated_at=now() WHERE id=$1 AND status='pending'", [delivery.id, String(result.execution_id || '')]);
        return { delivery, queued: false };
      }
      console.warn('Relatório mensal: N8N respondeu', response.status, String(result?.error || result?.message || '').slice(0, 200));
    } catch (error) { console.warn('Relatório mensal: N8N sem resposta:', error.message); }
    return { delivery, queued: true };
  }

  // ---------------------------------------------------------------- baixar sem enviar
  // O N8N monta o mesmo PDF do WhatsApp e devolve aqui. Nada é enviado, salvo no Drive ou marcado como entregue.
  const downloads = new Map();
  async function downloadReport(clientId, competence, sections = []) {
    const range = reportRange(competence);
    const source = await readySource(clientId, range.competence, sections), key = [clientId, range.competence, ...sections].join('|');
    if ([...downloads.values()].some(item => item.key === key)) fail('Este PDF já está sendo preparado. Aguarde um instante.', 409);
    const file = await renderPdf({ key, client_id: clientId, competence: range.competence, start_date: range.startDate, end_date: range.endDate, sections });
    return { file, name: reportFileName(source.client.nome_cliente, range.competence, sections.length ? joinNames(source.ready.map(item => item.label)) : 'Completo') };
  }

  // request.html já vem pronto nos PDFs do Local Radar; no mensal, o conteúdo é montado quando o N8N pergunta.
  async function renderPdf(request, timeout = 120000) {
    const { client_id: clientId, competence } = request, id = 'download-' + crypto.randomUUID();
    const refused = new Promise((_resolve, reject) => { downloads.set(id, { ...request, id, trigger_type: 'download', status: 'processing', reject }); });
    refused.catch(() => {});
    const url = String(process.env.N8N_INTEGRATED_REPORT_WEBHOOK || DEFAULT_REPORT_WEBHOOK).trim().replace(/\/+$/, '') + '-pdf';
    const generate = async () => {
      let response;
      try {
        response = await fetchWithTimeout(url, { method: 'POST', headers: n8nHeaders(), body: JSON.stringify({
          action: 'download_integrated_report', delivery_id: id, client_id: clientId, competence, trigger: 'download'
        }) }, timeout);
      } catch { fail('O N8N não respondeu a tempo. Tente baixar de novo em um minuto.', 502); }
      const file = Buffer.from(await response.arrayBuffer());
      if (response.ok && file.subarray(0, 5).toString('latin1') === '%PDF-') return file;
      console.warn('Relatório mensal: download, N8N respondeu', response.status);
      // O motivo de verdade chega pelo aviso de falha do fluxo; dá um instante para ele chegar.
      await new Promise(resolve => setTimeout(resolve, 1500));
      fail('O N8N não devolveu o PDF. Tente de novo em um minuto.', 502);
    };
    try { return await Promise.race([generate(), refused]); } finally { downloads.delete(id); }
  }

  // PDF de uma análise do Local Radar (GBP LEME), com o mesmo layout dos demais.
  async function radarPdf({ scan, client, performance, snapshot }) {
    const comparison = snapshot?.comparison || {}, gbp = comparison.gbp || {};
    const earlier = key => gbp[key]?.available ? gbp[key].previous : null;
    const day = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(scan.created_at || scan.createdAt || Date.now()));
    const html = buildReportHtml({
      client, note: snapshot?.competence ? periodLabel(snapshot.competence) : 'Análise de ' + day,
      sources: { google_business: performance?.available ? { performance } : null, local_radar: await radarSource({ scan, competitors: scan.competitors || [], comparison }) },
      previous: { google_business: { performance: { impressions: { total: earlier('impressions') }, actions: { total: earlier('interactions'), calls: earlier('calls'), directions: earlier('directions') } } } }
    });
    return renderPdf({ html, key: 'radar|' + scan.id, client_id: String(scan.client_id || 'analise-rapida'), competence: snapshot?.competence || localRadarClosedCompetenceKey() }, 60000);
  }

  // ---------------------------------------------------------------- enviar todos
  // Um cliente por vez, para o N8N não montar vários PDFs ao mesmo tempo.
  let sendingAll = null;
  async function sendAll(competence, clientIds, requestedBy) {
    const range = reportRange(competence);
    if (sendingAll) fail('Os relatórios já estão saindo. Acompanhe pela lista.', 409);
    const chosen = new Set(clientIds.map(String)), overview = await clientsOverview(range);
    const waiting = new Set(overview.filter(client => chosen.has(client.id) && client.send_all === 'send').map(client => client.id));
    if (sendingAll) fail('Os relatórios já estão saindo. Acompanhe pela lista.', 409);
    if (!waiting.size) fail('Nenhum relatório novo para enviar neste mês.', 409);
    const started = waiting.size;
    sendingAll = { competence: range.competence, waiting };
    (async () => {
      for (const clientId of [...waiting]) {
        try {
          const now = await query("SELECT 1 FROM integrated_report_deliveries WHERE client_id=$1 AND competence=$2 AND status='sent' AND trigger_type<>'specific' LIMIT 1", [clientId, range.competence]);
          if (now.rows[0]) continue;
          const { delivery, queued } = await requestDelivery(clientId, range.competence, { allowPartial: true, requestedBy });
          waiting.delete(clientId);
          for (let tries = 0; !queued && tries < 36; tries++) {
            await new Promise(resolve => setTimeout(resolve, 5000));
            const row = (await query('SELECT status FROM integrated_report_deliveries WHERE id=$1', [delivery.id])).rows[0];
            if (!row || ['sent', 'failed'].includes(row.status)) break;
          }
        } catch (error) { console.error('Relatório mensal, enviar todos:', clientId, error.message); }
        finally { waiting.delete(clientId); }
      }
    })().finally(() => { sendingAll = null; });
    return started;
  }

  // ---------------------------------------------------------------- rotas das telas
  app.get('/api/clients/:clientId/integrated-report', async (req, res) => {
    const clientId = String(req.params.clientId || ''); await getClientRow(clientId);
    const config = await reportConfig(clientId), range = reportRange(String(req.query.competence || ''));
    const source = await availability(clientId, range.competence, config);
    const reports = await query('SELECT * FROM integrated_report_deliveries WHERE client_id=$1 ORDER BY created_at DESC LIMIT 50', [clientId]);
    res.json(ok({
      config, competence: range.competence, availability: source.sections, ready: source.ready.length > 0 && !source.missing.length,
      can_send: source.ready.length > 0, missing: source.missing, reports: reports.rows.map(deliveryPublic)
    }));
  });

  app.put('/api/clients/:clientId/integrated-report/config', async (req, res) => {
    const clientId = String(req.params.clientId || ''); await getClientRow(clientId);
    const current = await reportConfig(clientId), body = asJson(req.body);
    const day = Math.min(28, Math.max(1, Number(body.report_day ?? current.report_day) || 6));
    const time = String(body.report_time ?? current.report_time).slice(0, 5);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('Informe um horário válido.');
    const values = SOURCE_KEYS.map(key => booleanValue(body[CONFIG_FIELD[key]], current[CONFIG_FIELD[key]]));
    if (!values.some(Boolean)) fail('Selecione pelo menos uma seção para o relatório.');
    const saved = await query(
      `INSERT INTO integrated_report_configs (client_id,enabled,report_day,report_time,include_instagram,include_google_business,include_local_radar,include_site_analytics,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT (client_id) DO UPDATE SET enabled=$2,report_day=$3,report_time=$4,
       include_instagram=$5,include_google_business=$6,include_local_radar=$7,include_site_analytics=$8,updated_at=now() RETURNING *`,
      [clientId, booleanValue(body.enabled, current.enabled), day, time, ...values]
    );
    res.json(ok({ config: configPublic(saved.rows[0]) }));
  });

  app.post('/api/clients/:clientId/integrated-report/request', async (req, res) => {
    const clientId = String(req.params.clientId || ''), body = asJson(req.body); await getClientRow(clientId);
    if (sendingAll?.waiting.has(clientId)) fail('Este relatório já está na fila de envio.', 409);
    const sections = chosenSections(body.sections);
    if (body.sections !== undefined && !sections.length) fail('Escolha pelo menos uma parte do relatório.');
    const { delivery, queued } = await requestDelivery(clientId, String(body.competence || ''), {
      sections, allowPartial: booleanValue(body.allow_partial, false), requestedBy: String(req.auth?.usuario || req.auth?.colaborador_id || 'sistema')
    });
    res.status(202).json(ok({
      queued, message: queued ? 'O N8N não respondeu agora. O relatório ficou na fila e sai em até 15 minutos.' : sections.length ? 'Relatório sendo gerado e enviado.' : 'Relatório completo sendo gerado e enviado.',
      delivery: deliveryPublic(delivery)
    }));
  });

  app.get('/api/clients/:clientId/integrated-report/pdf', async (req, res) => {
    const clientId = String(req.params.clientId || ''); await getClientRow(clientId);
    const sections = chosenSections(req.query.sections);
    if (req.query.sections !== undefined && !sections.length) fail('Escolha pelo menos uma parte do relatório.');
    const { file, name } = await downloadReport(clientId, String(req.query.competence || ''), sections);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file);
  });

  app.post('/api/integrated-reports/send-all', async (req, res) => {
    const body = asJson(req.body), ids = Array.isArray(body.client_ids) ? body.client_ids.slice(0, 200) : [];
    if (!ids.length) fail('Escolha os clientes que vão receber.');
    const started = await sendAll(String(body.competence || ''), ids, String(req.auth?.usuario || req.auth?.colaborador_id || 'sistema'));
    res.status(202).json(ok({ started }));
  });

  app.post('/api/clients/:clientId/integrated-report/collect', async (req, res) => {
    const clientId = String(req.params.clientId || ''), body = asJson(req.body), source = String(body.source || ''); await getClientRow(clientId);
    if (!REPORT_SOURCES[source]) fail('Fonte inválida.');
    const range = reportRange(String(body.competence || ''));
    if (range.competence > localRadarClosedCompetenceKey()) fail('Este mês ainda não terminou.', 409);
    const task = collectSource(clientId, range.competence, source, { force: true });
    // O Local Radar demora; a tela acompanha pela situação da fonte.
    if (source === 'local_radar') { task.catch(console.error); return res.status(202).json(ok({ running: true })); }
    res.json(ok({ result: await task }));
  });

  // Última vez que o N8N perguntou o que enviar. Depois de reiniciar, conta a partir da subida.
  let n8nSeenAt = Date.now();

  async function clientsOverview(range) {
    const clients = [];
    const latest = await query('SELECT DISTINCT ON (client_id) * FROM integrated_report_deliveries WHERE competence=$1 AND trigger_type<>\'specific\' ORDER BY client_id, created_at DESC', [range.competence]);
    const sent = await query("SELECT DISTINCT client_id FROM integrated_report_deliveries WHERE competence=$1 AND status='sent' AND trigger_type<>'specific'", [range.competence]);
    const already = new Set(sent.rows.map(row => row.client_id));
    const deliveries = new Map(latest.rows.map(row => [row.client_id, deliveryPublic(row)]));
    for (const row of await activeClients()) {
      const config = await reportConfig(row.registro_id), source = await availability(row.registro_id, range.competence, config);
      const canSend = source.ready.length > 0, delivery = deliveries.get(row.registro_id) || null;
      const queued = sendingAll?.competence === range.competence && sendingAll.waiting.has(row.registro_id);
      clients.push({
        id: row.registro_id, name: row.nome_cliente, config, sections: source.sections, missing: source.missing,
        can_send: canSend, ready: canSend && !source.missing.length, delivery, queued,
        already_sent: already.has(row.registro_id), send_all: queued ? 'busy' : sendAllState({ canSend, alreadySent: already.has(row.registro_id), delivery })
      });
    }
    return clients;
  }

  // Confere sempre o mês que acabou de fechar, que é o próximo a sair.
  async function healthCheck(google, known = null) {
    const range = reportRange(localRadarClosedCompetenceKey());
    const before = reportRange(localRadarShiftMonthKey(range.competence, -1));
    const [clients, sent, instagram, googleBefore, site] = await Promise.all([
      known || clientsOverview(range),
      query("SELECT DISTINCT client_id FROM integrated_report_deliveries WHERE competence=$1 AND status='sent' AND trigger_type<>'specific'", [range.competence]),
      query('SELECT client_id FROM integrated_instagram_snapshots WHERE competence=$1', [before.competence]),
      query('SELECT client_id FROM integrated_google_snapshots WHERE competence=$1', [before.competence]),
      query('SELECT DISTINCT client_id FROM analytics_snapshots WHERE start_date=$1 AND end_date=$2', [before.startDate, before.endDate])
    ]);
    const ids = result => new Set(result.rows.map(row => row.client_id));
    const already = ids(sent), had = { instagram: ids(instagram), google_business: ids(googleBefore), site_analytics: ids(site) };
    const problems = reportHealth({
      day: saoPauloParts().day, google, n8nSeenAt,
      clients: clients.map(client => ({
        name: client.name, enabled: client.config.enabled, window: reportWindow(client.config.report_day), sent: already.has(client.id), delivery: client.delivery,
        ...splitSections(client.sections),
        lost: Object.keys(had).filter(key => client.sections[key].state === 'not_connected' && had[key].has(client.id)).map(key => ({ label: REPORT_SOURCES[key] }))
      }))
    });
    return { problems, checked_at: nowIso() };
  }

  app.get('/api/integrated-reports/overview', async (req, res) => {
    const range = reportRange(String(req.query.competence || '')), clients = await clientsOverview(range);
    const { day } = saoPauloParts(), current = range.competence === localRadarClosedCompetenceKey();
    for (const client of clients) {
      const window = reportWindow(client.config.report_day);
      client.auto_send = !current || day > window.end ? 'past' : day < window.start ? 'scheduled' : 'open';
    }
    const google = await googleBusinessConnectionState();
    res.json(ok({ competence: range.competence, clients, google: { state: google.state, message: google.message || '', account_email: google.account_email || '' }, health: await healthCheck(google, current ? clients : null) }));
  });

  app.post('/api/integrated-reports/collect-missing', async (req, res) => {
    const range = reportRange(String(asJson(req.body).competence || ''));
    if (range.competence > localRadarClosedCompetenceKey()) fail('Este mês ainda não terminou.', 409);
    const jobs = [];
    for (const row of await activeClients()) {
      const source = await availability(row.registro_id, range.competence, await reportConfig(row.registro_id));
      for (const item of source.missing) jobs.push([row.registro_id, item.key]);
      if (canLinkGoogle(source)) jobs.push([row.registro_id, 'google_business']);
    }
    (async () => { for (const [clientId, source] of jobs) await collectSource(clientId, range.competence, source); })().catch(console.error);
    res.status(202).json(ok({ started: jobs.length }));
  });

  // ---------------------------------------------------------------- rotas do N8N
  app.post('/api/automations/integrated-reports/instagram-snapshot', async (req, res) => {
    const body = asJson(req.body), clientId = String(body.client_id || body.cliente_id || ''), range = reportRange(String(body.competence || body.competencia || ''));
    await getClientRow(clientId);
    const data = { ...asJson(body.data || body.instagram || body.report_data) };
    if (!Object.keys(data).length) fail('Envie os dados validados do Instagram em data.');
    delete data.historico_seguidores; delete data.clientes_nao_encontrados;
    // Uma coleta com falhas nunca apaga números completos que já estavam guardados.
    if (Array.isArray(data.faltas) && data.faltas.length) {
      const previous = (await query('SELECT id,client_id,competence,data,updated_at FROM integrated_instagram_snapshots WHERE client_id=$1 AND competence=$2 LIMIT 1', [clientId, range.competence])).rows[0];
      if (previous && !(previous.data?.faltas || []).length) {
        await setSourceStatus(clientId, range.competence, 'instagram', 'warning', 'A última coleta veio incompleta, então os números completos anteriores foram mantidos.');
        const { data: _kept, ...snapshot } = previous;
        return res.json(ok({ snapshot, kept_previous: true }));
      }
    }
    const saved = await query(
      `INSERT INTO integrated_instagram_snapshots (client_id,competence,start_date,end_date,data,updated_at) VALUES ($1,$2,$3,$4,$5::jsonb,now())
       ON CONFLICT (client_id,competence) DO UPDATE SET start_date=$3,end_date=$4,data=$5::jsonb,updated_at=now() RETURNING id,client_id,competence,updated_at`,
      [clientId, range.competence, range.startDate, range.endDate, JSON.stringify(data)]
    );
    const warnings = Array.isArray(data.avisos) ? data.avisos.filter(Boolean).join(' ') : '';
    await setSourceStatus(clientId, range.competence, 'instagram', warnings ? 'warning' : 'ok', warnings);
    res.json(ok({ snapshot: saved.rows[0] }));
  });

  app.post('/api/automations/integrated-reports/source-status', async (req, res) => {
    const body = asJson(req.body), items = Array.isArray(body.items) ? body.items.slice(0, 200) : [];
    let saved = 0;
    for (const item of items) {
      const clientId = String(item?.client_id || ''), source = String(item?.source || 'instagram'), status = String(item?.status || '');
      if (!REPORT_SOURCES[source] || !['ok', 'warning', 'failed', 'not_connected'].includes(status)) continue;
      const exists = await query('SELECT 1 FROM clientes WHERE registro_id=$1 LIMIT 1', [clientId]);
      if (!exists.rows[0]) continue;
      await setSourceStatus(clientId, reportRange(String(item.competence || body.competence || '')).competence, source, status, item.detail);
      saved++;
    }
    res.json(ok({ saved }));
  });

  app.get('/api/automations/integrated-reports/due-reports', async (_req, res) => { n8nSeenAt = Date.now(); res.json(ok(await dueReports())); });

  // O N8N pergunta uma vez por dia e avisa o grupo só quando há problema.
  app.get('/api/automations/integrated-reports/health', async (_req, res) => {
    const { problems } = await healthCheck(await googleBusinessConnectionState());
    res.json(ok({ alert: problems.length > 0, text: healthText(problems), problems }));
  });

  app.get('/api/automations/integrated-reports/report-context', async (req, res) => {
    const deliveryId = String(req.query.delivery_id || '');
    if (deliveryId.startsWith('download-')) {
      const request = downloads.get(deliveryId);
      if (!request) fail('Este pedido de download já terminou.', 404);
      if (request.html) return res.json(ok({ html: request.html, file_name: 'relatorio.pdf', caption: '', save_to_drive: false, period: { competence: request.competence }, client: { id: request.client_id }, delivery: { id: request.id } }));
      return res.json(ok(await reportContext(request)));
    }
    const found = /^[0-9a-f-]{36}$/i.test(deliveryId) ? await query('SELECT * FROM integrated_report_deliveries WHERE id=$1 LIMIT 1', [deliveryId]) : { rows: [] };
    if (!found.rows[0]) fail('Execução do relatório integrado não encontrada.', 404);
    if (found.rows[0].status === 'sent') fail('Este relatório já foi enviado.', 409);
    try {
      const context = await reportContext(found.rows[0]);
      await updateDelivery(deliveryId, { status: 'processing', n8n_execution_id: String(req.query.execution_id || ''), missing: context.missing });
      res.json(ok(context));
    } catch (error) {
      await updateDelivery(deliveryId, { status: 'failed', error_code: error.code || 'context_error', error_message: error.message }).catch(() => {});
      throw error;
    }
  });

  app.post('/api/automations/integrated-reports/report-status', async (req, res) => {
    const body = asJson(req.body);
    if (String(body.delivery_id || '').startsWith('download-')) {
      const request = downloads.get(String(body.delivery_id));
      if (request && body.status === 'failed') request.reject(Object.assign(new Error('Não foi possível montar o PDF. ' + readableError(body.error_message)), { status: 502 }));
      return res.json(ok({ download: true }));
    }
    const delivery = await updateDelivery(String(body.delivery_id || ''), {
      status: body.status, n8n_execution_id: body.n8n_execution_id, error_code: body.error_code, error_message: body.error_message,
      file_reference: body.file_reference, drive_file_id: body.drive_file_id
    });
    res.json(ok({ delivery: deliveryPublic(delivery) }));
  });

  setTimeout(() => collectDue().catch(console.error), 60 * 1000).unref();
  setInterval(() => collectDue().catch(console.error), 30 * 60 * 1000).unref();
  return { collectDue, dueReports, availability, collectGoogle, radarPdf, renderPdf, mapPayload };
}
