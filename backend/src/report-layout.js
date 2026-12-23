// Layout único de todos os relatórios em PDF: completo, específico e Local Radar.
// Aqui só se monta o HTML. Quem transforma em PDF é o fluxo do N8N (Gotenberg).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dataUri = (file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
const FONT = dataUri(path.join(HERE, 'report-assets', 'manrope.woff2'), 'font/woff2');
const LOGO = dataUri(path.join(HERE, '..', '..', 'logo-horizontal-white.png'), 'image/png');
const INSTAGRAM = dataUri(path.join(HERE, 'report-assets', 'instagram.svg'), 'image/svg+xml');
const GOOGLE = dataUri(path.join(HERE, 'report-assets', 'google.svg'), 'image/svg+xml');
const RADAR_ICON = '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="21" stroke="#12a594" stroke-opacity=".28" stroke-width="2.5"/><circle cx="24" cy="24" r="13.5" stroke="#12a594" stroke-opacity=".5" stroke-width="2.5"/><path d="M24 10.5c-5.6 0-9.6 4.1-9.6 9.3 0 6.8 9.6 16.2 9.6 16.2s9.6-9.4 9.6-16.2c0-5.2-4-9.3-9.6-9.3z" fill="#12a594"/><circle cx="24" cy="19.8" r="3.7" fill="#fff"/></svg>';
const SITE_ICON = '<svg viewBox="0 0 48 48" fill="none" stroke="#6b5bd2" stroke-width="3"><circle cx="24" cy="24" r="18.5"/><path d="M5.5 24h37M24 5.5c5.2 5 7.8 11.2 7.8 18.5S29.2 37.5 24 42.5c-5.2-5-7.8-11.2-7.8-18.5S18.8 10.5 24 5.5z"/></svg>';

const CHANNELS = {
  instagram: { name: 'Instagram', color: '#d6336c', icon: `<img src="${INSTAGRAM}" alt="Instagram">` },
  google_business: { name: 'Google Business', color: '#1a73e8', icon: `<img src="${GOOGLE}" alt="Google">` },
  local_radar: { name: 'Local Radar', color: '#12a594', icon: RADAR_ICON },
  site_analytics: { name: 'Site', color: '#6b5bd2', icon: SITE_ICON }
};
export { FONT, LOGO, esc, has, num };
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const has = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const format = (value, digits = 0) => has(value) ? new Intl.NumberFormat('pt-BR', { maximumFractionDigits: digits }).format(Number(value)) : '—';
const num = value => format(value);
const dec = value => format(value, 2);
// Posição sempre com duas casas, para a coluna ficar alinhada.
const rankAvg = value => has(value) ? Number(value).toFixed(2).replace('.', ',') : '—';
const pct = value => has(value) ? format(value, 1) + '%' : '—';
const signed = value => has(value) ? (Number(value) > 0 ? '+' : '') + num(value) : '—';
const plural = (value, one, many) => `${num(value)} ${Number(value) === 1 ? one : many}`;
const shortDate = value => { const [, month, day] = String(value || '').slice(0, 10).split('-'); return day ? `${day}/${month}` : String(value || ''); };
const list = items => items.length > 1 ? items.slice(0, -1).join(', ') + ' e ' + items.at(-1) : items[0] || '';
const rows = value => Array.isArray(value) ? value : [];

export function periodLabel(competence = '') {
  const month = MONTHS[Number(String(competence).slice(5, 7)) - 1];
  return month ? `${month} de ${String(competence).slice(0, 4)}` : String(competence);
}

// Quanto cada concorrente aparece entre os 3 primeiros. Análises antigas não guardavam esse número:
// só dá para afirmar quando todas as posições ficaram dentro ou fora do Top 3.
export function competitorTop3(item = {}) {
  if (has(item.top3Percent ?? item.top3_percent)) return Number(item.top3Percent ?? item.top3_percent);
  if (!has(item.bestPosition) || !has(item.worstPosition)) return null;
  if (Number(item.bestPosition) > 3) return 0;
  return Number(item.worstPosition) <= 3 && has(item.appearancesPercent) ? Number(item.appearancesPercent) : null;
}

// ---------------------------------------------------------------- peças
function trend(current, previous, { lowerIsBetter = false, points = false } = {}) {
  if (!has(current) || !has(previous) || (!points && !lowerIsBetter && Number(previous) <= 0)) return '';
  const difference = Number(current) - Number(previous);
  if (Math.abs(difference) < 0.005) return '<em class="trend same">igual ao mês anterior</em>';
  const better = lowerIsBetter ? difference < 0 : difference > 0;
  if (lowerIsBetter) return `<em class="trend ${better ? 'up' : 'down'}"><b>${better ? 'melhorou' : 'piorou'} ${dec(Math.abs(difference))}</b> no mês</em>`;
  const text = points ? format(Math.abs(difference), 1) + ' p.p.' : pct(Math.abs(difference / Number(previous) * 100));
  return `<em class="trend ${better ? 'up' : 'down'}"><b>${difference > 0 ? '▲' : '▼'} ${text}</b> no mês</em>`;
}

const kpi = (label, value, help, extra = '', main = false) =>
  `<div class="kpi${main ? ' main' : ''}"><small>${esc(label)}</small><strong>${value}</strong>${extra}<p>${esc(help)}</p></div>`;

// Melhor dia do gráfico: a data na cor do canal e o número em um retângulo branco ao lado.
function peakTag(center, bottom, date, value, color, min, max) {
  const dateWidth = date ? date.length * 6.2 + 15 : 3, valueWidth = value.length * 6.6 + 14, width = dateWidth + valueWidth + 3;
  const left = Math.min(max - width, Math.max(min, center - width / 2)), top = bottom - 22, at = number => number.toFixed(1);
  return `<g class="peak"><rect x="${at(left)}" y="${at(top)}" width="${at(width)}" height="22" rx="8" fill="${color}"/>${date ? `<text x="${at(left + dateWidth / 2 + 1)}" y="${at(top + 14.8)}" text-anchor="middle">${esc(date)}</text>` : ''}<rect x="${at(left + dateWidth)}" y="${at(top + 3)}" width="${at(valueWidth)}" height="16" rx="5.5" fill="#fff"/><text x="${at(left + dateWidth + valueWidth / 2)}" y="${at(top + 15)}" text-anchor="middle" style="fill:${color};font-size:11px">${esc(value)}</text></g>`;
}

