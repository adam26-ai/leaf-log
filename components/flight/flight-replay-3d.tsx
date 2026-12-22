"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { IconLayer, LineLayer, PathLayer, ScatterplotLayer, SolidPolygonLayer, TextLayer } from "@deck.gl/layers";
import { styleFor, isImagery, type BasemapId } from "./basemaps";
import { isPinned, photoUrl, type FlightPhoto } from "./photos";
import { MultiColorPathLayer, type MultiColorPathDatum, type PathColor } from "./multi-color-path-layer";
import { Card } from "@/components/ui/card";
import { locateSample, type Sample } from "@/lib/igc/interpolate";
import { altitudeAnchorY, cameraSpring, chaseCourse, trackingFrequency } from "@/lib/flights/replay-camera";
import { CAMERA_KEYBOARD_HELP, installKeyboardCamera } from "./replay-keyboard-camera";
import { isLocalReplayCapture, type CaptureCamera, type CaptureMapState } from "@/lib/flights/replay-capture";
import { haversineM } from "@/lib/geo/distance";
import { formatAltitude, type UnitSystem } from "@/lib/flights/format";
import type { TerrainProfilePoint } from "@/lib/flights/terrain-profile";
import type { XcCandidate } from "@/lib/igc/xc-types";
import { syncXcMapRoute, XC_SOURCE } from "./xc-map-route";
import { varioReplayColor, varioReplayScale, type VarioReplayScale } from "./replay-palette";
import { replayPositionAt, replayStateAt, splitReplaySamples, flightForPilot } from "@/lib/flights/group-replay";
import type { ReplayResponse } from "@/lib/igc/replay";
import type { ReplayShareAudience } from "@/lib/flights/replay-share";
import type { LoadedReplayFlight } from "./use-group-replay";
import { VERSION as DECK_VERSION, type Layer } from "@deck.gl/core";
import { GROUP_REPLAY_COLORS, GROUP_REPLAY_ALPHAS, readGroupReplayColors, colorRgb, REPLAY_PALETTE_EVENT } from "./group-replay-colors";
import { ScreenSpaceIconLayer } from "./screen-space-icon-layer";
import { OutlinedPathLayer } from "./outlined-path-layer";
import {
  PerspectiveOutlinedLineLayer,
} from "./perspective-outlined-line-layer";
import {
  runTrackRendererCanary,
  type TrackRendererCanaryResult,
} from "./track-renderer-canary";

// Camera icon for photo pins (rendered as a billboarded deck.gl IconLayer).
const CAMERA_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="68" height="68" viewBox="0 0 34 34">' +
  '<circle cx="17" cy="17" r="14" fill="#272727" stroke="#ffffff" stroke-width="2.5"/>' +
  '<rect x="14.2" y="11.8" width="5.6" height="3" rx="1" fill="#ffffff"/>' +
  '<rect x="9.5" y="13.8" width="15" height="10.7" rx="2.2" fill="#ffffff"/>' +
  '<circle cx="17" cy="19.2" r="3.4" fill="#272727"/>' +
  '<circle cx="17" cy="19.2" r="1.6" fill="#ffffff"/></svg>';
const cameraIcon = (color: string) => `data:image/svg+xml,${encodeURIComponent(CAMERA_SVG.replace('stroke="#ffffff"', `stroke="${color}"`))}`;

const LEAF_GREEN: [number, number, number] = [216, 255, 0];
const TRACK_FALLBACK_OUTLINE: [number, number, number] = [8, 8, 8];
const TRACK_FALLBACK_OUTER_WIDTH_PX = 6.25;
const TRACK_FALLBACK_INNER_WIDTH_PX = 3.75;
const PRIMARY_TRACK_WIDTH_PX = 5.75;
const PRIMARY_TRACK_INNER_WIDTH_RATIO = 0.513;
// White-on-black front view of a paraglider: a curved ram-air canopy,
// suspension lines, and the pilot below it.
const GLIDER_ICON_WIDTH_PX = 24;
const GLIDER_ICON_SOURCE_WIDTH = 104;
const GLIDER_ICON_SOURCE_HEIGHT = 104;
// Same #4 artwork as WingIcon, embedded for the map icon atlas.
const GLIDER_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"104\" height=\"104\" viewBox=\"0 0 24 24\"><rect width=\"24\" height=\"24\" rx=\"4\" fill=\"#141414\"/><g fill=\"none\" stroke=\"#fff\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><g transform=\"scale(0.025)\"><path stroke-width=\"60\" d=\"M101.6,418.4c-13.5,12.5-35.3,5.9-39.7-12-23.7-95.6,133.5-246.5,418.1-246.5s448.6,148.2,423.9,242.1c-5.5,20.7-31.5,27.8-46.8,12.8-169.3-166.8-556.5-180.4-755.5,3.6Z\"/><ellipse fill=\"#fff\" stroke=\"none\" cx=\"476.8\" cy=\"711.9\" rx=\"37.3\" ry=\"45.5\"/><g stroke-width=\"22\"><line x1=\"249\" y1=\"528.8\" x2=\"425.6\" y2=\"756.8\"/><line x1=\"378\" y1=\"480\" x2=\"425.6\" y2=\"756.8\"/><line x1=\"67\" y1=\"437.2\" x2=\"249\" y2=\"533\"/><line x1=\"249\" y1=\"528.8\" x2=\"208\" y2=\"362\"/><line x1=\"292\" y1=\"336\" x2=\"378\" y2=\"480\"/><line x1=\"378\" y1=\"480\" x2=\"413.2\" y2=\"308\"/></g><g stroke-width=\"22\"><line x1=\"528\" y1=\"757.4\" x2=\"704.6\" y2=\"529.4\"/><line x1=\"528\" y1=\"757.4\" x2=\"575.6\" y2=\"480.6\"/><line x1=\"704.6\" y1=\"533.6\" x2=\"886.6\" y2=\"437.8\"/><line x1=\"745.6\" y1=\"362.6\" x2=\"704.6\" y2=\"529.4\"/><line x1=\"575.6\" y1=\"480.6\" x2=\"661.6\" y2=\"336.6\"/><line x1=\"540.3\" y1=\"308.6\" x2=\"575.6\" y2=\"480.6\"/></g><ellipse fill=\"#fff\" stroke=\"none\" cx=\"476.8\" cy=\"815\" rx=\"75\" ry=\"55\"/></g></g></svg>";
const GLIDER_ICON = `data:image/svg+xml,${encodeURIComponent(GLIDER_SVG)}`;

// A short leader line between the flight path and the altitude label — a
// dark stem terminating in a small green dot resting right on the flight
// path, buffer so the label doesn't sit flush against the anchor itself.
const CONNECTOR_HEIGHT_PX = 14;
const CONNECTOR_STEM_WIDTH_PX = 2;
const CONNECTOR_DOT_RADIUS_PX = 2.5;
const CONNECTOR_WIDTH_PX = CONNECTOR_DOT_RADIUS_PX * 2 + 1; // +1px anti-aliasing margin
const CONNECTOR_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${CONNECTOR_WIDTH_PX}" height="${CONNECTOR_HEIGHT_PX}" viewBox="0 0 ${CONNECTOR_WIDTH_PX} ${CONNECTOR_HEIGHT_PX}">` +
  `<line x1="${CONNECTOR_WIDTH_PX / 2}" y1="0" x2="${CONNECTOR_WIDTH_PX / 2}" y2="${CONNECTOR_HEIGHT_PX - CONNECTOR_DOT_RADIUS_PX}" stroke="#272727" stroke-width="${CONNECTOR_STEM_WIDTH_PX}"/>` +
  `<circle cx="${CONNECTOR_WIDTH_PX / 2}" cy="${CONNECTOR_HEIGHT_PX - CONNECTOR_DOT_RADIUS_PX}" r="${CONNECTOR_DOT_RADIUS_PX}" fill="rgb(${LEAF_GREEN.join(",")})"/>` +
  `</svg>`;

const NAME_BANNER_WIDTH_PX = 24;
const NAME_BANNER_FONT_PX = 14;
const NAME_BANNER_SCALE = 4;
const NAME_BANNER_POINTER_PX = 8;
const LABEL_GAP_PX = 4;

interface NameBannerIcon {
  url: string;
  width: number;
  height: number;
  displayHeight: number;
}

const nameBannerCache = new Map<string, NameBannerIcon>();

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&apos;",
    };
    return entities[character];
  });
}

function verticalNameBanner(name: string | null, fill: string, text: string, border: string, bodyHeight: number): NameBannerIcon | null {
  if (!name) return null;
  const displayHeight = bodyHeight + NAME_BANNER_POINTER_PX;
  const cacheKey = `pointer:${fill}:${text}:${border}:${displayHeight}:${name}`;
  const cached = nameBannerCache.get(cacheKey);
  if (cached) return cached;

  const width = NAME_BANNER_WIDTH_PX * NAME_BANNER_SCALE;
  const height = displayHeight * NAME_BANNER_SCALE;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${NAME_BANNER_WIDTH_PX} ${displayHeight}">` +
    `<path d="M0.5 0.5 H${NAME_BANNER_WIDTH_PX - 0.5} V${bodyHeight - 0.5} H${NAME_BANNER_WIDTH_PX / 2 + 6} L${NAME_BANNER_WIDTH_PX / 2} ${displayHeight - 0.5} L${NAME_BANNER_WIDTH_PX / 2 - 6} ${bodyHeight - 0.5} H0.5 Z" fill="${fill}" stroke="${border}" stroke-linejoin="round"/>` +
    `<text transform="translate(${NAME_BANNER_WIDTH_PX / 2} ${bodyHeight / 2}) rotate(-90)" text-anchor="middle" dominant-baseline="central" fill="${text}" font-family="Arial,Helvetica,sans-serif" font-size="${NAME_BANNER_FONT_PX}" font-weight="700">${escapeXml(name)}</text>` +
    "</svg>";
  const icon = {
    url: `data:image/svg+xml,${encodeURIComponent(svg)}`,
    width,
    height,
    displayHeight,
  };
  nameBannerCache.set(cacheKey, icon);
  if (nameBannerCache.size > 256) nameBannerCache.delete(nameBannerCache.keys().next().value!);
  return icon;
}

const ALT_LABEL_FONT_PX = 10;
const ALT_LABEL_PADDING_X = 5;
const ALT_LABEL_PADDING_Y = 3;

// The "glider-altitude" TextLayer's exact rendered height (background box).
// Per deck.gl's own TextBackgroundLayer vertex shader, this is
// `getSize * lineHeight + paddingTop + paddingBottom` — NOT glyph ink
// extents (no ascent/descent involved at all) — so with the default
// lineHeight (1.0, unset below) this is exactly fontSize + 2*paddingY.
// Badge/band placement depends on this being exact, or the badge ends up
// floating above the label with a visible gap (or sinking into it) instead
// of sitting flush on top.
const ALT_LABEL_HEIGHT_PX = ALT_LABEL_FONT_PX + ALT_LABEL_PADDING_Y * 2;

export type CameraMode = "follow" | "chase" | "orbit" | "fixed";
export type AltitudeMode = "asl" | "agl";

type ReplayData = ReplayResponse;

type GeoJsonData = Parameters<maplibregl.GeoJSONSource["setData"]>[0];

// True vertical scale (1.0): the track's real altitude and the real terrain
// elevation share one reference, so the flight path sits correctly on/above the
// ground. Exaggerating terrain would also inflate the track's height-above-ground
// by the same factor, so it must stay applied to BOTH if ever changed.
const TERRAIN_EXAGGERATION = 1.0;
const CHASE_PITCH = 66;
// Top padding for the follow/chase camera's centering — shifts the
// geographic centre DOWN on screen (MapLibre centres within the padded/inset
// region, not the raw container). The glider marker's badge and name-plate
// extend UPWARD from the glider's own position, so centering the raw
// position alone leaves the marker skewed toward the top of frame — partly
// behind the instrument-readout overlay. Padding roughly the readout's
// height plus half a typical marker height puts the whole marker near the
// visible centre instead of just its anchor point.
const MARKER_CENTERING_TOP_PADDING_PX = 160;
// Extra top clearance for fitToRoute's overview framing — the same
// pitch-vs-flat-fit skew MARKER_CENTERING_TOP_PADDING_PX corrects for above,
// just for the whole-route bounding box instead of one point. Tuned
// empirically against this component's 62° pitch.
const ROUTE_FIT_TOP_PADDING_PX = 260;
const SHADOW_SOURCE_ID = "flight-ground-shadow";
const SHADOW_LAYER_ID = "flight-ground-shadow";
const CURTAIN_WINDOW_S = 18;
const CURTAIN_VERTICAL_BANDS = 12;
const MAX_TERRAIN_PROFILE_POINTS = 1_000;
const altitudeRanges = new WeakMap<ReplayResponse, [number, number]>();
const varioScales = new WeakMap<ReplayResponse, VarioReplayScale>();
function altitudeRangeFor(replay: ReplayResponse): [number, number] {
  let range = altitudeRanges.get(replay);
  if (!range) {
    range = replay.samples.reduce<[number, number]>((r, p) => [Math.min(r[0], p[2]), Math.max(r[1], p[2])], [Infinity, -Infinity]);
    altitudeRanges.set(replay, range);
  }
  return range;
}

/**
 * Add a Catmull-Rom midpoint between every pair of fixes. The spline passes
 * through every recorded fix, so this improves curve tessellation without the
 * resolution loss caused by averaging coordinates.
 */
function splineTrack(
  samples: Sample[],
  colors: [number, number, number][],
): TimedTrackDatum {
  if (samples.length < 2) {
    return {
      path: samples.map((sample) => [sample[0], sample[1], sample[2]]),
      colors,
      times: samples.map((sample) => sample[3]),
    };
  }
  const path: number[][] = [];
  const expandedColors: [number, number, number][] = [];
  const times: number[] = [];
  const interpolate = (a: number, b: number, c: number, d: number) =>
    0.5 * (2 * b + (-a + c) * 0.5 + (2 * a - 5 * b + 4 * c - d) * 0.25 + (-a + 3 * b - 3 * c + d) * 0.125);

  for (let index = 0; index < samples.length - 1; index++) {
    const p0 = samples[Math.max(0, index - 1)];
    const p1 = samples[index];
    const p2 = samples[index + 1];
    const p3 = samples[Math.min(samples.length - 1, index + 2)];
    const c1 = colors[index];
    const c2 = colors[index + 1];
    if (index === 0) {
      path.push([p1[0], p1[1], p1[2]]);
      expandedColors.push(c1);
      times.push(p1[3]);
    }
    path.push([
      interpolate(p0[0], p1[0], p2[0], p3[0]),
      interpolate(p0[1], p1[1], p2[1], p3[1]),
      interpolate(p0[2], p1[2], p2[2], p3[2]),
    ]);
    expandedColors.push([
      Math.round((c1[0] + c2[0]) / 2),
      Math.round((c1[1] + c2[1]) / 2),
      Math.round((c1[2] + c2[2]) / 2),
    ]);
    times.push((p1[3] + p2[3]) / 2);
    path.push([p2[0], p2[1], p2[2]]);
    expandedColors.push(c2);
    times.push(p2[3]);
  }
  return { path, colors: expandedColors, times };
}

