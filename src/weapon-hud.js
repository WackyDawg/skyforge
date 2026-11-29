// A compact stores readout in screen space. Readiness and inventory mirror
// the aircraft, so the overlay remains useful when the pilot turns away.
export function drawWeaponHUD(hud, weapons) {
  const g = hud.ctx;
  const scale = Math.min(1.15, Math.max(.74, hud.w / 1080));
  const firing = weapons.fireTime > 0;
  const rows = [
    ['CANNON', 'J', weapons.rounds, firing ? 'FIRING' : 'RDY', firing],
    ['BOMB', 'B', weapons.bombCount, weapons.releaseTime ? 'RELEASE' : 'RDY', weapons.releaseTime > 0],
  ];
  g.save();
  g.setTransform(hud.dpr, 0, 0, hud.dpr, 0, 0);
  g.translate(hud.w - 15 - 170 * scale, hud.h - 19 - 67 * scale);
  g.scale(scale, scale);
  g.fillStyle = 'rgba(10,18,22,.76)';
  g.fillRect(0, 0, 170, 67);
  g.strokeStyle = '#c3d6ce'; g.lineWidth = 1.5;
  g.beginPath();
  for (const [x, sign] of [[1,1],[169,-1]]) {
    g.moveTo(x + 9*sign, 1); g.lineTo(x, 1); g.lineTo(x, 66); g.lineTo(x + 9*sign, 66);
  }
  g.stroke();
  g.fillStyle = '#74847f'; g.fillRect(8, 33, 154, 1);
  rows.forEach(([name, key, count, ready, active], i) => {
    const y = 17 + 33*i;
    const ink = active ? '#ffe58b' : count ? '#eff7ef' : '#a1ada8';
    g.fillStyle = ink;
    g.beginPath();
    if (!i) {
      g.moveTo(8,y); g.lineTo(20,y); g.lineTo(23,y-3); g.lineTo(33,y-3);
      g.lineTo(33,y+3); g.lineTo(21,y+3); g.lineTo(19,y+1); g.lineTo(8,y+1);
    } else {
      g.moveTo(9,y); g.quadraticCurveTo(13,y-6,24,y-3); g.lineTo(31,y-6);
      g.lineTo(30,y); g.lineTo(31,y+6); g.lineTo(24,y+3); g.quadraticCurveTo(13,y+6,9,y);
    }
    g.closePath(); g.fill();
    g.textAlign = 'left'; g.textBaseline = 'middle';
    g.font = 'bold 12px Consolas, monospace'; g.fillText(name, 40, y-5);
    g.font = '10px Consolas, monospace'; g.fillStyle = active ? ink : '#b1c5bc';
    g.fillText(key + '  ' + (count || active ? ready : 'EMPTY'), 40, y+8);
    g.textAlign = 'right'; g.fillStyle = ink; g.font = 'bold 23px Consolas, monospace';
    g.fillText(String(count).padStart(i ? 2 : 3,'0'), 157, y+1);
  });
  g.restore();
}

// Airframe integrity, kill tally, hit flash and a guns-threat warning.
export function drawCombatHUD(hud, combat, threat) {
  const g = hud.ctx, w = hud.w, h = hud.h;
  g.save();
  g.setTransform(hud.dpr, 0, 0, hud.dpr, 0, 0);
  if (combat.flash > 0) {
    const a = Math.min(1, combat.flash / 0.35) * 0.55;
    const grd = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
    grd.addColorStop(0, 'rgba(255,40,20,0)');
    grd.addColorStop(1, `rgba(255,40,20,${a})`);
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  }
  const scale = Math.min(1.15, Math.max(.74, w / 1080));
  g.translate(w - 15 - 170 * scale, h - 19 - 67 * scale - 34 * scale);
  g.scale(scale, scale);
  g.fillStyle = 'rgba(10,18,22,.76)';
  g.fillRect(0, 0, 170, 28);
  const hp = Math.max(0, combat.health) / 100;
  g.fillStyle = hp > 0.5 ? '#9fe3b0' : hp > 0.25 ? '#ffd36b' : '#ff6a4d';
  g.fillRect(48, 9, 76 * hp, 10);
  g.strokeStyle = '#c3d6ce'; g.lineWidth = 1; g.strokeRect(48, 9, 76, 10);
  g.font = 'bold 11px Consolas, monospace'; g.textBaseline = 'middle';
  g.textAlign = 'left'; g.fillStyle = '#eff7ef'; g.fillText('HULL', 8, 14);
  g.textAlign = 'right'; g.fillText('K ' + combat.kills, 162, 14);
  g.restore();

  if (threat > 0.05) {
    g.save();
    g.setTransform(hud.dpr, 0, 0, hud.dpr, 0, 0);
    const blink = (performance.now() / 160 | 0) % 2;
    if (threat > 0.6 || blink) {
      g.font = 'bold 20px Consolas, monospace'; g.textAlign = 'center';
      g.fillStyle = threat > 0.6 ? '#ff5a3c' : '#ffd36b';
      g.fillText(threat > 0.6 ? 'GUNS!  BREAK!' : 'BANDIT CLOSING', w / 2, h * 0.24);
    }
    g.restore();
  }
}
