# Checking records in version 0.8

## Local comparison

Open **Property, royalties & plans**. Pick the type first, then choose unzipped UTF-8 CSV files. Use a single header row with unique column names. Commas and quotes in a field require standard CSV quoting. A worker reads chunks, including quoted multiline fields. Clear files and results to cancel. Only **Save for review** stores a result. No file URLs, API credentials, agency accounts or public uploads are needed.

### Property records

The [California Controller](https://www.sco.ca.gov/upd_download_property_records.html) offers property files by amount range. For Illinois, Michigan and other states, use a list you are authorized to access. The state selector determines the verification destination. It does not log into or download records from the selected state. Adapt column headings when necessary.

```csv
Owner Name,Property ID,Holder Name,Owner City
"Rivera, Alex",00123,Example Company,Sample City
```

Enter a name or up to 50 variants, one per line. Full words match in any order. Diacritics, apostrophes and case are normalized. Search results retain ID text including leading zeroes. Compare names and prior addresses with the agency. The tracker never imports a property amount as a payment.

### Retirement plans

Download a [DOL Form 5500 dataset](https://www.dol.gov/agencies/ebsa/about-ebsa/our-activities/public-disclosure/foia/form-5500-datasets) and extract the main filing CSV. [DOL dataset guide](https://www.dol.gov/sites/dolgov/files/ebsa/pdf_files/form-5500-datasets-guide.pdf). Use the desired years and check sponsor names and former names. Full and short form column labels vary. If a file has incompatible columns, create a copy with just Employer, Plan Name and Year.

```csv
SPONSOR_DFE_NAME,PLAN_NAME,FORM_PLAN_YEAR_BEGIN_DATE
Example Company,Example Staff Savings Plan,2025-01-01
```

A sponsor or plan-name match identifies a filing to review. This can include non-retirement benefits. The service does not know who participated or whether an individual has a balance.

### Music

Export a [royalty statement](https://help.themlc.com/en/support/how-can-i-access-my-statement-in-the-portal) for a known usage period and a catalog for the same rights. See [ISWC and ISRC](https://pages.themlc.com/iswc-isrc-codes). Use one identifier family at a time. A label such as Title is optional.

| Mode | Identifier on both sides | What is compared |
| --- | --- | --- |
| Composition | ISWC, or MLC Work ID if ISWC is absent from the catalog | Musical works |
| Recording | ISRC | Sound recordings |

Example catalog

```csv
Title,ISWC
First Example,T1234567890
Second Example,T1234567891
```

Example statement

```csv
ISWC
T1234567890
```

The second work is flagged for review. Identifiers are normalized for case, spaces, hyphens and periods. Format checks are not registry validation. Repeated statement lines count once per catalog identifier. No money, splits or royalty rates are inferred. Check the correct territory, usage window, registration, ownership and reporting lag. Missing activity alone is not evidence of an unpaid royalty.

### Limits

- Each scan lists up to 1,000 results with an explicit count if capped. Music comparisons support up to 100,000 distinct catalog IDs. Split larger inputs.
- Empty or incompatible files fail visibly. Rows missing usable names or IDs contribute to a skipped count. Compare the correct source and period. No automated file check can detect every incomplete export.
- Local government services may cap responses. More results are available in groups of 25 when already returned. A provider cap is flagged as incomplete. The site does not infer a nationwide negative result.
- Backups can be made with or without a passphrase. Correct invalid amounts before exporting. Unfinished payment forms are drafts until Record payment is pressed.

## Release safeguards

The app reads published files and does not update government records. The builders stage outputs before promotion. The wage builder advances by actual rows received until the reported total or an empty page. Repeated IDs, changing totals and hitting the page limit fail the run. A provider can return fewer records than the row limit on a nonfinal page.

The review baseline sets conservative floors of 370,964 wage input rows, 208,500 retained cases across all 55 jurisdictions, and 4,120 FDIC transactions. The validator checks generation dates, layouts, identifiers, file sizes, coverage and example lookups. Refreshes compare retained wage IDs within each jurisdiction and bank event identities with the prior publication. Legitimate removals and corrections may stop a refresh. Compare the provider changes with the previous Git revision and review any intentional adjustment before changing a guard. A failed job leaves the previous published Git revision available.

Check `npm run check:data` separately or as part of `npm test`. For fixture work use disposable destinations outside `data`.

```sh
scratch=$(mktemp -d)
node scripts/build-whd.mjs --from-file test/fixtures/whd-sample.json --out "$scratch/whd"
node scripts/build-fdic.mjs --from-file test/fixtures/fdic-sample.json --out "$scratch/fdic.json"
```

## Verification

```sh
npm test
npm run check:csv
for f in src/*.js scripts/*.mjs test/*.js; do node --check "$f" || exit 1; done
```

For the separate browser test, use Python 3 with Playwright and Chromium. Set `BROWSER_BIN` to an installed Chromium executable if needed. Run from the repository root. The test server binds to loopback. A fresh context blocks remote requests and supplies municipal test data.

```sh
python3 -m venv /tmp/fyf-test-env
/tmp/fyf-test-env/bin/python -m pip install playwright
/tmp/fyf-test-env/bin/python -m playwright install chromium
/tmp/fyf-test-env/bin/python test/browser.py
```

Use synthetic data for QA. The tests do not file claims, query private accounts or verify payments.
