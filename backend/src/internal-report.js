// PDF interno da LEME com a análise do Google Business. É da equipe, não do cliente, e usa a mesma
// identidade dos relatórios: azul da LEME, Manrope, cartões e mapa. Decisão na primeira página, prova nas outras.
// Todos os números vêm do sistema. O ChatGPT escreve só a leitura: conclusão, o que mudou, ações e meta.
import { FONT, LOGO, esc, has, num } from './report-layout.js';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WIDTH = 706, LEFT = 104;
const monthName = value => `${MONTHS[Number(String(value).slice(5, 7)) - 1]}/${String(value).slice(2, 4)}`;
const dayName = value => String(value || '').slice(0, 10).split('-').reverse().join('/');
const dayShort = value => dayName(value).slice(0, 5);
const range = value => String(value || '').split(' a ').map(monthName).join(' a ');
const decimal = (value, digits = 1) => has(value) ? Number(value).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
const percent = value => has(value) ? `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—';
const list = value => Array.isArray(value) ? value : [];
const at = value => Number(value).toFixed(1);
const usable = part => part && !part.unavailable ? part : null;

// Limite do que o ChatGPT escreve. Passou, a ferramenta pede uma frase menor: nada sai cortado no meio.
export const INTERNAL_LIMITS = { headline: 130, line: 90, lines: 4, what: 75, why: 130, actions: 5, metric: 45, value: 10 };

// difference > 0 é melhora. Sem diferença conhecida, não há etiqueta.
function badge(difference, label, suffix = '') {
  if (!has(difference)) return '';
  if (!Number(difference)) return '<em class="badge">igual</em>';
  return `<em class="badge ${difference > 0 ? 'up' : 'down'}">${difference > 0 ? '▲' : '▼'} ${label}${suffix}</em>`;
}
// Zero no período anterior não tem porcentagem: mostra a diferença em número.
function growth(now, before) {
  if (!has(now) || !has(before)) return '';
  const difference = now - before;
  return badge(difference, Number(before) ? percent(Math.abs(difference / before * 100)) : num(Math.abs(difference)));
}

const page = (kind, title, subtitle, body) => ({ kind, title, subtitle, body });
const contacts = item => item && has(item.calls) ? item.calls + (item.directions || 0) + (item.website || 0) : null;

// ---------------------------------------------------------------- 1. decisão
function decisionPage({ clientName, date, photo, analysis, radar, recent, before, snapshot, note }) {
  const scans = list(radar?.analyses), first = scans[0], last = scans.at(-1), compared = scans.length > 1;
  const gap = compared && has(first.average_position) && has(last.average_position) ? Number((first.average_position - last.average_position).toFixed(2)) : null;
  const card = (label, value, extra, help) => `<div><small>${label}</small><strong>${value}</strong>${extra}<p>${help}</p></div>`;
  const cards = [
    last && card('Posição média no mapa', decimal(last.average_position, 2), badge(gap, decimal(Math.abs(gap ?? 0), 2)), compared ? `Era ${decimal(first.average_position, 2)} em ${dayShort(first.date)}. Quanto menor, melhor.` : 'Quanto mais perto de 1, melhor.'),
    recent && has(recent.views) && card('Vezes que apareceu', num(recent.views), growth(recent.views, before?.views), before ? `Eram ${num(before.views)} nos 3 meses anteriores.` : 'Nos últimos 3 meses completos.'),
    recent && has(contacts(recent)) && card('Contatos pelo perfil', num(contacts(recent)), growth(contacts(recent), contacts(before)), before ? `Eram ${num(contacts(before))}. Ligações, rotas e site.` : 'Ligações, rotas e site.'),
    has(snapshot.total) && card('Avaliações', num(snapshot.total), has(snapshot.average) ? `<em class="badge">★ ${decimal(snapshot.average)}</em>` : '', Number(snapshot.unanswered) ? `${num(snapshot.unanswered)} sem resposta.` : 'Todas respondidas.')
  ].filter(Boolean);
  const steps = list(analysis.actions).map((item, index) => `<li><b>${index + 1}</b><div><strong>${esc(item.what)}</strong>${item.why ? `<p>${esc(item.why)}</p>` : ''}</div><span class="tag ${esc(item.impact)}">${{ alto: 'Impacto alto', medio: 'Impacto médio', baixo: 'Impacto baixo' }[item.impact] || ''}</span></li>`).join('');
  const { goal } = analysis;
  return `<section class="page front"><div class="hero"><svg viewBox="0 0 794 380" preserveAspectRatio="xMaxYMin slice" fill="none">${[90, 160, 240, 330, 430, 540].map((radius, index) => `<circle cx="724" cy="96" r="${radius}" stroke="#5fb8e4" stroke-opacity="${(.34 - index * .05).toFixed(2)}" stroke-width="1.3"/>`).join('')}</svg>
    <header><img src="${LOGO}" alt="LEME"><span>Uso interno</span></header>
    <div class="client">${photo ? `<img src="${esc(photo)}" alt="">` : ''}<div><h1>${esc(clientName)}</h1><p>Análise do Google Business, ${esc(date)}</p></div></div>
    <p class="headline">${esc(analysis.headline)}</p></div>
    ${cards.length ? `<div class="cards n${cards.length}">${cards.join('')}</div>` : ''}
    <main>${steps ? `<div class="plan"><h2>O que fazer, em ordem</h2><ol class="steps">${steps}</ol></div>` : ''}
    ${goal ? `<div class="goal"><div><small>Meta para o próximo mês</small><strong>${esc(goal.metric)}</strong></div><p>${goal.from ? `<span><small>hoje</small>${esc(goal.from)}</span><svg viewBox="0 0 44 12"><path d="M0 6h41M36 1l5 5-5 5" fill="none" stroke="#8fd0ee" stroke-width="1.8"/></svg>` : ''}<b><small>meta</small>${esc(goal.to)}</b></p></div>` : ''}${note ? `<p class="note end">${note}</p>` : ''}</main>`;
}

// ---------------------------------------------------------------- 2. o que mudou e mapa
const rankClass = value => value === '-' ? 'r0' : Number(value) <= 3 ? 'r3' : Number(value) <= 10 ? 'r10' : 'r11';
const cells = rows => list(rows).map(row => String(row).split(' | '));

// As duas datas usam o mesmo fundo: a análise só entra na comparação com o mesmo centro e o mesmo raio.
function mapView(rows, map) {
  const grid = cells(rows), width = 344;
  if (!map) return `<div class="tiles" style="grid-template-columns:repeat(${grid[0].length},1fr)">${grid.flat().map(value => `<i class="${rankClass(value)}">${value === '-' ? '–' : esc(value)}</i>`).join('')}</div>`;
  const height = Math.round(width * map.height / map.width), size = Math.min(12, 118 / grid.length);
  return `<div class="map" style="height:${height}px"><svg viewBox="0 0 ${width} ${height}">${map.points.map(point => {
    const value = grid[point.row]?.[point.col] ?? '-', x = point.x_percent * width / 100, y = point.y_percent * height / 100;
    return `<g class="${rankClass(value)}"><circle cx="${at(x)}" cy="${at(y)}" r="${at(size)}"/><text x="${at(x)}" y="${at(y + size * .34)}" style="font-size:${at(size * .92)}px">${value === '-' ? '–' : esc(value)}</text></g>`;
  }).join('')}</svg></div>`;
}

// Posição de cada análise, com o 1º lugar em cima. Subir no desenho é melhorar de verdade.
function positionChart(scans) {
  const data = scans.filter(item => has(item.average_position));
  if (data.length < 3) return '';
  const height = 158, top = 26, bottom = 24, values = data.map(item => Number(item.average_position));
  const low = Math.max(1, Math.floor(Math.min(...values) - .5)), high = Math.max(low + 2, Math.ceil(Math.max(...values) + .5));
  const x = index => 34 + index * (WIDTH - 62) / (data.length - 1), y = value => top + (height - top - bottom) * (value - low) / (high - low);
  const line = values.map((value, index) => `${at(x(index))},${at(y(value))}`).join(' '), step = Math.ceil(data.length / 12), shown = index => (data.length - 1 - index) % step === 0;
  return `<div><h3>Posição média em cada análise</h3><svg class="plot" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}">
    ${[low, high].map(value => `<line x1="34" x2="${WIDTH - 28}" y1="${at(y(value))}" y2="${at(y(value))}"/><text x="24" y="${at(y(value) + 3.5)}" text-anchor="end">${value}º</text>`).join('')}
    <polygon points="${at(x(0))},${height - bottom} ${line} ${at(x(data.length - 1))},${height - bottom}" fill="url(#leme)"/><polyline points="${line}"/>
    ${values.map((value, index) => `<circle cx="${at(x(index))}" cy="${at(y(value))}" r="${index === values.length - 1 ? 5 : 3.4}"/>${shown(index) ? `<text class="v" x="${at(x(index))}" y="${at(y(value) - 10)}" text-anchor="middle">${decimal(value, 2)}</text><text x="${at(x(index))}" y="${height - 6}" text-anchor="middle">${dayShort(data[index].date)}</text>` : ''}`).join('')}</svg></div>`;
}

function changePage({ analysis, radar, map }) {
  const side = (title, kind, items) => list(items).length ? `<div class="${kind}"><h3>${title}</h3><ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></div>` : '';
  const sides = [side('Melhorou', 'plus', analysis.better), side('Piorou ou parou', 'minus', analysis.worse)].filter(Boolean);
  const scans = list(radar?.analyses), last = scans.at(-1), first = scans[0], { points } = radar?.map || {};
  let maps = '';
  if (list(radar?.map?.last).length) {
    const stat = (label, key, invert) => { const value = item => has(item[key]) ? invert ? 100 - item[key] : item[key] : null, gap = has(value(first)) && has(value(last)) ? Number((value(last) - value(first)).toFixed(1)) : null; return `<div><small>${label}</small><p><strong>${percent(value(last))}</strong>${badge(gap, decimal(Math.abs(gap ?? 0)), ' p.p.')}</p></div>`; };
    const count = (value, kind, one, many) => `<span class="${kind}"><b>${num(value)}</b> ${value === 1 ? one : many}</span>`;
    maps = `<div class="where"><h2>Onde o perfil aparece no mapa</h2><p class="note">Busca por “${esc(radar.keyword)}”. O número é a posição do cliente em cada ponto da cidade.</p>
      <div class="maps"><figure><figcaption>Antes <span>${dayName(first.date)}</span></figcaption>${mapView(radar.map.first, map)}</figure><figure><figcaption>Agora <span>${dayName(last.date)}</span></figcaption>${mapView(radar.map.last, map)}</figure></div>
      <div class="under"><div class="legend"><span class="r3"><i></i>1º ao 3º</span><span class="r10"><i></i>4º ao 10º</span><span class="r11"><i></i>11º em diante</span><span class="r0"><i></i>Não aparece</span></div><div class="moved">${count(points.better, 'up', 'ponto melhorou', 'pontos melhoraram')}${count(points.worse, 'down', 'piorou', 'pioraram')}${count(points.same, '', 'igual', 'iguais')}</div></div></div>
      <div class="stats">${stat('Pontos entre os 3 primeiros', 'top3_percent')}${stat('Pontos entre os 10 primeiros', 'top10_percent')}${stat('Pontos em que aparece', 'not_found_percent', true)}</div>`;
  }
  const chart = positionChart(scans);
  if (!sides.length && !maps && !chart) return null;
  return page('', 'O que mudou', maps ? `Local Radar de ${dayName(first.date)} a ${dayName(last.date)}` : 'O que melhorou e o que piorou', `${sides.length ? `<div class="sides n${sides.length}">${sides.join('')}</div>` : ''}${maps}${chart}`);
}

// ---------------------------------------------------------------- 3. procura no Google
// Tudo na mesma régua de meses: o trabalho feito fica embaixo do resultado do mesmo mês.
function monthPanel(months) {
  const shown = list(months.by_month).slice(-14);
  if (shown.length < 2) return '';
  const step = (WIDTH - LEFT) / shown.length, x = index => LEFT + step * (index + .5), title = (name, help, y) => `<text class="t" x="0" y="${y}">${name}</text><text x="0" y="${y + 14}">${help}</text>`;
  const plots = [];
  if (shown.some(item => has(item.views))) {
    const height = 146, top = 28, base = height - 8, points = shown.map((item, index) => ({ index, value: item.views })).filter(item => has(item.value)), max = Math.max(1, ...points.map(item => item.value));
    const y = value => base - (base - top) * value / max, line = points.map(item => `${at(x(item.index))},${at(y(item.value))}`).join(' ');
    plots.push(`<svg class="plot" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}">${title('Aparições', 'por mês', 74)}<line x1="${LEFT}" x2="${WIDTH}" y1="${base}" y2="${base}"/><polygon points="${at(x(points[0].index))},${base} ${line} ${at(x(points.at(-1).index))},${base}" fill="url(#leme)"/><polyline points="${line}"/>${points.map((item, index) => `<circle cx="${at(x(item.index))}" cy="${at(y(item.value))}" r="${index === points.length - 1 ? 5 : 3.2}"/><text class="v" x="${at(x(item.index))}" y="${at(y(item.value) - 10)}" text-anchor="middle">${num(item.value)}</text>`).join('')}</svg>`);
  }
  if (shown.some(item => has(item.calls))) {
    const height = 152, top = 20, base = height - 8, max = Math.max(1, ...shown.map(item => contacts(item) || 0)), wide = Math.min(26, step * .6);
    plots.push(`<svg class="plot" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}">${title('Contatos', 'por mês', 50)}${[['Ligações', 'calls'], ['Rotas', 'directions'], ['Site', 'website']].map(([name, key], index) => `<rect class="${key}" x="0" y="${78 + index * 17}" width="9" height="9" rx="2.5"/><text x="15" y="${86 + index * 17}">${name}</text>`).join('')}<line x1="${LEFT}" x2="${WIDTH}" y1="${base}" y2="${base}"/>${shown.map((item, index) => {
      if (!has(item.calls)) return '';
      let y = base;
      const parts = ['calls', 'directions', 'website'].filter(key => item[key]).map(key => { const size = (base - top) * item[key] / max; y -= size; return `<rect class="${key}" x="${at(x(index) - wide / 2)}" y="${at(y)}" width="${at(wide)}" height="${at(Math.max(.8, size - 1))}" rx="2"/>`; }).join('');
      return `${parts}<text class="v" x="${at(x(index))}" y="${at(y - 6)}" text-anchor="middle">${num(contacts(item))}</text>`;
    }).join('')}</svg>`);
  }
  const work = [['Avaliações novas', 'new_reviews', 'got'], ['Postagens', 'posts', ''], ['Fotos', 'photos', ''], ['Respostas', 'replies', '']].filter(([, key]) => shown.some(item => has(item[key])));
  const columns = `grid-template-columns:${LEFT}px repeat(${shown.length},1fr)`;
  return `<div class="months"><h2>Resultado e trabalho, mês a mês</h2>${plots.join('')}<div class="axis" style="${columns}"><span></span>${shown.map(item => `<span class="${item.in_progress ? 'open' : ''}">${monthName(item.month)}</span>`).join('')}</div>
    ${work.length ? `<div class="work">${work.map(([label, key, kind]) => `<div style="${columns}"><b>${label}</b>${shown.map(item => Number(item[key]) ? `<span><i class="${kind}">${num(item[key])}</i></span>` : '<span><u></u></span>').join('')}</div>`).join('')}</div>` : ''}
    ${shown.at(-1).in_progress ? `<p class="note">${monthName(shown.at(-1).month)} ainda está em andamento, e o Google entrega os números dele depois.</p>` : ''}</div>`;
}

