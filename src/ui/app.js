const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // never innerHTML: names and messages are untrusted
  return node;
};

const DEFAULTS = {
  name: '', address: '', mic: '', speaker: '', ns: true, echo: true, agc: true, gate: -55,
  keyMute: 'CommandOrControl+Shift+M', keyDeafen: 'CommandOrControl+Shift+D', volumes: {},
};
const settings={...DEFAULTS,volumes:{}};
try{
  const saved=JSON.parse(localStorage.getItem('settings')||'{}');
  for(const [k,v] of Object.entries(DEFAULTS)){
    if(k!=='volumes' && typeof saved?.[k]===typeof v && (typeof v!=='string'||saved[k].length<512))settings[k]=saved[k];
  }
  settings.gate=Math.min(-20,Math.max(-100,settings.gate));
  settings.volumes=Object.fromEntries(Object.entries(saved?.volumes||{}).filter(([,v])=>Number.isFinite(v)&&v>=0&&v<=1).slice(-128));
}catch { console.warn('Using default preferences'); }
function persist(){try{localStorage.setItem('settings',JSON.stringify(settings))}catch{ $('chatNotice').textContent='Settings storage full'; }}
let captureEpoch=0;

let me = null;           // my user id; null while not connected
let users = [];
let history = {};
let textChannels = [];
let voiceChannels = [];
let channel = 'general';
let muted = false;
let deafened = false;
let wantedVoice = null;  // rejoin this after a reconnect
let target = null;       // host address, while we want to stay connected
let password = '';       // kept in memory only, for reconnecting
let retryTimer = null, retryCount=0;
const pendingMessages=new Map(), requestedPages=new Set();
let sending=false;
async function flush(){
  if(sending||!me)return;
  sending=true;
  try{
    for(const [nonce,msg] of pendingMessages){
      const code=await api.send(msg);
      if(code===204){pendingMessages.delete(nonce);continue}
      if(code===403||code===400){
        pendingMessages.delete(nonce);
        $('message').value=msg.text;
        notice('Message declined. Check your channel permissions.');
        break;
      }
      notice('Message queued · waiting to retry');
      setTimeout(flush,code===429?5200:2000);
      break;
    }
  }finally{sending=false}
}
const showRows=timeline($('messages'),addMessage,before=>{
  if(me&&!requestedPages.has(before)){
    requestedPages.add(before);
    api.send({type:'page',channel,before});
  }
});
let screenStream = null;
let selectedScreenId = null;

const peers = new Map(); // user id -> { pc, key, audio, analyser, queue, candidates }
const speaking = new Set();
let audio = null;        // { ctx, stream, track, gate, analyser, source }

// ---------- connection ----------

async function join(host) {
  settings.name = $('name').value.trim();
  if (!settings.name) return $('name').focus();
  persist();
  target = host;
  password = $('password').value;
  $('error').textContent = 'Connecting…';
  try {
    await api.connect({ host, name: settings.name, password });
  } catch (err) {
    lost(err.message);
  }
}

function lost(reason) {
  const wasIn = me !== null || retryTimer !== null;
  me = null;
  stopScreenShare();
  closePeers();
  if (!target) return;
  const message = String(reason).replace(/^Error invoking remote method '\w+': (Error: )?/, '');
  if(wasIn&&/Wrong server password|Access denied|Use Tailtalk 2/.test(message)){
    leaveServer().then(()=>{$('error').textContent=message});return;
  }
  if (!wasIn) { target = null; $('error').textContent = message; return; }
  for(const o of offers.values())o.online=false;
  renderOffers();
  $('serverName').textContent = 'Reconnecting…';
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => api.connect({ host: target, name: settings.name, password }).catch((e) => lost(e.message)), Math.min(30000,1000*2**Math.min(5,retryCount++))+Math.random()*350);
}

