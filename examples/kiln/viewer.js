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

function draw() {
  const angle = Number(get("light").value);
  const radians = THREE.MathUtils.degToRad(angle);
  key.position.set(6 * Math.sin(radians), 5, 6 * Math.cos(radians));
  scene.environmentRotation.y = -radians + 0.8;
  shadow.rotation.y = radians;
  shadow.scale.setScalar(form === "tile" ? 1.12 : 1);
  object.rotation.y = frame * tau / 240 + (form === "tile" ? -0.16 : 0);
  glaze.normalScale.setScalar(Number(get("strength").value));
  get("angle").textContent = angle + "°";
  get("factor").textContent = glaze.normalScale.x.toFixed(2) + "×";
  renderer.render(scene, camera);
}

function resize() {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height || !glaze) return;
  renderer.setSize(width, height, false);
  const aspect = width / height;
  const span = Math.max(height < 510 ? 4.48 : 3.85, 3.65 / aspect);
  camera.top = span / 2;
  camera.bottom = -camera.top;
  camera.right = span * aspect / 2;
  camera.left = -camera.right;
  camera.updateProjectionMatrix();
  draw();
}

function mapCanvas(source, key, repeat = 1) {
  const size = source.size;
  const element = document.createElement("canvas");
  element.width = element.height = size * repeat;
  const ctx = element.getContext("2d");
  const image = ctx.createImageData(size, size);
  const values = source[key];
  for (let y = 0; y < size; ++y) {
    const row = (size - y - 1) * size;
    const target = y * size * 4;
    if (values.length === size * size * 4) {
      image.data.set(values.subarray(row * 4, (row + size) * 4), target);
    } else {
      for (let x = 0; x < size; ++x) {
        const c = values[row + x] / (key === "height" ? 257 : 1);
        image.data.set([c, c, c, 255], target + x * 4);
      }
    }
  }
  for (let x = 0; x < repeat; x++) {
    for (let y = 0; y < repeat; y++) ctx.putImageData(image, x * size, y * size);
  }
  return element;
}

function channel() {
  const key = get("channel").value;
  const lit = key === "lit";
  canvas.hidden = !lit;
  get("strip").hidden = lit;
  get("play").hidden = !lit;
  get("light").disabled = get("strength").disabled = !lit;
  get("gesture").textContent = lit ? "Drag to rotate" : "2 × 2 repeat";
  if (lit) resize();
  else {
    stop();
    const texture = mapCanvas(maps, key, 2);
    texture.id = "strip";
    texture.setAttribute("aria-label", key + " repeated twice in both axes");
    get("strip").replaceWith(texture);
  }
}

function choose(next) {
  if (!get("seed").reportValidity()) return;
  id = next;
  const info = finishes.find(item => item.id === id);
  const seed = Number(get("seed").value);
  maps = bakeFinish(id, { seed, size: Number(get("size").value) });
  if (glaze) {
    for (const tex of [glaze.map, glaze.normalMap, glaze.roughnessMap]) tex.dispose();
    glaze.dispose();
  }
  glaze = finishMaterial(THREE, maps);
  get("kind").textContent = info.type;
  get("name").textContent = info.name;
  for (const button of get("swatches").children) {
    button.setAttribute("aria-pressed", button.dataset.id === id);
    if (button.dataset.seed !== String(seed)) {
      const thumb = bakeFinish(button.dataset.id, { seed, size: 112 });
      button.replaceChildren(mapCanvas(thumb, "albedo"), button.title);
      button.dataset.seed = String(seed);
    }
  }
  formMesh();
  channel();
}

function stop() {
  playing = false;
  cancelAnimationFrame(animation);
  get("play").innerHTML = "<span>▶</span> Turntable";
}

window.kilnFrame = index => {
  if (!Number.isInteger(index) || index < 0) throw new RangeError("Expected a non-negative frame");
  stop();
  frame = index % 240;
  draw();
  return { frame, id, seed: maps.seed, form };
};

function reset() {
  stop();
  frame = 0;
  form = "vessel";
  get("seed").value = "42";
  get("strength").value = "1";
  get("light").value = "-42";
  get("size").value = "512";
  get("channel").value = "lit";
  get("notice").textContent = "";
  choose("cobalt");
}

for (const item of finishes) {
  const button = document.createElement("button");
  button.title = item.name;
  button.dataset.id = item.id;
  button.onclick = () => choose(item.id);
  get("swatches").append(button);
}
for (const button of document.querySelectorAll("[data-form]")) {
  button.onclick = () => {
    form = button.dataset.form;
    get("channel").value = "lit";
    formMesh();
    channel();
  };
}
get("light").oninput = get("strength").oninput = draw;
get("reset").onclick = reset;
get("seed").onchange = get("size").onchange = () => choose(id);
get("channel").onchange = channel;
get("next").onclick = () => {
  get("seed").value = String((maps.seed + 1) >>> 0);
  choose(id);
};
get("play").onclick = () => {
  if (playing) return stop();
  playing = true;
  const start = performance.now(), first = frame;
  get("play").innerHTML = "<span>Ⅱ</span> Pause";
  function tick(time) {
    frame = (first + (time - start) * 0.024) % 240;
    draw();
    animation = requestAnimationFrame(tick);
  }
  animation = requestAnimationFrame(tick);
};

let previous;
canvas.onpointerdown = event => {
  stop();
  previous = event.clientX;
  canvas.setPointerCapture(event.pointerId);
};
canvas.onpointermove = event => {
  if (!canvas.hasPointerCapture(event.pointerId)) return;
  frame += (event.clientX - previous) * 180 / canvas.clientWidth;
  previous = event.clientX;
  draw();
};
canvas.onkeydown = event => {
  if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  stop();
  frame += event.key === "ArrowRight" ? 3 : -3;
  draw();
};

function download(blob, name) {
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
}
get("still").onclick = () => {
  const source = canvas.hidden ? get("strip") : canvas;
  const name = id + "-" + maps.seed + "-" + (canvas.hidden ? get("channel").value : form);
  source.toBlob(blob => download(blob, name + ".png"));
};
get("export").onclick = async () => {
  if (!get("seed").reportValidity()) return;
  const sample = maps;
  get("export").disabled = true;
  get("export").textContent = "Packing…";
  try {
    const bytes = await packMaps(sample);
    download(new Blob([bytes], { type: "application/zip" }), sample.id + "-" + sample.seed + ".zip");
  } finally {
    get("export").textContent = "Export maps ↓";
    get("export").disabled = false;
  }
};
reset();
new ResizeObserver(resize).observe(canvas.parentElement);
