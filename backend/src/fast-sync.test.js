import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffTable, parseStatusItems, tableVersion } from './fast-sync.js';
import { createPageAssets } from './page-assets.js';

test('a versão da lista não depende da ordem e muda com qualquer linha', () => {
  assert.equal(tableVersion({ a: '1', b: '2' }), tableVersion({ b: '2', a: '1' }));
  assert.notEqual(tableVersion({ a: '1', b: '2' }), tableVersion({ a: '1', b: '3' }));
  assert.notEqual(tableVersion({ a: '1' }), tableVersion({ a: '1', b: '2' }));
});

test('a diferença traz o que mudou, o que entrou, o que saiu e o que o navegador pediu para conferir', () => {
  const { changed, removed } = diffTable({ a: '1', b: '9', c: '3', d: '4' }, { a: '1', b: '2', d: '4', e: '5' }, ['d', 'local']);
  assert.deepEqual([...changed].sort(), ['b', 'c', 'd']);
  assert.deepEqual(removed.sort(), ['e', 'local']);
});

test('só aceita status conhecidos e o último clique vale para a mesma publicação', () => {
  assert.equal(parseStatusItems([]), null);
  assert.equal(parseStatusItems([{ registro_id: '1', status: 'Apagado' }]), null);
  assert.equal(parseStatusItems([{ status: 'Publicado' }]), null);
  assert.deepEqual(parseStatusItems([{ registro_id: '1', status: 'Publicado' }, { registro_id: '1', status: 'Concluídos' }]), [['1', 'Concluídos']]);
});

test('os arquivos da página levam a marca do conteúdo e só ela libera guardar para sempre', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const assets = createPageAssets(root), html = assets.html();
  const local = [...html.matchAll(/\s(?:src|href)="([^"]+\.(?:js|css|png|ico)[^"]*)"/g)].map(found => found[1]).filter(url => !url.startsWith('http'));
  assert.ok(local.length > 40);
  for (const url of local) assert.match(url, /[?&]h=[0-9a-f]{12}$/, url);
  const app = new URL(local.find(url => url.includes('/app.js')), 'http://x');
  assert.match(assets.cacheControl(app.pathname, app.searchParams.get('h')), /immutable/);
  assert.equal(assets.cacheControl(app.pathname, 'antiga'), 'no-cache');
  assert.equal(assets.cacheControl(app.pathname, undefined), 'no-cache');
  assert.equal(assets.cacheControl('/../fora.js', ''), 'no-cache');
});
