import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { bakeFinish, finishes, finishSampler } from "../src/webgl3d_sandbox_kit/templates/core/kiln.js";
import { createProceduralMaterialBank } from "../src/webgl3d_sandbox_kit/templates/core/materials_proc.js";
import { packMaps } from "../examples/kiln/pack.js";
import { rgbError, summarize } from "../examples/kiln/metrics.js";

test("orbit error uses three channels per pixel and rejects inconsistent samples", () => {
  const a = Uint8Array.of(0, 0, 0, 0, 1, 2, 3, 255);
  const b = Uint8Array.of(3, 2, 1, 255, 1, 2, 3, 0);
  assert.equal(rgbError(a, b), 1);
  assert.equal(rgbError(b, a), 1);
  assert.throws(() => rgbError(a, b.slice(4)));
  assert.throws(() => rgbError(a.slice(1), b.slice(1)));
  assert.throws(() => rgbError(new Uint8Array(), new Uint8Array()));
});

test("orbit comparison requires all angles and keeps visual review separate", () => {
  const rows = Array.from({ length: 240 }, (_, index) => ({ index, 128: 22, 256: 21, 512: 20 }));
  assert.deepEqual(summarize(rows).candidates, [256, 512]);
  assert.equal(summarize(rows).needsVisualReview, true);
  assert.throws(() => summarize(rows.slice(0,239)));
  assert.throws(() => summarize(rows.toReversed()));
  rows[19][256] = 22;
  assert.deepEqual(summarize(rows).candidates, [512]);
  rows[19][128] = NaN;
  assert.throws(() => summarize(rows));
});

for (const { id } of finishes) {
  test(id + " repeats on both axes including outside the first tile", () => {
    const sample = finishSampler(id, 1337);
    for (let i = 0; i < 64; i++) {
      const u = (i + 0.5) / 64, v = (i * 5 + 0.25) / 64;
      assert.deepEqual(sample(u, v), sample(u - 3, v + 1));
      assert.deepEqual(sample(0, v), sample(1, v));
      assert.deepEqual(sample(u, 1), sample(u, 0));
    }
  });

  test(id + " reproduces all channels and changes with seed", () => {
    const a = bakeFinish(id, { size: 32, seed: 0 });
    const b = bakeFinish(id, { size: 32, seed: 0 });
    assert.deepEqual(a, b);
    assert.notDeepEqual(a.albedo, bakeFinish(id, { size: 32, seed: 1 }).albedo);
    assert.ok(new Set(a.roughness).size > 5);
    assert.ok(new Set(a.height).size > 32);
  });

  test(id + " normals follow wrapped height including at corners", () => {
    const { height, normal, scale, size } = bakeFinish(id, { size: 29, seed: 4294967295 });
    const at = (i, j) => height[((j + size) % size) * size + (i + size) % size] * scale / 65535;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const n = [at(i - 1, j) - at(i + 1, j), at(i, j - 1) - at(i, j + 1), 2 / size];
        const len = Math.hypot(...n);
        for (let c = 0; c < 3; c++) {
          const decoded = normal[(j * size + i) * 4 + c] / 127.5 - 1;
          assert.ok(Math.abs(decoded - n[c] / len) <= 1 / 255 + 1e-9);
        }
      }
    }
  });
}

test("reject invalid sizes, seeds and names before allocating", () => {
  for (const seed of [-1, NaN, 2.2, 4294967296, "7"]) assert.throws(() => finishSampler("ember", seed));
  for (const size of [0, 15, 16.1, Infinity, 1025]) assert.throws(() => bakeFinish("ember", { size }));
  assert.throws(() => bakeFinish("constructor"));
});

test("the material bank reuses, releases and rebuilds all three textures", () => {
  class Resource {
    constructor(options) { Object.assign(this, options); }
    dispose() { this.disposed = true; }
  }
  const three = { MeshStandardMaterial: Resource, DataTexture: class extends Resource {
    constructor(bytes) { super({ bytes }); }
  }, SRGBColorSpace: "srgb", NoColorSpace: "" };
  const bank = createProceduralMaterialBank(three, {}, { material_texture_size: 128 }, 17);
  const first = bank.getFinish("ember");
  assert.equal(bank.getFinish("ember"), first);
  assert.equal(first.map.colorSpace, "srgb");
  assert.equal(first.normalMap.colorSpace, "");
  assert.equal(first.roughness, 1);
  assert.equal(first.roughnessMap.bytes[1], bakeFinish("ember", { size: 128, seed: 17 }).roughness[0]);
  bank.dispose();
  for (const part of [first, first.map, first.normalMap, first.roughnessMap]) assert.ok(part.disposed);
  assert.notEqual(bank.getFinish("ember"), first);
});

test("ZIP payload preserves all texels, PNG row order, color tags and 16-bit height", async () => {
  const maps = bakeFinish("celadon", { size: 33, seed: 141 });
  const zip = Buffer.from(await packMaps(maps));
  const files = new Map();
  let p = 0;
  while (zip.readUInt32LE(p) === 0x04034b50) {
    const length = zip.readUInt32LE(p + 18);
    const start = p + 30 + zip.readUInt16LE(p + 26);
    files.set(zip.toString("utf8", p + 30, start), zip.subarray(start, start + length));
    p = start + length;
  }
  assert.equal(zip.readUInt32LE(p), 0x02014b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(files.size, 5);
  assert.equal(JSON.parse(files.get("recipe.json")).seed, 141);
  for (const name of ["height", "roughness", "albedo", "normal"]) {
    const png = files.get(name + ".png");
    const count = maps[name].length / (maps.size ** 2);
    const width = maps.size * count * maps[name].BYTES_PER_ELEMENT;
    assert.equal(png.readUInt32BE(16), maps.size);
    assert.equal(png[24], name === "height" ? 16 : 8);
    assert.equal(png[25], count === 4 ? 6 : 0);
    assert.equal(png.toString("ascii", 37, 41) === "sRGB", name === "albedo");
    const start = png.indexOf("IDAT") + 4;
    const raw = inflateSync(png.subarray(start, start + png.readUInt32BE(start - 8)));
    for (let y = 0; y < maps.size; y++) {
      const row = (width + 1) * (maps.size - y - 1);
      assert.equal(raw[row], 0);
      for (let x = 0; x < count * maps.size; x++) {
        const value = name === "height" ? raw.readUInt16BE(row + 1 + 2 * x) : raw[row + 1 + x];
        assert.equal(value, maps[name][y * maps.size * count + x]);
      }
    }
  }
});
