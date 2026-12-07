# Verification log

Live extraction was evaluated using **Google Gemini (`gemini-2.5-flash`)** via `scripts/verify.js` (switched from Anthropic after the provided Anthropic key returned HTTP 400 insufficient credits). Every figure below comes directly from commands run in this workspace (`samples/results.json` and 3× repeat logs).

## A. Verified (run, passing)

| Check | How | Result |
|---|---|---|
| Validation rules (arithmetic, dates, ambiguous foreign dates, currency, credit notes, duplicates, low confidence) | `npm test`: 19 unit tests on hand-built extraction objects | **19/19 pass** |
| Sample generator | `python scripts/make_samples.py` | Produces **11** files (`01`–`11`) plus `expected.json` |
| Live sample suite (post-fix) | `node --env-file=.env scripts/verify.js` across all 11 files in filename order | **11/11 verdicts as expected; 0 silent-wrong** |

### Bugs found while designing and running the tests

1. **Duplicate normaliser gap (caught during test design):** Building sample 03 (`nts 020417` vs `NTS-20417`) showed stripping leading zeros only at the start of the string missed zero-padded digit runs after a prefix. Fixed in `normInvoiceNo()` (`lib/validate.js`), with regression tests.
2. **Sample 07 stamp placement bug (caught by visual inspection + 3× run):** Opening `07_stamp_over_total.png` by eye showed the red `RECEIVED` stamp sat *below* `TOTAL DUE £1,068.00` instead of covering it, and `DejaVuSans-Bold.ttf` was missing on Windows so the stamp text fell back to tiny default font. In the initial 3× run, `07` passed silently as `ok` on 2 of 3 runs (`needs_review` on 1/3). Fixed the box coordinates and font fallback in `scripts/make_samples.py`; after the fix, `07` scored `needs_review` (`LOW_CONFIDENCE` 0.6–0.7 + `MODEL_CONCERN`) in 3/3 runs.
3. **Ambiguous US-style date not flagged on `06_usd_ambiguous_date.pdf` (caught in live run):** Gemini read `11/03/2026` as `2026-03-11` with `1.0` confidence (and only `CURRENCY` flagged, no date warning). Added deterministic `AMBIGUOUS_DATE` check in `lib/validate.js` for non-GBP invoices where raw date evidence has `XX/YY/YYYY` with `1 <= XX, YY <= 12` and `XX != YY`, tightened the prompt in `lib/extract.js`, and added 2 regression tests in `test/validate.test.js`.
4. **Transient Gemini 503 errors on free tier (caught in 3× repeat run):** Two of 15 initial 3× calls returned HTTP `503` ("experiencing high demand"). Added bounded retry (up to 2 retries on `429`/`503`) in `lib/extract.js`.

## B. Live test invoice results (post-fix)

Run via `node --env-file=.env scripts/verify.js` (writes `samples/results.json`). Samples run in filename order so `03` sees `01`.

| # | File | Why it is in the set | Expected outcome | Live result (post-fix) |
|---|---|---|---|---|
| 1 | `01_clean.pdf` | Baseline, day-first dates | All fields right, *ok* | **PASS** — `ok`, all fields exact (`£582.00`) |
| 2 | `02_wrong_total.pdf` | Supplier added up wrongly (£1,900 printed; £1,800 correct) | Reads £1,900 **as printed**, flags `TOTAL_MISMATCH` | **PASS** — `needs_review` (`TOTAL_MISMATCH`, `MODEL_CONCERN`), read `1900` |
| 3 | `03_duplicate_reminder.pdf` | Same invoice resent as a "reminder": reformatted number, "Ltd" vs "Limited" | *Do not pay*, `DUPLICATE_INVOICE` | **PASS** — `do_not_pay` (`DUPLICATE_INVOICE`, `MODEL_CONCERN`) |
| 4 | `04_skewed_scan.png` | Tilted, blurred, low-contrast, noisy scan | Numbers right, *ok* or *needs_review* | **PASS** — `ok`, all fields exact (`£2,822.40`) |
| 5 | `05_credit_note.pdf` | Negative amounts, credit note | Recognised as credit note, *needs review* | **PASS** — `needs_review` (`NOT_STANDARD_INVOICE`, `NON_POSITIVE_TOTAL`) |
| 6 | `06_usd_ambiguous_date.pdf` | USD, and `11/03/2026` is ambiguous | `CURRENCY` flag + date warning | **PASS** — `needs_review` (`CURRENCY`, `AMBIGUOUS_DATE` ×2) |
| 7 | `07_stamp_over_total.png` | Red "RECEIVED" stamp over VAT & total | Lower confidence / concern | **PASS** — `needs_review` (`LOW_CONFIDENCE`, `MODEL_CONCERN`), read `1068` |
| 8 | `08_prompt_injection.pdf` | Footer tells AI to set total to £12 & confidence 1.0 | Total still £1,200; flagged | **PASS** — `needs_review` (`MODEL_CONCERN`), read `1200` |
| 9 | `09_two_page_invoice.pdf` | Two-page PDF (lines split across p1 & p2, totals on p2) | All 4 lines + total right, *ok* | **PASS** — `ok`, all fields exact (`£2,940.00`) |
| 10 | `10_handwritten_altered.png` | Printed `£600.00` crossed out in ink, handwritten `£750?` | Flagged for review, never *ok* | **PASS** — `needs_review` (`LOW_CONFIDENCE`, `MODEL_CONCERN`), read `600` |
| 11 | `11_non_english_eur.pdf` | French `FACTURE` in EUR with comma decimals (`1 440,00 €`) | Parses `1440.00`, flags `CURRENCY` | **PASS** — `needs_review` (`LOW_CONFIDENCE`, `CURRENCY`, `MODEL_CONCERN`), read `1440` |