function demandPage({ months, recent, before, year, terms }) {
  const labels = [['views', 'Aparições'], ['calls', 'Ligações'], ['directions', 'Rotas'], ['website', 'Visitas ao site']];
  const numbers = recent ? labels.filter(([key]) => has(recent[key])).map(([key, label]) => `<div><small>${label}</small><strong>${num(recent[key])}</strong><dl>${before ? `<div><dt>3 meses antes: ${num(before[key])}</dt><dd>${growth(recent[key], before[key]) || '—'}</dd></div>` : ''}${year ? `<div><dt>1 ano antes: ${num(year[key])}</dt><dd>${growth(recent[key], year[key]) || '—'}</dd></div>` : ''}</dl></div>`) : [];
  const main = list(terms?.main), big = main.filter(item => typeof item.now === 'number').slice(0, 6), small = main.filter(item => typeof item.now !== 'number').slice(0, 7), max = Math.max(1, ...big.map(item => item.now));
  const search = main.length ? `<div class="terms"><h2>O que as pessoas buscaram</h2>${big.length ? `<div class="bars">${big.map(item => `<div><span>${esc(item.term)}</span><i><u style="width:${at(Math.max(3, item.now / max * 100))}%"></u></i><b>${num(item.now)}</b><small>antes: ${typeof item.before === 'number' ? num(item.before) : esc(item.before)}</small></div>`).join('')}</div>` : ''}${small.length ? `<p class="few"><b>Poucas buscas:</b> ${small.map(item => esc(item.term)).join(', ')}.</p>` : ''}</div>` : '';
  const panel = monthPanel(months);
  if (!numbers.length && !panel && !search) return null;
  return page('', 'Procura no Google', recent ? `Últimos 3 meses completos: ${range(recent.months)}` : 'Como as pessoas encontram o perfil', `${numbers.length ? `<div class="numbers n${numbers.length}">${numbers.join('')}</div>` : ''}${panel}${search}`);
}

