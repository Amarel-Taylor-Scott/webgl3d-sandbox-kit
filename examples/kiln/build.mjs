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
if (process.argv.length > 3) throw Error("Usage: node examples/kiln/build.mjs [three-package-folder]");
if (process.argv[2]) {
  const folder = resolve(process.argv[2]);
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
const viewer = await read(join(here, "viewer.js"));
const html = (await read(join(here, "template.html")))
  .replace("/* IMPORT_MAP */", () => JSON.stringify({ imports }))
  .replace("/* VIEWER */", () => viewer)
  .replace("<!-- LICENSES -->", () => "<!--\n" + notice.replaceAll("--", "- -") + "\n-->");
const folder = join(root, "dist");
await mkdir(folder, { recursive: true });
await writeFile(join(folder, "kiln.html"), html);
console.log("Open dist/kiln.html " + (process.argv[2] ? "(offline)" : "(loads Three.js from jsDelivr)"));