async function leaveServer() {
  target = null;
  pendingMessages.clear();password='';$('password').value='';
  clearTimeout(retryTimer);
  retryTimer = null;
  leaveVoice();
  me = null;
  await api.disconnect();
  offers.clear();$('tasks').replaceChildren();
  $('app').hidden = true;
  $('login').hidden = false;
  $('error').textContent = '';
  findServers();
}

const handlers = {
  removed(){leaveServer().then(()=>{$('error').textContent='Removed by the host'})},
  welcome(e) {
    clearTimeout(retryTimer);
    retryTimer = null;
    ({ id: me, users, history, textChannels, voiceChannels } = e);
    retryCount=0;
    requestedPages.clear();
    offers.clear();
    api.getPolicy().then(({hosting})=>{$('access').hidden=!hosting});
    $('login').hidden = true;
    $('app').hidden = false;
    $('error').textContent = '';
    $('serverName').textContent = e.serverName;
    $('serverIcon').textContent = e.serverName[0].toUpperCase();
    $('myName').textContent = settings.name;
    paintAvatar($('myAvatar'), settings.name);
    api.send({ type: 'state', muted, deafened });
    if (wantedVoice) api.send({ type: 'voice', channel: wantedVoice });
    render();
    renderMessages();
    flush();
  },
  page(e) {
    const current=history[e.channel];
    const seen=new Set(current.map(m=>m.id));
    history[e.channel]=[...e.messages.filter(m=>!seen.has(m.id)),...current].slice(-10000);
    if(channel===e.channel)showRows(history[channel]);
  },
  users(e) {
    const before=users.find(u=>u.id===me)?.voice;
    users=e.users;
    const after=users.find(u=>u.id===me)?.voice;
    if(before&&!after&&wantedVoice)leaveVoice();
    if(before!==after&&screenStream)stopScreenShare();
    syncPeers();render();
  },
  chat(e) {
    const rows=history[e.channel];
    if(rows.some(m=>m.id===e.message.id))return;
    if(e.message.authorId===me)pendingMessages.delete(e.message.nonce);
    rows.push(e.message);
    if(rows.length>10000)rows.shift();
    if(e.channel===channel)showRows(rows);
    else document.querySelectorAll('#textChannels button').forEach((b,i)=>{if(textChannels[i]===e.channel)b.classList.add('unread')});
  },
  delete(e) {
    history[e.channel] = (history[e.channel] || []).filter((m) => m.id !== e.id);
    if (e.channel === channel) showRows(history[channel]);
  },
  signal(e) {
    const peer = peers.get(e.from);
    if (peer) peer.queue = peer.queue.then(() => onSignal(peer, e.from, e.payload)).catch(console.error);
  },
};

// ---------- voice ----------

function micConstraints() {
  return {
    deviceId: settings.mic ? { ideal: settings.mic } : undefined,
    noiseSuppression: settings.ns,
    echoCancellation: settings.echo,
    autoGainControl: settings.agc,
  };
}

async function openMic() {
  const ctx = new AudioContext({ sampleRate: 48000 });
  try {
    await ctx.audioWorklet.addModule('gate-worklet.js');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
    const source = ctx.createMediaStreamSource(stream);
    const gate = new AudioWorkletNode(ctx, 'gate', { outputChannelCount: [1] });
    const out = ctx.createMediaStreamDestination();
    const analyser = ctx.createAnalyser();
    source.connect(gate).connect(out);
    gate.connect(analyser);
    gate.port.postMessage(settings.gate);
    gate.port.onmessage = (e) => { if($('settings').open && !document.hidden)$('level').style.width = `${Math.max(0, e.data + 100)}%`; };
    audio = { ctx, stream, source, gate, analyser, track: out.stream.getAudioTracks()[0] };
    audio.track.enabled = !muted;
    meters();
  } catch (err) {
    ctx.close();
    throw err;
  }
}

