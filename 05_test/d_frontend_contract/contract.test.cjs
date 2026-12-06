const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const code=readFileSync(path.join(__dirname,'../../03_frontend/python-api.js'),'utf8');
const makeAdapter=(send,user)=>{const window={};vm.runInNewContext(code,{window,URL,URLSearchParams,FormData});return window.createPythonApi(send,user);};
const plain=x=>JSON.parse(JSON.stringify(x));
const paper=(id=1)=>({id,owner_person_id:1,owner_name:'负责人',institute_id:9,title:'论文 '+id});
const batch=(id=1,paper_id=1)=>({id,paper_id,batch_no:id,status:'pending_confirm',updated_at:'2026-01-01T00:00:00Z'});

test('分页先筛摘要再取详情；并发 GET 不超过 6；历史搜索使用冻结标题',async()=>{
 const owner={id:'1',grants:[]};
 const ps=Array.from({length:24},(_,i)=>paper(i+1));
 let active=0, peak=0, details=0;
 const api=makeAdapter(async (method,p,_body,_download,actor)=>{
   assert.equal(method,'GET');assert.equal(actor,owner);
   active++;peak=Math.max(peak,active);
   await new Promise(r=>setTimeout(r,2));
   active--;
   if(p==='/papers')return ps;
   if(p.startsWith('/papers/')){const id=Number(p.split('/')[2]);return Array.from({length:4},(_,i)=>batch(id*10+i,id));}
   if(p.startsWith('/batches/')){
     details++;
     const id=Number(p.split('/')[2]),data=batch(id,Math.floor(id/10));
     return {...data,paper_snapshot:{title:id===10?'第一版标题':'冻结 '+id}};
   }
   assert.fail('unexpected '+p);
 },()=>owner);
 const list=await api('GET','/batches?page=2&page_size=8');
 assert.equal(list.total,96);
 assert.equal(list.items.length,8);
 assert.equal(details,8);
 assert.ok(peak>1&&peak<=6);
 const search=await api('GET','/batches?q='+encodeURIComponent('第一版标题'));
 assert.equal(search.total,1);
 assert.equal(search.items[0].id,'10');
});

test('批次动作、后端拒绝、审核错误、材料申请使用 C 契约',async()=>{
 const owner={id:'1',grants:[]}, external={id:'4',grants:[]}, admin={id:'5',grants:[{role:'admin',scope_id:9}]};
 let actor=owner,state='pending_confirm',done=3;
 const writes=[];
 const api=makeAdapter(async (method,p,body)=>{
   if(p==='/papers/1')return paper();
   if(p==='/batches/1'&&method==='GET')return {...batch(),status:state,progress:{confirmed:done,total:4,all_confirmed:done===4},
     author_snapshot:[1,2,3,4].map((person_id,i)=>({person_id,name:'作者'+person_id,author_order:i+1})),
     confirmations:[1,2,3,4].map(person_id=>({person_id,state:person_id<=done?'confirmed':'pending'})),
     reviews:state==='returned'?[{decision:'return',reviewer_name:'管理员',opinion:'缺少运行环境说明'}]:[]};
   writes.push([method,p,plain(body??null)]);
   if(p==='/batches/1/submit'){
      if(done!==4)throw new Error('尚未全员确认');
      state='pending_review';return {};
   }
   if(p==='/batches/1/confirm'){done=4;state='all_confirmed';return {};}
   if(p==='/batches/1/accept'){state='reviewing';return {};}
   if(p==='/batches/1/review'){state='returned';return {};}
   if(p.startsWith('/access/requests'))return {};
   assert.fail('unexpected '+p);
 },()=>actor);
 let b=await api('GET','/batches/1');
 assert.equal(b.author_count,4);assert.equal(b.confirmed_count,3);
 assert.equal(b.allowed_actions.includes('submit'),false);
 // An independent API rejection still reaches the adapter; hiding a button is not auth.
 await assert.rejects(api('POST','/batches/1/submit'),/尚未全员确认/);
 actor=external;
 assert.ok((await api('GET','/batches/1')).allowed_actions.includes('confirm'));
 await api('POST','/batches/1/confirm',{reason:''});
 actor=owner;
 assert.ok((await api('GET','/batches/1')).allowed_actions.includes('submit'));
 await api('POST','/batches/1/submit');
 actor={id:'5',grants:[{role:'admin',scope_id:10}]};
 assert.equal((await api('GET','/batches/1')).allowed_actions.includes('accept'),false);
 actor=admin;
 assert.ok((await api('GET','/batches/1')).allowed_actions.includes('accept'));
 await api('POST','/batches/1/accept');
 await api('POST','/batches/1/return',{reason:'缺少运行环境说明'});
 b=await api('GET','/batches/1');
 assert.equal(b.status,'returned');
 assert.equal(b.reviews[0].reason,'缺少运行环境说明');
 await assert.rejects(api('POST','/requests',{version_id:'9007199254740993'}),/有效的正整数/);
 await api('POST','/requests',{version_id:'321',reason:'复现'});
 await api('PATCH','/requests/22',{status:'approved',reason:'批准指定版本'});
 assert.deepEqual(writes,[
   ['POST','/batches/1/submit',null],
   ['POST','/batches/1/confirm',{action:'confirm',opinion:''}],
   ['POST','/batches/1/submit',null],
   ['POST','/batches/1/accept',null],
   ['POST','/batches/1/review',{decision:'return',opinion:'缺少运行环境说明'}],
   ['POST','/access/requests',{material_version_id:321,reason:'复现'}],
   ['POST','/access/requests/22/decide',{decision:'approve',note:'批准指定版本'}],
 ]);
});

