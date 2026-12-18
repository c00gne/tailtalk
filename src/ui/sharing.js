const offers=new Map();
const logins=input=>input.value.split(',').map(s=>s.trim()).filter(Boolean);
let toastTimer;
function notice(err){
  $('toast').textContent=err.message||err;$('toast').hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('toast').hidden=true},5000);
}
const sizeLabel=size=>size<1024?size+' B':size<1048576?(size/1024).toFixed(1)+' KiB':size<1073741824?(size/1048576).toFixed(1)+' MiB':(size/1073741824).toFixed(2)+' GiB';
function operation(label,fn){
  const button=el('button','',tr(label));
  button.onclick=()=>Promise.resolve().then(fn).catch(notice);
  return button;
}
function renderOffers(){
  const nodes=[];
  for(const {offer:o,login,online} of offers.values()){
    if(o.channel!==channel)continue;
    const node=el('article','offer');
    if(o.thumbnail){const img=el('img');img.src=o.thumbnail;img.alt='';node.append(img)}
    const details=el('div','who',o.name);
    details.title=o.name;
    details.append(el('div','dim',[login,o.folder?'Folder':o.name.split('.').pop(),sizeLabel(o.size),online?'Online':'Offline'].join(' · ')));
    const btn=operation('Download',()=>api.receive(o.id));
    btn.disabled=!online;
    node.append(details,btn);
    nodes.push(node);
  }
  $('offers').replaceChildren(...nodes);
  $('offers').hidden=!nodes.length;
}
let dropped=null;
function openShare(files){
  dropped=files;
  $('sendPC').textContent=files?'Share selected items':tr('Choose files');
  $('sendFolder').hidden=$('sendHost').hidden=!!files;
  $('shareDialog').showModal();
}
async function offerFiles(folder){
  const opts={folder,channel,remember:$('rememberOffer').checked,minutes:Number($('expiry').value),limit:Number($('limit').value),allow:logins($('allowed')),ask:$('ask').checked};
  const files=dropped;
  $('shareDialog').close();
  try{await (files?api.drop(files,opts):api.share(opts))}catch(err){notice(err)}
}
$('sendFolder').onclick=()=>offerFiles(true);
$('sendPC').onclick=()=>offerFiles(false);
$('shareDialog').onclose=()=>{dropped=null};
$('attachBtn').onclick=()=>openShare(null);
$('chat').ondragover=e=>e.preventDefault();
$('chat').ondrop=e=>{e.preventDefault();if(e.dataTransfer.files.length)openShare([...e.dataTransfer.files])};
$('manage').onclick=()=>$('jobs').showModal();
$('stopAll').onclick=()=>api.transfer({action:'all'});
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
api.onTransfer(e=>{
  if(e.type==='offer'){offers.set(e.offer.id,e);return renderOffers()}
  if(e.type==='revoke'){offers.delete(e.id);return renderOffers()}
  if(e.type==='error')return notice(e.error);
  const old=$('task-'+e.id);
  if(e.type==='removed'||e.type==='done'){
    old?.remove();
    if(e.type==='done')notice('Saved · '+e.name);
    return;
  }
  const task=old||el('article','task');
  task.id='task-'+e.id;
  task.replaceChildren(el('strong','',e.name+' · '+sizeLabel(e.size)));
  if(e.type==='progress'||e.type==='paused'){
    const meter=el('progress');
    meter.max=e.size||1;meter.value=e.offset;
    const stats=e.speed?sizeLabel(e.speed)+'/s · '+Math.ceil((e.size-e.offset)/e.speed)+' s':'';
    task.append(meter,el('div','dim',e.error||[e.peer,e.route,stats].filter(Boolean).join(' · ')));
    if(!old&&!e.peer&&!document.querySelector('dialog[open]'))$('jobs').showModal();
  }
  for(const action of e.type==='mine'?['revoke']:e.peer?['stop']:[e.type==='paused'?'resume':'pause','cancel']){
    task.append(operation(action,()=>api.transfer({action,id:e.id})));
  }
  if(!old)$('tasks').append(task);
});
$('access').onclick=async()=>{
  const {policy}=await api.getPolicy();
  $('allowList').value=policy.allow.join(', ');
  $('banList').value=policy.banned.join(', ');
  $('encrypt').checked=policy.encrypt;
  $('channelRules').replaceChildren(...[...textChannels,...voiceChannels].map(c=>{
    const row=el('label','',c),field=el('input');
    field.dataset.channel=c;field.value=(policy.channels[c]||[]).join(', ');
    row.append(field);return row;
  }));
  $('kickList').replaceChildren(...users.filter(u=>u.id!==me).map(u=>operation('Kick · '+u.name+' '+(u.login||''),()=>api.kick(u.id))));
  $('rights').showModal();
};
$('saveRights').onclick=async()=>{
  const channels=Object.fromEntries([...$('channelRules').querySelectorAll('input')].map(i=>[i.dataset.channel,logins(i)]));
  try{
    await api.setPolicy({allow:logins($('allowList')),banned:logins($('banList')),channels,encrypt:$('encrypt').checked});
    $('rights').close();
  }catch(err){$('rights').close();notice(err)}
};
