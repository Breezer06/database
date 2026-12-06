#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {createHash,webcrypto}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {statuses,types,visibilities,terminal,runStatuses}=require('./build.cjs');
const storeKey='research-deposit-demo-v1';
const mockSource=fs.readFileSync(path.resolve(__dirname,'../../03_frontend/mock.js'),'utf8');
const reqStatus=['pending','approved','rejected'];
const runRefs=['code','data','config','log','result'];

function verifyData(doc){
 const {meta,state:s}=doc;
 let assertions=0;
 const ok=(passed,msg)=>{assert(passed,msg);assertions++};
 const eq=(actual,expected,msg)=>{assert.equal(actual,expected,msg);assertions++};
 const checkEnum=(key,vals,msg)=>ok(vals.includes(key),msg);
 const unique=(rows,get,label)=>eq(new Set(rows.map(get)).size,rows.length,label);
 const index={};
 for(const [k,rows] of Object.entries(s)){
   eq(rows.length,meta.counts[k],'计数 '+k);
   unique(rows,x=>x.id,'ID 不重复 '+k);
   index[k]=new Map(rows.map(x=>[x.id,x]));
 }
 const link=(group,id)=>{const row=index[group].get(id);ok(row,'外键 '+group+'/'+id);return row;};
 function setEquals(observed,expected,msg){eq([...new Set(observed)].sort().join(','),[...expected].sort().join(','),msg);}
 setEquals(s.batches.map(b=>b.status),statuses,'九态全覆盖');
 setEquals(s.materials.map(m=>m.type),types,'材料类型全覆盖');
 setEquals(s.materials.map(m=>m.visibility),visibilities,'可见性全覆盖');
 setEquals(s.runs.map(r=>r.status),runStatuses,'实验状态全覆盖');
 setEquals(s.accounts.flatMap(a=>a.roles),['admin','owner','author','editor','user'],'角色全覆盖');
 setEquals(s.requests.map(r=>r.status),reqStatus,'共享申请状态全覆盖');
 setEquals(s.registrations.map(r=>r.status),reqStatus,'注册申请状态全覆盖');
 unique(s.accounts,a=>a.username.toLowerCase(),'账号大小写不重复');
 for(const a of s.accounts)link('people',a.person_id);
 for(const p of s.papers){
  link('institutes',p.institute_id);link('people',p.owner_id);
  checkEnum(p.visibility,visibilities,'论文可见性 '+p.id);
  unique(p.authors,a=>a.person_id,'同一论文作者唯一 '+p.id);
  for(const [j,a] of p.authors.entries()){link('people',a.person_id);eq(a.order,j+1,'署名顺序 '+p.id);}
  for(const id of p.editor_ids)link('people',id);
 }
 for(const m of s.materials){link('papers',m.paper_id);checkEnum(m.type,types,m.id);}
 unique(s.versions,v=>v.material_id+'/'+v.version,'材料版本号唯一');
 unique(s.versions,v=>v.storage_key,'存储键唯一');
 for(const v of s.versions){
  link('materials',v.material_id);
  eq(Buffer.byteLength(v.content),v.size,'版本尺寸 '+v.id);
  eq(createHash('sha256').update(v.content).digest('hex'),v.sha256,'版本 SHA256 '+v.id);
 }
 for(const t of s.tasks)link('papers',t.paper_id);
 unique(s.runs,r=>r.result_version_id,'结果版本只能关联一次');
 for(const r of s.runs){
  eq(link('tasks',r.task_id).paper_id,r.paper_id,'实验任务同论文 '+r.id);
  ok(r.status==='running'?!r.ended_at:r.started_at<r.ended_at,'时序 '+r.id);
  for(const t of runRefs){
    const v=link('versions',r[t+'_version_id']),m=link('materials',v.material_id);
    eq(m.type,t,'运行材料类型 '+r.id);eq(m.paper_id,r.paper_id,'运行材料同论文 '+r.id);
  }
 }
 unique(s.batches,b=>b.paper_id+'/'+b.round,'论文内批次号唯一');
 const active=new Map(), archived=new Set();
 for(const b of s.batches){
   link('papers',b.paper_id);
   eq(b.snapshot.paper.id,b.paper_id,'快照同论文 '+b.id);
   for(const a of b.snapshot.authors)link('people',a.person_id);
   unique(b.confirmations,c=>c.person_id,'对同一批次只保存一条最新确认 '+b.id);
   const authors=new Set(b.snapshot.authors.map(a=>a.person_id));
   ok(b.confirmations.every(c=>authors.has(c.person_id)),'确认人必须在冻结名单 '+b.id);
   const confirmed=b.confirmations.filter(c=>c.status==='confirmed').length;
   if(['all_confirmed','pending_review','reviewing','returned','archived'].includes(b.status))eq(confirmed,authors.size,'全员确认 '+b.id);
   if(b.status==='pending_confirm')ok(confirmed<authors.size,'待确认不能已全齐 '+b.id);
   if(b.status==='objection')ok(b.confirmations.some(c=>c.status==='objection'&&c.reason),'异议带理由 '+b.id);
   if(!terminal.has(b.status)){ok(!active.has(b.paper_id),'单活动批次 '+b.paper_id);active.set(b.paper_id,b.id);}
   const ids=new Set(b.snapshot.versions.map(v=>v.id));
   for(const v of b.snapshot.versions){
     const original=link('versions',v.id);eq(v.sha256,original.sha256,'冻结版本摘要正确 '+v.id);
     eq(link('materials',v.material_id).paper_id,b.paper_id,'冻结版本同论文 '+v.id);
     if(b.status==='archived')archived.add(v.id);
   }
   for(const r of b.snapshot.runs){
     eq(link('runs',r.id).paper_id,b.paper_id,'快照实验同论文 '+r.id);
     ok(runRefs.every(t=>ids.has(r[t+'_version_id'])),'快照无断开的实验输入 '+r.id);
   }
   if(b.status==='archived')ok(b.reviews.some(r=>r.action==='approve'),'归档需结论 '+b.id);
   if(b.status==='returned')ok(b.reviews.some(r=>r.action==='return'&&r.reason),'退回需理由 '+b.id);
 }
 for(const r of s.requests){
  eq(link('versions',r.version_id).version,r.version,'申请按具体版本授权 '+r.id);
  link('people',r.applicant_id);ok(archived.has(r.version_id),'只申请归档材料 '+r.id);
  ok(r.status==='pending'?!r.decided_at:Boolean(r.decided_at&&r.reviewer&&r.decision_reason),'共享审批记录完整 '+r.id);
 }
 for(const r of s.registrations){
  ok(r.status==='pending'?Boolean(r.credential&&!r.decided_at):Boolean(r.decided_at&&r.reviewer&&!r.credential),'注册审批记录完整 '+r.id);
  if(r.status==='approved')ok(s.accounts.some(a=>a.username===r.username&&a.active&&a.roles.join(',')==='user'),'注册通过只创建 user');
  else ok(!s.accounts.some(a=>a.username===r.username),'未通过不得有账号');
 }
 return assertions;
}

