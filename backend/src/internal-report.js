// PDF interno da LEME com a análise do Google Business. Não vai para o cliente, e por isso não
// se parece com os relatórios dele: papel branco, preto e marca-texto, decisão antes de explicação.
// Todos os números vêm do sistema. O ChatGPT escreve só a leitura: resumo, o que mudou, ações e meta.
import { FONT, LOGO, esc, has, num } from './report-layout.js';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthName = value => `${MONTHS[Number(String(value).slice(5, 7)) - 1]}/${String(value).slice(2, 4)}`;
const dayName = value => String(value || '').slice(0, 10).split('-').reverse().join('/');
const range = value => String(value || '').split(' a ').map(monthName).join(' a ');
const decimal = (value, digits = 1) => has(value) ? Number(value).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
const percent = value => has(value) ? `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—';
const list = value => Array.isArray(value) ? value : [];

// difference > 0 é melhora. Sem diferença conhecida, não há seta.
function change(difference, label) {
  if (!has(difference)) return '<em class="flat">—</em>';
  if (!Number(difference)) return '<em class="flat">igual</em>';
  return `<em class="${difference > 0 ? 'up' : 'down'}">${difference > 0 ? '▲' : '▼'} ${label}</em>`;
}

function spark(values, { lowerIsBetter = false } = {}) {
  const points = values.map((value, index) => ({ value, index })).filter(point => has(point.value));
  if (points.length < 2) return '';
  const width = 118, height = 24, low = Math.min(...points.map(point => point.value)), high = Math.max(...points.map(point => point.value)), span = high - low || 1;
  const x = index => 4 + index * (width - 8) / (values.length - 1 || 1);
  const y = value => { const ratio = (value - low) / span; return 4 + (height - 8) * (lowerIsBetter ? ratio : 1 - ratio); };
  const last = points.at(-1);
  return `<svg class="spark" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><polyline points="${points.map(point => `${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ')}"/><circle cx="${x(last.index).toFixed(1)}" cy="${y(last.value).toFixed(1)}" r="3"/></svg>`;
}

function searchScore(months) {
  const recent = months.last_3_months, before = months.previous_3_months, year = months.same_months_last_year;
  if (!recent || recent.unavailable) return '';
  const full = list(months.by_month).filter(item => !item.in_progress);
  const labels = { views: 'Vezes que o perfil apareceu', calls: 'Ligações', directions: 'Rotas', website: 'Visitas ao site', new_reviews: 'Avaliações novas' };
  const rows = Object.entries(labels).filter(([key]) => has(recent[key])).map(([key, label]) => {
    const versus = other => other && !other.unavailable && has(other[key]) ? change(recent[key] - other[key], has(other.change_percent?.[key]) ? percent(Math.abs(other.change_percent[key])) : `de ${num(other[key])}`) : '<em class="flat">—</em>';
    return `<tr><th>${label}</th><td>${before?.unavailable ? '—' : num(before?.[key])}</td><td><b>${num(recent[key])}</b></td><td>${versus(before)}</td><td>${versus(year)}</td><td>${spark(full.map(item => item[key] ?? null))}</td></tr>`;
  });
  return `<table class="score"><thead><tr><th>Procura no Google</th><td>${before?.unavailable ? 'Antes' : range(before?.months)}</td><td>${range(recent.months)}</td><td>Mudança</td><td>Contra 1 ano antes</td><td>Mês a mês</td></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function radarScore(radar) {
  const all = list(radar.analyses).map(item => ({ ...item, found_percent: has(item.not_found_percent) ? Number((100 - item.not_found_percent).toFixed(1)) : null }));
  if (!all.length) return '';
  const first = all[0], last = all.at(-1), single = all.length < 2;
  const row = (label, key, show, options = {}) => {
    const gap = single || !has(first[key]) || !has(last[key]) ? null : Number(((options.lowerIsBetter ? first[key] - last[key] : last[key] - first[key])).toFixed(2));
    return `<tr><th>${label}</th><td>${single ? '—' : show(first[key])}</td><td><b>${show(last[key])}</b></td><td>${change(gap, options.lowerIsBetter ? decimal(Math.abs(gap ?? 0), 2) : `${decimal(Math.abs(gap ?? 0))} p.p.`)}</td><td></td><td>${spark(all.map(item => item[key]), options)}</td></tr>`;
  };
  return `<table class="score"><thead><tr><th>Local Radar: “${esc(radar.keyword)}”</th><td>${single ? 'Antes' : dayName(first.date)}</td><td>${dayName(last.date)}</td><td>Mudança</td><td></td><td>${all.length} ${all.length === 1 ? 'análise' : 'análises'}</td></tr></thead><tbody>
    ${row('Posição média (menor é melhor)', 'average_position', value => decimal(value, 2), { lowerIsBetter: true })}
    ${row('Pontos do mapa entre os 3 primeiros', 'top3_percent', percent)}
    ${row('Pontos entre os 10 primeiros', 'top10_percent', percent)}
    ${row('Pontos em que o perfil aparece', 'found_percent', percent)}</tbody></table>`;
}

