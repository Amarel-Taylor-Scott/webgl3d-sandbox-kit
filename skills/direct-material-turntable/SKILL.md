---
name: direct-material-turntable
description: Direct and check a looping 3D product or material turntable. Use for fixed-step frame capture, a visible pause at the seam or a matched look comparison under controlled light.
---

# Direct a turntable

Pick a visible landmark off the axis of rotation. Use it to check motion against a stable rim or silhouette. A rotationally symmetric object in a plain finish can look stationary. In that case, change only the lighting direction or introduce an asymmetric detail to demonstrate motion.

For a complete rotation over N exported frames, use angles `2*pi*i/N` with indices 0 through N-1. Render N once more as an independent comparison to frame 0. Exclude that comparison frame from playback. In Kiln, call `window.kilnFrame(i)` with N = 240. Capture the WebGL canvas at a fixed viewport and pixel ratio. Use zero-padded names such as `frame-000.png`. For a quick check, capture every tenth frame and compare frame 240 separately.

Run `python scripts/loop.py frames --closure check-240.png` with Python 3.10+ and Pillow. Keep the closure PNG outside the frame directory. The tool compares equally sized frames in filename order, with alpha composited onto gray. It reports differences on a small proxy and a full-resolution closure comparison.

- If the last-to-first jump is zero while the object moved during the run, check for a duplicated endpoint.
- If the independent closure differs, seek out of order and check random streams, simulation warmup, accumulated transforms and auto-exposure.
- If the wrap jump is unusually large, inspect the last two frames and first two. Check for a missed frame before changing the curve.
- For a finish comparison, lock shape, seed, angle, camera and exposure. Save the same angles in both versions. Choose the one that retains the intended detail at the delivery size.

Include the frame count, stride, visible motion and measured closure in the handoff. A matching closure alone says little about intermediate shimmer or creative quality.
