(() => {
const config=window.CONFIG;
const mock=config.mode==='mock';
const python=config.mode==='python';
const app=document.querySelector('#app'), dialog=document.querySelector('#dialog'), notice=document.querySelector('#notice');
const fixture=config.dataset;
const sessionKey='deposit-session-'+(fixture?.key||config.mode);
let session, renderId=0, timer;
try{session=JSON.parse(sessionStorage.getItem(sessionKey)||'null');}catch{sessionStorage.removeItem(sessionKey);}
const user=()=>session?.user;
const roleList=account=>account.roles?.length?account.roles:[account.role].filter(Boolean);
const hasRole=role=>roleList(user()).includes(role);
const onlyUser=()=>roleList(user()).every(role=>role==='user');
const e=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const enc=encodeURIComponent;
const time=v=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'—';
const labels={draft:'草稿',pending_confirm:'待共同作者确认',all_confirmed:'确认完成待提交',pending_review:'待管理员审核',reviewing:'审核中',objection:'存在异议',returned:'退回修改',withdrawn:'已撤回',archived:'已归档'};
const roles={admin:'研究所管理员',owner:'论文负责人',author:'共同作者',editor:'授权维护成员',user:'数据使用者'};
const types={paper:'论文文件',code:'代码',data:'原始数据',config:'实验配置',log:'运行日志',result:'实验结果',dictionary:'数据字典',figure:'图表',description:'说明文件'};
const scopes={specified:'指定人员',public:'公开',institute:'研究所内部',project:'项目成员',restricted:'指定人员'};
const actions={start:'发起确认',remind:'记录催办',confirm:'确认本人',unconfirm:'撤回本人确认',object:'提出异议',submit:'提交审核',withdraw:'整体撤回',accept:'受理审核',approve:'通过并归档',return:'退回修改'};
const end=['returned','objection','withdrawn','archived'];
const status=s=>'<span class="pill '+(s==='archived'?'ok':end.includes(s)?'warn':'')+'">'+e(labels[s]||s)+'</span>';
const card=(title,body,cls='')=>'<section class="card '+cls+'"><h2>'+title+'</h2>'+body+'</section>';
const empty=(message='暂无记录')=>'<p class="muted">'+e(message)+'</p>';
const link=(url,label,cls='')=>'<a class="'+cls+'" href="#'+url+'">'+e(label)+'</a>';
const btn=(label,fn,cls='')=>{const id='b'+(++buttonId);handlers.set(id,fn);return '<button type="button" class="'+cls+'" data-action="'+id+'">'+e(label)+'</button>';};
let handlers=new Map(),buttonId=0;
function notify(message){notice.textContent=message;clearTimeout(timer);timer=setTimeout(()=>notice.textContent='',5500);}
async function send(method,path,body,download=false,actor=user()){
 const headers={}, initialSession=session;
 if(python&&actor)headers['X-Person-Id']=actor.id;
 else if(session?.token)headers.Authorization='Bearer '+session.token;
 if(body&&!(body instanceof FormData))headers['Content-Type']='application/json';
 let res;
 try{
   res=await fetch(config.apiBase.replace(/\/$/,'')+path,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
 }catch(err){
   throw new Error(err.name==='TimeoutError'?'接口响应超时；若是写入操作，请先刷新确认结果，再决定是否重试。':'无法连接接口，请确认联调服务已启动。');
 }
 if(res.ok&&download){
   const disposition=res.headers.get('content-disposition')||'';
   const encoded=disposition.match(/filename\*=UTF-8'[^']*'([^;]+)/i)?.[1];
   let filename=disposition.match(/(?:^|;)\s*filename=(?:"([^"]+)"|([^;]+))/i)?.slice(1).find(Boolean)?.trim()||null;
   if(encoded)try{filename=decodeURIComponent(encoded.trim());}catch{/* use plain filename or caller fallback */}
   return {blob:await res.blob(),filename};
 }
 const payload=res.status===204?{}:await res.json().catch(()=>({}));
 if(!res.ok){
   if(res.status===401&&initialSession&&session===initialSession&&(!python||actor===user())){setSession(null);location.hash='/login';}
   const detail=typeof payload.detail==='string'?payload.detail:Array.isArray(payload.detail)?payload.detail
     .filter(x=>typeof x?.msg==='string').map(x=>[Array.isArray(x.loc)?x.loc.slice(1).join('.'):'',x.msg].filter(Boolean).join('：')).join('；'):null;
   const error=new Error((typeof payload.message==='string'&&payload.message)||detail||('请求失败（HTTP '+res.status+'），请检查连接或刷新重试。'));
   error.status=res.status;
   throw error;
 }
 return payload.data??payload;
}
const pythonRequest=python?window.createPythonApi(send,user):null;
const request=(method,path,body,download=false)=>mock?window.mockRequest(method,path,body,user()):python?pythonRequest(method,path,body,download):send(method,path,body,download);
const get=path=>request('GET',path);
async function all(resource,filters={}){
 const params=new URLSearchParams(filters);params.set('page_size','100');
 let rows=[],page=1,result;
 do{params.set('page',page++);result=await get('/'+resource+'?'+params);if(!result.items.length)break;rows=rows.concat(result.items);}while(rows.length<result.total);
 return rows;
}
function setSession(value){session=value;if(value)sessionStorage.setItem(sessionKey,JSON.stringify(value));else sessionStorage.removeItem(sessionKey);}
const table=(heads,rows)=>rows.length?'<div class="scroll"><table><thead><tr>'+heads.map(h=>'<th scope="col">'+e(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':empty();
const pairs=rows=>table(['字段','内容'],rows.map(([label,value])=>[e(label),e(value||'—')]));
const opts=map=>Object.entries(map);
const choose=(name,label,options,required=true)=>({name,label,type:'select',options,required});
const field=(name,label,type='text',required=true)=>({name,label,type,required});
function control(f,value){
 const common=' name="'+e(f.name)+'" '+(f.required?' required':'');
 if(f.type==='select'||f.type==='multi')return '<select'+common+(f.type==='multi'?' multiple size="6"':'')+'>'+ (f.type==='select'?'<option value="">请选择</option>':'')+f.options.map(([v,l])=>'<option value="'+e(v)+'" '+((Array.isArray(value)?value.map(String).includes(String(v)):String(value)===String(v))?'selected':'')+'>'+e(l)+'</option>').join('')+'</select>';
 if(f.type==='textarea')return '<textarea'+common+'>'+e(value)+'</textarea>';
 if(f.type==='checkbox')return '<input'+common+' type="checkbox" '+(value?'checked':'')+'>';
 return '<input'+common+' type="'+e(f.type)+'" '+(f.type==='file'||f.type==='password'?'':'value="'+e(value)+'"')+'>';
}
function form(title,fields,values,save,description='',submitLabel='保存'){
 dialog.innerHTML='<form><h2>'+e(title)+'</h2>'+(description?'<p>'+e(description)+'</p>':'')+'<div class="fields">'+fields.map(f=>'<label>'+e(f.label)+control(f,values[f.name])+'</label>').join('')+'</div><p class="error" role="alert"></p><div class="toolbar"><button class="primary">'+e(submitLabel)+'</button><button type="button" data-close>取消</button></div></form>';
 dialog.querySelector('[data-close]').onclick=()=>dialog.close();
 dialog.oncancel=event=>{if(dialog.querySelector('[type="submit"],.primary').disabled)event.preventDefault();};
 const f=dialog.querySelector('form');
 f.onsubmit=async event=>{
   event.preventDefault();const submit=f.querySelector('.primary'),cancel=f.querySelector('[data-close]');
   if(submit.disabled)return;submit.disabled=cancel.disabled=true;
   const data=new FormData(f), body={};
   for(const x of fields)body[x.name]=x.type==='checkbox'?data.has(x.name):x.type==='multi'?data.getAll(x.name):x.type==='file'?data.get(x.name):String(data.get(x.name)??'').trim();
   try{
     const missing=fields.find(x=>x.required&&typeof body[x.name]==='string'&&!body[x.name]);
     if(missing)throw new Error('请填写'+missing.label+'。');
     const refresh=await save(body,data);dialog.close();notify('操作成功');
     if(refresh!==false)await render();
   }catch(err){f.querySelector('.error').textContent=err.message;}
   finally{submit.disabled=cancel.disabled=false;}
 };
 if(!dialog.open)dialog.showModal();
}
const change=(title,fields,values,path,method='POST',extra={})=>form(title,fields,values,body=>request(method,path,{...body,...extra}));
const confirmAction=(title,description,path,fields=[],method='POST',extra={})=>form(title,fields,{},body=>request(method,path,{...body,...extra}),description,'确认执行');
const by=(list,n='name')=>list.map(x=>[x.id,x[n]]);
const versionLabel=v=>v.version==null?v.filename:v.filename+' · V'+v.version;
const brand='<div class="brand"><i aria-hidden="true"><span></span></i><div>研档<small>科研数据汇交平台</small></div></div>';
const navItems=[
 ['/','工作台','workspace','<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 9v12"/>'],
 ['/papers','论文项目','papers','<path d="M7 3h7l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h4M8 12h7M8 16h7"/>'],
 ['/batches','汇交批次','batches','<rect x="4" y="4" width="16" height="5" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/><path d="M10 7h4M10 17h4"/>'],
 ['/experiments','实验追溯','experiments','<circle cx="5" cy="12" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="m7 11 9-5M7 13l9 5"/>'],
 ['/sharing','材料共享','sharing','<path d="M8 12h8M12 8v8"/><rect x="4" y="4" width="16" height="16" rx="4"/>'],
 ['/organization','组织管理','organization','<path d="M4 21h16M6 21V8l6-4 6 4v13M10 21v-5h4v5M10 11h4"/>']
];
function sectionFor(path){
 if(path.startsWith('/paper/'))return 'papers';
 if(path.startsWith('/batch/'))return 'batches';
 if(path.startsWith('/trace/'))return 'experiments';
 if(path==='/registrations')return 'organization';
 return navItems.find(([route])=>route===path)?.[2]||'workspace';
}
function navLink([route,label,section,icon],current){
 return '<a href="#'+route+'"'+(section===current?' class="active" aria-current="page"':'')+
 '><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+icon+'</svg><span>'+label+'</span></a>';
}
const demoAccounts=[['owner','负责人'],['external','外部作者'],['author1','作者 1'],['author2','作者 2'],['admin','管理员'],['user','数据使用者'],['editor','维护成员']];
function passwordControl(id,autocomplete,minlength=''){
 return '<div class="password-field"><input id="'+id+'" name="password" type="password" autocomplete="'+autocomplete+'" '+minlength+' required><button type="button" data-password="'+id+'" aria-controls="'+id+'">显示密码</button></div>';
}
function login(path){
 if(fixture&&(!fixture.canPlay||!localStorage.getItem(fixture.key+':baseline'))){
   app.innerHTML='<main class="auth-card"><h1>研档测试数据</h1><p>'+(fixture.canPlay?'请先从测试数据总览启用功能档。':'此档位提供分页查阅，请用功能档体验业务操作。')+'</p><a href="/dataset">打开测试数据总览</a></main>';
   return;
 }
 const demo=mock&&path==='/demo', registering=!python&&path==='/register';
 const current=demo?'/demo':registering?'/register':'/login';
 const entries=[['/login','登录平台'],...(!python?[['/register','申请注册']]:[]),...(mock?[['/demo','进入演示']]:[])];
 const navigation=entries.map(([route,label])=>'<a href="#'+route+'"'+(route===current?' aria-current="page"':'')+'>'+label+'</a>').join('')+(fixture?'<a href="/dataset">测试数据总览</a>':'');
 const formHtml=demo?'<div class="toolbar">'+(fixture?demoAccounts.map(([id,label])=>[id==='user'?'reader':id,label]):demoAccounts).map(([id,label])=>btn(label,()=>signIn(id,'demo123'))).join('')+'</div>':
 '<form id="login"><div class="auth-fields"><label for="auth-username">账号名</label><input id="auth-username" name="username" autocomplete="username" '+(registering?'maxlength="32" pattern="[A-Za-z0-9_.\\-]{3,32}" title="3–32 位字母、数字、下划线、点或连字符"':'')+' required>'+
 (registering?'<label for="auth-name">真实姓名</label><input id="auth-name" name="real_name" autocomplete="name" maxlength="60" required>':'')+
 '<label for="auth-password">密码</label>'+passwordControl('auth-password',registering?'new-password':'current-password',registering?'minlength="8" maxlength="128"':'')+'</div>'+
 '<p role="alert" class="muted"></p><button class="primary">'+(registering?'提交注册申请':'登录')+'</button></form>';
 const title=demo?'演示账号':registering?'申请注册':'登录平台';
 app.innerHTML='<div class="auth-shell"><aside class="auth-sidebar">'+brand+'<nav aria-label="账号入口">'+navigation+'</nav></aside>'+
 '<main class="auth-main"><section class="auth-banner"><img class="archive-photo" src="login-archive.webp" alt="" width="1440" height="810">'+
 '<div class="auth-banner-copy"><h1>让科研更简单。</h1><p>让探索有迹可循。</p></div></section>'+
 '<div class="auth-content"><section class="auth-card" aria-labelledby="auth-heading"><h2 id="auth-heading">'+title+'</h2>'+
 (registering?'<p class="muted">管理员审核通过后，即可登录。账号名使用 3–32 位字母、数字、下划线、点或连字符，密码至少 8 位。</p>':'')+
 formHtml+'</section></div></main></div>';
 if(!demo)document.querySelector('#login').onsubmit=async ev=>{
   ev.preventDefault();const f=ev.target,d=new FormData(f),username=String(d.get('username')).trim(),password=d.get('password');
   if(!registering){await signIn(username,password);return;}
   const realName=String(d.get('real_name')).trim(),feedback=f.querySelector('p'),submit=f.querySelector('.primary');
   if(!realName){feedback.textContent='请填写真实姓名。';return;}
   submit.disabled=true;
   try{await request('POST','/registrations',{username,real_name:realName,password});location.hash='/login';notify('注册申请已提交。管理员审核通过后即可登录。');}
   catch(err){feedback.textContent=err.message;}
   finally{submit.disabled=false;}
 };
}
async function signIn(username,password){
 const buttons=[...app.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
 try{setSession(await request('POST','/login',{username,password}));if(location.hash==='#/')await render();else location.hash='/';}
 catch(err){const feedback=app.querySelector('#login p');if(feedback)feedback.textContent=err.message;else notify(err.message);}
 finally{buttons.forEach(b=>b.disabled=false);}
}
const heading=(title,subtitle='')=>'<div class="page-heading"><div><h1>'+e(title)+'</h1>'+(subtitle?'<p class="muted">'+e(subtitle)+'</p>':'')+'</div></div>';
function batchTable(rows){return table(['论文 / 批次','状态','确认进度','待确认 / 异议','更新时间'],rows.map(b=>[
 link('/batch/'+enc(b.id),b.title)+'<br><small>第 '+e(b.round)+' 批</small>',status(b.status),
 '<progress aria-label="确认进度" max="'+Math.max(1,b.author_count)+'" value="'+e(b.confirmed_count)+'"></progress>'+e(b.confirmed_count)+' / '+e(b.author_count),
 (b.snapshot?.authors||[]).filter(a=>!b.confirmations.some(c=>c.person_id===a.person_id&&c.status==='confirmed')).map(a=>e(a.name)+(b.confirmations.some(c=>c.person_id===a.person_id&&c.status==='objection')?'（异议）':'')).join('、')||'—',e(time(b.updated_at))
 ]));}
async function dashboard(){
 const [todo,batches]=await Promise.all([get('/todos?page_size=5'),get('/batches?page_size=5')]);
 const ordered=[...batches.items].sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)));
 const active=ordered.find(b=>!end.includes(b.status))||ordered[0];
 const ratio=active?.author_count?Math.min(100,Math.max(0,Math.round(100*active.confirmed_count/active.author_count))):0;
 const ring=active?'<div class="hero-progress"><div class="ring" role="img" aria-label="'+e(active.confirmed_count)+' 位作者已确认，共 '+e(active.author_count)+' 位" style="--percent:'+ratio+'%"><div><strong>'+e(active.confirmed_count)+'<span> / '+e(active.author_count)+'</span></strong><small>作者已确认</small></div></div><div class="ring-caption">第 '+e(active.round)+' 批 · '+e(labels[active.status]||active.status)+'</div></div>':'';
 const next=todo.items[0]?link('/batch/'+enc(todo.items[0].id),'处理作者待办','button primary'):active?link('/batch/'+enc(active.id),'查看批次详情','button primary'):link(onlyUser()?'/sharing':'/papers',onlyUser()?'查看归档材料':'查看论文项目','button primary');
 return '<section class="hero workspace-hero"><div><div class="eyebrow">汇交工作台</div><h1>你好，'+e(user().name)+'</h1><p>'+e(active?.title||'查看论文汇交进度、待处理事项与审核记录。')+'</p>'+next+'</div>'+ring+'</section>'+
 '<div class="grid">'+card('作者待办','<div class="number">'+e(todo.total)+'</div>')+card('可见批次','<div class="number">'+e(batches.total)+'</div>')+card('当前批次状态',active?status(active.status)+'<p class="muted">更新于 '+e(time(active.updated_at))+'</p>':empty())+'</div>'+
 card('个人待办',todo.items.length?batchTable(todo.items):empty('当前没有待确认事项。'))+card('汇交概览',batchTable(batches.items));
}
function filters(route,params,fields){
 return '<form class="toolbar" id="filters" data-route="'+route+'">'+fields.map(f=>'<label>'+e(f.label)+' '+control(f,params.get(f.name))+'</label>').join('')+'<button class="primary">筛选</button>'+link(route,'清除')+'</form>';
}
async function listing(resource,params,extra={}){
 const page=Math.max(1,Number(params.get('page'))||1),query=new URLSearchParams({...Object.fromEntries(params),...extra,page,page_size:8});
 return {...await get('/'+resource+'?'+query),page};
}
function pagination(data,route,params){
 const path=page=>{const p=new URLSearchParams(params);p.set('page',page);return route+'?'+p;};
 return '<div class="toolbar">共 '+e(data.total)+' 条 · 第 '+e(data.page)+' 页 '+(data.page>1?link(path(data.page-1),'上一页','button'):'')+(data.page*8<data.total?link(path(data.page+1),'下一页','button'):'')+'</div>';
}
const cPaperScopes={public:scopes.public,institute:scopes.institute,project:scopes.project,specified:'指定人员（具体版本以服务端授权为准）'};
const paperFields=[field('title','论文标题'),field('abstract','摘要','textarea'),field('keywords','关键词'),field('direction','研究方向'),field('venue','期刊或会议','text',false),field('publication_status','投稿状态'),field('doi','DOI','text',false),choose('visibility','公开级别',opts(python?cPaperScopes:scopes))];
async function papers(params){
 const canCreate=hasRole('owner');
 const [data,people]=await Promise.all([listing('papers',params),(hasRole('admin')||!python&&hasRole('owner'))?all('people'):[]]);
 const fields=[field('q','标题','search',false),choose('status','汇交状态',opts(labels),false)];
 if(people.length)fields.push(choose('owner_id','负责人',by(people),false),choose('author_id','作者',by(people),false));
 else fields.push(field('owner_id','负责人编号','text',false),field('author_id','作者编号','text',false));
 const add=canCreate?btn('新建论文',async()=>change('新建论文',[...paperFields,choose('institute_id','主管研究所',by(await all('institutes')))],{visibility:python?'institute':'restricted'},'/papers','POST',{authors:[]}),'primary'):'';
  return heading('论文项目','维护论文元数据、作者、材料版本和汇交批次。')+card('论文列表',add+filters('/papers',params,fields)+table(['论文','负责人','投稿状态','汇交状态'],data.items.map(p=>[link('/paper/'+enc(p.id),p.title),e(p.owner),e(p.publication_status),status(p.status)]))+pagination(data,'/papers',params));
}
function versionsTable(rows){return table(['文件与版本','格式 / 大小','上传人 / 时间','SHA-256 / 存储标识','修改说明','操作'],rows.map(v=>[
 e(versionLabel(v))+(python&&v.id?'<br><small>版本编号 '+e(v.id)+'</small>':''),[v.format,v.size!=null?v.size+' B':null].filter(Boolean).map(e).join(' / ')||'—',e(v.uploader||'—')+'<br>'+e(time(v.created_at)),'<code class="version-digest">'+e(v.sha256)+'</code><br><small>'+e(v.storage_key)+'</small>','<span class="version-note">'+e(v.notes)+'</span>',v.id?btn('下载',()=>download(v),'version-download'):'—'
 ]));}
async function download(v){
 const res=await request('GET','/versions/'+enc(v.id)+'/download',undefined,true);
 const url=URL.createObjectURL(res.blob), a=document.createElement('a');a.href=url;a.download=res.filename||v.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function editAuthors(p,people){
 const rows=p.authors||[];
 const fields=people.map(person=>field('order_'+person.id,person.name+' · '+person.affiliation+'（作者顺序）','number',false));
 fields.push(choose('corresponding','通讯作者',by(people),false));
 const values=Object.fromEntries(rows.map(a=>['order_'+a.person_id,a.order]));
 values.corresponding=rows.find(a=>a.corresponding)?.person_id;
 form('维护作者名单',fields,values,body=>{
   const authors=people.filter(x=>body['order_'+x.id]).map(x=>({person_id:x.id,name:x.name,affiliation:x.affiliation,order:Number(body['order_'+x.id]),corresponding:body.corresponding===x.id})).sort((a,b)=>a.order-b.order);
   if(authors.some((a,i)=>a.order!==i+1))throw new Error('作者顺序须连续，从 1 开始，且不得重复。');
   if(body.corresponding&&!authors.some(a=>a.corresponding))throw new Error('通讯作者须在名单中。');
   return request('PATCH','/papers/'+enc(p.id),{authors});
 },'填写顺序以加入作者，留空可移出。现有批次的作者快照保持冻结。');
}
async function paperPage(id){
 const p=await get('/papers/'+enc(id)), query={paper_id:id};
 const [batches,materials,tasks,runs]=await Promise.all(['batches','materials','tasks','runs'].map(r=>all(r,query)));
 const getVersions=m=>all('versions',{material_id:m.id});
 let groups=[];
 if(python){
   for(let i=0;i<materials.length;i+=6)groups.push(...await Promise.all(materials.slice(i,i+6).map(getVersions)));
 }else groups=await Promise.all(materials.map(getVersions));
 const versions=groups.flat();
 const edit=p.can_edit&&!python?btn('编辑论文',()=>change('编辑论文',p.can_manage?paperFields:paperFields.filter(f=>f.name!=='visibility'),p,'/papers/'+enc(id),'PATCH')):'';
 const latestRound=batches.reduce((latest,b)=>!latest||Number(b.round)>Number(latest.round)?b:latest,null);
 const canAddAuthor=p.can_edit&&python&&(!latestRound||latestRound.status==='draft');
 const manageAuthor=canAddAuthor?btn('添加作者',async()=>{
   const people=await all('people',{institute_id:p.institute_id});
   const nextOrder=p.authors.reduce((max,a)=>Math.max(max,Number(a.order)||0),0)+1;
   change('添加作者',[choose('person_id','人员',by(people.filter(person=>!p.authors.some(a=>a.person_id===person.id)))),field('author_order','作者顺序','number'),field('is_corresponding','通讯作者','checkbox',false),field('affiliation','署名机构','text',false)],{author_order:nextOrder},'/papers/'+enc(id)+'/authors');
 }):python&&p.can_edit?'<p class="muted">当前 C 接口仅允许未发起批次或草稿阶段添加作者。</p>':'';
 const manages=p.can_manage&&!python?btn('维护作者',async()=>editAuthors(p,await all('people')))+btn('授权维护成员',async()=>{
   const people=await all('people');change('授权维护成员',[{name:'editor_ids',label:'维护成员（可多选）',type:'multi',options:by(people)}],p,'/papers/'+enc(id),'PATCH');
 }):'';
 const start=p.can_manage&&!batches.some(b=>!end.includes(b.status))?btn('发起新批次',()=>{
   if(python){confirmAction('发起作者确认','Python 后端将冻结当前版本与实验运行。','/batches',[],'POST',{paper_id:id});return;}
   const latest=materials.map((m,i)=>[...groups[i]].sort((a,b)=>b.version-a.version)[0]?.id).filter(Boolean);
   form('发起作者确认',[{name:'version_ids',label:'冻结材料版本（可多选）',type:'multi',required:true,options:versions.map(v=>[v.id,versionLabel(v)])},{name:'run_ids',label:'冻结实验运行（可多选）',type:'multi',required:true,options:by(runs)}],{version_ids:latest,run_ids:runs.slice(-1).map(r=>r.id)},body=>request('POST','/batches',{paper_id:id,...body}),'提交后冻结论文、作者、材料与实验信息，所有作者从头确认。','确认发起');
 },'primary'):'';
 const materialCards=materials.map((m,i)=>'<details><summary>'+e(m.name)+' · '+e(types[m.type])+' · '+groups[i].length+' 个版本</summary><p>访问范围 '+e(m.visibility==='inherit'?'继承论文范围':scopes[m.visibility]||'服务端判定')+'</p>'+(p.can_edit?btn('上传新版本',()=>form('上传新版本',[field('file','文件','file'),field('notes','修改说明','textarea')],{},(_,data)=>{data.set('material_id',m.id);return request('POST','/versions',data);})): '')+versionsTable(groups[i])+'</details>').join('');
 const newMaterial=p.can_edit?btn('新增材料',()=>change('新增材料',[field('name','材料名称'),choose('type','材料类型',opts(types)),...(python?[]:[choose('visibility','访问范围',opts(scopes))])],{visibility:'restricted'},'/materials','POST',query)):'';
 return heading(p.title,'论文项目 / '+p.owner)+card('论文与作者','<div class="toolbar">'+edit+manages+manageAuthor+'</div>'+pairs(paperFields.map(x=>[x.label,x.name==='visibility'?scopes[p.visibility]:p[x.name]]))+table(['顺序','作者','单位','通讯作者',...(p.can_edit&&python?['操作']:[])],(p.authors||[]).map(a=>[e(a.order),e(a.name),e(a.affiliation),a.corresponding?'是':'—',...(p.can_edit&&python?[btn('移除',()=>confirmAction('移除作者','移除 '+a.name+' 的当前论文作者关系；不改变已有批次冻结的作者名单。','/papers/'+enc(id)+'/authors/'+enc(a.person_id),[],'DELETE'))]:[])])))+
 card('汇交批次','<div class="toolbar">'+start+'</div>'+batchTable(python?batches:[...batches].reverse()))+
 (p.can_edit||materials.length?card('材料与版本',newMaterial+(materialCards||empty())):'')+
 (p.can_edit||tasks.length?experimentSection(p,tasks,runs,materials,groups):'');
}
function experimentSection(p,tasks,runs,materials,groups){
  if(python){
   const options=type=>groups.flatMap((vs,i)=>materials[i].type===type?vs.map(v=>[v.id,versionLabel(v)]):[]);
   const taskFields=[field('name','任务名称'),field('purpose','目的','textarea'),field('method','方案','textarea'),field('metrics','评价指标')];
   const runFields=[choose('task_id','实验任务',by(tasks)),choose('code_version_id','代码版本',options('code')),choose('data_version_id','数据版本',options('data')),choose('log_version_id','日志版本',options('log'),false),field('params','运行参数','textarea'),field('env','运行环境','textarea'),field('start_at','开始时间','datetime-local',false),field('end_at','结束时间','datetime-local',false)];
   const resultFields=[field('run_id','服务端运行编号','number'),choose('result_version_id','结果版本',options('result')),field('figure_no','图表编号'),field('metric_values','指标结果','text',false),field('conclusion','结论','textarea',false)];
   const controls=p.can_edit?btn('登记实验任务',()=>change('登记实验任务',taskFields,{},'/tasks','POST',{paper_id:p.id}))+btn('登记运行',()=>form('登记运行',runFields,{},async body=>{
     if(Boolean(body.start_at)!==Boolean(body.end_at))throw new Error('开始时间和结束时间请一起填写，或均留空由后端记录。');
     if(body.start_at&&body.end_at<body.start_at)throw new Error('结束时间不得早于开始时间。');
     const run=await request('POST','/runs',{...body,start_at:body.start_at?new Date(body.start_at).toISOString():'',end_at:body.end_at?new Date(body.end_at).toISOString():'',log_version_id:body.log_version_id||null});
     setTimeout(()=>form('关联实验结果',resultFields,{run_id:run.run_id},result=>request('POST','/results',result),'运行已保存。也可以稍后用运行编号关联结果。'),0);
     return false;
   }))+btn('关联实验结果',()=>change('关联实验结果',resultFields,{},'/results')):'';
   return card('实验任务与结果','<div class="toolbar">'+controls+'</div>'+table(['任务','目的','方案'],tasks.map(t=>[e(t.name),e(t.purpose),e(t.method)]))+runTable(runs));
 }
 const runFields=()=>[choose('task_id','实验任务',by(tasks)),field('name','运行名称'),...['code','data','config','log','result'].map(t=>choose(t+'_version_id',types[t]+'版本',groups.flatMap((g,i)=>materials[i].type===t?g.map(v=>[v.id,versionLabel(v)]):[]))),field('parameters','运行参数','textarea'),field('environment','软硬件环境','textarea'),field('started_at','开始时间','datetime-local'),field('ended_at','结束时间','datetime-local'),choose('status','运行状态',[['completed','完成'],['failed','失败'],['running','运行中']]),field('figure','论文图表或结论说明','text',false)];
 const saveRun=(r={})=>form(r.id?'编辑运行':'登记运行',runFields(),r,body=>{
   if(body.ended_at<body.started_at)throw new Error('结束时间不得早于开始时间。');
   return request(r.id?'PATCH':'POST','/runs'+(r.id?'/'+enc(r.id):''),{...body,paper_id:p.id});
 });
 const taskFields=[field('name','任务名称'),field('purpose','目的','textarea'),field('method','方案','textarea'),field('metrics','评价指标')];
 return card('实验任务与运行','<div class="toolbar">'+(p.can_edit?btn('登记实验任务',()=>change('登记实验任务',taskFields,{},'/tasks','POST',{paper_id:p.id}))+btn('登记运行',()=>saveRun()):'')+'</div>'+table(['任务','目的','方案','评价指标','操作'],tasks.map(t=>[e(t.name),e(t.purpose),e(t.method),e(t.metrics),p.can_edit?btn('编辑',()=>change('编辑实验任务',taskFields,t,'/tasks/'+enc(t.id),'PATCH',{paper_id:p.id})):'—']))+runTable(runs,p.can_edit?saveRun:null));
}
function runTable(runs,edit){
 return table(['运行','参数','环境','起止时间','状态 / 图表','操作'],runs.map(r=>[e(r.name),e(r.parameters),e(r.environment),e(time(r.started_at))+'<br>'+e(time(r.ended_at)),e(({completed:'完成',failed:'失败',running:'运行中'})[r.status]||r.status)+' / '+e(r.figure),link('/trace/'+enc(r.trace_id||r.result_version_id),'结果追溯')+(edit?' '+btn('编辑',()=>edit(r)):'')]));
}
async function batchPage(id){
 const b=await get('/batches/'+enc(id)), p=b.snapshot.paper, historical=end.includes(b.status);
 const current=['pending_confirm','all_confirmed'].includes(b.status)?0:b.status==='pending_review'?1:b.status==='reviewing'?2:b.status==='archived'?3:-1;
 const stage=['作者确认','提交审核','管理员审核','归档共享'].map((s,i)=>'<span '+(current===i?'aria-current="step"':'')+' class="'+(current===i?'active':current>i?'passed':'')+'"><i aria-hidden="true"></i>'+s+'</span>').join('');
 const controls=b.allowed_actions.map(a=>btn(actions[a]||a,()=>confirmAction(actions[a],'操作针对第 '+b.round+' 批，提交前请核对当前状态。','/batches/'+enc(id)+'/'+a,['object','return','approve'].includes(a)?[field('reason','意见','textarea',a!=='approve')]:[]),'primary')).join('');
 const logs=items=>table(['操作','人员','时间','意见'],items.map(r=>[e(actions[r.action]||r.action),e(r.actor),e(time(r.time)),e(r.reason||'—')]));
 return heading(p.title,'第 '+b.round+' 批 · 冻结于本轮发起时')+
 card(historical?'历史快照':'当前批次快照','<div class="toolbar split">'+status(b.status)+link('/paper/'+enc(b.paper_id),'查看论文项目')+'</div><div class="flow">'+stage+'</div><div class="toolbar">'+controls+'</div>'+(b.status==='pending_confirm'?empty('尚有作者未确认，当前不能送审或受理。'):'')+pairs([['公开范围',scopes[p.visibility]],['摘要',p.abstract],['关键词',p.keywords],['投稿信息',p.venue],['DOI',p.doi]]),historical?'snapshot':'')+
 card('作者确认 · '+e(b.confirmed_count)+' / '+e(b.author_count),'<progress aria-label="作者确认进度" max="'+Math.max(1,b.author_count)+'" value="'+e(b.confirmed_count)+'"></progress>'+table(['顺序','作者 / 单位','状态','时间','意见'],b.snapshot.authors.map(a=>{const c=b.confirmations.find(x=>x.person_id===a.person_id);return [e(a.order),e(a.name)+' / '+e(a.affiliation)+(a.corresponding?' · 通讯作者':''),e(({confirmed:'已确认',objection:'提出异议',pending:'待确认',withdrawn:'已撤回本人确认'})[c?.status]||'待确认'),e(time(c?.time)),e(c?.reason||'—')];})))+
 card('冻结材料与版本',versionsTable(b.snapshot.versions))+
 card('冻结实验运行',python?empty('当前 Python 接口未返回批次实验快照。'):table(['运行','参数','环境','实际引用的文件版本'],b.snapshot.runs.map(r=>[
 e(r.name),e(r.parameters),e(r.environment),['code','data','config','log','result'].map(k=>{const v=b.snapshot.versions.find(x=>x.id===r[k+'_version_id']);return e(types[k]+' · '+(v?versionLabel(v):'—'));}).join('<br>')
 ])))+card('审核记录',logs(b.reviews))+card('批次操作历史',logs(b.history));
}
async function batches(params){
 const d=await listing('batches',params);
 return heading(hasRole('admin')?'管理员审核看板':'汇交批次','查看逐人确认、送审状态与历史记录。')+card('批次列表',filters('/batches',params,[field('q','标题','search',false),choose('status','汇交状态',opts(labels),false)])+batchTable(d.items)+pagination(d,'/batches',params));
}
async function experiments(){
 const [runs,catalog]=await Promise.all([all('runs'),python?[]:all('catalog')]);
 return heading('实验追溯','通过结果版本定位实际使用的运行、代码、数据及日志。')+card('实验运行',runTable(runs))+(python?'':card('归档结果',table(['文件','操作'],catalog.filter(x=>x.type==='result').map(x=>[e(versionLabel(x)),link('/trace/'+enc(x.id),'结果追溯')]))));
}
async function trace(id){
 const r=await get('/trace/'+enc(id));
 const nodes=['code','data','config','log','result'].map(type=>{
   const version=r.versions.find(v=>v.id===r[type+'_version_id']);
   const title=types[type];
   return '<li><small>'+e(title)+'</small><strong>'+e(version?version.filename:'版本不可见')+'</strong>'+(version?'<span class="pill">V'+e(version.version)+'</span>':'')+'</li>';
 }).join('');
 return heading('实验结果追溯',r.name)+card('版本关联','<ol class="lineage" aria-label="运行引用的版本">'+nodes+'</ol>')+card('运行记录',runTable([r]))+card('版本详情',versionsTable(r.versions),'version-detail');
}
async function sharing(params){
 const canReview=hasRole('admin');
 const admin=canReview&&(!python||params.get('request_view')!=='mine');
 const [catalog,requests]=await Promise.all([listing('catalog',params),listing('requests',new URLSearchParams({page:params.get('req_page')||'1',view:admin?'review':'mine'}))]);
 const rows=catalog.items.map(v=>[e(v.name),e(versionLabel(v)),e(scopes[v.visibility]),(v.can_download?btn('下载',()=>download(v)):btn('申请访问',()=>confirmAction('申请访问','申请仅针对 '+versionLabel(v)+'。','/requests',[field('reason','申请理由','textarea')],'POST',{version_id:v.id})))+(!python&&v.type==='result'&&v.can_download?' '+link('/trace/'+enc(v.id),'追溯'):'')]);
  const catalogBody=rows.length?table(['材料','文件版本','访问范围','操作'],rows):
   empty(params.get('q')?.trim()?'没有匹配的归档版本。可点击「清除」查看全部材料。':
     mock?'暂无归档材料。可在右上角「重置演示」中加载「归档共享与版本追溯」。加载会覆盖现有演示数据。':'暂无归档材料。批次审核通过后可在这里查看和申请访问。');
  const byId=python&&!admin?btn('按版本编号申请',()=>confirmAction('按版本编号申请','用于向管理员申请已明确提供编号的材料版本。','/requests',[field('version_id','版本编号','number'),field('reason','申请理由','textarea')])):'';
 const reqPages=new URLSearchParams(params);
 const reqPath=page=>{reqPages.set('req_page',page);return '/sharing?'+reqPages;};
 const reqSwitch=python&&canReview?link('/sharing?request_view='+ (admin?'mine':'review'),admin?'看我的授权':'返回访问审批','button'):'';
 return heading('材料共享','按归档材料的指定版本申请、审批和下载。')+card('归档材料',byId+filters('/sharing',params,[field('q','材料或文件','search',false)])+catalogBody+pagination(catalog,'/sharing',params))+
 card(admin?'访问审批':python?'我的已获授权':'我的访问申请',reqSwitch+table(['申请人','申请版本','申请理由','状态','审批意见','操作'],requests.items.map(r=>[
 e(r.applicant),e(versionLabel(r))+(python&&r.version_id?'<br><small>版本编号 '+e(r.version_id)+'</small>':''),e(r.reason||'—'),e(({pending:'待审批',approved:'已通过',rejected:'已拒绝'})[r.status]),e(r.decision_reason||'—')+(r.reviewer?'<br><small>'+e(r.reviewer+' · '+time(r.decided_at))+'</small>':''),
 admin&&r.status==='pending'?['approved','rejected'].map(s=>btn(s==='approved'?'批准':'拒绝',()=>confirmAction('审批访问申请','审批范围为 '+versionLabel(r)+(python&&r.version_id?'（版本编号 '+r.version_id+'）':'')+'。','/requests/'+enc(r.id),[field('reason','审批意见','textarea')],'PATCH',{status:s}))).join(''):python&&!admin&&r.version_id?btn('下载',()=>download({id:r.version_id,filename:r.filename})):'—'
 ]))+'<div class="toolbar">共 '+e(requests.total)+' 条 '+(requests.page>1?link(reqPath(requests.page-1),'上一页','button'):'')+(requests.page*8<requests.total?link(reqPath(requests.page+1),'下一页','button'):'')+'</div>');
}
async function organization(params){
 const people=python?[]:await all('people');
 const schemas={
   institutes:[field('name','研究所名称'),field('description','简介','textarea'),field('director','负责人')],
   people:[field('name','姓名'),field('number','工号或学号'),field('affiliation','单位'),field('contact','联系方式','text',false),choose('category','人员类别',[['内部','内部'],['外部','外部']]),field('rank','职称或年级','text',false),field('joined_at','加入时间','date',false),field('left_at','离所时间','date',false),field('active','在所 / 有效','checkbox',false)],
   accounts:[field('username','登录账号'),choose('person_id','人员档案',by(people)),{name:'roles',label:'角色（可多选）',type:'multi',options:opts(roles),required:true},field('active','账号启用','checkbox',false),field('password','设置密码','password',false)]
 };
 const names=python?{institutes:'研究所',people:'人员'}:{institutes:'研究所',people:'人员',accounts:'账号'};
 const resource=Object.hasOwn(names,params.get('tab'))?params.get('tab'):'institutes';
 let scopeOptions=[], scopeId='', scopeToolbar='';
 if(python&&resource==='people'){
   const scopeIds=new Set((user().grants||[]).filter(g=>g.role==='admin').map(g=>String(g.scope_id)));
   scopeOptions=by((await all('institutes')).filter(inst=>scopeIds.has(inst.id)));
   scopeId=scopeOptions.find(([id])=>id===params.get('institute_id'))?.[0]||scopeOptions[0]?.[0]||user().institute_id;
   const scopeParams=new URLSearchParams(params);scopeParams.set('tab','people');scopeParams.set('institute_id',scopeId);
   scopeToolbar=filters('/organization',scopeParams,[choose('tab','管理类型',[['people','人员']]),choose('institute_id','主管研究所',scopeOptions)]);
 }
 const list=await listing(resource,params,python&&resource==='people'?{tab:'',institute_id:scopeId}:{tab:''});
 const fields=python?schemas[resource].filter(f=>!(resource==='institutes'?['director']:['affiliation','joined_at','left_at','active']).includes(f.name)):schemas[resource];
 const visible=(python&&resource==='people'?[...fields,field('joined_at','加入时间'),field('active','在所 / 有效','checkbox')]:fields).filter(f=>f.name!=='password');
 const edit=(row={active:true})=>form((row.id?'编辑':'新增')+names[resource],fields,resource==='accounts'?{...row,roles:roleList(row)}:row,body=>{
   if(resource==='people'&&body.left_at&&body.joined_at&&body.left_at<body.joined_at)throw new Error('离所时间不得早于加入时间。');
   if(resource==='accounts'&&!row.id&&!body.password)throw new Error('新账号须设置密码。');
   return request(row.id?'PATCH':'POST','/'+resource+(row.id?'/'+enc(row.id):''),python&&resource==='people'?{...body,institute_id:scopeId}:body);
 },resource==='accounts'?'保存会记录角色与启停状态。编辑时密码留空可保留原密码。':'');
 const roleNames=account=>roleList(account).map(role=>roles[role]||role).join('、');
 const formatted=(r,f)=>f.name==='roles'?e(roleNames(r)):f.type==='checkbox'?(r[f.name]?'是':'否'):e(f.options?.find(([id])=>String(id)===String(r[f.name]))?.[1]||r[f.name]||'—');
 return heading('组织管理','维护研究所、人员档案与账号权限。')+'<div class="toolbar">'+Object.entries(names).map(([key,title])=>link('/organization?tab='+key,title,'button '+(key===resource?'primary':''))).join('')+'</div>'+
 card(names[resource]+'列表',scopeToolbar+(resource==='accounts'?link('/registrations','注册审批','button')+' ':'')+btn('新增'+names[resource],()=>edit(),'primary')+table([...visible.map(f=>f.label),'操作'],list.items.map(r=>[...visible.map(f=>formatted(r,f)),(python?'—':btn('编辑',()=>edit(r)))+(r.history?.length?' '+btn('变更记录',()=>form('权限变更记录',[],{},()=>false,r.history.map(x=>time(x.time)+' '+x.actor+' · '+roleNames(x)+' · '+(x.active?'启用':'停用')).join(' / '),'关闭')):'')]))+pagination(list,'/organization',params));
}
async function registrations(params){
 const data=await listing('registrations',params);
 const route='/registrations';
 return heading('注册审批','核对申请人的真实姓名。通过后将启用数据使用者账号。')+
 card('注册申请',link('/organization?tab=accounts','返回账号管理','button')+
 filters(route,params,[choose('status','申请状态',[['pending','待审核'],['approved','已通过'],['rejected','已拒绝']],false)])+
 table(['账号名','真实姓名','申请时间','状态','审批','操作'],data.items.map(r=>[
   e(r.username),e(r.real_name),e(time(r.created_at)),e(({pending:'待审核',approved:'已通过',rejected:'已拒绝'})[r.status]),
   r.reviewer?e(r.reviewer)+'<br>'+e(time(r.decided_at))+'<br>'+e(r.reason||''):'—',
   r.status==='pending'?['approved','rejected'].map(status=>btn(status==='approved'?'通过':'拒绝',()=>confirmAction(status==='approved'?'通过注册申请':'拒绝注册申请','申请账号 '+r.username,'/registrations/'+enc(r.id),[field('reason','审批意见','textarea',status==='rejected')],'PATCH',{status}))).join(' '):'—'
 ]))+pagination(data,route,params));
}
async function render(){
 const id=++renderId;handlers=new Map();
 const [route,query]=location.hash.slice(1).split('?'),params=new URLSearchParams(query);
 const path=route||'/';
 if(!session){login(path);return;}
 const isAdmin=hasRole('admin');
 const nav=navItems.filter(([p])=>p!=='/organization'||isAdmin);
 const section=sectionFor(path);
 app.innerHTML='<div class="layout" data-section="'+section+'"><aside>'+brand+'<nav aria-label="主导航">'+nav.map(item=>navLink(item,section)).join('')+'</nav></aside><div><header><span class="pill '+(mock?'warn':'ok')+'">'+(fixture?'功能测试数据':mock?'演示数据':python?'Python 本地联调':'接口模式')+'</span><div class="toolbar"><span>'+e(user().name)+' · '+e(roleList(user()).map(role=>roles[role]||role).join('、'))+'</span>'+(fixture?'<a href="/dataset">测试数据总览</a>'+btn('恢复原始测试数据',()=>confirmAction('恢复原始测试数据','只清理本浏览器对当前测试夹具的修改。','/reset')):mock?btn('重置演示',()=>form('重置演示',[choose('scenario','选择演示场景',[['review','示例一 · 作者确认与重新送审'],['archived','示例二 · 归档共享与版本追溯']])],{scenario:'review'},body=>request('POST','/reset',body),'将覆盖当前浏览器中的演示进度和已上传文件。','加载演示场景')):'')+btn(mock?'切换账号':'退出登录',()=>{setSession(null);location.hash='/login';})+'</div></header><main aria-busy="true">正在加载…</main></div></div>';
 const main=app.querySelector('main');
 try{
   let html;
   if(path==='/'||path==='/login')html=await dashboard();
   else if(path==='/papers')html=await papers(params);
   else if(path.startsWith('/paper/'))html=await paperPage(decodeURIComponent(path.slice(7)));
   else if(path==='/batches')html=await batches(params);
   else if(path.startsWith('/batch/'))html=await batchPage(decodeURIComponent(path.slice(7)));
   else if(path==='/experiments')html=await experiments();
   else if(path.startsWith('/trace/'))html=await trace(decodeURIComponent(path.slice(7)));
   else if(path==='/sharing')html=await sharing(params);
   else if(path==='/registrations'&&isAdmin&&!python)html=await registrations(params);
   else if(path==='/organization'&&isAdmin)html=await organization(params);
   else html=card('页面不可用',link('/','返回工作台'));
   if(id===renderId)main.innerHTML=html;
 }catch(err){if(id===renderId)main.innerHTML=card('加载失败','<p role="alert">'+e(err.message)+'</p>'+btn('重试',render)+' '+link('/','返回工作台'));}
 finally{main.removeAttribute('aria-busy');}
}
app.addEventListener('click',async event=>{
  const toggle=event.target.closest('[data-password]');
 if(toggle){
   const input=document.getElementById(toggle.dataset.password);
   const show=input.type==='password';
   input.type=show?'text':'password';
   toggle.textContent=show?'隐藏密码':'显示密码';
   return;
 }
 const button=event.target.closest('[data-action]');if(!button)return;
 const fn=handlers.get(button.dataset.action);if(!fn)return;
 button.disabled=true;
 try{await fn();}catch(err){notify(err.message);}finally{button.disabled=false;}
});
app.addEventListener('submit',event=>{
 if(event.target.id!=='filters')return;
 event.preventDefault();const data=new URLSearchParams(new FormData(event.target));
 const route=event.target.dataset.route;
 const target='#'+route+'?'+data;
 if(location.hash===target)render();else location.hash=target;
});
window.addEventListener('hashchange',()=>{if(dialog.open)dialog.close();render();window.scrollTo(0,0);});
render();
})();



















