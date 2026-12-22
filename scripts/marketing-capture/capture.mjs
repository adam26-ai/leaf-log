import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { captureViewport, frameAt, layoutReplay, photoForFrame, validateParameters } from "./camera.mjs";
import { pickView } from "./visual-picker.mjs";
import { localDatabase, signInLocalOwner, redact } from "./local-auth.mjs";

const args = process.argv.slice(2);
const configFile = args.shift();
if (!configFile || configFile.startsWith("--")) {
  console.error("Usage: node scripts/marketing-capture/capture.mjs <parameters.json> [--scene ID] [--local-owner] [--storage-state FILE] [--preview] [--out DIRECTORY]");
  process.exit(1);
}
const selectedScenes = new Set();
let outputOverride, storageState, preview = false, localOwner = false, verifyKeyboard = false, pickAt, pickResult, verifyPicker = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--scene") selectedScenes.add(args[++i]);
  else if (args[i] === "--out") outputOverride = args[++i];
  else if (args[i] === "--storage-state") storageState = args[++i];
  else if (args[i] === "--preview") preview = true;
  else if (args[i] === "--local-owner") localOwner = true;
  else if (args[i] === "--verify-keyboard") verifyKeyboard = true;
  else if (args[i] === "--pick-at") pickAt = Number(args[++i]);
  else if (args[i] === "--pick-result") pickResult = path.resolve(args[++i]);
  else if (args[i] === "--verify-picker") verifyPicker = true;
  else throw new Error(`Unknown argument ${args[i]}`);
}
const file = path.resolve(configFile);
const project = validateParameters(JSON.parse(fs.readFileSync(file, "utf8")));
const base = new URL(project.baseUrl ?? "http://localhost:3000");
if (base.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) throw new Error("The capture bridge requires a localhost development server.");
const out = outputOverride ? path.resolve(outputOverride) : path.resolve(path.dirname(file), project.outputDir ?? "clips");
const scenes = project.scenes.filter(scene => !selectedScenes.size || selectedScenes.has(scene.id));
if (!scenes.length || [...selectedScenes].some(id => !scenes.some(scene => scene.id === id))) throw new Error("A selected scene was not found in the capture project.");
const picking = pickAt !== undefined;
if (picking && (scenes.length !== 1 || !pickResult || !Number.isFinite(pickAt) || pickAt < 0 || pickAt > scenes[0].duration)) throw new Error("Choose a single valid scene time and picker result file.");
fs.mkdirSync(out, { recursive: true });
const { width, height, fps, deviceScaleFactor: dpr } = project.output;
const viewport = captureViewport(project.output);

function flightUrl(id) { return new URL(`/flights/${encodeURIComponent(id)}?capture=1`, base).href; }
async function waitFor(page, predicate, argument, context, timeout = 60000) {
  try { await page.waitForFunction(predicate, argument, { timeout, polling: 100 }); }
  catch { throw new Error(`Timed out waiting for ${context}.`); }
}

