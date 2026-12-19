/* Serialize read/merge/write across same-origin tabs. One storage entry
 * contains the entire tracker, its revision and an optional restore undo. */
(function (root) {
  "use strict";
  const node = typeof module === "object" && module.exports;
  const C = node ? require("./core.js") : root.FYFCore;
  const R = node ? require("./registry.js") : root.FYFRegistry;
  const KEY = "fyf-state-v4";
  const OLD = ["fyf-records-v3", "found-money-profile-v1", "found-money-track-v2"];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const state = (records = {}, profile = {}) => ({ records, profile });
  const conflict = () => new Error("Another tab changed this claim or replaced tracking. Keep a backup of your edits, then reload to review the saved version.");

  function check(data, importing = false) {
    const safe = C.validateState(data, importing);
    const sources = new Set([...R.SOURCES.map((s) => s.id), ...R.RETIRED_IDS]);
    const tags = new Set(R.PROFILE_TAGS.map((t) => t.id));
    if (Object.keys(safe.records).some((key) => !sources.has(C.sourceOf(key))) ||
        Object.keys(safe.profile).some((id) => !tags.has(id)))
      throw new Error("Unrecognized source or tag. Keep the original file and check the app version.");
    return safe;
  }

  function read(storage) {
    const raw = storage.getItem(KEY);
    if (raw !== null) {
      const value = JSON.parse(raw);
      if (!Number.isSafeInteger(value.revision) || value.revision < 1 ||
          !Number.isSafeInteger(value.epoch) || value.epoch < 0 || value.epoch > value.revision)
        throw new Error("Cannot read the stored revision.");
      check(value.data);
      if (value.previous != null) check(value.previous);
      return value;
    }
    const [records, profile, legacy] = OLD.map((key) => {
      const value = storage.getItem(key);
      if (value === null) return null;
      const parsed = JSON.parse(value);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid earlier tracker.");
      return parsed;
    });
    const migrated = records ?? C.migrateLegacy(legacy, C.buildLegacyMap(R.SOURCES, R.LEGACY_ALIASES), Object.keys(R.LEGACY_ALIASES));
    return { revision: 0, epoch: 0, data: check(state(migrated, profile ?? {})), legacy: !!(records || profile || legacy) };
  }

  function merge(base, draft, latest) {
    if (base.epoch !== latest.epoch || base.revision > latest.revision) throw conflict();
    const next = structuredClone(latest.data);
    for (const part of ["records", "profile"]) {
      const before = base.data[part], now = draft[part], target = next[part];
      for (const k of new Set([...Object.keys(before), ...Object.keys(now)])) {
        if (same(before[k], now[k])) continue;
        if (!same(before[k], target[k]) && !same(now[k], target[k])) throw conflict();
        if (Object.hasOwn(now, k)) target[k] = structuredClone(now[k]);
        else delete target[k];
      }
    }
    return check(next);
  }

  function commit(storage, base, draft, mode = "edit") {
    const latest = read(storage);
    const replace = mode !== "edit";
    if (replace && (!same(base, latest) || !["restore", "undo", "clear", "forget"].includes(mode))) throw conflict();
    const data = mode === "restore" ? check(draft, true)
      : mode === "clear" ? state()
      : mode === "undo" ? check(latest.previous)
      : mode === "forget" ? latest.data : merge(base, draft, latest);
    const previous = mode === "restore" ? latest.data : replace ? null : latest.previous ?? null;
    const next = { revision: latest.revision + 1, epoch: latest.epoch + Number(replace), data, previous };
    const raw = JSON.stringify(next);
    storage.setItem(KEY, raw);
    if (storage.getItem(KEY) !== raw) throw new Error("Could not verify the write. Check storage before reloading.");
    // Old clients may still have these keys. Never consult them after the
    // single-key commit, including the empty tombstone left by a clear.
    let cleanupFailed = false;
    // During a v3 upgrade the v2 data may contain a note hidden by
    // the original alias migration. Retain that fallback until an explicit clear.
    for (const k of OLD) {
      if (k === OLD[2] && mode !== "clear") continue;
      try { if (storage.getItem(k) !== null) storage.removeItem(k); }
      catch { cleanupFailed = true; }
    }
    return { next, cleanupFailed };
  }
  const api = { KEY, read, merge, commit, check, state, same };
  if (node) module.exports = api;
  else root.FYFStore = api;
})(typeof self !== "undefined" ? self : this);
