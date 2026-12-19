const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/core");
const S = require("../src/store");
const L = require("../src/leads");
const F = require("../src/local");
const { scan } = require("../src/scan");
const sourceIds = ["missingmoney", "il-icash", "mi-unclaimed"];
const claim = (status, amount, ref, rest) => ({ ...C.emptyClaim(), status, amount, ref, ...rest });
const totals = (records) => C.computeTotals(records, sourceIds);
const blank = () => S.state();
const storage = () => {
  const db = new Map();
  return { getItem: (k) => db.get(k) ?? null, setItem: (k, v) => db.set(k, v), removeItem: (k) => db.delete(k) };
};

test("paid beats possible in both orders, including zero placeholders", () => {
  const a = { missingmoney: claim("possible", "0", "x"), "il-icash": claim("received", "100", "X") };
  for (const data of [a, Object.fromEntries(Object.entries(a).reverse())]) {
    const t = C.computeTotals(data, Object.keys(data));
    assert.equal(t.buckets.received, 10000);
    assert.equal(t.buckets.potential, 0);
    assert.equal(t.duplicates.length, 1);
  }
});

test("two issuers can reuse an ID, ambiguous directory hits wait for review", () => {
  const records = { "il-icash": claim("received", "100", "123"), "mi-unclaimed": claim("received", "60", "123") };
  assert.equal(totals(records).buckets.received, 16000);
  records.missingmoney = claim("possible", "100", "123");
  assert.deepEqual(totals(records).ambiguous, ["missingmoney"]);
  assert.equal(totals(records).buckets.received, 16000);
  records.missingmoney.group = records["il-icash"].group = "same";
  assert.deepEqual(totals(records).ambiguous, []);
});

test("conflicting duplicates are flagged, then resolved explicitly", () => {
  const records = { "il-icash": claim("received", "10", "R"), "il-icash:b": claim("received", "20", "R") };
  assert.equal(totals(records).ambiguous.length, 2);
  records["il-icash:b"].separate = true;
  assert.equal(totals(records).buckets.received, 3000);
  assert.equal(totals(records).counts.searched, 1);
});

test("multiple payments and a correction reconcile exactly through encrypted restore", async () => {
  const payments = ["10.25", "2", "-1"].map((amount) => ({ amount, date: "2026-01-01", note: "receipt" }));
  const records = { "il-icash": claim("approved", "50", "a", { payments }), "il-icash:second": claim("received","12","b") };
  const back = await C.readBackup(await C.makeBackup(S.state(records), "test passphrase"), "test passphrase");
  assert.deepEqual(back.records, records);
  assert.deepEqual(totals(back.records).buckets, { potential: 0, filed: 0, received: 2325, approved: 3875 });
  payments.push({ amount: "100", note: "", date: "2026-01-01" });
  assert.throws(() => S.check(S.state(records), true));
});

test("ambiguous signs, unsafe cent values and aggregate overflow never look like valid money", () => {
  for (const input of ["--12", "(-2)", "-$-1", "9".repeat(400), "90071992547409.92"]) assert.ok(C.parseAmount(input).error);
  assert.equal(C.formatCents(C.parseAmount("90071992547409.91").cents), "$90,071,992,547,409.91");
  assert.equal(totals({ "il-icash": claim("received","90071992547409.91",""), "il-icash:b": claim("received",".01","") }).buckets.received, null);
});

test("nonconflicting tab edits merge and stale, overlapping or post-clear writes fail", () => {
  const db = storage(), base = S.read(db);
  const saved = S.commit(db, base, S.state({ "il-icash": claim("possible", "1", "") })).next;
  assert.throws(() => S.commit(db, base, S.state({ "il-icash": claim("possible", "2", "") })), /Another tab/);
  const both = S.commit(db, base, S.state({}, { music: true })).next;
  assert.equal(both.data.records["il-icash"].amount, "1");
  assert.ok(both.data.profile.music);
  assert.throws(() => S.commit(db, saved, null, "clear"));
  S.commit(db, both, null, "clear");
  assert.throws(() => S.commit(db, both, both.data), /Another tab/);
  assert.deepEqual(S.read(db).data, blank());
});

test("old alias notes and large v3 fields survive upgrade", () => {
  const db = storage();
  db.setItem("found-money-track-v2", JSON.stringify({c0_1: {notes:"one"}, c3_0:{notes:"two"}}));
  assert.deepEqual(Object.values(S.read(db).data.records).map((r) => r.notes), ["one","two"]);
  const record = claim("possible","1","r".repeat(90),{ notes:"n".repeat(3000) });
  db.setItem("fyf-records-v3",JSON.stringify({rrb: record}));
  const initial = S.read(db);
  S.commit(db, initial, initial.data);
  assert.deepEqual(S.read(db).data.records.rrb, record);
});

test("malformed restores fail as a unit, including invalid payments", async () => {
  const shell = { format: C.BACKUP_FORMAT, version: 1, encrypted: false };
  for (const data of [null, [], {}, {records:{}}, {records:[],profile:{}}, S.state({rrb:{}}),
    S.state({ rrb: claim("received", "--12","A") }), S.state({ rrb:claim("approved", "2","", {payments:[{date:"2023-02-29",note:"",amount:"1"}]}) })])
    await assert.rejects(C.readBackup({...shell, data}));
  assert.throws(() => S.check(S.state({unknown: C.emptyClaim()})));
  await assert.rejects(C.readBackup({...shell, data:blank()}), /Empty backup/);
  await assert.rejects(C.readBackup({...shell, data:S.state({rrb:C.emptyClaim()})}), /Empty backup/);
  const legacy = S.state({rrb:claim("possible", "", "", {notes:"legitimate old note"})});
  assert.deepEqual(await C.readBackup({...shell, data:legacy}), legacy);
});