function createMock(doc){
 class FileReader {
   async readAsDataURL(file){
     try{this.result='data:application/octet-stream;base64,'+Buffer.from(await file.arrayBuffer()).toString('base64');this.onload();}
     catch(e){this.error=e;this.onerror();}
   }
 }
 const storage={getItem(k){return Object.hasOwn(this,k)?this[k]:null},setItem(k,v){this[k]=String(v)},removeItem(k){delete this[k]}};
 storage.setItem(storeKey,JSON.stringify(doc.state));
 const ctx={window:{},localStorage:storage,URL,Blob,FileReader,TextEncoder,fetch,crypto:webcrypto};
 vm.runInNewContext(mockSource,ctx,{filename:'mock.js'});
 return {request:ctx.window.mockRequest,storage};
}

async function exerciseMock(doc){
 const {request,storage}=createMock(doc);
 const cases=[];
 const go=async(id,fn)=>{await fn();cases.push(id);};
 const login=(username,password='demo123')=>request('POST','/login',{username,password},null);
 const roles={};
 for(const k of ['owner','author1','author2','external','admin','reader','editor','outsider','dual','reader2','otheradmin'])roles[k]=(await login(k)).user;
 const req=(user,path,method='GET',body={})=>request(method,path,body,roles[user]);
 const err=(promise,code)=>assert.rejects(promise,e=>e.code===code);
 const R=doc.meta.rounds,A=doc.meta.authors;
 const b=n=>'/batches/p'+n+'-b'+R;
 const call=(username,n,action,reason='')=>req(username,b(n)+'/'+action,'POST',{reason});
 const paper=n=>'/papers/p'+n;
 const version=id=>'/versions/'+id+'/download';
 const trace=id=>'/trace/'+id;
 const large=(size)=>new Blob([Buffer.alloc(size,97)]);
 const fileForm=(file,material_id)=>new Map([['material_id',material_id],['file',Object.assign(file,{name:'边界文件.txt'})],['notes','测试文件']]);
 await go('ORG-01',async()=>{assert.equal((await req('admin','/institutes')).total,3);assert.equal((await req('admin','/people?page_size=3&page=2')).items.length,3);});
 await go('ORG-02',async()=>{assert.equal(new Set(roles.dual.roles).size,3);assert.equal(new Set(roles.author2.roles).size,2);});
 await go('ORG-03',async()=>{const rows=(await req('admin','/accounts')).items;assert(rows.every(x=>!x.credential&&!x.password));await err(req('reader','/accounts'),'ERR_FORBIDDEN');});
 await go('AUTH-01',()=>err(login('disabled'),'ERR_LOGIN'));
 await go('AUTH-02',()=>err(login('owner','definitely wrong'),'ERR_LOGIN'));
 await go('AUTH-03',()=>err(login('pending.test',doc.meta.testPassword),'ERR_REGISTRATION_PENDING'));
 await go('AUTH-04',async()=>assert.equal((await login('registered',doc.meta.testPassword)).user.roles.join(','),'user'));
 await go('AUTH-05',()=>err(login('rejected.test',doc.meta.testPassword),'ERR_LOGIN'));
 await go('REG-01',async()=>{const list=await req('admin','/registrations');assert.equal(list.total,3);assert(list.items.every(x=>!x.credential));await err(req('reader','/registrations'),'ERR_FORBIDDEN');});
 await go('REG-02',()=>err(request('POST','/registrations',{username:'x',real_name:'',password:'abc'},null),'ERR_VALIDATION'));
 await go('REG-03',()=>err(request('POST','/registrations',{username:'OWNER',real_name:'重名样本',password:'fixture002'},null),'ERR_DUPLICATE'));
 await go('REG-04',()=>err(req('admin','/registrations/reg-pending','PATCH',{status:'rejected',reason:'  '}),'ERR_REASON_REQUIRED'));
 await go('REG-05',async()=>{await req('admin','/registrations/reg-pending','PATCH',{status:'approved',reason:''});
   assert.equal((await login('pending.test',doc.meta.testPassword)).user.roles.join(','),'user');
   await err(req('admin','/registrations/reg-pending','PATCH',{status:'approved'}),'ERR_INVALID_ACTION');});
 await go('PAPER-01',async()=>{const all=await req('owner','/papers?page=1&page_size=3');const second=await req('owner','/papers?page=2&page_size=3');assert(all.total>3);assert(!all.items.some(x=>second.items.some(y=>x.id===y.id)));assert.equal((await req('owner','/papers?q='+encodeURIComponent('Δ'))).items[0].id,'p11');});
 await go('PAPER-02',async()=>{const p=await req('editor',paper(2));assert.equal(p.can_edit,true);assert.equal(p.can_manage,false);await err(req('editor',paper(10)),'ERR_FORBIDDEN');});
 await go('PAPER-03',async()=>{const p=await req('owner',paper(2));await err(req('owner',paper(2),'PATCH',{authors:[p.authors[0],p.authors[0]]}),'ERR_DUPLICATE_AUTHOR');await err(req('reader',paper(2)),'ERR_FORBIDDEN');});
 await go('BATCH-01',async()=>{const found=new Set((await req('admin','/batches?page_size=100')).items.map(x=>x.status));if(doc.meta.papers<=12&&R===1) for(const status of statuses)assert(found.has(status),status);const row=await req('owner',b(2));assert.equal(row.confirmed_count,A-1);assert.equal(row.author_count,A);assert(!row.allowed_actions.includes('submit'));});
 await go('BATCH-02',()=>err(call('owner',2,'submit'),'ERR_NOT_ALL_CONFIRMED'));
 await go('BATCH-03',()=>err(call('editor',2,'confirm'),'ERR_INVALID_ACTION'));
 await go('BATCH-04',async()=>{assert.equal((await req('external','/todos')).items.some(x=>x.id===b(2).split('/').pop()),true);
   const row=await call('external',2,'confirm');assert.equal(row.confirmed_count,A);assert.equal(row.status,'all_confirmed');});
 await go('BATCH-05',()=>err(call('external',2,'confirm'),'ERR_INVALID_ACTION'));
 await go('BATCH-06',async()=>{const row=await call('external',2,'unconfirm');assert.equal(row.confirmed_count,A-1);assert.equal(row.status,'pending_confirm');await call('external',2,'confirm');});
 await go('BATCH-07',async()=>{const row=await call('owner',2,'submit');assert.equal(row.status,'pending_review');assert(row.history.some(x=>x.action==='submit'));});
 await go('BATCH-08',()=>err(call('owner',2,'accept'),'ERR_INVALID_ACTION'));
 await go('BATCH-09',async()=>{assert.equal((await call('admin',2,'accept')).status,'reviewing');await err(call('admin',2,'return','  '),'ERR_REASON_REQUIRED');});
 await go('BATCH-10',async()=>{const result=await call('admin',2,'return','待补实测环境');assert.equal(result.status,'returned');assert(result.reviews.some(x=>x.reason==='待补实测环境'));await err(call('owner',2,'submit'),'ERR_INVALID_ACTION');});
 await go('BATCH-11',async()=>{const snap=(await req('owner',b(2))).snapshot;const previous=snap.paper.title;
   await req('owner',paper(2),'PATCH',{title:'修订后的论文标题'});assert.equal((await req('owner',b(2))).snapshot.paper.title,previous);
   const fresh=await req('owner','/batches','POST',{paper_id:'p2',version_ids:snap.versions.map(v=>v.id),run_ids:snap.runs.map(r=>r.id)});
   assert.equal(fresh.round,R+1);assert.equal(fresh.confirmed_count,0);assert.equal(fresh.snapshot.paper.title,'修订后的论文标题');});
 await go('BATCH-12',()=>err(req('owner','/batches','POST',{paper_id:'p2',version_ids:[],run_ids:[]}),'ERR_ACTIVE_BATCH'));
 await go('BATCH-13',()=>err(req('dual','/batches','POST',{paper_id:'p12',version_ids:[],run_ids:[]}),'ERR_NO_AUTHORS'));
 await go('BATCH-14',()=>err(req('owner','/batches','POST',{paper_id:'p9',version_ids:[],run_ids:[]}),'ERR_INCOMPLETE_SNAPSHOT'));
 await go('BATCH-15',async()=>{await err(call('external',3,'object',' '),'ERR_REASON_REQUIRED');assert.equal((await call('external',3,'object','请核对论文作者顺序')).status,'objection');});
 await go('BATCH-16',async()=>{assert.equal((await call('dual',4,'withdraw')).status,'withdrawn');await err(call('dual',4,'submit'),'ERR_INVALID_ACTION');});
 await go('BATCH-17',async()=>{const result=await call('admin',5,'approve','核对版本完整');assert.equal(result.status,'archived');assert(result.history.some(x=>x.action==='approve'));await err(call('admin',5,'approve'),'ERR_INVALID_ACTION');});
 await go('FILE-01',async()=>{const v=await req('reader',version(doc.meta.archiveData));const bytes=Buffer.from(await v.blob.arrayBuffer());
   const ref=doc.state.versions.find(x=>x.id===doc.meta.archiveData);assert.equal(createHash('sha256').update(bytes).digest('hex'),ref.sha256);assert.equal(v.filename,ref.filename);await err(req('reader',version(doc.meta.olderData)),'ERR_FORBIDDEN');});
 await go('FILE-02',async()=>{await err(req('outsider',version(doc.meta.archiveLog)),'ERR_FORBIDDEN');assert((await req('outsider',version('p9-v-code-'+R))).blob.size>0);assert((await req('reader',version('p9-v-dictionary-'+R))).blob.size>0);await err(req('outsider',version('p9-v-dictionary-'+R)),'ERR_FORBIDDEN');});
 await go('FILE-03',async()=>{const mid='p2-m-log';await err(req('owner','/versions','POST',fileForm(large(0),mid)),'ERR_FILE_REQUIRED');await err(req('owner','/versions','POST',fileForm(large(2000001),mid)),'ERR_FILE_TOO_LARGE');
   const up=await req('owner','/versions','POST',fileForm(large(2000000),mid));assert.equal(up.size,2000000);assert.equal(up.version,R+1);assert.equal(up.sha256,createHash('sha256').update(Buffer.alloc(2000000,97)).digest('hex'));});
 await go('RUN-01',async()=>{const r=await req('reader',trace(doc.meta.archiveResult));assert.equal(r.result_version_id,doc.meta.archiveResult);assert(r.environment.includes('Python 3.12'));assert(r.versions.some(x=>x.id===doc.meta.archiveData));assert(!r.versions.some(x=>x.id===doc.meta.archiveLog));});
 await go('RUN-02',async()=>{const run=doc.state.runs.find(x=>x.id==='p2-run-'+R);await err(req('owner','/runs','POST',{...run}),'ERR_DUPLICATE_RESULT');await err(req('owner','/runs','POST',{...run,data_version_id:'p9-v-data-'+R}),'ERR_INVALID_VERSION');});
 await go('RUN-03',()=>err(req('reader',trace(doc.meta.archiveLog)),'ERR_FORBIDDEN'));
 await go('SHARE-01',async()=>{await err(req('reader2',version(doc.meta.archiveData)),'ERR_FORBIDDEN');await err(req('reader2','/requests','POST',{version_id:doc.meta.archiveData,reason:'重复申请'}),'ERR_INVALID_REQUEST');
   await req('admin','/requests/req-pending','PATCH',{status:'approved',reason:'通过课程验收'});assert((await req('reader2',version(doc.meta.archiveData))).blob.size>0);
   await err(req('admin','/requests/req-pending','PATCH',{status:'approved',reason:'重复操作'}),'ERR_INVALID_ACTION');});
 await go('SHARE-02',async()=>{await err(req('reader','/requests','POST',{version_id:doc.meta.archiveLog,reason:''}),'ERR_INVALID_REQUEST');await req('reader','/requests','POST',{version_id:doc.meta.archiveLog,reason:'核对失败样本的日志'});
   const row=(await req('reader','/requests')).items.find(x=>x.version_id===doc.meta.archiveLog&&x.status==='pending');assert(row);
   await req('admin','/requests/'+row.id,'PATCH',{status:'rejected',reason:'本次仅提供结果'});await err(req('reader',version(doc.meta.archiveLog)),'ERR_FORBIDDEN');});
 await go('SHARE-03',()=>err(req('reader','/requests','POST',{version_id:'p1-v-data-'+R,reason:'尚未归档'}),'ERR_FORBIDDEN'));
 await go('AUDIT-01',async()=>{const stored=JSON.parse(storage.getItem(storeKey));const old=stored.batches.find(x=>x.id===b(2).split('/').pop());assert(old.history.some(x=>x.action==='unconfirm'));assert.equal(old.reviews.at(-1).reason,'待补实测环境');});
 return cases;
}

