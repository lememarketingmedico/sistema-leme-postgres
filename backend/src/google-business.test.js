import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalPost, imageType, needsReply, normalizePost, normalizeReview, profileChecklist, registerGoogleBusiness, replyBody } from './google-business.js';
import { explainGoogleError } from './google-errors.js';

test('avaliação: lê estrelas, resposta e resposta recusada', () => {
  const review = normalizeReview({ reviewId: 'r1', reviewer: { displayName: 'Ana' }, starRating: 'FOUR', comment: 'Ótimo', createTime: '2026-12-01T10:00:00Z' });
  assert.deepEqual([review.id, review.author, review.stars, review.reply], ['r1', 'Ana', 4, null]);
  assert.equal(needsReply(review), true);
  assert.equal(needsReply(normalizeReview({ reviewId: 'r', reviewReply: { comment: 'Obrigada', reviewReplyState: 'APPROVED' } })), false);
  assert.equal(needsReply(normalizeReview({ reviewId: 'r', reviewReply: { comment: 'x', reviewReplyState: 'REJECTED' } })), true);
  assert.equal(normalizeReview({ reviewer: { isAnonymous: true, displayName: 'X' }, reviewId: 'a' }).author, 'Pessoa anônima');
});

test('resposta: vazia e longa demais (em bytes, com acento) são recusadas', () => {
  assert.throws(() => replyBody('  '), /Escreva/);
  assert.throws(() => replyBody('ã'.repeat(2049)), /limite/);
  assert.deepEqual(replyBody(' Obrigada! '), { comment: 'Obrigada!' });
});

test('postagem: novidade com botão, imagem e agendamento em horário de Brasília', () => {
  const now = Date.parse('2026-12-23T12:00:00Z');
  const post = buildLocalPost({ type: 'STANDARD', summary: 'Texto', button: 'BOOK', button_url: 'exemplo.com.br/agenda', schedule_at: '2026-12-24T09:30' }, { imageUrl: 'https://s/i.jpg', now });
  assert.deepEqual(post, { languageCode: 'pt-BR', topicType: 'STANDARD', summary: 'Texto', callToAction: { actionType: 'BOOK', url: 'https://exemplo.com.br/agenda' }, media: [{ mediaFormat: 'PHOTO', sourceUrl: 'https://s/i.jpg' }], scheduledTime: '2026-12-24T12:30:00.000Z' });
  assert.deepEqual(buildLocalPost({ summary: 'x', button: 'CALL', button_url: 'https://nao.usa' }).callToAction, { actionType: 'CALL' });
  assert.throws(() => buildLocalPost({ summary: 'x', schedule_at: '2026-12-23T09:05' }, { now }), /10 minutos/);
  assert.throws(() => buildLocalPost({ summary: 'x', button: 'BOOK', button_url: 'javascript:alert(1)' }), /endereço válido/);
  assert.throws(() => buildLocalPost({ summary: 'x'.repeat(1501) }), /1500/);
});

test('postagem: evento e oferta levam título e datas', () => {
  const event = buildLocalPost({ type: 'EVENT', summary: 'Palestra', title: 'Saúde', start: '2027-01-10T19:00', end: '2027-01-10T21:00' });
  assert.deepEqual(event.event.schedule, { startDate: { year: 2027, month: 1, day: 10 }, endDate: { year: 2027, month: 1, day: 10 }, startTime: { hours: 19, minutes: 0 }, endTime: { hours: 21, minutes: 0 } });
  const offer = buildLocalPost({ type: 'OFFER', title: 'Check-up', start: '2027-01-10', end: '2027-01-20', coupon: 'A1', button: 'BOOK', button_url: 'x.com' });
  assert.ok(offer.event && offer.offer.couponCode === 'A1' && !offer.callToAction);
  assert.throws(() => buildLocalPost({ type: 'EVENT', title: 'x', start: '2027-01-10', end: '2027-01-09' }), /depois do início/);
  assert.throws(() => buildLocalPost({ type: 'EVENT', title: 'x', start: '2027-02-31', end: '2027-03-09' }), /não existe/);
  assert.equal(normalizePost({ name: 'accounts/1/locations/2/localPosts/9', topicType: 'EVENT', event: event.event }).start, '2027-01-10');
});

test('imagem: reconhece pelo conteúdo, não pelo nome', () => {
  assert.equal(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).ext, 'jpg');
  assert.equal(imageType(Buffer.from('<svg onload=alert(1)>')), null);
});

test('perfil: aponta o que falta', () => {
  const result = profileChecklist({ phone_numbers: { primaryPhone: '1' } }, { total: 3, unanswered: 2, reviewsKnown: true });
  assert.equal(result.done, 1);
  assert.match(result.list.at(-1).tip, /2 sem resposta/);
});

test('recusa de postagem mostra o motivo que vem escondido', () => {
  const result = explainGoogleError({ status: 400, body: { error: { status: 'INVALID_ARGUMENT', message: 'Request contains an invalid argument.', details: [{ errorDetails: [{ field: 'media', message: 'Image too small.' }] }] } } });
  assert.match(result.message, /Image too small/);
});

