import { chromium } from "@playwright/test";
import { localDatabase, signInLocalOwner } from "./local-auth.mjs";

const isSession = name => /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(name);

export async function openViewerSession(config, scene, incomingCookie, localOwner) {
  const base = new URL(config.baseUrl ?? "http://localhost:3000");
  if (base.protocol !== "http:" || base.hostname !== "localhost") throw new Error("Open the studio on the local Leaf Log development origin.");
  const target = new URL(`/flights/${encodeURIComponent(scene.flightId)}?capture=1`, base);
  const result = { src: target.pathname + target.search, cookies: [] };
  if (!localOwner) return result;

  const db = await localDatabase();
  try {
    const flight = await db.flight.findUnique({ where: { id: scene.flightId }, select: { owner: { select: { user: { select: { id: true, email: true } } } } } });
    const user = flight?.owner.user;
    if (!user?.email) throw new Error("The local source flight or pilot is unavailable.");
    // Reuse the actual browser session when it already belongs to this pilot.
    if (incomingCookie) {
      const response = await fetch(new URL("/api/auth/session", base), { headers: { cookie: incomingCookie }, redirect: "error" });
      if (response.ok && (await response.json())?.user?.id === user.id) return result;
    }
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      const context = await browser.newContext();
      await signInLocalOwner(context, user.email, target.href, base);
      const cookies = (await context.cookies(base.origin)).filter(cookie => isSession(cookie.name));
      if (!cookies.length) throw new Error("Local source pilot login did not create a browser session.");
      const names = new Set(cookies.map(cookie => cookie.name));
      for (const entry of (incomingCookie ?? "").split(";")) {
        const name = entry.split("=")[0].trim();
        if (isSession(name) && !names.has(name)) result.cookies.push(`${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      }
      for (const cookie of cookies) {
        result.cookies.push(`${cookie.name}=${cookie.value}; Path=/; HttpOnly; SameSite=Lax${cookie.secure ? "; Secure" : ""}`);
      }
    } finally { await browser.close(); }
    return result;
  } finally { await db.$disconnect(); }
}
