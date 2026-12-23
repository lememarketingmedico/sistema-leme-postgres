import test from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE_BUSINESS_TOOLS, insightPeriods, insightTotals, radarView, registerGoogleBusinessMcp, summarizeReviews } from './google-business-mcp.js';
import { originalText } from './google-business.js';

const NOW = Date.parse('2026-12-23T12:00:00Z'), KEY = { usuario: 'ana', scopes: ['google-business:read'] };

test('tradução do Google sai e o texto original fica', () => {
  assert.equal(originalText('Muito atencioso!\n\n(Translated by Google)\nVery attentive!'), 'Muito atencioso!');
  assert.equal(originalText('(Translated by Google) Great\n\n(Original)\nÓtimo'), 'Ótimo');
  assert.equal(originalText('(Translated by Google) Só isto'), 'Só isto');
  assert.equal(originalText(' Normal (com parênteses) '), 'Normal (com parênteses)');
  assert.equal(originalText(null), '');
});

test('períodos: meses completos e o período anterior do mesmo tamanho', () => {
  assert.deepEqual(insightPeriods({ months: 3 }, NOW), { current: { start: '2026-09-01', end: '2026-11-30' }, previous: { start: '2026-06-01', end: '2026-08-31' } });
  assert.deepEqual(insightPeriods({ months: 1, endMonth: '2026-03' }, NOW), { current: { start: '2026-03-01', end: '2026-03-31' }, previous: { start: '2026-02-01', end: '2026-02-28' } });
  // Mês futuro ou em andamento vira o último completo; 1º de janeiro à noite em Brasília ainda é dezembro.
  assert.equal(insightPeriods({ months: 1, endMonth: '2027-05' }, NOW).current.end, '2026-11-30');
  assert.equal(insightPeriods({ months: 1 }, Date.parse('2027-01-01T01:00:00Z')).current.end, '2026-11-30');
  assert.throws(() => insightPeriods({ endMonth: '03/2026' }, NOW), /AAAA-MM/);
});

test('resumo das avaliações: recusada conta como pendente e o tempo de resposta é a mediana', () => {
  const review = (stars, created_at, reply = null, comment = 'x') => ({ stars, created_at, comment, reply });
  const result = summarizeReviews([
    review(5, '2026-12-01T00:00:00Z', { state: 'APPROVED', updated_at: '2026-12-03T00:00:00Z' }), review(1, '2026-11-01T00:00:00Z', { state: 'REJECTED', updated_at: '2026-11-02T00:00:00Z' }), review(5, '2025-01-01T00:00:00Z', null, '')
  ], NOW);
  assert.deepEqual([result.answered, result.unanswered, result.response_rate_percent, result.median_response_days, result.new_last_90_days, result.with_text], [1, 2, 33, 2, 2, 2]);
  assert.equal(result.last_review_at, '2026-12-01T00:00:00Z');
  assert.equal(summarizeReviews([]).response_rate_percent, null);
});

test('insights somados por mês e mapa do radar em linhas', () => {
  const totals = insightTotals({ daily: [{ date: '2026-10-01', BUSINESS_IMPRESSIONS_MOBILE_MAPS: 4, CALL_CLICKS: 1 }, { date: '2026-10-02', BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: 6 }], impressions: { total: 10, mobile_maps: 4, desktop_search: 6 }, actions: { calls: 1 } });
  assert.deepEqual(totals.by_month, { '2026-10': { views: 10, calls: 1, directions: 0, website: 0 } });
  assert.deepEqual([totals.views_on_maps, totals.views_on_search], [4, 6]);
  const points = [0, 1, 2].flatMap(row => [0, 1, 2].map(col => ({ row, col, position: row === 2 ? null : row * 3 + col + 1 })));
  assert.deepEqual(radarView({ grid_size: 3, points }).map_positions.rows, ['1 | 2 | 3', '4 | 5 | 6', '- | - | -']);
});

function mount(over = {}) {
  let mounted = null; const started = [];
  const jobs = new Map(), scan = { id: 's1', client_id: 'c1', place_id: 'ChIeu', keyword: 'Dermatologista', grid_size: 3, radius_km: 3, points: [], summary: {}, created_at: new Date(NOW - 3_600_000), competitors: [{ placeId: 'ChIeu', name: 'Ana', isTarget: true, averagePosition: 2 }, { placeId: 'ChIa', name: 'A', appearancesPercent: 50, averagePosition: 1 }, { placeId: 'ChIb', name: 'B', appearancesPercent: 90, averagePosition: 3 }] };
  const people = [{ id: 'c1', name: 'Dra. Ana Sá', title: 'Dra. Ana', linked: true }, { id: 'c2', name: 'Dra. Ana Luz', title: 'Luz', linked: true }, { id: 'c3', name: 'Sem Perfil', title: '', linked: false }];
  registerGoogleBusinessMcp({
    mountMcp: options => { mounted = options; }, now: () => NOW, radarWaitMs: 0, placesKey: 'k',
    query: async (sql, params) => ({ rows: sql.includes('count(*)') ? [{ total: over.used || 0 }] : sql.includes('FROM local_radar_jobs') ? [] : sql.includes('id=$1 AND client_id=$2') ? [] : params[0] === 'c1' ? [scan] : [] }),
    google: { listClients: async () => people, clientProfile: async id => ({ ...people.find(item => item.id === id), location: 'locations/1' }), readReviews: async () => ({ average: 5, total: 1, synced_at: null, problem: null, reviews: [{ id: 'r', author: 'Maria Souza Lima', stars: 5, comment: 'Bom', created_at: '2026-12-01T00:00:00Z', reply: null }] }), ...over.google },
    radar: { config: async () => ({ keyword: 'Dermatologista', grid_size: 3, radius_km: 3 }), withRatings: async item => item, start: async input => { started.push(input); jobs.set('j1', { id: 'j1', client_id: 'c1', status: 'running', completed: 1, total: 9 }); return { id: 'j1' }; }, job: async id => jobs.get(id) || null },
    performance: async () => ({}), findPlaces: async () => []
  });
  return { call: (name, args, key = KEY) => mounted.callTool(name, args, key), mounted: () => mounted, started };
}

