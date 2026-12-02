# LEME Studio — contrato do executor Photoshop

Versão do contrato: `1.0`

O executor inicia todas as conexões. Nenhuma porta precisa ser aberta no computador do colaborador.

## Autenticação

Cada estação é criada no painel **LEME Studio > Computadores conectados**. A chave é exibida uma única vez.

Enviar em todas as requisições:

```http
Authorization: Bearer CHAVE_DA_ESTACAO
X-LEME-STUDIO-WORKSTATION: studio_pc_ID
Content-Type: application/json
```

Também é aceito `X-LEME-STUDIO-KEY` no lugar de `Authorization`.

## Ciclo da estação

1. `POST /api/studio/executor/register`
2. `POST /api/studio/executor/heartbeat` a cada 45 segundos.
3. `POST /api/studio/executor/jobs/reserve` para reservar uma demanda.
4. Durante a geração, enviar progresso e renovar a reserva.
5. Concluir ou informar erro.

### Registro

```json
{
  "workstation_id": "studio_pc_ID",
  "executor_version": "0.1.0",
  "capabilities": { "photoshop": true, "artboards": true, "native_text": true }
}
```

### Heartbeat

`POST /api/studio/executor/heartbeat`

```json
{
  "workstation_id": "studio_pc_ID",
  "available": true,
  "executor_version": "0.1.0"
}
```

### Reservar próxima demanda

`POST /api/studio/executor/jobs/reserve`

```json
{ "workstation_id": "studio_pc_ID" }
```

Uma reserva dura 300 segundos e usa bloqueio transacional com `SKIP LOCKED`, impedindo que duas estações processem a mesma demanda.

### Renovar reserva

`POST /api/studio/executor/jobs/{job_id}/renew`

### Progresso

`POST /api/studio/executor/jobs/{job_id}/progress`

```json
{ "workstation_id": "studio_pc_ID", "progress": 45 }
```

### Concluir

`POST /api/studio/executor/jobs/{job_id}/complete`

```json
{
  "workstation_id": "studio_pc_ID",
  "generated_file_name": "cliente-publicacao-v2.psd",
  "file_fingerprint": "sha256-opcional",
  "existing_file_modified": false,
  "created_new_version": true
}
```

Se o executor detectar que um arquivo existente foi alterado manualmente, deve enviar `existing_file_modified: true` e criar outro arquivo/versionamento. O servidor recusa conclusão que possa sobrescrever silenciosamente uma edição manual.

### Erro

`POST /api/studio/executor/jobs/{job_id}/error`

```json
{ "workstation_id": "studio_pc_ID", "error_message": "Fonte não instalada" }
```

## Contrato declarativo `1.0`

O campo `instructions` nunca contém JavaScript, JSX, PowerShell, comandos ou código executável. O servidor rejeita chaves como `code`, `script`, `command`, `execute`, `shell` e equivalentes.

```json
{
  "contract_version": "1.0",
  "document": {
    "name": "Publicação de exemplo",
    "color_mode": "RGB",
    "dpi": 72
  },
  "artboards": [
    {
      "name": "01 - Capa",
      "role": "capa",
      "width": 1080,
      "height": 1350,
      "composition_model_id": "studio_ref_ID",
      "background": {
        "type": "gradient",
        "colors": ["#0D2742", "#1A6B91"],
        "angle": 90
      },
      "text_layers": [
        {
          "name": "Título",
          "content": "O texto principal",
          "font": "Poppins Bold",
          "font_postscript": "Poppins-Bold",
          "size": 76,
          "color": "#FFFFFF",
          "x": 90,
          "y": 170,
          "width": 900,
          "height": 420,
          "alignment": "left",
          "line_height": 88,
          "max_width": 900,
          "highlights": []
        }
      ],
      "graphic_elements": [
        { "type": "logo", "asset_id": "logo-principal", "x": 90, "y": 1130, "width": 220 }
      ],
      "photo_placeholders": [
        { "name": "Foto do médico", "x": 560, "y": 500, "width": 520, "height": 850, "mask": "rectangle" }
      ]
    },
    {
      "name": "02 - Desenvolvimento",
      "role": "desenvolvimento",
      "width": 1080,
      "height": 1350,
      "composition_model_id": "studio_ref_OUTRO_MODELO",
      "background": { "type": "solid", "color": "#F4F0E8" },
      "text_layers": [],
      "graphic_elements": [],
      "photo_placeholders": []
    }
  ]
}
```

Funções aceitas para `role`: `post_unico`, `capa`, `desenvolvimento`, `destaque`, `fechamento` e `outro`.

Cada prancheta pode apontar para uma referência visual diferente. Assim, capa, desenvolvimento, destaque e fechamento não são tratados como a mesma composição.

## Estados da fila

- `Aguardando geração`
- `Aguardando computador`
- `Gerando PSD`
- `PSD preparado`
- `Erro na geração`
- `Cancelado`

O status do PSD é independente do status editorial da publicação.

## Endpoints administrativos do sistema

Estes endpoints usam a sessão normal do Sistema LEME:

- `GET /api/studio/overview`
- `GET /api/studio/visual-identities`
- `GET /api/studio/visual-identities/{client_id}`
- `PUT /api/studio/visual-identities/{client_id}`
- `POST /api/studio/visual-identities/{identity_id}/references`
- `DELETE /api/studio/references/{reference_id}`
- `GET /api/studio/workstations`
- `POST /api/studio/workstations`
- `PATCH /api/studio/workstations/{workstation_id}`
- `GET /api/studio/jobs`
- `POST /api/studio/jobs`
- `POST /api/studio/jobs/retry`

## Ferramentas adicionadas ao MCP

- `search_calendar_publications`
- `list_visual_identities`
- `get_visual_identity`
- `list_visual_references`
- `list_studio_workstations`
- `enqueue_psd_jobs`
- `get_psd_job_status`
- `retry_psd_jobs`

As ferramentas usam IDs reais e não retornam senhas, tokens, contatos, dados financeiros ou credenciais das estações.
