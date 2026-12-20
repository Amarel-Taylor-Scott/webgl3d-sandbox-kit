# Kiln

Design a surface on a vessel, look for seams across a repeating tile, then export the same samples for Three.js or another renderer.

![The cobalt finish on a porcelain vessel with four map controls](studio.jpg)

## Which texture size survives a camera move?

Build the optional comparison from the repository root. Open **dist/kiln-orbit.html** in a WebGL2 browser.

```sh
node examples/kiln/build.mjs --orbit
```

For offline use, append the same local Three.js package folder used below. The separate output leaves the original viewer in place.

Choose two lettered samples and scrub the camera. Look for broken arcs, lost ochre centers and seams. Record your preference before revealing the sizes. The labels are shuffled on each load. The camera orbits a stationary vessel in 240 steps with fixed lighting, seed 42 and full relief.

**Measure 240 frames** renders each angle at 128, 256, 512 and 1024 px. It compares all displayed RGB values at 390 × 464 pixels, including the background, to the same angle rendered with a 1024 px map. The reference uses the same texture filtering as the other maps. The separate wrap check compares the reference at 360° and 0°. **Save JSON** exports every angle, the means and the threshold.

A map qualifies numerically if its mean absolute difference is at most 105% of the 512 px result. A separate visual check is essential. On one Chrome WebGL2 setup the errors were 2.892, 0.805 and 0.225 respectively, so 512 px was the smallest qualifying map. Repeat at the intended display size before generalizing. This comparison tests spatial error over a camera move. It does not measure temporal shimmer or GPU speed.

## Try it

From the repository root, use Node.js 22+ and a WebGL2 browser.

```sh
node examples/kiln/build.mjs
```

Open **dist/kiln.html**. This build loads the Three.js version pinned by the sandbox from jsDelivr. For a portable file with no network requests, supply a local copy of Three.js 0.187.0 including its LICENSE and unminified build folder.

```sh
npm install --no-save --package-lock=false --ignore-scripts three@0.187.0
node examples/kiln/build.mjs node_modules/three
```

Select a finish, then switch between the vessel, bowl and tile. Change **Studio light** to **Normal** or **Height** to see a 2 × 2 repeat. Drag or use the arrow keys on the 3D view. **Save still** saves the canvas as a PNG with a transparent background in studio mode.

**Export maps** saves the current seed, finish and resolution. The light and relief sliders adjust the preview only. The CLI produces the same four maps without a browser. Choose a new filename each time.

```sh
node examples/kiln/export.mjs cobalt fans.zip 42 512
node --test tests/test_kiln.mjs
```

Arguments are finish ID, destination ZIP, optional unsigned 32-bit seed and optional width from 16 to 1024. Defaults are 42 and 512. Keep the recipe and the generator revision together.

| Finish ID | Design | Try this comparison |
|---|---|---|
| cobalt | Overlapping porcelain fans | Watch one ochre center pass the side highlight. |
| ember | Iron speckles and a dipped rim | Move the key light across the transition in roughness. |
| celadon | A network of fine cracks | Compare the bowl with a 2 × 2 tile at the same seed. |
| flint | Dark fluting and gold-colored inlay | Move relief to zero and watch which marks remain. |
| strata | Marbled clay | Compare the same bands across the shoulder and the neck. |
| mosaic | Colored aggregate in pale cement | Change seed to redistribute the chips, then restore it. |

## Use in a project

In a newly generated sandbox, add `?finish=celadon` to the orbit inspector URL to change the rotating core. The other modes retain their palettes. To build a standalone material in a scaffold, use the local module.

```js
import * as THREE from "three";
import { bakeFinish, finishMaterial } from "./kiln.js";

const maps = bakeFinish("flint", { seed: 73, size: 512 });
const glaze = finishMaterial(THREE, maps);
mesh.material = glaze;
```

Dispose of the three textures and the material when the last consumer releases them. In the built-in material bank, `getFinish(id)` caches by finish and `dispose()` releases all the bank's maps.

The ZIP contains sRGB albedo, linear 8-bit roughness, linear 16-bit height and tangent-space RGB normals with positive green along increasing V. Height uses `(value / 65535 - 0.5) * scale` for a unit tile. The recipe stores the scale. PNG row zero is the top. The in-memory typed arrays begin at the bottom. Use a material roughness factor of one for absolute roughness. When displacing a mesh from height, applying the whole normal map again can double the slopes.

These are stylized recipes. The viewer perturbs normals on a smooth lathed form, so the relief slider leaves the silhouette intact. Procedural glazes here are dielectric, including the gold-colored paint. For another family, add a periodic function and a matching row to [kiln.js](../../src/webgl3d_sandbox_kit/templates/core/kiln.js). The tests iterate the registry.

## Review a shot

In the viewer console, `kilnFrame(60)` pauses playback at a quarter turn. The 10-second loop uses 240 frames at 24 fps. Capture 0 through 239 and use 240 as a separate closure check. For an exact comparison keep the viewport, display scale, controls, browser and GPU fixed.

Two portable skills include measurement tools. Each folder works on its own. Copy the whole folder into your agent's skills directory. The scripts use Python 3.10+ and Pillow.

- [Audit tile seams](../../skills/audit-tile-seams/SKILL.md) compares wrap jumps with the rest of each PNG.
- [Direct a material turntable](../../skills/direct-material-turntable/SKILL.md) checks frame steps, the loop boundary and an independent closing frame.
