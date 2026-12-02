const studioPsdEligible = post => ['post unico','carrossel'].includes(normalize(post?.formato || ''));
function renderStudioPsdSlot(post, compact=false) {
  const id=post?.registro_id||post?.id;
  if(!id||!studioPsdEligible(post)) return '';
  const slot=`<span data-studio-psd="${escapeAttr(id)}" data-studio-compact="${compact?'yes':'no'}">${compact?'':'<span class="studio-psd-placeholder">Consultando PSD…</span>'}</span>`;
  return compact?slot:`<label>Arquivo de pré-produção ${slot}</label>`;
}
let studioPsdPending=false;
async function refreshStudioPsdSlots(){
  if(studioPsdPending)return;
  const nodes=[...document.querySelectorAll('[data-studio-psd]')];
  if(!nodes.length)return;
  studioPsdPending=true;
  try{
    const ids=[...new Set(nodes.map(n=>n.dataset.studioPsd))];
    const files=new Map();
    for(let i=0;i<ids.length;i+=200){
      const response=await fetchApiJson('/api/studio/psd-status',{method:'POST',body:JSON.stringify({ids:ids.slice(i,i+200)})});
      for(const j of response.files||[])files.set(j.publication_id,j);
    }
    for(const node of document.querySelectorAll('[data-studio-psd]')){
      const id=node.dataset.studioPsd;
      if(!ids.includes(id))continue;
      const file=files.get(id),compact=node.dataset.studioCompact==='yes';
      const status=file?.status||'PSD não preparado';
      const download=status==='PSD disponível';
      const retry=['Arquivo expirado','Erro de upload','Erro na geração'].includes(status);
      const button=document.createElement('button');
      button.type='button';
      button.className=compact?'studio-psd-card-button':'studio-psd-download';
      button.title=download?'Baixar PSD':file?.error||status;
      button.setAttribute('aria-label',button.title);
      if(compact&&!download){node.replaceChildren();continue;}
      button.innerHTML=compact?'Ps ↓':`<span class="studio-psd-mark" aria-hidden="true">Ps</span><span><strong>${download?'Baixar PSD':escapeHtml(status)}</strong><small>${download?
        escapeHtml(`${file.artboards} prancheta(s) · ${(file.size/1048576).toLocaleString('pt-BR',{maximumFractionDigits:2})} MB · v${file.version} · ${new Date(file.created_at).toLocaleDateString('pt-BR')}`):
        escapeHtml([file?.error,retry?'Clique para regenerar':status==='PSD desatualizado'?'Gere uma nova versão pelo ChatGPT':''].filter(Boolean).join(' · '))}</small></span>${download?'<span aria-hidden="true">↓</span>':''}`;
      button.disabled=!download&&!retry;
      button.addEventListener('mousedown',e=>e.stopPropagation());
      button.addEventListener('dblclick',e=>e.stopPropagation());
      button.addEventListener('click',async e=>{
        e.stopPropagation();
        if(download){await downloadStudioPsd(id);return;}
        if(!window.confirm('Gerar uma nova versão com as instruções salvas?'))return;
        try{
          const result=await fetchApiJson(`/api/studio/publications/${encodeURIComponent(id)}/regenerate`,{method:'POST',body:'{}'});
          toast(result.count?'Nova versão na fila.':result.skipped?.[0]?.reason||'Nenhuma nova versão foi criada.');
        }catch(error){toast(error.message);}
        await refreshStudioPsdSlots();
      });
      node.replaceChildren(button);
    }
  }catch{
    for(const node of nodes)if(node.dataset.studioCompact==='no'&&node.querySelector('.studio-psd-placeholder'))node.textContent='Status do PSD indisponível';
  }finally{studioPsdPending=false;}
}
async function downloadStudioPsd(id,jobId){
  try{
    const {url}=await fetchApiJson(`/api/studio/publications/${encodeURIComponent(id)}/download`,{method:'POST',body:JSON.stringify({job_id:jobId})});
    const a=document.createElement('a');a.href=url;a.rel='noreferrer';document.body.append(a);a.click();a.remove();
  }catch(error){toast(error.message);await refreshStudioPsdSlots();}
}
async function copyStudioPsdPrompt(clientId,postId){
  const client=getCalendarClientById(clientId);
  const post=postId?getPosts().find(p=>String(p.registro_id||p.id)===postId):null;
  if(postId&&!post)return toast('Publicação não encontrada.');
  const url=getClientChatGPTProjectUrl(client);
  if(!url)return toast('Cadastre o projeto do ChatGPT nas informações do cliente.');
  let target;
  if(post)target={id:postId,titulo:post.titulo,tema:post.tema,formato:post.formato,data:post.data_publicacao,slides:post.quantidade_slides|| (normalize(post.formato)==='carrossel'?4:1),responsavel:post.responsavel_arte_id||post.responsavel_id||client?.responsavel_id||'',observacoes:post.observacoes};
  else{
    const ref=getClientCalendarMonthReference(), y=ref.getFullYear(),m=ref.getMonth();
    const inicio=window.prompt('Data inicial (AAAA-MM-DD)',formatDate(new Date(y,m,1)));
    if(!inicio)return;
    const fim=window.prompt('Data final (AAAA-MM-DD)',formatDate(new Date(y,m+1,0)));
    if(!fim)return;
    if(![inicio,fim].every(s=>/^\d{4}-\d{2}-\d{2}$/.test(s))||inicio>fim)return toast('Informe um período válido.');
    target={inicio,fim,status:'Em andamento'};
  }
  const prompt=`Gere PSDs de pré-produção pelo MCP LEME Calendários. Cliente: ${client?.nome_cliente||''} (ID ${clientId}), especialidade: ${client?.especialidade||''}. Escopo: ${JSON.stringify(target)}.
Use search_calendar_publications (eligible_only=true) para confirmar o escopo. Considere somente post único/carrossel e preserve o status editorial. Consulte get_visual_identity, get_editorial_identity e list_visual_references (com prévias autorizadas) e o contexto deste projeto. Crie textos e composições diferentes por função de slide. Use fontes PostScript cadastradas, mantenha textos editáveis, deixe espaços para fotos e verifique medidas e quantidade de pranchetas. Envie o contrato declarativo pela ferramenta enqueue_psd_jobs, sem código, e reporte os IDs e demandas não enfileiradas. Não conclua nem publique artes, não envie ao Drive e não inclua dados de pacientes.`;
  if(!await copyTextToClipboard(prompt)) return toast('Não consegui copiar o prompt.');
  window.open(url,'_blank','noopener,noreferrer');
  toast('Prompt copiado. Cole no projeto do cliente.');
}
const studioEditorialFields={tom_de_voz:'Tom de voz',estilo:'Estilo de escrita',linguagem:'Linguagem',legendas_aprovadas:'Legendas aprovadas',carrosseis_aprovados:'Carrosséis aprovados',titulos:'Títulos',ganchos:'Ganchos',texto_por_slide:'Texto por slide',estruturas:'Estruturas',ctas:'CTAs',temas:'Temas abordados',correcoes:'Correções',evitar:'Expressões a evitar',aprendizados:'Aprendizados',prompts:'Prompts'};
async function toggleStudioReferenceApproval(id,approved){
  if(approved&&!window.confirm('Confirma que esta referência pode ser consultada pelo ChatGPT e não contém dados identificáveis de pacientes?'))return;
  try{
    await fetchApiJson('/api/studio/references/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({mcp_approved:approved})});
    const ref=state.modal?.identity?.references?.find(r=>r.id===id);
    if(ref){ref.mcp_approved=approved;render({skipAutoSync:true});}
  }catch(error){toast(error.message);}
}
setInterval(()=>{if(document.visibilityState==='visible'&&document.querySelector('[data-studio-psd]'))refreshStudioPsdSlots();},15000);
async function openStudioEditorial(id){
  if(!id)return toast('Selecione um cliente.');
  try{
    const {identity}=await fetchApiJson('/api/studio/editorial/'+encodeURIComponent(id));
    state.modal={type:'studio-editorial',clientId:id,identity};render({skipAutoSync:true});
  }catch(error){toast(error.message);}
}
function renderStudioEditorialModal(){
  return `<div class="modal-backdrop" onclick="handleModalBackdropClick(event)"><div class="modal studio-identity-modal"><div class="modal-header"><h2>Identidade editorial · ${escapeHtml(studioClientName(state.modal.clientId))}</h2><button class="close" onclick="closeModal()">×</button></div><p>Não inclua dados de pacientes. Use exemplos autorizados.</p><div class="form-grid">${Object.entries(studioEditorialFields).map(([k,label])=>`<label>${label}<textarea class="textarea" id="studio_ed_${k}" maxlength="12000" rows="3">${escapeHtml(state.modal.identity[k])}</textarea></label>`).join('')}</div><div class="modal-actions"><button class="btn" onclick="saveStudioEditorial()">Salvar identidade editorial</button></div></div></div>`;
}
async function saveStudioEditorial(){
  try{
    await fetchApiJson('/api/studio/editorial/'+encodeURIComponent(state.modal.clientId),{method:'PUT',body:JSON.stringify({identity:Object.fromEntries(Object.keys(studioEditorialFields).map(k=>[k,val('studio_ed_'+k)]))})});
    closeModal();toast('Identidade editorial salva.');
  }catch(error){toast(error.message);}
}
