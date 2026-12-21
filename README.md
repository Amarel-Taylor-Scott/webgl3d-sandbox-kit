# webgl3d-sandbox-kit

Domain-agnostic, grid-governed WebGL 3D sandbox scaffold with a pure headless deterministic simulation kernel, three playable modes, procedural PBR materials, pinned Three.js ESM import maps, an optional Rapier physics adapter slot, a virtual-clock `__setFrame` capture hook, and a disk-space guard.

## Architecture

- **Pure headless 3D simulation (`kernel3d.js`, `collision3d.js`, `volume_gen.js`, `camera_rig.js`)**: Zero Three.js or DOM imports. All seeded generation, chunk/voxel face culling, AABB and voxel collision resolution, step-height climbing, ray-voxel DDA picking, camera clamps, and state hashing run directly under `node --test`.
- **Browser runtime (`main.js`, `materials_proc.js`, `env_lighting.js`, `hud3d.js`, `audio_foley3d.js`)**: Pinned Three.js `0.187.0` ESM import map with zero bundled image or audio assets. Generates procedural `CanvasTexture` PBR maps (albedo, roughness, bump) and optional Web Audio procedural foley at runtime.
- **Configuration Settings Grid (`config/spatial_3d_grid.json`)**: Single source of truth for viewport, camera, FOV, damping, chunk size, actor height/radius, gravity, step height, quality tiers, audio, and capture/disk-guard parameters. Managed by `NodeGrid`, `ParameterBounds`, and `GridLedger` with boundary auto-expansion.
- **Zero hardcoded magic literals & domain-agnostic naming**: Mechanically enforced via `ZeroHardcodedValuesAstGate`, `DomainAgnosticNamingGate`, `EmDashGate`, and `TemplateContractGate`.

## Three Playable Modes

| Mode | Description | Controls |
| --- | --- | --- |
| `isometric_board` | Orthographic stepped terrace board with plinths, ramp/step transitions, and beacon markers. | WASD/Arrows move actor, Space jump, Q/E rotate yaw, Wheel zoom, R reset |
| `voxel_volume` | Chunked 3D voxel volume with seeded fBm terrain strata, arches, face culling, and cell editing. | WASD/Arrows move, Space jump, Drag orbit, F/G remove or place voxel cell, R reset |
| `orbit_inspect` | Studio cyclorama turntable stage with a procedural multi-part modular assembly specimen. | Drag orbit, Wheel zoom, Q/E spin turntable, Space toggle auto-rotate, R reset |

## CLI Usage

```bash
# Inspect active configuration grid and cell ledger
PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli grid-status

# Scaffold a runnable workspace for any mode
PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli init ./sandbox-voxel --mode voxel_volume --seed 42071

# Validate a scaffolded workspace against conformance contracts
PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli validate ./sandbox-voxel

# Serve locally with health and capture disk-guard endpoints
PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli serve ./sandbox-voxel --port 4173

# Export procedural turntable camera keyframes, scene preset, and thumbnail spec JSON
PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli export-turntable ./hero_orbit.json \
  --preset studio_hero_orbit \
  --mode orbit_inspect \
  --keyframes 24 \
  --duration 8 \
  --easing ease_in_out_sine

# Export a self-contained glTF 2.0 procedural arena scene (embedded base64 binary buffer)
PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli export-gltf ./arena.gltf \
  --mode voxel_volume \
  --seed 42071 \
  --pillars 10

# Export a deterministic Godot 4 .tscn arena scene with StaticBody3D colliders and lighting
PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli export-godot ./arena.tscn \
  --mode voxel_volume \
  --seed 42071 \
  --pillars 10 \
  --scene-name VoxelArena
```

## Procedural glTF 2.0 and Godot 4 Exporters

`scene_export.py` and `config/scene_export_grid.json` provide pure-stdlib deterministic arena scene export with zero external 3D library dependencies:

- `export-gltf` generates a self-contained glTF 2.0 JSON document with 4-byte-aligned base64 binary buffers (`POSITION`, `NORMAL`, `INDICES`), three PBR metallic-roughness materials, and a fail-closed structural validator (`validate_gltf2_scene`).
- `export-godot` generates a Godot 4 `.tscn` scene with shared `BoxMesh`, `BoxShape3D`, `StandardMaterial3D`, `WorldEnvironment`, `DirectionalLight3D`, `Camera3D`, and paired `StaticBody3D` / `MeshInstance3D` / `CollisionShape3D` nodes carrying deterministic `layout_hash` metadata.

After installing with `pip install -e .`, invoke `webgl3d-sandbox-kit` directly.

## Virtual-Clock Capture Hook & Disk-Space Guard

Every scaffolded workspace registers `window.__setFrame(frameIndex, options)` in `main.js`. Calling `window.__setFrame(120)` resets deterministically from the initial seed, advances exactly 120 fixed ticks with the configured input tape, renders synchronously, and returns `{ frame, stateHash, camera, actor }`.

When `options.capture === true` or when POSTing frames to `/__save_frame` in `serve.mjs`, the server inspects free disk space on the target directory (and enforces a stricter floor when targeting `/`). Frame dumps onto low-free-space paths are refused with HTTP `507` and a JSON diagnostic payload.

## Optional Rapier Physics Adapter Slot

The browser runtime defaults to `builtin_deterministic` (`collision3d.js`) so behavior is 100% deterministic and zero-install. To wire `@dimforge/rapier3d-compat@0.21.0`, set `"physics_backend": "rapier_optional"` in `runtime_config.json` and pass an adapter implementation via `window.__SANDBOX_3D_PHYSICS_ADAPTER__`. If no adapter is installed, the runtime logs a diagnostic and falls back cleanly to the deterministic kernel.

## Testing

```bash
# Python conformance gates, grid runtime, scaffold, CLI, and server checks
PYTHONPATH=src python3 -m pytest -q

# Pure headless Node determinism, collision, volume gen, and camera clamp tests
node --test tests/test_kernel3d_determinism.mjs
```

## License

MIT. See [LICENSE](LICENSE).