async function setupScene(context, scene, existingPage) {
  const page = existingPage ?? await context.newPage();
  const failures = [];
  const isMap = raw => {
    const url = new URL(raw);
    return url.hostname.endsWith("maptiler.com") || url.hostname.endsWith("openfreemap.org") || (url.hostname === "s3.amazonaws.com" && url.pathname.startsWith("/elevation-tiles-prod/"));
  };
  page.on("response", response => {
    if (isMap(response.url()) && response.status() >= 400) failures.push(`${new URL(response.url()).hostname} HTTP ${response.status()}`);
  });
  page.on("requestfailed", request => {
    if (isMap(request.url()) && request.failure()?.errorText !== "net::ERR_ABORTED") failures.push(`${new URL(request.url()).hostname} ${request.failure()?.errorText}`);
  });
  page.on("pageerror", error => failures.push(redact(error.message)));
  try {
    await page.goto(flightUrl(scene.flightId), { waitUntil: "domcontentloaded", timeout: 60000 });
    await waitFor(page, () => Boolean(window.leafReplayCapture?.state().selectedFlightId), null, `authorized replay ${scene.flightId}`);
    const options = { basemap: scene.basemap, track: scene.track, speed: scene.speed, dayExpanded: scene.dayExpanded ?? false };
    await page.evaluate(options => window.leafReplayCapture.prepare(options), options);
    await waitFor(page, args => {
      const state = window.leafReplayCapture.state();
      return !state.discovering && state.basemap === args.basemap && state.dayExpanded === args.dayExpanded;
    }, options, "replay companion discovery and basemap");
    if (scene.visiblePilots || scene.visibleFlightIds) {
      let visiblePilots = scene.visiblePilots, visibleFlightIds = scene.visibleFlightIds;
      if (picking) {
        const available = await page.evaluate(() => window.leafReplayCapture.state().flights);
        visibleFlightIds = visibleFlightIds?.filter(id => available.some(flight => flight.id === id));
        visiblePilots = visiblePilots?.filter(pilot => available.some(flight => flight.name === pilot || flight.ownerId === pilot));
      }
      await page.evaluate(options => window.leafReplayCapture.prepare(options), { ...options, visiblePilots, visibleFlightIds });
    }
    await waitFor(page, () => window.leafReplayCapture.state().ready, null, "terrain, real replay tracks and photos");
    const state = await page.evaluate(() => window.leafReplayCapture.state());
    if (state.failures.length) throw new Error("A selected replay or photo request failed.");
    if (!picking) for (const event of scene.xc ?? []) {
      if (!event.shape) continue;
      const frame = frameAt(scene, event.at);
      const flight = state.flights.find(f => f.id === frame.selectedFlightId);
      if (!flight?.xcShapes.includes(event.shape)) throw new Error(`Route ${event.shape} is unavailable for flight ${frame.selectedFlightId}.`);
    }
    if (!picking) {
      for (const key of scene.keyframes) if (key.replayTime < state.start || key.replayTime > state.end) throw new Error(`Replay time ${key.replayTime} outside ${state.start}–${state.end}.`);
      if (scene.photos?.enabled && scene.photos.filenames?.some(name => !state.photos.some(p => p.filename === name))) throw new Error("A requested geotagged photo is unavailable for this scene.");
    }

    // Set the actual map's CSS height to match the requested capture area. The
    // browser renders its own canvas at devicePixelRatio; screenshot pixels
    // are already the final resolution, including native DOM controls.
    const clip = await page.evaluate(layoutReplay, { output: project.output, region: scene.region });
    const canvas = await page.locator(".flight-replay-map canvas.maplibregl-canvas").evaluate(el => ({ width: el.width, height: el.height, ratio: window.devicePixelRatio, bounds: el.getBoundingClientRect().toJSON() }));
    if (canvas.width < Math.round(canvas.bounds.width * canvas.ratio) - 2 || canvas.height < Math.round(canvas.bounds.height * canvas.ratio) - 2) throw new Error("The map canvas could not render at the requested native pixel density.");
    if (failures.length) throw new Error(`Renderer error: ${failures.join(", ")}`);
    const session = await context.newCDPSession(page);
    return { page, state, clip, failures, session };
  } catch (error) { await page.close(); throw error; }
}

async function capturePixels(page, session, clip, frame, photoChanged, method, measure = false) {
  const start = performance.now();
  let deadline;
  try {
    await Promise.race([
      page.evaluate(frame => window.leafReplayCapture.frame(frame), frame),
      new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error(`The viewer did not commit replay time ${frame.time}.`)), 35000); }),
    ]);
  } finally { clearTimeout(deadline); }
  const drawn = performance.now();
  if (photoChanged) {
    // Wait for the actual image in the live map overlay to decode.
    await page.evaluate(async clip => {
      const visible = [...document.images].filter(image => {
        const box = image.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.right > clip.x && box.left < clip.x + clip.width && box.bottom > clip.y && box.top < clip.y + clip.height;
      });
      await Promise.all(visible.map(image => image.decode()));
    }, clip);
  }
  // Directly copy the composed native browser surface. Chrome's fast PNG
  // encoder changes compression effort only; the pixel data stays lossless.
  const screenshot = () => page.screenshot({ type: "png", clip, scale: "device", animations: "allow", caret: "hide", timeout: 30000 });
  if (method.customCrop) {
    // Render the entire real viewport at the density of the tightest crop.
    // Each frame is sampled directly from Chrome, then spatially downsampled
    // to the final output size. No generated or interpolated video frames.
    const result = await screenshot();
    const sourceWidth = result.readUInt32BE(16), sourceHeight = result.readUInt32BE(20);
    if (sourceWidth < width - 2 || sourceHeight < height - 2) throw new Error("Crop did not contain enough native pixels for the requested output.");
    return await sharp(result).resize(width, height, { fit: "fill", kernel: "lanczos3" }).png({ compressionLevel: 1 }).toBuffer();
  }
  let buffer;
  if (method.direct) {
    const result = await session.send("Page.captureScreenshot", {
      format: "png", fromSurface: true, captureBeyondViewport: false,
      clip: { ...clip, scale: dpr }, optimizeForSpeed: true,
    });
    buffer = Buffer.from(result.data, "base64");
    if (buffer.readUInt32BE(16) !== width || buffer.readUInt32BE(20) !== height) {
      console.log(`Direct capture yielded ${buffer.readUInt32BE(16)}×${buffer.readUInt32BE(20)}; using the native browser screenshot API.`);
      method.direct = false;
      buffer = await screenshot();
    }
  } else buffer = await screenshot();
  if (method.direct && (!method.checked || measure)) {
    // Verify the fast compositor copy against Playwright's native screenshot
    // on the stationary requested frame before using it for video recording.
    const reference = await screenshot();
    const [a, b] = await Promise.all([sharp(buffer).removeAlpha().raw().toBuffer(), sharp(reference).removeAlpha().raw().toBuffer()]);
    let difference = 0;
    for (let i = 0; i < a.length; i++) difference += Math.abs(a[i] - b[i]);
    const mean = difference / a.length;
    console.log(`Fast capture vs native screenshot: mean RGB difference ${mean.toFixed(3)}.`);
    if (mean > 0.5) { method.direct = false; console.log("Using the native screenshot API for the remainder of this scene."); }
    method.checked = true;
    // The first frame always uses the reference native pixels.
    buffer = reference;
  }
  if (buffer.readUInt32BE(16) !== width || buffer.readUInt32BE(20) !== height) throw new Error(`Native screenshot was ${buffer.readUInt32BE(16)}×${buffer.readUInt32BE(20)}, expected ${width}×${height}.`);
  if (measure) console.log(`Frame render ${Math.round(drawn - start)} ms; capture ${Math.round(performance.now() - drawn)} ms.`);
  return buffer;
}

