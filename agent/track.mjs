import fs from "node:fs";
import path from "node:path";
import { getCollections, getMongoClient } from "../lib/mongodb.mjs";
import { syncShipmentsInDb } from "../lib/tracker.mjs";

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadLocalEnv();
  const forceAll = process.argv.includes("--all") || process.env.FORCE_ALL === "true";
  const source = process.env.GITHUB_ACTIONS ? "github-actions" : "cli-agent";

  console.log(`[Agent] Starting sync (source=${source}, forceAll=${forceAll})...`);
  const collections = await getCollections();
  const summary = await syncShipmentsInDb(collections, { forceAll, source });
  console.log(`[Agent] Done:`, JSON.stringify(summary, null, 2));

  const client = await getMongoClient();
  await client.close();
}

main().catch(async (err) => {
  console.error("[Agent] Failed:", err);
  try {
    const client = await getMongoClient();
    await client.close();
  } catch {}
  process.exit(1);
});
