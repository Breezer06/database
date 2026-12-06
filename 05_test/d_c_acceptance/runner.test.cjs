'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {prepare,run}=require('./stress-read.cjs');
const {acceptance}=require('./submit-boundary.cjs');
const actors={owner:{username:'test-owner',password:'owner-test'},author:{username:'test-author',password:'author-test'}};
async function fixture(t,{errorAfter=Infinity,acceptEarly=false}={}){
  let n=0,confirmed=3,status='pending_confirm',writes=0;
  const server=http.createServer(async(req,res)=>{
    const path=req.url.replace(/^\/api\/v1/,'');
    const person=req.headers['x-person-id'];
    const send=(code,value)=>res.writeHead(code,{'content-type':'application/json'}).end(JSON.stringify(value));
    if(path==='/auth/login'){
      let raw=''; for await(const chunk of req)raw+=chunk;
      const a=JSON.parse(raw);
      for(const [role,user] of Object.entries(actors)){
        if(user.username===a.username&&user.password===a.password)return send(200,{person_id:role==='owner'?1:4});
      }
      return send(401,{});
    }
    if(!['1','4'].includes(person))return send(401,{});
    if(req.method==='GET'){
      if(++n>errorAfter)return send(503,{});
      if(path==='/papers')return send(200,[{id:12}]);
      if(path==='/papers/12')return send(200,{id:12,owner_person_id:1});
      if(path==='/papers/12/batches')return send(200,[{id:34}]);
      if(path==='/batches/34')return send(200,{id:34,paper_id:12,status,progress:{confirmed,total:4,all_confirmed:confirmed===4},
        author_snapshot:[1,2,3,4].map(person_id=>({person_id})),material_snapshot:[],
        confirmations:[1,2,3,4].map(person_id=>({person_id,state:person_id<=confirmed?'confirmed':'pending'}))});
      if(['/papers/12/materials','/papers/12/trace','/todo/1','/todo/4'].includes(path))return send(200,[]);
    }
    if(req.method==='POST'&&path==='/batches/34/submit'&&person==='1'){
      if(confirmed===3&&!acceptEarly)return send(409,{error:'ERR_NOT_ALL_CONFIRMED',message:'not all confirmed'});
      writes++;status='pending_review';return send(200,{});
    }
    if(req.method==='POST'&&path==='/batches/34/confirm'&&person==='4'){
      let raw='';for await(const chunk of req)raw+=chunk;
      if(JSON.parse(raw).action!=='confirm')return send(422,{});
      writes++;confirmed=4;status='all_confirmed';return send(200,{});
    }
    send(404,{});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {base:'http://127.0.0.1:'+server.address().port,writes:()=>writes};
}
test('forbids non-loopback and out-of-bound parameters',()=>{
  for(const url of ['https://127.0.0.1','http://example.org','http://127.0.0.1@example.org','http://127.0.0.1/path']) {
    assert.throws(()=>prepare(url,'1','1','5000'));
  }
  assert.throws(()=>prepare('http://127.0.0.1','65','1','5000'));
  assert.throws(()=>prepare('http://127.0.0.1','2','50001','5000'));
  assert.throws(()=>prepare('http://127.0.0.1','2','5','150'));
  assert.equal(prepare('http://localhost:4173','2','5','5000').base,'http://127.0.0.1:4173');
});
test('collects 112 samples across seven loopback routes without writing',async t=>{
  const f=await fixture(t);
  const report=await run(prepare(f.base,'8','112','5000','12','34'),actors.owner.username,actors.owner.password);
  assert.equal(report.requests,112);assert.equal(report.failed,0);assert.equal(report.ok,112);
  assert.equal(report.routes.length,7);assert(report.routes.every(r=>r.requests===16&&r.success_ms.p95>=0));
  assert.equal(f.writes(),0);
});
test('counts 503 failures but not as successful latency',async t=>{
  const f=await fixture(t,{errorAfter:7});
  const report=await run(prepare(f.base,'8','28','5000','12','34'),actors.owner.username,actors.owner.password);
  assert.equal(report.failed,28);assert.equal(report.failures['HTTP 503'],28);assert.equal(report.success_ms.p95,null);
});
test('blocks accidental writes, then checks both identities and transitions',async t=>{
  const f=await fixture(t);
  const c=prepare(f.base,'1','1','5000',undefined,'34');
  await assert.rejects(acceptance(c,actors,false),/必须显式/);assert.equal(f.writes(),0);
  const r=await acceptance(c,actors,true);
  assert.equal(r.rejected_http,409);assert.equal(r.submitted_http,200);assert.equal(r.checked.length,4);
  assert.equal(f.writes(),2);
});
test('detects a server allowing 3/4 and does not proceed after the failure',async t=>{
  const f=await fixture(t,{acceptEarly:true});
  const c=prepare(f.base,'1','1','5000',undefined,'34');
  await assert.rejects(acceptance(c,actors,true),/3\/4 送审没有得到/);assert.equal(f.writes(),1);
});
