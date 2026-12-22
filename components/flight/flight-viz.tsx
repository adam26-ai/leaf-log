"use client";
import { useMapDefaults } from "@/components/map-defaults-provider";
import { nextXcShape, replayXcRoutes } from "@/lib/flights/xc-selection";
import { CAMERA_KEYBOARD_HELP } from "./replay-keyboard-camera";
import type { XcShape } from "@/lib/igc/xc-types";
import { isLocalReplayCapture, type CaptureFrame, type CaptureMapState, type ReplayCaptureApi } from "@/lib/flights/replay-capture";
import { PLAYBACK_SPEEDS } from "@/lib/flights/map-defaults";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Camera,
  Video,
  Navigation,
  Hand,
  Map as MapIcon,
  Satellite,
  Mountain,
  Route,
  Crosshair,
  Scan,
  RefreshCw,
  ImagePlus,
  type LucideIcon,
} from "lucide-react";
import { useGroupReplay } from "./use-group-replay";
import { ReplayPilots } from "./replay-pilots";
import { KeyStatistics } from "./key-statistics";
import type { FlightStatistics } from "@/lib/flights/statistics";
import { flightForPilot, profileSamples, replayStateAt, type CompanionFlight, type ReplayPilot } from "@/lib/flights/group-replay";
import type { ReplayShareAudience, ReplayShareOptions } from "@/lib/flights/replay-share";
import type { FlightVisibility } from "@/lib/flights/visibility";
import type { TerrainProfilePoint } from "@/lib/flights/terrain-profile";
import {
  BAROGRAPH_PLOT_LEFT_INSET,
  BAROGRAPH_PLOT_RIGHT_INSET,
  Barograph,
  type ProfileFlight,
} from "./barograph";
import {
  FlightReplay3D,
  type CameraMode,
  type AltitudeMode,
  type FlightReplay3DHandle,
  type TrackDisplayMode,
} from "./flight-replay-3d";
import { PlaybackStatus, PlaybackTimeline } from "./playback-bar";
import { PhotoGallery } from "./photo-gallery";
import { photoUrl, type FlightPhoto } from "./photos";
import { uploadPhotoFiles } from "./photo-upload-client";
import { BASEMAPS, hasMapTiler, type BasemapId } from "./basemaps";
import { InstrumentReadout, type InstrumentRanges } from "./instrument-readout";
import { varioReplayScale } from "./replay-palette";
import { instrumentAt, smoothedSpeedKmh } from "@/lib/flights/instruments";
import { useUnits } from "@/lib/flights/use-units";
import { Card, CardBody } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ReplayPaletteLab } from "./replay-palette-lab";
import { ReplayShare } from "./replay-share";
import { REPLAY_SEEK_EVENT, REPLAY_XC_TOGGLE_EVENT, REPLAY_XC_SELECT_EVENT, type XcSelection, type ReplayMetric } from "@/lib/flights/replay-events";

/** Small square icon button for the map's own control overlay — distinct
 *  from the flat `title`-only text buttons used elsewhere in the app since
 *  it has to read clearly floating over map imagery. */
function MapIconButton({
  icon: Icon,
  active = false,
  title,
  onClick,
}: {
  icon: LucideIcon;
  active?: boolean;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={cn(
        "flex h-9 w-9 items-center justify-center rounded-md border shadow-sm backdrop-blur-sm transition-colors",
        active
          ? "border-[var(--replay-active-border)] [border-width:var(--replay-button-border-width)] bg-[var(--replay-active-bg)] text-[var(--replay-active-fg)]"
          : "border-[var(--replay-inactive-border)] [border-width:var(--replay-inactive-button-border-width)] bg-[var(--replay-inactive-bg)] text-[var(--replay-inactive-fg)] hover:brightness-95",
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4",
          active
            ? "[stroke-width:var(--replay-button-icon-stroke)]"
            : "[stroke-width:var(--replay-inactive-button-icon-stroke)]",
        )}
      />
    </button>
  );
}

interface FlyoutOption<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
}

/** An icon button that opens its choices on hover/focus or with a touch tap.
 * Desktop clicks retain the quick cycle behavior. */
function IconFlyoutControl<T extends string>({
  icon,
  active,
  title,
  onClick,
  options,
  value,
  onSelect,
  hint,
}: {
  icon: LucideIcon;
  active?: boolean;
  title: string;
  onClick: () => void;
  options: FlyoutOption<T>[];
  value: T;
  onSelect: (id: T) => void;
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const touchActivation = useRef(false);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function activateButton() {
    const noHover = typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches;
    if (touchActivation.current || noHover) {
      touchActivation.current = false;
      setOpen(current => !current);
      return;
    }
    onClick();
  }

  return (
    <div
      ref={rootRef}
      className={cn("relative", open ? "z-30" : "z-20")}
      onPointerDownCapture={event => { touchActivation.current = event.pointerType === "touch"; }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={(event) => { if (!event.currentTarget.contains(document.activeElement)) setOpen(false); }}
      onFocus={() => { if (!touchActivation.current) setOpen(true); }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    >
      <MapIconButton
        icon={icon}
        active={active}
        title={title}
        onClick={activateButton}
      />
      <div
        className={cn(
          "absolute left-full top-0 z-20 flex pl-3 transition-opacity",
          open ? "visible opacity-100" : "invisible opacity-0",
        )}
      >
        <div className="flex flex-col gap-0.5 rounded-md border border-gray-300 bg-paper p-1 shadow-md">
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              disabled={o.disabled}
              onClick={(event) => { event.stopPropagation(); onSelect(o.id); setOpen(false); }}
              className={cn(
                "flex items-center gap-2 whitespace-nowrap rounded px-2 py-1.5 text-left font-condensed text-sm font-bold transition-colors",
                o.disabled
                  ? "cursor-not-allowed text-gray-300"
                  : o.id === value
                    ? "bg-[var(--replay-active-bg)] text-[var(--replay-active-fg)]"
                    : "text-gray-600 hover:bg-gray-100 hover:text-ink",
              )}
            >
              <o.icon className="h-4 w-4 shrink-0" />
              {o.label}
            </button>
          ))}
          {hint && <p className="hidden w-44 border-t px-2 py-1 text-xs text-gray-600 sm:block">{hint}. Focus the map to use.</p>}
        </div>
      </div>
    </div>
  );
}

