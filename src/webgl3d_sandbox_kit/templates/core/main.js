/**
 * Browser runtime entrypoint connecting the pure headless kernel3d simulation
 * to Three.js ESM rendering, procedural PBR materials, lighting, audio foley,
 * optional Rapier adapter slot, and virtual-clock __setFrame capture hook.
 */

import * as THREE from "three";
import { computeOrthoFrustum } from "./camera_rig.js";
import {
  advanceToFrame,
  computeStateHash,
  createEmptyInput,
  createSimulation,
  resetSimulation,
  stepSimulationReal,
} from "./kernel3d.js";
import { collectExposedFaces } from "./volume_gen.js";
import { createProceduralMaterialBank } from "./materials_proc.js";
import { finishes } from "./kiln.js";
import { setupEnvironmentAndLighting } from "./env_lighting.js";
import { createHud3D } from "./hud3d.js";
import { createAudioFoley3D } from "./audio_foley3d.js";

function createPhysicsAdapter(runtimeCfg) {
  const requested = String(runtimeCfg.parameters?.physics_backend || "builtin_deterministic");
  if (requested === "rapier_optional" && window.__SANDBOX_3D_PHYSICS_ADAPTER__) {
    return {
      backend: "rapier_optional",
      adapter: window.__SANDBOX_3D_PHYSICS_ADAPTER__,
    };
  }
  return {
    backend: "builtin_deterministic",
    adapter: null,
  };
}

function createCameraForMode(modeSpec, rig, aspect) {
  if (modeSpec.camera_mode === "orthographic_iso") {
    const f = computeOrthoFrustum(rig, aspect);
    return new THREE.OrthographicCamera(f.left, f.right, f.top, f.bottom, f.near, f.far);
  }
  return new THREE.PerspectiveCamera(rig.fovDeg, aspect, rig.near, rig.far);
}

function applyCameraRigToThree(camera, rig, aspect) {
  camera.position.set(rig.position.x, rig.position.y, rig.position.z);
  camera.lookAt(rig.target.x, rig.target.y, rig.target.z);
  if (camera.isOrthographicCamera) {
    const f = computeOrthoFrustum(rig, aspect);
    camera.left = f.left;
    camera.right = f.right;
    camera.top = f.top;
    camera.bottom = f.bottom;
    camera.near = f.near;
    camera.far = f.far;
    camera.updateProjectionMatrix();
  } else {
    camera.fov = rig.fovDeg;
    camera.aspect = aspect;
    camera.near = rig.near;
    camera.far = rig.far;
    camera.updateProjectionMatrix();
  }
}

