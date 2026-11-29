import * as THREE from 'three';

// Online dogfights through the relay in server.js. Each client flies its own
// jet and sends its state ~15 times a second; other jets are drawn slightly in
// the past and interpolated. The shooter decides hits on remote jets and
// tells the victim, who applies the damage and reports being shot down.
const SEND_HZ = 15, DELAY = 0.12;
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _p = new THREE.Vector3();
const forward = new THREE.Vector3(0, 0, -1);

export class Multiplayer {
  constructor(scene, fighterTemplate, { name, room, map }) {
    this.scene = scene;
    this.template = fighterTemplate;
    this.name = name;
    this.room = room;
    this.map = map;
    this.peers = new Map();   // id -> { name, mesh, snaps, alive, kills, glow }
    this.meshes = [];         // remote jets, for weapons / radar / audio
    this.myId = 0;
    this.kills = 0;
    this.feed = [];           // { text, t }
    this.status = 'connecting';
    this.onHit = null;        // (dmg, byId) => void
    this.sendT = 0;
    this.lastHitBy = 0;
    const tracer = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 1.2, .35), fog: false });
    const bolt = new THREE.SphereGeometry(1, 6, 4);
    this.shots = Array.from({ length: 48 }, () => {
      const m = new THREE.Mesh(bolt, tracer);
      m.scale.set(.55, .55, 14);
      m.visible = false;
      scene.add(m);
      return { mesh: m, vel: new THREE.Vector3(), life: 0 };
    });
    this.shotCursor = 0;
    this.connect();
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/mp?map=${encodeURIComponent(this.map)}&room=${encodeURIComponent(this.room)}`;
    let ws;
    try { ws = new WebSocket(url); } catch { this.status = 'offline'; return; }
    this.ws = ws;
    ws.onopen = () => { this.status = 'online'; this.send({ t: 'hello', name: this.name }); };
    ws.onclose = () => {
      this.status = 'offline';
      for (const id of [...this.peers.keys()]) this.removePeer(id);
      // try again in a few seconds (server restarted, wifi blip)
      clearTimeout(this._retry);
      this._retry = setTimeout(() => this.connect(), 4000);
    };
    ws.onerror = () => {};
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      this.receive(m);
    };
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  addPeer(id, name, kills = 0) {
    if (this.peers.has(id)) return this.peers.get(id);
    const mesh = this.template.clone(true);
    mesh.userData.remote = true;
    mesh.userData.peerId = id;
    mesh.visible = false;
    // afterburner glow so remote jets read from a distance
    const glow = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.6, .5), transparent: true, opacity: 0, depthWrite: false }));
    glow.position.set(0, 0, 9.8);
    glow.scale.set(1.3, 1, 3);
    mesh.add(glow);
    this.scene.add(mesh);
    const peer = { id, name, mesh, glow, snaps: [], alive: true, kills };
    this.peers.set(id, peer);
    this.meshes.push(mesh);
    return peer;
  }

  removePeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.scene.remove(p.mesh);
    this.meshes.splice(this.meshes.indexOf(p.mesh), 1);
    this.peers.delete(id);
  }

  pushFeed(text) {
    this.feed.unshift({ text, t: performance.now() });
    this.feed.length = Math.min(this.feed.length, 5);
  }

  nameOf(id) {
    if (id === this.myId) return this.name;
    return this.peers.get(id)?.name || 'Pilot';
  }

  receive(m) {
    const now = performance.now() / 1000;
    switch (m.t) {
      case 'welcome':
        this.myId = m.id;
        for (const p of m.peers) this.addPeer(p.id, p.name, p.kills);
        this.pushFeed(m.peers.length ? `Joined room ${m.room}` : `Room ${m.room}: waiting for other pilots`);
        break;
      case 'join':
        this.addPeer(m.id, m.name, m.kills);
        this.pushFeed(`${m.name} joined`);
        break;
      case 'leave': {
        const p = this.peers.get(m.id);
        if (p) this.pushFeed(`${p.name} left`);
        this.removePeer(m.id);
        break;
      }
      case 's': {
        const p = this.peers.get(m.id) || this.addPeer(m.id, 'Pilot');
        p.snaps.push({ t: now, p: m.p, q: m.q, v: m.v || [0, 0, 0], ab: m.ab || 0 });
        if (p.snaps.length > 12) p.snaps.shift();
        p.alive = !!m.a;
        break;
      }
      case 'shot': {
        const s = this.shots[this.shotCursor];
        this.shotCursor = (this.shotCursor + 1) % this.shots.length;
        s.mesh.position.fromArray(m.o);
        s.vel.fromArray(m.d);
        s.mesh.quaternion.setFromUnitVectors(forward, _v.copy(s.vel).normalize());
        s.mesh.visible = true;
        s.life = 2.2;
        break;
      }
      case 'hit':
        this.lastHitBy = m.by;
        this.onHit?.(m.dmg, m.by);
        break;
      case 'down': {
        if (m.by === this.myId) this.kills = m.kills;
        const killer = this.peers.get(m.by);
        if (killer) killer.kills = m.kills;
        const victim = m.id === this.myId ? 'You' : this.nameOf(m.id);
        this.pushFeed(m.by ? `${m.by === this.myId ? 'You' : this.nameOf(m.by)} shot down ${victim}` : `${victim} went down`);
        this.onDown?.(m);
        break;
      }
    }
  }

  // Local events -------------------------------------------------------------
  sendShot(origin, velocity) {
    this.send({ t: 'shot', o: origin.toArray().map((x) => +x.toFixed(1)), d: velocity.toArray().map((x) => +x.toFixed(1)) });
  }
  sendHit(mesh, dmg) {
    this.send({ t: 'hit', to: mesh.userData.peerId, dmg });
  }
  sendDown() {
    this.send({ t: 'down', by: this.lastHitBy || 0 });
    this.lastHitBy = 0;
  }

  update(dt, flight) {
    // send our state
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = 1 / SEND_HZ;
      this.send({
        t: 's',
        p: flight.pos.toArray().map((x) => +x.toFixed(2)),
        q: flight.quat.toArray().map((x) => +x.toFixed(4)),
        v: flight.vel.toArray().map((x) => +x.toFixed(1)),
        a: flight.crashed ? 0 : 1,
        ab: +flight.abActual.toFixed(2),
      });
    }
    // draw remote jets slightly in the past, interpolating between snapshots
    const now = performance.now() / 1000 - DELAY;
    for (const p of this.peers.values()) {
      const s = p.snaps;
      if (!s.length) { p.mesh.visible = false; continue; }
      let a = s[0], b = s[s.length - 1];
      for (let i = 0; i < s.length - 1; i++) if (s[i].t <= now && s[i + 1].t >= now) { a = s[i]; b = s[i + 1]; break; }
      if (now >= b.t) {
        // extrapolate a little past the newest state
        const k = Math.min(now - b.t, 0.5);
        p.mesh.position.fromArray(b.p).addScaledVector(_v.fromArray(b.v), k);
        p.mesh.quaternion.fromArray(b.q);
      } else {
        const k = THREE.MathUtils.clamp((now - a.t) / Math.max(b.t - a.t, 1e-3), 0, 1);
        p.mesh.position.fromArray(a.p).lerp(_p.fromArray(b.p), k);
        p.mesh.quaternion.fromArray(a.q).slerp(_q.fromArray(b.q), k);
      }
      p.mesh.visible = p.alive;
      p.glow.material.opacity = 0.15 + 0.85 * b.ab;
    }
    for (const sh of this.shots) {
      if (!sh.mesh.visible) continue;
      sh.mesh.position.addScaledVector(sh.vel, dt);
      sh.life -= dt;
      if (sh.life <= 0) sh.mesh.visible = false;
    }
  }

  // HUD: name tags over remote jets, scoreboard, kill feed --------------------
  drawHUD(hud, camera, flight) {
    const g = hud.ctx, w = hud.w, h = hud.h;
    g.save();
    g.setTransform(hud.dpr, 0, 0, hud.dpr, 0, 0);
    g.textAlign = 'center';
    for (const p of this.peers.values()) {
      if (!p.mesh.visible) continue;
      _v.copy(p.mesh.position).project(camera);
      if (_v.z > 1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) continue;
      const x = (_v.x * .5 + .5) * w, y = (-_v.y * .5 + .5) * h;
      const d = p.mesh.position.distanceTo(flight.pos);
      g.strokeStyle = 'rgba(255,110,90,.9)'; g.lineWidth = 1.5;
      g.strokeRect(x - 9, y - 9, 18, 18);
      g.font = '600 13px Inter, sans-serif'; g.fillStyle = '#ffd7cf';
      g.fillText(p.name, x, y - 16);
      g.font = '11px Consolas, monospace'; g.fillStyle = 'rgba(255,215,207,.8)';
      g.fillText((d / 1000).toFixed(1) + ' km', x, y + 24);
    }
    // scoreboard
    const rows = [{ name: this.name + ' (you)', kills: this.kills, me: true }, ...[...this.peers.values()].map((p) => ({ name: p.name, kills: p.kills }))]
      .sort((a, b) => b.kills - a.kills);
    const bx = w - 236, by = 18;
    g.textAlign = 'left';
    g.fillStyle = 'rgba(10,14,20,.66)';
    g.fillRect(bx, by, 218, 34 + rows.length * 22);
    g.font = '700 11px Inter, sans-serif'; g.fillStyle = 'rgba(255,255,255,.65)';
    const label = this.status === 'online' ? `ROOM ${this.room}` : this.status === 'connecting' ? 'CONNECTING…' : 'OFFLINE · RETRYING';
    g.fillText(label, bx + 12, by + 20);
    g.textAlign = 'right'; g.fillText('KILLS', bx + 206, by + 20);
    rows.forEach((r, i) => {
      const y = by + 42 + i * 22;
      g.font = (r.me ? '700 ' : '500 ') + '13px Inter, sans-serif';
      g.fillStyle = r.me ? '#ffffff' : 'rgba(255,255,255,.85)';
      g.textAlign = 'left'; g.fillText(r.name, bx + 12, y);
      g.textAlign = 'right'; g.fillText(String(r.kills), bx + 206, y);
    });
    // kill feed
    const t = performance.now();
    g.textAlign = 'right'; g.font = '600 13px Inter, sans-serif';
    this.feed.forEach((f, i) => {
      const age = (t - f.t) / 1000;
      if (age > 7) return;
      g.globalAlpha = Math.min(1, 7 - age);
      g.fillStyle = '#ffffff';
      g.fillText(f.text, w - 18, by + 60 + rows.length * 22 + i * 20);
    });
    g.restore();
  }
}
