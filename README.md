# Find Your Funds

[![Tracker CI](https://github.com/DanielAPayne/FindYourFunds/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/DanielAPayne/FindYourFunds/actions/workflows/ci.yml)

A free U.S. directory, discovery tool and personal claim tracker. Use the results to decide where to investigate. A name, employer, bank or catalog match does not establish ownership, eligibility or payment.

[Public site](https://danielapayne.github.io/FindYourFunds/) · [Household guide](docs/HOUSEHOLD_GUIDE.md) · [Roadmap](docs/ROADMAP.md) · [Product objectives](docs/SPEC.md) · [File formats and checks](docs/REVIEW.md)

## Using the app

Home lets you search the directory by state, agency or topic and see your payment totals. Choose a category for a focused search. Use **Directory** to browse sources, **My claims** to review tracked items, and **File checks** to compare local CSV files. Search results on Home point to sources. Check the relevant agency for individual records.

To launch from a phone, use **Add to Home Screen** in Safari or your browser’s install option where supported. Internet access is required. Tracking stays with the current browser and site. When moving between sites or devices, use **Back up** on the original site, then **Settings → Restore** on the destination. Review the preview before replacing any existing tracking.

## Find a lead

- **Back wages** searches Department of Labor enforcement cases on this device. Select a state and enter a former employer. Case totals cover workers collectively. Check [Workers Owed Wages](https://www.dol.gov/agencies/whd/wow) separately.
- **Failed banks** searches FDIC failure and assistance transactions. The state on the record can differ from the branch location. Try all states. Each result links to the official search, including uncertain deposit transfers.
- **Local funds** queries up to ten lists from nine governments. Sacramento County supplies two. Pick the places to search before submitting a name. Remote services may have limited, stale or incomplete records. An unavailable or truncated list is labeled separately.
- **Property, royalties and retirement files** runs on-device comparisons of your selected CSV files. Search owner or employer names, or compare a catalog against a royalty statement by identifier. Files are never automatically uploaded or added to Git. [See the examples](docs/REVIEW.md).
- **Directory** contains 67 entries across 26 categories. Tags highlight relevant sources. The cards link out to independent sites and some require sign-in. The card count describes directory coverage, not the number of automated searches.

## Track and reconcile

Use **Save for review** to create an unverified lead without adding a dollar amount. Search your saved records with **My saved claims** and the status filter. Record multiple claims from the same portal with **Add another claim**.

For a single payment, select Payment received. For installments, select Approved, enter the full award, and record dated payments against it. The ledger splits those payments from the remaining approved balance. Avoid entering the same payment again as a separate claim. To correct history, remove the latest payment or record a signed adjustment within the approved balance.

References are compared within the same source. A directory sighting from MissingMoney or NAUPA can also match one direct state record. When linked entries agree, the furthest stage counts once. Ties with conflicting amounts and ambiguous directory matches trigger a warning. Under **Resolve duplicates**, give sightings the same shared label to link them or select **Count separately** to distinguish unrelated claims. Review excluded items before relying on totals. Keep original agency receipts.

## Privacy and backups

No application account, analytics or third-party scripts. The tracker and tags use unencrypted browser storage shared by pages on the same origin. Do not enter SSNs, bank account numbers, identity documents or credentials. Closing a private session or clearing browser storage may erase records.

Municipal searches send a name fragment and optional first initial to selected providers, including services hosted on ArcGIS. Madison is searched locally after download. Wage searches request a state file. The employer, bank search and imported files are processed locally. External sites have their own privacy practices.

Back up before upgrading. Close older tabs before editing in a new release. Version 0.8 reads prior tracker data, writes a single versioned snapshot on edit and accepts valid version 1 backups. The new backup format is version 2. Use a passphrase to encrypt the backup. Blank passphrases create readable files. Lost passphrases cannot be recovered. Preview a restore and confirm replacement. A local undo copy of the previous tracker remains until removed, restored, replaced again or cleared. **Clear all** removes tracking, tags, previous data and the undo copy. Downloaded files remain on your device.

Safe writes require HTTPS or localhost and a browser with Web Locks. A failed save or a conflicting edit is flagged. Keep a copy of unsaved entries before reloading. No account sync or device recovery is provided.

## Privacy case study · Keeping cleared records from coming back

A household clears its tracker in one tab. Another tab still has an older copy and saves a note. With a simple last-write-wins policy, that note could restore data the household intended to remove. This is a synthetic regression scenario.

**Decision.** Serialize writes with Web Locks and check the versioned snapshot before accepting edits. A lock alone would still let an outdated tab write after the clear finished. Independent edits can merge. Overlapping or stale edits require attention.

**Verification.** The unit suite checks merging, conflicts and writes after clearing. A separate [two-tab browser test](test/browser.py) clears one tab, edits the other and checks both the unsaved warning and the empty stored data. The CI result below covers the unit suite only.

**Limit.** Clearing the tracker cannot retract a downloaded backup. Storage on the device remains unencrypted, and a browser without the required locking support cannot safely save changes.

**[Verified CI run at a8f8850](https://github.com/DanielAPayne/FindYourFunds/actions/runs/50923413209/job/157197497020)** · 65 tests passed on Node 22 with no skips. The workflow also checked the tracker CSV and JavaScript syntax.

## Development and release

Use Node 22 and run commands at the project root. The deployed site uses static HTML and plain JavaScript, with no package install or bundler required.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
# In another terminal
npm test
npm run check:csv
```

Open http://127.0.0.1:8080/ in a current browser. Local file URLs do not support all features. The test command includes production data validation. The separate [Chromium suite](test/browser.py) exercises real browser behavior with synthetic records and mocked municipal responses. See [test instructions](docs/REVIEW.md#verification).

- Add a source in `src/registry.js` using a unique permanent ID. Run `npm run build:csv` to regenerate the blank tracker template. It contains no saved claims.
- Bump `package.json`, script query strings in `index.html` and the worker URL in `src/files.js` together.
- Check source availability with `npm run check-links` and `npm run check-local`. Automated checks cannot establish that a claim form works or a person qualifies.
- Bank and wage refreshes are scheduled monthly. The wage job requires a repository secret named `DOL_API_KEY` from the [DOL portal](https://dataportal.dol.gov/). A schedule does not guarantee a successful publication. Check [Actions](https://github.com/DanielAPayne/FindYourFunds/actions) and the dates on each dataset.

This is an information tool. Verification, submission and agency decisions stay with the user and the relevant program.
