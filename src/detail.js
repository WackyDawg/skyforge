// Tiling detail texture (micro-normal + albedo noise) for terrain shading.

// ---------- Periodic value noise for tiling detail texture ----------
function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function pnoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const m = (a) => ((a % period) + period) % period;
  const a = hash2(m(xi), m(yi), seed), b = hash2(m(xi + 1), m(yi), seed);
  const c = hash2(m(xi), m(yi + 1), seed), d = hash2(m(xi + 1), m(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function pfbm(x, y, basePeriod, oct, seed, gain = 0.5) {
  let s = 0, a = 1, norm = 0, p = basePeriod, f = 1;
  for (let o = 0; o < oct; o++) { s += a * pnoise(x * f, y * f, p, seed + o * 17); norm += a; a *= gain; f *= 2; p *= 2; }
  return s / norm;
}

export function generateDetail(size = 512) {
  // RG: normal perturbation, B: albedo noise, A: macro variation noise
  const out = new Uint8Array(size * size * 4);
  const hf = new Float32Array(size * size);
  const base = 8; // lattice cells across the tile
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (i / size) * base, y = (j / size) * base;
    // rocky, slightly ridged micro height
    const r = 1 - Math.abs(pfbm(x, y, base, 6, 11) * 2 - 1);
    hf[j * size + i] = r * 0.6 + pfbm(x * 2, y * 2, base * 2, 5, 23) * 0.4;
  }
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const l = hf[j * size + ((i - 1 + size) % size)], r = hf[j * size + ((i + 1) % size)];
    const d = hf[((j - 1 + size) % size) * size + i], u = hf[((j + 1) % size) * size + i];
    const dx = (r - l) * 6, dy = (u - d) * 6;
    const k = (j * size + i) * 4;
    out[k] = Math.max(0, Math.min(255, 128 + dx * 127));
    out[k + 1] = Math.max(0, Math.min(255, 128 + dy * 127));
    const x = (i / size) * base, y = (j / size) * base;
    out[k + 2] = Math.floor(pfbm(x, y, base, 5, 41) * 255);
    out[k + 3] = Math.floor(pfbm(x * 0.5, y * 0.5, base / 2, 4, 57) * 255);
  }
  return out;
}

