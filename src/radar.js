const RANGE = 10000; // Horizontal range in game metres.
const TURN = Math.PI * 2;
const INK = '#a7c6c7';

function circle(ctx, radius) {
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TURN);
}

export function drawRadar(hud, flight, aircraft, time, cockpit = false) {
  const g = hud.ctx;
  const radius = Math.max(32, Math.min(82, hud.w * 0.092, hud.h * 0.147));
  const inset = hud.w < 640 ? 9 : 24;
  const cx = inset + radius + 10;
  const cy = cockpit ? hud.h - inset - radius - 18 : inset + radius + 24;
  const heading = flight.headingDeg * Math.PI / 180;
  const cos = Math.cos(heading), sin = Math.sin(heading);
  const sweep = (time * 1.7) % TURN;
  let count = 0;

  g.save();
  g.setTransform(hud.dpr, 0, 0, hud.dpr, 0, 0);
  g.translate(cx, cy);
  g.lineWidth = 1;
  g.fillStyle = 'rgba(5,19,25,.85)';
  circle(g, radius);
  g.fill();
  g.save();
  g.clip();

  // Heading-up scope. The moving sweep brightens echoes as it passes.
  g.fillStyle = 'rgba(91,221,186,.10)';
  g.beginPath();
  g.moveTo(0, 0);
  g.arc(0, 0, radius, sweep - 0.58, sweep);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(132,209,195,.24)';
  circle(g, radius * .5); g.stroke();
  g.beginPath();
  g.moveTo(-radius, 0); g.lineTo(radius, 0);
  g.moveTo(0, -radius); g.lineTo(0, radius);
  g.stroke();
  g.strokeStyle = 'rgba(114,249,208,.7)';
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(radius * Math.cos(sweep), radius * Math.sin(sweep));
  g.stroke();

  for (const mesh of aircraft) {
    if (!mesh.visible) continue;
    const dx = mesh.position.x - flight.pos.x, dz = mesh.position.z - flight.pos.z;
    if (dx * dx + dz * dz > RANGE * RANGE) continue;
    count++;
    const x = (dx * cos + dz * sin) * radius / RANGE;
    const y = (dz * cos - dx * sin) * radius / RANGE;
    const age = (sweep - Math.atan2(y, x) + TURN) % TURN;
    const size = radius < 47 ? 3 : 4;
    g.fillStyle = '#ff9079';
    g.globalAlpha = .77 + .23 * Math.exp(-age * 2);
    g.beginPath();
    g.moveTo(x, y - size); g.lineTo(x + size, y);
    g.lineTo(x, y + size); g.lineTo(x - size, y);
    g.closePath(); g.fill();
  }
  g.restore();

  g.strokeStyle = 'rgba(166,224,218,.76)';
  circle(g, radius); g.stroke();
  g.beginPath();
  for (let j = 0; j < 24; j++) {
    const a = j * TURN / 24 - heading;
    const inner = radius - (j % 6 === 0 ? 6 : 2.5);
    g.moveTo(inner * Math.cos(a), inner * Math.sin(a));
    g.lineTo(radius * Math.cos(a), radius * Math.sin(a));
  }
  g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold 10px Consolas, monospace'; g.fillStyle = '#b9e9df';
  g.fillText('N', -sin * (radius - 11), -cos * (radius - 11));
  g.fillStyle = '#e5fffa';
  g.beginPath();
  g.moveTo(0, -5.5); g.lineTo(4.5, 4.5); g.lineTo(0, 2); g.lineTo(-4.5, 4.5);
  g.closePath(); g.fill();

  g.fillStyle = 'rgba(5,19,25,.88)';
  g.fillRect(-radius - 4, -radius - 20, 2 * radius + 8, 16);
  g.font = 'bold 10px Consolas, monospace';
  g.textAlign = 'left'; g.fillStyle = INK;
  g.fillText('RADAR', -radius, -radius - 11);
  g.textAlign = 'right'; g.fillStyle = '#e2f5ef';
  g.fillText('10 KM', radius, -radius - 11);
  g.textAlign = 'center';
  g.fillStyle = 'rgba(5,19,25,.88)';
  g.fillRect(-39, radius + 3, 78, 15);
  g.fillStyle = count ? '#ffab94' : INK;
  g.fillText(count + (count === 1 ? ' HOSTILE' : ' HOSTILES'), 0, radius + 11);
  g.restore();
}
