import { config } from "dotenv";
import { prisma } from "@/lib/prisma";
import { ingestFlight } from "@/lib/ingest/ingest-flight";
import { listReplayCompanions } from "@/lib/flights/repo";
import { makeIgc } from "@/test/igc/make-igc";

const companions = [
  { handle: "replaydemomaya", name: "Maya (demo)", visibility: "public" },
  { handle: "replaydemoowen", name: "Owen (demo)", visibility: "public" },
  { handle: "replaydemopriya", name: "Priya (demo)", visibility: "friends" },
  { handle: "replaydemosam", name: "Sam (demo)", visibility: "friends" },
];

async function main() {
  config({ path: ".env.local", quiet: true });
  const database = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(database.hostname) || database.port !== "5437" || database.pathname !== "/leaf_log_dev") {
    throw new Error("This seed requires the local Leaf Log development database on port 5437.");
  }
  const nearFlightId = process.argv[2];
  if (!nearFlightId) throw new Error("Supply the ID of a local recording to place the demo near.");
  const near = await prisma.flight.findUniqueOrThrow({ where: { id: nearFlightId } });
  if (near.status !== "ready" || !near.takeoffAt || near.takeoffLat == null || near.takeoffLon == null) {
    throw new Error("The reference flight must have a recorded takeoff.");
  }

  // Synthetic routes near the reference launch, with staggered takeoffs and no copied fixes.
  const lat = Math.round(near.takeoffLat * 100) / 100;
  const lon = Math.round(near.takeoffLon * 100) / 100;
  const ground = Math.max(100, Math.round((near.launchAltM ?? 500) / 100) * 100);
  const start = new Date(near.takeoffAt.getTime() + 120_000);
  const date = start.toISOString().slice(2, 10).split("-").reverse().join("");
  const utcSeconds = start.getUTCHours() * 3600 + start.getUTCMinutes() * 60 + start.getUTCSeconds();

  async function seedFlight(ownerId: string, index: number, name: string, visibility: string) {
    const fixes = Array.from({ length: 551 }, (_, second) => {
      const airborne = Math.max(0, Math.min(500, second - 25));
      const turn = airborne / (15 + index);
      const gps = ground + Math.round(Math.min(airborne, 500 - airborne) * (1.5 + index / 10));
      return {
        tSec: utcSeconds + 30 * index + second,
        lat: lat + 0.001 * index + 0.0018 * (Math.cos(turn) - 1) + airborne * 0.000015,
        lon: lon + 0.001 * index + 0.0018 * Math.sin(turn) + airborne * 0.000020,
        gps, baro: gps,
      };
    });
    const bytes = Buffer.from(makeIgc({ date, pilot: name, glider: "Synthetic replay demo wing", fixes }));
    const result = await ingestFlight({ ownerId, bytes });
    if (result.status !== "ready") throw new Error(`Could not ingest ${name}.`);
    await prisma.flight.update({ where: { id: result.flightId }, data: { visibility, notes: "Synthetic flight for the local replay sharing demo." } });
    return result.flightId;
  }

  const primaryId = await seedFlight(near.ownerId, 0, "Shared replay demo", "public");
  const flights = [];
  for (const [index, pilot] of companions.entries()) {
    const user = await prisma.user.upsert({
      where: { email: `${pilot.handle}@test.local` },
      update: {},
      create: { email: `${pilot.handle}@test.local`, profile: { create: { handle: pilot.handle, displayName: pilot.name, defaultVisibility: pilot.visibility } } },
    });
    const friendship = await prisma.friendship.findFirst({ where: { OR: [
      { requesterId: near.ownerId, addresseeId: user.id }, { requesterId: user.id, addresseeId: near.ownerId },
    ] } });
    if (friendship) {
      if (friendship.status !== "accepted") {
        const { requesterId, addresseeId } = friendship;
        await prisma.friendship.update({ where: { requesterId_addresseeId: { requesterId, addresseeId } }, data: { status: "accepted", respondedAt: new Date() } });
      }
    } else {
      await prisma.friendship.create({ data: { requesterId: near.ownerId, addresseeId: user.id, status: "accepted", respondedAt: new Date() } });
    }
    flights.push({ name: pilot.name, visibility: pilot.visibility, id: await seedFlight(user.id, index + 1, pilot.name, pilot.visibility) });
  }

  const manifest = await listReplayCompanions(primaryId, near.ownerId);
  if (!flights.every(flight => manifest?.flights.some(candidate => candidate.id === flight.id && candidate.visibility === flight.visibility))) {
    throw new Error("The synthetic flights did not all match the demo replay.");
  }
  console.log(JSON.stringify({ primaryId, flights }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
