'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const net=require('node:net');
const {spawn}=require('node:child_process');
const {createHash}=require('node:crypto');
const {once}=require('node:events');
const root=path.resolve(__dirname,'../..');
const fileOption=process.argv.find(x=>x.startsWith('--file='));
const shouldBrowse=process.argv.includes('--browser'), extreme=!!fileOption;
async function main(){
 const netServer=net.createServer();netServer.listen(0,'127.0.0.1');await once(netServer,'listening');
 const port=netServer.address().port;await new Promise(r=>netServer.close(r));
 const base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['03_frontend/serve.cjs',fileOption?'--dataset-file='+path.resolve(fileOption.slice(7)):'--dataset'],
   {cwd:root,env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','inherit']});
 let browser;
 try{
   await Promise.race([once(child.stdout,'data'),once(child,'exit').then(([code])=>{throw Error('服务启动失败 '+code);})]);
   const data=async url=>{const response=await fetch(base+'/__dataset/'+url);assert(response.ok,url+': '+response.status);return response.json();};
   const meta=await data('meta');assert.equal(meta.collections.length,11);
   assert.equal(meta.canPlay,!extreme);
   const batches=meta.collections.find(c=>c.name==='batches');
   const materials=meta.collections.find(c=>c.name==='materials');
   assert.equal(batches.facets.find(f=>f.field==='status').values.length,9);
   assert.equal(materials.facets.find(f=>f.field==='type').values.length,9);
   for(const [category,field,collection] of [['batches','status',batches],['materials','type',materials]]){
     for(const {value,count} of collection.facets.find(f=>f.field===field).values){
       const found=await data('list/'+category+'?'+new URLSearchParams({field,value}));
       assert.equal(found.total,count);assert(found.items.every(row=>row[field]===value));
     }
   }
   const cases=(await data('cases')).items;assert.equal(cases.length,meta.cases);
   for(const r of meta.reports)assert((await data('report/'+r.id)).data);
   let inspected=0, files=0;
   async function view(category,id){
     const r=await data('row/'+category+'/'+encodeURIComponent(id));assert.equal(r.id,id);
     assert(!JSON.stringify(r).match(/"(credential|password|password_hash|secret|token)":/i));
     inspected++;return r;
   }
   for(const c of meta.collections){
     const p=await data('list/'+c.name), last=Math.max(1,Math.ceil(p.total/p.size));
     assert.equal(p.total,c.total);
     const selected=extreme?[p,last>1?await data('list/'+c.name+'?page='+last):null].filter(Boolean)
       :await Promise.all(Array.from({length:last},(_,i)=>i===0?Promise.resolve(p):data('list/'+c.name+'?page='+(i+1))));
     const seen=new Set();
     for(const group of selected)for(const row of group.items){
       assert(!seen.has(row.id),'分页重复 '+row.id);seen.add(row.id);
       const detail=await view(c.name,row.id);
       if(c.name==='versions'&&typeof detail.content==='string'&&(!extreme||files<2)){
         const raw=await fetch(base+'/__dataset/file/versions/'+encodeURIComponent(row.id));assert(raw.ok);
         const bytes=Buffer.from(await raw.arrayBuffer());
         assert.equal(createHash('sha256').update(bytes).digest('hex'),detail.sha256);assert.equal(bytes.length,detail.size);files++;
       }
     }
     if(!extreme)assert.equal(seen.size,c.total);
   }
   assert.equal((await fetch(base+'/__dataset/list/papers',{method:'POST'})).status,405);
   assert.equal((await fetch(base+'/__dataset/meta',{headers:{Origin:'http://example.invalid'}})).status,403);
   if(shouldBrowse){
     const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
     browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||undefined});
     const context=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:800}});
     const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
     await page.goto(base+'/dataset');
     for(const c of meta.collections){
       await page.locator('#collections a[href="#'+c.name+'"]').click();
       await page.locator('#view').getByRole('heading',{name:c.title,exact:true}).waitFor();
       const first=page.locator('#view tbody a').first(), id=(await first.getAttribute('href')).split('/')[1];
       await first.click();await page.getByRole('heading',{name:'记录详情 · '+decodeURIComponent(id),exact:true}).waitFor();
     }
     await page.goto(base+'/dataset#batches/p2-b1');
     await page.getByText('作者确认',{exact:true}).waitFor();
     await page.getByText('冻结快照',{exact:true}).waitFor();
     if(extreme){
       await page.goto(base+'/dataset#versions');
       await page.getByRole('heading',{name:'材料版本',exact:true}).waitFor();
       await page.getByLabel('跳到第几页').fill(String(Math.ceil(meta.collections.find(x=>x.name==='versions').total/30)));
       await page.getByRole('button',{name:'跳页',exact:true}).click();
       const vtotal=meta.collections.find(x=>x.name==='versions').total,last=Math.ceil(vtotal/30);
       const shown=last.toLocaleString('zh-CN');
       await page.locator('.pager span').filter({hasText:shown+' / '+shown}).waitFor();
       assert.equal(await page.locator('#view tbody tr').count(),(vtotal-1)%30+1);
     }
     await page.goto(base+'/dataset#cases');await page.getByRole('heading',{name:/测试场景 ·/}).waitFor();
     await page.getByLabel('检索测试场景').fill('BATCH-02');await page.getByText('BATCH-02',{exact:true}).waitFor();
     assert.equal(await page.locator('#view tbody tr').count(),1);
     await page.goto(base+'/dataset#reports/cPressure');await page.getByRole('heading',{name:'真实 C 并发与压力结果',exact:true}).waitFor();
     if(meta.canPlay){
       await page.evaluate(()=>localStorage.setItem('research-deposit-demo-v1','ordinary-demo-untouched'));
       await page.getByRole('button',{name:'进入功能数据业务演示'}).click();
       await page.getByRole('button',{name:'负责人',exact:true}).click();
       await page.goto(base+'/#/batch/p2-b1');await page.getByRole('heading',{name:'作者确认 · 3 / 4',exact:true}).waitFor();
       assert.equal(await page.getByRole('button',{name:'提交审核',exact:true}).count(),0);
       await page.getByRole('button',{name:'切换账号'}).click();
       await page.getByRole('link',{name:'进入演示',exact:true}).click();
       await page.getByRole('button',{name:'外部作者',exact:true}).click();
       await page.goto(base+'/#/batch/p2-b1');await page.getByRole('button',{name:'确认本人'}).click();
       await page.getByRole('dialog').getByRole('button',{name:'确认执行'}).click();
       await page.getByRole('heading',{name:'作者确认 · 4 / 4',exact:true}).waitFor();
       await page.getByRole('button',{name:'恢复原始测试数据'}).click();
       await page.getByRole('dialog').getByRole('button',{name:'确认执行'}).click();
       await page.getByRole('heading',{name:'作者确认 · 3 / 4',exact:true}).waitFor();
       assert.equal(await page.evaluate(()=>localStorage.getItem('research-deposit-demo-v1')),'ordinary-demo-untouched');
     }else assert.equal(await page.getByRole('button',{name:'进入功能数据业务演示'}).count(),0);
     const mobile=await context.newPage();await mobile.setViewportSize({width:390,height:844});
     await mobile.goto(base+'/dataset#versions');await mobile.getByRole('heading',{name:'材料版本',exact:true}).waitFor();
     assert(await mobile.evaluate(()=>document.documentElement.scrollWidth===window.innerWidth),'移动端表格不应撑宽整个页面');
     await mobile.close();
     assert.deepEqual(errors,[]);
   }
   console.log(JSON.stringify({profile:meta.meta.profile,collections:meta.collections.length,recordTotal:meta.collections.reduce((n,c)=>n+c.total,0),
     detailsChecked:inspected,fileChecksums:files,scenarios:cases.length,reports:meta.reports.length,browser:shouldBrowse},null,2));
 }finally{if(browser)await browser.close();child.kill();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
