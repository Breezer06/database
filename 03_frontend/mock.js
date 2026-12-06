(() => {
const fixtureKey=window.CONFIG?.dataset?.key;
const key=fixtureKey||'research-deposit-demo-v1';
const filePrefix=fixtureKey?fixtureKey+':file:':'deposit-file:';
const storedState=()=>localStorage.getItem(key)||(fixtureKey?localStorage.getItem(key+':baseline'):null)||JSON.stringify(initial());
const people = ['许知行','林清禾','周予安','陈思远','沈文静','顾研','宋宁'].map((name,i)=>({id:String(i+1),name,number:'R'+(101+i),affiliation:i===3?'海东大学':'计算科学研究所',category:i===3?'外部':'内部',active:true}));
const identities = ['owner','author1','author2','external','admin','user','editor'].map((username,i)=>({username,id:String(i+1),name:people[i].name,role:['owner','author','author','author','admin','user','editor'][i]}));
const authors = people.slice(0,4).map((p,i)=>({person_id:p.id,name:p.name,affiliation:p.affiliation,order:i+1,corresponding:i===0}));
const types=['paper','code','data','config','log','result'];
const materials=types.map((type,i)=>({id:'m'+(i+1),paper_id:'p1',name:['论文投稿稿','训练代码','气象观测数据','实验配置','运行日志','验证集结果'][i],type,visibility:'restricted'}));
const versions=materials.map((m,i)=>({id:'v'+(i+1),material_id:m.id,version:1,filename:['manuscript.md','train.py','observations.csv','config.json','run.log','metrics.csv'][i],format:['md','py','csv','json','log','csv'][i],size:12,sha256:'b666126f86e37996e33957115cc10cfa0e0b1bb34183efa2088fa9ce792a6a9d',storage_key:m.id+'/1',uploader:'许知行',created_at:'2026-11-19T10:00:00+08:00',notes:'初次登记'}));
const paper={id:'p1',title:'面向城市微气候的多源观测融合研究',owner_id:'1',owner:'许知行',institute_id:'i1',abstract:'融合地面传感器与遥感观测，评估城市街区温度估计的可复现性。',keywords:'微气候，数据融合',direction:'环境计算',venue:'城市计算研讨会',publication_status:'准备投稿',doi:'',visibility:'restricted',authors};
const task={id:'t1',paper_id:'p1',name:'城市温度预测验证',purpose:'验证融合模型的预测误差',method:'固定随机种子和验证集',metrics:'MAE'};
const run={id:'r1',task_id:'t1',paper_id:'p1',name:'基线运行',code_version_id:'v2',data_version_id:'v3',config_version_id:'v4',log_version_id:'v5',result_version_id:'v6',parameters:'seed=42，batch_size=32',environment:'Ubuntu 22.04 / CPU',started_at:'2026-11-19T11:00',ended_at:'2026-11-19T11:10',status:'completed',figure:'图 3'};
function initial(){
 return {institutes:[{id:'i1',name:'计算科学研究所',description:'跨学科科研数据管理',director:'沈文静'}],people,accounts:identities.map(x=>({...x,person_id:x.id,active:true})),papers:[paper],materials,versions,tasks:[task],runs:[run],requests:[],batches:[{id:'b1',paper_id:'p1',round:1,status:'pending_confirm',updated_at:'2026-11-19T12:00:00+08:00',snapshot:{paper,authors,versions,runs:[run]},confirmations:authors.slice(0,3).map(x=>({person_id:x.person_id,status:'confirmed',time:'2026-11-19T12:00:00+08:00',reason:''})),history:[],reviews:[]}]};
}
function archivedExample(){
 const state=initial();
 const first=state.batches[0];
 const oldEnvironment=first.snapshot.runs[0].environment;
 const updatedRun={...state.runs[0],environment:oldEnvironment+' / Python 3.12'};
 const at='2026-11-20T12:00:00+08:00';
 const event=(action,actor,reason='')=>({action,actor,time:at,reason});
 const confirmed=authors.map(a=>({person_id:a.person_id,status:'confirmed',time:at,reason:''}));
 first.status='returned';
 first.confirmations=confirmed;
 first.reviews=[event('accept','沈文静'),event('return','沈文静','缺少 Python 版本说明')];
 first.history=[event('submit','许知行'),...first.reviews];
 const secondData={...state.versions[2],id:'v7',version:2,filename:'observations-v2.csv',storage_key:'m3/2',notes:'清理缺失观测后登记的新版本'};
 const resultV2={...state.versions[5],id:'v8',version:2,filename:'metrics-v2.csv',storage_key:'m6/2',notes:'第二轮结果'};
 state.versions=[...state.versions,secondData,resultV2];
 const secondRun={...updatedRun,id:'r2',data_version_id:'v7',result_version_id:'v8'};
 state.runs=[...state.runs,secondRun];
 const reviews=[event('accept','沈文静'),event('approve','沈文静','已核对运行环境与版本关联')];
 state.batches.push({
   ...first,id:'b2',round:2,status:'archived',updated_at:at,
   snapshot:{paper,authors,versions:[...state.versions],runs:[secondRun]},
   confirmations:confirmed,reviews,history:[event('start','许知行'),event('submit','许知行'),...reviews]
 });
 return state;
}
const roleList=account=>account?.roles?.length?account.roles:[account?.role].filter(Boolean);
const hasRole=(account,role)=>roleList(account).includes(role);
const now=()=>new Date().toISOString();
const uid=()=>globalThis.crypto?.randomUUID?.() || Date.now()+'-'+Math.random();
const terminal=['objection','returned','withdrawn','archived'];
const confirmation=['pending_confirm','all_confirmed'];
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const check=(ok,code,message)=>{if(!ok)fail(code,message);};
async function derivePassword(password,salt){
 check(globalThis.crypto?.subtle,'ERR_AUTH_CONTEXT','请通过本地 HTTP 服务打开演示。');
 const bytes=new TextEncoder();
 const base=await crypto.subtle.importKey('raw',bytes.encode(password),'PBKDF2',false,['deriveBits']);
 const hash=await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes.encode(salt),iterations:100000,hash:'SHA-256'},base,256);
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
}
const deny=ok=>check(ok,'ERR_FORBIDDEN','当前账号无权执行此操作。');
const find=(list,id)=>{const item=list.find(x=>x.id===id);check(item,'ERR_NOT_FOUND','记录不存在，请返回列表刷新。');return item;};
const put=(list,body,id)=>{if(id)Object.assign(find(list,id),body);else list.push({...body,id:uid()});};
function actions(b,p,u){
 const mine=b.snapshot.authors.some(a=>a.person_id===u.id);
 const confirmed=b.confirmations.some(c=>c.person_id===u.id&&c.status==='confirmed');
 return [
 ...(mine&&confirmation.includes(b.status)?[confirmed?'unconfirm':'confirm','object']:[]),
 ...(p.owner_id===u.id&&b.status==='all_confirmed'?['submit']:[]),
 ...(p.owner_id===u.id&&[...confirmation,'pending_review'].includes(b.status)?['withdraw']:[]),
 ...(hasRole(u,'admin')&&b.status==='pending_confirm'?['remind']:[]),
 ...(hasRole(u,'admin')&&b.status==='pending_review'?['accept']:[]),
 ...(hasRole(u,'admin')&&b.status==='reviewing'?['approve','return']:[])
 ];
}
function summary(b,p,u){return {...b,title:b.snapshot.paper.title,confirmed_count:b.confirmations.filter(c=>c.status==='confirmed').length,author_count:b.snapshot.authors.length,allowed_actions:actions(b,p,u)};}
window.mockRequest=async (method,path,body,u)=>{
 const state=JSON.parse(storedState());
 const save=()=>localStorage.setItem(key,JSON.stringify(state));
 const url=new URL(path,'https://local.invalid');
 const [,resource,id,action]=url.pathname.split('/');
 const isAdmin=hasRole(u,'admin');
 const owns=p=>p.owner_id===u.id;
 const related=p=>p.authors.some(a=>a.person_id===u.id)||state.batches.some(b=>b.paper_id===p.id&&b.snapshot.authors.some(a=>a.person_id===u.id));
 const edits=p=>owns(p)||p.editor_ids?.includes(u.id);
 const view=p=>isAdmin||edits(p)||related(p);
 const project=pid=>find(state.papers,pid);
 const archivedVersion=v=>state.batches.some(b=>b.status==='archived'&&b.snapshot.versions.some(x=>x.id===v.id));
 const canDownload=v=>{
   const m=find(state.materials,v.material_id), p=project(m.paper_id);
   return isAdmin||edits(p)||state.batches.some(b=>b.paper_id===p.id&&b.snapshot.authors.some(a=>a.person_id===u.id)&&b.snapshot.versions.some(x=>x.id===v.id))||
     (archivedVersion(v)&&(['public',...(state.people.find(person=>person.id===u.id)?.category==='外部'?[]:['institute'])].includes(m.visibility)||(m.visibility==='project'&&related(p))||state.requests.some(r=>r.version_id===v.id&&r.applicant_id===u.id&&r.status==='approved')));
 };
 if(resource==='login'){
   const account=state.accounts.find(a=>a.username===body.username&&a.active);
   const valid=account&&(account.credential?account.credential.hash===await derivePassword(body.password,account.credential.salt):(account.password||'demo123')===body.password);
   if(!valid&&state.registrations?.some(r=>r.username===body.username&&r.status==='pending')){
     fail('ERR_REGISTRATION_PENDING','注册申请正在审核，通过后即可登录。');
   }
   check(valid,'ERR_LOGIN','账号、密码错误或账号已停用。');
   const person=find(state.people,account.person_id);
   return {token:'demo:'+account.id,user:{id:person.id,name:person.name,role:roleList(account)[0],roles:roleList(account),username:account.username}};
 }
 if(resource==='registrations'&&method==='POST'&&!id){
   const username=String(body.username||'').trim(), real_name=String(body.real_name||'').trim(), password=body.password;
   check(/^[A-Za-z0-9_.-]{3,32}$/.test(username)&&real_name&&real_name.length<=60&&typeof password==='string'&&password.length>=8&&password.length<=128,'ERR_VALIDATION','请检查账号名、真实姓名和密码长度。');
   const salt=uid(), hash=await derivePassword(password,salt);
   const fresh=JSON.parse(storedState());
   fresh.registrations??=[];
   check(!fresh.accounts.some(a=>a.username.toLowerCase()===username.toLowerCase())&&!fresh.registrations.some(r=>r.username.toLowerCase()===username.toLowerCase()&&r.status==='pending'),'ERR_DUPLICATE','此账号名已使用或已有待审核申请。');
   fresh.registrations.push({id:uid(),username,real_name,credential:{salt,hash},status:'pending',created_at:now()});
   localStorage.setItem(key,JSON.stringify(fresh));return {};
 }
 deny(Boolean(u)&&state.accounts.some(a=>a.active&&a.username===u.username&&[...roleList(a)].sort().join() === [...roleList(u)].sort().join()));
 if(resource==='registrations'){
   deny(isAdmin);
   state.registrations??=[];
   if(method==='PATCH'&&id){
     const row=find(state.registrations,id);
     check(row.status==='pending','ERR_INVALID_ACTION','该注册申请已处理，请刷新。');
     const reason=String(body.reason||'').trim();
     check(['approved','rejected'].includes(body.status)&&(body.status!=='rejected'||reason),'ERR_REASON_REQUIRED','拒绝申请时请填写原因。');
     if(body.status==='approved'){
       check(!state.accounts.some(a=>a.username.toLowerCase()===row.username.toLowerCase()),'ERR_DUPLICATE','此账号名已被使用。');
       const personId=uid();
       state.people.push({id:personId,name:row.real_name,category:'外部',active:false});
       state.accounts.push({id:uid(),username:row.username,name:row.real_name,person_id:personId,role:'user',active:true,credential:row.credential,history:[{actor:u.name,time:now(),role:'user',active:true}]});
     }
     delete row.credential;
     Object.assign(row,{status:body.status,reason,reviewer:u.name,decided_at:now()});
     save();return {};
   }
   check(method==='GET'&&!id,'ERR_NOT_FOUND','接口不存在。');
 }
 if(resource==='reset'){if(!fixtureKey&&body.scenario==='archived')localStorage.setItem(key,JSON.stringify(archivedExample()));else localStorage.removeItem(key);for(const k of Object.keys(localStorage))if(k.startsWith(filePrefix))localStorage.removeItem(k);return {};}
 if(resource==='batches'&&id){
   const b=find(state.batches,id),p=project(b.paper_id);
   deny(isAdmin||edits(p)||b.snapshot.authors.some(a=>a.person_id===u.id));
   if(method==='GET')return summary(b,p,u);
   check(actions(b,p,u).includes(action),action==='submit'&&owns(p)&&b.status==='pending_confirm'?'ERR_NOT_ALL_CONFIRMED':'ERR_INVALID_ACTION',action==='submit'&&owns(p)&&b.status==='pending_confirm'?'仍有作者未确认，无法提交审核。':'当前状态或当前身份不允许此操作，请刷新后重试。');
   if(['object','return'].includes(action))check(body.reason?.trim(),'ERR_REASON_REQUIRED','请填写具体理由。');
   if(['confirm','unconfirm','object'].includes(action)){
     const status={confirm:'confirmed',unconfirm:'pending',object:'objection'}[action];
     const row={person_id:u.id,status,time:now(),reason:body.reason||''};
     b.confirmations=b.confirmations.filter(c=>c.person_id!==u.id).concat(row);
     b.status=action==='object'?'objection':b.snapshot.authors.length&&b.confirmations.filter(c=>c.status==='confirmed').length===b.snapshot.authors.length?'all_confirmed':'pending_confirm';
   }else if(action!=='remind'){
     b.status={submit:'pending_review',withdraw:'withdrawn',accept:'reviewing',approve:'archived',return:'returned'}[action];
     if(['accept','approve','return'].includes(action))b.reviews.push({action,actor:u.name,time:now(),reason:body.reason||''});
   }
   b.updated_at=now();b.history.push({action,actor:u.name,time:b.updated_at,reason:body.reason||''});save();return summary(b,p,u);
 }
 if(resource==='versions'&&id&&action==='download'){
   const v=find(state.versions,id);deny(canDownload(v));
   const saved=localStorage.getItem(filePrefix+id);
   if(saved)return {blob:await (await fetch(saved)).blob(),filename:v.filename};
   return {blob:new Blob([v.content||'demo sample\n']),filename:v.filename};
 }
 if(resource==='trace'&&id){
   const v=find(state.versions,id),m=find(state.materials,v.material_id);
   deny(view(project(m.paper_id))||canDownload(v));
   const r=state.batches.filter(b=>b.status==='archived').flatMap(b=>b.snapshot.runs).find(x=>x.result_version_id===id)||state.runs.find(x=>x.result_version_id===id);
   check(r,'ERR_NOT_FOUND','此结果版本尚未关联实验运行。');
   return {...r,versions:['code','data','config','log','result'].map(k=>r[k+'_version_id']).filter(Boolean).map(x=>find(state.versions,x)).filter(v=>view(project(m.paper_id))||canDownload(v))};
 }
 if(method==='GET'){
   if(['institutes','people','accounts'].includes(resource))deny(isAdmin||resource!=='accounts'&&hasRole(u,'owner'));
   if(resource==='papers'&&id){
     const p=project(id);deny(view(p));return {...p,can_edit:!!edits(p),can_manage:owns(p)};
   }
   let rows=state[resource]||[]; if(resource==='accounts'||resource==='registrations')rows=rows.map(({password,credential,...a})=>a);
   if(resource==='papers')rows=rows.filter(view).map(p=>({...p,status:[...state.batches].reverse().find(b=>b.paper_id===p.id)?.status||'draft'}));
   if(resource==='batches'||resource==='todos'){
     rows=state.batches.filter(b=>resource==='todos'?b.snapshot.authors.some(a=>a.person_id===u.id):isAdmin||edits(project(b.paper_id))||b.snapshot.authors.some(a=>a.person_id===u.id)).map(b=>summary(b,project(b.paper_id),u));
     if(resource==='todos')rows=rows.filter(b=>b.allowed_actions.includes('confirm'));
   }
   if(['materials','tasks','runs'].includes(resource))rows=rows.filter(x=>isAdmin||edits(project(x.paper_id)));
   if(resource==='versions')rows=rows.filter(x=>{const m=find(state.materials,x.material_id);return isAdmin||edits(project(m.paper_id));});
   if(resource==='catalog')rows=state.versions.filter(archivedVersion).map(v=>{const m=find(state.materials,v.material_id);return {...v,name:m.name,type:m.type,visibility:m.visibility,can_download:canDownload(v)};});
   if(resource==='requests')rows=rows.filter(x=>isAdmin||x.applicant_id===u.id);
   for(const [k,q] of url.searchParams){
     if(!q||['page','page_size'].includes(k))continue;
     if(k==='q')rows=rows.filter(x=>[x.title,x.name,x.filename,x.applicant,x.filename&&x.version!=null?x.filename+' · V'+x.version:null].some(s=>s?.toLowerCase().includes(q.toLowerCase())));
     else if(k==='author_id')rows=rows.filter(x=>x.authors?.some(a=>a.person_id===q));
     else rows=rows.filter(x=>String(x[k])===q);
   }
   const size=Number(url.searchParams.get('page_size'))||8,page=Number(url.searchParams.get('page'))||1;
   return {items:rows.slice((page-1)*size,page*size),total:rows.length};
 }
 if(['institutes','people','accounts'].includes(resource)){
   deny(isAdmin);if(resource==='accounts'){
     check(Array.isArray(body.roles)&&body.roles.length&&body.roles.every(role=>['admin','owner','author','editor','user'].includes(role)),'ERR_VALIDATION','请至少选一个有效角色。');
     body.roles=[...new Set(body.roles)];
     body.role=body.roles[0];
     check(!state.accounts.some(a=>a.username===body.username&&a.id!==id),'ERR_DUPLICATE','用户名已存在。');
     const previous=id?find(state.accounts,id):null;
     if(!body.password){if(previous)delete body.password;else body.password='demo123';}
     if(previous&&body.password)delete previous.credential;
     body.name=find(state.people,body.person_id).name;
     body.history=[...(previous?.history||[]),{actor:u.name,time:now(),roles:body.roles,active:body.active}];
   }
   put(state[resource],body,id);
 }else if(resource==='papers'){
   if(id){const p=project(id);deny(edits(p));if(!owns(p))for(const k of ['authors','editor_ids','visibility','owner_id','institute_id'])delete body[k];}
   else deny(hasRole(u,'owner'));
   if(body.authors)check(new Set(body.authors.map(a=>a.person_id)).size===body.authors.length,'ERR_DUPLICATE_AUTHOR','同一作者只能添加一次。');
   put(state.papers,{...body,...(!id?{owner_id:u.id,owner:u.name}:{})},id);
 }else if(['materials','tasks','runs'].includes(resource)){
   deny(edits(project(body.paper_id)));
   if(id)deny(find(state[resource],id).paper_id===body.paper_id);
   if(resource==='runs'){
     deny(find(state.tasks,body.task_id).paper_id===body.paper_id);
     for(const type of ['code','data','config','log','result']){
       const v=find(state.versions,body[type+'_version_id']),m=find(state.materials,v.material_id);
       check(m.type===type&&m.paper_id===body.paper_id,'ERR_INVALID_VERSION','请选择同论文内对应类型的材料版本。');
     }
     check(!state.runs.some(r=>r.id!==id&&r.result_version_id===body.result_version_id),'ERR_DUPLICATE_RESULT','结果版本已关联到另一运行。');
   }
   put(state[resource],body,id);
 }else if(resource==='versions'){
   const m=find(state.materials,body.get('material_id'));deny(edits(project(m.paper_id)));
   const file=body.get('file');check(file?.size,'ERR_FILE_REQUIRED','请选择非空文件。');
   check(file.size<=2000000,'ERR_FILE_TOO_LARGE','演示模式支持 2 MB 内的文件。');
   const bytes=await file.arrayBuffer();
   check(crypto.subtle,'ERR_UPLOAD_CONTEXT','请通过 localhost 打开页面后上传。');
   const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
   const fresh=JSON.parse(storedState());
   const version=Math.max(0,...fresh.versions.filter(v=>v.material_id===m.id).map(v=>v.version))+1;
   const v={id:uid(),material_id:m.id,version,filename:file.name,format:file.name.split('.').pop(),size:file.size,sha256,storage_key:m.id+'/'+version,uploader:u.name,created_at:now(),notes:body.get('notes')};
   localStorage.setItem(filePrefix+v.id,data);
   fresh.versions.push(v);localStorage.setItem(key,JSON.stringify(fresh));return v;
 }else if(resource==='batches'){
   const p=project(body.paper_id);deny(owns(p));
   check(p.authors.length,'ERR_NO_AUTHORS','请先为论文添加作者。');
   const previous=state.batches.filter(b=>b.paper_id===p.id);
   check(previous.every(b=>terminal.includes(b.status)),'ERR_ACTIVE_BATCH','请先结束当前批次。');
   const selected=body.version_ids.map(x=>find(state.versions,x));
   const runs=body.run_ids.map(x=>find(state.runs,x));
   deny(selected.every(v=>find(state.materials,v.material_id).paper_id===p.id)&&runs.every(r=>r.paper_id===p.id));
   check(types.every(t=>selected.some(v=>find(state.materials,v.material_id).type===t))&&runs.length&&runs.every(r=>r.parameters&&r.environment&&['code','data','config','log','result'].every(k=>body.version_ids.includes(r[k+'_version_id']))),'ERR_INCOMPLETE_SNAPSHOT','须选齐六类材料、至少一次运行及该运行引用的全部版本。');
   const b={id:uid(),paper_id:p.id,round:Math.max(0,...previous.map(x=>x.round))+1,status:'pending_confirm',updated_at:now(),snapshot:{paper:p,authors:p.authors,versions:selected,runs},confirmations:[],history:[{action:'start',actor:u.name,time:now(),reason:''}],reviews:[]};
   state.batches.push(b);save();return summary(b,p,u);
 }else if(resource==='requests'){
   if(id){
     deny(isAdmin);const r=find(state.requests,id);
     check(r.status==='pending','ERR_INVALID_ACTION','该申请已经处理。');
     check(['approved','rejected'].includes(body.status)&&body.reason?.trim(),'ERR_REASON_REQUIRED','请填写审批意见。');
     Object.assign(r,{status:body.status,decision_reason:body.reason,decided_at:now(),reviewer:u.name});
   }else{
     const v=find(state.versions,body.version_id);deny(archivedVersion(v));
     check(!canDownload(v)&&body.reason?.trim()&&!state.requests.some(r=>r.version_id===v.id&&r.applicant_id===u.id&&r.status==='pending'),'ERR_INVALID_REQUEST','已获权限、已有待审申请，或尚未填写理由。');
     state.requests.push({id:uid(),version_id:v.id,filename:v.filename,version:v.version,applicant_id:u.id,applicant:u.name,reason:body.reason,status:'pending',created_at:now()});
   }
 }else fail('ERR_NOT_FOUND','接口不存在。');
 save();return {};
};
})();








