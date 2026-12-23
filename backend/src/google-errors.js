// Traduz a recusa do Google para o que a equipe precisa fazer. O texto original vai junto, para não esconder nada.
const APIS = {
  'mybusinessaccountmanagement.googleapis.com': 'My Business Account Management API',
  'mybusinessbusinessinformation.googleapis.com': 'My Business Business Information API',
  'businessprofileperformance.googleapis.com': 'Business Profile Performance API',
  'mybusiness.googleapis.com': 'Google My Business API'
};

export function explainGoogleError({ url = '', status = 0, body = {} } = {}) {
  const error = body?.error, isObject = error && typeof error === 'object';
  const original = String((isObject ? error.message : body?.error_description || error) || '').trim();
  const code = typeof error === 'string' ? error : String(error?.status || '');
  // Postagem recusada: o motivo de verdade (texto longo, foto pequena...) vem escondido aqui.
  const reasons = (isObject && Array.isArray(error.details) ? error.details : []).flatMap(item => item?.errorDetails || []).map(item => String(item?.message || '').trim()).filter(Boolean);
  const info = (isObject && Array.isArray(error.details) ? error.details : []).find(item => item?.reason) || {};
  let host = ''; try { host = new URL(String(url)).hostname; } catch {}
  const api = APIS[info.metadata?.service || host] || APIS[host] || host || 'Google';
  const project = (original.match(/project\s+(?:number:?\s*)?['"]?([\w-]{6,})/i) || [])[1] || String(info.metadata?.consumer || '').replace(/^projects\//, '');
  const limit = String(info.metadata?.quota_limit_value ?? '');
  let kind = 'other', help = 'O Google recusou o pedido.';

  if (code === 'invalid_grant') { kind = 'expired'; help = 'A autorização da conta Google venceu ou foi cancelada. Conecte de novo.'; }
  else if (['invalid_client', 'unauthorized_client', 'deleted_client'].includes(code)) { kind = 'client'; help = 'O Google não aceitou o GOOGLE_BUSINESS_OAUTH_CLIENT_ID ou o CLIENT_SECRET que estão no EasyPanel. Confira os dois com o Google Cloud.'; }
  else if (info.reason === 'SERVICE_DISABLED' || /has not been used in project|is disabled/i.test(original)) { kind = 'api_disabled'; help = `A ${api} está desativada no Google Cloud${project ? ` (projeto ${project})` : ''}. Ative em APIs e serviços > Biblioteca.`; }
  else if (info.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || /insufficient authentication scopes/i.test(original)) { kind = 'scope'; help = 'A conta foi conectada sem a permissão de gerenciar os perfis de empresa. Conecte de novo e aceite essa permissão.'; }
  else if (status === 429 || code === 'RESOURCE_EXHAUSTED') {
    const zero = limit === '0' || /limit['"]?\s*[:=]?\s*['"]?0\b/i.test(original);
    kind = zero ? 'quota_zero' : 'quota';
    help = zero ? `A cota da ${api} está em zero: o Google ainda não aprovou este projeto para usar os perfis de empresa.` : `O limite de consultas da ${api} foi atingido agora. O sistema tenta de novo sozinho.`;
  }
  else if (status === 404) { kind = 'not_found'; help = 'O Google não encontrou este perfil. Escolha o perfil de novo em GBP LEME > Insights.'; }
  else if (status === 403) { kind = 'forbidden'; help = 'A conta Google conectada não tem acesso a este perfil. Ela precisa ser administradora ou proprietária dele.'; }
  else if (status >= 500) { kind = 'google_down'; help = 'O Google está com instabilidade. O sistema tenta de novo sozinho.'; }

  const detail = original ? ` Resposta do Google (${status}): ${[original, ...reasons].join(' ').slice(0, reasons.length ? 420 : 220)}` : ` Resposta do Google: ${status}.`;
  return { kind, code, message: help + detail };
}