// Apply changed mic settings without dropping the call: swap only the gate's input.
async function reopenMic() {
  if (!audio) return;
  const current = audio;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
  if (audio !== current) return stream.getTracks().forEach((t) => t.stop());
  current.stream.getTracks().forEach((t) => t.stop());
  current.source.disconnect();
  current.stream = stream;
  current.source = current.ctx.createMediaStreamSource(stream);
  current.source.connect(current.gate);
}

let joining = false;
async function joinVoice(name) {
  if (joining) return;
  joining = true;
  try {
    if (!audio) await openMic();
    if(!me)return leaveVoice();
    if(wantedVoice!==name)await stopScreenShare();
    wantedVoice = name;
    if(await api.send({type:'voice',channel:name})!==204){leaveVoice();return notice('Voice access declined')}
    listDevices();
  } catch (err) {
    notice(`Could not open the microphone: ${err.message}`);
  } finally {
    joining = false;
  }
}

function leaveVoice() {
  wantedVoice = null;
  stopScreenShare();
  if (me) api.send({ type: 'voice', channel: null });
  closePeers();
  audio?.stream.getTracks().forEach((t) => t.stop());
  audio?.ctx.close();
  audio = null;
  meters();
  speaking.clear();
  $('level').style.width = '0';
}

function closePeer(id) {
  const peer = peers.get(id);
  if (!peer) return;
  peer.pc.close();
  peer.audio.srcObject = null;
  peer.source?.disconnect();
  peer.videoTile?.remove();
  if (!$('streams').childElementCount) $('streams').hidden = true;
  peers.delete(id);
  speaking.delete(id);
}
const closePeers = () => [...peers.keys()].forEach(closePeer);

// Keep one direct connection to everyone else in my voice channel.
function syncPeers() {
  const self = users.find((u) => u.id === me);
  const wanted = new Map();
  if (audio && self?.voice) {
    for (const u of users) {
      if (u.id !== me && u.voice === self.voice) {
        wanted.set(u.id, { key: [self.voiceSeq, u.voiceSeq].sort((a, b) => a - b).join('-'), offer: self.voiceSeq > u.voiceSeq });
      }
    }
  }
  for (const [id, peer] of peers) if (wanted.get(id)?.key !== peer.key) closePeer(id);
  for (const [id, info] of wanted) if (!peers.has(id)) createPeer(id, info);
}

const routeOk = ice.allowedCandidate;
const safeDescription = ({type,sdp})=>({type,sdp:ice.cleanSdp(sdp)});

function createPeer(id, { key, offer }) {
  const pc = new RTCPeerConnection({ iceServers: [] }); // no STUN/TURN: Tailscale handles NAT
  const player = new Audio();
  player.autoplay = true;
  const videoSender = pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
  const peer = { pc, key, offer, audio: player, videoSender, queue: Promise.resolve(), candidates: [] };
  peers.set(id, peer);
  pc.addTrack(audio.track, new MediaStream([audio.track]));
  if (screenStream) videoSender.replaceTrack(screenStream.getVideoTracks()[0]).catch(console.error);

  pc.onicecandidate = ({ candidate }) => {
    if (candidate && routeOk(candidate.candidate)) signal(id, key, { candidate: candidate.toJSON() });
  };
  pc.ontrack = ({ track }) => {
    if (track.kind === 'video') {
      const tile = el('article', 'streamTile');
      const name = users.find((u) => u.id === id)?.name || 'Tailtalk member';
      tile.append(el('h3', '', `${name} is sharing`));
      const video = el('video');
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      video.srcObject = new MediaStream([track]);
      tile.append(video);
      peer.videoTile = tile;
      const visibility=()=>{
        tile.hidden=track.muted||!video.videoWidth;
        $('streams').hidden=!$('streams').querySelector('.streamTile:not([hidden])');
      };
      $('streams').append(tile);
      video.controls=true;
      track.onmute=track.onunmute=video.onresize=visibility;
      visibility();
      track.onended = () => { tile.remove(); if (!$('streams').childElementCount) $('streams').hidden = true; };
      return;
    }
    const stream = new MediaStream([track]);
    player.srcObject = stream;
    player.muted = deafened;
    const userName=users.find((u)=>u.id===id)?.name;
    player.volume=Object.hasOwn(settings.volumes,userName)?settings.volumes[userName]:1;
    if (settings.speaker) player.setSinkId?.(settings.speaker).catch(console.warn);
    peer.source = audio.ctx.createMediaStreamSource(stream);
    peer.analyser = audio.ctx.createAnalyser();
    peer.source.connect(peer.analyser);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' && offer) sendOffer(peer, id, true);
    renderVoiceStatus();
  };
  if (offer) sendOffer(peer, id, false);
}

