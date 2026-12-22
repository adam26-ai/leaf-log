import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { localDatabase } from "./local-auth.mjs";

const [mode, input, destination] = process.argv.slice(2);
if (!["export", "import"].includes(mode) || !input || (mode === "export" && !destination)) {
  throw new Error("Usage: source-fixture.mjs export <parameters.json> <fixture-dir> | import <fixture-dir>");
}
const hash = value => createHash("sha256").update(value).digest("hex");
const withoutNulls = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null));
const db = await localDatabase();

// Only fields used in the flight viewer and its discovery queries. There are
// no auth records, account emails, tokens, original IGC headers or device IDs.
const flightFields = [
  "id", "visibility", "source", "recordingKind", "xcStatus", "metricsVersion",
  "launchAltM", "status", "parserVersion", "notes", "flightDate", "takeoffAt",
  "landingAt", "localTz", "localUtcOffsetMinutes", "glider", "durationS",
  "maxAltM", "altGainM", "maxClimbMs", "maxSinkMs", "altSource", "trackDistM",
  "straightDistM", "xcScore", "takeoffLat", "takeoffLon", "landingLat", "landingLon",
  "bounds", "takeoffSiteName", "landingSiteName", "occupancy",
];
const photoFields = [
  "id", "originalFilename", "contentType", "displayWidth", "displayHeight",
  "displayBytes", "thumbWidth", "thumbHeight", "thumbBytes", "takenAt", "tSec",
  "lat", "lon", "altM", "placementSource", "placementFailureReason",
];
const selection = fields => Object.fromEntries(fields.map(field => [field, true]));

function sanitizedIgc(flight, bytes) {
  const lines = Buffer.from(bytes).toString("ascii").split(/\r?\n/);
  const originalDate = lines.find(line => /^HFDTE/i.test(line))?.match(/\d{6}/)?.[0];
  const [year, month, day] = new Date(flight.takeoffAt).toISOString().slice(0, 10).split("-");
  const date = originalDate ?? `${day}${month}${year.slice(2)}`;
  const fixes = lines.filter(line => /^B\d{6}/.test(line)).map(line => line.slice(0, 35));
  if (fixes.length < 2) throw new Error(`Missing recorded fixes for ${flight.id}.`);
  return Buffer.from(["AXXX000", `HFDTE${date}`, ...fixes, ""].join("\r\n"), "ascii");
}

async function exportFixture() {
  const project = JSON.parse(fs.readFileSync(input, "utf8"));
  const ids = [...new Set(project.scenes.flatMap(scene => [scene.flightId, scene.selectedFlightId, ...(scene.visibleFlightIds ?? []), ...(scene.selection ?? []).map(event => event.flightId)].filter(Boolean)))].sort();
  const directory = path.resolve(destination);
  fs.mkdirSync(directory, { recursive: true });
  const rows = await db.flight.findMany({
    where: { id: { in: ids } },
    select: {
      ...selection(flightFields), ownerId: true,
      owner: { select: { displayName: true, defaultUnits: true, customUnits: true, avatar: { select: { image: true, thumb: true } } } },
      data: { select: { rawIgc: true, track: true, replay: true } },
      photos: { select: { ...selection(photoFields), data: { select: { display: true, thumb: true } } } },
    },
    orderBy: { id: "asc" },
  });
  if (rows.length !== ids.length) throw new Error("A source flight is unavailable in the local database.");
  const fixture = { version: 1, pilots: [], friendships: [], flights: [] };
  const owners = new Map();
  for (const row of rows) {
    const { ownerId, owner, data, photos, ...fields } = row;
    if (!data?.replay || !data?.track) throw new Error(`Render flight ${row.id} locally before exporting its fixture.`);
    if (!owners.has(ownerId)) {
      const id = `capture-handoff-pilot-${owners.size + 1}`;
      owners.set(ownerId, id);
      const { avatar, ...profile } = owner;
      const pilot = { id, ...withoutNulls(profile) };
      if (avatar) {
        pilot.avatar = { image: `${id}-avatar.jpg`, thumb: `${id}-avatar-thumb.jpg` };
        fs.writeFileSync(path.join(directory, pilot.avatar.image), avatar.image);
        fs.writeFileSync(path.join(directory, pilot.avatar.thumb), avatar.thumb);
      }
      fixture.pilots.push(pilot);
    }
    const rawIgc = sanitizedIgc(row, data.rawIgc);
    const rawFile = `${row.id}.igc`;
    fs.writeFileSync(path.join(directory, rawFile), rawIgc);
    const igcSha256 = hash(rawIgc);
    const entry = {
      flight: { ...withoutNulls(fields), ownerId: owners.get(ownerId), igcSha256,
        takeoffSiteAssignment: fields.takeoffSiteName ? "custom_name" : "unassigned",
        landingSiteAssignment: fields.landingSiteName ? "custom_name" : "unassigned" },
      rawFile, track: data.track, replay: { ...data.replay, sourceHash: igcSha256 }, photos: [],
    };
    for (const photo of photos) {
      const { data: images, ...metadata } = photo;
      if (!images) continue;
      const display = `${photo.id}-display.jpg`, thumb = `${photo.id}-thumb.jpg`;
      fs.writeFileSync(path.join(directory, display), images.display);
      fs.writeFileSync(path.join(directory, thumb), images.thumb);
      entry.photos.push({ photo: { ...withoutNulls(metadata), flightId: row.id, sha256: hash(images.display) }, display, thumb });
    }
    fixture.flights.push(entry);
  }
  const graph = await db.friendship.findMany({
    where: { status: "accepted", requesterId: { in: [...owners.keys()] }, addresseeId: { in: [...owners.keys()] } },
    select: { requesterId: true, addresseeId: true },
  });
  fixture.friendships = graph.map(edge => ({ requesterId: owners.get(edge.requesterId), addresseeId: owners.get(edge.addresseeId), status: "accepted" }));
  fs.writeFileSync(path.join(directory, "fixture.json"), JSON.stringify(fixture, null, 2) + "\n");
  console.log(`Exported ${fixture.flights.length} capture flights, ${fixture.pilots.length} local demo pilots and ${fixture.flights.reduce((count, entry) => count + entry.photos.length, 0)} photos.`);
}

