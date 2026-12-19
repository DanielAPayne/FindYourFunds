const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawnSync } = require("node:child_process");

function isolated(t) {
  const dir = mkdtempSync(join(tmpdir(), "fyf-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("partial, zero and repeated-page refreshes cannot replace published wages", (t) => {
  const tmp = isolated(t);
  const out = join(tmp, "whd");
  mkdirSync(out);
  const old = JSON.stringify({ keep: true });
  writeFileSync(join(out, "index.json"), old);
  const mock = join(tmp, "provider.cjs");
  writeFileSync(mock, `
    global.setTimeout = (f) => { f(); };
    global.fetch = async (url) => {
      const offset = Number(new URL(url).searchParams.get("offset"));
      const mode = process.env.EXAMPLE;
      const data = Array.from({ length: offset === 0 ? 10000 : offset === 10000 ? 1 : 0 }, (_, i) => ({
        legal_name: "Sample", st_cd: "IL", bw_atp_amt: mode === "zero" ? 0 : 1,
        case_id: String((mode === "repeat" ? 0 : offset) + i + 1)
      }));
      return { ok:true, status:200, json:async () => mode === "partial" ? {data, totals:{count:370964}} : data };
    };
  `);
  for (const [mode, error] of [["partial",/Partial DOL/], ["zero",/Incomplete wage/],
                               ["repeat",/repeated case/], ["short",/Incomplete wage/]]) {
    const r = spawnSync(process.execPath, ["--require", mock, join(__dirname,"../scripts/build-whd.mjs"),"--out",out],
      { encoding:"utf8", timeout:15000, env:{ ...process.env, DOL_API_KEY:"synthetic", EXAMPLE:mode } });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, error);
    assert.equal(readFileSync(join(out,"index.json"),"utf8"),old);
  }
});

test("production validation requires both datasets, every jurisdiction, exact counts and matching timestamps", async (t) => {
  const { validateWages, validateBanks } = await import("../scripts/validate-data.mjs");
  const dir = isolated(t);
  assert.throws(() => validateBanks(join(dir,"missing.json")), /ENOENT/);
  assert.throws(() => validateWages(dir), /ENOENT/);
  const index = join(dir,"index.json");
  const save = (data) => writeFileSync(index, JSON.stringify(data));
  const src = join(__dirname, "../data/whd");
  const original = JSON.parse(readFileSync(join(src,"index.json")));
  save({...original, states:{}, total_cases:0});
  assert.throws(() => validateWages(dir), /55 jurisdictions/);
  cpSync(src, dir, {recursive:true});
  save({...original,generated:"2020-04-02T00:00:00.000Z"});
  assert.throws(() => validateWages(dir), /generation/);
  original.states.AK.cases++;
  save(original);
  assert.throws(() => validateWages(dir), /coverage/);
  rmSync(join(dir, "IL.json"));
  assert.throws(() => validateWages(dir), /missing wage/);
});

test("fixture builders refuse the release destination", (t) => {
  const tmp = isolated(t);
  for (const path of ["scripts", "src", "test/fixtures"]) cpSync(join(__dirname, "..", path), join(tmp, path), { recursive: true });
  for (const name of ["fdic", "whd"]) {
    const r = spawnSync(process.execPath,[join(tmp, "scripts/build-" + name + ".mjs"),
      "--from-file", join(tmp, "test/fixtures", name + "-sample.json")], {encoding:"utf8"});
    assert.equal(r.status, 1);
    assert.match(r.stderr,/separate --out/);
  }
});