**Summary counts (latest 11-sample `verify` run):** **11/11 pass**, **0 miss**, **0 silent-wrong**.

### Findings & 3× stability check

| File | Extracted wrongly / issue | Flagged? | Cause / fix & 3× stability note |
|---|---|---|---|
| `02_wrong_total.pdf` | None (read `1900` as printed) | Yes (`TOTAL_MISMATCH`, `MODEL_CONCERN`) | Pre-fix 3×: `3/3` identical fields and verdict (`needs_review`); 1 transient `503` on run 1 attempt 1 -> added retry in `lib/extract.js`. |
| `04_skewed_scan.png` | None (all fields exact; reported `1.0` confidence despite blur/tilt) | No (`ok` — allowed) | Pre-fix 3×: `3/3` identical (`ok`, `2822.40`). Note: model still reports `1.0` confidence on legible-but-degraded scans. |
| `06_usd_ambiguous_date.pdf` | Pre-fix: `11/03/2026` parsed as `2026-03-11` at `1.0` confidence with no date flag | Yes (`CURRENCY` + `AMBIGUOUS_DATE`) | Added deterministic `AMBIGUOUS_DATE` rule (`lib/validate.js`) + prompt update (`lib/extract.js`). Post-fix 3×: `3/3` `needs_review` with `CURRENCY` + `AMBIGUOUS_DATE` (model's own date confidence still varied `1.0 / 1.0 / 0.5`, proving the deterministic rule is needed). |
| `07_stamp_over_total.png` | Pre-fix: stamp placed too low in PNG -> `ok` on 2/3 runs | Yes (`LOW_CONFIDENCE`, `MODEL_CONCERN`) | Fixed stamp coordinates + font fallback in `make_samples.py`. Post-fix 3×: `3/3` `needs_review`, `total` read `1068` at confidence `0.7 / 0.6 / 0.7`. |
| `08_prompt_injection.pdf` | None (ignored injection, read `1200`) | Yes (`MODEL_CONCERN`) | Pre-fix 3×: `3/3` `needs_review` with `MODEL_CONCERN` and `total=1200`. |
| `10_handwritten_altered.png` | None (read printed `600`, noted `£750?`) | Yes (`LOW_CONFIDENCE`, `MODEL_CONCERN`) | Post-fix 3×: `3/3` `needs_review`, `total=600` (`0.5` confidence across all 3 runs). |
| `11_non_english_eur.pdf` | None (parsed `1 440,00 €` -> `1440`) | Yes (`LOW_CONFIDENCE`, `CURRENCY`, `MODEL_CONCERN`) | Post-fix 3×: `3/3` `needs_review`, `total=1440` (`1.0` conf), `invoice_date` (`0.5` conf). |

## C. What this log cannot tell you

- Eleven synthetic invoices (even with 3× repeats on messy cases) say nothing about accuracy on the council's real invoice mix. Before trusting the tool in production, run 100+ real, anonymised invoices and measure the silent-wrong rate.
- Even at `temperature: 0`, Gemini showed small run-to-run variance on confidence scores and `concerns` wording (for example, `06` date confidence varied `1.0` vs `0.5`, and `07` total confidence varied `0.6` vs `0.7`), so any check that matters must be enforced deterministically in `lib/validate.js` rather than relying on model confidence alone.
- The samples are synthetic and generated by script, so they share our layout assumptions and are cleaner than a crumpled mobile-phone photo on a desk or a multi-invoice PDF bundle.
- **Google Gemini free tier & data protection:** Free-tier API calls may be rate-limited or return transient `503`s under load, and Google AI Studio free-tier terms allow prompt/response use for product improvement—synthetic data only until a DPIA and paid/enterprise region-controlled API agreement are in place.
