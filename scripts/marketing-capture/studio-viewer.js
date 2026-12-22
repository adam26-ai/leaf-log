// The live viewer is a same-origin iframe of the actual local application.
// All camera and replay operations use the same bridge as the native renderer.
let viewerGeneration = 0, liveApi = null, defaultCrop = null, workingCrop = null;
let viewerScale = 1, pendingFrame = null, drawing = null, livePlaying = false;
let baseline = null, followOverride = false, viewerLoading = false, savingView = false;
const viewerFrame = $("flightViewer");

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function until(test, message, generation) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline && generation === viewerGeneration) {
    const result = test();
    if (result) return result;
    await wait(100);
  }
  throw Error(message);
}

function fitViewer() {
  if (offline) return;
  const area = $("viewerStage"), surface = $("viewerSurface"), viewport = captureViewport(project.output);
  viewerScale = Math.min(area.clientWidth / viewport.width, Math.max(330, window.innerHeight - (document.fullscreenElement ? 0 : 285)) / viewport.height);
  if (!(viewerScale > 0)) return;
  surface.style.width = viewport.width * viewerScale + "px";
  surface.style.height = viewport.height * viewerScale + "px";
  viewerFrame.style.width = viewport.width + "px";
  viewerFrame.style.height = viewport.height + "px";
  viewerFrame.style.transform = `scale(${viewerScale})`;
  showCrop();
}

function showCrop() {
  const element = $("cropFrame");
  element.hidden = !workingCrop;
  if (!workingCrop) return;
  for (const [key, value] of Object.entries({ left: workingCrop.x, top: workingCrop.y, width: workingCrop.width, height: workingCrop.height })) element.style[key] = value * viewerScale + "px";
}

function updateViewerButtons() {
  const disabled = offline || !liveApi || viewerLoading || savingView || polling;
  $("addKeyframe").disabled = offline ? polling : disabled;
  $("positionKeyframe").disabled = offline ? polling : disabled;
  $("resetCrop").disabled = disabled;
  $("followPilot").disabled = disabled;
  $("playToggle").disabled = offline ? false : disabled;
  $("renderScene").disabled = $("renderAll").disabled = $("previewScene").disabled = offline || polling || viewerLoading || savingView;
  $("refreshViewer").disabled = viewerLoading || savingView || polling;
  for (const id of ["scenes", "sceneFields", "outputFields", "takeFolder", "keyMarkers", "keyframeFields", "extraFields"]) $(id).inert = savingView || polling;
  $("playhead").disabled = savingView;
}

function viewerSettings(scene) {
  return { basemap: scene.basemap, track: scene.track, speed: scene.speed, dayExpanded: scene.dayExpanded ?? false };
}

