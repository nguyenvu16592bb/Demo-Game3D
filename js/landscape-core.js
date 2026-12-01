// landscape-core.js — pure landscape generation for Landscape Studio.
// No DOM / THREE / Node APIs: runs under plain Node AND in the browser.
// Terrain = value-noise fBm heightfield on a regular grid; trees are placed
// deterministically from the same seed (slope + height filter), so the same
// (preset, seed, size) always builds the same landscape.
//
// Honest limits (also stated in the UI):
// - Procedural heightfield only: no real-world heightmap import, no erosion
//   simulation, no texture painting. Colours are per-vertex by height/slope.
// - Trees are low-poly cones+cylinders, not scanned assets.
export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 2D value noise with smooth interpolation, deterministic from (ix, iz, seed).
function hash2(ix, iz, seed) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 974634211) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967296) * 2 - 1; // [-1, 1]
}
function smooth(t) { return t * t * (3 - 2 * t); }
export function valueNoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = smooth(x - ix), fz = smooth(z - iz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz);
}
export function fbm(x, z, seed, octaves = 4) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(x * freq, z * freq, seed + o * 101);
    norm += amp; amp *= 0.5; freq *= 2.03;
  }
  return sum / norm; // roughly [-1, 1]
}

export const PRESETS = {
  plain:   { label: 'Đồng bằng', heightScale: 3,  baseFreq: 0.012, octaves: 3, waterLevel: 0.4, treeDensity: 0.35, roughness: 0.4 },
  hills:   { label: 'Đồi',      heightScale: 9,  baseFreq: 0.020, octaves: 4, waterLevel: 0.6, treeDensity: 0.55, roughness: 0.6 },
  mountain:{ label: 'Núi',     heightScale: 26, baseFreq: 0.016, octaves: 5, waterLevel: 0.2, treeDensity: 0.30, roughness: 0.9 },
  island:  { label: 'Đảo',     heightScale: 12, baseFreq: 0.022, octaves: 4, waterLevel: 1.6, treeDensity: 0.45, roughness: 0.6 },
  canyon:  { label: 'Hẻm núi', heightScale: 18, baseFreq: 0.030, octaves: 4, waterLevel: 0.0, treeDensity: 0.15, roughness: 0.8 },
};
export const PRESET_IDS = Object.keys(PRESETS);
export const DEFAULT_PARAMS = {
  preset: 'hills', seed: 20261130, size: 96, worldSize: 120,
  heightScale: 9, waterLevel: 0.6, treeDensity: 0.55, treeCount: 120,
  snowLine: 0.75, sandLine: 0.12,
};
export function presetParams(id) {
  const p = PRESETS[id] || PRESETS.hills;
  return { ...DEFAULT_PARAMS, preset: id, heightScale: p.heightScale, waterLevel: p.waterLevel, treeDensity: p.treeDensity };
}

// Height at grid vertex (i, j) for a size x size grid (size+1 verts per side).
export function heightAtGrid(i, j, size, params) {
  const p = params;
  const x = (i / size - 0.5) * p.worldSize;
  const z = (j / size - 0.5) * p.worldSize;
  let h = fbm(x * (p.baseFreq ?? 0.02), z * (p.baseFreq ?? 0.02), p.seed, p.octaves ?? 4);
  // Island falloff: radial mask pulls the rim below the water.
  if (p.preset === 'island') {
    const d = Math.sqrt(x * x + z * z) / (p.worldSize * 0.5);
    h = h * (1 - smooth(Math.min(1, Math.max(0, (d - 0.45) / 0.55)))) - d * d * 0.9;
  }
  // Canyon: carve a channel along z ~ 0 with ridged noise.
  if (p.preset === 'canyon') {
    const d = Math.abs(z) / (p.worldSize * 0.5);
    h = h + (1 - Math.min(1, d * 2.2)) * -0.9 + Math.abs(h) * 0.4;
  }
  return h * p.heightScale;
}

// Bilinear height at arbitrary world (x, z) — used by tree placement + tests.
export function heightAtWorld(x, z, heights, size, worldSize) {
  const gx = ((x / worldSize) + 0.5) * size;
  const gz = ((z / worldSize) + 0.5) * size;
  const i0 = Math.max(0, Math.min(size - 1, Math.floor(gx)));
  const j0 = Math.max(0, Math.min(size - 1, Math.floor(gz)));
  const fx = Math.max(0, Math.min(1, gx - i0));
  const fz = Math.max(0, Math.min(1, gz - j0));
  const at = (i, j) => heights[j * (size + 1) + i];
  return at(i0, j0) * (1 - fx) * (1 - fz) + at(i0 + 1, j0) * fx * (1 - fz)
    + at(i0, j0 + 1) * (1 - fx) * fz + at(i0 + 1, j0 + 1) * fx * fz;
}

