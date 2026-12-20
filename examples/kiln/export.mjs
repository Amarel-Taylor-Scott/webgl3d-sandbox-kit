import { writeFile } from "node:fs/promises";
import { bakeFinish, finishes } from "../../src/webgl3d_sandbox_kit/templates/core/kiln.js";
import { packMaps } from "./pack.js";

const [id, path, seed = "42", size = "512"] = process.argv.slice(2);
if (!path || !path.endsWith(".zip") || !/^\d+$/.test(seed) || !/^\d+$/.test(size) || process.argv.length > 6) {
  console.error("Usage: node examples/kiln/export.mjs FINISH NEW.zip [SEED] [SIZE]");
  console.error(finishes.map(item => item.id).join(", "));
  process.exitCode = 2;
} else {
  try {
    const maps = bakeFinish(id, { size: Number(size), seed: Number(seed) });
    await writeFile(path, await packMaps(maps), { flag: "wx" });
    console.log("Wrote " + path);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