// Resultado em cima, trabalho feito embaixo, na mesma coluna do mês: dá para comparar um com o outro.
function monthTable(months) {
  const shown = list(months.by_month).slice(-14);
  if (shown.length < 2) return '';
  const bars = (label, value) => {
    const values = shown.map(value), peak = Math.max(1, ...values.map(item => Number(item) || 0));
    if (!values.some(has)) return '';
    return `<tr class="bars"><th>${label}</th>${values.map((item, index) => `<td class="${shown[index].in_progress ? 'open' : ''}">${has(item) ? `<span>${num(item)}</span><i style="height:${Math.max(Number(item) ? 2 : 0, item / peak * 40).toFixed(1)}px"></i>` : ''}</td>`).join('')}</tr>`;
  };
  const work = (label, key) => {
    if (!shown.some(item => has(item[key]))) return '';
    const peak = Math.max(1, ...shown.map(item => Number(item[key]) || 0));
    return `<tr class="work"><th>${label}</th>${shown.map(item => { const value = Number(item[key]) || 0; return `<td><b style="${value ? `background:rgba(255,212,0,${(.35 + .65 * value / peak).toFixed(2)})` : ''}">${value || '·'}</b></td>`; }).join('')}</tr>`;
  };
  return `<table class="months"><thead><tr><th></th>${shown.map(item => `<td>${monthName(item.month)}</td>`).join('')}</tr></thead><tbody>
    <tr class="band"><th colspan="${shown.length + 1}">Resultado</th></tr>
    ${bars('Aparições', item => item.views)}${bars('Ligações, rotas e site', item => has(item.calls) ? item.calls + item.directions + item.website : null)}${bars('Avaliações novas', item => item.new_reviews)}
    <tr class="band"><th colspan="${shown.length + 1}">O que foi feito no perfil</th></tr>
    ${work('Postagens', 'posts')}${work('Fotos', 'photos')}${work('Respostas', 'replies')}</tbody></table>
    ${shown.at(-1).in_progress ? '<p class="note">O último mês ainda está em andamento, e o Google só entrega os números dele depois.</p>' : ''}`;
}

const cellClass = value => value === '-' ? 'none' : Number(value) <= 3 ? 'good' : Number(value) <= 10 ? 'mid' : 'bad';
const mapGrid = rows => `<div class="grid" style="grid-template-columns:repeat(${String(rows[0] || '').split(' | ').length},1fr)">${rows.flatMap(row => row.split(' | ')).map(value => `<i class="${cellClass(value)}">${value === '-' ? '–' : esc(value)}</i>`).join('')}</div>`;

function mapSection(radar) {
  if (!list(radar.map?.last).length) return '';
  const { first, last, points } = radar.map, all = list(radar.analyses);
  return `<section><h2>No mapa</h2><div class="maps"><figure><figcaption>${dayName(all[0].date)}</figcaption>${mapGrid(first)}</figure><figure><figcaption>${dayName(all.at(-1).date)}</figcaption>${mapGrid(last)}</figure>
    <div class="reading"><p><em class="up">▲ ${num(points.better)}</em> ${points.better === 1 ? 'ponto melhorou' : 'pontos melhoraram'}</p><p><em class="down">▼ ${num(points.worse)}</em> ${points.worse === 1 ? 'ponto piorou' : 'pontos pioraram'}</p><p><em class="flat">= ${num(points.same)}</em> ${points.same === 1 ? 'ficou igual' : 'ficaram iguais'}</p>
    <div class="key"><span><i class="good"></i>1º ao 3º</span><span><i class="mid"></i>4º ao 10º</span><span><i class="bad"></i>11º em diante</span><span><i class="none"></i>não aparece</span></div><p class="note">Cada quadro é um ponto da cidade, com o norte em cima. O número é a posição do cliente ali.</p></div></div></section>`;
}

