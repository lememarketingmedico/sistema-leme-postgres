// Accept individual SFNT fonts only. Read the font's own PostScript name, not the filename.
export const maxFontBytes=2*1024*1024;
export const maxFontBatch=6;
export const maxClientFonts=30;
const psName=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
export const bundledStudioFonts=['DejaVuSans','DejaVuSans-Bold'];
export async function studioFontReadiness(query,clientId,names){
 if(!names.length)return [];
 const {rows}=await query(`SELECT l.postscript, f.client_id IS NOT NULL AS linked
  FROM studio_font_library l LEFT JOIN studio_client_font_links f ON f.postscript=l.postscript AND f.client_id=$1
  WHERE l.postscript=ANY($2::text[])`,[clientId,names]);
 const available=new Map(rows.map(f=>[f.postscript,f.linked]));
 return names.map(postscript=>({postscript,status:bundledStudioFonts.includes(postscript)?'bundled':
  available.get(postscript)?'linked':available.has(postscript)?'unlinked':'missing'}));
}
// Vincula ao cliente as fontes do modelo que já estão na biblioteca.
export async function linkTemplateFonts(query,clientId,names){
 const fonts=await studioFontReadiness(query,clientId,names);
 const linked=(await query('SELECT count(*)::int AS total FROM studio_client_font_links WHERE client_id=$1',[clientId])).rows[0].total;
 const toLink=fonts.filter(f=>f.status==='unlinked').slice(0,Math.max(0,maxClientFonts-linked)).map(f=>f.postscript);
 if(toLink.length)await query('INSERT INTO studio_client_font_links(client_id,postscript) SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING',[clientId,toLink]);
}
export function parseStudioFont(entry){
 const file=String(entry?.data||'');
 if(!file||file.length>Math.ceil(maxFontBytes/3)*4||file.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(file))throw Error('Fonte inválida ou maior que 2 MB.');
 const bytes=Buffer.from(file,'base64');
 if(bytes.length<12||bytes.length>maxFontBytes)throw Error('Fonte inválida ou maior que 2 MB.');
 const signature=bytes.readUInt32BE(0);
 const extension=signature===0x4f54544f?'otf':signature===0x00010000?'ttf':'';
 if(!extension)throw Error('Envie um arquivo de fonte OTF ou TTF individual.');
 const tables=bytes.readUInt16BE(4);
 if(tables<1||tables>256||12+tables*16>bytes.length)throw Error('Tabela de fonte inválida.');
 let start=-1,size=0;
 const tags=new Set();
 for(let i=0;i<tables;i++){
  const offset=12+i*16,tag=bytes.toString('ascii',offset,offset+4),p=bytes.readUInt32BE(offset+8),len=bytes.readUInt32BE(offset+12);
  if(p>bytes.length||len>bytes.length-p||tags.has(tag))throw Error('Tabela de fonte inválida.');
  tags.add(tag);
  if(tag==='name'){start=p;size=len;}
 }
 if(start<0||size<6||!tags.has('head')||!tags.has('maxp')||!(tags.has('glyf')||tags.has('CFF ')||tags.has('CFF2')))throw Error('Fonte incompleta ou sem tabela de nomes.');
 const count=bytes.readUInt16BE(start+2),storage=bytes.readUInt16BE(start+4);
 if(count>1024||6+count*12>size||storage<6+count*12||storage>size)throw Error('Tabela de nomes inválida.');
 const names=new Set();
 for(let i=0;i<count;i++){
  const row=start+6+i*12;
  if(bytes.readUInt16BE(row+6)!==6)continue;
  const platform=bytes.readUInt16BE(row), length=bytes.readUInt16BE(row+8), offset=storage+bytes.readUInt16BE(row+10);
  if(length>126||offset+length>size)continue;
  const raw=bytes.subarray(start+offset,start+offset+length);
  const name=platform===0||platform===3?(length%2?'':Buffer.from(raw).swap16().toString('utf16le')):platform===1?raw.toString('latin1'):'';
  if(psName.test(name))names.add(name);
 }
 if(names.size!==1)throw Error('A fonte precisa ter um nome PostScript único e válido.');
 return {postscript:[...names][0],extension,data:bytes};
}
export function studioFontView(row){return {postscript:row.postscript,filename:row.postscript+'.'+row.extension,bytes:Number(row.bytes||0)};}
export const requestedFontNames=job=>[...new Set((job?.instructions?.artboards||[]).flatMap(a=>(a.text_layers||[]).map(t=>t.font_postscript)).filter(n=>typeof n==='string'&&psName.test(n)))];
