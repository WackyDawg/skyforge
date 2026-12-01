import { TouchFlight } from './ui/touch-flight.js';
import { ScreenState } from './oss-flight/ScreenState.js';
import { AirframeVapour } from './airframe-vapour.js';
import * as THREE from 'three';
import { Terrain as KargilTerrain } from './kargil/terrain.js';
import { Terrain as AlpineTerrain } from './alpine-terrain.js';
import { showHome, MAPS, MODES } from './ui/home.js';
import { PauseMenu } from './ui/pause.js';
import { loadSettings } from './ui/kit.js';
import { Multiplayer } from './net/multiplayer.js';
import { Sky } from './sky.js';
import { AlpineClouds } from './alpine-clouds.js';
import { Forest } from './trees.js';
import { Jet } from './jet.js';
import { loadGraphiteFighter, installPlayerFighter } from './graphite-fighter.js';
import { FlightModel } from './flight.js';
import { CameraRig, CAMERA_MODES } from './camera.js';
import { CockpitView } from './cockpit-view.js';
import { ControllerRumble } from './controller-rumble.js';
import { PatrolFire } from './patrol-fire.js';
import { Input } from './input.js';
import { CockpitHUD } from './cockpit-hud.js';
import { ArcadeWeapons } from './arcade-weapons.js';
import { drawWeaponHUD, drawCombatHUD } from './weapon-hud.js';
import { drawRadar } from './radar.js';
import { FighterPatrols } from './patrols.js';
import { Effects } from './effects.js';
import { JetAudio } from './audio.js';
import { GroundFires } from './smoke.js';
import { createPost } from './post.js';
import { AutoAim } from './auto-aim.js';
import { damageTrail } from './damage.js';
import { Flares } from './flares.js';
import { resolveGraphics, DynamicResolution, basePixelRatio } from './graphics.js';