async function stopScreenShare() {
  captureEpoch++;
  $('screenPicker').close();
  const stream = screenStream;
  screenStream = null;
  selectedScreenId = null;
  api.disarmScreenSource?.().catch(console.warn);
  if (stream) {
    await Promise.allSettled([...peers.values()].map((peer) => peer.videoSender.replaceTrack(null)));
    stream.getTracks().forEach((track) => track.stop());
  }
  if ($('shareScreen')) $('shareScreen').hidden = false;
  if ($('stopShare')) $('stopShare').hidden = true;
  if ($('voiceStatus') && wantedVoice) $('voiceStatus').textContent = `${wantedVoice} · screen sharing stopped`;
}

async function openScreenPicker() {
  if (!audio || !me) return $('chatNotice').textContent = 'Join a voice channel before sharing your screen.';
  $('chatNotice').textContent = '';
  $('screenError').textContent = '';
  $('screenSources').replaceChildren();
  $('startScreen').disabled = true;
  selectedScreenId = null;
  try {
    const sources = await api.screenSources();
    if (!sources.length) throw new Error('No screens or windows are available.');
    for (const source of sources) {
      const button = el('button', 'screenSource');
      button.type = 'button';
      const image = el('img');
      image.src = source.thumbnail;
      image.alt = '';
      button.append(image, el('span', '', source.name));
      button.onclick = async () => {
        try {
          await api.armScreenSource(source.id);
          selectedScreenId = source.id;
          document.querySelectorAll('.screenSource').forEach((node) => node.classList.toggle('selected', node === button));
          $('startScreen').disabled = false;
          $('screenError').textContent = '';
        } catch (err) { $('screenError').textContent = err.message; }
      };
      $('screenSources').append(button);
    }
    $('screenPicker').showModal();
  } catch (err) { $('screenError').textContent = err.message; $('screenPicker').showModal(); }
}

function beginScreenCapture() {
  if (!selectedScreenId) return;
  // Call synchronously from the click so Chromium keeps the user's display-capture gesture.
  const epoch=++captureEpoch;
  const capture = navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 20, max: 30 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });
  $('screenPicker').close();
  capture.then(async (stream) => {
    if(epoch!==captureEpoch||!me||!wantedVoice)return stream.getTracks().forEach(t=>t.stop());
    screenStream = stream;
    selectedScreenId = null;
    const track = stream.getVideoTracks()[0];
    const senders = [...peers.values()].map((peer) => peer.videoSender);
    await Promise.allSettled(senders.map((sender) => sender.replaceTrack(track)));
    $('shareScreen').hidden = true;
    $('stopShare').hidden = false;
    if (wantedVoice) $('voiceStatus').textContent = `${wantedVoice} · sharing screen`;
    track.onended = () => stopScreenShare();
  }).catch((err) => {
    api.disarmScreenSource();
    $('chatNotice').textContent = err.name === 'NotAllowedError' ? 'Screen sharing was cancelled.' : `Could not share the screen: ${err.message}`;
  });
}

const signal = (to, key, data) => api.send({ type: 'signal', to, payload: { key, ...data } });

function sendOffer(peer, id, iceRestart) {
  peer.queue = peer.queue.then(async () => {
    await peer.pc.setLocalDescription(await peer.pc.createOffer({ iceRestart }));
    signal(id, peer.key, { description: safeDescription(peer.pc.localDescription) });
  }).catch(console.error);
}

