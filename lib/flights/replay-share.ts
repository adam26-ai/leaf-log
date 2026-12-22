import { CAMERA_MODES, MAP_STYLES, type MapDefaults } from "./map-defaults";
import type { FlightVisibility } from "./visibility";

export type ReplayShareAudience = "public" | "friends";

export function canShareReplayFlight(visibility: FlightVisibility | undefined, audience: ReplayShareAudience) {
  return visibility === "public" || (visibility === "friends" && audience === "friends");
}

export function replayAssetSearch(audience: ReplayShareAudience | undefined) {
  if (audience === "public") return "?publicReplay=1";
  if (audience === "friends") return "?friendsReplay=1";
  return "";
}

export function readReplayAssetAudience(query: URLSearchParams): ReplayShareAudience | undefined {
  if (query.get("publicReplay") === "1") return "public";
  if (query.get("friendsReplay") === "1") return "friends";
}

export interface ReplayShareOptions {
  seconds?: number;
  basemap?: MapDefaults["basemap"];
  camera?: MapDefaults["camera"];
}

type Query = Record<string, string | string[] | undefined>;

export function readReplayShare(query: Query): { audience: ReplayShareAudience; companionIds: string[]; options: ReplayShareOptions } | null {
  const audience = query.replay === "1" ? "public" : query.replay === "friends" ? "friends" : null;
  if (!audience) return null;
  const ids = typeof query.with === "string" ? [query.with] : query.with ?? [];
  const companionIds = [...new Set(ids)]
    .filter(id => /^[a-zA-Z0-9_-]+$/.test(id));
  const basemap = MAP_STYLES.find(value => value === query.map);
  const camera = CAMERA_MODES.find(value => value === query.camera);
  const seconds = typeof query.at === "string" && /^-?\d{1,8}$/.test(query.at) ? Number(query.at) : undefined;
  return { audience, companionIds, options: { seconds, basemap, camera } };
}

export function replaySharePath(flightId: string, companionIds: string[], options: ReplayShareOptions, audience: ReplayShareAudience = "public") {
  const query = new URLSearchParams({ replay: audience === "friends" ? "friends" : "1" });
  companionIds.forEach(id => query.append("with", id));
  if (options.seconds !== undefined) query.set("at", String(Math.round(options.seconds)));
  if (options.basemap) query.set("map", options.basemap);
  if (options.camera) query.set("camera", options.camera);
  return `/flights/${encodeURIComponent(flightId)}?${query.toString()}`;
}
