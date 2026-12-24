import test from 'node:test';
import assert from 'node:assert/strict';
import { firstLevels, allowedChange, usesWhatsapp, hidePrivate } from './access.js';

test('direção vira administradora e o resto fica como equipe', () => {
  assert.deepEqual(firstLevels([{ id: 'a', cargo: 'Direção / Produção', active: true }, { id: 'b', cargo: 'Designer', active: true }]), [['a', 'admin'], ['b', 'equipe']]);
});
test('sem ninguém da direção, ninguém perde acesso', () => {
  assert.deepEqual(firstLevels([{ id: 'a', cargo: '', active: true }, { id: 'b', cargo: 'Designer', active: true }]), [['a', 'admin'], ['b', 'admin']]);
  assert.deepEqual(firstLevels([{ id: 'a', cargo: 'Sócio', active: false }, { id: 'b', cargo: 'Designer', active: true }]).filter(([, level]) => level === 'admin').length, 2);
});
test('depois da primeira vez, quem chega sem nível entra como equipe', () => {
  assert.deepEqual(firstLevels([{ id: 'a', acesso: 'admin', active: true }, { id: 'b', cargo: 'Diretor', active: true }]), [['b', 'equipe']]);
});
test('equipe só muda o próprio cadastro, sem salário nem nível', () => {
  const current = { registro_id: 'b', nome: 'Bia', cargo: 'Designer', salario: 10, acesso: 'equipe', senha_hash: 'x' };
  const auth = { colaborador_id: 'b', admin: false };
  const saved = allowedChange({ auth, current, payload: { registro_id: 'b', nome: 'Bia S.', salario: 999, acesso: 'admin', whatsapp: true, status: 'Ativo' } });
  assert.deepEqual([saved.nome, saved.salario, saved.acesso, saved.whatsapp, saved.senha_hash], ['Bia S.', 10, 'equipe', undefined, undefined]);
  assert.equal(allowedChange({ auth, current, payload: { registro_id: 'a', senha: 'nova12345' } }), null);
});
test('WhatsApp e salários', () => {
  assert.deepEqual([usesWhatsapp({ acesso: 'admin' }), usesWhatsapp({ acesso: 'equipe' }), usesWhatsapp({ acesso: 'equipe', whatsapp: true })], [true, false, true]);
  assert.deepEqual(hidePrivate({ nome: 'A', salario: 1, salario_mensal: 1 }), { nome: 'A' });
});
