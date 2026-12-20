/**
 * Procedural CanvasTexture PBR material factory (albedo, roughness, bump).
 * Zero bundled external image assets.
 */

import { createSeededRng } from "./volume_gen.js";
import { bakeFinish, finishMaterial } from "./kiln.js";

function hexToRgb(hex) {
  const clean = String(hex || "#808080").replace("#", "");
  const num = parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function makeCanvas(size) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function buildSurfaceTextures(THREE, baseHex, patternKind, size, seed) {
  const rng = createSeededRng(seed);
  const rgb = hexToRgb(baseHex);

  const albedoCanvas = makeCanvas(size);
  const roughCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);

  const aCtx = albedoCanvas.getContext("2d");
  const rCtx = roughCanvas.getContext("2d");
  const bCtx = bumpCanvas.getContext("2d");

  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  const baseRough = patternKind === "alloy" ? 86 : patternKind === "ceramic" ? 132 : 196;
  const grainAmp = patternKind === "strata" ? 26 : patternKind === "ceramic" ? 14 : 18;

  for (let y = 0; y < size; y += 1) {
    const strataWave = Math.sin((y / size) * Math.PI * 10) * (patternKind === "strata" ? 14 : 3);
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const noise = (rng() - 0.5) * 2;
      const seamX = patternKind === "plate" && (x < 3 || x >= size - 3 || y < 3 || y >= size - 3) ? -28 : 0;
      const brush = patternKind === "alloy" ? Math.sin(y * 0.45) * 10 : 0;
      const delta = noise * grainAmp + strataWave + brush + seamX;

      aImg.data[idx] = clampByte(rgb.r + delta);
      aImg.data[idx + 1] = clampByte(rgb.g + delta);
      aImg.data[idx + 2] = clampByte(rgb.b + delta);
      aImg.data[idx + 3] = 255;

      const roughVal = clampByte(baseRough + noise * 28 - seamX * 0.6);
      rImg.data[idx] = roughVal;
      rImg.data[idx + 1] = roughVal;
      rImg.data[idx + 2] = roughVal;
      rImg.data[idx + 3] = 255;

      const bumpVal = clampByte(128 + delta * 1.9);
      bImg.data[idx] = bumpVal;
      bImg.data[idx + 1] = bumpVal;
      bImg.data[idx + 2] = bumpVal;
      bImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  if (patternKind === "plate") {
    aCtx.strokeStyle = "rgba(255,255,255,0.12)";
    aCtx.lineWidth = Math.max(1, Math.floor(size / 64));
    aCtx.strokeRect(4, 4, size - 8, size - 8);
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, roughnessMap, bumpMap };
}

export function createProceduralMaterialBank(THREE, palette, params, seed) {
  const size = Math.max(64, Math.floor(Number(params.material_texture_size ?? 256)));
  const cache = new Map();

  function getMaterial(key, baseHex, options = {}) {
    const cacheKey = `${key}:${baseHex}:${options.pattern || "grain"}:${size}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    const patternKind = options.pattern || "grain";
    const keySeed = seed + key.split("").reduce((acc, ch) => acc + ch.charCodeAt(0) * 31, 0);
    const textures = buildSurfaceTextures(THREE, baseHex, patternKind, size, keySeed);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.map,
      roughnessMap: textures.roughnessMap,
      bumpMap: textures.bumpMap,
      bumpScale: options.bumpScale ?? 0.03,
      roughness: options.roughness ?? 0.85,
      metalness: options.metalness ?? 0.08,
      emissive: options.emissive ? new THREE.Color(options.emissive) : new THREE.Color(0x000000),
      emissiveIntensity: options.emissiveIntensity ?? 0.0,
    });
    cache.set(cacheKey, mat);
    return mat;
  }

  return {
    getMaterial,
    getFinish(id) {
      const key = "kiln:" + id;
      if (!cache.has(key)) {
        const maps = bakeFinish(id, { seed, size });
        cache.set(key, finishMaterial(THREE, maps));
      }
      return cache.get(key);
    },
    cellMaterial(kind) {
      if (kind === 1) return getMaterial("bed", palette.bed || "#3f4652", { pattern: "strata", roughness: 0.94 });
      if (kind === 2) return getMaterial("slate", palette.slate || "#646e7d", { pattern: "strata", roughness: 0.86 });
      if (kind === 3) return getMaterial("loam", palette.loam || "#7e654e", { pattern: "grain", roughness: 0.95 });
      if (kind === 4) return getMaterial("cap", palette.cap || "#5a8f69", { pattern: "grain", roughness: 0.9 });
      if (kind === 5) return getMaterial("mineral", palette.mineral || "#d9a441", { pattern: "alloy", roughness: 0.42, metalness: 0.68 });
      if (kind === 6) return getMaterial("plinth", palette.ground_a || "#94a3b8", { pattern: "plate", roughness: 0.62, metalness: 0.18 });
      return getMaterial("accent", palette.accent_primary || "#38bdf8", {
        pattern: "ceramic",
        roughness: 0.3,
        metalness: 0.25,
        emissive: palette.accent_primary || "#38bdf8",
        emissiveIntensity: 0.55,
      });
    },
    dispose() {
      for (const mat of cache.values()) {
        if (mat.map) mat.map.dispose();
        if (mat.roughnessMap) mat.roughnessMap.dispose();
        if (mat.bumpMap) mat.bumpMap.dispose();
        if (mat.normalMap) mat.normalMap.dispose();
        mat.dispose();
      }
      cache.clear();
    },
  };
}
