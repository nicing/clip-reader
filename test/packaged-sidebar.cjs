const fs = require('node:fs');
const assert = require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const http=require('node:http');
const root=path.resolve(__dirname,'..');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'clip-packaged-direct-'));
const executable=process.env.CLIP_READER_EXECUTABLE || path.join(root,`dist/Clip Reader-darwin-${process.arch}/Clip Reader.app/Contents/MacOS/Clip Reader`);
assert.ok(fs.existsSync(executable),'Build the app before running this test.');
const child=spawn(executable,['--remote-debugging-port=0',`--user-data-dir=${profile}`],{env:{...process.env,CLIP_READER_HEADLESS:'1'},stdio:'ignore'});
(async()=>{
 const server=http.createServer((_request,response)=>{
  response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  response.end('<title>Read from the sidebar</title><article><h1>Read from the sidebar</h1>'+Array(10).fill('<p>A reading list stays beside the full article. Collapse the list to make more room for the words, then expand it to choose your next article. 阅读位置与原来的 Reader 一起保留。</p>').join('')+'</article>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const articleURL=`http://127.0.0.1:${server.address().port}/article`;
 try {
 for(let attempt=0;attempt<100&&!fs.existsSync(profile+'/DevToolsActivePort');attempt++)await new Promise(r=>setTimeout(r,50));
 const port=fs.readFileSync(profile+'/DevToolsActivePort','utf8').split('\n')[0];
 const list=async()=>await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
 async function connect(target){
  const ws=new WebSocket(target.webSocketDebuggerUrl); await new Promise(resolve=>ws.onopen=resolve);
  let id=0; const pending=new Map();
  ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.id&&pending.has(message.id)){pending.get(message.id)(message);pending.delete(message.id);}};
  return {close:()=>ws.close(),eval:async(expression)=>{
   const key=++id;const result=new Promise(resolve=>pending.set(key,resolve));
   ws.send(JSON.stringify({id:key,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
   const response=await result;if(response.error||response.result.exceptionDetails)throw Error(JSON.stringify(response)); return response.result.result.value;
  }};
 }
 const shell=await connect((await list()).find(t=>t.url==='clip-reader://app/welcome.html'));
 try{
  for(let attempt=0;attempt<100;attempt++){
   if(await shell.eval(`typeof window.clipHost !== 'undefined' && Boolean(document.getElementById('sidebar-toggle'))`))break;
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  const added=await shell.eval(`window.clipHost.library.add(${JSON.stringify(articleURL)})`);
  assert.ok(added.value?.entry,JSON.stringify(added));
  console.log('Packaged URL import:',added.value.entry.title);
  for(let attempt=0;attempt<50;attempt++){if(await shell.eval(`Boolean(document.querySelector('.article-button'))`))break;await new Promise(r=>setTimeout(r,50));}
  await shell.eval(`document.querySelector('.article-button').click();true`);
  let target;
  for(let attempt=0;attempt<100&&!target;attempt++){target=(await list()).find(t=>t.url.startsWith('clip-reader://app/viewer/clip.html'));if(!target)await new Promise(r=>setTimeout(r,50));}
  assert.ok(target,'Reader target');
  const reader=await connect(target);
  try{
   let title;
   for(let attempt=0;attempt<100;attempt++){title=await reader.eval(`document.querySelectorAll('link[href*=\"fonts.googleapis.com\"]').forEach(link=>link.remove());document.querySelector('.title')?.textContent`);if(title)break;await new Promise(r=>setTimeout(r,100));}
   assert.equal(title,'Read from the sidebar');
   const before=await reader.eval('innerWidth');
   await reader.eval('window.packagedSidebarProof=true;true');
   await shell.eval(`document.getElementById('sidebar-toggle').click();true`);
   let after;
   for(let attempt=0;attempt<30;attempt++){after=await reader.eval('innerWidth');if(after>before)break;await new Promise(r=>setTimeout(r,50));}
   assert.ok(after>before,`${before} to ${after}`);
   assert.equal(await reader.eval('window.packagedSidebarProof'),true);
   await shell.eval(`document.getElementById('sidebar-toggle').click();true`);
   console.log('Packaged Reader rendered; sidebar collapse expanded Reader from',before,'to',after,'without reload.');
   const report={title,before,collapsed:after,keptReader:true};
   fs.writeFileSync(path.join(root,'test-results/packaged-sidebar-smoke.json'),JSON.stringify(report,null,2));
  }finally{reader.close();}
 }finally{shell.close();}
 } finally {
  server.closeAllConnections();server.close();
  child.kill('SIGTERM');
  if (child.exitCode === null) await new Promise(resolve=>child.once('exit',resolve));
  fs.rmSync(profile,{recursive:true,force:true});
 }
})().catch(error=>{console.error(error);process.exitCode=1});
