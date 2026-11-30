const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const files = {'/':'index.html','/index.html':'index.html','/style.css':'style.css','/config.js':'config.js','/mock.js':'mock.js','/app.js':'app.js','/python-api.js':'python-api.js','/archive-still.webp':'archive-still.webp','/login-archive.webp':'login-archive.webp'};
for(const section of ['workspace','papers','batches','experiments','sharing','organization']){
  const file='section-'+section+'.webp';
  files['/'+file]=file;
}
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.webp':'image/webp'};
const port = Number(process.env.PORT || 4173);
const python = process.argv.includes('--python');
function proxy(req,res){
  const origin=req.headers.origin;
  const expected='http://127.0.0.1:'+port;
  if(req.headers.host!=='127.0.0.1:'+port && req.headers.host!=='localhost:'+port ||
     origin && origin!==expected && origin!=='http://localhost:'+port){
    res.writeHead(403).end();return;
  }
  const headers={};
  for(const name of ['content-type','content-length','x-person-id']){
    if(req.headers[name]!==undefined)headers[name]=req.headers[name];
  }
  const upstream=http.request({hostname:'127.0.0.1',port:8848,path:req.url,method:req.method,headers,timeout:15000},response=>{
    res.writeHead(response.statusCode,response.headers);
    response.pipe(res);
  });
  upstream.on('timeout',()=>upstream.destroy());
  upstream.on('error',()=>{
    if(res.headersSent){res.destroy();return;}
    res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify({message:'无法连接 Python 后端，请确认服务已在本机 8848 端口启动。'}));
  });
  req.on('aborted',()=>upstream.destroy());
  req.pipe(upstream);
}
const server=http.createServer(async (req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(python&&pathname.startsWith('/api/v1/'))return proxy(req,res);
  if(python&&pathname==='/config.js'&&['GET','HEAD'].includes(req.method)){
    res.writeHead(200,{'Content-Type':types['.js'],'Cache-Control':'no-store'});
    res.end(req.method==='HEAD'?undefined:'window.CONFIG={mode:"python",apiBase:"/api/v1"};');
    return;
  }
  const file=files[pathname];
  if(!file || !['GET','HEAD'].includes(req.method)){res.writeHead(404).end();return;}
  try{
    const body=await fs.readFile(path.join(__dirname,file));
    res.writeHead(200,{'Content-Type':types[path.extname(file)],'Cache-Control':'no-store'});
    res.end(req.method==='HEAD'?undefined:body);
  }catch{res.writeHead(500).end('Unable to read frontend file');}
});
server.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port));