function setup({ linked = true, google, auth = { type: 'session', usuario: 'luis' } } = {}) {
  const calls = [], log = [], routes = [], stored = { reviews: [{ id: 'r1', author: 'Ana Souza', stars: 2, comment: 'Demorou', reply: null }] };
  const app = { use() {} };
  for (const method of ['get', 'post', 'put', 'delete']) app[method] = (path, ...fns) => routes.push({ method, path, fn: fns.at(-1) });
  const query = async (sql, params = []) => {
    if (sql.includes('FROM clientes c LEFT JOIN local_radar_configs')) return { rows: [{ registro_id: params[0], nome_cliente: 'Dra. Ana', gbp_account_name: linked ? 'accounts/1' : '', gbp_location_name: linked ? 'locations/2' : '', gbp_location_title: 'Clínica Ana' }] };
    if (sql.startsWith('INSERT INTO google_business_actions')) { log.push(params); return { rows: [] }; }
    if (sql.startsWith('UPDATE google_business_reviews')) { stored.reviews = JSON.parse(params[1]); stored.unanswered = params[2]; return { rows: [] }; }
    if (sql.startsWith('SELECT * FROM google_business_reviews')) return { rows: [stored] };
    return { rows: [] };
  };
  registerGoogleBusiness(app, {
    query, schedule: false, upload: { single: () => () => {} }, rateLimit: () => () => {}, ensureLocalRadarTables: async () => {}, publicOrigin: () => 'https://s', listLocations: async () => ({ locations: [] }),
    profileSnapshot: async () => ({}), connectionState: async () => ({}), locationName: value => value,
    askAi: async request => { calls.push(['ia', request]); return 'Sugestão'; },
    googleJson: async (url, options = {}) => { calls.push([options.method || 'GET', String(url), options.body && JSON.parse(options.body)]); return google ? google(url, options) : {}; }
  });
  const call = async (method, path, params, body = {}) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await routes.find(route => route.method === method && route.path === `/api/google-business/clients/:clientId${path}`).fn({ params: { clientId: 'c1', ...params }, body, query: {}, auth, headers: {} }, res);
    return res;
  };
  return { call, calls, log, stored };
}

test('responder: vai no perfil do cliente, sai da lista de pendentes e guarda quem respondeu', async () => {
  const t = setup({ google: () => ({ comment: 'Lamentamos.', updateTime: '2026-12-23T12:00:00Z', reviewReplyState: 'PENDING' }) });
  const res = await t.call('put', '/reviews/:reviewId/reply', { reviewId: 'r1' }, { comment: 'Lamentamos.' });
  assert.deepEqual(t.calls, [['PUT', 'https://mybusiness.googleapis.com/v4/accounts/1/locations/2/reviews/r1/reply', { comment: 'Lamentamos.' }]]);
  assert.equal(t.stored.unanswered, 0);
  assert.equal(res.data.review.reply.by, 'luis');
  assert.deepEqual(t.log, [['c1', 'reply', 'r1', 'Lamentamos.', 'luis']]);
});

test('nada é enviado sem perfil ligado, com item inválido ou com texto vazio', async () => {
  const none = setup({ linked: false });
  await assert.rejects(none.call('put', '/reviews/:reviewId/reply', { reviewId: 'r1' }, { comment: 'x' }), /Escolha o perfil/);
  const t = setup();
  await assert.rejects(t.call('put', '/reviews/:reviewId/reply', { reviewId: '../../x' }, { comment: 'x' }), /inválido/);
  await assert.rejects(t.call('put', '/reviews/:reviewId/reply', { reviewId: 'r1' }, { comment: ' ' }), /Escreva/);
  assert.equal(none.calls.length + t.calls.length, 0);
});

test('falha do Google não marca como respondida', async () => {
  const t = setup({ google: () => { throw Object.assign(new Error('não'), { googleStatus: 404 }); } });
  await assert.rejects(t.call('put', '/reviews/:reviewId/reply', { reviewId: 'r1' }, { comment: 'x' }), /não existe mais/);
  assert.equal(t.stored.reviews[0].reply, null);
  assert.equal(t.log.length, 0);
});

test('dois cliques não criam duas postagens', async () => {
  const t = setup({ google: () => new Promise(resolve => setTimeout(() => resolve({ name: 'accounts/1/locations/2/localPosts/9', state: 'LIVE' }), 20)) });
  const results = await Promise.allSettled([t.call('post', '/posts', {}, { summary: 'Oi' }), t.call('post', '/posts', {}, { summary: 'Oi' })]);
  assert.deepEqual(results.map(item => item.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(t.calls.length, 1);
});

test('sugestão que já saiu pelo ChatGPT não é enviada de novo pela tela', async () => {
  const t = setup();
  await assert.rejects(t.call('post', '/posts', {}, { summary: 'Oi', draft_id: 'd1' }), /já foi publicada/);
  assert.equal(t.calls.length, 0);
});

test('sugestão da IA: só o primeiro nome, com as regras de sigilo, e nada é publicado', async () => {
  const t = setup();
  const res = await t.call('post', '/reviews/:reviewId/suggest', { reviewId: 'r1' });
  assert.equal(res.data.text, 'Sugestão');
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0][0], 'ia');
  assert.ok(!t.calls[0][1].input.includes('Souza'));
  assert.match(t.calls[0][1].instructions, /não confirme que a pessoa é ou foi paciente/);
});