function percentile(samples,p){const sorted=[...samples].sort((a,b)=>a-b);return sorted[Math.max(0,Math.ceil(p*sorted.length)-1)];}
async function bench(doc,loops){
 const {request}=createMock(doc);
 const u=(await request('POST','/login',{username:'admin',password:'demo123'},null)).user;
 const failures=[];
 const metrics={};
 const paths={
   pageFirst:'/batches?page=1&page_size=8',
   pageLast:'/batches?page='+Math.ceil(doc.state.batches.length/8)+'&page_size=8',
   filtered:'/batches?status=archived&page_size=8',
   title:'/papers?q='+encodeURIComponent('研档合成论文')+'&page_size=8',
   trace:'/trace/'+doc.meta.archiveResult,
 };
 for(const [key,url] of Object.entries(paths)){
   const times=[];
   for(let n=0;n<loops+1;n++){
    const start=performance.now();try{
     const result=await request('GET',url,{},u);
     if(key==='pageFirst')assert.equal(result.total,doc.state.batches.length);
     if(key==='pageLast')assert.equal(result.items.length,doc.state.batches.length%8||8);
     if(key==='filtered')assert(result.items.length&&result.items.every(x=>x.status==='archived'));
     if(key==='title')assert(result.items.length>0);
     if(key==='trace')assert.equal(result.result_version_id,doc.meta.archiveResult);
    }catch(e){failures.push({key,iteration:n,error:e.message});}
    if(n>0)times.push(performance.now()-start);
   }
   const round=x=>Math.round(x*100)/100;
   metrics[key]={samples:times.length,p50_ms:round(percentile(times,0.5)),p95_ms:round(percentile(times,0.95)),max_ms:round(Math.max(...times))};
 }
 return {metrics,failures,max_rss_mib:Math.round(process.resourceUsage().maxRSS/1024)};
}
async function main(){
 const [file,...argv]=process.argv.slice(2);
 if(!file||argv.some(a=>!['--mock','--bench'].includes(a)&&!/^[1-9]\d*$/.test(a))) throw Error('用法：node verify.cjs <数据文件> [--mock] [--bench 次数]');
 const serialized=fs.readFileSync(file);
 const doc=JSON.parse(serialized);
 const start=performance.now();
 const report={profile:doc.meta.profile,seed:doc.meta.seed,bytes:serialized.length,counts:doc.meta.counts,integrity_assertions:verifyData(doc),validation_ms:Math.round(performance.now()-start)};
 if(argv.includes('--mock')){const cases=await exerciseMock(doc);report.mock_cases=cases.length;report.case_ids=cases;}
 if(argv.includes('--bench')){
  const loops=Number(argv[argv.indexOf('--bench')+1]);
  assert(Number.isInteger(loops)&&loops>0&&loops<=100,'bench 次数需 1–100');
  report.benchmark=await bench(doc,loops);
  if(report.benchmark.failures.length)process.exitCode=1;
 }
 console.log(JSON.stringify(report,null,2));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={verifyData,createMock,exerciseMock,bench};
