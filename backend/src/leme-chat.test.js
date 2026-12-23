import test from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion, cleanHistory, createChatTools, matchByName, redactPasswords, TOOLS } from './leme-chat.js';

const reply = body => ({ ok: true, status: 200, json: async () => body });
const message = text => ({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 10, output_tokens: 5 } });

test('senha anotada em texto livre não segue para a OpenAI', () => {
  for (const value of ['Senha: abc123', 'senha do instagram: abc123', 'Login: x\nSenha - abc123', 'a senha é abc123', 'senha abc123', 'PASSWORD=abc123', 'Senha:\nabc123']) {
    assert.ok(!redactPasswords(value).includes('abc123'), value);
  }
  assert.equal(redactPasswords('qual a senha do dr fabrício?'), 'qual a senha do dr fabrício?');
  assert.ok(!JSON.stringify(cleanHistory([{ role: 'assistant', content: '*Instagram*\nLogin: x\nSenha: abc123' }])).includes('abc123'));
});

test('encontra cliente por parte do nome, sem acento e com um erro de digitação', () => {
  const rows = ['Dr. Túlio Reis', 'Dr. Fabrício Gomes', 'Dra. Ana Lima', 'Dra. Ana Souza'].map(nome => ({ nome }));
  const names = search => matchByName(rows, search, row => row.nome).map(row => row.nome);
  assert.deepEqual(names('dr tulio'), ['Dr. Túlio Reis']);
  assert.deepEqual(names('fabricoi gomes'), ['Dr. Fabrício Gomes']);
  assert.deepEqual(names('Dra Ana'), ['Dra. Ana Lima', 'Dra. Ana Souza']);
  assert.deepEqual(names('Dra. Ana Lima'), ['Dra. Ana Lima']);
  assert.deepEqual(names('Zeca'), []);
});

test('ferramentas seguem o formato estrito e só leem', async () => {
  for (const item of TOOLS) {
    assert.equal(item.strict, true);
    assert.deepEqual(item.parameters.required, Object.keys(item.parameters.properties));
    assert.equal(item.parameters.additionalProperties, false);
  }
  const statements = [];
  const tools = createChatTools({ query: async sql => { statements.push(sql); return { rows: [] }; } })();
  for (const item of TOOLS) await tools.run(item.name, JSON.stringify({ nome: null, mes: '2026-12' }));
  assert.ok(statements.length > 5);
  for (const sql of statements) {
    assert.match(sql.trim(), /^SELECT/i);
    assert.doesNotMatch(sql, /senha_hash|SELECT \*|encrypted/i);
  }
  assert.ok((await tools.run('constructor', '{}')).erro);
});

test('a pergunta percorre consulta e resposta sem armazenar na OpenAI', async () => {
  const sent = [];
  const answers = [{ output: [{ type: 'reasoning', encrypted_content: 'x' }, { type: 'function_call', call_id: 'c1', name: 'ver_cliente', arguments: '{"nome":"Túlio"}' }] }, message('O domínio é exemplo.com.br')];
  const result = await answerQuestion({
    message: 'Qual o domínio do Dr. Túlio?', apiKey: 'k', tools: { run: async (name, args) => ({ name, args }) },
    fetchImpl: async (_url, options) => { sent.push(JSON.parse(options.body)); return reply(answers.shift()); }
  });
  assert.equal(result.answer, 'O domínio é exemplo.com.br');
  assert.equal(sent.length, 2);
  assert.ok(sent.every(body => body.store === false));
  assert.deepEqual(sent[1].input.slice(1).map(item => item.type), ['reasoning', 'function_call', 'function_call_output']);
  assert.equal(sent[1].input.at(-1).call_id, 'c1');
});

test('para de consultar no limite e explica os erros da OpenAI em português', async () => {
  let rounds = 0;
  await assert.rejects(answerQuestion({ message: 'x', apiKey: 'k', tools: { run: async () => ({}) },
    fetchImpl: async (_url, options) => { rounds += 1; const choice = JSON.parse(options.body).tool_choice; return reply({ output: choice === 'none' ? [] : [{ type: 'function_call', call_id: `c${rounds}`, name: 'listar_equipe', arguments: '{}' }] }); } }), /outra forma/);
  assert.equal(rounds, 6);
  const failing = (status, error) => answerQuestion({ message: 'x', apiKey: 'segredo', tools: {}, fetchImpl: async () => ({ ok: false, status, json: async () => ({ error }) }) });
  await assert.rejects(failing(401, { message: 'Incorrect API key provided: segredo' }), error => /OPENAI_API_KEY/.test(error.message) && !error.message.includes('segredo'));
  await assert.rejects(failing(429, { type: 'insufficient_quota' }), /sem crédito/);
  await assert.rejects(failing(404, { code: 'model_not_found' }), /OPENAI_MODEL/);
});
