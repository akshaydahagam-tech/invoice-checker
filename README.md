# Invoice Checker: Akshay Kumar

## The problem, in my words

A council accounts team gets hundreds of supplier invoices a week as PDFs and scans, and staff retype them into the payment system. Mistakes get through, and last month one invoice was paid twice.

The real job is not "extract text from PDFs". It is: **give a clerk a fast way to tell which invoices are safe to approve and which need a person to look**, and above all **never let the same invoice be paid twice**. A tool that reads accurately but cannot say how sure it is would just swap one kind of silent error for another. So I built around trust: show the evidence, say what is wrong in plain words, and keep a human in the approval step.

## Questions I asked (and the answers), and questions I'd still ask

I had no way to contact the council, so **no questions were answered**. Every question has an assumption written next to it in [`QUESTIONS_AND_ASSUMPTIONS.md`](QUESTIONS_AND_ASSUMPTIONS.md) (13 questions). The ones I would ask first:

1. What did last month's double payment actually look like: the same PDF, a reminder, or a re-keyed number?
2. Can the finance system export recent invoices? Without that, duplicates are only caught against invoices uploaded here.
3. May invoice content go to a third-party AI provider (DPIA, UK/EU data residency)?
4. Is there PO or goods-receipt matching today, and are there approval limits by value?
5. What share of invoices are scans or phone photos rather than digital PDFs?

## Assumptions I made

Full table in [`QUESTIONS_AND_ASSUMPTIONS.md`](QUESTIONS_AND_ASSUMPTIONS.md). The ones that shape the design:

- Wrongly paying costs far more than a clerk's extra minute, so **when unsure, flag**.
- GBP and UK day-first dates; anything else is flagged.
- One clerk role. **Nothing is auto-approved or auto-paid.** "Safe" only means "no problems found".
- Prototype on synthetic data. Real invoices need a data-protection review first.
- Duplicate history is only what was uploaded to this tool.

## What I built and how to run it

**Flow:** upload PDF or image → Google Gemini (`gemini-2.5-flash`) reads it into structured fields (each with a confidence and the text it came from) → plain code runs checks → the clerk sees one of three outcomes and the reasons → clerk approves or rejects.

| Outcome | Meaning |
|---|---|
| Looks safe to approve | All checks passed |
| Needs a human look | Highlighted fields and plain-English reasons |
| Do not pay: likely duplicate | Same file, or same supplier and invoice number |

**Checks (deterministic code, `lib/validate.js`):** line quantity × price, line items vs subtotal, subtotal + VAT vs total, missing or low-confidence critical fields, impossible/future/stale dates, due date before invoice date, non-GBP currency, ambiguous numeric `DD/MM` vs `MM/DD` dates on foreign-currency invoices, credit notes and other non-invoices, and three duplicate rules (same file hash; same supplier + normalised number; same supplier + same total + nearby date).

**Design choices**
- **The AI reads; code judges.** The model is told to copy values as printed and never to make the numbers add up. Mismatches are found by ordinary code, which is testable and explainable to an auditor.
- **Forced structured output** via Gemini `responseSchema`, with `temperature: 0` and bounded retries on transient `429`/`503` errors.
- **Document text is treated as data.** The prompt says to ignore instructions inside documents, and a test invoice tries a prompt injection.
- **Approving a flagged invoice needs a written note**, which is stored with a timestamp.
- Deliberately small: Node, Express, one HTML page, a JSON file. No framework or database to explain.

**Run locally** (Node 20+)

```bash
npm install
cp .env.example .env          # add GEMINI_API_KEY (or export it)
node --env-file=.env server.js # http://localhost:3000
```

Try the files in `samples/`. Upload `01_clean.pdf` first, then `03_duplicate_reminder.pdf` to see the duplicate block.

**Tests:** `npm test` (19 unit tests on the checks). **Live evaluation:** `node --env-file=.env scripts/verify.js` (or `GEMINI_API_KEY=... npm run verify`). **Regenerate samples:** `python scripts/make_samples.py` (needs `reportlab`, `pillow`, and `pymupdf` or `pdftoppm`).

**Deploy on free hosting (Render):** push to GitHub, create a Web Service or Blueprint from the repo (`render.yaml` is included), and set `GEMINI_API_KEY` and `APP_PASSWORD` (so a public demo is not an open proxy to your key). Free instances sleep when idle and have no persistent disk. **Live link:** https://invoice-checker-3uqf.onrender.com (protected by the demo password).