const CAMERA_MODES: FlyoutOption<CameraMode>[] = [
  { id: "follow", label: "Follow", icon: Video },
  { id: "chase", label: "Chase", icon: Navigation },
  { id: "orbit", label: "Orbit", icon: RefreshCw },
  { id: "fixed", label: "Fixed", icon: Hand },
];

function CameraModeControl({
  mode,
  onCycle,
  onSelect,
}: {
  mode: CameraMode;
  onCycle: () => void;
  onSelect: (mode: CameraMode) => void;
}) {
  const current = CAMERA_MODES.find((m) => m.id === mode) ?? CAMERA_MODES[0];
  return (
    <IconFlyoutControl
      icon={Camera}
      active={mode !== "fixed"}
      title={`Camera: ${current.label} (click to cycle, hover for options)`}
      onClick={onCycle}
      options={CAMERA_MODES}
      value={mode}
      onSelect={onSelect}
      hint={CAMERA_KEYBOARD_HELP}
    />
  );
}

function AltitudeModeControl({
  mode,
  onSelect,
}: {
  mode: AltitudeMode;
  onSelect: (mode: AltitudeMode) => void;
}) {
  return (
    <MapIconButton
      icon={Mountain}
      active={mode === "agl"}
      title={
        mode === "agl"
          ? "Altitude: AGL, relative to terrain (click for MSL)"
          : "Altitude: MSL, above sea level (click for AGL)"
      }
      onClick={() => onSelect(mode === "asl" ? "agl" : "asl")}
    />
  );
}

const BASEMAP_ICONS: Record<BasemapId, LucideIcon> = {
  monochrome: MapIcon,
  satellite: Satellite,
  hybrid: Satellite,
  topo: Mountain,
  streets: Route,
};

function BasemapControl({
  basemap,
  onCycle,
  onSelect,
}: {
  basemap: BasemapId;
  onCycle: () => void;
  onSelect: (id: BasemapId) => void;
}) {
  const options: FlyoutOption<BasemapId>[] = BASEMAPS.map((b) => ({
    id: b.id,
    label: b.needsKey && !hasMapTiler() ? `${b.label} (needs key)` : b.label,
    icon: BASEMAP_ICONS[b.id],
    disabled: b.needsKey && !hasMapTiler(),
  }));
  const current = BASEMAPS.find((b) => b.id === basemap);
  return (
    <IconFlyoutControl
      icon={MapIcon}
      title={`Basemap: ${current?.label ?? basemap} (click to cycle, hover for options)`}
      onClick={onCycle}
      options={options}
      value={basemap}
      onSelect={onSelect}
    />
  );
}

/**
 * Owns the flight's shared replay timeline (time/play/speed) so the scrubber
 * drives the 3D replay and a linked barograph cursor together.
 */
