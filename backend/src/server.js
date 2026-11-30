Warning: truncated output (original token count: 69973)
Total output lines: 5294

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import multer from 'multer';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import { query, runMigrations, pool } from './db.js';
import { registerSocialFeed } from './social-feed.js';
import { registerCommentMonitoring } from './social-comments.js';
import { registerCalendarMcp } from './calendar-mcp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

const app = express();

for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
  const original = app[method].bind(app);
  app[method] = (...args) => {
    const wrapped = args.map(arg => {
      if (typeof arg !== 'function') return arg;
      return (req, res, next) => Promise.resolve(arg(req, res, next)).catch(next);
    });
    return original(...wrapped);
  };
}

const PORT = Number(process.env.PORT || 3000);
const realtimeClients = new Set();
const DEFAULT_N8N_CHAT_WEBHOOK_URL = 'https://n8n.adati.app.br/webhook/chat-ia-leme-teste';
const DEFAULT_N8N_ANALYTICS_REPORT_WEBHOOK = 'https://n8n.adati.app.br/webhook/leme-analytics-report';
const DEFAULT_N8N_INTEGRATED_REPORT_WEBHOOK = 'https://n8n.adati.app.br/webhook/leme-relatorio-integrado';
const DEFAULT_N8N_CALENDAR_GENERATION_WEBHOOK = 'https://n8n.adati.app.br/webhook/leme-criar-calendario-mensal';
const SYSTEM_TIME_ZONE = 'America/Sao_Paulo';
const ANALYTICS_API_PREFIX = '/wp-json/leme/v1/analytics';

function broadcastRealtime(entity, action, registro_id = '', extra = {}) {
  const payload = {
    ok: true,
    type: 'data_changed',
    entity,
    action,
    registro_id: String(registro_id || ''),
    at: new Date().toISOString(),
    ...extra
  };

  const message = `event: leme-data\ndata: ${JSON.stringify(payload)}\n\n`;

  for (const client of realtimeClients) {
    try {
      client.write(message);
    } catch {
      realtimeClients.delete(client);
    }
  }
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true }));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.use(rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'all' }));

app.post('/api/login', rateLimit({ windowMs: 10 * 60_000, max: 15, keyPrefix: 'login' }), async (req, res) => {
  const usuario = normalizeLogin(req.body.usuario || req.body.user || req.body.email || '');
  const senha = String(req.body.senha || req.body.password || '');
  if (!usuario || !senha) return res.status(400).json({ ok: false, error: 'Informe usuário e senha.' });

  const found = await query(
    `SELECT registro_id, nome, usuario, senha, senha_hash, status, data
     FROM colaboradores
     WHERE lower(usuario) = $1 OR lower(nome) = $1 OR lower(COALESCE(data->>'email','')) = $1
     LIMIT 1`,
    [usuario]
  );

  const row = found.rows[0];
  if (!row || String(row.status || row.data?.status || 'Ativo') !== 'Ativo') {
    return res.status(401).json({ ok: false, error: 'Usuário ou senha inválidos.' });
  }

  const data = row.data || {};
  const storedHash = data.senha_hash || data.password_hash || row.senha_hash || '';
  const storedPlain = data.senha || row.senha || '';
  const valid = verifyPassword(senha, storedHash || storedPlain);
  if (!valid) return res.status(401).json({ ok: false, error: 'Usuário ou senha inválidos.' });

  if (!storedHash && storedPlain) {
    await upsertColaborador({ ...data, id: row.registro_id, registro_id: row.registro_id, senha });
  }

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = sessionTokenHash(token);
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * Number(process.env.SESSION_DAYS || 30));
  await query(
    'INSERT INTO user_sessions (token_hash, colaborador_id, usuario, expires_at) VALUES ($1,$2,$3,$4)',
    [tokenHash, row.registro_id, row.usuario || data.usuario || data.nome || '', expiresAt.toISOString()]
  );

  await query('DELETE FROM user_sessions WHERE expires_at < now() OR revoked_at IS NOT NULL').catch(() => {});

  res.json(ok({
    token,
    expires_at: expiresAt.toISOString(),
    colaborador: sanitizeColaborador({ ...data, id: row.registro_id, registro_id: row.registro_id, nome: row.nome || data.nome, usuario: row.usuario || data.usuario, status: row.status || data.status || 'Ativo' })
  }));
});

// O Google retorna para esta rota fora de /api. Assim, o callback OAuth não
// depende do token da sessão do SPA, enquanto o state de uso único protege a
// vinculação da conta.
app.get('/google-business-callback', googleBusinessOAuthCallbackHandler);
// Compatibilidade com a URI usada no antigo Local Radar.
app.get('/api/google/callback', googleBusinessOAuthCallbackHandler);

app.use(['/api', '/webhook'], (req, res, next) => Promise.resolve(requireAuth(req, res, next)).catch(next));

registerSocialFeed(app,{
  query,pool,getClientRow,getClientIntegration,normalizeSiteUrl,encryptIntegrationSecret,decryptIntegrationSecret,
  maskIntegrationSecret,normalizeSubmittedIntegrationSecret,fetchWithTimeout,broadcastRealtime
});
registerCommentMonitoring(app,{
  query, crypto, ok, fail, isLemeN8nSecret, encryptIntegrationSecret, decryptIntegrationSecret,
  normalizeSubmittedIntegrationSecret, maskIntegrationSecret, fetchWithTimeout, broadcastRealtime
});

app.post('/api/logout', async (req, res) => {
  const token = extractSessionToken(req);
  if (token) await query('UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1', [sessionTokenHash(token)]);
  res.json(ok({ action: 'logout' }));
});

