window.createPythonApi = (send, currentUser) => {
 const id=x=>String(x??'');
 const role=r=>({data_user:'user',maintainer:'editor'}[r]||r);
 const version=v=>({...v,id:id(v.id),version:v.version_no,size:v.size_bytes,created_at:v.uploaded_at,notes:v.change_note,visibility:v.visibility,uploader:v.uploader_id});
 const author=a=>({...a,person_id:id(a.person_id),order:a.author_order,corresponding:!!a.is_corresponding});
 const paper=p=>({...p,id:id(p.id),owner_id:id(p.owner_person_id),institute_id:id(p.institute_id),owner:id(p.owner_person_id),direction:p.research_field,publication_status:p.submission_status,authors:(p.authors||[]).map(author)});
 const get=p=>send('GET',p);
 const fan=async(items,fn)=>(await Promise.all(items.map(fn))).flat();
 const papers=async()=> (await get('/papers')).map(paper);
 const rowsFor=(p)=>get('/papers/'+p+'/batches');
 const myAdmin=(iid)=>currentUser().grants.some(g=>g.role==='admin'&&String(g.scope_id)===id(iid));
 const authActions=(b,p,authors,confirmations)=>{
   const u=currentUser(), a=[], confirming=['pending_confirm','all_confirmed'].includes(b.status);
   if(confirming && authors.some(x=>x.person_id===u.id)){
     a.push(confirmations.some(x=>x.person_id===u.id&&x.status==='confirmed')?'unconfirm':'confirm','object');
   }
   if(p.owner_id===u.id){
     if(b.status==='all_confirmed'&&b.progress?.all_confirmed)a.push('submit');
     if(b.status==='pending_review')a.push('withdraw');
   }
   if(myAdmin(p.institute_id)&&b.status==='pending_review')a.push('accept');
   if(myAdmin(p.institute_id)&&b.status==='reviewing')a.push('approve','return');
   return a;
 };
 async function batch(bid,p){
   const b=await get('/batches/'+bid);
   p??=paper(await get('/papers/'+b.paper_id));
   const authors=(b.author_snapshot||[]).map(author);
   const confirmations=(b.confirmations||[]).map(c=>({person_id:id(c.person_id),status:c.state,reason:c.opinion,time:c.updated_at}));
   const reviews=(b.reviews||[]).map(r=>({action:r.decision==='pass'?'approve':r.decision,actor:r.reviewer_name,time:r.created_at,reason:r.opinion}));
   const frozen={...b.paper_snapshot,title:b.paper_snapshot?.title||p.title};
   return {...b,id:id(b.id),paper_id:id(b.paper_id),round:b.batch_no,title:frozen.title,confirmed_count:b.progress?.confirmed||0,author_count:b.progress?.total||0,
     allowed_actions:authActions(b,p,authors,confirmations),confirmations,reviews,history:[],snapshot:{paper:frozen,authors,versions:(b.material_snapshot||[]).map(version),runs:[]}};
 }
 const materials=async pid=>(await get('/papers/'+pid+'/materials')).map(m=>({...m,id:id(m.id),type:m.material_type}));
 const versions=async mid=>(await get('/materials/'+mid+'/versions')).map(version);
 const results=async pid=>get('/papers/'+pid+'/trace');
 const traceRow=r=>({id:id(r.result_id),result_version_id:id(r.result_id),name:r.figure_no||'实验结果 '+r.result_id,parameters:r.params,environment:r.env,started_at:r.start_at,ended_at:r.end_at,figure:r.figure_no});
 const page=(rows,q)=>{
   const term=q.get('q')?.trim().toLowerCase(), state=q.get('status');
   const found=rows.filter(x=>(!term||[x.title,x.name,x.filename,x.filename&&x.filename+' · V'+x.version].some(v=>v?.toLowerCase().includes(term)))&&(!state||x.status===state));
   const size=Number(q.get('page_size'))||8, n=Number(q.get('page'))||1;
   return {items:found.slice((n-1)*size,n*size),total:found.length};
 };
 return async(method,path,body,download)=>{
   const url=new URL(path,'http://local.invalid'), [,key,item,action]=url.pathname.split('/'),q=url.searchParams,pid=q.get('paper_id');
   if(method==='POST'&&key==='login'){
     const a=await send(method,'/auth/login',body);
     const grants=a.roles||[], roles=[...new Set(grants.map(x=>role(x.role)))];
     return {user:{id:id(a.person_id),name:a.person_name,username:body.username,institute_id:id(a.institute_id),grants,roles:roles.length?roles:['author']}};
   }
   if(key==='versions'&&action==='download')return send(method,'/materials/versions/'+item+'/download',undefined,download);
   if(key==='batches'&&item){
     if(method==='GET')return batch(item);
     if(['confirm','unconfirm','object'].includes(action))return send(method,'/batches/'+item+'/confirm',{action:action==='unconfirm'?'withdraw_confirm':action,opinion:body?.reason||''});
     if(['approve','return'].includes(action))return send(method,'/batches/'+item+'/review',{decision:action==='approve'?'pass':'return',opinion:body?.reason||''});
     if(['submit','accept','withdraw'].includes(action))return send(method,path);
   }
   if(method==='POST'&&key==='batches')return send(method,'/papers/'+body.paper_id+'/batches/start');
   if(method==='POST'&&key==='papers'&&!item)return send(method,path,{...body,research_field:body.direction,submission_status:body.publication_status});
      if(method==='POST'&&key==='institutes')return send(method,path,{name:body.name,intro:body.description});
   if(method==='POST'&&key==='people')return send(method,'/persons',{...body,institute_id:Number(currentUser().institute_id),employee_no:body.number,title_or_grade:body.rank,category:body.category==='外部'?'external':'internal',is_external:body.category==='外部'?1:0});
   if(key==='papers'&&action==='authors')return send(method,path,body);
   if(method==='POST'&&key==='tasks')return send(method,'/experiments/tasks',{...body,title:body.name,plan:body.method,metric:body.metrics});
   if(method==='POST'&&key==='runs')return send(method,'/experiments/runs',body);
   if(method==='POST'&&key==='results')return send(method,'/experiments/results',body);
   if(method==='POST'&&key==='materials')return send(method,path,{...body,material_type:body.type});
   if(method==='POST'&&key==='versions'){
     const data=new FormData();data.set('file',body.get('file'));data.set('change_note',body.get('notes')||'');
     return send(method,'/materials/'+body.get('material_id')+'/versions',data);
   }
   if(method==='POST'&&key==='requests')return send(method,'/access/requests',{material_version_id:Number(body.version_id),reason:body.reason});
   if(method==='PATCH'&&key==='requests')return send('POST','/access/requests/'+item+'/decide',{decision:body.status==='approved'?'approve':'reject',note:body.reason});
   if(method!=='GET')throw new Error('当前 Python 后端交付没有提供此操作的接口。');
   if(key==='papers'&&item){
     const p=paper(await get(path)),u=currentUser();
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
     const t=await get('/todo/'+currentUser().id);
     rows=await fan(t.filter(x=>x.my_state!=='confirmed'),async x=>batch(x.batch_id));
   }else if(key==='batches'||key==='papers'){
     let ps=await papers();
     if(pid)ps=ps.filter(p=>p.id===pid);
     if(key==='papers'&&(q.get('owner_id')||q.get('author_id'))){
       const filters=new URLSearchParams();
       if(q.get('owner_id'))filters.set('owner',q.get('owner_id'));
       if(q.get('author_id'))filters.set('author',q.get('author_id'));
       ps=(await get('/papers?'+filters)).map(paper);
     }
     rows=await fan(ps,async p=>{
       const bs=await rowsFor(p.id);
       if(key==='papers')return {...p,status:bs.at(-1)?.status||'draft'};
       return fan(bs,async b=>batch(b.id,p));
     });
   }else if(key==='materials')rows=pid?await materials(pid):[];
   else if(key==='versions')rows=await versions(q.get('material_id'));
   else if(key==='tasks')rows=pid?(await get('/papers/'+pid+'/experiments')).map(t=>({...t,name:t.title,method:t.plan,metrics:t.metric})):[];
   else if(key==='runs')rows=pid?(await results(pid)).map(traceRow):await fan(await papers(),async p=>(await results(p.id)).map(traceRow));
   else if(key==='institutes')rows=(await get('/institutes')).map(i=>({...i,id:id(i.id),description:i.intro}));
   else if(key==='people')rows=(await get('/institutes/'+currentUser().institute_id+'/persons')).map(p=>({...p,id:id(p.id),number:p.employee_no,rank:p.title_or_grade,joined_at:p.join_at,category:p.is_external?'外部':'内部',active:!!p.active}));
   else if(key==='requests'){
     const u=currentUser();
     rows=myAdmin(u.institute_id)?(await get('/institutes/'+u.institute_id+'/access-requests')).map(r=>({...r,status:r.state,version_id:id(r.material_version_id),decision_reason:r.decision_note,decided_at:r.reviewed_at})):
       (await get('/persons/'+u.id+'/grants')).map(r=>({...r,applicant:u.name,status:'approved',version_id:id(r.material_version_id),decision_reason:r.decision_note,decided_at:r.reviewed_at}));
   }else if(key==='catalog'){
     rows=await fan(await papers(),async p=>{
       const archived=(await rowsFor(p.id)).filter(b=>b.status==='archived');
       if(!archived.length)return [];
       const frozen=(await fan(archived,async b=>(await batch(b.id,p)).snapshot.versions));
       const candidates=await fan(await materials(p.id),async m=>(await versions(m.id)).map(v=>({...v,name:m.name,type:m.type,visibility:v.visibility==='inherit'||!v.visibility?p.visibility:v.visibility})));
       const fingerprint=v=>JSON.stringify([v.type||v.material_type,v.filename,v.version,v.sha256]);
       const selected=new Set(frozen.map(fingerprint)),counts=new Map();
       for(const v of candidates){const k=fingerprint(v);counts.set(k,(counts.get(k)||0)+1);}
       return fan(candidates.filter(v=>selected.has(fingerprint(v))&&counts.get(fingerprint(v))===1),async v=>({...v,can_download:(await get('/materials/versions/'+v.id+'/permission')).allowed}));
     });
   }else rows=[];
   return page(rows,q);
 };
};



