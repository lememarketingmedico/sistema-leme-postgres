import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReportHtml, competitorTop3 } from './report-layout.js';

const client = { nome_cliente: 'Dra. <Teste>' };
const instagram = { views_total: 100, alcance_total: 50, interacoes_total: null };
const local_radar = {
  radar: { keyword: 'cardio', grid_size: 5, summary: { averagePosition: 5.9, top3Percent: 2, top10Percent: 100, bestPosition: 3, worstPosition: 7 } }, map: { available: false },
  competitors: [
    { name: 'Líder', averagePosition: 1.08, bestPosition: 1, worstPosition: 2, appearancesPercent: 100, top10Percent: 100, rating: 4.9, rating_count: 20 },
    { name: 'Cliente', isTarget: true, averagePosition: 5.92, bestPosition: 3, worstPosition: 7, top10Percent: 100 }
  ]
};

test('Top 3 do concorrente: usa o número salvo e não inventa zero nas análises antigas', () => {
  assert.equal(competitorTop3({ top3Percent: 40 }), 40);
  assert.equal(competitorTop3({ bestPosition: 1, worstPosition: 2, appearancesPercent: 100 }), 100);
  assert.equal(competitorTop3({ bestPosition: 4, worstPosition: 9 }), 0);
  assert.equal(competitorTop3({ bestPosition: 3, worstPosition: 5, appearancesPercent: 100 }), null);
});

test('um canal só: uma página, com logo, sem capa nem visão geral', () => {
  const html = buildReportHtml({ client, competence: '2026-11', sources: { instagram } });
  assert.equal(html.match(/<section class="page/g).length, 1);
  assert.match(html, /alt="Instagram"/);
  assert.doesNotMatch(html, /Visão geral dos canais/);
  assert.match(html, /Dra\. &lt;Teste&gt;/);
  assert.doesNotMatch(html, /<Teste>|undefined|NaN/);
});

test('completo: capa, canais presentes e visão geral; o ranking mostra Top 3 e avaliação', () => {
  const html = buildReportHtml({ client, competence: '2026-11', sources: { instagram, google_business: null, local_radar } });
  assert.equal(html.match(/<section class="page/g).length, 5);
  assert.match(html, /Neste relatório/);
  assert.match(html, /Visão geral dos canais/);
  assert.doesNotMatch(html, /Google Business/);
  assert.match(html, /Entre os 3 primeiros<\/th><th>Avaliação/);
  assert.match(html, /★<\/span> 4,9/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('sem nenhuma parte: recusa em vez de gerar PDF vazio', () => {
  assert.throws(() => buildReportHtml({ client, competence: '2026-11', sources: {} }));
});

test('Instagram: usa o dia no formato que o N8N entrega', () => {
  const views_diarias_custom = [{ label: '01/11', value: 5 }, { label: '02/11', value: 3191 }, { label: '03/11', value: 7 }];
  const html = buildReportHtml({ client, competence: '2026-11', sources: { instagram: { ...instagram, views_diarias_custom, alcance_diario_custom: views_diarias_custom.map(day => ({ ...day, end_time: '2026-11-01T07:00:00+0000' })) } } });
  assert.equal(html.match(/>02\/11<\/text><rect[^>]+fill="#fff"\/><text[^>]+>3\.191</g).length, 2);
  assert.match(html, /O melhor dia foi 02\/11, com 3\.191 visualizações/);
  assert.match(html, />01\/11<\/text>/);
});
