'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const spec={
 institutes:['研究所',['id','name','director','description']],
 people:['人员',['id','name','affiliation','category','active']],
 accounts:['账号与角色',['id','username','name','roles','active']],
 papers:['论文',['id','title','owner','visibility','publication_status']],
 materials:['材料',['id','name','paper_id','type','visibility']],
 versions:['材料版本',['id','filename','material_id','version','size']],
 tasks:['实验任务',['id','name','paper_id','purpose']],
 runs:['运行与结果追溯',['id','name','paper_id','status','figure']],
 batches:['汇交批次与快照',['id','paper_id','round','status','updated_at']],
 requests:['共享申请',['id','filename','version','applicant','status']],
 registrations:['注册申请',['id','username','real_name','status']],
};
const facets=['status','visibility','type','active'];
const secrets=/^(credential|password|password_hash|testpassword|token|secret)$/i;
function parseCsv(text){
  const rows=[];let row=[],value='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){value+='"';i++;}
      else quoted=!quoted;
    }else if(c===','&&!quoted){row.push(value);value='';}
    else if(c==='\n'&&!quoted){row.push(value.replace(/\r$/,''));if(row.some(Boolean))rows.push(row);row=[];value='';}
    else value+=c;
  }
  if(quoted)throw Error('覆盖表 CSV 引号未闭合');
  if(row.length||value){row.push(value.replace(/\r$/,''));rows.push(row);}
  const columns=rows.shift();
  if(!columns||columns.length!==5||rows.some(r=>r.length!==5))throw Error('覆盖表必须含五列');
  return rows.map(([id,scene,input,expected,evidence])=>({id,scene,input,expected,evidence}));
}
function sanitized(_,value){return secrets.test(_)?undefined:value;}
function openDataset(filename,coverageFile,reportDir){
  const stat=fs.statSync(filename);
  if(!stat.isFile()||stat.size>350*1024*1024)throw Error('请选择生成器创建的 JSON 文件；大小上限 350 MiB');
  const raw=fs.readFileSync(filename,'utf8'), {state,meta}=JSON.parse(raw);
  if(!meta||!['functional','small','medium','extreme'].includes(meta.profile)||!Number.isSafeInteger(meta.seed)||
    !state||Object.keys(state).some(key=>!Object.hasOwn(spec,key))||Object.keys(spec).some(key=>!Array.isArray(state[key])))
    throw Error('数据格式不匹配；只接受本项目生成器的合成样本');
  const key='research-deposit-dataset-'+createHash('sha256').update(raw).digest('hex').slice(0,24);
  const summaries=[], collections={};
  for(const [name,[title,cols]] of Object.entries(spec)){
    const items=state[name], byId=new Map(), fields={};
    for(const f of facets)fields[f]=new Map();
    for(const row of items){
      if(!row||typeof row.id!=='string'||!row.id||byId.has(row.id))throw Error('记录编号缺失或重复：'+name);
      byId.set(row.id,row);
      for(const f of facets)if(typeof row[f]==='boolean'||typeof row[f]==='string'){
        const v=String(row[f]), map=fields[f];map.set(v,(map.get(v)||0)+1);
      }
    }
    const used=Object.entries(fields).filter(([,v])=>v.size>0).map(([field,values])=>({field,values:Array.from(values,([value,count])=>({value,count}))}));
    summaries.push({name,title,cols,total:items.length,facets:used});
    collections[name]={items,byId,cols};
  }
  const cases=parseCsv(fs.readFileSync(coverageFile,'utf8'));
  const reportNames={
    functional:'功能数据与 Mock',extreme:'极端档 Mock 读取',cFixture:'C SQLite 功能夹具',cCases:'真实 C 功能验收',
    cExtreme:'C SQLite 极端夹具',cPressure:'真实 C 并发与压力结果',
  };
  const filenames={functional:'functional-results.json',extreme:'extreme-results.json',cFixture:'c-fixture-report.json',
    cCases:'c-fixture-smoke.json',cExtreme:'c-extreme-report.json',cPressure:'../d_c_acceptance/verified-results.json'};
  const reports=Object.keys(reportNames).map(id=>({id,title:reportNames[id],data:JSON.parse(fs.readFileSync(path.resolve(reportDir,filenames[id]),'utf8'))}));
  const canPlay=meta.profile==='functional'&&stat.size<=512*1024;
  const baseline=canPlay?JSON.stringify(state):null;
  return {key,canPlay,request(req,res,u){
    const send=(status,value)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(req.method==='HEAD'?undefined:JSON.stringify(value,sanitized));
    };
    const [, , kind,name,id]=u.pathname.split('/');
    if(kind==='meta'){
      const data={...meta};
      delete data.testPassword;
      return send(200,{meta:data,key,canPlay,collections:summaries,cases:cases.length,reports:reports.map(({id,title})=>({id,title}))});
    }
    if(kind==='seed'){
      if(!canPlay)return send(409,{message:'只有功能档可以装入交互演示'});
      // Synthetic login records belong solely to the isolated local mock session, never the read-only inventory.
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return res.end(req.method==='HEAD'?undefined:baseline);
    }
    if(kind==='cases')return send(200,{items:cases});
    if(kind==='report'){
      const report=reports.find(x=>x.id===name);
      return report?send(200,report):send(404,{message:'未找到报告'});
    }
    if(!Object.hasOwn(collections,name??''))return send(404,{message:'未找到数据分类'});
    const col=collections[name];
    if(kind==='row'||kind==='file'){
      let record;try{record=col.byId.get(decodeURIComponent(id??''));}catch{return send(400,{message:'记录编号无效'});}
      if(!record)return send(404,{message:'未找到该记录'});
      if(kind==='row')return send(200,record);
      if(name!=='versions'||typeof record.content!=='string')return send(404,{message:'此记录没有合成文件'});
      const buffer=Buffer.from(record.content);
      const file=String(record.filename||'fixture.txt').split(/[\\/]/).at(-1);
      const encoded=encodeURIComponent(file).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encoded,
        'Content-Length':buffer.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return res.end(req.method==='HEAD'?undefined:buffer);
    }
    if(kind!=='list')return send(404,{message:'未找到测试数据接口'});
    const params=u.searchParams,q=(params.get('q')||'').slice(0,160).trim().toLocaleLowerCase();
    const field=params.get('field'),filter=params.get('value');
    const n=Math.max(1,Math.min(10**8,Number.parseInt(params.get('page'),10)||1));
    const size=30,start=(n-1)*size, page=[];
    const searchable=[...new Set([...col.cols,'id','status','material_id','task_id','person_id','owner_id','institute_id','version_id','paper_id',
      'abstract','keywords','doi','method','parameters','environment','reason','decision_reason','notes','sha256','result_version_id','code_version_id','data_version_id','config_version_id','log_version_id'])];
    let total=0;
    for(const entry of col.items){
      if(facets.includes(field)&&filter!==null&&String(entry[field])!==filter)continue;
      if(q&&!searchable.some(k=>entry[k]!=null&&String(entry[k]).toLocaleLowerCase().includes(q)))continue;
      if(total>=start&&page.length<size)page.push(Object.fromEntries(col.cols.map(k=>[k,entry[k]])));
      total++;
    }
    return send(200,{items:page,total,page:n,size});
  }};
}
module.exports={openDataset,parseCsv};
