---
name: webgl3d-sandbox-kit
description: Domain-agnostic, grid-governed WebGL 3D sandbox scaffold with a pure headless deterministic simulation kernel, procedural PBR materials, and virtual-clock capture guard.
---

# webgl3d-sandbox-kit

Scaffold, validate, test, and serve deterministic Three.js `0.187.0` ESM 3D sandboxes (`isometric_board`, `voxel_volume`, `orbit_inspect`) governed by `config/spatial_3d_grid.json`.

## Guardrails
- Keep `kernel3d.js`, `collision3d.js`, `volume_gen.js`, and `camera_rig.js` free of Three.js and DOM imports so headless tests stay deterministic under Node.
- Enforce disk-space guards on `/__save_frame` and `window.__setFrame(frameIndex, { capture: true })`; low-space capture writes fail with HTTP `507`.
- Keep operational Python free of hardcoded numeric magic literals and enforce domain-agnostic naming, em-dash, and template contract gates.
- Default to `builtin_deterministic` physics; only enable `rapier_optional` via `runtime_config.json` with an injected `window.__SANDBOX_3D_PHYSICS_ADAPTER__`.

## Workflow
1. Inspect active grid settings and ledger: `PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli grid-status`.
2. Scaffold a workspace: `PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli init ./sandbox-voxel --mode voxel_volume --seed 42071` (or `isometric_board`, `orbit_inspect`).
3. Validate conformance contracts: `PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli validate ./sandbox-voxel`.
4. Serve locally with health and capture disk-guard endpoints: `PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli serve ./sandbox-voxel --port 4173`.
5. Export turntable camera keyframes and scene preset metadata: `PYTHONPATH=src python3 -m webgl3d_sandbox_kit.cli export-turntable ./hero_orbit.json --preset studio_hero_orbit --mode orbit_inspect`.
6. Run deterministic verification tests: `PYTHONPATH=src python3 -m pytest -q` and `npm test` (`node --test tests/test_kernel3d_determinism.mjs`).
