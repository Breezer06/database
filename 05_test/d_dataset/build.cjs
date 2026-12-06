#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash, pbkdf2Sync} = require('node:crypto');

const statuses = ['draft','pending_confirm','all_confirmed','pending_review','reviewing','objection','returned','withdrawn','archived'];
const terminal = new Set(['objection','returned','withdrawn','archived']);
const types = ['paper','code','data','config','log','result','dictionary','figure','description'];
const visibilities = ['restricted','public','institute','project'];
const extensions = ['md','py','csv','json','log','csv','csv','svg','md'];
const runStatuses=['completed','running','failed'];
const fixedTime='2026-11-26T09:00:00+08:00';
const profiles={functional:{papers:12,authors:4,rounds:1},small:{papers:50,authors:8,rounds:2},medium:{papers:250,authors:16,rounds:4},extreme:{papers:1000,authors:64,rounds:8}};
const digest = b=>createHash('sha256').update(b).digest('hex');
const localDate = t=>t.slice(0,16);
const date = n=>new Date(Date.UTC(2026,10,26,1)+n*60000).toISOString().replace(/Z$/, '+00:00');
const pick = (a,n)=>a[n%a.length];
function safeNumber(s,k,min,max){
 const n=Number(s);
 if(!Number.isSafeInteger(n)||n<min||n>max) throw Error(k+' 需为 '+min+'–'+max+' 的整数');
 return n;
}
function build(options={}){
 const {profile='functional',seed=20261206}=options;
 if(!Object.hasOwn(profiles,profile)) throw Error('未知档位 '+profile);
 const {papers:N,authors:A,rounds:R}={...profiles[profile],...Object.fromEntries(Object.entries(options).filter(([k])=>['papers','authors','rounds'].includes(k)))};
 safeNumber(seed,'seed',0,4294967295);safeNumber(N,'papers',12,2000);safeNumber(A,'authors',4,100);safeNumber(R,'rounds',1,10);
 if(N*R*A>600000) throw Error('批次数 × 作者数请控制在 600,000 以内');
 let entropy=seed>>>0;
 const next=()=>entropy=(Math.imul(1664525,entropy)+1013904223)>>>0;
 const s=Object.fromEntries(['institutes','people','accounts','papers','materials','versions','tasks','runs','batches','requests','registrations'].map(k=>[k,[]]));
 s.institutes=Array.from({length:3},(_,i)=>({id:'inst'+(i+1),name:['星港计算研究所','南岭环境研究所','海岬社会科学研究所'][i],description:'合成测试组织 '+(i+1),director:'测试主管 '+(i+1)}));
 function addPerson(id,name,idx=0,category='内部',active=true){
  const p={id,name,number:'F-'+id,affiliation:s.institutes[idx%3].name,category,contact:id+'@example.invalid',rank:'测试岗',joined_at:'2021-01-02',left_at:active?'':'2025-03-20',active};s.people.push(p);return p;
 }
 function addAccount(p,username,roles,active=true,credential){
  s.accounts.push({id:'a-'+p.id,person_id:p.id,username,name:p.name,roles,role:roles[0],active,...(credential?{credential}:{}),history:[{actor:'测试管理员',time:fixedTime,roles,active}]});
 }
 const special=[
  ['owner','演示负责人',['owner','author']],
  ['author1','共同作者甲',['author']],
  ['author2','共同作者乙',['author','editor']],
  ['external','外部合作者',['author'],true,'外部'],
  ['admin','联合管理员',['admin']],
  ['reader','数据使用者',['user']],
  ['editor','项目维护者',['editor']],
  ['outsider','非项目外部访客',['user'],true,'外部'],
  ['disabled','停用账号',['user'],false],
  ['dual','双角色负责人',['owner','admin','author']],
  ['reader2','数据使用者乙',['user']],
  ['otheradmin','第二研究所管理员',['admin'],true,'内部',1],
  ['registered','已审核新用户',['user'],true,'外部'],
 ];
 const testPassword='fixture2026!';
 function credential(username){
   const salt='fixture-only-'+username;
   return {salt,hash:pbkdf2Sync(testPassword,salt,100000,32,'sha256').toString('hex')};
 }
 for(const [id,name,roles,active=true,category='内部',inst=0] of special){
  const person=addPerson(id,name,inst,category,active);
  addAccount(person,id,roles,active,id==='registered'?credential(id):undefined);
 }
 const pool=[];
 for(let i=4;i<A;i++){
   const p=addPerson('collab'+(i+1),'批量合作者 '+(i+1),i%3,i%5===0?'外部':'内部');
   addAccount(p,p.id,['author']);pool.push(p.id);
 }
 const names=new Map(s.people.map(p=>[p.id,p]));
 function makeAuthor(id,i){
   const p=names.get(id);return {person_id:id,name:p.name,affiliation:p.affiliation,order:i+1,corresponding:i===0};
 }
 for(let n=1;n<=N;n++){
  const index=n-1, id='p'+n, ownerId=index%4===3?'dual':'owner', authorIds=[ownerId,'author1','author2','external',...pool];
  const paper={id,institute_id:pick(s.institutes,index).id,owner_id:ownerId,owner:names.get(ownerId).name,
   title:n===11?'前端字段边界：全角、引号 “数据” · Δ · 数据前缀%_ 与较长标题'.padEnd(220,'研'):'研档合成论文 '+String(n).padStart(4,'0')+' · '+pick(['城市热岛','近岸水质','遥感校验','区域社会调查','气象样本','生态恢复'],index),
   abstract:n===11?'测试长摘要、标点和换行。\n'.repeat(32):'验证可复现性，不对应真实论文。',
   keywords:'版本，验证；Δ、边界',direction:pick(['城市计算','环境监测','数据治理'],index),venue:'合成案例期刊',
   publication_status:pick(['准备投稿','已投稿','已发表'],index),doi:n===11?'':'10.0000/fixture.'+n,
   visibility:pick(visibilities,index),authors:n===12?[]:authorIds.map(makeAuthor),editor_ids:n===10?[]:['editor']};
  s.papers.push(paper);
  const task={id:'t'+n,paper_id:id,name:'实验登记 '+n,purpose:'重复性与版本映射',method:'固定随机种子和留出验证',metrics:'MAE/RMSE/r²'};
  s.tasks.push(task);
  let lastRound=n===12?0:R;
  for(let j=0;j<types.length;j++){
    const type=types[j],mid=id+'-m-'+type;
    s.materials.push({id:mid,name:'测试材料 · '+type,paper_id:id,type,visibility:pick(visibilities,j)});
  }
  for(let round=1;round<=Math.max(1,lastRound);round++){
   const versions=types.map((type,j)=>{
     const ext=extensions[j], material_id=id+'-m-'+type, rnd=next(), content=type==='data'?'id,temp\n1,'+(26.5+(n+round)%5/10).toFixed(1)+'\n2,27.0\n':type==='result'?'metric,value\nMAE,'+(0.10+(n+round)%8/100).toFixed(2)+'\n':type==='config'?JSON.stringify({seed:rnd,batch:32}):type==='figure'?'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3"/></svg>':'# 合成材料 '+type+'\n'+id+' '+round+' '+rnd+'\n';
     return {id:id+'-v-'+type+'-'+round,material_id,version:round,filename:(type==='data'?'观测数据':type)+'-v'+round+'.'+ext,format:ext,size:Buffer.byteLength(content),sha256:digest(content),storage_key:id+'/'+type+'/'+round,uploader:paper.owner,created_at:date(n*20+round),notes:round>1?'修订并冻结版本':'初次合成登记',content};
   });
   s.versions.push(...versions);
   const versionByType=Object.fromEntries(types.map((t,j)=>[t,versions[j].id]));
   const run={id:id+'-run-'+round,task_id:task.id,paper_id:id,name:'实验运行 '+round,parameters:'seed='+next()+'; fold=5',environment:'Ubuntu / Python 3.12 / CPU',started_at:localDate(date(n*20+round)),ended_at:localDate(date(n*20+round+1)),status:pick(runStatuses,index+round-1),figure:'图 '+round};
   if(run.status==='running')run.ended_at='';
   for(const t of ['code','data','config','log','result'])run[t+'_version_id']=versionByType[t];
   s.runs.push(run);
   if(round>lastRound) continue;
   const status=round<lastRound?pick(['returned','withdrawn','archived'],index+round):pick(statuses,index);
   const time=date(n*20+round+2);
   const confirmations=paper.authors.map((a,j)=>{
      let st='pending';if(status==='objection'&&j===A-1)st='objection';
      else if(['all_confirmed','pending_review','reviewing','returned','archived'].includes(status)||(status==='pending_confirm'&&j<A-1)||(status==='objection'&&j<A-1)||(status==='withdrawn'&&j===0))st='confirmed';
      return {person_id:a.person_id,status:st,time:st==='pending'?'':time,reason:st==='objection'?'需核对气象字典中的测量单位':''};
   });
   const review=(action,reason='')=>({action,actor:'联合管理员',time,reason});
   const reviews=[];
   if(['reviewing','returned','archived'].includes(status)){
     reviews.push(review('accept'));
     if(status==='returned')reviews.push(review('return','缺少环境版本号'));
     if(status==='archived')reviews.push(review('approve','版本核验通过'));
   }
   const history=status==='draft'?[]:[{action:'start',actor:paper.owner,time,reason:''}];
   for(const c of confirmations.filter(x=>x.status!=='pending')) history.push({action:c.status==='confirmed'?'confirm':'object',actor:names.get(c.person_id).name,time,reason:c.reason});
   if(['pending_review','reviewing','returned','archived'].includes(status))history.push({action:'submit',actor:paper.owner,time,reason:''});
   history.push(...reviews);
   if(status==='withdrawn')history.push({action:'withdraw',actor:paper.owner,time,reason:'需更换错误附件'});
   s.batches.push({id:id+'-b'+round,paper_id:id,round,status,updated_at:time,snapshot:{paper,authors:paper.authors,versions,runs:[run]},confirmations,reviews,history});
  }
 }
 const mainArchive=s.batches.find(b=>b.paper_id==='p9'&&b.status==='archived'&&b.round===R);
 const archivedData=mainArchive.snapshot.versions.find(v=>v.material_id==='p9-m-data');
 // 为共享验收准备需要授权的同一数据材料，公共/所内/项目级用其他分类验证。
 s.materials.find(m=>m.id==='p9-m-data').visibility='restricted';
 const historicalData=s.versions.find(v=>v.id==='p9-v-data-1');
 if(R===1){
   // 同一材料先登记旧版本，当前归档只冻结更新后的 V2；旧 V1 存在但不能因为 V2 申请而被下载。
   const olderContent='id,temp\n1,26.5\n2,\n';
   const old={...archivedData,id:'p9-v-data-older',version:1,filename:'观测数据-旧版.csv',storage_key:'p9/data/older',notes:'未进入任何归档清单',content:olderContent,size:Buffer.byteLength(olderContent),sha256:digest(olderContent)};
   s.versions.push(old);
   archivedData.version=2;archivedData.filename='观测数据-v2.csv';archivedData.storage_key='p9/data/2';
 }
 const archivedLog=mainArchive.snapshot.versions.find(v=>v.material_id==='p9-m-log');
 const archivedResult=mainArchive.snapshot.versions.find(v=>v.material_id==='p9-m-result');
 s.materials.find(m=>m.id==='p9-m-log').visibility='restricted';
 s.materials.find(m=>m.id==='p9-m-result').visibility='restricted';
 s.requests=[
  ['req-pending','reader2',archivedData,'pending','复现数据清洗步骤'],
  ['req-approved','reader',archivedData,'approved','已验证再现图表所需'],
  ['req-rejected','outsider',archivedLog,'rejected','检查日志'],
  ['req-result','reader',archivedResult,'approved','验证匿名结果追溯']
 ].map(([id,applicant_id,v,status,reason])=>({id,version_id:v.id,filename:v.filename,version:v.version,applicant_id,applicant:names.get(applicant_id).name,reason,status,created_at:fixedTime,reviewer:status==='pending'?'':'联合管理员',decided_at:status==='pending'?'':date(1000),decision_reason:status==='pending'?'':status==='approved'?'用途合理':'缺少使用说明'}));
 s.registrations=[
  {id:'reg-pending',username:'pending.test',real_name:'待审核申请人',status:'pending',created_at:fixedTime,credential:credential('pending.test')},
  {id:'reg-yes',username:'registered',real_name:'已审核新用户',status:'approved',created_at:fixedTime,decided_at:date(1000),reviewer:'联合管理员',reason:'资料齐备'},
  {id:'reg-no',username:'rejected.test',real_name:'未通过申请人',status:'rejected',created_at:fixedTime,decided_at:date(1001),reviewer:'联合管理员',reason:'测试：资料不全'}
 ];
 const meta={profile,seed,papers:N,authors:A,rounds:R,archive:mainArchive.id,archiveData:archivedData.id,archiveResult:archivedResult.id,archiveLog:archivedLog.id,olderData:R===1?'p9-v-data-older':historicalData.id,counts:Object.fromEntries(Object.entries(s).map(([k,v])=>[k,v.length])),testPassword};
 return {meta,state:s};
}