function lineChart(points, color, { title, unit, height = 190 }) {
  const data = points.filter(point => has(point.value));
  if (data.length < 2) return '';
  const width = 706, left = 46, right = 14, top = 34, bottom = 26;
  const values = data.map(point => Number(point.value)), peak = Math.max(...values), peakIndex = values.indexOf(peak);
  const magnitude = 10 ** Math.max(0, String(Math.ceil(peak)).length - 2);
  const max = Math.max(4, Math.ceil(peak / magnitude / 4) * 4 * magnitude);
  const x = index => left + index * (width - left - right) / (data.length - 1);
  const y = value => top + (height - top - bottom) * (1 - value / max);
  const line = values.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const grid = [0, .25, .5, .75, 1].map(ratio => {
    const at = y(max * ratio).toFixed(1);
    return `<line x1="${left}" x2="${width - right}" y1="${at}" y2="${at}" class="${ratio ? '' : 'base'}"/><text x="${left - 8}" y="${Number(at) + 3.5}" text-anchor="end">${num(max * ratio)}</text>`;
  }).join('');
  const ticks = [...new Set([0, .25, .5, .75, 1].map(ratio => Math.round((data.length - 1) * ratio)))]
    .map(index => `<text x="${x(index).toFixed(1)}" y="${height - 7}" text-anchor="${index === 0 ? 'start' : index === data.length - 1 ? 'end' : 'middle'}">${esc(shortDate(data[index].date))}</text>`).join('');
  const px = x(peakIndex), py = y(peak), id = 'g' + color.slice(1) + height;
  return `<div class="panel"><h3>${esc(title)}</h3><svg class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <g class="grid">${grid}</g><polygon points="${left},${y(0).toFixed(1)} ${line} ${(width - right).toFixed(1)},${y(0).toFixed(1)}" fill="url(#${id})"/>
    <polyline points="${line}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5" fill="#fff" stroke="${color}" stroke-width="3"/>
    ${peakTag(px, py - 9, shortDate(data[peakIndex].date), num(peak), color, left, width - right)}
    ${ticks}</svg><p class="note">${esc(unit)}</p></div>`;
}

function bars(items, color, { title, note = '', limit = 6, empty = 'Sem dados neste mês.' }) {
  const shown = items.slice(0, limit), max = Math.max(1, ...shown.map(item => Number(item.value) || 0));
  return `<div class="panel"><h3>${esc(title)}</h3>${note ? `<p class="note top">${esc(note)}</p>` : ''}${shown.length ? `<div class="bars">${shown.map(item =>
    `<div><span>${esc(item.label)}</span><b>${esc(item.display ?? num(item.value))}</b><i><u style="width:${Math.max(Number(item.value) ? 2 : 0, (Number(item.value) || 0) / max * 100).toFixed(1)}%;background:${item.color || color}"></u></i></div>`).join('')}</div>` : `<p class="empty">${esc(empty)}</p>`}</div>`;
}

const insight = (sentences, title = 'O que isso quer dizer') => {
  const valid = sentences.filter(Boolean);
  return valid.length ? `<div class="insight"><h3>${esc(title)}</h3><ul>${valid.map(text => `<li>${esc(text)}</li>`).join('')}</ul></div>` : '';
};

const peakOf = points => points.reduce((best, point) => has(point.value) && (!best || Number(point.value) > Number(best.value)) ? point : best, null);

// ---------------------------------------------------------------- páginas de cada canal
function instagramPages(data, previous = {}) {
  // O Instagram chega do N8N com o dia em `label` (dd/mm), e não em `date`.
  const days = list => rows(list).map(day => ({ date: day.date || day.label, value: day.value }));
  const daily = days(data.views_diarias_custom ?? data.views_daily), reach = days(data.alcance_diario_custom ?? data.reach_daily);
  const best = peakOf(daily), balance = data.saldo_liquido;
  return [{
    channel: 'instagram', spread: daily.length > 1, title: 'Instagram', subtitle: 'Visibilidade e relacionamento com a audiência',
    body: `<div class="kpis lead">${kpi('Visualizações', num(data.views_total), 'Vezes em que os conteúdos apareceram na tela. A mesma pessoa pode contar mais de uma vez.', trend(data.views_total, previous?.views_total), true)}
      ${kpi('Alcance', num(data.alcance_total), 'Contas diferentes que viram algum conteúdo.', trend(data.alcance_total, previous?.alcance_total))}
      ${kpi('Interações', num(data.interacoes_total), 'Curtidas, comentários, envios e salvamentos.', trend(data.interacoes_total, previous?.interacoes_total))}
      ${kpi('Cliques no link', num(data.cliques_total), 'Toques no link do perfil.', trend(data.cliques_total, previous?.cliques_total))}</div>
      <h2 class="block">Crescimento da comunidade</h2>
      <div class="strip"><div><small>Seguidores agora</small><strong>${num(data.seguidores_atuais)}</strong></div><div><small>Chegaram</small><strong class="good">${has(data.seguidores_ganhos) ? '+' : ''}${num(data.seguidores_ganhos)}</strong></div><div><small>Saíram</small><strong>${Number(data.seguidores_perdidos) > 0 ? '−' : ''}${num(data.seguidores_perdidos)}</strong></div><div><small>Saldo do mês</small><strong class="${Number(balance) > 0 ? 'good' : ''}">${signed(balance)}</strong></div></div>
      ${lineChart(daily, CHANNELS.instagram.color, { title: 'Visualizações por dia', unit: 'Mostra em quais dias o conteúdo chamou mais atenção.' })}
      ${lineChart(reach, '#7b3fb5', { title: 'Alcance por dia', unit: 'Contas diferentes alcançadas em cada dia.', height: 164 })}
      ${insight([
        best && Number(best.value) > 0 ? `O melhor dia foi ${shortDate(best.date)}, com ${plural(best.value, 'visualização', 'visualizações')}.` : '',
        Number(data.alcance_total) > 0 && has(data.views_total) ? `Cada conta alcançada viu os conteúdos ${dec(Math.round(data.views_total / data.alcance_total * 10) / 10)} vezes, em média.` : '',
        has(balance) ? Number(balance) > 0 ? `O perfil terminou o mês com ${plural(balance, 'seguidor', 'seguidores')} a mais.` : Number(balance) < 0 ? `O perfil terminou o mês com ${plural(Math.abs(balance), 'seguidor', 'seguidores')} a menos.` : 'O número de seguidores ficou estável no mês.' : ''
      ])}`
  }];
}

