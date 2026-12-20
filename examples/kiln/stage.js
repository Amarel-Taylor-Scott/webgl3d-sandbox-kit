import * as THREE from "three";
import { bakeFinish, finishMaterial, finishes } from "kiln/maps";
import { packMaps } from "kiln/pack";

const get = id => document.getElementById(id);
const canvas = get("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.03;
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 80);
const key = new THREE.DirectionalLight(0xfff1d8, 2.5);
const edge = new THREE.DirectionalLight(0xffedde, 1.55);
edge.position.set(3, 3, -4);
scene.add(key, edge, new THREE.HemisphereLight(0xfff8ee, 0xc2ad99, 0.83));

// Softbox reflections from a small radiance map. Values above one survive
// prefiltering and make the glaze respond as the light rig turns.
function lightTent() {
  const w = 256, h = 128;
  const rgb = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const panel = (cx, cy, width, height) =>
        Math.exp(-(((u - cx) / width) ** 8 + ((v - cy) / height) ** 8));
      const light = 0.09 + 0.19 * v + 5 * panel(0.26, 0.63, 0.042, 0.17)
        + 2.3 * panel(0.76, 0.68, 0.095, 0.09) + 3 * panel(0.54, 0.53, 0.013, 0.16);
      rgb.set([light, light * 0.99, light * 0.97, 1], 4 * (y * w + x));
    }
  }
  const tex = new THREE.DataTexture(rgb, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  const generator = new THREE.PMREMGenerator(renderer);
  const env = generator.fromEquirectangular(tex);
  scene.environment = env.texture;
  tex.dispose();
  generator.dispose();
}
lightTent();

function contact(width, depth, opacity, offset) {
  const paper = document.createElement("canvas");
  paper.width = paper.height = 256;
  const ctx = paper.getContext("2d");
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, "#211508");
  gradient.addColorStop(0.36, "#2a1f10af");
  gradient.addColorStop(1, "#3a250c00");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(paper), transparent: true,
    opacity, depthWrite: false, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(offset, 0, -0.09);
  return mesh;
}

const shadow = new THREE.Group();
shadow.add(contact(4.6, 3.3, 0.26, 0.55), contact(2.05, 2.05, 0.66, 0));
scene.add(shadow);
const object = new THREE.Group();
scene.add(object);
const ivory = new THREE.MeshStandardMaterial({ color: 0xe5d2ad, roughness: 0.41, side: THREE.DoubleSide });
const slip = new THREE.MeshStandardMaterial({ color: 0xceac83, roughness: 0.77 });
const tau = 2 * Math.PI;
let maps, glaze, form, id, frame = 0, playing = false, animation;

// Uniform UV height along the outside, independent of the number of control
// points used to round the lip. The inside has a separate glaze and a floor.
function spin(profile, material, repeats, cavity = false) {
  const curve = new THREE.SplineCurve(profile.map(p => new THREE.Vector2(...p)));
  const points = curve.getSpacedPoints(100);
  const geometry = new THREE.LatheGeometry(points, 192);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setX(i, uv.getX(i) * repeats);
    if (cavity) {
      const p = points[i % points.length];
      const fade = 0.22 + 0.78 * (p.y / points[0].y) ** 3;
      if (!geometry.attributes.color) {
        geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(uv.count * 3), 3));
      }
      geometry.attributes.color.setXYZ(i, fade, fade, fade);
    }
  }
  object.add(new THREE.Mesh(geometry, material));
}
ivory.vertexColors = true;

function formMesh() {
  for (const child of [...object.children]) {
    child.geometry.dispose();
    object.remove(child);
  }
  const bowl = form === "bowl";
  if (form === "tile") {
    const tile = new THREE.Mesh(new THREE.BoxGeometry(2.38, 2.38, 0.13), glaze);
    tile.position.y = 1.19;
    object.add(tile);
  } else {
    const shape = bowl
      ? [[0.45,0.06],[0.51,0.12],[0.87,0.29],[1.23,0.63],[1.42,1.09],[1.45,1.24],[1.43,1.27]]
      : [[0.51,0.06],[0.57,0.12],[0.83,0.4],[1.01,0.85],[1.03,1.33],[0.91,1.77],
        [0.66,2.09],[0.45,2.25],[0.39,2.42],[0.39,2.64],[0.43,2.7],[0.42,2.73]];
    const inside = bowl
      ? [[1.43,1.27],[1.38,1.26],[1.33,1.06],[1.19,0.73],[0.92,0.46],[0.5,0.26],[0,0.24]]
      : [[0.42,2.73],[0.356,2.73],[0.332,2.66],[0.34,2.38],[0.38,2.18],[0.39,1.5],[0,1.48]];
    spin(shape, glaze, bowl ? 5 : 2);
    spin(inside, ivory, 1, true);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(shape[0][0], shape[0][0] * 0.98, 0.064, 144), slip);
    foot.position.y = 0.032;
    object.add(foot);
  }
  const focus = bowl ? 0.73 : form === "tile" ? 1.19 : 1.35;
  camera.position.set(0, focus + (bowl ? 5 : 2.55), 10);
  camera.lookAt(0, focus, 0);
  for (const button of document.querySelectorAll("[data-form]")) {
    button.setAttribute("aria-pressed", button.dataset.form === form);
  }
  resize();
}
