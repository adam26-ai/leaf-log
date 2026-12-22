export const REGIONS = ["map", "profile", "timeline", "statistics"];
const SPEEDS = [1, 4, 8, 16, 32, 64, 128];
const BASEMAPS = ["satellite", "hybrid", "topo", "monochrome", "streets"];
const ROUTES = [null, "open", "free-triangle", "fai-triangle"];
const EASINGS = ["linear", "smoothstep", "smootherstep"];

export function captureViewport(output) {
  return {
    width: Math.ceil((output.width / output.deviceScaleFactor + 8) / 0.8),
    height: output.height / output.deviceScaleFactor + 620,
  };
}

/** Both the iframe editor and the renderer use the same CSS geometry. */
export async function layoutReplay({ output, region }, doc = document) {
  const win = doc.defaultView, cssWidth = output.width / output.deviceScaleFactor, cssHeight = output.height / output.deviceScaleFactor;
  const style = doc.createElement("style");
  doc.getElementById("leaf-capture-layout")?.remove();
  style.id = "leaf-capture-layout";
  style.textContent = `html {overflow:hidden!important} nextjs-portal {display:none!important} .flight-replay-map {min-height:0!important;max-height:none!important;height:${cssHeight}px!important}`;
  doc.head.append(style);
  const box = name => {
    const element = doc.querySelector(`[data-capture-region="${name}"]`);
    if (!element) throw new Error(`Capture region ${name} is unavailable.`);
    return element.getBoundingClientRect();
  };
  const bounds = () => {
    const map = box("map"), top = region === "statistics" ? box("statistics").top : map.top;
    const bottom = region === "profile" ? box("profile").bottom : region === "timeline" ? box("timeline").bottom : map.bottom;
    return { map, top, bottom };
  };
  const settle = () => new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
  win.scrollTo(0, 0);
  await doc.fonts.ready;
  await settle();
  const initial = bounds();
  const mapHeight = cssHeight - (initial.bottom - initial.top - initial.map.height);
  if (mapHeight < 240) throw new Error("The capture region leaves insufficient map height at this output size.");
  style.textContent += `.flight-replay-map {height:${mapHeight}px!important}`;
  for (const button of doc.querySelectorAll('button[aria-label="Palette lab"]')) button.style.display = "none";
  await settle();
  const { map, top } = bounds();
  return { x: Math.round(map.x + (map.width - cssWidth) / 2), y: Math.round(top), width: cssWidth, height: cssHeight };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function finite(value, name) { assert(Number.isFinite(value), `${name} must be a finite number.`); }

export function validateParameters(project) {
  const { width, height, fps, deviceScaleFactor } = project.output ?? {};
  assert(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width % 2 === 0 && height % 2 === 0, "Output width and height must be positive even integers.");
  assert(Number.isInteger(fps) && fps > 0 && fps <= 120, "Output fps must be from 1 to 120.");
  assert([1, 2, 3].includes(deviceScaleFactor) && width % deviceScaleFactor === 0 && height % deviceScaleFactor === 0, "Output size must divide exactly by the device scale factor (1, 2 or 3).");
  assert(project.version === 1 && Array.isArray(project.scenes) && project.scenes.length, "Provide a version 1 capture project with at least one scene.");
  const names = new Set();
  const viewport = captureViewport(project.output);
  for (const scene of project.scenes) {
    const prefix = `Scene ${scene.id}`;
    assert(typeof scene.id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(scene.id) && !names.has(scene.id), `${prefix}: use a unique filename-safe ID.`);
    names.add(scene.id);
    assert(typeof scene.flightId === "string" && /^[A-Za-z0-9_-]+$/.test(scene.flightId), `${prefix}: invalid source flight ID.`);
    assert(REGIONS.includes(scene.region), `${prefix}: invalid capture region.`);
    assert(SPEEDS.includes(scene.speed) && BASEMAPS.includes(scene.basemap) && ["full", "elapsed"].includes(scene.track), `${prefix}: invalid playback speed, map or track setting.`);
    finite(scene.duration, `${prefix} duration`);
    assert(scene.duration > 0 && Math.round(scene.duration * fps) >= 2, `${prefix}: duration must cover at least two frames.`);
    assert(Array.isArray(scene.keyframes) && scene.keyframes.length >= 2, `${prefix}: provide at least two keyframes.`);
    assert(scene.keyframes[0].at === 0 && scene.keyframes.at(-1).at === scene.duration, `${prefix}: keyframes must cover the complete scene duration.`);
    let previous = -Infinity;
    for (const keyframe of scene.keyframes) {
      finite(keyframe.at, `${prefix} keyframe time`);
      finite(keyframe.replayTime, `${prefix} replay time`);
      assert(keyframe.at > previous, `${prefix}: keyframe times must increase.`);
      previous = keyframe.at;
      const camera = keyframe.camera;
      assert(camera && (camera.center === null || (Array.isArray(camera.center) && camera.center.length === 2)), `${prefix}: camera center must be null (pilot) or [longitude, latitude].`);
      for (const value of [camera.zoom, camera.bearing, camera.pitch, ...(camera.center ?? [])]) finite(value, `${prefix} camera`);
      assert(camera.zoom >= 0 && camera.zoom <= 22 && camera.pitch >= 0 && camera.pitch <= 80, `${prefix}: camera zoom or pitch out of range.`);
      if (camera.center !== null) assert(Math.abs(camera.center[0]) <= 180 && Math.abs(camera.center[1]) <= 85, `${prefix}: invalid longitude/latitude.`);
      if (camera.elevation !== undefined) finite(camera.elevation, `${prefix} camera elevation`);
      if (camera.padding) for (const side of ["top", "bottom", "left", "right"]) assert(Number.isFinite(camera.padding[side]) && camera.padding[side] >= 0, `${prefix}: invalid camera padding.`);
      assert(EASINGS.includes(keyframe.ease ?? "smoothstep") && EASINGS.includes(keyframe.replayEase ?? "linear"), `${prefix}: invalid keyframe easing.`);
      if (keyframe.crop) {
        const { x, y, width: w, height: h } = keyframe.crop;
        assert([x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= viewport.width + 0.01 && y + h <= viewport.height + 0.01, `${prefix}: crop must fit inside the viewer.`);
        assert(Math.abs(w * height / width - h) < 0.05, `${prefix}: crop must match the output aspect ratio.`);
      }
    }
    for (const keyframe of scene.keyframes) {
      const camera = scene.keyframes[0].camera;
      assert((keyframe.camera.center === null) === (camera.center === null), `${prefix}: use the same target type (pilot or geographic center) throughout a clip.`);
      assert((keyframe.camera.elevation === undefined) === (camera.elevation === undefined) && Boolean(keyframe.camera.padding) === Boolean(camera.padding), `${prefix}: supply optional elevation and padding consistently in all keyframes.`);
    }
    for (const event of scene.xc ?? []) assert(Number.isFinite(event.at) && event.at >= 0 && event.at <= scene.duration && ROUTES.includes(event.shape), `${prefix}: invalid XC event.`);
    for (const event of scene.selection ?? []) assert(Number.isFinite(event.at) && event.at >= 0 && event.at <= scene.duration && typeof event.flightId === "string", `${prefix}: invalid pilot selection event.`);
  }
  return project;
}

function ease(t, mode) {
  if (mode === "smoothstep") return t * t * (3 - 2 * t);
  if (mode === "smootherstep") return t * t * t * (10 + t * (-15 + 6 * t));
  return t;
}
const lerp = (a, b, t) => a + (b - a) * t;
function latest(events, t) { return events?.filter(event => event.at <= t).sort((a, b) => b.at - a.at)[0]; }

/** Evaluate a single requested frame. No image interpolation occurs here. */
export function frameAt(scene, time, defaultCrop) {
  const t = Math.max(0, Math.min(scene.duration, time));
  const index = Math.max(1, scene.keyframes.findIndex(frame => frame.at >= t));
  const a = scene.keyframes[index - 1], b = scene.keyframes[index];
  const progress = (t - a.at) / (b.at - a.at);
  const c = ease(progress, b.ease ?? "smoothstep"), r = ease(progress, b.replayEase ?? "linear");
  const ca = a.camera, cb = b.camera;
  const camera = {
    center: ca.center === null ? null : [lerp(ca.center[0], cb.center[0], c), lerp(ca.center[1], cb.center[1], c)],
    zoom: lerp(ca.zoom, cb.zoom, c), pitch: lerp(ca.pitch, cb.pitch, c), bearing: lerp(ca.bearing, cb.bearing, c),
  };
  if (ca.elevation !== undefined) camera.elevation = lerp(ca.elevation, cb.elevation, c);
  if (ca.padding) camera.padding = Object.fromEntries(Object.keys(ca.padding).map(side => [side, lerp(ca.padding[side], cb.padding[side], c)]));
  const cropA = a.crop ?? defaultCrop, cropB = b.crop ?? defaultCrop;
  const crop = cropA && cropB ? Object.fromEntries(["x", "y", "width", "height"].map(key => [key, lerp(cropA[key], cropB[key], c)])) : undefined;
  return {
    time: lerp(a.replayTime, b.replayTime, r), camera,
    selectedFlightId: latest(scene.selection, t)?.flightId ?? scene.selectedFlightId ?? scene.flightId,
    xcShape: latest(scene.xc, t)?.shape ?? null,
    photoId: null,
    ...(crop ? { crop } : {}),
  };
}

/** Simulate geotag encounters in output seconds, so the native photo preview
 * holds for the same amount of video time on a fast or slow capture machine. */
export function photoForFrame(scene, photos, frame, previous, active, seconds) {
  if (!scene.photos?.enabled) return null;
  const match = photos.filter(photo => (!scene.photos.filenames?.length || scene.photos.filenames.includes(photo.filename)) && previous < photo.time && frame.time >= photo.time);
  if (match.length) return { id: match[0].id, until: seconds + (scene.photos.holdSeconds ?? 2.5) };
  return active && seconds < active.until ? active : null;
}
