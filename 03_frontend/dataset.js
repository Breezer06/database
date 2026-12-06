'use strict';
const dom=id=>document.getElementById(id);
const node=(tag,value)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=String(value);return e;};
const link=(label,href)=>{const a=node('a',label);a.href=href;return a;};
const api=async route=>{const r=await fetch('/__dataset/'+route,{cache:'no-store'});const value=await r.json();if(!r.ok)throw Error(value.message||'读取失败');return value;};
const fields={id:'编号',name:'名称',title:'题名',summary:'说明',director:'主管',description:'说明',affiliation:'所属机构',category:'类别',
 active:'启用',username:'账号',roles:'角色',owner:'负责人',visibility:'可见范围',publication_status:'发表状态',paper_id:'论文',
 material_id:'材料',version:'版本号',size:'字节',filename:'文件名',type:'类型',purpose:'目的',status:'状态',figure:'图表',round:'轮次',
 updated_at:'更新时间',applicant:'申请人',real_name:'姓名',authors:'作者名单',snapshot:'冻结快照',recommendation:'建议',
 confirmations:'作者确认',reviews:'审核记录',history:'操作记录',versions:'版本记录',runs:'运行记录',content:'合成文件内容',
 person_id:'人员',owner_id:'负责人编号',institute_id:'研究所',task_id:'实验任务',version_id:'版本',applicant_id:'申请人编号',
 data_version_id:'数据版本',code_version_id:'代码版本',config_version_id:'配置版本',log_version_id:'日志版本',result_version_id:'结果版本',
 sha256:'SHA-256',environment:'软硬件环境',parameters:'参数',reason:'原因',editor_ids:'维护成员'};
const labels={draft:'草稿',pending_confirm:'待作者确认',all_confirmed:'全员已确认',pending_review:'待管理员审核',reviewing:'审核中',objection:'存在异议',
 returned:'已退回',withdrawn:'已撤回',archived:'已归档',pending:'待处理',approved:'已通过',rejected:'已拒绝',confirmed:'已确认',completed:'完成',running:'运行中',
 failed:'失败',public:'公开',project:'项目成员',institute:'所内',restricted:'指定人员',inherit:'沿用上级',paper:'论文',code:'代码',data:'数据',
 config:'配置',log:'日志',result:'结果',dictionary:'字典',figure:'图表',description:'说明',true:'是',false:'否'};
const rel={paper_id:'papers',person_id:'people',owner_id:'people',institute_id:'institutes',material_id:'materials',task_id:'tasks',applicant_id:'people',
 version_id:'versions',data_version_id:'versions',code_version_id:'versions',config_version_id:'versions',log_version_id:'versions',result_version_id:'versions'};
const human=(key,value)=>value===null||value===undefined||value===''?'—':Array.isArray(value)?value.join('、'):
 (['status','visibility','type','active'].includes(key)&&labels[value]?labels[value]+' · '+value:String(value));
