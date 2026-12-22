import type { BasemapId } from "@/components/flight/basemaps";
import type { XcShape } from "@/lib/igc/xc-types";

/** A camera target in the real MapLibre view. Null center follows the selected pilot. */
export interface CaptureCamera {
  center: [longitude: number, latitude: number] | null;
  zoom: number;
  bearing: number;
  pitch: number;
  /** Target altitude in metres MSL. Defaults to pilot altitude or the ground. */
  elevation?: number;
  padding?: { top: number; bottom: number; left: number; right: number };
}

export interface CaptureFrame {
  /** Shared replay seconds relative to the source flight's takeoff. */
  time: number;
  camera: CaptureCamera;
  selectedFlightId?: string;
  xcShape?: XcShape | null;
  photoId?: string | null;
}

export interface CapturePreparation {
  basemap: BasemapId;
  track: "full" | "elapsed";
  speed: number;
  dayExpanded?: boolean;
  /** Names or IDs of the pilots to show, including the source pilot. */
  visiblePilots?: string[];
  /** Exact companion recording IDs from the authorized replay manifest. */
  visibleFlightIds?: string[];
}

export interface CaptureMapState {
  camera: CaptureCamera;
  ready: boolean;
}

export interface ReplayCaptureState {
  flightId: string;
  selectedFlightId: string | null;
  time: number;
  start: number;
  end: number;
  basemap: BasemapId;
  track: "full" | "elapsed";
  speed: number;
  xcShape: XcShape | null;
  map: CaptureMapState | null;
  ready: boolean;
  discovering: boolean;
  dayExpanded: boolean;
  flights: { id: string; ownerId: string; name: string; start: number; end: number; visible: boolean; loaded: boolean; photosReady: boolean; xcShapes: XcShape[] }[];
  photos: { id: string; flightId?: string; filename: string; time: number }[];
  failures: string[];
}

export interface ReplayCaptureApi {
  state(): ReplayCaptureState;
  prepare(options: CapturePreparation): Promise<void>;
  frame(frame: CaptureFrame, preview?: boolean): Promise<CaptureMapState>;
  release(): void;
}

declare global {
  interface Window {
    leafReplayCapture?: ReplayCaptureApi;
  }
}

/** The capture bridge is available only on an explicitly opened local dev page. */
export function isLocalReplayCapture() {
  return process.env.NODE_ENV === "development"
    && typeof window !== "undefined"
    && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
    && new URLSearchParams(window.location.search).get("capture") === "1";
}
