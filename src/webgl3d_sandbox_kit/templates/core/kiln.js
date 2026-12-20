/**
 * Six ceramic finishes. UVs wrap every unit, with row zero at the bottom.
 * Albedo is sRGB. Height, roughness and tangent normals are linear data.
 * The sampler and baker run without Three.js, a DOM or a random stream.
 */
const tau = Math.PI * 2;
const fract = x => x - Math.floor(x);
const unit = x => Math.max(0, Math.min(1, x));
const byte = x => Math.round(255 * unit(x));
const mix = (a, b, t) => a + t * (b - a);
const blend = (a, b, t) => a.map((c, i) => mix(c, b[i], unit(t)));
const tint = (color, light) => color.map(c => c * light);

function ramp(lo, hi, x) {
  const t = unit((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}

function hash(x, y, seed) {
  let n = Math.imul(x, 0x189af991) ^ Math.imul(y, 0x6c8e9cf5) ^ seed;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise(u, v, nx, ny, seed) {
  const x = fract(u) * nx, y = fract(v) * ny;
  const i = Math.floor(x), j = Math.floor(y);
  const sx = ramp(0, 1, x - i);
  const nextI = (i + 1) % nx, nextJ = (j + 1) % ny;
  const bottom = mix(hash(i, j, seed), hash(nextI, j, seed), sx);
  const top = mix(hash(i, nextJ, seed), hash(nextI, nextJ, seed), sx);
  return mix(bottom, top, ramp(0, 1, y - j));
}

// Keep neighboring sites in the query's coordinate frame. Only their
// identities wrap. This keeps a fracture continuous across the UV boundary.
function cells(u, v, count, seed) {
  const x = fract(u) * count, y = fract(v) * count;
  const ix = Math.floor(x), iy = Math.floor(y);
  let first = Infinity, second = Infinity, key = 0;
  for (let j = iy - 1; j <= iy + 1; j++) {
    for (let i = ix - 1; i <= ix + 1; i++) {
      const a = (i + count) % count, b = (j + count) % count;
      const dx = x - i - 0.18 - 0.64 * hash(a, b, seed);
      const dy = y - j - 0.18 - 0.64 * hash(a, b, seed ^ 71);
      const distance = dx * dx + dy * dy;
      if (distance < first) {
        second = first;
        first = distance;
        key = hash(a, b, seed ^ 109);
      } else {
        second = Math.min(distance, second);
      }
    }
  }
  return { gap: Math.sqrt(second) - Math.sqrt(first), radius: Math.sqrt(first), key };
}

// A fan is drawn from the frontmost overlapping row. The narrow outlines
// and the ochre center share the same mask in pigment and glaze.
function cobalt(u, v, seed, grain) {
  const x = 4 * u + 0.03 * grain;
  const y = 12 * v + 0.04 * Math.sin(tau * (2 * u + seed * 0.001));
  const row = Math.floor(y);
  let radius, variation;
  for (let j = row - 2; j <= row; j++) {
    const dx = fract(x + j * 0.5) - 0.5;
    radius = Math.hypot(dx, (y - j) * 0.25) / 0.54;
    const col = (Math.floor(x + j * 0.5) + 8) % 4;
    variation = hash(col, (j + 24) % 12, seed);
    if (radius <= 1) break;
  }
  const rim = 1 - ramp(0.018, 0.052, Math.abs(radius - 1));
  const stripes = 1 - ramp(0.013, 0.035, Math.abs(fract(radius * 4 + 0.5) - 0.5) / 4);
  const line = Math.max(rim, stripes * (1 - ramp(0.8, 0.85, radius)));
  const dot = 1 - ramp(0.117, 0.151, radius);
  const blue = blend([10, 38, 85], [33, 93, 153], variation);
  const color = blend(blend(blue, [234, 235, 217], line), [225, 152, 61], dot);
  return [color, 0.26 + 0.11 * line, 0.47 + 0.17 * line + 0.13 * dot];
}

function celadon(u, v, seed, grain) {
  const warp = noise(u, v, 7, 9, seed ^ 55) - 0.5;
  const { gap, key } = cells(u + 0.026 * warp, v + 0.012 * warp, 9, seed);
  const crack = 1 - ramp(0.006, 0.045, gap);
  const pool = 1 - ramp(0, 0.23, gap);
  const green = blend([73, 143, 133], [191, 221, 185], key * 0.5 + 0.32 + 0.23 * grain);
  return [blend(green, [16, 73, 74], 0.27 * pool + 0.61 * crack),
    0.22 + 0.13 * crack, 0.55 - 0.09 * pool - 0.14 * crack];
}

function ember(u, v, seed) {
  const run = noise(u, v, 14, 2, seed);
  const slip = noise(u, v, 33, 5, seed ^ 77);
  const iron = noise(u, v, 57, 61, seed ^ 31);
  const dip = ramp(-0.25, 0.08, Math.cos(tau * v) + 0.71 * run + 0.28 * slip - 0.61);
  const orange = blend([123, 42, 19], [246, 151, 75], 0.71 * run + 0.29 * slip);
  const glaze = blend(orange, [61, 27, 25], dip * (0.78 + 0.21 * slip));
  const fleck = ramp(0.79, 0.94, iron);
  return [blend(glaze, [42, 20, 18], fleck), 0.68 - 0.45 * dip, 0.42 + 0.15 * dip - 0.17 * fleck];
}

function flint(u, v, seed) {
  const ripple = noise(u, v, 6, 5, seed) - 0.5;
  const flute = (0.5 + 0.5 * Math.cos(tau * (16 * u + 0.08 * ripple))) ** 0.55;
  const inlay = 1 - ramp(0.006, 0.013, Math.abs(fract(v * 2 + 0.02 * ripple) - 0.5));
  const body = blend([18, 19, 21], [72, 76, 78], flute * 0.66 + 0.29 * ripple);
  return [blend(body, [203, 156, 85], inlay), 0.52 - 0.24 * flute - 0.14 * inlay,
    0.18 + 0.64 * flute + 0.05 * inlay];
}

function strata(u, v, seed) {
  const phase = v + 0.123 * noise(u, v, 3, 4, seed) + 0.035 * noise(u, v, 7, 8, seed ^ 3);
  const band = Math.cos(tau * (5 * phase + 0.076 * Math.sin(tau * 3 * u)));
  const fine = Math.cos(tau * 31 * phase);
  const clay = blend([173, 79, 51], [244, 202, 151], ramp(-1, 0.64, band));
  const color = blend(clay, [252, 239, 211], ramp(0.05, 0.24, band + 0.2 * fine));
  return [color, 0.43 - 0.14 * band, 0.5 + 0.09 * band + 0.021 * fine];
}

const chips = [[36, 88, 84], [214, 103, 69], [234, 174, 74], [46, 57, 74], [247, 241, 213]];
function mosaic(u, v, seed) {
  const { gap, key, radius } = cells(u, v, 12, seed);
  const edge = Math.min(gap, 0.28 + 0.28 * key - radius);
  const chip = ramp(0.047, 0.095, edge);
  const color = blend([223, 213, 189], chips[Math.floor(key * chips.length)], chip);
  return [color, 0.63 - 0.36 * chip, 0.37 + 0.2 * chip];
}

const families = [
  ["cobalt", "Cobalt fans", "Porcelain", 0.012, cobalt],
  ["ember", "Ember dip", "Stoneware", 0.017, ember],
  ["celadon", "Sea glass", "Crackle glaze", 0.012, celadon],
  ["flint", "Black reed", "Fluted clay", 0.025, flint],
  ["strata", "Painted dunes", "Marbled slip", 0.013, strata],
  ["mosaic", "Orchard", "Terrazzo", 0.016, mosaic],
];

export const finishes = Object.freeze(families.map(([id, name, type, scale]) =>
  Object.freeze({ id, name, type, scale })));

export function finishSampler(id, seed = 42) {
  const family = families.find(row => row[0] === id);
  if (!family) throw new RangeError("Unknown finish");
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError("Expected an unsigned 32-bit seed");
  }
  const paint = family[4];
  return (u, v) => {
    u = fract(u);
    v = fract(v);
    const grain = noise(u, v, 94, 91, seed ^ 917) - 0.5;
    const [rgb, roughness, height] = paint(u, v, seed, grain);
    const color = tint(rgb, 1 + 0.16 * grain);
    return { color, roughness: unit(roughness + 0.09 * grain), height: unit(height + 0.032 * grain) };
  };
}

/** Each tile covers a unit square. Positive green points along increasing V. */
export function bakeFinish(id, { size = 256, seed = 42 } = {}) {
  if (!Number.isInteger(size) || size < 16 || size > 1024) {
    throw new RangeError("Expected an integer width from 16 to 1024");
  }
  const sample = finishSampler(id, seed);
  const { scale } = finishes.find(item => item.id === id);
  const pixels = size * size;
  const albedo = new Uint8Array(pixels * 4);
  const normal = new Uint8Array(pixels * 4);
  const height = new Uint16Array(pixels);
  const roughness = new Uint8Array(pixels);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = x + size * y;
      const point = sample((x + 0.5) / size, (y + 0.5) / size);
      for (let c = 0; c < 3; c++) albedo[4 * i + c] = byte(point.color[c] / 255);
      albedo[4 * i + 3] = 255;
      height[i] = Math.round(point.height * 65535);
      roughness[i] = byte(point.roughness);
    }
  }
  const factor = scale * size / (2 * 65535);
  for (let y = 0; y < size; y++) {
    const above = ((y + 1) % size) * size;
    const below = ((y + size - 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = height[y * size + (x + size - 1) % size] - height[y * size + (x + 1) % size];
      const dy = height[below + x] - height[above + x];
      const length = Math.hypot(dx * factor, dy * factor, 1);
      normal[4 * i] = byte(0.5 + dx * factor / (2 * length));
      normal[4 * i + 1] = byte(0.5 + dy * factor / (2 * length));
      normal[4 * i + 2] = byte(0.5 + 0.5 / length);
      normal[4 * i + 3] = 255;
    }
  }
  return { id, size, seed, scale, albedo, roughness, height, normal };
}

/** Three.js reads the green component of an absolute roughness map. */
export function finishMaterial(THREE, maps) {
  function texture(bytes, colorSpace) {
    const tex = new THREE.DataTexture(bytes, maps.size, maps.size, THREE.RGBAFormat);
    tex.colorSpace = colorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }
  const gray = new Uint8Array(maps.roughness.length * 4);
  for (let i = 0; i < maps.roughness.length; i++) {
    gray.fill(maps.roughness[i], i * 4, i * 4 + 3);
    gray[i * 4 + 3] = 255;
  }
  return new THREE.MeshStandardMaterial({
    map: texture(maps.albedo, THREE.SRGBColorSpace),
    roughnessMap: texture(gray, THREE.NoColorSpace),
    normalMap: texture(maps.normal, THREE.NoColorSpace),
    metalness: 0,
    roughness: 1,
  });
}