export function FlightViz({
  xcScore,
  primaryStatistics,
  primaryPilot,
  viewerId,
  flightId,
  canAddPhotos = false,
  takeoffMs,
  landingMs = takeoffMs,
  offsetMin,
  notes,
  replayHeader,
  primaryVisibility,
  sharedCompanions,
  sharedAudience,
  sharedOptions,
  unavailableSharedFlights = 0,
}: {
  flightId: string;
  primaryPilot: ReplayPilot;
  viewerId: string | null;
  xcScore?: unknown;
  primaryStatistics?: FlightStatistics;
  canAddPhotos?: boolean;
  takeoffMs: number;
  landingMs?: number;
  offsetMin: number;
  replayHeader?: ReactNode;
  primaryVisibility?: FlightVisibility;
  sharedCompanions?: CompanionFlight[];
  sharedAudience?: ReplayShareAudience;
  sharedOptions?: ReplayShareOptions;
  unavailableSharedFlights?: number;
  /** Owner-only free-text notes, shown just below the altitude graph. */
  notes?: string | null;
}) {
  const defaults = useMapDefaults();
  const [terrainByFlight, setTerrainByFlight] = useState<Record<string, TerrainProfilePoint[]>>({});
  const [basemap, setBasemap] = useState<BasemapId>(() => {
    const openingMap = sharedOptions?.basemap ?? defaults.basemap;
    const style = BASEMAPS.find(b => b.id === openingMap);
    return style?.needsKey && !hasMapTiler() ? "monochrome" : openingMap;
  });
  const [cameraMode, setCameraMode] = useState<CameraMode>(sharedOptions?.camera ?? defaults.camera);
  const [trackDisplay, setTrackDisplay] = useState<TrackDisplayMode>(defaults.track);
  const [hasPlaybackStarted, setHasPlaybackStarted] = useState(sharedOptions?.seconds !== undefined);
  const [xcSelection, setXcSelection] = useState<{ flightId: string; shape: XcShape | null } | null>(null);
  const [altitudeMode, setAltitudeMode] = useState<AltitudeMode>(defaults.altitude);

  // Shared replay timeline (seconds from takeoff).
  const initialTime = sharedOptions?.seconds ?? 0;
  const [time, setTime] = useState(initialTime);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(defaults.speed);
  // Whether a point is selected/highlighted (readout shown). Starts true —
  // the glider is always the highlight.
  const [active, setActive] = useState(true);
  // The photo whose lightbox is open (controlled so a map pin can open it).
  const [openPhotoId, setOpenPhotoId] = useState<string | null>(null);
  const [encounterPhoto, setEncounterPhoto] = useState<FlightPhoto | null>(null);
  const photoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const encounteredTimeRef = useRef(initialTime);
  const [photoDropActive, setPhotoDropActive] = useState(false);
  const [photoUploadState, setPhotoUploadState] = useState<"idle" | "uploading" | "error">("idle");
  const timeRef = useRef(initialTime);
  const replayRef = useRef<FlightReplay3DHandle>(null);
  const captureApiRef = useRef<ReplayCaptureApi | null>(null);
  const pendingCaptureRef = useRef<{ reject: (error: Error) => void } | null>(null);
  const [captureRequest, setCaptureRequest] = useState<{
    frame: CaptureFrame;
    flightId: string;
    preview: boolean;
    resolve: (state: CaptureMapState) => void;
    reject: (error: Error) => void;
  } | null>(null);
  const capturePlayback = captureRequest !== null;
  // Same Metric/Imperial preference as the key-statistics card, kept live in
  // sync across both components (see lib/flights/use-units.ts).
  const { units } = useUnits();

  const primary = useMemo(() => ({ id: flightId, owner: primaryPilot, takeoffMs, landingMs, offsetMin, xcScore, statistics: primaryStatistics, visibility: primaryVisibility }), [flightId, primaryPilot, takeoffMs, landingMs, offsetMin, xcScore, primaryStatistics, primaryVisibility]);
  const shared = sharedCompanions !== undefined;
  const group = useGroupReplay(primary, viewerId, takeoffMs + time * 1000, sharedCompanions, sharedAudience);
  const replay = group.primaryReplay;
  const header = replayHeader && <ReplayShare header={replayHeader} ready={Boolean(replay)} primary={primary}
    candidates={group.candidates} isVisible={group.isVisible} view={{ seconds: time, basemap, camera: cameraMode }} discovering={group.discovering} />;
  const selected = group.selected;
  const selectedXcShape = xcSelection?.flightId === selected?.id ? xcSelection?.shape ?? null : null;
  const selectedXcRoute = replayXcRoutes(selected?.xcScore).find(route => route.shape === selectedXcShape);
  const cycleXc = useCallback(() => {
    if (!selected) return;
    setXcSelection(current => ({ flightId: selected.id, shape: nextXcShape(selected.xcScore, current?.flightId === selected.id ? current.shape : null) }));
  }, [selected]);
  const selectReplayPilot = group.select;
  useEffect(() => {
    const selectRoute = (event: Event) => {
      const detail = (event as CustomEvent<XcSelection>).detail;
      if (detail.flightId !== flightId || !replayXcRoutes(xcScore).some(route => route.shape === detail.shape)) return;
      selectReplayPilot(primaryPilot, flightId);
      if (replay && (timeRef.current < 0 || timeRef.current >= replay.durationS)) {
        setPlaying(false); setTime(0); timeRef.current = 0;
      }
      setXcSelection(detail);
    };
    window.addEventListener(REPLAY_XC_SELECT_EVENT, selectRoute);
    return () => window.removeEventListener(REPLAY_XC_SELECT_EVENT, selectRoute);
  }, [flightId, xcScore, primaryPilot, selectReplayPilot, replay]);
  useEffect(() => {
    window.addEventListener(REPLAY_XC_TOGGLE_EVENT, cycleXc);
    return () => window.removeEventListener(REPLAY_XC_TOGGLE_EVENT, cycleXc);
  }, [cycleXc]);
  const discover = group.discover;
  const refreshCompanionStatistics = useCallback(() => { void discover(); }, [discover]);
  const selectedReplay = selected?.replay ?? replay;
  const selectedOffset = selected ? (selected.takeoffMs - takeoffMs) / 1000 : 0;
  const selectedTime = time - selectedOffset;
  const selectedState = selectedReplay ? replayStateAt(selectedReplay, selectedTime) : "Recording gap";
  const startS = (group.bounds.startMs - takeoffMs) / 1000;
  const endS = Math.max(startS, (group.bounds.endMs - takeoffMs) / 1000);
  const photos = useMemo(() => group.visibleFlights.flatMap((f) => f.photos.map((p) => ({ ...p, flightId: f.id, ownerName: f.owner.displayName, isPrimary: f.owner.id === primaryPilot.id }))).sort((a, b) => {
    const stamp = (p: FlightPhoto) => p.takenAt ? Date.parse(p.takenAt) : Infinity;
    return stamp(a) - stamp(b) || a.id.localeCompare(b.id);
  }), [group.visibleFlights, primaryPilot.id]);
  const profiles = useMemo<ProfileFlight[]>(() => group.visibleFlights.map((flight) => {
    const own = flight.owner.id === primaryPilot.id;
    const chosen = flight.owner.id === selected?.owner.id;
    return {
      id: flight.id,
      state: own ? chosen ? "ownSelected" : "ownUnselected" : chosen ? "friendSelected" : "friendUnselected",
      baro: profileSamples(flight.replay, takeoffMs),
      terrain: (terrainByFlight[flight.id] ?? []).map(([t, alt]) => [t + (flight.takeoffMs - takeoffMs) / 1000, alt] as TerrainProfilePoint),
    };
  }), [group.visibleFlights, selected?.owner.id, primaryPilot.id, takeoffMs, terrainByFlight]);
  const recordTerrain = useCallback((id: string, profile: TerrainProfilePoint[]) => setTerrainByFlight((old) => ({ ...old, [id]: profile })), []);
  const loadPhotos = group.reloadPhotos;
  const choosePilot = group.select;
  const selectPilot = useCallback((pilot: ReplayPilot, id?: string) => {
    choosePilot(pilot, id);
    setCameraMode("follow");
    requestAnimationFrame(() => replayRef.current?.centerOnPilot());
  }, [choosePilot]);
  const selectPhoto = useCallback((photo: FlightPhoto) => {
    setOpenPhotoId(photo.id);
    setEncounterPhoto(null);
  }, []);

  useEffect(() => {
    const previous = encounteredTimeRef.current;
    encounteredTimeRef.current = time;
    if (!playing || capturePlayback || time <= previous || openPhotoId) return;
    const crossed = photos.filter((p) => {
      const flight = group.flights.find((f) => f.id === p.flightId);
      if (!flight || p.tSec == null) return false;
      const at = (flight.takeoffMs - takeoffMs) / 1000 + p.tSec;
      return at > previous && at <= time;
    });
    if (!crossed.length) return;
    // A wall-clock preview continues alongside playback, even at high speed.
    const frame = requestAnimationFrame(() => setEncounterPhoto(crossed[0]));
    if (photoTimerRef.current) clearTimeout(photoTimerRef.current);
    photoTimerRef.current = setTimeout(() => setEncounterPhoto(null), 4000);
    return () => cancelAnimationFrame(frame);
  }, [time, playing, photos, group.flights, takeoffMs, openPhotoId, capturePlayback]);
  useEffect(() => () => { if (photoTimerRef.current) clearTimeout(photoTimerRef.current); }, []);

  const uploadDroppedPhotos = useCallback(async (allFiles: File[]) => {
    const files = allFiles.filter(
      (file) => file.type.startsWith("image/") || /\.(jpe?g|png|heic|heif)$/i.test(file.name),
    );
    if (!canAddPhotos || files.length === 0) return;
    setPhotoUploadState("uploading");
    try {
      const results = await uploadPhotoFiles(flightId, files);
      if (results.some((result) => result.status !== "rejected")) loadPhotos();
      setPhotoUploadState(results.some((result) => result.status === "rejected") ? "error" : "idle");
      if (results.some((result) => result.status === "rejected")) {
        window.setTimeout(() => setPhotoUploadState("idle"), 3000);
      }
    } catch {
      setPhotoUploadState("error");
      window.setTimeout(() => setPhotoUploadState("idle"), 3000);
    }
  }, [canAddPhotos, flightId, loadPhotos]);


  // Playback loop — advances the shared time while playing and rests on the
  // final sample instead of wrapping back to takeoff.
  useEffect(() => {
    // Scripted playback exposes the same active transport controls, but the
    // capture tool advances its own exact timeline instead of the wall clock.
    if (!playing || !replay || capturePlayback) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const t = timeRef.current + dt * speed;
      if (t >= endS) {
        timeRef.current = endS;
        setTime(endS);
        setPlaying(false);
        return;
      }
      timeRef.current = t;
      setTime(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, replay, endS, capturePlayback]);

  const applyTime = useCallback((t: number) => {
    encounteredTimeRef.current = t;
    timeRef.current = t;
    setTime(t);
    setActive(true);
  }, []);
  useEffect(() => {
    if (!replay) return;
    const clamped = Math.max(startS, Math.min(endS, timeRef.current));
    if (clamped === timeRef.current) return;
    const frame = requestAnimationFrame(() => applyTime(clamped));
    return () => cancelAnimationFrame(frame);
  }, [startS, endS, replay, applyTime]);
  function scrubTo(t: number) {
    setHasPlaybackStarted(true);
    applyTime(t);
  }
  function jumpToTakeoff(id: string) {
    const flight = group.flights.find((f) => f.id === id) ?? group.candidates.find((f) => f.id === id);
    if (!flight) return;
    setPlaying(false);
    setOpenPhotoId(null);
    selectPilot(flight.owner, flight.id);
    applyTime((flight.takeoffMs - takeoffMs) / 1000);
  }
  const togglePlay = useCallback(() => {
    setActive(true);
    if (playing) {
      setPlaying(false);
      return;
    }
    if (replay && timeRef.current >= endS) applyTime(startS);
    setHasPlaybackStarted(true);
    setPlaying(true);
  }, [applyTime, playing, replay, startS, endS]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.code !== "Space" || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest('dialog[open], textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"])')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) togglePlay();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [togglePlay]);

  useEffect(() => {
    function seekToMetric(event: Event) {
      if (!selectedReplay?.samples.length || !selected) return;
      const metric = (event as CustomEvent<ReplayMetric>).detail;
      let sampleIndex = 0;
      for (let index = 1; index < selectedReplay.samples.length; index++) {
        if (
          (metric === "max-altitude" && selectedReplay.samples[index][2] > selectedReplay.samples[sampleIndex][2]) ||
          (metric === "best-climb" && selectedReplay.vario[index] > selectedReplay.vario[sampleIndex]) ||
          (metric === "max-sink" && selectedReplay.vario[index] < selectedReplay.vario[sampleIndex])
        ) {
          sampleIndex = index;
        }
      }
      setPlaying(false);
      selectPilot(selected.owner, selected.id);
      applyTime(selectedOffset + selectedReplay.samples[sampleIndex][3]);
      requestAnimationFrame(() => replayRef.current?.centerOnPilot());
    }
    window.addEventListener(REPLAY_SEEK_EVENT, seekToMetric);

    return () => {
      window.removeEventListener(REPLAY_SEEK_EVENT, seekToMetric);

    };
  }, [applyTime, selected, selectedReplay, selectedOffset, selectPilot]);
  function changeBasemap(id: BasemapId) {
    setBasemap(id);
  }
  function cycleBasemap() {
    const available = BASEMAPS.filter((b) => !(b.needsKey && !hasMapTiler()));
    const i = available.findIndex((b) => b.id === basemap);
    changeBasemap(available[(i + 1) % available.length].id);
  }
  function selectCameraMode(next: CameraMode) {
    if (next === "chase") replayRef.current?.resetChase();
    setCameraMode(next);
  }
  function cycleCameraMode() {
    selectCameraMode(
      cameraMode === "follow"
        ? "chase"
        : cameraMode === "chase"
          ? "orbit"
          : cameraMode === "orbit"
            ? "fixed"
            : "follow",
    );
  }
  function selectTrackDisplay(next: TrackDisplayMode) {
    setTrackDisplay(next);
  }
  function selectAltitudeMode(next: AltitudeMode) {
    setAltitudeMode(next);
  }

  // The marketing tool drives the same authorized replay and interface as a
  // normal pilot. The bridge exists only on opt-in localhost dev pages.
  useEffect(() => {
    if (!isLocalReplayCapture()) return;
    captureApiRef.current = {
      state: () => {
        const map = replayRef.current?.captureState() ?? null;
        const flights = group.candidates.map(candidate => ({
          id: candidate.id, ownerId: candidate.owner.id, name: candidate.owner.displayName,
          start: (candidate.takeoffMs - takeoffMs) / 1000,
          end: (candidate.landingMs - takeoffMs) / 1000,
          visible: group.isVisible(candidate.owner.id),
          loaded: group.flights.some(loaded => loaded.id === candidate.id),
          photosReady: group.photosReady(candidate.id),
          xcShapes: replayXcRoutes(candidate.xcScore).map(route => route.shape),
        }));
        return {
          flightId, selectedFlightId: selected?.id ?? null, time, start: startS, end: endS, basemap, map,
          track: trackDisplay, speed, xcShape: selectedXcShape,
          ready: Boolean(map?.ready && replay && !group.discovering && flights.filter(f => f.visible).every(f => f.loaded && f.photosReady)),
          discovering: group.discovering, dayExpanded: group.dayExpanded, flights,
          photos: photos.flatMap(photo => {
            const flight = group.flights.find(candidate => candidate.id === photo.flightId);
            return flight && photo.tSec != null ? [{ id: photo.id, flightId: photo.flightId, filename: photo.originalFilename ?? photo.id, time: (flight.takeoffMs - takeoffMs) / 1000 + photo.tSec }] : [];
          }),
          failures: [...group.failures, ...group.photoFailures],
        };
      },
      prepare: async options => {
        if (pendingCaptureRef.current) throw new Error("A capture frame is in progress.");
        if (!BASEMAPS.some(map => map.id === options.basemap && (!map.needsKey || hasMapTiler()))) throw new Error("Requested basemap is unavailable.");
        if (!PLAYBACK_SPEEDS.includes(options.speed)) throw new Error("Unsupported playback speed.");
        setPlaying(false);
        setCaptureRequest(null);
        setCameraMode("fixed");
        setBasemap(options.basemap);
        setTrackDisplay(options.track);
        setSpeed(options.speed);
        setOpenPhotoId(null);
        setEncounterPhoto(null);
        if (photoTimerRef.current) clearTimeout(photoTimerRef.current);
        if (options.dayExpanded !== undefined && options.dayExpanded !== group.dayExpanded) {
          if (shared || viewerId !== primaryPilot.id) throw new Error("Reliving the entire day requires the source pilot's local session.");
          await group.discover(false, options.dayExpanded);
        }
        if (options.visibleFlightIds) {
          const allowed = new Set(group.candidates.map(candidate => candidate.id));
          for (const id of options.visibleFlightIds) if (!allowed.has(id)) throw new Error(`Companion recording unavailable: ${id}`);
          group.setCaptureFlightIds(options.visibleFlightIds);
        }
        if (options.visiblePilots) {
          const wanted = new Set([primaryPilot.id]);
          for (const identifier of options.visiblePilots) {
            const pilot = group.pilots.find(value => value.id === identifier || value.displayName === identifier);
            if (!pilot) throw new Error(`Pilot unavailable in this replay: ${identifier}`);
            wanted.add(pilot.id);
          }
          for (const pilot of group.pilots) if (group.isVisible(pilot.id) !== wanted.has(pilot.id)) group.toggle(pilot.id);
        }
      },
      release: () => {
        if (pendingCaptureRef.current) throw new Error("A capture frame is in progress.");
        setPlaying(false);
        setCaptureRequest(null);
        setCameraMode("fixed");
      },
      frame: (frame, preview = false) => {
        if (pendingCaptureRef.current) return Promise.reject(new Error("Wait for the preceding capture frame."));
        const target = group.visibleFlights.find(f => f.id === (frame.selectedFlightId ?? selected?.id));
        if (!target) return Promise.reject(new Error("The selected capture flight has not loaded."));
        if (!Number.isFinite(frame.time) || frame.time < startS || frame.time > endS) return Promise.reject(new Error(`Replay time ${frame.time} is outside ${startS}–${endS}.`));
        const pilotFlights = group.visibleFlights.filter(f => f.owner.id === target.owner.id);
        if (flightForPilot(pilotFlights, takeoffMs + frame.time * 1000, target.id).id !== target.id) return Promise.reject(new Error(`Flight ${target.id} cannot be selected at replay time ${frame.time}.`));
        const { camera } = frame;
        if (![camera.zoom, camera.pitch, camera.bearing, ...(camera.center ?? []), ...(camera.elevation === undefined ? [] : [camera.elevation])].every(Number.isFinite) || camera.pitch < 0 || camera.pitch > 80) {
          return Promise.reject(new Error("Invalid capture camera."));
        }
        if (frame.xcShape && !replayXcRoutes(target.xcScore).some(route => route.shape === frame.xcShape)) return Promise.reject(new Error(`XC route unavailable: ${frame.xcShape}`));
        const photo = frame.photoId ? photos.find(item => item.id === frame.photoId) : null;
        if (frame.photoId && !photo) return Promise.reject(new Error("The requested photo is unavailable."));
        setPlaying(true);
        setCameraMode("fixed");
        if (target.id !== selected?.id) group.select(target.owner, target.id);
        setHasPlaybackStarted(true);
        applyTime(frame.time);
        if (frame.xcShape !== undefined) setXcSelection({ flightId: target.id, shape: frame.xcShape });
        if (frame.photoId !== undefined) setEncounterPhoto(photo ?? null);
        return new Promise((resolve, reject) => {
          pendingCaptureRef.current = { reject };
          setCaptureRequest({ frame, flightId: target.id, preview, resolve, reject });
        });
      },
    };
  });

  useEffect(() => {
    if (!isLocalReplayCapture()) return;
    const bridge: ReplayCaptureApi = {
      state: () => captureApiRef.current!.state(),
      prepare: options => captureApiRef.current!.prepare(options),
      frame: (frame, preview) => captureApiRef.current!.frame(frame, preview),
      release: () => captureApiRef.current!.release(),
    };
    window.leafReplayCapture = bridge;
    return () => {
      if (window.leafReplayCapture === bridge) delete window.leafReplayCapture;
      pendingCaptureRef.current?.reject(new Error("Replay page closed during capture."));
      pendingCaptureRef.current = null;
    };
  }, []);

  const captureSelectedId = selected?.id;
  useEffect(() => {
    if (!captureRequest || captureSelectedId !== captureRequest.flightId) return;
    const renderer = replayRef.current;
    if (!renderer) {
      pendingCaptureRef.current = null;
      captureRequest.reject(new Error("Capture map is unavailable."));
      return;
    }
    // Child effects have committed replay time, XC layers and photo state.
    void renderer.captureFrame(captureRequest.frame.camera, captureRequest.preview).then(state => {
      pendingCaptureRef.current = null;
      captureRequest.resolve(state);
    }, error => {
      pendingCaptureRef.current = null;
      captureRequest.reject(error instanceof Error ? error : new Error(String(error)));
    });
  }, [captureRequest, captureSelectedId]);

  const instrumentRanges = useMemo<InstrumentRanges | null>(() => {
    if (!selectedReplay?.samples.length) return null;
    let altMinM = Infinity;
    let altMaxM = -Infinity;
    let speedMinKmh = Infinity;
    let speedMaxKmh = -Infinity;
    selectedReplay.samples.forEach((sample, index) => {
      altMinM = Math.min(altMinM, sample[2]);
      altMaxM = Math.max(altMaxM, sample[2]);
      if (index === 0) return;
      const previous = selectedReplay.samples[index - 1];
      const elapsed = sample[3] - previous[3];
      if (elapsed <= 0) return;
      const speed = smoothedSpeedKmh(selectedReplay, sample[3]);
      if (!Number.isFinite(speed)) return;
      speedMinKmh = Math.min(speedMinKmh, speed);
      speedMaxKmh = Math.max(speedMaxKmh, speed);
    });
    return {
      altMinM,
      altMaxM,
      speedMinKmh: Number.isFinite(speedMinKmh) ? speedMinKmh : 0,
      speedMaxKmh: Number.isFinite(speedMaxKmh) ? speedMaxKmh : 0,
    };
  }, [selectedReplay]);
  const instrumentVarioScale = useMemo(
    () => selectedReplay
      ? varioReplayScale(selectedReplay.vario, selectedReplay)
      : undefined,
    [selectedReplay],
  );

  const displayedStatistics = selected?.statistics ?? (!selected || selected.id === flightId ? primaryStatistics : undefined);
  const statisticsOwnerId = selected?.owner.id ?? primaryPilot.id;
  const statistics = displayedStatistics && (
    <div data-capture-region="statistics" className="relative z-30 left-1/2 mt-2 w-[calc(100vw-16px)] sm:w-[92vw] lg:w-[80vw] -translate-x-1/2">
      <KeyStatistics xcRoute={selectedXcRoute} onCycleXc={cycleXc} flight={displayedStatistics} canCalculateXc={statisticsOwnerId === viewerId}
        friend={statisticsOwnerId !== primaryPilot.id}
        onRefresh={displayedStatistics.id !== flightId ? refreshCompanionStatistics : undefined} />
    </div>
  );

  if (group.failures.includes(flightId)) {
    return (
      <>{header}{statistics}
      <Card className="flex h-[420px] items-center justify-center text-gray-500">
        <button type="button" onClick={group.retry}>Replay unavailable. Retry</button>
      </Card>
      </>
    );
  }
  if (!replay || !selected || !selectedReplay) {
    return (
      <>{header}{statistics}
      <Card className="flex h-[420px] items-center justify-center text-gray-400">
        Loading flight…
      </Card>
      </>
    );
  }

  const reading = active && selectedState === "Flying" ? instrumentAt(selectedReplay, selectedTime) : null;
  const duration = endS - startS;
  const renderedTrackDisplay =
    trackDisplay === "elapsed" && hasPlaybackStarted ? "elapsed" : "full";

  return (
    <>{header}{statistics}
    {unavailableSharedFlights > 0 && <p className="mt-3 text-sm text-gray-600" role="status">
      {sharedAudience === "friends" ? "Some tracks in this replay aren’t available to your account." : "Some flights in this shared replay are no longer available."}
    </p>}
    <div className="mt-2 flex flex-col gap-6">
      {process.env.NODE_ENV === "development" && (
        <ReplayPaletteLab basemap={basemap} onBasemap={changeBasemap} />
      )}
      <div className="flex flex-col gap-2">
        {/* The map spans 80% of the browser window, breaking out of the
            page's centered max-w column rather than following the same
            margins as the key-statistics card above it. */}
        <div className="relative left-1/2 w-[calc(100vw-16px)] sm:w-[92vw] lg:w-[80vw] -translate-x-1/2">
          <div
            className="relative"
            onDragEnter={(event) => {
              if (!canAddPhotos || !event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setPhotoDropActive(true);
            }}
            onDragOver={(event) => {
              if (!canAddPhotos || !event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              setPhotoDropActive(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setPhotoDropActive(false);
              }
            }}
            onDrop={(event) => {
              if (!canAddPhotos) return;
              event.preventDefault();
              setPhotoDropActive(false);
              void uploadDroppedPhotos(Array.from(event.dataTransfer.files));
            }}
          >
            <FlightReplay3D
              xcRoute={selectedXcRoute}
              ref={replayRef}
              flightId={selected.id}
              primaryFlightId={flightId}
              primaryOwnerId={primaryPilot.id}
              selectedOwnerId={selected.owner.id}
              replay={selectedReplay}
              companions={group.visibleFlights}
              basemap={basemap}
              time={selectedTime}
              playing={playing}
              cameraMode={cameraMode}
              showShadow
              trackDisplay={renderedTrackDisplay}
              units={units}
              altitudeMode={altitudeMode}
              photos={photos}
              sharedAudience={sharedAudience}
              pilotName={selected.owner.displayName || selected.owner.handle || "Pilot"}
              onManualCameraChange={() => selectCameraMode("fixed")}
              onPhotoOpen={(id) => { const photo = photos.find((p) => p.id === id); if (photo) selectPhoto(photo); }}
              onTerrainProfile={recordTerrain}
            >
            <ReplayPilots group={group} primaryOwnerId={primaryPilot.id} viewerId={viewerId} shared={shared}
              onSelect={selectPilot} onToggle={(id) => {
                const changingSelection = group.selected?.owner.id === id && group.isVisible(id);
                if (group.isVisible(id)) setOpenPhotoId(null);
                group.toggle(id);
                if (changingSelection) setCameraMode("follow");
              }} />
            {/* Live instrument panel, overlaid on the map (top-centre). */}
            <div className="pointer-events-none absolute left-12 right-[5.5rem] top-2 flex flex-col items-center gap-1 px-1 sm:right-[165px] sm:top-3 sm:px-2">
              <InstrumentReadout reading={reading} units={units} ranges={instrumentRanges} varioScale={instrumentVarioScale} />
            </div>
            {/* Keep Leaf's map controls centered separately from MapLibre's upper-left nav stack. */}
            <div className="absolute left-[10px] top-[136px] z-20 flex flex-col gap-1 sm:top-1/2 sm:-translate-y-1/2">
              <AltitudeModeControl mode={altitudeMode} onSelect={selectAltitudeMode} />
              <CameraModeControl mode={cameraMode} onCycle={cycleCameraMode} onSelect={selectCameraMode} />
              <BasemapControl basemap={basemap} onCycle={cycleBasemap} onSelect={changeBasemap} />
              <MapIconButton
                icon={Crosshair}
                title="Center on pilot"
                onClick={() => replayRef.current?.centerOnPilot()}
              />
              <MapIconButton
                icon={Scan}
                title="Zoom to full route"
                onClick={() => replayRef.current?.fitToRoute()}
              />
            </div>
            {encounterPhoto && !openPhotoId && <button type="button" aria-label={`Open ${encounterPhoto.originalFilename ?? "encountered photo"}`} onClick={() => selectPhoto(encounterPhoto)} className="absolute bottom-14 right-2 z-20 max-w-[40%] overflow-hidden rounded-lg border-2 bg-black shadow-lg" style={{ borderColor: encounterPhoto.isPrimary ? "var(--replay-group-primary)" : "var(--replay-group-companion)" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(encounterPhoto.flightId ?? flightId, encounterPhoto.id, "display", sharedAudience)} alt={encounterPhoto.originalFilename ?? "Flight photo"} className="max-h-48 object-contain" />
            </button>}
            {/* Clock and speed mirror the map attribution in the lower-left. */}
            <div className="absolute bottom-2 left-3 z-10">
              <PlaybackStatus
                time={time}
                elapsedTime={Math.min(selectedReplay.durationS, selectedTime)}
                speed={speed}
                takeoffMs={takeoffMs}
                offsetMin={offsetMin}
                disabled={!replay}
                onSpeed={setSpeed}
                trackDisplay={trackDisplay}
                onTrackDisplay={selectTrackDisplay}
              />
            </div>
            {(photoDropActive || photoUploadState !== "idle") && (
              <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center rounded-lg bg-ink/45 backdrop-blur-[1px]">
                <div className="flex items-center gap-2 rounded-lg border border-white/40 bg-ink/85 px-4 py-3 font-condensed font-bold text-white shadow-lg">
                  <ImagePlus className="h-5 w-5 text-[var(--replay-accent)]" />
                  {photoUploadState === "uploading"
                    ? "Adding photos…"
                    : photoUploadState === "error"
                      ? "Photos could not be added"
                      : "Drop photos to add them to this flight"}
                </div>
              </div>
            )}
            </FlightReplay3D>
          </div>
        </div>

        {/* The bare timeline removes vertical card padding. Its outer columns
            include the profile card's 16px padding, keeping the rail on the
            Recharts X-axis while putting Play on the map's left edge. */}
        <div
          data-capture-region="timeline"
          className="relative left-1/2 grid w-[calc(100vw-16px)] sm:w-[92vw] lg:w-[80vw] -translate-x-1/2 items-center"
          style={{
            gridTemplateColumns: `${BAROGRAPH_PLOT_LEFT_INSET + 16}px minmax(0, 1fr) ${BAROGRAPH_PLOT_RIGHT_INSET + 16}px`,
          }}
        >
          <PlaybackTimeline
            playing={playing}
            time={time - startS}
            duration={duration}
            disabled={!replay}
            onTogglePlay={togglePlay}
            onScrub={(t) => scrubTo(t + startS)}
            takeoffs={group.candidates.filter((candidate) => group.isVisible(candidate.owner.id)).map((candidate) => {
              const flight = group.flights.find((loaded) => loaded.id === candidate.id) ?? candidate;
              const clock = new Date(flight.takeoffMs + offsetMin * 60_000).toISOString().slice(11, 19);
              return {
                id: flight.id,
                time: (flight.takeoffMs - group.bounds.startMs) / 1000,
                own: flight.owner.id === primaryPilot.id,
                pilot: flight.owner,
                label: `Jump to ${flight.owner.displayName}'s takeoff at ${clock}`,
              };
            })}
            onTakeoff={jumpToTakeoff}
            dayExpanded={group.dayExpanded}
            discovering={group.discovering}
            onToggleDay={!shared && viewerId === primaryPilot.id ? () => { void group.discover(false, !group.dayExpanded); } : undefined}
          />
        </div>

        {/* Same 80vw treatment and padding as the timeline above it. */}
        <div data-capture-region="profile" className="relative left-1/2 w-[calc(100vw-16px)] sm:w-[92vw] lg:w-[80vw] -translate-x-1/2">
          <Card className="px-4 py-2">
            <Barograph
              profiles={profiles}
              selectedFlightId={selected?.id}
              timeDomain={[startS, endS]}
              takeoffMs={takeoffMs}
              offsetMin={offsetMin}
              units={units}
              activeTime={active ? time : null}
              onScrubTime={scrubTo}
            />
          </Card>
        </div>
      </div>

      {notes && (
        <Card>
          <CardBody className="flex flex-col gap-1">
            <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
              Notes
            </p>
            <p className="whitespace-pre-wrap text-sm text-gray-700">{notes}</p>
          </CardBody>
        </Card>
      )}

      {photos.length > 0 && (
        <Card className="flex flex-col gap-3 p-4">
          <PhotoGallery
            flightId={flightId}
            photos={photos}
            sharedAudience={sharedAudience}
            openId={openPhotoId}
            onOpenChange={setOpenPhotoId}
            onPhotoSelect={selectPhoto}
          />
        </Card>
      )}
    </div>
    </>
  );
}