test('MCP: acha o cliente pelo nome e não adivinha quando há dois', async () => {
  const { call } = mount();
  assert.equal((await call('get_google_business_reviews', { client: 'dra. ana sa' })).client.id, 'c1');
  await assert.rejects(call('get_google_business_reviews', { client: 'ana' }), /Mais de um/);
  await assert.rejects(call('get_google_business_reviews', { client: 'zé' }), /não encontrado/);
  await assert.rejects(call('get_google_business_reviews', { client: 'sem perfil' }), /ainda não tem perfil/);
  await assert.rejects(call('list_google_business_clients', {}, { scopes: ['calendar:read'] }), /permissão/);
  await assert.rejects(call('constructor', { client: 'c1' }), /desconhecida/);
});

test('MCP: só o primeiro nome de quem avaliou sai do sistema', async () => {
  const result = await mount().call('get_google_business_reviews', { client: 'c1' });
  assert.equal(result.reviews[0].author, 'Maria');
  assert.ok(!JSON.stringify(result).includes('Souza'));
});

test('MCP: radar igual e recente é reaproveitado; novo respeita o limite do dia', async () => {
  const first = mount();
  assert.match((await first.call('run_local_radar', { client: 'c1', keyword: 'dermatologista' })).reused, /24 horas/);
  assert.equal(first.started.length, 0);
  const job = await first.call('run_local_radar', { client: 'c1', keyword: 'botox' });
  assert.deepEqual([job.status, job.job_id, first.started[0].keyword, first.started[0].requested_by], ['running', 'j1', 'botox', 'mcp:ana']);
  await assert.rejects(first.call('get_local_radar', { client: 'c2', job_id: 'j1' }), /não encontrada/);
  await assert.rejects(mount({ used: 20 }).call('run_local_radar', { client: 'c1', force: true }), /20 análises/);
});

test('MCP: concorrentes na ordem de quem mais aparece, sem o próprio cliente', async t => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => { urls.push(String(url)); return Response.json({ rating: 4.9, userRatingCount: 10, photos: Array(10).fill({}), reviews: [{ rating: 5, text: { text: 'Good' }, originalText: { text: 'Bom' }, authorAttribution: { displayName: 'Fulana' } }] }); });
  const result = await mount().call('compare_with_competitors', { client: 'c1', limit: 2 });
  assert.deepEqual(result.competitors.map(item => item.name), ['B', 'A']);
  assert.deepEqual([urls.length, result.client.radar.average_position, result.competitors[0].photos, result.competitors[0].featured_reviews[0].text], [3, 2, '10 ou mais', 'Bom']);
  assert.ok(!JSON.stringify(result).includes('Fulana'));
  await assert.rejects(mount().call('compare_with_competitors', { client: 'c2' }), /Rode o Local Radar/);
});

test('MCP: imagem só de endereço do Google, e uma parte com erro não derruba a análise', async t => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => { urls.push(String(url)); return new Response(Buffer.from('img'), { headers: { 'content-type': 'image/jpeg' } }); });
  const { call } = mount({ google: { readPhotos: async () => ({ total: 2, photos: [{ url: 'https://lh3.googleusercontent.com/a', category: 'LOGO' }, { url: 'https://169.254.169.254.exemplo.com/x', category: 'COVER' }] }) } });
  const photos = await call('get_google_business_photos', { client: 'c1' });
  assert.deepEqual([urls, photos.inline_images.length], [['https://lh3.googleusercontent.com/a'], 1]);
  const all = await call('analyze_google_business', { client: 'c1' });
  assert.ok(all.profile.unavailable && all.posts.unavailable && all.reviews.average === 5);
});

test('MCP: nenhuma ferramenta publica e só o radar pede confirmação', () => {
  assert.deepEqual(GOOGLE_BUSINESS_TOOLS.filter(item => !item.annotations.readOnlyHint).map(item => item.name), ['run_local_radar']);
  assert.ok(!GOOGLE_BUSINESS_TOOLS.some(item => /reply|create|delete|publish|update/.test(item.name)));
});
