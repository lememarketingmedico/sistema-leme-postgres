import test from 'node:test';
import assert from 'node:assert/strict';
import { applyVote, approvalPoll, parseRecord, compareStored, chatIdentity, phoneKey, normalizePhone, preview, readSignal, thumbToBase64 } from './whatsapp-messages.js';

const base = (message, extra = {}) => ({ key: { id: 'A1', remoteJid: '553491112222@s.whatsapp.net', fromMe: false, ...extra.key }, pushName: 'Ana', messageTimestamp: 1_800_000_000, message, ...extra.record });

test('texto simples, com citação e menção', () => {
  assert.equal(parseRecord(base({ conversation: 'Oi' })).text, 'Oi');
  const item = parseRecord(base({ extendedTextMessage: { text: 'Sim', contextInfo: { stanzaId: 'Z9', participant: '553499:3@s.whatsapp.net', quotedMessage: { imageMessage: { caption: 'Arte nova' } }, mentionedJid: ['5534@s.whatsapp.net'] } } }));
  assert.deepEqual([item.quote.id, item.quote.kind, item.quote.text, item.quote.sender], ['Z9', 'image', 'Arte nova', '553499@s.whatsapp.net']);
  assert.equal(item.mentions.length, 1);
});
test('código interno (@lid) e número são a mesma conversa', () => {
  assert.deepEqual(chatIdentity({ remoteJid: '123@lid', remoteJidAlt: '5534988887777@s.whatsapp.net' }), { jid: '5534988887777@s.whatsapp.net', lid: '123@lid' });
  assert.deepEqual(chatIdentity({ remoteJid: '5534988887777:4@s.whatsapp.net', remoteJidAlt: '123@lid' }), { jid: '5534988887777@s.whatsapp.net', lid: '123@lid' });
});
test('status, canais e avisos internos não viram conversa', () => {
  assert.equal(parseRecord(base({ conversation: 'x' }, { key: { remoteJid: 'status@broadcast' } })), null);
  assert.equal(parseRecord(base({ conversation: 'x' }, { key: { remoteJid: '1@newsletter' } })), null);
  assert.equal(parseRecord(base({ protocolMessage: { type: 0 } })), null);
  assert.equal(parseRecord(base({ senderKeyDistributionMessage: {}, messageContextInfo: {} })), null);
});
test('mídias, documento com legenda e visualização única', () => {
  const doc = parseRecord(base({ documentWithCaptionMessage: { message: { documentMessage: { fileName: 'contrato.pdf', caption: 'Segue', mimetype: 'application/pdf', fileLength: { low: 2048, high: 0 } } } } }));
  assert.deepEqual([doc.kind, doc.text, doc.media.name, doc.media.size], ['document', 'Segue', 'contrato.pdf', 2048]);
  assert.equal(parseRecord(base({ viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg' } } } })).media.once, true);
  assert.equal(preview(parseRecord(base({ audioMessage: { ptt: true, seconds: 65 } }))), '1:05');
  assert.equal(thumbToBase64({ 0: 255, 1: 216 }), Buffer.from([255, 216]).toString('base64'));
});
test('confirmação de leitura pega o maior estado', () => {
  const item = parseRecord(base({ conversation: 'x' }, { key: { fromMe: true }, record: { MessageUpdate: [{ status: 'READ' }, { status: 'DELIVERY_ACK' }] } }));
  assert.equal(item.status, 3);
  assert.equal(parseRecord(base({ conversation: 'x' }, { key: { fromMe: true } })).status, 1);
});
test('editada, apagada e aviso repetido', () => {
  const stored = { hash: 'a', status: 1, editCount: 0, deleted: false };
  assert.equal(compareStored(stored, { hash: 'a', status: 1, editCount: 0 }), null);
  assert.equal(compareStored(stored, { hash: 'b', text: 'novo', status: 1, editCount: 1 }).edited, true);
  assert.equal(compareStored(stored, { hash: 'a', status: 1, editCount: 1 }).deleted, true);
  // O texto novo pode chegar uma consulta antes do aviso: a segunda consulta não pode virar "apagada".
  const after = compareStored(stored, { hash: 'b', text: 'novo', status: 1, editCount: 0 });
  assert.equal(compareStored({ ...stored, ...after }, { hash: 'b', text: 'novo', status: 1, editCount: 1 }), null);
});
test('apagada pelo cliente: o aviso vem sem EDITED e o conteúdo fica', () => {
  const read = (message, ...updates) => parseRecord(base(message, { record: { MessageUpdate: updates.map(status => ({ status })) } }));
  const original = read({ conversation: 'Pode publicar' }), stored = { ...original };
  assert.deepEqual([original.deleted, original.editCount], [false, 0]);
  const gone = read({ conversation: 'Pode publicar' }, 'READ', 'SERVER_ACK');
  assert.deepEqual([gone.deleted, gone.text, gone.edited], [true, 'Pode publicar', false]);
  assert.deepEqual(compareStored(stored, gone), { deleted: true, editCount: 1 });
  assert.equal(compareStored({ ...stored, deleted: true, editCount: 1 }, gone), null);
  // Editada: vem com o texto novo. Depois de editada, também pode ser apagada.
  const edited = read({ conversation: 'Não publique' }, 'EDITED', 'SERVER_ACK'), changes = compareStored(stored, edited);
  assert.deepEqual([edited.deleted, changes.deleted, changes.edited, changes.text], [false, undefined, true, 'Não publique']);
  assert.equal(compareStored({ ...stored, ...changes }, edited), null);
  assert.equal(compareStored({ ...stored, ...changes }, read({ conversation: 'Não publique' }, 'EDITED', 'SERVER_ACK', 'SERVER_ACK')).deleted, true);
  assert.equal(compareStored(stored, read({ conversation: 'Não publique' }, 'EDITED', 'SERVER_ACK', 'SERVER_ACK')).deleted, true);
  // O aviso chegou antes do texto novo: volta atrás. O texto novo antes do aviso: não vira apagada.
  assert.deepEqual([compareStored({ ...stored, deleted: true, editCount: 1 }, edited).deleted, compareStored(stored, read({ conversation: 'Não publique' }, 'SERVER_ACK')).deleted], [false, undefined]);
  // Mensagem enviada passa por SERVER_ACK sempre, e enquete recebida pode ter avisos próprios.
  assert.equal(parseRecord(base({ conversation: 'x' }, { key: { fromMe: true }, record: { MessageUpdate: [{ status: 'SERVER_ACK' }] } })).deleted, false);
  assert.equal(read({ pollCreationMessage: { name: 'x', options: [] } }, 'SERVER_ACK').deleted, false);
});
test('lida em outro aparelho: conversa direta pelo aviso, grupo pela última mensagem', () => {
  const seen = (status, fromMe = false) => parseRecord(base({ conversation: 'x' }, { key: { fromMe }, record: { MessageUpdate: [{ status }] } })).seen;
  assert.deepEqual([seen('READ'), seen('PLAYED'), seen('DELIVERY_ACK'), seen('READ', true)], [true, true, false, false]);
  const chat = (status, fromMe = false) => readSignal({ lastMessage: { key: { fromMe }, status, messageTimestamp: 50 } });
  assert.deepEqual([chat('READ'), chat('DELIVERY_ACK'), chat('READ', true), readSignal({})], [50, 0, 0, 0]);
});
test('mensagem resumida da lista é completada sem virar editada', () => {
  const short = parseRecord(base({ documentMessage: { caption: 'Segue' } })), full = parseRecord(base({ documentMessage: { fileName: 'a.pdf', caption: 'Segue', mimetype: 'application/pdf' } }));
  const changes = compareStored(short, full);
  assert.deepEqual([changes.edited, changes.media.name, changes.deleted], [false, 'a.pdf', undefined]);
  assert.equal(compareStored({ ...short, ...changes }, full), null);
  assert.equal(compareStored({ ...full, hash: '' }, full).edited, false);
});
test('telefones com e sem nono dígito casam', () => {
  assert.equal(phoneKey('(34) 99111-2222'), phoneKey('553491112222@s.whatsapp.net'.split('@')[0]));
  assert.equal(normalizePhone('(34) 99111-2222'), '5534991112222');
  assert.equal(normalizePhone('123'), '');
});
test('voto na enquete aponta para ela e mostra a opção', () => {
  const vote = selectedOptions => parseRecord(base({ pollUpdateMessage: { pollCreationMessageKey: { id: 'P1' }, vote: { selectedOptions } } }));
  assert.deepEqual([vote(['✅']).kind, vote(['✅']).target, vote(['✅']).options], ['vote', 'P1', ['✅']]);
  assert.deepEqual(vote([{ type: 'Buffer' }]).options, []);
  const item = { ts: 10, options: ['✅'], senderName: 'Ana' }, first = applyVote(undefined, 'ana', item);
  assert.deepEqual(first, { ana: { o: ['✅'], t: 10, n: 'Ana' } });
  assert.equal(applyVote(first, 'ana', item), null);
  assert.equal(applyVote(first, 'ana', { ...item, ts: 5, options: ['❌'] }), null);
  assert.deepEqual(applyVote(first, 'ana', { ...item, ts: 12, options: ['❌'] }).ana.o, ['❌']);
  const removed = applyVote(first, 'ana', { ...item, ts: 13, options: [] });
  assert.deepEqual(removed.ana.o, []);
  assert.equal(applyVote(removed, 'ana', item), null);
  assert.equal(applyVote(undefined, 'ana', { ...item, options: [] }), null);
});
test('enquete de aprovação só com data que existe', () => {
  assert.deepEqual(approvalPoll('2026-12-17'), { name: '17.12', selectableCount: 1, values: ['✅', '❌'] });
  for (const value of ['', undefined, '2026-02-30', '17/12/2026', '2026-13-01']) assert.equal(approvalPoll(value), null);
});
