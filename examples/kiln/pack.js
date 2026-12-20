// PNG and ZIP writers for this fixed set of maps. Browser and Node share the
// byte order, scanline orientation and 16-bit height path.
const utf8 = text => new TextEncoder().encode(text);

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function integer(value, length, littleEndian) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  if (length === 4) view.setUint32(0, value, littleEndian);
  else view.setUint16(0, value, littleEndian);
  return bytes;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function crc32(bytes) {
  let sum = 0xffffffff;
  for (const byte of bytes) sum = crcTable[(sum ^ byte) & 255] ^ (sum >>> 8);
  return (sum ^ 0xffffffff) >>> 0;
}

const big = value => integer(value, 4, false);

function chunk(name, data) {
  const payload = join([utf8(name), data]);
  return join([big(data.length), payload, big(crc32(payload))]);
}

async function png(maps, name) {
  const { size } = maps;
  const channels = { albedo: 4, roughness: 1, normal: 4, height: 2 }[name];
  const stride = 1 + size * channels;
  const rows = new Uint8Array(size * stride);
  const values = maps[name];
  const view = new DataView(rows.buffer);
  for (let y = 0; y < size; y++) {
    // Filter 0. Flip from bottom-first UVs to top-first PNG scanlines once.
    const offset = y * stride + 1;
    const start = (size - 1 - y) * size;
    if (name === "height") {
      for (let x = 0; x < size; x++) view.setUint16(offset + x * 2, values[start + x], false);
    } else {
      rows.set(values.subarray(start * channels, (start + size) * channels), offset);
    }
  }
  const compressed = new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"));
  const data = new Uint8Array(await new Response(compressed).arrayBuffer());
  const header = join([big(size), big(size), [name === "height" ? 16 : 8, channels === 4 ? 6 : 0, 0, 0, 0]]);
  const parts = [[137, 80, 78, 71, 13, 10, 26, 10], chunk("IHDR", header)];
  if (name === "albedo") parts.push(chunk("sRGB", [0]));
  return join([...parts, chunk("IDAT", data), chunk("IEND", [])]);
}

const word = x => integer(x, 2, true);
const dword = x => integer(x, 4, true);

// PNGs are compressed already. Store the five known files with a fixed date.
function storeZip(files) {
  const local = [], directory = [];
  let offset = 0;
  for (const [name, data] of files) {
    const filename = utf8(name);
    const common = [word(20), word(0), word(0), word(0), word(33), dword(crc32(data)),
      dword(data.length), dword(data.length), word(filename.length), word(0)];
    const header = join([dword(0x04034b50), ...common, filename]);
    local.push(header, data);
    directory.push(join([dword(0x02014b50), word(20), ...common,
      word(0), word(0), word(0), dword(0), dword(offset), filename]));
    offset += header.length + data.length;
  }
  const index = join(directory);
  return join([...local, index, dword(0x06054b50), word(0), word(0), word(files.length),
    word(files.length), dword(index.length), dword(offset), word(0)]);
}

export async function packMaps(maps) {
  const { id, size, seed, scale } = maps;
  const recipe = {
    version: "kiln/1", id, size, seed, scale, metalness: 0,
    channels: {
      albedo: "sRGB RGBA8", roughness: "linear gray8, absolute",
      height: "linear gray16, elevation = (sample / 65535 - 0.5) * scale",
      normal: "linear RGBA8 tangent space, +Y along increasing V",
    },
    layout: "PNG row 0 is the top edge. Repeat both axes over a unit square.",
  };
  const files = [["recipe.json", utf8(JSON.stringify(recipe, null, 2) + "\n")]];
  for (const name of Object.keys(recipe.channels)) {
    files.push([name + ".png", await png(maps, name)]);
  }
  return storeZip(files);
}
