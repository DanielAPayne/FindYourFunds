/* Local, user-initiated comparison. No automatic uploads or claims. */
window.FYFFiles = {
  mount({ el, $, pageResults, saveLead, sources }) {
    const mode = $("fileMode"), select = $("jurisdiction"), status = $("fileStatus");
    const files = $("recordsFile"), catalog = $("catalogFile"), query = $("fileQuery");
    const list = $("fileResults"), form = $("fileForm");
    const config = {
      property: ["Use Owner Name, with optional Property ID, Holder Name and Owner City. For other states use an authorized list with those headers. Verify each address and property ID.",
        "California property files", "https://www.sco.ca.gov/upd_download_property_records.html"],
      plan: ["Use Employer, Sponsor DFE Name or Plan Name. Form 5500 can include welfare plans. A filing does not establish eligibility.",
        "Department of Labor Form 5500 datasets", "https://www.dol.gov/agencies/ebsa/about-ebsa/our-activities/public-disclosure/foia/form-5500-datasets"],
      work: ["Use ISWC in both files or MLC Work ID in both if ISWC is absent from the catalog. Optional Title. Check one statement period at a time.",
        "MLC statement instructions", "https://help.themlc.com/en/support/how-can-i-access-my-statement-in-the-portal"],
      recording: ["Use ISRC in both files and optionally Title in your catalog. An absent recording may have no reportable use for that period.",
        "About recording identifiers", "https://pages.themlc.com/iswc-isrc-codes"]
    };
    let worker;
    function reset() {
      worker?.terminate();
      worker = null;
      $("scanFile").disabled = false;
      status.textContent = "";
      list.replaceChildren();
    }
    function configure() {
      reset();
      const [hint, label, url] = config[mode.value];
      const isMusic = mode.value === "work" || mode.value === "recording";
      $("catalogLabel").hidden = !isMusic;
      $("fileQueryLabel").hidden = isMusic;
      $("jurisdictionLabel").hidden = mode.value !== "property";
      catalog.required = isMusic;
      query.required = !isMusic;
      $("recordsLabel").textContent = isMusic ? "Royalty statement CSV" : "Records CSV";
      $("queryTitle").textContent = mode.value === "plan" ? "Employer or plan names, one per line" : "Owner names, one per line";
      $("fileHelp").replaceChildren(hint, " Unzip first. Use UTF-8 and comma separators. ",
        isMusic ? "Only missing identifiers are listed. " : "Each word must match a full word. Try former names too. ",
        el("a", { href: url, text: label, target: "_blank", rel: "noopener noreferrer" }));
      query.value = files.value = catalog.value = "";
    }
    configure();
    mode.onchange = configure;
    select.onchange = configure;
    files.onchange = catalog.onchange = query.oninput = reset;
    $("resetFile").onclick = configure;
    function error(message) {
      reset();
      status.className = "error";
      status.textContent = "Check incomplete. " + message;
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      reset();
      status.className = "";
      status.textContent = "Reading files locally…";
      $("scanFile").disabled = true;
      const type = mode.value;
      const id = { property: select.value, plan: "dol-lost-found", work: "mlc-search", recording: "soundexchange" }[type];
      const source = sources.find((s) => s.id === id);
      try {
        const task = worker = new Worker("src/scan.js?v=0.9.0");
        task.onerror = () => { if (worker === task) error("Could not open the local file reader."); };
        task.onmessage = ({ data }) => {
          if (worker !== task) return;
          if (data.error) return error(data.error);
          if (!data.report) {
            status.textContent = `Reading ${data.stage || "records"} locally · ${data.pct}%`;
            return;
          }
          reset();
          const { results, total, processed, skipped, matched } = data.report;
          const result = type === "plan" || type === "property" ? `${total} possible matches`
            : `${matched} catalog IDs present and ${total} absent`;
          status.textContent = `${processed.toLocaleString()} records read. ${result}. No ownership or payment verified.`
            + (skipped ? ` Incomplete coverage. Skipped ${skipped} missing or invalid names or identifiers across the inputs.` : "")
            + (total > results.length ? ` Showing only the first ${results.length}. Narrow the search or split the input.` : "");
          pageResults(list, results, (item) => {
            const save = el("button", { type: "button", class: "btn", text: "Save for review" });
            save.onclick = () => saveLead(save, id, [source.name, item.name, item.detail].filter(Boolean).join(" · "), item.reference);
            return el("li", null, el("h3", { text: item.name }), el("p", { text: item.detail }),
              el("div", { class: "actions" },
                el("a", { class: "btn", href: source.url, target: "_blank", rel: "noopener noreferrer", text: "Verify at " + source.host }), save));
          });
        };
        task.postMessage({ mode: type, query: query.value, file: files.files[0], catalog: catalog.files[0] });
      } catch (e) { error(e.message); }
    };
  }
};
