// Publication gates for the national datasets. Intentional removals require
// review. Do not silently weaken these floors to get a refresh to pass.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { strict as assert } from "node:assert";
import L from "../src/leads.js";

const root = fileURLToPath(new URL("../data/", import.meta.url));
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
function timestamp(obj) {
  assert.ok(typeof obj.generated === "string" && Number.isFinite(Date.parse(obj.generated))
    && new Date(obj.generated).toISOString() === obj.generated, "Bad generation date");
  assert.ok(!obj.status || obj.status === "ready", "Dataset is unavailable");
  assert.ok(Number.isSafeInteger(obj.source?.records_read), "Missing provider count");
}

export function validateWages(dir = join(root, "whd"), priorDir = null) {
  const index = read(join(dir, "index.json"));
  assert.equal(index.format, "fyf-whd-index");
  assert.equal(index.version, 1);
  timestamp(index);
  assert.deepEqual(Object.keys(index.states).sort(), [...L.US_STATES].sort(), "Expected all 55 jurisdictions");
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".json")).sort(),
    ["index.json", ...L.US_STATES.map((s) => s + ".json")].sort(), "Unexpected or missing wage file");
  assert.ok(index.source.records_read >= 370964 && index.total_cases >= 208500
    && index.total_cases <= index.source.records_read, "Incomplete national wage coverage");
  const ids = new Set();
  if (priorDir) {
    const previous = read(join(priorDir, "index.json"));
    assert.ok(index.source.records_read >= previous.source.records_read, "Provider count declined");
  }
  for (const state of L.US_STATES) {
    const info = index.states[state];
    assert.equal(info.file, state + ".json");
    const buffer = readFileSync(join(dir, info.file));
    assert.equal(buffer.length, info.bytes, state + " size");
    const shard = L.parseShard(JSON.parse(buffer));
    assert.equal(shard.state, state);
    assert.equal(shard.generated, index.generated, state + " generation");
    assert.ok(shard.rows.length > 0 && shard.rows.length === info.cases, state + " coverage");
    const local = new Set();
    for (const row of shard.rows) {
      assert.ok(!ids.has(row[0]), "Duplicate wage ID");
      ids.add(row[0]);
      local.add(row[0]);
    }
    if (priorDir) {
      const previous = read(join(priorDir, info.file));
      for (const row of previous.rows) assert.ok(local.has(row[0]), state + " lost cases. Review before publication.");
    }
    const sample = shard.rows.find((r) => L.normalizeEmployer(r[1]).length > 1);
    assert.ok(sample && L.searchEmployer([sample], sample[1])[0]?.case_id === sample[0], state + " lookup");
  }
  assert.equal(ids.size, index.total_cases, "Inconsistent national count");
  return ids.size;
}

export function validateBanks(file = join(root, "fdic/failures.json"), prior = null) {
  const f = L.parseFdicFile(read(file));
  timestamp(f);
  assert.ok(f.rows.length >= 4120, "Incomplete bank coverage");
  assert.equal(f.source.dropped, 0);
  assert.equal(f.rows.length, f.source.records_read);
  assert.equal(new Set(f.rows.map((r) => JSON.stringify(r))).size, f.rows.length, "Duplicate bank event");
  assert.ok(L.searchBanks(f.rows, "washington mutual").length, "Bank lookup failed");
  if (prior) {
    const identity = (r) => JSON.stringify(r.slice(0, 6));
    const ids = new Set(f.rows.map(identity));
    for (const row of read(prior).rows) assert.ok(ids.has(identity(row)), "Lost bank event. Review before publication.");
  }
  return f.rows.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Validated ${validateWages()} wage cases and ${validateBanks()} bank events.`);
}
