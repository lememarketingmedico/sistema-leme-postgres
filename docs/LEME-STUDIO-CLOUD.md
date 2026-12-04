# LEME Studio em nuvem

O ChatGPT cria o conteúdo dentro do projeto do cliente. O MCP enfileira somente
dados declarativos no PostgreSQL. O worker isolado reserva um job, gera e valida
o PSD com ag-psd 31.0.3 e envia direto para R2. O sistema confirma o objeto por HEAD
(tamanho e metadado SHA-256 da origem), vincula a versão à publicação e só então
a apresenta como disponível. O worker apaga o diretório temporário ao fim da tentativa;
falhas de envio são regeneradas, sem manter cópia permanente no worker.

Não há Photoshop no servidor, API paga de IA, n8n, Google Drive nem passos automáticos
de publicação. O usuário abre o PSD para finalizar no Photoshop.

## EasyPanel

1. Aplicativo principal: mantenha o deploy atual. Reutilize `R2_ENABLED`,
   `R2_BUCKET`, `R2_REGION`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
   `R2_PSD_PREFIX`, `R2_DOWNLOAD_EXPIRY_SECONDS` e `R2_RETENTION_DAYS`.
   Não torne o bucket público. A regra de expiração deve cobrir apenas `psds/`.
2. Gere uma chave aleatória de pelo menos 32 bytes fora do repositório, por exemplo
   com `openssl rand -hex 32`. Cadastre como `STUDIO_WORKER_TOKEN` no aplicativo
   principal **e** no worker. Para rotacionar, atualize os dois e redeploy.
   Não use a senha do sistema nem a chave de deploy.
3. No serviço separado `gerador-psd`, configure o GitHub deste repositório,
   branch `main`, contexto de build `studio-worker/` e Dockerfile desse diretório.
   Não configure domínio público nem porta: o worker só inicia conexões de saída.
   Use uma réplica, limite inicial de 1 CPU e 1 GiB de RAM. Configure
   `STUDIO_SYSTEM_URL=https://sistema.lememarketingmedico.com.br`.
   Não copie credenciais S3 para o worker. O sistema assina um PUT único por tentativa.
4. Cadastre fontes licenciadas em **LEME Studio → Referências visuais →
   cliente → Fontes do cliente**. Envie até seis OTF/TTF
   por envio (2 MB por arquivo, 30 fontes por cliente). O nome PostScript
   é lido do arquivo. Cada arquivo fica em uma biblioteca privada e pode
   ser selecionado para vários clientes. Remover uma seleção não apaga
   a fonte. Só o responsável do cliente ou administrador do Studio pode
   vincular fontes. O gerador recebe somente as fontes vinculadas ao
   cliente usadas no job reservado e as descarta após o processamento.
   Não é necessário fazer deploy depois de cada envio. Como alternativa
   para fontes globais legadas, monte um volume somente leitura em
   `/fonts` (ou `STUDIO_FONTS_DIR`), com `fonts.json` no formato
   `{"MinhaFonte-Regular":"MinhaFonte.ttf"}`. Não use fontes de clientes sem
   licença adequada. DejaVuSans e DejaVuSans-Bold estão disponíveis para testes.
   O worker não substitui fontes ausentes.
5. Abra **LEME Studio** e confira o indicador **Gerador**. Confirme comunicação online
   após ambos os deploys. A presença de configuração R2 não prova conectividade.

`STUDIO_RENDER_TIMEOUT_SECONDS` limita a execução entre 10 e 110 segundos (padrão 90).
O worker verifica espaço temporário; arquivo máximo 64 MiB. Há uma reserva ativa
global de até cinco minutos e até três tentativas em falhas de upload/reserva.
O versionamento mantém as saídas anteriores até a expiração. Uma nova versão recebe
outra chave no R2; um PUT só pode criar objetos ausentes.

## Uso

- Identidade visual ativa, fontes PostScript e responsável pela publicação devem
  estar corretos. Referências são privadas por padrão: autorize só as que não
  contêm dados identificáveis de pacientes. PNG/JPG podem ser prévia; PSD precisa
  de imagem separada. A leitura automática de PSDs de referência não faz parte
  desta versão. As referências atuais continuam no banco, fora da retenção de PSDs.
- No projeto do cliente no ChatGPT, peça pelo MCP LEME Calendários: “Gere os
  modelos-base de PSD para os posts únicos e carrosséis de [cliente], entre
  [data inicial] e [data final]. Use as referências visuais e preserve o status
  editorial.” Você escolhe a semana ou o mês pelas datas; o pedido não cria
  agendamento recorrente.
- Acompanhe em **Fila de geração**. Quando o PSD estiver pronto, aparece **Baixar
  PSD** ao lado do link do Drive e um atalho no cartão do calendário. Não há um
  botão de geração por publicação. O cadastro editorial antigo foi escondido
  do painel sem apagar os dados; o conteúdo usa o contexto do projeto do cliente.
- Atualize o catálogo de ferramentas da conexão LEME Calendários se os novos
  recursos não aparecerem. O endpoint e os escopos OAuth do calendário não mudaram;
  reconecte apenas se a conexão não carregar a lista atualizada.
