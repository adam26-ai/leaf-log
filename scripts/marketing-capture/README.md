# Leaf Log Capture Studio

The capture tool uses the local Leaf Log development server and its real MapLibre/deck.gl replay viewer. It seeks to a specific playback time and camera position for every output frame, then waits until the map and terrain have rendered. Chrome captures the native device pixels at the requested resolution. FFmpeg encodes those frames at the requested cadence.

## Run the studio

Start Leaf Log normally with the local database and a working MapTiler key. The capture bridge is available on localhost development URLs with `?capture=1`.

For the marketing project's preserved source flights on a new machine, see the
[handoff](../../scratch/leaf-log-video/HANDOFF.md) and import the included
development-only fixture after running the local database migrations.

From the repository root:

```powershell
node scripts/marketing-capture/studio.mjs scratch/leaf-log-video/capture-studio/parameters.json --local-owner
```

Open `http://localhost:3035` (it redirects to `http://localhost:3000/capture-studio`). The editor runs on Leaf Log's local origin, so the embedded viewer uses its ordinary satellite imagery, terrain, and browser controls. Choose a scene, edit its capture parameters, and render the scene or the complete take. Choose a new take folder to retain previous videos. The studio also exports a portable `review.html` and a JSON project containing feedback.

### Positioning camera keyframes

1. Scrub the clip's playback slider or click a diamond to preview the interpolated camera, replay time and crop in the embedded viewer. Play the clip timeline to review the full movement.
2. Scrub the flight viewer's own timeline and move its map with your mouse or keyboard camera controls (WASD, Q/E, R/F, +/−). The clip playhead stays at the chosen video time. Use **Follow pilot** for pilot tracking throughout the clip. Panning an existing follow shot switches it to a fixed geographic camera.
3. Drag the blue crop grip to move the output frame, or drag a corner to resize it. The crop maintains the output aspect ratio. Different crops at adjacent keyframes animate both the framing and effective magnification of the webpage.
4. Click **Save keyframe at playhead** to add or update a keyframe. Its camera, flight time and crop are recorded together. Select a diamond to see its settings for further adjustment.
5. To remove a selected diamond, press Delete or click **Delete keyframe**. A clip needs a start and end keyframe.
6. Choose **Render scene** to export native frames, then open **Rendered clip** to review the resulting movie. The portable offline review supports manual parameter changes and feedback.

When using `--local-owner`, the embedded viewer reuses the browser's local Leaf Log session if the pilot matches. When switching to a different source pilot, the studio signs into that local development pilot. That local session is shared with other localhost Leaf Log tabs.

`--local-owner` signs in to the source flight owner's **local development** account using the existing dev magic-link flow. It is restricted to the loopback development database with an empty `RESEND_API_KEY`. For an existing browser authentication state, use the CLI's `--storage-state` option and omit `--local-owner`. Public flights can be captured without either option.

## Command-line captures

```powershell
# One scene, including three full-resolution preview frames
node scripts/marketing-capture/capture.mjs scratch/leaf-log-video/capture-studio/parameters.json --scene intro-orbit --local-owner --preview --out scratch/leaf-log-video/capture-studio/previews

# Render the selected scene at the project's native resolution and frame rate
node scripts/marketing-capture/capture.mjs scratch/leaf-log-video/capture-studio/parameters.json --scene intro-orbit --local-owner

# Render all scenes in a new output directory
node scripts/marketing-capture/capture.mjs scratch/leaf-log-video/capture-studio/parameters.json --local-owner --out scratch/leaf-log-video/capture-studio/take-2
```

Chrome and FFmpeg/ffprobe must be installed. Render progress counts completed browser frames. The encoder validates the final dimensions, frame count and frame rate before publishing the clip. A provider or renderer error stops the affected clip rather than exporting incomplete tile frames. The `.partial.mp4` remains available for diagnosis.

## Capture parameters

Each scene can use a different source flight (`flightId`). The other fields are editable in the studio and in JSON:

- `duration`, `region`, `basemap`, `track`, `speed` — clip duration, screenshot region, real app display settings. `region` is `map`, `timeline`, `profile`, or `statistics`.
- `visibleFlightIds` — exact authorized companion recording IDs. An empty array shows the source flight alone. `dayExpanded` requests the same full-day discovery used by the viewer; the source pilot's local session is required.
- `keyframes` — `at` is video time in seconds; `replayTime` is seconds from the source flight's takeoff. A camera has `center` (`null` to track the selected pilot, or `[longitude, latitude]`), `zoom`, `bearing`, and `pitch`. Optional `elevation` and `padding` are native camera parameters.
- `keyframe.crop` — optional `{ x, y, width, height }` in the shared viewer's CSS pixels, locked to the output aspect ratio. Missing crops use the scene's default region. Crop size and position interpolate with camera easing. The renderer increases device pixel density for tighter crops and downsamples the actual browser pixels to the output resolution.
- Each keyframe after the first may specify `ease` for camera movement and `replayEase` for playback time. `linear`, `smoothstep`, and `smootherstep` are available; the defaults are smoothstep camera movement and linear playback. Bearings may be unwrapped (for example, 350→390 degrees) for a continuous turn.
- `xc` and `selection` — time-tagged route changes and selected companion changes. XC shapes are `open`, `free-triangle`, `fai-triangle`, or `null` to hide the scored route.
- `photos` — enable geotagged encounters, optionally restrict by original filename, and set the display hold in output seconds. The existing photo preview appears at its recorded playback time.
- `notes` and `feedback` — editable scene notes and timestamped review comments, carried forward in the capture JSON.

Changing the source flight requires appropriate replay times and camera framing for that recording. If the chosen flight lacks a requested route, companion, or photo, the tool reports the missing item.

The initial project uses the local Mission Peak recording `2jaz`, its actual geotagged photos, local demo companions, and a separate recorded XC flight. Replace the source and companion IDs when preparing the final production recordings.
