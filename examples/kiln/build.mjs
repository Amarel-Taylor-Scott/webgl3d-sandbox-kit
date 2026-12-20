// Assemble a single HTML file. The optional local Three.js package embeds
// the two ES modules and the upstream license for fully offline playback.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(here, "../..");
const read = path => readFile(path, "utf8");
const moduleUrl = text => "data:text/javascript;base64," + Buffer.from(text).toString("base64");
const config = JSON.parse(await read(join(root, "config/spatial_3d_grid.json")));
const three = config.pinned_dependencies.three;
const imports = {
  three: three.entry_url,
  "kiln/maps": moduleUrl(await read(join(root, "src/webgl3d_sandbox_kit/templates/core/kiln.js"))),
  "kiln/pack": moduleUrl(await read(join(here, "pack.js"))),
};
let notice = await read(join(root, "LICENSE"));
const args = process.argv.slice(2);
const orbit = args[0] === "--orbit";
if (orbit) args.shift();
if (args.length > 1) throw Error("Usage: node examples/kiln/build.mjs [--orbit] [three-package-folder]");
if (args[0]) {
  const folder = resolve(args[0]);
  const core = await read(join(folder, "build/three.core.js"));
  const wrapper = await read(join(folder, "build/three.module.js"));
  const revision = three.version.split(".")[1];
  if (!core.includes("const REVISION = '" + revision + "'") || !wrapper.includes("'./three.core.js'")) {
    throw Error("Use the unminified Three.js " + three.version + " distribution");
  }
  imports["three/core"] = moduleUrl(core);
  imports.three = moduleUrl(wrapper.replaceAll("'./three.core.js'", "'three/core'"));
  notice += "\n" + await read(join(folder, "LICENSE"));
}
if (orbit) imports["kiln/metrics"] = moduleUrl(await read(join(here, "metrics.js")));
const entry = orbit ? "orbit.js" : "viewer.js";
const viewer = (await read(join(here, "stage.js"))) + "\n" + await read(join(here, entry));
const html = (await read(join(here, orbit ? "orbit.html" : "template.html")))
  .replace("/* IMPORT_MAP */", () => JSON.stringify({ imports }))
  .replace("/* VIEWER */", () => viewer)
  .replace("<!-- LICENSES -->", () => "<!--\n" + notice.replaceAll("--", "- -") + "\n-->");
const folder = join(root, "dist");
await mkdir(folder, { recursive: true });
const target = orbit ? "kiln-orbit.html" : "kiln.html";
await writeFile(join(folder, target), html);
console.log("Open dist/" + target + (args[0] ? " (offline)" : " (loads Three.js from jsDelivr)"));
