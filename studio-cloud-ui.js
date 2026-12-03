const studioPsdEligible = post => ['post unico','carrossel'].includes(normalize(post?.formato || ''));
function buildStudioProductionPrompt(post){
  const client=getCalendarClientById(post.cliente_id);
  const brief={cliente:client?.nome_cliente,cliente_id:post.cliente_id,publicacao_id:post.registro_id||post.id,
    especialidade:client?.especialidade,titulo:post.titulo,tema:post.tema,formato:post.formato,data:formatDate(post.data_publicacao),
    pranchetas:normalize(post.formato)==='carrossel'?Number(post.quantidade_slides||post.slide_count||4):1,observacoes:post.observacoes};
  return 'Prepare o PSD editável desta publicação com o MCP LEME Calendários. Use o histórico deste projeto para escrever os textos. Consulte o calendário e list_visual_references para escolher um modelo JSON aprovado e compatível. Use o ID do modelo em composition_model_id e envie somente os nomes exatos e os novos conteúdos das camadas; preserve a geometria. Se faltarem fontes, informe os nomes, sem substituí-las. Envie pelo enqueue_psd_jobs se o modelo estiver pronto. Confira get_psd_job_status, não altere o status editorial nem crie uma publicação.\n\n'+JSON.stringify(brief,null,2);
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
      for(const j of response.files||[]) if(j.status==='PSD disponível')files.set(j.publication_id,j);
    }
    for(const node of document.querySelectorAll('[data-studio-psd]')){
      const id=node.dataset.studioPsd;
      if(!requested.has(id))continue;
      const file=files.get(id);
      if(!file){node.hidden=true;node.replaceChildren();delete node.dataset.studioRenderedJob;continue;}
      if(node.dataset.studioRenderedJob===file.id&&node.firstChild)continue;
      const button=document.createElement('button');
      button.type='button';
      button.className='studio-psd-download';
      button.title='Baixar PSD';
      button.setAttribute('aria-label','Baixar PSD');
      button.innerHTML=`${studioPsdIcon}<strong>Baixar PSD</strong>${studioDownloadIcon}`;
      button.addEventListener('mousedown',e=>e.stopPropagation());
      button.addEventListener('dblclick',e=>e.stopPropagation());
      button.addEventListener('click',async e=>{
        e.stopPropagation();
        if(button.disabled)return;
        button.disabled=true;
        try{await downloadStudioPsd(id,file.id);}
        finally{button.disabled=false;}
      });
      node.replaceChildren(button);
      node.dataset.studioRenderedJob=file.id;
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
 if(client||state.studio.filters?.client_id)p.set('client_id',client||state.studio.filters.client_id);
 if(state.studio.filters?.responsible_id)p.set('responsible_id',state.studio.filters.responsible_id);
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
function renderStudioArchive(){
 const s=state.studio,groups=new Map();
 for(const p of s.archivePublications||[]){const j=p.latest;if(!groups.has(j.client_id))groups.set(j.client_id,[]);groups.get(j.client_id).push(p);}
 const header='<div class="studio-filter-actions"><label>Mês dos PSDs <input class="input" type="month" value="'+escapeAttr(studioArchiveMonth())+'" onchange="changeStudioArchiveMonth(this.value)"></label><button class="btn secondary" onclick="loadStudioArchive()">Atualizar arquivos</button></div><p>Organizado por cliente e dia. O ZIP inclui a última versão válida de cada publicação do mês, respeitando o responsável selecionado.</p>';
 if(s.archiveLoading)return header+'<div class="empty">Carregando arquivos…</div>';
 if(s.archiveError)return header+'<div class="empty">'+escapeHtml(s.archiveError)+'</div>';
 return header+([...groups].map(([client,pubs])=>{
  const ready=pubs.filter(p=>p.ready), first=pubs[0].latest;
  const days=new Map();for(const p of pubs){const d=p.latest.publication_date;if(!days.has(d))days.set(d,[]);days.get(d).push(p);}
  return `<article class="card" style="margin-top:12px"><div class="studio-card-head"><div><h3>📁 ${escapeHtml(first.client_name)}</h3><p>${ready.length} PSD(s) disponíveis · ${pubs.length-ready.length} pendente(s) · ${escapeHtml(studioArchiveMonth())}</p></div>
   ${ready.length?`<button class="btn" onclick="downloadStudioMonthZip(this,'${escapeAttr(client)}')">${studioPsdIcon} Baixar mês (.zip)</button>`:''}</div>
   ${[...days].map(([day,items])=>`<details open><summary>📁 ${escapeHtml(brDate(day))} · ${items.length} publicação(ões)</summary>${items.map(p=>{
    const j=p.ready||p.latest,latest=p.latest;
    return `<div style="padding:12px;border-bottom:1px solid var(--border, #304050)"><div class="studio-card-head"><div><strong>${escapeHtml(j.title)}</strong><p>${escapeHtml(j.responsible_name||'Sem responsável')} · ${escapeHtml(j.format||'')}${j.artboards?' · '+Number(j.artboards)+' prancheta(s)':''}${j.version?' · v'+Number(j.version):''} · ${escapeHtml(j.status)}</p></div>
    ${p.ready?`<button class="btn small studio-psd-download" onclick="downloadStudioPsd('${escapeAttr(j.publication_id)}','${escapeAttr(j.id)}')">${studioPsdIcon} Baixar PSD</button>`:''}</div>
    ${latest.id!==j.id?`<small>Última tentativa: v${latest.version} · ${escapeHtml(latest.status)}</small>`:''}
    ${p.versions.length&&(p.versions.length>1||!p.ready)?`<details><summary>Histórico (${p.versions.length})</summary>${p.versions.map(v=>`<p>v${v.version} · ${escapeHtml(v.status)} ${escapeHtml(v.error||'')} ${['Erro na geração','Erro de upload','Arquivo expirado'].includes(v.status)?`<button class="btn small secondary" onclick="retryStudioJob('${escapeAttr(v.id)}')">Reprocessar</button>`:''}</p>`).join('')}</details>`:''}</div>`;
   }).join('')}</details>`).join('')}</article>`;
 }).join('')||'<div class="empty">Nenhum arquivo ou tentativa para este mês.</div>');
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
 ${refs.length?categories.map(category=>{const list=refs.filter(r=>r.category===category);return list.length?`<h4>${escapeHtml(category)}</h4><div class="studio-reference-list">${list.map(r=>`<article><div><strong>${escapeHtml(r.name)}</strong><small>${r.mcp_approved?(r.ready?'Pronto para geração':'Ativo · conferir fontes'):'Privado'} · ${r.composition_metadata?.layout_template?.artboards?.length||1} prancheta(s)</small>${(r.required_fonts||[]).map(f=>`<small>${escapeHtml(f.postscript)} — ${({linked:'vinculada',bundled:'incluída no gerador',unlinked:'vincular da biblioteca',missing:'enviar à biblioteca'})[f.status]||'verificar'}</small>`).join('')}</div><div><button class="btn small secondary" onclick="openStudioReference('${escapeAttr(r.id)}','file')">Baixar JSON</button><button class="btn small secondary" onclick="toggleStudioReferenceApproval('${escapeAttr(r.id)}',${!r.mcp_approved})">${r.mcp_approved?'Desativar':'Ativar'}</button><button class="btn small secondary" onclick="deleteStudioReference('${escapeAttr(r.id)}')">Excluir</button></div></article>`).join('')}</div>`:'';}).join(''):'<div class="empty">Nenhum modelo JSON cadastrado.</div>'}
 </section>`;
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
