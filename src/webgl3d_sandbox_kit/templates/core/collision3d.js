/**
 * Pure headless collision solver: AABB overlap, voxel occupancy queries,
 * step-height auto-climb, and ray-voxel DDA picking.
 * Zero Three.js or DOM dependencies.
 */

import { cellKey } from "./volume_gen.js";

export function makeActorAabb(pos, radius, height) {
  return {
    min: { x: pos.x - radius, y: pos.y, z: pos.z - radius },
    max: { x: pos.x + radius, y: pos.y + height, z: pos.z + radius },
  };
}

export function aabbIntersects(a, b, epsilon = 0) {
  return (
    a.min.x < b.max.x - epsilon &&
    a.max.x > b.min.x + epsilon &&
    a.min.y < b.max.y - epsilon &&
    a.max.y > b.min.y + epsilon &&
    a.min.z < b.max.z - epsilon &&
    a.max.z > b.min.z + epsilon
  );
}

export function collectSolidObstacles(aabb, world, epsilon = 0.001) {
  const obstacles = [];
  if (world.platforms && world.platforms.length > 0) {
    for (const plat of world.platforms) {
      if (aabbIntersects(aabb, plat, epsilon)) {
        obstacles.push(plat);
      }
    }
  }
  if (world.cells && world.cells.size > 0) {
    const cs = Number(world.cellSize || 1.0);
    const minX = Math.floor(aabb.min.x / cs);
    const maxX = Math.floor((aabb.max.x - epsilon) / cs);
    const minY = Math.floor(aabb.min.y / cs);
    const maxY = Math.floor((aabb.max.y - epsilon) / cs);
    const minZ = Math.floor(aabb.min.z / cs);
    const maxZ = Math.floor((aabb.max.z - epsilon) / cs);
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        for (let z = minZ; z <= maxZ; z += 1) {
          if (world.cells.get(cellKey(x, y, z))) {
            const box = {
              min: { x: x * cs, y: y * cs, z: z * cs },
              max: { x: (x + 1) * cs, y: (y + 1) * cs, z: (z + 1) * cs },
            };
            if (aabbIntersects(aabb, box, epsilon)) {
              obstacles.push(box);
            }
          }
        }
      }
    }
  }
  return obstacles;
}

export function resolveHorizontalAxis(actor, delta, axis, world, params) {
  if (delta === 0) return { hit: false, stepped: false };
  const radius = Number(params.actor_radius);
  const height = Number(params.actor_height);
  const stepHeight = Number(params.step_height);
  const eps = Number(params.collision_epsilon);

  const original = actor.pos[axis];
  actor.pos[axis] += delta;
  const probe = makeActorAabb(actor.pos, radius, height);
  const hits = collectSolidObstacles(probe, world, eps);

  if (hits.length === 0) {
    return { hit: false, stepped: false };
  }

  let highestTop = actor.pos.y;
  for (const box of hits) {
    if (box.max.y > highestTop) highestTop = box.max.y;
  }
  const rise = highestTop - actor.pos.y;
  if (actor.grounded && rise > 0 && rise <= stepHeight) {
    const steppedPos = { x: actor.pos.x, y: highestTop + eps, z: actor.pos.z };
    const steppedAabb = makeActorAabb(steppedPos, radius, height);
    if (collectSolidObstacles(steppedAabb, world, eps).length === 0) {
      actor.pos.y = steppedPos.y;
      return { hit: false, stepped: true };
    }
  }

  let resolved = actor.pos[axis];
  if (delta > 0) {
    let minEdge = resolved + radius;
    for (const box of hits) {
      if (box.min[axis] < minEdge) minEdge = box.min[axis];
    }
    resolved = minEdge - radius - eps;
  } else {
    let maxEdge = resolved - radius;
    for (const box of hits) {
      if (box.max[axis] > maxEdge) maxEdge = box.max[axis];
    }
    resolved = maxEdge + radius + eps;
  }
  actor.pos[axis] = delta > 0 ? Math.max(original, resolved) : Math.min(original, resolved);
  actor.vel[axis] = 0;
  return { hit: true, stepped: false };
}