async function onSignal(peer, id, { key, description, candidate }) {
  if (key !== peer.key) return; // left over from an earlier call
  const { pc } = peer;
  if (description) {
    await pc.setRemoteDescription(safeDescription(description));
    for (const c of peer.candidates.splice(0)) await pc.addIceCandidate(c);
    if (description.type === 'offer') {
      await pc.setLocalDescription(await pc.createAnswer());
      signal(id, key, { description: safeDescription(pc.localDescription) });
    }
  } else if (candidate && routeOk(candidate.candidate)) {
    if (pc.remoteDescription) await pc.addIceCandidate(candidate);
    else if(peer.candidates.length<64)peer.candidates.push(candidate);
  }
}

let meterTimer,speakerNodes=[];
const data=new Float32Array(1024);
function meters(){
  clearInterval(meterTimer);
  if(audio&&!document.hidden)meterTimer=setInterval(sampleVoice,100);
}
document.addEventListener('visibilitychange',meters);
function sampleVoice(){
  const loud = (analyser) => {
    if (!analyser) return false;
    analyser.getFloatTimeDomainData(data);
    return data.reduce((sum, s) => sum + s * s, 0) / data.length > 0.0001;
  };
  const check = (id, on) => (on ? speaking.add(id) : speaking.delete(id));
  if (audio && me) check(me, !muted && loud(audio.analyser));
  for (const [id, peer] of peers) check(id, loud(peer.analyser));
  speakerNodes.forEach((n) => n.classList.toggle('speaking', speaking.has(n.dataset.speaker)));
}

// ---------- mute / deafen ----------

function applyMute() {
  if (audio) audio.track.enabled = !muted;
  for (const peer of peers.values()) peer.audio.muted = deafened;
  $('muteBtn').setAttribute('aria-pressed', muted);
  $('muteBtn').textContent = tr(muted ? 'Muted' : 'Mute');
  $('deafenBtn').setAttribute('aria-pressed', deafened);
  $('deafenBtn').textContent = tr(deafened ? 'Deaf' : 'Deafen');
  if (me) api.send({ type: 'state', muted, deafened });
}

let soundContext,soundTimer;
function beep(frequency) {
  const pack=window.soundPack;
  if(pack?.name==='silent')return;
  const kind=[260,520].includes(frequency)?'deafen':'mute';
  const volume=kind==='deafen'?pack?.deafenVolume:window.soundVolume;
  if(pack?.[kind]){
    const sound=new Audio(pack[kind]);
    sound.volume=volume??.55;
    sound.play().catch(console.warn);return;
  }
  if(pack?.name==='soft')frequency*=.72;
  const ctx = soundContext??=new AudioContext();
  clearTimeout(soundTimer);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0.14*(volume??.55);
  osc.frequency.value = frequency;
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.09);
  soundTimer=setTimeout(()=>{ctx.close();soundContext=null},4000);
}

let mutedBeforeDeafen = false;
function toggle(action) {
  if (action === 'mute') {
    if (deafened) { deafened = false; muted = false; }
    else muted = !muted;
    beep(muted ? 330 : 660);
  } else {
    deafened = !deafened;
    if (deafened) { mutedBeforeDeafen = muted; muted = true; }
    else muted = mutedBeforeDeafen;
    beep(deafened ? 260 : 520);
  }
  applyMute();
}

// ---------- drawing ----------

function paintAvatar(node, name) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 7);
  node.style.background = `hsl(${hue} 45% 45%)`;
  node.textContent = ([...name][0] || '?').toUpperCase();
}
function avatar(name, id) {
  const node = el('div', 'avatar');
  paintAvatar(node, name);
  if (id) {
    node.dataset.speaker = id;
    node.classList.toggle('speaking', speaking.has(id));
  }
  return node;
}

