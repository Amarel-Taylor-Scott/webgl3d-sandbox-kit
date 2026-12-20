import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  computeOrthoFrustum,
  createCameraRig,
  updateCameraRig,
} from "../src/webgl3d_sandbox_kit/templates/core/camera_rig.js";
import {
  aabbIntersects,
  raycastVoxel,
  resolveHorizontalAxis,
  resolveVerticalAxis,
} from "../src/webgl3d_sandbox_kit/templates/core/collision3d.js";
import {
  advanceToFrame,
  computeStateHash,
  createEmptyInput,
} from "../src/webgl3d_sandbox_kit/templates/core/kernel3d.js";
import {
  cellKey,
  collectExposedFaces,
  generateModeVolume,
  indexCellsByChunk,
} from "../src/webgl3d_sandbox_kit/templates/core/volume_gen.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const grid = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "config", "spatial_3d_grid.json"), "utf-8")
);
const params = Object.fromEntries(
  Object.entries(grid.parameters).map(([k, spec]) => [k, spec.active])
);

function loadMode(modeId) {
  return JSON.parse(
    fs.readFileSync(
      path.join(repoRoot, "src", "webgl3d_sandbox_kit", "templates", "modes", `${modeId}.json`),
      "utf-8"
    )
  );
}

const MODE_IDS = ["isometric_board", "voxel_volume", "orbit_inspect"];

function makeInputTape(frame) {
  const input = createEmptyInput();
  if (frame >= 5 && frame < 45) input.moveForward = 1;
  if (frame >= 20 && frame < 60) input.moveRight = 0.5;
  if (frame === 15) input.jump = true;
  if (frame >= 30 && frame < 50) input.orbitRight = true;
  if (frame === 35) input.breakCell = true;
  if (frame === 42) input.placeCell = true;
  return input;
}

test("seeded volume, board, and specimen generation is deterministic with chunk and face culling", () => {
  for (const modeId of MODE_IDS) {
    const spec = loadMode(modeId);
    const wA = generateModeVolume(spec, params, 42071);
    const wB = generateModeVolume(spec, params, 42071);
    assert.equal(wA.platforms.length, wB.platforms.length);
    assert.equal(wA.cells.size, wB.cells.size);
    assert.equal(wA.markers.length, wB.markers.length);
    assert.deepEqual(wA.spawn, wB.spawn);
  }

  const voxelWorld = generateModeVolume(loadMode("voxel_volume"), params, 42071);
  assert.ok(voxelWorld.cells.size > 500, "voxel volume should populate cells");
  const chunks = indexCellsByChunk(voxelWorld.cells, params.chunk_size_cells);
  assert.ok(chunks.size >= 4, "voxel volume should span multiple chunks");
  const faces = collectExposedFaces(voxelWorld.cells);
  assert.ok(faces.length > 0 && faces.length < voxelWorld.cells.size * 6, "interior faces must be culled");
});

