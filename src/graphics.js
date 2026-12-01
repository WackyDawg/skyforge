// Graphics quality presets, picked automatically from the GPU, plus dynamic
// resolution that keeps the frame rate up on integrated graphics (for
// example the Intel UHD Graphics in a Core i3-1315U with 8 GB of RAM).

export const PRESETS = {
  low: {
    label: 'Low',
    pixelRatio: 1,          // cap on devicePixelRatio
    scale: [0.55, 0.85],    // dynamic resolution range (fraction of pixelRatio)
    msaa: 0,
    bloom: false,
    shadowMap: 1024, softShadows: false,
    lod: 3.2,               // terrain detail: patch subdivision distance factor
    clouds: 0.5,            // fraction of cloud banks
    trees: 0.45,            // fraction of trees
  },
  medium: {
    label: 'Medium',
    pixelRatio: 1,
    scale: [0.7, 1],
    msaa: 2,
    bloom: true,
    shadowMap: 2048, softShadows: false,
    lod: 3.8,
    clouds: 0.75,
    trees: 0.7,
  },
  // HD: full native screen resolution (up to 2x on high-DPI screens) with
  // every effect on. Resolution only dips (with sharpening) if the frame
  // rate falls under ~30 fps.
  high: {
    label: 'HD',
    pixelRatio: 2,
    scale: [0.8, 1],
    target: 1 / 30,
    msaa: 4,
    bloom: true,
    shadowMap: 2048, softShadows: true,
    lod: 4.5,
    clouds: 1,
    trees: 1,
  },
  // Ultra HD: renders at least 1080 lines even in a small window
  // (supersampled), sharper shadows, longer terrain detail, denser forests.
  ultra: {
    label: 'Ultra HD',
    pixelRatio: 2,
    minLines: 1080,
    scale: [0.7, 1],
    target: 1 / 30,
    msaa: 4,
    bloom: true,
    shadowMap: 4096, softShadows: true,
    lod: 5.5,
    clouds: 1,
    trees: 1.3,
  },
};

// Native screen pixels, capped; Ultra also guarantees a minimum line count.
export function basePixelRatio(gfx) {
  const native = Math.min(devicePixelRatio, gfx.pixelRatio);
  const lines = gfx.minLines ? gfx.minLines / Math.max(1, innerHeight) : 0;
  return Math.min(gfx.pixelRatio, Math.max(native, lines));
}

export function gpuName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return String(name || '');
  } catch { return ''; }
}

// Integrated Intel UHD / HD graphics, software renderers, or little memory
// get Low; Iris Xe, Arc and other integrated GPUs get Medium; the rest High.
export function detectTier(name = gpuName()) {
  const n = name.toLowerCase();
  const mem = navigator.deviceMemory || 8;
  const cores = navigator.hardwareConcurrency || 4;
  if (/swiftshader|llvmpipe|software|basic render/.test(n)) return 'low';
  if (mem <= 4) return 'low';
  if (/intel/.test(n)) {
    return /iris|arc/.test(n) ? 'medium' : 'low';  // UHD / HD Graphics: low
  }
  if (/mali|adreno|powervr|apple gpu|vega \d|radeon\(tm\) graphics|radeon graphics/.test(n)) return 'medium';
  if (mem <= 8 && cores <= 4) return 'medium';
  return 'high';
}

export function resolveGraphics(setting = 'auto') {
  const forced = new URLSearchParams(location.search).get('gfx');
  const choice = PRESETS[forced] ? forced : setting;
  const gpu = gpuName();
  const tier = PRESETS[choice] ? choice : detectTier(gpu);
  return { tier, auto: !PRESETS[choice], gpu, ...PRESETS[tier] };
}

// Lowers the render resolution when frames are slow and raises it again when
// there is headroom. Aims for 30+ fps on Low/Medium, ~55 fps on High.
export class DynamicResolution {
  constructor(gfx, apply) {
    this.gfx = gfx;
    this.apply = apply;
    this.scale = gfx.scale[1];
    this.avg = 1 / 60;
    this.timer = 0;
    this.target = gfx.target ?? 1 / 32;
    this.fps = 60;
  }
  get pixelRatio() { return basePixelRatio(this.gfx) * this.scale; }
  // Sharpening restores crispness, stronger when rendering below native.
  get sharpen() { return Math.min(0.9, 0.18 + 1.2 * (1 - this.scale)); }
  update(rawDt) {
    if (!(rawDt > 0) || rawDt > 0.5) return;       // tab switch / stall
    this.avg += (rawDt - this.avg) * 0.05;
    this.fps = 1 / this.avg;
    this.timer += rawDt;
    if (this.timer < 1.5) return;
    this.timer = 0;
    const [lo, hi] = this.gfx.scale;
    let s = this.scale;
    if (this.avg > this.target * 1.12) s = Math.max(lo, s * 0.88);
    else if (this.avg < this.target * 0.7) s = Math.min(hi, s * 1.06);
    if (Math.abs(s - this.scale) > 0.01) { this.scale = s; this.apply(this.pixelRatio); }
  }
}
