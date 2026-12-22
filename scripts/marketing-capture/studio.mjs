import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateParameters } from "./camera.mjs";
import { openViewerSession } from "./viewer-session.mjs";

const directory = path.dirname(fileURLToPath(import.meta.url));
const [input, ...args] = process.argv.slice(2);
if (!input) throw new Error("Usage: node scripts/marketing-capture/studio.mjs <parameters.json> [--local-owner] [--port 3035] [--export]");
const projectFile = path.resolve(input);
const projectDir = path.dirname(projectFile);
const port = Number(args.includes("--port") ? args[args.indexOf("--port") + 1] : 3035);
const localOwner = args.includes("--local-owner");
let project = validateParameters(JSON.parse(fs.readFileSync(projectFile, "utf8")));
let job = { running: false, log: "", result: null, kind: "render", preview: false };
let viewerOpening = Promise.resolve();
let viewerRequests = 0;
const projectRoot = `${projectDir}${path.sep}`;

function clipDirectory(config) {
  const resolved = path.resolve(projectDir, config.outputDir ?? "clips");
  if (!resolved.startsWith(projectRoot)) throw new Error("Choose a clip output directory inside this capture project.");
  return resolved;
}
function page(offline) {
  const html = fs.readFileSync(path.join(directory, "studio.html"), "utf8");
  const cameraSource = fs.readFileSync(path.join(directory, "camera.mjs"), "utf8").replace(/^export /gm, "");
  const viewerSource = fs.readFileSync(path.join(directory, "studio-viewer.js"), "utf8").replace(/^export /gm, "");
  const bootstrap = { project, offline, apiPrefix: "/capture-studio", clipPrefix: offline ? `${path.relative(projectDir, clipDirectory(project)).replaceAll("\\", "/")}/` : "/capture-studio/clips/" };
  return html.replace("/* BOOTSTRAP */", `window.captureBootstrap = ${JSON.stringify(bootstrap).replaceAll("<", "\\u003c")};`)
    .replace("/* CAMERA_SOURCE */", () => cameraSource)
    .replace("/* VIEWER_SOURCE */", () => viewerSource);
}
function exportReview() { fs.writeFileSync(path.join(projectDir, "review.html"), page(true)); }
if (args.includes("--export")) { exportReview(); console.log(path.join(projectDir, "review.html")); process.exit(0); }

function json(res, status, value) { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); }
async function body(req) {
  let input = "";
  for await (const chunk of req) {
    input += chunk;
    if (input.length > 2_000_000) throw new Error("Capture project is too large.");
  }
  return JSON.parse(input);
}
function save(config) {
  validateParameters(config);
  clipDirectory(config);
  fs.writeFileSync(projectFile, JSON.stringify(config, null, 2) + "\n");
  project = config;
  exportReview();
}
function render(config, ids, preview = false) {
  if (job.running || viewerRequests) throw new Error("Wait for the current capture or viewer opening to finish.");
  if (ids.some(id => !config.scenes.some(scene => scene.id === id))) throw new Error("Unknown capture scene.");
  save(config);
  job = { running: true, log: "", result: null, kind: "render", preview };
  const child = spawn(process.execPath, [path.join(directory, "capture.mjs"), projectFile, ...ids.flatMap(id => ["--scene", id]), ...(localOwner ? ["--local-owner"] : []), ...(preview ? ["--preview", "--out", path.join(clipDirectory(project), "previews")] : [])], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { job.log = (job.log + chunk.toString()).slice(-22000); });
  child.on("error", error => { job.log += `\n${error.message}`; job.running = false; job.result = 1; });
  child.on("close", code => { job.running = false; job.result = code; });
}

function video(req, res, name) {
  if (!project.scenes.some(scene => `${scene.id}.mp4` === name)) return json(res, 404, { error: "Unknown scene" });
  const file = path.join(clipDirectory(project), name);
  if (!fs.existsSync(file)) return json(res, 404, { error: "Clip has not been rendered" });
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
  if (!range) { res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": size, "Accept-Ranges": "bytes", "Cache-Control": "no-store" }); fs.createReadStream(file).pipe(res); return; }
  const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
  if (start > end) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); res.end(); return; }
  res.writeHead(206, { "Content-Type": "video/mp4", "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
  fs.createReadStream(file, { start, end }).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    const appOrigin = new URL(project.baseUrl ?? "http://localhost:3000").origin;
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(302, { Location: appOrigin + "/capture-studio", "Cache-Control": "no-store" }); res.end(); return;
    }
    if (!url.pathname.startsWith("/studio")) return json(res, 404, { error: "Use the local Capture Studio." });
    url.pathname = url.pathname.slice("/studio".length) || "/";
    if (req.method === "GET" && url.pathname === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(page(false)); }
    else if (req.method === "GET" && url.pathname === "/api/status") json(res, 200, job);
    else if (req.method === "GET" && url.pathname === "/api/previews") {
      const sceneId = url.searchParams.get("scene");
      const scene = project.scenes.find(item => item.id === sceneId);
      const folder = path.join(clipDirectory(project), "previews");
      const files = scene && fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.startsWith(`${scene.id}-preview-`) && name.endsWith(".png")).sort((a, b) => parseFloat(a.split("-preview-").at(-1)) - parseFloat(b.split("-preview-").at(-1))) : [];
      json(res, 200, files);
    }
    else if (req.method === "GET" && url.pathname.startsWith("/clips/")) video(req, res, decodeURIComponent(url.pathname.slice(7)));
    else if (req.method === "GET" && url.pathname.startsWith("/previews/")) {
      const name = decodeURIComponent(url.pathname.slice(10));
      if (!/^[a-z0-9-]+-preview-\d+\.\d+\.png$/.test(name) || !project.scenes.some(scene => name.startsWith(`${scene.id}-preview-`))) return json(res, 404, { error: "Unknown preview" });
      const file = path.join(clipDirectory(project), "previews", name);
      if (!fs.existsSync(file)) return json(res, 404, { error: "Preview unavailable" });
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" }); fs.createReadStream(file).pipe(res);
    }
    else if (req.method === "POST" && ["/api/save", "/api/render", "/api/viewer"].includes(url.pathname)) {
      if (req.headers.origin !== appOrigin || !req.headers["content-type"]?.startsWith("application/json")) return json(res, 403, { error: "Use the local capture studio." });
      const data = await body(req);
      if (url.pathname === "/api/save") { save(data.project); json(res, 200, { ok: true }); }
      else if (url.pathname === "/api/render") { render(data.project, data.ids ?? [], data.preview === true); json(res, 202, { ok: true }); }
      else {
        if (job.running) throw new Error("Wait for the current render before opening another source.");
        validateParameters(data.project);
        const scene = data.project.scenes.find(scene => scene.id === data.sceneId);
        if (!scene) throw new Error("Unknown source scene.");
        if (new URL(data.project.baseUrl ?? "http://localhost:3000").origin !== appOrigin) throw new Error("Use the project's local app origin.");
        viewerRequests++;
        const opening = viewerOpening.then(() => openViewerSession(data.project, scene, req.headers.cookie, localOwner));
        viewerOpening = opening.catch(() => {});
        let opened;
        try { opened = await opening; } finally { viewerRequests--; }
        if (opened.cookies.length) res.setHeader("Set-Cookie", opened.cookies);
        json(res, 200, { src: opened.src });
      }
    } else json(res, 404, { error: "Not found" });
  } catch (error) { json(res, 400, { error: error.message }); }
});
server.listen(port, "localhost", () => console.log(`Leaf Log Capture Studio http://localhost:${port}`));
