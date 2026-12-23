// Confere, antes do dia do envio, se algo vai impedir os relatórios de saírem completos.
// Só regras: quem busca os dados é o monthly-reports.js.
export const N8N_SILENCE_LIMIT = 60 * 60 * 1000;

const GOOGLE_TITLES = {
  not_configured: 'O Google não está configurado no EasyPanel.',
  disconnected: 'A conta Google não está conectada.',
  expired: 'A conexão com o Google venceu.',
  scope: 'Faltou uma permissão na conexão com o Google.',
  no_profiles: 'O Google não mostra nenhum perfil na conta conectada.',
  error: 'O Google recusou a consulta.'
};
const brDate = value => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(new Date(value));
const labels = items => items.map(item => item.label).join(', ');

// clients: [{ name, enabled, window, ready, missing, lost, sent, delivery }]
export function reportHealth({ day, google = {}, clients = [], n8nSeenAt = 0, now = Date.now() }) {
  const problems = [];
  const add = (kind, client, message) => problems.push({ kind, client, message });

  if (GOOGLE_TITLES[google.state]) add('google', '', GOOGLE_TITLES[google.state] + ' Abra Relatórios do mês e veja o aviso.');
  else if (google.expires_at) add('google_expiring', '', `A conexão com o Google vence em ${brDate(google.expires_at)}. Isso acontece quando o app está "Em teste" no Google Cloud: publique o app e conecte de novo.`);
  if (now - n8nSeenAt > N8N_SILENCE_LIMIT) add('n8n', '', 'O N8N parou de consultar o sistema. Sem ele, os relatórios não saem. Confira se o N8N está no ar e se o fluxo do Relatório Integrado está ativo.');

  for (const client of clients) {
    if (!client.enabled || client.sent) continue;
    const { start, deadline, end } = client.window;
    if (day <= deadline && client.lost.length) add('lost', client.name, `Perdeu o acesso a ${labels(client.lost)}, que tinha no mês passado. O relatório vai sair sem essa parte.`);
    if (day >= start && day <= end && client.missing.length) {
      const reasons = client.missing.map(item => item.label + (item.reason ? ` (${item.reason})` : '')).join('; ');
      add('missing', client.name, day < deadline ? `Falta ${reasons}. Se não chegar, sai incompleto no dia ${deadline}.` : `Falta ${reasons}. O relatório sai sem essa parte.`);
    }
    const failed = client.delivery?.status === 'failed';
    if (day >= start && day <= end + 3 && failed) add('delivery', client.name, 'O envio falhou: ' + (client.delivery.error_message || 'motivo não informado') + '.');
    else if (day > end && day <= end + 3 && client.ready.length) add('not_sent', client.name, 'O relatório não saiu e o prazo automático passou. Abra o cliente e gere o PDF.');
  }
  return problems;
}

export function healthText(problems = []) {
  if (!problems.length) return '';
  const lines = problems.slice(0, 15).map(item => '• ' + (item.client ? `*${item.client}*: ` : '') + item.message);
  if (problems.length > 15) lines.push(`• E mais ${problems.length - 15}. Veja em Relatórios do mês.`);
  return '⚠️ *Relatórios do mês: precisa de atenção*\n' + lines.join('\n');
}
