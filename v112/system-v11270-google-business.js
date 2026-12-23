// Página Google Business: avaliações, postagens, fotos, perfil, insights e Local Radar de cada cliente.
(() => {
  const TABS = [['reviews', 'Avaliações'], ['posts', 'Postagens'], ['photos', 'Fotos'], ['profile', 'Perfil'], ['insights', 'Insights'], ['radar', 'Local Radar']];
  const BUTTONS = [['', 'Sem botão'], ['BOOK', 'Agendar'], ['LEARN_MORE', 'Saiba mais'], ['SIGN_UP', 'Inscrever-se'], ['CALL', 'Ligar agora'], ['ORDER', 'Pedir online'], ['SHOP', 'Comprar']];
  const POST_STATE = { LIVE: ['No ar', 'ok'], PROCESSING: ['Em análise no Google', 'wait'], SCHEDULED: ['Agendada', 'wait'], RECURRING: ['Recorrente', 'ok'], REJECTED: ['Recusada pelo Google', 'bad'] };
  const PHOTO_TYPES = [['ADDITIONAL', 'Geral'], ['TEAMS', 'Equipe'], ['INTERIOR', 'Ambiente interno'], ['EXTERIOR', 'Fachada'], ['AT_WORK', 'Em atendimento'], ['LOGO', 'Logotipo'], ['COVER', 'Capa']];
  const PERIODS = [['month', 'Mês passado'], ['30', 'Últimos 30 dias'], ['90', 'Últimos 90 dias'], ['180', 'Últimos 6 meses']];
  const emptyForm = () => ({ type: 'STANDARD', summary: '', title: '', start: '', end: '', button: '', button_url: '', coupon: '', redeem_url: '', terms: '', schedule_at: '', image_id: '', image_url: '' });

  const gb = {
    overview: null, overviewLoading: false, overviewError: '', clientId: localStorage.getItem('leme_gbp_client') || '', tab: 'reviews', pending: 0, search: '',
    data: {}, filter: 'open', stars: '', reviewSearch: '', limit: 20, drafts: {}, openReply: '', confirmReply: '', busy: '', failure: '', syncing: '',
    forms: {}, formOpen: false, confirmPost: false, photoType: 'ADDITIONAL', period: 'month', linking: false, relink: false, locations: null
  };
  const e = value => escapeHtml(String(value ?? '')), a = value => escapeAttr(String(value ?? ''));
  const number = value => Number(value || 0).toLocaleString('pt-BR');
  const day = value => value ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value).toLocaleDateString('pt-BR') : '';
  const dayTime = value => value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  const client = () => gb.overview?.clients.find(item => item.id === gb.clientId) || null;
  const form = () => gb.forms[gb.clientId] ||= emptyForm();
  const box = (kind, id = gb.clientId) => (gb.data[id] ||= {})[kind] ||= { loading: false, loaded: false, error: '', kind: '', value: null };
  const base = (id = gb.clientId) => `/api/google-business/clients/${encodeURIComponent(id)}`;
  const send = (url, method, body) => fetchApiJson(url, { method, body: JSON.stringify(body || {}) });
  const options = (list, selected) => list.map(([value, label]) => `<option value="${a(value)}" ${value === selected ? 'selected' : ''}>${e(label)}</option>`).join('');
  const stars = value => `<span class="gbp-stars" role="img" aria-label="${value} de 5 estrelas">${[1, 2, 3, 4, 5].map(item => `<i class="${item <= value ? 'on' : ''}">★</i>`).join('')}</span>`;
  const loading = text => `<div class="gbp-empty"><div class="analytics-spinner"></div><span>${e(text)}</span></div>`;
  const empty = (title, text) => `<div class="gbp-empty"><strong>${e(title)}</strong><span>${e(text)}</span></div>`;

  // ---------- Dados ----------
  async function loadOverview() {
    if (gb.overviewLoading) return;
    gb.overviewLoading = true; gb.overviewError = '';
    try {
      gb.overview = await fetchApiJson('/api/google-business/overview');
      setPending();
      if (!client()) {
        const linked = gb.overview.clients.filter(item => item.linked).sort((x, y) => y.unanswered - x.unanswered);
        gb.clientId = (linked[0] || gb.overview.clients[0])?.id || '';
      }
    } catch (error) { gb.overviewError = error.message; }
    gb.overviewLoading = false;
    paint();
  }
  function setPending() {
    if (gb.overview) gb.pending = gb.overview.clients.reduce((sum, item) => sum + item.unanswered, 0);
    showPending();
  }
  const showPending = () => document.querySelectorAll('.gbp-nav-badge').forEach(badge => { badge.textContent = gb.pending || ''; badge.hidden = !gb.pending; });
  const loaders = {
    reviews: (id, force) => fetchApiJson(`${base(id)}/reviews${force ? '?refresh=1' : ''}`),
    posts: id => fetchApiJson(`${base(id)}/posts`),
    photos: id => fetchApiJson(`${base(id)}/photos`),
    profile: id => fetchApiJson(`${base(id)}/profile`),
    insights: async (id, force) => {
      if (!force) { const saved = await fetchApiJson(`/api/local-radar/google/insights/latest?client_id=${encodeURIComponent(id)}`); if (saved.performance) return saved.performance; }
      const [start_date, end_date] = periodRange(gb.period);
      return (await send('/api/local-radar/google/insights', 'POST', { client_id: id, start_date, end_date })).performance;
    },
    radar: async id => {
      const [config, scans, reports] = await Promise.all([`config/${encodeURIComponent(id)}`, `scans?client_id=${encodeURIComponent(id)}`, `reports?client_id=${encodeURIComponent(id)}`].map(path => fetchApiJson(`/api/local-radar/${path}`)));
      return { config: config.config || {}, scans: scans.scans || [], reports: reports.reports || [] };
    }
  };
  async function load(kind, force = false) {
    const id = gb.clientId, target = box(kind, id);
    if (target.loading) return;
    target.loading = true; target.error = ''; target.kind = '';
    if (force) paint();
    try {
      target.value = await loaders[kind](id, force);
      if (kind === 'reviews') {
        if (target.value.problem) { target.error = target.value.problem.message; target.kind = target.value.problem.kind; }
        updateClient(id, { average: target.value.average, total: target.value.total, unanswered: target.value.unanswered, error: target.error, error_kind: target.kind, synced_at: target.value.synced_at });
      }
    } catch (error) { target.error = error.message; target.kind = error.data?.kind || ''; }
    target.loading = false; target.loaded = true;
    paint();
  }
  function updateClient(id, values) {
    const item = gb.overview?.clients.find(row => row.id === id);
    if (item) Object.assign(item, values);
    setPending();
  }
  const localDay = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  function periodRange(period) {
    const today = getSaoPauloNow();
    if (period === 'month') return [localDay(new Date(today.getFullYear(), today.getMonth() - 1, 1)), localDay(new Date(today.getFullYear(), today.getMonth(), 0))];
    return [localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - Number(period))), localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))];
  }

  // ---------- Avisos ----------
  function alertCard(message, kind) {
    const project = (message.match(/projeto ([\w-]+)/) || [])[1];
    const action = kind === 'api_disabled'
      ? `<a class="btn" target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/apis/library/mybusiness.googleapis.com${project ? `?project=${a(encodeURIComponent(project))}` : ''}">Ativar no Google Cloud</a>`
      : ['expired', 'scope', 'disconnected'].includes(kind) ? '<button class="btn" data-gbp="connect">Conectar Google</button>' : '';
    const title = kind === 'api_disabled' ? 'Falta uma permissão do Google para avaliações, postagens e fotos' : 'O Google não entregou estes dados';
    const help = kind === 'api_disabled' ? 'Ative a <b>Google My Business API</b> no Google Cloud, com a mesma conta que criou o projeto. É uma vez só e vale para todos os clientes. Depois de alguns minutos, clique em Atualizar.' : e(message);
    return `<div class="gbp-alert" role="alert"><div><strong>${title}</strong><p>${help}</p></div>${action}</div>`;
  }
  // O texto sai em nome do cliente e em público: avisa antes de publicar, sem impedir.
  function replyWarnings(text) {
    const list = [];
    if (/\b(leme|ag[êe]ncia|marketing)\b/i.test(text)) list.push('O texto cita a agência. A resposta aparece como se fosse do cliente.');
    if (/(consulta|cirurgi|exame|diagn[óo]stic|tratamento|procedimento|paciente|sess(?:ão|ões)|atendid[oa])/i.test(text)) list.push('O texto dá a entender que a pessoa foi atendida. Pelo sigilo médico, prefira um agradecimento geral.');
    return list;
  }
  function postWarnings(values) {
    const list = [];
    if (/(?:\(?\d{2}\)?[\s-]?)?9?\d{4}[\s-]?\d{4}/.test(values.summary)) list.push('O Google costuma recusar telefone no texto. Use o botão Ligar agora.');
    if (/#\w/.test(values.summary)) list.push('Hashtag não funciona no Google. Pode tirar.');
    if (values.type === 'OFFER') list.push('Oferta em saúde tem regras do CFM. Confirme com o cliente antes.');
    return list;
  }
  // O aviso rápido some em segundos; o motivo da recusa precisa ficar na tela.
  const failure = () => gb.failure ? `<p class="gbp-failure" role="alert">${e(gb.failure)}</p>` : '';
  const warnings = list => list.map(item => `<p class="gbp-warning">${e(item)}</p>`).join('');

  // ---------- ChatGPT ----------
  // Abre o projeto do cliente com o pedido escrito.
  const PLUGIN = 'Use o plugin LEME Google Business. Não entre no sistema pelo navegador. Se faltar alguma função no plugin, pare e me avise para clicar em Refresh nele e reconectar.';
  const PROMPTS = {
    analyze: name => `${PLUGIN}

Analise o Google Business de ${name}: como ele evoluiu e como podemos melhorar.

1. Veja como está hoje: perfil, avaliações, postagens, fotos, insights e Local Radar.
2. Compare com os relatórios anteriores: as últimas 20 análises do Local Radar e os números mês a mês. Use as que já existem, sem rodar uma nova.
3. Mostre em uma tabela o que cresceu, o que caiu e o que ficou parado, com o número do começo e o de agora.
4. Ao lado, mostre o que foi feito em cada mês e o que parece ter ajudado.
5. Compare com os concorrentes: quem subiu e quem caiu.
6. Liste as ações em ordem de impacto e uma meta em número para o próximo mês.
7. Liste o que está pendente.
8. Gere o PDF interno da Leme com essa análise e me dê o link. Ele é só para a nossa equipe: direto, com os comparativos e as decisões primeiro.
9. No fim, pergunte por onde quero começar.`,
    replies: name => `${PLUGIN}

Quero responder as avaliações sem resposta de ${name}.

1. Leia todas as avaliações sem resposta, até acabar.
2. Escreva uma sugestão para cada uma e guarde no sistema.
3. Gere o PDF com todas as sugestões e me dê o link, para eu mandar ao cliente.
4. Abra a lista de aprovação, para eu marcar as que estão OK.

Não publique nada antes de eu aprovar.`,
    approve: name => `${PLUGIN}

Abra a lista de aprovação das respostas de ${name}, para eu marcar as que o cliente aprovou e publicar.`,
    posts: name => `${PLUGIN}

Sugira 4 postagens para o Google Business de ${name}.

1. Veja as postagens já feitas, os termos que as pessoas buscam e os serviços do perfil.
2. Escolha temas diferentes dos que já saíram, seguindo as regras do CFM.
3. Sugira uma data para cada uma, uma por semana, e guarde no sistema.
4. Abra a lista de aprovação, para eu ajustar e marcar as que estão OK.

Não publique nada antes de eu aprovar.`
  };
  const chatButton = (kind, label, main = false) => `<button class="btn ${main ? '' : 'secondary'} small" data-gbp="chat" data-value="${kind}" title="Abre o projeto do cliente no ChatGPT com o pedido pronto">${e(label)}</button>`;
  async function openChat(kind) {
    const item = client(), record = getClients().find(row => String(row.id || row.registro_id) === item.id);
    await openChatGPTWithPrompt(record, PROMPTS[kind](item.name));
  }

  // ---------- Avaliações ----------
  function visibleReviews(list) {
    const term = normalize(gb.reviewSearch);
    return list.filter(item => {
      const open = !item.reply || item.reply.state === 'REJECTED';
      if (gb.filter === 'open' && !open) return false;
      if (gb.filter === 'done' && open) return false;
      if (gb.stars === 'low' ? item.stars > 3 : gb.stars && item.stars !== Number(gb.stars)) return false;
      return !term || normalize(`${item.author} ${item.comment}`).includes(term);
    });
  }
  // O que está no campo: o que a pessoa digitou, a sugestão feita no ChatGPT ou a resposta publicada.
  const draftOf = (id, item = findReview(id)) => gb.drafts[id] ?? item?.suggestion?.text ?? item?.reply?.comment ?? '';
  function reviewCard(item) {
    const editing = gb.openReply === item.id, draft = draftOf(item.id, item), busy = gb.busy.endsWith(`:${item.id}`);
    const state = item.reply?.state === 'PENDING' ? '<span class="gbp-chip wait">Em análise no Google</span>' : item.reply?.state === 'REJECTED' ? '<span class="gbp-chip bad">Recusada pelo Google</span>' : '';
    const title = client()?.title || client()?.name || '';
    const composer = `
      <div class="gbp-composer">
        <label for="gbp_reply_${a(item.id)}">${item.reply ? 'Editar resposta' : 'Resposta'} de ${e(title)}</label>
        <textarea class="textarea" id="gbp_reply_${a(item.id)}" data-gbp-draft="${a(item.id)}" rows="4" placeholder="Escreva como se fosse o próprio cliente falando." ${busy ? 'disabled' : ''}>${e(draft)}</textarea>
        ${item.suggestion ? `<p><span class="gbp-note">Sugestão feita no ChatGPT em ${day(item.suggestion.created_at)}</span></p>` : ''}
        ${gb.confirmReply === item.id ? `
          <div class="gbp-confirm"><strong>Publicar no Google agora?</strong><p>Vai aparecer para todos como <b>Resposta do proprietário</b>, em nome de <b>${e(title)}</b>.</p>${warnings(replyWarnings(draft))}${failure()}
            <div class="gbp-actions"><button class="btn" data-gbp="reply-send" data-id="${a(item.id)}" ${busy ? 'disabled' : ''}>${busy ? 'Publicando...' : 'Publicar agora'}</button><button class="btn secondary" data-gbp="reply-back" ${busy ? 'disabled' : ''}>Voltar e editar</button></div></div>` : `
          <div class="gbp-actions"><button class="btn" data-gbp="reply-confirm" data-id="${a(item.id)}" ${busy ? 'disabled' : ''}>Publicar resposta</button><button class="btn secondary" data-gbp="reply-ai" data-id="${a(item.id)}" ${busy ? 'disabled' : ''}>${busy ? 'Escrevendo...' : 'Sugerir com IA'}</button><button class="btn ghost" data-gbp="reply-cancel" data-id="${a(item.id)}" ${busy ? 'disabled' : ''}>Cancelar</button></div>`}
      </div>`;
    return `<article class="gbp-review" id="gbp_review_${a(item.id)}">
      <header><span class="gbp-avatar" aria-hidden="true">${e(item.author.charAt(0).toUpperCase())}</span>
        <div><strong>${e(item.author)}</strong><small>${stars(item.stars)} ${day(item.created_at)}${item.updated_at && day(item.updated_at) !== day(item.created_at) ? ', editada em ' + day(item.updated_at) : ''}${item.comment ? '' : '<span class="gbp-note">Só estrelas, sem texto</span>'}${item.suggestion ? '<span class="gbp-note">Tem sugestão pronta</span>' : ''}</small></div>
        ${item.reply && item.reply.state !== 'REJECTED' ? '<span class="gbp-chip ok">Respondida</span>' : '<span class="gbp-chip bad">Sem resposta</span>'}</header>
      ${item.comment ? `<p class="gbp-comment">${e(item.comment)}</p>` : ''}
      ${item.images?.length ? `<div class="gbp-review-images">${item.images.map(url => `<img src="${a(url)}" alt="Foto enviada na avaliação" loading="lazy" referrerpolicy="no-referrer">`).join('')}</div>` : ''}
      ${item.reply && !editing ? `<div class="gbp-reply"><div><strong>${e(title)}</strong>${state}<small>${day(item.reply.updated_at)}${item.reply.by ? `, enviada pelo sistema por ${e(item.reply.by)}` : ''}</small></div><p>${e(item.reply.comment)}</p>
        <div class="gbp-actions"><button class="btn small secondary" data-gbp="reply-open" data-id="${a(item.id)}">Editar</button><button class="btn small ghost" data-gbp="reply-delete" data-id="${a(item.id)}" ${busy ? 'disabled' : ''}>Excluir resposta</button></div></div>` : ''}
      ${editing ? composer : item.reply ? '' : `<div class="gbp-actions"><button class="btn small" data-gbp="reply-open" data-id="${a(item.id)}">Responder</button></div>`}
    </article>`;
  }
  function chatReplies(list) {
    const open = list.filter(item => !item.reply || item.reply.state === 'REJECTED').length, ready = list.filter(item => item.suggestion).length;
    if (!open) return '';
    const text = !ready ? 'O ChatGPT sugere uma resposta para cada avaliação, gera o PDF para o cliente e abre a lista para você aprovar.' : ready < open ? `${ready} de ${open} já têm sugestão. Você aprova e publica pelo ChatGPT.` : 'Todas têm sugestão pronta. Falta aprovar e publicar.';
    return `<div class="gbp-chat"><p>${text}</p><div class="gbp-actions">${ready < open ? chatButton('replies', 'Sugerir respostas no ChatGPT', true) : ''}${ready ? chatButton('approve', 'Aprovar no ChatGPT', ready === open) : ''}</div></div>`;
  }
  function reviewsTab() {
    const target = box('reviews'), value = target.value;
    if (!target.loaded && !value) return loading('Buscando as avaliações no Google...');
    const list = value?.reviews || [], shown = visibleReviews(list), answered = list.length - list.filter(item => !item.reply || item.reply.state === 'REJECTED').length;
    const filters = [['open', `Sem resposta (${list.length - answered})`], ['done', `Respondidas (${answered})`], ['all', `Todas (${list.length})`]];
    return `
      ${target.error ? alertCard(target.error, target.kind) : ''}
      ${!list.length && target.error ? '' : `
      <div class="gbp-numbers">
        <article><span>Nota média</span><strong>${value?.average ? value.average.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—'}</strong>${value?.average ? stars(Math.round(value.average)) : ''}</article>
        <article><span>Avaliações</span><strong>${number(value?.total)}</strong></article>
        <article class="${list.length - answered ? 'attention' : ''}"><span>Sem resposta</span><strong>${number(list.length - answered)}</strong></article>
        <article><span>Respondidas</span><strong>${list.length ? Math.round(answered / list.length * 100) : 0}%</strong></article>
      </div>
      <div class="gbp-filters">
        <div class="gbp-segment" role="group" aria-label="Situação">${filters.map(([key, label]) => `<button class="${gb.filter === key ? 'active' : ''}" aria-pressed="${gb.filter === key}" data-gbp="filter" data-value="${key}">${label}</button>`).join('')}</div>
        <select class="select" aria-label="Filtrar por estrelas" data-gbp-field="stars">${options([['', 'Todas as estrelas'], ['low', '3 estrelas ou menos'], ['5', '5 estrelas'], ['4', '4 estrelas'], ['3', '3 estrelas'], ['2', '2 estrelas'], ['1', '1 estrela']], gb.stars)}</select>
        <input class="input" type="search" id="gbp_review_search" aria-label="Buscar nas avaliações" placeholder="Buscar por nome ou texto" value="${a(gb.reviewSearch)}" data-gbp-field="reviewSearch">
      </div>
      ${value?.partial ? '<p class="gbp-note">Este perfil tem muitas avaliações. Aparecem as 1.000 mais recentes.</p>' : ''}
      ${chatReplies(list)}
      <div class="gbp-list">${shown.slice(0, gb.limit).map(reviewCard).join('') || (list.length ? empty(gb.filter === 'open' ? 'Tudo respondido' : 'Nada encontrado', gb.filter === 'open' && !gb.stars && !gb.reviewSearch ? 'Nenhuma avaliação esperando resposta.' : 'Mude os filtros para ver outras avaliações.') : empty('Nenhuma avaliação ainda', 'Na aba Perfil há um link pronto para pedir avaliações.'))}</div>
      ${shown.length > gb.limit ? `<button class="btn secondary gbp-more" data-gbp="more">Mostrar mais (${shown.length - gb.limit})</button>` : ''}`}`;
  }

  // ---------- Postagens ----------
  function captionPosts() {
    return getPosts().filter(item => String(item.cliente_id) === gb.clientId && String(item.legenda || '').trim())
      .sort((x, y) => String(y.data_publicacao).localeCompare(String(x.data_publicacao))).slice(0, 40);
  }
  function preview() {
    const values = form(), button = BUTTONS.find(([key]) => key && key === values.button)?.[1];
    return `<div class="gbp-preview-head"><img src="/assets/google-business.svg" alt=""><div><strong>${e(client()?.title || client()?.name)}</strong><small>${values.schedule_at ? 'Agendada para ' + dayTime(values.schedule_at) : 'Agora'}</small></div></div>
      ${values.image_url ? `<img class="gbp-preview-image" src="${a(values.image_url)}" alt="Imagem escolhida">` : ''}
      ${values.type !== 'STANDARD' ? `<strong>${e(values.title || 'Título')}</strong><small>${[values.start, values.end].filter(Boolean).map(item => day(item.slice(0, 10))).join(' a ')}</small>` : ''}
      <p>${e(values.summary || 'O texto aparece aqui.')}</p>${button && values.type !== 'OFFER' ? `<span class="gbp-preview-button">${e(button)}</span>` : ''}`;
  }
  function postForm() {
    const values = form(), busy = gb.busy.startsWith('post'), field = (name, extra = '') => `class="input" id="gbp_post_${name}" data-gbp-post="${name}" value="${a(values[name])}" ${extra}`;
    const captions = captionPosts(), dated = values.type !== 'STANDARD', warn = postWarnings(values);
    return `<section class="gbp-panel gbp-post-form"><div class="gbp-form">
      <div class="gbp-segment" role="group" aria-label="Tipo">${[['STANDARD', 'Novidade'], ['EVENT', 'Evento'], ['OFFER', 'Oferta']].map(([key, label]) => `<button class="${values.type === key ? 'active' : ''}" aria-pressed="${values.type === key}" data-gbp="post-type" data-value="${key}">${label}</button>`).join('')}</div>
      ${captions.length ? `<label>Aproveitar uma legenda do calendário<select class="select" data-gbp-caption>${options([['', 'Escolher publicação'], ...captions.map(item => [String(item.registro_id || item.id), `${day(String(item.data_publicacao).slice(0, 10))} · ${item.titulo || item.tema || 'Sem título'}`])], '')}</select></label>` : ''}
      ${dated ? `<label>Título<input ${field('title', 'maxlength="58"')}></label><div class="gbp-two"><label>Início<input type="date" ${field('start')}></label><label>Término<input type="date" ${field('end')}></label></div>` : ''}
      <label for="gbp_post_summary">Texto</label>
      <textarea class="textarea" id="gbp_post_summary" data-gbp-post="summary" rows="8" maxlength="1500" placeholder="Escreva o texto, ou só o assunto e clique em Escrever com IA.">${e(values.summary)}</textarea>
      <div class="gbp-under"><button class="btn small secondary" data-gbp="post-ai" ${busy ? 'disabled' : ''}>${gb.busy === 'post-ai' ? 'Escrevendo...' : 'Escrever com IA'}</button><small id="gbp_count">${values.summary.length} de 1500</small></div>
      <label for="gbp_post_file">Imagem</label>
      <div class="gbp-under"><input type="file" id="gbp_post_file" accept="image/*" data-gbp-file="post" ${busy ? 'disabled' : ''}>${values.image_id ? '<button class="btn small ghost" data-gbp="post-image-remove">Tirar imagem</button>' : ''}</div>
      ${gb.busy === 'post-image' ? '<p class="gbp-note">Preparando a imagem...</p>' : ''}
      ${values.type === 'OFFER' ? `<div class="gbp-two"><label>Código (opcional)<input ${field('coupon')}></label><label>Link (opcional)<input ${field('redeem_url', 'inputmode="url"')}></label></div><label>Condições (opcional)<input ${field('terms')}></label>`
        : `<div class="gbp-two"><label>Botão<select class="select" data-gbp-post="button">${options(BUTTONS, values.button)}</select></label>${values.button && values.button !== 'CALL' ? `<label>Link do botão<input ${field('button_url', 'inputmode="url" placeholder="https://"')}></label>` : ''}</div>`}
      <label>Agendar (opcional, horário de Brasília)<input type="datetime-local" ${field('schedule_at')}></label>
      ${gb.confirmPost ? `<div class="gbp-confirm"><strong>${values.schedule_at ? 'Agendar esta postagem?' : 'Publicar no Google agora?'}</strong><p>Sai no perfil de <b>${e(client()?.title || client()?.name)}</b>${values.schedule_at ? ` em <b>${dayTime(values.schedule_at)}</b>` : ''}.</p>${warnings(warn)}${failure()}
        <div class="gbp-actions"><button class="btn" data-gbp="post-send" ${busy ? 'disabled' : ''}>${gb.busy === 'post' ? 'Enviando...' : values.schedule_at ? 'Agendar' : 'Publicar agora'}</button><button class="btn secondary" data-gbp="post-back" ${busy ? 'disabled' : ''}>Voltar e editar</button></div></div>`
        : `<div class="gbp-actions"><button class="btn" data-gbp="post-confirm" ${busy ? 'disabled' : ''}>${values.schedule_at ? 'Agendar postagem' : 'Publicar postagem'}</button><button class="btn ghost" data-gbp="post-close">Fechar</button></div>`}
      </div><aside class="gbp-preview" aria-label="Prévia"><span class="gbp-label">Prévia</span><div id="gbp_preview">${preview()}</div></aside></section>`;
  }
  function draftList(list) {
    if (!list.length) return '';
    return `<section class="gbp-panel"><h3>Sugeridas pelo ChatGPT</h3><ul class="gbp-drafts">${list.map(({ id, number: position, form: values }) => `<li><div><small>Nº ${position}${values.schedule_at ? `, sugerida para ${dayTime(values.schedule_at)}` : ''}</small>${values.title ? `<strong>${e(values.title)}</strong>` : ''}<p>${e(values.summary)}</p></div>
      <div class="gbp-actions"><button class="btn small" data-gbp="draft-use" data-id="${a(id)}">Revisar e publicar</button><button class="btn small ghost" data-gbp="draft-drop" data-id="${a(id)}">Descartar</button></div></li>`).join('')}</ul></section>`;
  }
  function postsTab() {
    const target = box('posts'), list = target.value?.posts || [];
    return `${target.error ? alertCard(target.error, target.kind) : ''}
      ${gb.formOpen ? postForm() : `<div class="gbp-actions"><button class="btn" data-gbp="post-open">Nova postagem</button><button class="btn secondary" data-gbp="chat" data-value="posts" title="Abre o projeto do cliente no ChatGPT com o pedido pronto">Sugerir postagens no ChatGPT</button></div>`}
      ${draftList(target.value?.drafts || [])}
      ${!target.loaded && !target.value ? loading('Buscando as postagens no Google...') : `<div class="gbp-posts">${list.map(item => {
        const [label, css] = POST_STATE[item.state] || ['', ''];
        return `<article class="gbp-post">${item.image ? `<img src="${a(item.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<div>
          <header>${label ? `<span class="gbp-chip ${css}">${label}</span>` : ''}<small>${item.scheduled_at && item.state === 'SCHEDULED' ? dayTime(item.scheduled_at) : day(item.created_at)}</small></header>
          ${item.title ? `<strong>${e(item.title)}</strong><small>${day(item.start)}${item.end && item.end !== item.start ? ' a ' + day(item.end) : ''}</small>` : ''}<p>${e(item.summary)}</p>
          <div class="gbp-actions">${item.link ? `<a class="btn small secondary" href="${a(item.link)}" target="_blank" rel="noopener noreferrer">Ver no Google</a>` : ''}<button class="btn small secondary" data-gbp="post-copy" data-id="${a(item.id)}">Usar de novo</button><button class="btn small ghost" data-gbp="post-delete" data-id="${a(item.id)}">Excluir</button></div></div></article>`;
      }).join('') || (target.error ? '' : empty('Nenhuma postagem ainda', 'Perfis que postam com frequência passam mais confiança para quem pesquisa.'))}</div>`}`;
  }

  // ---------- Fotos ----------
  // A capa é a foto que você escolheu como destaque: vem primeiro. O Google às vezes mostra outra na busca.
  const isCover = item => item.category === 'COVER';
  const photoName = item => isCover(item) ? 'Capa do perfil' : item.category === 'PROFILE' ? 'Foto do perfil' : PHOTO_TYPES.find(([key]) => key === item.category)?.[1] || (item.format === 'VIDEO' ? 'Vídeo' : 'Foto');
  function photosTab() {
    const target = box('photos'), list = [...(target.value?.photos || [])].sort((x, y) => isCover(y) - isCover(x)), busy = gb.busy === 'photo';
    return `${target.error ? alertCard(target.error, target.kind) : ''}
      <section class="gbp-panel gbp-photo-form"><label>Tipo da foto<select class="select" data-gbp-field="photoType">${options(PHOTO_TYPES, gb.photoType)}</select></label>
        <label>Foto nova<input type="file" id="gbp_photo_file" accept="image/*" data-gbp-file="photo" ${busy ? 'disabled' : ''}></label>
        <p class="gbp-note">${busy ? 'Enviando a foto...' : 'Antes de publicar, o sistema pede confirmação. Não use foto em que dê para reconhecer um paciente.'}</p></section>
      ${!target.loaded && !target.value ? loading('Buscando as fotos no Google...') : `<div class="gbp-photos">${list.map(item => `<figure class="${isCover(item) ? 'cover' : ''}">${isCover(item) ? '<b class="gbp-cover">Em destaque</b>' : ''}${item.url ? `<img src="${a(item.url)}" alt="Foto do perfil" loading="lazy" referrerpolicy="no-referrer">` : ''}<figcaption><span>${e(photoName(item))}<small>${day(item.created_at)}</small></span><button class="btn small ghost" data-gbp="photo-delete" data-id="${a(item.id)}">Excluir</button></figcaption></figure>`).join('') || (target.error ? '' : empty('Nenhuma foto', 'Comece pela fachada, pelo ambiente e pela equipe.'))}</div>`}`;
  }

  // ---------- Perfil ----------
  function linkPanel() {
    if (!gb.locations) { if (!gb.linking) loadLocations(); return loading('Buscando os perfis da conta conectada...'); }
    return `<section class="gbp-panel"><h3>${client()?.linked ? 'Trocar o perfil ligado' : 'Qual é o perfil deste cliente no Google?'}</h3><p class="gbp-note">Confira com atenção: respostas e postagens saem no perfil escolhido.</p>
      <div class="gbp-two"><label>Perfil<select class="select" id="gbp_location">${options([['', gb.locations.length ? 'Escolher perfil' : 'Nenhum perfil encontrado'], ...gb.locations.map(item => [item.location_name, `${item.title}${item.address?.locality ? ' · ' + item.address.locality : ''}`])], '')}</select></label></div>
      <div class="gbp-actions"><button class="btn" data-gbp="link" ${gb.busy === 'link' ? 'disabled' : ''}>Ligar este perfil</button></div></section>`;
  }
  async function loadLocations() {
    gb.linking = true;
    try { gb.locations = (await fetchApiJson('/api/local-radar/google/locations')).locations || []; }
    catch (error) { gb.locations = []; toast(error.message); }
    gb.linking = false; paint();
  }
  const WEEK = { MONDAY: 'Segunda', TUESDAY: 'Terça', WEDNESDAY: 'Quarta', THURSDAY: 'Quinta', FRIDAY: 'Sexta', SATURDAY: 'Sábado', SUNDAY: 'Domingo' };
  function hours(periods = []) {
    const clock = value => `${String(value?.hours || 0).padStart(2, '0')}:${String(value?.minutes || 0).padStart(2, '0')}`;
    return Object.entries(WEEK).map(([key, label]) => { const list = periods.filter(item => item.openDay === key); return `<li><span>${label}</span><strong>${list.length ? list.map(item => `${clock(item.openTime)} às ${clock(item.closeTime)}`).join(', ') : 'Fechado'}</strong></li>`; }).join('');
  }
  const reviewMessage = link => `Olá! Sua opinião ajuda outras pessoas a nos encontrarem. Se puder, deixe uma avaliação no Google, leva menos de um minuto: ${link}`;
  function profileTab() {
    const target = box('profile'), value = target.value;
    if (!value) return target.error ? alertCard(target.error, target.kind) : loading('Buscando os dados do perfil...');
    const profile = value.profile || {}, check = value.checklist;
    const rows = [['Nome', profile.title], ['Categoria', profile.categories?.primaryCategory?.displayName], ['Outras categorias', profile.categories?.additionalCategories?.map(item => item.displayName).join(', ')], ['Telefone', profile.phone_numbers?.primaryPhone], ['Site', profile.website_uri], ['Endereço', [...(profile.address?.addressLines || []), profile.address?.locality, profile.address?.administrativeArea].filter(Boolean).join(', ')], ['Descrição', profile.description]];
    return `${profile.available === false ? alertCard(profile.reason || 'Perfil indisponível agora.', '') : ''}
      ${value.review_link ? `<section class="gbp-panel"><h3>Pedir avaliações</h3><p class="gbp-note">O link abre direto a tela de avaliar. Peça a todos igualmente e nunca ofereça algo em troca: o Google proíbe.</p><code class="gbp-link">${e(value.review_link)}</code>
        <div class="gbp-actions"><button class="btn" data-gbp="copy-message">Copiar mensagem pronta</button><button class="btn secondary" data-gbp="copy-link">Copiar só o link</button></div></section>` : ''}
      ${check ? `<section class="gbp-panel"><h3>Perfil completo: ${check.done} de ${check.total}</h3><div class="gbp-progress" role="img" aria-label="${check.done} de ${check.total} itens"><i style="width:${check.done / check.total * 100}%"></i></div>
        <ul class="gbp-check">${check.list.map(item => `<li class="${item.done ? 'done' : ''}"><i aria-hidden="true">${item.done ? '✓' : '!'}</i><div><strong>${e(item.label)}</strong>${item.tip ? `<small>${e(item.tip)}</small>` : ''}</div></li>`).join('')}</ul></section>` : ''}
      ${profile.available ? `<section class="gbp-panel"><h3>Dados no Google</h3><dl class="gbp-data">${rows.map(([label, content]) => `<div><dt>${label}</dt><dd>${e(content || 'Não informado')}</dd></div>`).join('')}</dl><h4>Horários</h4><ul class="gbp-hours">${hours(profile.regular_hours?.periods)}</ul>
        <div class="gbp-actions">${value.maps_link ? `<a class="btn secondary" href="${a(value.maps_link)}" target="_blank" rel="noopener noreferrer">Abrir no Maps</a>` : ''}<a class="btn secondary" href="https://business.google.com/locations" target="_blank" rel="noopener noreferrer">Editar no Google</a></div></section>` : ''}
      ${gb.relink ? linkPanel() : '<div><button class="btn ghost" data-gbp="relink">Trocar o perfil ligado</button></div>'}`;
  }

  // ---------- Insights ----------
  function dailyChart(daily = []) {
    const total = item => ['DESKTOP_MAPS', 'DESKTOP_SEARCH', 'MOBILE_MAPS', 'MOBILE_SEARCH'].reduce((sum, key) => sum + Number(item[`BUSINESS_IMPRESSIONS_${key}`] || 0), 0);
    const size = daily.length > 100 ? 7 : daily.length > 45 ? 3 : 1, bars = [];
    for (let i = 0; i < daily.length; i += size) { const part = daily.slice(i, i + size); bars.push([part[0].date, part.at(-1).date, part.reduce((sum, item) => sum + total(item), 0)]); }
    if (bars.length < 2) return '';
    const max = Math.max(1, ...bars.map(item => item[2])), top = bars.find(item => item[2] === max), name = item => day(item[0]).slice(0, 5) + (item[0] !== item[1] ? ` a ${day(item[1]).slice(0, 5)}` : '');
    return `<section class="gbp-panel"><h3>Visualizações ${size === 1 ? 'por dia' : `a cada ${size} dias`}</h3><p class="gbp-note">Pico: ${name(top)}, com ${number(max)} visualizações.</p><div class="gbp-chart" role="img" aria-label="Visualizações no período, pico de ${number(max)}">${bars.map(item => `<i style="height:${Math.max(2, item[2] / max * 100)}%" title="${name(item)}: ${number(item[2])}"></i>`).join('')}</div><div class="gbp-chart-axis"><span>${name(bars[0])}</span><span>${name(bars.at(-1))}</span></div></section>`;
  }
  function insightsTab() {
    const target = box('insights'), value = target.value, busy = target.loading;
    const view = value?.impressions || {}, act = value?.actions || {}, origin = [['Pesquisa no celular', view.mobile_search], ['Maps no celular', view.mobile_maps], ['Pesquisa no computador', view.desktop_search], ['Maps no computador', view.desktop_maps]], max = Math.max(1, ...origin.map(item => Number(item[1] || 0)));
    return `<section class="gbp-panel gbp-inline"><label>Período<select class="select" data-gbp-field="period">${options(PERIODS, gb.period)}</select></label><button class="btn" data-gbp="insights" ${busy ? 'disabled' : ''}>${busy ? 'Buscando...' : 'Buscar números'}</button><button class="btn secondary" data-gbp="compare">Comparativo mensal</button></section>
      ${target.error ? alertCard(target.error, target.kind) : ''}
      ${!value ? (target.error ? '' : loading('Buscando os números no Google...')) : `<p class="gbp-note">De ${day(value.period?.start_date)} a ${day(value.period?.end_date)}.</p>
      <div class="gbp-numbers">${[['Visualizações', view.total], ['Ligações', act.calls], ['Rotas', act.directions], ['Visitas ao site', act.website]].map(([label, amount]) => `<article><span>${label}</span><strong>${number(amount)}</strong></article>`).join('')}</div>
      ${dailyChart(value.daily)}
      <div class="gbp-columns"><section class="gbp-panel"><h3>De onde vieram</h3>${origin.map(([label, amount]) => `<div class="gbp-bar"><span>${label}</span><strong>${number(amount)}</strong><i><b style="width:${Number(amount || 0) / max * 100}%"></b></i></div>`).join('')}</section>
      <section class="gbp-panel"><h3>O que as pessoas buscaram</h3><ol class="gbp-terms">${(value.search_keywords || []).slice(0, 10).map(item => `<li><span>${e(item.keyword)}</span><strong>${item.value !== null && item.value !== undefined ? number(item.value) : `menos de ${number(item.threshold)}`}</strong></li>`).join('') || '<li><span>O Google não liberou termos neste período.</span></li>'}</ol></section></div>`}`;
  }

  // ---------- Local Radar ----------
  function radarTab() {
    const target = box('radar'), value = target.value;
    if (!value) return target.error ? alertCard(target.error, target.kind) : loading('Buscando as análises...');
    const ready = Boolean(value.config.place_id && value.config.keyword), last = value.scans[0], stats = last?.summary || {}, busy = gb.busy === 'radar';
    return `${target.error ? alertCard(target.error, target.kind) : ''}<section class="gbp-panel"><h3>${last ? 'Última análise' : 'Nenhuma análise ainda'}</h3><p class="gbp-note">${last ? `“${e(last.keyword)}”, em ${dayTime(last.created_at)}.` : ready ? 'Rode a primeira para ver em que posição o cliente aparece no mapa.' : 'Falta escolher o perfil e a palavra-chave no Local Radar.'}</p>
      ${last ? `<div class="gbp-numbers">${[['Posição média', stats.averagePosition ?? '—'], ['Entre os 3 primeiros', `${stats.top3Percent ?? 0}%`], ['Entre os 10 primeiros', `${stats.top10Percent ?? 0}%`], ['Não apareceu', `${stats.notFoundPercent ?? 0}%`]].map(([label, amount]) => `<article><span>${label}</span><strong>${e(amount)}</strong></article>`).join('')}</div>` : ''}
      <div class="gbp-actions"><button class="btn" data-gbp="${ready ? 'radar-run' : 'radar-open'}" ${busy ? 'disabled' : ''}>${ready ? 'Rodar nova análise' : 'Configurar Local Radar'}</button>${last ? `<button class="btn secondary" data-gbp="radar-pdf" data-id="${a(last.id)}" ${busy ? 'disabled' : ''}>Baixar relatório</button><button class="btn secondary" data-gbp="radar-whats" data-id="${a(last.id)}" ${busy ? 'disabled' : ''}>${busy ? 'Aguarde...' : 'Enviar no WhatsApp'}</button><button class="btn ghost" data-gbp="radar-open" data-id="${a(last.id)}">Ver no mapa</button>` : ''}</div></section>
      ${value.scans.length > 1 ? `<section class="gbp-panel"><h3>Análises anteriores</h3><ul class="gbp-scans">${value.scans.slice(1, 9).map(item => `<li><div><strong>${e(item.keyword)}</strong><small>${dayTime(item.created_at)}, posição média ${e(item.summary?.averagePosition ?? '—')}</small></div><button class="btn small secondary" data-gbp="radar-pdf" data-id="${a(item.id)}">Baixar relatório</button></li>`).join('')}</ul></section>` : ''}`;
  }

  // ---------- Página ----------
  const VIEWS = { reviews: reviewsTab, posts: postsTab, photos: photosTab, profile: profileTab, insights: insightsTab, radar: radarTab };
  function clientPane() {
    const item = client();
    if (!item) return empty('Nenhum cliente', 'Cadastre um cliente para começar.');
    const target = box(gb.tab), needsLink = !item.linked && gb.tab !== 'radar';
    if (!needsLink && !target.loaded && !target.loading) setTimeout(() => load(gb.tab), 0);
    const count = item.unanswered ? ` <b>${item.unanswered}</b>` : '';
    return `<header class="gbp-client-head">${photo(item, 'md')}<div><h2>${e(item.name)}</h2><p>${item.linked ? `No Google: ${e(item.title)}` : 'Perfil do Google ainda não ligado'}</p></div>${needsLink ? '' : `<div class="gbp-actions">${item.linked ? chatButton('analyze', 'Analisar no ChatGPT') : ''}<button class="btn secondary small" data-gbp="refresh" ${target.loading ? 'disabled' : ''}>${target.loading ? 'Atualizando...' : 'Atualizar'}</button></div>`}</header>
      <div class="tabs gbp-tabs">${TABS.map(([key, label]) => `<button class="${gb.tab === key ? 'active' : ''}" aria-pressed="${gb.tab === key}" data-gbp="tab" data-value="${key}">${label}${key === 'reviews' ? count : ''}</button>`).join('')}</div>
      <div class="gbp-content">${needsLink ? linkPanel() : VIEWS[gb.tab]()}</div>`;
  }
  // A mesma foto da página de clientes. Quem não tem foto aparece com a inicial.
  function photo(item, size = 'sm') {
    const record = getClients().find(row => String(row.registro_id || row.id) === item.id);
    return clientLogo(record || { nome_cliente: item.name }, size).replace(/ alt="[^"]*"/, ' alt=""');
  }
  function clientList() {
    const term = normalize(gb.search);
    return gb.overview.clients.filter(item => !term || normalize(item.name).includes(term)).map(item => `<button class="${item.id === gb.clientId ? 'active' : ''}" ${item.id === gb.clientId ? 'aria-current="true"' : ''} data-gbp="client" data-id="${a(item.id)}">
      ${photo(item)}<span><strong>${e(item.name)}</strong><small>${!item.linked ? 'Perfil não ligado' : item.average ? `★ ${item.average.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} · ${number(item.total)} avaliações` : item.error ? 'Google não entregou' : item.synced_at ? 'Sem avaliações' : 'Ainda não conferido'}</small></span>
      ${item.unanswered ? `<b class="gbp-count" title="${item.unanswered} sem resposta">${item.unanswered}</b>` : ''}</button>`).join('') || '<p class="gbp-note">Nenhum cliente com esse nome.</p>';
  }
  function content() {
    if (!gb.overview) {
      if (!gb.overviewLoading && !gb.overviewError) setTimeout(loadOverview, 0);
      return gb.overviewError ? `${alertCard(gb.overviewError, '')}<button class="btn" data-gbp="reload">Tentar de novo</button>` : loading('Carregando os clientes...');
    }
    const connection = gb.overview.connection, broken = !['connected', 'not_configured'].includes(connection.state);
    const disabled = gb.overview.clients.find(item => item.error_kind === 'api_disabled');
    return `${broken ? alertCard(connection.message || 'A conta Google não está conectada.', connection.state) : connection.state === 'not_configured' ? alertCard('Faltam as credenciais do Google no EasyPanel.', '') : ''}
      ${disabled && !['reviews', 'posts', 'photos'].includes(gb.tab) ? alertCard(disabled.error, 'api_disabled') : ''}
      <div class="gbp-shell"><aside class="gbp-side"><div class="gbp-side-head"><strong>Clientes</strong><button class="btn small secondary" data-gbp="sync-all" ${gb.syncing ? 'disabled' : ''}>${gb.syncing || 'Atualizar todos'}</button></div>
        <label class="gbp-mobile-client">Cliente<select class="select" data-gbp-client>${options(gb.overview.clients.map(item => [item.id, item.name + (item.unanswered ? ` (${item.unanswered} sem resposta)` : '')]), gb.clientId)}</select></label>
        <input class="input" type="search" id="gbp_client_search" aria-label="Buscar cliente" placeholder="Buscar cliente" value="${a(gb.search)}" data-gbp-field="search"><div class="gbp-clients">${clientList()}</div></aside>
      <section class="gbp-main">${clientPane()}</section></div>`;
  }
  // A tela inteira é redesenhada quando chegam dados novos. Quem está digitando não pode perder o cursor.
  function keepFocus() {
    const field = document.activeElement, id = field?.id;
    if (!id || !field.closest('#gbp_root')) return () => {};
    let start = null, end = null;
    try { start = field.selectionStart; end = field.selectionEnd; } catch {}
    return () => {
      const next = document.getElementById(id);
      if (!next || next === document.activeElement) return;
      next.focus({ preventScroll: true });
      if (start !== null) try { next.setSelectionRange(start, end); } catch {}
    };
  }
  window.renderGoogleBusinessPage = () => {
    const restore = keepFocus();
    setTimeout(() => { restore(); showTab(); }, 0);
    return `<section class="gbp-page"><header class="gbp-head"><img src="/assets/google-business.svg" alt=""><div><h1>Google Business</h1><p>Avaliações, postagens e resultados do perfil de cada cliente no Google.</p></div></header><div id="gbp_root">${content()}</div></section>`;
  };
  // No celular as abas rolam de lado: a escolhida precisa estar à vista.
  function showTab() {
    const tabs = document.querySelector('.gbp-tabs'), active = tabs?.querySelector('.active');
    if (active && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = active.offsetLeft - (tabs.clientWidth - active.offsetWidth) / 2;
  }
  function paint() {
    const root = document.getElementById('gbp_root');
    if (state.view !== 'google-business' || !root) return;
    const scroll = document.querySelector('.gbp-clients')?.scrollTop || 0;
    const restore = keepFocus();
    root.innerHTML = content();
    restore(); showTab();
    const list = document.querySelector('.gbp-clients'); if (list) list.scrollTop = scroll;
  }
  let badgeAsked = false;
  window.googleBusinessBadge = () => {
    if (!badgeAsked) { badgeAsked = true; setTimeout(refreshBadge, 1500); }
    return `<span class="gbp-nav-badge" title="Avaliações sem resposta" ${gb.pending ? '' : 'hidden'}>${gb.pending || ''}</span>`;
  };
  window.openGoogleBusiness = (clientId, tab = 'reviews') => { selectClient(String(clientId || gb.clientId)); gb.tab = VIEWS[tab] ? tab : 'reviews'; go('google-business'); };

  function selectClient(id) {
    gb.clientId = id; localStorage.setItem('leme_gbp_client', id);
    Object.assign(gb, { openReply: '', confirmReply: '', confirmPost: false, formOpen: false, relink: false, limit: 20 });
  }

  // ---------- Imagem ----------
  // O Google aceita JPG e PNG com pelo menos 250 px e 10 KB. Converte e reduz aqui mesmo, no navegador.
  async function prepareImage(file) {
    let picture;
    try { picture = await createImageBitmap(file); } catch { throw new Error('Não foi possível abrir esta imagem. Use JPG ou PNG.'); }
    if (Math.min(picture.width, picture.height) < 250) throw new Error('A imagem é pequena demais. O Google pede pelo menos 250 pixels em cada lado.');
    const scale = Math.min(1, 2048 / Math.max(picture.width, picture.height)), canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale);
    const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const save = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
    let blob = await save('image/jpeg', .9);
    if (blob.size < 10240) blob = await save('image/png');
    return blob;
  }
  async function uploadImage(file, id) {
    const data = new FormData(); data.append('file', await prepareImage(file), 'imagem');
    const response = await fetch(`${base(id)}/images`, { method: 'POST', headers: authHeaders(), body: data });
    if (await handleAuthResponse(response)) throw new Error('Sessão expirada.');
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok === false) throw new Error(result.error || 'Não foi possível enviar a imagem.');
    return result;
  }

  // ---------- Ações ----------
  async function run(busy, work) {
    if (gb.busy) return;
    gb.busy = busy; gb.failure = ''; paint();
    try { await work(); } catch (error) { gb.failure = error.message; toast(error.message); }
    gb.busy = ''; paint();
  }
  const findReview = id => box('reviews').value?.reviews.find(item => item.id === id);
  function applyReply(clientId, review) {
    const value = box('reviews', clientId).value;
    if (!value || !review) return;
    value.reviews = value.reviews.map(item => item.id === review.id ? review : item);
    value.unanswered = value.reviews.filter(item => !item.reply || item.reply.state === 'REJECTED').length;
    updateClient(clientId, { unanswered: value.unanswered });
  }
  async function copy(text, message) { try { await navigator.clipboard.writeText(text); toast(message); } catch { toast('Não foi possível copiar.'); } }

  const actions = {
    reload: () => { gb.overviewError = ''; loadOverview(); paint(); },
    client: ({ id }) => { selectClient(id); paint(); },
    tab: ({ value }) => { gb.tab = value; paint(); },
    refresh: () => load(gb.tab, true),
    chat: ({ value }) => openChat(value),
    connect: () => { sessionStorage.setItem('leme_google_return', 'google-business'); localRadarConnectGoogle(); },
    filter: ({ value }) => { gb.filter = value; gb.limit = 20; paint(); },
    more: () => { gb.limit += 20; paint(); },
    async 'sync-all'() {
      const list = gb.overview.clients.filter(item => item.linked);
      for (const [index, item] of list.entries()) {
        gb.syncing = `${index + 1} de ${list.length}`; paint();
        try {
          const value = await fetchApiJson(`${base(item.id)}/reviews?refresh=1`);
          Object.assign(box('reviews', item.id), { value, loaded: true, error: value.problem?.message || '', kind: value.problem?.kind || '' });
          updateClient(item.id, { average: value.average, total: value.total, unanswered: value.unanswered, synced_at: value.synced_at, error: value.problem?.message || '', error_kind: value.problem?.kind || '' });
          if (['api_disabled', 'expired', 'quota', 'quota_zero', 'scope'].includes(value.problem?.kind)) break;
        } catch (error) { toast(error.message); break; }
      }
      gb.syncing = ''; paint();
    },
    'reply-open': ({ id }) => { gb.openReply = id; gb.confirmReply = ''; paint(); document.getElementById(`gbp_reply_${id}`)?.focus(); },
    'reply-cancel': ({ id }) => { delete gb.drafts[id]; gb.openReply = ''; gb.confirmReply = ''; paint(); },
    'reply-back': () => { gb.confirmReply = ''; paint(); },
    'reply-confirm': ({ id }) => { if (!draftOf(id).trim()) return toast('Escreva a resposta antes de publicar.'); gb.confirmReply = id; gb.failure = ''; paint(); },
    'reply-ai': ({ id }) => run(`ai:${id}`, async () => { gb.drafts[id] = (await send(`${base()}/reviews/${encodeURIComponent(id)}/suggest`, 'POST')).text; toast('Sugestão pronta. Confira antes de publicar.'); }),
    'reply-send': ({ id }) => { const clientId = gb.clientId; return run(`reply:${id}`, async () => {
      const result = await send(`${base(clientId)}/reviews/${encodeURIComponent(id)}/reply`, 'PUT', { comment: draftOf(id) });
      applyReply(clientId, result.review); delete gb.drafts[id]; gb.openReply = ''; gb.confirmReply = '';
      toast('Resposta enviada ao Google em nome do cliente.');
    }); },
    'reply-delete': ({ id }) => { if (!confirm('Excluir esta resposta do Google? A avaliação continua lá, sem resposta.')) return; const clientId = gb.clientId; return run(`reply:${id}`, async () => {
      applyReply(clientId, (await send(`${base(clientId)}/reviews/${encodeURIComponent(id)}/reply`, 'DELETE')).review); toast('Resposta excluída.');
    }); },
    'post-open': () => { gb.formOpen = true; paint(); },
    'post-close': () => { gb.formOpen = false; gb.confirmPost = false; paint(); },
    'post-type': ({ value }) => { form().type = value; gb.confirmPost = false; paint(); },
    'post-back': () => { gb.confirmPost = false; paint(); },
    'post-confirm': () => { const values = form(); if (!values.summary.trim() && values.type === 'STANDARD') return toast('Escreva o texto da postagem.'); if (values.button && values.button !== 'CALL' && values.type !== 'OFFER' && !values.button_url.trim()) return toast('Informe o link do botão.'); gb.confirmPost = true; gb.failure = ''; paint(); },
    'post-image-remove': () => { Object.assign(form(), { image_id: '', image_url: '' }); paint(); },
    'post-ai': () => { const values = form(); return run('post-ai', async () => { values.summary = (await send(`${base()}/posts/suggest`, 'POST', { topic: values.summary || values.title })).text; toast('Texto pronto. Confira antes de publicar.'); }); },
    'post-send': () => { const clientId = gb.clientId, values = form(); return run('post', async () => {
      const { image_url, ...body } = values, result = await send(`${base(clientId)}/posts`, 'POST', body), target = box('posts', clientId);
      if (target.value) { target.value.posts.unshift(result.post); target.value.drafts = (target.value.drafts || []).filter(item => item.id !== body.draft_id); }
      gb.forms[clientId] = emptyForm(); gb.formOpen = false; gb.confirmPost = false;
      toast(body.schedule_at ? 'Postagem agendada no Google.' : 'Postagem enviada. O Google pode levar alguns minutos para mostrar.');
    }); },
    'post-copy': ({ id }) => { const item = box('posts').value.posts.find(row => row.id === id); gb.forms[gb.clientId] = { ...emptyForm(), type: item.type === 'EVENT' || item.type === 'OFFER' ? item.type : 'STANDARD', summary: item.summary, title: item.title, button: BUTTONS.some(([key]) => key === item.button) ? item.button : '', button_url: item.button_url }; gb.formOpen = true; gb.confirmPost = false; paint(); document.querySelector('.gbp-post-form')?.scrollIntoView({ block: 'start' }); },
    'draft-use': ({ id }) => { const values = box('posts').value.drafts.find(row => row.id === id).form; gb.forms[gb.clientId] = { ...emptyForm(), ...values, draft_id: id }; gb.formOpen = true; gb.confirmPost = false; paint(); document.querySelector('.gbp-post-form')?.scrollIntoView({ block: 'start' }); },
    'draft-drop': ({ id }) => { if (!confirm('Descartar esta sugestão?')) return; const clientId = gb.clientId; return run('draft', async () => { await send(`${base(clientId)}/post-drafts/${encodeURIComponent(id)}`, 'DELETE'); const value = box('posts', clientId).value; value.drafts = value.drafts.filter(item => item.id !== id); }); },
    'post-delete': ({ id }) => { if (!confirm('Excluir esta postagem do Google? Não dá para desfazer.')) return; const clientId = gb.clientId; return run(`post-delete:${id}`, async () => { await send(`${base(clientId)}/posts/${encodeURIComponent(id)}`, 'DELETE'); const value = box('posts', clientId).value; value.posts = value.posts.filter(item => item.id !== id); toast('Postagem excluída.'); }); },
    'photo-delete': ({ id }) => { if (!confirm('Excluir esta foto do Google? Não dá para desfazer.')) return; const clientId = gb.clientId; return run(`photo-delete:${id}`, async () => { await send(`${base(clientId)}/photos/${encodeURIComponent(id)}`, 'DELETE'); const value = box('photos', clientId).value; value.photos = value.photos.filter(item => item.id !== id); toast('Foto excluída.'); }); },
    relink: () => { gb.relink = true; paint(); },
    link: () => { const wanted = document.getElementById('gbp_location')?.value, clientId = gb.clientId; if (!wanted) return toast('Escolha o perfil.'); return run('link', async () => { const result = await send(`${base(clientId)}/profile`, 'PUT', { location_name: wanted }); gb.data[clientId] = {}; gb.relink = false; updateClient(clientId, { linked: true, title: result.title, average: null, total: 0, unanswered: 0, error: '', error_kind: '', synced_at: null }); toast('Perfil ligado ao cliente.'); }); },
    'copy-link': () => copy(box('profile').value.review_link, 'Link copiado.'),
    'copy-message': () => copy(reviewMessage(box('profile').value.review_link), 'Mensagem copiada.'),
    insights: () => load('insights', true),
    compare: () => { go('local-radar'); localRadarSetTab('insights'); localRadarInsightsClientChanged(gb.clientId); },
    'radar-open': ({ id }) => openLocalRadarForClient(gb.clientId, id || ''),
    // A análise mostra o andamento na tela do Local Radar, como sempre.
    'radar-run': () => { box('radar').loaded = false; localRadarRunClient(gb.clientId); },
    'radar-pdf': ({ id }) => { const clientId = gb.clientId; return run('radar', async () => { await localRadarGenerateReport(clientId, id); }); },
    'radar-whats': ({ id }) => { if (!confirm(`Enviar o relatório do Local Radar no WhatsApp de ${client().name}?`)) return; const clientId = gb.clientId; return run('radar', async () => {
      const { report } = await send('/api/local-radar/reports', 'POST', { client_id: clientId, scan_id: id, month_key: `manual-whatsapp-${Date.now()}` });
      const sent = await send(`/api/local-radar/reports/${encodeURIComponent(report.id)}/send-whatsapp`, 'POST');
      if (sent?.delivery?.ok === false) throw new Error(sent.delivery.error || 'O N8N não confirmou o envio.');
      toast('Relatório do Local Radar enviado no WhatsApp.');
    }); }
  };

  document.addEventListener('click', event => {
    const target = event.target.closest('#gbp_root [data-gbp]');
    if (target && !target.disabled) actions[target.dataset.gbp]?.(target.dataset);
  });
  document.addEventListener('input', event => {
    const field = event.target;
    if (!field.closest?.('#gbp_root')) return;
    if (field.dataset.gbpDraft) { gb.drafts[field.dataset.gbpDraft] = field.value; if (gb.confirmReply) { gb.confirmReply = ''; paint(); } return; }
    if (field.dataset.gbpPost) {
      form()[field.dataset.gbpPost] = field.value;
      const count = document.getElementById('gbp_count'), box = document.getElementById('gbp_preview');
      if (count) count.textContent = `${form().summary.length} de 1500`;
      if (box) box.innerHTML = preview();
      if (gb.confirmPost || field.dataset.gbpPost === 'button') { gb.confirmPost = false; paint(); }
      return;
    }
    if (field.dataset.gbpField) { gb[field.dataset.gbpField] = field.value; if (['search', 'reviewSearch', 'stars'].includes(field.dataset.gbpField)) { gb.limit = 20; paint(); } }
  });
  document.addEventListener('change', event => {
    const field = event.target;
    if (!field.closest?.('#gbp_root')) return;
    if ('gbpClient' in field.dataset) { selectClient(field.value); paint(); return; }
    if ('gbpCaption' in field.dataset) {
      const item = captionPosts().find(row => String(row.registro_id || row.id) === field.value);
      // Hashtag não funciona no Google.
      if (item) { form().summary = String(item.legenda).replace(/(^|\s)#[\p{L}\p{N}_]+/gu, '$1').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500); gb.confirmPost = false; paint(); }
      return;
    }
    const file = field.dataset.gbpFile && field.files?.[0];
    if (!file) return;
    const clientId = gb.clientId;
    if (field.dataset.gbpFile === 'post') { const values = form(); run('post-image', async () => { const image = await uploadImage(file, clientId); values.image_id = image.id; values.image_url = image.url; gb.confirmPost = false; }); }
    else if (confirm(`Publicar esta foto no perfil de ${client().title || client().name}?`)) run('photo', async () => {
      const image = await uploadImage(file, clientId), result = await send(`${base(clientId)}/photos`, 'POST', { image_id: image.id, category: gb.photoType });
      box('photos', clientId).value?.photos.unshift({ ...result.photo, url: result.photo.url || image.url, created_at: result.photo.created_at || new Date().toISOString() });
      toast('Foto enviada ao Google.');
    });
    else field.value = '';
  });

  // Número no menu: vem do que já está guardado, sem consultar o Google.
  async function refreshBadge() {
    if (!getSessionToken()) return;
    try { gb.pending = Number((await fetchApiJson('/api/google-business/pending')).unanswered || 0); showPending(); } catch {}
  }
  setInterval(() => { if (!document.hidden) refreshBadge(); }, 10 * 60_000);
})();
