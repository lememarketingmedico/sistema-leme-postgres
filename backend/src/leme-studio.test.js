import test from 'node:test';
import assert from 'node:assert/strict';
import { STUDIO_MCP_TOOLS, validateStudioContract } from './leme-studio.js';

test('aceita contrato declarativo v1.0 com composições diferentes', () => {
  const contract = validateStudioContract({
    contract_version: '1.0',
    artboards: [
      { name: 'Capa', role: 'capa', width: 1080, height: 1350, composition_model_id: 'ref-capa', text_layers: [{ content: 'Título', size: 72 }] },
      { name: 'Desenvolvimento', role: 'desenvolvimento', width: 1080, height: 1350, composition_model_id: 'ref-desenvolvimento', text_layers: [{ content: 'Conteúdo', size: 42 }] }
    ]
  });
  assert.equal(contract.artboards.length, 2);
  assert.equal(contract.artboards[0].composition_model_id, 'ref-capa');
  assert.equal(contract.artboards[1].composition_model_id, 'ref-desenvolvimento');
});

test('rejeita código ou comando arbitrário', () => {
  assert.throws(() => validateStudioContract({
    contract_version: '1.0',
    artboards: [{ role: 'capa', width: 1080, height: 1350, script: 'execute qualquer coisa', text_layers: [] }]
  }), /Campo não permitido/);
});

test('rejeita dimensões fora do contrato', () => {
  assert.throws(() => validateStudioContract({
    contract_version: '1.0', artboards: [{ role: 'capa', width: 10, height: 1350, text_layers: [] }]
  }), /Dimensões inválidas/);
});

test('expõe todas as ferramentas previstas para o Studio', () => {
  const names = new Set(STUDIO_MCP_TOOLS.map(tool => tool.name));
  for (const name of [
    'search_calendar_publications', 'list_visual_identities', 'get_visual_identity', 'list_visual_references',
    'list_studio_workstations', 'enqueue_psd_jobs', 'get_psd_job_status', 'retry_psd_jobs'
  ]) assert.ok(names.has(name), `ferramenta ausente: ${name}`);
});
