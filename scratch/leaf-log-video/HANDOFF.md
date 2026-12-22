# Leaf Log overview video — handoff

**Current state (December 22, 2026).** The 79-second narration and the first complete marketing edit are established. A new, interactive Capture Studio is ready for directing the replacement 3D replay sequences. The finished marketing movie still needs those new sequences integrated.

## Resume on the other computer

Use the `codex/leaf-log-video-handoff` branch of the Leaf Log repository. The video and image assets are managed with Git LFS.

```powershell
git lfs install
git fetch origin
git switch --track origin/codex/leaf-log-video-handoff
git lfs pull
pnpm install
```

If the local branch already exists, use `git switch codex/leaf-log-video-handoff` followed by `git pull` and `git lfs pull`.

For reviewing the previous cuts and narration, open the linked HTML and media files below locally. For editing the live viewer:

1. Set up Leaf Log's local Postgres database and app using the [repo README](../../README.md). On Windows the usual launcher is `powershell -ExecutionPolicy Bypass -File .\scripts\dev-local.ps1`. Use the development server on `http://localhost:3000` and its loopback database `leaf_log_dev` on port 5437.
2. Configure `NEXT_PUBLIC_MAPTILER_KEY` in your local environment. Use a key authorized for `http://localhost:3000`, with `RESEND_API_KEY` empty for local magic-link sign-in. Chrome and FFmpeg (including ffprobe) must be available.
3. On a fresh local database, import the included [capture source fixture](capture-studio/source-fixture/fixture.json) from the repo root:

   ```powershell
   node scripts/marketing-capture/source-fixture.mjs import scratch/leaf-log-video/capture-studio/source-fixture
   ```

   The fixture contains only the five flights selected by the current capture project, their derived replay tracks, the seven display photos on the Mission Peak flight, local demo identities and their necessary friend relationships. Exact flight IDs and cached replay geometry are retained. The IGC files contain the recording date and position fixes with synthetic headers. Local login identities use `@example.test` addresses. No production authentication records, secrets, original IGC identity headers or unrelated database contents are included. The importer refuses to overwrite an existing flight owned by a different pilot. It was exported successfully from the original development machine; importing it into a fresh database has not been exercised in this handoff.
4. Start Capture Studio in a separate terminal, from the repo root:

   ```powershell
   node scripts/marketing-capture/studio.mjs scratch/leaf-log-video/capture-studio/parameters.json --local-owner
   ```