test('归档目录按真实版本编号匹配，拒绝无指纹/歧义的旧快照，逐版本取权限',async()=>{
 const owner={id:'1',grants:[]};
 const datum={material_type:'data',filename:'同名数据.csv',version_no:2,sha256:'sha',visibility:'restricted'};
 const paths=[];
 const api=makeAdapter(async (_method,p)=>{
   paths.push(p);
   switch(p){
   case '/papers': return [paper()];
   case '/papers/1/batches': return [{...batch(),status:'archived'}];
   case '/batches/1': return {...batch(),status:'archived',material_snapshot:[
     {...datum,id:900,material_version_id:21}, // C's frozen row identity can differ from live ID.
     {...datum,id:901}, // Cannot match this legacy row to just one version.
     {id:902,material_type:'data',filename:'无摘要.csv',version_no:1},
   ]};
   case '/papers/1/materials':return [{id:3,material_type:'data',name:'观测数据'}];
   case '/materials/3/versions': return [{...datum,id:20},{...datum,id:21},{id:22,filename:'无摘要.csv',version_no:1}];
   case '/materials/versions/21/permission':return {allowed:false};
   default:assert.fail('unexpected '+p);
   }
 },()=>owner);
 const result=await api('GET','/catalog');
 assert.deepEqual(plain(result.items.map(v=>[v.id,v.can_download])),[['21',false]]);
 assert.equal(paths.filter(p=>p.endsWith('/permission')).length,1);
});

test('切换身份后，排队中的旧请求不会使用新身份',async()=>{
 const owner={id:'1',grants:[]}, external={id:'4',grants:[]};
 let actor=owner,release;
 const hold=new Promise(resolve=>{release=resolve;});
 const called=[];
 const api=makeAdapter(async (_method,p,_body,_download,requestActor)=>{
   if(p==='/papers')return Array.from({length:18},(_,i)=>paper(i+1));
   called.push(requestActor.id);
   await hold;
   return [];
 },()=>actor);
 const result=api('GET','/batches');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(called.length,6);
 actor=external;
 release();
 await assert.rejects(result,/登录身份已切换/);
 assert.deepEqual(called,['1','1','1','1','1','1']);
});

test('C 的 coauthor 映射、跨研究所兼任、访问审批与本人授权分开',async()=>{
 const actor={id:'3',name:'张研',institute_id:'1',grants:[{role:'admin',scope_id:2},{role:'admin',scope_id:4},{role:'data_user',scope_id:0}]};
 const seen=[];
 const api=makeAdapter(async (_method,p)=>{
   seen.push(p);
   if(p==='/auth/login')return {person_id:3,person_name:'张研',institute_id:1,roles:[{role:'coauthor',scope_id:8},{role:'maintainer',scope_id:8}]};
   if(p==='/institutes/2/access-requests')return [{id:1,material_version_id:9,state:'pending',filename:'先申请.csv'}];
   if(p==='/institutes/4/access-requests')return [{id:2,material_version_id:10,state:'pending',filename:'后申请.csv'}];
   if(p==='/persons/3/grants')return [{material_version_id:6,filename:'本人授权.csv',granted_at:'2026-01-01T00:00:00Z'}];
   assert.fail('unexpected '+p);
 },()=>actor);
 assert.deepEqual(plain((await api('POST','/login',{username:'zhang',password:'test-pass'})).user.roles),['author','editor']);
 const review=await api('GET','/requests?page_size=1');
 assert.equal(review.total,2);
 assert.equal(review.items[0].version_id,'10');
 const mine=await api('GET','/requests?view=mine');
 assert.equal(mine.total,1);
 assert.equal(mine.items[0].applicant,'张研');
 assert.equal(mine.items[0].decided_at,'2026-01-01T00:00:00Z');
 assert.ok(!seen.includes('/institutes/1/access-requests'));
});