app.get('/api/dashboard-notes', async (_req,res)=>{
  const notes=await query('SELECT id,content,created_by,created_at,updated_at FROM dashboard_notes ORDER BY created_at DESC LIMIT 100');
  res.json(ok({notes:notes.rows}));
});

app.post('/api/dashboard-notes', async (req,res)=>{
  const content=String(req.body?.content||'').trim();
  if(!content) fail('Escreva uma anotação antes de salvar.');
  if(content.length>20000) fail('A anotação excede o limite de 20.000 caracteres.');
  const createdBy=String(req.auth?.usuario||req.auth?.colaborador_id||'Equipe LEME');
  const saved=await query('INSERT INTO dashboard_notes(content,created_by) VALUES($1,$2) RETURNING id,content,created_by,created_at,updated_at',[content,createdBy]);
  broadcastRealtime('dashboard_notes','created',saved.rows[0].id);
  res.status(201).json(ok({note:saved.rows[0]}));
});

app.delete('/api/dashboard-notes/:noteId', async (req,res)=>{
  const removed=await query('DELETE FROM dashboard_notes WHERE id=$1 RETURNING id',[String(req.params.noteId||'')]);
  if(!removed.rows[0]) fail('Anotação não encontrada.',404);
  broadcastRealtime('dashboard_notes','deleted',removed.rows[0].id);
  res.json(ok({deleted:true,id:removed.rows[0].id}));
});

function nowIso() { return new Date().toISOString(); }
function idFrom(record = {}) { return String(record.registro_id || record.id || crypto.randomUUID()); }
function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value).trim();
  const isoMatch = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}
function timeOnly(value) { return value ? String(value).slice(0, 5) : ''; }
function asJson(record) { return record && typeof record === 'object' ? record : {}; }
function rowsData(rows) { return rows.map(row => ({ ...(row.data || {}), registro_id: row.registro_id, id: row.registro_id })); }
function ok(data = {}) { return { ok: true, ...data }; }
function fail(message, status = 400) { const error = new Error(message); error.status = status; throw error; }
function unwrapBody(body = {}, keys = []) {
  for (const key of keys) {
    if (body && body[key] && typeof body[key] === 'object' && !Array.isArray(body[key])) {
      return body[key];
    }
  }
  return body || {};
}
function bodyRegistroId(body = {}, keys = []) {
  for (const key of ['registro_id', 'id']) {
    if (body?.[key]) return String(body[key]);
  }
  for (const key of keys) {
    if (body?.[key]?.registro_id || body?.[key]?.id) return String(body[key].registro_id || body[key].id);
  }
  return '';
}

function integrationEncryptionKeys() {
  const materials = [
    process.env.CLIENT_INTEGRATION_ENCRYPTION_KEY,
    process.env.TOKEN_ENCRYPTION_SECRET,
    process.env.N8N_LEME_SECRET,
    process.env.N8N_API_KEY
  ].map((value) => String(value || '').trim()).filter(Boolean);
  const unique = [...new Set(materials)];
  if (!unique.length) fail('Configure CLIENT_INTEGRATION_ENCRYPTION_KEY no backend.', 503);
  return unique.map((material) => crypto.createHash('sha256').update(material).digest());
}

function integrationEncryptionKey() {
  return integrationEncryptionKeys()[0];
}

function encryptIntegrationSecret(value = '') {
  const plain = String(value || '').trim();
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', integrationEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join(':');
}

function decryptIntegrationSecret(value = '') {
  const encoded = String(value || '').trim();
  if (!encoded) return '';
  if (!encoded.startsWith('v1:')) return encoded;
  const [, ivText, tagText, bodyText] = encoded.split(':');
  for (const key of integrationEncryptionKeys()) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(bodyText, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      // Tenta a chave legada seguinte. Isso permite migrar sem invalidar credenciais.
    }
  }
  fail('Não foi possível abrir uma credencial da integração. Confira a chave de criptografia do backend.', 503);
}

function inspectIntegrationSecret(value = '') {
  const encoded = String(value || '').trim();
  if (!encoded) return { value: '', configured: false, readable: true };
  try {
    return { value: decryptIntegrationSecret(encoded), configured: true, readable: true };
  } catch {
    // Uma troca da chave-mestra não deve derrubar a tela do cliente. A credencial
    // continua indisponível até ser cadastrada novamente com a chave atual.
    return { value: '', configured: true, readable: false };
  }
}

function maskIntegrationSecret(value = '') {
  const secret = String(value || '');
  if (!secret) return '';
  if (secret.length <= 8) return `${secret.slice(0, 2)}••••${secret.slice(-2)}`;
  const prefix = secret.startsWith('leme_sk_') ? 'leme_sk_' : secret.slice(0, 4);
  return `${prefix}••••••••••••${secret.slice(-4)}`;
}

function normalizeSubmittedIntegrationSecret(value = '') {
  const candidate = String(value ?? '').trim();
  if (!candidate) return '';
  // A interface exibe a credencial mascarada. Nunca trate essa máscara como uma Key nova.
  if (/[\u2022\u25cf]/u.test(candidate) || /\*{4,}/.test(candidate)) return '';
  return candidate;
}