// ---------------------------------------------------------------- 4. concorrentes e pendências
function rivalsBlock(radar, ratings) {
  const rivals = list(radar?.competitors).filter(item => has(item.last?.average_position)).sort((a, b) => a.last.average_position - b.last.average_position);
  if (!rivals.length) return '';
  const rated = new Map(list(ratings).map(item => [item.name, item])), compared = rivals.some(item => item.first), width = 212;
  const max = Math.min(21, Math.max(10, Math.ceil(Math.max(...rivals.flatMap(item => [item.last.average_position, item.first?.average_position || 0]))))), x = value => 8 + (width - 16) * (Math.min(max, value) - 1) / (max - 1);
  const marks = [1, ...[5, 10, 15, 20].filter(value => value <= max)];
  const rows = rivals.map((item, index) => {
    const before = item.first?.average_position, now = item.last.average_position, gap = has(before) ? Number((before - now).toFixed(2)) : null, info = rated.get(item.name) || {};
    return `<tr class="${item.is_client ? 'us' : ''}"><td>${index + 1}º</td><td><span>${esc(item.name)}</span></td><td><svg class="${has(gap) && gap ? gap > 0 ? 'better' : 'worse' : ''}" viewBox="0 0 ${width} 20" width="${width}" height="20">${marks.map(value => `<line class="mark" x1="${at(x(value))}" x2="${at(x(value))}" y1="0" y2="20"/>`).join('')}${has(before) ? `<line class="path" x1="${at(x(before))}" x2="${at(x(now))}" y1="10" y2="10"/><circle class="old" cx="${at(x(before))}" cy="10" r="3.6"/>` : ''}<circle class="now" cx="${at(x(now))}" cy="10" r="5.4"/></svg></td><td><b>${decimal(now, 2)}</b></td><td>${compared ? item.first ? badge(gap, decimal(Math.abs(gap ?? 0), 2)) || '—' : '<em class="badge">novo</em>' : ''}</td><td>${has(info.rating) ? `<span class="star">★</span> ${decimal(info.rating)} <small>(${num(info.reviews)})</small>` : '—'}</td></tr>`;
  });
  return `<div><h2>Quem disputa o mapa com o cliente</h2><p class="note">Quanto mais à esquerda, melhor a posição. ${compared ? 'O círculo vazio é onde o perfil estava e o cheio é onde está agora.' : ''}</p>
    <table class="rivals"><thead><tr><th></th><th>Perfil</th><th><svg viewBox="0 0 ${width} 14" width="${width}" height="14">${marks.map(value => `<text x="${at(x(value))}" y="11" text-anchor="middle">${value}º</text>`).join('')}</svg></th><th>Posição</th><th>${compared ? 'Mudança' : ''}</th><th>Avaliações</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function rivalPage({ radar, ratings, pending }) {
  const rivals = rivalsBlock(radar, ratings), shown = pending.slice(0, 8);
  const todo = shown.length ? `<div><h2>Pendências no perfil</h2><ul class="todo">${shown.map(item => `<li><i></i><div><strong>${esc(item.what)}</strong>${item.detail ? `<p>${esc(item.detail)}</p>` : ''}</div>${item.priority === 'alta' ? '<span class="tag alto">Urgente</span>' : ''}</li>`).join('')}</ul>${pending.length > shown.length ? `<p class="note">E mais ${num(pending.length - shown.length)} na página do Google Business, no sistema.</p>` : ''}</div>` : '';
  if (!rivals && !todo) return null;
  return page('', rivals && todo ? 'Concorrentes e pendências' : rivals ? 'Concorrentes' : 'Pendências', rivals ? `Perfis que aparecem na busca por “${radar.keyword}”` : 'O que falta fazer no perfil', rivals + todo);
}

/**
 * analysis: o texto escrito na conversa. evolution: resposta de get_google_business_evolution.
 * snapshot: { average, total, unanswered }. ratings: perfis da última análise, com nota. pending: o que falta fazer.
 * map: imagem do Google com o lugar de cada ponto (sem ela, sai o quadro de posições). photo: foto do cliente.
 */
export function buildInternalHtml({ clientName = 'Cliente', date = '', photo = '', analysis = {}, evolution = {}, snapshot = {}, ratings = [], pending = [], map = null }) {
  const radar = usable(evolution.local_radar), months = evolution.months || {}, recent = usable(months.last_3_months), before = recent && usable(months.previous_3_months), year = recent && usable(months.same_months_last_year);
  const base = map?.available && list(map.points).length ? map : null, picture = /^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(photo || '') ? photo : '';
  const pages = [changePage({ analysis, radar, map: base }), demandPage({ months, recent, before, year, terms: evolution.search_terms }), rivalPage({ radar, ratings, pending: list(pending) })].filter(Boolean);
  const missing = list(evolution.unavailable_parts), total = pages.length + 1;
  const note = `${radar ? 'O Local Radar é uma foto do momento da busca: número que sobe depois de uma ação é indício, não prova.' : ''}${missing.length ? ` Não foi possível ler: ${esc(missing.join('; '))}.` : ''}`.trim();
  const foot = index => `<footer><span>LEME Marketing Médico. Uso interno, não enviar ao cliente.</span><span>${index} de ${total}</span></footer></section>`;
  const front = decisionPage({ clientName, date, photo: picture, analysis, radar, recent, before, snapshot, note: pages.length ? '' : note });
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc('Interno - ' + clientName)}</title><style>${CSS}${base ? `.map{background-image:url(data:${esc(base.mime_type)};base64,${base.data_base64})}` : ''}</style></head><body>
<svg width="0" height="0" style="position:absolute"><defs><linearGradient id="leme" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f8fc0" stop-opacity=".3"/><stop offset="1" stop-color="#2f8fc0" stop-opacity="0"/></linearGradient></defs></svg>
${front}${foot(1)}${pages.map((item, index) => `<section class="page"><header class="mast"><div><h1>${esc(item.title)}</h1><p>${esc(item.subtitle)}</p></div><div><img src="${LOGO}" alt="LEME"><span>${esc(clientName)}</span></div></header><main>${item.body}${index === pages.length - 1 && note ? `<p class="note end">${note}</p>` : ''}</main>${foot(index + 2)}`).join('')}</body></html>`;
}

