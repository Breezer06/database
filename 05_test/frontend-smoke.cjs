const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const output = path.join(__dirname,'frontend-screenshots');
fs.mkdirSync(output,{recursive:true});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||undefined});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
 const errors=[];page.on('pageerror',err=>errors.push(err.message));
 const base=process.env.FRONTEND_URL||'http://127.0.0.1:4173';
 const visit=async(route,title)=>{
   await page.goto(base+'/#'+route);
   await page.getByRole('heading',{name:title,exact:true}).first().waitFor();
 };
 const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
 const role=async name=>{
   if(await button('切换账号').count())await button('切换账号').click();
   await page.getByRole('link',{name:'进入演示'}).click();
   await button(name).click();
   await page.getByRole('heading',{name:/你好/}).waitFor();
 };
 const capture=async name=>page.screenshot({path:path.join(output,name+'.png'),fullPage:true});
 const doAction=async(name,reason)=>{
   await button(name,page.locator('main')).first().click();
   const modal=page.getByRole('dialog');
   if(reason)await modal.locator('textarea').fill(reason);
   await button('确认执行',modal).click();
   await modal.waitFor({state:'hidden'});
   await page.locator('main[aria-busy]').waitFor({state:'detached'});
 };
 await visit('/login','登录平台');
 await page.waitForFunction(()=>document.querySelector('.archive-photo')?.naturalWidth>0);
 await capture('01-login');
 assert.equal(await page.getByRole('heading',{name:'演示账号'}).count(),0);
 await page.getByRole('link',{name:'申请注册'}).click();
 await page.getByLabel('账号名').fill('new-researcher');
 await page.getByLabel('真实姓名').fill('赵研');
 await page.locator('input[name=password]').fill('demo-new-2026');
 await button('显示密码').click();
 assert.equal(await page.locator('input[name=password]').getAttribute('type'),'text');
 await button('隐藏密码').click();
 assert.equal(await page.locator('input[name=password]').getAttribute('type'),'password');
 await button('提交注册申请').click();
 await page.getByRole('heading',{name:'登录平台'}).waitFor();
 const fillLogin=async()=>{
   await page.getByLabel('账号名').fill('new-researcher');
   await page.locator('input[name=password]').fill('demo-new-2026');
   await button('登录').click();
 };
 await fillLogin();await page.getByRole('alert').filter({hasText:'正在审核'}).waitFor();
 await role('管理员');await visit('/organization?tab=accounts','组织管理');
 await page.getByRole('link',{name:'注册审批'}).click();
 await page.getByRole('row').filter({hasText:'new-researcher'}).getByRole('button',{name:'通过'}).click();
 await button('确认执行',page.getByRole('dialog')).click();
 await page.getByRole('row').filter({hasText:'new-researcher'}).getByText('已通过').waitFor();
 await capture('13-registration-review');
 await button('切换账号').click();
 await fillLogin();await page.getByRole('heading',{name:'你好，赵研'}).waitFor();
 await role('负责人');await capture('02-dashboard');
 await visit('/papers','论文项目');await capture('03-papers');
 const title='面向城市微气候的多源观测融合研究';
 await visit('/batch/b1',title);
 await page.getByRole('heading',{name:'作者确认 · 3 / 4'}).waitFor();
 assert.equal(await button('提交审核').count(),0);
 await capture('04-owner-3-of-4');
 await role('管理员');await visit('/batch/b1',title);
 assert.equal(await button('受理审核').count(),0);
 assert.equal(await button('通过并归档').count(),0);
 await role('外部作者');await visit('/batch/b1',title);await capture('05-external-confirm');
 await doAction('确认本人');
 await page.getByRole('heading',{name:'作者确认 · 4 / 4'}).waitFor();
 await role('负责人');await visit('/batch/b1',title);await doAction('提交审核');
 await role('管理员');await visit('/batches','管理员审核看板');await capture('06-admin-board');
 await visit('/organization','组织管理');await capture('07-organization');
 await visit('/batch/b1',title);await doAction('受理审核');await doAction('退回修改','缺少 Python 版本说明');
 await role('负责人');await visit('/paper/p1',title);
 await page.locator('summary').filter({hasText:'气象观测数据'}).click();
 await capture('08-material-versions');
 await button('上传新版本').click();
 let modal=page.getByRole('dialog');
 await modal.locator('input[type=file]').setInputFiles({name:'observations-v2.csv',mimeType:'text/csv',buffer:Buffer.from('temperature\n20\n')});
 await modal.locator('textarea').fill('补充第二轮数据');
 await button('保存',modal).click();await modal.waitFor({state:'hidden'});
 await button('编辑').last().click();
 modal=page.getByRole('dialog');
 await modal.getByLabel('软硬件环境').fill('Ubuntu 22.04 / CPU / Python 3.12');
 const v2=await modal.getByLabel('原始数据版本').locator('option').filter({hasText:'observations-v2.csv'}).getAttribute('value');
 await modal.getByLabel('原始数据版本').selectOption(v2);
 await button('保存',modal).click();await modal.waitFor({state:'hidden'});
 await button('发起新批次').click();modal=page.getByRole('dialog');
 const selected=await modal.getByLabel('冻结材料版本').evaluate(el=>Array.from(el.selectedOptions,o=>o.value));
 await modal.getByLabel('冻结材料版本').selectOption([...selected,'v3']);
 await button('确认发起',modal).click();await modal.waitFor({state:'hidden'});
 const batchLink=page.getByRole('link',{name:title,exact:true}).first();
 const b2=(await batchLink.getAttribute('href')).slice(1);
 assert.notEqual(b2,'/batch/b1');
 await visit(b2,title);await page.getByRole('heading',{name:'作者确认 · 0 / 4'}).waitFor();
 await visit('/batch/b1',title);await page.getByRole('heading',{name:'历史快照'}).waitFor();
 assert.equal(await page.getByText('Ubuntu 22.04 / CPU / Python 3.12',{exact:true}).count(),0);
 await capture('09-history-snapshot');
 for(const name of ['负责人','作者 1','作者 2','外部作者']){await role(name);await visit(b2,title);await doAction('确认本人');}
 await role('负责人');await visit(b2,title);await doAction('提交审核');
 await role('管理员');await visit(b2,title);await doAction('受理审核');await doAction('通过并归档','已核对软件版本');
 await role('数据使用者');await visit('/sharing','材料共享');
 const version=page.getByRole('row').filter({hasText:'observations.csv'});
 await version.getByRole('button',{name:'申请访问'}).click();
 modal=page.getByRole('dialog');await modal.locator('textarea').fill('复现城市温度预测结果');await button('确认执行',modal).click();await modal.waitFor({state:'hidden'});
 await role('管理员');await visit('/sharing','材料共享');await doAction('批准','同意下载此版本');
 await role('数据使用者');await visit('/sharing','材料共享');
 const [download]=await Promise.all([page.waitForEvent('download'),version.getByRole('button',{name:'下载'}).click()]);
 assert.equal(download.suggestedFilename(),'observations.csv');
 assert.equal(await page.getByRole('row').filter({hasText:'observations-v2.csv'}).getByRole('button',{name:'申请访问'}).count(),1);
 await capture('10-version-grant');
 await page.setViewportSize({width:390,height:844});
 await visit('/sharing','材料共享');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
 await page.setViewportSize({width:1440,height:1000});
 await role('管理员');await visit('/trace/v6','实验结果追溯');
 for(const selector of ['.version-note','.version-download']){
   assert.equal(await page.locator(selector).first().evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap');
 }
 await capture('11-result-trace');
  await button('重置演示').click();
 modal=page.getByRole('dialog');
 await modal.getByLabel('选择演示场景').selectOption('archived');
 await button('加载演示场景',modal).click();await modal.waitFor({state:'hidden'});
 await visit('/trace/v8','实验结果追溯');
 const lineage=page.getByRole('list',{name:'运行引用的版本'});
 await lineage.getByText('observations-v2.csv',{exact:true}).waitFor();
 await lineage.getByText('metrics-v2.csv',{exact:true}).waitFor();
 await capture('12-demo-archive-trace');
 await role('数据使用者');await visit('/sharing','材料共享');
 assert.equal(await page.getByRole('row').filter({hasText:'observations-v2.csv'}).getByRole('button',{name:'申请访问'}).count(),1);
 await role('管理员');await visit('/organization?tab=accounts','组织管理');
 await page.getByRole('row').filter({has:page.getByText('owner',{exact:true})}).getByRole('button',{name:'编辑'}).click();
 modal=page.getByRole('dialog');
 await modal.getByLabel('角色（可多选）').selectOption(['owner','admin']);
 await button('保存',modal).click();await modal.waitFor({state:'hidden'});
 await role('负责人');await visit('/papers','论文项目');
 await button('新建论文').waitFor();
 await page.getByRole('link',{name:'组织管理'}).waitFor();
 await visit('/batches','管理员审核看板');
 await visit('/paper/p1',title);
 await button('编辑论文').waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS: role paths, 3/4 gate, return and new snapshot, archival, one-version grant, trace.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});





