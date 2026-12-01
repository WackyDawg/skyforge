// Console-style home screen: start screen, map tiles, hero art, mode cards,
// settings and controls sheets. Resolves with the chosen sortie.
import { GLYPH, ICON, UiSound, MenuInput, loadSettings, saveSettings, el } from './kit.js';
import { DS4Hid } from '../ds4-hid.js';

const ART = (f) => new URL('../../assets/ui/flight-deck/' + f, import.meta.url).href;
const TERRAIN = (f) => new URL('../../assets/terrains/' + f, import.meta.url).href;

export const MAPS = [
  {
    id: 'kargil', terrain: 'kargil', kind: 'map', name: 'Kargil Himalaya', art: ART('kargil.webp'),
    eyebrow: 'LADAKH · HIMALAYA',
    desc: 'The Drass, Suru and Indus valleys of Ladakh. Bare scree ridges, glaciers, river gorges and summits near 6,000 m.',
    chips: ['90 × 88 km', '2,487 – 5,949 m', 'Rivers & glaciers', 'Ridge shadows'],
    badge: 'HIMALAYA',
  },
  {
    id: 'swiss-alps', terrain: 'kargil', kind: 'map', name: 'Swiss Alps', art: ART('swiss-alps.webp'),
    eyebrow: 'VALAIS · BERNESE OBERLAND',
    desc: 'Zermatt and the Matterhorn, Monte Rosa, the Jungfrau and the Aletsch glacier, with the Rhône valley cutting through the middle.',
    chips: ['69 × 88 km', '204 – 4,541 m', 'Glaciers', 'Matterhorn'],
    badge: 'ALPS',
    region: { url: TERRAIN('alps/alps-lo.stp'), snowLine: 3000, treeLine: 2000, autoSurround: true }, cloudBase: 3900,
  },
  {
    id: 'grand-canyon', terrain: 'kargil', kind: 'map', name: 'Grand Canyon', art: ART('grand-canyon.webp'),
    eyebrow: 'ARIZONA · COLORADO PLATEAU',
    desc: 'A mile-deep canyon carved by the Colorado River. Drop below the rims and race the river between the walls.',
    chips: ['81 × 66 km', '565 – 2,807 m', 'Colorado River', 'Canyon run'],
    badge: 'CANYON',
    region: { url: TERRAIN('grand-canyon/grand-canyon-lo.stp'), snowLine: 9000, treeLine: 2700, autoSurround: true }, cloudBase: 4500,
  },
  {
    id: 'patagonia', terrain: 'kargil', kind: 'map', name: 'Patagonia', art: ART('patagonia.webp'),
    eyebrow: 'EL CHALTÉN · SOUTHERN ICE FIELD',
    desc: 'Granite spires of Fitz Roy and Cerro Torre rising from glaciers and lakes at the edge of the Southern Ice Field.',
    chips: ['65 × 88 km', '239 – 3,476 m', 'Ice field', 'Fitz Roy'],
    badge: 'ANDES',
    region: { url: TERRAIN('patagonia/patagonia-lo.stp'), snowLine: 1450, treeLine: 900, autoSurround: true }, cloudBase: 2900,
  },
  {
    id: 'everest', terrain: 'kargil', kind: 'map', name: 'Everest', art: ART('everest.webp'),
    eyebrow: 'KHUMBU · NEPAL',
    desc: 'Everest, Lhotse, Cho Oyu and Ama Dablam above the Khumbu glacier and the Dudh Koshi valley. The highest ground on Earth.',
    chips: ['53 × 70 km', '1,619 – 8,748 m', '8,848 m summit', 'Khumbu glacier'],
    badge: 'EVEREST',
    region: { url: TERRAIN('everest/everest-lo.stp'), snowLine: 5600, treeLine: 4000, autoSurround: true }, cloudBase: 9600,
  },
  {
    id: 'alps', terrain: 'alpine', kind: 'map', name: 'Procedural Alps', art: ART('alps.webp'),
    eyebrow: 'GENERATED · GPU EROSION',
    desc: 'An endless alpine range eroded on your GPU: forested valleys, snowfields and burning wrecks drifting smoke across the passes.',
    chips: ['Endless', 'Up to 3,650 m', 'Pine forests', 'Smoke plumes'],
    badge: 'GPU',
  },
  {
    id: 'controls', kind: 'panel', name: 'Controls', icon: ICON.keys, art: ART('kargil-bank.webp'),
    eyebrow: 'HOW TO FLY',
    desc: 'Keyboard, mouse and controller layouts, plus the difference between assisted and expert flying.',
    chips: ['Keyboard & mouse', 'DualShock / Xbox'],
  },
  {
    id: 'settings', kind: 'panel', name: 'Settings', icon: ICON.sliders, art: ART('dogfight.webp'),
    eyebrow: 'OPTIONS',
    desc: 'Flight assist, pitch inversion, sound, starting camera and PS4 controller vibration.',
    chips: ['Saved on this device'],
  },
];

