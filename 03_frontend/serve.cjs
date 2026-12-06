const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const files = {'/':'index.html','/index.html':'index.html','/style.css':'style.css','/config.js':'config.js','/mock.js':'mock.js','/app.js':'app.js','/python-api.js':'python-api.js','/archive-still.webp':'archive-still.webp','/login-archive.webp':'login-archive.webp'};
for(const section of ['workspace','papers','batches','experiments','sharing','organization']){
  const file='section-'+section+'.webp';
  files['/'+file]=file;
}
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.webp':'image/webp'};
const python = process.argv.includes('--python');
const datasetFlag=process.argv.find(x=>x.startsWith('--dataset-file='));
const datasetMode=process.argv.includes('--dataset')||!!datasetFlag;
if(datasetMode&&python)throw Error('--dataset 和 --python 请用两个不同的本机端口分别启动。');
const testDir=path.resolve(__dirname,'../05_test/d_dataset');
const dataset=datasetMode?require('./dataset-store.cjs').openDataset(
  datasetFlag?path.resolve(datasetFlag.slice('--dataset-file='.length)):path.join(testDir,'functional.json'),
  path.join(testDir,'coverage.csv'),testDir):null;
const datasetFiles={'/dataset':'dataset.html','/dataset.html':'dataset.html','/dataset.js':'dataset.js','/dataset.css':'dataset.css'};
function checkedPort(name,fallback){
  const value=process.env[name]??String(fallback);
  if(!/^\d+$/.test(value)||Number(value)<1||Number(value)>65535)throw new Error(name+' 必须为 1–65535 的整数端口。');
  return Number(value);
}
const port=checkedPort('PORT',4173);
const backendPort=python?checkedPort('PYTHON_BACKEND_PORT',8848):8848;
if(python&&port===backendPort)throw new Error('PORT 与 PYTHON_BACKEND_PORT 不得相同。');
const localHosts=new Set(['127.0.0.1:'+port,'localhost:'+port]);
function jsonError(res,status,message){
  if(res.headersSent){res.destroy();return;}
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify({message}));
}
function proxy(req,res){
  const origin=req.headers.origin;
  if(!localHosts.has(req.headers.host)||origin&&origin!=='http://'+req.headers.host){
    jsonError(res,403,'Python 联调只接受当前机器的同源请求。');return;
  }
  const headers={};
  for(const name of ['content-type','content-length','x-person-id']){
    if(req.headers[name]!==undefined)headers[name]=req.headers[name];
  }
  const upstream=http.request({hostname:'127.0.0.1',port:backendPort,path:req.url,method:req.method,headers,timeout:15000},response=>{
    const downstream={'cache-control':'no-store'};
    for(const name of ['content-type','content-length','content-disposition','content-encoding']){
      if(response.headers[name]!==undefined)downstream[name]=response.headers[name];
    }
    if(response.headers.location){
      const base='http://127.0.0.1:'+backendPort;
      let redirect;
      try{redirect=new URL(response.headers.location,base);}catch{/* rejected below */}
      if(!redirect||redirect.origin!==base||!redirect.pathname.startsWith('/api/v1/')){
        response.destroy();jsonError(res,502,'后端返回了联调范围之外的重定向。');return;
      }
      downstream.location=redirect.pathname+redirect.search;
    }
    response.on('error',()=>res.destroy());
    response.on('aborted',()=>res.destroy());
    res.writeHead(response.statusCode,downstream);
    response.pipe(res);
  });
  upstream.on('timeout',()=>{
    jsonError(res,504,'Python 后端响应超时；若是写入操作，请先刷新核对结果。');
    upstream.destroy();
  });
  upstream.on('error',()=>{
    if(!res.writableEnded)jsonError(res,502,'无法连接 Python 后端，请确认服务已在本机 '+backendPort+' 端口启动。');
  });
  req.on('aborted',()=>upstream.destroy());
  req.on('error',()=>upstream.destroy());
  res.on('close',()=>{if(!res.writableEnded)upstream.destroy();});
  req.pipe(upstream);
}
const server=http.createServer(async (req,res)=>{
  if(!req.url?.startsWith('/')||req.url.startsWith('//')){res.writeHead(400).end();return;}
  let pathname,u;
  try{u=new URL(req.url,'http://localhost');pathname=u.pathname;}catch{res.writeHead(400).end();return;}
  if(dataset&&(pathname.startsWith('/__dataset/')||Object.hasOwn(datasetFiles,pathname))){
    if(!localHosts.has(req.headers.host)||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host){
      jsonError(res,403,'测试数据只允许本机访问。');return;
    }
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{'Allow':'GET, HEAD'}).end();return;}
    if(pathname.startsWith('/__dataset/'))return dataset.request(req,res,u);
  }
  if(python&&pathname.startsWith('/api/v1/'))return proxy(req,res);
  if((python||dataset)&&pathname==='/config.js'&&['GET','HEAD'].includes(req.method)){
    res.writeHead(200,{'Content-Type':types['.js'],'Cache-Control':'no-store'});
    const source=python?'window.CONFIG={mode:"python",apiBase:"/api/v1"};':
      'window.CONFIG='+JSON.stringify({mode:'mock',apiBase:'/api/v1',dataset:{key:dataset.key,canPlay:dataset.canPlay}})+';';
    res.end(req.method==='HEAD'?undefined:source);
    return;
  }
  const file=Object.hasOwn(files,pathname)?files[pathname]:dataset&&Object.hasOwn(datasetFiles,pathname)?datasetFiles[pathname]:null;
  if(!file || !['GET','HEAD'].includes(req.method)){res.writeHead(404).end();return;}
  try{
    const body=await fs.readFile(path.join(__dirname,file));
    const headers={'Content-Type':types[path.extname(file)],'Cache-Control':'no-store'};
    if(dataset&&Object.hasOwn(datasetFiles,pathname))Object.assign(headers,{
      'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options':'nosniff'});
    res.writeHead(200,headers);
    res.end(req.method==='HEAD'?undefined:body);
  }catch{res.writeHead(500).end('Unable to read frontend file');}
});
server.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+(dataset?'/dataset':'')));



