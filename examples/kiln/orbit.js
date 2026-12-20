import { rgbError, summarize } from "kiln/metrics";

const widths = [128, 256, 512, 1024];
const seed = 42;
const keyDegrees = -42;
const w = 390, h = 464;
const gl = renderer.getContext();
const samples = widths.map(size => finishMaterial(THREE, bakeFinish("cobalt", { seed, size })));
glaze = samples[0];
form = "vessel";
formMesh();
const angle = THREE.MathUtils.degToRad(keyDegrees);
key.position.set(6 * Math.sin(angle), 5, 6 * Math.cos(angle));
scene.environmentRotation.y = -angle + 0.8;
shadow.rotation.y = angle;
renderer.setClearColor(0xf4f0e6, 1);
function resize() {
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  const span = 4.48;
  camera.top = span / 2;
  camera.bottom = -camera.top;
  camera.right = span * (w / h) / 2;
  camera.left = -camera.right;
  camera.updateProjectionMatrix();
}

// Only the camera moves. The vessel, shadow, reflection map and key are fixed.
function render(index, sample) {
  if (gl.isContextLost()) throw Error("WebGL context lost");
  const theta = (index % 240) * tau / 240;
  camera.position.set(10 * Math.sin(theta), 3.9, 10 * Math.cos(theta));
  camera.lookAt(0, 1.35, 0);
  object.children[0].material = samples[sample];
  renderer.render(scene, camera);
}
const order = [0, 1, 2, 3];
for (let i = 3; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [order[j], order[i]] = [order[i], order[j]];
}
for (const slot of ["left", "right"]) {
  for (const letter of "ABCD") get(slot).add(new Option("Sample " + letter, letter));
}
get("right").selectedIndex = 1;
let revealed = false, measuring = false, report;
const ctx = ["a", "b"].map(id => get(id).getContext("2d"));
function preview() {
  frame = Number(get("frame").value);
  for (let i = 0; i < 2; i++) {
    const sample = order[get(i ? "right" : "left").selectedIndex];
    render(frame, sample);
    ctx[i].drawImage(canvas, 0, 0);
    get(i ? "rs" : "ls").textContent = revealed ? widths[sample] + " px" : "";
  }
  get("deg").textContent = frame * 1.5 + "°";
}
function pause() {
  playing = false;
  cancelAnimationFrame(animation);
  get("play").textContent = "Play";
}
get("play").onclick = () => {
  if (playing) return pause();
  playing = true;
  get("play").textContent = "Pause";
  const start = performance.now();
  const first = frame;
  function tick(t) {
    const index = (first + Math.floor(Math.max(0, t - start) * 0.024)) % 240;
    if (frame !== index) {
      get("frame").value = index;
      preview();
    }
    animation = requestAnimationFrame(tick);
  }
  animation = requestAnimationFrame(tick);
};
get("frame").oninput = () => { pause(); preview(); };
for (const id of ["left","right"]) {
  get(id).onchange = () => {
    const other = get(id === "left" ? "right" : "left");
    if (other.value === get(id).value) other.selectedIndex = (other.selectedIndex + 1) % 4;
    preview();
  };
}
get("reveal").onclick = () => {
  revealed = !revealed;
  get("reveal").textContent = revealed ? "Hide sizes" : "Reveal sizes";
  preview();
};
const buffer = () => new Uint8Array(w * h * 4);
function read(index, sample, dest) {
  render(index, sample);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, dest);
  if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error("WebGL readback failed");
}
const yieldFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
async function measure() {
  const pixels = buffer(), reference = buffer(), start = buffer();
  const frames = [];
  for (let i = 0; i < 240; i++) {
    if (i % 4 === 0) {
      get("notice").textContent = "Measuring angle " + (i + 1) + " of 240…";
      await yieldFrame();
    }
    read(i, 3, reference);
    if (i === 0) start.set(reference);
    const row = { index: i };
    for (let j = 0; j < 3; j++) {
      read(i, j, pixels);
      row[widths[j]] = rgbError(pixels, reference);
    }
    frames.push(row);
  }
  read(240, 3, reference);
  const closure = rgbError(start, reference);
  const stats = summarize(frames);
  if (closure !== 0 || stats.errors[128] === 0) throw Error("Invalid loop or blank study");
  return { version: 1, finish: "cobalt", form, seed, keyDegrees, dimensions: [w,h],
    camera: "orthographic orbit at radius 10 and height 3.9, 1.5 degrees per step",
    referenceTexture: 1024, units: "mean absolute RGB difference in 8-bit values",
    revision: THREE.REVISION, closure, ...stats, frames };
}
get("run").onclick = async () => {
  if (measuring) return;
  pause();
  measuring = true;
  report = undefined;
  get("save").hidden = get("results").hidden = true;
  const controls = [...document.querySelectorAll("button,select,input")];
  for (const control of controls) control.disabled = true;
  try {
    report = await measure();
    get("rows").replaceChildren();
    for (const width of widths.slice(0,3)) {
      const row = get("rows").insertRow();
      row.insertCell().textContent = width + " px";
      row.insertCell().textContent = report.errors[width].toFixed(4);
      row.insertCell().textContent = report.candidates.includes(width) ? "Yes" : "No";
    }
    get("decision").textContent = "The smallest map within the numeric limit is " + report.candidates[0] +
      " px. Check the arcs, dots and seams before choosing it.";
    get("notice").textContent = "240 angles measured. The reference loop closed exactly.";
    get("save").hidden = get("results").hidden = false;
  } catch (error) {
    get("notice").textContent = error.message;
  } finally {
    measuring = false;
    for (const control of controls) control.disabled = false;
    if (!gl.isContextLost()) preview();
  }
};
get("save").onclick = () => {
  if (!report) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  a.download = "cobalt-orbit.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
preview();
get("notice").textContent = "Change either sample or scrub the camera angle.";
