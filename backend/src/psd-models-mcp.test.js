import test from 'node:test';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { fillTexts, PSD_MODEL_TOOLS, renderProblem, runModelTool } from './psd-models-mcp.js';
import { safeClaudeRedirect } from './calendar-mcp.js';
import { carouselArtboard, resolveStudioTemplates } from './leme-studio.js';

const board = (name, extra = {}) => ({ name, role: 'post_unico', width: 1080, height: 1350, background: { color: '#FFFFFF' }, graphic_elements: [], photo_placeholders: [], image_layers: [],
  text_layers: [{ name, content: 'Exemplo', highlights: [{ text: 'Exemplo', color: '#000000' }], size: 60 }], ...extra });

test('só aceita o retorno oficial do Claude ou o próprio computador', () => {
  for (const url of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3118/callback', 'http://127.0.0.1:50000/callback']) assert.ok(safeClaudeRedirect(url), url);
  for (const url of ['https://claude.ai.evil.com/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback?x=1', 'http://claude.ai/api/mcp/auth_callback', 'http://localhost:1/outra', 'https://user@claude.ai/api/mcp/auth_callback', 'nada']) assert.ok(!safeClaudeRedirect(url), url);
});
test('carrossel serve para qualquer número de slides', () => {
  const map = (total, count) => Array.from({ length: count }, (_, i) => carouselArtboard(total, i, count));
  assert.deepEqual(map(4, 4), [0, 1, 2, 3]);
  assert.deepEqual(map(4, 7), [0, 1, 2, 1, 2, 1, 3]);
  assert.deepEqual(map(5, 3), [0, 1, 4]);
  assert.deepEqual(map(2, 4), [0, 1, 1, 1]);
});
test('o ChatGPT escolhe entre vários modelos e pode apontar a prancheta', async () => {
  const rows = [{ id: 'a', name: 'Pergunta', category: 'Carrossel', template: { artboards: [board('Capa'), board('Miolo'), board('Destaque'), board('Fim')] } }, { id: 'b', name: 'Lista', category: 'Carrossel', template: { artboards: [board('Capa'), board('Fim')] } }];
  const query = async () => ({ rows });
  const send = (list, id, more = {}) => resolveStudioTemplates(query, 'x', 'Carrossel', { contract_version: '1.0', artboards: list.map(name => ({ ...(id ? { composition_model_id: id } : {}), ...more[name], text_layers: [{ name, content: 'Texto novo' }] })) });
  const names = (await send(['Capa', 'Miolo', 'Destaque', 'Miolo', 'Fim'], 'a')).artboards.map(item => item.name);
  assert.deepEqual(names, ['Capa', 'Miolo', 'Destaque', 'Miolo', 'Fim']);
  assert.equal((await send(['Capa', 'Destaque', 'Fim'], 'a', { Destaque: { template_artboard: 3 } })).artboards[1].name, 'Destaque');
  await assert.rejects(send(['Capa', 'Miolo', 'Fim'], 'a', { Miolo: { template_artboard: 9 } }), /1 a 4/);
  await assert.rejects(send(['Capa', 'Miolo', 'Fim']), /composition_model_id/);
});
test('textos de teste trocam só o conteúdo e avisam nome errado', () => {
  const contract = { contract_version: '1.0', artboards: [board('Título')] };
  const filled = fillTexts(contract, [{ Título: 'Outro' }]).artboards[0].text_layers[0];
  assert.equal(filled.content, 'Outro'); assert.deepEqual(filled.highlights, []); assert.equal(filled.size, 60);
  assert.throws(() => fillTexts(contract, [{ Titulo: 'x' }]), /Existem: Título/);
  assert.match(renderProblem('STUDIO_LAYOUT {"board":0,"layer":0,"reason":"limite"}', contract), /Prancheta 1, camada “Título”: o texto não cabe/);
});
test('excluir e gravar exigem a permissão de escrita', () => {
  for (const item of PSD_MODEL_TOOLS) assert.equal(item.securitySchemes[0].scopes.includes('psd-models:write'), !item.annotations.readOnlyHint, item.name);
  assert.deepEqual(PSD_MODEL_TOOLS.filter(item => item.annotations.destructiveHint).map(item => item.name), ['delete_model', 'delete_image']);
});
test('arquivo que não serve explica o motivo', async () => {
  const bytes = Buffer.alloc(40); bytes.write('8BPS'); bytes.writeUInt16BE(1, 4); bytes.writeUInt16BE(8, 22); bytes.writeUInt16BE(4, 24);
  await assert.rejects(runModelTool('inspect', {}, { 'file.psd': bytes }), /Salve o PSD em RGB/);
});
test('lê a letra esticada no painel Caractere e a medida da etiqueta', async () => {
  const require = createRequire(import.meta.url), { createCanvas } = require('@napi-rs/canvas'), { initializeCanvas, writePsdBuffer } = require('ag-psd');
  initializeCanvas(createCanvas);
  const canvas = createCanvas(200, 60), ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(10, 5, 180, 50);
  const units = value => ({ units: 'Pixels', value });
  const layer = (name, style) => ({ name, left: 100, top: 300, canvas, text: { text: 'Oi', transform: [1, 0, 0, 1, 100, 340], style: { font: { name: 'Fiona-Regular' }, fontSize: 100, autoLeading: false, leading: 80, fillColor: { r: 255, g: 255, b: 255 }, ...style } } });
  const psd = writePsdBuffer({ width: 400, height: 500, children: [layer('Igual', { horizontalScale: 1.5, verticalScale: 1.5 }), layer('Larga', { horizontalScale: 1.5 }), layer('Normal', {}),
    { name: 'Etiqueta', left: 20, top: 20, canvas, vectorFill: { type: 'color', color: { r: 33, g: 49, b: 83 } }, vectorMask: { paths: [] },
      vectorOrigination: { keyDescriptorList: [{ keyOriginType: 1, keyOriginResolution: 72, keyOriginShapeBoundingBox: { left: units(20), top: units(21), right: units(220), bottom: units(81) } }] } }] });
  const [same, wide, normal, tag] = (await runModelTool('inspect', {}, { 'file.psd': psd })).output.artboards[0].layers;
  assert.equal(same.text.size, 150); assert.equal(same.text.line_height, 80); assert.equal(same.text.horizontal_stretch, undefined);
  assert.equal(wide.text.size, 100); assert.equal(wide.text.horizontal_stretch, 1.5);
  assert.equal(normal.text.size, 100); assert.deepEqual([normal.x, normal.y, normal.width, normal.height], [110, 305, 180, 50]);
  assert.deepEqual(tag.shape.box, [20, 21, 200, 60]);
});
