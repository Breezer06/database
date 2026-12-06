#!/usr/bin/env node
'use strict';
const {parseArgs}=require('node:util');
const {prepare}=require('./stress-read.cjs');
const assert=require('node:assert/strict');

async function acceptance(c,{owner,author},write){
  if(!write)throw new Error('此流程会确认并送审一次性测试批次；必须显式传入 --confirm-test-write');
  if(!c.batch)throw new Error('必须提供 --batch-id');
  for(const account of [owner,author])
    if(!account?.username||!account?.password)throw new Error('请通过环境变量提供两套测试凭证');
  async function send(method,path,person,body){
    const headers=person?{'X-Person-Id':person}:{};
    if(body!==undefined)headers['Content-Type']='application/json';
    const res=await fetch(c.base+'/api/v1'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
      redirect:'error',signal:AbortSignal.timeout(c.timeout)});
    let value;const raw=await res.text();
    try{value=raw?JSON.parse(raw):null;}catch{value=null;}
    return {status:res.status,ok:res.ok,value};
  }
  async function login(account){
    const r=await send('POST','/auth/login',null,account);
    assert(r.ok&&/^\d+$/.test(String(r.value?.person_id??'')),`C 登录失败或响应不匹配（HTTP ${r.status}）`);
    return String(r.value.person_id);
  }
  const [o,a]=await Promise.all([login(owner),login(author)]);
  assert.notEqual(o,a,'负责人和最后一位作者必须是不同人员');
  const path='/batches/'+c.batch;
  async function batch(person){
    const r=await send('GET',path,person);
    assert(r.ok&&String(r.value?.id)===String(c.batch),`指定批次不可读或响应不匹配（HTTP ${r.status}）`);
    return r.value;
  }
  function progress(b,count,status){
    assert(b.status===status&&Number(b.progress?.confirmed)===count&&Number(b.progress?.total)===4,
      `预期 ${status} ${count}/4；实际 ${b.status} ${b.progress?.confirmed}/${b.progress?.total}`);
  }
  const before=await batch(o);
  progress(before,3,'pending_confirm');
  progress(await batch(a),3,'pending_confirm');
  const p=await send('GET','/papers/'+before.paper_id,o);
  assert(p.ok&&String(p.value?.owner_person_id)===o,'测试负责人必须是该论文的负责人');
  assert(before.author_snapshot?.some(x=>String(x.person_id)===a),'第二个测试账号不在冻结作者名单');
  assert(!before.confirmations?.some(x=>String(x.person_id)===a&&x.state==='confirmed'),'第二个账号已经确认，不是最后一人');
  const reject=await send('POST',path+'/submit',o);
  assert(reject.status===409&&reject.value?.error==='ERR_NOT_ALL_CONFIRMED',
    `3/4 送审没有得到预期的 ERR_NOT_ALL_CONFIRMED：HTTP ${reject.status}`);
  progress(await batch(o),3,'pending_confirm');
  const confirm=await send('POST',path+'/confirm',a,{action:'confirm',opinion:''});
  assert(confirm.ok,`最后一位作者确认失败：HTTP ${confirm.status}；不要直接重跑，先检查批次状态`);
  progress(await batch(o),4,'all_confirmed');
  const submit=await send('POST',path+'/submit',o);
  assert(submit.ok,`4/4 送审失败：HTTP ${submit.status}；不要直接重跑，先检查批次状态`);
  progress(await batch(o),4,'pending_review');
  progress(await batch(a),4,'pending_review');
  return {batch_id:c.batch,checked:['3/4 服务端拒绝，且批次状态未更改','最后一位作者确认后变为 4/4',
    '4/4 负责人送审成功','两个账号从同一服务读取到待审核状态'],rejected_http:reject.status,submitted_http:submit.status};
}
async function main(){
  const {values:v}=parseArgs({options:{base:{type:'string',default:'http://127.0.0.1:4173'},'batch-id':{type:'string'},
    'confirm-test-write':{type:'boolean'},help:{type:'boolean'}}});
  if(v.help){console.log('node submit-boundary.cjs --batch-id N --confirm-test-write [--base http://127.0.0.1:4173]\n使用 YANDANG_OWNER_USER / YANDANG_OWNER_PASSWORD 与 YANDANG_LAST_AUTHOR_USER / YANDANG_LAST_AUTHOR_PASSWORD。仅用于可丢弃的本机测试库。');return;}
  const c=prepare(v.base,'1','1','5000',undefined,v['batch-id']);
  const result=await acceptance(c,{owner:{username:process.env.YANDANG_OWNER_USER,password:process.env.YANDANG_OWNER_PASSWORD},
    author:{username:process.env.YANDANG_LAST_AUTHOR_USER,password:process.env.YANDANG_LAST_AUTHOR_PASSWORD}},v['confirm-test-write']);
  console.log(JSON.stringify(result,null,2));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={acceptance};