interface TimedTrackDatum extends MultiColorPathDatum {
  times: number[];
}

export type TrackDisplayMode = "elapsed" | "full";
type TrackDiagnosticMode = "path2" | "path256" | "lines";
type TrackRendererDecision =
  | "pending"
  | "canary-pass"
  | "canary-fail"
  | "canary-inconclusive"
  | "forced-production"
  | "forced-line-fallback"
  | "forced-depth-fallback";
const TRACK_DIAGNOSTIC_MODES: ReadonlyArray<{ mode: TrackDiagnosticMode; label: string }> = [
  { mode: "path2", label: "2-point path" },
  { mode: "path256", label: "256-point path" },
  { mode: "lines", label: "Colored segments" },
];

interface DiagnosticLineSegment {
  sourcePrevious: number[];
  source: number[];
  target: number[];
  targetNext: number[];
  color: PathColor;
}
function varioScaleFor(replay: ReplayResponse): VarioReplayScale {
  let scale = varioScales.get(replay);
  if (!scale) {
    scale = varioReplayScale(replay.vario, replay);
    varioScales.set(replay, scale);
  }
  return scale;
}

interface DiagnosticLineVertex {
  position: number[];
  color: PathColor;
}

/** Pick the wider axis' extrema so the two-point canary crosses the map even
 * when a flight starts and finishes at nearly the same coordinates. */
function twoPointDiagnosticTrack(track: MultiColorPathDatum): MultiColorPathDatum {
  if (track.path.length <= 2) return track;
  let minLongitude = 0;
  let maxLongitude = 0;
  let minLatitude = 0;
  let maxLatitude = 0;
  for (let index = 1; index < track.path.length; index++) {
    const point = track.path[index];
    if (point[0] < track.path[minLongitude][0]) minLongitude = index;
    if (point[0] > track.path[maxLongitude][0]) maxLongitude = index;
    if (point[1] < track.path[minLatitude][1]) minLatitude = index;
    if (point[1] > track.path[maxLatitude][1]) maxLatitude = index;
  }
  const longitudeSpan = haversineM(
    track.path[minLongitude][1],
    track.path[minLongitude][0],
    track.path[maxLongitude][1],
    track.path[maxLongitude][0],
  );
  const latitudeSpan = haversineM(
    track.path[minLatitude][1],
    track.path[minLatitude][0],
    track.path[maxLatitude][1],
    track.path[maxLatitude][0],
  );
  const indices = longitudeSpan >= latitudeSpan
    ? [minLongitude, maxLongitude]
    : [minLatitude, maxLatitude];
  return {
    path: indices.map((index) => track.path[index]),
    colors: indices.map((index) => track.colors[index]),
  };
}

/** Preserve the route's full extent while putting a strict ceiling on the
 * number of vertices sent through PathLayer's tessellation pipeline. */
function sampledDiagnosticTrack(
  track: MultiColorPathDatum,
  maximumPoints: number,
): MultiColorPathDatum {
  if (track.path.length <= maximumPoints) return track;
  const indices = Array.from({ length: maximumPoints }, (_, index) =>
    Math.round(index * (track.path.length - 1) / (maximumPoints - 1))
  );
  return {
    path: indices.map((index) => track.path[index]),
    colors: indices.map((index) => track.colors[index]),
  };
}

function diagnosticLineSegments(tracks: MultiColorPathDatum[]): DiagnosticLineSegment[] {
  const segments: DiagnosticLineSegment[] = [];
  for (const track of tracks) {
    for (let index = 1; index < track.path.length; index++) {
      segments.push({
        sourcePrevious: track.path[index - 2] ?? track.path[index - 1],
        source: track.path[index - 1],
        target: track.path[index],
        targetNext: track.path[index + 1] ?? track.path[index],
        color: track.colors[index],
      });
    }
  }
  return segments;
}

function diagnosticLineVertices(tracks: MultiColorPathDatum[]): DiagnosticLineVertex[] {
  return tracks.flatMap((track) => track.path.map((position, index) => ({
    position,
    color: track.colors[index],
  })));
}

interface TrackDiagnosticSnapshot {
  capturedAt: string;
  userAgent: string;
  userAgentData: Record<string, unknown> | null;
  platform: string;
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  screen: string;
  canvas: string;
  drawingBuffer: string;
  contextAttributes: WebGLContextAttributes | null;
  webglVersion: string;
  shadingLanguageVersion: string;
  vendor: string;
  renderer: string;
  unmaskedVendor: string;
  unmaskedRenderer: string;
  limits: Record<string, number | null>;
  extensions: string[];
  contextLost: boolean;
  deckVersion: string;
  lumaVersion: string;
  lumaLogLevel: number | null;
  mapLibreVersion: string;
}

interface TrackDiagnosticStats {
  rawSamples: number;
  paths: number;
  generatedPoints: number;
  invalidPoints: number;
  longitudeRange: string;
  latitudeRange: string;
  altitudeRange: string;
}

type DebugRendererInfo = {
  UNMASKED_VENDOR_WEBGL: number;
  UNMASKED_RENDERER_WEBGL: number;
};

type NavigatorDiagnostics = Navigator & {
  deviceMemory?: number;
  userAgentData?: {
    getHighEntropyValues?: (hints: string[]) => Promise<Record<string, unknown>>;
  };
};

type LumaDiagnosticsGlobal = typeof globalThis & {
  luma?: {
    VERSION?: string;
    log?: { level: number };
  };
};

function readableGlValue(gl: WebGL2RenderingContext, parameter: number): string {
  try {
    const value = gl.getParameter(parameter);
    return value == null ? "unavailable" : String(value);
  } catch {
    return "unavailable";
  }
}

