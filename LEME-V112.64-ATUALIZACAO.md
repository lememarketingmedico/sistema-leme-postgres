# Sistema LEME V112.64 — Relatório completo do mês

## Regra

Entra no relatório o que o cliente tem conectado. O que não está conectado fica de fora e não impede o envio.
Fonte conectada que ainda não chegou é esperada até o prazo. Passado o prazo, o relatório sai com o que existe e a legenda avisa o que faltou.

## Calendário

| Quando | O que acontece |
| --- | --- |
| Todo dia, 07:15 | N8N guarda o histórico de seguidores |
| Dias 3 a 10, 10h | N8N fecha o Instagram de quem ainda falta. Do dia 8 em diante aceita número incompleto, com aviso |
| A cada 30 minutos | O sistema coleta o que falta de site, Local Radar e Google |
| Dia do relatório (padrão 6) | Sai o relatório de quem já tem tudo |
| Até o dia 10 (padrão) | Sai o restante, com o que existir |

## No sistema

- Página **Relatórios do mês**: situação de cada cliente e de cada fonte.
- **Coletar novamente**: refaz uma fonte. No Instagram, atualiza os números e não envia PDF individual.
- **Gerar com o que já tem**: não espera o prazo.
- Na primeira inicialização, o envio automático é ligado uma única vez para todos os clientes ativos, com todas as seções. Depois disso vale o que estiver marcado em cada cliente.
- Coleta incompleta não apaga números completos já guardados.
- Falha clara é tentada de novo. Envio sem confirmação do WhatsApp não é repetido sozinho, para não duplicar no grupo.

## Fluxos do N8N

Já publicados no N8N com o nome de versão V112.64: Instagram, Relatório Integrado e Local Radar.
O histórico de versões do N8N permite voltar à anterior. Os arquivos `.json` antigos deste repositório **não** têm essas correções: não importe por cima.

## Deploy

As tabelas são criadas ao iniciar. Nenhuma variável nova é obrigatória. `N8N_API_KEY` e `N8N_LEME_SECRET` continuam as mesmas.

## V112.65

- Conexão vencida do Google deixa de aparecer como "Bad Request": **Relatórios do mês** avisa e mostra o botão **Conectar Google**. Ao reconectar, o sistema busca os números que faltaram e tenta ligar os perfis pelo cadastro do Local Radar.
- Chat da IA: a página não desce mais além do campo de pergunta.

## V112.66

- O motivo de cada recusa do Google aparece na tela (API desativada e em qual projeto, cota zerada, falta de permissão, conta sem perfis, credencial errada), em **Relatórios do mês** e em **GBP LEME > Insights**.
- A situação da conta é conferida pedindo a lista de perfis, e não só pela existência da conexão.

## V112.67

- **Relatórios do mês** confere a cada abertura o que pode atrapalhar o próximo envio: conexão do Google, prazo para ela vencer, N8N parado, cliente que perdeu um acesso que tinha no mês passado, dado que falta e envio que falhou.
- `GET /api/automations/integrated-reports/health` devolve o mesmo resultado para o N8N, que pode avisar o grupo uma vez por dia, só quando há problema.
- Relatório que falhou antes por falta de dados, mas agora está completo, aparece como **Pronto para enviar**.

## V112.68

- **Relatórios do mês**: cada cliente tem **Baixar PDF** (não envia nada) e **Enviar no WhatsApp**. O botão **Enviar todos** manda um por vez e pula quem já recebeu, quem está sem dados e envio sem confirmação do WhatsApp.
- O download usa o caminho `leme-relatorio-integrado-pdf` do fluxo Relatório Integrado, já publicado. O endereço é o de `N8N_INTEGRATED_REPORT_WEBHOOK` com `-pdf` no final.
- A análise por IA dos relatórios foi desligada. Ficam o mapa, os números e o comparativo entre meses.
- **Finanças** e **Gravações** saíram das telas, da API, da sincronização e do chat. As tabelas `finance_boxes`, `finance_movements` e `gravacoes` continuam no banco, sem uso. Gravação segue como tipo de evento da agenda.
- O botão **Atualizar dados** saiu do menu. O sistema continua sincronizando sozinho, e **Sincronizar dados** está em Configurações.
- O mapa da **Análise rápida** ficou mais alto.

