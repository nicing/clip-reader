const { launchSigned } = require("./signed-app-harness.cjs");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."), sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const bundle = process.env.CLIP_READER_BUNDLE;
  if (!bundle) throw new Error("Set CLIP_READER_BUNDLE to the signed app to verify.");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-embeds-live-"));
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "en" }));
  let app;
  const report = {};
  const readerExpression = "process.mainModule.require('electron').webContents.getAllWebContents().find(c=>c.getURL().includes('/viewer/clip.html'))";
  const readerEval = script => app.evaluate(`(${readerExpression}).executeJavaScript(${JSON.stringify(script)},true)`);
  const remoteEval = (host, script) => app.evaluate(`(${readerExpression}).mainFrame.frames.find(f=>f.url.includes(${JSON.stringify(host)}))?.executeJavaScript(${JSON.stringify(script)},true)`);
  const poll = async (read, matches, message) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await read().catch(() => null);
      if (matches(result)) return result;
      await sleep(250);
    }
    throw new Error(message);
  };
  try {
    app = await launchSigned(bundle, profile);
    await app.evaluate("process.mainModule.require('electron').webContents.getAllWebContents().forEach(c=>c.setAudioMuted(true))");
    for (const provider of ["youtube", "x"]) {
      const filename = path.join(profile, `${provider}.clip`);
      const url = provider === "youtube" ? "https://www.youtube.com/watch?v=CMGAydfwqWs" : "https://x.com/benyuls/status/2135018283367858422";
      const title = provider === "youtube" ? "【2026脱口秀冠军】黑灯总决赛爆笑讲西游记，徐志胜笑到吸氧！#喜剧之王单口季 #脱口秀 #搞笑 #喜剧 #funny #综艺 #黑灯" : "este vídeo es oro.";
      fs.writeFileSync(filename, JSON.stringify({ title, url, source: provider, text: title, blocks: [provider === "youtube" ? { type: "embed", provider, url: "https://www.youtube.com/embed/CMGAydfwqWs" } : { type: "quote", url }] }));
      await app.evaluate(`process.mainModule.require('electron').app.emit('open-file',{preventDefault(){}},${JSON.stringify(filename)})`);
      const selector = provider === "youtube" ? ".youtube-frame" : ".quote-frame";
      await poll(() => readerEval(`!!document.querySelector(${JSON.stringify(selector)})`), Boolean, "Reader did not render the embed.");
      if (provider === "youtube") {
        assert.equal(await readerEval('document.querySelector(".youtube-frame").loading'), "eager");
        await poll(() => remoteEval("youtube.com/embed/", '!!document.querySelector("video")'), Boolean, "YouTube did not render its player.");
        await remoteEval("youtube.com/embed/", 'document.querySelector("video").muted=true');
        await readerEval('document.querySelector("#playAudioButton").click()');
        const playback = await poll(() => remoteEval("youtube.com/embed/", '(()=>{const v=document.querySelector("video");return {currentTime:v.currentTime,readyState:v.readyState,videoWidth:v.videoWidth,paused:v.paused}})()'), v => v?.currentTime > .2 && v.readyState >= 2 && v.videoWidth > 0, "YouTube did not play after clicking Reader's play control.");
        await remoteEval("youtube.com/embed/", 'document.querySelector("video").pause()');
        report.youtube = playback;
      } else {
        const dimensions = () => remoteEval("platform.twitter.com/embed/", '({height:innerHeight,scrollHeight:document.documentElement.scrollHeight,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,video:!!document.querySelector("video")})');
        report.x = await poll(dimensions, d => d?.video && d.height >= d.scrollHeight && d.width >= d.scrollWidth, "X post retained internal overflow.");
        await app.evaluate("process.mainModule.require('electron').BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/welcome.html')).setSize(780,744)");
        report.xNarrow = await poll(dimensions, d => d?.video && d.width < report.x.width && d.height >= d.scrollHeight && d.width >= d.scrollWidth, "X post failed to resize in a narrow Reader.");
        await app.evaluate("process.mainModule.require('electron').BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/welcome.html')).setSize(1060,744)");
        report.xExpanded = await poll(dimensions, d => d?.video && d.width === report.x.width && d.height >= d.scrollHeight && d.width >= d.scrollWidth, "X post failed to grow back with the Reader.");
      }
      const screenshot = path.join(root, `test-results/${provider}-embed-fixed.png`);
      await app.evaluate(`(async()=>{const c=${readerExpression};const png=(await c.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG();process.mainModule.require('fs').writeFileSync(${JSON.stringify(screenshot)},png)})()`);
      console.log(JSON.stringify({ provider, result: report[provider] }));
    }
    fs.writeFileSync(path.join(root, "test-results/embeds-live-report.json"), JSON.stringify(report, null, 2));
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
