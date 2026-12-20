/**
 * Pure headless fixed-timestep 3D simulation kernel.
 * Zero Three.js or DOM dependencies.
 */

import {
  clampActorToBounds,
  raycastVoxel,
  resolveHorizontalAxis,
  resolveVerticalAxis,
} from "./collision3d.js";
import { computeForwardXZ, createCameraRig, updateCameraRig } from "./camera_rig.js";
import { CELL_KINDS, cellKey, computeCellsChecksum, generateModeVolume, indexCellsByChunk } from "./volume_gen.js";

function quantize(value, scale = 1000) {
  return Math.round(Number(value) * scale);
}

function fnv1aUpdate(hash, text) {
  let h = hash >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function createEmptyInput() {
  return {
    moveForward: 0,
    moveRight: 0,
    jump: false,
    orbitLeft: false,
    orbitRight: false,
    yawDeltaDeg: 0,
    pitchDeltaDeg: 0,
    zoomDelta: 0,
    breakCell: false,
    placeCell: false,
    toggleAutoRotate: false,
  };
}

export function createSimulation(modeSpec, params, seed) {
  const numericSeed = Math.floor(Number(seed ?? params.default_seed));
  const world = generateModeVolume(modeSpec, params, numericSeed);
  const camera = createCameraRig(modeSpec, params);
  const actor = {
    pos: { x: world.spawn.x, y: world.spawn.y, z: world.spawn.z },
    vel: { x: 0, y: 0, z: 0 },
    facingYawDeg: camera.yawDeg,
    grounded: true,
    coyoteTimer: 0,
    lastStepped: false,
  };

  return {
    modeSpec,
    params,
    seed: numericSeed,
    modeId: modeSpec.mode_id,
    frame: 0,
    elapsedSec: 0,
    fixedDt: 1 / Math.max(1, Number(params.fixed_timestep_hz ?? 60)),
    accumulatorSec: 0,
    world,
    camera,
    actor,
    editCount: 0,
    lastEvent: "init",
    worldDirty: true,
    specimenAngle: 0,
  };
}

export function applyCellAction(state, actionKind) {
  if (state.modeId !== "voxel_volume" || !state.world.cells) return false;
  const eye = {
    x: state.actor.pos.x,
    y: state.actor.pos.y + Number(state.params.actor_height) * 0.85,
    z: state.actor.pos.z,
  };
  const fwd = computeForwardXZ(state.actor.facingYawDeg);
  const dir = { x: fwd.forwardX, y: -0.22, z: fwd.forwardZ };
  const hit = raycastVoxel(
    eye,
    dir,
    state.world.cells,
    state.world.cellSize,
    Number(state.params.ray_max_distance ?? 24)
  );
  if (!hit) return false;

  if (actionKind === "break") {
    state.world.cells.delete(cellKey(hit.cell.x, hit.cell.y, hit.cell.z));
    state.world.chunks = indexCellsByChunk(state.world.cells, state.world.chunkSize);
    state.editCount += 1;
    state.worldDirty = true;
    state.lastEvent = "cell_removed";
    return true;
  }
  if (actionKind === "place") {
    const target = hit.adjacent;
    if (target.y >= 0 && target.y < Number(state.params.volume_max_height)) {
      state.world.cells.set(cellKey(target.x, target.y, target.z), CELL_KINDS.PLINTH);
      state.world.chunks = indexCellsByChunk(state.world.cells, state.world.chunkSize);
      state.editCount += 1;
      state.worldDirty = true;
      state.lastEvent = "cell_placed";
      return true;
    }
  }
  return false;
}

export function stepSimulationFixed(state, rawInput = null) {
  const input = Object.assign(createEmptyInput(), rawInput || {});
  const dt = state.fixedDt;
  const p = state.params;

  state.lastEvent = "tick";
  state.actor.lastStepped = false;

  if (state.modeId === "orbit_inspect") {
    const spinRate = Number(state.modeSpec.generation?.auto_rotate_speed ?? 0.25);
    state.specimenAngle += spinRate * dt;
    updateCameraRig(state.camera, input, dt, p, null);
  } else {
    const basis = computeForwardXZ(state.camera.yawDeg);
    let wishX = basis.forwardX * Number(input.moveForward) + basis.rightX * Number(input.moveRight);
    let wishZ = basis.forwardZ * Number(input.moveForward) + basis.rightZ * Number(input.moveRight);
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1e-6) {
      wishX /= wishLen;
      wishZ /= wishLen;
      state.actor.facingYawDeg = Math.atan2(-wishX, -wishZ) * (180 / Math.PI);
    }

    const maxSpeed = Number(p.actor_move_speed);
    const accel = state.actor.grounded ? Number(p.actor_ground_accel) : Number(p.actor_air_accel);
    const drag = state.actor.grounded ? Number(p.actor_drag) : Number(p.actor_drag) * 0.15;

    const speed = Math.hypot(state.actor.vel.x, state.actor.vel.z);
    if (speed > 0) {
      const drop = speed * drag * dt;
      const factor = Math.max(0, speed - drop) / speed;
      state.actor.vel.x *= factor;
      state.actor.vel.z *= factor;
    }

    if (wishLen > 1e-6) {
      state.actor.vel.x += wishX * accel * dt;
      state.actor.vel.z += wishZ * accel * dt;
      const newSpeed = Math.hypot(state.actor.vel.x, state.actor.vel.z);
      if (newSpeed > maxSpeed) {
        const cap = maxSpeed / newSpeed;
        state.actor.vel.x *= cap;
        state.actor.vel.z *= cap;
      }
    }

    if (state.actor.grounded) {
      state.actor.coyoteTimer = Number(p.coyote_time_sec);
    } else {
      state.actor.coyoteTimer = Math.max(0, state.actor.coyoteTimer - dt);
    }

    if (input.jump && state.actor.coyoteTimer > 0) {
      state.actor.vel.y = Number(p.actor_jump_velocity);
      state.actor.grounded = false;
      state.actor.coyoteTimer = 0;
      state.lastEvent = "jump";
    }

    state.actor.vel.y -= Number(p.gravity_mps2) * dt;

    const rx = resolveHorizontalAxis(state.actor, state.actor.vel.x * dt, "x", state.world, p);
    const rz = resolveHorizontalAxis(state.actor, state.actor.vel.z * dt, "z", state.world, p);
    state.actor.lastStepped = rx.stepped || rz.stepped;

    const ry = resolveVerticalAxis(state.actor, state.actor.vel.y * dt, state.world, p);
    const wasAir = !state.actor.grounded;
    state.actor.grounded = ry.grounded;
    if (wasAir && ry.grounded && state.lastEvent === "tick") {
      state.lastEvent = "land";
    }

    clampActorToBounds(state.actor, state.world, p);

    if (input.breakCell) applyCellAction(state, "break");
    if (input.placeCell) applyCellAction(state, "place");

    updateCameraRig(state.camera, input, dt, p, state.actor.pos);
  }

  state.frame += 1;
  state.elapsedSec = state.frame * dt;
  return state;
}

