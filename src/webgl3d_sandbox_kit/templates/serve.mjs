import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

function parseArgs(argv) {
  const opts = {
    root: process.cwd(),
    host: "127.0.0.1",
    port: 4173,
    captureDir: "",
    minFreeBytes: null,
    rootMinFreeBytes: null,
    maxPayloadBytes: null,
    authToken: process.env.SANDBOX_AUTH_TOKEN || "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && argv[i + 1]) {
      opts.root = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === "--host" && argv[i + 1]) {
      opts.host = argv[i + 1];
      i += 1;
    } else if (arg === "--port" && argv[i + 1]) {
      opts.port = Number(argv[i + 1]);
      i += 1;
    } else if (arg === "--capture-dir" && argv[i + 1]) {
      opts.captureDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === "--min-free-bytes" && argv[i + 1]) {
      opts.minFreeBytes = Number(argv[i + 1]);
      i += 1;
    } else if (arg === "--root-min-free-bytes" && argv[i + 1]) {
      opts.rootMinFreeBytes = Number(argv[i + 1]);
      i += 1;
    } else if (arg === "--max-payload-bytes" && argv[i + 1]) {
      opts.maxPayloadBytes = Number(argv[i + 1]);
      i += 1;
    } else if (arg === "--auth-token" && argv[i + 1]) {
      opts.authToken = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

function loadRuntimeConfig(rootDir) {
  const cfgPath = path.join(rootDir, "runtime_config.json");
  if (!fs.existsSync(cfgPath)) {
    return {
      mode_id: "unknown",
      capture: {
        disk_guard_min_free_bytes: 12884901888,
        disk_guard_root_min_free_bytes: 21474836480,
        max_payload_bytes: 16777216,
      },
    };
  }
  return JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
}

function nearestExistingDir(targetPath) {
  let probe = path.resolve(targetPath);
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  return probe;
}

function isOnRootMount(probePath) {
  try {
    const rootDev = fs.statSync("/").dev;
    const probeDev = fs.statSync(probePath).dev;
    return rootDev === probeDev;
  } catch {
    return true;
  }
}

export function evaluateDiskGuard(targetDir, opts, runtimeCfg) {
  const captureCfg = runtimeCfg.capture || {};
  const minDefault = opts.minFreeBytes ?? Number(captureCfg.disk_guard_min_free_bytes ?? 12884901888);
  const minRoot = opts.rootMinFreeBytes ?? Number(captureCfg.disk_guard_root_min_free_bytes ?? 21474836480);
  const resolved = path.resolve(targetDir);
  const probe = nearestExistingDir(resolved);
  const onRoot = isOnRootMount(probe);
  const stats = fs.statfsSync(probe);
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  const requiredBytes = onRoot ? Math.max(minDefault, minRoot) : minDefault;
  const allowed = freeBytes >= requiredBytes;
  return {
    target_dir: resolved,
    probe_dir: probe,
    is_root_filesystem: onRoot,
    free_bytes: freeBytes,
    min_required_bytes: requiredBytes,
    allowed,
    reason: allowed ? "ok" : "insufficient_free_disk_space",
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

function resolveCanonicalWithTail(targetPath) {
  const abs = path.resolve(targetPath);
  const tail = [];
  let cursor = abs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    tail.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return tail.length > 0 ? path.join(realBase, ...tail) : realBase;
}

function confinePathInsideBase(candidatePath, baseDir) {
  const baseReal = resolveCanonicalWithTail(baseDir);
  const candidateAbs = path.resolve(candidatePath);
  try {
    if (fs.existsSync(candidateAbs) && fs.lstatSync(candidateAbs).isSymbolicLink()) {
      return null;
    }
  } catch {
    return null;
  }
  const candidateReal = resolveCanonicalWithTail(candidateAbs);
  if (candidateReal !== baseReal && !candidateReal.startsWith(baseReal + path.sep)) {
    return null;
  }
  return candidateReal;
}

function buildAllowedHosts(bindHost) {
  const hosts = new Set(["127.0.0.1", "localhost", "::1"]);
  if (bindHost) {
    hosts.add(String(bindHost).toLowerCase().replace(/^\[|\]$/g, ""));
  }
  return hosts;
}

function parseHostnameFromHostHeader(hostHeader) {
  if (!hostHeader) return "";
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

function isAuthorizedRequest(req, allowedHosts, authToken, requireToken) {
  const reqHostname = parseHostnameFromHostHeader(req.headers.host);
  if (req.headers.host && (!reqHostname || !allowedHosts.has(reqHostname))) {
    return { ok: false, status: 403, error: "forbidden_host" };
  }
  const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (secFetchSite === "cross-site") {
    return { ok: false, status: 403, error: "cross_site_blocked" };
  }
  if (req.headers.origin) {
    try {
      const originHost = new URL(String(req.headers.origin)).hostname.toLowerCase().replace(/^\[|\]$/g, "");
      if (!allowedHosts.has(originHost)) {
        return { ok: false, status: 403, error: "forbidden_origin" };
      }
    } catch {
      return { ok: false, status: 403, error: "invalid_origin" };
    }
  }
  if (requireToken && authToken) {
    const provided = String(req.headers["x-sandbox-token"] || "");
    const expectedBuf = Buffer.from(authToken, "utf-8");
    const providedBuf = Buffer.from(provided, "utf-8");
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      return { ok: false, status: 401, error: "unauthorized_token" };
    }
  }
  return { ok: true };
}

function resolveSafeStaticPath(rootDir, urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) {
    return null;
  }
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const resolved = path.resolve(rootDir, relative);
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    return null;
  }
  return confinePathInsideBase(resolved, rootDir);
}

export function createSandboxServer(opts) {
  const rootDir = path.resolve(opts.root);
  const runtimeCfg = loadRuntimeConfig(rootDir);
  const captureDir = path.resolve(opts.captureDir || path.join(rootDir, "captures"));
  const maxPayload = opts.maxPayloadBytes ?? Number(runtimeCfg.capture?.max_payload_bytes ?? 16777216);
  const allowedHosts = buildAllowedHosts(opts.host || "127.0.0.1");
  const authToken = String(opts.authToken || "");

  return http.createServer(async (req, res) => {
    const hostCheck = isAuthorizedRequest(req, allowedHosts, authToken, false);
    if (!hostCheck.ok) {
      sendJson(res, hostCheck.status, { ok: false, error: hostCheck.error });
      return;
    }

    let reqUrl;
    try {
      reqUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    } catch {
      sendJson(res, 400, { ok: false, error: "invalid_request_url" });
      return;
    }
    const pathname = reqUrl.pathname;

    if (req.method === "GET" && pathname === "/health") {
      const guard = evaluateDiskGuard(captureDir, opts, runtimeCfg);
      sendJson(res, 200, {
        ok: true,
        mode_id: runtimeCfg.mode_id || "unknown",
        root: rootDir,
        capture_dir: captureDir,
        disk_guard: guard,
      });
      return;
    }

    if (req.method === "GET" && pathname === "/__capture_guard") {
      const requestedRaw = reqUrl.searchParams.get("target");
      const requestedTarget = requestedRaw ? path.resolve(requestedRaw) : captureDir;
      const confinedTarget = confinePathInsideBase(requestedTarget, captureDir);
      if (!confinedTarget) {
        sendJson(res, 400, { ok: false, error: "target_outside_capture_dir" });
        return;
      }
      const guard = evaluateDiskGuard(confinedTarget, opts, runtimeCfg);
      sendJson(res, guard.allowed ? 200 : 507, guard);
      return;
    }

    if (req.method === "POST" && pathname === "/__save_frame") {
      const writeAuth = isAuthorizedRequest(req, allowedHosts, authToken, Boolean(authToken));
      if (!writeAuth.ok) {
        sendJson(res, writeAuth.status, { ok: false, error: writeAuth.error });
        return;
      }
      let body;
      try {
        body = await readJsonBody(req, maxPayload);
      } catch (err) {
        const status = err.message === "payload_too_large" ? 413 : 400;
        sendJson(res, status, { ok: false, error: err.message });
        return;
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: "invalid_body_object" });
        return;
      }
      const requestedDir = body.targetDir ? path.resolve(String(body.targetDir)) : captureDir;
      const targetDir = confinePathInsideBase(requestedDir, captureDir);
      if (!targetDir) {
        sendJson(res, 400, { ok: false, error: "target_outside_capture_dir" });
        return;
      }
      const guard = evaluateDiskGuard(targetDir, opts, runtimeCfg);
      if (!guard.allowed) {
        sendJson(res, 507, { ok: false, error: "capture_refused_low_disk", disk_guard: guard });
        return;
      }
      const rawData = String(body.dataUrl || body.base64Png || "");
      const stripped = rawData.includes(",") ? rawData.split(",", 2)[1] : rawData;
      if (!stripped) {
        sendJson(res, 400, { ok: false, error: "missing_frame_payload" });
        return;
      }
      const rawFrame = body.frame === undefined ? 0 : Number(body.frame);
      if (!Number.isFinite(rawFrame) || !Number.isInteger(rawFrame) || rawFrame < 0) {
        sendJson(res, 400, { ok: false, error: "invalid_frame_index" });
        return;
      }
      const frameNum = rawFrame;
      const fileName = `frame_${String(frameNum).padStart(6, "0")}.png`;
      const outPath = path.resolve(targetDir, fileName);
      if (!outPath.startsWith(targetDir + path.sep)) {
        sendJson(res, 400, { ok: false, error: "invalid_output_path" });
        return;
      }
      fs.mkdirSync(targetDir, { recursive: true });
      const buf = Buffer.from(stripped, "base64");
      if (buf.length === 0) {
        sendJson(res, 400, { ok: false, error: "empty_decoded_payload" });
        return;
      }
      if (fs.existsSync(outPath) && fs.lstatSync(outPath).isSymbolicLink()) {
        sendJson(res, 400, { ok: false, error: "invalid_output_symlink" });
        return;
      }
      fs.writeFileSync(outPath, buf);
      sendJson(res, 200, {
        ok: true,
        path: outPath,
        bytes: buf.length,
        frame: frameNum,
        disk_guard: guard,
      });
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return;
    }

    const staticPath = resolveSafeStaticPath(rootDir, pathname);
    if (!staticPath || !fs.existsSync(staticPath) || fs.statSync(staticPath).isDirectory()) {
      sendJson(res, 404, { ok: false, error: "not_found", path: pathname });
      return;
    }
    const ext = path.extname(staticPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(staticPath).pipe(res);
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const server = createSandboxServer(opts);
  server.listen(opts.port, opts.host, () => {
    const addr = server.address();
    const actualPort = typeof addr === "object" && addr ? addr.port : opts.port;
    console.log(
      JSON.stringify({
        event: "server_ready",
        url: `http://${opts.host}:${actualPort}/`,
        root: opts.root,
        capture_dir: opts.captureDir || path.join(opts.root, "captures"),
      })
    );
  });
}
