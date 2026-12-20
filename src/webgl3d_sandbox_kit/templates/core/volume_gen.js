/**
 * Pure headless deterministic 3D volume, board, and specimen generator.
 * Zero Three.js or DOM dependencies.
 */

export const CELL_KINDS = Object.freeze({
  EMPTY: 0,
  BED: 1,
  SLATE: 2,
  LOAM: 3,
  CAP: 4,
  MINERAL: 5,
  PLINTH: 6,
  ACCENT: 7,
});

export const FACE_DIRS = Object.freeze([
  Object.freeze({ name: "px", dx: 1, dy: 0, dz: 0, shade: 0.92 }),
  Object.freeze({ name: "nx", dx: -1, dy: 0, dz: 0, shade: 0.86 }),
  Object.freeze({ name: "py", dx: 0, dy: 1, dz: 0, shade: 1.0 }),
  Object.freeze({ name: "ny", dx: 0, dy: -1, dz: 0, shade: 0.65 }),
  Object.freeze({ name: "pz", dx: 0, dy: 0, dz: 1, shade: 0.95 }),
  Object.freeze({ name: "nz", dx: 0, dy: 0, dz: -1, shade: 0.8 }),
]);

export function createSeededRng(seed) {
  let state = (Math.floor(Number(seed)) >>> 0) || 1;
  return function nextFloat() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashInt3(x, y, z, seed) {
  let h = Math.imul(x | 0, 374761393);
  h = (h + Math.imul(y | 0, 668265263)) | 0;
  h = (h + Math.imul(z | 0, 2147483647)) | 0;
  h = (h + Math.imul(seed | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

export function valueNoise2D(x, z, seed) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = smoothstep(x - xi);
  const zf = smoothstep(z - zi);

  const n00 = hashInt3(xi, 0, zi, seed);
  const n10 = hashInt3(xi + 1, 0, zi, seed);
  const n01 = hashInt3(xi, 0, zi + 1, seed);
  const n11 = hashInt3(xi + 1, 0, zi + 1, seed);

  const nx0 = n00 + (n10 - n00) * xf;
  const nx1 = n01 + (n11 - n01) * xf;
  return nx0 + (nx1 - nx0) * zf;
}

export function fbm2D(x, z, seed, octaves = 3) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    value += valueNoise2D(x * frequency, z * frequency, seed + i * 97) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.02;
  }
  return norm > 0 ? value / norm : 0;
}

export function cellKey(x, y, z) {
  return `${x},${y},${z}`;
}

export function parseCellKey(key) {
  const parts = key.split(",");
  return {
    x: Number(parts[0]),
    y: Number(parts[1]),
    z: Number(parts[2]),
  };
}

export function chunkCoordFor(coord, chunkSize) {
  return Math.floor(coord / chunkSize);
}

export function chunkKeyFor(x, y, z, chunkSize) {
  const cx = chunkCoordFor(x, chunkSize);
  const cy = chunkCoordFor(y, chunkSize);
  const cz = chunkCoordFor(z, chunkSize);
  return `${cx},${cy},${cz}`;
}

export function indexCellsByChunk(cells, chunkSize) {
  const chunks = new Map();
  for (const [key, kind] of cells.entries()) {
    if (!kind) continue;
    const { x, y, z } = parseCellKey(key);
    const ck = chunkKeyFor(x, y, z, chunkSize);
    if (!chunks.has(ck)) chunks.set(ck, []);
    chunks.get(ck).push({ x, y, z, kind });
  }
  return chunks;
}

export function collectExposedFaces(cells) {
  const faces = [];
  for (const [key, kind] of cells.entries()) {
    if (!kind) continue;
    const { x, y, z } = parseCellKey(key);
    for (const dir of FACE_DIRS) {
      const neighbor = cells.get(cellKey(x + dir.dx, y + dir.dy, z + dir.dz)) || 0;
      if (!neighbor) {
        faces.push({ x, y, z, kind, face: dir.name, shade: dir.shade });
      }
    }
  }
  return faces;
}

export function computeCellsChecksum(cells) {
  const sortedKeys = Array.from(cells.keys()).sort();
  let h1 = 2166136261 >>> 0;
  for (const key of sortedKeys) {
    const val = cells.get(key) || 0;
    const token = `${key}:${val};`;
    for (let i = 0; i < token.length; i += 1) {
      h1 ^= token.charCodeAt(i);
      h1 = Math.imul(h1, 16777619) >>> 0;
    }
  }
  return h1;
}

export function generateIsometricBoard(modeSpec, params, seed) {
  const gen = modeSpec.generation || {};
  const span = Math.floor(gen.board_span_cells ?? params.board_span_cells ?? 12);
  const cellSize = Number(gen.cell_size ?? params.voxel_cell_size ?? 1.0);
  const terraceLevels = Math.max(2, Math.floor(gen.terrace_levels ?? 4));
  const plinthCount = Math.max(1, Math.floor(gen.plinth_count ?? 5));
  const beaconCount = Math.max(1, Math.floor(gen.beacon_count ?? 4));
  const noiseScale = Number(gen.noise_scale ?? 0.24);
  const stepUnit = Number(gen.ramp_step_height ?? 0.45);
  const half = Math.floor(span / 2);
  const rng = createSeededRng(seed);

  const platforms = [];
  const cells = new Map();
  const markers = [];

  for (let gx = -half; gx < half; gx += 1) {
    for (let gz = -half; gz < half; gz += 1) {
      const dist = Math.hypot(gx + 0.5, gz + 0.5);
      const wave = fbm2D((gx + half) * noiseScale, (gz + half) * noiseScale, seed, 3);
      const level = Math.min(
        terraceLevels,
        Math.max(1, Math.round(1 + wave * (terraceLevels - 1) - dist / (span * 0.95)))
      );
      const height = Number((level * stepUnit).toFixed(4));
      const minX = gx * cellSize;
      const minZ = gz * cellSize;
      platforms.push({
        id: `tile_${gx}_${gz}`,
        min: { x: minX, y: 0, z: minZ },
        max: { x: minX + cellSize, y: height, z: minZ + cellSize },
        surfaceKind: (gx + gz) % 2 === 0 ? "ground_a" : "ground_b",
        level,
      });
    }
  }

  for (let i = 0; i < plinthCount; i += 1) {
    const px = Math.floor(rng() * (span - 4)) - half + 2;
    const pz = Math.floor(rng() * (span - 4)) - half + 2;
    const baseTile = platforms.find((p) => p.id === `tile_${px}_${pz}`);
    const baseY = baseTile ? baseTile.max.y : stepUnit;
    const extraH = stepUnit * (1 + Math.floor(rng() * 2));
    platforms.push({
      id: `plinth_${i}`,
      min: { x: px * cellSize + 0.1, y: baseY, z: pz * cellSize + 0.1 },
      max: { x: (px + 1) * cellSize - 0.1, y: Number((baseY + extraH).toFixed(4)), z: (pz + 1) * cellSize - 0.1 },
      surfaceKind: "plinth",
      level: terraceLevels + 1,
    });
  }

  for (let i = 0; i < beaconCount; i += 1) {
    const angle = (i / beaconCount) * Math.PI * 2 + rng() * 0.4;
    const radius = half * cellSize * (0.45 + rng() * 0.25);
    const bx = Math.round(Math.cos(angle) * radius);
    const bz = Math.round(Math.sin(angle) * radius);
    const clampedX = Math.max(-half, Math.min(half - 1, bx));
    const clampedZ = Math.max(-half, Math.min(half - 1, bz));
    const tile = platforms.find((p) => p.id === `tile_${clampedX}_${clampedZ}`);
    const y = tile ? tile.max.y : stepUnit;
    markers.push({
      id: `beacon_${i}`,
      x: (clampedX + 0.5) * cellSize,
      y: y + 0.55,
      z: (clampedZ + 0.5) * cellSize,
      active: i === 0,
    });
  }

  const centerTile = platforms.find((p) => p.id === "tile_0_0");
  const spawnY = centerTile ? centerTile.max.y : stepUnit;
  const worldHalf = half * cellSize;
  return {
    modeId: "isometric_board",
    seed,
    cellSize,
    chunkSize: Math.floor(params.chunk_size_cells ?? 16),
    cells,
    chunks: new Map(),
    platforms,
    markers,
    specimenParts: [],
    bounds: {
      min: { x: -worldHalf, y: 0, z: -worldHalf },
      max: { x: worldHalf, y: terraceLevels * stepUnit + 8, z: worldHalf },
    },
    spawn: { x: 0.5 * cellSize, y: spawnY + 0.02, z: 0.5 * cellSize },
  };
}

export function generateVoxelVolume(modeSpec, params, seed) {
  const gen = modeSpec.generation || {};
  const chunkSize = Math.floor(gen.chunk_size_cells ?? params.chunk_size_cells ?? 16);
  const halfExtent = Math.max(4, Math.floor(gen.volume_half_extent ?? 10));
  const baseHeight = Math.max(1, Math.floor(gen.base_height ?? 3));
  const amplitude = Math.max(2, Math.floor(gen.height_amplitude ?? 6));
  const noiseScale = Number(gen.noise_scale ?? 0.12);
  const archEnabled = Boolean(gen.arch_enabled ?? true);
  const mineralThreshold = Number(gen.mineral_threshold ?? 0.78);
  const maxHeight = Math.floor(params.volume_max_height ?? 18);
  const cellSize = Number(params.voxel_cell_size ?? 1.0);
  const cells = new Map();

  for (let x = -halfExtent; x < halfExtent; x += 1) {
    for (let z = -halfExtent; z < halfExtent; z += 1) {
      const n = fbm2D((x + 64) * noiseScale, (z + 64) * noiseScale, seed, 3);
      const radial = Math.hypot(x, z) / (halfExtent * 1.4);
      const height = Math.min(
        maxHeight - 2,
        Math.max(1, Math.round(baseHeight + n * amplitude - radial * 1.6))
      );
      for (let y = 0; y < height; y += 1) {
        let kind = CELL_KINDS.SLATE;
        if (y === 0) {
          kind = CELL_KINDS.BED;
        } else if (y === height - 1) {
          kind = CELL_KINDS.CAP;
        } else if (y >= height - 2) {
          kind = CELL_KINDS.LOAM;
        } else if (hashInt3(x, y, z, seed + 313) > mineralThreshold) {
          kind = CELL_KINDS.MINERAL;
        }
        cells.set(cellKey(x, y, z), kind);
      }
    }
  }

  if (archEnabled) {
    const archSpan = Math.min(halfExtent - 2, 5);
    const archBaseY = baseHeight + 3;
    for (let x = -archSpan; x <= archSpan; x += 1) {
      const norm = x / archSpan;
      const archY = Math.round(archBaseY + (1 - norm * norm) * 4);
      cells.set(cellKey(x, archY, 0), CELL_KINDS.PLINTH);
      cells.set(cellKey(x, archY, -1), CELL_KINDS.SLATE);
      if (Math.abs(x) === archSpan) {
        for (let py = baseHeight; py < archY; py += 1) {
          cells.set(cellKey(x, py, 0), CELL_KINDS.SLATE);
          cells.set(cellKey(x, py, -1), CELL_KINDS.SLATE);
        }
      }
    }
    cells.set(cellKey(0, archBaseY + 5, 0), CELL_KINDS.ACCENT);
  }

  let spawnY = baseHeight;
  for (let y = maxHeight; y >= 0; y -= 1) {
    if (cells.get(cellKey(0, y, 2))) {
      spawnY = y + 1;
      break;
    }
  }

  const markers = [
    { id: "origin_beacon", x: 0.5 * cellSize, y: (baseHeight + 8.5) * cellSize, z: 0.5 * cellSize, active: true },
  ];

  const chunks = indexCellsByChunk(cells, chunkSize);
  const worldHalf = halfExtent * cellSize;
  return {
    modeId: "voxel_volume",
    seed,
    cellSize,
    chunkSize,
    cells,
    chunks,
    platforms: [],
    markers,
    specimenParts: [],
    bounds: {
      min: { x: -worldHalf, y: 0, z: -worldHalf },
      max: { x: worldHalf, y: maxHeight * cellSize, z: worldHalf },
    },
    spawn: { x: 0.5 * cellSize, y: spawnY * cellSize + 0.02, z: 2.5 * cellSize },
  };
}

export function generateOrbitInspect(modeSpec, params, seed) {
  const gen = modeSpec.generation || {};
  const rng = createSeededRng(seed);
  const stageRadius = Number(gen.stage_radius ?? 6.5);
  const pedestalHeight = Number(gen.pedestal_height ?? 0.65);
  const specimenRings = Math.max(1, Math.floor(gen.specimen_rings ?? 2));
  const nodeCount = Math.max(3, Math.floor(gen.node_count ?? 8));

  const platforms = [
    {
      id: "stage_disc",
      min: { x: -stageRadius, y: -0.25, z: -stageRadius },
      max: { x: stageRadius, y: 0, z: stageRadius },
      surfaceKind: "stage_floor",
      level: 0,
    },
    {
      id: "pedestal_core",
      min: { x: -1.4, y: 0, z: -1.4 },
      max: { x: 1.4, y: pedestalHeight, z: 1.4 },
      surfaceKind: "plinth",
      level: 1,
    },
  ];

  const specimenParts = [
    {
      id: "core_octahedron",
      kind: "octahedron",
      pos: { x: 0, y: pedestalHeight + 1.45, z: 0 },
      scale: { x: 0.72, y: 0.72, z: 0.72 },
      spinRate: 0.45 + rng() * 0.25,
      colorKey: "accent_primary",
    },
  ];

  for (let r = 0; r < specimenRings; r += 1) {
    specimenParts.push({
      id: `gimbal_ring_${r}`,
      kind: "torus",
      pos: { x: 0, y: pedestalHeight + 1.45, z: 0 },
      radius: 1.15 + r * 0.42,
      tube: 0.065,
      tiltX: r === 0 ? 0.45 : -0.7,
      tiltZ: r === 0 ? 0.25 : 0.6,
      spinRate: (r % 2 === 0 ? 1 : -1) * (0.35 + r * 0.15),
      colorKey: r % 2 === 0 ? "alloy" : "accent_secondary",
    });
  }

  const markers = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const angle = (i / nodeCount) * Math.PI * 2;
    const radius = 2.6 + (i % 2) * 0.65;
    markers.push({
      id: `calib_node_${i}`,
      x: Math.cos(angle) * radius,
      y: pedestalHeight + 1.2 + Math.sin(angle * 2) * 0.35,
      z: Math.sin(angle) * radius,
      active: i % 2 === 0,
    });
  }

  return {
    modeId: "orbit_inspect",
    seed,
    cellSize: Number(params.voxel_cell_size ?? 1.0),
    chunkSize: Math.floor(params.chunk_size_cells ?? 16),
    cells: new Map(),
    chunks: new Map(),
    platforms,
    markers,
    specimenParts,
    bounds: {
      min: { x: -stageRadius, y: 0, z: -stageRadius },
      max: { x: stageRadius, y: 6.5, z: stageRadius },
    },
    spawn: { x: 0, y: pedestalHeight + 0.02, z: 0 },
  };
}

export function generateModeVolume(modeSpec, params, seed) {
  const modeId = modeSpec.mode_id;
  if (modeId === "isometric_board") return generateIsometricBoard(modeSpec, params, seed);
  if (modeId === "orbit_inspect") return generateOrbitInspect(modeSpec, params, seed);
  return generateVoxelVolume(modeSpec, params, seed);
}