const $ = (id) => document.getElementById(id);
let loadStep = 0;
const status = (t) => {
  $('load-status').textContent = t;
  const bar = $('load-bar');
  if (bar) bar.style.width = (t === 'Ready' ? 100 : Math.min(92, ++loadStep * 17)) + '%';
};
const TIPS = [
  'Hold the airbrake while pulling for a high-G turn: nose rate now, speed later.',
  'The engine is weaker in thin air. Dive to gain speed, climb to trade it back.',
  'Bandits overshoot if you turn hard as they close. Reverse and take the shot.',
  'GUNS! BREAK! means a bandit is lining up on you. Turn hard across its nose.',
  'Press M or D-pad down to switch between assisted and expert controls.',
  'In Kargil, follow the Indus and Suru rivers through the gorges to stay under the ridgelines.',
];
function showLoader(cfg) {
  const mode = MODES.find((m) => m.id === cfg.mode) || MODES[0];
  $('load-art').style.backgroundImage = `url('${cfg.map.art}')`;
  $('load-title').textContent = cfg.map.name;
  $('load-mode').textContent = mode.title.toUpperCase() + ' · ' + cfg.map.eyebrow;
  $('load-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
  $('loader').classList.remove('ps-hidden');
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function boot(cfg) {
  const Terrain = cfg.map.terrain === 'alpine' ? AlpineTerrain : KargilTerrain;
  // Modes: dogfight (AI bandits shoot), practice (AI bandits never shoot,
  // unlimited ammo, no damage), free (no enemies), multiplayer (other players).
  const mode = cfg.mode;
  const aiBandits = mode === 'dogfight' || mode === 'practice';
  const banditsShoot = mode === 'dogfight';
  const practice = mode === 'practice';
  const MODE_NAME = { dogfight: 'Dogfight', practice: 'Practice', free: 'Free Flight', multiplayer: 'Multiplayer' };
  const canvas = $('scene');
  const gfx = resolveGraphics(cfg.settings?.graphics ?? 'high');
  console.info('[graphics]', gfx.tier, gfx.auto ? '(auto)' : '', gfx.gpu);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 is required.');
  renderer.setPixelRatio(basePixelRatio(gfx) * gfx.scale[1]);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.5;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = gfx.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.05, 250000);
  const sunDir = new THREE.Vector3(0.82, 0.42, -0.38).normalize();

  status('Forming the sky');
  await nextFrame();
  const terrain = new Terrain(renderer, scene, sunDir, cfg.map.region, gfx);
  const terrainReady = terrain.generate();
  // Boot owns this promise and awaits it before any placement or physics.
  terrainReady.catch(() => {});
  const sky = new Sky(scene, renderer, sunDir);
  scene.environment = sky.envMap;
  scene.fog = new THREE.FogExp2(new THREE.Color(0.80, 0.95, 1.2), 3.0e-5);

  status('Seeding forests & clouds');
  await nextFrame();
  const cloudsReady = AlpineClouds.create(scene, sunDir, cfg.map.cloudBase ?? (cfg.map.terrain === 'alpine' ? 4800 : 6900), gfx.clouds);
  cloudsReady.catch(() => {});
  const forest = new Forest(scene, terrain, gfx.trees);

  status('Assembling aircraft');
  await nextFrame();
  const jet = new Jet(renderer);
  scene.add(jet.group);
  const [fighterTemplate] = await Promise.all([loadGraphiteFighter(), loadCustomModel(jet, renderer)]);
  if (!jet.custom) installPlayerFighter(jet, fighterTemplate);
  const [cockpitView, clouds] = await Promise.all([CockpitView.create(jet, renderer), cloudsReady, terrainReady]);

  // sun light with a tight shadow frustum that follows the jet
  const sun = new THREE.DirectionalLight(new THREE.Color(1.0, 0.93, 0.84), 3.4 * Math.PI);
  sun.castShadow = true;
  sun.shadow.mapSize.set(gfx.shadowMap, gfx.shadowMap);
  const sc = sun.shadow.camera;
  sc.left = -13; sc.right = 13; sc.top = 13; sc.bottom = -13; sc.near = 1; sc.far = 400;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  const flight = new FlightModel();
  const patrols = new FighterPatrols(scene, fighterTemplate);
  const rig = new CameraRig(camera, jet, flight, terrain);
  const input = new Input(canvas);
  const touch = matchMedia('(any-pointer: coarse)').matches ? new TouchFlight() : null;
  const rumble = new ControllerRumble((msg) => { try { toast(msg); } catch {} });
  const patrolFire = new PatrolFire(scene, patrols, terrain);
  const hud = new CockpitHUD($('hud'));
  const effects = new Effects(scene, sunDir);
  const flares = new Flares(effects);
  patrolFire.effects = effects;
  const audio = new JetAudio();
  const weapons = new ArcadeWeapons(scene, jet, terrain, patrols, effects, audio);
  patrols.effects = effects;
  hud.weapons = weapons;
  const aim = new AutoAim(cfg.settings.autoAim !== false);
  weapons.aim = aim;
  let mp = null, mpHit = null;
  if (mode === 'multiplayer') {
    mp = new Multiplayer(scene, fighterTemplate, { name: cfg.mp?.name || cfg.settings.callsign || 'Pilot', room: cfg.mp?.room || cfg.settings.room || 'ALPHA', map: cfg.map.id });
    weapons.extraTargets = mp.meshes;
    weapons.onFire = (origin, velocity) => mp.sendShot(origin, velocity);
    weapons.onRemoteHit = (mesh) => mp.sendHit(mesh, 7);
    mp.onHit = (dmg) => {
      if (flight.crashed || combat.dying) return;
      combat.health -= dmg;
      combat.flash = 0.35;
      mpHit = 'bullet';
      if (combat.health <= 0) mortal();
    };
    mp.onDown = (m) => { if (m.by && m.by === mp.myId) rumble.impulse(0.7, 0.5, 350); };
  }
  const post = createPost(renderer, scene, camera, gfx);
  const dynres = new DynamicResolution(gfx, (pr) => {
    renderer.setPixelRatio(pr);
    renderer.setSize(innerWidth, innerHeight);
    post.resize(innerWidth, innerHeight, pr);
  });
  const screenState = new ScreenState();
  const vapour = new AirframeVapour(scene, jet);

  const lastNoz = [new THREE.Vector3(), new THREE.Vector3()]; let haveNoz = false, exhaustCarry = 0;
  // spawn over a deep valley heading into the range
  const spawn = () => {
    // multiplayer: everyone starts somewhere different
    const cx = mp ? (Math.random() - 0.5) * 9000 : 0, cz = mp ? (Math.random() - 0.5) * 9000 : 0;
    const p = new THREE.Vector3(1200 + cx, 0, 3000 + cz);
    let best = 1e9;
    for (let i = 0; i < 40; i++) {
      const x = cx + (i % 8 - 4) * 600, z = cz + (Math.floor(i / 8) - 2) * 600 + 3000;
      const h = terrain.getHeight(x, z);
      if (h < best) { best = h; p.set(x, 0, z); }
    }
    let maxAhead = 0;
    for (let d = 0; d < 6000; d += 150) maxAhead = Math.max(maxAhead, terrain.getHeight(p.x, p.z - d));
    p.y = Math.max(best + 900, Math.min(maxAhead + 250, best + 2600));
    flight.reset(p, mp ? Math.random() * Math.PI * 2 : 0, 235);
    patrols.reset(p, terrain);
    if (!aiBandits) patrols.aircraft.forEach((a) => { a.visible = false; });
    weapons.reset();
    flares.reset();
    patrolFire.reset(p);
    rumble.stop();
    jet.group.visible = true;
    vapour.reset();
    screenState.reset();
    rig.resetMotion();
    crashTimer = -1;
    haveNoz = false; exhaustCarry = 0;
    combat.health = 100; combat.flash = 0; combat.shotDown = false; combat.dying = false; combat.trail = {};
    $('crash').classList.remove('show');
  };
  let crashTimer = -1;
  const combat = { health: 100, flash: 0, kills: 0, shotDown: false, dying: false, dyingT: 0, spin: 1, trail: {} };
  // Damage is gradual: each hit costs a little, the jet smokes and gets
  // sluggish, and at zero the engine catches fire instead of exploding on
  // the spot. You can still steer a little while you glide or eject.
  function mortal() {
    if (combat.dying) return;
    combat.health = 0;
    combat.dying = true;
    combat.dyingT = 0;
    combat.shotDown = true;
    combat.spin = Math.random() < 0.5 ? -1 : 1;
    rumble.impulse(1, 0.8, 700);
    toast('ENGINE FIRE!  Press Enter to eject');
  }
  let lastKills = 0;
  spawn();
  const fires = new GroundFires(effects.smoke, effects.fire, terrain, flight.pos.clone(), 10);
  // pre-roll the plumes so they are fully formed at start
  for (let i = 0; i < 300; i++) { fires.update(0.15, flight.pos); effects.smoke.update(0.15, flight.pos, effects.wind); }
  rig.setMode(cfg.settings.camera === 'chase' ? 0 : 1);
  flight.mode = cfg.settings.controls === 'expert' ? 'expert' : 'standard';
  input.invertPitch = !!cfg.settings.invert;
  input.layout = cfg.settings.layout === 'classic' ? 'classic' : 'battlefield';
  jet.updateScreens(flight);

  const syncJet = () => { jet.group.position.copy(flight.pos); jet.group.quaternion.copy(flight.quat); };
  syncJet();
  cockpitView.update(true);
  rig.update(0.016, { looking: false, lookDX: 0, lookDY: 0, wheel: 0, padLookX: 0, padLookY: 0 });
  camera.updateMatrixWorld();
  terrain.update(camera.position, camera, flight.pos);
  clouds.update(camera.position);

  // warm up shaders before showing
  status('Compiling shaders');
  await nextFrame();
  renderer.setRenderTarget(post.composer.readBuffer);
  renderer.compile(scene, camera);
  renderer.setRenderTarget(null);
  post.render(0);

  status('Ready');
  $('start').classList.add('ready');
  let started = false;
  const loadReady = true;
  const begin = () => {
    if (started) return;
    started = true;
    touch?.show(true);
    audio.start();
    if (!cfg.settings.sound) $('mute').textContent = audio.toggleMute() ? 'SOUND OFF' : '';
    $('loader').classList.add('hide');
    setTimeout(() => $('loader').remove(), 900);
    $('help').classList.add('show');
    if (practice) setTimeout(() => toast('Practice: bandits never shoot back · unlimited ammo'), 600);
    setTimeout(() => toast('Graphics: ' + gfx.label + (gfx.auto ? ' (auto)' : '')), practice || mp ? 2200 : 600);
    if (mp) setTimeout(() => toast('Multiplayer room ' + mp.room + ' · callsign ' + mp.name), 600);
    setTimeout(() => $('help').classList.remove('show'), 9000);
  };
  $('start').addEventListener('click', begin);
  $('link-ds4')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    const ok = await rumble.linkPlayStation();
    $('link-ds4').textContent = ok ? 'PS4 VIBRATION LINKED' : 'LINK PS4 VIBRATION';
  });
  rumble.hid.auto().then((ok) => { if (ok && $('link-ds4')) $('link-ds4').textContent = 'PS4 VIBRATION LINKED'; });
  addEventListener('keydown', (e) => { if (e.code === 'Enter') begin(); }, { once: false });

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dynres.pixelRatio);
    renderer.setSize(innerWidth, innerHeight);
    post.resize(innerWidth, innerHeight, dynres.pixelRatio);
  });

  const clock = new THREE.Clock();
  let time = 0, acc = 0, screenT = 0, paused = false, pauseClosedAt = 0;
  const pause = new PauseMenu({
    title: cfg.map.name + ' · ' + MODE_NAME[mode] + (mp ? ' · Room ' + mp.room : ''),
    sound: cfg.sound,
    controlsLabel: () => (flight.mode === 'expert' ? 'Expert' : 'Standard'),
    onResume: () => { touch?.show(true); paused = false; audio.setPaused(false); pauseClosedAt = performance.now(); },
    onRestart: () => spawn(),
    onToggleControls: () => flight.toggleMode(),
    onQuit: () => { location.href = location.pathname; },
  });
  const openPause = () => {
    if (!started || pause.isOpen || performance.now() - pauseClosedAt < 300) return;
    touch?.show(false);
    paused = true; audio.setPaused(true); pause.open();
    if (document.pointerLockElement) document.exitPointerLock();
  };
  // Mouse flight: Esc releases the captured mouse, which also pauses.
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) openPause(); });
  addEventListener('blur', openPause);
  const STEP = 1 / 120;
  const nozW = new THREE.Vector3();

  function frame() {
    requestAnimationFrame(frame);
    const rawDt = clock.getDelta();
    if (started) dynres.update(rawDt);
    let dt = Math.min(rawDt, 0.05);
    const inp = input.poll();
    if (started && !paused) touch?.apply(inp, input.pressed, flight.mode === 'expert');
    if (touch?.axes && input.invertPitch) inp.pitch *= -1;

    if (!started && loadReady && inp.fire) begin();
    if (started && !pause.isOpen) {
      if (input.wasPressed('KeyP') || input.wasPressed('Escape')) openPause();
      if (input.wasPressed('KeyC')) rig.next();
      for (let i = 0; i < CAMERA_MODES.length; i++) if (input.wasPressed('Digit' + (i + 1))) rig.setMode(i);
      if (input.wasPressed('KeyL')) toast(aim.toggle() ? 'Auto aim ON' : 'Auto aim OFF');
      if (input.wasPressed('KeyH')) $('help').classList.toggle('show');
      if (input.wasPressed('KeyK')) rumble.linkPlayStation();
      if (input.wasPressed('KeyM')) toast((flight.toggleMode() === 'expert' ? 'EXPERT controls (direct rates)' : 'STANDARD controls (assisted)'));
      if (input.wasPressed('KeyT')) {
        rumble.impulse(1, 1, 1000);
        toast(inp.gamepad ? 'Rumble test: ' + (inp.gamepad.vibrationActuator ? 'sent to ' + inp.gamepad.id.split(' (')[0] : 'no motors exposed') : 'Rumble test: no controller seen - press a pad button first');
      }
      if (input.wasPressed('KeyU')) $('mute').textContent = audio.toggleMute() ? 'SOUND OFF' : '';
      if (input.wasPressed('KeyI')) { input.invertPitch = !input.invertPitch; toast(input.invertPitch ? 'Pitch inverted' : 'Pitch normal'); }
      if (input.wasPressed('Enter') || input.wasPressed('Backspace')) {
        if (combat.dying && !flight.crashed) { flight.crashed = true; toast('EJECTED'); }
        else spawn();
      }
    }
    if (paused || !started) dt = started ? 0 : dt * 0.25;
    time += dt;

    if (started && dt > 0 && !flight.crashed && (combat.dying || combat.health < 50)) {
      const hp = combat.health / 100;
      if (combat.dying) {
        // Flamed out and burning: controls barely answer, the nose drops and
        // the jet rolls off into a descending spiral.
        combat.dyingT += dt;
        inp.pitch = inp.pitch * 0.35 - 0.3;
        inp.roll = inp.roll * 0.35 + 0.5 * combat.spin;
        inp.yaw *= 0.3;
        inp.accelerate = 0; inp.airbrake = 0; inp.lever = 0;
        if (combat.dyingT > 30) flight.crashed = true;
      } else {
        // Hydraulics and engine damage: weaker controls, less thrust, shudder.
        const k = hp < 0.25 ? 0.6 : 0.8;
        inp.pitch *= k; inp.roll *= k;
        inp.accelerate *= hp < 0.25 ? 0.4 : 0.75;
        inp.roll += (Math.random() - 0.5) * 0.25 * (1 - hp);
        inp.pitch += (Math.random() - 0.5) * 0.12 * (1 - hp);
      }
    }
    if (started && dt > 0) flight.command(dt, inp);

    acc += dt;
    while (acc >= STEP) { flight.step(STEP, terrain); acc -= STEP; }

    if (flight.crashed && crashTimer < 0) {
      crashTimer = 0;
      jet.group.visible = false;
      effects.explode(flight.pos.clone(), flight.vel.clone());
      audio.boom();
      rumble.impulse(1, 1, 900);
      patrolFire.reset(flight.pos);
      if (mp) mp.sendDown();
      flight.vel.set(0, 0, 0);
      $('crash').querySelector('div').firstChild.nodeValue = combat.shotDown ? 'SHOT DOWN' : 'AIRCRAFT LOST';
      $('crash').classList.add('show');
    }
    if (crashTimer >= 0) { crashTimer += dt; if (crashTimer > 6) spawn(); }

    syncJet();
    if (started && !flight.crashed && aiBandits) patrols.update(dt, flight);
    if (mp) mp.update(dt, flight);
    combat.flash = Math.max(0, combat.flash - dt);
    combat.kills = mp ? mp.kills : patrols.kills;
    if (patrols.kills > lastKills) { lastKills = patrols.kills; rumble.impulse(0.7, 0.5, 350); toast('SPLASH ONE  -  ' + patrols.kills + (patrols.kills === 1 ? ' kill' : ' kills')); }
    const bombsBefore = weapons.bombCount;
    if (dt > 0) aim.update(dt, flight, mp ? mp.meshes : aiBandits ? patrols.aircraft : []);
    input.flying = started && !paused && !flight.crashed;
    if (started && !paused) weapons.update(dt, inp, flight);
    if (started && !paused && inp.flares) {
      if (flares.deploy(flight)) rumble.impulse(0.25, 0.4, 160);
      else toast('Flares reloading');
    }
    flares.update(dt);
    if (practice) weapons.rounds = 240;   // unlimited ammo
    if (weapons.bombCount < bombsBefore) rumble.impulse(0.5, 0.2, 200);
    if (started && !paused && !flight.crashed) {
      let hit = dt > 0 && banditsShoot ? patrolFire.update(dt, flight, flares) : null;
      if (mpHit) { hit = hit || mpHit; mpHit = null; }
      if (combat.dying) hit = null;
      else if (hit) {
        combat.health -= hit === 'rocket' ? 16 : 4;
        combat.flash = 0.35;
        if (combat.health <= 0) mortal();
      }
      if (hit) screenState.hitSeverity(hit === 'rocket' ? .85 : .22);
      rumble.update(inp.gamepad, {
        throttle: flight.throttleActual, ab: flight.afterburner ? flight.abActual : 0,
        g: flight.gLoad, mach: flight.mach, stall: flight.stall, airbrake: flight.airbrake,
        firing: weapons.fireTime > 0, hit, health: combat.health,
      });
    } else if (started && !paused && crashTimer >= 0 && crashTimer < 1) {
      // let the crash / shoot-down impulse play out
      rumble.update(inp.gamepad, { throttle: 0, ab: 0, g: 1, mach: 0, stall: false, airbrake: 0, firing: false, hit: null });
    } else {
      rumble.stop();
    }
    jet.update(dt, flight);
    cockpitView.update(rig.mode === 1);
    rig.update(dt, input);
    camera.updateMatrixWorld();

    vapour.update(flight, dt, time, camera.position);

    if (!flight.crashed) damageTrail(effects, nozW.set(0, 0.4, 7).applyQuaternion(flight.quat).add(flight.pos), flight.vel, 1 - combat.health / 100, dt, combat.trail, combat.dying);
    effects.update(dt, camera.position);
    fires.update(dt, camera.position);
    // Dry exhaust thins as reheat lights. Sample by elapsed time so the
    // plume has the same density across different display refresh rates.
    if (!flight.crashed && dt > 0) {
      const soot = THREE.MathUtils.clamp(flight.core.throttleSmoothed * 1.3 - .3, 0, 1) * (1 - .8 * flight.abActual);
      const previousCarry = exhaustCarry;
      exhaustCarry += dt * 60;
      const samples = Math.floor(exhaustCarry);
      exhaustCarry -= samples;
      for (let i = 0; i < 2; i++) {
        nozW.set(i ? -0.68 : 0.68, 0, 9.6).applyQuaternion(flight.quat).add(flight.pos);
        if (haveNoz && soot > .08) for (let s = 0; s < samples; s++) {
          const p = lastNoz[i].clone().lerp(nozW, (1 + s - previousCarry) / (dt * 60));
          const v = 0.55 + Math.random() * 0.1;
          effects.smoke.add({ pos: p, vel: flight.vel.clone().multiplyScalar(0.25).add(new THREE.Vector3((Math.random()-0.5)*2, (Math.random()-0.5)*2, (Math.random()-0.5)*2)), drag: 3, buoy: 0.5, life: 2.2 + Math.random(), size0: 0.9, grow: 4.5, col: new THREE.Color(v, v, v * 1.02), a0: .14 * soot, windK: 0.3, fadeIn: 0.05 });
        }
        lastNoz[i].copy(nozW);
      }
      haveNoz = true;
    }
    terrain.update(camera.position, camera, flight.pos);
    clouds.update(camera.position);
    forest.update(camera.position);

    sun.position.copy(flight.pos).addScaledVector(sunDir, 150);
    sun.target.position.copy(flight.pos);

    screenT += dt;
    if (rig.mode === 1 && screenT > 0.1) { jet.updateScreens(flight); screenT = 0; }

    // ground proximity warning: predict 6 s ahead
    let pullUp = false;
    if (!flight.crashed && flight.vs < -5) {
      for (let s = 1; s <= 6; s++) {
        const px = flight.pos.x + flight.vel.x * s, pz = flight.pos.z + flight.vel.z * s, py = flight.pos.y + flight.vel.y * s;
        if (py < terrain.getHeight(px, pz) + 30) { pullUp = true; break; }
      }
    }

    screenState.update(dt, {gLoad: flight.pilotG, health: combat.health / 100, alive: !flight.crashed});
    screenState.sharpen = dynres.sharpen;
    post.render(time, screenState);
    hud.draw(dt, camera, flight, rig, rig.mode === 1 ? cockpitView : jet, { pullUp });
    if (started && !flight.crashed) {
      drawRadar(hud, flight, mp ? mp.meshes : patrols.aircraft, patrols.time, rig.mode === 1);
      drawWeaponHUD(hud, weapons, flares);
      aim.draw(hud, camera);
      if (mode !== 'free') drawCombatHUD(hud, combat, aiBandits ? patrols.threat : 0, banditsShoot ? patrolFire.incoming : Infinity, true);
      if (mp) mp.drawHUD(hud, camera, flight);
    }
    audio.update(flight, rig.mode === 1, pullUp, flight.crashed, time, camera, jet.group, mp ? mp.meshes : patrols.aircraft, rig.mode === 4);
    input.endFrame();
  }
  requestAnimationFrame(frame);

  let toastT;
  function toast(msg) {
    const el = $('toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 1400);
  }
  window.__game = { gfx, dynres, aim, weapons, mortal, flares, patrolFire, input, flight, rig, terrain, jet, renderer, scene, camera, patrols, combat, rumble };
}

