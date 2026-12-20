/**
 * Pure headless camera rig math and clamping for perspective, orbit, and
 * orthographic isometric modes. Zero Three.js or DOM dependencies.
 */

const DEG_TO_RAD = Math.PI / 180;

export function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

export function normalizeYawDeg(yawDeg) {
  let y = yawDeg % 360;
  if (y > 180) y -= 360;
  if (y <= -180) y += 360;
  return y;
}

export function createCameraRig(modeSpec, params) {
  const def = modeSpec.default_camera || {};
  const minPitch = Number(params.camera_min_pitch_deg);
  const maxPitch = Number(params.camera_max_pitch_deg);
  const minDist = Number(params.camera_min_distance);
  const maxDist = Number(params.camera_max_distance);
  const minZoom = Number(params.ortho_min_zoom);
  const maxZoom = Number(params.ortho_max_zoom);
  const targetArr = Array.isArray(def.target) ? def.target : [0, 1, 0];

  const rig = {
    cameraMode: String(modeSpec.camera_mode || "orbit_follow"),
    yawDeg: normalizeYawDeg(Number(def.yaw_deg ?? 38)),
    pitchDeg: clamp(Number(def.pitch_deg ?? 24), minPitch, maxPitch),
    distance: clamp(Number(def.distance ?? 14), minDist, maxDist),
    zoom: clamp(Number(def.zoom ?? 1.0), minZoom, maxZoom),
    fovDeg: clamp(Number(params.camera_fov_deg ?? 50), 25, 95),
    near: Number(params.camera_near ?? 0.1),
    far: Number(params.camera_far ?? 260),
    orthoHalfHeight: Number(params.ortho_frustum_half_height ?? 11),
    damping: clamp(Number(params.camera_damping ?? 0.14), 0.01, 1.0),
    autoRotate: modeSpec.camera_mode === "turntable_orbit",
    autoRotateSpeedDeg: Number((modeSpec.generation?.auto_rotate_speed ?? 0.25) * 60),
    target: { x: Number(targetArr[0]), y: Number(targetArr[1]), z: Number(targetArr[2]) },
    desiredTarget: { x: Number(targetArr[0]), y: Number(targetArr[1]), z: Number(targetArr[2]) },
    position: { x: 0, y: 0, z: 0 },
  };
  syncCameraPosition(rig);
  return rig;
}

export function syncCameraPosition(rig) {
  const yaw = rig.yawDeg * DEG_TO_RAD;
  const pitch = rig.pitchDeg * DEG_TO_RAD;
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  rig.position.x = rig.target.x + rig.distance * cosP * Math.sin(yaw);
  rig.position.y = rig.target.y + rig.distance * sinP;
  rig.position.z = rig.target.z + rig.distance * cosP * Math.cos(yaw);
  return rig.position;
}

export function computeForwardXZ(yawDeg) {
  const yaw = yawDeg * DEG_TO_RAD;
  return {
    forwardX: -Math.sin(yaw),
    forwardZ: -Math.cos(yaw),
    rightX: Math.cos(yaw),
    rightZ: -Math.sin(yaw),
  };
}

export function updateCameraRig(rig, input, dt, params, focusPos = null) {
  const minPitch = Number(params.camera_min_pitch_deg);
  const maxPitch = Number(params.camera_max_pitch_deg);
  const minDist = Number(params.camera_min_distance);
  const maxDist = Number(params.camera_max_distance);
  const minZoom = Number(params.ortho_min_zoom);
  const maxZoom = Number(params.ortho_max_zoom);
  const orbitRate = Number(params.camera_orbit_speed ?? 1.0) * 90;

  if (input.toggleAutoRotate) {
    rig.autoRotate = !rig.autoRotate;
  }

  let yawDelta = Number(input.yawDeltaDeg || 0);
  if (input.orbitLeft) yawDelta -= orbitRate * dt;
  if (input.orbitRight) yawDelta += orbitRate * dt;
  if (rig.autoRotate && !input.orbitLeft && !input.orbitRight && yawDelta === 0) {
    yawDelta += rig.autoRotateSpeedDeg * dt;
  }
  rig.yawDeg = normalizeYawDeg(rig.yawDeg + yawDelta);
  rig.pitchDeg = clamp(rig.pitchDeg + Number(input.pitchDeltaDeg || 0), minPitch, maxPitch);

  const zoomDelta = Number(input.zoomDelta || 0);
  if (rig.cameraMode === "orthographic_iso") {
    rig.zoom = clamp(rig.zoom + zoomDelta, minZoom, maxZoom);
    rig.distance = clamp(rig.distance - zoomDelta * 2, minDist, maxDist);
  } else {
    rig.distance = clamp(rig.distance - zoomDelta * 6, minDist, maxDist);
  }

  if (focusPos) {
    rig.desiredTarget.x = focusPos.x;
    rig.desiredTarget.y = focusPos.y + Number(params.actor_height) * 0.65;
    rig.desiredTarget.z = focusPos.z;
  }

  const alpha = 1 - Math.pow(1 - rig.damping, Math.max(0.01, dt * 60));
  rig.target.x += (rig.desiredTarget.x - rig.target.x) * alpha;
  rig.target.y += (rig.desiredTarget.y - rig.target.y) * alpha;
  rig.target.z += (rig.desiredTarget.z - rig.target.z) * alpha;

  rig.fovDeg = clamp(Number(params.camera_fov_deg ?? rig.fovDeg), 25, 95);
  syncCameraPosition(rig);
  return rig;
}

export function computeOrthoFrustum(rig, aspect) {
  const halfH = rig.orthoHalfHeight / Math.max(0.01, rig.zoom);
  const halfW = halfH * aspect;
  return {
    left: -halfW,
    right: halfW,
    top: halfH,
    bottom: -halfH,
    near: rig.near,
    far: rig.far,
  };
}
