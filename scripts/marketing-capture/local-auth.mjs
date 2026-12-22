import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const redact = value => String(value).replace(/([?&](?:key|token|email)=)[^&\s"']+/gi, "$1[redacted]");

export async function localDatabase() {
  const env = parse(fs.readFileSync(path.join(root, ".env.local")));
  const database = new URL(env.DATABASE_URL);
  if (!["localhost", "127.0.0.1"].includes(database.hostname) || database.port !== "5437" || database.pathname !== "/leaf_log_dev" || env.RESEND_API_KEY) {
    throw new Error("Local-owner login requires the local development database and the dev magic-link fallback (empty RESEND_API_KEY).");
  }
  const { PrismaClient } = await import("@prisma/client");
  return new PrismaClient({ datasourceUrl: env.DATABASE_URL });
}

export async function signInLocalOwner(context, email, target, base, keepPage = false) {
  const linkFile = path.join(os.tmpdir(), "leaf-magic-link.txt");
  const previous = fs.existsSync(linkFile) ? fs.readFileSync(linkFile, "utf8") : "";
  const page = await context.newPage();
  let succeeded = false;
  try {
    await page.goto(new URL(`/sign-in?${new URLSearchParams({ next: new URL(target).pathname })}`, base).href);
    await page.getByPlaceholder("you@example.com").fill(email);
    await page.getByRole("button", { name: /send magic link/i }).click();
    await page.getByRole("heading", { name: /check your email/i }).waitFor({ timeout: 30000 });
    let link;
    for (let i = 0; i < 60; i++) {
      const body = fs.existsSync(linkFile) ? fs.readFileSync(linkFile, "utf8").trim() : "";
      if (body && body !== previous.trim()) { link = new URL(body); break; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (!link || link.origin !== base.origin) throw new Error("The development server did not issue a fresh localhost sign-in link. Check its AUTH_URL.");
    await page.goto(link.href);
    const keep = page.getByRole("button", { name: /keep me signed in/i });
    await keep.waitFor({ timeout: 30000 });
    await keep.click();
    await page.waitForURL(url => !url.pathname.includes("sign-in") && !url.pathname.includes("stay-signed-in"), { timeout: 30000 });
    succeeded = true;
    if (keepPage) return page;
  } catch (error) {
    throw new Error(`Local owner sign-in failed: ${redact(error.message)}`);
  } finally { if (!keepPage || !succeeded) await page.close(); }
}