function readableGlNumber(gl: WebGL2RenderingContext, parameter: number): number | null {
  try {
    const value = gl.getParameter(parameter);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

async function captureTrackDiagnosticSnapshot(
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): Promise<TrackDiagnosticSnapshot> {
  let debugInfo: DebugRendererInfo | null = null;
  try {
    debugInfo = gl.getExtension("WEBGL_debug_renderer_info") as DebugRendererInfo | null;
  } catch {
    // A diagnostic must remain usable even when querying an extension fails.
  }
  const nav = navigator as NavigatorDiagnostics;
  let userAgentData: Record<string, unknown> | null = null;
  try {
    userAgentData = await nav.userAgentData?.getHighEntropyValues?.([
      "architecture",
      "bitness",
      "fullVersionList",
      "model",
      "platformVersion",
    ]) ?? null;
  } catch {
    // Some browsers expose User-Agent Client Hints but deny high-entropy values.
  }

  return {
    capturedAt: new Date().toISOString(),
    userAgent: nav.userAgent,
    userAgentData,
    platform: nav.platform || "unavailable",
    hardwareConcurrency: nav.hardwareConcurrency || null,
    deviceMemory: nav.deviceMemory ?? null,
    screen: `${window.screen.width}x${window.screen.height} @ ${window.devicePixelRatio}x`,
    canvas: `${canvas.clientWidth}x${canvas.clientHeight} CSS / ${canvas.width}x${canvas.height} pixels`,
    drawingBuffer: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`,
    contextAttributes: gl.getContextAttributes(),
    webglVersion: readableGlValue(gl, gl.VERSION),
    shadingLanguageVersion: readableGlValue(gl, gl.SHADING_LANGUAGE_VERSION),
    vendor: readableGlValue(gl, gl.VENDOR),
    renderer: readableGlValue(gl, gl.RENDERER),
    unmaskedVendor: debugInfo ? readableGlValue(gl, debugInfo.UNMASKED_VENDOR_WEBGL) : "extension unavailable",
    unmaskedRenderer: debugInfo ? readableGlValue(gl, debugInfo.UNMASKED_RENDERER_WEBGL) : "extension unavailable",
    limits: {
      maxTextureSize: readableGlNumber(gl, gl.MAX_TEXTURE_SIZE),
      maxRenderbufferSize: readableGlNumber(gl, gl.MAX_RENDERBUFFER_SIZE),
      maxVertexAttributes: readableGlNumber(gl, gl.MAX_VERTEX_ATTRIBS),
      maxVertexUniformVectors: readableGlNumber(gl, gl.MAX_VERTEX_UNIFORM_VECTORS),
      maxFragmentUniformVectors: readableGlNumber(gl, gl.MAX_FRAGMENT_UNIFORM_VECTORS),
      maxVaryingVectors: readableGlNumber(gl, gl.MAX_VARYING_VECTORS),
    },
    extensions: (() => {
      try {
        return (gl.getSupportedExtensions() ?? []).sort();
      } catch {
        return [];
      }
    })(),
    contextLost: gl.isContextLost(),
    deckVersion: String(DECK_VERSION),
    lumaVersion: (globalThis as LumaDiagnosticsGlobal).luma?.VERSION ?? "unavailable",
    lumaLogLevel: (globalThis as LumaDiagnosticsGlobal).luma?.log?.level ?? null,
    mapLibreVersion: (maplibregl as typeof maplibregl & { version?: string }).version ?? "unavailable",
  };
}

function trackDiagnosticStats(data: ReplayData, tracks: TimedTrackDatum[]): TrackDiagnosticStats {
  const points = tracks.flatMap((track) => track.path);
  const finite = points.filter((point) => point.length >= 3 && point.every(Number.isFinite));
  const range = (axis: number, digits: number) => {
    if (finite.length === 0) return "unavailable";
    let minimum = Number.POSITIVE_INFINITY;
    let maximum = Number.NEGATIVE_INFINITY;
    for (const point of finite) {
      minimum = Math.min(minimum, point[axis]);
      maximum = Math.max(maximum, point[axis]);
    }
    return `${minimum.toFixed(digits)} to ${maximum.toFixed(digits)}`;
  };
  return {
    rawSamples: data.samples.length,
    paths: tracks.length,
    generatedPoints: points.length,
    invalidPoints: points.length - finite.length,
    longitudeRange: range(0, 6),
    latitudeRange: range(1, 6),
    altitudeRange: range(2, 1),
  };
}

function formatTrackDiagnosticReport(
  mode: TrackDiagnosticMode,
  snapshot: TrackDiagnosticSnapshot | null,
  stats: TrackDiagnosticStats,
  contextEvents: string[],
  rendererErrors: string[],
  rendererDecision: TrackRendererDecision,
  canary: TrackRendererCanaryResult | null,
): string {
  const testGeometry = mode === "path2"
    ? "stock PathLayer, 2 extrema per visible path, depth ignored"
    : mode === "path256"
      ? "stock PathLayer, up to 256 sampled vertices per visible path, depth ignored"
      : "LineLayer, one colored instance per visible segment, depth ignored";
  const gpu = snapshot
    ? [
        `Captured: ${snapshot.capturedAt}`,
        `User agent: ${snapshot.userAgent}`,
        `UA details: ${snapshot.userAgentData ? JSON.stringify(snapshot.userAgentData) : "unavailable"}`,
        `Platform: ${snapshot.platform}`,
        `CPU cores: ${snapshot.hardwareConcurrency ?? "unavailable"}`,
        `Device memory: ${snapshot.deviceMemory == null ? "unavailable" : `${snapshot.deviceMemory} GiB`}`,
        `Screen: ${snapshot.screen}`,
        `Canvas: ${snapshot.canvas}`,
        `Drawing buffer: ${snapshot.drawingBuffer}`,
        `Context attributes: ${JSON.stringify(snapshot.contextAttributes)}`,
        `WebGL: ${snapshot.webglVersion}`,
        `GLSL: ${snapshot.shadingLanguageVersion}`,
        `Vendor: ${snapshot.vendor}`,
        `Renderer: ${snapshot.renderer}`,
        `Unmasked vendor: ${snapshot.unmaskedVendor}`,
        `Unmasked renderer: ${snapshot.unmaskedRenderer}`,
        `Context currently lost: ${snapshot.contextLost}`,
        `Limits: ${JSON.stringify(snapshot.limits)}`,
        `Extensions (${snapshot.extensions.length}): ${snapshot.extensions.join(", ") || "none"}`,
        `deck.gl: ${snapshot.deckVersion}`,
        `luma.gl: ${snapshot.lumaVersion}`,
        `luma.gl log level: ${snapshot.lumaLogLevel ?? "unavailable"}`,
        `MapLibre GL JS: ${snapshot.mapLibreVersion}`,
      ]
    : ["GPU report: waiting for the first WebGL frame"];
  const canarySummary = canary
    ? `${canary.outcome} (${canary.source}; control ${canary.controlPixels} px; production ${canary.productionPixels} px; ${canary.detail})`
    : rendererDecision.startsWith("forced-")
      ? "not run (URL override)"
      : "waiting";

  return [
    "Leaf Log flight-track diagnostics",
    `Mode: ${mode}`,
    `Test geometry: ${testGeometry}`,
    `Automatic renderer decision: ${rendererDecision}`,
    `Production-path canary: ${canarySummary}`,
    `URL: ${window.location.href}`,
    `Raw samples: ${stats.rawSamples}`,
    `Generated paths/points: ${stats.paths}/${stats.generatedPoints}`,
    `Invalid generated points: ${stats.invalidPoints}`,
    `Longitude range: ${stats.longitudeRange}`,
    `Latitude range: ${stats.latitudeRange}`,
    `Altitude range: ${stats.altitudeRange}`,
    ...gpu,
    `Context events: ${contextEvents.join(" | ") || "none"}`,
    `Renderer errors: ${rendererErrors.join(" | ") || "none"}`,
  ].join("\n");
}

/** Imperative one-shot camera actions a parent can trigger via ref, distinct
 *  from the continuous follow/chase driven by the cameraMode prop. */
export interface FlightReplay3DHandle {
  /** Snap the camera to the glider's current position, regardless of cameraMode. */
  centerOnPilot: () => void;
  /** Pull back to an overview framing the whole flight path. */
  fitToRoute: () => void;
  fitToXcRoute: () => void;
  resetChase: () => void;
  captureState: () => CaptureMapState | null;
  captureFrame: (camera: CaptureCamera, preview?: boolean) => Promise<CaptureMapState>;
}

interface FlightReplay3DProps {
  /** Controls and status UI that must stay positioned against the map viewport. */
  children?: ReactNode;
  xcRoute?: XcCandidate | null;
  flightId: string;
  primaryFlightId: string;
  primaryOwnerId: string;
  selectedOwnerId: string;
  replay: ReplayResponse;
  companions: LoadedReplayFlight[];
  basemap?: BasemapId;
  /** Shared replay time (s from takeoff) — drives the glider position. */
  time: number;
  /** Used to refresh the marker's screen-size correction at transport changes. */
  playing?: boolean;
  /** Follow the glider, chase behind it, or leave the camera free/fixed. */
  cameraMode?: CameraMode;
  /** Draw the terrain-draped footprint and fading altitude trails. */
  showShadow?: boolean;
  /** Reveal the route up to the pilot, or show the complete route. */
  trackDisplay?: TrackDisplayMode;
  /** Unit system and reference used by the live marker altitude label. */
  units?: UnitSystem;
  altitudeMode?: AltitudeMode;
  /** Geotagged photos to pin on the 3D track. */
  photos?: FlightPhoto[];
  sharedAudience?: ReplayShareAudience;
  /** Shown on the glider marker's pole. Omit to show no name label. */
  pilotName?: string | null;
  /** Clicking a photo pin opens its lightbox without changing playback. */
  onPhotoOpen?: (photoId: string, tSec: number | null) => void;
  /** Reports sampled DEM heights along the route for the altitude profile. */
  onTerrainProfile?: (flightId: string, profile: TerrainProfilePoint[]) => void;
  /** Switch the parent camera mode when a manual gesture needs a free camera. */
  onManualCameraChange?: () => void;
}

export const FlightReplay3D = forwardRef<FlightReplay3DHandle, FlightReplay3DProps>(
  function FlightReplay3D(
    {
      children,
      flightId,
      primaryFlightId,
      primaryOwnerId,
      selectedOwnerId,
      replay: data,
      companions,
      xcRoute,
      basemap = "monochrome",
      time,
      playing = false,
      cameraMode = "follow",
      showShadow = true,
      trackDisplay = "elapsed",
      units = "metric",
      altitudeMode = "asl",
      photos = [],
      sharedAudience,
      pilotName,
      onPhotoOpen,
      onTerrainProfile,
      onManualCameraChange,
    },
    ref,
  ) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const xcRouteRef = useRef(xcRoute);
  useEffect(() => {
    xcRouteRef.current = xcRoute;
    if (mapRef.current) syncXcMapRoute(mapRef.current, xcRoute);
  }, [xcRoute]);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const dataRef = useRef<ReplayData | null>(null);
  const trackRef = useRef<TimedTrackDatum[]>([]);
  const companionRef = useRef(companions);
  const badgeHeightRef = useRef(115);
  const identityRef = useRef({ flightId, primaryFlightId, primaryOwnerId, selectedOwnerId });
  const groupColorsRef = useRef({ ...GROUP_REPLAY_COLORS, ...GROUP_REPLAY_ALPHAS });
  useEffect(() => {
    const updateColors = () => {
      groupColorsRef.current = readGroupReplayColors();
      renderLayers(timeRef.current);
    };
    updateColors();
    window.addEventListener(REPLAY_PALETTE_EVENT, updateColors);
    return () => window.removeEventListener(REPLAY_PALETTE_EVENT, updateColors);
    // The stable event handler reads current map/data refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const preparedTracks = useRef(new WeakMap<ReplayData, TimedTrackDatum[]>());
  const timeRef = useRef(time);
  const basemapRef = useRef(basemap);
  const cameraModeRef = useRef(cameraMode);
  const showShadowRef = useRef(showShadow);
  const trackDisplayRef = useRef(trackDisplay);
  // Null keeps the production multi-color renderer. The opt-in diagnostics
  // replace only the primary track with simpler stock deck.gl primitives.
  const trackDiagnosticModeRef = useRef<TrackDiagnosticMode | null>(null);
  const [trackDiagnosticMode, setTrackDiagnosticMode] = useState<TrackDiagnosticMode | null>(null);
  const trackLineFallbackRef = useRef(false);
  const [trackLineFallback, setTrackLineFallback] = useState(false);
  const trackDepthLineFallbackRef = useRef(false);
  const [trackDepthLineFallback, setTrackDepthLineFallback] = useState(false);
  const [trackRendererDecision, setTrackRendererDecision] = useState<TrackRendererDecision>("pending");
  const [trackRendererCanary, setTrackRendererCanary] = useState<TrackRendererCanaryResult | null>(null);
  const [trackDiagnosticSnapshot, setTrackDiagnosticSnapshot] = useState<TrackDiagnosticSnapshot | null>(null);
  const [trackDiagnosticContextEvents, setTrackDiagnosticContextEvents] = useState<string[]>([]);
  const [trackDiagnosticErrors, setTrackDiagnosticErrors] = useState<string[]>([]);
  const [trackDiagnosticCopied, setTrackDiagnosticCopied] = useState(false);
  const trackDiagnosticSnapshotPendingRef = useRef(false);
  const displayedTrackCacheRef = useRef(new WeakMap<TimedTrackDatum, {
    count: number;
    value: MultiColorPathDatum;
  }>());
  const chaseBearingRef = useRef<number | null>(null);
  const chasePitchRef = useRef(CHASE_PITCH);
  const chaseOffsetRef = useRef(0);
  const chaseClockRef = useRef(0);
  const trackingTargetRef = useRef<{ values: number[]; chase: boolean; bearing?: number } | null>(null);
  const trackingMotionRef = useRef<{ values: number[]; velocities: number[] } | null>(null);
  const orbitStateRef = useRef<{
    bearing: number;
    timestamp: number;
    paused: boolean;
  } | null>(null);
  const zoomAnimationRef = useRef(false);
  const wheelZoomUntilRef = useRef(0);
  const trackedZoomAnimationRef = useRef<number | null>(null);
  const manualCameraInteractionRef = useRef<"rotate" | "pan" | null>(null);
  const keyboardCameraActiveRef = useRef(false);
  const preserveCameraOnFixedRef = useRef(false);
  const styleRefreshTimerRef = useRef<number | null>(null);
  const groundElevationCacheRef = useRef(new Map<number, number>());
  const shadowSampleCountRef = useRef(-1);
  const photosRef = useRef(photos);
  const onPhotoOpenRef = useRef(onPhotoOpen);
  const onTerrainProfileRef = useRef(onTerrainProfile);
  const terrainProfilesPublishedRef = useRef(new Set<string>());
  const onManualCameraChangeRef = useRef(onManualCameraChange);
  const pilotNameRef = useRef(pilotName);
  const unitsRef = useRef(units);
  const altitudeModeRef = useRef(altitudeMode);
  // Suppress the follow/chase recenter for a photo-hover scrub (otherwise the
  // recenter slides the icon out from under the cursor mid-hover).
  const suppressFollowRef = useRef(false);
  useEffect(() => {
    companionRef.current = companions;
    identityRef.current = { flightId, primaryFlightId, primaryOwnerId, selectedOwnerId };
    photosRef.current = photos;
    onPhotoOpenRef.current = onPhotoOpen;
    onTerrainProfileRef.current = onTerrainProfile;
    onManualCameraChangeRef.current = onManualCameraChange;
    pilotNameRef.current = pilotName;
    unitsRef.current = units;
    altitudeModeRef.current = altitudeMode;
  });

  const hasData = data.samples.length >= 2;
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const depthLineFallback = params.get("trackLineFallbackDepth") === "1";
    const forcedProduction = params.get("trackLineFallbackDepth") === "0";
    const lineFallback = !depthLineFallback && params.get("trackLineFallback") === "1";
    trackLineFallbackRef.current = lineFallback;
    setTrackLineFallback(lineFallback);
    trackDepthLineFallbackRef.current = depthLineFallback;
    setTrackDepthLineFallback(depthLineFallback);
    if (depthLineFallback) {
      setTrackRendererDecision("forced-depth-fallback");
    } else if (lineFallback) {
      setTrackRendererDecision("forced-line-fallback");
    } else if (forcedProduction) {
      setTrackRendererDecision("forced-production");
    } else {
      void runTrackRendererCanary().then((result) => {
        if (cancelled) return;
        const useFallback = result.outcome === "fail";
        trackDepthLineFallbackRef.current = useFallback;
        setTrackDepthLineFallback(useFallback);
        setTrackRendererCanary(result);
        setTrackRendererDecision(
          result.outcome === "pass"
            ? "canary-pass"
            : result.outcome === "fail"
              ? "canary-fail"
              : "canary-inconclusive",
        );
        renderLayers(timeRef.current);
        mapRef.current?.triggerRepaint();
      });
    }

    if (params.get("trackDebug") === "1") {
      const requestedMode = params.get("trackMode");
      const mode: TrackDiagnosticMode = requestedMode === "path256" || requestedMode === "lines"
        ? requestedMode
        : "path2";
      trackDiagnosticModeRef.current = mode;
      setTrackDiagnosticMode(mode);
      const lumaLog = (globalThis as LumaDiagnosticsGlobal).luma?.log;
      if (lumaLog) lumaLog.level = Math.max(lumaLog.level, 1);
    }

    if (lineFallback || depthLineFallback || params.get("trackDebug") === "1") {
      renderLayers(timeRef.current);
      mapRef.current?.triggerRepaint();
    }

    return () => {
      cancelled = true;
    };
    // This opt-in diagnostic is selected on page load, not on replay updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectTrackDiagnosticMode(mode: TrackDiagnosticMode) {
    trackDiagnosticModeRef.current = mode;
    setTrackDiagnosticMode(mode);
    setTrackDiagnosticCopied(false);
    const url = new URL(window.location.href);
    url.searchParams.set("trackMode", mode);
    url.searchParams.delete("trackDepth");
    window.history.replaceState(window.history.state, "", url);
    renderLayers(timeRef.current);
    mapRef.current?.triggerRepaint();
  }

  async function copyTrackDiagnostics(report: string) {
    try {
      await navigator.clipboard.writeText(report);
    } catch {
      const field = document.createElement("textarea");
      field.value = report;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const copied = document.execCommand("copy");
      field.remove();
      if (!copied) return;
    }
    setTrackDiagnosticCopied(true);
  }
  // Hovered photo thumbnail preview (screen position from deck picking).
  const [hoverPhoto, setHoverPhoto] = useState<{ x: number; y: number; id: string; flightId: string; name: string; primary: boolean } | null>(null);

  function tracksFor(d: ReplayData): TimedTrackDatum[] {
    const cached = preparedTracks.current.get(d);
    if (cached) return cached;
    let index = 0;
    const scale = varioScaleFor(d);
    const tracks = splitReplaySamples(d).map((samples) => {
      const colors = samples.map(() => varioReplayColor(d.vario[index++] ?? 0, scale));
      return splineTrack(samples, colors);
    });
    preparedTracks.current.set(d, tracks);
    return tracks;
  }

  useEffect(() => {
    dataRef.current = data;
    timeRef.current = time;
    identityRef.current = { flightId, primaryFlightId, primaryOwnerId, selectedOwnerId };
    trackRef.current = tracksFor(data);
    groundElevationCacheRef.current.clear();
    terrainProfilesPublishedRef.current.delete(flightId);
    displayedTrackCacheRef.current = new WeakMap();
    chaseBearingRef.current = null;
    const map = mapRef.current;
    if (map) {
      removeShadow(map);
      if (cameraModeRef.current !== "fixed") centerOnGlider(time, cameraModeRef.current === "chase");
      syncShadow();
      renderLayers(time);
      map.triggerRepaint();
    }
    // Time/transport changes are handled by the animation effect; a selection
    // updates the data in the existing map instead of reconstructing WebGL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, flightId, primaryFlightId, primaryOwnerId, selectedOwnerId]);

  function positionAt(t: number): [number, number, number] {
    return replayPositionAt(dataRef.current!, t);
  }

  function varioAt(t: number): number {
    const d = dataRef.current!;
    const { i, f } = locateSample(d.samples, t);
    return (d.vario[i - 1] ?? 0) + ((d.vario[i] ?? 0) - (d.vario[i - 1] ?? 0)) * f;
  }

  // Replay altitudes already include the shared GPS/baro calibration.
  function zOf(alt: number) {
    return alt * TERRAIN_EXAGGERATION;
  }

  /**
   * Queried terrain elevation at a point, or null if not reliably known yet.
   * queryTerrainElevation can return 0 (not null) before the DEM is ready, so
   * accept zero only once the source reports loaded (real sea-level terrain is
   * valid). Reject elevations outside a plausible real-world range too.
   */
  function groundElevationAt(lon: number, lat: number): number | null {
    const map = mapRef.current;
    if (!map?.style) return null;
    let ground: number | null = null;
    try {
      ground = map.queryTerrainElevation([lon, lat]);
    } catch {
      ground = null;
    }
    const terrainIsLoaded = map.getSource("dem")
      ? map.isSourceLoaded("dem")
      : false;
    if (
      ground == null ||
      !Number.isFinite(ground) ||
      (ground === 0 && !terrainIsLoaded) ||
      ground < -500 ||
      ground > 9000
    ) {
      return null;
    }
    return ground;
  }

  function cachedGroundElevationAt(cacheKey: number, lon: number, lat: number): number | null {
    const cached = groundElevationCacheRef.current.get(cacheKey);
    if (cached != null) return cached;
    const ground = groundElevationAt(lon, lat);
    if (ground != null) groundElevationCacheRef.current.set(cacheKey, ground);
    return ground;
  }

  function displayedTrackAt(track: TimedTrackDatum, t: number): MultiColorPathDatum {
    if (trackDisplayRef.current === "full") return track;
    let low = 0;
    let high = track.times.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (track.times[middle] <= t) low = middle + 1;
      else high = middle;
    }
    const count = Math.min(track.path.length, low);
    const cached = displayedTrackCacheRef.current.get(track);
    if (cached?.count === count) return cached.value;
    const value = {
      path: track.path.slice(0, count),
      colors: track.colors.slice(0, count),
    };
    displayedTrackCacheRef.current.set(track, { count, value });
    return value;
  }

  // Keep the marker and camera at the same altitude as the recorded path.
  function markerAnchorZ(pos: [number, number, number]): number {
    return zOf(pos[2]);
  }

  /**
   * deck.gl's pixel-sized billboards use the camera target's focal depth.
   * When a pitched pan moves the pilot nearer or farther than that target,
   * their apparent size changes even though sizeUnits is "pixels". Scale the
   * marker by its view-depth ratio so the final projected size stays fixed.
   */
  function markerPerspectiveScale(position: [number, number, number]): number {
    const map = mapRef.current;
    if (!map) return 1;
    const target = maplibregl.MercatorCoordinate.fromLngLat(
      map.getCenter(),
      map.getCameraTargetElevation(),
    );
    const marker = maplibregl.MercatorCoordinate.fromLngLat(
      [position[0], position[1]],
      position[2],
    );
    const pitch = (map.getPitch() * Math.PI) / 180;
    const bearing = (map.getBearing() * Math.PI) / 180;
    const forwardX = Math.sin(pitch) * Math.sin(bearing);
    const forwardY = -Math.sin(pitch) * Math.cos(bearing);
    const forwardZ = Math.cos(pitch);
    const fov = (map.getVerticalFieldOfView() * Math.PI) / 180;
    const cameraToCenterPixels = map.getCanvas().clientHeight / 2 / Math.tan(fov / 2);
    const targetDepth = cameraToCenterPixels / (512 * 2 ** map.getZoom());
    if (!Number.isFinite(targetDepth) || targetDepth <= 0) return 1;
    const markerDepth =
      targetDepth +
      (marker.x - target.x) * forwardX +
      (marker.y - target.y) * forwardY +
      (marker.z - target.z) * forwardZ;
    if (!Number.isFinite(markerDepth) || markerDepth <= 0) return 1;
    return Math.max(0.05, Math.min(20, markerDepth / targetDepth));
  }

  function normalizeBearing(bearing: number) {
    return ((bearing % 360) + 360) % 360;
  }

  function pilotReadoutStyle(position: [number, number, number]) {
    const scale = markerPerspectiveScale(position);
    return {
      getColor: [255, 255, 255] as [number, number, number],
      getSize: ALT_LABEL_FONT_PX * scale,
      sizeUnits: "pixels" as const,
      fontFamily: "Arial, Helvetica, sans-serif",
      fontWeight: 700,
      billboard: true,
      background: true,
      getBackgroundColor: [39, 39, 39, 235] as [number, number, number, number],
      backgroundPadding: [ALT_LABEL_PADDING_X * scale, ALT_LABEL_PADDING_Y * scale] as [number, number],
    };
  }

  function angularDelta(from: number, to: number) {
    return ((((to - from) % 360) + 540) % 360) - 180;
  }

  function easedChaseBearing(t: number) {
    const map = mapRef.current;
    const d = dataRef.current;
    if (!map || !d) return map?.getBearing() ?? 0;
    const heading = chaseCourse(d.samples, t, d.gapThresholdS);
    // Chase bearing = the travel heading. In MapLibre, bearing is the compass
    // direction at the TOP of the screen, so bearing == heading puts the glider's
    // travel toward the top and the camera BEHIND it, looking forward.
    if (heading == null) {
      // Thermalling / no stable heading — hold the last bearing (don't spin).
      chaseClockRef.current = performance.now();
      chaseBearingRef.current ??= normalizeBearing(map.getBearing() - chaseOffsetRef.current);
      return chaseBearingRef.current;
    }
    // On entering chase (ref cleared) snap straight behind; otherwise ease so
    // turns are smooth, not jerky.
    if (chaseBearingRef.current == null) {
      chaseBearingRef.current = heading;
      chaseClockRef.current = performance.now();
      return heading;
    }
    const now = performance.now();
    const dt = Math.min(0.25, Math.max(0, (now - chaseClockRef.current) / 1000));
    chaseClockRef.current = now;
    const delta = angularDelta(chaseBearingRef.current, heading);
    const next = normalizeBearing(chaseBearingRef.current + Math.sign(delta) * Math.min(Math.abs(delta) * (1 - Math.exp(-3 * dt)), dt * 72));
    chaseBearingRef.current = next;
    return next;
  }

  // Controls centre immediately; playback follows the calibrated marker height.
  // Follow preserves pitch/bearing; chase also eases bearing toward the track.
  // setCenterClampedToGround(false) lets the camera target follow flight altitude.
  function centerOnGlider(
    t: number,
    chase = false,
    orbitBearing?: number,
    zoom?: number,
    smooth = false,
  ) {
    const map = mapRef.current;
    if (!map?.style || !dataRef.current) return;
    if (map.getCenterClampedToGround()) map.setCenterClampedToGround(false);
    const p = positionAt(t);
    const padding = trackingPadding(p[2]);
    if (smooth) {
      trackingTargetRef.current = { values: [p[0], p[1], markerAnchorZ(p), padding.top, padding.bottom], chase, bearing: orbitBearing };
      return;
    }
    trackingTargetRef.current = null;
    trackingMotionRef.current = null;
    map.jumpTo({
      center: [p[0], p[1]],
      elevation: markerAnchorZ(p),
      padding,
      ...(zoom != null ? { zoom } : {}),
      ...(chase
        ? { bearing: easedChaseBearing(t) + chaseOffsetRef.current, pitch: chasePitchRef.current }
        : orbitBearing != null
          ? { bearing: orbitBearing }
          : {}),
    });
  }

  function trackingPadding(alt: number) {
    const map = mapRef.current;
    const d = dataRef.current;
    if (!map || !d) return { top: MARKER_CENTERING_TOP_PADDING_PX, bottom: 0, left: 0, right: 0 };
    const height = map.getContainer().clientHeight;
    const mobile = map.getContainer().clientWidth < 640;
    const range = altitudeRangeFor(d);
    const badge = (mobile ? 50 : sharedBadgeHeight()) + NAME_BANNER_POINTER_PX + GLIDER_ICON_WIDTH_PX + CONNECTOR_HEIGHT_PX + ALT_LABEL_HEIGHT_PX + LABEL_GAP_PX * 2;
    const y = altitudeAnchorY(alt, range[0], range[1], height, badge, mobile);
    return { top: Math.max(0, y * 2 - height), bottom: Math.max(0, height - y * 2), left: 0, right: 0 };
  }

  // Pull back to an overview of the whole flight path. bearing/pitch are
  // passed INTO fitBounds itself (not applied after) — cameraForBounds
  // computes center/zoom for bearing 0 unless told otherwise, so leaving
  // bearing out fits the box as if north-up, then rotating afterward swings
  // the (non-square) bounding box off-center toward one corner. Folding
  // pitch in here too lets an animated re-fit tilt smoothly in the same
  // motion instead of snapping pitch at the end.
  //
  // Padding is deliberately NOT uniform: fitBounds computes center/zoom as
  // if the camera were looking straight down, then the pitch is applied on
  // top. Under a steep pitch, that flat-computed "center" renders much
  // closer to the TOP of frame than its flat-projection position suggests —
  // confirmed empirically (the resulting camera params are 100%
  // reproducible; only the on-screen position looks off, every time, at
  // every zoom/basemap-load state — so this is a pitch/padding calibration
  // issue, not a data-loading race). Reserving extra clearance at the top
  // pushes the fitted content down toward the visual centre instead.
  function fitToRoute(duration = 0) {
    const map = mapRef.current;
    const d = dataRef.current;
    if (!map || !d) return;
    trackingTargetRef.current = null;
    trackingMotionRef.current = null;
    // Stop follow/orbit synchronously; the next replay frame must not cancel
    // fitBounds (especially on slower machines).
    if (duration > 0) {
      cameraModeRef.current = "fixed";
      onManualCameraChangeRef.current?.();
      if (trackedZoomAnimationRef.current != null) cancelAnimationFrame(trackedZoomAnimationRef.current);
      trackedZoomAnimationRef.current = null;
      map.stop();
    }
    if (map.getCenterClampedToGround() === false) map.setCenterClampedToGround(true);
    // Follow mode leaves camera padding behind; fitBounds adds its own padding.
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    map.fitBounds(
      [
        [d.bounds[0], d.bounds[1]],
        [d.bounds[2], d.bounds[3]],
      ],
      {
        padding: { top: Math.min(ROUTE_FIT_TOP_PADDING_PX, map.getContainer().clientHeight * 0.4), bottom: 40, left: 40, right: 40 },
        duration,
        essential: true,
        maxZoom: 16,
        bearing: -20,
        pitch: 62,
      },
    );
  }

  function centerOnPilot() {
    centerOnGlider(timeRef.current, cameraModeRef.current === "chase");
  }

  function fitToXcRoute() {
    const map = mapRef.current;
    const route = xcRouteRef.current;
    if (!map || !route) return;
    const points = route.shape === "open"
      ? [route.start, ...route.vertices, route.finish]
      : route.vertices;
    const bounds = new maplibregl.LngLatBounds();
    for (const point of points) {
      if (point && Number.isFinite(point.lon) && Number.isFinite(point.lat)) {
        bounds.extend([point.lon, point.lat]);
      }
    }
    if (bounds.isEmpty()) return;

    // Keep the overview steady even when playback or an orbit was active.
    cameraModeRef.current = "fixed";
    onManualCameraChangeRef.current?.();
    if (trackedZoomAnimationRef.current != null) {
      cancelAnimationFrame(trackedZoomAnimationRef.current);
      trackedZoomAnimationRef.current = null;
    }
    map.stop();
    preserveCameraOnFixedRef.current = false;
    map.setCenterClampedToGround(true);
    map.fitBounds(bounds, {
      padding: { top: 65, bottom: 65, left: 65, right: 65 },
      bearing: 0,
      pitch: 0,
      maxZoom: 17,
      duration: 0,
    });
  }

  function resetChase() {
    chaseOffsetRef.current = 0;
    chaseBearingRef.current = null;
    chaseClockRef.current = performance.now();
    if (cameraModeRef.current === "chase") centerOnGlider(timeRef.current, true);
  }

  function captureState(): CaptureMapState | null {
    const map = mapRef.current;
    if (!map?.style) return null;
    const center = map.getCenter();
    const padding = map.getPadding();
    return {
      camera: {
        center: [center.lng, center.lat], bearing: map.getBearing(), pitch: map.getPitch(), zoom: map.getZoom(),
        elevation: map.getCameraTargetElevation(), padding: { top: padding.top ?? 0, bottom: padding.bottom ?? 0, left: padding.left ?? 0, right: padding.right ?? 0 },
      },
      ready: Boolean(overlayRef.current && map.loaded() && map.areTilesLoaded() && map.getSource("dem") && map.isSourceLoaded("dem")),
    };
  }

  function captureFrame(camera: CaptureCamera, preview = false): Promise<CaptureMapState> {
    if (!isLocalReplayCapture()) return Promise.reject(new Error("Replay capture is available only in local development."));
    const map = mapRef.current;
    if (!map?.style || !dataRef.current || !overlayRef.current) return Promise.reject(new Error("The replay renderer is unavailable."));
    map.stop();
    trackingTargetRef.current = null;
    trackingMotionRef.current = null;
    const pilot = positionAt(timeRef.current);
    const elevation = camera.elevation ?? (camera.center === null ? markerAnchorZ(pilot) : undefined);

    return new Promise((resolve, reject) => {
      let settling: number | null = null;
      let completed = false;
      const timeout = window.setTimeout(() => finish(new Error("Map or terrain tiles did not finish rendering this capture frame.")), 25000);
      function finish(error?: Error, state?: CaptureMapState) {
        if (completed) return;
        completed = true;
        window.clearTimeout(timeout);
        if (settling !== null) cancelAnimationFrame(settling);
        map!.off("render", check);
        map!.off("idle", check);
        map!.off("remove", removed);
        if (error || !state) reject(error ?? new Error("Capture renderer unavailable."));
        else resolve(state);
      }
      function removed() { finish(new Error("The map was removed during capture.")); }
      function check() {
        if (settling !== null || (!preview && !captureState()?.ready)) return;
        // The map's render/idle events include the interleaved deck.gl draw.
        // Allow the completed browser frame and any terrain-driven layer update
        // to reach the compositor before handing it to the screenshot tool.
        settling = requestAnimationFrame(() => {
          settling = requestAnimationFrame(() => {
            settling = null;
            const state = captureState();
            if (state && (preview || state.ready)) finish(undefined, state);
          });
        });
      }
      map.on("render", check);
      map.on("idle", check);
      map.on("remove", removed);
      try {
        map.setCenterClampedToGround(elevation === undefined);
        map.jumpTo({
          center: camera.center ?? [pilot[0], pilot[1]],
          bearing: camera.bearing, pitch: camera.pitch, zoom: camera.zoom,
          padding: camera.padding ?? (camera.center === null ? trackingPadding(pilot[2]) : { top: 0, bottom: 0, left: 0, right: 0 }),
          ...(elevation === undefined ? {} : { elevation }),
        });
        renderLayers(timeRef.current);
        map.triggerRepaint();
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  useImperativeHandle(ref, () => ({ centerOnPilot, fitToRoute: () => fitToRoute(600), fitToXcRoute, resetChase, captureState, captureFrame }));

  function shadowGeoJson(d: ReplayData, t: number): GeoJsonData {
    return {
      type: "FeatureCollection",
      features: tracksFor(d).map((track) => displayedTrackAt(track, t)).filter((track) => track.path.length >= 2).map((track) => ({
        type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: track.path.map((s) => [s[0], s[1]]) },
      })),
    } as GeoJsonData;
  }

  function removeShadow(map: maplibregl.Map) {
    shadowSampleCountRef.current = -1;
    // MapLibre clears its style while the WebGL context is lost.
    if (!map.style) return;
    if (map.getLayer(SHADOW_LAYER_ID)) map.removeLayer(SHADOW_LAYER_ID);
    if (map.getSource(SHADOW_SOURCE_ID)) map.removeSource(SHADOW_SOURCE_ID);
  }

  function syncShadow() {
    const map = mapRef.current;
    const d = dataRef.current;
    if (!map || !map.isStyleLoaded()) return;
    if (!map.getSource(XC_SOURCE) || !map.getLayer("xc-route-line")) {
      syncXcMapRoute(map, xcRouteRef.current);
    }
    if (!showShadowRef.current || !d || d.samples.length < 2 || (timeRef.current < 0 && trackDisplayRef.current === "elapsed")) {
      removeShadow(map);
      return;
    }

    const source = map.getSource(SHADOW_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    const sampleCount =
      trackDisplayRef.current === "full"
        ? d.samples.length
        : Math.max(2, locateSample(d.samples, timeRef.current).i + 1);
    if (!source) {
      map.addSource(SHADOW_SOURCE_ID, {
        type: "geojson",
        data: shadowGeoJson(d, timeRef.current),
      });
      shadowSampleCountRef.current = sampleCount;
    } else if (shadowSampleCountRef.current !== sampleCount) {
      source.setData(shadowGeoJson(d, timeRef.current));
      shadowSampleCountRef.current = sampleCount;
    }

    // A style diff can preserve our source while dropping its layer. Always
    // check the layer separately so the ground line is restored after a map
    // view change even when its underlying GeoJSON is already current.
    if (!map.getLayer(SHADOW_LAYER_ID)) {
      const firstSymbol = map
        .getStyle()
        .layers?.find((l) => l.type === "symbol")?.id;
      map.addLayer(
        {
          id: SHADOW_LAYER_ID,
          type: "line",
          source: SHADOW_SOURCE_ID,
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            // A subtle grey footprint, a touch stronger than a faint shadow so
            // it reads on the terrain without competing with the coloured track.
            "line-color": "#3a3a3a",
            "line-opacity": 0.5,
            "line-width": 3,
          },
        },
        firstSymbol,
      );
    }
  }

  function renderLayers(t: number) {
    const overlay = overlayRef.current;
    const d = dataRef.current;
    const tracks = trackRef.current;
    if (!overlay || !mapRef.current?.style || !d || !tracks.length) return;
    const displayedTracks = tracks.map((track) => displayedTrackAt(track, t)).filter((track) => track.path.length >= 2);
    const pos = positionAt(t);
    const state = replayStateAt(d, t);
    const identities = identityRef.current;
    const primary = identities.selectedOwnerId === identities.primaryOwnerId;
    const nowMs = d.takeoffMs + t * 1000;
    const companions = companionRef.current;
    type PhotoIcon = { id: string; flightId: string; name: string; primary: boolean; tSec: number; position: [number, number, number] };
    const photoIcons: PhotoIcon[] = photosRef.current.filter(isPinned).flatMap((ph) => {
      const f = companions.find((f) => f.id === ph.flightId);
      if (!f) return [];
      const q = ph.tSec != null ? replayPositionAt(f.replay, ph.tSec) : [ph.lon!, ph.lat!, ph.altM ?? 0];
      const terrain = groundElevationAt(q[0], q[1]);
      // Keep the existing placement, but prevent photo pins from sitting underground.
      const altitude = terrain == null ? q[2] : Math.max(q[2], terrain);
      return [{ id: ph.id, flightId: f.id, name: f.owner.displayName, primary: f.owner.id === identities.primaryOwnerId,
        tSec: ph.tSec ?? -1, position: [q[0], q[1], zOf(altitude)] as [number, number, number] }];
    });

    // The ground elevation directly under the glider's current position.
    const ground = groundElevationAt(pos[0], pos[1]);

    type CurtainDatum = {
      polygon: [number, number, number][];
      color: [number, number, number, number];
    };
    const curtainLayers: SolidPolygonLayer<CurtainDatum>[] = [];
    if (showShadowRef.current && state === "Flying") {
      type CurtainSample = {
        time: number;
        position: [number, number, number];
        ground: number;
        top: number;
        recency: number;
      };
      const start = Math.max(0, t - CURTAIN_WINDOW_S);
      const sampleCount = Math.max(2, Math.ceil(t - start) + 1);
      const curtainSamples: CurtainSample[] = [];
      for (let index = 0; index < sampleCount; index++) {
        const sampleTime = start + ((t - start) * index) / (sampleCount - 1);
        if (replayStateAt(d, sampleTime) !== "Flying") continue;
        const samplePos = positionAt(sampleTime);
        const sampleGround = cachedGroundElevationAt(
          Math.round(sampleTime),
          samplePos[0],
          samplePos[1],
        );
        if (sampleGround == null) continue;
        const recency = Math.max(0, Math.min(1, 1 - (t - sampleTime) / CURTAIN_WINDOW_S));
        curtainSamples.push({
          time: sampleTime,
          position: samplePos,
          ground: sampleGround,
          // The trailing edge collapses toward the terrain as it fades. This
          // makes a continuous wake rather than a row of separate drop bars.
          top: sampleGround + Math.max(0, zOf(samplePos[2]) - sampleGround) * recency,
          recency,
        });
      }

      const curtain: CurtainDatum[] = [];
      for (let index = 1; index < curtainSamples.length; index++) {
        const a = curtainSamples[index - 1];
        const b = curtainSamples[index];
        if (b.time - a.time > 2) continue;
        const temporal = Math.pow((a.recency + b.recency) / 2, 1.35);
        const [red, green, blue] = varioReplayColor(
          varioAt((a.time + b.time) / 2),
          varioScaleFor(d),
        );
        for (let band = 0; band < CURTAIN_VERTICAL_BANDS; band++) {
          const lower = band / CURTAIN_VERTICAL_BANDS;
          const upper = (band + 1) / CURTAIN_VERTICAL_BANDS;
          const verticalFade = Math.pow(1 - (lower + upper) / 2, 0.7);
          const alpha = Math.round(184 * temporal * verticalFade);
          if (alpha < 2) continue;
          curtain.push({
            polygon: [
              [a.position[0], a.position[1], a.ground + (a.top - a.ground) * lower],
              [b.position[0], b.position[1], b.ground + (b.top - b.ground) * lower],
              [b.position[0], b.position[1], b.ground + (b.top - b.ground) * upper],
              [a.position[0], a.position[1], a.ground + (a.top - a.ground) * upper],
            ],
            color: [red, green, blue, alpha],
          });
        }
      }
      if (curtain.length > 0) {
        curtainLayers.push(
          new SolidPolygonLayer<CurtainDatum>({
            id: "altitude-time-curtain-mesh",
            data: curtain,
            getPolygon: (segment) => segment.polygon,
            getFillColor: (segment) => segment.color,
            filled: true,
            extruded: false,
            pickable: false,
            material: false,
            // The curtain polygons are vertical; normal polygon tessellation
            // projects to lon/lat and collapses them to zero area.
            _full3d: true,
            parameters: {
              cullMode: "none",
              depthWriteEnabled: false,
              depthCompare: "less-equal",
            },
          }),
        );
      }
    }

    // Stack the connector, live altitude, vertical SVG name banner, and
    // white-on-black glider above the calibrated flight position.
    type LabelDatum = { text: string; position: [number, number, number] };
    const nameText = pilotNameRef.current ? displayedPilotName(pilotNameRef.current) : null;
    const colors = groupColorsRef.current;
    const identityColor = primary ? colors.groupPrimary : colors.groupCompanion;
    const nameBanner = verticalNameBanner(nameText, identityColor, colors.groupBadgeText, colors.groupBadgeBorder, displayedBadgeHeight());
    const anchorZ = zOf(pos[2]);
    const anchorPos: [number, number, number] = [pos[0], pos[1], anchorZ];
    const markerScale = markerPerspectiveScale(anchorPos);
    const markerPixels = (pixels: number) => pixels * markerScale;
    // ASL and AGL use the same calibrated altitude as the profile and path.
    const isAgl = altitudeModeRef.current === "agl";
    const displayAlt = isAgl && ground != null
      ? (anchorZ - ground) / TERRAIN_EXAGGERATION
      : pos[2];
    // depthTest: false on every piece of the marker so it always paints in
    // front of the flight path (and terrain) from the camera's viewpoint,
    // rather than being cut into by whichever geometry the depth buffer says
    // is technically nearer — the track passes very close to the anchor
    // point by construction, so ordinary depth testing let it slice into the
    // label at some viewing angles.
    const poleLayers: (IconLayer<[number, number, number]> | TextLayer<LabelDatum>)[] = [
      new ScreenSpaceIconLayer<[number, number, number]>({
        id: "glider-connector",
        data: [anchorPos],
        billboard: true,
        parameters: { depthCompare: "always", depthWriteEnabled: false },
        getIcon: () => ({
          url: `data:image/svg+xml,${encodeURIComponent(CONNECTOR_SVG.replace("rgb(216,255,0)", identityColor))}`,
          width: CONNECTOR_WIDTH_PX,
          height: CONNECTOR_HEIGHT_PX,
          anchorX: CONNECTOR_WIDTH_PX / 2,
          anchorY: CONNECTOR_HEIGHT_PX,
        }),
        getPosition: (p) => p,
        getSize: CONNECTOR_HEIGHT_PX,
        sizeUnits: "pixels",
      }),
    ];
    poleLayers.push(
      new TextLayer<LabelDatum>({
        id: "glider-altitude",
        data: [
          {
            text: state === "Flying" ? `${formatAltitude(Math.round(displayAlt), unitsRef.current)} ${isAgl ? "AGL" : "MSL"}` : state,
            position: anchorPos,
          },
        ],
        getText: (l) => l.text,
        getPosition: (l) => l.position,
        parameters: { depthCompare: "always", depthWriteEnabled: false },
        // Bottom edge sits CONNECTOR_HEIGHT_PX above the anchor (on top of
        // the leader line), growing further upward from there.
        getPixelOffset: [0, -markerPixels(CONNECTOR_HEIGHT_PX)],
        getAlignmentBaseline: "bottom",
        ...pilotReadoutStyle(anchorPos),
      }),
    );
    if (nameBanner) {
      poleLayers.push(
        new ScreenSpaceIconLayer<[number, number, number]>({
          id: "glider-name",
          data: [anchorPos],
          billboard: true,
          parameters: { depthCompare: "always", depthWriteEnabled: false },
          getIcon: () => ({
            url: nameBanner.url,
            width: nameBanner.width,
            height: nameBanner.height,
            anchorX: nameBanner.width / 2,
            anchorY: nameBanner.height,
          }),
          getPosition: (p) => p,
          getPixelOffset: [
            0,
            -(CONNECTOR_HEIGHT_PX + ALT_LABEL_HEIGHT_PX + LABEL_GAP_PX),
          ],
          getSize: nameBanner.displayHeight,
          sizeUnits: "pixels",
          sizeBasis: "height",
        }),
      );
    }
    const iconBottomOffset =
      CONNECTOR_HEIGHT_PX +
      ALT_LABEL_HEIGHT_PX +
      LABEL_GAP_PX +
      (nameBanner ? nameBanner.displayHeight + LABEL_GAP_PX : 0);
    poleLayers.push(
      new ScreenSpaceIconLayer<[number, number, number]>({
        id: "glider-marker",
        data: state === "Flying" ? [anchorPos] : [],
        billboard: true,
        parameters: { depthCompare: "always", depthWriteEnabled: false },
        getIcon: () => ({
          url: GLIDER_ICON,
          width: GLIDER_ICON_SOURCE_WIDTH,
          height: GLIDER_ICON_SOURCE_HEIGHT,
          anchorX: GLIDER_ICON_SOURCE_WIDTH / 2,
          anchorY: GLIDER_ICON_SOURCE_HEIGHT,
        }),
        getPosition: (p) => p,
        getPixelOffset: [0, -iconBottomOffset],
        getSize: GLIDER_ICON_WIDTH_PX,
        sizeUnits: "pixels",
        sizeBasis: "width",
      }),
    );

    const companion = companionLayers(nowMs);
    const diagnosticMode = trackDiagnosticModeRef.current;
    const lineFallback = trackLineFallbackRef.current && !diagnosticMode;
    const depthLineFallback = trackDepthLineFallbackRef.current && !diagnosticMode;
    const segmentedFallback = lineFallback || depthLineFallback;
    const path2Tracks = diagnosticMode === "path2"
      ? displayedTracks.map(twoPointDiagnosticTrack)
      : [];
    const path256Tracks = diagnosticMode === "path256"
      ? displayedTracks.map((track) => sampledDiagnosticTrack(track, 256))
      : [];
    const lineSegments = diagnosticMode === "lines" || segmentedFallback
      ? diagnosticLineSegments(displayedTracks)
      : [];
    const lineVertices = lineFallback
      ? diagnosticLineVertices(displayedTracks)
      : [];
    const primaryTrackProps = {
      id: `track-color-${identities.flightId}-${trackDisplayRef.current}`,
      data: displayedTracks,
      getPath: (flight: MultiColorPathDatum) =>
        flight.path.map((p) => [p[0], p[1], zOf(p[2])] as [number, number, number]),
      getWidth: PRIMARY_TRACK_WIDTH_PX,
      widthUnits: "pixels" as const,
      widthMinPixels: PRIMARY_TRACK_WIDTH_PX,
      billboard: true,
      parameters: { depthWriteEnabled: true, depthCompare: "less-equal" as const },
      capRounded: true,
      jointRounded: true,
    };
    const diagnosticPathProps = {
      getPath: (flight: MultiColorPathDatum) =>
        flight.path.map((p) => [p[0], p[1], zOf(p[2])] as [number, number, number]),
      getColor: LEAF_GREEN,
      getWidth: PRIMARY_TRACK_WIDTH_PX,
      widthUnits: "pixels" as const,
      widthMinPixels: PRIMARY_TRACK_WIDTH_PX,
      billboard: true,
      parameters: { depthWriteEnabled: false, depthCompare: "always" as const },
      capRounded: true,
      jointRounded: true,
    };
    const ignoredDepth = { depthWriteEnabled: false, depthCompare: "always" as const };
    const linePosition = (point: number[]) =>
      [point[0], point[1], zOf(point[2])] as [number, number, number];
    let primaryTrackLayers: Layer[];
    if (diagnosticMode === "path2") {
      primaryTrackLayers = [
        new PathLayer<MultiColorPathDatum>({
          ...diagnosticPathProps,
          id: `track-path2-${identities.flightId}-${trackDisplayRef.current}`,
          data: path2Tracks,
        }),
      ];
    } else if (diagnosticMode === "path256") {
      primaryTrackLayers = [
        new PathLayer<MultiColorPathDatum>({
          ...diagnosticPathProps,
          id: `track-path256-${identities.flightId}-${trackDisplayRef.current}`,
          data: path256Tracks,
        }),
      ];
    } else if (diagnosticMode === "lines") {
      primaryTrackLayers = [
        new LineLayer<DiagnosticLineSegment>({
          id: `track-lines-${identities.flightId}-${trackDisplayRef.current}`,
          data: lineSegments,
          getSourcePosition: (segment) => linePosition(segment.source),
          getTargetPosition: (segment) => linePosition(segment.target),
          getColor: (segment) => segment.color,
          getWidth: PRIMARY_TRACK_WIDTH_PX,
          widthUnits: "pixels",
          widthMinPixels: PRIMARY_TRACK_WIDTH_PX,
          parameters: ignoredDepth,
        }),
      ];
    } else if (depthLineFallback) {
      const depthTested = { depthWriteEnabled: true, depthCompare: "less-equal" as const };
      primaryTrackLayers = [
        new PerspectiveOutlinedLineLayer<DiagnosticLineSegment>({
          id: `track-line-fallback-depth-${identities.flightId}-${trackDisplayRef.current}`,
          data: lineSegments,
          getSourcePreviousPosition: (segment) => linePosition(segment.sourcePrevious),
          getSourcePosition: (segment) => linePosition(segment.source),
          getTargetPosition: (segment) => linePosition(segment.target),
          getTargetNextPosition: (segment) => linePosition(segment.targetNext),
          getColor: (segment) => segment.color,
          getWidth: PRIMARY_TRACK_WIDTH_PX,
          widthUnits: "pixels",
          widthMinPixels: PRIMARY_TRACK_WIDTH_PX,
          outlineColor: TRACK_FALLBACK_OUTLINE,
          innerWidthRatio: PRIMARY_TRACK_INNER_WIDTH_RATIO,
          parameters: depthTested,
        }),
      ];
    } else if (lineFallback) {
      const outerStroke = {
        data: lineSegments,
        getSourcePosition: (segment: DiagnosticLineSegment) => linePosition(segment.source),
        getTargetPosition: (segment: DiagnosticLineSegment) => linePosition(segment.target),
        widthUnits: "pixels" as const,
        parameters: ignoredDepth,
      };
      const jointPositions = {
        data: lineVertices,
        getPosition: (vertex: DiagnosticLineVertex) => linePosition(vertex.position),
        radiusUnits: "pixels" as const,
        billboard: true,
        stroked: false,
      };
      primaryTrackLayers = [
        new LineLayer<DiagnosticLineSegment>({
          ...outerStroke,
          id: `track-line-fallback-outline-${identities.flightId}-${trackDisplayRef.current}`,
          getColor: TRACK_FALLBACK_OUTLINE,
          getWidth: TRACK_FALLBACK_OUTER_WIDTH_PX,
          widthMinPixels: TRACK_FALLBACK_OUTER_WIDTH_PX,
        }),
        new ScatterplotLayer<DiagnosticLineVertex>({
          ...jointPositions,
          id: `track-line-fallback-outline-joints-${identities.flightId}-${trackDisplayRef.current}`,
          getFillColor: TRACK_FALLBACK_OUTLINE,
          getRadius: TRACK_FALLBACK_OUTER_WIDTH_PX / 2,
          radiusMinPixels: TRACK_FALLBACK_OUTER_WIDTH_PX / 2,
          parameters: ignoredDepth,
        }),
        new LineLayer<DiagnosticLineSegment>({
          ...outerStroke,
          id: `track-line-fallback-color-${identities.flightId}-${trackDisplayRef.current}`,
          getColor: (segment) => segment.color,
          getWidth: TRACK_FALLBACK_INNER_WIDTH_PX,
          widthMinPixels: TRACK_FALLBACK_INNER_WIDTH_PX,
          parameters: ignoredDepth,
        }),
        new ScatterplotLayer<DiagnosticLineVertex>({
          ...jointPositions,
          id: `track-line-fallback-color-joints-${identities.flightId}-${trackDisplayRef.current}`,
          getFillColor: (vertex) => vertex.color,
          getRadius: TRACK_FALLBACK_INNER_WIDTH_PX / 2,
          radiusMinPixels: TRACK_FALLBACK_INNER_WIDTH_PX / 2,
          parameters: ignoredDepth,
        }),
      ];
    } else {
      primaryTrackLayers = [
        new MultiColorPathLayer({
          ...primaryTrackProps,
          getColor: (flight) => flight.colors,
          updateTriggers: { getColor: d },
        }),
      ];
    }
    overlay.setProps({
      layers: [
        ...companion.opaqueTracks,
        ...primaryTrackLayers,
        ...curtainLayers,
        // Blend translucent ribbons after opaque tracks and trails. They test
        // existing depth but must not block other tracks from showing through.
        ...companion.translucentTracks,
        // Photo pins clear every track/curtain but remain below all badges.
        new ScreenSpaceIconLayer<PhotoIcon>({
          id: "photo-pins",
          data: photoIcons,
          pickable: true,
          billboard: true,
          parameters: { depthCompare: "always", depthWriteEnabled: false },
          getIcon: (photo) => ({ url: cameraIcon(photo.primary ? colors.groupPrimary : colors.groupCompanion), width: 68, height: 68, anchorX: 34, anchorY: 34 }),
          getPosition: (d) => d.position,
          getSize: 30,
          sizeBasis: "width",
          sizeUnits: "pixels",
          updateTriggers: { getIcon: [colors.groupPrimary, colors.groupCompanion] },
          onHover: (info) => {
            const o = info.object as PhotoIcon | null;
            if (o) {
              setHoverPhoto({ x: info.x, y: info.y, id: o.id, flightId: o.flightId, name: o.name, primary: o.primary });
            } else {
              setHoverPhoto(null);
            }
          },
          onClick: (info) => {
            const o = info.object as PhotoIcon | null;
            if (o) onPhotoOpenRef.current?.(o.id, o.tSec >= 0 ? o.tSec : null);
            return true;
          },
        }),
        ...companion.badges,
        // Vector glider marker, sharp name-plate, and live altitude readout.
        ...poleLayers,
      ],
    });
  }

  function sharedBadgeHeight(): number {
    // Keep the longest loaded name's height for this replay session, even if
    // that pilot is subsequently hidden. Selection cannot change dimensions.
    const names = [pilotNameRef.current ?? "", ...companionRef.current.map((f) => f.owner.displayName)];
    badgeHeightRef.current = Math.max(badgeHeightRef.current, ...names.map((name) => Math.ceil(name.toUpperCase().length * 9 + 23)));
    return badgeHeightRef.current;
  }

  function displayedPilotName(name: string) {
    return (containerRef.current?.clientWidth ?? 1000) < 640
      ? (name.match(/[\p{L}\p{N}]+/gu) ?? []).map((part) => Array.from(part)[0]).slice(0, 3).join("").toUpperCase()
      : name.toUpperCase();
  }
  function displayedBadgeHeight() {
    return (containerRef.current?.clientWidth ?? 1000) < 640 ? 50 : sharedBadgeHeight();
  }

  function companionLayers(nowMs: number): { opaqueTracks: Layer[]; translucentTracks: Layer[]; badges: Layer[] } {
    const opaqueTracks: Layer[] = [];
    const translucentTracks: Layer[] = [];
    const layers: Layer[] = [];
    const all = companionRef.current;
    const selectedId = identityRef.current.flightId;
    const selectedOwner = all.find((f) => f.id === selectedId)?.owner.id;
    const colors = groupColorsRef.current;
    const translucent = colors.groupTrackAlpha < 1 || colors.groupTrackOutlineAlpha < 1;
    const depthLineFallback = trackDepthLineFallbackRef.current && !trackDiagnosticModeRef.current;
    for (const flight of all) {
      if (flight.id === selectedId) continue;
      const local = (nowMs - flight.takeoffMs) / 1000;
      const paths = tracksFor(flight.replay).map((path) => displayedTrackAt(path, local)).filter((p) => p.path.length >= 2);
      const pathProps = {
        data: paths,
        getPath: (p: MultiColorPathDatum) => p.path.map((q) => [q[0], q[1], zOf(q[2])] as [number, number, number]),
        widthUnits: "pixels" as const, billboard: true,
        capRounded: true, jointRounded: true, parameters: { depthCompare: "less-equal" as const, depthWriteEnabled: !translucent },
      };
      if (depthLineFallback) {
        const position = (point: number[]) => [point[0], point[1], zOf(point[2])] as [number, number, number];
        (translucent ? translucentTracks : opaqueTracks).push(new PerspectiveOutlinedLineLayer<DiagnosticLineSegment>({
          id: 'companion-ribbon-fallback-' + flight.id,
          data: diagnosticLineSegments(paths),
          getSourcePreviousPosition: (segment) => position(segment.sourcePrevious),
          getSourcePosition: (segment) => position(segment.source),
          getTargetPosition: (segment) => position(segment.target),
          getTargetNextPosition: (segment) => position(segment.targetNext),
          getColor: [...colorRgb(colors.groupTrack), Math.round(colors.groupTrackAlpha * 255)],
          getWidth: 4.75,
          widthUnits: "pixels",
          widthMinPixels: 4.75,
          outlineColor: colorRgb(colors.groupTrackOutline),
          innerWidthRatio: PRIMARY_TRACK_INNER_WIDTH_RATIO,
          parameters: { depthCompare: "less-equal", depthWriteEnabled: !translucent },
        }));
      } else {
        (translucent ? translucentTracks : opaqueTracks).push(new OutlinedPathLayer<MultiColorPathDatum>({ ...pathProps, id: 'companion-ribbon-' + flight.id,
          getColor: colorRgb(colors.groupTrack), outlineColor: colorRgb(colors.groupTrackOutline),
          fillAlpha: colors.groupTrackAlpha, outlineAlpha: colors.groupTrackOutlineAlpha,
          getWidth: 4.75, widthMinPixels: 4.75 }));
      }
      const pilotFlights = all.filter((f) => f.owner.id === flight.owner.id);
      if (flight.owner.id === selectedOwner || flightForPilot(pilotFlights, nowMs).id !== flight.id) continue;
      const state = replayStateAt(flight.replay, local);
      const point = replayPositionAt(flight.replay, local);
      const anchor: [number, number, number] = [point[0], point[1], zOf(point[2])];
      const primary = flight.owner.id === identityRef.current.primaryOwnerId;
      const banner = verticalNameBanner(displayedPilotName(flight.owner.displayName), colors.groupBadgeIdle, colors.groupBadgeText, colors.groupBadgeBorder, displayedBadgeHeight())!;
      layers.push(new ScatterplotLayer({ id: 'companion-point-' + flight.id, data: [anchor], getPosition: (p: [number, number, number]) => p,
        getFillColor: colorRgb(primary ? colors.groupPrimary : colors.groupCompanion), getRadius: 3, radiusUnits: "pixels", opacity: state === "Flying" ? 1 : 0.5,
        parameters: { depthCompare: "always", depthWriteEnabled: false } }));
      layers.push(new ScreenSpaceIconLayer({ id: 'companion-name-' + flight.id, data: [anchor], getPosition: (p: [number, number, number]) => p,
        getIcon: () => ({ url: banner.url, width: banner.width, height: banner.height, anchorX: banner.width / 2, anchorY: banner.height }),
        getPixelOffset: [0, -10], getSize: banner.displayHeight, sizeUnits: "pixels", billboard: true,
        parameters: { depthCompare: "always", depthWriteEnabled: false } }));
      if (state === "Flying") layers.push(new ScreenSpaceIconLayer({ id: 'companion-glider-' + flight.id, data: [anchor], getPosition: (p: [number, number, number]) => p,
        getIcon: () => ({ url: GLIDER_ICON, width: GLIDER_ICON_SOURCE_WIDTH, height: GLIDER_ICON_SOURCE_HEIGHT, anchorX: GLIDER_ICON_SOURCE_WIDTH / 2, anchorY: GLIDER_ICON_SOURCE_HEIGHT }),
        getPixelOffset: [0, -(banner.displayHeight + 14)], getSize: GLIDER_ICON_WIDTH_PX, sizeBasis: "width", sizeUnits: "pixels", billboard: true,
        parameters: { depthCompare: "always", depthWriteEnabled: false } }));
      else layers.push(new TextLayer({ id: 'companion-state-' + flight.id, data: [anchor], getPosition: (p: [number, number, number]) => p,
        ...pilotReadoutStyle(anchor),
        getText: () => state, getPixelOffset: [0, 12 * markerPerspectiveScale(anchor)],
        parameters: { depthCompare: "always", depthWriteEnabled: false } }));
    }
    return { opaqueTracks, translucentTracks, badges: layers };
  }

  function setZoomAroundTrackedPilot(map: maplibregl.Map, zoom: number) {
    const clampedZoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), zoom));
    if (cameraModeRef.current === "fixed" || !dataRef.current) {
      map.setZoom(clampedZoom);
      return;
    }
    const orbitBearing =
      cameraModeRef.current === "orbit"
        ? (orbitStateRef.current?.bearing ?? map.getBearing())
        : undefined;
    centerOnGlider(
      timeRef.current,
      cameraModeRef.current === "chase",
      orbitBearing,
      clampedZoom,
    );
  }

  function setOrientationAroundTrackedPilot(
    map: maplibregl.Map,
    bearing: number,
    pitch: number,
  ) {
    trackingTargetRef.current = null;
    trackingMotionRef.current = null;
    if (cameraModeRef.current === "fixed" || !dataRef.current) {
      map.jumpTo({ bearing, pitch });
      return;
    }
    const p = positionAt(timeRef.current);
    map.jumpTo({
      center: [p[0], p[1]],
      elevation: markerAnchorZ(p),
      padding: trackingPadding(p[2]),
      bearing,
      pitch,
    });
  }

  function animateZoomAroundTrackedPilot(map: maplibregl.Map, delta: number) {
    map.stop();
    if (trackedZoomAnimationRef.current != null) {
      cancelAnimationFrame(trackedZoomAnimationRef.current);
    }
    const startingZoom = map.getZoom();
    const targetZoom = Math.max(
      map.getMinZoom(),
      Math.min(map.getMaxZoom(), startingZoom + delta),
    );
    if (targetZoom === startingZoom) return;

    const startedAt = performance.now();
    const duration = 300;
    const animate = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setZoomAroundTrackedPilot(map, startingZoom + (targetZoom - startingZoom) * eased);
      if (progress < 1) {
        trackedZoomAnimationRef.current = requestAnimationFrame(animate);
      } else {
        trackedZoomAnimationRef.current = null;
      }
    };
    trackedZoomAnimationRef.current = requestAnimationFrame(animate);
  }

  /** Touch navigation mirrors the mouse model: one finger adjusts the view
   * angle, two fingers pan, and a two-finger pinch zooms. */
  function installTouchNavigation(map: maplibregl.Map): () => void {
    const element = map.getCanvasContainer();
    const previousTouchAction = element.style.touchAction;
    element.style.touchAction = "none";
    let previous: { x: number; y: number; distance: number; count: number } | null = null;
    const sample = (touches: TouchList) => {
      const a = touches[0], b = touches[1] ?? a;
      return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2,
        distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY), count: touches.length };
    };
    const start = (event: TouchEvent) => {
      if (!event.touches.length) return;
      previous = sample(event.touches);
      manualCameraInteractionRef.current = event.touches.length > 1 ? "pan" : "rotate";
      map.stop();
      if (manualCameraInteractionRef.current === "rotate" && orbitStateRef.current) {
        orbitStateRef.current.paused = true;
      }
    };
    const move = (event: TouchEvent) => {
      if (!event.touches.length || !previous) return;
      const next = sample(event.touches), old = previous;
      previous = next;
      if (next.count !== old.count) {
        manualCameraInteractionRef.current = next.count > 1 ? "pan" : "rotate";
        return;
      }
      event.preventDefault();
      if (next.count === 1) {
        const pitch = Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() - (next.y - old.y) * 0.25));
        const bearing = map.getBearing() + (next.x - old.x) * 0.35;
        if (cameraModeRef.current === "chase") chasePitchRef.current = pitch;
        setOrientationAroundTrackedPilot(map, bearing, pitch);
      } else {
        // Two fingers drag the world exactly like desktop right-drag. Pinching
        // still zooms, but twisting does not unexpectedly alter the view angle.
        map.panBy([-(next.x - old.x), -(next.y - old.y)], { duration: 0 });
        if (old.distance > 0 && next.distance > 0) {
          const zoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), map.getZoom() + Math.log2(next.distance / old.distance)));
          map.jumpTo({ zoom });
        }
      }
    };
    const finish = (mode: "rotate" | "pan" | null) => {
      if (mode === "rotate" && cameraModeRef.current === "chase") {
        chaseOffsetRef.current = angularDelta(chaseBearingRef.current ?? map.getBearing(), map.getBearing());
      }
      if (mode === "rotate" && orbitStateRef.current) {
        orbitStateRef.current.paused = false;
        orbitStateRef.current.bearing = map.getBearing();
        orbitStateRef.current.timestamp = performance.now();
      }
      if (mode === "pan" && cameraModeRef.current !== "fixed") {
        preserveCameraOnFixedRef.current = true;
        cameraModeRef.current = "fixed";
        onManualCameraChangeRef.current?.();
      }
    };
    const end = (event: TouchEvent) => {
      const completedMode = manualCameraInteractionRef.current;
      finish(completedMode);
      if (event.touches.length) {
        previous = sample(event.touches);
        manualCameraInteractionRef.current = event.touches.length > 1 ? "pan" : "rotate";
        if (manualCameraInteractionRef.current === "rotate" && orbitStateRef.current) {
          orbitStateRef.current.paused = true;
        }
        return;
      }
      previous = null;
      manualCameraInteractionRef.current = null;
    };
    element.addEventListener("touchstart", start, { passive: true });
    element.addEventListener("touchmove", move, { passive: false });
    element.addEventListener("touchend", end);
    element.addEventListener("touchcancel", end);
    return () => {
      element.style.touchAction = previousTouchAction;
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", end);
      element.removeEventListener("touchcancel", end);
    };
  }

  function installMouseNavigation(map: maplibregl.Map): () => void {
    const element = map.getCanvasContainer();
    let drag: { mode: "rotate" | "pan"; x: number; y: number } | null = null;

    // Recentring with jumpTo interrupts MapLibre's animated +/- and pinch
    // zooms. Suspend the tracking camera until those animations finish.
    const onZoomStart = () => {
      zoomAnimationRef.current = true;
    };
    const onZoomEnd = () => {
      zoomAnimationRef.current = false;
    };

    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
      map.getCanvas().focus({ preventScroll: true });
      map.stop();
      const mode = event.button === 0 ? "rotate" : "pan";
      manualCameraInteractionRef.current = mode;
      if (mode === "rotate" && cameraModeRef.current === "orbit") {
        const orbitState = orbitStateRef.current;
        if (orbitState) orbitState.paused = true;
      }
      drag = { mode, x: event.clientX, y: event.clientY };
      element.style.cursor = "grabbing";
      event.preventDefault();
    };
    const onMouseMove = (event: MouseEvent) => {
      if (!drag) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      if (drag.mode === "rotate") {
        const nextPitch = Math.max(
          0,
          Math.min(map.getMaxPitch(), map.getPitch() - dy * 0.25),
        );
        if (cameraModeRef.current === "chase") chasePitchRef.current = nextPitch;
        setOrientationAroundTrackedPilot(
          map,
          map.getBearing() + dx * 0.35,
          nextPitch,
        );
      } else {
        // Drag the world with the pointer, matching common map interaction.
        map.panBy([-dx, -dy], { duration: 0 });
      }
      event.preventDefault();
    };
    const onMouseUp = () => {
      if (!drag) return;
      const completedDrag = drag;
      if (completedDrag.mode === "rotate" && cameraModeRef.current === "orbit") {
        const orbitState = orbitStateRef.current;
        if (orbitState) {
          orbitState.bearing = normalizeBearing(map.getBearing());
          orbitState.timestamp = performance.now();
          orbitState.paused = false;
        }
      }
      if (completedDrag.mode === "rotate" && cameraModeRef.current === "chase") {
        chaseOffsetRef.current = angularDelta(chaseBearingRef.current ?? map.getBearing(), map.getBearing());
      }
      if (completedDrag.mode === "pan" && cameraModeRef.current !== "fixed") {
        // Panning intentionally leaves the pilot anchor. Enter Fixed without
        // changing the camera elevation, so the completed gesture is retained.
        preserveCameraOnFixedRef.current = true;
        cameraModeRef.current = "fixed";
        onManualCameraChangeRef.current?.();
      }
      drag = null;
      manualCameraInteractionRef.current = null;
      element.style.cursor = "grab";
    };
    const onWheel = (event: WheelEvent) => {
      // Each wheel step emits an immediate zoomstart/zoomend pair, so keep
      // ordinary tracking suspended briefly across the whole wheel gesture.
      wheelZoomUntilRef.current = performance.now() + 180;
      if (trackedZoomAnimationRef.current != null) {
        cancelAnimationFrame(trackedZoomAnimationRef.current);
        trackedZoomAnimationRef.current = null;
      }
      map.stop();
      const pixels =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * element.clientHeight
            : event.deltaY;
      const delta = Math.max(-1.5, Math.min(1.5, -pixels * 0.0035));
      setZoomAroundTrackedPilot(map, map.getZoom() + delta);
      event.preventDefault();
    };
    const onContextMenu = (event: MouseEvent) => event.preventDefault();

    element.style.cursor = "grab";
    element.addEventListener("mousedown", onMouseDown);
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onMouseUp);
    map.on("zoomstart", onZoomStart);
    map.on("zoomend", onZoomEnd);
    return () => {
      element.removeEventListener("mousedown", onMouseDown);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("blur", onMouseUp);
      map.off("zoomstart", onZoomStart);
      map.off("zoomend", onZoomEnd);
    };
  }

  function cameraTrackingSuspended(now = performance.now()): boolean {
    return (
      zoomAnimationRef.current ||
      trackedZoomAnimationRef.current != null ||
      manualCameraInteractionRef.current != null ||
      keyboardCameraActiveRef.current ||
      now < wheelZoomUntilRef.current
    );
  }

  function installKeyboardNavigation(map: maplibregl.Map): () => void {
    const canvas = map.getCanvas();
    canvas.setAttribute("aria-description", CAMERA_KEYBOARD_HELP);
    canvas.setAttribute("aria-keyshortcuts", "W A S D Q E R F + -");
    return installKeyboardCamera(canvas, {
      begin: () => {
        keyboardCameraActiveRef.current = true;
        map.stop();
        trackingTargetRef.current = null;
        trackingMotionRef.current = null;
        if (trackedZoomAnimationRef.current != null) cancelAnimationFrame(trackedZoomAnimationRef.current);
        trackedZoomAnimationRef.current = null;
        if (orbitStateRef.current) orbitStateRef.current.paused = true;
      },
      pan: () => {
        // Like a mouse pan, keyboard translation leaves the tracked pilot and
        // retains the current camera before switching to Fixed.
        if (cameraModeRef.current === "fixed") return;
        preserveCameraOnFixedRef.current = true;
        cameraModeRef.current = "fixed";
        onManualCameraChangeRef.current?.();
      },
      move: ([x, y, yaw, tilt, zoomDelta]) => {
        if (x !== 0 || y !== 0) map.panBy([x, y], { duration: 0 });
        if (yaw === 0 && tilt === 0 && zoomDelta === 0) return;
        const bearing = map.getBearing() + yaw;
        const pitch = Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() + tilt));
        const zoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), map.getZoom() + zoomDelta));
        if (cameraModeRef.current === "fixed" || !dataRef.current) {
          map.jumpTo({ bearing, pitch, zoom });
        } else {
          const p = positionAt(timeRef.current);
          if (cameraModeRef.current === "chase") chasePitchRef.current = pitch;
          map.jumpTo({ center: [p[0], p[1]], elevation: markerAnchorZ(p), padding: trackingPadding(p[2]), bearing, pitch, zoom });
        }
      },
      end: () => {
        keyboardCameraActiveRef.current = false;
        if (cameraModeRef.current === "chase") chaseOffsetRef.current = angularDelta(chaseBearingRef.current ?? map.getBearing(), map.getBearing());
        const orbit = orbitStateRef.current;
        if (orbit) {
          orbit.bearing = normalizeBearing(map.getBearing());
          orbit.timestamp = performance.now();
          orbit.paused = false;
        }
      },
    });
  }

  function installTrackedZoomButtons(map: maplibregl.Map): () => void {
    const container = map.getContainer();
    const zoomIn = container.querySelector<HTMLButtonElement>(".maplibregl-ctrl-zoom-in");
    const zoomOut = container.querySelector<HTMLButtonElement>(".maplibregl-ctrl-zoom-out");
    if (!zoomIn || !zoomOut) return () => {};

    const onZoomIn = (event: MouseEvent) => {
      if (cameraModeRef.current === "fixed") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      animateZoomAroundTrackedPilot(map, 1);
    };
    const onZoomOut = (event: MouseEvent) => {
      if (cameraModeRef.current === "fixed") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      animateZoomAroundTrackedPilot(map, -1);
    };
    zoomIn.addEventListener("click", onZoomIn, { capture: true });
    zoomOut.addEventListener("click", onZoomOut, { capture: true });
    return () => {
      zoomIn.removeEventListener("click", onZoomIn, { capture: true });
      zoomOut.removeEventListener("click", onZoomOut, { capture: true });
    };
  }

  // (Re)apply our DEM terrain + hillshade + sky. Needed on first load and after
  // every basemap setStyle (which resets terrain and wipes custom layers).
  function setupTerrain(map: maplibregl.Map) {
    if (!map.style) return;
    if (isLocalReplayCapture()) {
      for (const layer of map.getStyle().layers ?? []) {
        if (layer.type === "raster") map.setPaintProperty(layer.id, "raster-fade-duration", 0);
      }
    }
    if (!map.getSource("dem")) {
      map.addSource("dem", {
        type: "raster-dem",
        tiles: [
          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
        ],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 13,
      });
    }
    map.setTerrain({ source: "dem", exaggeration: TERRAIN_EXAGGERATION });

    // Hillshade helps slopes read on a pale basemap; satellite/hybrid already
    // show natural shading, so skip it there.
    if (!isImagery(basemapRef.current) && !map.getLayer("hillshade")) {
      const firstSymbol = map
        .getStyle()
        .layers?.find((l) => l.type === "symbol")?.id;
      map.addLayer(
        {
          id: "hillshade",
          type: "hillshade",
          source: "dem",
          paint: {
            "hillshade-exaggeration": 0.6,
            "hillshade-shadow-color": "#4a4a4a",
            "hillshade-highlight-color": "#ffffff",
          },
        },
        firstSymbol,
      );
    }

    try {
      map.setSky({
        "sky-color": "#9ec3e6",
        "horizon-color": "#e8eef5",
        "fog-color": "#ffffff",
        "horizon-fog-blend": 0.5,
        "fog-ground-blend": 0.2,
      });
    } catch {
      /* older style: sky unsupported — ignore */
    }
  }

  // Build the map once we have data.
  useEffect(() => {
    if (!containerRef.current || !hasData) return;
    const container = containerRef.current;
    let disposed = false;
    container.dataset.renderReady = "false";
    terrainProfilesPublishedRef.current.clear();
    shadowSampleCountRef.current = -1;
    trackDiagnosticSnapshotPendingRef.current = false;
    if (trackDiagnosticModeRef.current) {
      setTrackDiagnosticSnapshot(null);
      setTrackDiagnosticContextEvents([]);
      setTrackDiagnosticErrors([]);
    }
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleFor(basemapRef.current),
      center: [dataRef.current!.samples[0][0], dataRef.current!.samples[0][1]],
      zoom: 12,
      pitch: 62,
      bearing: -20,
      maxPitch: 80,
      dragPan: false,
      dragRotate: false,
      scrollZoom: false,
      touchZoomRotate: false,
      touchPitch: false,
      attributionControl: { compact: true },
      ...(isLocalReplayCapture() ? { fadeDuration: 0 } : {}),
    });
    const mapCanvas = map.getCanvas();
    let recoveryPending = false;
    let initialized = false;
    let removeTerrainProfileListener: (() => void) | undefined;
    const recordContextEvent = (event: string) => {
      if (!trackDiagnosticModeRef.current) return;
      const entry = `${new Date().toISOString()} ${event}`;
      setTrackDiagnosticContextEvents((current) => [...current.slice(-7), entry]);
    };
    const handleContextLost = () => {
      recordContextEvent("webglcontextlost");
      recoveryPending = true;
      container.dataset.renderReady = "false";
      // Clear terrain before MapLibre destroys its style/projection. Otherwise
      // native mouseout/unproject events still try to draw terrain coordinates
      // with that destroyed projection while the context is lost.
      if (map.style && map.getTerrain()) map.setTerrain(null);
      const overlay = overlayRef.current;
      overlayRef.current = null;
      // The old deck.gl GPU resources cannot be reused after restoration.
      if (overlay) map.removeControl(overlay);
      groundElevationCacheRef.current.clear();
      terrainProfilesPublishedRef.current.clear();
      shadowSampleCountRef.current = -1;
    };
    const handleContextRestored = () => recordContextEvent("webglcontextrestored");
    mapCanvas.addEventListener("webglcontextlost", handleContextLost, { capture: true });
    mapCanvas.addEventListener("webglcontextrestored", handleContextRestored);
    const removeMouseNavigation = installMouseNavigation(map);
    const removeTouchNavigation = installTouchNavigation(map);
    const removeKeyboardNavigation = installKeyboardNavigation(map);
    mapRef.current = map;
    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "top-left",
    );
    const removeTrackedZoomButtons = installTrackedZoomButtons(map);
    map.on("move", () => renderLayers(timeRef.current));
    map.on("sourcedata", (event) => {
      if (event.sourceId !== "dem" || !event.isSourceLoaded) return;
      // Refresh stationary photo pins after terrain arrives, including after a style swap.
      map.once("idle", () => {
        if (mapRef.current === map) renderLayers(timeRef.current);
      });
    });
    // Adding terrain/overlay sources makes isStyleLoaded() temporarily false.
    // Initial load and anchoring can both hit that window, especially when
    // paging between cached flights. Retry once the map finishes those updates;
    // syncShadow is idempotent and also restores missing XC layers.
    map.on("idle", () => {
      if (mapRef.current === map) {
        syncShadow();
        if (overlayRef.current && map.loaded()) container.dataset.renderReady = "true";
      }
    });

    const initializeReplay = () => {
      if (disposed || !map.style || overlayRef.current) return;
      const recovering = initialized;
      initialized = true;
      removeTerrainProfileListener?.();
      setupTerrain(map);

      const overlay = new MapboxOverlay({
        interleaved: true,
        layers: [],
        onAfterRender: ({ gl }) => {
          // A completed deck.gl frame is the renderer-ready boundary used by
          // browser tests. MapLibre's later `idle` event also waits for every
          // terrain tile and can lag far behind an already interactive map.
          if (!disposed && mapRef.current === map) container.dataset.renderReady = "true";
          if (!trackDiagnosticModeRef.current || trackDiagnosticSnapshotPendingRef.current) return;
          trackDiagnosticSnapshotPendingRef.current = true;
          void captureTrackDiagnosticSnapshot(gl, overlay.getCanvas() ?? mapCanvas)
            .then((snapshot) => {
              if (!disposed) setTrackDiagnosticSnapshot(snapshot);
            })
            .catch((error: unknown) => {
              const message = error instanceof Error ? error.stack ?? error.message : String(error);
              if (!disposed) setTrackDiagnosticErrors((current) => [...current.slice(-7), `GPU report: ${message}`]);
            });
        },
        onError: (error, layer) => {
          console.error(error);
          if (!trackDiagnosticModeRef.current) return;
          const source = layer?.id ? ` [${layer.id}]` : "";
          const message = `${new Date().toISOString()}${source} ${error.stack ?? error.message}`;
          setTrackDiagnosticErrors((current) => [...current.slice(-7), message]);
        },
      });
      map.addControl(overlay);
      overlayRef.current = overlay;

      if (!recovering) fitToRoute(0);
      renderLayers(timeRef.current);
      syncShadow();
      // Entering 3D mid-flight with follow/chase on: centre on the glider (a fresh
      // load sits at takeoff t=0, where the fitBounds overview is preferred).
      if (cameraModeRef.current !== "fixed" && (recovering || timeRef.current > 0)) {
        centerOnGlider(timeRef.current, cameraModeRef.current === "chase");
      }

      // Refresh the footprint once its terrain tiles are available.
      let shadowTerrainReady = false;
      const publishTerrainProfile = () => {
        if (!dataRef.current) return;
        if (!map.isSourceLoaded("dem")) return;
        if (!shadowTerrainReady) {
          shadowTerrainReady = true;
          removeShadow(map);
          syncShadow();
        }
        const flights = new Map(companionRef.current.map((flight) => [flight.id, flight.replay]));
        flights.set(identityRef.current.flightId, dataRef.current);
        for (const [id, replay] of flights) {
          if (terrainProfilesPublishedRef.current.has(id)) continue;
          const samples = replay.samples;
          if (samples.length === 0) continue;
          const stride = Math.max(
            1,
            Math.ceil((samples.length - 1) / Math.max(1, MAX_TERRAIN_PROFILE_POINTS - 1)),
          );
          const sampleIndexes: number[] = [];
          for (let index = 0; index < samples.length; index += stride) sampleIndexes.push(index);
          if (sampleIndexes.at(-1) !== samples.length - 1) sampleIndexes.push(samples.length - 1);

          const profile: TerrainProfilePoint[] = [];
          for (const index of sampleIndexes) {
            const sample = samples[index];
            let elevation: number | null = null;
            try {
              elevation = map.queryTerrainElevation([sample[0], sample[1]]);
            } catch {
              elevation = null;
            }
            if (elevation == null || !Number.isFinite(elevation)) continue;
            const rawElevation = elevation / TERRAIN_EXAGGERATION;
            if (rawElevation < -500 || rawElevation > 9_000) continue;
            profile.push([sample[3], rawElevation]);
          }

          // Wait for another idle cycle if the DEM is not yet available along
          // the complete route; gaps would imply false terrain ramps.
          if (profile.length !== sampleIndexes.length) continue;
          terrainProfilesPublishedRef.current.add(id);
          onTerrainProfileRef.current?.(id, profile);
        }
      };
      map.on("idle", publishTerrainProfile);
      removeTerrainProfileListener = () => map.off("idle", publishTerrainProfile);
      publishTerrainProfile();
    };
    map.on("load", initializeReplay);
    map.on("style.load", () => {
      if (!recoveryPending || disposed) return;
      recoveryPending = false;
      initializeReplay();
    });

    return () => {
      disposed = true;
      removeTerrainProfileListener?.();
      if (styleRefreshTimerRef.current) window.clearInterval(styleRefreshTimerRef.current);
      overlayRef.current = null;
      mapRef.current = null;
      if (trackedZoomAnimationRef.current != null) {
        cancelAnimationFrame(trackedZoomAnimationRef.current);
        trackedZoomAnimationRef.current = null;
      }
      removeTrackedZoomButtons();
      removeKeyboardNavigation();
      removeMouseNavigation();
      removeTouchNavigation();
      mapCanvas.removeEventListener("webglcontextlost", handleContextLost, { capture: true });
      mapCanvas.removeEventListener("webglcontextrestored", handleContextRestored);
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasData]);

  // Swap basemap style, then re-apply terrain + re-render the deck overlay
  // (setStyle preserves the camera but resets terrain and custom layers).
  useEffect(() => {
    const map = mapRef.current;
    const previousBasemap = basemapRef.current;
    basemapRef.current = basemap;
    if (!map || previousBasemap === basemap) return;
    const reAdd = () => {
      setupTerrain(map);
      syncShadow();
      renderLayers(timeRef.current);
      // style.load fires before the replacement DEM tiles are ready. Poll for
      // that terrain and rebuild the shadow until it can be projected onto the
      // new surface. Polling also works while an orbiting camera prevents idle.
      let attempts = 0;
      if (styleRefreshTimerRef.current) window.clearInterval(styleRefreshTimerRef.current);
      const refreshForTerrain = () => {
        if (mapRef.current !== map || !map.isStyleLoaded()) return;
        removeShadow(map);
        syncShadow();
        renderLayers(timeRef.current);
        map.triggerRepaint();
        const d = dataRef.current;
        const pos = d ? positionAt(timeRef.current) : null;
        const terrainReady = pos ? groundElevationAt(pos[0], pos[1]) != null : true;
        if (terrainReady || attempts++ >= 40) {
          if (styleRefreshTimerRef.current) window.clearInterval(styleRefreshTimerRef.current);
          styleRefreshTimerRef.current = null;
        }
      };
      styleRefreshTimerRef.current = window.setInterval(refreshForTerrain, 250);
      refreshForTerrain();
    };
    const swap = () => {
      if (styleRefreshTimerRef.current) window.clearInterval(styleRefreshTimerRef.current);
      styleRefreshTimerRef.current = null;
      // MapLibre may preserve custom sources during a style diff while removing
      // their layers. Remove both pieces first so syncShadow recreates a complete
      // terrain-draped line for the incoming map view.
      removeShadow(map);
      map.once("style.load", reAdd);
      map.setStyle(styleFor(basemap), { diff: false });
    };
    swap();
    return () => {
      map.off("style.load", reAdd);
      if (styleRefreshTimerRef.current) window.clearInterval(styleRefreshTimerRef.current);
      styleRefreshTimerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap]);

  // Follow/chase look at the glider above the terrain (unclamped centre); fixed
  // returns the centre to the ground for normal map interaction.
  useEffect(() => {
    cameraModeRef.current = cameraMode;
    const map = mapRef.current;
    if (!map) return;
    if (cameraMode === "chase") {
      // Clear so the first chase frame snaps straight behind the glider (to the
      // travel heading) instead of easing in from the user's manual bearing.
      chaseBearingRef.current = null;
      chaseOffsetRef.current = 0;
      chaseClockRef.current = performance.now();
      chasePitchRef.current = CHASE_PITCH;
    }
    if (cameraMode === "fixed" && preserveCameraOnFixedRef.current) {
      preserveCameraOnFixedRef.current = false;
    } else {
      map.setCenterClampedToGround(cameraMode === "fixed");
    }
    if (cameraMode !== "fixed") centerOnGlider(timeRef.current, cameraMode === "chase");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraMode]);

  // Render the glider at the shared time; follow it with the camera if enabled.
  useEffect(() => {
    timeRef.current = time;
    cameraModeRef.current = cameraMode;
    if (cameraMode !== "fixed" && !suppressFollowRef.current) {
      if (manualCameraInteractionRef.current === "rotate" && mapRef.current) {
        setOrientationAroundTrackedPilot(
          mapRef.current,
          mapRef.current.getBearing(),
          mapRef.current.getPitch(),
        );
      } else if (!cameraTrackingSuspended()) {
        centerOnGlider(time, cameraMode === "chase", cameraMode === "orbit" ? orbitStateRef.current?.bearing : undefined, undefined, playing);
      }
    }
    suppressFollowRef.current = false;
    if (trackDisplayRef.current === "elapsed") syncShadow();
    renderLayers(time);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, cameraMode]);

  // Playback supplies targets; this independent wall-clock loop keeps camera
  // motion continuous between replay updates and settles gently after Pause.
  useEffect(() => {
    if (!hasData) return;
    let frame = 0;
    let previous = performance.now();
    const track = (now: number) => {
      frame = requestAnimationFrame(track);
      // The exact spring is stable for long frames. Capping elapsed time makes
      // a slow renderer keep chasing a paused target and repainting for minutes.
      const dt = Math.max(0, (now - previous) / 1000);
      previous = now;
      const map = mapRef.current;
      const target = trackingTargetRef.current;
      if (!map?.style || !target) return;
      if (cameraModeRef.current === "fixed" || cameraTrackingSuspended(now)) {
        trackingTargetRef.current = null;
        trackingMotionRef.current = null;
        return;
      }
      const center = map.getCenter();
      const padding = map.getPadding();
      const motion = trackingMotionRef.current ?? {
        values: [center.lng, center.lat, map.getCameraTargetElevation(), padding.top ?? 0, padding.bottom ?? 0],
        velocities: [0, 0, 0, 0, 0],
      };
      // Follow the shortest longitude arc, including dateline crossings.
      const destination = [...target.values];
      destination[0] = motion.values[0] + angularDelta(motion.values[0], destination[0]);
      const metresPerPixel = Math.max(0.01, 40075016.686 * Math.cos(center.lat * Math.PI / 180) / (512 * 2 ** map.getZoom()));
      const horizontal = haversineM(motion.values[1], motion.values[0], destination[1], destination[0]);
      const errorPixels = Math.hypot(horizontal, destination[2] - motion.values[2]) / metresPerPixel
        + Math.abs(destination[3] - motion.values[3]) / 2 + Math.abs(destination[4] - motion.values[4]) / 2;
      const frequency = trackingFrequency(errorPixels);
      destination.forEach((value, index) => {
        [motion.values[index], motion.velocities[index]] = cameraSpring(motion.values[index], motion.velocities[index], value, dt, frequency);
      });
      trackingMotionRef.current = motion;
      const bearing = target.chase ? easedChaseBearing(timeRef.current) + chaseOffsetRef.current : target.bearing;
      map.jumpTo({
        center: [motion.values[0], motion.values[1]], elevation: motion.values[2],
        padding: { top: Math.max(0, motion.values[3]), bottom: Math.max(0, motion.values[4]), left: 0, right: 0 },
        ...(bearing != null ? { bearing } : {}),
        ...(target.chase ? { pitch: chasePitchRef.current } : {}),
      });
      const course = target.chase ? chaseCourse(dataRef.current!.samples, timeRef.current, dataRef.current!.gapThresholdS) : null;
      const turning = course != null && Math.abs(angularDelta(chaseBearingRef.current ?? course, course)) > 0.05;
      if (errorPixels < 0.01 && motion.velocities.every((v, i) => Math.abs(v) < (i < 2 ? 1e-8 : 0.01)) && !turning) {
        trackingTargetRef.current = null;
        trackingMotionRef.current = null;
      }
    };
    frame = requestAnimationFrame(track);
    return () => { cancelAnimationFrame(frame); trackingTargetRef.current = null; trackingMotionRef.current = null; };
    // All live camera/data inputs are kept in refs; never restart on a time tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasData]);

  // Starting or stopping playback is a reliable transport boundary. Rebuild
  // the marker there so any stale perspective scale is corrected immediately,
  // including while paused in a manually panned Fixed view.
  useEffect(() => {
    renderLayers(timeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // Orbit follows the current pilot position while rotating from wall-clock
  // time. Its 60-second revolution therefore stays constant when playback is
  // paused or its speed changes. A manual left-drag pauses the automatic
  // bearing and resumes from the angle where the user releases it.
  useEffect(() => {
    if (cameraMode !== "orbit") return;
    const map = mapRef.current;
    if (!map) return;
    orbitStateRef.current = {
      bearing: normalizeBearing(map.getBearing()),
      timestamp: performance.now(),
      paused: false,
    };
    let animationFrame = 0;
    const orbit = (now: number) => {
      if (cameraModeRef.current !== "orbit") return;
      const orbitState = orbitStateRef.current;
      if (orbitState && !orbitState.paused) {
        orbitState.bearing = normalizeBearing(
          orbitState.bearing + ((now - orbitState.timestamp) / 60_000) * 360,
        );
        orbitState.timestamp = now;
        if (!cameraTrackingSuspended(now)) {
          centerOnGlider(timeRef.current, false, orbitState.bearing, undefined, true);
        }
      }
      animationFrame = requestAnimationFrame(orbit);
    };
    animationFrame = requestAnimationFrame(orbit);
    return () => {
      cancelAnimationFrame(animationFrame);
      orbitStateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraMode]);

  useEffect(() => {
    trackDisplayRef.current = trackDisplay;
    displayedTrackCacheRef.current = new WeakMap();
    syncShadow();
    renderLayers(timeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackDisplay, data]);

  useEffect(() => {
    unitsRef.current = units;
    altitudeModeRef.current = altitudeMode;
    renderLayers(timeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units, altitudeMode]);

  useEffect(() => {
    showShadowRef.current = showShadow;
    syncShadow();
    // Re-render deck layers so the glider→ground plumb line appears/disappears
    // with the toggle (not just on the next time tick).
    renderLayers(timeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showShadow, data]);

  // Re-render the photo pins when the set changes.
  useEffect(() => {
    if (overlayRef.current) renderLayers(timeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos, companions]);

  if (!hasData) {
    return (
      <Card className="flex h-[65svh] min-h-[460px] sm:h-[calc(100vh-430px)] sm:min-h-[420px] sm:max-h-[70vh] items-center justify-center text-gray-500">
        3D replay unavailable.
      </Card>
    );
  }

  const diagnosticStats = trackDiagnosticMode ? trackDiagnosticStats(data, tracksFor(data)) : null;
  const diagnosticReport = trackDiagnosticMode && diagnosticStats
    ? formatTrackDiagnosticReport(
        trackDiagnosticMode,
        trackDiagnosticSnapshot,
        diagnosticStats,
        trackDiagnosticContextEvents,
        trackDiagnosticErrors,
        trackRendererDecision,
        trackRendererCanary,
      )
    : "";

  return (
    <Card className="overflow-hidden">
      <div className="relative">
        <div
          ref={containerRef}
          data-capture-region="map"
          data-render-ready="false"
          data-scored-route={xcRoute?.shape ?? "hidden"}
          data-track-renderer={trackDiagnosticMode ?? (
            trackDepthLineFallback ? "line-fallback-depth" : trackLineFallback ? "line-fallback" : "production"
          )}
          data-track-renderer-decision={trackRendererDecision}
          className="flight-replay-map h-[65svh] min-h-[460px] sm:h-[calc(100vh-430px)] sm:min-h-[420px] sm:max-h-[70vh] w-full"
        />
        {children}
        {hoverPhoto && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoUrl(hoverPhoto.flightId, hoverPhoto.id, "thumb", sharedAudience)}
            alt={hoverPhoto.name}
            className="pointer-events-none absolute z-10 h-[120px] w-[120px] rounded object-cover shadow-lg ring-1 ring-black/20"
            style={{
              outline: `2px solid var(${hoverPhoto.primary ? "--replay-group-primary" : "--replay-group-companion"})`,
              left: hoverPhoto.x + 16,
              top: Math.max(hoverPhoto.y - 132, 8),
            }}
          />
        )}
      </div>
      {trackDiagnosticMode && (
        <div
          data-gpu-report={trackDiagnosticSnapshot ? "ready" : "pending"}
          className="border-t border-gray-200 bg-paper p-2 text-xs text-ink"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="Track renderer diagnostic" className="flex flex-wrap items-center gap-1">
              <span className="mr-1 font-semibold">Track renderer</span>
              {TRACK_DIAGNOSTIC_MODES.map(({ mode, label }) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={trackDiagnosticMode === mode}
                  onClick={() => selectTrackDiagnosticMode(mode)}
                  className={`rounded px-2 py-1 font-medium ${trackDiagnosticMode === mode ? "bg-ink text-paper" : "bg-gray-100 text-ink"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void copyTrackDiagnostics(diagnosticReport)}
              className="rounded bg-gray-100 px-2 py-1 font-medium text-ink"
            >
              {trackDiagnosticCopied ? "Copied" : "Copy diagnostics"}
            </button>
          </div>
          <details className="mt-2">
            <summary className="cursor-pointer font-medium">Device report</summary>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-gray-100 p-2 text-[10px] leading-4">
              {diagnosticReport}
            </pre>
          </details>
        </div>
      )}
    </Card>
  );
  },
);