## V112.69

- O layout dos relatórios agora é montado pelo sistema (`backend/src/report-layout.js`); o fluxo do N8N só converte em PDF, guarda no Drive e envia. O layout antigo continua no fluxo como reserva para versões anteriores.
- **Só o relatório completo sai sozinho.** Local Radar, Instagram e site continuam sendo coletados todo mês, sem enviar PDF próprio.
- **Relatório específico**: bloco recolhido na página **Relatório completo** do cliente. Escolha as partes e use **Baixar PDF** ou **Baixar e enviar no WhatsApp**. Não muda a composição nem conta como o envio do mês.
- **GBP LEME** continua baixando e enviando o Local Radar, a análise rápida e os insights, com o layout novo. Se o N8N não responder, o download usa o PDF simples de antes.
- Ranking: "Entre os 3 primeiros" passa a ser calculado, e a avaliação é buscada no Google. Em análises antigas, sem esse detalhe guardado, aparece "Entre os 10 primeiros".
- As tabelas `finance_boxes`, `finance_movements` e `gravacoes` são **apagadas na primeira inicialização desta versão**, sem cópia.
- `N8N_REPORT_WEBHOOK_URL` não é mais usada e pode sair do ambiente.
- No N8N: ligado o aviso diário das 9h (só quando há problema); desligados "LEME Analytics V107.3.4" e "Relatórios - Envios de Relatórios".

## V112.69.1

- Gráficos do Instagram: a data do melhor dia e as datas embaixo do gráfico voltam a aparecer. A data e o número agora ficam separados na etiqueta.
- **Relatório completo**: espaço entre os blocos, e **Automação mensal** em verde (ativada) ou vermelho (desativada).
- Calendário: etiquetas de formato e situação em cor cheia. No botão direito, **Abrir Drive** abre a pasta da demanda.

## V112.70

- Página nova **Google Business**, com o número de avaliações sem resposta no menu. Por cliente:
  - **Avaliações**: com e sem resposta, filtro por estrelas e busca. Responder, editar e excluir a resposta. No Google ela aparece como resposta do proprietário, com o nome do perfil do cliente. O sistema guarda qual colaborador publicou.
  - **Postagens**: novidade, evento ou oferta, com imagem, botão e agendamento. Aproveita legendas do calendário.
  - **Fotos**: enviar e excluir.
  - **Perfil**: o que falta preencher e o link pronto para pedir avaliações.
  - **Insights** e **Local Radar**: números do período, nova análise, relatório em PDF e envio no WhatsApp.
- Nada é publicado sem confirmação na tela. A IA só sugere o texto (usa `OPENAI_API_KEY`).
- Só colaborador com login publica. A chave do N8N não tem acesso a esta página.
- As avaliações são conferidas sozinhas a cada 6 horas.
- **Precisa ativar a Google My Business API** no Google Cloud, no mesmo projeto das outras. Sem ela, avaliações, postagens e fotos não abrem, e a página mostra o botão para ativar.
- As tabelas `google_business_reviews`, `google_business_actions` e `google_business_images` são criadas no primeiro uso. Nenhuma variável nova. `PUBLIC_APP_URL` precisa ser o endereço público do sistema, porque é dele que o Google busca a imagem das postagens.

## V112.71

- **Google Business no ChatGPT**: conexão MCP nova em `/mcp/google-business`, separada da dos calendários. O ChatGPT lê perfil, avaliações, postagens, fotos e insights, consulta e roda o Local Radar e compara com concorrentes. Só leitura: publicar continua só na tela do sistema.
  - Para conectar: **Configurações**, bloco **MCP do Google Business**. Usa o login do colaborador, sem chave manual.
  - Das avaliações sai só o primeiro nome de quem avaliou.
  - Local Radar pelo ChatGPT: uma análise igual das últimas 24 horas é reaproveitada, e o limite é de 20 novas por dia, porque cada uma usa consultas pagas do Google Maps.
  - Concorrentes: dados públicos do Google Maps (`GOOGLE_MAPS_BACKEND_KEY`). Insights e postagens deles não são públicos.
