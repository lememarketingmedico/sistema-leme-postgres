// Conversas do WhatsApp da LEME dentro do sistema, pela Evolution API.
// O aviso (webhook) da Evolution já é usado pelo N8N e continua intocado: aqui o servidor consulta as novidades,
// guarda no banco e avisa as telas. Por isso a lista abre na hora, sem esperar a Evolution.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { applyVote, approvalPoll, cleanJid, compareStored, isChatJid, isGroup, isLid, isPerson, normalizePhone, parseRecord, phoneKey, preview, readSignal } from './whatsapp-messages.js';

const DAY = 86_400;
const MAX_FILE = 40 * 1024 * 1024;
const MEDIA_CACHE_LIMIT = 400 * 1024 * 1024;
const EDIT_LIMIT_SECONDS = 15 * 60;
const VISIBLE = `kind <> 'reaction'`;

export function evolutionConfig(env = process.env) {
  const url = String(env.EVOLUTION_API_URL || '').trim().replace(/\/+(manager\/?)?$/, '');
  const key = String(env.EVOLUTION_API_KEY || '').trim();
  const instance = String(env.EVOLUTION_INSTANCE || '').trim();
  const missing = Object.entries({ EVOLUTION_API_URL: /^https?:\/\//.test(url), EVOLUTION_API_KEY: key, EVOLUTION_INSTANCE: instance }).filter(([, value]) => !value).map(([name]) => name);
  return { url, key, instance, missing, ready: !missing.length };
}

export function pollDelay({ watching, tookMs, failures }) {
  if (failures) return Math.min(60_000, 3_000 * 2 ** Math.min(failures, 5));
  // Se a Evolution demorar a responder, o intervalo cresce junto: o chat nunca sobrecarrega o servidor dela.
  return Math.min(60_000, Math.max(watching ? 2_000 : 20_000, tookMs * 6));
}

// Apagada pelo cliente: a equipe continua vendo o que era. Apagada pela LEME: o conteúdo some, como no celular.
const erased = row => row.deleted && row.from_me;
const NOT_ERASED = 'NOT (deleted AND from_me)';
const publicMessage = row => ({
  id: row.id, jid: row.jid, me: row.from_me, sender: row.sender || '', name: row.sender_name || '', kind: erased(row) ? 'deleted' : row.kind,
  text: erased(row) ? '' : row.text, media: erased(row) ? null : row.media, quote: erased(row) ? null : row.quote, gone: row.deleted && !row.from_me,
  reactions: row.reactions && Object.keys(row.reactions).length ? row.reactions : null, mentions: row.mentions || null,
  forwarded: row.forwarded || false, ts: Number(row.ts), o: Number(row.ord), status: row.status, edited: row.edited && !row.deleted, by: row.sent_by || ''
});

export function registerWhatsapp(app, { query, pool, ok, fail, rateLimit, notify }) {
  const config = evolutionConfig();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const cacheDir = path.join(os.tmpdir(), 'leme-whatsapp');
  let schemaReady = null, connection = 'unknown', lastError = '', lastOk = 0, watchedUntil = 0, timer = null, queue = Promise.resolve();
  let clientsCache = { at: 0, map: new Map() };

  // ---------- Banco ----------
  const ensureSchema = () => schemaReady ||= query(`
    CREATE SEQUENCE IF NOT EXISTS wa_seq;
    CREATE SEQUENCE IF NOT EXISTS wa_ord;
    CREATE TABLE IF NOT EXISTS wa_chats (
      jid text PRIMARY KEY, name text NOT NULL DEFAULT '', is_group boolean NOT NULL DEFAULT false,
      last_ts bigint NOT NULL DEFAULT 0, last_id text NOT NULL DEFAULT '', last jsonb,
      read_ts bigint NOT NULL DEFAULT 0, unread integer NOT NULL DEFAULT 0, marked_unread boolean NOT NULL DEFAULT false,
      upstream_unread integer NOT NULL DEFAULT 0, pinned boolean NOT NULL DEFAULT false, history boolean NOT NULL DEFAULT false,
      seq bigint NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS wa_chats_last ON wa_chats (last_ts DESC);
    CREATE INDEX IF NOT EXISTS wa_chats_seq ON wa_chats (seq);
    CREATE TABLE IF NOT EXISTS wa_messages (
      id text PRIMARY KEY, jid text NOT NULL, from_me boolean NOT NULL DEFAULT false, sender text NOT NULL DEFAULT '', sender_name text NOT NULL DEFAULT '',
      kind text NOT NULL, text text NOT NULL DEFAULT '', media jsonb, quote jsonb, reactions jsonb NOT NULL DEFAULT '{}', mentions jsonb,
      forwarded boolean NOT NULL DEFAULT false, ts bigint NOT NULL, status smallint NOT NULL DEFAULT 0, hash text NOT NULL DEFAULT '',
      edit_count integer NOT NULL DEFAULT 0, edited boolean NOT NULL DEFAULT false, deleted boolean NOT NULL DEFAULT false,
      sent_by text NOT NULL DEFAULT '', ord bigint NOT NULL DEFAULT nextval('wa_ord'), seq bigint NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS wa_messages_chat ON wa_messages (jid, ts DESC, ord DESC);
    CREATE INDEX IF NOT EXISTS wa_messages_seq ON wa_messages (seq);
    CREATE TABLE IF NOT EXISTS wa_alias (lid text PRIMARY KEY, jid text NOT NULL);
    CREATE TABLE IF NOT EXISTS wa_contacts (jid text PRIMARY KEY, name text NOT NULL DEFAULT '', photo_url text NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS wa_photos (jid text PRIMARY KEY, image text NOT NULL DEFAULT '', checked_at timestamptz NOT NULL DEFAULT now());
  `).catch(error => { schemaReady = null; throw error; });

  // Uma gravação por vez. Assim a ordem das novidades é sempre a mesma para todas as telas.
  const exclusive = work => { const run = queue.then(work, work); queue = run.catch(() => {}); return run; };
  async function transaction(work) {
    const db = await pool.connect();
    try { await db.query('BEGIN'); const result = await work(db); await db.query('COMMIT'); return result; }
    catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
    finally { db.release(); }
  }

  // ---------- Evolution ----------
  async function evolution(method, route, body, timeoutMs = 20_000) {
    if (!config.ready) fail('O WhatsApp ainda não foi ligado ao sistema.', 503);
    const [action, search = ''] = route.split('?');
    let response;
    try {
      response = await fetch(`${config.url}/${action}/${encodeURIComponent(config.instance)}${search ? `?${search}` : ''}`, {
        method, headers: { apikey: config.key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      const slow = error.name === 'TimeoutError';
      const failure = new Error(slow ? 'O WhatsApp demorou para responder.' : 'Não foi possível falar com a Evolution API.');
      failure.status = 502; failure.uncertain = slow; throw failure;
    }
    const data = await response.json().catch(() => null);
    if (response.ok) return data;
    const detail = JSON.stringify(data?.response?.message ?? data?.message ?? '');
    let message = 'O WhatsApp recusou esta ação. Tente de novo.';
    if ([401, 403].includes(response.status)) message = 'A Evolution API recusou a chave. Confira EVOLUTION_API_KEY no EasyPanel.';
    else if (/"exists":\s*false/.test(detail)) message = 'Este número não tem WhatsApp.';
    else if (response.status === 404 && /instance/i.test(detail)) message = 'A Evolution não encontrou a instância. Confira EVOLUTION_INSTANCE no EasyPanel.';
    else if (/connection closed|not connected|disconnected/i.test(detail)) message = 'O WhatsApp da LEME está desconectado na Evolution.';
    const failure = new Error(message); failure.status = 502; failure.upstream = response.status; throw failure;
  }

  // ---------- Gravação ----------
  async function learnAliases(db, pairs) {
    for (const [lid, jid] of pairs) {
      await db.query('INSERT INTO wa_alias (lid, jid) VALUES ($1, $2) ON CONFLICT (lid) DO UPDATE SET jid = $2', [lid, jid]);
      const old = await db.query('DELETE FROM wa_chats WHERE jid = $1 RETURNING *', [lid]);
      if (!old.rows[0]) continue;
      await db.query(`UPDATE wa_messages SET jid = $2, sender = CASE WHEN sender = $1 THEN $2 ELSE sender END, seq = nextval('wa_seq') WHERE jid = $1`, [lid, jid]);
      const row = old.rows[0];
      await db.query(`INSERT INTO wa_chats (jid, name, read_ts, pinned) VALUES ($1, $2, $3, $4) ON CONFLICT (jid) DO UPDATE SET read_ts = GREATEST(wa_chats.read_ts, $3), pinned = wa_chats.pinned OR $4`, [jid, row.name, row.read_ts, row.pinned]);
    }
  }

  // Última mensagem e não lidas são sempre recalculadas do que está guardado, então nunca saem do lugar.
  const refreshChats = (db, jids) => db.query(`
    UPDATE wa_chats c SET
      last_ts = COALESCE(m.ts, c.last_ts), last_id = COALESCE(m.id, ''),
      last = CASE WHEN m.id IS NULL THEN NULL ELSE jsonb_build_object('kind', CASE WHEN m.deleted AND m.from_me THEN 'deleted' ELSE m.kind END, 'text', CASE WHEN m.deleted AND m.from_me THEN '' ELSE left(m.text, 160) END, 'gone', m.deleted AND NOT m.from_me,
        'name', m.media->>'name', 'seconds', m.media->'seconds', 'me', m.from_me, 'status', m.status, 'sender', m.sender_name) END,
      unread = (SELECT COUNT(*) FROM wa_messages u WHERE u.jid = c.jid AND NOT u.from_me AND u.ts > c.read_ts AND u.${VISIBLE}),
      seq = nextval('wa_seq')
    FROM (SELECT x.jid AS chat, l.* FROM unnest($1::text[]) AS x(jid) LEFT JOIN LATERAL (SELECT * FROM wa_messages w WHERE w.jid = x.jid AND w.${VISIBLE} ORDER BY w.ts DESC, w.ord DESC LIMIT 1) l ON true) m
    WHERE c.jid = m.chat`, [jids]);

  const orphans = new Map();
  function wait(item) {
    if (!item.target) return;
    const list = orphans.get(item.target) || [];
    if (list.some(other => other.id === item.id)) return;
    orphans.set(item.target, [...list, item].slice(-200));
    if (orphans.size > 3000) orphans.delete(orphans.keys().next().value);
  }

  // Só avança. Quem já tinha lido até ali não muda, então a consulta repetida não regrava nada.
  async function newerReads(seen) {
    if (!seen.size) return seen;
    const at = new Map((await query('SELECT jid, read_ts FROM wa_chats WHERE jid = ANY($1)', [[...seen.keys()]])).rows.map(row => [row.jid, Number(row.read_ts)]));
    return new Map([...seen].filter(([jid, ts]) => ts > (at.get(jid) || 0)));
  }
  async function saveReads(db, reads) {
    for (const [jid, ts] of reads) await db.query('UPDATE wa_chats SET read_ts = GREATEST(read_ts, $2), marked_unread = false WHERE jid = $1', [jid, ts]);
  }

  // historical: carga antiga, entra como lida e não dispara aviso de mensagem nova.
  // summary: veio da lista de conversas, com a mensagem resumida. Serve para conhecer, não para atualizar.
  async function ingest(records, { sentBy = '', markRead = false, historical = false, summary = false } = {}) {
    const parsed = records.map(parseRecord).filter(Boolean);
    if (!parsed.length) return { added: 0, changed: 0 };
    return exclusive(async () => {
      const known = new Map((await query('SELECT lid, jid FROM wa_alias WHERE lid = ANY($1)', [[...new Set(parsed.map(item => item.lid).filter(Boolean))]])).rows.map(row => [row.lid, row.jid]));
      const pairs = new Map();
      for (const item of parsed) {
        if (item.lid && isPerson(item.jid) && known.get(item.lid) !== item.jid) pairs.set(item.lid, item.jid);
      }
      for (const item of parsed) if (isLid(item.jid)) item.jid = pairs.get(item.jid) || known.get(item.jid) || item.jid;

      const attached = item => item.kind === 'reaction' || item.kind === 'vote';
      const normal = parsed.filter(item => !attached(item)), extras = parsed.filter(attached);
      // Reação ou voto que chegou antes da mensagem dele: esperava aqui.
      for (const item of normal) if (orphans.has(item.id)) { extras.push(...orphans.get(item.id)); orphans.delete(item.id); }
      extras.sort((a, b) => a.ts - b.ts);
      const reactions = extras.filter(item => item.kind === 'reaction'), votes = extras.filter(item => item.kind === 'vote');
      const stored = new Map((await query('SELECT id, jid, hash, status, edit_count AS "editCount", deleted, kind, ts, reactions, media FROM wa_messages WHERE id = ANY($1)', [[...new Set([...normal.map(item => item.id), ...extras.map(item => item.target)])]])).rows.map(row => [row.id, row]));
      const fresh = new Map(), updates = [];
      for (const item of normal) {
        const old = stored.get(item.id);
        if (!old) { fresh.set(item.id, item); continue; }
        if (summary) continue;
        const changes = compareStored(old, item);
        if (changes) updates.push([item, changes]);
      }
      const reacted = new Map();
      for (const item of reactions) {
        const target = fresh.get(item.target) || stored.get(item.target);
        if (!target) { wait(item); continue; }
        const current = reacted.get(item.target)?.value || { ...(target.reactions || {}) };
        const who = item.fromMe ? 'me' : item.sender || item.jid;
        if ((current[who]?.e || '') === item.text || Number(current[who]?.t || 0) > item.ts) continue;
        // Reação retirada fica marcada com a hora, para uma consulta antiga não trazer ela de volta.
        current[who] = { e: item.text, t: item.ts, n: item.fromMe ? 'Você' : item.senderName };
        reacted.set(item.target, { jid: target.jid, value: current });
      }
      const voted = new Map();
      for (const item of votes) {
        const target = fresh.get(item.target) || stored.get(item.target);
        if (!target) { wait(item); continue; }
        if (target.kind !== 'poll') continue;
        const next = applyVote(voted.get(item.target) || target.media?.votes, item.fromMe ? 'me' : item.sender || item.jid, item);
        if (next) voted.set(item.target, next);
      }
      // Lida no celular: a conversa também fica lida aqui.
      const seen = new Map();
      for (const item of parsed) {
        if (!item.seen) continue;
        const row = stored.get(item.id), jid = pairs.get(row?.jid) || row?.jid || item.jid;
        seen.set(jid, Math.max(seen.get(jid) || 0, Number(row?.ts ?? item.ts)));
      }
      const reads = await newerReads(seen);
      if (!pairs.size && !fresh.size && !updates.length && !reacted.size && !voted.size && !reads.size) return { added: 0, changed: 0 };

      const touched = new Set();
      await transaction(async db => {
        await learnAliases(db, pairs);
        for (const jid of pairs.values()) touched.add(jid);
        // A Evolution manda da mais nova para a mais velha. Invertida, a ordem de chegada desempata o mesmo segundo.
        const items = [...fresh.values()].reverse().sort((a, b) => a.ts - b.ts);
        for (const item of items) touched.add(item.jid);
        if (items.length) {
          const jids = [...new Set(items.map(item => item.jid))];
          await db.query('INSERT INTO wa_chats (jid, is_group) SELECT jid, jid LIKE \'%@g.us\' FROM unnest($1::text[]) AS x(jid) ON CONFLICT (jid) DO NOTHING', [jids]);
          await db.query(`INSERT INTO wa_messages (id, jid, from_me, sender, sender_name, kind, text, media, quote, mentions, forwarded, ts, status, hash, edit_count, edited, deleted, sent_by, seq)
            SELECT x.id, x.jid, x."fromMe", x.sender, x."senderName", x.kind, x.text, x.media, x.quote, x.mentions, x.forwarded, x.ts, x.status, x.hash, x."editCount", x.edited, x.deleted, $2, nextval('wa_seq')
            FROM jsonb_to_recordset($1::jsonb) AS x(id text, jid text, "fromMe" boolean, sender text, "senderName" text, kind text, text text, media jsonb, quote jsonb, mentions jsonb, forwarded boolean, ts bigint, status smallint, hash text, "editCount" integer, edited boolean, deleted boolean)
            ON CONFLICT (id) DO NOTHING`, [JSON.stringify(items).replace(/\\u0000/g, ''), sentBy]);
          // Respondeu pelo celular ou pelo sistema: a conversa foi lida. Mensagem automática do N8N não conta.
          const read = new Map();
          // Na carga antiga, o que acabou de chegar continua como não lido.
          const recent = Date.now() / 1000 - 300;
          for (const item of items) if ((historical && item.ts < recent) || markRead || (item.fromMe && item.phone)) read.set(item.jid, Math.max(read.get(item.jid) || 0, item.ts));
          for (const [jid, ts] of read) await db.query('UPDATE wa_chats SET read_ts = GREATEST(read_ts, $2), marked_unread = CASE WHEN $3 THEN marked_unread ELSE false END WHERE jid = $1', [jid, ts, historical]);
          const names = new Map();
          for (const item of items) if (!item.fromMe && item.senderName && isPerson(item.sender || '')) names.set(item.sender, item.senderName);
          if (names.size) await db.query(`INSERT INTO wa_contacts (jid, name) SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT (jid) DO UPDATE SET name = excluded.name WHERE wa_contacts.name = ''`, [[...names.keys()], [...names.values()]]);
        }
        for (const [item, changes] of updates) {
          await db.query(`UPDATE wa_messages SET status = COALESCE($2, status), deleted = COALESCE($3, deleted), text = COALESCE($4, text), hash = COALESCE($5, hash),
            edited = COALESCE($6, edited), edit_count = COALESCE($7, edit_count), media = COALESCE($8, media), seq = nextval('wa_seq') WHERE id = $1`,
          [item.id, changes.status ?? null, changes.deleted ?? null, changes.text ?? null, changes.hash ?? null, changes.edited ?? null, changes.editCount ?? null, changes.media ? JSON.stringify(changes.media).replace(/\\u0000/g, '') : null]);
          touched.add(stored.get(item.id).jid);
        }
        for (const [id, { value }] of reacted) await db.query(`UPDATE wa_messages SET reactions = $2, seq = nextval('wa_seq') WHERE id = $1`, [id, value]);
        for (const [id, value] of voted) await db.query(`UPDATE wa_messages SET media = COALESCE(media, '{}') || jsonb_build_object('votes', $2::jsonb), seq = nextval('wa_seq') WHERE id = $1`, [id, JSON.stringify(value).replace(/\\u0000/g, '')]);
        await saveReads(db, reads);
        for (const jid of reads.keys()) touched.add(jid);
        if (touched.size) await refreshChats(db, [...touched]);
      });
      // Foto, áudio ou arquivo apagado: guarda uma cópia já, enquanto o WhatsApp ainda entrega.
      if (!historical) for (const [item, changes] of updates) if (changes.deleted && !item.fromMe && item.media?.mime) mediaOf(item.id).catch(() => {});
      const incoming = historical ? [] : [...fresh.values()].filter(item => !item.fromMe);
      await announce({ incoming: incoming.length });
      return { added: fresh.size, changed: updates.length + reacted.size + voted.size + reads.size };
    });
  }

  async function announce(extra = {}) {
    const found = await query(`SELECT (SELECT last_value FROM wa_seq) AS seq, COUNT(*) FILTER (WHERE unread > 0 OR marked_unread)::int AS unread FROM wa_chats`);
    notify({ seq: Number(found.rows[0].seq), unread: found.rows[0].unread, ...extra });
  }

  // ---------- Sincronização ----------
  const windowOf = (from, to) => ({ gte: new Date(from * 1000).toISOString(), lte: new Date(to * 1000).toISOString() });
  async function fetchMessages(where, { size = 100, maxPages = 1, page = 1, historical = false } = {}) {
    let total = 0, pages = 1;
    for (let current = page; current < page + maxPages && current <= Math.max(pages, page); current += 1) {
      const data = await evolution('POST', 'chat/findMessages', { where, page: current, offset: size }, 30_000);
      const records = data?.messages?.records || [];
      pages = Number(data?.messages?.pages || 1);
      if (records.length) await ingest(records, { historical });
      total += records.length;
      if (records.length < size) break;
    }
    return { total, pages };
  }

  async function syncChatList(days) {
    const now = Math.floor(Date.now() / 1000);
    const chats = await evolution('POST', 'chat/findChats', { where: { messageTimestamp: windowOf(now - days * DAY, now + DAY) } }, 60_000);
    if (!Array.isArray(chats)) return;
    const usable = chats.filter(item => isChatJid(cleanJid(item.remoteJid)));
    for (let index = 0; index < usable.length; index += 200) {
      const records = usable.slice(index, index + 200).map(item => item.lastMessage && ({ ...item.lastMessage, key: item.lastMessage.key || { remoteJid: item.remoteJid } })).filter(Boolean);
      await ingest(records, { historical: true, summary: true });
    }
    await exclusive(() => transaction(async db => {
      const alias = new Map((await db.query('SELECT lid, jid FROM wa_alias')).rows.map(row => [row.lid, row.jid]));
      const rows = new Map();
      for (const item of usable) {
        const raw = cleanJid(item.remoteJid), jid = alias.get(raw) || raw;
        rows.set(jid, { jid, name: String(item.pushName || rows.get(jid)?.name || '').trim(), seen: Math.max(readSignal(item), rows.get(jid)?.seen || 0) });
      }
      // O contador de não lidas da Evolution zera com qualquer envio automático. Vale só a marca de lida na própria mensagem.
      const reads = await newerReads(new Map([...rows.values()].filter(row => row.seen).map(row => [row.jid, row.seen])));
      const old = new Map((await db.query('SELECT jid, name, is_group FROM wa_chats WHERE jid = ANY($1)', [[...rows.keys()]])).rows.map(row => [row.jid, row]));
      const changed = new Set([...reads.keys()].filter(jid => old.has(jid)));
      await saveReads(db, reads);
      for (const row of rows.values()) {
        const current = old.get(row.jid);
        if (!current?.is_group || !row.name || row.name === current.name) continue;
        await db.query('UPDATE wa_chats SET name = $2 WHERE jid = $1', [row.jid, row.name]);
        changed.add(row.jid);
      }
      if (changed.size) await refreshChats(db, [...changed]);
      return changed.size;
    })).then(count => count && announce());
  }

  // Pergunta à Evolution se as conversas com não lidas já foram vistas no celular.
  // As mais recentes entram em toda rodada; as antigas se revezam.
  let turn = 0, checking = false;
  async function checkReads() {
    const rows = (await query(`SELECT c.jid, c.is_group, m.id FROM wa_chats c JOIN LATERAL (SELECT id FROM wa_messages w WHERE w.jid = c.jid AND NOT w.from_me AND w.${VISIBLE} ORDER BY w.ts DESC, w.ord DESC LIMIT 1) m ON true
      WHERE c.unread > 0 ORDER BY c.last_ts DESC LIMIT 60`)).rows;
    const others = rows.slice(6), start = others.length ? turn % others.length : 0;
    turn = start + 6;
    const waiting = [...rows.slice(0, 6), ...others.slice(start, start + 6)], groups = new Map();
    await Promise.all([0, 1, 2, 3].map(async () => {
      while (waiting.length) {
        const row = waiting.shift();
        if (!row.is_group) { await fetchMessages({ key: { id: row.id } }, { size: 1 }).catch(() => {}); continue; }
        const found = await evolution('POST', 'chat/findChats', { where: { remoteJid: row.jid } }).catch(() => null);
        const seen = Array.isArray(found) ? Math.max(0, ...found.filter(item => cleanJid(item.remoteJid) === row.jid).map(readSignal)) : 0;
        if (seen) groups.set(row.jid, seen);
      }
    }));
    if (!groups.size) return;
    await exclusive(async () => {
      const reads = await newerReads(groups);
      if (!reads.size) return;
      await transaction(async db => { await saveReads(db, reads); await refreshChats(db, [...reads.keys()]); });
      await announce();
    });
  }

  async function syncContacts() {
    const list = await evolution('POST', 'chat/findContacts', { where: {} }, 60_000);
    if (!Array.isArray(list)) return;
    const alias = new Map((await query('SELECT lid, jid FROM wa_alias')).rows.map(row => [row.lid, row.jid]));
    const rows = new Map();
    for (const item of list) {
      const raw = cleanJid(item.remoteJid), jid = alias.get(raw) || raw;
      if (!isChatJid(jid)) continue;
      const name = String(item.pushName || '').trim(), old = rows.get(jid);
      rows.set(jid, { jid, name: /\D{2}/.test(name) ? name.slice(0, 100) : old?.name || '', photo: String(item.profilePicUrl || old?.photo || '') });
    }
    await exclusive(async () => {
      const saved = await query(`INSERT INTO wa_contacts (jid, name, photo_url) SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
        ON CONFLICT (jid) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE wa_contacts.name END, photo_url = excluded.photo_url
        WHERE (excluded.name <> '' AND wa_contacts.name <> excluded.name) OR wa_contacts.photo_url <> excluded.photo_url RETURNING jid`,
      [[...rows.values()].map(row => row.jid), [...rows.values()].map(row => row.name), [...rows.values()].map(row => row.photo)]);
      if (saved.rowCount) await query(`UPDATE wa_chats SET seq = nextval('wa_seq') WHERE jid = ANY($1)`, [saved.rows.map(row => row.jid)]);
      if (saved.rowCount) await announce();
    });
  }

  async function groupInfo(jid) {
    const data = await evolution('GET', `group/findGroupInfos?groupJid=${encodeURIComponent(jid)}`);
    const name = String(data?.subject || '').trim();
    await exclusive(async () => {
      if (name) await query(`UPDATE wa_chats SET name = $2, seq = nextval('wa_seq') WHERE jid = $1 AND name <> $2`, [jid, name]);
      if (data?.pictureUrl) await query(`INSERT INTO wa_contacts (jid, photo_url) VALUES ($1, $2) ON CONFLICT (jid) DO UPDATE SET photo_url = $2`, [jid, data.pictureUrl]);
    });
    return data;
  }

  async function loadHistory(jid, { pages = 1 } = {}) {
    const lids = (await query('SELECT lid FROM wa_alias WHERE jid = $1', [jid])).rows.map(row => row.lid);
    const results = await Promise.all([jid, ...lids].map(remoteJid => fetchMessages({ key: { remoteJid } }, { size: 60, maxPages: pages, historical: true })));
    await query('UPDATE wa_chats SET history = true WHERE jid = $1', [jid]);
    return results.some(item => item.total > 0);
  }

  const last = { statuses: 0, list: 0, recent: 0, reads: 0, contacts: 0, wide: 0, connection: 0, groups: 0 };
  const due = (name, seconds) => { const now = Date.now(); if (now - last[name] < seconds * 1000) return false; last[name] = now; return true; };
  let failures = 0, started = false, newestSeen = 0;

  async function firstLoad() {
    const found = await query('SELECT COUNT(*)::int AS total, COALESCE(MAX(last_ts), 0) AS newest FROM wa_chats');
    newestSeen = Number(found.rows[0].newest);
    if (!found.rows[0].total) {
      await syncChatList(180);
      last.list = Date.now();
    } else {
      // Documentos que a lista resumida marcou como editados por engano: a próxima consulta completa acerta.
      await query(`UPDATE wa_messages SET hash = '', edited = false, edit_count = 0 WHERE kind = 'document' AND edited AND NOT deleted`);
      const gone = await query(`SELECT c.jid FROM wa_chats c JOIN wa_messages m ON m.id = c.last_id WHERE m.deleted AND NOT m.from_me AND c.last->>'gone' IS DISTINCT FROM 'true'`);
      if (gone.rows.length) await exclusive(() => transaction(db => refreshChats(db, gone.rows.map(row => row.jid))));
      // O sistema ficou fora do ar (atualização, reinício): busca o que chegou nesse meio tempo.
      const now = Math.floor(Date.now() / 1000);
      await fetchMessages({ messageTimestamp: windowOf(Math.max(newestSeen - 3600, now - 15 * DAY), now + DAY) }, { size: 200, maxPages: 20 });
    }
    started = true;
  }

  // Votos das enquetes que já estavam guardadas. Uma vez por inicialização; os novos chegam com as mensagens.
  async function loadVotes() {
    const now = Math.floor(Date.now() / 1000);
    await fetchMessages({ messageType: 'pollUpdateMessage', messageTimestamp: windowOf(now - 60 * DAY, now + DAY) }, { size: 100, maxPages: 10, historical: true });
  }

  // O que foi lido ou apagado enquanto o sistema não olhava.
  async function loadChanges() {
    const now = Math.floor(Date.now() / 1000);
    await fetchMessages({ messageTimestamp: windowOf(now - 10 * DAY, now + DAY) }, { size: 200, maxPages: 20, historical: true });
  }

  async function preloadHistory() {
    const waiting = await query('SELECT jid FROM wa_chats WHERE NOT history ORDER BY last_ts DESC LIMIT 60');
    for (const { jid } of waiting.rows) {
      await loadHistory(jid).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  async function tick() {
    const start = Date.now(), watching = start < watchedUntil;
    try {
      await ensureSchema();
      if (due('connection', watching ? 45 : 180)) {
        const state = await evolution('GET', 'instance/connectionState');
        const now = String(state?.instance?.state || state?.state || 'unknown');
        if (now !== connection) { connection = now; last.wide = 0; notify({ connection }); }
      }
      if (!started) {
        await firstLoad();
        loadVotes().catch(() => {}).then(loadChanges).catch(() => {}).then(preloadHistory).catch(() => {});
      }
      const now = Math.floor(Date.now() / 1000);
      const probe = Date.now();
      await fetchMessages({ messageTimestamp: windowOf(now - 180, now + DAY) }, { maxPages: 5 });
      const tookMs = Date.now() - probe;
      if (due('statuses', watching ? 10 : 120)) await fetchMessages({ messageTimestamp: windowOf(now - 2 * DAY, now + DAY), key: { fromMe: true } }, { size: 60 });
      if (!checking && due('reads', watching ? 5 : 30)) { checking = true; checkReads().catch(() => {}).finally(() => { checking = false; }); }
      // Apagada ou editada continua com a hora original: precisa olhar para trás.
      if (watching && due('recent', 20)) await fetchMessages({ messageTimestamp: windowOf(now - 3 * 3600, now + DAY) }, { size: 150 });
      // Mensagem que chega atrasada vem com a hora original. A janela maior garante que nenhuma fique para trás.
      if (due('wide', watching ? 90 : 600)) await fetchMessages({ messageTimestamp: windowOf(now - 2.5 * DAY, now + DAY) }, { size: 150, maxPages: 8 });
      if (due('list', watching ? 60 : 900)) await syncChatList(7);
      if (due('contacts', 3600)) await syncContacts();
      if (due('groups', 30)) {
        const nameless = await query(`SELECT jid FROM wa_chats WHERE is_group AND name = '' ORDER BY last_ts DESC LIMIT 5`);
        for (const { jid } of nameless.rows) await groupInfo(jid).catch(() => query(`UPDATE wa_chats SET name = 'Grupo' WHERE jid = $1 AND name = ''`, [jid]));
        if (nameless.rows.length) await announce();
      }
      if (lastError) { lastError = ''; notify({ connection }); }
      failures = 0; lastOk = Date.now();
      return pollDelay({ watching: Date.now() < watchedUntil, tookMs, failures: 0 });
    } catch (error) {
      failures += 1;
      if (failures === 1 || failures % 20 === 0) console.error('[whatsapp]', error.message);
      if (lastError !== error.message) { lastError = error.message; notify({ connection, error: lastError }); }
      return pollDelay({ watching, tookMs: 0, failures });
    }
  }
  let running = false;
  async function loop() {
    if (running) return;
    running = true; clearTimeout(timer);
    const wait = await tick();
    running = false;
    timer = setTimeout(loop, wait); timer.unref?.();
  }
  const watch = () => {
    const asleep = Date.now() > watchedUntil;
    watchedUntil = Date.now() + 45_000;
    // Abriu o chat agora: confere já o que foi visto ou apagado no celular.
    if (asleep) Object.assign(last, { reads: 0, recent: 0, list: 0 });
    if (asleep && config.ready && !failures) loop();
  };
  if (config.ready) setTimeout(loop, 1500).unref?.();

  // ---------- Leitura ----------
  async function clientsByPhone() {
    if (Date.now() - clientsCache.at < 120_000) return clientsCache.map;
    const map = new Map();
    const rows = await query(`SELECT registro_id, nome_cliente, data->>'telefone_doutor' AS doutor, data->>'telefone_secretaria' AS secretaria, data->>'secretaria' AS nome_secretaria FROM clientes`);
    for (const row of rows.rows) {
      const secretary = phoneKey(row.secretaria), doctor = phoneKey(row.doutor);
      if (secretary) map.set(secretary, { id: row.registro_id, name: row.nome_cliente, contact: row.nome_secretaria || 'Secretaria' });
      if (doctor) map.set(doctor, { id: row.registro_id, name: row.nome_cliente, contact: '' });
    }
    clientsCache = { at: Date.now(), map };
    return map;
  }
  const CHAT_COLUMNS = `c.jid, c.name, c.is_group, c.last_ts, c.last_id, c.last, c.unread, c.marked_unread, c.pinned, c.read_ts, k.name AS contact, (k.photo_url <> '' OR c.is_group) AS photo`;
  async function publicChats(rows) {
    const clients = await clientsByPhone();
    return rows.map(row => {
      const phone = isPerson(row.jid) ? row.jid.split('@')[0] : '';
      const client = phone ? clients.get(phoneKey(phone)) || null : null;
      const lastItem = row.last;
      return {
        jid: row.jid, phone, group: row.is_group, name: (row.is_group ? row.name : row.contact || row.name) || '', client,
        ts: Number(row.last_ts), unread: row.unread, marked: row.marked_unread, pinned: row.pinned, read: Number(row.read_ts), photo: Boolean(row.photo),
        last: lastItem ? { id: row.last_id, gone: lastItem.gone === true, me: lastItem.me, kind: lastItem.kind, status: lastItem.status, sender: lastItem.sender || '', text: preview({ kind: lastItem.kind, text: lastItem.text, media: { name: lastItem.name, seconds: lastItem.seconds } }) } : null
      };
    });
  }
  const readChats = async (where, params = [], tail = '') => publicChats((await query(`SELECT ${CHAT_COLUMNS} FROM wa_chats c LEFT JOIN wa_contacts k ON k.jid = c.jid WHERE ${where} ${tail}`, params)).rows);
  const status = () => ({ configured: config.ready, missing: config.missing, connection, error: lastError, synced_at: lastOk });

  const base = '/api/whatsapp';
  app.use(base, (req, _res, next) => {
    // Conversas com clientes: só pessoas da equipe liberadas. A chave do N8N não abre.
    if (req.auth?.type !== 'session') fail('Sessão obrigatória.', 401);
    if (!req.auth.whatsapp) fail('Seu usuário não tem acesso ao WhatsApp da LEME. Peça para um administrador liberar.', 403);
    return ensureSchema().then(() => next(), next);
  });

  app.get(`${base}/state`, async (req, res) => {
    if (req.query.watch) watch();
    const [seq, chats] = await Promise.all([
      query('SELECT last_value AS seq FROM wa_seq'),
      readChats('c.last_ts > 0', [], 'ORDER BY c.pinned DESC, c.last_ts DESC LIMIT 400')
    ]);
    res.set('Cache-Control', 'no-store').json(ok({ ...status(), seq: Number(seq.rows[0].seq), chats }));
  });

  // Só a contagem, para o número no menu. Não acorda a busca rápida.
  app.get(`${base}/badge`, async (_req, res) => {
    const found = await query('SELECT COUNT(*)::int AS total FROM wa_chats WHERE unread > 0 OR marked_unread');
    res.json(ok({ configured: config.ready, unread: found.rows[0].total }));
  });

  // watch=1 só com o chat aberto na tela. As outras páginas recebem as novidades no ritmo normal.
  app.get(`${base}/changes`, async (req, res) => {
    if (req.query.watch) watch();
    const since = Number(req.query.since || 0);
    const seq = Number((await query('SELECT last_value AS seq FROM wa_seq')).rows[0].seq);
    if (!Number.isFinite(since) || since > seq) return res.json(ok({ reset: true, seq }));
    if (since === seq) return res.json(ok({ ...status(), seq, chats: [], messages: [] }));
    const [chats, messages] = await Promise.all([
      readChats('c.seq > $1', [since], 'ORDER BY c.last_ts DESC LIMIT 401'),
      query(`SELECT * FROM wa_messages WHERE seq > $1 AND ${VISIBLE} ORDER BY seq LIMIT 601`, [since])
    ]);
    if (chats.length > 400 || messages.rows.length > 600) return res.json(ok({ reset: true, seq }));
    res.set('Cache-Control', 'no-store').json(ok({ ...status(), seq, chats, messages: messages.rows.map(publicMessage) }));
  });

  const readMessages = async (jid, before, beforeOrder, limit) => (await query(
    `SELECT * FROM wa_messages WHERE jid = $1 AND ${VISIBLE} AND ($2::bigint = 0 OR (ts, ord) < ($2::bigint, $3::bigint)) ORDER BY ts DESC, ord DESC LIMIT $4`, [jid, before, beforeOrder, limit])).rows;
  const chatJid = value => { const jid = cleanJid(value); if (!isChatJid(jid)) fail('Conversa inválida.'); return jid; };

  app.get(`${base}/messages`, async (req, res) => {
    watch();
    const jid = chatJid(req.query.jid), before = Math.max(0, Number(req.query.before) || 0), beforeOrder = Math.max(0, Number(req.query.before_order) || 0), limit = Math.min(80, Math.max(10, Number(req.query.limit) || 40));
    let rows = await readMessages(jid, before, beforeOrder, limit + 1);
    let failed = '', loading = false;
    if (rows.length <= limit && config.ready) {
      const complete = !before && (await query('SELECT history FROM wa_chats WHERE jid = $1', [jid])).rows[0]?.history;
      // Já tem o que mostrar: abre na hora e o resto do histórico chega por trás.
      if (!before && rows.length && !complete) { loading = true; loadHistory(jid).catch(() => {}); }
      else if (before || !complete) try {
        // Acabou o que está guardado aqui: busca mais histórico na Evolution.
        if (!before) await loadHistory(jid);
        else {
          const lids = (await query('SELECT lid FROM wa_alias WHERE jid = $1', [jid])).rows.map(row => row.lid);
          for (const remoteJid of [jid, ...lids]) await fetchMessages({ key: { remoteJid }, messageTimestamp: windowOf(1, before) }, { size: 60, maxPages: 2, historical: true });
        }
        rows = await readMessages(jid, before, beforeOrder, limit + 1);
      } catch (error) { failed = error.message; }
    }
    const more = rows.length > limit || loading;
    res.set('Cache-Control', 'no-store').json(ok({ jid, more, failed, messages: rows.slice(0, limit).reverse().map(publicMessage) }));
  });

  // Volta até a mensagem citada ou achada na busca, com o que vem antes e depois.
  app.get(`${base}/around`, async (req, res) => {
    const target = (await query('SELECT * FROM wa_messages WHERE id = $1', [String(req.query.id || '')])).rows[0];
    if (!target) fail('Esta mensagem não está guardada no sistema.', 404);
    const [older, newer] = await Promise.all([
      readMessages(target.jid, Number(target.ts), Number(target.ord), 25),
      query(`SELECT * FROM wa_messages WHERE jid = $1 AND ${VISIBLE} AND (ts, ord) > ($2, $3) ORDER BY ts, ord LIMIT 400`, [target.jid, target.ts, target.ord])
    ]);
    res.json(ok({ jid: target.jid, more: older.length === 25, complete: newer.rows.length < 400, messages: [...older.reverse(), target, ...newer.rows].map(publicMessage) }));
  });

  app.get(`${base}/search`, async (req, res) => {
    const term = String(req.query.q || '').trim().slice(0, 80);
    if (term.length < 2) return res.json(ok({ messages: [], contacts: [] }));
    const plain = text => `translate(lower(${text}), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;
    const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`, digits = term.replace(/\D/g, '');
    const jid = req.query.jid ? chatJid(req.query.jid) : '';
    const [messages, contacts] = await Promise.all([
      query(`SELECT id, jid, from_me AS me, sender_name AS name, kind, text, ts FROM wa_messages WHERE ${NOT_ERASED} AND text <> '' AND ${VISIBLE} AND ($2 = '' OR jid = $2) AND ${plain('text')} LIKE ${plain('$1')} ORDER BY ts DESC LIMIT 50`, [like, jid]),
      jid ? { rows: [] } : query(`SELECT jid, name FROM wa_contacts WHERE jid LIKE '%@s.whatsapp.net' AND ((name <> '' AND ${plain('name')} LIKE ${plain('$1')}) OR ($2 <> '' AND jid LIKE '%' || $2 || '%')) ORDER BY name LIMIT 30`, [like, digits.length >= 4 ? digits : ''])
    ]);
    res.json(ok({ messages: messages.rows.map(row => ({ ...row, ts: Number(row.ts) })), contacts: contacts.rows.map(row => ({ jid: row.jid, name: row.name, phone: row.jid.split('@')[0] })) }));
  });

  // ---------- Fotos dos contatos ----------
  async function smallPhoto(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return '';
    const image = await loadImage(Buffer.from(await response.arrayBuffer()));
    const canvas = createCanvas(112, 112), side = Math.min(image.width, image.height);
    canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 112, 112);
    return `data:image/webp;base64,${canvas.toBuffer('image/webp', 78).toString('base64')}`;
  }
  async function loadPhoto(jid) {
    let url = (await query('SELECT photo_url FROM wa_contacts WHERE jid = $1', [jid])).rows[0]?.photo_url || '', image = '';
    if (url) image = await smallPhoto(url).catch(() => '');
    if (!image) {
      url = (await evolution('POST', 'chat/fetchProfilePictureUrl', { number: jid }).catch(() => null))?.profilePictureUrl || '';
      if (url) image = await smallPhoto(url).catch(() => '');
    }
    await query('INSERT INTO wa_photos (jid, image, checked_at) VALUES ($1, $2, now()) ON CONFLICT (jid) DO UPDATE SET image = CASE WHEN $2 <> \'\' THEN $2 ELSE wa_photos.image END, checked_at = now()', [jid, image]);
    return image;
  }
  app.post(`${base}/photos`, async (req, res) => {
    const jids = [...new Set((Array.isArray(req.body?.jids) ? req.body.jids : []).map(cleanJid).filter(isChatJid))].slice(0, 40);
    const saved = new Map((await query(`SELECT jid, image, checked_at < now() - interval '4 days' AS old FROM wa_photos WHERE jid = ANY($1)`, [jids])).rows.map(row => [row.jid, row]));
    const photos = Object.fromEntries([...saved].map(([jid, row]) => [jid, row.image]));
    const waiting = config.ready ? jids.filter(jid => !saved.has(jid)) : [];
    const deadline = Date.now() + 9000;
    await Promise.all([0, 1, 2, 3].map(async () => {
      while (waiting.length && Date.now() < deadline) { const jid = waiting.shift(); photos[jid] = await loadPhoto(jid).catch(() => ''); }
    }));
    res.json(ok({ photos, waiting: waiting.length > 0 }));
    // As antigas são renovadas depois da resposta, para não segurar a tela.
    if (config.ready) for (const [jid, row] of saved) if (row.old) await loadPhoto(jid).catch(() => {});
  });

  // ---------- Arquivos ----------
  const downloads = new Map();
  let slots = 4; const waitingSlots = [];
  const takeSlot = () => slots > 0 ? (slots -= 1, Promise.resolve()) : new Promise(resolve => waitingSlots.push(resolve));
  const freeSlot = () => { const next = waitingSlots.shift(); if (next) next(); else slots += 1; };
  const cacheFile = id => path.join(cacheDir, crypto.createHash('sha256').update(id).digest('hex'));
  async function trimCache() {
    const files = await Promise.all((await fs.readdir(cacheDir)).map(async name => { const file = path.join(cacheDir, name), info = await fs.stat(file); return { file, size: info.size, at: info.atimeMs }; }));
    let total = files.reduce((sum, item) => sum + item.size, 0);
    for (const item of files.sort((a, b) => a.at - b.at)) { if (total <= MEDIA_CACHE_LIMIT) break; await fs.rm(item.file, { force: true }); total -= item.size; }
  }
  async function storeFile(id, mime, bytes) {
    await fs.mkdir(cacheDir, { recursive: true });
    const file = cacheFile(id), temporary = `${file}.${crypto.randomBytes(4).toString('hex')}`;
    const head = Buffer.from(JSON.stringify({ mime })), size = Buffer.alloc(4); size.writeUInt32BE(head.length);
    await fs.writeFile(temporary, Buffer.concat([size, head, bytes])); await fs.rename(temporary, file);
    trimCache().catch(() => {});
  }
  async function readFile(id) {
    const raw = await fs.readFile(cacheFile(id)).catch(() => null);
    if (!raw) return null;
    fs.utimes(cacheFile(id), new Date(), new Date()).catch(() => {});
    const length = raw.readUInt32BE(0);
    return { mime: JSON.parse(raw.subarray(4, 4 + length)).mime, bytes: raw.subarray(4 + length) };
  }
  const mediaOf = id => {
    if (!downloads.has(id)) downloads.set(id, (async () => {
      const cached = await readFile(id);
      if (cached) return cached;
      const row = (await query('SELECT kind, media, deleted, from_me FROM wa_messages WHERE id = $1', [id])).rows[0];
      if (!row || erased(row) || !row.media) fail('Arquivo não encontrado.', 404);
      await takeSlot();
      try {
        const audio = ['audio', 'voice'].includes(row.kind);
        // O áudio do WhatsApp (ogg) não toca em todo iPhone. Em mp4 toca em qualquer aparelho.
        const data = await evolution('POST', 'chat/getBase64FromMediaMessage', { message: { key: { id } }, convertToMp4: audio }, 90_000)
          .catch(error => fail(error.upstream === 400 ? 'O WhatsApp não guarda mais este arquivo. Abra pelo celular.' : error.message, 502));
        if (!data?.base64) fail('O WhatsApp não guarda mais este arquivo. Abra pelo celular.', 502);
        const file = { mime: String(data.mimetype || row.media.mime || 'application/octet-stream'), bytes: Buffer.from(data.base64, 'base64') };
        await storeFile(id, file.mime, file.bytes).catch(() => {});
        return file;
      } finally { freeSlot(); }
    })().finally(() => downloads.delete(id)));
    return downloads.get(id);
  };
  app.get(`${base}/media/:id`, async (req, res) => {
    const file = await mediaOf(String(req.params.id || ''));
    const safe = /^(image\/(jpeg|png|webp|gif)|video\/|audio\/|application\/pdf)/.test(file.mime) ? file.mime : 'application/octet-stream';
    res.set({ 'Content-Type': safe, 'Cache-Control': 'private, max-age=604800, immutable', Vary: 'Authorization', 'Content-Disposition': 'attachment', 'Content-Security-Policy': "sandbox; default-src 'none'" }).send(file.bytes);
  });

  // ---------- Envio ----------
  const collaboratorName = async req => (await query('SELECT nome FROM colaboradores WHERE registro_id = $1', [req.auth.colaborador_id])).rows[0]?.nome || req.auth.usuario || '';
  // O navegador manda um código por mensagem. Se a internet cair e ele repetir, nada sai em dobro.
  const recentSends = new Map();
  function once(clientId, work) {
    const id = String(clientId || '');
    if (!/^[\w-]{8,64}$/.test(id)) fail('Envio inválido. Recarregue a página.');
    if (recentSends.has(id)) return recentSends.get(id);
    const promise = work();
    recentSends.set(id, promise);
    promise.catch(error => { if (!error.uncertain) recentSends.delete(id); });
    setTimeout(() => recentSends.delete(id), 10 * 60_000).unref?.();
    return promise;
  }
  async function quotedOf(id) {
    if (!id) return undefined;
    const row = (await query('SELECT id, jid, from_me, sender FROM wa_messages WHERE id = $1', [String(id)])).rows[0];
    return row ? { key: { id: row.id, remoteJid: row.jid, fromMe: row.from_me } } : undefined;
  }
  async function deliver(req, jid, route, body, timeoutMs, file = null) {
    const sent = await evolution('POST', route, { number: jid, ...body }, timeoutMs);
    if (!sent?.key?.id) fail('O WhatsApp não confirmou o envio. Confira no celular antes de repetir.', 502);
    // Guarda na conversa aberta mesmo que o WhatsApp responda com o código interno do contato.
    const record = { ...sent, key: { ...sent.key, remoteJid: jid, remoteJidAlt: '' }, status: sent.status || 'SERVER_ACK', messageTimestamp: sent.messageTimestamp || Math.floor(Date.now() / 1000) };
    if (file) await storeFile(sent.key.id, file.mime, file.bytes).catch(() => {});
    await ingest([record], { sentBy: await collaboratorName(req), markRead: true });
    const row = (await query('SELECT * FROM wa_messages WHERE id = $1', [sent.key.id])).rows[0];
    return row ? publicMessage(row) : null;
  }
  const sendLimit = rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'whatsapp-send' });

  app.post(`${base}/send`, sendLimit, async (req, res) => {
    watch();
    const jid = chatJid(req.body?.jid), text = String(req.body?.text || '').replace(/\r\n/g, '\n').trim();
    if (!text) fail('Escreva a mensagem.');
    if (text.length > 60_000) fail('A mensagem passou do limite do WhatsApp.');
    const message = await once(req.body?.client_id, async () => deliver(req, jid, 'message/sendText', { text, linkPreview: true, quoted: await quotedOf(req.body?.quote) }, 40_000));
    res.json(ok({ message }));
  });

  // Enquete com a data e ✅ ❌, no mesmo formato da automação que envia as demandas.
  app.post(`${base}/approval`, sendLimit, async (req, res) => {
    watch();
    const jid = chatJid(req.body?.jid), poll = approvalPoll(req.body?.date);
    if (!poll) fail('Escolha a data da publicação.');
    const message = await once(req.body?.client_id, async () => deliver(req, jid, 'message/sendPoll', { ...poll, quoted: await quotedOf(req.body?.quote) }, 40_000));
    res.json(ok({ message }));
  });

  app.post(`${base}/send-file`, sendLimit, upload.single('file'), async (req, res) => {
    watch();
    const jid = chatJid(req.body?.jid), file = req.file;
    if (!file?.buffer?.length) fail('Escolha um arquivo.');
    const mime = String(req.body?.mime || file.mimetype || 'application/octet-stream').toLowerCase().slice(0, 100);
    const name = Buffer.from(file.originalname || 'arquivo', 'latin1').toString('utf8').replace(/[\u0000-\u001f/\\]/g, '_').slice(0, 180);
    const caption = String(req.body?.caption || '').trim().slice(0, 4000);
    const mode = String(req.body?.mode || '');
    const message = await once(req.body?.client_id, async () => {
      const quoted = await quotedOf(req.body?.quote), media = file.buffer.toString('base64');
      if (mode === 'voice') return deliver(req, jid, 'message/sendWhatsAppAudio', { audio: media, encoding: true, quoted }, 90_000);
      const mediatype = mode === 'document' ? 'document' : /^image\/(jpeg|png|webp)$/.test(mime) ? 'image' : /^video\/(mp4|quicktime|3gpp)$/.test(mime) ? 'video' : 'document';
      return deliver(req, jid, 'message/sendMedia', { mediatype, mimetype: mime, caption, fileName: name, media, quoted }, 180_000, { mime, bytes: file.buffer });
    });
    res.json(ok({ message }));
  });

  app.post(`${base}/forward`, sendLimit, async (req, res) => {
    const jid = chatJid(req.body?.jid);
    const row = (await query('SELECT * FROM wa_messages WHERE id = $1 AND NOT deleted', [String(req.body?.id || '')])).rows[0];
    if (!row) fail('Mensagem não encontrada.', 404);
    const message = await once(req.body?.client_id, async () => {
      if (row.kind === 'text') return deliver(req, jid, 'message/sendText', { text: row.text }, 40_000);
      if (!['image', 'video', 'gif', 'document', 'audio', 'voice'].includes(row.kind)) fail('Este tipo de mensagem só pode ser encaminhado pelo celular.');
      const file = await mediaOf(row.id), media = file.bytes.toString('base64');
      if (['audio', 'voice'].includes(row.kind)) return deliver(req, jid, 'message/sendWhatsAppAudio', { audio: media, encoding: true }, 90_000);
      return deliver(req, jid, 'message/sendMedia', { mediatype: row.kind === 'gif' ? 'video' : row.kind, mimetype: file.mime, caption: row.text, fileName: row.media?.name || `arquivo.${file.mime.split('/')[1]?.split(';')[0] || 'bin'}`, media }, 180_000, file);
    });
    res.json(ok({ message }));
  });

  const ownKey = async id => {
    const row = (await query('SELECT * FROM wa_messages WHERE id = $1 AND NOT deleted', [String(id || '')])).rows[0];
    if (!row) fail('Mensagem não encontrada.', 404);
    return row;
  };
  const sendUpdated = async (res, id) => { await announce(); res.json(ok({ message: publicMessage((await query('SELECT * FROM wa_messages WHERE id = $1', [id])).rows[0]) })); };

  app.post(`${base}/react`, sendLimit, async (req, res) => {
    const row = await ownKey(req.body?.id), emoji = String(req.body?.emoji || '').slice(0, 16);
    await evolution('POST', 'message/sendReaction', { key: { id: row.id, remoteJid: row.jid, fromMe: row.from_me, ...(isGroup(row.jid) && row.sender ? { participant: row.sender } : {}) }, reaction: emoji }, 30_000);
    await exclusive(() => query(`UPDATE wa_messages SET reactions = reactions || jsonb_build_object('me', $2::jsonb), seq = nextval('wa_seq') WHERE id = $1`, [row.id, JSON.stringify({ e: emoji, t: Math.floor(Date.now() / 1000), n: 'Você' })]));
    await sendUpdated(res, row.id);
  });

  app.post(`${base}/edit`, sendLimit, async (req, res) => {
    const row = await ownKey(req.body?.id), text = String(req.body?.text || '').trim();
    if (!text) fail('Escreva a mensagem.');
    if (!row.from_me || row.kind !== 'text') fail('Só dá para editar mensagens de texto enviadas pela LEME.');
    if (Date.now() / 1000 - Number(row.ts) > EDIT_LIMIT_SECONDS) fail('O WhatsApp só deixa editar até 15 minutos depois do envio.');
    const hash = crypto.createHash('sha1').update(JSON.stringify(['text', text, ''])).digest('hex').slice(0, 16);
    await evolution('POST', 'chat/updateMessage', { number: row.jid, key: { id: row.id, remoteJid: row.jid, fromMe: true }, text }, 30_000);
    await exclusive(() => transaction(async db => {
      await db.query(`UPDATE wa_messages SET text = $2, hash = $3, edited = true, edit_count = GREATEST(edit_count, $4), seq = nextval('wa_seq') WHERE id = $1`, [row.id, text, hash, row.edit_count + 1]);
      await refreshChats(db, [row.jid]);
    }));
    await sendUpdated(res, row.id);
  });

  app.post(`${base}/delete`, sendLimit, async (req, res) => {
    const row = await ownKey(req.body?.id);
    if (!row.from_me) fail('Só dá para apagar para todos as mensagens enviadas pela LEME.');
    await evolution('DELETE', 'chat/deleteMessageForEveryone', { id: row.id, remoteJid: row.jid, fromMe: true }, 30_000);
    await exclusive(() => transaction(async db => {
      await db.query(`UPDATE wa_messages SET deleted = true, seq = nextval('wa_seq') WHERE id = $1`, [row.id]);
      await refreshChats(db, [row.jid]);
    }));
    await sendUpdated(res, row.id);
  });

  app.post(`${base}/read`, async (req, res) => {
    const jid = chatJid(req.body?.jid), unread = req.body?.unread === true;
    const pending = unread ? [] : (await query(`SELECT m.id FROM wa_messages m JOIN wa_chats c ON c.jid = m.jid WHERE m.jid = $1 AND NOT m.from_me AND m.ts > c.read_ts AND m.${VISIBLE} ORDER BY m.ts DESC LIMIT 50`, [jid])).rows;
    await exclusive(() => transaction(async db => {
      await db.query('UPDATE wa_chats SET marked_unread = $2, read_ts = CASE WHEN $2 THEN read_ts ELSE GREATEST(read_ts, last_ts) END WHERE jid = $1', [jid, unread]);
      await refreshChats(db, [jid]);
    }));
    await announce();
    res.json(ok());
    // Avisa o WhatsApp que foi lida, como o aplicativo faz. Se falhar, a conversa continua funcionando.
    if (pending.length && config.ready) await evolution('POST', 'chat/markMessageAsRead', { readMessages: pending.map(row => ({ id: row.id, remoteJid: jid, fromMe: false })) }).catch(() => {});
  });

  app.post(`${base}/pin`, async (req, res) => {
    const jid = chatJid(req.body?.jid);
    await exclusive(() => query(`UPDATE wa_chats SET pinned = $2, seq = nextval('wa_seq') WHERE jid = $1`, [jid, req.body?.pinned === true]));
    await announce();
    res.json(ok());
  });

  app.post(`${base}/start`, sendLimit, async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) fail('Digite o número com DDD.');
    const found = await evolution('POST', 'chat/whatsappNumbers', { numbers: [phone] });
    const item = Array.isArray(found) ? found[0] : null;
    if (!item?.exists) fail('Este número não tem WhatsApp.', 404);
    const raw = cleanJid(item.jid), alias = (await query('SELECT jid FROM wa_alias WHERE lid = $1', [raw])).rows[0]?.jid, jid = alias || raw;
    if (!isChatJid(jid)) fail('Este número não tem WhatsApp.', 404);
    await query('INSERT INTO wa_chats (jid) VALUES ($1) ON CONFLICT (jid) DO NOTHING', [jid]);
    if (item.name) await query(`INSERT INTO wa_contacts (jid, name) VALUES ($1, $2) ON CONFLICT (jid) DO UPDATE SET name = $2 WHERE wa_contacts.name = ''`, [jid, String(item.name).slice(0, 100)]);
    res.json(ok({ chat: (await readChats('c.jid = $1', [jid]))[0] }));
  });
  app.get(`${base}/chat`, async (req, res) => {
    const jid = chatJid(req.query.jid);
    await query('INSERT INTO wa_chats (jid, is_group) VALUES ($1, $2) ON CONFLICT (jid) DO NOTHING', [jid, isGroup(jid)]);
    res.json(ok({ chat: (await readChats('c.jid = $1', [jid]))[0] }));
  });

  app.get(`${base}/info`, async (req, res) => {
    const jid = chatJid(req.query.jid);
    let participants = [], description = '';
    if (isGroup(jid) && config.ready) {
      const data = await groupInfo(jid);
      description = String(data?.desc || '');
      const list = (data?.participants || []).map(item => ({ jid: cleanJid(item.phoneNumber || item.jid || item.id), lid: cleanJid(item.id), admin: Boolean(item.admin) }));
      const names = new Map((await query('SELECT jid, name FROM wa_contacts WHERE jid = ANY($1)', [list.flatMap(item => [item.jid, item.lid])])).rows.map(row => [row.jid, row.name]));
      participants = list.map(item => ({ jid: item.jid, phone: isPerson(item.jid) ? item.jid.split('@')[0] : '', name: names.get(item.jid) || names.get(item.lid) || '', admin: item.admin }));
    }
    const files = await query(`SELECT * FROM wa_messages WHERE jid = $1 AND ${NOT_ERASED} AND kind IN ('image', 'video', 'gif', 'document') ORDER BY ts DESC LIMIT 60`, [jid]);
    res.json(ok({ jid, description, participants, files: files.rows.map(publicMessage) }));
  });

  app.get(`${base}/names`, async (req, res) => {
    const numbers = String(req.query.numbers || '').split(',').filter(item => /^\d{5,20}$/.test(item)).slice(0, 50);
    const rows = await query(`SELECT split_part(jid, '@', 1) AS number, name FROM wa_contacts WHERE name <> '' AND split_part(jid, '@', 1) = ANY($1)`, [numbers]);
    res.json(ok({ names: Object.fromEntries(rows.rows.map(row => [row.number, row.name])) }));
  });

  return { stop: () => clearTimeout(timer) };
}