function googlePages(data, previous = {}) {
  const perf = data.performance || {}, imp = perf.impressions || {}, act = perf.actions || {};
  const before = previous?.performance || {}, bImp = before.impressions || {}, bAct = before.actions || {};
  const dayViews = day => ['DESKTOP_MAPS', 'DESKTOP_SEARCH', 'MOBILE_MAPS', 'MOBILE_SEARCH'].reduce((sum, key) => sum + Number(day['BUSINESS_IMPRESSIONS_' + key] || 0), Number(day.impressions || 0));
  const daily = rows(perf.daily).map(day => ({ date: day.date, value: dayViews(day) }));
  const words = rows(data.keywords).length ? data.keywords : rows(perf.search_keywords);
  const terms = words.map(item => ({
    label: item.keyword || 'Termo', value: has(item.value) ? Number(item.value) : Number(item.threshold || 0) / 2,
    display: has(item.value) ? num(item.value) : has(item.threshold) ? `menos de ${num(item.threshold)}` : '—'
  }));
  const search = Number(imp.mobile_search || 0) + Number(imp.desktop_search || 0), maps = Number(imp.mobile_maps || 0) + Number(imp.desktop_maps || 0), best = peakOf(daily);
  const actions = [['ligações', act.calls], ['pedidos de rota', act.directions], ['visitas ao site', act.website], ['reservas', act.bookings]].filter(item => Number(item[1]) > 0).sort((a, b) => b[1] - a[1]);
  return [{
    channel: 'google_business', spread: daily.length > 1, title: 'Perfil no Google', subtitle: 'Como as pessoas encontraram e acionaram o perfil',
    body: `<div class="kpis lead">${kpi('Vezes que o perfil apareceu', num(imp.total), 'Na Pesquisa Google e no Google Maps, somando celular e computador.', trend(imp.total, bImp.total), true)}
      ${kpi('Ações no perfil', num(act.total), 'Ligações, rotas, visitas ao site e reservas.', trend(act.total, bAct.total))}
      ${kpi('Ligações', num(act.calls), 'Toques no botão de ligar.', trend(act.calls, bAct.calls))}
      ${kpi('Rotas', num(act.directions), 'Pedidos de como chegar.', trend(act.directions, bAct.directions))}</div>
      <div class="columns">${bars([
        { label: 'Pesquisa no celular', value: imp.mobile_search, color: '#4285f4' }, { label: 'Pesquisa no computador', value: imp.desktop_search, color: '#ea4335' },
        { label: 'Maps no celular', value: imp.mobile_maps, color: '#34a853' }, { label: 'Maps no computador', value: imp.desktop_maps, color: '#fbbc05' }
      ], CHANNELS.google_business.color, { title: 'Onde o perfil apareceu' })}
      <div class="panel mini"><h3>Outras ações</h3><div><strong>${num(act.website)}</strong><span>visitas ao site pelo perfil</span></div><div><strong>${num(act.bookings)}</strong><span>reservas feitas pelo Google</span></div><div><strong>${pct(perf.interaction_rate)}</strong><span>das vezes em que o perfil apareceu geraram uma ação</span></div></div></div>
      ${lineChart(daily, CHANNELS.google_business.color, { title: 'Aparições por dia', unit: 'Soma da Pesquisa e do Maps em cada dia.', height: 172 })}
      ${bars(terms, CHANNELS.google_business.color, { title: 'O que as pessoas digitaram para encontrar o perfil', limit: 6, empty: 'O Google não informou os termos deste mês.' })}
      ${insight([
        search + maps > 0 ? `${pct(Math.round(Math.max(search, maps) / (search + maps) * 100))} das aparições vieram ${search >= maps ? 'da Pesquisa Google' : 'do Google Maps'}.` : '',
        actions.length ? `As ações mais comuns foram ${list(actions.slice(0, 2).map(([label, value]) => `${label} (${num(value)})`))}.` : '',
        best && Number(best.value) > 0 ? `O dia com mais aparições foi ${shortDate(best.date)}, com ${num(best.value)}.` : ''
      ])}`
  }];
}

function radarMap(map) {
  if (!map?.available) return '<p class="empty map-empty">O mapa não pôde ser carregado desta vez.</p>';
  const width = Number(map.width || 640), height = Number(map.height || 430), scale = 706 / width;
  const points = rows(map.points).map(point => ({ ...point, x: Number(point.x_percent || 0) * width / 100 * scale, y: Number(point.y_percent || 0) * height / 100 * scale }));
  const at = new Map(points.map(point => [point.row + ':' + point.col, point]));
  const lines = points.flatMap(point => [at.get(point.row + ':' + (point.col + 1)), at.get((point.row + 1) + ':' + point.col)].filter(Boolean)
    .map(other => `<line x1="${point.x.toFixed(1)}" y1="${point.y.toFixed(1)}" x2="${other.x.toFixed(1)}" y2="${other.y.toFixed(1)}"/>`)).join('');
  const dots = points.map(point => `<g class="${rankClass(point.position)}"><circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="13"/><text x="${point.x.toFixed(1)}" y="${(point.y + 4).toFixed(1)}">${point.position ?? '–'}</text></g>`).join('');
  return `<div class="map" style="height:${(height * scale).toFixed(0)}px"><img src="data:${esc(map.mime_type)};base64,${map.data_base64}" alt=""><svg viewBox="0 0 706 ${(height * scale).toFixed(0)}"><g class="mesh">${lines}</g>${dots}</svg></div>`;
}
const rankClass = position => position === null || position === undefined ? 'r0' : position <= 3 ? 'r3' : position <= 10 ? 'r10' : 'r11';

