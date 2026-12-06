// Integration with D's frontend entry and local C-contract test double. Not C/MySQL.
const assert=require('node:assert/strict');
const http=require('node:http');
const net=require('node:net');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const path=require('node:path');
const httpOnly=process.argv.includes('--http-only');
const names={owner:'负责人',author2:'作者二',author3:'作者三',external:'外部作者',admin:'管理员',datauser:'数据使用者'};
const ids=Object.keys(names);
const authors=ids.slice(0,4).map((name,i)=>({person_id:i+1,name:names[name],author_order:i+1,affiliation:'示例研究所',is_corresponding:i===0}));
const paper={id:1,title:'工程仿真归档示例',owner_person_id:1,institute_id:9,authors};
const confirmed=new Set([1,2,3]);
let status='pending_confirm',reviews=[],accessRequest;
const dataV1={id:20,filename:'观测.csv',version_no:1,material_type:'data',visibility:'restricted',sha256:'v1'};
const dataV2={...dataV1,id:21,filename:'观测第二版.csv',version_no:2,sha256:'v2'};
const result={id:31,filename:'指标.csv',version_no:1,material_type:'result'};
const file='station,value\nA,12\n';
const upstream=http.createServer(async (req,res)=>{
 const route=req.url.split('?')[0].slice('/api/v1'.length);
 const actor=Number(req.headers['x-person-id']);
 const json=(status,data)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data));
 const body=async()=>{const chunks=[];for await(const c of req)chunks.push(c);return chunks.length?JSON.parse(Buffer.concat(chunks)):{};};
 if(route==='/auth/login'&&req.method==='POST'){
   const {username,password}=await body(),i=ids.indexOf(username);
   if(i===-1||password!=='test-pass')return json(401,{detail:'测试账号或密码不正确'});
   return json(200,{person_id:i+1,person_name:names[username],institute_id:9,
     roles:[{role:i===0?'owner':i===4?'admin':i===5?'data_user':'author',scope_id:9}]});
 }
 if(!actor)return json(401,{detail:'缺少测试会话'});
 const b={id:1,paper_id:1,batch_no:1,status,updated_at:'2026-01-01T00:00:00Z'};
 if(route.startsWith('/todo/'))return json(200,actor<=4?[{batch_id:1,my_state:confirmed.has(actor)?'confirmed':'pending'}]:[]);
 if(route==='/papers')return json(200,[paper]);
 if(route==='/papers/1')return json(200,paper);
 const archive={...b,id:2,batch_no:2,status:'archived'};
 if(route==='/papers/1/batches')return json(200,[archive,b]);
 if(route==='/batches/2')return json(200,{...archive,paper_snapshot:{title:paper.title},author_snapshot:authors,
   material_snapshot:[{...dataV2,id:901,material_version_id:21}],progress:{confirmed:4,total:4,all_confirmed:true}});
 if(route==='/papers/1/materials')return json(200,[{id:3,name:'观测数据',material_type:'data'}]);
 if(route==='/materials/3/versions')return json(200,[dataV1,dataV2]);
 if(route==='/materials/versions/21/permission')return json(200,{allowed:actor===5||actor===6&&accessRequest?.state==='approved'});
 if(route==='/materials/versions/20/permission')return json(200,{allowed:false});
 if(route==='/materials/versions/21/download'&&actor===6&&accessRequest?.state==='approved'){
   return res.writeHead(200,{'Content-Type':'text/csv','Content-Disposition':"attachment; filename=fixture.csv; filename*=UTF-8''"+encodeURIComponent(dataV2.filename)}).end(file);
 }
 if(/^\/materials\/versions\/(20|21)\/download$/.test(route))return json(403,{detail:'测试版本未授权'});
 if(route==='/institutes/9/access-requests'&&actor===5)return json(200,accessRequest?[accessRequest]:[]);
 if(route==='/persons/6/grants'&&actor===6)return json(200,accessRequest?.state==='approved'?[accessRequest]:[]);
 if(route==='/access/requests'&&req.method==='POST'&&actor===6){
   const d=await body();
   if(d.material_version_id!==21||!d.reason)return json(422,{detail:'请选择 V2 并填写理由'});
   accessRequest={id:7,applicant:names.datauser,filename:dataV2.filename,version:2,material_version_id:21,reason:d.reason,state:'pending'};
   return json(201,accessRequest);
 }
 if(route==='/access/requests/7/decide'&&req.method==='POST'&&actor===5){
   const d=await body();
   if(!accessRequest||d.decision!=='approve')return json(409,{detail:'未找到待审批的 V2'});
   accessRequest={...accessRequest,state:'approved',decision_note:d.note,reviewer:names.admin};
   return json(200,accessRequest);
 }
 if(route==='/papers/1/trace')return json(200,[{result_id:41,figure_no:'图 3',env:'Python 3.12'}]);
 if(route==='/results/41/trace')return json(200,{result:{id:41,result_version_id:31,figure_no:'图 3'},
   run:{env:'Python 3.12',data_version_id:21,params:'seed=2026'},data_version:dataV2,result_version:result});
 
 if(route==='/batches/1')return json(200,{...b,paper_snapshot:{title:paper.title},author_snapshot:authors,material_snapshot:[],
   progress:{confirmed:confirmed.size,total:4,all_confirmed:confirmed.size===4},reviews,
   confirmations:authors.map(a=>({person_id:a.person_id,state:confirmed.has(a.person_id)?'confirmed':'pending'}))});
 if(req.method==='POST'&&route==='/batches/1/confirm'){
   const d=await body();
   if(d.action!=='confirm'||actor!==4)return json(403,{detail:'测试角色不得确认'});
   confirmed.add(actor);status='all_confirmed';return json(200,{});
 }
 if(req.method==='POST'&&route==='/batches/1/submit'){
   if(actor!==1||status!=='all_confirmed')return json(409,{detail:'尚未全员确认'});
   status='pending_review';return json(200,{});
 }
 if(req.method==='POST'&&route==='/batches/1/accept'){
   if(actor!==5||status!=='pending_review')return json(409,{detail:'当前不能受理'});
   status='reviewing';return json(200,{});
 }
 if(req.method==='POST'&&route==='/batches/1/review'){
   const d=await body();
   if(actor!==5||status!=='reviewing'||d.decision!=='return'||!d.opinion)return json(422,{detail:'测试退回缺少意见'});
   status='returned';reviews=[{decision:'return',opinion:d.opinion,reviewer_name:'管理员',created_at:'2026-01-01T00:00:00Z'}];return json(200,{});
 }
 return json(404,{detail:'契约替身未模拟：'+route});
});
async function unusedPort(){
 const server=net.createServer();server.listen(0,'127.0.0.1');await once(server,'listening');
 const port=server.address().port;await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));return port;
}
async function main(){
 let front,browser;
 try{
   upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
   const port=await unusedPort(), base='http://127.0.0.1:'+port;
   front=spawn(process.execPath,[path.join(__dirname,'../../03_frontend/serve.cjs'),'--python'],{env:{...process.env,PORT:String(port),PYTHON_BACKEND_PORT:String(upstream.address().port)},stdio:['ignore','pipe','inherit']});
   await Promise.race([once(front.stdout,'data'),once(front,'exit').then(([code])=>{throw new Error('frontend exited: '+code);})]);
   const badOrigin=await fetch(base+'/api/v1/papers',{headers:{Origin:'https://example.invalid'}});
   assert.equal(badOrigin.status,403);
   assert.match(await (await fetch(base+'/config.js')).text(),/mode:"python"/);
   assert.match(await (await fetch(base+'/')).text(),/研档/);
   const viaProxy=(route,actor,options={})=>fetch(base+'/api/v1'+route,
     {...options,headers:{...(actor&&{'X-Person-Id':String(actor)}),...(options.headers||{})}});
   const loginFailure=await viaProxy('/auth/login',undefined,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'owner',password:'wrong'})});
   assert.equal(loginFailure.status,401);
   assert.equal((await loginFailure.json()).detail,'测试账号或密码不正确');
   assert.equal((await (await viaProxy('/batches/1',1)).json()).progress.confirmed,3);
   assert.equal((await viaProxy('/batches/1/submit',1,{method:'POST'})).status,409);
   if(httpOnly){
     const confirm=await viaProxy('/batches/1/confirm',4,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'confirm'})});
     assert.equal(confirm.status,200);
     assert.equal((await (await viaProxy('/batches/1',1)).json()).progress.confirmed,4);
     assert.equal((await viaProxy('/batches/1/submit',1,{method:'POST'})).status,200);
     console.log('PASS: local static entry, Python proxy, origin handling, FastAPI-style error forwarding, 3/4 rejection and 4/4 submit (C-contract double).');
     return;
   }
   const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
   browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||undefined});
   const page=await browser.newPage();
   page.setDefaultTimeout(8000);
   const errors=[];page.on('pageerror',err=>errors.push(err.message));
   const button=(label)=>page.getByRole('button',{name:label,exact:true});
   async function credentials(username,password){
     await page.getByLabel('账号名').fill(username);
     await page.locator('input[name=password]').fill(password);
     await button('登录').click();
   }
   async function login(username){
     await page.goto(base);
     if(await button('退出登录').count())await button('退出登录').click();
     await credentials(username,'test-pass');
     await page.getByRole('heading',{name:/你好/}).waitFor();
   }
   async function visit(progress){
     await page.goto(base+'/#/batch/1');
     await page.getByRole('heading',{name:'作者确认 · '+progress}).waitFor();
   }
   async function action(label,reason){
     await button(label).click();
     const modal=page.getByRole('dialog');
     if(reason)await modal.getByRole('textbox').fill(reason);
     await modal.getByRole('button',{name:'确认执行'}).click();
     await modal.waitFor({state:'hidden'});
   }
   await page.goto(base);
   await credentials('owner','bad-password');
   await page.getByText('测试账号或密码不正确',{exact:true}).waitFor();
   await login('owner');await visit('3 / 4');
   assert.equal(await button('提交审核').count(),0);
   const blocked=await page.request.post(base+'/api/v1/batches/1/submit',{headers:{'X-Person-Id':'1'}});
   assert.equal(blocked.status(),409);
   await login('external');await visit('3 / 4');await action('确认本人');
   await login('owner');await visit('4 / 4');await action('提交审核');
   await login('admin');await visit('4 / 4');await action('受理审核');
   await action('退回修改','缺少运行环境说明');
   await page.getByRole('heading',{name:'历史快照'}).waitFor();
   await page.getByText('缺少运行环境说明',{exact:true}).waitFor();
   await login('datauser');
   await page.goto(base+'/#/sharing');
   await page.getByRole('heading',{name:'材料共享'}).waitFor();
   assert.equal(await button('申请访问').count(),1);
   await action('申请访问','复核图 3 使用的观测数据');
   await login('admin');
   await page.goto(base+'/#/sharing');
   await page.getByRole('heading',{name:'访问审批'}).waitFor();
   await action('批准','只批准 V2');
   await login('datauser');
   await page.goto(base+'/#/sharing');
   await page.getByRole('heading',{name:'我的已获授权'}).waitFor();
   const granted=page.getByRole('row').filter({hasText:'只批准 V2'});
   const [download]=await Promise.all([page.waitForEvent('download'),granted.getByRole('button',{name:'下载'}).click()]);
   assert.equal(download.suggestedFilename(),dataV2.filename);
   const content=await require('node:fs/promises').readFile(await download.path(),'utf8');
   assert.equal(content,file);
   const v1=await page.request.get(base+'/api/v1/materials/versions/20/download',{headers:{'X-Person-Id':'6'}});
   assert.equal(v1.status(),403);
   await page.goto(base+'/#/experiments');
   await page.getByRole('link',{name:'结果追溯'}).click();
   await page.getByRole('heading',{name:'实验结果追溯'}).waitFor();
   await page.getByText(dataV2.filename,{exact:true}).waitFor();
   await page.getByText('Python 3.12',{exact:true}).waitFor();
   assert.deepEqual(errors,[]);
   console.log('PASS: frontend + local C-contract double; login errors, 3/4 rejection, 4/4 submit, review/returned snapshot, V2-only download, V1 denial and result tracing.');
 }finally{
   await browser?.close();
   front?.kill();
   if(upstream.listening)await new Promise(resolve=>upstream.close(resolve));
 }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
