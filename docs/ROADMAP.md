# Roadmap

The governing document is [SPEC.md](SPEC.md). This file tracks where the work stands.

## Version 0.8 reliability and discovery update

Current behavior and limits are documented in the [README](../README.md) and [comparison and release guide](REVIEW.md). The milestone tables below describe the original plan and earlier releases.

| Workstream | Delivered behavior | Verification |
| --- | --- | --- |
| Storage | One revisioned snapshot, serialized merges, explicit conflicts, restore preview and undo | Two-tab and damaged-backup tests |
| Accounting | Multiple claims, shared or separate references, dated partial payments and exact cents | Order independence, overflow and correction tests |
| Publication | Staging, prior coverage checks and mandatory dataset validation | Short, empty, repeated and missing-file tests |
| Search | Latest request wins, CSV validation, local list selection, paging and agency links | Overlap and failure cases in Chromium |
| Additional discovery | Local property, plan, composition and recording comparisons | Synthetic CSV and worker tests |

This release does not complete the original recovery milestone. A user still needs to verify ownership and submit through an official channel. No payment has been verified by these tests.

## Phase 1: Stabilize the existing application

Exit criterion: a trustworthy directory and tracker with a passing test suite.
**Historical status.** First implemented in v0.3.0. The subsequent review identified issues addressed in v0.8.

### P0 (blocking)

| Item | Status | Notes |
|---|---|---|
| Remove Treasury Hunt instructions | Done | Ended Sept 30, 2025 (confirmed on TreasuryDirect). The savings-bond card now points to state programs and TreasuryDirect's lost-bond process. A registry test fails if it returns. |
| Replace Benefits.gov with USA.gov Benefit Finder | Done | Old Benefits.gov tracking migrates to the Benefit Finder card without overwriting real data. |
| Correct "government sources only" | Done | Every card shows who runs the site: Government, Official partner, Nonprofit, or Commercial. |
| Separate verified and unverified balances | Done | Four buckets: possible matches, claims filed, approved but unpaid, payments received. Amounts count only in their status's bucket. |
| Stable source identifiers | Done | Records are keyed by slug ids. v2 positional data (`c<group>_<index>`) migrates automatically and conservatively; nothing becomes "received". |
| Confirm and export before Reset | Done | "Clear all" opens an in-page confirmation with "Download a backup first". |
| Remove unsupported guarantees | Done | Free/safety/eligibility copy rewritten; fees for court, estate, and tax processes are disclosed. |

### P1 (needed for a reliable launch)

| Item | Status | Notes |
|---|---|---|
| Direct Illinois, Michigan, and other state searches | Done for IL, MI, CA | Other states via the NAUPA directory. More direct entries can be added to `src/registry.js`. |
| Source health and last-verified timestamps | Done | Each card shows its link-checked date. `npm run check-links` runs weekly in GitHub Actions and fails on definite breakage. Per-source owner and review interval are not yet tracked. |
| Search/status inconsistency | Done | One status field is the single source of truth; the separate checkbox is gone. |
| Currency parsing and totals | Done | Negatives, parentheses, commas, and cents are parsed into integer cents. Invalid input is flagged, not guessed. A reference number on two sources is counted once. |
| Distinguish eligibility from a possible match | Done | "May apply to you" replaces "For you"; copy states tags never decide eligibility. |
| Encrypted export/import | Done | AES-GCM with a PBKDF2-derived key. Authenticated sync needs a backend (Phase 2). |
| Remove dead filter logic, add tests | Done | 18 unit tests in `test/`, run in CI on every push and pull request. |

### P2

| Item | Status |
|---|---|
| Accessibility | Partial: labelled inputs, live regions for totals and errors, visible focus, reduced motion. A full audit (screen reader pass, contrast check in both themes) is still open. |
| Mobile forms | Done: verified at 375px with no horizontal scroll; ledger stops being sticky on phones. |
| Search and filtering | Done: text search across sources plus the tag filter. |
| Fonts and privacy disclosures | Done: system fonts only, so the page makes no third-party requests on load. |

## Decision: free public use, no stored personal data (Nov 16, 2026)

