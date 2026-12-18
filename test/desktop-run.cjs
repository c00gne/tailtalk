const { _electron } = require('playwright-core');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
if(process.argv.includes('low'))process.env.BENCH_LOW='1';
const apps = [];
const errors = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function open(index) {
  const started = performance.now();
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, 'desktop.cjs')], timeout: 20000 });
  apps.push(app);
  const page = await app.firstWindow({timeout:15000});
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  await page.waitForFunction(() => document.getElementById('name').value.length > 0);
  console.log('Ready ms', Math.round(performance.now()-started));
  await page.fill('#name', ['Alex','Mira','Noah','Lina','Aya'][index]);
  if (index) {
    await page.fill('#address','127.0.0.1');
    await page.press('#address','Enter');
  } else await page.click('#hostBtn');
  await page.waitForSelector('#app:visible');
  return page;
}
async function metrics(label) {
  const sample = () => apps[0].evaluate(({app}) => app.getAppMetrics().map(m=>[m.pid,m.cpu.percentCPUUsage]));
  const before=await apps[0].evaluate(({app})=>app.getAppMetrics().map(m=>[m.pid,m.cpu.cumulativeCPUUsage]));
  const start=performance.now();
  await wait(3000);
  const rows = await sample();
  const after=await apps[0].evaluate(({app})=>app.getAppMetrics().map(m=>[m.pid,m.cpu.cumulativeCPUUsage]));
  const seconds=(performance.now()-start)/1000;
  const cpu=after.reduce((sum,[pid,total])=>sum+Math.max(0,total-(before.find(pair=>pair[0]===pid)?.[1]??total)),0);
  const ids = rows.map(r=>Number(r[0])).join(',');
  const ws = process.platform === 'win32' ? Number(execFileSync('powershell.exe',['-NoProfile','-Command',
    '(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -in @('+ids+') } | Measure-Object WorkingSetPrivate -Sum).Sum'],{windowsHide:true}))/1048576 : null;
  console.log(label, {privateMiB:ws || null,cpuPercent:cpu*100/seconds/require('node:os').cpus().length});
}
async function chat(page, text) {
  await page.fill('#message',text);
  await page.press('#message','Enter');
}
async function run(){
  const page=await open(0);
  const mode=process.argv[2];
  if(mode==='scroll'){
    console.log('Scrolling',await page.evaluate(async()=>{
      history[channel]=Array.from({length:10000},(_,i)=>({id:String(i),name:'Alex',text:'Row '+i,at:Date.now()}));
      renderMessages();
      const root=document.getElementById('messages');
      const frame=()=>new Promise(requestAnimationFrame);
      await frame();await frame();
      const start=await frame();
      let end=start;
      for(let i=0;i<180;i++){root.scrollTop-=32;end=await frame()}
      return {fps:180000/(end-start),nodes:root.querySelectorAll('.msg').length};
    }));
    return;
  }
  if(mode==='leaks'){
    const cdp=await page.context().newCDPSession(page);
    const heap=async()=>{
      await cdp.send('HeapProfiler.collectGarbage');
      return (await cdp.send('Runtime.getHeapUsage')).usedSize;
    };
    const cycle=()=>page.evaluate(async()=>{await openMic();leaveVoice()});
    await cycle();await wait(300);
    console.log('Warm live heap',await heap());
    for(let i=0;i<100;i++)await cycle();
    await wait(1000);
    console.log('Live heap after 100 microphone cycles',await heap());
    assert(await page.evaluate(()=>!audio&&peers.size===0));
    return;
  }
  if(mode==='bench'){
    await metrics('idle');
    console.log('Render 5000 ms',await page.evaluate(()=>{
      history[channel]=Array.from({length:5000},(_,i)=>({id:String(i),name:'Mira',text:'Message '+i,at:Date.now()}));
      const t=performance.now();
      renderMessages();
      document.getElementById('messages').getBoundingClientRect();
      return performance.now()-t;
    }));
    await page.evaluate(()=>{history[channel]=[];renderMessages()});
    await page.click('#voiceChannels button');
    for(let i=1;i<=4;i++){
      const guest=await open(i);
      await guest.click('#voiceChannels button');
      if(i===2||i===4){
        const connected=await page.waitForFunction(n=>[...peers.values()].filter(p=>p.pc.connectionState==='connected').length===n,i,{timeout:7000}).then(()=>true,()=>false);
        if(connected) await metrics('voice with '+i+' remote peers, synthetic microphone');
        else console.log('Unmeasured, no routed ICE connection',i);
      }
    }
    return;
  }
  const guest=await open(1);
  await chat(page,'The lobby is ready. Who’s joining?');
  await guest.getByText('The lobby is ready. Who’s joining?').waitFor();
  await chat(guest,'I’m in! Let’s try the new map.');
  await page.getByText('I’m in! Let’s try the new map.').waitFor();
  if(mode==='preview'||mode==='design')await page.evaluate(()=>{
    document.getElementById('serverName').textContent='Friday Lounge';
    document.getElementById('serverIcon').textContent='F';
  });
  if(mode==='preview'){
    await page.screenshot({path:'docs/Tailtalk.png'});
    await page.setViewportSize({width:820,height:520});
    await page.click('#attachBtn');
    await wait(250);
    await page.screenshot({path:'dist/dialog.png'});
    await page.click('#shareDialog [data-close]');
    await page.click('#rail .openTheme');
    await page.getByText('Lagoon',{exact:true}).click();
    await page.screenshot({path:'dist/theme.png'});
    assert.deepEqual(errors,[]);
    return;
  }
  if(mode==='design'){
    for(const preset of ['Mocha','Paper','Ocean']){
      await page.evaluate(name=>[...document.querySelectorAll('#presets button')].find(b=>b.textContent===name).click(),preset);
      await page.addStyleTag({content:'header{height:60px}.msg{padding:14px 20px}.channel{padding:10px 14px}#composer{padding:16px}#app{padding:12px;gap:12px}#sidebar,#members,#chat,#rail{border-radius:16px}.channel.active{box-shadow:inset 3px 0 var(--accent)}'});
      await page.screenshot({path:'docs/'+preset+'.png'});
    }
    return;
  }
  await page.locator('.deleteMessage').first().click();
  await guest.getByText('The lobby is ready. Who’s joining?').waitFor({state:'detached'});
  await guest.click('#voiceChannels button');
  await guest.waitForSelector('#voicePanel:visible');
  if(mode==='screen'){
    await page.click('#voiceChannels button');
    await page.waitForFunction(()=>[...peers.values()].some(p=>p.pc.connectionState==='connected'));
    await page.click('#shareScreen');
    const source=page.locator('.screenSource').filter({hasText:/^Tailtalk$/}).first();
    await source.click();
    await page.click('#startScreen');
    await wait(2000);
    console.log('Capture status',await page.evaluate(()=>({sharing:!!screenStream,notice:document.getElementById('chatNotice').textContent})));
    await guest.waitForFunction(()=>document.querySelector('.streamTile video')?.videoWidth>0);
    await page.click('#stopShare');
    await page.waitForFunction(()=>screenStream===null);
    console.log('Test window video arrived at guest');
  }
  await guest.click('#muteBtn');
  assert.equal(await guest.getAttribute('#muteBtn','aria-pressed'),'true');
  await guest.click('#hangup');
  await guest.waitForSelector('#voicePanel',{state:'hidden'});
  await page.click('#rail .openTheme');
  await page.fill('#profileName','Saved');
  await page.click('#saveProfile');
  await page.click('#themeSend');
  await guest.click('.themeCard');
  await guest.click('#themeRevert');
  await page.click('#attachBtn');
  const profile=async instance=>fs.realpathSync.native(await instance.evaluate(({app})=>app.getPath('userData')));
  const source=path.join(await profile(apps[0]),'notes.txt');
  const dest=path.join(await profile(apps[1]),'download.txt');
  fs.writeFileSync(source,'Tailtalk desktop transfer');
  await apps[0].evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]})},source);
  await apps[1].evaluate(({dialog},f)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:f})},dest);
  await page.click('#sendPC');
  await guest.click('#offers button');
  await guest.waitForFunction(()=>document.getElementById('toast').textContent.includes('Saved'),null,{timeout:15000})
    .catch(async err=>{
      console.error('Download status',await guest.locator('#tasks').textContent(),await guest.locator('#toast').textContent());
      throw err;
    });
  assert.equal(fs.readFileSync(dest,'utf8'),'Tailtalk desktop transfer');
  if(await guest.locator('#jobs').isVisible())await guest.click('#jobs [data-close]');
  await page.click('#manage');
  await page.click('#stopAll');
  await page.click('#jobs [data-close]');
  await guest.locator('#offers button').waitFor({state:'detached'});
  await page.click('#access');
  await page.click('#saveRights');
  await guest.click('#settingsBtn');
  await guest.click('#closeSettings');
  await guest.click('#leaveServer');
  await guest.selectOption('#language','ru');
  assert.match(await guest.innerText('#hostBtn'),/Создать/);
  await guest.evaluate(()=>{localStorage.settings='{broken'});
  await guest.reload();
  await guest.waitForSelector('#name');
  assert.deepEqual(errors,[]);
  console.log('Desktop flows passed');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  for(const instance of apps.reverse()){
    const root=await instance.evaluate(({app})=>app.getPath('userData'));
    await instance.close();
    if(path.dirname(root)===require('node:os').tmpdir() && path.basename(root).startsWith('tailtalk-test-'))
      fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
});