function render() {
  $('textChannels').replaceChildren(...textChannels.map((name) => {
    const button = el('button', `channel${name === channel ? ' active' : ''}`, name);
    button.prepend(icon('hash'));
    button.onclick = () => { channel = name; render(); renderMessages(); };
    return button;
  }));

  const myVoice = users.find((u) => u.id === me)?.voice;
  // Do not rebuild the list while someone is dragging a volume slider.
  if (!document.activeElement?.matches('.voiceUser input')) {
    $('voiceChannels').replaceChildren(...voiceChannels.flatMap((name) => {
      const button = el('button', `channel${name === myVoice ? ' active' : ''}`, name);
      button.prepend(icon('voice'));
      button.onclick = () => joinVoice(name);
      const rows = users.filter((u) => u.voice === name).map((u) => {
        const row = el('div', 'voiceUser');
        row.append(avatar(u.name, u.id), el('span', '', u.name));
        if (u.deafened) row.append(el('small', '', 'deaf'));
        else if (u.muted) row.append(el('small', '', 'muted'));
        if (u.id !== me && name === myVoice) {
          const volume = el('input');
          Object.assign(volume, { type: 'range', min: 0, max: 1, step: 0.05, value: settings.volumes[u.name] ?? 1, title: `Volume of ${u.name}` });
          volume.oninput = () => {
            settings.volumes[u.name] = Number(volume.value);
            if (peers.has(u.id)) peers.get(u.id).audio.volume = Number(volume.value);
            persist();
          };
          volume.onchange = () => volume.blur();
          row.append(volume);
        }
        return row;
      });
      return [button, ...rows];
    }));
  }

  $('members').replaceChildren(el('h3', '', `Online — ${users.length}`), ...users.map((u) => {
    const row = el('div', 'member');
    const label = el('div', 'who', u.name);
    if (u.login) label.append(el('div', 'dim', u.login));
    row.append(avatar(u.name), label);
    return row;
  }));
  speakerNodes=document.querySelectorAll('[data-speaker]');
  $('voicePanel').hidden = !myVoice;
  renderVoiceStatus();
}

function renderVoiceStatus() {
  const self = users.find((u) => u.id === me);
  if (!self?.voice) return;
  const states = [...peers.values()].map((p) => p.pc.connectionState);
  const ok = states.filter((s) => s === 'connected').length;
  $('voiceStatus').textContent = states.length ? `${self.voice} · ${ok}/${states.length} peers` : `${self.voice} · waiting for others`;
}

function addMessage(m) {
  const row = el('div', 'msg');
  const body = el('div');
  const head = el('div');
  const author = el('b', '', m.name);
  author.title = m.login ? `Tailscale account: ${m.login}` : '';
  head.append(author, el('span', 'dim', new Date(m.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })));
  const themeCard=window.decodeTheme(m.text);
  if(themeCard){
    const button=el('button','themeCard','Preview theme');
    button.onclick=()=>window.previewTheme(themeCard);
    for(const k of ['accent','base','side','accent2']){
      const dot=el('span');dot.style.backgroundColor=themeCard[k];button.append(dot);
    }
    body.append(button);
  }else if (m.text) {
    const text = el('p');
    for (const part of m.text.split(/(https?:\/\/\S+)/)) {
      if (/^https?:\/\//.test(part)) {
        const link = el('a', '', part);
        link.href = part;
        link.target = '_blank';
        text.append(link);
      } else text.append(part);
    }
    body.append(text);
  }
  body.prepend(head);
  if (m.file) {
    const button = el('button', 'attachment', `${m.file.name} · ${(m.file.size / 1024 / 1024).toFixed(m.file.size < 1024 * 1024 ? 3 : 1)} MB`);
    button.prepend(icon('download'));
    button.onclick = async () => {
      try { await api.downloadFile({ id: m.file.id, name: m.file.name }); }
      catch (err) { $('chatNotice').textContent = err.message; }
    };
    body.append(button);
    if (/^image\/(?:png|jpeg|gif|webp|bmp|avif)$/i.test(m.file.type) && m.file.size <= 8 * 1024 * 1024) {
      const preview = el('button', 'previewBtn', tr('Preview photo'));
      preview.type = 'button';
      preview.onclick = async () => {
        preview.disabled = true;
        try {
          const base64 = await api.previewFile({ id: m.file.id, type: m.file.type, size: m.file.size });
          if (!base64) throw new Error('Photo preview is unavailable.');
          const image = el('img', 'photoPreview');
          image.src = `data:${m.file.type};base64,${base64}`;
          image.alt = m.file.name;
          preview.replaceWith(image);
        } catch (err) { preview.disabled = false; preview.textContent = err.message; }
      };
      body.append(preview);
    }
  }
  if (m.authorId === me || (m.login && m.login===users.find(u=>u.id===me)?.login)) {
    const remove = el('button', 'deleteMessage', tr('Delete'));
    remove.title = 'Delete this message for everyone';
    remove.onclick = () => api.send({ type: 'delete', channel, id: m.id });
    head.append(remove);
  }
  row.append(avatar(m.name), body);
  return row;
}