The goal is free public use. Rather than the spec's account-based backend (SPEC §7), which would
mean paying indefinitely to hold strangers' identity and financial records and carrying the
obligations in SPEC §10, the public service works like this:

- **No accounts and no server-side personal data.** Tracking stays in the visitor's browser.
- **Discovery runs in the browser** against official data that the project republishes as
  static files for wages and banks. Municipal searches send name fragments to selected providers. File comparisons run locally.
- **Keys stay out of the page.** Where a data provider requires an API key, a scheduled GitHub
  Action holds it as a repository secret and publishes the processed data with the site.
- **Hosting stays free** (GitHub Pages and Actions).

Sources whose data isn't published in a form we're allowed to reuse stay `ASSISTED`. The spec's
claim-preparation and account features would need a backend and are deferred until there is a
way to fund and govern one.

### Source research (Nov 16, 2026)

| Source | Finding | Classification |
|---|---|---|
| DOL Wage and Hour enforcement data | Every concluded case since FY2005 with employer, back wages, and workers owed. Public domain, updated quarterly, via DOL's Open Data API with a free key. | `BULK_DATA`, built |
| State unclaimed property | California publishes downloadable CSVs. Version 0.8 searches files selected by the user. Official state sites remain separate. | Local CSV and assisted verification |
| City and county unclaimed funds | Socrata catalog: 6 lists (Providence RI, Ramsey County MN, Marin County CA, Sonoma County CA, Roseville CA, Austin TX). ArcGIS search (Nov 16, 2026): 4 more (Sacramento County CA unclaimed funds and uncashed warrants, Raleigh NC, Madison WI as a CSV). Excluded: Greensboro NC (its public feed hides every payee name), Lake Forest CA and two unidentified accounts (unofficial copies of California's 2017 to 2024 state list), an unidentified `mcaogis` list (no owner, license, or description), Framingham MA (2019), a 2017 demo copy of Texas data, Nova Scotia, medical-examiner lists, Washington campaign surplus funds. data.gov's catalog API returned Not Found and OpenDataSoft had no matches. | `API` (Socrata, ArcGIS) and `BULK_DATA` (CSV), queried live |
| The MLC | Public Search API is in beta and requires an access application; governed by the Musical Works Database Terms of Use. | Pending your application |
| FDIC failed banks | Public, keyless API (api.fdic.gov), 4,120 failures and assistance transactions as of the December 7 snapshot since 1934, with how each was resolved. | `BULK_DATA`, built |

## Phase 2: Discovery foundation (in progress)

| Item | Status |
|---|---|
| Back-wage lead finder (DOL WHD) | Live since Nov 16, 2026: 208,500 cases with back wages from 370,964 DOL records. Monthly refresh; DOL rate-limits, so a full download takes about 30 minutes. |
| Failed-bank check (FDIC) | Built. Explains each resolution type in plain language and flags the ones where unclaimed money is plausible (payouts, insured-deposit transfers, insured-only assumptions). Monthly refresh, no key. |
| Data pipelines | `scripts/build-whd.mjs` and `scripts/build-fdic.mjs` with monthly workflows. Version 0.8 validates staged data and coverage against the prior snapshot before publishing. See the release guide for limits. |
| Guards against test data | Tests fail if published data looks like a sample fixture. |
| City and county lists | Built: 10 lists across Socrata, ArcGIS, and one published CSV. Queried live from the visitor's browser instead of republished: these lists name the people owed money and entries disappear once claimed, so copying them would keep names in git history permanently. The visitor's search goes to the government portals, and the page says so. Each list reports match, no match, couldn't search, or "too long to finish" (500-row cap). `scripts/check-local.mjs` runs weekly to catch renamed fields or stale lists. |
| The MLC | Live API access is unverified. Catalog and statement comparison is available with user-selected files. |

## Phase 3: Recovery workflows (not started)

Eligibility rules, document extraction, claim preparation, approvals, authorized submission,
status tracking.

## Phase 4: Monitoring and coverage (not started)

Scheduled source-aware searches, notifications, payment reconciliation, security hardening.
