import test from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE_BUSINESS_TOOLS, insightPeriods, insightTotals, monthlyEvolution, pendingActions, postProblem, radarEvolution, radarView, termsEvolution, replyProblem, registerGoogleBusinessMcp, summarizeReviews } from './google-business-mcp.js';
import { originalText } from './google-business.js';
import { buildRepliesHtml } from './report-layout.js';

const NOW = Date.parse('2026-12-23T12:00:00Z'), KEY = { usuario: 'ana', scopes: ['google-business:read', 'google-business:publish'] };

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

test('evolução do radar: só compara análises iguais, uma por dia, e mostra quem subiu', () => {
  const scan = (created_at, positions, over = {}) => ({ created_at, keyword: 'Cardiologista', grid_size: 2, radius_km: '3.20', center_lat: -18.9, center_lng: -48.2, points: positions.map((position, i) => ({ row: i >> 1, col: i % 2, position })), summary: { averagePosition: positions.filter(Boolean).reduce((a, b) => a + b, 0) / positions.filter(Boolean).length, top3Percent: 50, top10Percent: 75, notFoundPercent: positions.filter(x => !x).length * 25 }, competitors: [{ placeId: 'a', name: 'Eu', isTarget: true, averagePosition: positions[0], appearancesPercent: 100 }, ...(over.rival ? [{ placeId: 'b', name: 'Outro', averagePosition: 1, appearancesPercent: 90 }] : [])], ...over });
  const scans = [scan('2026-12-05T03:00:00Z', [2, 2, 4, 9], { rival: true }), scan('2026-10-08T18:00:00Z', [4, 4, 4, null]), scan('2026-10-08T12:00:00Z', [30, 30, 30, 30]), scan('2026-11-05T12:00:00Z', [3, 3, 4, 10]), scan('2026-12-20T12:00:00Z', [1, 1, 1, 1], { keyword: 'Arritmia' }), scan('2026-09-01T12:00:00Z', [9, 9, 9, 9], { radius_km: '7.50' })];
  const result = radarEvolution(scans, { keyword: 'cardiologista' });
  assert.deepEqual(result.analyses.map(item => item.date), ['2026-10-08', '2026-11-05', '2026-12-05']);
  assert.deepEqual(result.not_comparable.searches, { Arritmia: ['2026-12-20'], Cardiologista: ['2026-09-01'] });
  assert.deepEqual([result.first_to_last.positions_gained, result.first_to_last.not_found_points], [-0.25, -25]);
  assert.deepEqual(result.map, { points: { better: 3, worse: 0, same: 1 }, first: ['4 | 4', '4 | -'], last: ['2 | 2', '4 | 9'] });
  assert.deepEqual(result.competitors.map(item => [item.name, item.first?.average_position ?? null, item.last.average_position]), [['Eu', 4, 2], ['Outro', null, 1]]);
  assert.equal(radarEvolution(scans, { keyword: 'cardiologista', limit: 2 }).analyses.length, 2);
  assert.match(radarEvolution(scans.slice(0, 1), {}).note, /Só há uma/);
  assert.ok(radarEvolution([], {}).unavailable);
});

test('evolução por mês: período igual, ano passado e meses sem medição fora da conta', () => {
  const insights = {}; for (const [month, views] of [['2025-07', 0], ['2025-09', 100], ['2025-10', 100], ['2025-11', 100], ['2026-06', 50], ['2026-07', 50], ['2026-08', 50], ['2026-09', 60], ['2026-10', 60], ['2026-11', 60]]) insights[month] = { views, calls: 1, directions: 0, website: 0 };
  const result = monthlyEvolution({ insights, reviews: [{ created_at: '2025-08-02T00:00:00Z', reply: null }, { created_at: '2026-11-02T00:00:00Z', reply: { state: 'APPROVED', updated_at: '2026-12-20T00:00:00Z' } }], posts: [{ created_at: '2026-12-22T00:00:00Z' }], photos: null }, NOW);
  assert.deepEqual(result.by_month[0], { month: '2025-08', new_reviews: 1, replies: 0, posts: 0 });
  assert.deepEqual(result.by_month.at(-1), { month: '2026-12', in_progress: true, new_reviews: 0, replies: 1, posts: 1 });
  assert.deepEqual([result.last_3_months.views, result.previous_3_months.change_percent.views, result.same_months_last_year.change_percent.views], [180, 20, -40]);
  const young = monthlyEvolution({ insights: { '2026-09': { views: 5, calls: 0, directions: 0, website: 0 } } }, NOW);
  assert.equal(young.by_month[0].month, '2026-09'); assert.ok(young.previous_3_months.unavailable);
  assert.deepEqual(monthlyEvolution({}, NOW).by_month, []);
});