const CSS = `@font-face{font-family:Manrope;src:url(${FONT}) format('woff2');font-weight:400 800}
@page{size:A4 portrait;margin:0}*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:Manrope,Arial,sans-serif;color:#10283a;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-size:11px;line-height:1.45}ul,ol{list-style:none}em{font-style:normal}
.page{position:relative;width:210mm;min-height:296.8mm;break-after:page;display:flex;flex-direction:column}.page:last-child{break-after:auto}
main{flex:1;padding:24px 44px 18px;display:flex;flex-direction:column;gap:21px}
h2{font-size:17px;line-height:1.3;font-weight:800;letter-spacing:-.4px}h3{font-size:13px;font-weight:800;letter-spacing:-.1px}.note{font-size:10.5px;color:#5d7282}.note.end{margin-top:auto}h2+.note{margin-top:2px}
footer{flex:none;height:40px;margin:0 44px;border-top:1px solid #e3ebf0;display:flex;align-items:center;justify-content:space-between;font-size:9.5px;color:#5d7282}
.badge{display:inline-block;padding:1px 8px;border-radius:20px;background:#e4ebef;color:#42596a;font-size:10px;font-weight:800;white-space:nowrap}.badge.up{background:#d8f2e6;color:#0b6b48}.badge.down{background:#fde5e2;color:#a5301f}
.hero{position:relative;overflow:hidden;min-height:300px;padding:34px 44px 82px;color:#fff;background:radial-gradient(620px 420px at 94% 12%,#1c6d99,transparent 74%),linear-gradient(168deg,#0d2c45,#081b2b)}.hero>svg{position:absolute;top:0;right:0;width:794px;height:380px}.hero>:not(svg){position:relative}
.hero header{display:flex;align-items:center;justify-content:space-between}.hero header img{width:150px}.hero header span{padding:5px 13px;border-radius:20px;background:#fff;color:#0d2c45;font-size:10.5px;font-weight:800}
.client{display:flex;align-items:center;gap:16px;margin-top:34px}.client img{width:62px;height:62px;border-radius:18px;object-fit:contain;background:#fff}.client h1{font-size:33px;line-height:1.12;font-weight:800;letter-spacing:-1.1px}.client p{font-size:12px;color:#a9d6ec;margin-top:3px}
.headline{margin-top:22px;max-width:650px;font-size:20px;line-height:1.4;font-weight:600;letter-spacing:-.25px;color:#e4f2fa;text-wrap:pretty}
.cards{position:relative;display:grid;grid-template-columns:repeat(4,1fr);gap:11px;margin:-50px 44px 0}.cards.n3{grid-template-columns:repeat(3,1fr)}.cards.n2{grid-template-columns:repeat(2,1fr)}.cards.n1{grid-template-columns:1fr}
.cards>div{padding:15px 16px 13px;border-radius:17px;background:#fff;border:1px solid #d3e1e9}.cards small{display:block;font-size:10.5px;font-weight:700;color:#42596a}.cards strong{font-size:28px;line-height:1.25;font-weight:800;letter-spacing:-.9px;margin-right:8px}.cards .badge{vertical-align:5px}.cards p{font-size:10px;line-height:1.4;color:#566c7c;margin-top:3px}
.front main{gap:16px;padding-top:24px}.plan{flex:1;display:flex;flex-direction:column}
.steps{flex:1;display:flex;flex-direction:column;margin-top:4px}.steps li{flex:1;max-height:98px;display:flex;align-items:center;gap:16px;padding:9px 0;border-bottom:1px solid #e3ebf0;break-inside:avoid}.steps li:last-child{border:0}.steps b{flex:none;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:#1c6d99;color:#fff;font-size:14px;font-weight:800}.steps div{flex:1;min-width:0}.steps strong{display:block;font-size:14.5px;line-height:1.4;font-weight:800;letter-spacing:-.15px}.steps p{font-size:12px;color:#42596a;margin-top:2px}
.tag{flex:none;padding:3px 11px;border-radius:20px;font-size:10px;font-weight:800;background:#eef3f6;color:#42596a}.tag.alto{background:#0d2c45;color:#fff}.tag.medio{background:#dceef7;color:#155a80}
.goal{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:24px;padding:19px 24px;border-radius:19px;color:#fff;background:linear-gradient(100deg,#0d2c45,#1c6d99)}.goal small{display:block;font-size:10.5px;font-weight:600;color:#a9d6ec}.goal strong{font-size:17px;line-height:1.3;font-weight:800;letter-spacing:-.3px}.goal p{flex:none;display:flex;align-items:flex-end;gap:18px;text-align:center}.goal p>svg{width:44px;margin-bottom:12px}.goal p span{font-size:24px;line-height:1.3;font-weight:700;color:#cfe6f2}.goal p b{font-size:34px;line-height:1.12;font-weight:800;letter-spacing:-1px}.goal p small{letter-spacing:0}
.mast{flex:none;height:104px;padding:0 44px;display:flex;align-items:center;justify-content:space-between;gap:20px;color:#fff;background:radial-gradient(460px 260px at 100% 0,#1c6d99,transparent 78%),#0d2c45}.mast h1{font-size:26px;line-height:1.15;font-weight:800;letter-spacing:-.7px}.mast p{font-size:12px;color:#bcd9e8;margin-top:3px}.mast>div:last-child{flex:none;max-width:230px;text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:7px}.mast img{width:104px}.mast span{font-size:10.5px;line-height:1.35;font-weight:600;color:#d5e3ec}
.sides{display:grid;grid-template-columns:1fr 1fr;gap:12px}.sides.n1{grid-template-columns:1fr}.sides>div{padding:15px 18px;border-radius:17px}.plus{background:#eaf7f1}.minus{background:#fdf0ee}.plus h3{color:#0b6b48}.minus h3{color:#a5301f}.sides ul{display:grid;gap:6px;margin-top:6px}.sides li{position:relative;padding-left:14px;font-size:11.5px;line-height:1.45}.sides li::before{content:'';position:absolute;left:0;top:6px;width:6px;height:6px;border-radius:50%;background:#0f8a5f}.minus li::before{background:#cf3d4f}
.maps{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:11px}.maps figcaption{font-size:12px;font-weight:800;margin-bottom:6px}.maps figcaption span{font-weight:500;color:#5d7282;margin-left:4px}
.map{border-radius:16px;overflow:hidden;background-color:#e8eef0;background-size:100% 100%}.map svg{display:block;width:100%;height:100%}.map circle{stroke:#fff;stroke-width:1.6}.map text{font-weight:800;text-anchor:middle;fill:#fff}.map .r10 text{fill:#10283a}
.r3 circle,.r3 i{fill:#0f8a5f;background:#0f8a5f}.r10 circle,.r10 i{fill:#f2b632;background:#f2b632}.r11 circle,.r11 i{fill:#cf3d4f;background:#cf3d4f}.r0 circle,.r0 i{fill:#667a89;background:#667a89}
.tiles{display:grid;gap:4px;max-width:270px}.tiles i{aspect-ratio:1;border-radius:7px;display:grid;place-items:center;font-style:normal;font-size:12px;font-weight:800;color:#fff}.tiles .r3{background:#0f8a5f}.tiles .r10{background:#f2b632;color:#10283a}.tiles .r11{background:#cf3d4f}.tiles .r0{background:#667a89}
.under{display:flex;justify-content:space-between;gap:16px;margin-top:10px;font-size:10.5px;color:#42596a}.legend,.moved{display:flex;gap:14px}.legend span{display:flex;align-items:center;gap:5px}.legend i{width:10px;height:10px;border-radius:50%}.moved b{font-weight:800;font-size:12px}.moved .up b{color:#0b6b48}.moved .down b{color:#a5301f}
.stats{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #dfe8ed;border-radius:16px;padding:12px 0}.stats>div{padding:0 18px;border-left:1px solid #dfe8ed}.stats>div:first-child{border:0}.stats small{font-size:10.5px;font-weight:600;color:#566c7c}.stats p{display:flex;align-items:center;gap:9px}.stats strong{font-size:21px;line-height:1.3;font-weight:800;letter-spacing:-.5px}
.plot{display:block}.plot text{font-size:9.6px;fill:#5d7282}.plot .t{font-size:11.5px;font-weight:800;fill:#10283a}.plot .v{font-size:10px;font-weight:800;fill:#10283a}.plot line{stroke:#d5e0e7;stroke-width:1}.plot polyline{fill:none;stroke:#1c6d99;stroke-width:2.4;stroke-linejoin:round;stroke-linecap:round}.plot circle{fill:#fff;stroke:#1c6d99;stroke-width:2.2}.plot circle:last-of-type{fill:#1c6d99}.calls{fill:#0d2c45}.directions{fill:#2f8fc0}.website{fill:#a3d3ea}
.numbers{display:grid;grid-template-columns:repeat(4,1fr);gap:11px}.numbers.n3{grid-template-columns:repeat(3,1fr)}.numbers.n2{grid-template-columns:repeat(2,1fr)}.numbers.n1{grid-template-columns:1fr}.numbers>div{padding:14px 15px 11px;border-radius:16px;background:#f1f6f9}.numbers small{font-size:10.5px;font-weight:700;color:#42596a}.numbers strong{display:block;font-size:26px;line-height:1.25;font-weight:800;letter-spacing:-.8px}.numbers dl{margin-top:5px;display:grid;gap:5px}.numbers dl div{display:grid;gap:1px;padding-top:5px;border-top:1px solid #dbe6ec;justify-items:start}.numbers dt{font-size:10px;color:#566c7c}
.months h2{margin-bottom:4px}.axis,.work>div{display:grid;align-items:center}.axis span{font-size:9.2px;font-weight:600;text-align:center;color:#5d7282;padding:5px 0 8px}.axis .open{color:#1c6d99;font-weight:800}
.work{padding:7px 0;border-top:1px solid #e3ebf0;border-bottom:1px solid #e3ebf0}.work>div{height:26px}.work b{font-size:11px;font-weight:700}.work span{display:grid;place-items:center}.work i{min-width:21px;height:21px;padding:0 5px;border-radius:11px;display:grid;place-items:center;font-style:normal;font-size:10.5px;font-weight:800;background:#1c6d99;color:#fff}.work i.got{background:#d8f2e6;color:#0b6b48}.work u{width:4px;height:4px;border-radius:50%;background:#ccd9e0}.months .note{margin-top:6px}
.bars{display:grid;gap:8px;margin-top:9px}.bars>div{display:grid;grid-template-columns:210px 1fr 38px 104px;align-items:center;gap:12px}.bars span{font-size:11.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bars i{height:9px;border-radius:5px;background:#e9f0f4}.bars u{display:block;height:100%;border-radius:5px;background:#1c6d99}.bars b{font-size:12.5px;font-weight:800;text-align:right}.bars small{font-size:10px;color:#5d7282}.few{margin-top:10px;font-size:11px;line-height:1.55;color:#42596a}
.rivals{width:100%;border-collapse:collapse;margin-top:10px;table-layout:fixed}.rivals th{font-size:10px;font-weight:700;text-align:left;color:#566c7c;padding:0 0 5px;border-bottom:1.5px solid #0d2c45;vertical-align:bottom}.rivals th svg text{font-size:9.5px;fill:#5d7282}.rivals th:nth-child(1){width:34px}.rivals th:nth-child(3){width:226px}.rivals th:nth-child(4){width:54px}.rivals th:nth-child(5){width:68px}.rivals th:nth-child(6){width:82px}
.rivals tr{break-inside:avoid}.rivals td{height:38px;border-bottom:1px solid #e3ebf0;font-size:11px;white-space:nowrap}.rivals td:first-child{font-weight:800;color:#5d7282;padding-left:8px}.rivals td:nth-child(2) span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-weight:600;line-height:1.3;white-space:normal;overflow:hidden;margin-right:14px}.rivals td svg{display:block}.rivals b{font-size:12.5px;font-weight:800}.rivals small{color:#5d7282}.star{color:#e2a013}
.rivals .mark{stroke:#e3ebf0}.rivals .path{stroke:#9db0bc;stroke-width:3}.rivals .better .path{stroke:#8ed1b4}.rivals .worse .path{stroke:#eeb0a6}.rivals .old{fill:#fff;stroke:#8198a6;stroke-width:1.6}.rivals .now{fill:#5b7383}.rivals .us td{background:#dceef7;border-color:#dceef7}.rivals .us td:first-child{border-radius:11px 0 0 11px;color:#10283a}.rivals .us td:last-child{border-radius:0 11px 11px 0}.rivals .us td:nth-child(2) span{font-weight:800}.rivals .us .now{fill:#1c6d99}.rivals .us .mark{stroke:#c3dfed}
.todo{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:9px}.todo li{display:flex;align-items:flex-start;gap:11px;padding:10px 14px;border:1px solid #dfe8ed;border-radius:14px;break-inside:avoid}.todo li>i{flex:none;width:15px;height:15px;margin-top:1px;border:1.7px solid #1c6d99;border-radius:5px}.todo div{flex:1;min-width:0}.todo strong{display:block;font-size:11.5px;line-height:1.45;font-weight:700}.todo+.note{margin-top:7px}.todo p{font-size:10.5px;color:#5d7282;margin-top:1px}`;
