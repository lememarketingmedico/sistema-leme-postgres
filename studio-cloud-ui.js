const studioPsdEligible = post => ['post unico','carrossel'].includes(normalize(post?.formato || ''));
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
