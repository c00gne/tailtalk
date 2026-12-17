const { _electron } = require('playwright-core');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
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
  await sample();
  await wait(3000);
  const rows = await sample();
  const ids = rows.map(r=>Number(r[0])).join(',');
  const ws = process.platform === 'win32' ? Number(execFileSync('powershell.exe',['-NoProfile','-Command',
    '(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -in @('+ids+') } | Measure-Object WorkingSetPrivate -Sum).Sum'],{windowsHide:true}))/1048576 : null;
  console.log(label, {privateMiB:ws || null,cpuPercent:rows.reduce((n,r)=>n+r[1],0)});
}
async function chat(page, text) {
  await page.fill('#message',text);
  await page.press('#message','Enter');
}
async function run(){
  const page=await open(0);
  const mode=process.argv[2];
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
  await guest.click('#muteBtn');
  assert.equal(await guest.getAttribute('#muteBtn','aria-pressed'),'true');
  await guest.click('#hangup');
  await guest.waitForSelector('#voicePanel',{state:'hidden'});
  await guest.click('#settingsBtn');
  await guest.click('#closeSettings');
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
