---
name: audit-tile-seams
description: Evaluate repeat seams in procedural color, height, roughness or normal PNGs. Use when a material shows a border or a repeating grid under light, or before shipping a tiled map set.
---

# Audit a repeating finish

Start with the actual exported PNGs. Keep the seed, image size and orientation together. If the file represents an atlas of distinct patches, crop the intended repeat first.

With Python 3.10+ and Pillow installed, run `python scripts/seams.py albedo.png height.png roughness.png normal.png` from this skill folder, using the paths to the maps under review. The script reads non-interlaced and interlaced PNGs via Pillow. It measures raw code values, including 16-bit gray, in their native range.

Compare the average jump across each wrap with typical neighboring columns or rows. For a texel-centered repeat, the last column and the first lie one sample apart. Forcing them equal can make the pattern pause. A spike above the 95th percentile is a lead. A deliberate line or regular checker can also land there. A low average can miss a narrow fracture.

Inspect a 2 by 2 repeat under side lighting. If only the lit result shows a seam, inspect tangent handedness and wrapped neighbor sampling. Check green against an asymmetric ridge at a known UV. Mirror the test image deliberately to confirm the landmark moves. Changing both the V direction and green can preserve the local slope while moving the pattern.

Return the affected map, axis, seed, measured jump and reference percentile. When making a repair, rerun at the original size and at a smaller display scale. Report any remaining visual uncertainty.