export function stepSimulationReal(state, deltaSec, input) {
  const maxSubsteps = Math.max(1, Math.floor(Number(state.params.max_substeps_per_tick ?? 4)));
  const clampedDelta = Math.min(0.25, Math.max(0, Number(deltaSec || 0)));
  state.accumulatorSec += clampedDelta;
  let steps = 0;
  while (state.accumulatorSec >= state.fixedDt && steps < maxSubsteps) {
    stepSimulationFixed(state, input);
    state.accumulatorSec -= state.fixedDt;
    steps += 1;
  }
  return steps;
}

export function resetSimulation(state) {
  return createSimulation(state.modeSpec, state.params, state.seed);
}

export function advanceToFrame(modeSpec, params, seed, targetFrame, inputTape = null) {
  const state = createSimulation(modeSpec, params, seed);
  const clampedTarget = Math.max(0, Math.floor(Number(targetFrame)));
  for (let f = 0; f < clampedTarget; f += 1) {
    let frameInput = null;
    if (typeof inputTape === "function") {
      frameInput = inputTape(f);
    } else if (Array.isArray(inputTape)) {
      frameInput = inputTape[f] || null;
    }
    stepSimulationFixed(state, frameInput);
  }
  return state;
}

export function serializeCanonicalState(state) {
  const cellChecksum = state.world.cells ? computeCellsChecksum(state.world.cells) : 0;
  return {
    modeId: state.modeId,
    seed: state.seed,
    frame: state.frame,
    editCount: state.editCount,
    cellCount: state.world.cells ? state.world.cells.size : 0,
    cellChecksum,
    platformCount: state.world.platforms ? state.world.platforms.length : 0,
    specimenAngleQ: quantize(state.specimenAngle),
    actorPosQ: [quantize(state.actor.pos.x), quantize(state.actor.pos.y), quantize(state.actor.pos.z)],
    actorVelQ: [quantize(state.actor.vel.x), quantize(state.actor.vel.y), quantize(state.actor.vel.z)],
    grounded: state.actor.grounded,
    cameraYawQ: quantize(state.camera.yawDeg, 100),
    cameraPitchQ: quantize(state.camera.pitchDeg, 100),
    cameraDistQ: quantize(state.camera.distance, 100),
    cameraZoomQ: quantize(state.camera.zoom, 1000),
    cameraTargetQ: [
      quantize(state.camera.target.x),
      quantize(state.camera.target.y),
      quantize(state.camera.target.z),
    ],
  };
}

export function computeStateHash(state) {
  const canonical = JSON.stringify(serializeCanonicalState(state));
  const h1 = fnv1aUpdate(2166136261, canonical);
  const h2 = fnv1aUpdate(0x9e3779b9, canonical + `|${state.frame}`);
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