- Avaliações: a tradução em inglês que o Google junta ao texto não aparece mais, nem nos relatórios. "Só estrelas, sem texto" virou uma etiqueta cinza ao lado da data.
- Menu: **Google Business** sem o destaque de fundo; o logo e o número de pendentes continuam.
- Nenhuma variável nova.

## V112.72

- **ChatGPT aponta o que falta fazer** (`get_pending_actions`): avaliações sem resposta, críticas, postagens paradas, perfil incompleto, fotos e Local Radar, por prioridade. De um cliente ou de todos.
- **PDF com sugestões de resposta** (`create_reply_suggestions_pdf`): o ChatGPT escreve, o sistema monta o PDF com a identidade da LEME e devolve um link para baixar. O texto da avaliação vem sempre do sistema.
  - Usa o mesmo fluxo do N8N que já converte os relatórios em PDF. Nada mudou no N8N.
  - O link abre sem login, tem endereço impossível de adivinhar e vence em 30 dias.
  - O sistema recusa sugestão que cite a agência, dê a entender que a pessoa foi atendida ou tenha link, telefone ou hashtag.
- As sugestões aparecem na página **Google Business**, no botão **Responder**, para publicar depois que o cliente aprovar.
- Se o plugin já estava conectado, clique em **Refresh** nele, no ChatGPT, para aparecerem as funções novas.
- Tabelas novas, criadas no primeiro uso: `google_business_suggestions` e `google_business_documents`.

## V112.73

- **Botões que levam ao ChatGPT**, na página Google Business: **Analisar no ChatGPT**, **Sugerir respostas**, **Aprovar** e **Sugerir postagens**. Abrem o projeto do cliente com o pedido escrito, que também fica copiado.
- **Lista de aprovação dentro da conversa** (`open_reply_approval` e `open_post_approval`): avaliação e resposta lado a lado, com edição, marcação e o botão de publicar. O endereço da tela muda sozinho quando ela muda, para o ChatGPT não usar a versão antiga.
- **Publicar pelo ChatGPT** exige a permissão nova `google-business:publish`. Quem já estava conectado precisa clicar em **Refresh** e reconectar o plugin.
  - Pela lista: só publica com um código que o ChatGPT não vê, preso ao cliente e válido por 7 dias.
  - Pelo chat (`publish_approved`): só sugestões já guardadas, pelos números que a pessoa disser. O ChatGPT pede confirmação.
  - Avaliação já respondida nunca é sobrescrita, e uma postagem não sai duas vezes.
- As sugestões têm número fixo, o mesmo do PDF. Sugestões guardadas em lotes (`save_reply_suggestions`), então o PDF sai completo, com até 150.
- Postagens sugeridas aparecem também na aba **Postagens**, onde dá para pôr imagem.
- Tabelas novas, criadas no primeiro uso: `google_business_post_drafts` e `google_business_approvals`.

## V112.74

- **Prompts das publicações chegam escritos no ChatGPT**: no card da publicação, no menu do botão direito do calendário e no botão do calendário do cliente. O texto também fica copiado. Prompt acima de 12.000 caracteres no endereço vai só copiado, para colar.
- **Fotos do Google Business**: a capa do perfil vem primeiro, com contorno azul e o selo **Em destaque**.
- Avisos da página deixaram de aparecer com fundo cinza.
- Os pedidos do Google Business mandam o ChatGPT usar só o plugin e avisar quando ele estiver desatualizado, em vez de pedir login no sistema.

## V112.75

- **O ChatGPT compara a evolução do cliente** (`get_google_business_evolution`), com o que já está guardado, sem rodar Local Radar novo nem gerar custo:
  - até 40 análises do Local Radar (padrão: 20), só as feitas com a mesma busca e o mesmo mapa. Várias no mesmo dia contam como uma, a última;
  - 17 meses de insights, avaliações novas, respostas, postagens e fotos, mês a mês, e os últimos 3 meses contra os 3 anteriores e os mesmos do ano passado;
  - termos buscados que subiram, caíram ou sumiram, e a mudança de posição de cada concorrente.
