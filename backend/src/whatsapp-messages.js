// Traduz as mensagens da Evolution API para o formato leve usado pelo chat. Sem banco e sem rede.
import crypto from 'node:crypto';

const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'editedMessage', 'groupMentionedMessage', 'botInvokeMessage', 'associatedChildMessage'];
const IGNORED = new Set(['protocolMessage', 'senderKeyDistributionMessage', 'messageContextInfo', 'pollUpdateMessage', 'keepInChatMessage', 'pinInChatMessage', 'encReactionMessage', 'albumMessage', 'secretEncryptedMessage']);
const ACK = { PENDING: 0, SERVER_ACK: 1, DELIVERY_ACK: 2, READ: 3, PLAYED: 4 };
const MAX_THUMB = 24_000;

export const isGroup = jid => /@g\.us$/.test(jid || '');
export const isLid = jid => /@lid$/.test(jid || '');
export const isPerson = jid => /^\d{5,20}@s\.whatsapp\.net$/.test(jid || '');
export const isChatJid = jid => isPerson(jid) || isGroup(jid) || /^\d+@lid$/.test(jid || '');

// O WhatsApp às vezes acrescenta o aparelho ao número: 5534...:12@s.whatsapp.net
export const cleanJid = jid => String(jid || '').trim().toLowerCase().replace(/:\d+(?=@)/, '').replace(/@c\.us$/, '@s.whatsapp.net');

// Uma pessoa pode chegar pelo número ou por um código interno (@lid). As duas formas são a mesma conversa.
export function chatIdentity(key = {}) {
  const main = cleanJid(key.remoteJid), alt = cleanJid(key.remoteJidAlt);
  if (isLid(main)) return { jid: isPerson(alt) ? alt : main, lid: main };
  return { jid: main, lid: isLid(alt) ? alt : '' };
}

export function thumbToBase64(value) {
  if (!value) return '';
  let bytes;
  if (typeof value === 'string') return value.length <= MAX_THUMB * 1.4 && /^[A-Za-z0-9+/=]+$/.test(value) ? value : '';
  if (Array.isArray(value)) bytes = Buffer.from(value);
  else if (Array.isArray(value.data)) bytes = Buffer.from(value.data);
  else if (typeof value === 'object') bytes = Buffer.from(Object.values(value).filter(Number.isInteger));
  return bytes?.length && bytes.length <= MAX_THUMB ? bytes.toString('base64') : '';
}

export function unwrap(message) {
  let current = message && typeof message === 'object' ? message : {};
  for (let depth = 0; depth < 6; depth += 1) {
    const name = WRAPPERS.find(item => current[item]?.message);
    if (!name) break;
    current = { ...current[name].message, ...(name.startsWith('viewOnce') ? { __viewOnce: true } : {}) };
  }
  return current;
}

const number = value => {
  if (value && typeof value === 'object') return Number(value.low || 0) + Number(value.high || 0) * 2 ** 32;
  return Number(value || 0) || 0;
};
const contactPhone = vcard => (String(vcard || '').match(/waid=(\d+)/) || String(vcard || '').match(/TEL[^:]*:\s*([+\d][\d\s()-]+)/) || [])[1]?.replace(/\D/g, '') || '';

