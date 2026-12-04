import test from 'node:test';
import assert from 'node:assert/strict';
import {registerStudioCloud} from './studio-cloud.js';

function harness({status='PSD disponível',storageError=false}={}){
 const routes={};const calls=[];const removed=[];let requestResult,committed=false,released=false;
 const app={get(){},post:(path,fn)=>{routes[path]=fn;},put(){},delete:(path,fn)=>{routes[path]=fn;}};
 const tx={query:async(sql,args)=>{
  calls.push({sql,args});
  if(sql.includes('FOR UPDATE OF j')){
   return {rows:args[0]==='psd-2'&&args[1]==='post-a'?[{id:'psd-2',status,object_key:'psds/chave-da-v2',output_version:2,owner_id:'membro-da-arte'}]:[]};
  }
  if(sql==='COMMIT')committed=true;
  return {rows:[]};
 },release(){released=true;}};
 const pool={connect:async()=>tx};
 let queued;
 const query=async(sql,args)=>{
  if(sql.includes('FROM studio_jobs j'))return {rows:[{id:'psd-2',publication_id:'post-a',owner_id:'membro-da-arte',display_status:'PSD excluído',publication_fingerprint:'hash',instructions:{contract_version:'1.0'}}]};
  assert.match(sql,/FROM publicacoes/);
  assert.deepEqual(args,['post-a']);
  return {rows:[{fingerprint:'hash'}]};
 };
 registerStudioCloud(app,{query,pool,ok:x=>x,fail:(message,status)=>{throw Object.assign(Error(message),{status});},
  enqueue:async(_query,items,actor)=>{queued={items,actor};return {count:1};},
  deletePsdObject:async key=>{if(storageError)throw Error('storage failure');removed.push(key);}});
 const res={set(){return this;},json(x){requestResult=x;}};
 const request=(actor='membro-da-arte',id='post-a')=>({auth:{type:'session',colaborador_id:actor},params:{id,jobId:'psd-2'},body:{job_id:'psd-2',object_key:'chave-ignorada'}});
 return {del:(...a)=>routes['/api/studio/publications/:id/psds/:jobId'](request(...a),res),
  regenerate:()=>routes['/api/studio/publications/:id/regenerate'](request(),res),calls,removed,
  get result(){return requestResult;},get committed(){return committed;},get released(){return released;},get queued(){return queued;}};
}
test('exclui somente a versão escolhida e mantém o histórico e a publicação',async()=>{
 const h=harness();
 await h.del();
 assert.deepEqual(h.removed,['psds/chave-da-v2']);
 assert.deepEqual(h.result,{id:'psd-2',status:'PSD excluído'});
 assert.ok(h.committed&&h.released);
 assert.deepEqual(h.calls.find(v=>v.sql.includes('UPDATE studio_jobs')).args,['psd-2','PSD excluído']);
 assert.ok(h.calls.some(v=>v.sql.includes('psd_deleted')));
 assert.ok(!h.calls.some(v=>/DELETE FROM|UPDATE publicacoes/i.test(v.sql)));
});
test('bloqueia outra publicação ou outro responsável, e não remove PSDs em processamento',async()=>{
 for(const args of [['outra-pessoa'],['membro-da-arte','post-b']]){
  const h=harness();await assert.rejects(h.del(...args),{status:404});
  assert.deepEqual(h.removed,[]);assert.equal(h.committed,false);
 }
 const h=harness({status:'Gerando PSD'});await assert.rejects(h.del(),{status:409});assert.deepEqual(h.removed,[]);
});
test('falha do armazenamento reverte a alteração e exclusão repetida não remove de novo',async()=>{
 const error=harness({storageError:true});
 await assert.rejects(error.del(),{status:503});
 assert.ok(error.calls.some(x=>x.sql==='ROLLBACK')&&error.released);
 assert.equal(error.committed,false);
 const repeat=harness({status:'PSD excluído'});
 await repeat.del();assert.deepEqual(repeat.removed,[]);assert.ok(repeat.committed);
});
test('gera uma nova versão no mesmo post a partir das instruções mantidas no histórico',async()=>{
 const h=harness();await h.regenerate();
 assert.deepEqual(h.queued,{items:[{publication_id:'post-a',instructions:{contract_version:'1.0'},force_new_version:true}],actor:'membro-da-arte'});
});
