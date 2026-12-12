const { chromium } = require('playwright');
const { spawn } = require('child_process');

(async()=>{
  const server=spawn(process.execPath,['server.js'],{stdio:'pipe'});
  let output='';
  server.stdout.on('data',d=>output+=d.toString());
  server.stderr.on('data',d=>output+=d.toString());

  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
    const errors=[];
    page.on('pageerror',e=>errors.push('PAGEERROR: '+e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push('CONSOLE: '+m.text());});
    await page.goto('http://127.0.0.1:3000/',{waitUntil:'networkidle',timeout:15000});
    await page.fill('#username','admin');
    await page.fill('#password','admin123');
    await page.click('#loginForm button[type="submit"]');
    await page.waitForSelector('#app:not(.hidden)',{timeout:10000});
    await page.waitForSelector('.stat-grid',{timeout:10000});
    const text=await page.locator('#view').innerText();
    if(!text.includes('COMMAND CENTER')) throw new Error('Dashboard did not render: '+text.slice(0,500));
    console.log('BROWSER MOBILE OK');
    console.log('TEXT:',text.slice(0,250).replace(/\n/g,' | '));
    if(errors.length){console.error(errors.join('\n'));process.exitCode=1;} else process.exitCode=0;
  }catch(e){
    console.error('BROWSER FAILED:',e.message);
    console.error('SERVER:',output);
    process.exitCode=1;
  }finally{
    await browser.close();
    server.kill();
  }
})();