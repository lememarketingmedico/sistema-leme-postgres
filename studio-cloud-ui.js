const studioPsdEligible = post => ['post unico','carrossel'].includes(normalize(post?.formato || ''));
function buildStudioProductionPrompt(post){
  const client=getCalendarClientById(post.cliente_id);
  const brief={cliente:client?.nome_cliente,cliente_id:post.cliente_id,publicacao_id:post.registro_id||post.id,
    especialidade:client?.especialidade,titulo:post.titulo,tema:post.tema,formato:post.formato,data:formatDate(post.data_publicacao),
    pranchetas:normalize(post.formato)==='carrossel'?Number(post.quantidade_slides||post.slide_count||4):1,observacoes:post.observacoes};
  return 'Prepare o PSD editável desta publicação com o MCP LEME Calendários. Use o histórico deste projeto para escrever os textos. Consulte o calendário e list_visual_references para escolher o modelo aprovado que mais combina com o assunto, pela descrição de cada um (when_to_use), variando em relação às últimas publicações (recent_use). Use o ID do modelo em composition_model_id e envie somente os nomes exatos e os novos conteúdos das camadas; preserve a geometria. Se faltarem fontes, informe os nomes, sem substituí-las. Envie pelo enqueue_psd_jobs se o modelo estiver pronto. Confira get_psd_job_status, não altere o status editorial nem crie uma publicação.\n\n'+JSON.stringify(brief,null,2);
}
function renderStudioFontLibrary(modal){
  if(!modal?.sharedFonts)return escapeHtml(modal?.fontsMessage||'Carregando fontes…');
  if(!modal.sharedFonts.length)return '<p>A biblioteca ainda não tem fontes. Use a opção de envio abaixo.</p>';
  return `<label>Buscar fonte<input class="input" type="search" placeholder="Ex.: Poppins" oninput="filterStudioFontLibrary(this.value)"></label>
    <div class="studio-font-options">${modal.sharedFonts.map(f=>`<label data-studio-font-option class="studio-reference-consent"><input type="checkbox" data-studio-font-choice value="${escapeAttr(f.postscript)}" ${f.selected?'checked':''}> ${escapeHtml(f.postscript)}</label>`).join('')}</div>
    <button class="btn secondary" onclick="saveStudioFontSelection(this)">Salvar seleção</button>`;
}
function filterStudioFontLibrary(search){
  const term=search.trim().toLowerCase();
  for(const el of document.querySelectorAll('[data-studio-font-option]'))el.hidden=!el.textContent.toLowerCase().includes(term);
}
async function saveStudioFontSelection(button){
  const modal=state.modal;
  if(modal?.type!=='studio-identity'||button.disabled)return;
  const postscript_names=[...document.querySelectorAll('[data-studio-font-choice]:checked')].map(input=>input.value);
  if(postscript_names.length>30)return toast('Selecione até 30 fontes para este cliente.');
  button.disabled=true;
  try{
    await fetchApiJson(`/api/studio/client-fonts/${encodeURIComponent(modal.clientId)}`,{method:'PUT',body:JSON.stringify({postscript_names})});
    modal.sharedFonts=modal.sharedFonts.map(f=>({...f,selected:postscript_names.includes(f.postscript)}));
    toast('Fontes do cliente atualizadas.');
  }catch(e){toast(e.message);}
  finally{button.disabled=false;}
}
async function loadStudioClientFonts(){
  const modal=state.modal, target=document.getElementById('studio-installed-fonts');
  if(modal?.type!=='studio-identity'||!target)return;
  try{
    const data=await fetchApiJson(`/api/studio/client-fonts/${encodeURIComponent(modal.clientId)}`);
    modal.sharedFonts=data.fonts;
  }catch(e){modal.fontsMessage=e.message;}
  if(state.modal===modal){const current=document.getElementById('studio-installed-fonts');if(current)current.innerHTML=renderStudioFontLibrary(modal);}
}
async function uploadStudioClientFonts(button){
  const modal=state.modal,input=document.getElementById('studio-font-files'), license=document.getElementById('studio-font-license');
  const files=Array.from(input?.files||[]);
  if(!modal?.clientId||button.disabled)return;
  if(!files.length||files.length>6||files.some(f=>f.size>2097152||!/\.(otf|ttf)$/i.test(f.name)))return toast('Selecione de 1 a 6 fontes OTF/TTF de até 2 MB cada.');
  if(!license?.checked)return toast('Confirme a autorização de uso das fontes no servidor.');
  button.disabled=true;
  try{
    const encoded=await Promise.all(files.map(file=>new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve({data:String(reader.result).split(',')[1]});
      reader.onerror=()=>reject(new Error('Não foi possível ler '+file.name));
      reader.readAsDataURL(file);
    })));
    const result=await fetchApiJson(`/api/studio/client-fonts/${encodeURIComponent(modal.clientId)}`,{method:'POST',body:JSON.stringify({licensed:true,files:encoded})});
    toast(`${result.fonts.length} fonte(s) salva(s). Não precisa fazer deploy para usá-las.`);
    if(state.modal===modal){input.value='';await loadStudioClientFonts();}
  }catch(e){toast(e.message);}
  finally{button.disabled=false;}
}
const studioPsdIcon = '<img class="studio-psd-icon" src="/assets/studio-photoshop.png" width="24" height="24" alt="">';
const studioDownloadIcon = '<svg class="studio-download-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/></svg>';
function renderStudioPsdSlot(post) {
  const id=post?.registro_id||post?.id;
  return id&&studioPsdEligible(post)?`<span hidden data-studio-psd="${escapeAttr(id)}"></span>`:'';
}
let studioPsdPending=false,studioPsdRefreshAgain=false;
async function refreshStudioPsdSlots(){
  if(studioPsdPending){studioPsdRefreshAgain=true;return;}
  const nodes=[...document.querySelectorAll('[data-studio-psd]')];
  if(!nodes.length)return;
  studioPsdPending=true;
  try{
    const ids=[...new Set(nodes.map(n=>n.dataset.studioPsd))];
    const requested=new Set(ids), files=new Map();
    for(let i=0;i<ids.length;i+=200){
      const response=await fetchApiJson('/api/studio/psd-status',{method:'POST',body:JSON.stringify({ids:ids.slice(i,i+200)})});
      for(const j of response.files||[]) if(['PSD disponível','PSD excluído'].includes(j.status))files.set(j.publication_id,j);
    }
    for(const node of document.querySelectorAll('[data-studio-psd]')){
      const id=node.dataset.studioPsd;
      if(!requested.has(id))continue;
      const file=files.get(id);
      if(!file){node.hidden=true;node.replaceChildren();delete node.dataset.studioRenderedJob;continue;}
      const renderedKey=file.id+':'+file.status;
      if(node.dataset.studioRenderedJob===renderedKey&&node.firstChild)continue;
      const button=document.createElement('button');
      button.type='button';
      const deleted=file.status==='PSD excluído';
      const label=deleted?'Gerar novo PSD':'Baixar PSD';
      button.className='studio-psd-download';
      button.title=label;
      button.setAttribute('aria-label',label);
      button.innerHTML=`${studioPsdIcon}<strong>${label}</strong>${deleted?'':studioDownloadIcon}`;
      button.addEventListener('mousedown',e=>e.stopPropagation());
      button.addEventListener('dblclick',e=>e.stopPropagation());
      button.addEventListener('click',async e=>{
        e.stopPropagation();
        if(deleted){await regenerateDeletedStudioPsd(button,id,file.id);return;}
        if(button.disabled)return;
        button.disabled=true;
        try{await downloadStudioPsd(id,file.id);}
        finally{button.disabled=false;}
      });
      if(file.can_delete&&!deleted){
        const actions=document.createElement('span');
        actions.className='studio-psd-editor-actions';
        actions.innerHTML=studioPsdOptions(file);
        actions.prepend(button);
        actions.addEventListener('contextmenu',e=>openStudioPsdOptions(e,actions.querySelector('.studio-psd-menu')));
        node.replaceChildren(actions);
      }else node.replaceChildren(button);
      node.dataset.studioRenderedJob=renderedKey;
      node.hidden=false;
    }
  }catch(error){
    for(const node of document.querySelectorAll('[data-studio-psd]')){
      if(node.dataset.studioRenderedJob)continue;
      node.hidden=false;node.textContent='Não foi possível consultar o PSD. '+String(error.message||'');
    }
  }finally{studioPsdPending=false;if(studioPsdRefreshAgain){studioPsdRefreshAgain=false;queueMicrotask(refreshStudioPsdSlots);}}
}
async function downloadStudioPsd(id,jobId){
  try{
    const response=await fetch(`/api/studio/publications/${encodeURIComponent(id)}/download`,{method:'POST',
      headers:authHeaders({'Content-Type':'application/json',Accept:'image/vnd.adobe.photoshop'}),body:JSON.stringify({job_id:jobId})});
    if(await handleAuthResponse(response))throw Error('Sessão expirada.');
    if(!response.ok)throw Error((await response.json().catch(()=>null))?.error||'Não foi possível baixar o PSD.');
    if(!response.headers.get('Content-Type')?.startsWith('image/vnd.adobe.photoshop'))throw Error('A resposta não contém um arquivo PSD.');
    const name=response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const blob=await response.blob(),url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=name?decodeURIComponent(name):'publicacao.psd';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(error){toast(error.message);await refreshStudioPsdSlots();}
}
async function deleteStudioPsd(button,id,jobId,version){
 if(button.disabled||!window.confirm(`Excluir definitivamente o PSD v${Number(version)}? A publicação e as outras versões serão mantidas.`))return;
 button.disabled=true;
 try{
  await fetchApiJson(`/api/studio/publications/${encodeURIComponent(id)}/psds/${encodeURIComponent(jobId)}`,{method:'DELETE'});
  toast('PSD excluído. A publicação foi mantida.');
  if(button.closest('.studio-archive-list'))await loadStudioArchive();
  await refreshStudioPsdSlots();
 }catch(error){toast(error.message);}
 finally{button.disabled=false;}
}
async function regenerateDeletedStudioPsd(button,id,jobId){
 if(button.disabled)return;
 button.disabled=true;
 try{
  await fetchApiJson(`/api/studio/publications/${encodeURIComponent(id)}/regenerate`,{method:'POST',body:JSON.stringify({job_id:jobId})});
  toast('Nova geração adicionada à fila.');
  if(button.closest('.studio-archive-list'))await loadStudioArchive();
  await refreshStudioPsdSlots();
 }catch(error){toast(error.message);}
 finally{button.disabled=false;}
}
function studioArchivePsdAction(job,regenerate=false){
 return `<button type="button" class="btn small secondary${regenerate?'':' studio-psd-delete'}"
   data-publication="${escapeAttr(job.publication_id)}" data-job="${escapeAttr(job.id)}" data-version="${Number(job.version)}"
   onclick="${regenerate?'regenerateDeletedStudioPsd':'deleteStudioPsd'}(this,this.dataset.publication,this.dataset.job,this.dataset.version)">${regenerate?'Gerar novo PSD':'Excluir PSD'}</button>`;
}
function studioPsdOptions(job){
 return `<details class="studio-psd-menu"><summary class="btn small secondary" aria-label="Opções do PSD" title="Opções do PSD">⋯</summary>
 <span class="studio-psd-menu-panel">${studioArchivePsdAction(job)}</span></details>`;
}
function openStudioPsdOptions(event,menu){
 if(!menu)return;
 event.preventDefault();event.stopPropagation();
 for(const other of document.querySelectorAll('.studio-psd-menu[open]'))if(other!==menu)other.open=false;
 menu.open=true;menu.querySelector('summary')?.focus({preventScroll:true});
}
document.addEventListener?.('click',event=>{
 for(const menu of document.querySelectorAll('.studio-psd-menu[open]'))if(!menu.contains(event.target))menu.open=false;
});
document.addEventListener?.('keydown',event=>{
 if(event.key!=='Escape')return;
 const menu=event.target.closest?.('.studio-psd-menu[open]');
 if(menu){event.preventDefault();event.stopPropagation();menu.open=false;menu.querySelector('summary')?.focus();}
},true);
async function toggleStudioReferenceApproval(id,approved){
  if(approved&&!window.confirm('Confirma que esta referência pode ser consultada pelo ChatGPT e não contém dados identificáveis de pacientes?'))return;
  try{
    await fetchApiJson('/api/studio/references/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({mcp_approved:approved})});
    const ref=state.modal?.identity?.references?.find(r=>r.id===id);
    if(ref){ref.mcp_approved=approved;render({skipAutoSync:true});}
  }catch(error){toast(error.message);}
}
setInterval(()=>{if(document.visibilityState==='visible'&&document.querySelector('[data-studio-psd]'))refreshStudioPsdSlots();},15000);

function studioArchiveMonth(){
 const now=new Date();return state.studio.archiveMonth||now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');
}
function studioArchiveParams(client){
 const p=new URLSearchParams({month:studioArchiveMonth()});
 if(client)p.set('client_id',client);
 if(state.studio.archiveResponsible)p.set('responsible_id',state.studio.archiveResponsible);
 return p;
}
async function loadStudioArchive(redraw=true){
 const s=state.studio,seq=(s.archiveSeq||0)+1;s.archiveSeq=seq;s.archiveLoading=true;s.archiveError='';
 if(redraw)render({skipAutoSync:true});
 try{const data=await fetchApiJson('/api/studio/archive?'+studioArchiveParams());if(s.archiveSeq===seq)s.archivePublications=data.publications||[];}
 catch(e){if(s.archiveSeq===seq){s.archivePublications=[];s.archiveError=e.message;}}
 finally{if(s.archiveSeq===seq){s.archiveLoading=false;if(redraw)render({skipAutoSync:true});}}
}
function changeStudioArchiveMonth(value){if(/^20\d{2}-\d{2}$/.test(value)){state.studio.archiveMonth=value;loadStudioArchive();}}
function selectStudioArchiveClient(id){state.studio.archiveClient=id;state.studio.archiveView='ready';render({skipAutoSync:true});}
function selectStudioArchiveView(view){state.studio.archiveView=view;render({skipAutoSync:true});}
function selectStudioArchiveResponsible(id){state.studio.archiveResponsible=id;loadStudioArchive();}
function renderStudioArchive(){
 const s=state.studio,groups=new Map();
 for(const p of s.archivePublications||[]){const j=p.latest;if(!groups.has(j.client_id))groups.set(j.client_id,[]);groups.get(j.client_id).push(p);}
 const clients=[...groups.entries()].sort((a,b)=>a[1][0].latest.client_name.localeCompare(b[1][0].latest.client_name,'pt-BR'));
 const byResponsible=new Map();
 for(const [id,ps] of clients){
  const j=ps[0].latest,key=j.responsible_id||'';
  if(!byResponsible.has(key))byResponsible.set(key,{name:j.responsible_name||'Sem responsável cadastrado',options:[]});
  byResponsible.get(key).options.push([id,j.client_name]);
 }
 const client=groups.has(s.archiveClient)?s.archiveClient:(clients.find(([,ps])=>ps.some(p=>p.ready))||clients[0])?.[0];
 const pubs=groups.get(client)||[],ready=pubs.filter(p=>p.ready),pending=pubs.filter(p=>!p.ready);
 const view=s.archiveView||(ready.length?'ready':'pending'),shown=view==='pending'?pending:ready;
 const header=`<header class="studio-archive-head"><div><h2>Arquivos do mês</h2><p>Escolha um cliente para baixar um PSD ou o mês em ZIP.</p></div>
  <button class="btn small secondary" onclick="loadStudioArchive()">Atualizar</button></header>
  <div class="studio-archive-controls">
    <label>Cliente<select class="select" onchange="selectStudioArchiveClient(this.value)" ${clients.length?'':'disabled'}>
      ${clients.length?[...byResponsible.values()].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(group=>`<optgroup label="${escapeAttr(group.name)}">${group.options.map(([id,name])=>`<option value="${escapeAttr(id)}" ${id===client?'selected':''}>${escapeHtml(name)}</option>`).join('')}</optgroup>`).join(''):'<option>Nenhum cliente no período</option>'}</select></label>
    <label>Mês<input class="input" type="month" value="${escapeAttr(studioArchiveMonth())}" onchange="changeStudioArchiveMonth(this.value)"></label>
    <label>Responsável do cliente<select class="select" onchange="selectStudioArchiveResponsible(this.value)">${studioOptions(getCollaborators(),s.archiveResponsible,'id','nome','Todos')}</select></label>
    <button class="btn studio-archive-zip" onclick="downloadStudioMonthZip(this,'${escapeAttr(client||'')}')" ${ready.length&&!s.archiveLoading?'':'disabled'}>${studioDownloadIcon} Baixar ZIP do mês</button>
  </div>`;
 if(s.archiveLoading)return header+'<div class="empty" role="status">Carregando arquivos…</div>';
 if(s.archiveError)return header+'<div class="empty" role="alert">'+escapeHtml(s.archiveError)+'</div>';
 if(!pubs.length)return header+'<div class="empty">Nenhum PSD ou publicação elegível neste período.</div>';
 const chip=(id,label,count)=>`<button type="button" class="studio-archive-chip" aria-pressed="${view===id}" onclick="selectStudioArchiveView('${id}')">${label} <span>${count}</span></button>`;
 return header+`<div class="studio-archive-tabs">${chip('ready','Disponíveis',ready.length)}${chip('pending','Pendentes',pending.length)}</div>
  ${shown.length?`<div class="studio-archive-list" role="list">${shown.map(({latest,ready,versions})=>{
   const j=ready||latest;
   const history=versions.length&&(versions.length>1||!ready)?`<details class="studio-archive-history"><summary>Histórico (${versions.length})</summary>
    ${versions.map(v=>`<div class="studio-psd-history-version" ${v.can_delete&&v.id!==j.id?'oncontextmenu="openStudioPsdOptions(event,this.querySelector(\'.studio-psd-menu\'))"':''}>v${Number(v.version)} · ${escapeHtml(v.status)} ${escapeHtml(v.error||'')}
     ${['Erro na geração','Erro de upload','Arquivo expirado'].includes(v.status)?`<button class="btn small secondary" onclick="retryStudioJob('${escapeAttr(v.id)}')">Reprocessar</button>`:''}
     ${v.can_delete&&v.id!==j.id?studioPsdOptions(v):''}
     ${v.status==='PSD excluído'&&v.id===latest.id&&v.id!==j.id?studioArchivePsdAction(v,true):''}</div>`).join('')}</details>`:'';
   return `<article class="studio-archive-row" role="listitem" ${j.can_delete?'oncontextmenu="openStudioPsdOptions(event,this.querySelector(\'.studio-archive-actions > .studio-psd-menu\'))"':''}>
     <time datetime="${escapeAttr(j.publication_date)}">${escapeHtml(brDate(j.publication_date).slice(0,5))}</time>
     <div class="studio-archive-title"><strong>${escapeHtml(j.title)}</strong><small>${escapeHtml(j.format||'')} · ${escapeHtml(j.responsible_name||'Sem responsável')}</small>${history}</div>
     <div class="studio-archive-status"><span class="studio-status ${ready?'is-success':studioStatusClass(j.status)}">${ready?'Pronto':escapeHtml(j.status)}</span>${j.version?`<small>v${Number(j.version)}</small>`:''}</div>
     <div class="studio-archive-actions">
     ${ready?`<button class="btn small secondary studio-archive-download" onclick="downloadStudioPsd('${escapeAttr(j.publication_id)}','${escapeAttr(j.id)}')">${studioDownloadIcon} Baixar PSD</button>`:''}
     ${j.can_delete?studioPsdOptions(j):''}
     ${j.status==='PSD excluído'?studioArchivePsdAction(j,true):''}</div>
    </article>`;
  }).join('')}</div>`:`<div class="empty">${view==='pending'?'Nenhuma publicação pendente.':'Nenhum PSD disponível para este cliente no mês.'}</div>`}`;
}
async function downloadStudioMonthZip(button,client){
 if(button.disabled)return;button.disabled=true;
 try{
  const response=await fetch('/api/studio/archive/zip?'+studioArchiveParams(client),{headers:authHeaders()});
  if(!response.ok){let error;try{error=await response.json();}catch{}throw Error(error?.error||'Não foi possível baixar o ZIP.');}
  const blob=await response.blob();const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=(studioClientName(client)||'Cliente')+' - '+studioArchiveMonth()+'.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){toast(e.message);}finally{button.disabled=false;}
}

function renderStudioTemplateImport(identity){
 const refs=(identity.references||[]).filter(r=>r.mime_type==='application/json');
 const categories=['Post único','Carrossel','Capa de carrossel','Slide de desenvolvimento','Slide de destaque','Slide de fechamento'];
 return `<section class="studio-reference-section studio-template-main">
 <h3>Importar modelo JSON</h3><p>Selecione o formato e o arquivo gerado no ChatGPT. Não é preciso cadastrar cores, tamanhos ou posições manualmente.</p>
 <div class="form-grid"><label>Formato<select class="select" id="studio_template_category">${categories.map(c=>`<option>${escapeHtml(c)}</option>`).join('')}</select></label>
 <label>Arquivo JSON<input class="input" id="studio_template_file" type="file" accept=".json,application/json"></label>
 <div class="full"><label class="studio-reference-consent"><input id="studio_template_approve" type="checkbox"> Autorizo o uso do modelo pelo ChatGPT e confirmo que não contém dados identificáveis de pacientes.</label></div>
 <div class="full"><button class="btn" onclick="importStudioTemplate(this)">Importar JSON</button></div></div>
 <h3>Modelos cadastrados</h3>
 ${refs.length?categories.map(category=>{const list=refs.filter(r=>r.category===category);return list.length?`<h4>${escapeHtml(category)}</h4><div class="studio-reference-list">${list.map(r=>`<article><div><strong>${escapeHtml(r.name)}</strong>${r.description?`<small>Quando usar: ${escapeHtml(r.description)}</small>`:''}<small>${r.mcp_approved?(r.ready?'Pronto para geração':'Ativo · conferir fontes'):'Privado'} · ${r.composition_metadata?.layout_template?.artboards?.length||1} prancheta(s)</small>${(r.required_fonts||[]).map(f=>`<small>${escapeHtml(f.postscript)} — ${({linked:'vinculada',bundled:'incluída no gerador',unlinked:'vincular da biblioteca',missing:'enviar à biblioteca'})[f.status]||'verificar'}</small>`).join('')}</div><div>${r.preview_available?`<button class="btn small secondary" onclick="openStudioReference('${escapeAttr(r.id)}','preview')">Ver modelo</button>`:''}<button class="btn small secondary" onclick="openStudioReference('${escapeAttr(r.id)}','file')">Baixar JSON</button><button class="btn small secondary" onclick="toggleStudioReferenceApproval('${escapeAttr(r.id)}',${!r.mcp_approved})">${r.mcp_approved?'Desativar':'Ativar'}</button><button class="btn small secondary" onclick="deleteStudioReference('${escapeAttr(r.id)}')">Excluir</button></div></article>`).join('')}</div>`:'';}).join(''):'<div class="empty">Nenhum modelo JSON cadastrado.</div>'}
 </section>`;
}
function openStudioPngEditor(clientId){
 if(!clientId)return toast('Selecione um cliente.');
 state.modal={type:'studio-identity',section:'png',clientId};
 render({skipAutoSync:true});
 const section=document.getElementById('studio-png-assets');
 if(section)loadStudioPngAssets(section);
}
function renderStudioPngAssets(){
 return `<section id="studio-png-assets" class="studio-reference-section studio-template-main">
 <h3>Enviar um PNG reutilizável</h3>
 <p>Envie logos, etiquetas e assinaturas em PNG com transparência. Em <code>image_layers</code> do JSON, use a chave em <code>asset_key</code> e informe posição e tamanho.</p>
 <div class="form-grid">
 <label>Chave no JSON<input class="input" id="studio_png_key" maxlength="64" placeholder="ex.: gabriel-perfil"></label>
 <label>Arquivo PNG<input class="input" id="studio_png_file" type="file" accept=".png,image/png"></label>
 <div class="full"><label class="studio-reference-consent"><input type="checkbox" id="studio_png_replace"> Substituir imagem com a mesma chave (use uma nova chave se houver gerações na fila)</label></div>
 <div class="full"><button type="button" class="btn" onclick="saveStudioPngAsset(this)">Salvar PNG</button></div>
 </div>
 <h3>Elementos cadastrados</h3><div id="studio-png-assets-list" aria-live="polite"></div></section>`;
}
function showStudioPngAssets(node,assets){
 node.className='studio-reference-list';
 node.innerHTML=assets.length?assets.map(a=>`<article><div><strong>${escapeHtml(a.key)}</strong><small>${escapeHtml(a.file_name)} · ${Number(a.width)} × ${Number(a.height)} px</small></div></article>`).join(''):'<p>Nenhum elemento PNG cadastrado.</p>';
}
async function loadStudioPngAssets(section){
 const client=state.modal?.clientId,node=section.querySelector('#studio-png-assets-list');
 if(!client||!node||!section.isConnected)return;
 node.textContent='Carregando…';
 try{
  const data=await fetchApiJson('/api/studio/client-pngs/'+encodeURIComponent(client));
  if(section.isConnected)showStudioPngAssets(node,data.assets||[]);
 }catch(e){if(section.isConnected)node.textContent=e.message;}
}
async function saveStudioPngAsset(button){
 const section=button.closest('#studio-png-assets'),client=state.modal?.clientId;
 const input=section.querySelector('#studio_png_file'),keyInput=section.querySelector('#studio_png_key');
 const key=keyInput.value.trim(),file=input.files?.[0],replace=section.querySelector('#studio_png_replace');
 if(!client||button.disabled)return;
 if(!key)return toast('Informe a chave que será usada no JSON.');
 if(!file||!/\.png$/i.test(file.name)||file.size>2*1024*1024)return toast('Selecione um PNG de até 2 MB.');
 button.disabled=true;
 try{
  const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Não foi possível ler o PNG.'));reader.readAsDataURL(file);});
  const result=await fetchApiJson('/api/studio/client-pngs/'+encodeURIComponent(client),{method:'POST',body:JSON.stringify({key,file_name:file.name,data,replace:replace.checked})});
  if(section.isConnected){showStudioPngAssets(section.querySelector('#studio-png-assets-list'),result.assets||[]);input.value='';keyInput.value='';replace.checked=false;}
  toast('Elemento PNG salvo.');
 }catch(e){toast(e.message);}finally{button.disabled=false;}
}
async function importStudioTemplate(button){
 const modal=state.modal,file=document.getElementById('studio_template_file')?.files?.[0];
 if(!modal?.clientId||button.disabled)return;
 if(!file||file.size>512*1024||!/\.json$/i.test(file.name))return toast('Selecione um arquivo JSON de até 512 KB.');
 if(!document.getElementById('studio_template_approve')?.checked)return toast('Confirme a autorização do modelo.');
 button.disabled=true;
 try{
  let model;try{model=JSON.parse((await file.text()).replace(/^\uFEFF/,''));}catch{throw Error('O arquivo não é um JSON válido.');}
  const data=await fetchApiJson('/api/studio/templates/'+encodeURIComponent(modal.clientId),{method:'POST',body:JSON.stringify({category:val('studio_template_category'),file_name:file.name,model,approved:true})});
  modal.identity=data.identity;state.studio.loaded=false;
  if(state.modal===modal){render({skipAutoSync:true});loadStudioClientFonts();}
  toast(data.missing_fonts?.length?'Modelo salvo. Confira as pendências de fonte: '+data.missing_fonts.join(', '):'Modelo importado e pronto para geração.');
 }catch(e){toast(e.message);}finally{button.disabled=false;}
}
