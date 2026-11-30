const { chromium }=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||undefined});
 try{
  const page=await browser.newPage({acceptDownloads:true});
  page.setDefaultTimeout(8000);
  page.on('response',r=>{if(r.status()>=400)console.error(r.status(),new URL(r.url()).pathname);});
  const base=process.env.FRONTEND_URL||'http://127.0.0.1:4173';
  const button=name=>page.getByRole('button',{name,exact:true});
  const pageErrors=[];page.on('pageerror',err=>pageErrors.push(err.message));
  const login=async name=>{
   await page.goto(base);
   if(await button('退出登录').count())await button('退出登录').click();
   await page.getByLabel('账号名').fill(name);
   await page.locator('input[name=password]').fill('123456');
   await button('登录').click();
   await page.getByRole('heading',{name:/你好/}).waitFor();
  };
  const visit=async(path,heading)=>{await page.goto(base+'/#'+path);await page.getByRole('heading',{name:heading}).first().waitFor();};
  const action=async(name,reason)=>{
   await button(name).click();
   const dialog=page.getByRole('dialog');
   if(reason)await dialog.getByRole('textbox').fill(reason);
   await dialog.getByRole('button',{name:/确认/}).click();
   await dialog.waitFor({state:'hidden'});
  };
  await login('owner');
  await visit('/paper/1',/论文/);
  await action('发起新批次');
  const batchLink=page.locator('a[href^="#/batch/"]').first();
  const batch=(await batchLink.getAttribute('href')).slice(1);
  for(const user of ['owner','author2','author3','external']){
   await login(user);await visit(batch,'当前批次快照');
   if(user==='external'){
    await page.getByRole('heading',{name:'作者确认 · 3 / 4'}).waitFor();
    assert.equal(await button('提交审核').count(),0);
   }
   await action('确认本人');
  }
  await login('owner');await visit(batch,'作者确认 · 4 / 4');await action('提交审核');
  await login('admin');await visit(batch,'当前批次快照');await action('受理审核');await action('通过并归档');
  await login('datauser');await visit('/sharing','材料共享');
  const details=await page.request.get(base+'/api/v1/papers/1/materials',{headers:{'X-Person-Id':'6'}});
  const restricted=(await details.json()).find(x=>x.name==='受限原始数据');
  const list=await page.request.get(base+'/api/v1/materials/'+restricted.id+'/versions',{headers:{'X-Person-Id':'6'}});
  const v=(await list.json())[0];
  const before=await page.request.get(base+'/api/v1/materials/versions/'+v.id+'/permission',{headers:{'X-Person-Id':'6'}});
  assert.equal((await before.json()).allowed,false);
  await button('按版本编号申请').click();
  await page.getByRole('dialog').getByLabel('版本编号').fill(String(v.id));
  await page.getByRole('dialog').getByLabel('申请理由').fill('课程联调验证');
  await page.getByRole('dialog').getByRole('button',{name:'确认执行'}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await login('admin');await visit('/sharing','访问审批');await action('批准','同意课程验证');
  await login('datauser');await visit('/sharing','材料共享');
  const row=page.getByRole('row').filter({hasText:v.filename});
  const [download]=await Promise.all([page.waitForEvent('download'),row.getByRole('button',{name:'下载'}).click()]);
  assert.equal(download.suggestedFilename(),v.filename);
  await visit('/experiments','实验追溯');
  await page.getByRole('link',{name:'结果追溯'}).first().click();
  await page.getByRole('heading',{name:'实验结果追溯'}).waitFor();
  assert.deepEqual(pageErrors,[]);
  console.log('PASS: C Python login, confirmation, submit, archive, version approval/download and result trace');
 }catch(err){console.error(await browser.contexts()[0]?.pages()[0]?.locator('main').innerText().catch(()=>''));throw err;}finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});



