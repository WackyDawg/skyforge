// Direct DualShock 4 output over WebHID. Chrome's Gamepad vibrationActuator
// reports success for a Bluetooth DS4 on Windows but the pad ignores it, so
// we write the controller's own output report instead:
//   Bluetooth: report 0x11, 77 data bytes, CRC32 over [0xA2, 0x11, data[0..72]]
//   USB:       report 0x05, 31 data bytes
// The DS4 holds the last motor / light-bar state until told otherwise.

const SONY = 0x054c;
const T = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = T[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

export class DS4Hid {
  constructor() {
    this.dev = null;
    this.bt = false;
    this.busy = false;
    this.pending = null;
    this.last = null;
    this.lastT = 0;
    this.buf = new Uint8Array(77);
    this.crcIn = new Uint8Array(75);
    this.usb = new Uint8Array(31);
    if (navigator.hid) navigator.hid.addEventListener('disconnect', (e) => { if (e.device === this.dev) this.dev = null; });
  }

  get supported() { return !!navigator.hid; }
  get connected() { return !!this.dev && this.dev.opened; }

  // Reuse a controller the user already granted to this site (no prompt).
  async auto() {
    if (!navigator.hid) return false;
    try {
      const devs = await navigator.hid.getDevices();
      const d = devs.find((x) => x.vendorId === SONY);
      return d ? this.use(d) : false;
    } catch { return false; }
  }

  // Must be called from a click / key press: shows Chrome's device chooser.
  async request() {
    if (!navigator.hid) return false;
    try {
      const [d] = await navigator.hid.requestDevice({ filters: [{ vendorId: SONY }] });
      return d ? this.use(d) : false;
    } catch { return false; }
  }

  async use(d) {
    try {
      if (!d.opened) await d.open();
      const outs = d.collections.flatMap((c) => c.outputReports.map((o) => o.reportId));
      this.bt = outs.includes(0x11);
      this.dev = d;
      this.last = null;
      return true;
    } catch { return false; }
  }

  // strong/weak 0..1, rgb 0..255. Rate-limited; the newest request wins.
  set(strong, weak, r = 0, g = 0, b = 40) {
    if (!this.connected) return;
    const s = Math.round(Math.min(1, Math.max(0, strong)) * 255);
    const w = Math.round(Math.min(1, Math.max(0, weak)) * 255);
    const now = performance.now(), L = this.last;
    const same = L && Math.abs(L[0] - s) < 8 && Math.abs(L[1] - w) < 8 &&
      Math.abs(L[2] - r) < 10 && Math.abs(L[3] - g) < 10 && Math.abs(L[4] - b) < 10;
    if (same && now - this.lastT < 1000) return;          // keep-alive once a second
    if (!same && now - this.lastT < 30 && !(s === 0 && w === 0)) { this.pending = [s, w, r, g, b]; return; }
    this.write([s, w, r | 0, g | 0, b | 0]);
  }

  flush() {
    if (this.pending && performance.now() - this.lastT >= 30) { const p = this.pending; this.pending = null; this.write(p); }
  }

  async write(v) {
    if (this.busy) { this.pending = v; return; }
    this.busy = true;
    this.last = v;
    this.lastT = performance.now();
    const [s, w, r, g, b] = v;
    try {
      if (this.bt) {
        const d = this.buf;
        d.fill(0);
        d[0] = 0xC0; d[2] = 0x07;           // HID+CRC flags; enable motors, light bar, flash
        d[5] = w; d[6] = s; d[7] = r; d[8] = g; d[9] = b;
        const c = this.crcIn;
        c[0] = 0xA2; c[1] = 0x11; c.set(d.subarray(0, 73), 2);
        const crc = crc32(c);
        d[73] = crc & 255; d[74] = (crc >>> 8) & 255; d[75] = (crc >>> 16) & 255; d[76] = (crc >>> 24) & 255;
        await this.dev.sendReport(0x11, d);
      } else {
        const u = this.usb;
        u.fill(0);
        u[0] = 0x07; u[3] = w; u[4] = s; u[5] = r; u[6] = g; u[7] = b;
        await this.dev.sendReport(0x05, u);
      }
    } catch { /* pad went away mid-write */ }
    this.busy = false;
    if (this.pending) { const p = this.pending; this.pending = null; this.write(p); }
  }
}