function renderMessages() {
  renderOffers();
  $('channelName').textContent = `# ${channel}`;
  $('message').placeholder = ({ru:'Написать в',uk:'Написати в',de:'Nachricht an'})[document.documentElement.lang]||'Message';
  $('message').placeholder+=' #'+channel;
  showRows(history[channel]||[],true);
}

// ---------- settings ----------

async function listDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  for (const [id, kind] of [['mic', 'audioinput'], ['speaker', 'audiooutput']]) {
    const options = devices.filter((d) => d.kind === kind && d.deviceId !== 'default' && d.label)
      .map((d) => new Option(d.label, d.deviceId));
    $(id).replaceChildren(new Option('System default', ''), ...options);
    $(id).value = settings[id];
    if ($(id).selectedIndex < 0) $(id).value = '';
  }
}

async function applyHotkeys() {
  const failed = await api.hotkeys({ mute: settings.keyMute, deafen: settings.keyDeafen });
  $('hotkeyError').textContent = failed.length ? `Could not register ${failed.join(', ')} (already used by another program?)` : '';
}

// KeyboardEvent -> Electron accelerator. Uses physical keys, so it works with any layout.
function accelerator(e) {
  const code = e.code;
  let key = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^F\d{1,2}$/.test(code)) key = code;
  else if (/^Numpad\d$/.test(code)) key = `num${code.slice(6)}`;
  else if (['Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Space'].includes(code)) key = code;
  if (!key) return null;
  const mods = [e.ctrlKey && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  // A bare letter as a global hotkey would swallow normal typing.
  if (!mods.length && /^([A-Z0-9]|Space)$/.test(key)) return null;
  return [...mods, key].join('+');
}
const pretty = (a) => a.replace('CommandOrControl', 'Ctrl') || 'Not set';

for (const [id, setting] of [['keyMute', 'keyMute'], ['keyDeafen', 'keyDeafen']]) {
  const input = $(id);
  input.value = pretty(settings[setting]);
  // Release the shortcuts while recording, otherwise the current one never reaches the page.
  input.onfocus = () => { api.hotkeys({}); input.value = 'Press keys…'; };
  input.onblur = () => { input.value = pretty(settings[setting]); applyHotkeys(); };
  input.onkeydown = (e) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Escape') return input.blur();
    const value = e.key === 'Backspace' ? '' : accelerator(e);
    if (value === null) return;
    settings[setting] = value;
    persist();
    input.blur();
  };
}