function radarPages(data, { clientName }) {
  const scan = data.radar || {}, summary = scan.summary || {}, metrics = data.comparison?.metrics || {}, change = data.comparison?.point_comparison;
  const grid = scan.grid_size || 5, before = key => metrics[key]?.available ? metrics[key].previous : null;
  const top3 = Number(summary.top3Percent ?? 0), top10 = Number(summary.top10Percent ?? 0);
  const all = rows(data.competitors), target = all.find(item => item.isTarget), rank = target ? all.indexOf(target) + 1 : 0;
  const shown = all.slice(0, 18);
  if (target && !shown.includes(target)) shown[shown.length - 1] = target;
  const exact = shown.every(item => (item.isTarget ? has(summary.top3Percent) : competitorTop3(item) !== null));
  const pages = [{
    channel: 'local_radar', title: 'Local Radar', subtitle: `Em que posição o perfil aparece em cada região${scan.keyword ? ` para “${scan.keyword}”` : ''}`,
    body: `<div class="kpis">${kpi('Posição média', rankAvg(summary.averagePosition), 'Quanto mais perto de 1, melhor.', trend(summary.averagePosition, before('average_position'), { lowerIsBetter: true }), true)}
      ${kpi('Entre os 3 primeiros', pct(top3), 'Dos pontos do mapa.', trend(top3, before('top3'), { points: true }))}
      ${kpi('Entre os 10 primeiros', pct(top10), 'Dos pontos do mapa.', trend(top10, before('top10'), { points: true }))}
      ${kpi('Não apareceu', pct(summary.notFoundPercent), 'Pontos sem o perfil no resultado.')}</div>
      <h2 class="block">Mapa da análise</h2>
      <p class="note top">Simulamos a busca em ${num(summary.totalPoints || grid * grid)} pontos da cidade${has(scan.radius_km) ? `, num raio de ${dec(scan.radius_km)} km` : ''}. O número em cada círculo é a posição do perfil ali.</p>
      ${radarMap(data.map)}
      <div class="legend"><span class="r3"><i></i>1º ao 3º lugar</span><span class="r10"><i></i>4º ao 10º lugar</span><span class="r11"><i></i>11º em diante</span><span class="r0"><i></i>Não apareceu</span></div>
      ${insight([
        top3 >= 70 ? 'O perfil está entre os 3 primeiros na maior parte da cidade.' : top10 >= 70 ? 'O perfil já aparece entre os 10 primeiros na maior parte da cidade. O próximo passo é chegar aos 3 primeiros.' : 'Ainda há regiões onde o perfil aparece longe do topo, com espaço para crescer.',
        has(summary.bestPosition) ? `A melhor posição foi ${num(summary.bestPosition)}º lugar e a pior, ${num(summary.worstPosition)}º.` : '',
        change?.available ? `Em relação ao mês anterior, melhorou em ${plural(change.improved, 'ponto', 'pontos')}, piorou em ${num(change.worsened)} e ficou igual em ${num(change.stable)}.` : ''
      ])}`
  }];
  if (shown.length) {
    const move = item => {
      if (!has(item.previous_rank) || !has(item.current_rank)) return '';
      const difference = Number(item.previous_rank) - Number(item.current_rank);
      return difference ? `<em class="${difference > 0 ? 'up' : 'down'}">${difference > 0 ? '▲' : '▼'}${Math.abs(difference)}</em>` : '';
    };
    const rated = shown.some(item => has(item.rating)), leader = all.find(item => !item.isTarget);
    pages.push({
      channel: 'local_radar', title: 'Ranking da região', subtitle: `Quem aparece junto com o perfil${scan.keyword ? ` para “${scan.keyword}”` : ''}`,
      body: `${rank ? `<div class="place"><strong>${rank}º</strong><div><b>${esc(clientName)}</b><p>lugar entre ${plural(all.length, 'perfil encontrado', 'perfis encontrados')}, pela posição média no mapa.</p></div></div>` : ''}
        <table class="ranking"><thead><tr><th>#</th><th>Perfil</th><th>Posição média</th><th>Melhor e pior</th><th>${exact ? 'Entre os 3 primeiros' : 'Entre os 10 primeiros'}</th>${rated ? '<th>Avaliação</th>' : ''}</tr></thead><tbody>${shown.map(item => {
          const share = item.isTarget ? (exact ? top3 : top10) : exact ? competitorTop3(item) : item.top10Percent;
          return `<tr class="${item.isTarget ? 'target' : ''}"><td>${all.indexOf(item) + 1}${move(item)}</td><td><span>${esc(item.isTarget ? clientName : item.name || 'Perfil')}</span></td><td><b>${rankAvg(item.averagePosition)}</b></td><td>${has(item.bestPosition) ? `${num(item.bestPosition)}º a ${num(item.worstPosition)}º` : '—'}</td><td><span class="meter"><i style="width:${Math.min(100, Number(share) || 0)}%"></i></span>${pct(share)}</td>${rated ? `<td>${has(item.rating) ? `<span class="star">★</span> ${format(item.rating, 1)} <small>(${num(item.rating_count)})</small>` : '—'}</td>` : ''}</tr>`;
        }).join('')}</tbody></table>
        ${insight([
          leader ? `Quem lidera a região é ${leader.name}, com posição média ${rankAvg(leader.averagePosition)}.` : '',
          rank > 1 && target && has(target.averagePosition) && has(all[rank - 2]?.averagePosition) ? `O perfil logo à frente é ${all[rank - 2].name}, com ${rankAvg(all[rank - 2].averagePosition)}. A diferença para ele é de ${rankAvg(target.averagePosition - all[rank - 2].averagePosition)}.` : rank === 1 ? 'O perfil é o primeiro colocado da região.' : '',
          'A posição média considera só os pontos em que cada perfil apareceu.'
        ])}`
    });
  }
  return pages;
}