test('evolução dos termos: abaixo do mínimo do Google não vira conta', () => {
  const result = termsEvolution([{ keyword: 'Cardiologista', value: 30 }, { keyword: 'check up', value: null, threshold: 15 }], [{ keyword: 'cardiologista', value: 20 }, { keyword: 'arritmia', value: 40 }]);
  assert.deepEqual(result.main, [{ term: 'Cardiologista', before: 20, now: 30, change_percent: 50 }, { term: 'check up', before: 'não apareceu', now: 'menos de 15' }]);
  assert.deepEqual(result.disappeared, [{ term: 'arritmia', before: 40, now: 'não apareceu' }]);
});

test('MCP: evolução não roda análise nova, e uma parte com erro não derruba o resto', async () => {
  const { call, started } = mount({ google: { readPosts: async () => { throw new Error('fora do ar'); }, readPhotos: async () => ({ photos: [], total: 0 }) } });
  const result = await call('get_google_business_evolution', { client: 'c1' }, { usuario: 'ana', scopes: ['google-business:read'] });
  assert.equal(started.length, 0);
  assert.equal(result.local_radar.analyses_compared, 1);
  assert.ok(result.unavailable_parts.includes('Postagens: fora do ar'));
});

function mount(over = {}) {
  let mounted = null; const started = [], saved = [], pages = [], sent = [], store = new Map(), drafts = [], approvals = new Map();
  const jobs = new Map(), scan = { id: 's1', client_id: 'c1', place_id: 'ChIeu', keyword: 'Dermatologista', grid_size: 3, radius_km: 3, points: [], summary: {}, created_at: new Date(NOW - 3_600_000), competitors: [{ placeId: 'ChIeu', name: 'Ana', isTarget: true, averagePosition: 2 }, { placeId: 'ChIa', name: 'A', appearancesPercent: 50, averagePosition: 1 }, { placeId: 'ChIb', name: 'B', appearancesPercent: 90, averagePosition: 3 }] };
  const people = [{ id: 'c1', name: 'Dra. Ana Sá', title: 'Dra. Ana', linked: true }, { id: 'c2', name: 'Dra. Ana Luz', title: 'Luz', linked: true }, { id: 'c3', name: 'Sem Perfil', title: '', linked: false }];
  registerGoogleBusinessMcp({
    mountMcp: options => { mounted = options; }, now: () => NOW, radarWaitMs: 0, placesKey: 'k',
    query: async (sql, params) => ({ rows: sql.includes('count(*)') ? [{ total: over.used || 0 }] : sql.includes('FROM local_radar_jobs') ? [] : sql.includes('id=$1 AND client_id=$2') ? [] : params[0] === 'c1' ? [scan] : [] }),
    google: { listClients: async () => people, clientProfile: async id => ({ ...people.find(item => item.id === id), location: 'locations/1' }), readReviews: async () => ({ average: 5, total: 1, synced_at: null, problem: null, reviews: [{ id: 'r', author: 'Maria Souza Lima', stars: 5, comment: 'Bom', created_at: '2026-12-01T00:00:00Z', reply: null }] }), saveDocument: async (client, name, file, who) => { saved.push([client.id, name, String(file), who]); return { path: '/google-business-pdf/x.pdf', days: 30 }; }, saveSuggestions: async (client, items) => { saved.push(items.map(item => [item.id, item.reply])); for (const item of items) store.set(item.id, { id: item.id, text: item.reply, number: store.get(item.id)?.number || null }); },
      readSuggestions: async () => [...store.values()], numberSuggestions: async (client, ids) => ids.forEach(id => { store.get(id).number = Math.max(0, ...[...store.values()].map(item => item.number || 0)) + 1; }),
      publishReply: async (client, id, comment, who) => { sent.push([client.id, id, comment, who]); if (over.fail?.[id]) throw over.fail[id]; return { review: { reply: { comment, state: 'PENDING' } } }; },
      savePostDrafts: async (client, forms) => forms.map((form, index) => { drafts.push({ id: `d${index + 1}`, number: index + 1, form }); return { id: `d${index + 1}`, number: index + 1 }; }), readPostDrafts: async () => drafts,
      publishPostDraft: async (client, id, changes) => { sent.push([client.id, id, changes]); return { state: changes.schedule_at ? 'SCHEDULED' : 'PROCESSING' }; },
      openApproval: async (client, kind) => { const id = `lista-${approvals.size + 1}`; approvals.set(id, { client_id: client.id, kind }); return id; }, findApproval: async id => approvals.get(id) || null, ...over.google },
    renderPdf: async html => { pages.push(html); if (over.pdf) throw new Error(over.pdf); return Buffer.from('%PDF-'); },
    radar: { config: async () => ({ keyword: 'Dermatologista', grid_size: 3, radius_km: 3 }), withRatings: async item => item, start: async input => { started.push(input); jobs.set('j1', { id: 'j1', client_id: 'c1', status: 'running', completed: 1, total: 9 }); return { id: 'j1' }; }, job: async id => jobs.get(id) || null },
    performance: async () => ({}), findPlaces: async () => []
  });
  return { call: (name, args, key = KEY) => mounted.callTool(name, args, key), mounted: () => mounted, started, saved, pages, sent, store };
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

test('MCP: só duas ferramentas publicam, e as da lista ficam escondidas do modelo', () => {
  assert.deepEqual(GOOGLE_BUSINESS_TOOLS.filter(item => item.annotations.destructiveHint).map(item => item.name), ['publish_approved', 'approval_publish']);
  assert.deepEqual(GOOGLE_BUSINESS_TOOLS.filter(item => item._meta?.ui?.visibility).map(item => [item.name, item._meta.ui.visibility]), [['approval_items', ['app']], ['approval_publish', ['app']]]);
  assert.ok(GOOGLE_BUSINESS_TOOLS.filter(item => item.annotations.destructiveHint).every(item => !item.annotations.readOnlyHint && item.securitySchemes[0].scopes.includes('google-business:publish')));
});

const three = [{ id: 'a', author: 'Ana Reis', stars: 5, comment: 'Bom', created_at: '2026-12-03T00:00:00Z', reply: null }, { id: 'b', author: 'Beto Luz', stars: 1, comment: 'Ruim', created_at: '2026-12-01T00:00:00Z', reply: null }, { id: 'c', author: 'Caio Sá', stars: 5, comment: '', created_at: '2026-12-02T00:00:00Z', reply: null }];
const withThree = (over = {}) => { const reviews = structuredClone(three); return mount({ ...over, google: { readReviews: async () => ({ average: 4, total: 3, unanswered: reviews.filter(item => !item.reply).length, problem: over.problem || null, reviews }) } }); };
const suggest = box => box.call('save_reply_suggestions', { client: 'c1', suggestions: three.map(item => ({ review_id: item.id, reply: `Obrigada, ${item.id}!` })) });

test('aprovação: sem a permissão nova nada abre nem publica, e o ChatGPT sabe que precisa reconectar', async () => {
  const t = withThree(), old = { usuario: 'ana', scopes: ['google-business:read'] };
  await suggest(t);
  for (const [name, args] of [['open_reply_approval', { client: 'c1' }], ['publish_approved', { client: 'c1', kind: 'replies', numbers: [1] }], ['approval_publish', { approval: 'x', items: [{ id: 'a', text: 'x' }] }]])
    await assert.rejects(t.call(name, args, old), error => error.needsScope && /reconecte/.test(error.message));
  assert.deepEqual(t.sent, []);
});

test('lista: críticas primeiro, número fixo, marcações do cliente e código só no _meta', async () => {
  const t = withThree(); assert.equal((await suggest(t)).still_without_suggestion, 0);
  const list = await t.call('open_reply_approval', { client: 'c1', rejected_numbers: [1] });
  assert.deepEqual(list.items.map(item => [item.number, item.name]), [[1, 'Beto'], [2, 'Ana'], [3, 'Caio']]);
  assert.deepEqual(list.already_marked, [2, 3]);
  const { _meta, ...visible } = list;
  assert.ok(_meta.approval && !JSON.stringify(visible).includes(_meta.approval) && !JSON.stringify(list).includes('Reis'));
  // Reescrever a sugestão não muda o número que o cliente já viu.
  await t.call('save_reply_suggestions', { client: 'c1', suggestions: [{ review_id: 'a', reply: 'Outra' }] });
  assert.equal(t.store.get('a').number, 2);
});

test('lista: publica o texto da tela, não repete respondida e continua depois de um erro', async () => {
  const t = withThree({ fail: { b: Object.assign(new Error('recusado'), { googleStatus: 400 }) } }); await suggest(t);
  const { _meta: { approval } } = await t.call('open_reply_approval', { client: 'c1' });
  const answer = await t.call('approval_publish', { approval, items: [{ id: 'b', text: 'Sentimos muito' }, { id: 'a', text: 'Texto mudado' }, { id: 'c', text: 'Que bom que a consulta ajudou' }, { id: 'zzz', text: 'x' }] });
  assert.deepEqual(answer.results.map(item => [item.id, item.ok]), [['b', false], ['a', true], ['c', false], ['zzz', false]]);
  assert.match(answer.results[2].message, /sigilo/);
  assert.deepEqual(t.sent.at(-1), ['c1', 'a', 'Texto mudado', 'ana pelo ChatGPT']);
  assert.match((await t.call('approval_publish', { approval, items: [{ id: 'a', text: 'De novo' }] })).results[0].message, /Já está respondida/);
  assert.equal(t.sent.length, 2);
  await assert.rejects(t.call('approval_publish', { approval: 'inventado', items: [{ id: 'a', text: 'x' }] }), /venceu/);
});

test('publicar para quando o Google bloqueia a conta ou não entrega as avaliações', async () => {
  const quota = withThree({ fail: { b: Object.assign(new Error('limite'), { googleStatus: 429, googleKind: 'quota' }) } }); await suggest(quota);
  await quota.call('open_reply_approval', { client: 'c1' });
  const answer = await quota.call('publish_approved', { client: 'c1', kind: 'replies', numbers: [1, 2, 3] });
  assert.deepEqual([answer.published, answer.pending, quota.sent.length], [0, 3, 1]); assert.match(answer.stopped, /limite/);
  const stale = withThree({ problem: { message: 'fora do ar' } }); stale.store.set('a', { id: 'a', text: 'Obrigada', number: 1 });
  await assert.rejects(stale.call('publish_approved', { client: 'c1', kind: 'replies', numbers: [1] }), /Nada foi publicado/);
  assert.deepEqual(stale.sent, []);
});

test('pelo chat: só número que existe, e um errado cancela tudo', async () => {
  const t = withThree(); await suggest(t); await t.call('open_reply_approval', { client: 'c1' });
  await assert.rejects(t.call('publish_approved', { client: 'c1', kind: 'replies', numbers: [2, 9] }), /esperando aprovação: 9/);
  await assert.rejects(t.call('publish_approved', { client: 'c1', kind: 'replies', numbers: [] }), /números/);
  assert.deepEqual(t.sent, []);
  assert.equal((await t.call('publish_approved', { client: 'c1', kind: 'replies', numbers: [2] })).published, 1);
  assert.equal(t.sent[0][1], 'a');
});

test('postagens: guarda, abre, agenda e recusa telefone, hashtag e agência', async () => {
  const t = mount(), send = posts => t.call('save_post_suggestions', { client: 'c1', posts });
  await assert.rejects(send([{ text: 'Bom' }, { text: 'Ligue (34) 99999-1111' }]), /Postagem 2.*telefone/s);
  await assert.rejects(send([{ text: 'x', button: 'BOOK' }]), /Link do botão/);
  assert.match(postProblem('Veja #saude'), /hashtag/); assert.match(postProblem('A Leme fez'), /agência/); assert.equal(postProblem('Entre 2025 e 2026, 30 minutos por dia.'), '');
  await send([{ text: 'Cuide do coração.', schedule_at: '2026-12-30T09:00' }]);
  const list = await t.call('open_post_approval', { client: 'c1' });
  assert.deepEqual([list._meta.kind, list._meta.items[0].schedule_at], ['posts', '2026-12-30T09:00']);
  const answer = await t.call('approval_publish', { approval: list._meta.approval, items: [{ id: 'd1', text: 'Cuide bem.', schedule_at: '2026-12-31T09:00' }] });
  assert.equal(answer.results[0].message, 'Agendada no Google.');
  assert.deepEqual(t.sent[0], ['c1', 'd1', { summary: 'Cuide bem.', schedule_at: '2026-12-31T09:00' }]);
});

test('pendências: ordem de prioridade e só o que falta de verdade', () => {
  const ago = days => new Date(NOW - days * 86_400_000).toISOString(), review = (stars, reply = null) => ({ stars, created_at: ago(5), reply });
  const list = pendingActions({
    reviews: [review(1), review(5), review(5, { state: 'APPROVED' })], posts: [{ state: 'LIVE', created_at: ago(30) }], photos: Array.from({ length: 12 }, () => ({ created_at: ago(5) })),
    profile: [{ label: 'Descrição', done: false, tip: 'x' }, { label: 'Telefone', done: false, tip: 'y' }, { label: 'Site', done: true }, { label: 'Avaliações respondidas', done: false }], radarAt: null
  }, NOW);
  assert.deepEqual(list.map(item => [item.priority, item.area]), [['alta', 'Avaliações'], ['alta', 'Perfil'], ['media', 'Avaliações'], ['media', 'Postagens'], ['media', 'Perfil'], ['baixa', 'Local Radar']]);
  // Parte que não carregou não vira pendência, e postagem agendada conta.
  assert.deepEqual(pendingActions({ posts: [{ state: 'SCHEDULED' }] }, NOW), []);
  assert.match(pendingActions({ posts: [] }, NOW)[0].what, /primeira postagem/);
});

test('sugestão: recusa agência, sigilo, link e telefone; aceita agradecimento', () => {
  assert.match(replyProblem('A Leme agradece'), /agência/);
  assert.match(replyProblem('Que bom que a consulta foi boa'), /sigilo/);
  assert.match(replyProblem('Ligue 99999-1111'), /telefone/);
  assert.equal(replyProblem('Muito obrigada pelo carinho e pela confiança! Ficamos felizes.'), '');
});

test('PDF de respostas: usa o texto do sistema, guarda a sugestão e recusa tudo se uma estiver errada', async () => {
  const ok = mount(), send = (box, suggestions) => box.call('create_reply_suggestions_pdf', { client: 'c1', suggestions });
  const result = await send(ok, [{ review_id: 'r', reply: 'Muito obrigada, Maria!' }]);
  assert.match(result.download_url, /^https:\/\/[^/]+\/google-business-pdf\/x\.pdf$/);
  assert.equal(ok.saved[1][1], 'Respostas Google - Dra. Ana Sá - 23-12-2026.pdf');
  assert.deepEqual(ok.saved[0], [['r', 'Muito obrigada, Maria!']]);
  assert.ok(ok.pages[0].includes('Bom') && ok.pages[0].includes('Muito obrigada, Maria!'));
  const wrong = mount();
  await assert.rejects(send(wrong, [{ review_id: 'r', reply: 'Obrigada!' }, { review_id: 'outro', reply: 'Oi' }]), /outro: avaliação não encontrada/);
  await assert.rejects(send(wrong, [{ review_id: 'r', reply: ' ' }]), /Escreva a resposta/);
  await assert.rejects(send(wrong, []), /1 a 40/);
  assert.deepEqual([wrong.saved, wrong.pages], [[], []]);
  const down = mount({ pdf: 'O N8N não respondeu' });
  await assert.rejects(send(down, [{ review_id: 'r', reply: 'Obrigada!' }]), /N8N/);
  // O texto fica guardado para tentar o PDF de novo; o arquivo, não.
  assert.equal(down.saved.length, 1);
});

test('PDF de respostas: críticas primeiro, numeração seguida e nada vira código', () => {
  const html = buildRepliesHtml({ clientName: 'A&B', items: [{ author: 'Zé', stars: 5, text: '<script>x</script>', reply: 'Obrigado' }, { author: 'Bia', stars: 2, text: '', reply: 'Lamentamos' }] });
  assert.ok(html.indexOf('Bia') < html.indexOf('Zé') && html.includes('A&amp;B') && !html.includes('<script>'));
  assert.deepEqual([...html.matchAll(/class="n">(\d+)</g)].map(item => item[1]), ['1', '2']);
});

test('MCP: o PDF interno sai com a leitura enviada e não aceita análise vazia', async () => {
  const { call, pages } = mount({ google: { readProfile: async () => ({ profile: { available: false, reason: 'fora do ar' } }), readPosts: async () => ({ posts: [] }), readPhotos: async () => ({ photos: [], total: 0 }), saveDocument: async (_client, name) => ({ path: '/google-business-pdf/x.pdf', days: 30, name }) } });
  const result = await call('create_internal_analysis_pdf', { client: 'c1', headline: 'Subiu no mapa', actions: [{ what: 'Postar toda semana', why: 'Há 40 dias sem postagem', impact: 'alto' }] });
  assert.match(result.file_name, /^INTERNO - Google Business - Dra. Ana Sá/);
  assert.equal(result.internal_only, true);
  assert.ok(pages[0].includes('Uso interno') && pages[0].includes('Postar toda semana') && !/undefined|NaN/.test(pages[0]));
  await assert.rejects(call('create_internal_analysis_pdf', { client: 'c1', headline: 'x', actions: [] }), /pelo menos uma ação/);
  await assert.rejects(call('create_internal_analysis_pdf', { client: 'c1', headline: 'x'.repeat(200), better: ['ok', 'y'.repeat(95)], actions: [{ what: 'z'.repeat(80), why: '', impact: 'alto' }] }), error => /headline: 200 letras/.test(error.message) && /better 2: 95/.test(error.message) && /actions 1, what: 80/.test(error.message));
});