const fmt=n=>Number(n).toLocaleString('zh-CN');
const href=(category,id)=>'#'+category+(id?'/'+encodeURIComponent(id):'');
let dataset,nonce=0,filters={},opened=null;
const route=()=>{const [tab,id]=location.hash.slice(1).split('/');try{return [tab||'papers',decodeURIComponent(id||'')];}catch{return ['papers',''];}};
const mkButton=(label,fn)=>{const b=node('button',label);b.type='button';b.onclick=fn;return b;};
function valueElement(k,val,depth=0){
 if(rel[k]&&typeof val==='string'&&val)return link(val,href(rel[k],val));
 if(k==='content'&&typeof val==='string')return node('pre',val);
 if(val&&typeof val==='object'){
   if(Array.isArray(val)&&!val.length)return node('span','空列表');
   const details=node('details'),n=Array.isArray(val)?val.length:Object.keys(val).length;
   details.append(node('summary',Array.isArray(val)?fmt(n)+' 条':'展开 '+fmt(n)+' 项'));details.open=depth===0&&n<6;
   details.addEventListener('toggle',()=>{
     if(!details.open||details.children.length>1)return;
     details.append(record(val,depth+1));
   });
   return details;
 }
 return node('span',human(k,val));
}
function record(object,depth=0){
 const list=node('dl');
 for(const [k,v] of Object.entries(object)){
   const item=node('dd');item.append(valueElement(k,v,depth));list.append(node('dt',fields[k]||k),item);
 }
 return list;
}
function table(columns,rows,resolve){
 const box=node('div');box.className='scroll';
 const t=node('table'),th=node('thead'),head=node('tr'),body=node('tbody');
 for(const k of columns){const h=node('th',fields[k]||k);h.scope='col';head.append(h);}
 th.append(head);
 for(const row of rows){const tr=node('tr');for(const k of columns){const td=node('td');td.append(resolve(k,row));tr.append(td);}body.append(tr);}
 t.append(th,body);box.append(t);return box;
}
function nav(current){
 const tabs=[...dataset.collections,{name:'cases',title:'测试场景',total:dataset.cases},{name:'reports',title:'实测报告',total:dataset.reports.length}];
 dom('collections').replaceChildren(...tabs.map(x=>{
   const a=link(x.title,href(x.name));a.append(node('b',fmt(x.total)));if(current===x.name)a.setAttribute('aria-current','page');return a;
 }));
}
function renderDetail(category,item){
 const p=dom('detail');p.hidden=false;
 const h=node('h2','记录详情 · '+item.id);h.tabIndex=-1;
 p.replaceChildren(h,link('返回此分类',href(category)),record(item));
 if(category==='versions'&&typeof item.content==='string')p.insertBefore(link('下载合成文件', '/__dataset/file/versions/'+encodeURIComponent(item.id)),p.lastChild);
 h.focus({preventScroll:true});p.scrollIntoView({behavior:'auto'});
}
function renderCases(view,rows){
 fields.scene='场景';fields.input='输入与起点';fields.expected='预期';fields.evidence='验证层';
 view.replaceChildren(node('h2','测试场景 · '+rows.length+' 项'),node('p','失败分支和压力测试是操作与记录，不伪装成可提交的业务行。'));
 const search=node('input');search.type='search';search.placeholder='，例如：越权、归档、压力';search.setAttribute('aria-label','检索测试场景');
 const container=node('div'), draw=()=>{const q=search.value.trim().toLowerCase();const result=rows.filter(r=>Object.values(r).some(v=>v.toLowerCase().includes(q)));
   container.replaceChildren(result.length?table(['id','scene','input','expected','evidence'],result,(k,r)=>node('span',r[k])):node('p','没有匹配的场景。'));};
 search.addEventListener('input',draw);view.append(search,container);draw();
}
async function render(){
 const [category,id]=route(), token=++nonce, box=dom('view'), status=dom('status');
 if(!dataset)return;
 if(!(dataset.collections.some(c=>c.name===category)||['cases','reports'].includes(category))){location.hash='papers';return;}
 if(opened!==category)nav(category);
 dom('detail').hidden=true;status.textContent='加载中…';
 try{
   if(category==='cases'){
     const r=await api('cases');if(token!==nonce)return;
     renderCases(box,r.items);status.textContent='';opened=category;return;
   }
   if(category==='reports'){
     const item=dataset.reports.find(r=>r.id===id), list=node('div');list.className='actions';
     for(const r of dataset.reports)list.append(link(r.title,href('reports',r.id)));
     box.replaceChildren(node('h2','实测报告'),list,node('p','以下是归档结果，不是本次页面加载时重新跑出的指标。'));
     if(item){const r=await api('report/'+item.id);if(token!==nonce)return;box.append(node('h3',r.title),record(r.data));}
     status.textContent='';opened=category;return;
   }
   const c=dataset.collections.find(x=>x.name===category);
   const state=filters[category]||={q:'',facet:'',page:1};
   const params=new URLSearchParams({q:state.q,page:state.page});
   if(state.facet){const [field,value]=state.facet.split('|');params.set('field',field);params.set('value',value);}
   const list=await api('list/'+category+'?'+params);
   if(token!==nonce)return;
   const form=node('form');form.className='filters';
   const q=node('input');q.type='search';q.maxLength=160;q.value=state.q;q.placeholder='编号、标题、状态等';
   const qlabel=node('label','检索 ');qlabel.append(q);form.append(qlabel);
   if(c.facets.length){
     const label=node('label','筛选 '),select=node('select'), all=node('option','全部记录');all.value='';select.append(all);
     for(const f of c.facets){const group=node('optgroup');group.label=fields[f.field]||f.field;
       for(const x of f.values){const o=node('option',human(f.field,x.value)+'（'+fmt(x.count)+'）');o.value=f.field+'|'+x.value;group.append(o);}select.append(group);}
     select.value=state.facet;select.onchange=()=>{state.facet=select.value;state.q=q.value.trim();state.page=1;render();};
     label.append(select);form.append(label);
   }
   const search=node('button','查找');form.append(search);
   form.onsubmit=ev=>{ev.preventDefault();state.q=q.value.trim();state.page=1;render();};
   const pages=Math.max(1,Math.ceil(list.total/list.size)), pager=node('div');pager.className='pager';
   const move=n=>{state.page=n;if(id)location.hash=category;else render();};
   const prev=mkButton('上一页',()=>move(Math.max(1,state.page-1))),next=mkButton('下一页',()=>move(Math.min(pages,state.page+1)));
   prev.disabled=state.page<=1;next.disabled=state.page>=pages;
   const page=node('input');page.type='number';page.min=1;page.max=pages;page.value=state.page;page.setAttribute('aria-label','跳到第几页');
   const jump=node('form');jump.className='actions';jump.append(page,node('button','跳页'));jump.onsubmit=ev=>{ev.preventDefault();move(Math.min(pages,Math.max(1,Number(page.value)||1)));};
   pager.append(prev,node('span',fmt(state.page)+' / '+fmt(pages)+' 页'),next,jump);
   box.replaceChildren(node('h2',c.title),form,list.items.length?table(c.cols,list.items,(key,row)=>key==='id'?link(row.id,href(category,row.id)):valueElement(key,row[key])):node('p','没有匹配的记录。'),pager);
   status.textContent=fmt(list.total)+' 条符合条件 / '+fmt(c.total)+' 条记录；点击编号查看完整详情。';
   if(id){const item=await api('row/'+category+'/'+encodeURIComponent(id));if(token!==nonce)return;renderDetail(category,item);}
   opened=category;
 }catch(e){if(token===nonce)status.textContent=e.message;}
}
(async()=>{
 try{
   dataset=await api('meta');
   dom('profile').textContent=dataset.meta.profile+' / 种子 '+dataset.meta.seed;
   const play=dom('play'),note=dom('play-note');play.hidden=!dataset.canPlay;
   note.textContent=dataset.canPlay?'首次打开会装载此功能样本。进一步演示可用负责人、外部作者、管理员、数据使用者快捷登录。':
     '大样本可逐类筛选、翻页、跳页和检查详情；业务演示请另启功能档。';
   play.onclick=async()=>{
     play.disabled=true;
     try{
       const key=dataset.key;
       if(localStorage.getItem(key+':baseline')===null)localStorage.setItem(key+':baseline',JSON.stringify(await api('seed')));
       location.assign('/#/demo');
     }catch(e){note.textContent='无法装载交互样本：'+e.message;play.disabled=false;}
   };
   window.addEventListener('hashchange',render);render();
 }catch(e){dom('status').textContent='无法加载测试数据：'+e.message;}
})();