export const MODES = [
  { id: 'dogfight', title: 'Dogfight', sub: 'Three bandits hunt you. Splash them before they splash you.', art: ART('dogfight.webp') },
  { id: 'practice', title: 'Practice', sub: 'Bandits fly and dodge but never shoot. Unlimited ammo.', art: ART('kargil.webp') },
  { id: 'free', title: 'Free Flight', sub: 'No enemies. Just you, the jet and the mountains.', art: ART('kargil-bank.webp') },
  { id: 'multiplayer', title: 'Multiplayer', sub: 'Dogfight friends online. Join a room by code.', art: ART('multiplayer.webp') },
];

const SETTINGS_ROWS = [
  { key: 'controls', name: 'Flight controls', help: 'Standard: the assist banks and pulls for you. Expert: the stick drives the jet directly.', values: [['standard', 'Standard'], ['expert', 'Expert']] },
  { key: 'invert', name: 'Invert pitch', help: 'Push forward to climb.', values: [[false, 'Off'], [true, 'On']] },
  { key: 'sound', name: 'Sound', help: 'Engine, cannon and menu sounds.', values: [[true, 'On'], [false, 'Off']] },
  { key: 'camera', name: 'Starting camera', help: 'Change it in flight with C or 1-5 (Triangle on a controller).', values: [['cockpit', 'Cockpit'], ['chase', 'Chase']] },
  { key: 'layout', name: 'Control layout', help: 'Battlefield: W/S throttle, mouse flies (click to capture), A/D yaw, Shift afterburner, X flares. Pad: left stick throttle/yaw, right stick fly. Classic: W/S/A/D stick.', values: [['battlefield', 'Battlefield'], ['classic', 'Classic']] },
  { key: 'autoAim', name: 'Auto aim', help: 'Cannon rounds lead the bandit nearest your nose. Toggle in flight with L or D-pad up.', values: [[true, 'On'], [false, 'Off']] },
  { key: 'graphics', name: 'Graphics quality', help: 'HD renders at your screen\'s full resolution with every effect. Ultra HD supersamples to 1080p+. Auto or Low for slow laptops (e.g. Intel UHD).', values: [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Med'], ['high', 'HD'], ['ultra', 'Ultra HD']] },
  { key: 'ds4', name: 'PS4 controller vibration', help: 'Chrome / Edge: pick "Wireless Controller" once. Needs a mouse click.', action: true },
];

const CONTROLS_HTML = `
<table class="ps-keys">
  <tr><th>ACTION</th><th>KEYBOARD / MOUSE</th><th>CONTROLLER</th></tr>
  <tr><td>Pitch / roll</td><td><kbd>W</kbd><kbd>S</kbd> <kbd>A</kbd><kbd>D</kbd></td><td>Left stick</td></tr>
  <tr><td>Yaw (rudder)</td><td><kbd>Q</kbd><kbd>E</kbd></td><td>L1 / R1</td></tr>
  <tr><td>Accelerate / afterburner</td><td><kbd>Shift</kbd></td><td>R2 (analog)</td></tr>
  <tr><td>Airbrake (+ pull = high-G turn)</td><td><kbd>Ctrl</kbd> / <kbd>Z</kbd></td><td>L2 (analog)</td></tr>
  <tr><td>Cannon</td><td>Left click / <kbd>F</kbd></td><td>Cross</td></tr>
  <tr><td>Bomb</td><td>Right click / <kbd>Space</kbd></td><td>Circle</td></tr>
  <tr><td>Camera</td><td><kbd>C</kbd> / <kbd>1</kbd>–<kbd>5</kbd></td><td>Share / View</td></tr>
  <tr><td>Look around</td><td>Middle drag / <kbd>V</kbd></td><td>Right stick</td></tr>
  <tr><td>Standard / Expert</td><td><kbd>M</kbd></td><td>D-pad down</td></tr>
  <tr><td>Pause menu</td><td><kbd>Esc</kbd> / <kbd>P</kbd></td><td>Options</td></tr>
  <tr><td>Respawn</td><td><kbd>Enter</kbd></td><td>Pause menu</td></tr>
  <tr><td>Rumble test</td><td><kbd>T</kbd></td><td>Touchpad</td></tr>
</table>
<p class="ps-sheet-sub" style="margin-top:22px">Standard controls fly through a lift-vector assist: the stick asks for a turn or a climb and the jet banks and pulls to make it. Expert sends the stick straight to the control surfaces.</p>`;

function startScreen(sound) {
  return new Promise((resolve) => {
    const node = el(`
      <div id="ps-start" class="ps-layer">
        <div class="ps-bg"><div class="ps-bg-img" style="background-image:url('${MAPS[0].art}')"></div><div class="ps-bg-shade"></div></div>
        <div class="ps-start-inner">
          <h1 class="ps-logo">SKYFORGE</h1>
          <div class="ps-logo-sub">Air combat over real mountains</div>
          <button class="ps-press" type="button">Enter flight deck <span aria-hidden="true">→</span></button>
        </div>
      </div>`);
    document.body.appendChild(node);
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      sound.unlock();
      sound.start();
      menu.dispose();
      removeEventListener('keydown', go);
      node.removeEventListener('pointerdown', go);
      node.classList.add('leaving');
      setTimeout(() => { node.remove(); resolve(); }, 600);
    };
    const menu = new MenuInput(() => go());
    addEventListener('keydown', go);
    node.addEventListener('pointerdown', go);
  });
}

export async function showHome() {
  const sound = new UiSound();
  await startScreen(sound);

  const settings = loadSettings();
  sound.enabled = settings.sound;
  const hid = new DS4Hid();

  const root = el(`
    <div id="ps-home" class="ps-layer">
      <div class="ps-bg"><div class="ps-bg-img"></div><div class="ps-bg-img"></div><div class="ps-bg-shade"></div></div>
      <div class="ps-main">
      <header class="ps-top">
        <div class="deck-brand"><i aria-hidden="true"></i> Skyforge <span>Flight deck</span></div>
        <div class="ps-status">
          <span class="ps-pad">${ICON.pad}<span class="dot"></span><span class="ps-pad-text">No controller</span></span>
          <button class="ps-gear" style="all:unset;cursor:pointer;display:inline-flex" aria-label="Settings">${ICON.gear}</button>
          <span class="ps-clock"></span>
        </div>
      </header>
      <div class="deck-label">Location</div><section class="ps-row" aria-label="Locations and options"></section>
      <section class="ps-hero">
        <div class="ps-eyebrow"></div>
        <h1 class="ps-title"></h1>
        <p class="ps-desc"></p>
        <div class="ps-chips"></div>
        <div class="ps-actions">
          <button class="ps-btn ps-btn-primary"></button>
          <button class="ps-btn ps-btn-round" aria-label="Settings">${ICON.dots}</button>
        </div>
      </section>
      <div class="ps-cards-label deck-label">Flight mode</div>
      <section class="ps-cards"></section>
      <footer class="ps-hints">
        <span class="ps-hint">${GLYPH.cross} Select</span>
        <span class="ps-hint">${GLYPH.circle} Back</span>
        <span class="ps-hint">${GLYPH.triangle} Settings</span>
      </footer>
      </div>
      <div class="ps-sheet-wrap" data-sheet="settings"><aside class="ps-sheet">
        <h2>Settings</h2><div class="ps-sheet-sub">Saved on this device.</div><div class="ps-set-list"></div>
      </aside></div>
      <div class="ps-sheet-wrap" data-sheet="multiplayer"><aside class="ps-sheet">
        <h2>Multiplayer</h2><div class="ps-sheet-sub">Dogfight other pilots in the same room on this map.</div>
        <div class="ps-set" data-mp="0"><div><div class="ps-set-name">Callsign</div><div class="ps-set-help">What other pilots see over your jet.</div></div><input class="ps-input" id="mp-name" maxlength="16" spellcheck="false" /></div>
        <div class="ps-set" data-mp="1"><div><div class="ps-set-name">Room code</div><div class="ps-set-help">Everyone who types the same code flies together.</div></div><input class="ps-input" id="mp-room" maxlength="16" spellcheck="false" /></div>
        <div class="ps-set" data-mp="2"><div><div class="ps-set-name">Join room</div><div class="ps-set-help ps-mp-status">Up to 8 pilots per room.</div></div><span class="ps-pill ps-pill-hot">Join</span></div>
        <div class="ps-mp-info">
          <b>Same computer:</b> open the game in another window and join the same room.<br>
          <b>Friends on your Wi-Fi:</b> start the server with <code>node server.js 8080 --lan</code>, then they open the network address it prints (for example <code>http://192.168.1.20:8080</code>) and join the same room.<br>
          <b>Over the internet:</b> needs the server hosted somewhere they can reach.
        </div>
      </aside></div>
      <div class="ps-sheet-wrap" data-sheet="controls"><aside class="ps-sheet">
        <h2>Controls</h2><div class="ps-sheet-sub">Keyboard, mouse and controller.</div>${CONTROLS_HTML}
      </aside></div>
    </div>`);
  document.body.appendChild(root);
  requestAnimationFrame(() => root.classList.add('on'));

  const $ = (s) => root.querySelector(s);
  const bgs = [...root.querySelectorAll('.ps-bg-img')];
  let bgFront = 0, bgUrl = '';
  const setBg = (url) => {
    if (url === bgUrl) return;
    bgUrl = url;
    bgFront ^= 1;
    bgs[bgFront].style.backgroundImage = `url('${url}')`;
    bgs[bgFront].classList.add('on');
    bgs[bgFront ^ 1].classList.remove('on');
  };

  // tiles
  const row = $('.ps-row');
  const tiles = MAPS.map((m) => {
    const t = el(`<button class="ps-tile ${m.kind === 'panel' ? 'panel' : ''}" aria-label="${m.name}"></button>`);
    if (m.kind === 'map') {
      t.style.backgroundImage = `url('${m.art}')`;
      t.appendChild(el(`<span class="ps-tile-badge">${m.name}</span>`));
    } else {
      t.appendChild(el(`<span class="ps-tile-icon">${m.icon}</span>`));
    }
    return t;
  });
  row.append(...tiles);

  // cards
  const cardsBox = $('.ps-cards');
  const cards = MODES.map((m) => {
    const c = el(`<button class="ps-card" style="background-image:url('${m.art}')">
      <span class="ps-card-check">${ICON.check}</span>
      <span class="ps-card-text"><div class="ps-card-title">${m.title}</div><div class="ps-card-sub">${m.sub}</div></span></button>`);
    cardsBox.appendChild(c);
    return c;
  });
  const actions = [$('.ps-btn-primary'), $('.ps-btn-round')];

  // settings rows
  const setList = $('.ps-set-list');
  const setRows = SETTINGS_ROWS.map((r) => {
    const n = el(`<div class="ps-set"><div><div class="ps-set-name">${r.name}</div><div class="ps-set-help">${r.help}</div></div><div class="ps-set-ctl"></div></div>`);
    setList.appendChild(n);
    return n;
  });
  const renderSettings = () => {
    SETTINGS_ROWS.forEach((r, i) => {
      const ctl = setRows[i].querySelector('.ps-set-ctl');
      if (r.action) {
        ctl.innerHTML = `<span class="ps-pill">${hid.connected ? 'Linked' : 'Link'}</span>`;
      } else {
        ctl.innerHTML = `<span class="ps-seg">${r.values.map(([v, label]) => `<span class="${settings[r.key] === v ? 'on' : ''}">${label}</span>`).join('')}</span>`;
      }
    });
  };
  hid.auto().then(renderSettings);
  renderSettings();

  // state
  let tileIdx = Math.max(0, MAPS.findIndex((m) => m.id === settings.map));
  let zone = 'tiles', actIdx = 0, cardIdx = Math.max(0, MODES.findIndex((m) => m.id === settings.mode));
  let mode = MODES[cardIdx].id;
  let sheet = null, setIdx = 0, mpIdx = 0, leaving = false;
  const mpRows = [...root.querySelectorAll('[data-mp]')];
  const mpName = $('#mp-name'), mpRoom = $('#mp-room');
  mpName.value = settings.callsign;
  mpRoom.value = settings.room;
  const readMp = () => {
    settings.callsign = mpName.value.replace(/[^\w .-]/g, '').trim().slice(0, 16) || settings.callsign;
    settings.room = mpRoom.value.replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, 16) || 'ALPHA';
    mpName.value = settings.callsign;
    mpRoom.value = settings.room;
  };
  mpName.addEventListener('change', readMp);
  mpRoom.addEventListener('change', readMp);

  const current = () => MAPS[tileIdx];
  const lastMap = () => (current().kind === 'map' ? current() : MAPS.find((m) => m.id === settings.map) || MAPS[0]);

  function render() {
    tiles.forEach((tile, i) => {
      tile.classList.toggle('focus', zone === 'tiles' && i === tileIdx);
      tile.classList.toggle('focus-sel', i === tileIdx);
      tile.setAttribute('aria-pressed', String(i === tileIdx));
    });
    // The location strip scrolls independently on smaller displays.
    if (zone === 'tiles') {
      const tile = tiles[tileIdx], left = tile.offsetLeft - row.offsetLeft;
      if (left < row.scrollLeft) row.scrollLeft = left;
      else if (left + tile.offsetWidth > row.scrollLeft + row.clientWidth)
        row.scrollLeft = left + tile.offsetWidth - row.clientWidth;
    }
    const m = current();
    $('.ps-eyebrow').textContent = m.eyebrow;
    $('.ps-title').textContent = m.name;
    $('.ps-desc').textContent = m.desc;
    $('.ps-chips').innerHTML = m.chips.map((c) => `<span class="ps-chip">${c}</span>`).join('');
    const modeName = MODES.find((x) => x.id === mode).title;
    actions[0].innerHTML = m.kind === 'map' ? `${GLYPH.cross} Fly · ${modeName}` : `${GLYPH.cross} Open`;
    actions.forEach((a, i) => a.classList.toggle('focus', zone === 'actions' && i === actIdx));
    cards.forEach((c, i) => {
      c.classList.toggle('focus', zone === 'cards' && i === cardIdx);
      c.classList.toggle('selected', MODES[i].id === mode);
      c.setAttribute('aria-pressed', String(MODES[i].id === mode));
    });
    const showCards = m.kind === 'map';
    cardsBox.style.visibility = showCards ? 'visible' : 'hidden';
    $('.ps-cards-label').style.visibility = showCards ? 'visible' : 'hidden';
    setBg(m.art);
    setRows.forEach((r, i) => r.classList.toggle('focus', i === setIdx));
    mpRows.forEach((r, i) => r.classList.toggle('focus', i === mpIdx));
  }

  function openSheet(name) {
    sheet = name;
    setIdx = 0;
    mpIdx = name === 'multiplayer' ? 2 : 0;
    root.querySelector(`[data-sheet="${name}"]`).classList.add('on');
    sound.confirm();
    render();
  }
  function closeSheet() {
    if (sheet === 'multiplayer') readMp();
    root.querySelector(`[data-sheet="${sheet}"]`)?.classList.remove('on');
    sheet = null;
    saveSettings(settings);
    sound.back();
    render();
  }
  async function changeSetting(dir, viaPad) {
    const r = SETTINGS_ROWS[setIdx];
    if (r.action) {
      if (viaPad) { setRows[setIdx].querySelector('.ps-set-help').textContent = 'Click this row with the mouse: the browser only shows its device picker after a click.'; return; }
      const ok = hid.connected || await hid.request();
      setRows[setIdx].querySelector('.ps-set-help').textContent = ok ? 'Linked. Vibration and the light bar will work in flight.' : 'No controller picked.';
      renderSettings();
      return;
    }
    const i = r.values.findIndex(([v]) => v === settings[r.key]);
    const n = (i + (dir || 1) + r.values.length) % r.values.length;
    settings[r.key] = r.values[n][0];
    if (r.key === 'sound') sound.enabled = settings.sound;
    sound.move();
    renderSettings();
    saveSettings(settings);
  }

  let resolveHome;
  const done = new Promise((r) => (resolveHome = r));
  function fly() {
    const m = lastMap();
    settings.map = m.id;
    settings.mode = mode;
    saveSettings(settings);
    leaving = true;
    sound.confirm();
    menu.dispose();
    clearInterval(clockTimer);
    root.classList.add('leaving');
    setTimeout(() => {
      root.remove();
      resolveHome({ map: m, mode, settings: { ...settings }, sound, mp: mode === 'multiplayer' ? { name: settings.callsign, room: settings.room } : null });
    }, 560);
  }
  function confirm() {
    if (zone === 'tiles') {
      if (current().kind === 'panel') openSheet(current().id);
      else if (mode === 'multiplayer') openSheet('multiplayer');
      else fly();
    } else if (zone === 'actions') {
      if (actIdx === 1) openSheet('settings');
      else if (current().kind === 'panel') openSheet(current().id);
      else if (mode === 'multiplayer') openSheet('multiplayer');
      else fly();
    } else if (zone === 'cards') {
      mode = MODES[cardIdx].id;
      zone = 'actions'; actIdx = 0;
      if (mode === 'multiplayer') openSheet('multiplayer');
      else { sound.confirm(); render(); }
    }
  }

  function action(a, src) {
    if (leaving) return;
    if (sheet) {
      if (a === 'back' || (a === 'option' && sheet === 'settings')) return closeSheet();
      if (sheet === 'multiplayer') {
        if (a === 'up' || a === 'down') { mpIdx = (mpIdx + (a === 'down' ? 1 : -1) + 3) % 3; sound.move(); render(); }
        else if (a === 'confirm') {
          if (mpIdx < 2) (mpIdx === 0 ? mpName : mpRoom).focus();
          else { readMp(); root.querySelector('[data-sheet="multiplayer"]').classList.remove('on'); sheet = null; mode = 'multiplayer'; fly(); }
        }
        return;
      }
      if (sheet === 'controls') {
        const s = root.querySelector('[data-sheet="controls"] .ps-sheet');
        if (a === 'down') s.scrollBy({ top: 120, behavior: 'smooth' });
        if (a === 'up') s.scrollBy({ top: -120, behavior: 'smooth' });
        return;
      }
      if (a === 'up' || a === 'down') {
        setIdx = (setIdx + (a === 'down' ? 1 : -1) + setRows.length) % setRows.length;
        sound.move(); render();
      } else if (a === 'left' || a === 'right') changeSetting(a === 'left' ? -1 : 1, src === 'pad');
      else if (a === 'confirm') changeSetting(1, src === 'pad');
      return;
    }
    const showCards = current().kind === 'map';
    if (a === 'option') return openSheet('settings');
    if (a === 'confirm') return confirm();
    if (a === 'back') { if (zone !== 'tiles') { zone = 'tiles'; sound.back(); render(); } return; }
    if (a === 'left' || a === 'right') {
      const d = a === 'right' ? 1 : -1;
      if (zone === 'tiles') tileIdx = Math.min(MAPS.length - 1, Math.max(0, tileIdx + d));
      else if (zone === 'actions') actIdx = Math.min(1, Math.max(0, actIdx + d));
      else cardIdx = Math.min(MODES.length - 1, Math.max(0, cardIdx + d));
    } else if (a === 'down') {
      zone = zone === 'tiles' ? 'actions' : zone === 'actions' && showCards ? 'cards' : zone;
    } else if (a === 'up') {
      zone = zone === 'cards' ? 'actions' : 'tiles';
    }
    sound.move();
    render();
  }
  const menu = new MenuInput(action);

  // mouse
  tiles.forEach((t, i) => {
    t.addEventListener('pointerenter', () => { if (sheet || (zone === 'tiles' && tileIdx === i)) return; zone = 'tiles'; tileIdx = i; sound.move(); render(); });
    t.addEventListener('click', () => { zone = 'tiles'; tileIdx = i; render(); if (MAPS[i].kind === 'panel') confirm(); });
  });
  actions.forEach((b, i) => {
    b.addEventListener('pointerenter', () => { if (sheet) return; zone = 'actions'; actIdx = i; render(); });
    b.addEventListener('click', () => { zone = 'actions'; actIdx = i; confirm(); });
  });
  cards.forEach((c, i) => {
    c.addEventListener('pointerenter', () => { if (sheet) return; zone = 'cards'; cardIdx = i; render(); });
    c.addEventListener('click', () => { zone = 'cards'; cardIdx = i; confirm(); });
  });
  $('.ps-gear').addEventListener('click', () => openSheet('settings'));
  setRows.forEach((r, i) => r.addEventListener('click', () => { setIdx = i; render(); changeSetting(1, false); }));
  mpRows.forEach((r, i) => r.addEventListener('click', (e) => {
    mpIdx = i; render();
    if (i === 2) action('confirm', 'mouse');
    else if (e.target.tagName !== 'INPUT') (i === 0 ? mpName : mpRoom).focus();
  }));
  root.querySelectorAll('.ps-sheet-wrap').forEach((w) => w.addEventListener('click', (e) => { if (e.target === w) closeSheet(); }));

  // clock + controller status
  const clock = $('.ps-clock'), padEl = $('.ps-pad'), padText = $('.ps-pad-text');
  const tick = () => {
    clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    padEl.classList.toggle('on', menu.padConnected);
    padText.textContent = menu.padConnected ? 'Controller' : 'No controller';
  };
  tick();
  const clockTimer = setInterval(tick, 1000);

  render();
  return done;
}