async function openViewer() {
  if (offline) return;
  const generation = ++viewerGeneration, scene = current();
  stopLivePlayback();
  liveApi = null; pendingFrame = null; drawing = null; defaultCrop = workingCrop = null;
  viewerLoading = true;
  $("viewerLoading").hidden = false;
  $("viewerLoading").textContent = "Opening the real flight viewer…";
  $("viewerSurface").hidden = true;
  viewerFrame.src = "about:blank";
  updateViewerButtons();
  try {
    const result = await request("/api/viewer", { project, sceneId: scene.id });
    if (generation !== viewerGeneration) return;
    viewerFrame.src = result.src;
    // The iframe is resized before its layout is measured, so browser layout
    // and the output capture viewport have identical CSS dimensions.
    $("viewerSurface").hidden = false;
    fitViewer();
    const api = await until(() => {
      const candidate = viewerFrame.contentWindow?.leafReplayCapture;
      return candidate?.state().flightId === scene.flightId && candidate.state().selectedFlightId ? candidate : null;
    }, "The flight viewer did not load. Check the local app and source flight ID.", generation);
    const settings = viewerSettings(scene);
    await api.prepare(settings);
    await until(() => { const state = api.state(); return !state.discovering && state.basemap === settings.basemap && state.dayExpanded === settings.dayExpanded; }, "Flight discovery did not finish.", generation);
    if (generation !== viewerGeneration) return;
    const available = api.state().flights;
    const visibleFlightIds = scene.visibleFlightIds?.filter(id => available.some(flight => flight.id === id));
    const visiblePilots = scene.visiblePilots?.filter(id => available.some(flight => flight.ownerId === id || flight.name === id));
    if (visibleFlightIds || visiblePilots) await api.prepare({ ...settings, visibleFlightIds, visiblePilots });
    defaultCrop = await layoutReplay({ output: project.output, region: scene.region }, viewerFrame.contentDocument);
    await until(() => api.state().ready, "The terrain and flight tracks did not finish loading.", generation);
    if (generation !== viewerGeneration) return;
    liveApi = api;
    $("viewerLoading").hidden = true;
    fitViewer();
    viewerLoading = false;
    updateViewerButtons();
    await drawFrame(playhead, true);
    status("Drag the map or crop and save a keyframe.");
  } catch (error) {
    if (generation !== viewerGeneration) return;
    liveApi = null; viewerLoading = false;
    $("viewerLoading").hidden = false;
    $("viewerSurface").hidden = true;
    $("viewerLoading").textContent = error.message;
    updateViewerButtons();
    status(error.message, true);
  }
}

function usablePreview(scene, at, snapshot) {
  const frame = frameAt(scene, at, defaultCrop);
  frame.time = Math.max(snapshot.start, Math.min(snapshot.end, frame.time));
  const selected = snapshot.flights.find(flight => flight.id === frame.selectedFlightId && flight.visible && flight.loaded);
  if (!selected) frame.selectedFlightId = scene.flightId;
  if (frame.xcShape && !selected?.xcShapes.includes(frame.xcShape)) frame.xcShape = null;
  if (scene.photos?.enabled) {
    // Preview photo encounters consistently when scrubbing in either direction.
    const photo = snapshot.photos.filter(photo => !scene.photos.filenames?.length || scene.photos.filenames.includes(photo.filename))
      .find(photo => {
        // Invert the monotonic section of the scripted timeline to find the
        // output time of the encounter, then apply the requested hold.
        const frames = scene.keyframes;
        const i = frames.findIndex((key, index) => index > 0 && frames[index - 1].replayTime <= photo.time && key.replayTime >= photo.time);
        if (i < 1) return false;
        let low = frames[i - 1].at, high = frames[i].at;
        for (let iteration = 0; iteration < 18; iteration++) {
          const middle = (low + high) / 2;
          if (frameAt(scene, middle).time < photo.time) low = middle; else high = middle;
        }
        return at >= high && at < high + (scene.photos.holdSeconds ?? 2.5);
      });
    if (photo) frame.photoId = photo.id;
  }
  return frame;
}

function drawFrame(at, release = true) {
  if (!liveApi || savingView) return Promise.resolve();
  pendingFrame = { at, release };
  if (drawing) return drawing;
  const generation = viewerGeneration, api = liveApi;
  const task = (async () => {
    while (pendingFrame && generation === viewerGeneration) {
      const command = pendingFrame;
      pendingFrame = null;
      const frame = usablePreview(current(), command.at, api.state());
      await api.frame(frame, true);
      if (generation !== viewerGeneration) return;
      workingCrop = structuredClone(frame.crop ?? defaultCrop);
      showCrop();
      if (command.release && !pendingFrame) {
        api.release();
        await wait(50);
        baseline = api.state().map?.camera;
        followOverride = false;
        $("followPilot").checked = current().keyframes[0].camera.center === null;
      }
    }
  })().catch(error => {
    if (generation === viewerGeneration) { stopLivePlayback(); status(error.message, true); }
  }).finally(() => { if (generation === viewerGeneration) drawing = null; });
  drawing = task;
  return task;
}