function sitePages(data, previous = {}) {
  const summary = data.summary || {}, before = previous?.summary || {}, color = CHANNELS.site_analytics.color;
  const daily = rows(data.timeline).map(day => ({ date: day.date || day.label, value: day.views })), best = peakOf(daily), first = rows(data.pages)[0];
  const top = (items, label) => rows(items).map(item => ({ label: label(item) || 'Não identificado', value: item.views })).sort((a, b) => b.value - a.value);
  return [{
    channel: 'site_analytics', spread: daily.length > 1, title: 'Site', subtitle: 'Quem visitou e o que mais chamou atenção',
    body: `<div class="kpis lead">${kpi('Visualizações', num(summary.views), 'Páginas abertas. Um visitante pode abrir várias.', trend(summary.views, before.views), true)}
      ${kpi('Visitantes', num(summary.visitors), 'Pessoas diferentes, em estimativa.', trend(summary.visitors, before.visitors))}
      ${kpi('Sessões', num(summary.sessions), 'Visitas ao site.', trend(summary.sessions, before.sessions))}
      ${kpi('Média por dia', num(summary.daily_average), 'Páginas abertas por dia.')}</div>
      ${lineChart(daily, color, { title: 'Visualizações por dia', unit: 'Páginas abertas em cada dia do mês.', height: 180 })}
      <div class="columns">${bars(top(data.pages, item => item.title || item.page_title || item.path), color, { title: 'Páginas mais vistas', limit: 6 })}${bars(top(data.cities, item => [item.city, item.state].filter(Boolean).join(' - ')), color, { title: 'Cidades', limit: 6 })}</div>
      <div class="columns">${bars(top(data.sources, item => item.source || item.label), color, { title: 'De onde vieram', limit: 5 })}${bars(top(data.devices, item => item.device || item.label), color, { title: 'Aparelhos usados', limit: 5 })}</div>
      ${insight([
        best && Number(best.value) > 0 ? `O dia com mais acessos foi ${shortDate(best.date)}, com ${plural(best.value, 'página aberta', 'páginas abertas')}.` : '',
        first ? `A página mais vista foi “${first.title || first.page_title || first.path}”.` : '',
        Number(summary.visitors) > 0 && has(summary.views) ? `Cada visitante abriu ${dec(Math.round(summary.views / summary.visitors * 10) / 10)} páginas, em média.` : ''
      ])}`
  }];
}

// ---------------------------------------------------------------- capa e visão geral
function summaryPage(sources) {
  const insta = sources.instagram, google = sources.google_business?.performance, radar = sources.local_radar?.radar?.summary, site = sources.site_analytics?.summary;
  const cards = [
    insta && ['instagram', num(insta.alcance_total), 'contas alcançadas', [['Visualizações', num(insta.views_total)], ['Interações', num(insta.interacoes_total)], ['Saldo de seguidores', signed(insta.saldo_liquido)]]],
    google && ['google_business', num(google.impressions?.total), 'vezes que o perfil apareceu', [['Ações no perfil', num(google.actions?.total)], ['Ligações', num(google.actions?.calls)], ['Rotas', num(google.actions?.directions)]]],
    radar && ['local_radar', rankAvg(radar.averagePosition), 'posição média no mapa', [['Entre os 3 primeiros', pct(radar.top3Percent)], ['Entre os 10 primeiros', pct(radar.top10Percent)], ['Melhor posição', has(radar.bestPosition) ? num(radar.bestPosition) + 'º' : '—']]],
    site && ['site_analytics', num(site.views), 'páginas abertas', [['Visitantes', num(site.visitors)], ['Sessões', num(site.sessions)], ['Média por dia', num(site.daily_average)]]]
  ].filter(Boolean);
  return {
    channel: '', title: 'Visão geral dos canais', subtitle: 'O mês inteiro em uma página',
    body: `<div class="overview">${cards.map(([key, value, label, items]) => `<article style="--c:${CHANNELS[key].color}"><header><span class="icon">${CHANNELS[key].icon}</span><h2>${CHANNELS[key].name}</h2></header><strong>${value}</strong><p>${esc(label)}</p><dl>${items.map(([name, amount]) => `<div><dt>${esc(name)}</dt><dd>${amount}</dd></div>`).join('')}</dl></article>`).join('')}</div>
      ${insight([
        insta && 'No Instagram, as pessoas conhecem o trabalho e criam confiança.',
        google && 'No Google, quem já procura atendimento encontra o contato, a rota e o telefone.',
        radar && 'O Local Radar mostra a força do perfil em cada região da cidade.',
        site && 'O site recebe quem quer saber mais antes de marcar uma consulta.',
        'Cada canal mede de um jeito próprio, por isso os números não devem ser somados.'
      ], 'Como ler os canais em conjunto')}`
  };
}

function coverPage(clientName, label, keys, starts) {
  const [month, , year] = label.split(' ');
  return `<section class="page cover"><svg class="rings" viewBox="0 0 794 1123" fill="none">${[120, 210, 310, 420, 540, 670].map((radius, index) => `<circle cx="720" cy="210" r="${radius}" stroke="#5fb8e4" stroke-opacity="${(.34 - index * .05).toFixed(2)}" stroke-width="1.4"/>`).join('')}</svg>
    <img class="brand" src="${LOGO}" alt="LEME"><div class="cover-title"><span>Relatório mensal</span><h1>${esc(month)}<small>${esc(year || '')}</small></h1></div>
    <div class="cover-client"><small>Preparado para</small><strong>${esc(clientName)}</strong></div>
    <div class="cover-index"><small>Neste relatório</small><div>${keys.map((key, index) => `<div><span class="icon">${CHANNELS[key].icon}</span><b>${CHANNELS[key].name}</b><em>página ${starts[index]}</em></div>`).join('')}</div></div></section>`;
}

/**
 * sources: mesmas partes do relatório mensal (só entra o que existir). previous: as mesmas partes do mês anterior.
 * note: texto no lugar do mês, usado nas análises avulsas do Local Radar.
 */
