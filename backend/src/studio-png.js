import {createHash} from 'node:crypto';

export const studioPngLimit=2*1024*1024;
export const studioPngKey=/^[a-z0-9][a-z0-9_-]{0,63}$/;
export function parseStudioPng(value){
  const max=Math.ceil(studioPngLimit/3)*4;
  if(typeof value!=='string'||value.length>max||value.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw Error('Envie um PNG de até 2 MB.');
  const bytes=Buffer.from(value,'base64');
  if(bytes.length<45||bytes.length>studioPngLimit||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR'||bytes.subarray(-12).toString('hex')!=='0000000049454e44ae426082') throw Error('O arquivo não é um PNG válido.');
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
  if(!width||!height||width>2048||height>2048)throw Error('O PNG deve ter até 2048 × 2048 pixels.');
  return {bytes,width,height,sha256:createHash('sha256').update(bytes).digest('hex')};
}
export const studioPngKeys=instructions=>[...new Set((instructions?.artboards||[]).flatMap(b=>(b.image_layers||[]).map(l=>l.asset_key)))];
export function normalizeStudioImageLayers(layers){
  if(layers==null)return [];
  if(!Array.isArray(layers)||layers.length>20)throw Error('Use até 20 camadas de imagem por prancheta.');
  return layers.map(e=>{
    if(!e||typeof e.asset_key!=='string'||!studioPngKey.test(e.asset_key))throw Error('Informe uma chave de PNG válida em asset_key.');
    const {x,y,width,height}=e;
    const z=e.z??15,fit=e.fit??'contain';
    if(![x,y,width,height,z].every(Number.isInteger)||x<0||y<0||width<1||height<1||!['contain','cover','stretch'].includes(fit))throw Error('Posição, dimensão ou encaixe do PNG inválido.');
    const crop=e.crop;
    if(crop!=null&&(!Array.isArray(crop)||crop.length!==4||!crop.every(Number.isInteger)||crop[0]<0||crop[1]<0||crop[2]<1||crop[3]<1||crop[0]+crop[2]>2048||crop[1]+crop[3]>2048))throw Error('Recorte do PNG inválido.');
    if(e.clip!=null&&e.clip!=='ellipse')throw Error('Máscara do PNG inválida.');
    if(e.tint!=null&&(typeof e.tint!=='string'||!/^#[0-9A-Fa-f]{6}$/.test(e.tint)))throw Error('Cor do PNG inválida.');
    if(e.smart_object!=null&&typeof e.smart_object!=='boolean')throw Error('smart_object deve ser verdadeiro ou falso.');
    if(e.hidden!=null&&typeof e.hidden!=='boolean')throw Error('hidden deve ser verdadeiro ou falso.');
    if(e.color_overlay!=null&&(typeof e.color_overlay!=='string'||!/^#[0-9A-Fa-f]{6}$/.test(e.color_overlay)))throw Error('Cor da sobreposição do PNG inválida.');
    if(e.color_overlay&&e.tint)throw Error('Use color_overlay ou tint, não ambos.');
    if(e.smart_object&&(crop||e.clip||e.tint||fit==='cover'))throw Error('O Objeto Inteligente deve usar o PNG inteiro, sem recorte, máscara ou tint.');
    return {asset_key:e.asset_key,name:String(e.name||e.asset_key).trim().slice(0,120),x,y,width,height,z,fit,
      ...(crop?{crop}:{}),...(e.clip?{clip:e.clip}:{}),...(e.tint?{tint:e.tint}:{}),
      ...(e.smart_object?{smart_object:true}:{}),...(e.hidden?{hidden:true}:{}),...(e.color_overlay?{color_overlay:e.color_overlay}:{})};
  });
}
export async function ensureStudioPngAssets(query){
  await query(`CREATE TABLE IF NOT EXISTS studio_png_assets (
    client_id text NOT NULL REFERENCES clientes(registro_id) ON DELETE CASCADE, key text NOT NULL,
    file_name text NOT NULL, content bytea NOT NULL, width integer NOT NULL, height integer NOT NULL, sha256 text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(client_id,key))`);
}
export async function listStudioPngAssets(query,clientId){
  return (await query('SELECT key,file_name,width,height,updated_at FROM studio_png_assets WHERE client_id=$1 ORDER BY key',[clientId])).rows;
}