function normalizeSiteUrl(value = '') {
  let raw = String(value || '').trim();
  if (!raw) return '';
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    fail('Informe uma URL de site válida.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) fail('A URL do site precisa usar HTTP ou HTTPS.');
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') fail('Em produção, a URL do site precisa usar HTTPS.');
  if (parsed.username || parsed.password) fail('A URL do site não pode conter usuário ou senha.');
  const hostname = parsed.hostname.toLowerCase();
  const ipv6 = hostname.replace(/^\[|\]$/g, '');
  const privateHost = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal') ||
    ipv6 === '::' || ipv6 === '::1' || /^f[cd][0-9a-f:]*$/i.test(ipv6) || /^fe[89ab][0-9a-f:]*$/i.test(ipv6) || /^::ffff:/i.test(ipv6) ||
    /^0\./.test(hostname) || /^10\./.test(hostname) || /^127\./.test(hostname) || /^192\.168\./.test(hostname) || /^169\.254\./.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) || /^100\.(6[4-9]|[789]\d|1[01]\d|12[0-7])\./.test(hostname) ||
    /^198\.(1[89])\./.test(hostname) || /^(22[4-9]|23\d|24\d|25[0-5])\./.test(hostname);
  if (privateHost) fail('A URL do site não pode apontar para um endereço interno.');
  parsed.hash = '';
  parsed.search = '';
  parsed.pathname = parsed.pathname.replace(/\/wp-admin\/?$/i, '').replace(/\/+$/, '') || '/';
  return parsed.toString().replace(/\/$/, '');
}

function booleanValue(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'sim', 'yes', 'ativo', 'on'].includes(String(value).toLowerCase());
}

function saoPauloParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SYSTEM_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).reduce((out, item) => ({ ...out, [item.type]: item.value }), {});
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day)
  };
}

function isoDateFromUtc(date) {
  return date.toISOString().slice(0, 10);
}

function shiftIsoDate(value, days) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return isoDateFromUtc(date);
}

function validateAnalyticsPeriod(startValue, endValue, maxDays = 370) {
  const startDate = dateOnly(startValue);
  const endDate = dateOnly(endValue);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(endDate || '')) {
    fail('Informe a data inicial e a data final do relatório.');
  }
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || isoDateFromUtc(start) !== startDate || isoDateFromUtc(end) !== endDate || start > end) {
    fail('O período informado é inválido.');
  }
  const days = Math.floor((end - start) / 86400000) + 1;
  if (days > maxDays) fail(`O período máximo é de ${maxDays} dias.`);
  return { startDate, endDate, days };
}

function previousClosedMonth(reference = new Date()) {
  const local = saoPauloParts(reference);
  const start = new Date(Date.UTC(local.year, local.month - 2, 1));
  const end = new Date(Date.UTC(local.year, local.month - 1, 0));
  return { startDate: isoDateFromUtc(start), endDate: isoDateFromUtc(end), periodKey: isoDateFromUtc(start).slice(0, 7) };
}

function analyticsPeriodKey(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00Z`);
  const expectedEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  if (start.getUTCDate() === 1 && endDate === isoDateFromUtc(expectedEnd)) return startDate.slice(0, 7);
  return `${startDate}_${endDate}`;
}

async function getClientRow(clientId) {
  const found = await query('SELECT registro_id, nome_cliente, data FROM clientes WHERE registro_id = $1 LIMIT 1', [String(clientId || '')]);
  if (!found.rows[0]) fail('Cliente não encontrado.', 404);
  return {
    ...(found.rows[0].data || {}),
    id: found.rows[0].registro_id,
    registro_id: found.rows[0].registro_id,
    nome_cliente: found.rows[0].nome_cliente || found.rows[0].data?.nome_cliente || 'Cliente'
  };
}

async function getCalendarTargetRow(clientId) {
  const id = String(clientId || '').trim();
  if (id !== 'leme-interno') return getClientRow(id);

  const found = await query('SELECT registro_id, nome, data FROM leme_profile WHERE registro_id = $1 LIMIT 1', ['leme']);
  const profile = found.rows[0]?.data || {};
  if (!found.rows[0]) fail('Informações da LEME não encontradas.', 404);
  if (profile.calendar_enabled !== true) fail('O calendário da LEME está desativado.', 409);

  return {
    ...profile,
    id: 'leme-interno',
    registro_id: 'leme-interno',
    nome_cliente: profile.nome || found.rows[0].nome || 'LEME',
    weekly_posts_count: Math.min(5, Math.max(1, Number(profile.weekly_posts_count) || 3)),
    is_leme: true
  };
}

async function getClientIntegration(clientId, required = false) {
  const found = await query('SELECT * FROM client_integrations WHERE client_id = $1 LIMIT 1', [String(clientId || '')]);
  if (!found.rows[0] && required) fail('LEME Analytics ainda não está conectado para este cliente.', 409);
  return found.rows[0] || null;
}

function nextReportSendAt(integration) {
  if (!integration?.report_automation_enabled) return null;
  const local = saoPauloParts();
  const day = Math.min(28, Math.max(1, Number(integration.report_day || 5)));
  const time = String(integration.report_time || '09:00').slice(0, 5);
  let year = local.year;
  let month = local.month;
  const candidateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (candidateKey < local.date || (candidateKey === local.date && time <= local.time)) {
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${time}:00-03:00`;
}

function publicClientIntegration(integration) {
  const row = integration || {};
  const permalinkSecret = inspectIntegrationSecret(row.permalink_key_encrypted || '');
  const analyticsSecret = inspectIntegrationSecret(row.analytics_key_encrypted || '');
  const permalink = permalinkSecret.value;
  const analytics = analyticsSecret.value;
  const credentialRecoveryRequired = !permalinkSecret.readable || !analyticsSecret.readable;
  return {
    client_id: row.client_id || '',
    site_url: row.site_url || '',
    has_permalink_key: permalinkSecret.configured,
    permalink_key_readable: permalinkSecret.readable,
    permalink_key_masked: maskIntegrationSecret(permalink),
    has_analytics_key: analyticsSecret.configured,
    analytics_key_readable: analyticsSecret.readable,
    analytics_key_masked: maskIntegrationSecret(analytics),
    report_automation_enabled: Boolean(row.report_automation_enabled),
    report_day: Number(row.report_day || 5),
    report_time: String(row.report_time || '09:00').slice(0, 5),
    credential_recovery_required: credentialRecoveryRequired,
    credential_recovery_message: credentialRecoveryRequired
      ? 'Uma credencial foi protegida com outra chave do backend. Cole novamente a Key do plugin e salve.'
      : '',
    analytics_status: !analyticsSecret.readable ? 'credential_unreadable' : (row.analytics_status || (analytics ? 'unchecked' : 'not_configured')),
    analytics_status_checked_at: row.analytics_status_checked_at || null,
    analytics_status_message: row.analytics_status_message || '',
    last_report_status: row.last_report_status || '',
    last_report_sent_at: row.last_report_sent_at || null,
    last_report_error: row.last_report_error || '',
    next_report_send_at: nextReportSendAt(row)
  };
}