function args(argv){
 const opts={};
 for(let i=0;i<argv.length;i+=2){
   const [k,v]=[argv[i],argv[i+1]];if(v===undefined) throw Error('缺少参数值: '+k);
   if(['--profile','--out'].includes(k)) opts[k.slice(2)]=v;
   else if(['--seed','--papers','--authors','--rounds'].includes(k)) opts[k.slice(2)]=Number(v);
   else throw Error('未知参数 '+k);
 }return opts;
}
if(require.main===module){
 try{
  if(process.argv.includes('--help')){console.log('node build.cjs --profile functional|small|medium|extreme --out PATH [--seed 20261206] [--papers N] [--authors N] [--rounds N]');process.exit(0);}
  if(!process.argv.slice(2).includes('--out')) throw Error('请明确指定 --out 目标文件');
  const opts=args(process.argv.slice(2)), result=build(opts);
  const target=path.resolve(opts.out);fs.mkdirSync(path.dirname(target),{recursive:true});
  const serialized=result.meta.profile==='functional'?JSON.stringify(result,null,2):JSON.stringify(result);
  fs.writeFileSync(target,serialized+'\n',{flag:'wx'});console.log(JSON.stringify(result.meta,null,2));
 }catch(err){console.error(err.message);process.exitCode=1;}
}
module.exports={build,profiles,statuses,types,visibilities,terminal,runStatuses};