function encodeClip(output) {
  const available = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8", windowsHide: true }).stdout ?? "";
  const codec = project.output.encoder === "libx264" || !available.includes("h264_nvenc")
    ? ["-c:v", "libx264", "-preset", "fast", "-crf", "15"]
    : ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "15", "-b:v", "0"];
  const proc = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "pipe:0", "-an", ...codec, "-pix_fmt", "yuv420p", "-profile:v", "high", "-movflags", "+faststart", output], { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
  return { proc, closed: once(proc, "close") };
}

async function renderScene(context, scene) {
  const { page, state, clip, failures, session } = await setupScene(context, scene);
  const method = { direct: true, checked: false, customCrop: scene.keyframes.some(key => key.crop) };
  try {
    console.log(`${scene.id}: flight ${state.flightId}, native ${width}×${height} / ${fps} fps, ${state.flights.filter(f => f.visible).length} visible flights, ${state.photos.length} geotagged photos`);
    if (verifyKeyboard) {
      await page.evaluate(frame => window.leafReplayCapture.frame(frame), frameAt(scene, 0));
      const canvas = page.locator(".flight-replay-map canvas.maplibregl-canvas");
      const read = () => page.evaluate(() => window.leafReplayCapture.state().map.camera);
      await canvas.focus();
      const before = await read();
      for (const key of ["e", "r", "Equal"]) await page.keyboard.down(key);
      await page.waitForTimeout(650);
      for (const key of ["e", "r", "Equal"]) await page.keyboard.up(key);
      await page.waitForTimeout(1000);
      const rotated = await read();
      if (!(rotated.bearing > before.bearing + 2 && rotated.pitch > before.pitch + 1 && rotated.zoom > before.zoom + 0.05)) throw new Error("Held camera rotation, tilt or zoom did not move the live map.");
      const cameraButton = page.getByRole("button", { name: /^Camera:/ });
      await cameraButton.hover();
      await page.getByRole("button", { name: "Orbit", exact: true }).click();
      await canvas.focus();
      const beforePan = await read();
      await page.keyboard.down("d");
      await page.waitForTimeout(550);
      await page.keyboard.up("d");
      await page.waitForTimeout(1000);
      await page.getByRole("button", { name: /^Camera: Fixed/ }).waitFor();
      const panned = await read();
      if (Math.hypot(beforePan.center[0] - panned.center[0], beforePan.center[1] - panned.center[1]) < 0.00001) throw new Error("Held camera pan did not move the live map.");
      console.log("Verified native keyboard rotation, tilt, zoom, pan and Orbit → Fixed transition.");
      return;
    }
    if (preview) {
      console.log(JSON.stringify({ scene: scene.id, state }, null, 2));
      for (const seconds of [0, scene.duration / 2, Math.max(0, scene.duration - 1 / fps)]) {
        const frame = frameAt(scene, seconds, clip);
        const photo = scene.photos?.enabled && state.photos.find(p => scene.photos.filenames?.includes(p.filename) && Math.abs(p.time - frame.time) < 200);
        if (photo) frame.photoId = photo.id;
        const buffer = await capturePixels(page, session, frame.crop ?? clip, frame, true, method, true);
        fs.writeFileSync(path.join(out, `${scene.id}-preview-${seconds.toFixed(2)}.png`), buffer);
      }
      return;
    }
    const count = Math.round(scene.duration * fps);
    const output = path.join(out, `${scene.id}.mp4`);
    const partial = path.join(out, `${scene.id}.partial.mp4`);
    const { proc, closed } = encodeClip(partial);
    let previous = frameAt(scene, 0).time - 1e-6, active = null, previousPhoto = null;
    try {
      for (let i = 0; i < count; i++) {
        const seconds = i / fps;
        const frame = frameAt(scene, seconds, clip);
        active = photoForFrame(scene, state.photos, frame, previous, active, seconds);
        previous = frame.time;
        frame.photoId = active?.id ?? null;
        const buffer = await capturePixels(page, session, frame.crop ?? clip, frame, i === 0 || previousPhoto !== frame.photoId, method);
        previousPhoto = frame.photoId;
        if (failures.length) throw new Error(`Capture stopped before writing frame ${i}: ${failures.join(", ")}`);
        if (!proc.stdin.write(buffer)) await once(proc.stdin, "drain");
        if (i % fps === 0 || i === count - 1) console.log(`${scene.id}: ${i + 1}/${count} real rendered frames`);
      }
      proc.stdin.end();
      const [code] = await closed;
      if (code !== 0) throw new Error(`FFmpeg failed (${code}).`);
      const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames,r_frame_rate", "-of", "json", partial], { encoding: "utf8", windowsHide: true });
      const stream = JSON.parse(probe.stdout).streams[0];
      if (stream.width !== width || stream.height !== height || Number(stream.nb_frames) !== count || stream.r_frame_rate !== `${fps}/1`) throw new Error("Encoded clip does not match the requested frame count or resolution.");
      fs.renameSync(partial, output);
      console.log(`Saved ${output}`);
    } catch (error) {
      proc.stdin.destroy();
      proc.kill();
      await closed.catch(() => {});
      throw error;
    }
  } finally { await page.close(); }
}

