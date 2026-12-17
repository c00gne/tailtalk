const paths={
  settings:'M4 7h8m4 0h4M4 17h3m4 0h9M16 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  palette:'M12 3a9 9 0 1 0 0 18c4 0-1-6 4-6h2c5 0 4-12-6-12ZM7 11h.2M10 7h.2M15 8h.2',
  power:'M12 2v10M6 5a9 9 0 1 0 12 0',
  plus:'M4 12h16M12 4v16',
  voice:'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14',
  hash:'M10 3 6 21M18 3l-4 18M3 9h18M2 15h18',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',
  download:'M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4'
};
function icon(name){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  for(const [k,v] of Object.entries({viewBox:'0 0 24 24',class:'icon',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
  path.setAttribute('d',paths[name]);svg.append(path);return svg;
}
document.querySelectorAll('[data-icon]').forEach(node=>{
  node.setAttribute('aria-label',node.title);
  node.replaceChildren(icon(node.dataset.icon));
});
$('firstMic').onfocus=async()=>{
  const devices=await navigator.mediaDevices.enumerateDevices();
  const inputs=devices.filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default');
  $('firstMic').replaceChildren(new Option('System default',''),...inputs.map((d,i)=>new Option(d.label||'Microphone '+(i+1),d.deviceId)));
  $('firstMic').value=settings.mic;
};
$('firstMic').onchange=()=>{settings.mic=$('firstMic').value;persist()};
$('exportLog').onclick=()=>api.diagnostics().catch(notice);
let testingMic=false;
$('testMic').onclick=async()=>{
  if(audio)return;
  $('testMic').disabled=true;
  try{
    await openMic();
    if(!$('settings').open){leaveVoice();return}
    testingMic=true;
    $('testMic').textContent='Testing · speak to check the meter';
    await listDevices();
  }catch(e){$('testMic').disabled=false;$('hotkeyError').textContent=e.message}
};
$('settings').onclose=()=>{
  if(testingMic){testingMic=false;leaveVoice()}
  $('testMic').textContent='Test microphone';$('testMic').disabled=false;
};
const sections=[];
for(const node of [...$('settings').children]){
  if(node.matches('h2')){
    const section=el('section');
    node.before(section);sections.push(section);
  }
  if(sections.length&&node.id!=='closeSettings')sections.at(-1).append(node);
}
$('searchSettings').oninput=e=>{
  for(const section of sections)section.hidden=!section.textContent.toLowerCase().includes(e.target.value.trim().toLowerCase());
};
$('themeEditor').onkeydown=e=>{if(e.key==='Escape')$('closeTheme').click()};
for(const b of document.querySelectorAll('.openTheme'))b.addEventListener('click',()=>$('closeTheme').focus());
document.addEventListener('visibilitychange',()=>{
  $('wallpaper').style.animationPlayState=document.hidden?'paused':'running';
});
