/**
 * Procedural sky dome, studio lighting rig, fog, and orbit stage cyclorama rings.
 */

export function setupEnvironmentAndLighting(THREE, scene, modeSpec, params) {
  const palette = modeSpec.palette || {};
  const lightCfg = modeSpec.lighting || {};
  const fogDensity = Number(params.fog_density ?? 0.014);
  const shadowSize = Math.floor(Number(params.shadow_map_size ?? 1024));

  scene.background = new THREE.Color(palette.fog || "#202b38");
  scene.fog = new THREE.FogExp2(palette.fog || "#202b38", fogDensity);

  const skyGeo = new THREE.SphereGeometry(140, 24, 16);
  const topColor = new THREE.Color(palette.sky_top || "#152233");
  const horizonColor = new THREE.Color(palette.sky_horizon || "#4b6982");
  const posAttr = skyGeo.attributes.position;
  const colors = [];
  for (let i = 0; i < posAttr.count; i += 1) {
    const y = posAttr.getY(i);
    const t = Math.max(0, Math.min(1, (y + 20) / 130));
    const c = horizonColor.clone().lerp(topColor, Math.pow(t, 0.72));
    colors.push(c.r, c.g, c.b);
  }
  skyGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const skyMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyDome);

  const hemi = new THREE.HemisphereLight(
    lightCfg.hemi_sky || "#d8ebff",
    lightCfg.hemi_ground || "#3e4652",
    Number(lightCfg.hemi_intensity ?? 0.85)
  );
  scene.add(hemi);

  const keyPos = lightCfg.key_position || [16, 24, 12];
  const keyLight = new THREE.DirectionalLight(
    lightCfg.key_color || "#fff4e0",
    Number(lightCfg.key_intensity ?? 2.1)
  );
  keyLight.position.set(keyPos[0], keyPos[1], keyPos[2]);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(shadowSize, shadowSize);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 90;
  keyLight.shadow.camera.left = -22;
  keyLight.shadow.camera.right = 22;
  keyLight.shadow.camera.top = 22;
  keyLight.shadow.camera.bottom = -22;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const rimPos = lightCfg.rim_position || [-14, 10, -16];
  const rimLight = new THREE.DirectionalLight(
    lightCfg.rim_color || "#7dd3fc",
    Number(lightCfg.rim_intensity ?? 0.65)
  );
  rimLight.position.set(rimPos[0], rimPos[1], rimPos[2]);
  scene.add(rimLight);

  const stageGroup = new THREE.Group();
  if (modeSpec.mode_id === "orbit_inspect") {
    const ringCount = Math.max(1, Math.floor(modeSpec.generation?.ring_count ?? 3));
    const maxRadius = Number(modeSpec.generation?.stage_radius ?? 6.5);
    for (let i = 1; i <= ringCount; i += 1) {
      const r = (i / ringCount) * (maxRadius * 0.92);
      const ringGeo = new THREE.RingGeometry(r - 0.03, r + 0.03, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: palette.ring_major || "#4b5563",
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.55,
      });
      const mesh = new THREE.Mesh(ringGeo, ringMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.015;
      stageGroup.add(mesh);
    }
  } else {
    const gridHelper = new THREE.GridHelper(36, 36, 0x475569, 0x334155);
    gridHelper.position.y = -0.02;
    gridHelper.material.opacity = 0.25;
    gridHelper.material.transparent = true;
    stageGroup.add(gridHelper);
  }
  scene.add(stageGroup);

  return { skyDome, hemi, keyLight, rimLight, stageGroup };
}
