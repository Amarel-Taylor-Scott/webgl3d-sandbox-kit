/**
 * Lightweight telemetry HUD overlay and runtime mode/quality/audio controls.
 */

export function createHud3D(container, callbacks) {
  const root = document.createElement("div");
  root.className = "sandbox-hud";
  root.innerHTML = `
    <div class="hud-panel hud-top-left">
      <div class="hud-title" data-role="title">Sandbox 3D</div>
      <div class="hud-grid">
        <span>Mode</span><strong data-role="mode">-</strong>
        <span>Seed</span><strong data-role="seed">-</strong>
        <span>Frame</span><strong data-role="frame">0</strong>
        <span>Hash</span><strong data-role="hash">-</strong>
        <span>Actor</span><strong data-role="actor">-</strong>
        <span>Camera</span><strong data-role="camera">-</strong>
        <span>Physics</span><strong data-role="physics">-</strong>
        <span>FPS</span><strong data-role="fps">0</strong>
      </div>
    </div>
    <div class="hud-panel hud-top-right">
      <div class="hud-btn-row">
        <button type="button" data-mode="isometric_board">Isometric</button>
        <button type="button" data-mode="voxel_volume">Voxel</button>
        <button type="button" data-mode="orbit_inspect">Orbit</button>
      </div>
      <div class="hud-btn-row">
        <button type="button" data-action="reset">Reset</button>
        <button type="button" data-action="mute">Audio: On</button>
        <span class="hud-badge" data-role="tier">balanced</span>
      </div>
    </div>
    <div class="hud-panel hud-bottom" data-role="hint"></div>
  `;
  container.appendChild(root);

  const refs = {
    title: root.querySelector('[data-role="title"]'),
    mode: root.querySelector('[data-role="mode"]'),
    seed: root.querySelector('[data-role="seed"]'),
    frame: root.querySelector('[data-role="frame"]'),
    hash: root.querySelector('[data-role="hash"]'),
    actor: root.querySelector('[data-role="actor"]'),
    camera: root.querySelector('[data-role="camera"]'),
    physics: root.querySelector('[data-role="physics"]'),
    fps: root.querySelector('[data-role="fps"]'),
    tier: root.querySelector('[data-role="tier"]'),
    hint: root.querySelector('[data-role="hint"]'),
    muteBtn: root.querySelector('[data-action="mute"]'),
    modeBtns: Array.from(root.querySelectorAll("[data-mode]")),
  };

  for (const btn of refs.modeBtns) {
    btn.addEventListener("click", () => callbacks.onSwitchMode?.(btn.dataset.mode));
  }
  root.querySelector('[data-action="reset"]')?.addEventListener("click", () => callbacks.onReset?.());
  refs.muteBtn?.addEventListener("click", () => {
    const muted = callbacks.onToggleMute?.();
    refs.muteBtn.textContent = muted ? "Audio: Off" : "Audio: On";
  });

  return {
    update(snapshot) {
      refs.title.textContent = snapshot.title;
      refs.mode.textContent = snapshot.modeId;
      refs.seed.textContent = String(snapshot.seed);
      refs.frame.textContent = String(snapshot.frame);
      refs.hash.textContent = snapshot.hashPrefix;
      refs.actor.textContent = `${snapshot.actor.pos.x.toFixed(2)}, ${snapshot.actor.pos.y.toFixed(2)}, ${snapshot.actor.pos.z.toFixed(2)} ${snapshot.actor.grounded ? "G" : "A"}`;
      refs.camera.textContent = `y:${snapshot.camera.yawDeg.toFixed(0)} p:${snapshot.camera.pitchDeg.toFixed(0)} d:${snapshot.camera.distance.toFixed(1)}`;
      refs.physics.textContent = snapshot.physicsBackend;
      refs.fps.textContent = String(Math.round(snapshot.fps));
      refs.tier.textContent = snapshot.qualityTier;
      refs.hint.textContent = snapshot.controlsHint;
      for (const btn of refs.modeBtns) {
        btn.classList.toggle("active", btn.dataset.mode === snapshot.modeId);
      }
    },
    destroy() {
      root.remove();
    },
  };
}
