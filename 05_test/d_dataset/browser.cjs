#!/usr/bin/env node
'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const fs=require('node:fs');
const net=require('node:net');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const manual=process.argv.includes('--show');
const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'functional.json'),'utf8'));

async function freePort(){
 const server=net.createServer();
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const {port}=server.address();
 await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
 return port;
}
async function main(){
 const port=await freePort(), base='http://127.0.0.1:'+port;
 const server=spawn(process.execPath,[path.join(root,'03_frontend/serve.cjs')],{cwd:root,env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','pipe']});
 let browser;
 try{
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(([code])=>{throw Error('静态服务提前退出: '+code);})]);
  browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||undefined,headless:!manual});
  const context=await browser.newContext({acceptDownloads:true});
  await context.addInitScript(({origin,serialized})=>{
   if(location.origin===origin&&!localStorage.getItem('d-fixture-installed')){
     localStorage.setItem('research-deposit-demo-v1',serialized);
     localStorage.setItem('d-fixture-installed','true');
   }
  },{origin:base,serialized:JSON.stringify(fixture.state)});
  const page=await context.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(8000);
  if(manual){
   await page.goto(base+'/#/login');
   console.log('已在隔离浏览器打开 '+base+'；owner、external、admin、reader / demo123。关闭浏览器或 Ctrl+C 退出。');
   await Promise.race([once(browser,'disconnected'),once(process,'SIGINT')]);
   return;
  }
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
  const heading=name=>page.getByRole('heading',{name,exact:true});
  const btnClick=async(name,reason)=>{
   await button(name,page.locator('main')).first().click();
   const modal=page.getByRole('dialog');
   if(reason)await modal.locator('textarea').fill(reason);
   await button('确认执行',modal).click();await modal.waitFor({state:'hidden'});
   await page.locator('main[aria-busy]').waitFor({state:'detached'});
  };
  const login=async(user,display)=>{
   if(await button('切换账号').count())await button('切换账号').click();
   await page.goto(base+'/#/login');
   await page.getByLabel('账号名').fill(user);
   await page.locator('input[name=password]').fill('demo123');
   await button('登录').click();await heading('你好，'+display).waitFor();
  };
  const batch=async()=>{await page.goto(base+'/#/batch/p2-b1');await heading(fixture.state.papers.find(p=>p.id==='p2').title).waitFor();};
  await login('owner','演示负责人');await batch();await heading('作者确认 · 3 / 4').waitFor();
  assert.equal(await button('提交审核').count(),0);
  await login('external','外部合作者');await batch();await btnClick('确认本人');
  await heading('作者确认 · 4 / 4').waitFor();
  await login('owner','演示负责人');await batch();await btnClick('提交审核');
  await login('admin','联合管理员');await batch();await btnClick('受理审核');await btnClick('退回修改','缺少本轮可复现环境记录');
  await page.getByText('缺少本轮可复现环境记录',{exact:true}).first().waitFor();
  await login('reader','数据使用者');await page.goto(base+'/#/sharing');await heading('材料共享').waitFor();
  const archive=fixture.state.versions.find(v=>v.id===fixture.meta.archiveData);
  const row=page.getByRole('row').filter({hasText:archive.filename});
  const [download]=await Promise.all([page.waitForEvent('download'),row.getByRole('button',{name:'下载',exact:true}).click()]);
  assert.equal(download.suggestedFilename(),archive.filename);
  await page.goto(base+'/#/trace/'+fixture.meta.archiveResult);await heading('实验结果追溯').waitFor();
  await page.getByText(archive.filename,{exact:true}).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS：独立本机浏览器中，3/4 禁止送审、4/4 送审、管理员退回、授权下载及结果追溯。');
 }finally{
  if(browser)await browser.close();
  server.kill();
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