export function buildReportHtml({ client = {}, competence = '', sources = {}, previous = {}, note = '' }) {
  const clientName = client.nome_cliente || 'Cliente', label = note || periodLabel(competence);
  const builders = { instagram: instagramPages, google_business: googlePages, local_radar: radarPages, site_analytics: sitePages };
  const keys = Object.keys(builders).filter(key => sources[key]);
  if (!keys.length) throw new Error('Nenhuma parte do relatório tem dados.');
  const cover = keys.length > 1 && !note, period = sources.google_business?.performance?.period, pages = [], starts = [];
  for (const key of keys) {
    starts.push(pages.length + (cover ? 2 : 1));
    pages.push(...builders[key](sources[key], key === 'local_radar' ? { clientName } : previous[key] || {}));
  }
  if (cover) pages.push(summaryPage(sources));
  const total = pages.length + (cover ? 1 : 0);
  const html = pages.map((page, index) => {
    // O Local Radar fica sem logo na página; os demais canais trazem o seu.
    const icon = page.channel && page.channel !== 'local_radar' ? `<span class="icon">${CHANNELS[page.channel].icon}</span>` : '';
    return `<section class="page ${page.channel || 'overview-page'}"><header class="mast">${icon}<div class="heading"><h1>${esc(page.title)}</h1><p>${esc(page.subtitle)}</p></div><div class="who"><img src="${LOGO}" alt="LEME"><b>${esc(clientName)}</b><span>${esc(note && page.channel === 'google_business' && period?.start_date ? `${shortDate(period.start_date)} a ${shortDate(period.end_date)}/${String(period.end_date).slice(0, 4)}` : label)}</span></div></header><main${page.spread ? ' class="spread"' : ''}>${page.body}</main><footer><span>LEME Marketing Médico</span><span>${index + (cover ? 2 : 1)} de ${total}</span></footer></section>`;
  }).join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc('Relatório - ' + clientName)}</title><style>${CSS}</style></head><body>${cover ? coverPage(clientName, label, keys, starts) : ''}${html}</body></html>`;
}

// Avaliações sem resposta com a sugestão de cada uma, para o cliente aprovar.
// O tamanho dos textos varia muito, então aqui a página quebra sozinha e o cabeçalho se repete.
export function buildRepliesHtml({ clientName = 'Cliente', average = null, total = 0, unanswered = 0, items = [], date = '' }) {
  const star = '<svg viewBox="0 0 24 24"><path d="m12 2 3 6.500 7 .8-5.200 4.800 1.400 7L12 17.600 5.800 21.100l1.400-7L2 9.300l7-.8z"/></svg>';
  const stars = count => `<span class="stars">${[1, 2, 3, 4, 5].map(index => index <= count ? star : star.replace('<svg', '<svg class="off"')).join('')}</span>`;
  const critical = items.filter(item => item.stars && item.stars <= 3), good = items.filter(item => !critical.includes(item));
  let number = 0;
  const card = item => `<tr><td><article class="reply-card${item.stars && item.stars <= 3 ? ' care' : ''}"><b class="n">${item.number || (number += 1)}</b><div><header><strong>${esc(item.author)}</strong>${stars(item.stars)}<span>${esc(item.date)}</span></header>${item.text ? `<p class="said">${esc(item.text)}</p>` : '<p class="said none">Só estrelas, sem texto</p>'}<div class="answer"><small>Sugestão de resposta</small><p>${esc(item.reply)}</p></div></div></article></td></tr>`;
  const group = (title, note, entries) => entries.length ? `<tr class="group"><td><h2>${title}</h2><p>${note}</p></td></tr>${entries.map(card).join('')}` : '';
  const kpis = [['Nota média', average ? format(average, 1) : '—'], ['Avaliações no perfil', num(total)], ['Sem resposta', num(unanswered)], ['Neste documento', num(items.length)]];
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc('Respostas - ' + clientName)}</title><style>${CSS}${REPLIES_CSS}</style></head><body class="google_business replies"><table><thead><tr><td><div class="mast"><span class="icon">${CHANNELS.google_business.icon}</span><div class="heading"><h1>Respostas às avaliações</h1><p>Sugestões para o seu perfil no Google</p></div><div class="who"><img src="${LOGO}" alt="LEME"><b>${esc(clientName)}</b><span>${esc(date)}</span></div></div></td></tr></thead><tfoot><tr><td><div class="foot-space"></div></td></tr></tfoot><tbody>
<tr><td><div class="kpis">${kpis.map(([label, value]) => `<div class="kpi"><small>${label}</small><strong>${value}</strong></div>`).join('')}</div><div class="how"><h3>Como aprovar</h3><p>Leia cada sugestão e nos diga quais podemos publicar. Se quiser mudar alguma, é só citar o número. A resposta aparece no Google com o nome do seu perfil.</p><p>Os textos não confirmam que a pessoa foi atendida, por causa do sigilo médico.</p></div></td></tr>
${group('Merecem mais atenção', 'Avaliações de 3 estrelas ou menos.', critical)}${group(critical.length ? 'Demais avaliações' : 'Avaliações', 'Responder mostra cuidado para quem está pesquisando.', good)}</tbody></table><footer><span>LEME Marketing Médico</span><span>${esc(clientName)}</span></footer></body></html>`;
}

const REPLIES_CSS = `
.replies table{width:210mm;border-collapse:collapse;table-layout:fixed}.replies td{padding:0 44px}.replies thead td{padding:0 0 18px}.replies .foot-space{height:50px}
.replies tr{break-inside:avoid}.replies .group{break-after:avoid}.replies>footer{position:fixed;left:0;right:0;bottom:0;background:#fff}
.replies .kpi strong{margin-bottom:0}.how{margin-top:12px;padding:14px 18px;border-radius:15px;background:#eaf2fd}.how h3{font-size:12.5px;font-weight:800;margin-bottom:3px}.how p{font-size:11px;color:#2c4456}
.group h2{font-size:16px;font-weight:800;letter-spacing:-.3px;margin-top:20px}.group p{color:#5d7282;margin-bottom:10px}
.reply-card{display:flex;gap:14px;padding:15px 18px;margin-bottom:11px;border:1px solid #dfe8ed;border-radius:15px}.reply-card>div{flex:1;min-width:0}.reply-card .n{flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#1a73e8;color:#fff;font-size:11px;font-weight:800}.care .n{background:#c2412f}
.reply-card header{display:flex;flex-wrap:wrap;align-items:center;gap:3px 10px;min-height:26px}.reply-card header strong{font-size:13px;font-weight:800}.reply-card header>span:last-child{color:#5d7282;font-size:10.5px}
.stars{display:inline-flex;gap:1px}.stars svg{width:13px;height:13px;fill:#f2a60c}.stars .off{fill:#d5dfe5}
.said{font-size:11.5px;line-height:1.55;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere}.said.none{display:inline-block;padding:2px 9px;border-radius:6px;background:#eef2f5;color:#5d7282;font-size:10.5px}
.answer{margin-top:11px;padding:11px 14px;border-radius:12px;background:#eef8f2}.answer small{font-size:10px;font-weight:800;color:#0b6b48}.answer p{font-size:11.5px;line-height:1.55;margin-top:2px;white-space:pre-wrap;overflow-wrap:anywhere}`;

