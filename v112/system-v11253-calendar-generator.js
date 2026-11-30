(function () {
  'use strict';

  const previousRenderClientCalendar = window.renderClientCalendar;
  if (typeof previousRenderClientCalendar !== 'function') return;

  const pendingMonths = new Set();
  const MONTH_NAMES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];

  function requestKey(clientId, year, month) {
    return `${String(clientId)}:${year}-${String(month).padStart(2, '0')}`;
  }

  function currentClientName(clientId) {
    if (String(clientId) === 'leme-interno' && typeof window.getLemeCalendarClient === 'function') {
      return window.getLemeCalendarClient()?.nome_cliente || 'LEME';
    }
    const clients = typeof window.getClients === 'function' ? window.getClients() : [];
    const client = clients.find(item => String(item.registro_id || item.id || '') === String(clientId));
    return client?.nome_cliente || 'este cliente';
  }

  async function refreshCalendar(delay, final, key) {
    window.setTimeout(async () => {
      try {
        if (typeof window.syncFromN8n === 'function') {
          await window.syncFromN8n({ silent: true, render: true });
        }
      } finally {
        if (final) {
          pendingMonths.delete(key);
          if (typeof window.render === 'function') window.render({ skipAutoSync: true });
        }
      }
    }, delay);
  }

  window.createClientCalendarMonth = async function (clientId, year, month) {
    const key = requestKey(clientId, year, month);
    if (pendingMonths.has(key)) return;

    const clientName = currentClientName(clientId);
    const monthName = MONTH_NAMES[month - 1] || `mês ${month}`;
    const confirmed = window.confirm(
      `Criar as publicações de ${monthName} de ${year} para ${clientName}?\n\n` +
      'O n8n também criará a pasta do ano, a pasta do mês e as pastas de cada publicação no Google Drive.'
    );
    if (!confirmed) return;

    pendingMonths.add(key);
    if (typeof window.render === 'function') window.render({ skipAutoSync: true });

    try {
      const data = await window.fetchApiJson(`/api/clients/${encodeURIComponent(clientId)}/calendar/generate`, {
        method: 'POST',
        body: JSON.stringify({ year, month })
      });

      const existingText = Number(data.existing_publications || 0) > 0
        ? ` Já existiam ${data.existing_publications} publicação(ões); o fluxo evitará recriar datas já preenchidas.`
        : '';
      window.toast(`Criação de ${monthName} iniciada.${existingText}`);

      refreshCalendar(5_000, false, key);
      refreshCalendar(15_000, false, key);
      refreshCalendar(35_000, false, key);
      refreshCalendar(65_000, true, key);
    } catch (error) {
      pendingMonths.delete(key);
      if (typeof window.render === 'function') window.render({ skipAutoSync: true });
      window.toast(error?.message || 'Não foi possível iniciar a criação das publicações.');
    }
  };

  window.renderClientCalendar = function (client, posts) {
    const html = previousRenderClientCalendar.apply(this, arguments);
    const template = document.createElement('template');
    template.innerHTML = html;

    const actions = template.content.querySelector('.calendar-month-actions');
    if (!actions || !client) return html;

    const ref = typeof window.getClientCalendarMonthReference === 'function'
      ? window.getClientCalendarMonthReference()
      : new Date();
    const year = ref.getFullYear();
    const month = ref.getMonth() + 1;
    const clientId = String(client.registro_id || client.id || '');
    const isLemeInternal = Boolean(client.is_leme) || clientId === 'leme-interno';
    if (!clientId || (isLemeInternal && client.calendar_enabled !== true)) return html;

    const key = requestKey(clientId, year, month);
    const pending = pendingMonths.has(key);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn calendar-generate-month-button';
    button.disabled = pending;
    button.textContent = pending ? 'Criando publicações…' : 'Criar publicações do mês';
    button.setAttribute(
      'onclick',
      `createClientCalendarMonth(decodeURIComponent('${encodeURIComponent(clientId)}'), ${year}, ${month})`
    );
    actions.insertBefore(button, actions.firstChild);

    return template.innerHTML;
  };

  const style = document.createElement('style');
  style.id = 'leme-calendar-generator-v11253';
  style.textContent = `
    .calendar-month-actions .calendar-generate-month-button {
      margin-right: 18px;
      white-space: nowrap;
      background: #1676a8;
      border-color: #2188bd;
      color: #fff;
    }
    .calendar-month-actions .calendar-generate-month-button:hover:not(:disabled) {
      background: #12658f;
    }
    .calendar-month-actions .calendar-generate-month-button:disabled {
      opacity: .65;
      cursor: wait;
    }
    @media (max-width: 760px) {
      .calendar-month-actions .calendar-generate-month-button {
        grid-column: 1 / -1;
        margin-right: 0;
      }
    }
  `;
  document.head.appendChild(style);
})();