- O botão **Analisar no ChatGPT** já pede essa comparação.
- Ferramenta nova: clique em **Refresh** no plugin. Não precisa autorizar de novo.

## V112.76 — Sistema leve no celular e PDF interno

- **Publicações do dia**: marcar muda a tela na hora e nenhum botão fica bloqueado. Vários toques seguidos vão juntos ao servidor (`POST /api/publicacoes/status`), que grava só o status. Sem internet, tenta de novo e, se não der, volta como estava e avisa.
- **Abertura e atualização**: a tela diz ao servidor a versão que tem e recebe só o que mudou (`POST /api/sincronizar`). Clientes e publicações ficam abertos na memória do navegador e são gravados com a tela parada.
- **Arquivos**: saem comprimidos e ficam guardados no navegador até mudarem. O endereço leva a marca do conteúdo (`page-assets.js`), então versão nova aparece sozinha. O aviso em tempo real não é comprimido.
- As rotas `/webhook/listar-*` e `/webhook/atualizar-publicacao` continuam iguais para o N8N.
- **Google Business**: foto do cliente na lista e no topo da página.
- **Analisar no ChatGPT** agora gera também o PDF interno (`create_internal_analysis_pdf`): conclusão, ações em ordem, meta, antes e agora, mês a mês, mapa, concorrentes e pendências. Os números vêm do sistema e o ChatGPT escreve só a leitura. Precisa de Refresh no plugin.

## V112.77 — PDF interno com a identidade da LEME

- **Visual novo**: azul, logo e letra dos relatórios da LEME, com a foto do cliente na capa. São até 4 páginas: decisão, o que mudou com o mapa, procura no Google, concorrentes e pendências.
- **Mapa do Google** de verdade, antes e agora, lado a lado. Sem a imagem, sai o quadro de posições.
- **Mês a mês**: aparições, contatos e o trabalho feito na mesma régua de meses.
- **Texto inteiro**: o que o ChatGPT escreve tem limite por campo (`INTERNAL_LIMITS`). Se passar, a ferramenta recusa e pede uma frase menor, em vez de cortar.

## V112.78 — Cartão das demandas no calendário

- **Volta do cartão anterior**: status em uma faixa colorida embaixo, formato em etiqueta com contorno e fundo na cor do status, no escuro e no claro.
- **Dias do mês vizinho**: o número fica apagado, mas a demanda continua legível.
- **Celular**: colunas mais largas, para o formato e o status caberem inteiros.
- Só aparência (`visual/leme-visual.css`). Clicar, arrastar e selecionar continuam iguais.

## V112.79 — Modelos de PSD cadastrados pelo Claude

- **Conexão nova, só para modelos**: `https://sistema.lememarketingmedico.com.br/mcp/psd` (LEME PSD), para conectar no Claude. Tem permissão própria e não enxerga calendário, senhas, financeiro nem CRM. A conexão do ChatGPT continua igual.
- **PSD pronto vira modelo**: o Claude lê camadas, textos, fontes e cores do PSD, recorta logo e texturas em PNG, monta o JSON, confere a prévia com textos curtos e longos e cadastra.
- **Vários modelos por cliente**, cada um com “quando usar”. O ChatGPT escolhe pela descrição e vê quantas publicações recentes já usaram cada modelo, para variar.
- **Carrossel** agora serve para qualquer número de slides: capa, miolo que se repete e fechamento. `template_artboard` escolhe a prancheta de um slide.
- **Leitura do PSD** (112.79.1): reconhece letra esticada no painel Caractere e mede a etiqueta.
- **Desfazer**: alterar ou excluir um modelo guarda a versão anterior. Imagem excluída não volta.
- Arquivos entram por endereço temporário de uso único (`/studio-upload/…`, 20 minutos). O PSD enviado fica guardado por 30 dias.
- **LEME Studio**: a lista de modelos mostra “quando usar” e o botão **Ver modelo**.
- Arquivos: `backend/src/psd-models-mcp.js` e `studio-worker/model-tools.cjs`. O serviço `gerador-psd` não precisa de novo deploy.
