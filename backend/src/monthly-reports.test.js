import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenSections, reportCaption, reportDecision, reportFileName, reportWindow, sectionState, sendAllState, splitSections } from './monthly-reports.js';

const config = { enabled: true, report_day: 6, report_time: '10:00' };
const s = (...states) => Object.fromEntries(['instagram', 'google_business', 'local_radar', 'site_analytics'].map((key, i) => [key, { state: states[i], reason: 'motivo' }]));
const decide = (day, sections, extra = {}) => reportDecision({ day, time: '10:00', config: { ...config, ...extra }, sections });

test('fonte sem acesso não segura o envio', () => {
  assert.equal(decide(6, s('ready', 'not_connected', 'not_connected', 'off')), 'send');
});
test('fonte conectada que falta espera até o prazo e depois sai sem ela', () => {
  const sections = s('ready', 'failed', 'ready', 'waiting');
  assert.equal(decide(6, sections), 'waiting');
  assert.equal(decide(9, sections), 'waiting');
  assert.equal(decide(10, sections), 'send');
  assert.deepEqual(splitSections(sections).missing.map(item => item.key), ['google_business', 'site_analytics']);
});
test('cliente sem nenhum dado não recebe PDF vazio', () => {
  assert.equal(decide(12, s('not_connected', 'not_connected', 'not_connected', 'not_connected')), 'empty');
  assert.equal(decide(12, s('failed', 'not_connected', 'not_connected', 'off')), 'empty');
});
test('só envia dentro da janela e com o automático ligado', () => {
  const ready = s('ready', 'ready', 'ready', 'ready');
  assert.equal(decide(5, ready), 'out_of_window');
  assert.equal(decide(16, ready), 'out_of_window');
  assert.equal(decide(6, ready, { enabled: false }), 'off');
  assert.equal(reportDecision({ day: 6, time: '09:59', config, sections: ready }), 'out_of_window');
  assert.deepEqual(reportWindow(28), { start: 28, deadline: 28, end: 28 });
});
test('situação da fonte', () => {
  assert.equal(sectionState({ selected: false, available: true, connected: true }), 'off');
  assert.equal(sectionState({ selected: true, available: true, connected: false }), 'ready');
  assert.equal(sectionState({ selected: true, available: false, connected: false, status: 'failed' }), 'not_connected');
  assert.equal(sectionState({ selected: true, available: false, connected: true, status: 'failed' }), 'failed');
});

test('enviar todos não repete quem já recebeu nem quem ficou em dúvida', () => {
  assert.equal(sendAllState({ canSend: true, delivery: null }), 'send');
  assert.equal(sendAllState({ canSend: true, delivery: { status: 'failed', error_code: 'pdf_failed' } }), 'send');
  assert.equal(sendAllState({ canSend: true, alreadySent: true, delivery: { status: 'failed' } }), 'sent');
  assert.equal(sendAllState({ canSend: true, delivery: { status: 'processing' } }), 'busy');
  assert.equal(sendAllState({ canSend: true, delivery: { status: 'failed', error_code: 'timeout' } }), 'check');
  assert.equal(sendAllState({ canSend: false, delivery: null }), 'empty');
});

test('nome do PDF baixado não leva acento nem símbolo', () => {
  assert.equal(reportFileName('Dra. Anna Vitória / "Teste"', '2026-11'), 'Relatorio Completo - Dra Anna Vitoria Teste - 2026-11.pdf');
  assert.equal(reportFileName('', '2026-11'), 'Relatorio Completo - Cliente - 2026-11.pdf');
});

test('relatório específico: só partes conhecidas, sempre na mesma ordem', () => {
  assert.deepEqual(chosenSections('local_radar,instagram,outra'), ['instagram', 'local_radar']);
  assert.deepEqual(chosenSections(['site_analytics']), ['site_analytics']);
  assert.deepEqual(chosenSections(undefined), []);
  assert.equal(reportFileName('João', '2026-11', 'Instagram e Site'), 'Relatorio Instagram e Site - Joao - 2026-11.pdf');
});

test('legenda do WhatsApp muda entre completo e específico', () => {
  const base = { clientName: 'Dr. X', competence: '2026-11', included: [{ label: 'Instagram' }, { label: 'Local Radar' }] };
  assert.match(reportCaption(base), /Relatório mensal completo — novembro de 2026/);
  assert.match(reportCaption({ ...base, specific: true }), /^📄 \*Relatório de Instagram e Local Radar — novembro de 2026\*/);
  assert.match(reportCaption({ ...base, missing: [{ label: 'Site' }] }), /ficou de fora Site/);
});
