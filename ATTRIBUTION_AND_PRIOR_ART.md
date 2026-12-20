# Attribution, Prior Art, and Originality Notice

This repository contains **original, clean-room JavaScript and Python standard library implementations** released under the MIT License (`LICENSE`). No third-party textures, models, or audio files are bundled.

| Concept Used | Foundational Author(s) / Standard | Reference | Our Implementation |
| :--- | :--- | :--- | :--- |
| Fast Voxel Traversal (`DDA`) | J. Amanatides & A. Woo (1987) | *Eurographics '87*, ray-voxel grid traversal | Pure headless ray-voxel picking inside `volume_gen.js` / `collision3d.js`. |
| WebGL Scene Rendering (External Import Map) | Three.js contributors (MIT License) | Pinned Three.js `0.187.0` ESM import map (not vendored) | Optional browser renderer consuming procedural `CanvasTexture` PBR maps. |
| Optional Physics Adapter Slot | Rapier (`dimforge`, Apache-2.0; not bundled) | Adapter interface slot only | Zero bundled WASM or physics binaries. |
| Fixed-Timestep Headless Kernel | G. Fiedler (2004) | *Fix Your Timestep* pattern | Zero-DOM deterministic kernel verified under `node --test`. |

Please report any missing attribution or license notice issue via the repository tracker.
