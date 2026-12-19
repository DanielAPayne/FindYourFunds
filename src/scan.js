/* Run inside a dedicated worker. Never send files, names, or results over a
 * network. Keep one record in memory at a time, plus a bounded results list. */
(function (root) {
  "use strict";
  const MAX_RESULTS = 1000;
  const MAX_CATALOG = 100000;
  const normalize = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase()
    .replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const header = (s) => normalize(s).replace(/ /g, "");
  const key = (s) => s.toUpperCase().replace(/[\s.-]/g, "");
  const ids = {
    iswc: ["ISWC", "Work ISWC", "Musical Work ISWC"],
    mlc: ["MLC Work ID", "MLC Song Code", "MLC Work Code"],
    isrc: ["ISRC", "Recording ISRC", "Sound Recording ISRC"]
  };

  // Preserve quoted newlines and escaped quotes even at chunk boundaries.
  async function readCsv(file, configure, progress) {
    if (!file?.size) throw new Error("Choose a nonempty CSV file.");
    const reader = file.stream().getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let cols, accept, bytes = 0, count = 0, row = [], field = "", quoted = false, afterQuote = false;
    function finish() {
      row.push(field.trim());
      field = "";
      if (row.length === 1 && !row[0]) { row = []; return; }
      if (!cols) {
        cols = row.map(header);
        const seen = new Set();
        for (const col of cols.filter(Boolean)) {
          if (seen.has(col)) throw new Error("Repeated column. Use a unique header for each field.");
          seen.add(col);
        }
        accept = configure((...names) => {
          for (const name of names) {
            const i = cols.indexOf(header(name));
            if (i !== -1) return i;
          }
          return -1;
        });
      } else {
        if (row.length !== cols.length) throw new Error("Wrong column count in record " + (count + 1));
        accept(row);
        count++;
      }
      row = [];
    }
    try {
      for (;;) {
        const { value, done } = await reader.read();
        let text;
        try { text = decoder.decode(value, { stream: !done }); }
        catch { throw new Error("Save the CSV as UTF-8 and try again."); }
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (field.length > 1000000 || row.length > 5000) throw new Error("Unexpectedly large CSV field or record.");
          if (quoted) {
            if (ch === '"') { quoted = false; afterQuote = true; }
            else field += ch;
          } else if (ch === '"') {
            if (afterQuote) field += '"';
            else if (field) throw new Error("Invalid quote in CSV.");
            quoted = true;
            afterQuote = false;
          } else if (ch === "," || ch === "\n" || ch === "\r") {
            if (ch === ",") { row.push(field.trim()); field = ""; }
            else finish();
            afterQuote = false;
          } else if (afterQuote) {
            if (ch !== " " && ch !== "\t") throw new Error("Unexpected text after a quoted field.");
          } else field += ch;
        }
        if (done) break;
        bytes += value.length;
        progress(Math.floor(bytes / file.size * 100));
      }
      if (quoted) throw new Error("Truncated quoted field.");
      if (field || row.length) finish();
      if (!count) throw new Error("No data records in this CSV.");
      return count;
    } finally { await reader.cancel(); }
  }

  function nameMatcher(query) {
    const variants = [...new Set(query.split(/\r?\n/).map(normalize).filter(Boolean))];
    if (!variants.length || variants.length > 50 || variants.some((s) => s.length < 2 || s.length > 160))
      throw new Error("Enter 1–50 names, each with at least two letters or digits.");
    const needles = variants.map((s) => s.split(" "));
    return (s) => {
      const words = normalize(s).split(" ");
      return needles.some((tokens) => {
        const remaining = [...words];
        return tokens.every((t) => {
          const i = remaining.indexOf(t);
          if (i === -1) return false;
          remaining.splice(i, 1);
          return true;
        });
      });
    };
  }

  async function scan({ mode, file, query, catalog }, progress = () => {}) {
    let total = 0, skipped = 0, processed = 0, matched = 0;
    const results = [];
    function add(name, detail, reference = "") {
      total++;
      if (total <= MAX_RESULTS) results.push({ name, detail, reference });
    }
    if (mode === "property" || mode === "plan") {
      const match = nameMatcher(query);
      const plan = mode === "plan";
      processed = await readCsv(file, (col) => {
        const owner = col("Owner Name", "Payee Name", "Owner", "Name");
        const sponsor = col("Sponsor DFE Name", "Sponsor Name", "Employer", "SF Sponsor Name", "Plan Sponsor Name");
        const planName = col("Plan Name", "SF Plan Name", "Plan");
        const ref = col("Property ID", "Property Number", "Property Record ID", "Claim ID", "Reference");
        const holder = col("Holder Name", "Holder", "Reporting Company");
        const city = col("Owner City", "Owner City Name", "City");
        const year = col("Form Plan Year Begin Date", "SF Plan Year Begin Date", "Plan Year", "Year");
        if (plan ? sponsor < 0 && planName < 0 : owner < 0)
          throw new Error(plan ? "Expected a Sponsor DFE Name, Employer or Plan Name column." : "Expected an Owner Name column.");
        return (row) => {
          const fields = plan ? [row[sponsor], row[planName]].filter(Boolean) : [row[owner]].filter(Boolean);
          if (!fields.length) { skipped++; return; }
          if (!fields.some(match)) return;
          if (plan) add(fields.join(" · "), [row[year], "Verify plan type, employment dates and participation"].filter(Boolean).join(" · "));
          else add(fields[0], [row[city], row[holder], row[ref] && "Property " + row[ref]].filter(Boolean).join(" · "), row[ref]);
        };
      }, progress);
      if (skipped === processed) throw new Error("No usable names in the selected columns.");
    } else {
      if (!["work", "recording"].includes(mode)) throw new Error("Choose a comparison type.");
      const assets = new Map();
      let field;
      const identifier = (value) => {
        const normalized = key(value);
        if (field === "iswc") return /^T\d{10}$/.test(normalized) ? normalized : "";
        if (field === "isrc") return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(normalized) ? normalized : "";
        return /^[A-Z0-9]+$/.test(normalized) ? normalized : "";
      };
      await readCsv(catalog, (col) => {
        field = mode === "recording" ? "isrc" : col(...ids.iswc) >= 0 ? "iswc" : "mlc";
        const id = col(...ids[field]), title = col("Title", "Work Title", "Song Title", "Recording Title", "Track Title");
        if (id < 0) throw new Error("Missing catalog identifier. Use " + (mode === "work" ? "ISWC or MLC Work ID." : "ISRC."));
        return (row) => {
          const value = identifier(row[id]);
          if (!value) { skipped++; return; }
          if (!assets.has(value)) assets.set(value, { title: row[title] || value, seen: false });
          if (assets.size > MAX_CATALOG) throw new Error("Split the catalog into batches of 100,000 identifiers.");
        };
      }, (pct) => progress(pct, "catalog"));
      if (!assets.size) throw new Error("Catalog has no usable identifiers.");
      let valid = 0;
      processed = await readCsv(file, (col) => {
        const id = col(...ids[field]);
        if (id < 0) throw new Error("Statement must use the same column as the catalog (" + ids[field][0] + ").");
        return (row) => {
          const value = identifier(row[id]);
          if (!value) { skipped++; return; }
          valid++;
          if (assets.has(value)) assets.get(value).seen = true;
        };
      }, progress);
      if (!valid) throw new Error("Statement has no usable identifiers.");
      for (const [value, item] of assets) {
        if (item.seen) matched++;
        else add(item.title, ids[field][0] + " " + value + " · Absent from this statement. Check the period, rights and distributor.", value);
      }
    }
    return { results, total, processed, skipped, matched };
  }

  if (typeof module === "object" && module.exports) module.exports = { scan, readCsv };
  else root.onmessage = async (event) => {
    try {
      const report = await scan(event.data, (pct, stage) => root.postMessage({ pct, stage }));
      root.postMessage({ report });
    } catch (e) { root.postMessage({ error: e.message }); }
  };
})(typeof self !== "undefined" ? self : this);