export function readContent(message) {
  const content = unwrap(message);
  const vote = content.pollUpdateMessage;
  // A Evolution já entrega o voto aberto, com o nome das opções. Lista vazia: a pessoa desmarcou.
  if (vote) return { kind: 'vote', text: '', target: String(vote.pollCreationMessageKey?.id || ''), options: (Array.isArray(vote.vote?.selectedOptions) ? vote.vote.selectedOptions : []).filter(item => typeof item === 'string'), context: null, media: null };
  const type = Object.keys(content).find(name => content[name] != null && !IGNORED.has(name) && name !== '__viewOnce' && !['base64', 'mediaUrl', 'speechToText'].includes(name)) || '';
  const value = content[type];
  const context = (value && typeof value === 'object' && value.contextInfo) || null;
  const media = () => ({
    mime: String(value.mimetype || ''), size: number(value.fileLength), seconds: number(value.seconds),
    w: number(value.width), h: number(value.height), thumb: thumbToBase64(value.jpegThumbnail),
    ...(content.__viewOnce || value.viewOnce ? { once: true } : {})
  });
  const result = (kind, text = '', extra = null) => ({ kind, text: String(text || ''), media: extra, context });

  switch (type) {
    case '': return content.messageContextInfo || content.protocolMessage || content.senderKeyDistributionMessage || !Object.keys(content).length ? null : result('unknown');
    case 'conversation': return result('text', value);
    case 'extendedTextMessage': {
      const link = value.matchedText || value.canonicalUrl;
      return result('text', value.text, link && value.title ? { link: String(link), title: String(value.title).slice(0, 200), description: String(value.description || '').slice(0, 300), thumb: thumbToBase64(value.jpegThumbnail) } : null);
    }
    case 'imageMessage': return result('image', value.caption, media());
    case 'videoMessage': return result(value.gifPlayback ? 'gif' : 'video', value.caption, media());
    case 'ptvMessage': return result('video', '', { ...media(), round: true });
    case 'audioMessage': return result(value.ptt ? 'voice' : 'audio', '', media());
    case 'stickerMessage': return result('sticker', '', media());
    case 'documentMessage': return result('document', value.caption, { ...media(), name: String(value.fileName || value.title || 'Documento').slice(0, 200), pages: number(value.pageCount) });
    case 'locationMessage': case 'liveLocationMessage':
      return result('location', value.name || value.address || value.caption || '', { lat: Number(value.degreesLatitude), lng: Number(value.degreesLongitude), address: String(value.address || ''), thumb: thumbToBase64(value.jpegThumbnail) });
    case 'contactMessage': return result('contact', value.displayName, { contacts: [{ name: String(value.displayName || ''), phone: contactPhone(value.vcard) }] });
    case 'contactsArrayMessage': return result('contact', value.displayName, { contacts: (value.contacts || []).slice(0, 20).map(item => ({ name: String(item.displayName || ''), phone: contactPhone(item.vcard) })) });
    case 'pollCreationMessage': case 'pollCreationMessageV2': case 'pollCreationMessageV3':
      return result('poll', value.name, { options: (value.options || []).map(item => String(item.optionName || '')) });
    case 'reactionMessage': return { kind: 'reaction', text: String(value.text || ''), target: String(value.key?.id || ''), context: null, media: null };
    case 'buttonsResponseMessage': return result('text', value.selectedDisplayText);
    case 'listResponseMessage': return result('text', value.title);
    case 'templateButtonReplyMessage': return result('text', value.selectedDisplayText);
    case 'buttonsMessage': return result('text', value.contentText);
    case 'listMessage': return result('text', [value.title, value.description].filter(Boolean).join('\n'));
    case 'interactiveMessage': return result('text', value.body?.text);
    case 'templateMessage': return result('text', value.hydratedTemplate?.hydratedContentText || value.hydratedFourRowTemplate?.hydratedContentText);
    case 'groupInviteMessage': return result('text', `Convite para o grupo ${value.groupName || ''}`.trim());
    case 'call': case 'callLogMesssage': case 'callLogMessage': return result('call', 'Ligação');
    default: return result('unknown');
  }
}

// Enquete de aprovação, igual à que a automação do N8N envia: a data e as duas respostas.
export function approvalPoll(value) {
  const [, year, month, day] = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/) || [];
  const date = new Date(`${value}T12:00:00Z`);
  if (!day || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || Number(year) < 2000) return null;
  return { name: `${day}.${month}`, selectableCount: 1, values: ['✅', '❌'] };
}

// Um voto por pessoa. O mais novo vale; o desmarcado fica com a hora para um aviso antigo não voltar.
export function applyVote(votes, who, vote) {
  const old = votes?.[who];
  if (old ? Number(old.t || 0) > vote.ts || String(old.o) === String(vote.options) : !vote.options.length) return null;
  return { ...votes, [who]: { o: vote.options, t: vote.ts, n: vote.fromMe ? 'Você' : vote.senderName } };
}

export function preview({ kind, text, media }) {
  const line = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const named = { image: 'Foto', video: 'Vídeo', gif: 'GIF', sticker: 'Figurinha', location: 'Localização', call: 'Ligação', unknown: 'Mensagem que só abre no celular' };
  if (kind === 'text') return line;
  if (kind === 'document') return line || media?.name || 'Documento';
  if (kind === 'contact') return line || 'Contato';
  if (kind === 'poll') return line || 'Enquete';
  if (kind === 'audio' || kind === 'voice') {
    const seconds = Math.round(media?.seconds || 0);
    return seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Áudio';
  }
  return line || named[kind] || '';
}

const isRead = status => status === 'READ' || status === 'PLAYED';

// Grupos não avisam a leitura por mensagem. Quem mostra é a última mensagem da lista de conversas.
export function readSignal(chat) {
  const record = chat?.lastMessage, key = record?.key || {};
  if (!record || key.fromMe === true || key.fromMe === 'true' || !isRead(record.status)) return 0;
  return number(record.messageTimestamp);
}