function normalizeLogin(value = '') {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function passwordHash(password = '') {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password = '', stored = '') {
  const candidate = String(password || '');
  const value = String(stored || '');
  if (!value) return false;
  if (!value.startsWith('scrypt$')) return candidate === value;
  const [, salt, expectedHex] = value.split('$');
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = crypto.scryptSync(candidate, salt, expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function sessionTokenHash(token = '') {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function extractSessionToken(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return String(req.headers['x-session-token'] || req.query?.token || '').trim();
}

function sanitizeColaborador(record = {}) {
  const clean = { ...asJson(record) };
  delete clean.senha;
  delete clean.password;
  delete clean.senha_hash;
  delete clean.password_hash;
  return clean;
}

const CLIENT_SECRET_FIELDS = [
  'instagram_senha','senha_instagram','facebook_senha','senha_facebook',
  'email_senha','senha_email','registrobr_senha','senha_registrobr',
  'wordpress_senha','senha_wordpress'
];
const SECRET_MASK = '••••••••';

function isSecretMask(value = '') { return /[•●]/u.test(String(value)) || /^\*{4,}$/.test(String(value)); }
function protectRecordSecrets(record, previous = {}, fields = CLIENT_SECRET_FIELDS) {
  const clean = { ...record };
  for (const field of fields) {
    const submitted = clean[field];
    if (submitted === undefined || submitted === null || submitted === '' || isSecretMask(submitted)) {
      if (previous[field]) clean[field] = previous[field]; else delete clean[field];
    } else if (!String(submitted).startsWith('v1:')) {
      clean[field] = encryptIntegrationSecret(String(submitted));
    }
  }
  return clean;
}
function maskRecordSecrets(record, fields = CLIENT_SECRET_FIELDS) {
  const clean = { ...asJson(record) };
  for (const field of fields) if (clean[field]) clean[field] = SECRET_MASK;
  return clean;
}

function sanitizeRows(table, rows) {
  const data = rowsData(rows);
  if (table === 'colaboradores') return data.map(sanitizeColaborador);
  if (table === 'clientes') return data.map(row => maskRecordSecrets(row));
  return data;
}

function isN8nApiKey(req) {
  const configured = String(process.env.N8N_API_KEY || '').trim();
  const received = String(req.headers['x-api-key'] || req.query?.api_key || '').trim();
  return Boolean(configured && received && configured === received);
}

function safeSecretEqual(received = '', configured = '') {
  const left = Buffer.from(String(received || ''));
  const right = Buffer.from(String(configured || ''));
  return Boolean(left.length && right.length && left.length === right.length && crypto.timingSafeEqual(left, right));
}

function isLemeN8nSecret(req) {
  const configured = String(process.env.N8N_LEME_SECRET || '').trim();
  const received = String(req.headers['x-leme-n8n-key'] || '').trim();
  return safeSecretEqual(received, configured);
}

async function requireAuth(req, res, next) {
  if (req.path === '/login') return next();
  if ((String(req.originalUrl || '').startsWith('/api/automatio…57973 tokens truncated…localRadarExactMonthRange(key);
  if(!range) fail('Competência inválida. Use AAAA-MM.');
  return {competence:key,startDate:range.start_date,endDate:range.end_date};
}

function integratedReportConfigPublic(row={}){
  return {
    client_id:String(row.client_id||''),
    enabled:Boolean(row.enabled),
    report_day:Number(row.report_day||6),
    report_time:String(row.report_time||'10:00').slice(0,5),
    include_instagram:row.include_instagram!==false,
    include_google_business:row.include_google_business!==false,
    include_local_radar:row.include_local_radar!==false,
    include_site_analytics:row.include_site_analytics!==false,
    updated_at:row.updated_at||null
  };
}

async function integratedReportConfig(clientId){
  const found=await query('SELECT * FROM integrated_report_configs WHERE client_id=$1 LIMIT 1',[clientId]);
  return found.rows[0]||{
    client_id:clientId,enabled:false,report_day:6,report_time:'10:00',
    include_instagram:true,include_google_business:true,include_local_radar:true,include_site_analytics:true
  };
}

function integratedDeliveryPublic(row={}){
  return {
    id:String(row.id||''),client_id:String(row.client_id||''),competence:String(row.competence||''),
    start_date:dateOnly(row.start_date),end_date:dateOnly(row.end_date),trigger_type:String(row.trigger_type||''),
    status:String(row.status||''),requested_by:String(row.requested_by||''),
    n8n_execution_id:String(row.n8n_execution_id||''),error_code:String(row.error_code||''),
    error_message:String(row.error_message||''),file_reference:String(row.file_reference||''),
    drive_file_id:String(row.drive_file_id||''),sent_at:row.sent_at||null,created_at:row.created_at||null,updated_at:row.updated_at||null
  };
}

async function integratedRadarSnapshot(clientId,competence){
  await ensureLocalRadarTables();
  const result=await query(
    `SELECT s.* FROM local_radar_monthly_snapshots s
     LEFT JOIN local_radar_configs c ON c.client_id=s.client_id
     WHERE s.client_id=$1 AND s.competence=$2
     ORDER BY CASE WHEN s.keyword=COALESCE(c.keyword,'') THEN 0 ELSE 1 END, s.generated_at DESC LIMIT 1`,
    [clientId,competence]
  );
  return result.rows[0]||null;
}

async function integratedMapPayload(radar={}){
  const scan=radar&&typeof radar==='object'?radar:{};
  if(!Array.isArray(scan.points)||!scan.points.length) return null;
  const staticMap=await fetchLocalRadarStaticMap(scan);
  if(!staticMap) return {available:false,reason:'Mapa-base indisponível; confira GOOGLE_MAPS_BACKEND_KEY.',points:[]};
  const points=scan.points.map((point,index)=>{
    const pos=localRadarStaticMapPoint(staticMap,point);
    return {
      row:Number(point.row??Math.floor(index/Math.max(1,Number(scan.grid_size||5)))),
      col:Number(point.col??index%Math.max(1,Number(scan.grid_size||5))),
      position:point.position==null?null:Number(point.position),
      x_percent:Math.max(0,Math.min(100,pos.x/staticMap.width*100)),
      y_percent:Math.max(0,Math.min(100,pos.y/staticMap.height*100))
    };
  });
  return {
    available:true,mime_type:'image/png',data_base64:staticMap.buffer.toString('base64'),
    width:staticMap.width,height:staticMap.height,grid_size:Number(scan.grid_size||0),points
  };
}

async function integratedReportAvailability(clientId,competence,config,{includeData=false}={}){
  const range=integratedReportRange(competence);
  const [instagramResult,radar,integration,siteSnapshot]=await Promise.all([
    query('SELECT * FROM integrated_instagram_snapshots WHERE client_id=$1 AND competence=$2 LIMIT 1',[clientId,range.competence]),
    integratedRadarSnapshot(clientId,range.competence),
    getClientIntegration(clientId,false),
    query('SELECT data FROM analytics_snapshots WHERE client_id=$1 AND start_date=$2 AND end_date=$3 LIMIT 1',[clientId,range.startDate,range.endDate])
  ]);
  const instagram=instagramResult.rows[0]||null;
  const gbpAvailable=Boolean(radar?.gbp?.available!==false && radar?.gbp && Object.keys(radar.gbp).length);
  const gridAvailable=Boolean(Array.isArray(radar?.radar?.points)&&radar.radar.points.length);
  const siteConfigured=Boolean(integration?.site_url&&integration?.analytics_key_encrypted);
  let siteData=siteSnapshot.rows[0]?.data||null;
  let siteError='';
  if(includeData&&config.include_site_analytics&&siteConfigured&&!siteData){
    try{siteData=await analyticsBundleForReport(clientId,integration,range.startDate,range.endDate);}catch(error){siteError=String(error.message||'Não foi possível coletar o Analytics do site.');}
  }
  const sections={
    instagram:{selected:Boolean(config.include_instagram),available:Boolean(instagram),reason:instagram?'':'O snapshot mensal do Instagram ainda não foi recebido.'},
    google_business:{selected:Boolean(config.include_google_business),available:gbpAvailable,reason:gbpAvailable?'':String(radar?.gbp?.reason||'Os Insights do Google Business ainda não estão disponíveis.')},
    local_radar:{selected:Boolean(config.include_local_radar),available:gridAvailable,reason:gridAvailable?'':'O Local Radar deste mês ainda não foi concluído.'},
    site_analytics:{selected:Boolean(config.include_site_analytics),available:Boolean(siteData||(siteConfigured&&!includeData)),reason:siteData?'':(siteError||(!siteConfigured?'LEME Analytics não está conectado para este cliente.':'Dados do site serão coletados durante a geração.'))}
  };
  const missing=Object.entries(sections).filter(([,item])=>item.selected&&!item.available).map(([key,item])=>({key,reason:item.reason}));
  return {range,sections,missing,instagram,radar,integration,siteData};
}

async function integratedReportContext(delivery,{strict=true}={}){
  const client=await getClientRow(delivery.client_id);
  const config=await integratedReportConfig(delivery.client_id);
  const source=await integratedReportAvailability(delivery.client_id,delivery.competence,config,{includeData:true});
  if(strict&&source.missing.length){
    const error=new Error('Relatório não enviado porque faltam dados: '+source.missing.map(item=>item.reason).join(' '));
    error.status=409; error.code='integrated_sources_missing'; throw error;
  }
  const map=config.include_local_radar&&source.radar?await integratedMapPayload(source.radar.radar):null;
  return {
    delivery:integratedDeliveryPublic(delivery),config:integratedReportConfigPublic(config),period:{competence:source.range.competence,start_date:source.range.startDate,end_date:source.range.endDate},
    client:{
      id:delivery.client_id,nome_cliente:client.nome_cliente||'',especialidade:client.especialidade||'',cidade:client.cidade||'',
      instagram:client.instagram||client.conta_instagram||'',site_url:source.integration?.site_url||client.site_url||'',
      drive_folder_id:client.drive_folder_id||client.banco_google||'',logo_url:client.logo_url||'',telefone:client.telefone_doutor||client.telefone||''
    },
    sources:{
      instagram:config.include_instagram?(source.instagram?.data||null):null,
      google_business:config.include_google_business?{performance:source.radar?.gbp||{},keywords:source.radar?.search_keywords||[],profile:source.radar?.profile||{},reviews:source.radar?.reviews||{},comparison:source.radar?.comparison?.gbp||{}}:null,
      local_radar:config.include_local_radar?{radar:source.radar?.radar||{},competitors:source.radar?.competitors||[],comparison:source.radar?.comparison?.radar||{},map}:null,
      site_analytics:config.include_site_analytics?source.siteData:null
    },
    availability:source.sections,generated_at:nowIso()
  };
}

async function createIntegratedDelivery({clientId,competence,triggerType='manual',requestedBy='',dedupeKey=null}){
  const range=integratedReportRange(competence);
  const inserted=await query(
    `INSERT INTO integrated_report_deliveries (client_id,competence,start_date,end_date,trigger_type,requested_by,status,dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6,'pending',$7) ON CONFLICT (dedupe_key) DO NOTHING RETURNING *`,
    [clientId,range.competence,range.startDate,range.endDate,triggerType,requestedBy,dedupeKey]
  );
  if(inserted.rows[0]) return {created:true,delivery:inserted.rows[0]};
  const existing=dedupeKey?(await query('SELECT * FROM integrated_report_deliveries WHERE dedupe_key=$1 LIMIT 1',[dedupeKey])).rows[0]:null;
  return {created:false,delivery:existing};
}

async function updateIntegratedDelivery(deliveryId,patch={}){
  const status=String(patch.status||'');
  if(!['pending','processing','sent','failed'].includes(status)) fail('Status de relatório integrado inválido.');
  const result=await query(
    `UPDATE integrated_report_deliveries SET status=$2,n8n_execution_id=COALESCE(NULLIF($3,''),n8n_execution_id),
     error_code=$4,error_message=$5,file_reference=COALESCE(NULLIF($6,''),file_reference),drive_file_id=COALESCE(NULLIF($7,''),drive_file_id),
     sent_at=CASE WHEN $2='sent' THEN COALESCE(sent_at,now()) ELSE sent_at END,updated_at=now() WHERE id=$1 RETURNING *`,
    [deliveryId,status,String(patch.n8n_execution_id||''),String(patch.error_code||''),String(patch.error_message||'').slice(0,1000),String(patch.file_reference||'').slice(0,2000),String(patch.drive_file_id||'').slice(0,300)]
  );
  if(!result.rows[0]) fail('Execução do relatório integrado não encontrada.',404);
  broadcastRealtime('integrated_report_deliveries','updated',String(deliveryId),{client_id:result.rows[0].client_id,status});
  return result.rows[0];
}

async function callIntegratedReportN8n(delivery){
  const url=String(process.env.N8N_INTEGRATED_REPORT_WEBHOOK||DEFAULT_N8N_INTEGRATED_REPORT_WEBHOOK).trim();
  const secret=String(process.env.N8N_LEME_SECRET||'').trim();
  if(!secret) fail('Configure N8N_LEME_SECRET no backend.',503);
  let response;
  try{
    response=await fetchWithTimeout(url,{method:'POST',headers:{'Content-Type':'application/json','X-LEME-N8N-KEY':secret},body:JSON.stringify({
      action:'generate_integrated_report',delivery_id:String(delivery.id),client_id:delivery.client_id,competence:delivery.competence,trigger:delivery.trigger_type
    })},15000);
  }catch(error){
    await updateIntegratedDelivery(delivery.id,{status:'failed',error_code:'n8n_unavailable',error_message:'O n8n não respondeu ao pedido.'});
    fail('O n8n não respondeu ao pedido.',502);
  }
  const result=await response.json().catch(()=>({}));
  if(!response.ok||result?.ok===false){
    const message=String(result?.error||result?.message||('O n8n respondeu '+response.status));
    await updateIntegratedDelivery(delivery.id,{status:'failed',error_code:'n8n_rejected',error_message:message});
    fail(message,502);
  }
  return updateIntegratedDelivery(delivery.id,{status:'processing',n8n_execution_id:String(result.execution_id||'')});
}

app.get('/api/clients/:clientId/integrated-report',async(req,res)=>{
  const clientId=String(req.params.clientId||''); await getClientRow(clientId);
  const config=await integratedReportConfig(clientId);
  const range=integratedReportRange(String(req.query.competence||''));
  const availability=await integratedReportAvailability(clientId,range.competence,config,{includeData:false});
  const reports=await query('SELECT * FROM integrated_report_deliveries WHERE client_id=$1 ORDER BY created_at DESC LIMIT 50',[clientId]);
  res.json(ok({config:integratedReportConfigPublic(config),competence:range.competence,availability:availability.sections,ready:availability.missing.length===0,missing:availability.missing,reports:reports.rows.map(integratedDeliveryPublic)}));
});

app.put('/api/clients/:clientId/integrated-report/config',async(req,res)=>{
  const clientId=String(req.params.clientId||''); await getClientRow(clientId);
  const current=await integratedReportConfig(clientId),body=asJson(req.body);
  const day=Math.min(28,Math.max(1,Number(body.report_day??current.report_day??6)||6));
  const time=String(body.report_time??current.report_time??'10:00').slice(0,5);
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('Informe um horário válido.');
  const values=[
    booleanValue(body.include_instagram,current.include_instagram!==false),booleanValue(body.include_google_business,current.include_google_business!==false),
    booleanValue(body.include_local_radar,current.include_local_radar!==false),booleanValue(body.include_site_analytics,current.include_site_analytics!==false)
  ];
  if(!values.some(Boolean)) fail('Selecione pelo menos uma seção para o relatório.');
  const saved=await query(
    `INSERT INTO integrated_report_configs (client_id,enabled,report_day,report_time,include_instagram,include_google_business,include_local_radar,include_site_analytics,updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT (client_id) DO UPDATE SET enabled=$2,report_day=$3,report_time=$4,
     include_instagram=$5,include_google_business=$6,include_local_radar=$7,include_site_analytics=$8,updated_at=now() RETURNING *`,
    [clientId,booleanValue(body.enabled,current.enabled),day,time,...values]
  );
  res.json(ok({config:integratedReportConfigPublic(saved.rows[0])}));
});

app.post('/api/clients/:clientId/integrated-report/request',async(req,res)=>{
  const clientId=String(req.params.clientId||''); await getClientRow(clientId);
  const config=await integratedReportConfig(clientId),range=integratedReportRange(String(req.body.competence||''));
  const availability=await integratedReportAvailability(clientId,range.competence,config,{includeData:true});
  if(availability.missing.length) fail('Ainda faltam dados para o PDF completo: '+availability.missing.map(item=>item.reason).join(' '),409);
  const created=await createIntegratedDelivery({clientId,competence:range.competence,triggerType:'manual',requestedBy:String(req.auth?.usuario||req.auth?.colaborador_id||'sistema')});
  const delivery=await callIntegratedReportN8n(created.delivery);
  res.status(202).json(ok({message:'Relatório completo sendo gerado, enviado e arquivado.',delivery:integratedDeliveryPublic(delivery)}));
});

app.post('/api/automations/integrated-reports/instagram-snapshot',async(req,res)=>{
  const body=asJson(req.body),clientId=String(body.client_id||body.cliente_id||''),range=integratedReportRange(String(body.competence||body.competencia||''));
  await getClientRow(clientId);
  const data=asJson(body.data||body.instagram||body.report_data);
  if(!Object.keys(data).length) fail('Envie os dados validados do Instagram em data.');
  const saved=await query(
    `INSERT INTO integrated_instagram_snapshots (client_id,competence,start_date,end_date,data,updated_at) VALUES ($1,$2,$3,$4,$5::jsonb,now())
     ON CONFLICT (client_id,competence) DO UPDATE SET start_date=$3,end_date=$4,data=$5::jsonb,updated_at=now() RETURNING id,client_id,competence,updated_at`,
    [clientId,range.competence,range.startDate,range.endDate,JSON.stringify(data)]
  );
  res.json(ok({snapshot:saved.rows[0]}));
});

app.get('/api/automations/integrated-reports/due-reports',async(_req,res)=>{
  const local=saoPauloParts(),period=previousClosedMonth();
  const eligible=await query(
    `SELECT r.* FROM integrated_report_configs r JOIN clientes c ON c.registro_id=r.client_id
     WHERE r.enabled=true AND r.report_day=$1 AND r.report_time<=$2::time AND c.status='Ativo' ORDER BY c.nome_cliente`,
    [local.day,local.time]
  );
  const reports=[];
  for(const row of eligible.rows){
    const created=await createIntegratedDelivery({clientId:row.client_id,competence:period.periodKey,triggerType:'scheduled',requestedBy:'n8n_schedule',dedupeKey:'integrated:scheduled:'+row.client_id+':'+period.periodKey});
    if(created.created) reports.push({delivery_id:String(created.delivery.id),client_id:row.client_id,competence:period.periodKey});
  }
  res.json(ok({date:local.date,time:local.time,reports}));
});

app.get('/api/automations/integrated-reports/report-context',async(req,res)=>{
  const deliveryId=String(req.query.delivery_id||'');
  const found=await query('SELECT * FROM integrated_report_deliveries WHERE id=$1 LIMIT 1',[deliveryId]);
  if(!found.rows[0]) fail('Execução do relatório integrado não encontrada.',404);
  try{
    const context=await integratedReportContext(found.rows[0],{strict:true});
    await updateIntegratedDelivery(deliveryId,{status:'processing',n8n_execution_id:String(req.query.execution_id||'')});
    res.json(ok(context));
  }catch(error){
    await updateIntegratedDelivery(deliveryId,{status:'failed',error_code:error.code||'context_error',error_message:error.message}).catch(()=>{});
    throw error;
  }
});

app.post('/api/automations/integrated-reports/report-status',async(req,res)=>{
  const delivery=await updateIntegratedDelivery(String(req.body.delivery_id||''),{
    status:req.body.status,n8n_execution_id:req.body.n8n_execution_id,error_code:req.body.error_code,error_message:req.body.error_message,
    file_reference:req.body.file_reference,drive_file_id:req.body.drive_file_id
  });
  res.json(ok({delivery:integratedDeliveryPublic(delivery)}));
});

registerCalendarMcp(app, {
  query,
  upsertPublicacao,
  upsertCliente,
  upsertLemeProfile,
  broadcastRealtime,
  queueCalendarMonth
});


app.use((req, res, next) => {
  if (/\.(?:html|js|css)$/i.test(req.path) || req.path === '/') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

const staticNoCache = {
  setHeaders(res, filePath) {
    if (/\.(?:html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
};

app.get(['/', '/index.html'], async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(ROOT_DIR, 'index.html'));
});

app.use(express.static(ROOT_DIR, staticNoCache));

app.get('*', async (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/webhook/')) {
    return res.status(404).json({ ok: false, error: 'Rota não encontrada.' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  return res.sendFile(path.join(ROOT_DIR, 'index.html'));
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ ok: false, error: err.message || 'Erro interno' });
});


async function repairPlaintextPasswords() {
  const rows = await query(`SELECT registro_id, senha, senha_hash, data FROM colaboradores WHERE COALESCE(senha,'') <> '' OR data ? 'senha' OR data ? 'password'`);
  for (const row of rows.rows) {
    const data = { ...(row.data || {}) };
    const plain = data.senha || data.password || row.senha || '';
    if (!plain) continue;
    const hash = data.senha_hash || row.senha_hash || passwordHash(plain);
    delete data.senha;
    delete data.password;
    data.senha_hash = hash;
    await query('UPDATE colaboradores SET senha = $1, senha_hash = $2, data = $3, updated_at = now() WHERE registro_id = $4', ['', hash, data, row.registro_id]);
  }
}

async function repairPlaintextClientSecrets() {
  const rows=await query('SELECT registro_id,data FROM clientes');
  for(const row of rows.rows){
    const data={...(row.data||{})}; let changed=false;
    for(const field of CLIENT_SECRET_FIELDS){
      const value=String(data[field]||'');
      if(value&&!value.startsWith('v1:')){data[field]=encryptIntegrationSecret(value);changed=true;}
    }
    if(changed) await query('UPDATE clientes SET data=$2,updated_at=now() WHERE registro_id=$1',[row.registro_id,data]);
  }
}

async function repairCrudWrapperRows() {
  const clientWrappers = await query(`SELECT registro_id, data FROM clientes WHERE data ? 'client'`);
  for (const row of clientWrappers.rows) {
    const client = row.data?.client;
    const targetId = String(client?.registro_id || client?.id || '');
    if (client && targetId) {
      await upsertCliente({ ...client, id: targetId, registro_id: targetId, updated_at: nowIso() });
      if (row.registro_id !== targetId) await query('DELETE FROM clientes WHERE registro_id = $1', [row.registro_id]);
    }
  }

  const collaboratorWrappers = await query(`SELECT registro_id, data FROM colaboradores WHERE data ? 'collaborator'`);
  for (const row of collaboratorWrappers.rows) {
    const collaborator = row.data?.collaborator;
    const targetId = String(collaborator?.registro_id || collaborator?.id || '');
    if (collaborator && targetId) {
      await upsertColaborador({ ...collaborator, id: targetId, registro_id: targetId, updated_at: nowIso() });
      if (row.registro_id !== targetId) await query('DELETE FROM colaboradores WHERE registro_id = $1', [row.registro_id]);
    }
  }
}

async function seedIfEmpty() {
  const count = await query('SELECT COUNT(*)::int AS count FROM colaboradores');
  if (count.rows[0].count === 0) {
    const initialPassword = String(process.env.LEME_INITIAL_ADMIN_PASSWORD || '').trim();
    if (initialPassword.length < 12) {
      fail('Banco vazio: configure LEME_INITIAL_ADMIN_PASSWORD com pelo menos 12 caracteres.', 503);
    }
    await upsertColaborador({ registro_id: 'matheus', id: 'matheus', nome: 'Matheus', usuario: 'Matheus', senha: initialPassword, cargo: 'Direção / Produção', cor: '#163f63', status: 'Ativo' });
    await upsertColaborador({ registro_id: 'luis', id: 'luis', nome: 'Luis', usuario: 'Luis', senha: initialPassword, cargo: 'Direção / Produção', cor: '#4d95c6', status: 'Ativo' });
  }

  const financeCount = await query('SELECT COUNT(*)::int AS count FROM finance_boxes');
  if (financeCount.rows[0].count === 0) {
    for (const box of financeDefaultBoxes()) await upsertFinanceBox(box);
  }

  const promptCount = await query('SELECT COUNT(*)::int AS count FROM prompt_templates');
  if (promptCount.rows[0].count === 0) {
    await upsertPromptTemplate({
      registro_id: 'prompt-reels-medico',
      id: 'prompt-reels-medico',
      nome: 'Roteiro de Reels',
      formato: 'Reels',
      status: 'Ativo',
      ordem: 1,
      conteudo: 'Atue como social media e copywriter especialista em marketing médico. Crie um roteiro para Reels para {{nome_cliente}}.\n\nCliente: {{nome_cliente}}\nEspecialidade: {{especialidade}}\nTema/título: {{titulo}}\nFormato: {{formato}}\nData prevista: {{data_publicacao}}\n\nEstrutura: gancho inicial forte, desenvolvimento claro e CTA sutil. Use linguagem humana, estratégica e sem tom robótico.'
    });
    await upsertPromptTemplate({
      registro_id: 'prompt-carrossel-medico',
      id: 'prompt-carrossel-medico',
      nome: 'Carrossel médico',
      formato: 'Carrossel',
      status: 'Ativo',
      ordem: 2,
      conteudo: 'Atue como social media e copywriter especialista em marketing médico. Crie um carrossel para Instagram para {{nome_cliente}}.\n\nCliente: {{nome_cliente}}\nEspecialidade: {{especialidade}}\nTema: {{titulo}}\nFormato: {{formato}}\n\nCrie um conteúdo pronto para publicação, humano, estratégico e criativo. Evite linguagem genérica e tom robótico.'
    });
    await upsertPromptTemplate({
      registro_id: 'prompt-legenda-post-unico',
      id: 'prompt-legenda-post-unico',
      nome: 'Legenda de post único',
      formato: 'Post único',
      status: 'Ativo',
      ordem: 3,
      conteudo: 'Atue como copywriter especialista em marketing médico. Crie uma legenda para Instagram para {{nome_cliente}}.\n\nCliente: {{nome_cliente}}\nEspecialidade: {{especialidade}}\nTema do post: {{titulo}}\nFormato: {{formato}}\n\nA legenda deve ter gancho forte, desenvolvimento humano, conexão com a realidade do paciente e CTA sutil.'
    });
  }
}

await runMigrations();
await repairCrudWrapperRows();
await repairPlaintextPasswords();
await repairPlaintextClientSecrets();
await seedIfEmpty();
app.listen(PORT, () => console.log(`Sistema LEME v112.56.0 rodando na porta ${PORT} com OAuth web para o MCP de calendários`));
