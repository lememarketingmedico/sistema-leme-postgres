/* WhatsApp da LEME. A tela vive num elemento próprio que não é recriado quando o sistema sincroniza,
   por isso a conversa, o texto digitado, a rolagem e o áudio não se perdem. */
(() => {
  'use strict';
  const API = '/api/whatsapp', CACHE = 'leme_whatsapp_lista', DRAFTS = 'leme_whatsapp_rascunhos', NOTIFY = 'leme_whatsapp_avisos', RECENT = 'leme_whatsapp_emojis';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const small = () => window.matchMedia('(max-width: 860px)').matches;
  const touch = () => window.matchMedia('(hover: none)').matches;
  const now = () => Math.floor(Date.now() / 1000);
  const json = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const keep = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sem espaço: só perde a abertura instantânea */ } };
  const newId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

  const S = {
    owner: '', ready: false, loading: false, failed: '', configured: true, missing: [], connection: '', error: '', seq: 0,
    chats: new Map(), threads: new Map(), open: '', filter: 'todas', term: '', found: null, limit: 60,
    reply: null, edit: null, drafts: json(DRAFTS, {}), photos: {}, names: {}, divider: null, find: null, info: null, unread: 0
  };
  let root = null, slot = null, stick = true;
  const $ = selector => root.querySelector(selector);

  // ---------- Ícones ----------
  const draw = (path, box = 24) => `<svg viewBox="0 0 ${box} ${box}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const ICON = {
    back: draw('<path d="M15 5l-7 7 7 7"/>'), search: draw('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.500 4.500"/>'), plus: draw('<path d="M12 5v14M5 12h14"/>'), x: draw('<path d="M6 6l12 12M18 6L6 18"/>'),
    dots: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.800"/><circle cx="12" cy="12" r="1.800"/><circle cx="12" cy="19" r="1.800"/></svg>',
    newchat: draw('<path d="M20 11.500a8 8 0 0 1-11.600 7.100L4 20l1.400-4.400A8 8 0 1 1 20 11.500Z"/><path d="M12 8.500v6M9 11.500h6"/>'),
    emoji: draw('<circle cx="12" cy="12" r="8.500"/><path d="M8.500 14.200c.9 1.300 2.100 2 3.500 2s2.600-.7 3.500-2M9 9.800h.01M15 9.800h.01"/>'),
    send: draw('<path d="M5 12L4 4.500 20.500 12 4 19.500 5 12Zm0 0h7"/>'), mic: draw('<rect x="9" y="3.500" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>'),
    photo: draw('<rect x="3.500" y="4.500" width="17" height="15" rx="3"/><circle cx="8.700" cy="9.700" r="1.600"/><path d="M4 17l5-4.500 3.500 3 3-2.500 5 4"/>'), camera: draw('<path d="M4 8.500A1.500 1.500 0 0 1 5.500 7H8l1.500-2.500h5L16 7h2.500A1.500 1.500 0 0 1 20 8.500v9a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500Z"/><circle cx="12" cy="12.800" r="3.400"/>'),
    file: draw('<path d="M13.500 3.500H7A1.500 1.500 0 0 0 5.500 5v14A1.500 1.500 0 0 0 7 20.500h10a1.500 1.500 0 0 0 1.500-1.500V8.500Zm0 0v5h5"/>'), video: draw('<rect x="3.500" y="6.500" width="12" height="11" rx="2.500"/><path d="M15.500 11l5-3v8l-5-3"/>'),
    pin: draw('<path d="M9 4h6l-.8 6 3.300 3.500h-11L9.800 10 9 4ZM12 13.500V20"/>'), trash: draw('<path d="M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7"/>'), reply: draw('<path d="M9.500 6L4 11.500 9.500 17M4 11.500h9a7 7 0 0 1 7 7"/>'),
    forward: draw('<path d="M14.500 6l5.500 5.500-5.500 5.500M20 11.500h-9a7 7 0 0 0-7 7"/>'), copy: draw('<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 8.500v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>'), edit: draw('<path d="M4.500 19.500l1-4L16 5l3 3L8.500 18.500l-4 1Z"/>'), download: draw('<path d="M12 4v11M7.500 11L12 15.500 16.500 11M5 19.500h14"/>'),
    down: draw('<path d="M6 9.500l6 6 6-6"/>'), up: draw('<path d="M6 14.500l6-6 6 6"/>'), play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.200v13.600a.8.8 0 0 0 1.200.7l10.800-6.800a.8.8 0 0 0 0-1.400L9.200 4.500A.8.8 0 0 0 8 5.200Z"/></svg>', pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.500" y="5" width="4" height="14" rx="1.200"/><rect x="13.500" y="5" width="4" height="14" rx="1.200"/></svg>',
    place: draw('<path d="M12 21s6.500-5.900 6.500-10.800a6.500 6.500 0 1 0-13 0C5.500 15.100 12 21 12 21Z"/><circle cx="12" cy="10" r="2.300"/>'), person: draw('<circle cx="12" cy="8.500" r="4"/><path d="M4.500 20c.8-3.700 3.700-5.500 7.500-5.500s6.700 1.800 7.500 5.500"/>'), group: draw('<circle cx="9" cy="9" r="3.400"/><path d="M2.800 19c.6-3.100 3-4.700 6.200-4.700s5.600 1.600 6.200 4.700M15.500 5.900a3.400 3.400 0 0 1 0 6.300M17.500 14.800c2 .6 3.300 2 3.700 4.200"/>'),
    poll: draw('<path d="M5 6h9M5 12h14M5 18h6"/>'), approve: draw('<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M8.500 13.200l2.500 2.500 4.500-4.700"/>'), call: draw('<path d="M6 4.500h3l1.500 4-2 1.500a11 11 0 0 0 5.500 5.500l1.500-2 4 1.500v3A1.500 1.500 0 0 1 18 19.500 13.500 13.500 0 0 1 4.500 6 1.500 1.500 0 0 1 6 4.500Z"/>'), ban: draw('<circle cx="12" cy="12" r="8"/><path d="M6.500 6.500l11 11"/>'), sticker: draw('<path d="M12.500 20H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v4.500L12.500 20Z"/><path d="M12.500 20v-3.500a4 4 0 0 1 4-4H20"/>'),
    unread: draw('<path d="M20 11.500a8 8 0 0 1-11.600 7.100L4 20l1.400-4.400A8 8 0 0 1 13 3.600"/><circle cx="18" cy="6" r="2.500" fill="currentColor"/>'), bell: draw('<path d="M6 16.500V11a6 6 0 1 1 12 0v5.500l1.500 1.500h-15L6 16.500ZM10 20.500h4"/>'), smile: draw('<circle cx="12" cy="12" r="8.500"/><path d="M8.500 14.200c.9 1.300 2.100 2 3.500 2s2.600-.7 3.500-2M9 9.800h.01M15 9.800h.01"/>'),
    one: '<svg class="wa-tick" viewBox="0 0 18 12" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" aria-label="Enviada"><path d="M4 6.500L7.500 10 14 2.500"/></svg>', two: '<svg class="wa-tick" viewBox="0 0 18 12" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" aria-label="Entregue"><path d="M1 6.500L4.500 10 11 2.500M8.300 9.300l.7.700 6.500-7.500"/></svg>',
    clock: '<svg class="wa-tick" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.300" stroke-linecap="round" aria-label="Enviando"><circle cx="6" cy="6" r="4.600"/><path d="M6 3.500V6l1.800 1"/></svg>'
  };
  const tick = message => message.local ? (message.failed ? '<span class="wa-fail" aria-label="Não enviada">!</span>' : ICON.clock) : message.status >= 3 ? ICON.two.replace('wa-tick', 'wa-tick read').replace('Entregue', 'Lida') : message.status === 2 ? ICON.two : ICON.one;
  const KIND_ICON = { image: 'photo', video: 'video', gif: 'video', voice: 'mic', audio: 'mic', document: 'file', sticker: 'sticker', location: 'place', contact: 'person', poll: 'poll', call: 'call', deleted: 'ban' };

  // ---------- Textos ----------
  const phoneText = phone => {
    const br = String(phone || '').match(/^55(\d{2})(\d{4,5})(\d{4})$/);
    return br ? `+55 ${br[1]} ${br[2]}-${br[3]}` : phone ? `+${phone}` : '';
  };
  const nameOf = chat => chat?.name || (chat?.client ? [chat.client.contact, chat.client.name].filter(Boolean).join(' · ') : '') || phoneText(chat?.phone) || (chat?.group ? 'Grupo' : 'Contato');
  const hour = ts => new Date(ts * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dayStart = date => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const daysAgo = ts => Math.round((dayStart(new Date()) - dayStart(new Date(ts * 1000))) / 86_400_000);
  const dayName = ts => {
    const days = daysAgo(ts), date = new Date(ts * 1000);
    if (days <= 0) return 'Hoje';
    if (days === 1) return 'Ontem';
    if (days < 7) return date.toLocaleDateString('pt-BR', { weekday: 'long' }).replace(/^./, c => c.toUpperCase());
    return date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  };
  const listTime = ts => !ts ? '' : daysAgo(ts) <= 0 ? hour(ts) : daysAgo(ts) === 1 ? 'Ontem' : daysAgo(ts) < 7 ? new Date(ts * 1000).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '') : new Date(ts * 1000).toLocaleDateString('pt-BR');
  const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  const bytes = size => size > 1048576 ? `${(size / 1048576).toFixed(1).replace('.', ',')} MB` : size ? `${Math.max(1, Math.round(size / 1024))} KB` : '';
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // Formatação do WhatsApp: *negrito*, _itálico_, ~riscado~, `código`, listas e citações. Sempre depois de escapar.
  function rich(text) {
    const parts = [];
    const hold = html => `\u0001${parts.push(html) - 1}\u0002`;
    let out = esc(text)
      .replace(/```([\s\S]+?)```/g, (_, code) => hold(`<code class="block">${code.replace(/^\n|\n$/g, '')}</code>`))
      .replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`))
      .replace(/\b(https?:\/\/[^\s<]+|www\.[^\s<]+\.[^\s<]+)/gi, link => {
        const tail = (link.match(/(?:&quot;|&#39;|&gt;|[.,;:!?)\]*_~])+$/) || [''])[0], clean = link.slice(0, link.length - tail.length);
        return hold(`<a href="${/^www/i.test(clean) ? 'https://' : ''}${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`) + tail;
      })
      .replace(/@(\d{8,20})\b/g, (all, number) => S.names[number] ? hold(`<b class="wa-mention">@${esc(S.names[number])}</b>`) : all);
    for (const [mark, tag] of [['\\*', 'b'], ['_', 'i'], ['~', 's']]) out = out.replace(new RegExp(`(^|[\\s(\\[{"'.,;:!?_*~-])${mark}(?=\\S)([^\\n]*?\\S)${mark}(?=$|[\\s)\\]}"'.,;:!?_*~-])`, 'gm'), `$1<${tag}>$2</${tag}>`);
    out = out.replace(/^&gt; (.*)$/gm, '<q>$1</q>').replace(/^[-*] (.*)$/gm, '<span class="wa-li">$1</span>').replace(/<\/(q|span)>\n/g, '</$1>');
    return out.replace(/\u0001(\d+)\u0002/g, (_, index) => parts[index]);
  }
  const onlyEmoji = text => {
    if (!text || text.length > 24 || /[\d#*]/.test(text) || !/^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\s)+$/u.test(text)) return 0;
    const count = window.Intl?.Segmenter ? [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(text.replace(/\s/g, ''))].length : 9;
    return count <= 3 ? count : 0;
  };

  // ---------- Rede ----------
  const get = path => window.fetchApiJson(API + path);
  const post = (path, body) => window.fetchApiJson(API + path, { method: 'POST', body: JSON.stringify(body) });
  const visible = () => Boolean(root?.isConnected) && !document.hidden;
  const permitted = () => { const user = window.currentUser?.(); return Boolean(user) && (user.acesso !== 'equipe' || user.whatsapp === true); };

  // ---------- Dados ----------
  const thread = jid => S.threads.get(jid) || S.threads.set(jid, { items: new Map(), list: [], more: false, loaded: false, busy: null, detached: false }).get(jid);
  const order = (a, b) => a.ts - b.ts || a.o - b.o;
  function merge(jid, messages, { replace = false } = {}) {
    const box = thread(jid);
    if (replace) for (const [id, item] of box.items) if (!item.local) box.items.delete(id);
    for (const message of messages) {
      if (message.me && !box.items.has(message.id)) settle(box, message);
      box.items.set(message.id, message);
    }
    box.list = [...box.items.values()].sort(order);
    return box;
  }
  // A resposta do envio e o aviso de novidade podem chegar em qualquer ordem: a mensagem provisória sai na primeira.
  function settle(box, message) {
    const same = [...box.items.values()].find(item => item.local && item.kind === message.kind && item.text === message.text && message.ts >= item.ts - 90);
    if (!same) return;
    if (same.preview && message.media && !files.has(message.id)) files.set(message.id, { url: same.preview, size: same.media?.size || 0 });
    if (message.media && !message.media.w && same.media?.w) Object.assign(message.media, { w: same.media.w, h: same.media.h });
    same.done = true; box.items.delete(same.id);
  }
  function mergeChats(chats) {
    for (const chat of chats) {
      const reading = chat.jid === S.open && visible() && document.hasFocus() && stick;
      if (reading && (chat.unread || chat.marked)) { chat.unread = 0; chat.marked = false; markRead(chat.jid); }
      S.chats.set(chat.jid, chat);
    }
    S.unread = [...S.chats.values()].filter(chat => chat.unread || chat.marked).length;
    saveSoon(); badge();
  }
  let saving = 0;
  function saveSoon() {
    clearTimeout(saving);
    saving = setTimeout(() => {
      const chats = sorted().slice(0, 120), photos = {};
      for (const chat of chats.slice(0, 60)) if (S.photos[chat.jid]) photos[chat.jid] = S.photos[chat.jid];
      keep(CACHE, { owner: S.owner, chats, photos });
    }, 1500);
  }
  const sorted = () => [...S.chats.values()].sort((a, b) => (b.pinned - a.pinned) || (b.ts - a.ts));

  async function load() {
    if (S.loading) return S.loading;
    S.loading = (async () => {
      try {
        const data = await get(`/state${visible() ? '?watch=1' : ''}`);
        Object.assign(S, { ready: true, failed: '', configured: data.configured, missing: data.missing, connection: data.connection, error: data.error, seq: data.seq });
        const kept = S.chats.get(S.open);
        S.chats = new Map(); mergeChats(data.chats);
        if (S.open && !S.chats.has(S.open) && kept) S.chats.set(S.open, kept);
        for (const box of S.threads.values()) box.loaded = false;
        if (S.open) loadThread(S.open);
        warmUp();
      } catch (error) { S.failed = error.message; }
      S.loading = null;
      paint();
    })();
    return S.loading;
  }
  // As conversas de cima já ficam prontas na memória: o clique abre na hora.
  async function warmUp() {
    for (const chat of sorted().slice(0, 12)) if (!thread(chat.jid).loaded) await loadThread(chat.jid);
  }
  function loadThread(jid) {
    const box = thread(jid);
    if (box.busy) return box.busy;
    return box.busy = (async () => {
      try {
        const data = await get(`/messages?jid=${encodeURIComponent(jid)}`);
        merge(jid, data.messages, { replace: true });
        Object.assign(box, { loaded: true, more: data.more, detached: false, failed: data.failed });
      } catch (error) { box.failed = error.message; }
      box.busy = null;
      if (jid === S.open) { paintThread(); learnNames(box); }
    })();
  }
  async function older() {
    const jid = S.open, box = thread(jid);
    if (!box.loaded || !box.more || box.older || !box.list.length) return;
    const first = box.list.find(item => !item.local);
    if (!first) return;
    box.older = true; paintThread();
    try {
      const data = await get(`/messages?jid=${encodeURIComponent(jid)}&before=${first.ts}&before_order=${first.o}`);
      box.more = data.more && data.messages.length > 0; merge(jid, data.messages);
      if (data.failed) box.more = false;
    } catch { box.more = false; }
    box.older = false;
    if (jid === S.open) { paintThread(); learnNames(box); }
  }

  let pulling = false, again = false;
  async function pull() {
    if (!S.ready) return load();
    if (pulling) { again = true; return; }
    pulling = true;
    try {
      const data = await get(`/changes?since=${S.seq}${visible() ? '&watch=1' : ''}`);
      if (data.reset) { S.ready = false; await load(); }
      else {
        const banner = [S.connection, S.error, S.configured].join();
        Object.assign(S, { seq: data.seq, connection: data.connection, error: data.error, configured: data.configured, failed: '' });
        const incoming = [], groups = new Map();
        for (const message of data.messages) groups.set(message.jid, [...(groups.get(message.jid) || []), message]);
        for (const [jid, messages] of groups) {
          const box = S.threads.get(jid);
          const fresh = messages.filter(item => !item.me && !box?.items.has(item.id) && item.ts > now() - 600);
          incoming.push(...fresh);
          if (!box?.loaded) continue;
          const oldest = box.list.find(item => !item.local), newest = box.list.filter(item => !item.local).at(-1);
          merge(jid, messages.filter(item => box.items.has(item.id) || (!box.detached || !newest || order(item, newest) < 0) && !(box.more && oldest && order(item, oldest) < 0)));
        }
        mergeChats(data.chats);
        if (data.chats.length || data.messages.length || banner !== [S.connection, S.error, S.configured].join()) paint(groups.has(S.open));
        if (groups.has(S.open)) learnNames(thread(S.open));
        notify(incoming);
      }
    } catch (error) { if (error.status !== 401) S.failed = error.message; paintBanner(); }
    pulling = false;
    if (again) { again = false; pull(); }
  }
  // Batimento: mantém o servidor buscando rápido enquanto o chat está na tela e cobre uma queda do aviso instantâneo.
  setInterval(() => { if (visible() && permitted()) pull(); }, 12_000);

  let readTimer = 0;
  function markRead(jid) {
    clearTimeout(readTimer);
    readTimer = setTimeout(() => post('/read', { jid }).catch(() => {}), 400);
  }
  function readOpen() {
    const chat = S.chats.get(S.open);
    if (!chat || !visible() || !(chat.unread || chat.marked)) return;
    chat.unread = 0; chat.marked = false; markRead(chat.jid); mergeChats([]); paintList();
  }

  async function learnNames(box) {
    const numbers = new Set();
    for (const item of box.list) for (const match of String(item.text || '').matchAll(/@(\d{8,20})\b/g)) if (!(match[1] in S.names)) numbers.add(match[1]);
    if (!numbers.size) return;
    for (const number of numbers) S.names[number] = '';
    const data = await get(`/names?numbers=${[...numbers].slice(0, 50).join(',')}`).catch(() => null);
    if (data && Object.keys(data.names).length) { Object.assign(S.names, data.names); paintThread(); }
  }

  // ---------- Fotos dos contatos ----------
  const wanted = new Set(); let photoTimer = 0;
  const photoWatch = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { photoWatch.unobserve(entry.target); const jid = entry.target.dataset.photo; if (!(jid in S.photos)) wanted.add(jid); }
    if (wanted.size) { clearTimeout(photoTimer); photoTimer = setTimeout(fetchPhotos, 120); }
  }, { rootMargin: '200px' });
  async function fetchPhotos() {
    const jids = [...wanted].slice(0, 30);
    if (!jids.length) return;
    jids.forEach(jid => wanted.delete(jid));
    const data = await post('/photos', { jids }).catch(() => null);
    if (!data) return;
    let changed = false;
    for (const jid of jids) if (jid in data.photos) { S.photos[jid] = data.photos[jid]; changed ||= Boolean(data.photos[jid]); }
    if (changed) { paint(); saveSoon(); }
    if (wanted.size) fetchPhotos();
  }
  const initials = name => (String(name).match(/\p{L}[\p{L}\p{M}]*/gu) || []).filter(word => !/^(dr|dra|de|da|do)$/i.test(word)).slice(0, 2).map(word => word[0].toUpperCase()).join('');
  const tone = text => [...String(text)].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 997, 7) % 8;
  function avatar(jid, name, group = false, size = '') {
    const photo = S.photos[jid];
    if (photo) return `<span class="wa-avatar ${size}"><img src="${esc(photo)}" alt=""></span>`;
    return `<span class="wa-avatar ${size} t${tone(jid)}" ${photo === undefined ? `data-photo="${esc(jid)}"` : ''}>${(!group && initials(name)) || ICON[group ? 'group' : 'person']}</span>`;
  }

  // ---------- Arquivos ----------
  const files = new Map(), loadingFiles = new Map(); let slots = 3; const queue = [];
  const run = work => new Promise((resolve, reject) => { queue.push(() => work().then(resolve, reject).finally(() => { slots += 1; next(); })); next(); });
  function next() { while (slots > 0 && queue.length) { slots -= 1; queue.shift()(); } }
  function fileOf(message, urgent = false) {
    if (files.has(message.id)) return Promise.resolve(files.get(message.id));
    if (!loadingFiles.has(message.id)) {
      const work = async () => {
        const response = await fetch(`${API}/media/${encodeURIComponent(message.id)}`, { headers: window.lemeAuthHeaders() });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Não foi possível abrir o arquivo.');
        const blob = await response.blob(), file = { url: URL.createObjectURL(blob), size: blob.size, type: blob.type };
        files.set(message.id, file); trimFiles(); return file;
      };
      loadingFiles.set(message.id, (urgent ? work() : run(work)).finally(() => loadingFiles.delete(message.id)));
    }
    return loadingFiles.get(message.id);
  }
  function trimFiles() {
    let total = [...files.values()].reduce((sum, file) => sum + file.size, 0);
    for (const [id, file] of files) {
      if (total < 120 * 1048576) break;
      if (root.querySelector(`[data-k="${CSS.escape(id)}"]`) || player.id === id) continue;
      URL.revokeObjectURL(file.url); files.delete(id); total -= file.size;
    }
  }
  const mediaWatch = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      mediaWatch.unobserve(entry.target);
      const message = find(entry.target.dataset.media);
      if (message) fileOf(message).then(() => refreshMessage(message.id), () => { message.broken = true; refreshMessage(message.id); });
    }
  }, { rootMargin: '500px 0px' });
  const find = id => thread(S.open).items.get(id);

  // ---------- Desenho ----------
  // Só troca no documento o que mudou de verdade.
  function patch(box, items, changed = []) {
    const old = new Map([...box.children].map(node => [node.dataset.k, node]));
    let cursor = box.firstElementChild;
    for (const { k, h } of items) {
      let node = old.get(k);
      if (!node || node.source !== h) {
        const template = document.createElement('template');
        template.innerHTML = h;
        const fresh = template.content.firstElementChild;
        fresh.dataset.k = k; fresh.source = h; changed.push(fresh);
        if (node) { node.replaceWith(fresh); if (cursor === node) cursor = fresh; }
        node = fresh;
      }
      old.delete(k);
      if (node === cursor) cursor = cursor.nextElementSibling; else box.insertBefore(node, cursor);
    }
    old.forEach(node => node.remove());
    for (const node of changed) {
      node.querySelectorAll('[data-photo]').forEach(item => photoWatch.observe(item));
      node.querySelectorAll('[data-media]').forEach(item => mediaWatch.observe(item));
    }
    return changed;
  }

  function lastLine(chat) {
    const draft = S.drafts[chat.jid];
    if (draft && chat.jid !== S.open) return `<span class="wa-draft">Rascunho:</span> ${esc(draft.replace(/\s+/g, ' ').slice(0, 90))}`;
    const last = chat.last;
    if (!last) return '';
    const icon = KIND_ICON[last.kind] ? `<i class="wa-mini">${ICON[KIND_ICON[last.kind]]}</i>` : '';
    const text = last.kind === 'deleted' ? (last.me ? 'Você apagou esta mensagem' : 'Mensagem apagada') : last.text;
    const gone = last.gone ? `<i class="wa-mini">${ICON.ban}</i>Apagada: ` : '';
    return `${last.me ? tick(last) : chat.group && last.sender ? `${esc(last.sender.split(' ')[0])}: ` : ''}${gone}${icon}${esc(text)}`;
  }
  const row = chat => {
    const count = chat.unread || chat.marked;
    return { k: chat.jid, h: `<button type="button" class="wa-row ${chat.jid === S.open ? 'on' : ''} ${count ? 'new' : ''}" data-a="open" data-jid="${esc(chat.jid)}">
      ${avatar(chat.jid, nameOf(chat), chat.group)}
      <span class="wa-row-text"><span><span class="wa-name">${esc(nameOf(chat))}</span><time>${listTime(chat.ts)}</time></span>
      <span><small>${lastLine(chat)}</small>${chat.pinned ? `<i class="wa-mini" title="Fixada">${ICON.pin}</i>` : ''}${count ? `<b class="wa-count" aria-label="${chat.unread ? plural(chat.unread, 'não lida', 'não lidas') : 'Marcada como não lida'}">${chat.unread || ''}</b>` : ''}</span></span></button>` };
  };
  const plain = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  function paintList() {
    if (!root) return;
    const box = $('.wa-rows'), term = plain(S.term).trim(), digits = term.replace(/\D/g, '');
    let chats = sorted();
    if (S.filter === 'naolidas') chats = chats.filter(chat => chat.unread || chat.marked || chat.jid === S.open);
    if (S.filter === 'clientes') chats = chats.filter(chat => chat.client);
    if (S.filter === 'grupos') chats = chats.filter(chat => chat.group);
    if (term) chats = sorted().filter(chat => plain(`${nameOf(chat)} ${chat.client?.name || ''}`).includes(term) || (digits.length > 2 && chat.phone.includes(digits)));
    const items = chats.slice(0, S.limit).map(row);
    const title = (k, text) => ({ k: `titulo-${k}`, h: `<p class="wa-label">${text}</p>` });
    if (term) {
      if (items.length) items.unshift(title('c', 'Conversas'));
      const contacts = (S.found?.contacts || []).filter(item => !S.chats.has(item.jid));
      if (contacts.length) items.push(title('p', 'Contatos'), ...contacts.map(item => ({ k: `c-${item.jid}`, h: `<button type="button" class="wa-row" data-a="open" data-jid="${esc(item.jid)}">${avatar(item.jid, item.name)}<span class="wa-row-text"><span><span class="wa-name">${esc(item.name || phoneText(item.phone))}</span></span><span><small>${phoneText(item.phone)}</small></span></span></button>` })));
      if (S.found?.messages?.length) items.push(title('m', 'Mensagens'), ...S.found.messages.map(item => ({ k: `m-${item.id}`, h: `<button type="button" class="wa-row wa-hit" data-a="goto" data-id="${esc(item.id)}" data-jid="${esc(item.jid)}"><span class="wa-row-text"><span><span class="wa-name">${esc(nameOf(S.chats.get(item.jid) || { phone: item.jid.split('@')[0] }))}</span><time>${listTime(item.ts)}</time></span><span><small>${item.me ? 'Você: ' : ''}${highlight(item.text, S.term)}</small></span></span></button>` })));
      if (!items.length) items.push({ k: 'vazio', h: `<p class="wa-none">${S.found ? 'Nada encontrado.' : 'Procurando…'}</p>` });
    } else if (!items.length) {
      const empty = { naolidas: 'Nenhuma conversa esperando leitura.', clientes: 'Nenhuma conversa com telefone de cliente cadastrado.', grupos: 'Nenhum grupo ainda.' }[S.filter];
      items.push({ k: 'vazio', h: !S.ready && !S.failed ? `<div class="wa-skeleton">${'<span></span>'.repeat(8)}</div>` : `<p class="wa-none">${empty || (S.configured ? 'As conversas estão sendo trazidas do WhatsApp.' : 'Falta ligar o WhatsApp ao sistema.')}</p>` });
    }
    patch(box, items);
    box.dataset.total = chats.length;
    root.querySelectorAll('.wa-chips button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === S.filter)));
    $('.wa-chips [data-filter="naolidas"] b').textContent = S.unread || '';
  }
  function highlight(text, term) {
    const at = plain(text).indexOf(plain(term)), from = Math.max(0, at - 24);
    if (at < 0) return esc(text.slice(0, 90));
    return `${from ? '…' : ''}${esc(text.slice(from, at))}<mark>${esc(text.slice(at, at + term.length))}</mark>${esc(text.slice(at + term.length, at + 80))}`;
  }

  function paintBanner() {
    if (!root) return;
    let text = '', detail = '';
    if (!S.configured) { text = 'Falta ligar o WhatsApp ao sistema.'; detail = `Preencha no EasyPanel: ${S.missing.join(', ')}.`; }
    else if (!navigator.onLine) text = 'Sem internet. As mensagens saem quando a conexão voltar.';
    else if (S.failed) { text = 'Não foi possível atualizar as conversas.'; detail = S.failed; }
    else if (S.error) { text = 'O WhatsApp não está respondendo.'; detail = S.error; }
    else if (S.ready && S.connection && !['open', 'unknown'].includes(S.connection)) { text = S.connection === 'connecting' ? 'O WhatsApp está reconectando.' : 'O WhatsApp da LEME está desconectado.'; detail = S.connection === 'connecting' ? '' : 'Leia o código de novo no painel da Evolution.'; }
    const box = $('.wa-banner');
    box.hidden = !text;
    box.innerHTML = text ? `<strong>${esc(text)}</strong>${detail ? `<span>${esc(detail)}</span>` : ''}` : '';
  }

  const senderName = message => message.me ? 'Você' : message.name || S.names[message.sender?.split('@')[0]] || (message.jid === message.sender ? nameOf(S.chats.get(message.jid)) : phoneText(message.sender?.split('@')[0])) || 'Contato';
  function quoteHtml(quote, chat) {
    const original = find(quote.id), me = original ? original.me : quote.me;
    const who = me ? 'Você' : original ? senderName(original) : chat.group ? phoneText(quote.sender?.split('@')[0]) || 'Contato' : me === undefined && quote.sender && quote.sender !== chat.jid ? 'Você' : nameOf(chat);
    const icon = KIND_ICON[quote.kind] ? `<i class="wa-mini">${ICON[KIND_ICON[quote.kind]]}</i>` : '';
    return `<button type="button" class="wa-quote" data-a="jump" data-id="${esc(quote.id)}"><span><b>${esc(who)}</b><small>${icon}${esc(quote.text)}</small></span>${quote.thumb ? `<img src="data:image/jpeg;base64,${esc(quote.thumb)}" alt="">` : ''}</button>`;
  }
  function pollHtml(message) {
    const options = message.media?.options || [], votes = Object.entries(message.media?.votes || {}).filter(([, vote]) => vote.o?.length);
    const voter = ([who, vote]) => who === 'me' ? 'Você' : vote.n || S.names[who.split('@')[0]] || (who === message.jid ? nameOf(S.chats.get(who)) : phoneText(who.split('@')[0])) || 'Contato';
    const rows = options.map(option => {
      const chosen = votes.filter(([, vote]) => vote.o.includes(option)), names = chosen.map(voter).join(', '), tone = option === '✅' ? 'yes' : option === '❌' ? 'no' : '';
      return `<span class="${chosen.length ? `voted ${tone}` : ''}" ${names ? `title="${esc(names)}"` : ''}><em>${esc(option)}</em>${names ? `<i>${esc(names)}</i><b>${chosen.length}</b>` : ''}</span>`;
    }).join('');
    const at = Math.max(0, ...votes.map(([, vote]) => vote.t));
    return `<div class="wa-poll"><b>${esc(message.text)}</b>${rows}<small>${votes.length ? `${plural(votes.length, 'resposta', 'respostas')} · ${daysAgo(at) <= 0 ? '' : `${dayName(at)}, `}${hour(at)}` : message.me ? message.local ? '' : 'Aguardando resposta' : 'Vote pelo celular'}</small></div>`;
  }
  function mediaHtml(message) {
    const media = message.media || {}, file = files.get(message.id), id = esc(message.id);
    const lazy = !message.local && !file && !message.broken ? `data-media="${id}"` : '';
    const thumb = media.thumb ? `data:image/jpeg;base64,${esc(media.thumb)}` : '';
    if (message.kind === 'image' || message.kind === 'video' || message.kind === 'gif') {
      if (media.once) return `<p class="wa-notice">${ICON[KIND_ICON[message.kind]]} Mensagem de visualização única. Abra no celular.</p>`;
      const ratio = media.w && media.h ? Math.min(1.9, Math.max(.62, media.w / media.h)) : 1, photo = message.kind === 'image';
      const src = photo ? file?.url || message.preview || thumb : thumb;
      return `<button type="button" class="wa-photo ${photo && !file && !message.preview ? 'soft' : ''} ${media.round ? 'round' : ''}" style="aspect-ratio:${ratio.toFixed(3)}" data-a="view" data-id="${id}" ${photo ? lazy : ''} aria-label="${photo ? 'Abrir foto' : 'Abrir vídeo'}">${src ? `<img src="${src}" alt="" draggable="false">` : ''}${photo ? message.broken ? '<span class="wa-over">Foto indisponível</span>' : '' : `<span class="wa-play">${ICON.play}</span>${media.seconds ? `<span class="wa-over">${clock(media.seconds)}</span>` : ''}`}</button>`;
    }
    if (message.kind === 'sticker') return `<div class="wa-sticker" ${lazy}>${file ? `<img src="${file.url}" alt="Figurinha">` : message.broken ? ICON.sticker : ''}</div>`;
    if (message.kind === 'voice' || message.kind === 'audio') {
      const on = player.id === message.id;
      return `<div class="wa-audio" ${lazy}><button type="button" class="wa-round" data-a="play" data-id="${id}" aria-label="${on && player.playing ? 'Pausar' : 'Tocar'} áudio">${on && player.playing ? ICON.pause : ICON.play}</button>
        <span class="wa-wave"><input type="range" min="0" max="1000" value="${on ? Math.round(player.at * 1000) : 0}" data-seek="${id}" aria-label="Posição do áudio" style="--at:${on ? player.at * 100 : 0}%"><small>${clock(on && player.at ? player.seconds : media.seconds || 0)}</small></span>
        <button type="button" class="wa-speed" data-a="speed" ${on ? '' : 'hidden'} aria-label="Velocidade">${String(player.speed).replace('.', ',')}×</button></div>`;
    }
    if (message.kind === 'document') {
      const ext = (media.name?.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'arq';
      return `<button type="button" class="wa-doc" data-a="download" data-id="${id}"><i class="${esc(ext.toLowerCase())}">${esc(ext.toUpperCase())}</i><span><b>${esc(media.name)}</b><small>${[media.pages ? plural(media.pages, 'página', 'páginas') : '', bytes(media.size)].filter(Boolean).join(' · ')}</small></span>${message.local ? '' : ICON.download}</button>`;
    }
    if (message.kind === 'location') return `<a class="wa-place" href="https://www.google.com/maps?q=${Number(media.lat)},${Number(media.lng)}" target="_blank" rel="noopener noreferrer">${thumb ? `<img src="${thumb}" alt="">` : `<i>${ICON.place}</i>`}<span><b>${esc(message.text || 'Localização')}</b><small>${esc(media.address || 'Abrir no mapa')}</small></span></a>`;
    if (message.kind === 'contact') return (media.contacts || []).map(item => `<div class="wa-contact">${ICON.person}<span><b>${esc(item.name || 'Contato')}</b><small>${phoneText(item.phone)}</small></span>${item.phone ? `<button type="button" data-a="start" data-phone="${esc(item.phone)}">Conversar</button>` : ''}</div>`).join('');
    if (message.kind === 'poll') return pollHtml(message);
    if (media.link) return `<a class="wa-link" href="${esc(/^https?:/i.test(media.link) ? media.link : `https://${media.link}`)}" target="_blank" rel="noopener noreferrer">${thumb ? `<img src="${thumb}" alt="">` : ''}<span><b>${esc(media.title)}</b>${media.description ? `<small>${esc(media.description)}</small>` : ''}</span></a>`;
    return '';
  }
  function bubble(message, chat, first) {
    const emoji = message.kind === 'text' && !message.quote ? onlyEmoji(message.text) : 0;
    const meta = `<span class="wa-meta">${message.by ? `<em>${esc(message.by.split(' ')[0])}</em>` : ''}${message.edited ? 'editada ' : ''}<time>${hour(message.ts)}</time>${message.me && message.kind !== 'deleted' ? tick(message) : ''}</span>`;
    // Cópia invisível da hora no fim do texto: reserva o lugar exato, e ela só desce de linha quando não cabe.
    const room = `<span class="wa-room" aria-hidden="true">${meta.replace('wa-meta', '')}</span>`;
    const text = message.kind === 'deleted' ? `<p class="wa-notice">${ICON.ban}<span>${message.me ? 'Você apagou esta mensagem' : 'Esta mensagem foi apagada'}${room}</span></p>`
      : message.kind === 'unknown' ? `<p class="wa-notice">${ICON.file}<span>Este tipo de mensagem só abre no celular${room}</span></p>` : message.kind === 'call' ? `<p class="wa-notice">${ICON.call}<span>Ligação${room}</span></p>`
        : ['location', 'contact', 'poll'].includes(message.kind) || !message.text ? '' : `<p class="wa-text ${emoji ? `big b${emoji}` : ''}">${rich(message.text)}${emoji ? '' : room}</p>`;
    const reactions = Object.values(message.kind === 'deleted' ? {} : message.reactions || {}).filter(item => item.e), kinds = [...new Set(reactions.map(item => item.e))];
    const who = !message.me && chat.group && first ? `<b class="wa-who c${tone(message.sender)}">${esc(senderName(message))}</b>` : '';
    const visual = ['image', 'video', 'gif'].includes(message.kind) && !message.media?.once;
    return `<div class="wa-msg ${message.me ? 'me' : ''} ${first ? 'first' : ''} ${reactions.length ? 'reacted' : ''} ${message.failed ? 'failed' : ''} ${message.gone ? 'gone' : ''}"><div class="wa-bubble k-${message.kind} ${visual ? 'visual' : ''} ${visual && !text ? 'bare' : ''} ${emoji ? 'emoji' : ''}">
      ${who}${message.gone ? `<span class="wa-gone">${ICON.ban} Mensagem apagada</span>` : ''}${message.forwarded ? `<small class="wa-forwarded">${ICON.forward} Encaminhada</small>` : ''}${message.quote ? quoteHtml(message.quote, chat) : ''}${message.kind === 'deleted' ? '' : mediaHtml(message)}${text}${meta}
      ${message.local || message.kind === 'deleted' ? '' : `<button type="button" class="wa-more" data-a="menu" aria-label="Opções da mensagem">${ICON.down}</button>`}
      ${reactions.length ? `<button type="button" class="wa-reactions" data-a="who" title="${esc(reactions.map(item => `${item.e} ${item.n || 'Contato'}`).join('\n'))}">${kinds.slice(0, 4).map(esc).join('')}${reactions.length > 1 ? `<small>${reactions.length}</small>` : ''}</button>` : ''}
      </div>${message.failed ? `<div class="wa-retry"><span>${esc(message.failed)}</span><button type="button" data-a="retry">Tentar de novo</button><button type="button" data-a="discard">Descartar</button></div>` : ''}</div>`;
  }

  function threadItems() {
    const chat = S.chats.get(S.open) || { jid: S.open }, box = thread(S.open), items = [];
    if (box.more && box.list.length) items.push({ k: 'mais', h: `<div class="wa-loading">${box.older ? '<i></i>' : ''}</div>` });
    let day = null, previous = null, marked = false;
    for (const message of box.list) {
      const today = daysAgo(message.ts);
      if (today !== day) { items.push({ k: `dia-${today}`, h: `<div class="wa-day"><span>${dayName(message.ts)}</span></div>` }); day = today; previous = null; }
      if (!marked && S.divider?.jid === S.open && !message.me && message.ts > S.divider.after) { marked = true; previous = null; items.push({ k: 'novas', h: `<div class="wa-day new"><span>${plural(S.divider.count, 'mensagem não lida', 'mensagens não lidas')}</span></div>` }); }
      const first = !previous || previous.me !== message.me || previous.sender !== message.sender;
      items.push({ k: message.id, h: bubble(message, chat, first) });
      previous = message;
    }
    return items;
  }

  function paintThread({ jump = false } = {}) {
    if (!root) return;
    root.classList.toggle('talking', Boolean(S.open));
    if (!S.open) { $('.wa-talk').hidden = true; $('.wa-welcome').hidden = false; return; }
    const talk = $('.wa-talk'), scroll = $('.wa-scroll'), box = thread(S.open), chat = S.chats.get(S.open) || { jid: S.open, phone: S.open.split('@')[0] };
    talk.hidden = false; $('.wa-welcome').hidden = true;
    const subtitle = chat.group ? 'Grupo' : [chat.client ? `Cliente · ${chat.client.name}` : '', chat.name ? phoneText(chat.phone) : ''].filter(Boolean).join(' · ');
    patch($('.wa-person'), [{ k: 'pessoa', h: `<button type="button" data-a="info">${avatar(chat.jid, nameOf(chat), chat.group)}<span><strong>${esc(nameOf(chat))}</strong><small>${esc(subtitle || 'Toque para ver os dados')}</small></span></button>` }]);
    const before = scroll.scrollHeight - scroll.scrollTop;
    const items = threadItems();
    if (!box.list.length) items.push({ k: 'estado', h: box.loaded ? `<p class="wa-none">Nenhuma mensagem ainda. Escreva a primeira.</p>` : box.failed ? `<p class="wa-none">${esc(box.failed)} <button type="button" data-a="reload">Tentar de novo</button></p>` : '<div class="wa-loading open"><i></i></div>' });
    patch($('.wa-stream'), items);
    paintPlayer();
    const divider = jump && scroll.querySelector('.wa-day.new');
    if (divider) { scroll.scrollTop = divider.offsetTop - 70; stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 60; }
    else if (jump || stick) toBottom();
    else if (box.anchorTop) { scroll.scrollTop = scroll.scrollHeight - before; }
    scrolled();
  }
  const refreshMessage = id => { if (find(id)) paintThread(); };
  const paint = (threadToo = true) => { if (!root) return; paintList(); paintBanner(); if (threadToo) paintThread(); };
  const toBottom = (smooth = false) => { const scroll = $('.wa-scroll'); stick = true; if (smooth) scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' }); else scroll.scrollTop = scroll.scrollHeight; };
  function scrolled() {
    const scroll = $('.wa-scroll'), box = thread(S.open), gap = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight;
    stick = gap < 60 && !box.detached;
    // Enquanto a pessoa lê mais acima, o que entra no topo não pode empurrar a tela.
    box.anchorTop = scroll.scrollTop < 300;
    // Só a etiqueta do dia atual fica no topo; a anterior sai quando a seguinte encosta nela.
    const days = [...scroll.querySelectorAll('.wa-day:not(.new)')].map(day => ({ day, top: day.getBoundingClientRect().top }));
    days.forEach(({ day, top }, index) => { const next = days[index + 1]; day.style.visibility = next && next.top < top + 30 ? 'hidden' : ''; });
    const unseen = S.chats.get(S.open)?.unread || 0, button = $('.wa-bottom');
    button.hidden = gap < 240 && !box.detached;
    button.querySelector('b').textContent = unseen || '';
    if (stick) readOpen();
    if (scroll.scrollTop < 700 && box.loaded && box.more && !box.older) older();
  }

  // ---------- Abrir e fechar conversa ----------
  function open(jid, { history = true, focus = !touch() } = {}) {
    if (jid && jid === S.open && root) { if (small()) root.classList.add('talking'); return; }
    keepDraft(); closeLayers(); closeInfo(); closeFind();
    if (recorder) stopRecording(false);
    const wasList = !S.open;
    S.open = jid; S.reply = null; S.edit = null; stick = true; S.divider = null;
    window.lemeWhatsappNav?.(jid, history && small() && wasList && Boolean(jid));
    if (!jid) { paintThread(); paintList(); return; }
    const chat = S.chats.get(jid);
    if (!chat) get(`/chat?jid=${encodeURIComponent(jid)}`).then(data => { S.chats.set(jid, data.chat); if (S.open === jid) paint(); }, error => window.toast(error.message));
    if (chat?.unread) S.divider = { jid, after: chat.read, count: chat.unread };
    if (chat && (chat.unread || chat.marked)) { chat.unread = 0; chat.marked = false; markRead(jid); mergeChats([]); }
    $('.wa-talk').hidden = false;
    const input = $('.wa-input'); input.value = S.drafts[jid] || '';
    $('.wa-stream').textContent = '';
    paintComposer(); paintList(); paintThread({ jump: true });
    const box = thread(jid);
    if (!box.loaded) loadThread(jid).then(() => { if (S.open === jid) paintThread({ jump: true }); });
    else learnNames(box);
    if (box.detached) loadThread(jid);
    if (focus) input.focus({ preventScroll: true });
  }
  function closeChat() {
    if (small() && window.history.state?.lemeApp && window.lemeWhatsappPushed) { window.history.back(); return; }
    open('');
  }
  function keepDraft() {
    if (!root || !S.open || S.edit) return;
    const text = $('.wa-input').value;
    if (text.trim()) S.drafts[S.open] = text; else delete S.drafts[S.open];
    keep(DRAFTS, S.drafts);
  }

  async function jumpTo(id, jid = S.open) {
    if (jid !== S.open) open(jid, { focus: false });
    if (!thread(jid).items.has(id)) {
      try {
        const data = await get(`/around?id=${encodeURIComponent(id)}`);
        merge(jid, data.messages, { replace: true });
        Object.assign(thread(jid), { loaded: true, more: data.more, detached: !data.complete });
      } catch (error) { return window.toast(error.message); }
      if (S.open !== jid) return;
    }
    stick = false; paintThread();
    const node = root.querySelector(`.wa-stream [data-k="${CSS.escape(id)}"]`);
    if (!node) return;
    node.scrollIntoView({ block: 'center' }); stick = false;
    node.classList.remove('flash'); void node.offsetWidth; node.classList.add('flash');
    setTimeout(() => node.classList.remove('flash'), 1800);
  }

  // ---------- Escrever e enviar ----------
  function paintComposer() {
    const input = $('.wa-input'), box = $('.wa-context'), item = S.edit || S.reply;
    input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight + 2, 150)}px`;
    const ready = Boolean(input.value.trim());
    $('[data-a="send"]').hidden = !ready && !S.edit; $('[data-a="mic"]').hidden = ready || Boolean(S.edit); $('[data-a="attach"]').hidden = Boolean(S.edit);
    box.hidden = !item;
    box.innerHTML = item ? `<span><b>${S.edit ? 'Editar mensagem' : esc(senderName(item))}</b><small>${esc(item.text || ({ image: 'Foto', video: 'Vídeo', voice: 'Áudio', audio: 'Áudio', sticker: 'Figurinha', document: item.media?.name }[item.kind] || 'Mensagem'))}</small></span><button type="button" data-a="cancel" aria-label="Cancelar">${ICON.x}</button>` : '';
    if (stick) toBottom();
  }
  const outbox = new Map();
  function deliver(jid, message, work) {
    const box = thread(jid);
    message.ts = Math.max(now(), box.list.at(-1)?.ts || 0); message.o = Number.MAX_SAFE_INTEGER - 1e6 + (deliver.count = (deliver.count || 0) + 1);
    box.items.set(message.id, message); box.list = [...box.items.values()].sort(order);
    message.work = work;
    if (jid === S.open) { if (box.detached) loadThread(jid).then(() => { stick = true; paintThread(); }); stick = true; paintThread(); }
    push(jid, message);
  }
  // Uma de cada vez por conversa: chegam na ordem em que foram escritas.
  function push(jid, message) {
    message.failed = '';
    const job = (outbox.get(jid) || Promise.resolve()).then(async () => {
      const box = thread(jid);
      if (message.done) return;
      try {
        const data = await message.work();
        if (message.preview && data.message) files.set(data.message.id, { url: message.preview, size: message.media?.size || 0 });
        box.items.delete(message.id);
        if (data.message) box.items.set(data.message.id, data.message);
        box.list = [...box.items.values()].sort(order);
      } catch (error) {
        if (!message.done) message.failed = error instanceof TypeError ? 'Sem conexão.' : error.message;
      }
      if (jid === S.open) paintThread();
      pull();
    });
    outbox.set(jid, job);
  }
  const localMessage = (jid, fields) => ({ id: `local-${newId()}`, jid, me: true, local: true, sender: '', status: 0, text: '', media: null, quote: null, reactions: null, ...fields });
  const quoteFor = item => item && { id: item.id, sender: item.sender, me: item.me, kind: item.kind, text: item.text?.slice(0, 200) || item.media?.name || ({ image: 'Foto', video: 'Vídeo', voice: 'Áudio', audio: 'Áudio', sticker: 'Figurinha' }[item.kind] || 'Mensagem'), thumb: item.media?.thumb || '' };

  async function sendText() {
    const input = $('.wa-input'), text = input.value.trim(), jid = S.open;
    if (!text || !jid) return;
    if (S.edit) {
      const target = S.edit; S.edit = null; input.value = S.drafts[jid] || ''; paintComposer();
      if (text === target.text) return;
      const old = target.text; target.text = text; target.edited = true; paintThread();
      try { merge(jid, [(await post('/edit', { id: target.id, text })).message]); } catch (error) { target.text = old; target.edited = false; window.toast(error.message); }
      return paintThread();
    }
    const reply = S.reply, client = newId();
    S.reply = null; input.value = ''; delete S.drafts[jid]; keep(DRAFTS, S.drafts);
    deliver(jid, localMessage(jid, { kind: 'text', text, quote: quoteFor(reply) }), () => post('/send', { jid, text, quote: reply?.id, client_id: client }));
    paintComposer();
    if (!touch()) input.focus();
  }
  function uploadFile(jid, { blob, name, mode = '', caption = '', kind, media = {}, preview = '', reply = null }) {
    const client = newId();
    deliver(jid, localMessage(jid, { kind, text: caption, media: { ...media, size: blob.size, name }, preview, quote: quoteFor(reply) }), async () => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ jid, client_id: client, caption, mode, mime: blob.type, quote: reply?.id || '' })) form.set(key, value);
      form.set('file', blob, name);
      const response = await fetch(`${API}/send-file`, { method: 'POST', headers: window.lemeAuthHeaders(), body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || (response.status === 413 ? 'O arquivo é grande demais.' : 'O arquivo não foi enviado.'));
      return data;
    });
  }

  // Foto do celular tem 5 MB ou mais. Reduzida para 1600 px, como o WhatsApp faz, sai em um instante.
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp|bmp|heic|heif)$/i.test(file.type)) return { blob: file };
    const url = URL.createObjectURL(file);
    try {
      const image = new Image(); image.src = url; await image.decode();
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight)), w = Math.round(image.naturalWidth * scale), h = Math.round(image.naturalHeight * scale);
      if (scale === 1 && file.type === 'image/jpeg' && file.size < 400_000) return { blob: file, w, h };
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, w, h); context.drawImage(image, 0, 0, w, h);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .85));
      return { blob: blob || file, w, h };
    } catch { return { blob: file, document: true }; } finally { URL.revokeObjectURL(url); }
  }
  function videoFrame(file) {
    return new Promise(resolve => {
      const video = document.createElement('video'), url = URL.createObjectURL(file), end = value => { clearTimeout(timer); URL.revokeObjectURL(url); resolve(value); };
      const timer = setTimeout(() => end({}), 4000);
      video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = url;
      video.onloadeddata = () => { video.currentTime = Math.min(.3, video.duration / 2 || 0); };
      video.onseeked = () => {
        const scale = 72 / Math.max(video.videoWidth, video.videoHeight, 1), canvas = document.createElement('canvas');
        canvas.width = Math.max(1, video.videoWidth * scale); canvas.height = Math.max(1, video.videoHeight * scale); canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        end({ w: video.videoWidth, h: video.videoHeight, seconds: video.duration, thumb: canvas.toDataURL('image/jpeg', .6).split(',')[1] });
      };
      video.onerror = () => end({});
    });
  }

  // ---------- Prévia antes de enviar ----------
  let tray = null;
  function choose(list, asDocument = false) {
    const chosen = [...list].slice(0, 20);
    if (!chosen.length || !S.open) return;
    const heavy = chosen.find(file => file.size > 40 * 1048576);
    if (heavy) return window.toast(`"${heavy.name}" passa de 40 MB. Envie pelo celular ou mande um link.`);
    tray ||= { items: [], at: 0, caption: $('.wa-input').value };
    for (const file of chosen) tray.items.push({ file, kind: asDocument ? 'document' : /^image\//.test(file.type) && !/svg|gif/.test(file.type) ? 'image' : /^video\/(mp4|quicktime|3gpp)$/.test(file.type) ? 'video' : 'document', url: URL.createObjectURL(file) });
    paintTray(true);
  }
  function paintTray(focus = false) {
    const box = $('.wa-tray'); box.hidden = !tray;
    if (!tray) { box.innerHTML = ''; return; }
    const item = tray.items[tray.at];
    const show = item.kind === 'image' ? `<img src="${item.url}" alt="">` : item.kind === 'video' ? `<video src="${item.url}" controls playsinline></video>` : `<div class="wa-tray-doc">${ICON.file}<b>${esc(item.file.name)}</b><small>${bytes(item.file.size)}</small></div>`;
    box.innerHTML = `<header><button type="button" class="wa-icon" data-a="tray-close" aria-label="Cancelar">${ICON.x}</button><strong>${plural(tray.items.length, 'arquivo', 'arquivos')} para ${esc(nameOf(S.chats.get(S.open)))}</strong></header>
      <div class="wa-tray-view">${show}</div>
      <div class="wa-tray-thumbs">${tray.items.map((one, index) => `<button type="button" class="${index === tray.at ? 'on' : ''}" data-a="tray-pick" data-at="${index}" aria-label="Arquivo ${index + 1}">${one.kind === 'image' ? `<img src="${one.url}" alt="">` : ICON[one.kind === 'video' ? 'video' : 'file']}</button>`).join('')}
        <button type="button" data-a="tray-add" aria-label="Adicionar mais">${ICON.plus}</button>${tray.items.length > 1 ? `<button type="button" data-a="tray-drop" aria-label="Tirar este arquivo">${ICON.trash}</button>` : ''}</div>
      <div class="wa-tray-send"><textarea rows="1" placeholder="Escreva uma legenda" aria-label="Legenda">${esc(tray.caption)}</textarea><button type="button" class="wa-round go" data-a="tray-send" aria-label="Enviar">${ICON.send}</button></div>`;
    const caption = box.querySelector('textarea');
    caption.addEventListener('input', () => { tray.caption = caption.value; });
    if (focus && !touch()) { caption.focus(); caption.setSelectionRange(caption.value.length, caption.value.length); }
  }
  function closeTray() { tray?.items.forEach(item => { if (!item.used) URL.revokeObjectURL(item.url); }); tray = null; paintTray(); }
  async function sendTray() {
    const { items, caption } = tray, jid = S.open, reply = S.reply, input = $('.wa-input');
    if (input.value === caption || caption.startsWith(input.value)) { input.value = ''; delete S.drafts[jid]; }
    S.reply = null; tray = null; paintTray(); paintComposer();
    for (const [index, item] of items.entries()) {
      const fields = { name: item.file.name, caption: index ? '' : caption.trim(), reply: index ? null : reply };
      if (item.kind === 'image') {
        const { blob, w, h, document: raw } = await shrink(item.file);
        uploadFile(jid, raw ? { ...fields, blob, kind: 'document', mode: 'document' } : { ...fields, name: blob === item.file ? fields.name : fields.name.replace(/\.\w+$/, '') + '.jpg', blob, kind: 'image', media: { w, h }, preview: item.url });
      } else if (item.kind === 'video') uploadFile(jid, { ...fields, blob: item.file, kind: 'video', media: await videoFrame(item.file), preview: item.url });
      else uploadFile(jid, { ...fields, blob: item.file, kind: 'document', mode: 'document' });
    }
  }
  function pickFiles(accept, { capture = false, asDocument = false } = {}) {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = !capture; if (accept) input.accept = accept; if (capture) input.capture = 'environment';
    input.addEventListener('change', () => choose(input.files, asDocument));
    input.style.display = 'none'; root.append(input); input.click(); setTimeout(() => input.remove(), 60_000);
  }

  // ---------- Gravar áudio ----------
  let recorder = null;
  async function startRecording() {
    if (recorder) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return window.toast('Este navegador não grava áudio.');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { return window.toast('Libere o microfone para gravar.'); }
    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(item => MediaRecorder.isTypeSupported(item)) || '';
    const media = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32_000 } : undefined), chunks = [];
    if (player.playing) audio.pause();
    recorder = { media, stream, jid: S.open, start: Date.now(), send: false, timer: setInterval(() => { const label = $('.wa-record time'); if (label && recorder) label.textContent = clock((Date.now() - recorder.start) / 1000); }, 250) };
    media.ondataavailable = event => event.data.size && chunks.push(event.data);
    media.onstop = () => {
      const { jid, send, seconds } = recorder;
      clearInterval(recorder.timer); stream.getTracks().forEach(track => track.stop()); recorder = null; paintRecorder();
      if (!send) return;
      if (seconds < 1) return window.toast('Áudio muito curto.');
      const blob = new Blob(chunks, { type: (media.mimeType || type || 'audio/webm').split(';')[0] }), reply = S.reply; S.reply = null; paintComposer();
      uploadFile(jid, { blob, name: 'audio', mode: 'voice', kind: 'voice', media: { seconds }, preview: URL.createObjectURL(blob), reply });
    };
    media.start(500); paintRecorder();
  }
  function stopRecording(send) { if (!recorder || recorder.media.state === 'inactive') return; recorder.send = send; recorder.seconds = (Date.now() - recorder.start) / 1000; recorder.media.stop(); }
  function paintRecorder() {
    const box = $('.wa-record'); box.hidden = !recorder; $('.wa-composer-line').hidden = Boolean(recorder);
    box.innerHTML = recorder ? `<button type="button" class="wa-icon" data-a="record-drop" aria-label="Descartar áudio">${ICON.trash}</button><span class="wa-recording"><i></i><time>0:00</time><small>Gravando</small></span><button type="button" class="wa-round go" data-a="record-send" aria-label="Enviar áudio">${ICON.send}</button>` : '';
  }

  // ---------- Ouvir áudio ----------
  const audio = new Audio(), player = { id: '', playing: false, at: 0, seconds: 0, speed: 1 };
  async function play(id) {
    const message = find(id); if (!message) return;
    if (player.id === id) return audio.paused ? audio.play().catch(() => {}) : audio.pause();
    audio.pause(); Object.assign(player, { id, at: 0, seconds: 0, playing: false });
    try {
      const file = message.preview ? { url: message.preview } : files.get(id) || await fileOf(message, true);
      if (player.id !== id) return;
      audio.src = file.url; audio.playbackRate = player.speed; await audio.play();
    } catch (error) { if (error.name !== 'AbortError') window.toast(error.name === 'NotAllowedError' ? 'Áudio pronto. Toque de novo para ouvir.' : error.name === 'NotSupportedError' ? 'Este áudio não abre neste aparelho.' : error.message); }
  }
  const lengthOf = () => Number.isFinite(audio.duration) && audio.duration ? audio.duration : thread(S.open).items.get(player.id)?.media?.seconds || 0;
  function paintPlayer() {
    const node = player.id && root?.querySelector(`.wa-stream [data-k="${CSS.escape(player.id)}"] .wa-audio`);
    if (!node) return;
    const button = node.querySelector('[data-a="play"]'), range = node.querySelector('input'), speed = node.querySelector('.wa-speed');
    const state = player.playing ? 'pause' : 'play';
    if (button.dataset.state !== state) { button.dataset.state = state; button.innerHTML = ICON[state]; button.setAttribute('aria-label', `${player.playing ? 'Pausar' : 'Tocar'} áudio`); }
    if (!range.dragging) { range.value = Math.round(player.at * 1000); range.style.setProperty('--at', `${player.at * 100}%`); }
    node.querySelector('small').textContent = clock(player.at ? player.seconds : lengthOf()); speed.hidden = false; speed.textContent = `${String(player.speed).replace('.', ',')}×`;
  }
  for (const name of ['play', 'pause', 'timeupdate', 'ended']) audio.addEventListener(name, () => {
    player.playing = !audio.paused && !audio.ended; player.seconds = audio.currentTime; player.at = Math.min(1, audio.currentTime / (lengthOf() || 1)); paintPlayer();
    if (name === 'pause' || name === 'play') paintThread();
    if (name !== 'ended') return;
    const list = thread(S.open).list, index = list.findIndex(item => item.id === player.id), following = list[index + 1];
    Object.assign(player, { id: '', at: 0, seconds: 0, playing: false }); paintThread();
    // Áudios em sequência tocam um depois do outro, como no aplicativo.
    if (index >= 0 && following?.kind === 'voice' && !following.me) play(following.id);
  });

  // ---------- Foto e vídeo em tela cheia ----------
  let viewer = null;
  async function view(id) {
    const list = thread(S.open).list.filter(item => ['image', 'video', 'gif'].includes(item.kind) && !item.media?.once);
    const message = list.find(item => item.id === id) || S.info?.files?.find(item => item.id === id);
    if (!message) return;
    viewer = { id, list: list.includes(message) ? list : [message], message };
    paintViewer();
    if (!files.has(id) && !message.preview) { try { await fileOf(message, true); } catch (error) { if (viewer?.id === id) { viewer.error = error.message; } } if (viewer?.id === id) paintViewer(); }
  }
  function paintViewer() {
    const box = $('.wa-viewer'); box.hidden = !viewer;
    if (!viewer) { box.innerHTML = ''; return; }
    const { message, list } = viewer, at = list.indexOf(message), url = files.get(message.id)?.url || message.preview, thumb = message.media?.thumb ? `data:image/jpeg;base64,${esc(message.media.thumb)}` : '';
    const body = viewer.error ? `<p>${esc(viewer.error)}</p>` : message.kind === 'image' ? `<img class="${url ? '' : 'soft'}" src="${url || thumb}" alt="${esc(message.text || 'Foto')}" draggable="false">` : url ? `<video src="${url}" controls autoplay playsinline ${message.kind === 'gif' ? 'loop muted' : ''}></video>` : `${thumb ? `<img class="soft" src="${thumb}" alt="">` : ''}<div class="wa-loading open"><i></i></div>`;
    box.innerHTML = `<header><span><strong>${esc(senderName(message))}</strong><small>${dayName(message.ts)}, ${hour(message.ts)}</small></span>${message.gone ? '' : `<button type="button" class="wa-icon" data-a="view-forward" aria-label="Encaminhar">${ICON.forward}</button>`}<button type="button" class="wa-icon" data-a="download" data-id="${esc(message.id)}" aria-label="Baixar">${ICON.download}</button><button type="button" class="wa-icon" data-a="view-close" aria-label="Fechar">${ICON.x}</button></header>
      <div class="wa-stage" data-a="view-back">${body}</div>${message.text ? `<p class="wa-legend">${rich(message.text)}</p>` : ''}
      ${at > 0 ? `<button type="button" class="wa-nav prev" data-a="view-prev" aria-label="Anterior">${ICON.back}</button>` : ''}${at < list.length - 1 ? `<button type="button" class="wa-nav next" data-a="view-next" aria-label="Próxima">${ICON.back}</button>` : ''}`;
    if (!box.contains(document.activeElement)) box.focus({ preventScroll: true });
  }
  const step = delta => { const item = viewer?.list[viewer.list.indexOf(viewer.message) + delta]; if (item) view(item.id); };
  function closeViewer() { viewer = null; paintViewer(); }
  async function download(id) {
    const message = find(id) || S.info?.files?.find(item => item.id === id); if (!message || message.local) return;
    const button = root.querySelector(`[data-k="${CSS.escape(id)}"] .wa-doc`); button?.classList.add('busy');
    try {
      const file = await fileOf(message, true), link = document.createElement('a');
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'audio/mp4': 'm4a' }[(file.type || message.media?.mime || '').split(';')[0]] || 'bin';
      link.href = file.url; link.download = message.media?.name || `whatsapp-${new Date(message.ts * 1000).toISOString().slice(0, 10)}.${ext}`; document.body.append(link); link.click(); link.remove();
    } catch (error) { window.toast(error.message); }
    button?.classList.remove('busy');
  }

  // ---------- Menus ----------
  let layer = null;
  function closeLayers() { layer?.remove(); layer = null; }
  function float(html, target, { kind = 'wa-menu', point = null } = {}) {
    closeLayers();
    layer = document.createElement('div'); layer.className = 'wa-layer'; layer.innerHTML = `<div class="${kind}" role="menu">${html}</div>`;
    layer.addEventListener('pointerdown', event => { if (event.target === layer) { event.preventDefault(); closeLayers(); } });
    layer.addEventListener('contextmenu', event => event.preventDefault());
    root.append(layer);
    const box = layer.firstElementChild, area = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y } : target.getBoundingClientRect(), height = window.visualViewport?.height || window.innerHeight;
    const left = Math.min(Math.max(8, area.right - box.offsetWidth > 8 ? (point ? area.left : area.right - box.offsetWidth) : area.left), window.innerWidth - box.offsetWidth - 8);
    const top = area.bottom + 6 + box.offsetHeight < height ? area.bottom + 6 : Math.max(8, area.top - box.offsetHeight - 6);
    box.style.left = `${left}px`; box.style.top = `${Math.min(top, Math.max(8, height - box.offsetHeight - 8))}px`;
    return box;
  }
  const option = (action, icon, text, danger = false) => `<button type="button" role="menuitem" data-a="${action}" class="${danger ? 'danger' : ''}">${ICON[icon]}<span>${text}</span></button>`;
  const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  let target = null;
  function messageMenu(message, anchor, point) {
    if (!message || message.local || message.kind === 'deleted') return;
    target = message;
    const copyable = message.text && !['poll', 'contact'].includes(message.kind), mine = message.reactions?.me?.e;
    // Apagada no WhatsApp: não dá mais para responder nem reagir, só guardar o que era.
    if (message.gone) {
      const keep = `${copyable ? option('copy', 'copy', 'Copiar texto') : ''}${message.media?.mime ? option('save', 'download', 'Baixar') : ''}`;
      if (keep) float(keep, anchor, { point });
      return;
    }
    float(`<div class="wa-quick">${QUICK.map(emoji => `<button type="button" data-a="react" data-e="${emoji}" class="${emoji === mine ? 'on' : ''}" aria-label="Reagir com ${emoji}">${emoji}</button>`).join('')}<button type="button" data-a="react-more" aria-label="Mais reações">${ICON.plus}</button></div>
      ${option('reply', 'reply', 'Responder')}${copyable ? option('copy', 'copy', 'Copiar texto') : ''}${['text', 'image', 'video', 'gif', 'document', 'voice', 'audio'].includes(message.kind) ? option('forward', 'forward', 'Encaminhar') : ''}
      ${message.media?.mime ? option('save', 'download', 'Baixar') : ''}${message.me && message.kind === 'text' && now() - message.ts < 890 ? option('edit', 'edit', 'Editar') : ''}${message.me ? option('delete', 'trash', 'Apagar para todos', true) : ''}`, anchor, { point });
  }
  function chatMenu(chat, anchor, point) {
    target = chat;
    float(`${chat.unread || chat.marked ? option('mark-read', 'unread', 'Marcar como lida') : option('mark-unread', 'unread', 'Marcar como não lida')}${option('pin', 'pin', chat.pinned ? 'Desafixar conversa' : 'Fixar no topo')}${chat.client ? option('client', 'person', 'Abrir ficha do cliente') : ''}`, anchor, { point });
  }
  async function react(message, emoji) {
    closeLayers();
    const value = message.reactions?.me?.e === emoji ? '' : emoji, before = message.reactions;
    message.reactions = { ...before, me: { e: value, n: 'Você' } }; paintThread();
    try { merge(message.jid, [(await post('/react', { id: message.id, emoji: value })).message]); } catch (error) { message.reactions = before; window.toast(error.message); }
    paintThread();
  }
  function ask(title, text, action, work) {
    const box = dialog(`<h3>${esc(title)}</h3><p>${esc(text)}</p><footer><button type="button" class="btn secondary" data-a="close">Cancelar</button><button type="button" class="btn danger" data-ok>${esc(action)}</button></footer>`, 'small');
    box.querySelector('[data-ok]').addEventListener('click', () => { closeLayers(); work(); });
    box.querySelector('[data-ok]').focus();
  }
  function dialog(html, size = '') {
    closeLayers();
    layer = document.createElement('div'); layer.className = 'wa-layer shade'; layer.innerHTML = `<div class="wa-dialog ${size}" role="dialog" aria-modal="true">${html}</div>`;
    layer.addEventListener('pointerdown', event => { if (event.target === layer) closeLayers(); });
    root.append(layer); return layer.firstElementChild;
  }

  // ---------- Emojis ----------
  const EMOJI = {
    'Rostos': '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😋 😛 😜 🤪 🤗 🤭 🤫 🤔 🤐 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 😌 😔 😪 😴 😷 🤒 🤕 🤢 🤧 🥵 🥶 😵 🤯 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠',
    'Gestos': '👍 👎 👌 🤌 ✌️ 🤞 🤟 🤙 👈 👉 👆 👇 ☝️ ✋ 👋 🤚 🖐️ 👏 🙌 🤝 🙏 ✍️ 💪 👀 👁️ 🧠 🫶 🤦 🤷 🙋 🙆 🙅 💁 🙇 👩‍⚕️ 👨‍⚕️ 👩‍💻 👨‍💻 👶 👨‍👩‍👧',
    'Corações': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ✨ ⭐ 🌟 💫 🔥 💥 💯 🎉 🎊 🎁 🎂 🏆 🥇 🎯',
    'Trabalho': '✅ ☑️ ✔️ ❌ ⚠️ ❗ ❓ 🔔 📌 📍 📅 🗓️ ⏰ ⏳ 📞 📱 💻 🖥️ 📷 📸 🎥 🎬 🎙️ 🎧 📝 📋 📄 📁 📂 📊 📈 📉 🔗 🔍 🔒 🔑 💡 💰 💳 🧾 📦 🚀 🏥 🩺 💉 💊 🦷 🧬 🌐 ➡️ ⬅️ ⬆️ ⬇️ 🔄',
    'Dia a dia': '☀️ 🌤️ ⛅ 🌧️ ⛈️ 🌈 🌙 🌻 🌹 🌷 🌱 🌳 🐶 🐱 🐦 🦋 ☕ 🍵 🍰 🍕 🍔 🍎 🍓 🥑 🍷 🍻 🥂 🚗 ✈️ 🏠 🏢 ⚽ 🏃 🎵 🎶 🇧🇷'
  };
  function emojiPicker(anchor, pick) {
    const recent = json(RECENT, []), groups = { ...(recent.length ? { Recentes: recent.join(' ') } : {}), ...EMOJI };
    const box = float(Object.entries(groups).map(([name, list]) => `<p>${name}</p><div>${[...new Set(list.split(' '))].map(emoji => `<button type="button" data-emoji="${emoji}">${emoji}</button>`).join('')}</div>`).join(''), anchor, { kind: 'wa-emojis' });
    box.addEventListener('pointerdown', event => event.preventDefault());
    box.addEventListener('click', event => {
      const emoji = event.target.closest('[data-emoji]')?.dataset.emoji; if (!emoji) return;
      keep(RECENT, [emoji, ...recent.filter(item => item !== emoji)].slice(0, 16)); pick(emoji);
    });
  }
  function typeText(text) {
    const input = $('.wa-input'), focused = document.activeElement === input;
    input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
    if (!touch() || focused) input.focus({ preventScroll: true });
    paintComposer(); keepDraft();
  }

  // ---------- Nova conversa e encaminhar ----------
  function picker({ title, action, onPick, multiple = false, number = false }) {
    const box = dialog(`<header><h3>${title}</h3><button type="button" class="wa-icon" data-a="close" aria-label="Fechar">${ICON.x}</button></header><label class="wa-search">${ICON.search}<input type="search" placeholder="${number ? 'Nome ou número com DDD' : 'Procurar conversa'}" autocomplete="off" enterkeyhint="search"></label><div class="wa-pick"></div>${multiple ? `<footer><small></small><button type="button" class="btn" data-go disabled>${action}</button></footer>` : ''}`);
    const input = box.querySelector('input'), list = box.querySelector('.wa-pick'), chosen = new Set(); let found = [], timer = 0;
    const paintPick = () => {
      const term = plain(input.value).trim(), digits = term.replace(/\D/g, '');
      const local = sorted().filter(chat => !term || plain(`${nameOf(chat)} ${chat.client?.name || ''}`).includes(term) || (digits.length > 2 && chat.phone.includes(digits)));
      const people = [...local, ...found.filter(item => !S.chats.has(item.jid))].slice(0, 60);
      const items = people.map(item => ({ k: item.jid, h: `<button type="button" class="wa-row ${chosen.has(item.jid) ? 'picked' : ''}" data-pick="${esc(item.jid)}" ${multiple ? `aria-pressed="${chosen.has(item.jid)}"` : ''}>${avatar(item.jid, nameOf(item), item.group)}<span class="wa-row-text"><span><strong>${esc(nameOf(item))}</strong></span><span><small>${esc(item.client?.name || phoneText(item.phone) || 'Grupo')}</small></span></span></button>` }));
      if (number && digits.length >= 10 && digits.length <= 15) items.unshift({ k: 'numero', h: `<button type="button" class="wa-row" data-number="${digits}"><span class="wa-avatar t2">${ICON.newchat}</span><span class="wa-row-text"><span><strong>Conversar com ${phoneText(digits.length <= 11 ? `55${digits}` : digits)}</strong></span><span><small>Confere se o número tem WhatsApp</small></span></span></button>` });
      if (!items.length) items.push({ k: 'vazio', h: `<p class="wa-none">${number ? 'Digite o número com DDD.' : 'Nada encontrado.'}</p>` });
      patch(list, items);
      if (multiple) { box.querySelector('footer small').textContent = chosen.size ? plural(chosen.size, 'conversa escolhida', 'conversas escolhidas') : 'Escolha até 5 conversas'; box.querySelector('[data-go]').disabled = !chosen.size; }
    };
    input.addEventListener('input', () => { paintPick(); clearTimeout(timer); const term = input.value.trim(); if (term.length > 1) timer = setTimeout(async () => { found = (await get(`/search?q=${encodeURIComponent(term)}`).catch(() => ({}))).contacts || []; if (layer?.contains(box)) paintPick(); }, 250); });
    list.addEventListener('click', async event => {
      const number = event.target.closest('[data-number]'), one = event.target.closest('[data-pick]')?.dataset.pick;
      if (number) { number.disabled = true; number.classList.add('busy'); try { await startChat(number.dataset.number); } catch (error) { window.toast(error.message); number.disabled = false; number.classList.remove('busy'); } return; }
      if (!one) return;
      if (!multiple) { closeLayers(); return onPick(one); }
      if (chosen.has(one)) chosen.delete(one); else if (chosen.size < 5) chosen.add(one); else return window.toast('O WhatsApp encaminha para até 5 conversas por vez.');
      paintPick();
    });
    box.querySelector('[data-go]')?.addEventListener('click', () => { closeLayers(); onPick([...chosen]); });
    paintPick(); if (!touch()) input.focus();
  }
  async function startChat(phone) {
    const { chat } = await post('/start', { phone });
    if (!S.chats.has(chat.jid)) S.chats.set(chat.jid, chat);
    closeLayers(); open(chat.jid);
  }
  function forward(message) {
    closeViewer();
    picker({ title: 'Encaminhar para', action: 'Encaminhar', multiple: true, onPick: jids => {
      for (const jid of jids) { const client = newId(); deliver(jid, localMessage(jid, { kind: message.kind === 'audio' ? 'voice' : message.kind, text: message.text, media: message.media, forwarded: true, preview: files.get(message.id)?.url || '' }), () => post('/forward', { id: message.id, jid, client_id: client })); }
      if (jids.length === 1) open(jids[0]); else window.toast(`Encaminhando para ${jids.length} conversas.`);
    } });
  }

  // ---------- Aprovação ----------
  const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  // Publicações do cliente desta conversa, para marcar no calendário os dias que têm conteúdo.
  function postsByDay(chat) {
    const days = new Map(), digits = value => String(value || '').replace(/\D/g, '').slice(-8);
    const owner = client => { const place = String(client.remote_jid_aprovacao || client.whatsapp_aprovacao || '').trim(); return place && (chat.group ? place === chat.jid : !place.includes('@g.us') && digits(place).length === 8 && digits(place) === digits(chat.phone)); };
    const ids = new Set([chat.client?.id, ...(window.getClients?.() || []).filter(owner).map(client => client.registro_id || client.id)].filter(Boolean).map(String));
    if (ids.size) for (const item of window.getPosts?.() || []) {
      const day = String(item.data_publicacao || '').slice(0, 10);
      if (ids.has(String(item.cliente_id)) && day && window.normalizeSystemStatus(item.status) !== 'Publicado') days.set(day, [...(days.get(day) || []), item.titulo || 'Publicação']);
    }
    return days;
  }
  function openApproval() {
    const jid = S.open, reply = S.reply; if (!jid) return;
    const today = new Date(), days = postsByDay(S.chats.get(jid) || { jid, phone: jid.split('@')[0] });
    let month = new Date(today.getFullYear(), today.getMonth(), 1), picked = '';
    const box = dialog(`<header><h3>Enviar aprovação</h3><button type="button" class="wa-icon" data-a="close" aria-label="Fechar">${ICON.x}</button></header><p class="wa-approve-hint">Qual é a data da publicação?</p><div class="wa-calendar"></div><div class="wa-approve-day" aria-live="polite"></div><footer><button type="button" class="btn secondary" data-a="close">Cancelar</button><button type="button" class="btn" data-go disabled>Enviar</button></footer>`, 'approve');
    const calendar = box.querySelector('.wa-calendar'), go = box.querySelector('[data-go]');
    const paintDays = () => {
      const start = new Date(month); start.setDate(1 - start.getDay());
      const weeks = Math.ceil((month.getDay() + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7);
      const cells = Array.from({ length: weeks * 7 }, (_, index) => {
        const date = new Date(start); date.setDate(start.getDate() + index);
        const key = dateKey(date), posts = days.get(key)?.length || 0;
        if (date.getMonth() !== month.getMonth()) return '<span></span>';
        return `<button type="button" data-day="${key}" class="${key === picked ? 'on' : ''} ${key === dateKey(today) ? 'today' : ''} ${key < dateKey(today) ? 'past' : ''} ${posts ? 'has' : ''}" aria-pressed="${key === picked}" aria-label="${date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}${posts ? `, ${plural(posts, 'publicação', 'publicações')}` : ''}">${date.getDate()}</button>`;
      });
      calendar.innerHTML = `<div class="wa-month"><button type="button" class="wa-icon" data-step="-1" aria-label="Mês anterior">${ICON.back}</button><strong>${month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, letter => letter.toUpperCase())}</strong><button type="button" class="wa-icon next" data-step="1" aria-label="Próximo mês">${ICON.back}</button></div><div class="wa-days">${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(letter => `<i>${letter}</i>`).join('')}${cells.join('')}</div>`;
      const titles = days.get(picked) || [];
      box.querySelector('.wa-approve-day').innerHTML = picked ? `<b>${esc(picked.slice(8))}.${esc(picked.slice(5, 7))}</b><span>✅</span><span>❌</span><small>${titles.length ? esc(titles.join(' · ')) : new Date(`${picked}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long' })}</small>` : `<small>${days.size ? 'Os dias marcados têm publicação deste cliente.' : 'Toque no dia e depois em Enviar.'}</small>`;
      go.disabled = !picked;
    };
    const pickDay = key => { picked = key; month = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1); paintDays(); (calendar.querySelector('.on') || go).focus({ preventScroll: true }); };
    const send = () => {
      if (!picked) return;
      const date = picked, client = newId(); closeLayers();
      if (reply && S.reply === reply) { S.reply = null; paintComposer(); }
      deliver(jid, localMessage(jid, { kind: 'poll', text: `${date.slice(8)}.${date.slice(5, 7)}`, media: { options: ['✅', '❌'] }, quote: quoteFor(reply) }), () => post('/approval', { jid, date, quote: reply?.id, client_id: client }));
      if (!touch()) $('.wa-input').focus();
    };
    calendar.addEventListener('click', event => {
      const step = event.target.closest('[data-step]'), day = event.target.closest('[data-day]');
      if (step) { month = new Date(month.getFullYear(), month.getMonth() + Number(step.dataset.step), 1); paintDays(); calendar.querySelector(`[data-step="${step.dataset.step}"]`).focus({ preventScroll: true }); }
      if (day) pickDay(day.dataset.day);
    });
    // Depois de escolher, Enter envia. As setas andam pelos dias.
    box.addEventListener('keydown', event => {
      const jump = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      if (jump) { event.preventDefault(); const date = picked ? new Date(`${picked}T12:00:00`) : new Date(today); if (picked) date.setDate(date.getDate() + jump); pickDay(dateKey(date)); }
      else if (event.key === 'Enter' && picked && !event.repeat && event.target.closest('.on')) { event.preventDefault(); send(); }
    });
    go.addEventListener('click', send);
    paintDays(); (calendar.querySelector('.today') || go).focus({ preventScroll: true });
  }

  // ---------- Dados do contato ----------
  async function openInfo() {
    const jid = S.open; S.info = { jid }; paintInfo();
    try { const data = await get(`/info?jid=${encodeURIComponent(jid)}`); if (S.info?.jid === jid) { S.info = { ...data, loaded: true }; paintInfo(); } }
    catch (error) { if (S.info?.jid === jid) { S.info.error = error.message; paintInfo(); } }
  }
  function closeInfo() { if (S.info) { S.info = null; paintInfo(); } }
  function paintInfo() {
    const box = $('.wa-info'); box.hidden = !S.info; root.classList.toggle('informing', Boolean(S.info));
    if (!S.info) { box.innerHTML = ''; return; }
    const chat = S.chats.get(S.info.jid) || { jid: S.info.jid }, info = S.info, photos = (info.files || []).filter(item => item.kind !== 'document' && item.media?.thumb), docs = (info.files || []).filter(item => item.kind === 'document');
    box.innerHTML = `<header><button type="button" class="wa-icon" data-a="info-close" aria-label="Fechar">${small() ? ICON.back : ICON.x}</button><strong>${chat.group ? 'Dados do grupo' : 'Dados do contato'}</strong></header><div class="wa-info-body">
      <div class="wa-card">${avatar(chat.jid, nameOf(chat), chat.group, 'large')}<h3>${esc(nameOf(chat))}</h3>${chat.phone ? `<button type="button" class="wa-phone" data-a="copy-phone">${phoneText(chat.phone)} ${ICON.copy}</button>` : ''}
        ${chat.client ? `<button type="button" class="btn secondary" data-a="client">Abrir ficha de ${esc(chat.client.name)}</button>` : ''}${info.description ? `<p>${rich(info.description)}</p>` : ''}</div>
      ${info.error ? `<p class="wa-none">${esc(info.error)}</p>` : !info.loaded ? '<div class="wa-loading open"><i></i></div>' : `
      ${info.participants?.length ? `<h4>${plural(info.participants.length, 'participante', 'participantes')}</h4><div>${info.participants.map(item => `<button type="button" class="wa-row" data-a="open" data-jid="${esc(item.jid)}">${avatar(item.jid, item.name)}<span class="wa-row-text"><span><strong>${esc(item.name || phoneText(item.phone) || 'Participante')}</strong>${item.admin ? '<time>admin</time>' : ''}</span><span><small>${item.name ? phoneText(item.phone) : ''}</small></span></span></button>`).join('')}</div>` : ''}
      ${photos.length ? `<h4>Fotos e vídeos</h4><div class="wa-grid">${photos.map(item => `<button type="button" data-a="view" data-id="${esc(item.id)}" aria-label="Abrir"><img src="data:image/jpeg;base64,${esc(item.media.thumb)}" alt="">${item.kind === 'image' ? '' : `<i>${ICON.play}</i>`}</button>`).join('')}</div>` : ''}
      ${docs.length ? `<h4>Documentos</h4><div class="wa-docs">${docs.map(mediaHtml).join('')}</div>` : ''}${photos.length || docs.length ? '' : '<p class="wa-none">Nenhum arquivo nesta conversa ainda.</p>'}`}</div>`;
    box.querySelectorAll('[data-photo]').forEach(item => photoWatch.observe(item));
  }

  // ---------- Buscar dentro da conversa ----------
  function openFind() { S.find = { hits: [], at: 0 }; const box = $('.wa-find'); box.hidden = false; box.querySelector('input').value = ''; paintFind(); box.querySelector('input').focus(); }
  function closeFind() { if (!S.find) return; S.find = null; $('.wa-find').hidden = true; }
  function paintFind() { const { hits, at, term } = S.find; $('.wa-find small').textContent = !term ? '' : hits.length ? `${at + 1} de ${hits.length}` : 'Nada'; root.querySelectorAll('.wa-find [data-a^="find-"]:not([data-a="find-close"])').forEach(button => { button.disabled = !hits.length; }); }
  let findTimer = 0;
  function searchHere(term) {
    clearTimeout(findTimer); S.find.term = term.trim();
    findTimer = setTimeout(async () => {
      const jid = S.open, data = S.find?.term.length > 1 ? await get(`/search?jid=${encodeURIComponent(jid)}&q=${encodeURIComponent(S.find.term)}`).catch(() => null) : null;
      if (!S.find || S.open !== jid || S.find.term !== term.trim()) return;
      S.find.hits = data?.messages || []; S.find.at = 0; paintFind();
      if (S.find.hits[0]) jumpTo(S.find.hits[0].id);
    }, 300);
  }
  function stepFind(delta) { const { hits } = S.find; S.find.at = (S.find.at + delta + hits.length) % hits.length; paintFind(); jumpTo(hits[S.find.at].id); }

  // ---------- Avisos ----------
  function badge() {
    const text = S.unread > 99 ? '99+' : S.unread || '';
    document.querySelectorAll('[data-wa-badge]').forEach(node => { node.textContent = text; node.hidden = !text; });
  }
  function notify(messages) {
    if (!messages.length || json(NOTIFY, false) !== true || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (visible() && document.hasFocus()) return;
    const message = messages.at(-1), chat = S.chats.get(message.jid);
    try {
      const notice = new Notification(nameOf(chat), { body: chat?.group ? `${senderName(message)}: ${chat.last?.text || ''}` : chat?.last?.text || 'Nova mensagem', tag: message.jid, icon: '/assets/apple-touch-icon.png' });
      notice.onclick = () => { window.focus(); notice.close(); window.go('whatsapp'); open(message.jid); };
    } catch { /* alguns celulares não permitem avisos de página */ }
  }
  async function toggleNotify() {
    closeLayers();
    if (json(NOTIFY, false) === true) { keep(NOTIFY, false); return window.toast('Avisos desligados neste aparelho.'); }
    if (!('Notification' in window)) return window.toast('Este navegador não mostra avisos.');
    if (await Notification.requestPermission() !== 'granted') return window.toast('O navegador bloqueou os avisos. Libere nas permissões do site.');
    keep(NOTIFY, true); window.toast('Avisos ligados neste aparelho.');
  }

  // ---------- Montagem ----------
  const shell = () => `
    <aside class="wa-list" aria-label="Conversas">
      <header class="wa-top"><div class="wa-title" role="heading" aria-level="1">WhatsApp</div><button type="button" class="wa-icon" data-a="new" aria-label="Nova conversa" title="Nova conversa">${ICON.newchat}</button><button type="button" class="wa-icon" data-a="options" aria-label="Opções" title="Opções">${ICON.dots}</button></header>
      <label class="wa-search">${ICON.search}<input type="search" class="wa-term" placeholder="Procurar conversa ou mensagem" autocomplete="off" enterkeyhint="search"></label>
      <div class="wa-chips" role="group" aria-label="Filtro"><button type="button" data-a="filter" data-filter="todas">Todas</button><button type="button" data-a="filter" data-filter="naolidas">Não lidas <b></b></button><button type="button" data-a="filter" data-filter="clientes">Clientes</button><button type="button" data-a="filter" data-filter="grupos">Grupos</button></div>
      <div class="wa-banner" role="status" hidden></div>
      <div class="wa-rows"></div>
    </aside>
    <section class="wa-main">
      <div class="wa-welcome"><i></i><h2>WhatsApp da LEME</h2><p>Escolha uma conversa para responder por aqui.</p></div>
      <div class="wa-talk" hidden>
        <header class="wa-head"><button type="button" class="wa-icon wa-back" data-a="back" aria-label="Voltar para as conversas">${ICON.back}</button><div class="wa-person"></div><button type="button" class="wa-icon" data-a="find" aria-label="Procurar nesta conversa" title="Procurar nesta conversa">${ICON.search}</button></header>
        <div class="wa-find" hidden><label class="wa-search">${ICON.search}<input type="search" placeholder="Procurar nesta conversa" autocomplete="off" enterkeyhint="search"></label><small></small><button type="button" class="wa-icon" data-a="find-older" aria-label="Resultado anterior">${ICON.up}</button><button type="button" class="wa-icon" data-a="find-newer" aria-label="Próximo resultado">${ICON.down}</button><button type="button" class="wa-icon" data-a="find-close" aria-label="Fechar busca">${ICON.x}</button></div>
        <div class="wa-scroll" tabindex="-1"><div class="wa-stream" role="log" aria-label="Mensagens"></div></div>
        <button type="button" class="wa-bottom" data-a="bottom" aria-label="Ir para as últimas mensagens" hidden>${ICON.down}<b></b></button>
        <footer class="wa-composer"><div class="wa-context" hidden></div>
          <div class="wa-composer-line"><button type="button" class="wa-icon" data-a="emoji" aria-label="Emojis">${ICON.emoji}</button><button type="button" class="wa-icon" data-a="attach" aria-label="Anexar">${ICON.plus}</button><textarea class="wa-input" rows="1" placeholder="Mensagem" aria-label="Mensagem"></textarea><button type="button" class="wa-round go" data-a="mic" aria-label="Gravar áudio">${ICON.mic}</button><button type="button" class="wa-round go" data-a="send" aria-label="Enviar" hidden>${ICON.send}</button></div>
          <div class="wa-record" hidden></div></footer>
        <div class="wa-tray" hidden></div><div class="wa-dropzone" hidden><span>Solte para enviar</span></div>
      </div>
    </section>
    <aside class="wa-info" aria-label="Dados do contato" hidden></aside>
    <div class="wa-viewer" role="dialog" aria-modal="true" aria-label="Foto ou vídeo" tabindex="-1" hidden></div>`;

  const actions = {
    open: node => open(node.dataset.jid), goto: node => jumpTo(node.dataset.id, node.dataset.jid), back: closeChat, info: openInfo, 'info-close': closeInfo, reload: () => { thread(S.open).failed = ''; paintThread(); loadThread(S.open); },
    filter: node => { S.filter = node.dataset.filter; S.limit = 60; paintList(); $('.wa-rows').scrollTop = 0; },
    new: () => picker({ title: 'Nova conversa', number: true, onPick: jid => open(jid) }),
    options: node => float(`${option('notify', 'bell', json(NOTIFY, false) === true ? 'Desligar avisos neste aparelho' : 'Ligar avisos neste aparelho')}`, node), notify: toggleNotify,
    send: sendText, mic: startRecording, 'record-drop': () => stopRecording(false), 'record-send': () => stopRecording(true), cancel: () => { if (S.edit) $('.wa-input').value = S.drafts[S.open] || ''; S.edit = null; S.reply = null; paintComposer(); },
    bottom: () => { if (thread(S.open).detached) loadThread(S.open).then(() => { stick = true; paintThread(); }); else toBottom(true); }, jump: node => jumpTo(node.dataset.id),
    attach: node => float(`${option('pick-media', 'photo', 'Fotos e vídeos')}${touch() ? option('pick-camera', 'camera', 'Câmera') : ''}${option('pick-file', 'file', 'Documento')}${option('approval', 'approve', 'Aprovação')}`, node), approval: openApproval,
    'pick-media': () => { closeLayers(); pickFiles('image/*,video/mp4,video/quicktime'); }, 'pick-camera': () => { closeLayers(); pickFiles('image/*', { capture: true }); }, 'pick-file': () => { closeLayers(); pickFiles('', { asDocument: true }); },
    emoji: node => emojiPicker(node, typeText), 'react-more': node => { const message = target; emojiPicker(node, emoji => react(message, emoji)); }, react: node => react(target, node.dataset.e),
    'tray-close': closeTray, 'tray-pick': node => { tray.at = Number(node.dataset.at); paintTray(); }, 'tray-add': () => pickFiles(''), 'tray-drop': () => { URL.revokeObjectURL(tray.items.splice(tray.at, 1)[0].url); tray.at = Math.max(0, tray.at - 1); paintTray(); }, 'tray-send': sendTray,
    menu: node => messageMenu(messageAt(node), node), reply: () => { closeLayers(); replyTo(target); }, copy: () => { closeLayers(); copy(target.text); }, save: () => { closeLayers(); download(target.id); }, forward: () => { const message = target; closeLayers(); forward(message); },
    edit: () => { closeLayers(); keepDraft(); S.reply = null; S.edit = target; const input = $('.wa-input'); input.value = target.text; paintComposer(); input.focus(); input.setSelectionRange(input.value.length, input.value.length); },
    delete: () => { const message = target; ask('Apagar para todos?', 'A mensagem some desta conversa e do celular do contato.', 'Apagar', async () => { try { merge(message.jid, [(await post('/delete', { id: message.id })).message]); } catch (error) { window.toast(error.message); } paintThread(); pull(); }); },
    retry: node => { const message = messageAt(node); push(S.open, message); paintThread(); }, discard: node => { const message = messageAt(node), box = thread(S.open); message.done = true; box.items.delete(message.id); box.list = box.list.filter(item => item !== message); paintThread(); },
    who: node => window.toast(node.title.replace(/\n/g, ' · ')), play: node => play(node.dataset.id), speed: () => { player.speed = { 1: 1.5, 1.5: 2, 2: 1 }[player.speed]; audio.playbackRate = player.speed; paintPlayer(); },
    view: node => view(node.dataset.id), 'view-close': closeViewer, 'view-prev': () => step(-1), 'view-next': () => step(1), 'view-forward': () => forward(viewer.message), 'view-back': (node, event) => { if (event.target === node) closeViewer(); }, download: node => download(node.dataset.id),
    start: async node => { node.disabled = true; try { await startChat(node.dataset.phone); } catch (error) { window.toast(error.message); } node.disabled = false; }, close: closeLayers,
    'mark-read': () => setUnread(target, false), 'mark-unread': () => setUnread(target, true), pin: () => { const chat = target; closeLayers(); chat.pinned = !chat.pinned; paintList(); post('/pin', { jid: chat.jid, pinned: chat.pinned }).catch(error => { chat.pinned = !chat.pinned; paintList(); window.toast(error.message); }); },
    client: () => { const id = (S.info ? S.chats.get(S.info.jid) : target)?.client?.id; closeLayers(); if (id) window.openClient(id); }, 'copy-phone': () => copy(phoneText(S.chats.get(S.info.jid)?.phone)),
    find: openFind, 'find-close': closeFind, 'find-older': () => stepFind(1), 'find-newer': () => stepFind(-1)
  };
  const messageAt = node => find(node.closest('.wa-msg')?.dataset.k);
  function replyTo(message) { if (message.gone) return; S.edit = null; S.reply = message; paintComposer(); $('.wa-input').focus({ preventScroll: true }); }
  async function copy(text) { try { await navigator.clipboard.writeText(text); window.toast('Copiado.'); } catch { window.toast('Não foi possível copiar.'); } }
  function setUnread(chat, unread) {
    closeLayers(); chat.marked = unread; if (!unread) chat.unread = 0;
    if (unread && chat.jid === S.open) open('');
    mergeChats([]); paintList(); post('/read', { jid: chat.jid, unread }).catch(error => window.toast(error.message));
  }

  function build() {
    root = document.createElement('div'); root.className = 'wa'; root.innerHTML = shell();
    root.addEventListener('click', event => { const node = event.target.closest('[data-a]'); if (node && root.contains(node)) { if (swallow) { swallow = false; return; } actions[node.dataset.a]?.(node, event); } });
    const input = $('.wa-input'), scroll = $('.wa-scroll'), rows = $('.wa-rows');
    let pending = 0;
    scroll.addEventListener('scroll', () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; if (S.open) scrolled(); }); }, { passive: true });
    rows.addEventListener('scroll', () => { if (rows.scrollTop + rows.clientHeight > rows.scrollHeight - 600 && S.limit < Number(rows.dataset.total)) { S.limit += 60; paintList(); } }, { passive: true });
    input.addEventListener('input', () => { paintComposer(); clearTimeout(input.timer); input.timer = setTimeout(keepDraft, 400); });
    input.addEventListener('focus', () => { if (stick) setTimeout(() => stick && toBottom(), 250); });
    // No computador Enter envia e Shift+Enter pula linha. No celular Enter pula linha, como no aplicativo.
    const enter = send => event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touch()) { event.preventDefault(); send(); } };
    input.addEventListener('keydown', enter(sendText));
    input.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' || input.value || S.edit) return;
      const last = thread(S.open).list.filter(item => item.me && item.kind === 'text' && !item.local).at(-1);
      if (last && now() - last.ts < 890) { event.preventDefault(); target = last; actions.edit(); }
    });
    $('.wa-tray').addEventListener('keydown', event => { if (event.target.matches('textarea')) enter(sendTray)(event); });
    // O botão de enviar não rouba o foco: no celular o teclado continua aberto para a próxima mensagem.
    $('[data-a="send"]').addEventListener('pointerdown', event => event.preventDefault());
    $('.wa-term').addEventListener('input', event => {
      S.term = event.target.value; S.found = null; paintList(); clearTimeout(event.target.timer);
      const term = S.term.trim(); if (term.length < 2) { S.found = { messages: [], contacts: [] }; return paintList(); }
      event.target.timer = setTimeout(async () => { const data = await get(`/search?q=${encodeURIComponent(term)}`).catch(() => ({ messages: [], contacts: [] })); if (S.term.trim() === term) { S.found = data; paintList(); } }, 300);
    });
    $('.wa-find input').addEventListener('input', event => searchHere(event.target.value));
    $('.wa-find input').addEventListener('keydown', event => { if (event.key === 'Enter' && S.find?.hits.length) stepFind(event.shiftKey ? -1 : 1); });
    root.addEventListener('input', event => { const range = event.target.closest('[data-seek]'); if (!range) return; range.dragging = true; range.style.setProperty('--at', `${range.value / 10}%`); });
    root.addEventListener('change', event => { const range = event.target.closest('[data-seek]'); if (!range) return; range.dragging = false; if (player.id === range.dataset.seek && lengthOf()) audio.currentTime = range.value / 1000 * lengthOf(); else { range.value = 0; range.style.setProperty('--at', '0%'); play(range.dataset.seek); } });
    root.addEventListener('contextmenu', event => {
      if (touch()) { if (event.target.closest('.wa-bubble, .wa-rows .wa-row')) event.preventDefault(); return; }
      const message = event.target.closest('.wa-msg'), chat = event.target.closest('.wa-rows [data-a="open"]');
      if (window.getSelection()?.toString()) return;
      if (message && find(message.dataset.k)?.kind !== 'deleted') { event.preventDefault(); messageMenu(find(message.dataset.k), message, { x: event.clientX, y: event.clientY }); }
      else if (chat && S.chats.has(chat.dataset.jid)) { event.preventDefault(); chatMenu(S.chats.get(chat.dataset.jid), chat, { x: event.clientX, y: event.clientY }); }
    });
    scroll.addEventListener('dblclick', event => { const message = event.target.closest('.wa-msg') && !event.target.closest('button, a, input') && find(event.target.closest('.wa-msg').dataset.k); if (message && !message.local && message.kind !== 'deleted' && !touch()) { window.getSelection()?.removeAllRanges(); replyTo(message); } });
    gestures(scroll, rows);
    // Foto que chegou sem medida: a moldura assume a proporção real assim que ela carrega.
    root.addEventListener('load', event => {
      const box = event.target.closest?.('.wa-photo'), message = box && find(box.closest('.wa-msg')?.dataset.k);
      if (!message?.media || message.media.w) return;
      Object.assign(message.media, { w: event.target.naturalWidth, h: event.target.naturalHeight });
      box.style.aspectRatio = Math.min(1.9, Math.max(.62, message.media.w / message.media.h)).toFixed(3);
      if (stick) toBottom();
    }, true);
    root.addEventListener('error', event => {
      const box = event.target.closest?.('.wa-photo, .wa-sticker'), message = box && find(box.closest('.wa-msg')?.dataset.k);
      if (!message || message.broken) return;
      message.broken = true; files.delete(message.id); refreshMessage(message.id);
    }, true);
    root.addEventListener('paste', event => {
      const list = [...(event.clipboardData?.files || [])]; if (!list.length || !S.open || event.target.closest('.wa-dialog, .wa-list')) return;
      event.preventDefault(); choose(list.map((file, index) => /^image\.\w+$/.test(file.name) ? new File([file], `imagem-${index + 1}.${file.type.split('/')[1]}`, { type: file.type }) : file));
    });
    const zone = $('.wa-dropzone'), main = $('.wa-main');
    main.addEventListener('dragover', event => { if (S.open && [...(event.dataTransfer?.types || [])].includes('Files')) { event.preventDefault(); zone.hidden = false; } });
    main.addEventListener('dragleave', event => { if (!main.contains(event.relatedTarget)) zone.hidden = true; });
    main.addEventListener('drop', event => { if (!event.dataTransfer?.files?.length) return; event.preventDefault(); zone.hidden = true; choose(event.dataTransfer.files); });
    // A barra de escrever e o teclado mudam a altura da conversa: quem está no fim continua no fim.
    new ResizeObserver(() => { if (stick && S.open) toBottom(); }).observe(scroll);
    paintComposer();
  }

  // Segurar abre o menu; arrastar a mensagem para o lado responde.
  let swallow = false;
  function gestures(scroll, rows) {
    let hold = 0, start = null;
    const stop = () => { clearTimeout(hold); if (start?.node) { start.node.style.transform = ''; start.node.classList.remove('sliding'); } start = null; };
    for (const box of [scroll, rows]) {
      box.addEventListener('touchstart', event => {
        stop(); if (event.touches.length > 1 || event.target.closest('input')) return;
        const node = event.target.closest(box === rows ? '[data-a="open"]' : '.wa-msg'); if (!node) return;
        const { clientX: x, clientY: y } = event.touches[0]; start = { x, y, node: box === scroll ? node : null, dx: 0 };
        if (box === rows) loadSoon(node.dataset.jid);
        hold = setTimeout(() => {
          start = null; swallow = true; setTimeout(() => { swallow = false; }, 900); navigator.vibrate?.(12); document.activeElement?.blur?.();
          if (box === rows) chatMenu(S.chats.get(node.dataset.jid), node, { x, y }); else messageMenu(find(node.dataset.k), node, { x, y });
        }, 420);
      }, { passive: true });
      box.addEventListener('touchmove', event => {
        if (!start) return;
        const dx = event.touches[0].clientX - start.x, dy = event.touches[0].clientY - start.y;
        if (Math.abs(dx) > 8 || Math.abs(dy) > 8) clearTimeout(hold);
        if (!start.node || (!start.dx && Math.abs(dy) > Math.abs(dx))) { if (Math.abs(dy) > 8) start = null; return; }
        const message = find(start.node.dataset.k); if (!message || message.local || message.gone || message.kind === 'deleted') return;
        start.dx = Math.max(0, Math.min(72, dx)); if (start.dx > 10) { start.node.classList.add('sliding'); start.node.style.transform = `translateX(${start.dx}px)`; }
      }, { passive: true });
      box.addEventListener('touchend', () => { const node = start?.node, dx = start?.dx || 0, message = node && find(node.dataset.k); stop(); if (dx > 52 && message) { navigator.vibrate?.(8); replyTo(message); } });
      box.addEventListener('touchcancel', stop);
    }
    rows.addEventListener('pointerover', event => { const jid = event.target.closest('[data-a="open"]')?.dataset.jid; if (jid) loadSoon(jid); });
    let swipe = null; const box = $('.wa-viewer');
    box.addEventListener('touchstart', event => { swipe = event.touches.length === 1 && (window.visualViewport?.scale || 1) < 1.05 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }, { passive: true });
    box.addEventListener('touchend', event => { if (!swipe || event.target.closest('video')) return; const dx = event.changedTouches[0].clientX - swipe.x, dy = event.changedTouches[0].clientY - swipe.y; if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1); else if (dy > 90) closeViewer(); });
  }
  // Ao encostar na conversa ela já começa a carregar.
  function loadSoon(jid) { const box = thread(jid); if (!box.loaded && !box.busy) loadThread(jid); }

  document.addEventListener('keydown', event => {
    if (!root?.isConnected) return;
    if (viewer) { if (event.key === 'Escape') closeViewer(); if (event.key === 'ArrowLeft') step(-1); if (event.key === 'ArrowRight') step(1); return; }
    if (event.key === 'Tab' && layer) {
      const items = [...layer.querySelectorAll('button:not(:disabled), input')]; if (!items.length) return;
      if (!layer.contains(document.activeElement)) { event.preventDefault(); items[0].focus(); } else if (event.shiftKey ? document.activeElement === items[0] : document.activeElement === items.at(-1)) { event.preventDefault(); items.at(event.shiftKey ? -1 : 0).focus(); }
    }
    if (event.key !== 'Escape' || document.querySelector('.modal-backdrop')) return;
    if (layer) closeLayers(); else if (tray) closeTray(); else if (recorder) stopRecording(false); else if (S.edit || S.reply) actions.cancel(); else if (S.find) closeFind(); else if (S.info) closeInfo(); else if (S.open) closeChat();
  });
  document.addEventListener('visibilitychange', () => { if (visible()) { pull(); if (stick) readOpen(); } });
  window.addEventListener('focus', () => { if (visible() && stick) readOpen(); });
  window.addEventListener('online', () => {
    paintBanner(); if (!permitted()) return; pull();
    for (const [jid, box] of S.threads) for (const item of box.list) if (item.failed === 'Sem conexão.') push(jid, item);
  });
  window.addEventListener('offline', paintBanner);
  window.addEventListener('beforeunload', keepDraft);

  // No celular a altura vem da área visível, então o campo de escrever fica sempre acima do teclado.
  function fit() {
    if (!root?.isConnected) return;
    const viewport = window.visualViewport, zoomed = (viewport?.scale || 1) > 1.02, height = zoomed ? window.innerHeight : viewport?.height || window.innerHeight; // com zoom, só o teclado conta
    root.style.setProperty('--wa-height', `${Math.round(height)}px`); root.style.setProperty('--wa-shift', `${zoomed ? 0 : Math.round(viewport?.offsetTop || 0)}px`);
    root.style.setProperty('--wa-room', `${Math.max(360, Math.round(window.innerHeight - (slot.getBoundingClientRect().top + window.scrollY) - (small() ? 12 : 20)))}px`);
  }
  window.visualViewport?.addEventListener('resize', fit); window.visualViewport?.addEventListener('scroll', fit); window.addEventListener('resize', fit);

  function wake() {
    const owner = String(window.currentUser?.()?.id || '');
    if (S.owner === owner) return;
    S.owner = owner;
    const saved = json(CACHE, null);
    if (saved?.owner === owner) { Object.assign(S.photos, saved.photos); S.chats = new Map(saved.chats.map(chat => [chat.jid, chat])); S.unread = saved.chats.filter(chat => chat.unread || chat.marked).length; }
  }
  window.lemeWhatsapp = {
    allowed: permitted,
    badge: () => { const text = S.unread > 99 ? '99+' : S.unread || ''; return `<b class="wa-count" data-wa-badge ${text ? '' : 'hidden'}>${text}</b>`; },
    mounted: () => Boolean(root?.isConnected),
    // Botão voltar do celular: fecha primeiro o que está aberto por cima da conversa.
    back() {
      if (!root?.isConnected || !small()) return false;
      if (layer) closeLayers(); else if (viewer) closeViewer(); else if (tray) closeTray(); else if (recorder) stopRecording(false); else if (S.info) closeInfo(); else if (S.find) closeFind(); else return false;
      return true;
    },
    mount(place, jid = '') {
      wake(); slot = place;
      if (!root) build();
      const back = !place.contains(root);
      if (back) place.replaceChildren(root);
      fit();
      if (jid !== S.open) open(jid, { history: false, focus: false }); else if (back) { paint(); if (S.open) { stick = true; paintThread({ jump: true }); } }
      if (back) { if (S.ready) pull(); else load(); }
    },
    event(payload) {
      if (!permitted()) return;
      if (payload.connection) { S.connection = payload.connection; S.error = payload.error || ''; paintBanner(); }
      if (Number.isInteger(payload.unread) && !S.ready) { S.unread = payload.unread; badge(); }
      if (payload.seq && payload.seq !== S.seq) pull();
    },
    // Logo depois do login as conversas já ficam prontas em segundo plano.
    prepare() { if (!permitted()) return; wake(); badge(); setTimeout(() => { if (!S.ready && permitted()) load(); }, 1200); },
    clear() {
      for (const key of [CACHE, DRAFTS]) localStorage.removeItem(key);
      audio.pause(); if (recorder) stopRecording(false); root?.remove(); root = null; for (const file of files.values()) URL.revokeObjectURL(file.url); files.clear();
      Object.assign(S, { owner: '', ready: false, seq: 0, chats: new Map(), threads: new Map(), open: '', drafts: {}, photos: {}, names: {}, unread: 0, term: '', found: null, info: null, reply: null, edit: null });
    }
  };
  // O menu e a página podem ter sido desenhados antes deste arquivo chegar.
  if (window.getSessionToken?.()) { window.lemeWhatsapp.prepare(); if (document.getElementById('wa_slot')) window.mountWhatsapp(); }
})();