5. Open [http://localhost:3000/capture-studio](http://localhost:3000/capture-studio) (the old port 3035 link redirects here). The [Capture Studio README](../../scripts/marketing-capture/README.md) covers controls, project format and CLI rendering.

Local app settings and credentials are configured on the new computer. The fixture is optional if the relevant local source flights are already present.

## Main materials

| Material | Where to find it |
| --- | --- |
| Original creative direction and scene-level narration | [Storyboard draft](../leaf-log-overview-video.md) |
| First-cut video and editable review | [Draft MP4](leaf-log-overview-draft.mp4), [review](overview-review.html), [script with visuals](overview-script-review.md), [captions](overview-draft-captions.srt) |
| First neural narration | [Master WAV](neural-narration/leaf-log-narration-v2-master.wav), [review](neural-narration/narration-review.html), [script](neural-narration/narration-script-v2.md) |
| **Accepted narration, take 2 (1:19.420)** | [Master WAV](neural-narration/take-2/leaf-log-narration-take-2-master.wav), [raw WAV](neural-narration/take-2/leaf-log-narration-take-2.wav), [word-for-word script](neural-narration/take-2/narration-script-take-2.md), [waveform and comments](neural-narration/take-2/narration-review.html), [exact timing](neural-narration/take-2/narration-timeline.json), [generation plan](neural-narration/take-2/plan.json) |
| Second cut and follow-up visual edits | [Original](second-cut/leaf-log-overview-second-cut.mp4), [whole-day revision](second-cut/leaf-log-overview-second-cut-revised.mp4), [filter revision](second-cut/leaf-log-overview-second-cut-v3.mp4), [review](second-cut/review-second-cut.html), [storyboard](second-cut/script-and-storyboard.md) |
| **Latest full movie, v1 master** | [1440p60 MP4](master/leaf-log-overview-v1-1440p60.mp4), [review](master/review-v1.html), [scene timing](master/master-timeline.json) |
| Native replay capture work (first take) | [Editable parameters](capture-studio/parameters.json), [offline review](capture-studio/review.html), [first-take clips](capture-studio/take-1/), [native preview images](capture-studio/previews/) |
| Original visual inputs and user feedback | [Source assets](source-assets/), including Leaf photos, three screen recordings and exports |
| Original music bed | [WAV](rendered/original-music.wav) |

The source image sequences, previous rendered scene clips, intermediate visual checks and rendering scripts are preserved alongside each cut. The full-length v1 master is retained as a reference for the timing, audio, and static feature animations. Narration scripts, feedback exports and review tools are all included. The later native captures are separate clips awaiting assembly into a new cut.

If another narration iteration is desired, the [neural narration engine](neural-narration/engine/) includes the original timestamped Kokoro ONNX weights, tokenizer, exact npm lockfile and the take-2 generation plan. Run `npm ci --prefix scratch/leaf-log-video/neural-narration/engine` to restore its installed dependencies. Keep the approved WAV and take-2 plan as a reference when creating a new take. The package cache and installed dependency directories are excluded.

## Where the Capture Studio stands

The studio runs the real Leaf Log viewer on its normal local origin. Its main editing surface has the actual interactive 3D map and flight timeline, with a separate clip-time slider and diamond keyframe markers. Click a marker to see its metrics. Move the map with the mouse or keyboard, scrub the flight's own timeline, then select **Save keyframe at playhead**. A blue crop rectangle can be moved and resized with its handles. Its position and size, the camera and flight time are interpolated between frames. Delete a selected keyframe with Delete or the button.

Keyboard controls on a focused map are WASD to pan, Q/E rotate, R/F tilt, +/− zoom, and Shift for fine movement.

The current seven scenes total 28.15 seconds of native replay footage:

| Scene | Duration | Current local source |
| --- | ---: | --- |
| intro-orbit | 4.25 s | Mission Peak `2jaz` |
| terrain-orbit | 3.60 s | `2jaz` |
| altitude-profile | 2.80 s | `2jaz` |
| xc-routes | 3.50 s | XC demo `nhs1` |
| photo-encounter | 5.35 s | `2jaz` |
| fly-with-friends | 4.40 s | `2jaz` + `yz70` |
| relive-the-day | 4.25 s | `2jaz` + `yz70`, `dn13` |

The first capture take is 2560 × 1440 at 60 fps. The renderer seeks the real viewer to each requested frame, waits for native terrain/map rendering, captures browser pixels, and encodes through FFmpeg. Crop zooms use a higher device pixel density for tight shots. The editor's live playback is a preview, and the rendered clip is the final cadence reference. Source flight ID, companion visibility, day expansion, XC events, camera, flight time, and crop are editable in the project.

## Next steps

1. Review the first native take from the live studio. Choose stronger starting and ending compositions, flight times, camera moves, and crop positions for each shot. Use a new output folder such as `take-2` to keep the existing first take.
2. For the whole-day scene, use the actual Mission Peak sample flight with early Carlin and Bethany recordings if those are available in the new local dataset. The original production sample was `v7mu` at [Leaf Log](https://log.leafvario.com/flights/v7mu); the current local fixtures include demo companions. The supplied whole-day recording provides the desired framing and order.
3. Render the seven improved native clips. Check each output at 60 fps for smooth orbit/pan/tilt/zoom, legible overlays, and correct photo/companion/XC events. Preserve the accepted narration timing.
4. Build a new full edit using the native replay clips in place of the older reframe/interpolation-based viewer shots. Use the v1 master timeline, its existing snappy upload animation and filter/trophy highlights, and the accepted take-2 narration and music bed. This replacement assembly is still to be done.
5. Review the final marketing cut end-to-end, including audio levels, pacing, labels, and export quality. USHPA ratings remain outside this overview while the feature is in development.

## Verified results and validation

Previously verified on the original computer: seven 1440p60 native clips (1,689 frames total); actual satellite/terrain rendering in the embedded viewer; timeline scrubbing, mouse and keyboard camera controls, saving an actual replay-time/camera keyframe, dragging and resizing the crop, and interpolation of crop geometry. A disposable 12-frame 2560 × 1440, 60 fps cropped render completed successfully. The studio was reachable at its same-origin URL. TypeScript and focused lint checks had passed for the camera/editor implementation.

At the user's direction, the handoff commit does not rerun the test suite. The previous verification results are recorded above. The narrative/marketing artifacts are a working production project; unrelated feature branches and local database credentials remain independent.