test("AABB intersection, voxel collision, step-height auto-climb, and ray-voxel DDA behave accurately", () => {
  assert.equal(
    aabbIntersects(
      { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
      { min: { x: 0.5, y: 0.5, z: 0.5 }, max: { x: 1.5, y: 1.5, z: 1.5 } }
    ),
    true
  );
  assert.equal(
    aabbIntersects(
      { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
      { min: { x: 2, y: 0, z: 0 }, max: { x: 3, y: 1, z: 1 } }
    ),
    false
  );

  const stepWorld = {
    cellSize: 1.0,
    cells: new Map(),
    platforms: [
      { id: "floor", min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 0, z: 5 } },
      { id: "low_step", min: { x: 1, y: 0, z: -1 }, max: { x: 2, y: 0.4, z: 1 } },
      { id: "tall_wall", min: { x: -2, y: 0, z: -1 }, max: { x: -1, y: 2.0, z: 1 } },
    ],
    bounds: { min: { x: -5, y: 0, z: -5 }, max: { x: 5, y: 10, z: 5 } },
  };

  const actorStep = { pos: { x: 0.6, y: 0, z: 0 }, vel: { x: 2, y: 0, z: 0 }, grounded: true };
  const stepRes = resolveHorizontalAxis(actorStep, 0.25, "x", stepWorld, params);
  assert.equal(stepRes.stepped, true, "actor should auto-climb obstacles within step_height");
  assert.ok(actorStep.pos.y >= 0.4, "actor y should rise onto low step");

  const actorWall = { pos: { x: -0.6, y: 0, z: 0 }, vel: { x: -2, y: 0, z: 0 }, grounded: true };
  const wallRes = resolveHorizontalAxis(actorWall, -0.3, "x", stepWorld, params);
  assert.equal(wallRes.hit, true, "tall wall should block actor");
  assert.equal(actorWall.vel.x, 0, "blocked axis velocity should zero out");

  const actorFall = { pos: { x: 0, y: 0.1, z: 0 }, vel: { x: 0, y: -4, z: 0 }, grounded: false };
  const landRes = resolveVerticalAxis(actorFall, -0.3, stepWorld, params);
  assert.equal(landRes.grounded, true);
  assert.equal(actorFall.pos.y, 0);

  const voxelCells = new Map([[cellKey(3, 1, 0), 2]]);
  const hit = raycastVoxel({ x: 0.5, y: 1.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, voxelCells, 1.0, 10);
  assert.ok(hit !== null, "ray should hit voxel cell");
  assert.deepEqual(hit.cell, { x: 3, y: 1, z: 0 });
  assert.deepEqual(hit.adjacent, { x: 2, y: 1, z: 0 });
  assert.deepEqual(hit.normal, { x: -1, y: 0, z: 0 });
});

test("camera rig clamps pitch, distance, zoom, FOV, and computes orthographic frustum", () => {
  const isoSpec = loadMode("isometric_board");
  const rig = createCameraRig(isoSpec, params);
  updateCameraRig(
    rig,
    { yawDeltaDeg: 540, pitchDeltaDeg: 999, zoomDelta: 99 },
    1 / 60,
    params
  );
  assert.equal(rig.pitchDeg, params.camera_max_pitch_deg);
  assert.equal(rig.zoom, params.ortho_max_zoom);
  assert.equal(rig.distance, params.camera_min_distance);
  assert.ok(rig.yawDeg > -180 && rig.yawDeg <= 180);

  updateCameraRig(rig, { pitchDeltaDeg: -999, zoomDelta: -99 }, 1 / 60, params);
  assert.equal(rig.pitchDeg, params.camera_min_pitch_deg);
  assert.equal(rig.zoom, params.ortho_min_zoom);
  assert.equal(rig.distance, params.camera_max_distance);

  const frustum = computeOrthoFrustum(rig, 16 / 9);
  assert.ok(frustum.right > frustum.left);
  assert.ok(frustum.top > frustum.bottom);
  assert.ok(frustum.far > frustum.near);
});

test("identical seed and input tape produce identical state hash across all 3 modes", () => {
  for (const modeId of MODE_IDS) {
    const spec = loadMode(modeId);
    const runA = advanceToFrame(spec, params, 42071, 90, makeInputTape);
    const runB = advanceToFrame(spec, params, 42071, 90, makeInputTape);
    const hashA = computeStateHash(runA);
    const hashB = computeStateHash(runB);
    assert.equal(hashA, hashB, `${modeId}: identical seed+inputs must match state hash`);

    const runOtherSeed = advanceToFrame(spec, params, 99991, 90, makeInputTape);
    assert.notEqual(
      hashA,
      computeStateHash(runOtherSeed),
      `${modeId}: different seed must diverge state hash`
    );

    const runIdle = advanceToFrame(spec, params, 42071, 90, null);
    if (modeId !== "orbit_inspect") {
      assert.notEqual(
        hashA,
        computeStateHash(runIdle),
        `${modeId}: different input tape must diverge state hash`
      );
    } else {
      assert.notEqual(
        hashA,
        computeStateHash(runIdle),
        "orbit_inspect: orbit input must diverge camera state hash"
      );
    }
  }
});
