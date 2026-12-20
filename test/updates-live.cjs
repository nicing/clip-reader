const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {launchSigned}=require('./signed-app-harness.cjs');
const root=path.resolve(__dirname,'..'),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function versionOf(bundle){try{return execFileSync('/usr/libexec/PlistBuddy',['-c','Print :CFBundleShortVersionString',path.join(bundle,'Contents/Info.plist')],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()}catch{return ''}}
(async()=>{
 const baseline=process.env.CLIP_UPDATE_BASELINE;if(!baseline)throw Error('Set CLIP_UPDATE_BASELINE to a signed older Clip Reader.app');
 const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'clip-update-live-')),bundle=path.join(workspace,'Clip Reader.app'),profile=path.join(workspace,'profile');
 execFileSync('ditto',[baseline,bundle]);fs.mkdirSync(profile);fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({language:'en',appearance:'light'}));
 const fromVersion=versionOf(bundle),server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>Keep my article across updates</title><article><h1>Keep my article across updates</h1><p>'+'An updater must keep articles, favorite status and highlighted text intact. '.repeat(20)+'</p></article>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let app,success=false;
 try{
  app=await launchSigned(bundle,profile);
  await app.evaluate(`(()=>{const updater=process.mainModule.require('electron-updater').autoUpdater;updater.autoRunAppAfterInstall=false;Object.defineProperty(updater.app,'baseCachePath',{value:${JSON.stringify(path.join(profile,'cache'))}});updater.on('download-progress',p=>{if(Math.floor(p.percent)%20===0)console.log('CLIP_TEST:'+JSON.stringify({phase:'progress',percent:Math.floor(p.percent)}))});})()`);
  const added=await app.render(`window.clipHost.library.add(${JSON.stringify(`http://127.0.0.1:${server.address().port}/article`)})`);assert.equal(added.error,undefined,JSON.stringify(added));const id=added.value.entry.id;
  await app.render(`window.clipHost.library.favorite({id:${JSON.stringify(id)},value:true})`);await app.render(`window.clipHost.library.archive({id:${JSON.stringify(id)},value:true})`);
  await sleep(500);const directory=path.join(profile,'articles',id),highlight='An updater must keep articles, favorite status and highlighted text intact.';
  fs.writeFileSync(path.join(directory,'highlights.json'),JSON.stringify({version:1,texts:[highlight]}));const articleBefore=fs.readFileSync(path.join(directory,'article.clip'),'utf8');
  const checked=await app.render("window.clipHost.update('check')");assert.equal(checked.value.status,'available',JSON.stringify(checked));const target=checked.value.version;console.log(JSON.stringify({phase:'available',fromVersion,target}));
  const downloaded=await app.render("window.clipHost.update('download')");assert.equal(downloaded.value.status,'downloaded',JSON.stringify(downloaded));console.log(JSON.stringify({phase:'downloaded',target}));
  void app.render("window.clipHost.update('install')").catch(()=>{});
  let quitTimer;try{await Promise.race([app.exited,new Promise((_,reject)=>{quitTimer=setTimeout(()=>reject(Error('Installer did not quit the old app')),120000)})])}finally{clearTimeout(quitTimer)}app=null;
  for(let i=0;i<240&&versionOf(bundle)!==target;i++)await sleep(250);
  assert.equal(versionOf(bundle),target,'Squirrel must replace the signed app in the isolated test directory');execFileSync('codesign',['--verify','--deep','--strict',bundle]);
  app=await launchSigned(bundle,profile);assert.equal(await app.evaluate("process.mainModule.require('electron').app.getVersion()"),target);
  const entries=await app.render('window.clipHost.library.list()'),entry=entries.value.find(entry=>entry.id===id);assert.equal(entry.favorite,true);assert.equal(entry.archived,true);
  assert.equal(fs.readFileSync(path.join(directory,'article.clip'),'utf8'),articleBefore);assert.ok(fs.readFileSync(path.join(directory,'highlights.json'),'utf8').includes(highlight));
  const highlights=await app.render('window.clipHost.library.highlights()');assert.ok(JSON.stringify(highlights).includes(highlight));
  const report={fromVersion,toVersion:target,downloadedFromGitHub:true,nativeSignatureVerified:true,installed:true,articlePreserved:true,favoritePreserved:true,archivePreserved:true,highlightPreserved:true};fs.writeFileSync(path.join(root,'test-results/update-install-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));success=true;
 }finally{await app?.close();await new Promise(resolve=>server.close(resolve));if(success)fs.rmSync(workspace,{recursive:true,force:true});else console.log('Retained isolated update test at '+workspace)}
})().catch(error=>{console.error(error);process.exitCode=1});
