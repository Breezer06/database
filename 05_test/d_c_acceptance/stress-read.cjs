#!/usr/bin/env node
'use strict';
const {parseArgs}=require('node:util');
const {performance}=require('node:perf_hooks');

function integer(name,value,min,max){
  if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)
    throw new Error(`${name} 必须为 ${min}–${max} 之间的整数`);
  return Number(value);
}
function prepare(base,concurrency,requests,timeout,paper,batch){
  const url=new URL(base);
  if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||
     url.username||url.password||url.pathname!=='/'||url.search||url.hash)
    throw new Error('只允许本机一次性联调环境，例如 http://127.0.0.1:4173');
  // Do not resolve localhost via DNS or allow HTTP redirects off loopback.
  if(url.hostname==='localhost')url.hostname='127.0.0.1';
  return {base:url.origin,concurrency:integer('concurrency',concurrency,1,64),
    requests:integer('requests',requests,1,50000),timeout:integer('timeout-ms',timeout,200,30000),
    paper:paper===undefined?undefined:integer('paper-id',paper,1,Number.MAX_SAFE_INTEGER),
    batch:batch===undefined?undefined:integer('batch-id',batch,1,Number.MAX_SAFE_INTEGER)};
}
async function asJSON(c,path,options={}){
  const res=await fetch(c.base+'/api/v1'+path,{...options,redirect:'error',signal:AbortSignal.timeout(c.timeout)});
  const status=res.status;
  if(!res.ok){await res.body?.cancel();return {status};}
  // Consume and parse the response: response headers alone do not represent request completion.
  try{return {status,body:await res.json()};}
  catch(error){if(error instanceof SyntaxError)return {status,badJSON:true};throw error;}
}
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const listById=(rows,key,id)=>Array.isArray(rows)&&rows.some(r=>object(r)&&String(r[key])===String(id));
const pctl=(nums,p)=>nums.length?nums[Math.ceil(nums.length*p/100)-1]:null;
const rounded=n=>n===null?null:Number(n.toFixed(2));

async function run(c,username,password){
  if(!username||!password)throw new Error('请先设置 YANDANG_C_USER 和 YANDANG_C_PASSWORD（独立测试账号）');
  const auth=await asJSON(c,'/auth/login',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({username,password})});
  if(!(auth.status>=200&&auth.status<300)||!/^\d+$/.test(String(auth.body?.person_id??'')))
    throw new Error('C 登录握手失败或响应缺少 person_id，HTTP '+auth.status);
  const person=String(auth.body.person_id);
  const get=path=>asJSON(c,path,{headers:{'X-Person-Id':person}});
  const cases=[
    {name:'论文列表',path:'/papers',valid:x=>Array.isArray(x)&&(!c.paper||listById(x,'id',c.paper))},
    {name:'个人待办',path:'/todo/'+person,valid:x=>Array.isArray(x)},
  ];
  if(c.paper){
    cases.push({name:'论文详情',path:'/papers/'+c.paper,valid:x=>object(x)&&String(x.id)===String(c.paper)},
      {name:'论文材料',path:'/papers/'+c.paper+'/materials',valid:x=>Array.isArray(x)},
      {name:'批次列表',path:'/papers/'+c.paper+'/batches',valid:x=>Array.isArray(x)&&(!c.batch||listById(x,'id',c.batch))},
      {name:'实验索引',path:'/papers/'+c.paper+'/trace',valid:x=>Array.isArray(x)});
  }
  if(c.batch)cases.push({name:'批次快照',path:'/batches/'+c.batch,valid:x=>object(x)&&String(x.id)===String(c.batch)&&
    (!c.paper||String(x.paper_id)===String(c.paper))&&object(x.progress)&&Array.isArray(x.author_snapshot)&&Array.isArray(x.material_snapshot)});
  for(const test of cases){
    const res=await get(test.path);
    if(!test.valid(res.body))throw new Error(`预检未通过：${test.name} HTTP ${res.status}；检查账号权限、编号、数据和 C 版本`);
  }
  const stats=cases.map(({name,path})=>({name,path,success:[],failed:[],failures:{}}));
  let i=0;
  const start=performance.now();
  await Promise.all(Array.from({length:Math.min(c.requests,c.concurrency)},async()=>{
    while(true){
      const n=i++;
      if(n>=c.requests)return;
      const j=n%cases.length, test=cases[j], s=stats[j], t=performance.now();
      let issue='';
      try{
        const res=await get(test.path);
        if(res.status<200||res.status>=300)issue='HTTP '+res.status;
        else if (res.badJSON)issue='invalid_json';
        else if (!test.valid(res.body))issue='contract';
      }catch(e){issue=e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':'network';}
      const duration=performance.now()-t;
      if(issue){s.failed.push(duration);s.failures[issue]=(s.failures[issue]||0)+1;}
      else s.success.push(duration);
    }
  }));
  const elapsed=performance.now()-start;
  function metrics(s){
    const a=s.success.sort((a,b)=>a-b), failed=s.failed.length;
    return {requests:a.length+failed,ok:a.length,failed,failures:s.failures,
      success_ms:{p50:rounded(pctl(a,50)),p95:rounded(pctl(a,95)),p99:rounded(pctl(a,99)),max:rounded(a.at(-1)??null)}};
  }
  const total={success:stats.flatMap(s=>s.success),failed:stats.flatMap(s=>s.failed),failures:{}};
  for(const s of stats)for(const [k,v] of Object.entries(s.failures))total.failures[k]=(total.failures[k]||0)+v;
  return {target:c.base,concurrency:Math.min(c.requests,c.concurrency),warmup_excluded:true,elapsed_ms:rounded(elapsed),
    requests_per_s:rounded(c.requests*1000/Math.max(elapsed,0.001)),...metrics(total),
    routes:stats.map(s=>({scenario:s.name,...metrics(s)}))};
}
async function main(){
  const {values:v}=parseArgs({options:{
    base:{type:'string',default:'http://127.0.0.1:4173'},concurrency:{type:'string',default:'8'},
    requests:{type:'string',default:'240'},'timeout-ms':{type:'string',default:'5000'},
    'paper-id':{type:'string'},'batch-id':{type:'string'},help:{type:'boolean'}}});
  if(v.help){console.log('node stress-read.cjs [--base http://127.0.0.1:4173] [--paper-id N] [--batch-id N] [--concurrency 8] [--requests 240] [--timeout-ms 5000]\n需设置 YANDANG_C_USER 和 YANDANG_C_PASSWORD；只允许本机独立测试环境。');return;}
  const c=prepare(v.base,v.concurrency,v.requests,v['timeout-ms'],v['paper-id'],v['batch-id']);
  const report=await run(c,process.env.YANDANG_C_USER,process.env.YANDANG_C_PASSWORD);
  console.log(JSON.stringify(report,null,2));
  if(report.failed)process.exitCode=1;
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={prepare,run};