**Known limits**
- Storage is a JSON file: lost on free-tier restarts, no concurrent-write safety, no real audit log. Fine for a demo, not for production.
- Duplicate detection only sees invoices uploaded here.
- One invoice per file; multi-invoice PDFs are not split (though multi-page single invoices like `09_two_page_invoice.pdf` work).
- No login beyond a shared demo password, no roles, no value-based approval limits.
- No PO matching, no supplier master data, no bank-detail change detection (bank details are shown, not compared).
- Confidence values come from the model and are a guide, not a calibrated probability — even at `temperature: 0`, confidence scores varied between runs (e.g. `06` date confidence `1.0` vs `0.5`, `04` degraded scan rated `1.0`), so critical checks must remain deterministic in `lib/validate.js`.
- Free-tier Gemini API calls can experience occasional `503` demand spikes (mitigated with bounded retries) and free-tier terms allow prompt/response use for product improvement: synthetic data only until a DPIA and paid/enterprise region-controlled API agreement are in place.

## How I checked it works

Details and full per-sample breakdown in [`VERIFICATION_LOG.md`](VERIFICATION_LOG.md).

- **Unit tests & server checks:** 19/19 unit tests on `lib/validate.js` pass (`npm test`); local auth (`401`) and error paths (`400`, `404`), plus live Render tests (`01_clean.pdf` → `ok`, `03_duplicate_reminder.pdf` → `do_not_pay`, `04_skewed_scan.png` → `ok`, unauthenticated request → `401`) all passed.
- **Live evaluation (`samples/`):** 11/11 synthetic invoices passed `npm run verify` with **0 silent-wrong** results (0 wrong-data-marked-`ok`). Covers baseline (`01`), supplier math error (`02`), duplicate reminder (`03`), skewed noisy scan (`04`), credit note (`05`), USD + ambiguous date (`06`), stamp over total (`07`), prompt injection (`08`), two-page PDF (`09`), handwritten total alteration (`10`), and French EUR invoice with comma decimals (`11`).
- **3× stability checks:** Tested messy samples (`02`, `04`, `06`, `07`, `08`, `10`, `11`) three times each; all extracted numbers and final verdicts were consistent post-fix.
- **Real bugs caught & fixed:**
  1. `normInvoiceNo()` missed zero-padded digit runs after a prefix (`NTS-20417` vs `nts 020417`) — fixed with regression tests.
  2. Visual inspection + 3× runs caught a generator bug in `07_stamp_over_total.png` (stamp sat below the total, causing 2/3 `ok` misses) — fixed stamp placement and font fallback.
  3. Live run caught `06_usd_ambiguous_date.pdf` (`11/03/2026`) passing with `1.0` date confidence and no date warning — added deterministic `AMBIGUOUS_DATE` rule in `lib/validate.js` + prompt update + 2 regression tests.
  4. 3× repeat run hit transient Gemini `503` demand spikes — added bounded retries in `lib/extract.js`.

## How I used AI tools

An AI coding agent scaffolded the initial app, validation tests, and synthetic sample generator. I switched the runtime extractor from Anthropic to Google Gemini (`gemini-2.5-flash` via REST `generateContent` + `responseSchema`, removing `@anthropic-ai/sdk`) after hitting Anthropic API credit limits, visually inspected every sample invoice, ran the live `verify` suite and 3× stability checks, caught and fixed the `07` stamp placement bug, the `06` ambiguous-date blind spot, and transient `503` retries, designed 3 additional messy samples (`09`–`11`), and verified the live deployment.

## What I'd do next with more time

1. Run 100+ real anonymised council invoices and publish the silent-wrong rate.
2. Pull 12–24 months of paid invoices from the finance system for duplicate checks.
3. PO and goods-receipt matching, and supplier bank-detail change alerts.
4. Real database, single sign-on, roles and approval limits, immutable audit log.
5. Side-by-side view of the original document next to the fields, with click-to-highlight evidence.
6. Email intake and bulk upload with a review queue sorted by risk.
7. A DPIA, UK/EU region controls and a retention policy before any real data.

## Demo: <link to a 3–5 minute video>

_To record: upload `01_clean.pdf` (safe), `02_wrong_total.pdf` (flagged), `03_duplicate_reminder.pdf` (blocked), and `04_skewed_scan.png` (messy)._