export function resolveVerticalAxis(actor, deltaY, world, params) {
  const radius = Number(params.actor_radius);
  const height = Number(params.actor_height);
  const eps = Number(params.collision_epsilon);

  actor.pos.y += deltaY;
  const probe = makeActorAabb(actor.pos, radius, height);
  const hits = collectSolidObstacles(probe, world, eps);
  let grounded = false;
  let ceilingHit = false;

  if (hits.length > 0) {
    if (deltaY <= 0) {
      let maxTop = -Infinity;
      for (const box of hits) {
        if (box.max.y > maxTop) maxTop = box.max.y;
      }
      actor.pos.y = maxTop;
      actor.vel.y = 0;
      grounded = true;
    } else {
      let minBottom = Infinity;
      for (const box of hits) {
        if (box.min.y < minBottom) minBottom = box.min.y;
      }
      actor.pos.y = minBottom - height - eps;
      actor.vel.y = 0;
      ceilingHit = true;
    }
  }

  const floorY = Number(world.bounds.min.y);
  if (actor.pos.y < floorY) {
    actor.pos.y = floorY;
    actor.vel.y = 0;
    grounded = true;
  }

  return { grounded, ceilingHit };
}

export function clampActorToBounds(actor, world, params) {
  const radius = Number(params.actor_radius);
  const minX = world.bounds.min.x + radius;
  const maxX = world.bounds.max.x - radius;
  const minZ = world.bounds.min.z + radius;
  const maxZ = world.bounds.max.z - radius;
  if (actor.pos.x < minX) {
    actor.pos.x = minX;
    actor.vel.x = 0;
  } else if (actor.pos.x > maxX) {
    actor.pos.x = maxX;
    actor.vel.x = 0;
  }
  if (actor.pos.z < minZ) {
    actor.pos.z = minZ;
    actor.vel.z = 0;
  } else if (actor.pos.z > maxZ) {
    actor.pos.z = maxZ;
    actor.vel.z = 0;
  }
}

export function raycastAabb(origin, dir, box, maxDist = 24.0) {
  let tMin = 0;
  let tMax = maxDist;
  for (const axis of ["x", "y", "z"]) {
    const d = dir[axis];
    const o = origin[axis];
    if (Math.abs(d) < 1e-8) {
      if (o < box.min[axis] || o > box.max[axis]) return null;
      continue;
    }
    const inv = 1 / d;
    let t1 = (box.min[axis] - o) * inv;
    let t2 = (box.max[axis] - o) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return tMin;
}

export function raycastVoxel(origin, dir, cells, cellSize = 1.0, maxDist = 24.0) {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (len < 1e-8) return null;
  const dx = dir.x / len;
  const dy = dir.y / len;
  const dz = dir.z / len;

  let vx = Math.floor(origin.x / cellSize);
  let vy = Math.floor(origin.y / cellSize);
  let vz = Math.floor(origin.z / cellSize);

  const stepX = dx >= 0 ? 1 : -1;
  const stepY = dy >= 0 ? 1 : -1;
  const stepZ = dz >= 0 ? 1 : -1;

  const tDeltaX = dx !== 0 ? Math.abs(cellSize / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(cellSize / dy) : Infinity;
  const tDeltaZ = dz !== 0 ? Math.abs(cellSize / dz) : Infinity;

  let tMaxX = dx !== 0 ? ((dx >= 0 ? (vx + 1) * cellSize : vx * cellSize) - origin.x) / dx : Infinity;
  let tMaxY = dy !== 0 ? ((dy >= 0 ? (vy + 1) * cellSize : vy * cellSize) - origin.y) / dy : Infinity;
  let tMaxZ = dz !== 0 ? ((dz >= 0 ? (vz + 1) * cellSize : vz * cellSize) - origin.z) / dz : Infinity;

  let dist = 0;
  let normal = { x: 0, y: 0, z: 0 };

  while (dist <= maxDist) {
    const kind = cells.get(cellKey(vx, vy, vz)) || 0;
    if (kind > 0) {
      return {
        cell: { x: vx, y: vy, z: vz },
        adjacent: { x: vx + normal.x, y: vy + normal.y, z: vz + normal.z },
        normal,
        distance: dist,
        kind,
      };
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      vx += stepX;
      dist = tMaxX;
      tMaxX += tDeltaX;
      normal = { x: -stepX, y: 0, z: 0 };
    } else if (tMaxY < tMaxZ) {
      vy += stepY;
      dist = tMaxY;
      tMaxY += tDeltaY;
      normal = { x: 0, y: -stepY, z: 0 };
    } else {
      vz += stepZ;
      dist = tMaxZ;
      tMaxZ += tDeltaZ;
      normal = { x: 0, y: 0, z: -stepZ };
    }
  }
  return null;
}
