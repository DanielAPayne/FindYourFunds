/* Find Your Funds — page behavior. Depends on FYFRegistry and FYFCore. */
(function () {
  "use strict";
  const R = window.FYFRegistry;
  const C = window.FYFCore;


  const tagIds = R.PROFILE_TAGS.map((t) => t.id);
  const catById = Object.fromEntries(R.CATEGORIES.map((c) => [c.id, c]));
  const sourceIds = R.SOURCES.map((s) => s.id);
  const $ = (id) => document.getElementById(id);

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids) if (kid !== null && kid !== undefined) n.append(kid);
    return n;
  }

  // ---------- storage ----------
  // A draft stays editable and exportable even when persistent storage fails.
  const Store = window.FYFStore;
  let base = null, pending = 0, dirty = false, replacing = false;
  try { base = Store.read(localStorage); }
  catch { warn("Stored data could not be read. It has been left untouched. This tab cannot save changes."); }
  let { records, profile } = structuredClone(base?.data || Store.state());
  const draft = () => ({ records, profile });
  function warn(message) {
    $("storageWarn").hidden = false;
    $("storageProblem").textContent = message;
    $("saveStatus").textContent = message;
    $("saveStatus").className = "error";
  }
  if (!navigator.locks) warn("This browser lacks safe cross-tab saving. Use a current browser over HTTPS or export your edits.");
  if (base?.legacy) {
    $("migrateNote").textContent = "Earlier tracking loaded. Check your claims and keep a backup before editing. Retired sources remain in your backup.";
    $("migrateNote").hidden = false;
  }
  $("undoTools").hidden = !base?.previous;
  function rec(key) { return records[key] ??= C.emptyClaim(); }
  function syncRemote(next) {
    const changes = new Set();
    for (const key of new Set([...Object.keys(records), ...Object.keys(next.records)])) {
      if (!Store.same(records[key], next.records[key])) changes.add(C.sourceOf(key));
    }
    records = structuredClone(next.records);
    profile = structuredClone(next.profile);
    for (const id of changes) if (cards[id]) renderClaims(id);
    chips.querySelectorAll(".chip").forEach((b, i) => b.setAttribute("aria-pressed", String(!!profile[tagIds[i]])));
    if (changes.size) updateTotals();
    applyView();
  }
  async function persist() {
    if (replacing) return false;
    dirty = true;
    if (!base || !navigator.locks) return false;
    pending++;
    $("saveStatus").textContent = "Saving…";
    try {
      return await navigator.locks.request(Store.KEY, () => {
        // Snapshot the latest edits inside the critical section. Nothing
        // asynchronous is allowed between the comparison and verified write.
        const { next, cleanupFailed } = Store.commit(localStorage, base, draft());
        base = next;
        dirty = false;
        if (!Store.same(next.data, draft())) syncRemote(next.data);
        $("storageWarn").hidden = true;
        $("saveStatus").className = "";
        $("saveStatus").textContent = "Saved on this device";
        if (cleanupFailed) warn("Saved, but earlier storage could not be removed. Check site storage.");
        return true;
      });
    } catch (e) {
      warn("Unsaved edits. " + e.message);
      return false;
    } finally { pending--; }
  }
  window.addEventListener("beforeunload", (e) => {
    if (dirty || pending) { e.preventDefault(); e.returnValue = ""; }
  });
  window.addEventListener("storage", (e) => {
    if ((e.key === Store.KEY || e.key === null) && !dirty) {
      warn("Tracking changed in another tab. Reload to see the latest version before continuing.");
    }
  });
  $("reloadTracking").onclick = () => location.reload();

  async function replaceState(mode, state, expected) {
    if (!base || !navigator.locks || dirty || pending || replacing)
      return setMsg("Resolve any unsaved edits before replacing tracking.", true);
    if (expected !== base) return setMsg("Tracking changed. Review the backup again.", true);
    replacing = true;
    document.querySelector(".wrap").inert = true;
    try {
      const result = await navigator.locks.request(Store.KEY, () => Store.commit(localStorage, base, state, mode));
      base = result.next;
      if (result.cleanupFailed) alert("Current tracking updated, but older storage could not be removed. Check site storage.");
      location.reload();
    } catch (e) {
      replacing = false;
      document.querySelector(".wrap").inert = false;
      setMsg("Could not complete the change. " + e.message, true);
    }
  }


  // ---------- profile chips ----------
  const chips = $("chips");
  R.PROFILE_TAGS.forEach((t) => {
    const b = el("button", { type: "button", class: "chip", "aria-pressed": profile[t.id] ? "true" : "false", text: t.label });
    b.addEventListener("click", () => {
      if (profile[t.id]) delete profile[t.id]; else profile[t.id] = true;
      b.setAttribute("aria-pressed", profile[t.id] ? "true" : "false");
      persist();
      applyView();
    });
    chips.append(b);
  });

  // ---------- source cards ----------
  const KINDS = [
    { id: "owed", title: "Money that may already be yours",
      sub: "Records held for their rightful owners. A search result is only a lead until the details match you." },
    { id: "eligibility", title: "Programs you may qualify for",
      sub: "Each program decides eligibility under its own rules. These links don't establish that you qualify." },
    { id: "optional", title: "Optional ways to earn",
      sub: "Not money you are owed. You earn these by doing something, so read the terms." },
  ];

  const cards = {};          // source ID -> card, claim container, badges and metadata
  const sectionEls = [];     // {kindId, el, catEls:[{el, ids}]}
  const list = $("list");

  for (const kind of KINDS) {
    const kindEl = el("section", { class: "kind", "aria-labelledby": "k-" + kind.id },
      el("h2", { class: "kind-title", id: "k-" + kind.id, text: kind.title }),
      el("p", { class: "kind-sub", text: kind.sub }));
    const catEls = [];
    for (const cat of R.CATEGORIES.filter((c) => c.kind === kind.id)) {
      const srcs = R.SOURCES.filter((s) => s.cat === cat.id);
      const catEl = el("div", { class: "cat" },
        el("div", { class: "cat-head" }, el("h3", { text: cat.title }), el("span", { class: "tag", text: cat.tag })),
        el("p", { class: "cat-desc", text: cat.desc }));
      const grid = el("div", { class: "cards" });
      for (const s of srcs) grid.append(buildCard(s));
      catEl.append(grid);
      kindEl.append(catEl);
      catEls.push({ el: catEl, ids: srcs.map((s) => s.id) });
    }
    list.append(kindEl);
    sectionEls.push({ el: kindEl, catEls });
  }

  function buildCard(s) {
    const badges = el("div", { class: "badges" },
      el("span", { class: "badge type-" + s.type, text: R.TYPE_LABELS[s.type] }),
      s.free ? el("span", { class: "badge free", text: "Free to search" }) : null);
    const may = el("span", { class: "badge may", text: "May apply to you", hidden: true });
    badges.append(may);

    const link = el("a", { class: "src-link", href: s.url, target: "_blank", rel: "noopener noreferrer" },
      "Open " + s.host.split(",")[0]);
    link.insertAdjacentHTML("beforeend", ' <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7M8 7h9v9"/></svg><span class="sr-only"> (opens in a new tab)</span>');

    const meta = el("p", { class: "meta", text: `${R.ACCESS_LABELS[s.access]} · Link checked ${fmtDate(s.checked)}` });

    const entries = el("div");
    const add = el("button", { type: "button", class: "linkbtn add-claim", text: "+ Add another claim" });
    const card = el("article", { class: "card", "data-id": s.id },
      el("div", { class: "card-top" }, el("h4", { text: s.name }), badges),
      el("p", { class: "what", text: s.what }),
      el("div", { class: "card-links" }, link, meta), entries, add);
    cards[s.id] = { card, entries, may, source: s };
    add.onclick = () => {
      const key = s.id + ":" + crypto.randomUUID();
      rec(key);
      renderClaims(s.id);
      persist();
      $("st-" + key).focus();
    };
    renderClaims(s.id);
    return card;
  }

  function keysFor(id) {
    return [id, ...Object.keys(records).filter((k) => k.startsWith(id + ":"))];
  }
  function renderClaims(id) {
    const { card, entries } = cards[id];
    const keys = keysFor(id);
    card.dataset.status = records[id]?.status || "todo";
    entries.replaceChildren(...keys.map((key, i) => buildClaim(id, key, i, keys.length)));
  }

  function buildClaim(id, key, index, count) {
    const r = records[key] || C.emptyClaim();
    const field = (title, input, grow) => el("div", { class: "field" + (grow ? " grow" : "") },
      el("label", { for: input.id, text: title }), input);
    const input = (name, value, placeholder = "") => el("input", {
      id: name + "-" + key, value, placeholder, autocomplete: "off"
    });
    const sel = el("select", { id: "st-" + key });
    for (const st of C.STATUSES) sel.append(el("option", { value: st.v, text: st.label }));
    sel.value = r.status;
    const amt = input("amt", r.amount, "0.00");
    amt.className = "amt";
    amt.inputMode = "decimal";
    const ref = input("ref", r.ref, "Property ID or claim #");
    const notes = el("textarea", { id: "notes-" + key, rows: 2, autocomplete: "off", placeholder: "Dates, contacts, next step" });
    notes.value = r.notes;
    const group = input("group", r.group || "", "Optional shared label");
    const separate = input("separate", "");
    separate.type = "checkbox";
    separate.checked = !!r.separate;
    const grouping = el("details", { class: "resolution" },
      el("summary", { text: "Resolve duplicates" }),
      el("p", { class: "hint", text: "Use the same label on two sightings to count them once. For unrelated claims with the same reference, mark one as separate." }),
      field("Shared claim label", group),
      el("label", { class: "toggle" }, separate, " Count separately"));
    const problem = el("span", { id: amt.id + "-err", role: "alert", class: "field-err" });
    amt.setAttribute("aria-describedby", problem.id);
    const money = el("div", { class: "money" }, field("Amount ($)", amt), field("Reference", ref), grouping);
    const payments = el("div", { class: "payment" });
    const track = el("div", { class: "track", "data-claim": key }, field(count > 1 ? "Claim " + (index + 1) + " status" : "Status", sel),
      field("Notes", notes, true), money, problem, payments);
    function refresh() {
      const actual = records[key] || C.emptyClaim();
      money.hidden = !C.statusInfo(actual.status).bucket;
      grouping.hidden = money.hidden;
      separate.disabled = !!group.value.trim();
      group.disabled = separate.checked;
      payments.hidden = actual.status !== "approved";
      if (!index) cards[id].card.dataset.status = actual.status;
      const b = C.balance(actual);
      problem.textContent = b.error || "";
      problem.hidden = !b.error;
      amt.setAttribute("aria-invalid", String(!!b.error));
      if (!payments.hidden) renderPayments(actual, b);
      else payments.replaceChildren();
    }
    function changed(patch) {
      Object.assign(rec(key), patch);
      refresh();
      updateTotals();
      persist();
    }
    function renderPayments(actual, b) {
      const paid = actual.payments || [];
      sel.disabled = paid.length > 0;
      amt.readOnly = paid.length > 0;
      const heading = b.bucket ? "Paid " + C.formatCents(b.paid) + " · Outstanding " + C.formatCents(b.cents - b.paid)
        : "Enter the full approved amount to record partial payments.";
      payments.replaceChildren(el("p", { class: "hint", text: heading }));
      sel.querySelector('[value="approved"]').textContent = paid.length && b.paid === b.cents
        ? "Paid in full" : paid.length ? "Partially paid" : C.STATUS_BY.approved.label;
      if (paid.length) payments.append(el("p", { class: "hint", text: "Payments reduce the approved balance. Undo the latest payment to correct the history." }));
      paid.forEach((p, i) => {
        const line = el("div", { class: "row", text: [p.date, C.formatCents(C.parseAmount(p.amount).cents), p.note].filter(Boolean).join(" · ") });
        if (i === paid.length - 1) {
          const undo = el("button", { type: "button", class: "linkbtn", text: "Undo payment" });
          undo.onclick = () => {
            if (confirm("Remove this payment entry?")) changed({ payments: paid.slice(0, -1) });
          };
          line.append(undo);
        }
        payments.append(line);
      });
      if (!(b.cents > 0)) return;
      const date = input("date", "");
      date.type = "date";
      const now = new Date();
      date.value = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const amount = input("payment", "", "0.00"), note = input("memo", "", "Optional");
      amount.inputMode = "decimal";
      const add = el("button", { type: "button", class: "btn", text: "Record payment" });
      add.onclick = () => {
        const entry = { amount: amount.value, note: note.value, date: date.value };
        const list = [...paid, entry];
        const error = C.balance({ ...records[key], payments: list }).error;
        if (error || !date.value) {
          problem.textContent = error || "Choose a payment date.";
          problem.hidden = false;
          return;
        }
        changed({ payments: list });
      };
      payments.append(el("div", { class: "row" }, field("Paid on", date), field("Payment ($)", amount), field("Memo", note), add));
    }
    sel.onchange = () => changed({ status: sel.value });
    amt.oninput = () => changed({ amount: amt.value });
    ref.oninput = () => { rec(key).ref = ref.value; updateTotals(); persist(); };
    group.oninput = () => { rec(key).group = group.value; separate.disabled = !!group.value.trim(); updateTotals(); persist(); };
    separate.onchange = () => { rec(key).separate = separate.checked; group.disabled = separate.checked; updateTotals(); persist(); };
    notes.oninput = () => { rec(key).notes = notes.value; persist(); };
    if (index) {
      const remove = el("button", { type: "button", class: "linkbtn", text: "Remove claim " + (index + 1) });
      remove.onclick = () => {
        if (!confirm("Remove this claim and all its payments?")) return;
        delete records[key];
        renderClaims(id);
        persist();
        updateTotals();
      };
      track.append(remove);
    }
    refresh();
    return track;
  }


  function fmtDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  // ---------- filtering ----------
  const q = $("q");
  const only = $("only");
  const onlyLbl = $("onlyLbl");
  function applyView() {
    const active = Object.keys(profile).length > 0;
    only.disabled = !active;
    onlyLbl.classList.toggle("disabled", !active);
    if (!active) only.checked = false;
    $("clearProfile").hidden = !active;

    let mayCount = 0, visible = 0;
    for (const id of sourceIds) {
      const c = cards[id];
      const s = c.source;
      const may = C.mayApply(s, profile);
      if (may) mayCount++;
      c.may.hidden = !may;
      const tagged = s.rel && s.rel.length > 0;
      const filter = $("claimFilter").value;
      const matching = (!filter && screen !== "claims") || keysFor(id).some((k) => {
        const r = records[k];
        const saved = r && (r.status !== "todo" || r.notes || r.amount || r.ref);
        if (screen === "claims" && !saved) return false;
        return (!filter || filter === "saved" ? saved
          : filter === "received" && r?.payments?.length ? C.balance(r).paid > 0
          : filter === "approved" && r?.payments?.length ? C.balance(r).paid < C.balance(r).cents
          : (r?.status || "todo") === filter);
      });
      const words = q.value.trim().toLowerCase().split(/\s+/);
      const matches = words.every((word) => C.matchesQuery(s, catById[s.cat].title, word)
        || (screen === "claims" && keysFor(id).some((k) =>
          [records[k]?.ref, records[k]?.notes].some((field) => field?.toLowerCase().includes(word)))));
      const show = matching && (!catFilter.value || s.cat === catFilter.value) && matches && !(only.checked && tagged && !may);
      c.card.hidden = !show || visible >= pageSize;
      if (show) visible++;
    }
    for (const sec of sectionEls) {
      let any = false;
      for (const cat of sec.catEls) {
        const catVisible = cat.ids.some((id) => !cards[id].card.hidden);
        cat.el.hidden = !catVisible;
        any = any || catVisible;
      }
      sec.el.hidden = !any;
    }
    $("empty").hidden = visible > 0;
    $("emptyTitle").textContent = screen === "claims" && !q.value && !$("claimFilter").value && !catFilter.value
      ? "You have no saved claims yet" : "No sources match these filters";
    $("emptyHelp").textContent = screen === "claims" ? "Save a search result or update a source in the directory." : "Try a different topic or reset your filters.";
    $("loadMore").hidden = visible <= pageSize;
    $("loadMore").textContent = "Show more sources (" + Math.min(pageSize, visible) + " of " + visible + ")";
    $("resultCount").textContent = visible + (visible === 1 ? " source" : " sources");
    q.placeholder = screen === "claims" ? "Search claims, notes or references" : "Search sources by state, agency or topic";
    $("mayInfo").textContent = active ? `${mayCount} source${mayCount === 1 ? "" : "s"} tagged for your situation` : "";
  }
  // Keep search terms and file names out of URLs. Hash routes allow direct
  // links and Back navigation on static hosts, including repository subpaths.
  const routes = {
    home: ["Home", ""],
    directory: ["Source directory", "Search by topic or browse all sources. Each link opens a separate site."],
    claims: ["My claims", "Your saved leads, claim amounts and payment history on this device."],
    property: ["Unclaimed property", "Check every state where you have lived or worked."],
    royalties: ["Music royalties", "Review your works, recordings and registrations."],
    retirement: ["Retirement plans", "Check plan records from former employers."],
    wages: ["Unpaid wages", "Look up a past employer in federal enforcement records."],
    banks: ["Failed banks", "Find out what happened to a bank or savings institution."],
    local: ["City & county funds", "Look for uncashed checks and local refunds."],
    files: ["File checks", "Compare your own records privately in this browser."],
    help: ["Help", "Get started with searches, tracking and verification."],
    settings: ["Settings", "Transfer your tracking or add the app to your device."]
  };
  const fixed = { property: "state", royalties: "royalties", retirement: "retirement" };
  const modes = { property: "property", royalties: "work", retirement: "plan" };
  let screen = "home", pageSize = 8, submitted = null;
  const catFilter = $("categoryFilter");
  for (const cat of R.CATEGORIES) catFilter.append(el("option", { value: cat.id, text: cat.title }));
  for (const st of C.STATUSES) $("claimFilter").append(el("option", { value: st.v, text: st.label }));
  function filterChanged() { pageSize = 8; applyView(); }
  function resetFilters() {
    q.value = "";
    only.checked = false;
    catFilter.value = fixed[screen] || "";
    $("claimFilter").value = "";
    filterChanged();
  }
  function route() {
    const [target, detail] = location.hash.slice(1).split("/");
    screen = Object.hasOwn(routes, target) ? target : "home";
    const [name, hint] = routes[screen];
    updateTotals();
    document.body.dataset.screen = screen;
    document.title = screen === "home" ? "Find Your Funds" : name + " · Find Your Funds";
    for (const node of document.querySelectorAll("[data-view]"))
      node.hidden = !node.dataset.view.split(" ").includes(screen);
    const nav = fixed[screen] ? "directory" : screen;
    for (const a of document.querySelectorAll(".topbar a:not(.brand)")) {
      if (a.hash === "#" + nav) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    $("pageName").textContent = name;
    $("pageHint").textContent = hint;
    $("screenHead").hidden = screen === "home";
    $("startClaim").hidden = screen !== "claims";
    $("relatedTools").hidden = !fixed[screen];
    $("compare").href = "#files/" + (modes[screen] || "property");
    $("customize").hidden = screen !== "directory";
    catFilter.hidden = !!fixed[screen];
    document.querySelector(".rail").hidden = screen !== "claims";
    $("claimFilter").querySelector('[value="saved"]').hidden = screen === "claims";
    if (screen === "files" && ["property", "work", "recording", "plan"].includes(detail)
        && $("fileMode").value !== detail) {
      $("fileMode").value = detail;
      $("fileMode").dispatchEvent(new Event("change"));
    }
    if (screen === "settings" && detail === "restore" && $("restorePanel").hidden) openPanel("restorePanel");
    if (screen !== "settings") {
      for (const id of panels) $(id).hidden = true;
      for (const id of ["backupPass", "backupText", "clearPass", "restorePass", "restoreText", "restoreFile"]) $(id).value = "";
      $("backupText").hidden = true;
      invalidatePreview();
    }
    resetFilters();
    if (screen === "directory") {
      if (detail && Object.hasOwn(catById, detail)) catFilter.value = detail;
      if (submitted !== null) q.value = submitted;
      filterChanged();
    }
    submitted = null;
    window.scrollTo(0, 0);
    $("content").focus({ preventScroll: true });
  }
  $("homeSearch").onsubmit = (event) => {
    event.preventDefault();
    submitted = $("homeQuery").value.trim();
    location.hash = "directory";
  };
  $("resetFilters").onclick = resetFilters;
  $("claimFilter").onchange = catFilter.onchange = filterChanged;
  $("loadMore").onclick = () => { pageSize += 8; applyView(); };
  q.addEventListener("input", filterChanged);
  only.addEventListener("change", filterChanged);
  window.addEventListener("hashchange", route);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    $("install").hidden = false;
    $("install").onclick = async () => {
      $("install").hidden = true;
      await event.prompt();
    };
  });
  $("clearProfile").addEventListener("click", () => {
    profile = {};
    persist();
    chips.querySelectorAll(".chip").forEach((b) => b.setAttribute("aria-pressed", "false"));
    applyView();
  });

  // ---------- totals ----------
  function updateTotals() {
    const t = C.computeTotals(records, sourceIds);
    for (const b of C.BUCKETS) $("t-" + b).textContent = C.formatCents(t.buckets[b]);
    $("summaryReceived").textContent = C.formatCents(t.buckets.received);
    $("summaryPossible").textContent = C.formatCents(t.buckets.potential);
    $("summaryFiled").textContent = C.formatCents(t.buckets.filed);
    $("summaryApproved").textContent = C.formatCents(t.buckets.approved);
    const c = t.counts;
    $("coverage").textContent = `${c.searched} of ${c.total} sources marked searched` +
      (c.noMatch ? ` · ${c.noMatch} no match` : "") +
      (c.unavailable ? ` · ${c.unavailable} couldn't be completed` : "");
    $("fill").style.width = (c.total ? (c.searched / c.total) * 100 : 0) + "%";
    const warn = [];
    if (t.invalid.length) warn.push(`${t.invalid.length} amount${t.invalid.length === 1 ? " isn't" : "s aren't"} a valid number and ${t.invalid.length === 1 ? "is" : "are"} left out.`);
    const identify = (key) => {
      const id = C.sourceOf(key);
      return cards[id].source.name + " #" + (keysFor(id).indexOf(key) + 1);
    };
    for (const d of t.duplicates) {
      warn.push(identify(d.first) + " and " + identify(d.id) + (d.conflict ? " disagree." : " share a claim. Counted once."));
    }
    if (t.ambiguous.length) warn.push("Totals exclude unresolved claims. Review " + t.ambiguous.map(identify).join(", ") + ".");
    if (t.duplicates.length || t.ambiguous.length) warn.push("Use Resolve duplicates on each card.");
    if (Object.values(t.buckets).includes(null)) warn.push("Total exceeds exact currency limits.");
    $("ledgerWarn").textContent = warn.join(" ");
    $("ledgerWarn").hidden = warn.length === 0;
    $("summaryWarning").hidden = warn.length === 0;
    $("reviewLedger").hidden = warn.length === 0 || screen === "claims";
  }

  // ---------- backup / restore / clear ----------
  const panels = ["backupPanel", "restorePanel", "clearPanel"];
  function openPanel(id) {
    for (const p of panels) $(p).hidden = p !== id ? true : !$(p).hidden;
    invalidatePreview();
    setMsg("");
    const opened = $(id);
    if (!opened.hidden) { const f = opened.querySelector("input, textarea, button"); if (f) f.focus(); }
  }
  $("openBackup").addEventListener("click", () => openPanel("backupPanel"));
  $("openRestore").addEventListener("click", () => openPanel("restorePanel"));
  $("openClear").addEventListener("click", () => openPanel("clearPanel"));
  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => { $(b.dataset.close).hidden = true; }));

  function setMsg(text, isError) {
    const m = $("toolMsg");
    m.textContent = text;
    m.classList.toggle("error", !!isError);
  }

  async function backupText(pass) {
    if (pending) throw new Error("Wait for saving to finish, then try again.");
    // If another tab updated the saved version, export its latest data.
    // A conflicted local draft can still be kept as a separate file.
    let snapshot = draft();
    if (base && !dirty && navigator.locks) {
      const live = await navigator.locks.request(Store.KEY, () => Store.read(localStorage));
      if (live.epoch !== base.epoch) throw new Error("Tracking was replaced. Reload before exporting.");
      snapshot = live.data;
    }
    const b = await C.makeBackup(snapshot, pass);
    return JSON.stringify(b, null, 2);
  }
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = el("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  function backupName() { return "find-your-funds-backup-" + new Date().toISOString().slice(0, 10) + ".json"; }

  async function doDownload(passInputId) {
    try {
      const pass = passInputId ? $(passInputId).value : "";
      download(backupName(), await backupText(pass));
      setMsg(pass ? "Encrypted backup downloaded. Keep the passphrase somewhere safe; it can't be recovered." : "Backup downloaded.");
      return true;
    } catch (e) { setMsg("Couldn't create the backup: " + e.message, true); return false; }
  }
  $("backupDownload").addEventListener("click", () => doDownload("backupPass"));
  $("backupCopy").addEventListener("click", async () => {
    let text;
    try { text = await backupText($("backupPass").value); }
    catch (e) { setMsg(e.message, true); return; }
    const out = $("backupText");
    out.value = text;
    out.hidden = false;
    try { await navigator.clipboard.writeText(text); setMsg("Backup copied. Paste it somewhere safe."); }
    catch (e) { out.select(); setMsg("Select the text below and copy it."); }
  });

  let preview = null, selection = 0;
  function invalidatePreview() {
    selection++;
    preview = null;
    $("confirmRestore").hidden = true;
    $("restoreSummary").textContent = "";
  }
  $("restoreFile").onchange = async (ev) => {
    invalidatePreview();
    const request = selection;
    const f = ev.target.files[0];
    $("restoreText").value = "";
    if (!f) return;
    try {
      const text = await f.text();
      if (request === selection) $("restoreText").value = text;
    } catch { setMsg("Cannot read file. Your tracking is unchanged.", true); }
  };
  $("restoreText").oninput = invalidatePreview;
  $("restorePass").oninput = invalidatePreview;
  $("restoreGo").onclick = async () => {
    invalidatePreview();
    const request = selection;
    const expected = base;
    try {
      const state = Store.check(await C.readBackup($("restoreText").value, $("restorePass").value), true);
      if (request !== selection) return;
      const count = Object.values(state.records).filter((r) => r.notes || r.amount || r.ref || r.status !== "todo").length;
      const tags = Object.values(state.profile).filter(Boolean).length;
      if (!count && !tags) throw new Error("This backup is empty. Use Clear all if you intend to delete tracking.");
      preview = { state, expected };
      $("restoreSummary").textContent = count + " entries and " + tags + " tags will replace your tracking. A local undo copy will remain until removed or replaced.";
      $("confirmRestore").hidden = false;
      setMsg("");
    } catch (e) { setMsg(e.message, true); }
  };
  $("confirmRestore").onclick = () => {
    if (preview) replaceState("restore", preview.state, preview.expected);
  };
  $("undoRestore").onclick = () => {
    if (confirm("Discard changes since restore and return to the previous tracking?")) replaceState("undo", null, base);
  };
  $("forgetUndo").onclick = () => {
    if (confirm("Delete the local undo copy?")) replaceState("forget", null, base);
  };
  $("clearBackupFirst").onclick = () => doDownload("clearPass");
  $("clearGo").onclick = () => replaceState("clear", null, base);

  // ---------- back-wage lead finder ----------
  const Lx = window.FYFLeads;
  const WOW_URL = "https://www.dol.gov/agencies/whd/wow";
  let wageRequest = 0, bankRequest = 0, localRequest = 0;
  function pageResults(list, items, render) {
    let pos = 0;
    const more = el("button", { type: "button", class: "btn" });
    const tail = el("li", null, more);
    function next() {
      tail.remove();
      const end = Math.min(items.length, pos + 25);
      while (pos < end) list.append(render(items[pos++]));
      if (pos < items.length) {
        more.textContent = `Show more (${pos} of ${items.length})`;
        list.append(tail);
      }
    }
    more.onclick = next;
    next();
  }
  const shardCache = {};
  let whdIndex = null;

  function wageStatus(text, isError) {
    const s = $("wageStatus");
    s.textContent = text;
    s.classList.toggle("error", !!isError);
  }
  function fmtMB(bytes) { return bytes > 1e6 ? (bytes / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1e3)) + " KB"; }

  async function initWages() {
    const form = $("wageForm");
    try {
      const res = await fetch("data/whd/index.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("missing");
      const idx = await res.json();
      if (!idx || idx.format !== "fyf-whd-index" || idx.version !== 1) throw new Error("bad");
      if (!idx.generated || !idx.total_cases || !Lx.US_STATES.every((st) =>
        idx.states[st]?.file === st + ".json" && idx.states[st].cases > 0)
        || Object.values(idx.states).reduce((n, entry) => n + entry.cases, 0) !== idx.total_cases)
        throw new Error("Incomplete index");
      whdIndex = idx;
    } catch (e) {
      form.querySelectorAll("input, select, button").forEach((n) => { n.disabled = true; });
      wageStatus("The wage index could not be verified. Check Workers Owed Wages directly.");
      return;
    }
    const sel = $("wageState");
    sel.append(el("option", { value: "", text: "Choose a state" }));
    for (const st of Object.keys(whdIndex.states).sort()) sel.append(el("option", { value: st, text: st }));
    $("wageSource").textContent = `Source: U.S. Department of Labor, Wage and Hour Division enforcement data. ` +
      `${whdIndex.total_cases.toLocaleString("en-US")} cases with back wages, updated ${fmtDate(whdIndex.generated.slice(0, 10))}.`;
  }

  async function loadShard(st) {
    if (shardCache[st]) return shardCache[st];
    const info = whdIndex.states[st];
    if (!info) throw new Error("no data for that state");
    wageStatus(`Loading ${st} records (${fmtMB(info.bytes)})…`);
    const res = await fetch("data/whd/" + info.file, { cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength !== info.bytes) throw new Error("incomplete state file");
    const shard = Lx.parseShard(JSON.parse(new TextDecoder().decode(bytes)));
    if (shard.state !== st || shard.rows.length !== info.cases || shard.generated !== whdIndex.generated)
      throw new Error("state index changed, please reload");
    return (shardCache[st] = shard);
  }

  async function saveLead(button, id, line, ref = "") {
    button.disabled = true;
    const existing = keysFor(id).find((k) => records[k]?.notes === line);
    if (!existing) {
      const first = records[id];
      const key = !first || Store.same(first, C.emptyClaim()) ? id : id + ":" + crypto.randomUUID();
      records[key] = { ...C.emptyClaim(), notes: line, ref, status: "possible" };
      renderClaims(id);
      updateTotals();
    }
    applyView();
    const saved = await persist();
    button.textContent = saved ? (existing ? "Already tracked" : "Saved as a possible match") : "Unsaved · retry";
    button.disabled = saved;
  }

  function renderCase(c, st) {
    const name = c.trade_name && c.trade_name.toLowerCase() !== c.legal_name.toLowerCase()
      ? `${c.trade_name} (${c.legal_name})` : (c.legal_name || c.trade_name);
    const period = c.start || c.end ? `Findings period ${c.start ? fmtDate(c.start) : "?"} to ${c.end ? fmtDate(c.end) : "?"}` : "Findings period not listed";
    const owed = `DOL found ${C.formatCents(c.back_wages_cents)} in back wages owed` +
      (c.employees ? ` to ${c.employees.toLocaleString("en-US")} worker${c.employees === 1 ? "" : "s"}` : "");
    const save = el("button", { class: "btn", type: "button", text: "Save for review" });
    save.onclick = () => saveLead(save, "dol-wow",
      `DOL case ${c.case_id}: ${c.trade_name || c.legal_name}, ${c.city} ${st}, ${c.start || "?"} to ${c.end || "?"}`);
    const wow = el("a", { class: "btn", href: WOW_URL, target: "_blank", rel: "noopener noreferrer", text: "Check Workers Owed Wages" });
    return el("li", null,
      el("h3", { text: name }),
      el("p", { text: [c.city, st, c.zip].filter(Boolean).join(", ").replace(`, ${st}, `, `, ${st} `) + ` · Case ${c.case_id}` }),
      el("p", { text: period }),
      el("p", { class: "amount", text: owed }),
      el("div", { class: "actions" }, wow, save));
  }

  $("wageForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const request = ++wageRequest;
    const city = $("wageCity").value;
    const employer = $("wageEmployer").value.trim();
    const st = $("wageState").value;
    const list = $("wageResults");
    list.replaceChildren();
    if (Lx.normalizeEmployer(employer).length < 2 || (city.trim() && !Lx.normalizeEmployer(city))) { wageStatus("Enter at least two letters of the employer's name.", true); return; }
    if (!st) { wageStatus("Choose the state where you worked.", true); return; }
    let shard;
    try { shard = await loadShard(st); }
    catch (e) { if (request !== wageRequest) return; wageStatus(`The search couldn't be completed (${e.message}). This isn't the same as finding nothing; try again later.`, true); return; }
    if (request !== wageRequest) return;
    const results = Lx.searchEmployer(shard.rows, employer, { city, limit: Infinity });
    if (!results.length) {
      wageStatus(`No Department of Labor back-wage cases found for "${employer}" in ${st}. Try the company's legal name or a shorter name. This only covers cases DOL investigated, so wages can still be owed without a record here.`);
      return;
    }
    wageStatus(`${results.length} case${results.length === 1 ? "" : "s"} found. A case shows what an employer owed some workers, not what you are owed. Compare the city and dates with your own job.`);
    pageResults(list, results, (c) => renderCase(c, st));
  });

  // ---------- failed-bank check ----------
  const FDIC_FUNDS_URL = "https://closedbanks.fdic.gov/funds/";
  let fdicPromise = null;

  function bankStatus(text, isError) {
    const s = $("bankStatus");
    s.textContent = text;
    s.classList.toggle("error", !!isError);
  }

  const bankSel = $("bankState");
  bankSel.append(el("option", { value: "", text: "Any state" }));
  for (const st of Lx.US_STATES) bankSel.append(el("option", { value: st, text: st }));

  // Loaded on the first search, not on page load (it's about 400 KB).
  function loadFdic() {
    if (!fdicPromise) {
      fdicPromise = fetch("data/fdic/failures.json", { cache: "no-cache" })
        .then((res) => { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); })
        .then((obj) => {
          const f = Lx.parseFdicFile(obj);
          if (f.status === "not_built" || !f.generated || !f.rows.length || f.rows.length !== f.source?.records_read - f.source?.dropped) { const e = new Error("not built"); e.notBuilt = true; throw e; }
          $("bankSource").textContent = `Source: FDIC BankFind failures list, ${f.rows.length.toLocaleString("en-US")} bank events since 1934, updated ${fmtDate(f.generated.slice(0, 10))}.`;
          return f;
        })
        .catch((e) => { fdicPromise = null; throw e; });
    }
    return fdicPromise;
  }


  function renderBank(c) {
    const d = Lx.describeBankCase(c);
    const assisted = Lx.FDIC_TYPES[c.type] && Lx.FDIC_TYPES[c.type].group === "assisted";
    const when = c.date ? `${assisted ? "FDIC action" : "Failed"} ${fmtDate(c.date)}` : (assisted ? "FDIC action, date not recorded" : "Failure date not recorded");
    const save = el("button", { class: "btn", type: "button", text: "Save for review" });
    save.onclick = () => saveLead(save, "fdic-unclaimed",
      `FDIC: ${c.name} (${c.city}, ${c.state}), ${c.date || "date unknown"} · ${d.label}`);
    const actions = el("div", { class: "actions" });
    actions.append(el("a", { class: "btn", href: FDIC_FUNDS_URL, target: "_blank", rel: "noopener noreferrer", text: "Search FDIC unclaimed funds" }));
    actions.append(save);
    return el("li", { class: d.check ? "lead" : null },
      el("h3", { text: Lx.titleCase(c.name) }),
      el("p", { text: `${Lx.titleCase(c.city)}, ${c.state} · ${when}` }),
      el("p", { class: "amount", text: d.label + (d.check ? " · worth checking" : "") }),
      el("p", { text: d.detail }),
      actions);
  }

  $("bankForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const request = ++bankRequest;
    const name = $("bankName").value.trim();
    const st = $("bankState").value;
    const list = $("bankResults");
    list.replaceChildren();
    if (Lx.normalizeEmployer(name).length < 2) { bankStatus("Enter at least two letters of the bank's name.", true); return; }
    bankStatus("Loading the FDIC list…");
    let f;
    try { f = await loadFdic(); }
    catch (e) {
      if (request !== bankRequest) return;
      if (e.notBuilt) bankStatus("This search isn't available yet. It turns on after the first download of FDIC data.");
      else bankStatus(`The search couldn't be completed (${e.message}). This isn't the same as finding nothing; try again later.`, true);
      return;
    }
    if (request !== bankRequest) return;
    const results = Lx.searchBanks(f.rows, name, { state: st, limit: Infinity });
    if (!results.length) {
      if (st) {
        const retry = el("button", { class: "btn", type: "button", text: "Try all states" });
        retry.onclick = () => { bankSel.value = ""; $("bankForm").requestSubmit(); };
        list.append(el("li", null, retry));
      }
      bankStatus(`No failed or FDIC-assisted bank matches "${name}"${st ? " in " + st : ""}. Banks that never failed aren't on this list. If an account there went unused, check your state's unclaimed property.`);
      return;
    }
    const leads = results.filter((c) => Lx.describeBankCase(c).check).length;
    bankStatus(`${results.length} matching bank${results.length === 1 ? "" : "s"}. ` +
      (leads ? `${leads} ${leads === 1 ? "was" : "were"} handled in a way where unclaimed money is possible.`
        : `${results.length === 1 ? "Its" : "Their"} accounts moved to another bank or continued, so unclaimed money is unlikely.`));
    pageResults(list, results, renderBank);
  });

  // ---------- city and county lists (queried live) ----------
  const Fx = window.FYFLocal;
  const choices = Fx.LOCAL_SOURCES.map((src) => {
    const check = el("input", { type: "checkbox", checked: true });
    const label = src.platform === "csv" ? "Local CSV, no name sent" : src.domain || new URL(src.layer).hostname;
    $("placeChoices").append(el("label", null, check, " " + sourceLabel(src) + " · " + label));
    return check;
  });
  function showSelected() {
    const n = choices.filter((box) => box.checked).length;
    $("localPlaces").textContent = n + " selected.";
  }
  $("chooseAll").onclick = () => { choices.forEach((c) => c.checked = true); showSelected(); };
  $("chooseNone").onclick = () => { choices.forEach((c) => c.checked = false); showSelected(); };
  $("placeChoices").onchange = showSelected;
  showSelected();

  function localStatus(text, isError) {
    const s = $("localStatus");
    s.textContent = text;
    s.classList.toggle("error", !!isError);
  }

  async function querySource(src, query) {
    const url = Fx.buildLocalUrl(src, query);
    const res = await fetch(url, { cache: "no-store", headers: { accept: src.platform === "csv" ? "text/csv" : "application/json" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const body = src.platform === "csv" ? await res.text() : await res.json();
    const { rows, truncated } = Fx.parseLocalResponse(src, body);
    const results = Fx.localResults(src, rows, query);
    results.truncated = truncated;
    return results;
  }
  function sourceLabel(src) { return `${src.place}, ${src.state}${src.list ? " (" + src.list + ")" : ""}`; }


  function renderLocalGroup(src, results) {
    const list = el("ol", { class: "wage-results" });
    pageResults(list, results, (r) => {
      const save = el("button", { class: "btn", type: "button", text: "Save for review" });
      save.onclick = () => saveLead(save, "local-funds",
        [sourceLabel(src), r.name, facts, r.ref ? "Reference " + r.ref : ""].filter(Boolean).join(" · "));
      const facts = [r.cents !== null ? C.formatCents(r.cents) : "Amount not published", r.date ? fmtDate(r.date) : "", r.location].filter(Boolean).join(" · ");
      const extra = r.extras.length ? el("p", { text: r.extras.map((e) => `${e.label}: ${e.value}`).join(" · ") }) : null;
      return el("li", null, el("h3", { text: r.name }), el("p", { class: "amount", text: facts }), extra,
        el("div", { class: "actions" }, el("a", { class: "btn", href: src.claimUrl, target: "_blank", rel: "noopener noreferrer", text: "How to claim" }), save));
    });
    return el("div", { class: "local-group" },
      el("h3", { text: sourceLabel(src) }),
      el("p", { class: "claim", text: `${src.what}. ${src.claim}` }),
      list);
  }

  $("localForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const request = ++localRequest;
    const selected = Fx.LOCAL_SOURCES.filter((src, i) => choices[i].checked);
    const query = { last: $("localLast").value, first: $("localFirst").value };
    const cov = $("localCoverage");
    const out = $("localResults");
    cov.replaceChildren();
    out.replaceChildren();
    if (!selected.length) return localStatus("Select at least one list.", true);
    if (!Fx.buildLocalUrl(Fx.LOCAL_SOURCES[0], query)) { localStatus("Enter at least two letters of a last name or business name.", true); return; }
    localStatus(`Searching ${selected.length} lists…`);
    const settled = await Promise.allSettled(selected.map((s) => querySource(s, query)));
    if (request !== localRequest) return;
    let hits = 0, failed = 0, people = 0, truncated = 0;
    settled.forEach((res, i) => {
      const src = selected[i];
      const label = sourceLabel(src);
      if (res.status === "rejected") {
        failed++;
        cov.append(el("li", { class: "fail", text: `${label}: couldn't search` }));
        return;
      }
      const n = res.value.length;
      if (res.value.truncated) truncated++;
      const cut = res.value.truncated ? " (incomplete response, narrow the name)" : "";
      cov.append(el("li", { class: n ? "hit" : (cut ? "fail" : null), text: `${label}: ${n ? n + " possible match" + (n === 1 ? "" : "es") : cut ? "no match yet" : "no match"}${cut}` }));
      if (n) { hits++; people += n; out.append(renderLocalGroup(src, res.value)); }
    });
    const searched = settled.length - failed;
    const cutNote = (truncated ? ` ${truncated} incomplete. Only the first provider page was checked. Narrow the name or check the agency.` : "")
      + (failed ? ` ${failed} could not be checked.` : "");
    if (people) localStatus(`${people} possible match${people === 1 ? "" : "es"} in ${hits} list${hits === 1 ? "" : "s"}. A matching name isn't proof it's yours; each government verifies identity before paying.${cutNote}`);
    else if (truncated) localStatus(`No match found yet.${cutNote}`, true);
    else if (searched) localStatus(`No match in the ${searched} list${searched === 1 ? "" : "s"} that could be searched.${failed ? " Some couldn't be reached, so try again later." : ""} These lists cover only these places; for anywhere else, use your state's unclaimed property search.`);
    else localStatus("None of the lists could be reached right now. That isn't the same as finding nothing; try again later.", true);
  });

  initWages();
  window.FYFFiles.mount({ el, $, pageResults, saveLead, sources: R.SOURCES });
  route();
  updateTotals();
})();
