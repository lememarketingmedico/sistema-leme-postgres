import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const app = readFileSync(new URL('../../app.js', import.meta.url), 'utf8');
const start = app.indexOf('function isApprovalDate(');
const end = app.indexOf('async function sendAllApprovalsForCollaborator(');

function approvalHarness() {
  const client = { id: 'client', nome_cliente: 'Cliente' };
  const person = { id: 'staff', nome: 'Colaborador' };
  const sent = [];
  const context = {
    getClients: () => [client], getCollaborators: () => [person],
    getApprovalWhatsAppDestination: () => 'grupo@g.us',
    isWhatsAppGroupJid: () => true, getClientDriveFolderUrl: () => '',
    maybeWebhook: async (type, payload) => { sent.push({type, payload}); return {ok:true}; },
    brDate: date => date, toast: () => {}, window: {confirm: () => true}
  };
  runInNewContext(app.slice(start, end), context);
  const form = (from, to) => ({
    dataset: {clientId:client.id, collaboratorId:person.id},
    elements: {approvalStart:{value:from}, approvalEnd:{value:to}},
    querySelector: () => ({disabled:false})
  });
  return { context, form, sent };
}

test('a aprovação semanal continua com o mesmo contrato', async () => {
  const {context, sent} = approvalHarness();
  await context.triggerApprovalWebhook('staff','client');
  assert.equal(sent[0].type, 'sendApproval');
  assert.equal(sent[0].payload.action, 'trigger_weekly_approval');
  assert.equal('approval_period' in sent[0].payload, false);
});

test('o envio personalizado permite atravessar o ano e selecionar um dia só', async () => {
  const {context, form, sent} = approvalHarness();
  await context.sendCustomApproval(form('2026-12-28','2027-01-08'));
  await context.sendCustomApproval(form('2027-01-08','2027-01-08'));
  assert.equal(sent[0].payload.action, 'trigger_custom_approval');
  assert.equal(sent[0].payload.approval_period.start, '2026-12-28');
  assert.equal(sent[0].payload.approval_period.end, '2027-01-08');
  assert.equal(sent[1].payload.approval_period.start, sent[1].payload.approval_period.end);
});

test('datas ausentes, inexistentes ou invertidas não acionam o webhook', async () => {
  const {context, form, sent} = approvalHarness();
  for (const [from,to] of [['','2027-01-08'],['2026-02-30','2027-01-08'],['2027-01-09','2027-01-08']]) {
    await context.sendCustomApproval(form(from,to));
  }
  assert.equal(sent.length,0);
});