// Optional high-detail model: drop assets/jet.glb (+ optional assets/jet.json {"rotationY":deg,"length":m,"offset":[x,y,z]}).
async function loadCustomModel(jet) {
  try {
    const head = await fetch('./assets/jet.glb', { method: 'HEAD' });
    if (!head.ok) return;
    status('Loading high-detail aircraft model');
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    let cfg = { rotationY: 0, length: 19, offset: [0, 0, 0] };
    try { const r = await fetch('./assets/jet.json'); if (r.ok) cfg = { ...cfg, ...(await r.json()) }; } catch {}
    const gltf = await new GLTFLoader().loadAsync('./assets/jet.glb');
    const m = gltf.scene;
    m.rotation.y = THREE.MathUtils.degToRad(cfg.rotationY);
    m.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m), size = box.getSize(new THREE.Vector3());
    const s = cfg.length / Math.max(size.x, size.y, size.z);
    m.scale.setScalar(s);
    m.updateMatrixWorld(true);
    const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
    m.position.sub(c).add(new THREE.Vector3(...cfg.offset));
    m.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; if (o.material) o.material.envMapIntensity = 0.7; } });
    jet.useCustomModel(m);
  } catch (e) { console.warn('Custom model not loaded:', e); }
}

async function start() {
  const q = new URLSearchParams(location.search);
  let cfg;
  if (q.has('play') || q.has('terrain')) {
    // Dev shortcut: ?play[&map=alps][&mode=free] (or the old ?terrain=alpine) skips the home screen.
    const s = loadSettings();
    const id = q.get('map') || (q.get('terrain') === 'alpine' ? 'alps' : s.map);
    const map = MAPS.find((m) => m.id === id && m.kind === 'map') || MAPS[0];
    cfg = { map, mode: q.get('mode') || s.mode, settings: s, sound: null };
  } else {
    cfg = await showHome();
  }
  showLoader(cfg);
  await boot(cfg);
}
start().catch((e) => {
  console.error(e);
  $('loader').classList.remove('ps-hidden');
  $('load-status').textContent = 'Error: ' + e.message;
});