function rivalSection(radar, ratings) {
  const rivals = list(radar.competitors);
  if (!rivals.length) return '';
  const rated = new Map(list(ratings).map(item => [item.name, item]));
  const rows = [...rivals].sort((a, b) => (a.last?.average_position ?? 99) - (b.last?.average_position ?? 99)).map(item => {
    const gap = has(item.first?.average_position) && has(item.last?.average_position) ? Number((item.first.average_position - item.last.average_position).toFixed(2)) : null, info = rated.get(item.name) || {};
    return `<tr class="${item.is_client ? 'us' : ''}"><th>${esc(item.name)}</th><td>${decimal(item.first?.average_position, 2)}</td><td><b>${decimal(item.last?.average_position, 2)}</b></td><td>${item.first ? change(gap, decimal(Math.abs(gap ?? 0), 2)) : '<em class="flat">novo</em>'}</td><td>${percent(item.last?.appears_in_percent)}</td><td>${has(info.rating) ? `${decimal(info.rating)} <small>(${num(info.reviews)})</small>` : '—'}</td></tr>`;
  });
  return `<section><h2>Concorrentes</h2><table class="plain"><thead><tr><th>Perfil</th><td>Posição antes</td><td>Agora</td><td>Mudança</td><td>Aparece em</td><td>Nota</td></tr></thead><tbody>${rows.join('')}</tbody></table></section>`;
}

function termSection(terms) {
  const main = list(terms?.main).slice(0, 12);
  if (!main.length) return '';
  const show = value => typeof value === 'number' ? num(value) : esc(value);
  return `<section><h2>O que as pessoas buscaram</h2><table class="plain"><thead><tr><th>Termo</th><td>3 meses antes</td><td>Últimos 3 meses</td><td>Mudança</td></tr></thead><tbody>${main.map(item =>
    `<tr><th>${esc(item.term)}</th><td>${show(item.before)}</td><td><b>${show(item.now)}</b></td><td>${has(item.change_percent) ? change(item.change_percent, percent(Math.abs(item.change_percent))) : '<em class="flat">—</em>'}</td></tr>`).join('')}</tbody></table></section>`;
}

/**
 * analysis: o texto escrito na conversa. evolution: resposta de get_google_business_evolution.
 * snapshot: { average, total, unanswered }. ratings: perfis da última análise, com nota. pending: o que falta fazer.
 */
