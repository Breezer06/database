#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const {once}=require('node:events');
const {finished}=require('node:stream/promises');
const {verifyData}=require('./verify.cjs');

const core=new Set(['paper','code','data','config','log','result']);
const asId=items=>new Map(items.map((x,i)=>[x.id,i+1]));
const datetime=t=>t?new Date(t.length===16?t+'Z':t).toISOString().slice(0,23).replace('T',' '):null;
const literal=value=>{
 if(value===null)return 'NULL';
 if(Number.isSafeInteger(value))return String(value);
 if(typeof value!=='string')throw new Error('SQL 值类型不支持');
 return "CONVERT(X'"+Buffer.from(value,'utf8').toString('hex')+"' USING utf8mb4)";
};
function* inserts(name,columns,rows){
 const prefix='INSERT INTO '+name+' ('+columns.join(',')+') VALUES\n';
 let chunk=[];
 for(const row of rows){
  chunk.push('('+row.map(literal).join(',')+')');
  if(chunk.length===250){yield prefix+chunk.join(',\n')+';\n';chunk=[];}
 }
 if(chunk.length)yield prefix+chunk.join(',\n')+';\n';
}
function* sql(doc,database){
 if(!/^d_fixture_[a-z0-9_]{1,32}$/.test(database))throw Error('库名必须匹配 d_fixture_[a-z0-9_]{1,32}');
 const s=doc.state;
 const institutions=asId(s.institutes),people=asId(s.people),papers=asId(s.papers),batches=asId(s.batches);
 const materials=s.materials.filter(x=>core.has(x.type)),mid=asId(materials);
 const versions=s.versions.filter(x=>mid.has(x.material_id)),vid=asId(versions);
 const nameId=new Map(s.people.map(x=>[x.name,people.get(x.id)]));
 const rowMap=(arr,fn)=>(function*(){for(const x of arr)yield fn(x);})();
 const fromAuthors=function*(){
  let i=0;
  for(const b of s.batches) for(const a of b.snapshot.authors)yield [++i,b,a];
 };
 const fromRuns=function*(){
  let i=0;
  for(const b of s.batches)for(const r of b.snapshot.runs)yield [++i,b,r];
 };
 yield '-- 仅供 feat-b 联调夹具；不得导入 A/C 正式库。脚本不建库、不清表。\n';
 yield '\x55SE `'+database+'`;\nSET NAMES utf8mb4;\nSTART TRANSACTION;\n';
 yield* inserts('institute',['institute_id','name'],rowMap(s.institutes,x=>[institutions.get(x.id),x.name]));
 yield* inserts('person',['person_id','name','is_external'],rowMap(s.people,x=>[people.get(x.id),x.name,x.category==='外部'?1:0]));
 yield* inserts('paper',['paper_id','institute_id','title','current_batch_id'],rowMap(s.papers,x=>[papers.get(x.id),institutions.get(x.institute_id),x.title,null]));
 yield* inserts('submission_batch',['batch_id','paper_id','batch_no','owner_person_id_snapshot','status','submitted_at','updated_at'],
   rowMap(s.batches,b=>[batches.get(b.id),papers.get(b.paper_id),b.round,people.get(b.snapshot.paper.owner_id),b.status,datetime(b.history.find(x=>x.action==='submit')?.time),datetime(b.updated_at)]));
 yield* inserts('batch_author',['batch_author_id','batch_id','person_id','author_name','author_order'],
   (function*(){for(const [i,b,a] of fromAuthors())yield [i,batches.get(b.id),people.get(a.person_id),a.name,a.order];})());
 yield* inserts('author_confirmation',['batch_author_id','status','confirmed_at','operated_at','opinion','operator_id','updated_at'],
   (function*(){
    let first=null, confirms;
    for(const [i,b,a] of fromAuthors()){
     if(first!==b.id){first=b.id;confirms=new Map(b.confirmations.map(c=>[c.person_id,c]));}
     const c=confirms.get(a.person_id);if(!c||c.status==='pending')continue;
     const t=datetime(c.time);yield [i,c.status,c.status==='confirmed'?t:null,t,c.reason||null,people.get(a.person_id),t];
    }
   })());
 yield* inserts('material',['material_id','paper_id','material_type'],rowMap(materials,m=>[mid.get(m.id),papers.get(m.paper_id),m.type]));
 yield* inserts('material_version',['version_id','material_id','version_no','file_name','sha256','storage_key','uploaded_by','uploaded_at'],
   rowMap(versions,v=>[vid.get(v.id),mid.get(v.material_id),v.version,v.filename,v.sha256,v.storage_key,nameId.get(v.uploader),datetime(v.created_at)]));
 yield* inserts('batch_material',['batch_id','version_id'],(function*(){for(const b of s.batches)for(const v of b.snapshot.versions)if(vid.has(v.id))yield[batches.get(b.id),vid.get(v.id)];})());
 yield* inserts('experiment_run',['run_id','batch_id','parameters','environment','log_version_id','config_version_id','started_at','finished_at','run_status'],
   (function*(){for(const [i,b,r] of fromRuns())yield [i,batches.get(b.id),JSON.stringify({summary:r.parameters}),JSON.stringify({summary:r.environment}),vid.get(r.log_version_id),vid.get(r.config_version_id),datetime(r.started_at),datetime(r.ended_at),r.status];})());
 yield* inserts('experiment_run_input',['run_id','batch_id','input_role','version_id'],
   (function*(){for(const [i,b,r] of fromRuns()){yield [i,batches.get(b.id),'code',vid.get(r.code_version_id)];yield [i,batches.get(b.id),'data',vid.get(r.data_version_id)];}})());
 yield* inserts('experiment_result',['result_id','run_id','batch_id','result_version_id','figure_label'],
   (function*(){for(const [i,b,r] of fromRuns())yield [i,i,batches.get(b.id),vid.get(r.result_version_id),r.figure];})());
 yield* inserts('admin_review',['batch_id','reviewer_id','decision','opinion','reviewed_at'],
   (function*(){for(const b of s.batches)for(const e of b.reviews)if(e.action!=='accept')yield [batches.get(b.id),nameId.get(e.actor),e.action==='approve'?'approved':'returned',e.reason||null,datetime(e.time)];})());
 yield 'UPDATE paper p JOIN (SELECT paper_id,MAX(batch_no) batch_no FROM submission_batch GROUP BY paper_id) last_batch ON last_batch.paper_id=p.paper_id JOIN submission_batch b ON b.paper_id=p.paper_id AND b.batch_no=last_batch.batch_no SET p.current_batch_id=b.batch_id;\nCOMMIT;\n';
}
async function main(){
 const [input,database,output]=process.argv.slice(2);
 if(!input||!database||!output)throw Error('用法: node b_fixture_sql.cjs INPUT.json d_fixture_唯一后缀 OUTPUT.sql');
 if(!/^d_fixture_[a-z0-9_]{1,32}$/.test(database))throw Error('库名必须匹配 d_fixture_[a-z0-9_]{1,32}');
 const doc=JSON.parse(fs.readFileSync(input,'utf8'));
 verifyData(doc);
 const stream=fs.createWriteStream(output,{encoding:'utf8',flags:'wx'});
 await once(stream,'open');
 try{
   for(const statement of sql(doc,database))if(!stream.write(statement))await once(stream,'drain');
   stream.end();await finished(stream);
 }catch(err){stream.destroy();throw err;}
 console.log('生成了 B 隔离夹具 SQL：'+output);
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={sql};