async function main() {
  const db = localOwner ? await localDatabase() : null;
  let browser, cancelled = false;
  const cancel = message => {
    if (message?.type !== "cancel-picker") return;
    cancelled = true;
    void browser?.close().catch(() => {});
  };
  if (picking) process.on("message", cancel);
  const contexts = new Map();
  try {
    browser = await chromium.launch({ channel: "chrome", headless: !picking || verifyPicker, args: ["--enable-gpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", ...(picking ? [`--window-size=${viewport.width + 24},${viewport.height + 100}`] : [])] });
    if (cancelled) return;
    for (const scene of scenes) {
      const owner = db ? await db.flight.findUnique({ where: { id: scene.flightId }, select: { owner: { select: { id: true, user: { select: { email: true } } } } } }) : null;
      if (db && !owner?.owner.user.email) throw new Error(`Local source flight ${scene.flightId} or its pilot is unavailable.`);
      const sceneDpr = picking ? dpr : Math.max(dpr, Math.ceil(width / Math.min(width / dpr, ...scene.keyframes.flatMap(key => key.crop ? [key.crop.width] : []))));
      const ownerId = `${owner?.owner.id ?? "default"}:${sceneDpr}`;
      let context = contexts.get(ownerId);
      let pickerPage;
      if (!context) {
        context = await browser.newContext({ viewport, deviceScaleFactor: sceneDpr, ...(storageState ? { storageState: path.resolve(storageState) } : {}) });
        contexts.set(ownerId, context);
        if (owner) pickerPage = await signInLocalOwner(context, owner.owner.user.email, flightUrl(scene.flightId), base, picking);
      }
      if (picking) {
        const { page, state } = await setupScene(context, scene, pickerPage);
        console.log("Visual picker ready. Position the real map, scrub the flight, and use the toolbar to save the view.");
        const result = await pickView(page, scene, pickAt, state, { verify: verifyPicker });
        if (result) {
          fs.writeFileSync(pickResult, JSON.stringify(result));
          console.log("Visual keyframe captured.");
        }
        await page.close().catch(() => {});
      } else await renderScene(context, scene);
    }
    if (!preview && !picking) fs.writeFileSync(path.join(out, "capture-parameters.json"), JSON.stringify(project, null, 2) + "\n");
  } catch (error) {
    if (!cancelled) throw error;
  } finally {
    if (picking) process.off("message", cancel);
    await browser?.close();
    await db?.$disconnect();
  }
}

main().catch(error => { console.error(redact(error.message)); process.exitCode = 1; });