async function importFixture() {
  const directory = path.resolve(input);
  const fixture = JSON.parse(fs.readFileSync(path.join(directory, "fixture.json"), "utf8"));
  if (fixture.version !== 1) throw new Error("Unsupported capture fixture version.");
  const bytes = filename => {
    if (path.basename(filename) !== filename) throw new Error("Invalid fixture file path.");
    return fs.readFileSync(path.join(directory, filename));
  };
  await db.$transaction(async tx => {
    // Refuse to replace previously imported real recordings or existing users.
    for (const entry of fixture.flights) {
      const existing = await tx.flight.findUnique({ where: { id: entry.flight.id }, select: { ownerId: true } });
      if (existing && existing.ownerId !== entry.flight.ownerId) throw new Error(`Flight ${entry.flight.id} already exists under a different pilot. Use your existing flight data or a clean local database.`);
    }
    for (const pilot of fixture.pilots) {
      const { id, avatar, ...profile } = pilot;
      const email = `${id}@example.test`;
      const existing = await tx.user.findUnique({ where: { id }, select: { email: true } });
      if (existing && existing.email !== email) throw new Error(`Pilot ID ${id} is already in use.`);
      await tx.user.upsert({ where: { id }, update: {}, create: {
        id, email, profile: { create: { ...profile, handle: id, ...(avatar ? { avatarUpdatedAt: new Date(), avatar: { create: { image: bytes(avatar.image), thumb: bytes(avatar.thumb) } } } : {}) } },
      } });
    }
    for (const edge of fixture.friendships) {
      await tx.friendship.upsert({ where: { requesterId_addresseeId: { requesterId: edge.requesterId, addresseeId: edge.addresseeId } }, update: {}, create: edge });
    }
    for (const entry of fixture.flights) {
      if (await tx.flight.findUnique({ where: { id: entry.flight.id }, select: { id: true } })) continue;
      await tx.flight.create({ data: { ...entry.flight, data: { create: {
        rawIgc: bytes(entry.rawFile), track: entry.track, replay: entry.replay,
      } } } });
      for (const photo of entry.photos) {
        await tx.photo.create({ data: { ...photo.photo, data: { create: { display: bytes(photo.display), thumb: bytes(photo.thumb) } } } });
      }
    }
  }, { timeout: 120_000 });
  console.log(`Capture fixture available: ${fixture.flights.map(entry => entry.flight.id).join(", ")}.`);
}

try {
  if (mode === "export") await exportFixture();
  else await importFixture();
} finally {
  await db.$disconnect();
}