const CSS = `@font-face{font-family:Manrope;src:url(${FONT}) format('woff2');font-weight:400 800}
@page{size:A4 portrait;margin:0}*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:Manrope,Arial,sans-serif;color:#10283a;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-size:11px;line-height:1.45}
.page{position:relative;width:210mm;height:297mm;overflow:hidden;page-break-after:always;display:flex;flex-direction:column}.page:last-child{page-break-after:auto}
.instagram{--c:#d6336c;--bar:linear-gradient(90deg,#feda75,#fa7e1e,#d62976,#962fbf,#4f5bd5);--glow:#b32a78}
.google_business{--c:#1a73e8;--bar:linear-gradient(90deg,#4285f4 0 25%,#ea4335 25% 50%,#fbbc05 50% 75%,#34a853 75%);--glow:#1a5fc0}
.local_radar{--c:#12a594;--bar:linear-gradient(90deg,#12a594,#5fd3b4);--glow:#0e7d74}
.site_analytics{--c:#6b5bd2;--bar:linear-gradient(90deg,#6b5bd2,#a99df0);--glow:#5546b4}
.overview-page{--c:#2f8fc0;--bar:linear-gradient(90deg,#2f8fc0,#8fd0ee);--glow:#23749f}
.mast{position:relative;height:122px;flex:none;padding:0 44px;display:flex;align-items:center;gap:16px;color:#fff;background:radial-gradient(420px 260px at 0 0,var(--glow),transparent 78%),#0b2235}
.mast::after{content:'';position:absolute;inset:auto 0 0;height:6px;background:var(--bar)}
.icon{display:grid;place-items:center;flex:none;width:58px;height:58px;border-radius:17px;background:#fff}.icon img,.icon svg{width:36px;height:36px;display:block}
.heading{flex:1;min-width:0}.heading h1{font-size:27px;line-height:1.1;font-weight:800;letter-spacing:-.6px}.heading p{margin-top:5px;font-size:12px;line-height:1.35;color:#d5e3ec}
.who{flex:none;max-width:215px;text-align:right;display:flex;flex-direction:column;align-items:flex-end;font-size:10.5px;line-height:1.4}.who img{width:112px;margin-bottom:9px}.who b{font-weight:700}.who span{color:#b9cedb}
main{flex:1;padding:20px 44px 0;display:flex;flex-direction:column;gap:13px;min-height:0}main.spread{justify-content:space-between}main.spread .insight{margin-top:0}
footer{flex:none;height:40px;margin:0 44px;border-top:1px solid #e3ebf0;display:flex;align-items:center;justify-content:space-between;font-size:9.5px;color:#5d7282}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.kpis.lead{grid-template-columns:1.35fr 1fr 1fr 1fr}
.kpi{padding:14px 15px;border-radius:15px;background:#f3f7f9;display:flex;flex-direction:column}.kpi small{font-size:10.5px;font-weight:700;color:#42596a}.kpi strong{font-size:25px;line-height:1.2;font-weight:800;letter-spacing:-.7px;margin:3px 0 4px}
.kpi p{font-size:10px;line-height:1.4;color:#566c7c;margin-top:auto;padding-top:4px}.kpi.main{background:var(--c);color:#fff}.kpi.main small,.kpi.main p{color:#fff}.kpi.main strong{font-size:32px}
.trend{align-self:flex-start;font-style:normal;font-size:9.6px;padding:2px 8px;border-radius:20px;background:#e4ebef;color:#42596a}.trend b{font-weight:800}.trend.up{background:#d8f2e6;color:#0b6b48}.trend.down{background:#fde5e2;color:#a5301f}.kpi.main .trend{background:#fff}
.block{font-size:15px;font-weight:800;letter-spacing:-.2px;margin-top:2px;margin-bottom:-5px}
.strip{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid #dfe8ed;border-radius:15px;padding:13px 0}.strip div{padding:0 17px;border-left:1px solid #dfe8ed}.strip div:first-child{border:0}.strip small{display:block;font-size:10px;font-weight:600;color:#566c7c}.strip strong{font-size:20px;font-weight:800;letter-spacing:-.4px}.good{color:#0f7d55}
.panel{min-width:0}.panel h3{font-size:12.5px;font-weight:800;margin-bottom:4px}.note{font-size:10.2px;color:#5d7282}.note.top{margin-bottom:-4px}.panel .note.top{margin-bottom:5px}.empty{padding:22px;border-radius:13px;background:#f3f7f9;text-align:center;color:#5d7282}
.chart{display:block;font-family:Manrope,Arial,sans-serif}.chart text{font-size:10px;fill:#5d7282}.grid line{stroke:#e6edf1;stroke-width:1}.grid .base{stroke:#bfcdd6}.peak text{fill:#fff;font-weight:800;font-size:10px}
.columns{display:grid;grid-template-columns:1fr 1fr;gap:26px}
.bars{display:grid;gap:7px}.bars div{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;align-items:baseline}.bars span{font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bars b{font-size:10.5px;font-weight:800}.bars i{grid-column:1/-1;height:6px;border-radius:4px;background:#e9eff3;overflow:hidden}.bars u{display:block;height:100%;border-radius:4px}
.mini div{display:grid;grid-template-columns:62px 1fr;gap:10px;align-items:center;padding:7px 0;border-top:1px solid #e3ebf0}.mini h3+div{border:0}.mini strong{font-size:18px;font-weight:800}.mini span{font-size:10.2px;color:#42596a}
.insight{margin-top:auto;margin-bottom:16px;padding:14px 18px;border-radius:15px;background:color-mix(in srgb,var(--c) 9%,#fff)}.insight h3{font-size:12px;font-weight:800;color:color-mix(in srgb,var(--c) 72%,#0b2235);margin-bottom:4px}.insight ul{list-style:none;display:grid;gap:3px}.insight li{font-size:11px;padding-left:14px;position:relative}.insight li::before{content:'';position:absolute;left:0;top:6px;width:5px;height:5px;border-radius:50%;background:var(--c)}
.map{position:relative;width:706px;border-radius:16px;overflow:hidden;background:#e8eef0}.map img,.map svg{position:absolute;inset:0;width:100%;height:100%}.map-empty{height:300px;display:grid;place-items:center}.mesh line{stroke:#0b2235;stroke-opacity:.28;stroke-width:1.1}
.map circle{stroke:#fff;stroke-width:2.4}.map text{font-size:11px;font-weight:800;text-anchor:middle;fill:#fff;font-family:Manrope,Arial,sans-serif}
.r3 circle,.r3 i{fill:#0f8a5f;background:#0f8a5f}.r10 circle,.r10 i{fill:#f2b632;background:#f2b632}.map .r10 text{fill:#10283a}.r11 circle,.r11 i{fill:#cf3d4f;background:#cf3d4f}.r0 circle,.r0 i{fill:#667a89;background:#667a89}
.legend{display:flex;gap:20px;font-size:10.2px;font-weight:600;color:#42596a}.legend span{display:flex;align-items:center;gap:6px}.legend i{width:11px;height:11px;border-radius:50%}
.place{display:flex;align-items:center;gap:18px;padding:15px 20px;border-radius:16px;background:var(--c);color:#fff}.place>strong{font-size:40px;line-height:1;font-weight:800;letter-spacing:-1px}.place b{font-size:15px;font-weight:800}.place p{font-size:11px}
.ranking{width:100%;border-collapse:collapse;font-size:11px}.ranking th{font-size:10px;font-weight:700;text-align:left;color:#566c7c;padding:0 8px 8px;border-bottom:2px solid #0b2235}.ranking td{padding:9.5px 8px;border-bottom:1px solid #e3ebf0;vertical-align:middle}.ranking td:nth-child(2) span{display:block;width:232px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ranking .target td:nth-child(2) span{font-weight:800}.ranking td:first-child{font-weight:800;white-space:nowrap;width:52px}.ranking td em{font-style:normal;font-size:8.5px;margin-left:5px;color:#a5301f}.ranking td em.up{color:#0b6b48}.ranking small{color:#5d7282}
.ranking td:nth-child(n+3){white-space:nowrap}.ranking .target td{background:color-mix(in srgb,var(--c) 15%,#fff);font-weight:800}.ranking .target td:first-child{border-radius:10px 0 0 10px}.ranking .target td:last-child{border-radius:0 10px 10px 0}.meter{display:inline-block;vertical-align:middle;width:46px;height:6px;border-radius:4px;background:#dfe8ed;overflow:hidden;margin-right:7px}.meter i{display:block;height:100%;border-radius:4px;background:var(--c)}.star{color:#e2a013}
.overview{display:grid;grid-template-columns:1fr 1fr;gap:18px}.overview article{padding:26px 26px 20px;border-radius:20px;border:1px solid #dfe8ed;border-top:6px solid var(--c)}.overview header{display:flex;align-items:center;gap:12px}.overview .icon{width:46px;height:46px;border-radius:14px;background:#f3f7f9}.overview .icon img,.overview .icon svg{width:29px;height:29px}.overview h2{font-size:16px;font-weight:800;letter-spacing:-.2px}
.overview strong{display:block;font-size:46px;line-height:1.15;font-weight:800;letter-spacing:-1.4px;margin-top:20px}.overview p{font-size:12.5px;color:#42596a}.overview dl{margin-top:18px}.overview dl div{display:flex;justify-content:space-between;padding:11px 0;border-top:1px solid #e3ebf0;font-size:12px}.overview dt{color:#42596a}.overview dd{font-weight:800}.overview article:only-child,.overview article:last-child:nth-child(odd){grid-column:1/-1}
.cover{color:#fff;padding:64px 60px 58px;background:radial-gradient(760px 620px at 92% 18%,#1c6d99,transparent 72%),linear-gradient(170deg,#0d2c45,#081b2b)}.rings{position:absolute;inset:0;width:100%;height:100%}.cover>*:not(.rings){position:relative}.brand{width:228px}
.cover-title{margin-top:172px}.cover-title span{font-size:17px;font-weight:600;color:#a9d6ec}.cover-title h1{font-size:98px;line-height:1;font-weight:800;letter-spacing:-4.5px;margin-top:8px;text-transform:capitalize}.cover-title small{display:block;font-size:42px;font-weight:500;letter-spacing:-1px;color:#8fd0ee;margin-top:10px}
.cover-client{margin-top:52px;padding-top:24px;border-top:1px solid rgba(255,255,255,.24);max-width:470px}.cover small{color:#a9d6ec}.cover-client small,.cover-index>small{font-size:12px;font-weight:600}.cover-client strong{display:block;font-size:30px;line-height:1.2;font-weight:800;letter-spacing:-.6px;margin-top:4px}
.cover-index{margin-top:auto}.cover-index>div{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:12px}.cover-index>div>div{padding:16px;border-radius:18px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.16)}.cover-index .icon{width:46px;height:46px;border-radius:14px}.cover-index .icon img,.cover-index .icon svg{width:29px;height:29px}.cover-index b{display:block;font-size:13px;font-weight:800;margin-top:13px}.cover-index em{font-style:normal;font-size:10.5px;color:#c3dbe8}
`;
