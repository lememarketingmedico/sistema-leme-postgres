import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInternalHtml } from './internal-report.js';
import { monthlyEvolution, radarEvolution } from './google-business-mcp.js';

const NOW = Date.parse('2026-12-23T15:00:00Z');
const point = (row, col, position) => ({ row, col, position });
const scan = (date, positions, averagePosition, extra = {}) => ({
  keyword: 'cardiologista em Araguari', grid_size: 2, radius_km: 3, center_lat: 1, center_lng: 1, created_at: new Date(`${date}T15:00:00Z`),
  summary: { averagePosition, top3Percent: 25, top10Percent: 75, notFoundPercent: 0 }, points: positions.map((value, index) => point(Math.floor(index / 2), index % 2, value)),
  competitors: [{ placeId: 'a', name: 'Cliente', isTarget: true, averagePosition, appearancesPercent: 100 }, { placeId: 'b', name: 'Rival <b>', averagePosition: 2, appearancesPercent: 90 }], ...extra
});
const analysis = { headline: 'Caiu de 4,2 para 6,1 no mapa', better: ['Avaliações: 3 para 9'], worse: ['Posição caiu'], actions: [{ what: 'Trocar a <script> categoria', why: 'É cardiologista', impact: 'alto' }], goal: { metric: 'Posição média', from: '6,1', to: '4,5' } };
const insights = Object.fromEntries(Array.from({ length: 16 }, (_, index) => { const date = new Date(Date.UTC(2025, 7 + index, 1)).toISOString().slice(0, 7); return [date, { views: 100 + index * 10, calls: index, directions: 2, website: 3 }]; }));

test('PDF interno: compara antes e agora com os números do sistema e escapa o que é texto', () => {
  const html = buildInternalHtml({
    clientName: 'Dr. Diogo', date: '23/12/2026', analysis, snapshot: { average: 4.9, total: 120, unanswered: 3 }, ratings: [{ name: 'Rival <b>', rating: 4.8, reviews: 1500 }], pending: [{ priority: 'alta', what: 'Responder 3 avaliações' }],
    evolution: {
      local_radar: radarEvolution([scan('2026-10-01', [2, 4, 5, '-'], 4.2), scan('2026-12-01', [1, 9, 12, 3], 6.1)], { keyword: 'cardiologista em Araguari' }),
      months: monthlyEvolution({ insights, reviews: [{ created_at: '2026-11-05T10:00:00Z' }], posts: [], photos: [] }, NOW),
      search_terms: { main: [{ term: 'cardio', before: 10, now: 20, change_percent: 100 }] }
    }
  });
  const clean = html.replace(/base64,[^)"]*/g, '');
  assert.ok(!/undefined|NaN|\[object|<script>|Rival <b>/.test(clean));
  for (const wanted of ['Uso interno', '01/10/2026', '01/12/2026', 'Era 4,20 em 01/10', '6,10', '▼ 1,90', 'set/26 a nov/26', '★</span> 4,8 <small>(1.500)</small>', 'antes: 10', 'Trocar a &lt;script&gt; categoria', '1 de 4', '4 de 4']) assert.ok(clean.includes(wanted), wanted);
  assert.ok(clean.indexOf('O que fazer') < clean.indexOf('O que mudou'), 'a decisão vem antes dos números');
  assert.ok(clean.includes('class="tiles"') && !clean.includes('class="map"'), 'sem a imagem do Google, sai o quadro de posições');
});

test('PDF interno: com a imagem do Google, cada posição cai no seu ponto', () => {
  const points = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([row, col]) => ({ row, col, x_percent: 25 + col * 50, y_percent: 25 + row * 50 }));
  const html = buildInternalHtml({ clientName: 'Dr. Diogo', date: '23/12/2026', analysis, map: { available: true, mime_type: 'image/png', data_base64: 'QUJD', width: 640, height: 500, points }, photo: 'https://exemplo.com/foto.png',
    evolution: { local_radar: radarEvolution([scan('2026-10-01', [2, 4, 5, '-'], 4.2), scan('2026-12-01', [1, 9, 12, null], 6.1)], { keyword: 'cardiologista em Araguari' }) } });
  assert.equal(html.match(/QUJD/g).length, 1, 'a imagem entra uma vez só');
  assert.match(html, /<g class="r11"><circle cx="86\.0" cy="201\.8"[^>]*\/><text[^>]*>12</);
  assert.match(html, /<g class="r0"><circle cx="258\.0"/);
  assert.ok(!html.includes('exemplo.com'), 'foto de fora não entra: o conversor não espera por ela');
});

test('PDF interno: sai mesmo com quase tudo indisponível', () => {
  const html = buildInternalHtml({ clientName: 'Novo', analysis: { headline: 'Começando', actions: [{ what: 'Ligar', why: '', impact: 'medio' }] }, evolution: { local_radar: { unavailable: 'sem análise' }, months: monthlyEvolution({}, NOW), search_terms: { unavailable: 'x' }, unavailable_parts: ['Insights: fora do ar'] } });
  assert.ok(!/undefined|NaN|\[object/.test(html));
  assert.ok(html.includes('Insights: fora do ar'));
});
