// Builds the back-wage lead index from DOL Wage and Hour "Enforcement" data.
//
//   DOL_API_KEY=... node scripts/build-whd.mjs            fetch from DOL's Open Data API
//   node scripts/build-whd.mjs --from-file raw.json       build from a saved JSON array (testing)
//   node scripts/build-whd.mjs --out <dir>                output directory (default: data/whd)
//
// Output: <out>/index.json and one <out>/<STATE>.json per state. Only cases with
// back wages owed are kept, and only the fields the lead finder shows.
// Fails if DOL's data is missing the fields we rely on, rather than publishing a broken index.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { validateWages } from "./validate-data.mjs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const L = require("../src/leads.js");

const API = "https://apiprod.dol.gov/v4/get/WHD/enforcement/json";
const DATASET_PAGE = "https://dataportal.dol.gov/";
const PAGE = 10000;
const MAX_PAGES = 200;

function arg(name) { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; }
const production = fileURLToPath(new URL("../data/whd", import.meta.url));
const outDir = resolve(arg("--out") || production);
const fromFile = arg("--from-file");
if (fromFile && outDir === production) throw new Error("Fixture builds require a separate --out directory.");
const guarded = !fromFile || outDir === production;
let expected = null;

async function fetchPage(key, offset, withFields) {
  const p = new URLSearchParams({ "X-API-KEY": key, limit: String(PAGE), offset: String(offset) });
  if (withFields) p.set("fields", Object.values(L.WHD_SOURCE_FIELDS).map((n) => n[0]).join(","));
  const MAX_ATTEMPTS = 8;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let res;
    try {
      res = await fetch(`${API}?${p}`, { headers: { "X-API-KEY": key, accept: "application/json" }, signal: AbortSignal.timeout(90000) });
    } catch {
      if (attempt === MAX_ATTEMPTS) throw new Error(`DOL transport failure at offset ${offset}`);
      await sleep(Math.min(30000 * 2 ** (attempt - 1), 300000));
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error(`DOL API refused the key (HTTP ${res.status}). Check the DOL_API_KEY secret.`);
    if (res.status === 400 && withFields) return null; // field list not accepted; caller retries without it
    if (res.ok) {
      const body = await res.json();
      const total = body?.totals?.count ?? body?.total_count ?? body?.totalRecords ?? body?.total;
      if (total != null) {
        const n = Number(total);
        if (!Number.isSafeInteger(n) || n <= 0 || (expected !== null && n !== expected))
          throw new Error("Invalid or changing DOL total.");
        expected = n;
      }
      const rows = Array.isArray(body) ? body : body?.data;
      if (!Array.isArray(rows) || rows.length > PAGE) throw new Error("Unexpected DOL response.");
      return rows;
    }
    if (attempt === MAX_ATTEMPTS) throw new Error(`DOL API error HTTP ${res.status} at offset ${offset} after ${MAX_ATTEMPTS} attempts`);
    // Rate limited or a transient error: honor Retry-After, else back off 30s, 60s, 120s... (capped at 5 min).
    const retryAfter = Number(res.headers.get("retry-after"));
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter, 600) * 1000
      : Math.min(30000 * 2 ** (attempt - 1), 300000);
    console.log(`HTTP ${res.status} at offset ${offset}; waiting ${Math.round(waitMs / 1000)}s (attempt ${attempt}/${MAX_ATTEMPTS})`);
    await sleep(waitMs);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAUSE_BETWEEN_PAGES_MS = 6000; // stay under DOL's per-minute limit

async function fetchAll(key) {
  let withFields = true;
  const all = [];
  const ids = new Set();
  for (let page = 0; page < MAX_PAGES; page++) {
    let rows = await fetchPage(key, all.length, withFields);
    if (rows === null) { withFields = false; rows = await fetchPage(key, all.length, false); }
    if (page === 0) L.checkWhdFields(rows);
    // A response may hit the provider byte limit before the row limit.
    // Require an explicit end or the exact advertised total.
    if (!rows.length) {
      if (expected !== null && all.length !== expected) throw new Error("Partial DOL response.");
      return all;
    }
    for (const r of rows) {
      const id = String(r.case_id ?? "");
      if (!id || ids.has(id)) throw new Error("Missing or repeated case ID in DOL pagination.");
      ids.add(id);
    }
    all.push(...rows);
    console.log(`fetched ${all.length}`);
    if (expected !== null && all.length > expected) throw new Error("DOL total exceeded.");
    if (expected === all.length) return all;
    await sleep(PAUSE_BETWEEN_PAGES_MS);
  }
  throw new Error("DOL pagination limit reached without proof of completion.");
}

let records;
if (fromFile) {
  records = JSON.parse(readFileSync(fromFile, "utf8"));
} else {
  const key = process.env.DOL_API_KEY;
  if (!key) { console.error("DOL_API_KEY is not set."); process.exit(2); }
  records = await fetchAll(key);
}
if (!records.length) { console.error("No records returned; not publishing an empty index."); process.exit(1); }
L.checkWhdFields(records);

const shards = L.buildWhdShards(records);

// If every state's cases match what's already published, leave the files alone so
// a monthly run with no new DOL data doesn't commit 24 MB of identical rows.
function unchanged() {
  try {
    const old = JSON.parse(readFileSync(join(outDir, "index.json"), "utf8"));
    if (old.status === "not_built") return false;
    const oldStates = Object.keys(old.states || {}).sort();
    if (JSON.stringify(oldStates) !== JSON.stringify(Object.keys(shards).sort())) return false;
    for (const st of oldStates) {
      const prev = JSON.parse(readFileSync(join(outDir, old.states[st].file), "utf8"));
      if (JSON.stringify(prev.rows) !== JSON.stringify(shards[st])) return false;
    }
    return true;
  } catch (e) { return false; }
}
if (guarded && records.length < 370964) throw new Error("Incomplete wage download.");
if (guarded && Object.keys(shards).length !== L.US_STATES.length) throw new Error("Missing wage jurisdictions.");
if (unchanged()) {
  if (guarded) validateWages(outDir);
  console.log(`No change: same ${Object.keys(shards).length} states and cases as the published files. Leaving them untouched.`);
  process.exit(0);
}

const generated = new Date().toISOString();
mkdirSync(dirname(outDir), { recursive: true });
const prior = existsSync(outDir);
if (prior && readdirSync(outDir, { withFileTypes: true }).some((entry) =>
  !entry.isFile() || !/^(index|[A-Z]{2})\.json$/.test(entry.name))) {
  throw new Error("Use a dedicated output directory without unrelated files.");
}
const temp = mkdtempSync(join(dirname(outDir), ".whd-"));
const stage = join(temp, "candidate"), previous = join(temp, "previous");
mkdirSync(stage);
try {
  const states = {};
  let total = 0;
  for (const [st, rows] of Object.entries(shards).sort()) {
    const file = `${st}.json`;
    const body = JSON.stringify({ format: "fyf-whd-shard", version: 1, state: st, generated, columns: L.WHD_COLUMNS, rows });
    writeFileSync(join(stage, file), body);
    states[st] = { file, cases: rows.length, bytes: Buffer.byteLength(body) };
    total += rows.length;
  }
  writeFileSync(join(stage, "index.json"), JSON.stringify({
    format: "fyf-whd-index", version: 1, generated,
    source: { name: "U.S. Department of Labor, Wage and Hour Division: Enforcement data", url: DATASET_PAGE, records_read: records.length },
    total_cases: total, states,
  }, null, 2) + "\n");
  if (guarded) validateWages(stage, prior ? outDir : null);
  if (prior) renameSync(outDir, previous);
  try { renameSync(stage, outDir); }
  catch (e) {
    if (prior) renameSync(previous, outDir);
    throw e;
  }
  console.log(`Wrote ${Object.keys(states).length} jurisdictions, ${total} wage cases.`);
} finally {
  // Leave the previous snapshot available if rollback itself failed.
  if (existsSync(outDir) || !prior) rmSync(temp, { recursive: true, force: true });
}