- O botão **Baixar PSD** usa uma URL R2 temporária. Apenas o responsável efetivo
  pela arte (publicação antes de cliente) ou um ID explicitamente listado em
  `STUDIO_ADMIN_COLLABORATOR_IDS` (separados por vírgula) pode solicitar o link.
  Não compartilhe a URL assinada. Se conteúdo ou formato mudaram, solicite um
  contrato novo; se o arquivo expirou sem alteração de conteúdo, regenere.

## Contrato e endpoints

Em `image_layers`, `smart_object: true` incorpora o PNG original como Objeto
Inteligente. Use `fit: "contain"` ou `"stretch"`, sem recorte, máscara ou
`tint`. `color_overlay: "#FFFFFF"` adiciona uma Sobreposição de Cor nativa
no Photoshop (modo Normal, 100%). Desativar o estilo revela a cor original;
a prévia do PSD já mostra o efeito. O comportamento de `tint` não muda e
ele não pode ser combinado com `color_overlay`.

O MCP mantém `enqueue_psd_jobs`, `search_calendar_publications` (use
`eligible_only=true`), `get_psd_job_status` e `retry_psd_jobs`. Adiciona
`get_editorial_identity` e `record_editorial_learning` (requer `approved:true`).
`list_visual_references` aceita `include_previews:true` e retorna prévias
autorizadas como conteúdo de imagem. O MCP não entrega os URLs de download.

O lote de até 50 itens aceita `{publication_id,instructions,force_new_version?}`.
Cada item tem resultado criado ou ignorado. Exemplo de `instructions`:

```json
{
  "contract_version": "1.0",
  "artboards": [
    {
      "name": "01 — Título",
      "role": "post_unico",
      "width": 1080,
      "height": 1350,
      "background": {"color": "#F4F7FA"},
      "text_layers": [{"name":"Título","content":"Título editável","font_postscript":"DejaVuSans","x":80,"y":160,"size":68,"max_width":920,"line_height":82,"color":"#15395B","z":30}],
      "graphic_elements": [{"name":"Faixa","type":"rectangle","x":80,"y":390,"width":920,"height":120,"color":"#167BB5","gradient":{"start":"#167BB5","end":"#15395B","angle":0,"scale":1,"opacity":1},"z":10}],
      "photo_placeholders": [{"name":"Foto","x":80,"y":580,"width":920,"height":620,"color":"#DFE5EB","z":0}]
    }
  ]
}
```

Carrossel: use uma prancheta por slide com funções `capa`, `desenvolvimento`,
`destaque` e `fechamento` e composições diferentes. IDs de modelo são referência
criativa; o motor não executa nem insere automaticamente camadas de PSDs anexados.
Coordenadas em pixels, relativas à prancheta. Ordenação de baixo para cima por
`z`. Texto usa `left`, `center` ou `right`; linhas são quebradas de acordo com
a largura e gravadas em camadas editáveis separadas. O motor sinaliza falta de
espaço. Cores em HEX de seis dígitos. Degradês lineares com dois pontos e escala
e opacidade em fração. O orçamento inicial é 12 pranchetas, altura até 3000 pixels
e 18 milhões de pixels no canvas composto.
Use `highlights:[{"text":"trecho","color":"#21548F"}]` para destaques de cor
em um trecho que caiba na mesma linha. Isso gera estilos do texto nativo.

Rotas do worker autenticadas com `Authorization: Bearer <STUDIO_WORKER_TOKEN>`:
`POST /api/studio/cloud-worker/reserve` e
`POST /api/studio/cloud-worker/:id/{upload,complete,error}`. As últimas exigem
a reserva devolvida por `reserve`. `upload` exige também `bytes` e `sha256`;
retorna URL e cabeçalhos assinados. `complete` só publica após HEAD válido.

Rotas do navegador, autenticadas por sessão:
`POST /api/studio/psd-status` (`{ids:[...]}`),
`POST /api/studio/publications/:id/{download,regenerate}` e
`GET/PUT /api/studio/editorial/:clientId`. Downloads da aba PSDs gerados também
aceitam `job_id` para escolher uma versão. Não existe ZIP de download em lote.

A migração amplia `studio_jobs`, registra a comunicação do worker, cria a identidade
editorial e guarda o consentimento das referências. As tabelas e rotas de estações
legadas são preservadas, mas não participam das novas demandas.

## Modelos JSON e arquivos mensais (112.62.0)

- Em LEME Studio → Referências visuais → cliente, selecione a categoria Post único, Carrossel ou função do slide, importe o JSON declarativo de contrato 1.0 e autorize seu uso pelo ChatGPT. O JSON não contém código executável. Os modelos ficam no banco privado e podem ser reutilizados. O MCP retorna os modelos aprovados em `composition_metadata.layout_template`; use `composition_model_id` e os nomes das camadas para preencher os textos. O backend aplica as propriedades do modelo; `min_size` e `max_lines` limitam os ajustes no worker. Faça deploy também de `gerador-psd` para atualizar esse motor.
- Em Arquivos e histórico, escolha o mês e filtre cliente/responsável. A última versão disponível aparece mesmo se uma tentativa posterior falhou. Baixar mês reúne somente arquivos atuais válidos, em ZIP organizado por cliente/ano/mês/dia. Limite de 200 arquivos e 512 MiB por ZIP. O servidor transmite cada objeto do R2 sem acumular os PSDs na RAM. O navegador recebe o ZIP.