function buildActorMesh(modeSpec, params, matBank) {
  const group = new THREE.Group();
  const radius = Number(params.actor_radius ?? 0.36);
  const height = Number(params.actor_height ?? 1.8);
  const bodyHeight = Math.max(0.4, height - radius * 2);
  const bodyGeo = new THREE.CapsuleGeometry(radius, bodyHeight, 6, 12);
  const bodyMat = matBank.getMaterial("actor_body", modeSpec.palette?.actor || "#f8fafc", {
    pattern: "ceramic",
    roughness: 0.42,
    metalness: 0.12,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = height * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const visorGeo = new THREE.BoxGeometry(radius * 1.15, radius * 0.42, radius * 0.45);
  const visorMat = matBank.getMaterial("actor_trim", modeSpec.palette?.actor_trim || "#38bdf8", {
    pattern: "ceramic",
    roughness: 0.25,
    metalness: 0.35,
    emissive: modeSpec.palette?.actor_trim || "#38bdf8",
    emissiveIntensity: 0.4,
  });
  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.position.set(0, height * 0.78, -radius * 0.78);
  group.add(visor);
  return group;
}

function clearGroup(group) {
  while (group.children.length > 0) {
    const child = group.children.pop();
    if (child.geometry) child.geometry.dispose();
  }
}

const requestedFinish = new URLSearchParams(location.search).get("finish");
const coreFinish = finishes.find(item => item.id === requestedFinish);

function rebuildWorldGeometry(state, worldGroup, specimenGroup, markerMeshes, matBank) {
  clearGroup(worldGroup);
  clearGroup(specimenGroup);
  markerMeshes.length = 0;

  const { world, modeSpec } = state;
  const palette = modeSpec.palette || {};

  if (world.platforms && world.platforms.length > 0) {
    for (const plat of world.platforms) {
      const sx = plat.max.x - plat.min.x;
      const sy = plat.max.y - plat.min.y;
      const sz = plat.max.z - plat.min.z;
      const geo = new THREE.BoxGeometry(sx, sy, sz);
      const colorHex =
        plat.surfaceKind === "plinth"
          ? palette.accent_secondary || "#f59e0b"
          : plat.surfaceKind === "stage_floor"
            ? palette.stage_floor || "#252c36"
            : palette[plat.surfaceKind] || palette.ground_a || "#73808e";
      const pattern = plat.surfaceKind === "plinth" ? "plate" : "strata";
      const mat = matBank.getMaterial(plat.surfaceKind || "ground", colorHex, {
        pattern,
        roughness: plat.surfaceKind === "stage_floor" ? 0.65 : 0.8,
        metalness: plat.surfaceKind === "stage_floor" ? 0.25 : 0.08,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(
        (plat.min.x + plat.max.x) * 0.5,
        (plat.min.y + plat.max.y) * 0.5,
        (plat.min.z + plat.max.z) * 0.5
      );
      mesh.castShadow = sy > 0.3;
      mesh.receiveShadow = true;
      worldGroup.add(mesh);
    }
  }

  if (world.cells && world.cells.size > 0) {
    const exposedFaces = collectExposedFaces(world.cells);
    const byKind = new Map();
    const seen = new Set();
    for (const face of exposedFaces) {
      const idKey = `${face.x},${face.y},${face.z}`;
      if (seen.has(idKey)) continue;
      seen.add(idKey);
      if (!byKind.has(face.kind)) byKind.set(face.kind, []);
      byKind.get(face.kind).push(face);
    }
    const cs = Number(world.cellSize || 1.0);
    const boxGeo = new THREE.BoxGeometry(cs, cs, cs);
    const dummy = new THREE.Object3D();
    for (const [kind, list] of byKind.entries()) {
      const mat = matBank.cellMaterial(kind);
      const inst = new THREE.InstancedMesh(boxGeo, mat, list.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < list.length; i += 1) {
        const cell = list[i];
        dummy.position.set((cell.x + 0.5) * cs, (cell.y + 0.5) * cs, (cell.z + 0.5) * cs);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      worldGroup.add(inst);
    }
  }

  if (world.specimenParts && world.specimenParts.length > 0) {
    for (const part of world.specimenParts) {
      let geo;
      if (part.kind === "torus") {
        geo = new THREE.TorusGeometry(part.radius, part.tube, 16, 64);
      } else {
        geo = new THREE.OctahedronGeometry(1.0, 0);
      }
      const hex = palette[part.colorKey] || "#cbd5e1";
      const useFinish = coreFinish && part.id === "core_octahedron";
      const mat = useFinish ? matBank.getFinish(coreFinish.id) : matBank.getMaterial(part.colorKey, hex, {
        pattern: part.colorKey === "alloy" ? "alloy" : "ceramic",
        roughness: part.colorKey === "accent_primary" ? 0.25 : 0.35,
        metalness: part.colorKey === "alloy" ? 0.8 : 0.3,
        emissive: part.colorKey === "accent_primary" ? hex : null,
        emissiveIntensity: part.colorKey === "accent_primary" ? 0.35 : 0.0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(part.pos.x, part.pos.y, part.pos.z);
      if (part.scale) mesh.scale.set(part.scale.x, part.scale.y, part.scale.z);
      if (part.tiltX) mesh.rotation.x = part.tiltX;
      if (part.tiltZ) mesh.rotation.z = part.tiltZ;
      mesh.userData.spinRate = part.spinRate || 0.3;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      specimenGroup.add(mesh);
    }
  }

  if (world.markers && world.markers.length > 0) {
    for (const marker of world.markers) {
      const geo = new THREE.OctahedronGeometry(0.24, 0);
      const colorHex = marker.active
        ? palette.accent_primary || "#38bdf8"
        : palette.accent_secondary || "#f59e0b";
      const mat = matBank.getMaterial(`marker_${marker.active ? "a" : "b"}`, colorHex, {
        pattern: "ceramic",
        roughness: 0.25,
        emissive: colorHex,
        emissiveIntensity: 0.75,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(marker.x, marker.y, marker.z);
      mesh.userData.baseY = marker.y;
      worldGroup.add(mesh);
      markerMeshes.push(mesh);
    }
  }

  state.worldDirty = false;
}

async function boot() {
  const runtimeCfg = await (await fetch("./runtime_config.json")).json();
  let modeSpec = await (await fetch("./mode.json")).json();
  const appEl = document.getElementById("app");
  const params = runtimeCfg.parameters;
  const hashPrefixChars = Math.floor(Number(runtimeCfg.hash_prefix_chars ?? 12));
  const physicsSlot = createPhysicsAdapter(runtimeCfg);
  const foley = createAudioFoley3D(params.audio_master_gain);

  const renderer = new THREE.WebGLRenderer({
    antialias: Boolean(params.antialias_enabled),
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Number(params.pixel_ratio_cap ?? 2)));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = Number(params.exposure ?? 1.05);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  appEl.appendChild(renderer.domElement);

  let scene = new THREE.Scene();
  let state = createSimulation(modeSpec, params, runtimeCfg.seed);
  let camera = createCameraForMode(modeSpec, state.camera, window.innerWidth / window.innerHeight);
  let matBank = createProceduralMaterialBank(THREE, modeSpec.palette, params, state.seed);
  let worldGroup = new THREE.Group();
  let specimenGroup = new THREE.Group();
  let markerMeshes = [];
  let actorMesh = buildActorMesh(modeSpec, params, matBank);
  actorMesh.visible = modeSpec.mode_id !== "orbit_inspect";

  setupEnvironmentAndLighting(THREE, scene, modeSpec, params);
  scene.add(worldGroup);
  scene.add(specimenGroup);
  scene.add(actorMesh);
  rebuildWorldGeometry(state, worldGroup, specimenGroup, markerMeshes, matBank);

  const keys = new Set();
  const pending = { yawDeltaDeg: 0, pitchDeltaDeg: 0, zoomDelta: 0, breakCell: false, placeCell: false, toggleAutoRotate: false };
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let virtualClockActive = false;
  let lastTimeMs = performance.now();
  let fpsSmooth = 60;

  function renderFrame() {
    if (state.worldDirty) {
      rebuildWorldGeometry(state, worldGroup, specimenGroup, markerMeshes, matBank);
    }
    actorMesh.visible = state.modeId !== "orbit_inspect";
    actorMesh.position.set(state.actor.pos.x, state.actor.pos.y, state.actor.pos.z);
    actorMesh.rotation.y = (state.actor.facingYawDeg * Math.PI) / 180;

    for (const part of specimenGroup.children) {
      part.rotation.y = state.specimenAngle * (part.userData.spinRate || 0.3) * 3;
    }
    for (let i = 0; i < markerMeshes.length; i += 1) {
      const m = markerMeshes[i];
      m.position.y = m.userData.baseY + Math.sin(state.elapsedSec * 2.2 + i) * 0.14;
      m.rotation.y = state.elapsedSec * 1.1 + i * 0.5;
    }

    applyCameraRigToThree(camera, state.camera, window.innerWidth / window.innerHeight);
    renderer.render(scene, camera);

    const hash = computeStateHash(state);
    hud.update({
      title: modeSpec.title,
      modeId: state.modeId,
      seed: state.seed,
      frame: state.frame,
      hashPrefix: hash.slice(0, hashPrefixChars),
      actor: state.actor,
      camera: state.camera,
      physicsBackend: physicsSlot.backend,
      fps: fpsSmooth,
      qualityTier: runtimeCfg.quality_tier,
      controlsHint: modeSpec.controls_hint || "",
    });
    return hash;
  }

  async function switchMode(newModeId) {
    const res = await fetch(`./modes/${newModeId}.json`);
    if (!res.ok) return;
    modeSpec = await res.json();
    matBank.dispose();
    scene = new THREE.Scene();
    state = createSimulation(modeSpec, params, runtimeCfg.seed);
    camera = createCameraForMode(modeSpec, state.camera, window.innerWidth / window.innerHeight);
    matBank = createProceduralMaterialBank(THREE, modeSpec.palette, params, state.seed);
    worldGroup = new THREE.Group();
    specimenGroup = new THREE.Group();
    markerMeshes = [];
    actorMesh = buildActorMesh(modeSpec, params, matBank);
    setupEnvironmentAndLighting(THREE, scene, modeSpec, params);
    scene.add(worldGroup);
    scene.add(specimenGroup);
    scene.add(actorMesh);
    rebuildWorldGeometry(state, worldGroup, specimenGroup, markerMeshes, matBank);
    foley.onEvent("mode_switch");
    renderFrame();
  }

  const hud = createHud3D(appEl, {
    onSwitchMode: (m) => {
      foley.unlock();
      switchMode(m);
    },
    onReset: () => {
      foley.unlock();
      state = resetSimulation(state);
      rebuildWorldGeometry(state, worldGroup, specimenGroup, markerMeshes, matBank);
      renderFrame();
    },
    onToggleMute: () => foley.toggleMute(),
  });

  window.addEventListener("keydown", (ev) => {
    foley.unlock();
    keys.add(ev.code);
    if (ev.code === "KeyR") {
      state = resetSimulation(state);
      rebuildWorldGeometry(state, worldGroup, specimenGroup, markerMeshes, matBank);
    } else if (ev.code === "KeyF") {
      pending.breakCell = true;
    } else if (ev.code === "KeyG") {
      pending.placeCell = true;
    } else if (ev.code === "Space" && state.modeId === "orbit_inspect") {
      pending.toggleAutoRotate = true;
    }
  });
  window.addEventListener("keyup", (ev) => keys.delete(ev.code));
  renderer.domElement.addEventListener("pointerdown", (ev) => {
    foley.unlock();
    dragging = true;
    lastX = ev.clientX;
    lastY = ev.clientY;
  });
  window.addEventListener("pointerup", () => { dragging = false; });
  window.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    pending.yawDeltaDeg -= (ev.clientX - lastX) * 0.35;
    pending.pitchDeltaDeg += (ev.clientY - lastY) * 0.25;
    lastX = ev.clientX;
    lastY = ev.clientY;
  });
  renderer.domElement.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    pending.zoomDelta += ev.deltaY < 0 ? 0.14 : -0.14;
  }, { passive: false });
  window.addEventListener("resize", () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderFrame();
  });

  function readInput() {
    const input = createEmptyInput();
    input.moveForward = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    input.moveRight = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    input.jump = keys.has("Space") && state.modeId !== "orbit_inspect";
    input.orbitLeft = keys.has("KeyQ");
    input.orbitRight = keys.has("KeyE");
    input.yawDeltaDeg = pending.yawDeltaDeg;
    input.pitchDeltaDeg = pending.pitchDeltaDeg;
    input.zoomDelta = pending.zoomDelta;
    input.breakCell = pending.breakCell;
    input.placeCell = pending.placeCell;
    input.toggleAutoRotate = pending.toggleAutoRotate;
    pending.yawDeltaDeg = 0;
    pending.pitchDeltaDeg = 0;
    pending.zoomDelta = 0;
    pending.breakCell = false;
    pending.placeCell = false;
    pending.toggleAutoRotate = false;
    return input;
  }

  window.__SANDBOX_3D__ = {
    getState: () => state,
    getHash: () => computeStateHash(state),
    getPhysicsSlot: () => physicsSlot,
    switchMode,
  };

  window.__setFrame = async function setFrame(frameIndex, options = {}) {
    virtualClockActive = true;
    state = advanceToFrame(modeSpec, params, runtimeCfg.seed, frameIndex, options.inputTape || null);
    rebuildWorldGeometry(state, worldGroup, specimenGroup, markerMeshes, matBank);
    const stateHash = renderFrame();
    const result = {
      frame: state.frame,
      stateHash,
      modeId: state.modeId,
      seed: state.seed,
      actor: { pos: { ...state.actor.pos }, grounded: state.actor.grounded },
      camera: {
        yawDeg: state.camera.yawDeg,
        pitchDeg: state.camera.pitchDeg,
        distance: state.camera.distance,
        zoom: state.camera.zoom,
      },
      capture: null,
    };
    if (options.capture === true) {
      const dataUrl = renderer.domElement.toDataURL("image/png");
      const resp = await fetch("/__save_frame", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          frame: state.frame,
          dataUrl,
          targetDir: options.targetDir || undefined,
        }),
      });
      result.capture = {
        status: resp.status,
        body: await resp.json(),
      };
    }
    return result;
  };

  function animate(nowMs) {
    requestAnimationFrame(animate);
    if (virtualClockActive) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;
    fpsSmooth = fpsSmooth * 0.9 + (1 / dt) * 0.1;
    stepSimulationReal(state, dt, readInput());
    if (state.lastEvent !== "tick") {
      foley.onEvent(state.lastEvent);
    }
    renderFrame();
  }

  renderFrame();
  requestAnimationFrame(animate);
}

boot().catch((err) => {
  console.error("webgl3d-sandbox-kit boot failure:", err);
  const el = document.getElementById("app");
  if (el) {
    el.textContent = `Boot failed: ${err.message}`;
  }
});