function stopLivePlayback() {
  livePlaying = false;
  if (liveApi && !drawing) {
    try { liveApi.release(); } catch { /* a frame is finishing */ }
  }
  if (!offline) updatePlayButton();
}

export async function toggleLivePlayback() {
  if (!liveApi || savingView || viewerLoading) return;
  if (livePlaying) {
    stopLivePlayback();
    await drawFrame(playhead, true);
    return;
  }
  if (playhead >= current().duration) updatePlayhead(0);
  const start = performance.now(), from = playhead, generation = viewerGeneration;
  livePlaying = true;
  updatePlayButton();
  while (livePlaying && generation === viewerGeneration) {
    const at = Math.min(current().duration, from + (performance.now() - start) / 1000);
    updatePlayhead(at);
    await drawFrame(at, at >= current().duration);
    if (at >= current().duration) { stopLivePlayback(); break; }
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
}

const wrapLongitude = longitude => ((((longitude + 180) % 360) + 360) % 360) - 180;
function cameraFromState(camera, reference, follow) {
  const result = { center: follow ? null : camera.center.map((value, i) => i === 0 ? wrapLongitude(value) : value), zoom: camera.zoom, pitch: camera.pitch, bearing: reference.bearing + wrapLongitude(camera.bearing - reference.bearing) };
  if (!follow) { result.elevation = camera.elevation; result.padding = camera.padding; }
  return result;
}

export async function saveCurrentView(at) {
  if (!liveApi || savingView || viewerLoading || polling) return;
  const generation = viewerGeneration, scene = current(), api = liveApi;
  stopLivePlayback();
  if (drawing) await drawing;
  if (generation !== viewerGeneration || savingView || scene !== current()) return;
  if (api.state().discovering) { status("Wait for the additional flights to load.", true); return; }
  const snapshot = api.state(), crop = structuredClone(workingCrop ?? defaultCrop);
  if (!snapshot.map?.camera?.center) return;
  const movedCenter = baseline?.center && Math.hypot(snapshot.map.camera.center[0] - baseline.center[0], snapshot.map.camera.center[1] - baseline.center[1]) > 0.0001;
  const follow = $("followPilot").checked && (followOverride || !movedCenter);
  savingView = true;
  updateViewerButtons();
  try {
    const original = frameAt(scene, at, defaultCrop);
    const existing = scene.keyframes.find(key => Math.abs(key.at - at) < 1e-6);
    const camera = cameraFromState(snapshot.map.camera, original.camera, follow);
    const keys = [];
    const convert = !follow && scene.keyframes.some(key => key.camera.center === null || key.camera.elevation === undefined || !key.camera.padding);
    for (const key of scene.keyframes) {
      if (key === existing) continue;
      const replayTime = Math.max(snapshot.start, Math.min(snapshot.end, key.replayTime));
      let nextCamera = key.camera;
      if (convert) {
        const resolved = await api.frame(usablePreview(scene, key.at, snapshot), true);
        nextCamera = cameraFromState(resolved.camera, key.camera, false);
      } else if (follow) nextCamera = { center: null, zoom: key.camera.zoom, bearing: key.camera.bearing, pitch: key.camera.pitch };
      keys.push({ ...key, replayTime, camera: nextCamera });
    }
    if (generation !== viewerGeneration) return;
    keys.push({ ...existing, at, replayTime: snapshot.time, camera, crop });
    keys.sort((a, b) => a.at - b.at);
    const visible = new Set(snapshot.flights.filter(flight => flight.visible && flight.loaded).map(flight => flight.id));
    const selection = (scene.selection ?? []).filter(event => event.at !== at && visible.has(event.flightId));
    if (snapshot.selectedFlightId) selection.push({ at, flightId: snapshot.selectedFlightId });
    const xc = (scene.xc ?? []).filter(event => event.at !== at);
    if (snapshot.xcShape !== original.xcShape || scene.xc?.some(event => event.at === at)) xc.push({ at, shape: snapshot.xcShape ?? null });
    const updated = { ...scene, keyframes: keys, basemap: snapshot.basemap, track: snapshot.track ?? scene.track, speed: snapshot.speed ?? scene.speed, dayExpanded: snapshot.dayExpanded, visibleFlightIds: [...visible].filter(id => id !== scene.flightId), selection: selection.sort((a, b) => a.at - b.at), xc: xc.sort((a, b) => a.at - b.at) };
    delete updated.visiblePilots;
    const updatedProject = { ...project, scenes: project.scenes.map(item => item === scene ? updated : item) };
    validateParameters(updatedProject);
    await request("/api/save", { project: updatedProject });
    project.scenes[index] = updated;
    selectedKeyframe = keys.find(key => key.at === at);
    updatePlayhead(at);
    refreshMarkers(); refreshKeyframe(); refreshFields(); refreshExtras(); refreshNavigation(); store();
    status("Keyframe saved.");
  } catch (error) { status(error.message, true); }
  finally {
    savingView = false;
    updateViewerButtons();
    if (generation === viewerGeneration) await drawFrame(playhead, true);
  }
}

export function initializeLiveViewer() {
  if (offline) return;
  new ResizeObserver(fitViewer).observe($("viewerStage"));
  window.addEventListener("resize", fitViewer);
  document.addEventListener("fullscreenchange", fitViewer);
  $("refreshViewer").onclick = () => void openViewer();
  $("followPilot").onchange = () => { followOverride = true; };
  $("resetCrop").onclick = () => { if (defaultCrop) { workingCrop = structuredClone(defaultCrop); showCrop(); } };
  setInterval(() => {
    if (!liveApi || viewerLoading || savingView) return;
    const snapshot = liveApi.state();
    $("viewerTime").textContent = "Flight replay " + format(snapshot.time);
    if (baseline && snapshot.map?.camera?.center && !followOverride && !drawing && !livePlaying && $("followPilot").checked) {
      const currentCenter = snapshot.map.camera.center;
      if (Math.hypot(currentCenter[0] - baseline.center[0], currentCenter[1] - baseline.center[1]) > 0.0001) $("followPilot").checked = false;
    }
  }, 200);
  for (const handle of $("cropFrame").querySelectorAll("[data-corner]")) {
    handle.addEventListener("pointerdown", event => {
      if (!workingCrop || drawing || viewerLoading || savingView) return;
      stopLivePlayback();
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      const start = { ...workingCrop }, x0 = event.clientX, y0 = event.clientY, corner = handle.dataset.corner;
      const viewport = captureViewport(project.output), aspect = project.output.width / project.output.height;
      const move = moveEvent => {
        const dx = (moveEvent.clientX - x0) / viewerScale, dy = (moveEvent.clientY - y0) / viewerScale;
        if (corner === "move") {
          workingCrop = { ...start, x: Math.max(0, Math.min(viewport.width - start.width, start.x + dx)), y: Math.max(0, Math.min(viewport.height - start.height, start.y + dy)) };
        } else {
          const left = corner.endsWith("w"), top = corner.startsWith("n");
          const anchorX = left ? start.x + start.width : start.x, anchorY = top ? start.y + start.height : start.y;
          const deltaWidth = dx * (left ? -1 : 1), deltaHeight = dy * (top ? -1 : 1) * aspect;
          const change = Math.abs(deltaWidth) >= Math.abs(deltaHeight) ? deltaWidth : deltaHeight;
          const limit = Math.min(left ? anchorX : viewport.width - anchorX, (top ? anchorY : viewport.height - anchorY) * aspect);
          const min = Math.min(limit, project.output.width / 6);
          const width = Math.max(min, Math.min(limit, start.width + change)), height = width / aspect;
          workingCrop = { x: left ? anchorX - width : anchorX, y: top ? anchorY - height : anchorY, width, height };
        }
        showCrop();
      };
      const finish = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("lostpointercapture", finish); };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("lostpointercapture", finish);
    });
  }
}
