import * as THREE from 'three';

const engineURL = new URL('../soundFX/freesound_community-jet-loop-01-32474.mp3', import.meta.url);
const flybyURL = new URL('../soundFX/jet-flyby.mp3', import.meta.url);
const cannonURL = new URL('../soundFX/dragon-studio-machine-gun-sfx-631486.mp3', import.meta.url);
const relative = new THREE.Vector3(), right = new THREE.Vector3();
// Crossfade two sustained sections once at decode time. After the fade the
// loop continues at the next sample of the intro, skipping MP3 end padding.
function prepareEngineLoop(buffer, source) {
  const rate = buffer.sampleRate;
  const fade = Math.round(.16 * rate);
  const head = Math.round(.25 * rate);
  const end = buffer.length - Math.round(.2 * rate);
  if (end <= head + 2 * fade) return;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < fade; i++) {
      const angle = .5 * Math.PI * i / (fade - 1);
      data[end - fade + i] = data[end - fade + i] * Math.cos(angle) + data[head + i] * Math.sin(angle);
    }
  }
  source.loopStart = (head + fade) / rate;
  source.loopEnd = end / rate;
}

export class JetAudio {
  constructor() { this.ctx = null; this.muted = false; this.passes = new Map(); }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : .7;
    this.cabin = ctx.createBiquadFilter();
    this.cabin.type = 'lowpass';
    this.cabin.frequency.value = 16000;
    this.cabin.Q.value = 0;
    this.master.connect(this.cabin).connect(ctx.destination);

    // The crash effect uses a short noise burst.
    const noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 4.5), ctx.sampleRate);
    const samples = noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < samples.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = .99765 * b0 + w * .099;
      b1 = .963 * b1 + w * .2965;
      b2 = .57 * b2 + w * 1.0526;
      samples[i] = (b0 + b1 + b2 + w * .1848) * .2;
    }
    this._noise = () => {
      const source = ctx.createBufferSource();
      source.buffer = noiseBuf;
      source.start(0, Math.random() * .2);
      return source;
    };

    // warning beeper
    this.beep = ctx.createOscillator(); this.beep.type = 'square'; this.beep.frequency.value = 1100;
    this.beepG = ctx.createGain(); this.beepG.gain.value = 0;
    this.beep.connect(this.beepG).connect(this.master); this.beep.start();
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(this.master);
    this.loadRecording(engineURL).then(buffer => {
      if (buffer) {
        this.engine = ctx.createBufferSource();
        prepareEngineLoop(buffer, this.engine);
        this.engine.buffer = buffer;
        this.engine.loop = true;
        this.engine.connect(this.engineGain);
        this.engine.start(0, this.engine.loopStart);
      } else {
        // Keep a subdued turbine tone if the recording cannot be decoded.
        this.turbine = ctx.createOscillator();
        this.turbine.type = 'triangle';
        this.turbine.frequency.value = 145;
        this.turbine.connect(this.engineGain);
        this.turbine.start();
      }
    });
    this.loadRecording(cannonURL).then(buffer => { this.cannonBuffer = buffer; });
    this.loadRecording(flybyURL).then(buffer => { this.flyby = buffer; });
  }

  async loadRecording(url) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw Error(String(res.status));
      return await this.ctx.decodeAudioData(await res.arrayBuffer());
    } catch (error) {
      console.warn('Aircraft recording unavailable', url.pathname, error);
      return null;
    }
  }

  setPaused(paused) {
    if (this.ctx) (paused ? this.ctx.suspend() : this.ctx.resume()).catch(console.warn);
  }

  // Arm each source while it is out of earshot. Trigger on approach, then
  // track its stereo bearing and distance throughout the recorded pass.
  trackPass(plane, camera, enabled) {
    let pass = this.passes.get(plane);
    if (!pass) {
      pass = { distance: 0, ready: true, voice: null };
      this.passes.set(plane, pass);
    }
    relative.subVectors(plane.position, camera.position);
    const distance = relative.length();
    if (!enabled || distance > 520) pass.ready = true;
    if (enabled && this.flyby && pass.ready && !pass.voice && distance < 380 && distance < pass.distance) {
      const source = this.ctx.createBufferSource(), pan = this.ctx.createStereoPanner(), gain = this.ctx.createGain();
      gain.gain.value = 0;
      source.buffer = this.flyby;
      source.connect(pan).connect(gain).connect(this.master);
      pass.voice = { source, pan, gain };
      source.onended = () => { source.disconnect(); pan.disconnect(); gain.disconnect(); pass.voice = null; };
      source.start();
      pass.ready = false;
    }
    if (pass.voice) {
      const now = this.ctx.currentTime;
      right.set(1,0,0).applyQuaternion(camera.quaternion);
      const bearing = relative.dot(right) / Math.max(1,distance);
      pass.voice.pan.pan.setTargetAtTime(bearing, now, .08);
      pass.voice.gain.gain.setTargetAtTime(enabled ? .85 / (1 + (distance/245)**2) : 0, now, .08);
    }
    pass.distance = distance;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .7, this.ctx.currentTime, .008);
    return this.muted;
  }

  update(f, cockpit, warn, crashed, time, camera, jet, patrols, flybyView) {
    if (this.ctx?.state !== 'running') return;
    const t = this.ctx.currentTime, s = (p, v) => p.setTargetAtTime(v, t, 0.08);
    const live = crashed ? 0 : 1;
    const thr = f.throttleActual, ab = f.abActual;
    const distance = camera.position.distanceTo(jet.position);
    const local = live / (1 + (distance / 180) ** 2);
    // Throttle and burner change the recording itself. Wind speed adds no
    // separate signal, so the engine remains the only steady flight sound.
    if (this.engine) {
      s(this.engine.playbackRate, .82 + .27 * thr + .075 * ab);
      s(this.engineGain.gain, local * (.27 + .36 * thr + .13 * ab));
    } else if (this.turbine) {
      s(this.turbine.frequency, 115 + 90 * thr + 25 * ab);
      s(this.engineGain.gain, local * (.075 + .045 * thr + .018 * ab));
    }
    this.trackPass(jet, camera, live && flybyView);
    for (const patrol of patrols) this.trackPass(patrol, camera, patrol.visible);
    s(this.cabin.frequency, cockpit ? 2100 : 11000);
    s(this.beepG.gain, warn && !crashed && (time % 0.5) < 0.25 ? 0.05 : 0);
  }

  cannon() {
    if (!this.cannonBuffer || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime;
    // The recording is a burst. Its final shot has an isolated report and
    // echo, so each round can follow the game's timing, including single taps.
    const offset = 1.11, duration = 1.15;
    const previous = this.cannonVoice;
    if (previous) {
      previous.gain.gain.cancelScheduledValues(now);
      previous.gain.gain.setTargetAtTime(0, now, .004);
      previous.source.stop(now + .02);
    }
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = this.cannonBuffer;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(.72, now + .003);
    gain.gain.setValueAtTime(.72, now + duration - .05);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    source.connect(gain).connect(this.master);
    this.cannonVoice = { source, gain };
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.cannonVoice?.source === source) this.cannonVoice = null;
    };
    source.start(now, offset, duration);
  }

  boom() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = this._noise();
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(60, t + 3);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1.8, t + .008); g.gain.exponentialRampToValueAtTime(0.001, t + 4);
    src.connect(f).connect(g).connect(this.master);
    src.stop(t + 4.2);
  }
}
