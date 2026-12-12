const http=require('http');
const {spawn}=require('child_process');
const path=require('path');
const child=spawn(process.execPath,[path.join(__dirname,'..','server.js')],{stdio:'ignore'});
function get(path){return new Promise((resolve,reject)=>{http.get('http://127.0.0.1:3000'+path,r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>resolve({status:r.statusCode,body:b}))}).on('error',reject)})}
(async()=>{try{await new Promise(r=>setTimeout(r,400));let h=await get('/api/health');if(h.status!==200)throw Error('health failed');let c=await get('/customer');if(c.status!==200)throw Error('customer failed');let a=await get('/');if(a.status!==200)throw Error('app failed');console.log('SMOKE OK');process.exitCode=0}catch(e){console.error('SMOKE FAILED',e);process.exitCode=1}finally{child.kill()}})();