test("undo snapshot and failed writes leave tags and records together", () => {
  const db = storage(), old = S.commit(db, S.read(db), S.state({rrb:claim("possible", "50", "x")})).next;
  const next = S.state({}, { music: true });
  const fail = { ...db, setItem: () => { throw Error("disk full"); } };
  assert.throws(() => S.commit(fail, old, next, "restore"), /disk full/);
  assert.deepEqual(S.read(db), old);
  const restored = S.commit(db, old, next, "restore").next;
  assert.deepEqual(restored.previous, old.data);
  assert.deepEqual(S.commit(db, restored, null, "undo").next.data, old.data);
});

test("agency failures and invalid names are not negative matches", () => {
  const csv = F.LOCAL_SOURCES.find((s) => s.platform === "csv");
  for (const data of ["", "<html>error</html>", "Renamed,Amount\nExample,5", 'Name\n"open'])
    assert.throws(() => F.parseLocalResponse(csv, data));
  assert.throws(() => F.parseLocalResponse(F.LOCAL_SOURCES[0], [{ other: "a" }]));
  assert.deepEqual(F.parseLocalResponse(F.LOCAL_SOURCES[0], []).rows, []);
  assert.equal(F.matchLocal(csv, { Name:"GARCIA" }, {last:"García"}),true);
  assert.equal(F.matchLocal(csv, { Name:"O’Brien" }, {last:"Obrien"}),true);
  assert.equal(L.searchEmployer([["1","Bright Moon",""]],"bright bright").length,0);
  assert.equal(L.describeBankCase({type:"P&A"}).check,true);
});

test("calendar and shape errors do not pass parsers", () => {
  assert.equal(F.toDate("2024-02-29"), "2024-02-29");
  assert.equal(F.toDate("2023-02-29"), "");
  assert.equal(L.parseFdicDate("02/30/2020"), "");
  const item = {case_id:"1", legal_name:"Test", st_cd:"IL", bw_atp_amt:"10", findings_end_date:"2020-13-42"};
  assert.equal(L.buildWhdShards([item]).IL[0][6], "");
  assert.throws(() => L.parseShard({format:"fyf-whd-shard", version:1, columns:L.WHD_COLUMNS, rows:[[]]}));
});

const file = (s) => new Blob([s]);
test("property matching supports multiple names, quoted fields and order variants", async () => {
  const result = await scan({mode:"property",query:"Alex Rivera\nMina García",file:file('OWNER_NAME,PROPERTY_ID,HOLDER_NAME\r\n"RIVERA, ALEX",0011,"A ""Company"""\r\nGarcia Mina,0012,B\nGarcia Maria,0013,C')});
  assert.equal(result.total,2);
  assert.equal(result.results[0].reference,"0011");
  assert.match(result.results[0].detail,/A "Company"/);
});

test("retirement reports match sponsor or plan name without inferring benefits", async () => {
  const result = await scan({mode:"plan",query:"Acme\nMoon",file:file("SPONSOR_DFE_NAME,PLAN_NAME\nACME INC,Staff\nBlue,Moon Plan\nBlue,Sun Plan")});
  assert.equal(result.total,2);
  await assert.rejects(scan({mode:"plan",query:"Acme",file:file("bad\n1")}));
});

test("recordings, compositions and statement identifiers never cross", async () => {
  const work = {mode:"work",catalog:file("ISWC,Title\nT-123.456.789-0,One\nT1234567891,Two"),file:file("ISWC\nT1234567890\nT1234567890")};
  const result = await scan(work);
  assert.equal(result.matched,1);
  assert.equal(result.results[0].name,"Two");
  await assert.rejects(scan({...work, file:file("ISRC\nUSABC2200001")}));
  const tracks = await scan({mode:"recording",catalog:file("ISRC\nUS-ABC-22-00001"),file:file("Recording ISRC\nUSABC2200001")});
  assert.equal(tracks.matched,1);
  assert.equal((await scan({mode:"work",catalog:file("MLC Work ID\nAA1"),file:file("MLC Song Code\nAA2")})).total,1);
});

test("malformed input fails without returning a partial result", async () => {
  for (const text of ['Name\n"truncated','Name,Name\nA,B','Name\nSmith\nJones,extra','Name\n']) {
    await assert.rejects(scan({mode:"property",query:"Smith",file:file(text)}));
  }
});

test("UTF-8 characters, quotes, and CRLF can cross stream boundaries", async () => {
  const bytes = Buffer.from('Owner Name,Holder Name\r\n"García, Ana","Sample ""Firm"""\r\n');
  const file = {
    size: bytes.length,
    stream: () => new ReadableStream({
      start(controller) {
        for (const b of bytes) controller.enqueue(Uint8Array.of(b));
        controller.close();
      }
    })
  };
  const r = await scan({ mode: "property", query: "Ana Garcia", file });
  assert.equal(r.results[0].detail, 'Sample "Firm"');
  assert.equal(r.processed, 1);
});
