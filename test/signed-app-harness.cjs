// Signed-app tests use the main-process inspector because Chrome renderer debugging may stall in hardened builds.
// All calls target the explicitly launched temporary test profile. Detach the inspector before the native updater exits.
const {spawn}=require('node:child_process');
async function launchSigned(bundle,profile){
 const env={...process.env,CLIP_READER_HEADLESS:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(bundle+'/Contents/MacOS/Clip Reader',['--inspect=127.0.0.1:0','--user-data-dir='+profile],{env,stdio:['ignore','pipe','pipe']});
 const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
 const url=await new Promise((resolve,reject)=>{let stderr='';const timer=setTimeout(()=>reject(Error('Signed app inspector did not start')),20000);child.stderr.on('data',d=>{stderr+=d;const m=stderr.match(/Debugger listening on (ws:\/\/[^\s]+)/);if(m){clearTimeout(timer);resolve(m[1])}});child.once('error',reject);child.once('exit',()=>{clearTimeout(timer);reject(Error('Signed app exited before ready'))})});
 const ws=new WebSocket(url);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
 let id=0;const pending=new Map();ws.onclose=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('Signed app connection closed'))}pending.clear()};child.stdout.on('data',data=>{for(const line of String(data).split('\n'))if(line.startsWith('CLIP_TEST:')){console.log(line.slice(10));if(line.includes('\"phase\":\"quitting\"'))ws.close()}});ws.onmessage=e=>{const d=JSON.parse(e.data),p=pending.get(d.id);if(p){pending.delete(d.id);clearTimeout(p.timer);if(d.error||d.result?.exceptionDetails)p.reject(Error(JSON.stringify(d.error||d.result.exceptionDetails)));else p.resolve(d.result?.result?.value)}};
 const evaluate=(expression,timeout=30000)=>new Promise((resolve,reject)=>{const request=++id;pending.set(request,{resolve,reject,timer:setTimeout(()=>{pending.delete(request);reject(Error('Signed app evaluation timed out'))},timeout)});ws.send(JSON.stringify({id:request,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))});
 for(let attempt=0;attempt<100;attempt++){if(await evaluate("!!process.mainModule && process.mainModule.require('electron').webContents.getAllWebContents().some(c=>c.getURL()==='clip-reader://app/welcome.html')"))break;await new Promise(r=>setTimeout(r,50))}
 await evaluate("process.mainModule.require('electron').webContents.getAllWebContents().forEach(c=>c.setBackgroundThrottling(false))");
 await evaluate("void process.mainModule.require('electron').app.once('will-quit',()=>console.log('CLIP_TEST:'+JSON.stringify({phase:'quitting'})))");
 const render=script=>evaluate("process.mainModule.require('electron').webContents.getAllWebContents().find(c=>c.getURL()==='clip-reader://app/welcome.html').executeJavaScript("+JSON.stringify(script)+")",10*60*1000);
 return{child,exited,evaluate,render,close:async()=>{await evaluate("process.mainModule.require('electron').app.quit()").catch(()=>{});ws.close();await exited}};
}
module.exports={launchSigned};
