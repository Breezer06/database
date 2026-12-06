window.createPythonApi = (send, currentUser) => {
 const id=x=>String(x??'');
 const role=r=>({data_user:'user',maintainer:'editor',coauthor:'author'}[r]||r);
 const version=v=>({...v,id:id(v.id),version:v.version_no??v.version,size:v.size_bytes??v.size,created_at:v.uploaded_at??v.created_at,notes:v.change_note??v.notes,visibility:v.visibility,uploader:v.uploader_name??v.uploader_id??v.uploader});
 const author=a=>({...a,person_id:id(a.person_id),order:a.author_order,corresponding:!!a.is_corresponding});
 const paper=p=>({...p,id:id(p.id),owner_id:id(p.owner_person_id),institute_id:id(p.institute_id),owner:p.owner_name||(p.authors||[]).find(a=>id(a.person_id)===id(p.owner_person_id))?.name||id(p.owner_person_id),direction:p.research_field,publication_status:p.submission_status,authors:(p.authors||[]).map(author)});
 // The C API lists batches by paper and trace rows separately. Cap total fan-out even
 // when multiple cards (or pages) load at once; don't bind a queued request to a later login.
 const pending=[];
 let active=0;
 function drain(){
   while(active<6&&pending.length){
     const {path,actor,resolve,reject}=pending.shift();active++;
     if(currentUser()!==actor){active--;reject(new Error('登录身份已切换，请刷新页面。'));continue;}
     Promise.resolve().then(()=>send('GET',path,undefined,false,actor)).then(resolve,reject).finally(()=>{active--;drain();});
   }
 }
 return async(method,path,body,download)=>{
 const actor=currentUser();
 const get=path=>new Promise((resolve,reject)=>{pending.push({path,actor,resolve,reject});drain();});
 const fan=async(items,fn)=>(await Promise.all(items.map(fn))).flat();
 const segment=encodeURIComponent;
 const summaryOrder=(a,b)=>(Date.parse(b.updated_at)||0)-(Date.parse(a.updated_at)||0)||
   Number(b.batch_no??0)-Number(a.batch_no??0)||id(b.id).localeCompare(id(a.id),'en',{numeric:true});
 const newest=rows=>[...rows].sort((a,b)=>Number(b.batch_no??0)-Number(a.batch_no??0)||summaryOrder(a,b))[0];
 const event=(r,kind)=>({action:r.action||(kind==='review'?(r.decision==='pass'?'approve':r.decision):undefined),actor:r.reviewer_name||r.actor_name||r.actor,time:r.created_at||r.time,reason:r.opinion||r.reason});
 const papers=async()=> (await get('/papers')).map(paper);
 const rowsFor=(p)=>get('/papers/'+segment(p)+'/batches');
 const myAdmin=(iid)=>!!iid&&(actor?.grants||[]).some(g=>g.role==='admin'&&id(g.scope_id)===id(iid));
 const authActions=(b,p,authors,confirmations)=>{
   const u=actor, a=[], confirming=['pending_confirm','all_confirmed'].includes(b.status);
   if(confirming && authors.some(x=>x.person_id===u.id)){
     a.push(confirmations.some(x=>x.person_id===u.id&&x.status==='confirmed')?'unconfirm':'confirm','object');
   }
   if(p.owner_id===u.id){
     const n=Number(b.progress?.total), done=Number(b.progress?.confirmed);
     if(b.status==='all_confirmed'&&b.progress?.all_confirmed&&Number.isInteger(n)&&n>0&&done===n)a.push('submit');
     if(b.status==='pending_review')a.push('withdraw');
   }
   if(myAdmin(p.institute_id)&&b.status==='pending_review')a.push('accept');
   if(myAdmin(p.institute_id)&&b.status==='reviewing')a.push('approve','return');
   // Only narrow C's action list, never grant beyond the present role and batch state.
   return Array.isArray(b.allowed_actions)?a.filter(x=>b.allowed_actions.includes(x)):a;
 };
 async function batch(bid,p){
   const b=await get('/batches/'+segment(bid));
   p??=paper(await get('/papers/'+segment(b.paper_id)));
   const authors=(b.author_snapshot||[]).map(author);
   const confirmations=(b.confirmations||[]).map(c=>({person_id:id(c.person_id),status:c.state,reason:c.opinion,time:c.updated_at}));
   const reviews=(b.reviews||[]).map(r=>event(r,'review'));
   const frozen={...b.paper_snapshot,title:b.paper_snapshot?.title||p.title};
   return {...b,id:id(b.id),paper_id:id(b.paper_id),round:b.batch_no,title:frozen.title,confirmed_count:b.progress?.confirmed||0,author_count:b.progress?.total||0,
     allowed_actions:authActions(b,p,authors,confirmations),confirmations,reviews,history:(b.history||[]).map(r=>event(r)),snapshot:{paper:frozen,authors,versions:(b.material_snapshot||[]).map(version),runs:[]}};
 }
 const materials=async pid=>(await get('/papers/'+segment(pid)+'/materials')).map(m=>({...m,id:id(m.id),type:m.material_type}));
 const versions=async mid=>(await get('/materials/'+segment(mid)+'/versions')).map(version);
 const results=async pid=>get('/papers/'+segment(pid)+'/trace');
 const traceRow=r=>({id:id(r.result_id),result_version_id:id(r.result_id),name:r.figure_no||'实验结果 '+r.result_id,parameters:r.params,environment:r.env,started_at:r.start_at,ended_at:r.end_at,status:({done:'completed'})[r.state]||r.state,figure:r.figure_no});
 const page=(rows,q)=>{
   const term=q.get('q')?.trim().toLowerCase(), state=q.get('status');
   const found=rows.filter(x=>(!term||[x.title,x.name,x.filename,x.filename&&x.filename+' · V'+x.version].some(v=>typeof v==='string'&&v.toLowerCase().includes(term)))&&(!state||x.status===state));
   const int=(value,fallback,max)=>/^\d+$/.test(value||'')?Math.max(1,Math.min(Number(value),max)):fallback;
   const size=int(q.get('page_size'),8,100), n=int(q.get('page'),1,Number.MAX_SAFE_INTEGER);
   return {items:found.slice((n-1)*size,n*size),total:found.length};
 };
   const url=new URL(path,'http://local.invalid'), [,key,item,action]=url.pathname.split('/'),q=url.searchParams,pid=q.get('paper_id');
   if(method==='POST'&&key==='login'){
     const a=await send(method,'/auth/login',body);
     const grants=a.roles||[], roles=[...new Set(grants.map(x=>role(x.role)))];
     return {user:{id:id(a.person_id),name:a.person_name,username:body.username,institute_id:id(a.institute_id),grants,roles}};
   }
   if(key==='versions'&&action==='download')return send(method,'/materials/versions/'+item+'/download',undefined,download);
   if(key==='batches'&&item){
     if(method==='GET')return batch(decodeURIComponent(item));
     if(['confirm','unconfirm','object'].includes(action))return send(method,'/batches/'+item+'/confirm',{action:action==='unconfirm'?'withdraw_confirm':action,opinion:body?.reason||''});
     if(['approve','return'].includes(action))return send(method,'/batches/'+item+'/review',{decision:action==='approve'?'pass':'return',opinion:body?.reason||''});
     if(['submit','accept','withdraw'].includes(action))return send(method,path);
   }
   if(method==='POST'&&key==='batches')return send(method,'/papers/'+segment(body.paper_id)+'/batches/start');
   if(method==='POST'&&key==='papers'&&!item)return send(method,path,{institute_id:body.institute_id,title:body.title,abstract:body.abstract,keywords:body.keywords,research_field:body.direction,venue:body.venue,submission_status:body.publication_status,doi:body.doi,visibility:body.visibility});
   if(method==='POST'&&key==='institutes')return send(method,path,{name:body.name,intro:body.description});
   if(method==='POST'&&key==='people')return send(method,'/persons',{...body,institute_id:Number(body.institute_id||actor.institute_id),employee_no:body.number,title_or_grade:body.rank,category:body.category==='外部'?'external':'internal',is_external:body.category==='外部'?1:0});
   if(key==='papers'&&action==='authors')return send(method,path,body);
   if(method==='POST'&&key==='tasks')return send(method,'/experiments/tasks',{paper_id:body.paper_id,title:body.name,purpose:body.purpose,plan:body.method,metric:body.metrics});
   if(method==='POST'&&key==='runs')return send(method,'/experiments/runs',body);
   if(method==='POST'&&key==='results')return send(method,'/experiments/results',body);
   if(method==='POST'&&key==='materials')return send(method,path,{paper_id:body.paper_id,name:body.name,material_type:body.type});
   if(method==='POST'&&key==='versions'){
     const data=new FormData();data.set('file',body.get('file'));data.set('change_note',body.get('notes')||'');
     return send(method,'/materials/'+body.get('material_id')+'/versions',data);
   }
   if(method==='POST'&&key==='requests'){
     const number=Number(body.version_id);
     if(!/^\d+$/.test(String(body.version_id))||!Number.isSafeInteger(number)||number<1)throw new Error('请输入有效的正整数版本编号。');
     return send(method,'/access/requests',{material_version_id:number,reason:body.reason});
   }
   if(method==='PATCH'&&key==='requests')return send('POST','/access/requests/'+item+'/decide',{decision:body.status==='approved'?'approve':'reject',note:body.reason});
   if(method!=='GET')throw new Error('当前 Python 后端交付没有提供此操作的接口。');
   if(key==='papers'&&item){
     const p=paper(await get(path)),u=actor;
     const can_manage=p.owner_id===u.id;
     return {...p,can_edit:can_manage||u.grants.some(g=>['editor','maintainer'].includes(g.role)&&id(g.scope_id)===p.id),can_manage};
   }
   if(key==='trace'){
     const d=await get('/results/'+item+'/trace');
     const r=d.run,vs=['code','data','config','log','result'].map(k=>d[k+'_version']).filter(Boolean).map(version);
     return {...traceRow({result_id:item,figure_no:d.result.figure_no,...r}),...Object.fromEntries(['code','data','config','log'].map(k=>[k+'_version_id',id(r[k+'_version_id'])])),result_version_id:id(d.result.result_version_id),trace_id:item,versions:vs};
   }
   let rows;
   if(key==='todos'){
     const t=await get('/todo/'+segment(actor.id));
     const entries=[...new Map(t.filter(x=>x.my_state!=='confirmed').map(x=>[id(x.batch_id),x])).values()];
     // Dashboard's todo panel needs just its first page; only hydrate displayed rows.
     if(!q.get('q')&&!q.get('status')){
       const selected=page(entries,q);
       return {items:await fan(selected.items,async x=>batch(x.batch_id)),total:selected.total};
     }
     rows=await fan(entries,async x=>batch(x.batch_id));
   }else if(key==='batches'||key==='papers'){
     let ps;
     if(key==='papers'&&(q.get('owner_id')||q.get('author_id'))){
       const filters=new URLSearchParams();
       if(q.get('owner_id'))filters.set('owner',q.get('owner_id'));
       if(q.get('author_id'))filters.set('author',q.get('author_id'));
       ps=(await get('/papers?'+filters)).map(paper);
     }else if(pid){
       ps=[paper(await get('/papers/'+segment(pid)))];
     }else ps=await papers();
     if(pid)ps=ps.filter(p=>p.id===pid);
     const titleFilter=q.get('q')?.trim().toLowerCase();
     if(key==='papers'){
       if(titleFilter)ps=ps.filter(p=>[p.title,p.name].some(v=>typeof v==='string'&&v.toLowerCase().includes(titleFilter)));
       if(!q.get('status')){
         const selected=page(ps,q);
         return {items:await fan(selected.items,async p=>({...p,status:newest(await rowsFor(p.id))?.status||'draft'})),total:selected.total};
       }
       rows=await fan(ps,async p=>({...p,status:newest(await rowsFor(p.id))?.status||'draft'}));
     }else{
       const summaries=await fan(ps,async p=>(await rowsFor(p.id)).map(b=>({...b,title:b.paper_snapshot?.title||b.title||p.title,paper:p})));
       summaries.sort(summaryOrder);
       if(titleFilter){
         // The summaries can omit the historical title; search the frozen value.
         rows=await fan(summaries,async b=>batch(b.id,b.paper));
       }else{
         const selected=page(summaries,q);
         return {items:await fan(selected.items,async b=>batch(b.id,b.paper)),total:selected.total};
       }
     }
   }else if(key==='materials')rows=pid?await materials(pid):[];
   else if(key==='versions')rows=await versions(q.get('material_id'));
   else if(key==='tasks')rows=pid?(await get('/papers/'+segment(pid)+'/experiments')).map(t=>({...t,name:t.title,method:t.plan,metrics:t.metric})):[];
   else if(key==='runs')rows=pid?(await results(pid)).map(traceRow):await fan(await papers(),async p=>(await results(p.id)).map(traceRow));
   else if(key==='institutes')rows=(await get('/institutes')).map(i=>({...i,id:id(i.id),description:i.intro}));
   else if(key==='people')rows=(await get('/institutes/'+segment(q.get('institute_id')||actor.institute_id)+'/persons')).map(p=>({...p,id:id(p.id),number:p.employee_no,rank:p.title_or_grade,joined_at:p.join_at,category:p.is_external?'外部':'内部',active:!!p.active}));
   else if(key==='requests'){
     const u=actor;
     const scopes=[...new Set((u.grants||[]).filter(g=>g.role==='admin').map(g=>id(g.scope_id)).filter(s=>/^\d+$/.test(s)&&Number(s)>0))];
     rows=q.get('view')!=='mine'&&scopes.length?
       (await fan(scopes,scope=>get('/institutes/'+segment(scope)+'/access-requests'))).sort((a,b)=>Number(b.id)-Number(a.id))
         .map(r=>({...r,status:r.state,version_id:id(r.material_version_id),decision_reason:r.decision_note,decided_at:r.reviewed_at})):
       (await get('/persons/'+segment(u.id)+'/grants')).map(r=>({...r,applicant:u.name,status:'approved',version_id:id(r.material_version_id),decision_reason:r.decision_note,decided_at:r.reviewed_at||r.granted_at}));
   }else if(key==='catalog'){
     rows=await fan(await papers(),async p=>{
       const archived=(await rowsFor(p.id)).filter(b=>b.status==='archived');
       if(!archived.length)return [];
       const frozen=(await fan(archived,async b=>(await batch(b.id,p)).snapshot.versions));
       const candidates=await fan(await materials(p.id),async m=>(await versions(m.id)).map(v=>({...v,name:m.name,type:m.type,visibility:v.visibility==='inherit'||!v.visibility?p.visibility:v.visibility})));
       const fingerprint=v=>(v.type||v.material_type)&&v.filename&&v.version!=null&&v.sha256
         ?JSON.stringify([v.type||v.material_type,v.filename,v.version,v.sha256]):null;
       const ids=new Set(frozen.map(v=>id(v.material_version_id)).filter(Boolean));
       const selected=new Set(frozen.filter(v=>!v.material_version_id).map(fingerprint).filter(Boolean)),counts=new Map();
       for(const v of candidates){const k=fingerprint(v);if(k)counts.set(k,(counts.get(k)||0)+1);}
       return candidates.filter(v=>ids.has(v.id)||(selected.has(fingerprint(v))&&counts.get(fingerprint(v))===1));
     });
     // Authorize the displayed versions independently of neighboring versions.
     const unique=[...new Map(rows.map(v=>[v.id,v])).values()];
     const selected=page(unique,q);
     return {items:await fan(selected.items,async v=>({...v,can_download:(await get('/materials/versions/'+segment(v.id)+'/permission')).allowed===true})),total:selected.total};
   }else rows=[];
   return page(rows,q);
 };
};



