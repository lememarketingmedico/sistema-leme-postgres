import test from 'node:test';
import assert from 'node:assert/strict';
import { healthText, reportHealth } from './report-health.js';

const now = Date.parse('2027-01-06T12:00:00Z');
const client = extra => ({ name: 'Cliente', enabled: true, window: { start: 6, deadline: 10, end: 15 }, ready: [{ label: 'Instagram' }], missing: [], lost: [], sent: false, delivery: null, ...extra });
const kinds = (day, extra = {}, base = {}) => reportHealth({ day, now, n8nSeenAt: now, google: { state: 'connected' }, clients: [client(extra)], ...base }).map(item => item.kind).join();
const google = { label: 'Google Business', reason: 'cota zerada' };

test('tudo certo não gera aviso', () => {
  assert.equal(kinds(6), '');
  assert.equal(healthText([]), '');
});
test('Google caído ou com data para vencer avisa em qualquer dia', () => {
  assert.equal(kinds(23, {}, { google: { state: 'expired' } }), 'google');
  assert.equal(kinds(23, {}, { google: { state: 'connected', expires_at: '2026-12-30T18:00:00Z' } }), 'google_expiring');
});
test('N8N calado por mais de uma hora', () => {
  assert.equal(kinds(20, {}, { n8nSeenAt: now - 59 * 60000 }), '');
  assert.equal(kinds(20, {}, { n8nSeenAt: now - 61 * 60000 }), 'n8n');
});
test('fonte perdida avisa antes do prazo', () => {
  assert.equal(kinds(1, { lost: [google] }), 'lost');
  assert.equal(kinds(11, { lost: [google] }), '');
});
test('fonte faltando só avisa a partir do dia do relatório', () => {
  assert.equal(kinds(5, { missing: [google] }), '');
  assert.equal(kinds(6, { missing: [google] }), 'missing');
  assert.equal(kinds(16, { missing: [google], ready: [] }), '');
});
test('envio que falhou ou não saiu', () => {
  assert.equal(kinds(7, { delivery: { status: 'failed', error_message: 'x' } }), 'delivery');
  assert.equal(kinds(16), 'not_sent');
  assert.equal(kinds(23), '');
});
test('cliente já enviado ou com automático desligado não incomoda', () => {
  assert.equal(kinds(16, { sent: true, missing: [google] }), '');
  assert.equal(kinds(16, { enabled: false }), '');
});
test('texto traz o cliente e o motivo', () => {
  const text = healthText(reportHealth({ day: 7, now, n8nSeenAt: now, google: {}, clients: [client({ missing: [google] })] }));
  assert.match(text, /\*Cliente\*: Falta Google Business \(cota zerada\)\. Se não chegar, sai incompleto no dia 10\./);
});