// Generate the full heightfield. Returns { heights, min, max, mean, size }.
// onRow(i) is called after each grid row so the app can paint real progress.
export function generateHeightfield(params, onRow = null) {
  const size = Math.max(8, Math.floor(params.size || 96));
  const p = { baseFreq: 0.02, octaves: 4, ...params, size };
  const n = size + 1;
  const heights = new Float32Array(n * n);
  let min = Infinity, max = -Infinity, sum = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const h = heightAtGrid(i, j, size, p);
      heights[j * n + i] = h;
      if (h < min) min = h;
      if (h > max) max = h;
      sum += h;
    }
    if (onRow) onRow(j + 1, n);
  }
  return { heights, size, min, max, mean: sum / (n * n) };
}

// Vertex colour by height/slope: sand near water, grass, rock, snow on top.
// Returns Float32Array RGB per vertex (0..1).
export function colorize(heights, size, params, stats) {
  const n = size + 1;
  const colors = new Float32Array(n * n * 3);
  const range = Math.max(1e-6, (stats.max - stats.min));
  const water = params.waterLevel;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const idx = j * n + i;
      const h = heights[idx];
      const t = (h - stats.min) / range; // 0..1 relative height
      // slope from neighbours (0 flat .. 1 steep)
      const hx = heights[j * n + Math.min(size, i + 1)] - heights[j * n + Math.max(0, i - 1)];
      const hz = heights[Math.min(size, j + 1) * n + i] - heights[Math.max(0, j - 1) * n + i];
      const slope = Math.min(1, Math.sqrt(hx * hx + hz * hz) / (params.heightScale * 0.9 + 1e-6));
      let r, g, b;
      if (h <= water + 0.35) { r = 0.76; g = 0.70; b = 0.45; }            // sand
      else if (t > (params.snowLine ?? 0.75) && slope < 0.55) { r = 0.95; g = 0.95; b = 0.97; } // snow
      else if (slope > 0.5) { r = 0.45; g = 0.42; b = 0.40; }            // rock
      else { const v = 0.85 + 0.3 * valueNoise(i * 0.3, j * 0.3, params.seed); r = 0.23 * v; g = 0.48 * v; b = 0.20 * v; } // grass
      colors[idx * 3] = r; colors[idx * 3 + 1] = g; colors[idx * 3 + 2] = b;
    }
  }
  return colors;
}

// Build indexed triangle geometry arrays from a heightfield.
export function buildTerrainGeometry(heights, size, worldSize) {
  const n = size + 1;
  const positions = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const idx = j * n + i;
      positions[idx * 3] = (i / size - 0.5) * worldSize;
      positions[idx * 3 + 1] = heights[idx];
      positions[idx * 3 + 2] = (j / size - 0.5) * worldSize;
    }
  }
  const indices = new Uint32Array(size * size * 6);
  let k = 0;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  return { positions, indices, triangles: size * size * 2, vertices: n * n };
}

// Deterministic tree placement: rejection sampling on slope/height/water.
export function placeTrees(heights, size, params) {
  const rnd = mulberry32((params.seed ^ 0x9e3779b9) >>> 0);
  const want = Math.max(0, Math.round(params.treeCount * (params.treeDensity ?? 0.5)));
  const trees = [];
  let tries = 0;
  const maxTries = want * 30 + 200;
  while (trees.length < want && tries++ < maxTries) {
    const x = (rnd() - 0.5) * params.worldSize * 0.92;
    const z = (rnd() - 0.5) * params.worldSize * 0.92;
    const h = heightAtWorld(x, z, heights, size, params.worldSize);
    if (h <= params.waterLevel + 0.4) continue; // not in water/sand
    const hx = heightAtWorld(x + 1.5, z, heights, size, params.worldSize) - heightAtWorld(x - 1.5, z, heights, size, params.worldSize);
    const hz = heightAtWorld(x, z + 1.5, heights, size, params.worldSize) - heightAtWorld(x, z - 1.5, heights, size, params.worldSize);
    if (Math.sqrt(hx * hx + hz * hz) / 3 > 1.6) continue; // too steep
    const s = 0.7 + rnd() * 0.9;
    trees.push({ x, z, y: h, scale: s, rot: rnd() * Math.PI * 2 });
  }
  return trees;
}

export function formatBytes(n) {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
