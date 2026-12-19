/*
 * Find Your Funds — core logic. Pure functions, no DOM, so they run in the
 * browser and under `node --test`.
 */
(function (root) {
  // One status per claim. It is the single source of truth for whether a
  // source has been searched and which ledger bucket an amount belongs to.
  const STATUSES = [
    { v: "todo",          label: "Not searched yet",              bucket: null,        searched: false },
    { v: "searched_none", label: "Searched: no match",            bucket: null,        searched: true },
    { v: "unavailable",   label: "Search couldn't be completed",  bucket: null,        searched: false, unavailable: true },
    { v: "possible",      label: "Possible match (unverified)",   bucket: "potential", searched: true },
    { v: "claim_filed",   label: "Claim filed",                   bucket: "filed",     searched: true },
    { v: "approved",      label: "Approved · track payments",        bucket: "approved",  searched: true },
    { v: "received",      label: "Payment received",              bucket: "received",  searched: true },
    { v: "rejected",      label: "Not mine, or claim denied",     bucket: null,        searched: true },
  ];
  const STATUS_BY = Object.fromEntries(STATUSES.map((s) => [s.v, s]));
  const BUCKETS = ["potential", "filed", "approved", "received"];

  function statusInfo(v) { return Object.hasOwn(STATUS_BY, v) ? STATUS_BY[v] : STATUS_BY.todo; }

  /*
   * Parse a user-typed dollar amount into integer cents.
   * Accepts "1234", "1,234.56", "$12", "-12.50", "$-12", "(12.50)".
   * Returns { cents, error }: cents is null for an empty field.
   */
  function parseAmount(input) {
    const s = String(input ?? "").trim();
    if (!s) return { cents: null, error: null };
    const invalid = { cents: null, error: "Enter one signed dollar amount, like 125.50." };
    if (s.length > 40) return invalid;
    const paren = s.startsWith("(") && s.endsWith(")");
    const match = (paren ? s.slice(1, -1).trim() : s).match(/^(-\$?|\$-?)?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?|\.\d{1,2})$/);
    if (!match || (paren && match[1]?.includes("-"))) return invalid;
    const [dollars, fraction = ""] = match[2].replace(/,/g, "").split(".");
    const cents = Number(dollars + fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(cents)) return { cents: null, error: "Amount is too large for exact cents." };
    return { cents: (paren || match[1]?.includes("-")) && cents ? -cents : cents, error: null };
  }

  function formatCents(cents) {
    if (!Number.isSafeInteger(cents)) return "Check amount";
    const abs = BigInt(Math.abs(cents));
    return (cents < 0 ? "-$" : "$") + (abs / 100n).toLocaleString("en-US") + "." + String(abs % 100n).padStart(2, "0");
  }

  function normRef(ref) { return String(ref || "").trim().toLowerCase().replace(/\s+/g, ""); }
  function sourceOf(key) { return key.split(":")[0]; }
  function emptyClaim() { return { status: "todo", amount: "", ref: "", notes: "" }; }

  // A payment belongs to an approved claim. A standalone "received" record
  // represents a single payment, including an imported v3 payment or correction.
  function balance(record) {
    const bucket = statusInfo(record.status).bucket;
    const { cents, error } = parseAmount(record.amount);
    const payments = record.payments || [];
    if (payments.length && (bucket !== "approved" || !cents || cents < 0))
      return { error: "Enter a positive approved total before adding payments." };
    if (!bucket || error || cents === null) return { error: bucket && error };
    let paid = 0;
    for (const payment of payments) {
      const value = parseAmount(payment.amount).cents;
      if (!value || !Number.isSafeInteger(paid + value) || paid + value < 0 || paid + value > cents)
        return { error: "Payments must stay between zero and the approved total. Check any corrections." };
      paid += value;
    }
    return { bucket, cents, paid };
  }

  // Key the initial claim by source for backwards compatibility. Extra claims
  // have stable source:UUID keys. The same reference at two issuers is independent.
  // A multi-state directory entry can shadow a state entry only if unambiguous.
  function computeTotals(records, sourceIds) {
    const sums = Object.fromEntries(BUCKETS.map((k) => [k, 0n]));
    const counts = { total: sourceIds.length, searched: 0, noMatch: 0, unavailable: 0, todo: 0 };
    const bySource = new Map(sourceIds.map((id) => [id, []]));
    const duplicates = [], invalid = [], candidates = [], ambiguous = [];
    const stateIds = new Set(["il-icash", "mi-unclaimed", "ca-claimit"]);
    const directories = new Set(["missingmoney", "naupa-directory"]);
    const issuers = new Map();
    for (const [key, record] of Object.entries(records || {})) {
      const id = sourceOf(key);
      if (!bySource.has(id)) continue;
      bySource.get(id).push(statusInfo(record.status));
      const value = balance(record);
      if (value.error) { invalid.push(key); continue; }
      if (!value.bucket) continue;
      const ref = normRef(record.ref), group = normRef(record.group);
      const auto = ref && !group && !record.separate;
      if (auto && stateIds.has(id)) {
        if (!issuers.has(ref)) issuers.set(ref, new Set());
        issuers.get(ref).add(id);
      }
      candidates.push({ key, id, ref, group, auto, ...value });
    }
    for (const statuses of bySource.values()) {
      if (statuses.some((s) => s.searched)) {
        counts.searched++;
        if (statuses.some((s) => s.v === "searched_none") && !statuses.some((s) => s.bucket)) counts.noMatch++;
      } else if (statuses.some((s) => s.unavailable)) counts.unavailable++;
      else counts.todo++;
    }
    const groups = new Map();
    for (const c of candidates) {
      let identity = ["claim", c.key];
      if (c.group) identity = ["linked", c.group];
      else if (c.auto) {
        let issuer = c.id;
        if (directories.has(c.id)) {
          const matches = issuers.get(c.ref);
          if (matches?.size > 1) { ambiguous.push(c.key); continue; }
          issuer = matches?.values().next().value || "directory";
        }
        identity = ["ref", issuer, c.ref];
      }
      const k = JSON.stringify(identity);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
    for (const group of groups.values()) {
      // Prefer a payment to a lead, and direct records to directories at
      // the same stage. Never use the order of cards as financial evidence.
      group.sort((a, b) => BUCKETS.indexOf(b.bucket) - BUCKETS.indexOf(a.bucket)
        || b.paid - a.paid || Number(directories.has(a.id)) - Number(directories.has(b.id))
        || a.key.localeCompare(b.key));
      const best = group[0];
      const conflict = group.some((x) => x.bucket === best.bucket && (x.cents !== best.cents || x.paid !== best.paid));
      for (const other of group.slice(1)) duplicates.push({ id: other.key, first: best.key, ref: other.ref, conflict });
      if (conflict) { ambiguous.push(...group.map((x) => x.key)); continue; }
      sums[best.bucket] += BigInt(best.cents - best.paid);
      sums.received += BigInt(best.paid);
    }
    const buckets = {};
    for (const k of BUCKETS) buckets[k] = Number.isSafeInteger(Number(sums[k])) ? Number(sums[k]) : null;
    return { buckets, counts, duplicates, invalid, ambiguous };
  }

  function isBlank(rec) {
    return !rec || ((rec.status || "todo") === "todo" && !rec.amount && !rec.notes && !rec.ref);
  }

  // v2 statuses -> v3. Mapped conservatively: nothing becomes "received".
  const LEGACY_STATUS = { todo: "todo", none: "searched_none", claiming: "possible", claimed: "claim_filed" };

  /*
   * Convert v2 tracking (keyed "c<group>_<index>") to v3 records keyed by id.
   * legacyMap maps old keys to ids; an alias never overwrites real data.
   */
  function migrateLegacy(oldTrack, legacyMap, aliasKeys) {
    const out = {};
    const aliases = new Set(aliasKeys || []);
    // Current keys first, so a retired alias can only fill a blank record.
    const entries = Object.entries(oldTrack || {})
      .sort((a, b) => Number(aliases.has(a[0])) - Number(aliases.has(b[0])));
    for (const [key, r] of entries) {
      const id = legacyMap[key];
      if (!id || !r || typeof r !== "object") continue;
      let status = LEGACY_STATUS[r.status] || "todo";
      if (status === "todo" && r.searched) status = "searched_none";
      const rec = { status, amount: String(r.amount || ""), notes: String(r.notes || ""), ref: "" };
      if (isBlank(rec)) continue;
      if (isBlank(out[id])) out[id] = rec;
      else if (rec.notes || rec.amount) out[id + ":legacy-" + key.replace("_", "-")] = rec;
    }
    return out;
  }

  function buildLegacyMap(sources, aliases) {
    const map = {};
    for (const s of sources) if (s.legacy) map[s.legacy] = s.id;
    for (const [k, id] of Object.entries(aliases || {})) if (!map[k]) map[k] = id;
    return map;
  }

  /* Profile tags suggest where to look. They never decide eligibility. */
  function mayApply(source, profile) {
    return !!(source.rel && source.rel.length && source.rel.some((t) => profile && profile[t]));
  }

  function matchesQuery(source, catTitle, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return true;
    return [source.name, source.what, source.host, catTitle].join(" ").toLowerCase().includes(q);
  }

  /* Drop unknown statuses and malformed entries from imported or stored data. */
  function sanitizeRecords(records) {
    const out = {};
    if (!records || typeof records !== "object") return out;
    for (const [id, r] of Object.entries(records)) {
      if (!r || typeof r !== "object") continue;
      out[id] = {
        status: Object.hasOwn(STATUS_BY, r.status) ? r.status : "todo",
        amount: typeof r.amount === "string" ? r.amount : "",
        ref: typeof r.ref === "string" ? r.ref : "",
        notes: typeof r.notes === "string" ? r.notes : "",
      };
    }
    return out;
  }

  function sanitizeProfile(p, tagIds) {
    const out = {};
    if (!p || typeof p !== "object") return out;
    for (const t of tagIds) if (p[t] === true) out[t] = true;
    return out;
  }

  const isMap = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  const validKey = (x) => /^[a-z0-9][a-z0-9-]*(?::[a-z0-9-]+)?$/.test(x) && !Object.hasOwn(Object.prototype, x);
  function validDate(date) {
    return typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date)
      && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  }
  // Storage may contain an unfinished amount while someone is typing. A
  // restore is stricter. Reject the whole import instead of dropping fields.
  function validateState(data, importing = false) {
    const fail = () => { throw new Error("Incomplete or invalid tracking data. Your current tracking has not been replaced."); };
    if (!isMap(data) || !isMap(data.records) || !isMap(data.profile)) fail();
    if (importing && !Object.values(data.profile).some(Boolean) && !Object.values(data.records).some((r) => !isBlank(r)))
      throw new Error("Empty backup. Use Clear all to remove tracking.");
    for (const [id, on] of Object.entries(data.profile)) if (!validKey(id) || typeof on !== "boolean") fail();
    for (const [key, r] of Object.entries(data.records)) {
      if (!validKey(key) || !isMap(r) || typeof r.status !== "string" || !Object.hasOwn(STATUS_BY, r.status)
          || !["amount", "notes", "ref"].every((field) => typeof r[field] === "string")
          || ("group" in r && typeof r.group !== "string") || ("separate" in r && typeof r.separate !== "boolean")
          || (r.separate && normRef(r.group)) || ("payments" in r && !Array.isArray(r.payments))) fail();
      for (const p of r.payments || []) {
        if (!isMap(p) || !validDate(p.date) || typeof p.note !== "string" || typeof p.amount !== "string" || !parseAmount(p.amount).cents) fail();
      }
      if (importing && (parseAmount(r.amount).error || balance(r).error)) fail();
    }
    return { records: data.records, profile: data.profile };
  }


  function validateRegistry(reg) {
    const errors = [];
    const catIds = new Set(reg.CATEGORIES.map((c) => c.id));
    const tagIds = new Set(reg.PROFILE_TAGS.map((t) => t.id));
    const ids = new Set();
    const legacy = new Set();
    for (const c of reg.CATEGORIES) {
      if (!["owed", "eligibility", "optional"].includes(c.kind)) errors.push(`category ${c.id}: bad kind`);
    }
    for (const s of reg.SOURCES) {
      if (!/^[a-z0-9-]+$/.test(s.id)) errors.push(`${s.id}: id must be lowercase slug`);
      if (ids.has(s.id)) errors.push(`${s.id}: duplicate id`);
      ids.add(s.id);
      if (!catIds.has(s.cat)) errors.push(`${s.id}: unknown category ${s.cat}`);
      if (!reg.TYPE_LABELS[s.type]) errors.push(`${s.id}: unknown type ${s.type}`);
      if (!reg.ACCESS_LABELS[s.access]) errors.push(`${s.id}: unknown access ${s.access}`);
      if (!/^https:\/\//.test(s.url)) errors.push(`${s.id}: url must be https`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s.checked)) errors.push(`${s.id}: checked must be YYYY-MM-DD`);
      for (const t of s.rel) if (!tagIds.has(t)) errors.push(`${s.id}: unknown tag ${t}`);
      if (s.legacy) {
        if (legacy.has(s.legacy)) errors.push(`${s.id}: duplicate legacy key ${s.legacy}`);
        legacy.add(s.legacy);
      }
      if (/treasury hunt/i.test(s.name)) errors.push(`${s.id}: Treasury Hunt was discontinued`);
      if (/benefits\.gov/i.test(s.url)) errors.push(`${s.id}: Benefits.gov was retired`);
    }
    for (const c of reg.CATEGORIES) {
      if (!reg.SOURCES.some((s) => s.cat === c.id)) errors.push(`category ${c.id}: has no sources`);
    }
    return errors;
  }

  // ---- Backups (optionally encrypted with a passphrase) ----
  const BACKUP_FORMAT = "findyourfunds-backup";
  const PBKDF2_ITERATIONS = 250000;

  function toB64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function fromB64(str) {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveKey(passphrase, salt, iterations) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  async function makeBackup(state, passphrase, now) {
    const exportedAt = (now || new Date()).toISOString();
    const payload = structuredClone(validateState(state, true));
    if (!passphrase) return { format: BACKUP_FORMAT, version: 2, encrypted: false, exportedAt, data: payload };
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key,
      new TextEncoder().encode(JSON.stringify(payload))));
    return { format: BACKUP_FORMAT, version: 2, encrypted: true, exportedAt,
      kdf: "PBKDF2-SHA256", iterations: PBKDF2_ITERATIONS, salt: toB64(salt), iv: toB64(iv), data: toB64(ct) };
  }

  async function readBackup(text, passphrase) {
    let obj;
    try { obj = typeof text === "string" ? JSON.parse(text) : text; } catch (e) { throw new Error("That isn't a Find Your Funds backup file."); }
    if (!obj || obj.format !== BACKUP_FORMAT || ![1, 2].includes(obj.version) || typeof obj.encrypted !== "boolean") throw new Error("That isn't a Find Your Funds backup file.");
    let payload = obj.data;
    if (obj.encrypted) {
      if (!passphrase) throw new Error("This backup is encrypted. Enter its passphrase.");
      try {
        if (obj.iterations !== PBKDF2_ITERATIONS || obj.kdf !== "PBKDF2-SHA256") throw new Error();
        const key = await deriveKey(passphrase, fromB64(obj.salt), obj.iterations);
        const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(obj.iv) }, key, fromB64(obj.data));
        payload = JSON.parse(new TextDecoder().decode(pt));
      } catch (e) {
        throw new Error("Wrong passphrase, or the backup is damaged.");
      }
    }
    return validateState(payload, true);
  }

  const api = {
    STATUSES, STATUS_BY, BUCKETS, statusInfo, parseAmount, formatCents, computeTotals,
    migrateLegacy, buildLegacyMap, mayApply, matchesQuery, sanitizeRecords, sanitizeProfile,
    sourceOf, balance, emptyClaim, validateState, validateRegistry, makeBackup, readBackup, BACKUP_FORMAT,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FYFCore = api;
})(typeof self !== "undefined" ? self : this);