for (const id of ['ns', 'echo', 'agc']) {
  $(id).checked = settings[id];
  $(id).onchange = () => { settings[id] = $(id).checked; persist(); reopenMic().catch((e) => notice(e.message)); };
}
$('mic').onchange = () => { settings.mic = $('mic').value; persist(); reopenMic().catch((e) => notice(e.message)); };
$('speaker').onchange = () => {
  settings.speaker = $('speaker').value;
  persist();
  for (const peer of peers.values()) peer.audio.setSinkId?.(settings.speaker).catch(console.warn);
};
function showGate() {
  $('gateValue').textContent = settings.gate <= -100 ? 'off' : `${settings.gate} dB`;
  $('mark').style.left = `${settings.gate + 100}%`;
}
$('gate').value = settings.gate;
$('gate').oninput = () => {
  settings.gate = Number($('gate').value);
  persist();
  showGate();
  audio?.gate.port.postMessage(settings.gate);
};
showGate();

// ---------- wiring ----------

async function findServers() {
  $('servers').replaceChildren(el('p', 'dim', 'Searching…'));
  const found = await api.discover();
  $('servers').replaceChildren(...(found.length ? found.map((s) => {
    const button = el('button', '', `${s.server} · ${s.name} · ${s.users} online`);
    button.type = 'button';
    if(s.locked)button.prepend(icon('lock'));
    button.onclick = () => join(s.ip);
    return button;
  }) : [el('p', 'dim', 'None found. Host one, or type an address above.')]));
}

$('loginForm').onsubmit = (e) => { e.preventDefault(); const a = $('address').value.trim(); if (a) { settings.address = a; join(a); } };
$('hostBtn').onclick = async () => {
  if (!$('loginForm').reportValidity()) return;
  try { join(await api.host($('password').value)); } catch (err) { $('error').textContent = err.message.replace(/^.*?Error: /, ''); }
};
$('refresh').onclick = findServers;
$('composer').onsubmit = (e) => {
  e.preventDefault();
  const text = $('message').value.trim();
  if (!text || !me) return;
  if(pendingMessages.size>=32)return notice('Waiting for earlier messages');
  const nonce=crypto.randomUUID();
  pendingMessages.set(nonce,{type:'chat',channel,text,nonce});
  flush();
  $('message').value = '';
};
$('sendHost').onclick = async () => {
  $('shareDialog').close();
  if (!me) return $('chatNotice').textContent = 'Join a server before sending files.';
  $('chatNotice').textContent = 'Sending file…';
  try {
    await api.uploadFile({ channel });
    $('chatNotice').textContent = '';
  } catch (err) { $('chatNotice').textContent = err.message; }
};
$('shareScreen').onclick = openScreenPicker;
$('stopShare').onclick = stopScreenShare;
$('startScreen').onclick = beginScreenCapture;
$('cancelScreen').onclick = () => {
  selectedScreenId = null;
  api.disarmScreenSource();
  $('screenPicker').close();
};
$('screenPicker').addEventListener('cancel', (event) => {
  event.preventDefault();
  selectedScreenId = null;
  api.disarmScreenSource();
  $('screenPicker').close();
});
$('muteBtn').onclick = () => toggle('mute');
$('deafenBtn').onclick = () => toggle('deafen');
$('hangup').onclick = leaveVoice;
$('leaveServer').onclick = leaveServer;
$('leaveServer2').onclick = leaveServer;
$('settingsBtn').onclick = () => { listDevices(); $('settings').showModal(); };
$('closeSettings').onclick = () => $('settings').close();

api.onEvent((e) => handlers[e.type]?.(e));
api.onClosed(lost);
api.onHotkey(toggle);

$('lowMemory').onchange = () => api.lowMemory($('lowMemory').checked);
$('shareFolder').onclick = async () => {
  try {
    const folder = await api.shareFolder();
    $('shareFolderPath').textContent = folder;
  } catch (err) { $('shareFolderPath').textContent = err.message; }
};

api.self().then(({ ip, user, lowMemory }) => {
  $('lowMemory').checked = !!lowMemory;
  $('name').value = settings.name || user;
  $('address').value = settings.address;
  $('selfInfo').textContent = ip ? `Tailscale connected · your IP is ${ip}` : 'Tailscale is not running. Start it and sign in.';
});
api.getShareFolder().then((folder) => { $('shareFolderPath').textContent = folder; });
findServers();
applyHotkeys();
