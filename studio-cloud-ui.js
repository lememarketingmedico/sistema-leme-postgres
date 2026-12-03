const studioPsdEligible = post => ['post unico','carrossel'].includes(normalize(post?.formato || ''));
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
function renderStudioPsdSlot(post, compact=false) {
  const id=post?.registro_id||post?.id;
  return id&&studioPsdEligible(post)?`<span hidden data-studio-psd="${escapeAttr(id)}" data-studio-compact="${compact?'yes':'no'}"></span>`:'';
}
let studioPsdPending=false;
async function refreshStudioPsdSlots(){
  if(studioPsdPending)return;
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
      const file=files.get(id),compact=node.dataset.studioCompact==='yes';
      if(!file){node.hidden=true;node.replaceChildren();continue;}
      if(node.dataset.studioRenderedJob===file.id&&node.firstChild)continue;
      const button=document.createElement('button');
      button.type='button';
      button.className=compact?'studio-psd-card-button':'studio-psd-download';
      button.title='Baixar PSD';
      button.setAttribute('aria-label','Baixar PSD');
      button.innerHTML=`${studioPsdIcon}${compact?'':'<strong>Baixar PSD</strong>'}${studioDownloadIcon}`;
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
  }catch{
    // Uma falha transitória na consulta não substitui o último estado conhecido.
  }finally{studioPsdPending=false;}
}
async function downloadStudioPsd(id,jobId){
  try{
    const {url}=await fetchApiJson(`/api/studio/publications/${encodeURIComponent(id)}/download`,{method:'POST',body:JSON.stringify({job_id:jobId})});
    const a=document.createElement('a');a.href=url;a.rel='noreferrer';document.body.append(a);a.click();a.remove();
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
