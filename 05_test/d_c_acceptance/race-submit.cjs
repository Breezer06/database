#!/usr/bin/env node
'use strict';
const {parseArgs}=require('node:util');
const assert=require('node:assert/strict');
const {prepare}=require('./stress-read.cjs');

async function race(c,{owner,author},write){
  if(!write)throw new Error('只能在一次性测试库运行；须传入 --confirm-test-write');
  if(!c.batch||c.concurrency<2)throw new Error('必须提供 --batch-id，并发数应为 2–64');
  for(const pair of [owner,author])if(!pair?.username||!pair?.password)throw new Error('缺少两份合成测试账号凭证');
  async function request(method,path,person,data){
    const headers=person?{'X-Person-Id':person}:{};
    if(data!==undefined)headers['content-type']='application/json';
    const res=await fetch(c.base+'/api/v1'+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),
      redirect:'error',signal:AbortSignal.timeout(c.timeout)});
    return {status:res.status,ok:res.ok,body:await res.json()};
  }
  async function login(credentials){
    const r=await request('POST','/auth/login',null,credentials);
    assert(r.ok&&/^\d+$/.test(String(r.body.person_id??'')),`测试账号登录失败：HTTP ${r.status}`);
    return String(r.body.person_id);
  }
  const [o,a]=await Promise.all([login(owner),login(author)]);
  assert.notEqual(o,a,'请使用不同的负责人和作者账号');
  const path='/batches/'+c.batch;
  async function read(id){
    const r=await request('GET',path,id);
    assert(r.ok&&String(r.body.id)===String(c.batch),'批次不可读');
    return r.body;
  }
  const before=await read(o);
  assert(before.status==='all_confirmed'&&before.progress?.all_confirmed===true,'测试批次必须处于已全确认');
  assert(before.confirmations?.some(x=>String(x.person_id)===a&&x.state==='confirmed'),'撤回账号不是已确认的作者');
  const p=await request('GET','/papers/'+before.paper_id,o);
  assert(p.ok&&String(p.body.owner_person_id)===o,'送审账号不是论文负责人');
  await read(a);
  const results=await Promise.allSettled(Array.from({length:c.concurrency},(_,i)=>
    i%2?request('POST',path+'/confirm',a,{action:'withdraw_confirm',opinion:'并发联调测试'})
       :request('POST',path+'/submit',o)));
  const failure=results.filter(r=>r.status==='rejected');
  assert.equal(failure.length,0,'有无法完成的网络响应；批次可能已被修改，请检查最终状态');
  const responses=results.map((r,i)=>({...r.value,action:i%2?'withdraw_confirm':'submit'}));
  const winners=responses.filter(r=>r.ok);
  const summary={};
  for(const r of responses){
    const key=[r.action,r.status,r.body?.error||'OK'].join(':');
    summary[key]=(summary[key]||0)+1;
  }
  assert.equal(winners.length,1,'并发必须恰好一个成功：'+JSON.stringify(summary));
  const acceptedRejections=new Set(['ERR_ILLEGAL_TRANSITION','ERR_NOT_ALL_CONFIRMED','ERR_NO_PENDING_CONFIRM']);
  assert(responses.every(r=>r.ok||(r.status===409&&acceptedRejections.has(r.body?.error))),
    '拒绝不是预期的状态冲突：'+JSON.stringify(summary));
  const winner=winners[0].action, after=await read(o), peer=await read(a);
  const state=winner==='submit'?'pending_review':'pending_confirm';
  assert.equal(after.status,state);assert.equal(peer.status,state);
  assert.equal(after.progress.confirmed,before.progress.total-(winner==='submit'?0:1));
  return {batch_id:c.batch,attempts:responses.length,winner,final_status:state,outcomes:summary};
}
async function main(){
  const {values:v}=parseArgs({options:{base:{type:'string',default:'http://127.0.0.1:4173'},'batch-id':{type:'string'},
    concurrency:{type:'string',default:'32'},'confirm-test-write':{type:'boolean'},help:{type:'boolean'}}});
  if(v.help){console.log('node race-submit.cjs --batch-id N --concurrency 32 --confirm-test-write [--base http://127.0.0.1:4173]\n使用与 submit-boundary.cjs 相同的两套合成账号变量；只能指向已全确认的一次性测试批次。');return;}
  const c=prepare(v.base,v.concurrency,'1','12000',undefined,v['batch-id']);
  console.log(JSON.stringify(await race(c,{owner:{username:process.env.YANDANG_OWNER_USER,password:process.env.YANDANG_OWNER_PASSWORD},
    author:{username:process.env.YANDANG_LAST_AUTHOR_USER,password:process.env.YANDANG_LAST_AUTHOR_PASSWORD}},v['confirm-test-write']),null,2));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={race};
