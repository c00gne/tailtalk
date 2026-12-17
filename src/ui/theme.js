// Theme editor. The look is a small JSON object turned into CSS variables.
(() => {
  const byId = (id) => document.getElementById(id);
  const DEFAULT = {
    base:'#0e202e',side:'#102939',rail:'#091721',text:'#edf8ff',accent:'#68e4c4',accent2:'#586ddb',middle:'#315178',
    mica:false,status:'',nameColor:'#68e4c4',family:'',sounds:'classic',muteSound:'',deafenSound:'',deafenVolume:55,avatar:'',
    quality:'off',refraction:5,thickness:2,tint:12,saturation:130,highlight:15,edgeLight:15,noise:2,
    chatSize:15,sidebarWidth:260,memberWidth:210,sound:55,style:'flat',motion:'none',auto:false,
    glassSidebar:true,glassChat:true,glassHeader:false,glassComposer:false,glassDialogs:false,glassButtons:false,
    gradient: false, blur: 6, dim: 30, opacity: 100, gap: 10, radius: 14, size: 14, font: 'system',
    compact: false, flip: false, members: true, showRail: true, css: '', // rail = edge colour
  };
  const PRESETS = {
    Default: {},
    Lagoon:{gradient:true,quality:'full',opacity:86,dim:35,motion:'aurora'},
    Glacier:{base:'#172743',side:'#18233d',accent:'#9ddffd',middle:'#303c87',gradient:true,quality:'lite',opacity:90,dim:40},
    Plum:{base:'#261830',side:'#271d35',rail:'#130d22',accent:'#ffabd1',middle:'#672881',gradient:true,quality:'full',opacity:92},
    Mocha: { base: '#1e1e2e', side: '#181825', rail: '#11111b', text: '#cdd6f4', accent: '#cba6f7', accent2: '#89b4fa', gap: 8, radius: 14, opacity: 90, gradient: true, dim: 70 },
    Nord: { base: '#2e3440', side: '#3b4252', rail: '#242933', text: '#eceff4', accent: '#88c0d0', accent2: '#5e81ac', radius: 6 },
    Gruvbox: { base: '#282828', side: '#32302f', rail: '#1d2021', text: '#ebdbb2', accent: '#d79921', accent2: '#cc241d', radius: 0, gap: 6, font: 'mono' },
    Zen: { base: '#26232b', side: '#201d25', rail: '#17151b', text: '#ece8f1', accent: '#f6a894', accent2: '#8f7ee7', gradient: true, opacity: 72, gap: 10, radius: 18, dim: 20, showRail: false },
    Paper: { base: '#fbfaf7', side: '#f0eee8', rail: '#e3e0d8', text: '#26241f', accent: '#3d6bd6', accent2: '#e08a5b' },
    Ocean: { base: '#102a35', side: '#0b202a', rail: '#07171e', text: '#d8f0f3', accent: '#22b8a7', accent2: '#3977db', gradient: true, gap: 8, radius: 14, dim: 55, opacity: 92 },
    Sunset: { base: '#30202c', side: '#261923', rail: '#180f1a', text: '#f4e3df', accent: '#fb8064', accent2: '#b85db5', gradient: true, gap: 10, radius: 18, dim: 42, opacity: 94 },
    Forest: { base: '#182b24', side: '#12231d', rail: '#0b1712', text: '#e0eddf', accent: '#83c98b', accent2: '#e0b35d', gap: 6, radius: 12, opacity: 94 },
    Arcade: { base: '#17152c', side: '#100f22', rail: '#090816', text: '#eeeaff', accent: '#ff5acd', accent2: '#5b7cfa', gradient: true, gap: 10, radius: 16, dim: 60, opacity: 92 },
  };
  const FONTS = {
    system: '"Segoe UI",system-ui,sans-serif', mono: '"Cascadia Code",Consolas,monospace',
    serif: 'Georgia,serif', rounded: '"Nunito","Varela Round","Segoe UI",sans-serif',
  };
  const RANGES = { blur: [0, 30], dim: [0, 90], opacity: [20, 100], gap: [0, 20], radius: [0, 24], size: [12, 18] };

  const bounds={refraction:[0,28],thickness:[0,8],tint:[0,45],saturation:[50,220],highlight:[0,45],edgeLight:[0,65],noise:[0,12]};
  Object.assign(RANGES,bounds,{deafenVolume:[0,100],chatSize:[12,24],sidebarWidth:[230,350],memberWidth:[160,300],sound:[0,100]});
  const families=['Segoe UI','Arial','Calibri','Cambria','Consolas','Courier New','Georgia','Impact','Tahoma','Trebuchet MS','Verdana','Cascadia Code','Times New Roman','Segoe UI Variable','Bahnschrift'];
  for(const name of families)byId('fontList').append(new Option(name,name));
  const choices={family:['',...families],sounds:['classic','soft','silent'],quality:['off','lite','full'],motion:['none','flow','aurora'],style:['flat','compact','irc','bubbles']};
  const panels={Sidebar:'#sidebar,#members',Chat:'#chat',Header:'.chatHeader',Composer:'#composer',Dialogs:'dialog,.card',Buttons:'button.primary'};
  for(const key of [...Object.keys(bounds),...Object.keys(panels).map(k=>'glass'+k)]){
    const row=document.createElement('label'),field=document.createElement('input');
    const range=bounds[key];
    field.dataset.theme=key;
    if(range){
      Object.assign(field,{type:'range',min:range[0],max:range[1]});
      row.append(key.replace(/([A-Z])/g,' $1'),field);
    }else{
      field.type='checkbox';row.className='check';row.append(field,key.slice(5));
    }
    byId('glassOptions').append(row);
  }
  // Imported and stored themes are untrusted: keep only known keys with sane values.
  function sanitize(input) {
    const out = { ...DEFAULT };
    for (const [key, fallback] of Object.entries(DEFAULT)) {
      const value = input?.[key];
      if (value === undefined) continue;
      if(key==='status'){if(typeof value==='string')out[key]=value.slice(0,64)}
      else if(key==='avatar'){if(validImage(value)&&value.length<50000)out[key]=value}
      else if(key.endsWith('Sound')){if(typeof value==='string'&&value.length<=400000&&/^data:audio\/(mpeg|wav|x-wav);base64,[a-zA-Z0-9+/=]+$/.test(value))out[key]=value}
      else if(choices[key]){if(choices[key].includes(value))out[key]=value;}
      else if (typeof fallback === 'boolean') out[key] = value === true;
      else if (RANGES[key]) {
        const [min, max] = RANGES[key];
        if (Number.isFinite(Number(value))) out[key] = Math.min(max, Math.max(min, Number(value)));
      } else if (key === 'font') { if (Object.hasOwn(FONTS, value)) out[key] = value; }
      else if (key === 'css') out[key] = String(value).slice(0, 20000);
      else if (typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value)) out[key] = value;
    }
    return out;
  }
  const validImage = (v) => typeof v === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 4e6;

  const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  let theme = sanitize(read('theme'));
  let image = validImage(read('wallpaper')) ? read('wallpaper') : null;
  const undo=[],redo=[];
  const snap=()=>({theme:{...theme},image});
  function remember(){
    undo.push(snap());if(undo.length>24)undo.shift();redo.length=0;
  }
  function restore(from,to){
    if(!from.length)return;
    to.push(snap());({theme,image}=from.pop());update();
  }
  const system=matchMedia('(prefers-color-scheme:light)');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  let low=false,onBattery=false,slow=false,slideTimer;
  const custom = document.head.appendChild(document.createElement('style'));

  const controls = [...document.querySelectorAll('[data-theme]')].map((input) => ({ input, key: input.dataset.theme }));

  function currentTheme(){return theme.auto?{...theme,...(system.matches?PRESETS.Paper:PRESETS.Ocean)}:theme}
  function apply() {
    const theme=currentTheme();

    const root = document.documentElement;
    const set = (k, v) => root.style.setProperty(k, v);
    for (const key of ['base', 'side', 'rail', 'text', 'accent']) set(`--${key}`, theme[key]);
    const luminance = (hex) => [1, 3, 5].reduce((sum, i, n) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][n], 0);
    const rel=hex=>[1,3,5].reduce((sum,i,n)=>{
      const x=parseInt(hex.slice(i,i+2),16)/255;
      return sum+(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)*[.2126,.7152,.0722][n];
    },0);
    set('--on-accent',rel(theme.accent)>.179?'#000':'#fff');
    const contrast=(a,b)=>(Math.max(rel(a),rel(b))+.05)/(Math.min(rel(a),rel(b))+.05);
    if([theme.base,theme.side,theme.rail].some(bg=>contrast(theme.text,bg)<4.5)){
      for(const key of ['base','side','rail','text'])set('--'+key,DEFAULT[key]);
    }
    if(navigator.platform.startsWith('Win')){
      document.body.classList.add('overlay');
      api.chrome({color:root.style.getPropertyValue('--rail'),symbolColor:root.style.getPropertyValue('--text'),mica:theme.mica}).catch(console.warn);
    }
    const quality=low?'off':(onBattery||slow||reduced.matches)&&theme.quality==='full'?'lite':theme.quality;
    root.dataset.quality=quality;
    root.dataset.motion=low||slow||onBattery||reduced.matches?'none':theme.motion;
    root.dataset.style=theme.style;
    byId('displace').setAttribute('scale',theme.refraction);
    for(const [panel,selector] of Object.entries(panels)){
      document.querySelectorAll(selector).forEach(n=>n.classList.toggle('glass',quality!=='off'&&theme['glass'+panel]));
    }
    for(const key of ['sidebarWidth','memberWidth','chatSize','thickness'])set('--'+key,theme[key]+'px');
    for(const key of ['tint','saturation','highlight','edgeLight','noise'])set('--'+key,theme[key]+'%');
    set('--frost',theme.blur+'px');
    window.soundVolume=theme.sound/100;
    root.style.colorScheme = luminance(theme.base) > 140 ? 'light' : 'dark';
    // Without a photo or gradient there is nothing to see through the panels.
    set('--opacity', `${image || theme.gradient ? Math.max(72,theme.opacity) : 100}%`);
    for (const key of ['gap', 'radius', 'size']) set(`--${key}`, `${theme[key]}px`);
    set('--blur', image ? `${theme.blur}px` : '0px');
    set('--dim-amount', image || theme.gradient ? theme.dim / 100 : 0);
    set('--font', theme.family?'"'+theme.family+'",system-ui':FONTS[theme.font]);
    byId('myAvatar').style.setProperty('--image',theme.avatar?'url("'+theme.avatar+'")':'none');
    byId('myAvatar').classList.toggle('hasPhoto',!!theme.avatar);
    byId('myName').style.color=contrast(theme.nameColor,theme.rail)>=4.5?theme.nameColor:'var(--text)';
    byId('myName').title=theme.status;
    byId('myName').dataset.status=theme.status;
    window.soundPack={name:theme.sounds,mute:theme.muteSound,deafen:theme.deafenSound,deafenVolume:theme.deafenVolume/100};
    document.body.classList.toggle('compact', theme.compact||theme.style==='compact'||theme.style==='irc');
    document.body.classList.toggle('flip', theme.flip);
    document.body.classList.toggle('no-members', !theme.members);
    document.body.classList.toggle('no-rail', !theme.showRail);
    byId('wallpaper').style.backgroundImage = image ? `url("${image}")`
      : theme.gradient ? `linear-gradient(135deg, ${theme.accent}, ${theme.middle}, ${theme.accent2})` : 'none';
    custom.textContent = typography(theme.css);
  }

  function save() {
    try {
      localStorage.setItem('theme', JSON.stringify(theme));
      localStorage.setItem('wallpaper', JSON.stringify(image));
      byId('themeError').textContent = '';
    } catch {
      byId('themeError').textContent = 'Could not save: the photo is too large.';
    }
  }

  function fill() {
    for (const { input, key } of controls) {
      if (input.type === 'checkbox') input.checked = theme[key];
      else input.value = theme[key];
    }
  }
  const update = () => { fill(); apply(); save(); };

  // Shrink photos so a 4K wallpaper does not sit in memory at full size.
  async function shrink(file,maximum=1920) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maximum / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  for (const { input, key } of controls) {
    input.addEventListener('input', () => {
      remember();
      theme = sanitize({ ...theme, [key]: input.type === 'checkbox' ? input.checked : input.value });
      apply();
      save();
    });
  }
  for (const [name, preset] of Object.entries(PRESETS)) {
    const button = document.createElement('button');
    button.textContent = name;
    button.style.setProperty('--swatch',preset.accent||DEFAULT.accent);
    button.onclick = () => { remember();theme = sanitize({ ...preset, css: theme.css }); update(); };
    byId('presets').append(button);
  }
  byId('wallpaperFile').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      remember();image = await shrink(file);
      if (theme.opacity === 100) theme.opacity = 80;
      update();
    } catch {
      byId('themeError').textContent = 'That file is not a readable image.';
    }
    e.target.value = '';
  };
  byId('removeWallpaper').onclick = () => { remember();clearInterval(slideTimer);image = null; update(); };
  byId('exportTheme').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify({version:2,...theme,wallpaper:image})], { type: 'application/json' }));
    link.download = 'tailtalk-theme.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  byId('importTheme').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      if (file.size > 5e6) throw new Error('too large');
      const data = JSON.parse(await file.text());
      if(!data||Array.isArray(data)||typeof data!=='object'||!data.base||data.version!==undefined&&data.version!==2)throw Error('version');
      const checked=sanitize(data);
      if(Object.entries(data).some(([k,v])=>!['version','wallpaper'].includes(k)&&(!Object.hasOwn(checked,k)||checked[k]!==v))||data.wallpaper&&!validImage(data.wallpaper))throw Error('schema');
      remember();
      theme = checked;
      image = validImage(data.wallpaper) ? data.wallpaper : null;
      update();
    } catch {
      byId('themeError').textContent = 'That is not a Tailtalk theme file.';
    }
    e.target.value = '';
  };
  document.querySelectorAll('button.openTheme').forEach((b) => { b.onclick = () => { byId('themeEditor').hidden = false; }; });
  byId('closeTheme').onclick = () => { byId('themeEditor').hidden = true; };
  addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key === 'Backspace') byId('resetTheme').click();
  });

  byId('avatarImage').onchange=async e=>{
    if(!e.target.files.length)return;
    try{const photo=await shrink(e.target.files[0],96);remember();theme.avatar=photo;update()}
    catch{byId('themeError').textContent='Invalid avatar'}
  };
  for(const key of ['muteSound','deafenSound'])byId(key).onchange=e=>{
    const f=e.target.files[0];
    if(!f||f.size>290000)return byId('themeError').textContent='Choose audio below 290 KB';
    const reader=new FileReader();
    reader.onload=()=>{remember();theme=sanitize({...theme,[key]:reader.result});update()};
    reader.readAsDataURL(f);
  };
  const sharedKeys=['base','side','rail','text','accent','accent2','middle','style','gradient','gap','radius'];
  const prefix='Tailtalk theme v2 ';
  byId('themeSend').onclick=()=>{
    if(!me)return byId('themeError').textContent='Join a server first';
    $('message').value=prefix+JSON.stringify(Object.fromEntries(sharedKeys.map(k=>[k,theme[k]])));
    $('composer').requestSubmit();
    byId('themeEditor').hidden=true;
  };
  window.decodeTheme=text=>{
    if(!text.startsWith(prefix))return null;
    try{
      const data=JSON.parse(text.slice(prefix.length));
      const clean=sanitize(data);
      return Object.keys(data).length===sharedKeys.length&&sharedKeys.every(k=>clean[k]===data[k])?data:null;
    }catch{return null}
  };
  window.previewTheme=data=>{
    const original=theme;
    const modal=byId('themePreview');
    theme=sanitize({...theme,...data,auto:false});apply();
    byId('themeAccept').onclick=()=>modal.close('apply');
    byId('themeRevert').onclick=()=>modal.close('revert');
    modal.returnValue='';
    modal.onclose=()=>{if(modal.returnValue!=='apply')theme=original;else undo.push({theme:original,image});update()};
    modal.showModal();
  };
  for(const [id,key] of [['sidebar','sidebarWidth'],['members','memberWidth']]){
    const panel=byId(id);
    panel.addEventListener('pointerdown',e=>{
      const r=panel.getBoundingClientRect(),left=(id==='sidebar')===theme.flip;
      if(Math.abs(e.clientX-(left?r.left:r.right))>8||e.button!==0)return;
      remember();panel.setPointerCapture(e.pointerId);
      panel.onpointermove=ev=>{
        theme=sanitize({...theme,[key]:Math.round(left?r.right-ev.clientX:ev.clientX-r.left)});
        apply();
      };
      panel.onlostpointercapture=()=>{panel.onpointermove=null;update()};
    });
  }
  byId('serverName').draggable=true;
  byId('serverName').ondragstart=e=>e.dataTransfer.setData('application/x-tailtalk-panel','sidebar');
  document.addEventListener('drop',e=>{
    if(e.dataTransfer.getData('application/x-tailtalk-panel')==='sidebar'){
      e.preventDefault();remember();theme.flip=e.clientX>innerWidth/2;update();
    }
  });
  const profiles=new Map();
  const saved=read('profiles');
  if(Array.isArray(saved))for(const pair of saved.slice(0,12)){
    if(Array.isArray(pair)&&typeof pair[0]==='string'&&pair[1]?.theme)profiles.set(pair[0],pair[1]);
  }
  function fillProfiles(){byId('profiles').replaceChildren(...[...profiles.keys()].map(n=>new Option(n,n)))}
  fillProfiles();
  byId('saveProfile').onclick=()=>{
    const name=byId('profileName').value.trim();
    if(!name||profiles.size>=12&&!profiles.has(name))return byId('themeError').textContent='Enter a profile name (up to 12 profiles).';
    profiles.set(name,snap());fillProfiles();byId('profiles').value=name;
    try{localStorage.setItem('profiles',JSON.stringify([...profiles]))}catch{byId('themeError').textContent='Storage full. Use a smaller wallpaper.'}
  };
  byId('loadProfile').onclick=()=>{
    const value=profiles.get(byId('profiles').value);if(!value)return;
    remember();theme=sanitize(value.theme);image=validImage(value.image)?value.image:null;update();
  };
  byId('undo').onclick=()=>restore(undo,redo);
  byId('redo').onclick=()=>restore(redo,undo);
  byId('resetTheme').onclick=()=>{remember();clearInterval(slideTimer);theme={...DEFAULT};image=null;update()};
  byId('randomize').onclick=()=>{
    const buttons=byId('presets').children;
    buttons[Math.floor(Math.random()*buttons.length)].click();
  };
  byId('slides').onchange=async e=>{
    clearInterval(slideTimer);
    const files=[...e.target.files].slice(0,24);
    if(!files.length)return;
    let i=0;
    async function next(){
      if(document.hidden)return;
      try{image=await shrink(files[i++%files.length]);theme.opacity=85;apply()}catch{byId('themeError').textContent='Unreadable slide'}
    }
    await next();slideTimer=setInterval(next,30000);
  };
  byId('sampleColor').onclick=async()=>{
    if(!image)return;
    const source=new Image();source.src=image;await source.decode();
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    ctx.drawImage(source,0,0,3,1);remember();
    ['accent','middle','accent2'].forEach((key,i)=>{theme[key]='#'+[...ctx.getImageData(i,0,1,1).data.slice(0,3)].map(n=>n.toString(16).padStart(2,'0')).join('')});
    update();
  };
  system.onchange=reduced.onchange=apply;
  api.self().then(s=>{low=s.lowMemory||s.software;apply()});
  navigator.getBattery?.().then(b=>{b.onchargingchange=()=>{onBattery=!b.charging;apply()};b.onchargingchange()});
  let lastFrame=0,stutters=0,watching=false;
  function sampleFrame(now){
    if(document.hidden||document.documentElement.dataset.quality!=='full'){watching=false;lastFrame=0;return}
    if(lastFrame&&now-lastFrame>34)stutters++;else stutters=Math.max(0,stutters-1);
    lastFrame=now;
    if(stutters>=10){slow=true;watching=false;apply();return}
    requestAnimationFrame(sampleFrame);
  }
  function watch(){
    if(!watching&&!document.hidden&&document.documentElement.dataset.quality==='full'){
      watching=true;requestAnimationFrame(sampleFrame);
    }
  }
  new MutationObserver(watch).observe(document.documentElement,{attributes:true,attributeFilter:['data-quality']});
  document.addEventListener('visibilitychange',watch);
  let previous=0;
  document.addEventListener('pointermove',e=>{
    if(document.documentElement.dataset.quality!=='full'||document.hidden)return;
    const now=performance.now(),dt=now-previous;
    if(dt<16)return;
    previous=now;

    document.documentElement.style.setProperty('--x',e.clientX+'px');
    document.documentElement.style.setProperty('--y',e.clientY+'px');
  });
  fill();
  apply();
})();