export function parseRecord(record) {
  const key = record?.key || {};
  const id = String(key.id || '');
  const { jid, lid } = chatIdentity(key);
  if (!id || !isChatJid(jid)) return null;
  const content = readContent(record.message);
  if (!content) return null;
  const fromMe = key.fromMe === true || key.fromMe === 'true';
  const updates = Array.isArray(record.MessageUpdate) ? record.MessageUpdate.map(item => String(item?.status || '')) : [];
  const status = [record.status, ...updates].map(item => ACK[item]).filter(Number.isInteger);
  const senderAlt = cleanJid(key.participantAlt), sender = cleanJid(key.participant || record.participant);
  const context = content.context || record.contextInfo || null;
  let quote = null;
  if (context?.stanzaId && context.quotedMessage) {
    const quoted = readContent(context.quotedMessage);
    if (quoted) quote = { id: String(context.stanzaId), sender: cleanJid(context.participant), kind: quoted.kind, text: preview(quoted).slice(0, 200), thumb: quoted.media?.thumb || '' };
  }
  const { context: _context, ...body } = content;
  // Mensagem recebida não passa por "enviada" (SERVER_ACK). Quando esse aviso aparece nela, foi editada ou apagada:
  // a editada também traz EDITED e o texto novo; a apagada fica só com ele e com o conteúdo original.
  const edits = updates.filter(item => item === 'EDITED').length;
  const notices = !fromMe && !['poll', 'unknown', 'reaction', 'vote'].includes(content.kind) ? updates.filter(item => item === 'SERVER_ACK').length : 0;
  return {
    id, jid, lid, fromMe, ...body, quote,
    sender: fromMe ? '' : isGroup(jid) ? (isPerson(senderAlt) ? senderAlt : sender) : jid,
    senderName: fromMe ? '' : String(record.pushName || '').trim().slice(0, 100),
    mentions: Array.isArray(context?.mentionedJid) ? context.mentionedJid.map(cleanJid).slice(0, 50) : [],
    forwarded: Boolean(context?.isForwarded),
    ts: number(record.messageTimestamp),
    status: fromMe ? Math.max(status.length ? Math.max(...status) : 1, 0) : 0,
    edited: edits > 0, editCount: Math.max(edits, notices),
    deleted: key.deleted === true || record.status === 'DELETED' || updates.includes('DELETED') || notices > edits,
    // Recebida e já vista em outro aparelho da LEME, como o celular.
    seen: !fromMe && updates.some(isRead),
    phone: ['ios', 'android'].includes(String(record.source || '')),
    hash: crypto.createHash('sha1').update(JSON.stringify([content.kind, content.text, content.media?.name || ''])).digest('hex').slice(0, 16)
  };
}

// A Evolution não diz claramente se foi "editada" ou "apagada para todos". Quando chega um aviso de mudança
// e o conteúdo continua igual ao que já temos, a pessoa apagou.
export function compareStored(stored, incoming) {
  const changes = {}, renewed = incoming.hash !== stored.hash;
  if (incoming.status > stored.status) changes.status = incoming.status;
  // A lista de conversas traz a mensagem resumida, sem os dados do arquivo. A completa substitui, e isso não é edição.
  const partial = stored.hash === '' || Boolean(stored.media && !stored.media.mime && incoming.media?.mime);
  if (stored.deleted) {
    // O aviso pode chegar um instante antes do texto novo. Se o texto mudou, era edição.
    if (!partial && renewed && !incoming.fromMe && incoming.edited && !incoming.deleted) Object.assign(changes, { deleted: false, hash: incoming.hash, text: incoming.text, edited: true, editCount: incoming.editCount });
  } else if (partial) {
    Object.assign(changes, { hash: incoming.hash, text: incoming.text, media: incoming.media, edited: Boolean(incoming.edited), editCount: incoming.editCount });
    if (incoming.deleted) changes.deleted = true;
  } else if (renewed) {
    Object.assign(changes, { hash: incoming.hash, text: incoming.text, edited: true, editCount: Math.max(incoming.editCount, stored.editCount + 1) });
    if (incoming.deleted && incoming.editCount > stored.editCount + 1) changes.deleted = true;
  } else if (incoming.deleted || incoming.editCount > stored.editCount) Object.assign(changes, { deleted: true, editCount: Math.max(incoming.editCount, stored.editCount) });
  return Object.keys(changes).length ? changes : null;
}

export function phoneKey(value) {
  let digits = String(value || '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  return digits.length >= 10 ? digits.slice(0, 2) + digits.slice(-8) : '';
}

// Número digitado pela equipe: aceita com ou sem 55, espaços, traços e parênteses.
export function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}
