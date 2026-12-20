const { workspacePage } = require("./electron-ui.cjs");
const { _electron: electron } = require('playwright-core');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
(async()=>{
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'clip-close-regression-'));
 const filename=path.join(profile,'article.clip');
 fs.writeFileSync(filename,JSON.stringify({title:'Navigation cancellation',text:'Closing a loading Reader must not display an error dialog.'}));
 const application=await electron.launch({executablePath:process.env.CLIP_READER_EXECUTABLE,args:[...(process.env.CLIP_READER_EXECUTABLE?[]:[path.resolve(__dirname,'..')]),`--user-data-dir=${profile}`],env:{...process.env,CLIP_READER_HEADLESS:'1'}});
 const output=[]; application.process().stdout.on('data',value=>output.push(value.toString()));
 const shell=await workspacePage(application); await shell.locator('#sidebar-toggle').waitFor();
 await application.evaluate(({dialog,session})=>{
   dialog.showMessageBox=async options=>{console.log('UNEXPECTED_READER_DIALOG '+JSON.stringify(options));return {response:0};};
   session.defaultSession.webRequest.onBeforeRequest({urls:['https://fonts.googleapis.com/*']},(_details,_callback)=>{});
 });
 await application.evaluate(({app},filename)=>app.emit('open-file',{preventDefault(){}},filename),filename);
 await shell.waitForFunction(()=>document.getElementById('reader-area')!=null);
 await new Promise(resolve=>setTimeout(resolve,200));
 await application.close();
 fs.rmSync(profile,{recursive:true,force:true});
 console.log(output.join(''));
 if(output.some(value=>value.includes('UNEXPECTED_READER_DIALOG'))) throw Error('Closing during Reader navigation opened a failure dialog');
 console.log('Closing during a pending Reader navigation exits without an error dialog.');
})().catch(error=>{console.error(error);process.exitCode=1});