export function buildInternalHtml({ clientName = 'Cliente', date = '', analysis = {}, evolution = {}, snapshot = {}, ratings = [], pending = [] }) {
  const radar = evolution.local_radar || {}, months = evolution.months || {};
  const facts = [['Nota', decimal(snapshot.average)], ['Avaliações', num(snapshot.total)], ['Sem resposta', num(snapshot.unanswered)], ['Pendências', num(pending.length)]];
  const column = (title, kind, items) => list(items).length ? `<div class="${kind}"><h3>${title}</h3><ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></div>` : '';
  const steps = list(analysis.actions).map((item, index) => `<tr><td class="n">${index + 1}</td><th>${esc(item.what)}<small>${esc(item.why)}</small></th><td><b class="impact ${esc(item.impact)}">${{ alto: 'Impacto alto', medio: 'Impacto médio', baixo: 'Impacto baixo' }[item.impact] || ''}</b></td></tr>`).join('');
  const { goal } = analysis, score = radarScore(radar) + searchScore(months), missing = list(evolution.unavailable_parts);
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc('Interno - ' + clientName)}</title><style>${CSS}</style></head><body><table class="sheet"><thead><tr><td><header><img src="${LOGO}" alt="LEME"><strong>Uso interno</strong><span>${esc(clientName)}</span><span>${esc(date)}</span></header></td></tr></thead><tfoot><tr><td><div class="foot"></div></td></tr></tfoot><tbody><tr><td><main>
<section class="top"><h1>${esc(clientName)}</h1><p class="verdict"><mark>${esc(analysis.headline)}</mark></p>
<dl>${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></section>
${steps ? `<section><h2>O que fazer, em ordem</h2><table class="steps"><tbody>${steps}</tbody></table></section>` : ''}
${goal ? `<section class="goal"><small>Meta para o próximo mês</small><strong>${esc(goal.metric)}</strong><p><span>${esc(goal.from)}</span><i>→</i><b>${esc(goal.to)}</b></p></section>` : ''}
${list(analysis.better).length || list(analysis.worse).length ? `<section class="sides">${column('Melhorou', 'plus', analysis.better)}${column('Piorou ou parou', 'minus', analysis.worse)}</section>` : ''}
${score ? `<section><h2>Antes e agora</h2>${score}</section>` : ''}
${monthTable(months) ? `<section><h2>Mês a mês</h2>${monthTable(months)}</section>` : ''}
${mapSection(radar)}${rivalSection(radar, ratings)}${termSection(evolution.search_terms)}
${pending.length ? `<section><h2>Pendências no perfil</h2><ul class="todo">${pending.map(item => `<li><i></i><div>${esc(item.what)}${item.detail ? `<small>${esc(item.detail)}</small>` : ''}</div><b class="impact ${item.priority === 'alta' ? 'alto' : item.priority === 'media' ? 'medio' : 'baixo'}">${{ alta: 'Alta', media: 'Média', baixa: 'Baixa' }[item.priority] || ''}</b></li>`).join('')}</ul></section>` : ''}
<p class="note end">Local Radar é uma foto do momento da busca. Um número que sobe depois de uma ação é indício, não prova.${missing.length ? ` Não foi possível ler: ${esc(missing.join('; '))}.` : ''}</p>
</main></td></tr></tbody></table></body></html>`;
}

const CSS = `@font-face{font-family:Manrope;src:url(${FONT}) format('woff2');font-weight:400 800}
@page{size:A4 portrait;margin:0}*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:Manrope,Arial,sans-serif;color:#111;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:tabular-nums}
body{font-size:11px;line-height:1.45}table{border-collapse:collapse;width:100%}th{text-align:left;font-weight:600}
.sheet{width:210mm;table-layout:fixed}.foot{height:34px}
header{display:flex;align-items:center;gap:14px;height:40px;padding:0 44px;margin-bottom:26px;background:#111;color:#fff;font-size:10.5px}header img{width:84px}header strong{padding:3px 9px;background:#ffd400;color:#111;font-weight:800}header span:nth-of-type(1){margin-left:auto;font-weight:700}
main{padding:0 44px}section{margin-bottom:26px}h1{font-size:15px;font-weight:700;color:#555}h2{font-size:17px;font-weight:800;letter-spacing:-.3px;padding-bottom:7px;border-bottom:2px solid #111;break-after:avoid}
.verdict{margin-top:8px;font-size:27px;line-height:1.38;font-weight:800;letter-spacing:-.7px}.verdict mark{background:#ffd400;color:#111;padding:0 6px;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.top dl{display:flex;gap:34px;margin-top:18px}.top dt{font-size:10.5px;color:#555}.top dd{font-size:20px;font-weight:800;letter-spacing:-.4px}
.steps tr,.plain tr,.score,.todo li,.maps,.goal,.sides>div{break-inside:avoid}
.steps td,.steps th{padding:10px 0;border-bottom:1px solid #ddd;vertical-align:top}.steps .n{width:34px;font-size:20px;line-height:1.1;font-weight:800}.steps th{font-size:12.5px;font-weight:700}.steps small{display:block;margin-top:2px;font-size:11px;font-weight:400;color:#444}.steps td:last-child{width:110px;text-align:right;white-space:nowrap}
.impact{display:inline-block;padding:1px 8px;border:1px solid #bbb;font-size:10px;font-weight:700;color:#444}.impact.alto{background:#111;border-color:#111;color:#fff}.impact.medio{border-color:#111;color:#111}
.goal{display:flex;align-items:center;gap:18px;padding:13px 18px;border:2px solid #111}.goal small{font-size:10.5px;color:#444;max-width:76px}.goal strong{flex:1;font-size:14px;font-weight:800}.goal p{display:flex;align-items:baseline;gap:10px;font-size:18px}.goal i{font-style:normal;color:#777}.goal b{font-size:26px;font-weight:800;letter-spacing:-.6px;background:#ffd400;padding:0 7px}
.score{table-layout:fixed;margin-bottom:14px}.score td,.plain td{text-align:right;white-space:nowrap}.score thead th,.plain thead th{font-weight:800}.score thead td,.plain thead td{font-size:10px;color:#555;vertical-align:bottom;white-space:normal}.score th,.score td{padding:7px 0 7px 8px;border-bottom:1px solid #e2e2e2}.score th:first-child{width:232px;padding-left:0}.score td:last-child{width:132px}.score tbody b{font-size:14px;font-weight:800}
.plain td,.plain th{padding:6px 0 6px 10px;border-bottom:1px solid #e2e2e2}.plain th{padding-left:0}.plain .us th,.plain .us td{background:#ffd400;font-weight:800;border-color:#ffd400}.plain .us th{padding-left:6px}.plain .us td:last-child{padding-right:6px}.plain small{color:#555}.plain .us small{color:#111}
em{font-style:normal;font-weight:700}.up{color:#08703f}.down{color:#b3201a}.flat{color:#666;font-weight:500}.us .up{color:#054f2c}.us .down{color:#8d1510}
.spark{display:inline-block;vertical-align:middle}.spark polyline{fill:none;stroke:#111;stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round}.spark circle{fill:#ffd400;stroke:#111;stroke-width:1.6}
.sides{display:grid;grid-template-columns:1fr 1fr;gap:28px}.sides h3{font-size:13px;font-weight:800;padding-bottom:5px;border-bottom:2px solid currentColor}.plus h3{color:#08703f}.minus h3{color:#b3201a}.sides ul{list-style:none}.sides li{padding:7px 0;border-bottom:1px solid #e2e2e2;font-size:11.5px}
.months{table-layout:fixed;break-inside:avoid}.months thead td{font-size:9px;color:#555;text-align:center;padding:7px 0 0}.months th{width:92px;font-size:10.5px;vertical-align:bottom;padding-bottom:3px}.months .band th{width:auto;padding:11px 0 3px;font-size:10.5px;font-weight:800;border-bottom:1px solid #111}
.months .bars td{height:58px;vertical-align:bottom;text-align:center;padding:0 2px;border-bottom:1px solid #e2e2e2}.months .bars span{display:block;font-size:8.6px;line-height:1.4}.months .bars i{display:block;background:#111}.months .open i{background:#bbb}.months .work td{padding:3px 2px 0}.months .work b{display:block;height:20px;line-height:20px;text-align:center;font-size:10px;background:#f1f1f1;color:#111}
.maps{display:flex;gap:22px;margin-top:12px}.maps figure{width:206px}.maps figcaption{font-weight:700;margin-bottom:5px}.grid{display:grid;gap:3px}.grid i{aspect-ratio:1;display:grid;place-items:center;font-style:normal;font-size:12px;font-weight:800;color:#fff}.good{background:#08703f}.mid{background:#f2b632}.grid .mid{color:#111}.bad{background:#b3201a}.none{background:#8a8a8a}
.reading{flex:1;font-size:12px}.reading>p{margin-bottom:5px}.key{display:grid;gap:3px;margin:12px 0 9px;font-size:10.5px}.key span{display:flex;align-items:center;gap:7px}.key i{width:11px;height:11px}
.todo{list-style:none}.todo li{display:flex;align-items:flex-start;gap:11px;padding:8px 0;border-bottom:1px solid #e2e2e2;font-size:11.5px}.todo li>i{flex:none;width:13px;height:13px;margin-top:2px;border:1.6px solid #111}.todo div{flex:1}.todo small{display:block;font-size:10.5px;color:#555}
.note{margin-top:7px;font-size:10px;color:#555}`;
