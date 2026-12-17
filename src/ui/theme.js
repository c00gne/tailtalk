// Theme editor. The look is a small JSON object turned into CSS variables.
(() => {
  const byId = (id) => document.getElementById(id);
  const DEFAULT = {
    base: '#2c2f35', side: '#232529', rail: '#141519', text: '#e4e6ea', accent: '#1f9e89', accent2: '#5b4bd6',
    gradient: false, blur: 6, dim: 30, opacity: 100, gap: 0, radius: 8, size: 14, font: 'system',
    compact: false, flip: false, members: true, showRail: true, css: '', // rail = edge colour
  };
  const PRESETS = {
    Default: {},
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

  // Imported and stored themes are untrusted: keep only known keys with sane values.
  function sanitize(input) {
    const out = { ...DEFAULT };
    for (const [key, fallback] of Object.entries(DEFAULT)) {
      const value = input?.[key];
      if (value === undefined) continue;
      if (typeof fallback === 'boolean') out[key] = value === true;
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
  const custom = document.head.appendChild(document.createElement('style'));

  const controls = [...document.querySelectorAll('[data-theme]')].map((input) => ({ input, key: input.dataset.theme }));

  function apply() {
    const root = document.documentElement;
    const set = (k, v) => root.style.setProperty(k, v);
    for (const key of ['base', 'side', 'rail', 'text', 'accent']) set(`--${key}`, theme[key]);
    const luminance = (hex) => [1, 3, 5].reduce((sum, i, n) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][n], 0);
    set('--on-accent', luminance(theme.accent) > 150 ? '#111' : '#fff');
    root.style.colorScheme = luminance(theme.base) > 140 ? 'light' : 'dark';
    // Without a photo or gradient there is nothing to see through the panels.
    set('--opacity', `${image || theme.gradient ? theme.opacity : 100}%`);
    for (const key of ['gap', 'radius', 'size']) set(`--${key}`, `${theme[key]}px`);
    set('--blur', image ? `${theme.blur}px` : '0px');
    set('--dim-amount', image || theme.gradient ? theme.dim / 100 : 0);
    set('--font', FONTS[theme.font]);
    document.body.classList.toggle('compact', theme.compact);
    document.body.classList.toggle('flip', theme.flip);
    document.body.classList.toggle('no-members', !theme.members);
    document.body.classList.toggle('no-rail', !theme.showRail);
    byId('wallpaper').style.backgroundImage = image ? `url("${image}")`
      : theme.gradient ? `linear-gradient(135deg, ${theme.accent}, ${theme.accent2})` : 'none';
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
  async function shrink(file) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  for (const { input, key } of controls) {
    input.addEventListener('input', () => {
      theme = sanitize({ ...theme, [key]: input.type === 'checkbox' ? input.checked : input.value });
      apply();
      save();
    });
  }
  for (const [name, preset] of Object.entries(PRESETS)) {
    const button = document.createElement('button');
    button.textContent = name;
    button.onclick = () => { theme = sanitize({ ...preset, css: theme.css }); update(); };
    byId('presets').append(button);
  }
  byId('wallpaperFile').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      image = await shrink(file);
      if (theme.opacity === 100) theme.opacity = 80;
      update();
    } catch {
      byId('themeError').textContent = 'That file is not a readable image.';
    }
    e.target.value = '';
  };
  byId('removeWallpaper').onclick = () => { image = null; update(); };
  byId('exportTheme').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify({ ...theme, wallpaper: image })], { type: 'application/json' }));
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
      theme = sanitize(data);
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
    if (e.ctrlKey && e.shiftKey && e.key === 'Backspace') { theme = { ...DEFAULT }; image = null; update(); }
  });

  fill();
  apply();
})();
