import { frameAt } from "./camera.mjs";

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const nearBearing = (bearing, reference) => reference + ((((bearing - reference + 180) % 360) + 360) % 360 - 180);

function usableFrame(scene, at, state) {
  const frame = frameAt(scene, at);
  frame.time = clamp(frame.time, state.start, state.end);
  const selected = state.flights.find(flight => flight.id === frame.selectedFlightId && flight.visible && flight.loaded);
  if (!selected) frame.selectedFlightId = scene.flightId;
  if (frame.xcShape && !selected?.xcShapes.includes(frame.xcShape)) frame.xcShape = null;
  return frame;
}

function savedCamera(camera, reference, fixed) {
  const angle = { zoom: camera.zoom, pitch: camera.pitch, bearing: nearBearing(camera.bearing, reference.bearing) };
  if (!fixed) return { center: null, ...angle };
  const [longitude, latitude] = camera.center;
  return { center: [((((longitude + 180) % 360) + 360) % 360) - 180, latitude], ...angle, elevation: camera.elevation, padding: camera.padding };
}

/** Position the real viewer before letting the operator drive its normal controls. */
async function position(page, frame) {
  return page.evaluate(frame => window.leafReplayCapture.frame(frame), frame);
}

export async function pickView(page, scene, at, initialState, { verify = false } = {}) {
  const initial = usableFrame(scene, at, initialState);
  await position(page, initial);
  // Release the scripted transport. The previously positioned camera stays put
  // and the real map gestures, keyboard controls and slider are interactive.
  await page.evaluate(settings => window.leafReplayCapture.prepare(settings), { basemap: scene.basemap, track: scene.track, speed: scene.speed });
  await page.bringToFront();

  let settle;
  const chosen = new Promise(resolve => { settle = resolve; });
  const closed = () => settle(null);
  const cancelled = message => { if (message?.type === "cancel-picker") settle(null); };
  page.once("close", closed);
  process.on("message", cancelled);
  try {
    await page.exposeBinding("leafStudioPick", (source, action, snapshot) => {
      if (source.frame !== page.mainFrame()) return;
      if (action === "cancel") settle(null);
      else if ((action === "fixed" || action === "follow") && snapshot?.flightId === scene.flightId && snapshot.map?.camera?.center) settle({ action, snapshot });
    });
    await page.evaluate(({ title, at }) => {
      const bar = document.createElement("div");
      bar.id = "leaf-studio-picker";
      bar.setAttribute("role", "group");
      bar.setAttribute("aria-label", "Visual keyframe picker");
      bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;background:#172e3c;color:white;font:14px system-ui,sans-serif;box-shadow:0 4px 16px #0004;";
      const description = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = `${title} · keyframe at ${at.toFixed(2)} s`;
      heading.style.cssText = "display:block;font-size:15px";
      const details = document.createElement("div");
      details.style.cssText = "margin-top:4px;color:#c1e3f3;font-size:12px";
      description.append(heading, details);
      const buttons = document.createElement("div");
      buttons.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center";
      const instruction = document.createElement("span");
      instruction.textContent = "Scrub the replay timeline · click map, then WASD / Q E / R F / + −";
      instruction.style.cssText = "color:#c1e3f3;font-size:12px;max-width:290px";
      function button(label, action, primary = false) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.style.cssText = `padding:10px 13px;border:0;border-radius:6px;background:${primary ? "#b8f300" : "#39596a"};color:${primary ? "#1e3200" : "white"};font:650 13px system-ui,sans-serif;cursor:pointer`;
        button.onclick = () => {
          const snapshot = window.leafReplayCapture?.state();
          if (action !== "cancel" && !snapshot?.map?.camera?.center) return;
          for (const control of buttons.querySelectorAll("button")) control.disabled = true;
          heading.textContent = action === "cancel" ? "Closing picker…" : "Saving the keyframe…";
          void window.leafStudioPick(action, snapshot);
        };
        buttons.append(button);
      }
      buttons.append(instruction);
      button("Use exact view", "fixed", true);
      button("Follow pilot with this angle", "follow");
      button("Cancel", "cancel");
      bar.append(description, buttons);
      document.body.append(bar);
      function update() {
        const state = window.leafReplayCapture?.state();
        const camera = state?.map?.camera;
        if (!camera) return;
        details.textContent = `Replay ${state.time.toFixed(2)} s · zoom ${camera.zoom.toFixed(2)} · bearing ${camera.bearing.toFixed(1)}° · pitch ${camera.pitch.toFixed(1)}°`;
      }
      update();
      window.setInterval(update, 160);
      // Keep the application's timeline and map within reach; the toolbar is
      // deliberately outside the actual map controls and output clip.
      window.scrollTo(0, 0);
    }, { title: scene.title ?? scene.id, at });

    if (verify) {
      // Exercise the same real input controls and toolbar submission used by an operator.
      const slider = page.getByRole("slider", { name: "Flight playback time" });
      await slider.focus();
      await page.keyboard.press("ArrowRight");
      const canvas = page.locator(".flight-replay-map canvas.maplibregl-canvas");
      await canvas.focus();
      await page.keyboard.down("e");
      await page.waitForTimeout(450);
      await page.keyboard.up("e");
      await page.waitForTimeout(700);
      await page.getByRole("button", { name: "Use exact view", exact: true }).click();
    }

    const result = await chosen;
    if (!result) return null;
    const fixed = result.action === "fixed";
    const snapshot = result.snapshot;
    const selectedCamera = savedCamera(snapshot.map.camera, initial.camera, fixed);
    const existing = scene.keyframes.find(key => Math.abs(key.at - at) < 1e-6);
    const keyframes = [];
    const needsFixedConversion = fixed && scene.keyframes.some(key => key.camera.center === null || key.camera.elevation === undefined || !key.camera.padding);
    for (const key of scene.keyframes) {
      if (key === existing) continue;
      const replayTime = clamp(key.replayTime, snapshot.start, snapshot.end);
      let camera = key.camera;
      if (needsFixedConversion) {
        const resolved = await position(page, usableFrame(scene, key.at, snapshot));
        camera = savedCamera(resolved.camera, key.camera, true);
      } else if (!fixed) {
        camera = { center: null, zoom: key.camera.zoom, bearing: key.camera.bearing, pitch: key.camera.pitch };
      }
      keyframes.push({ ...key, replayTime, camera });
    }
    keyframes.push({ ...existing, at, replayTime: snapshot.time, camera: selectedCamera });
    keyframes.sort((a, b) => a.at - b.at);
    const allowed = new Set(snapshot.flights.filter(f => f.visible && f.loaded).map(f => f.id));
    const selection = (scene.selection ?? []).filter(event => allowed.has(event.flightId) && event.at !== at);
    if (snapshot.selectedFlightId && (snapshot.selectedFlightId !== initial.selectedFlightId || scene.selection?.some(event => event.at === at))) selection.push({ at, flightId: snapshot.selectedFlightId });
    selection.sort((a, b) => a.at - b.at);
    if (verify && (Math.abs(selectedCamera.bearing - initial.camera.bearing) < 1 || Math.abs(snapshot.time - initial.time) < 0.01)) throw new Error("Visual picker did not record the changed camera and replay time.");
    return { sceneId: scene.id, flightId: scene.flightId, at, keyframes, selection, basemap: snapshot.basemap, dayExpanded: snapshot.dayExpanded, visibleFlightIds: [...allowed].filter(id => id !== scene.flightId) };
  } finally {
    page.off("close", closed);
    process.off("message", cancelled);
  }
}
