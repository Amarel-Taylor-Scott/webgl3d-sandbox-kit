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
