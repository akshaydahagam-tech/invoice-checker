# Questions & Assumptions

I could not ask the council anything, so each question below has the assumption I built on instead. Where an assumption is wrong, the "If wrong" column says what changes.

## Money and risk

| # | Question I would ask | What I assumed | If wrong |
|---|---|---|---|
| 1 | What is the cost of a bad payment versus a clerk spending an extra minute? How is "paid twice" caught today, and who recovers the money? | Wrongly paying costs far more than a minute of checking, so the tool leans cautious: when unsure it flags rather than passes. | Could relax thresholds for low-value invoices (e.g. under £250). |
| 2 | Is there a value threshold or approval hierarchy (who may approve £500 vs £50,000)? | One clerk role, no tiers. Every approval is a human click; nothing is ever auto-approved or auto-paid. | Needs roles, delegated limits, a second approver on large amounts. |
| 3 | What did the double payment last month look like? Same PDF twice, a reminder, or a re-keyed number? | All three are possible, so I check same file, same supplier plus normalised invoice number, and same supplier plus same total in a similar time window. | Tune the matching rules to the real pattern. |
| 4 | Which payment/finance system do they use, and can it expose existing invoices via API or export? | Unknown, so duplicate history only covers invoices uploaded to this tool. | Biggest gap: duplicates against invoices paid before the tool existed are invisible. Need a feed of the last 12-24 months from the finance system. |

## Documents

| # | Question | Assumed | If wrong |
|---|---|---|---|
| 5 | What do invoices look like: share of digital PDFs vs scans vs phone photos vs email bodies? Multi-page? Handwritten? | Mix of text PDFs and scans/photos, usually one invoice per file, mostly English. | Multi-invoice PDFs need splitting; email-body invoices need an email intake. |
| 6 | Currencies, languages, VAT rules? | GBP only; a non-GBP invoice is flagged for review. Day-first UK dates. | Multi-currency needs conversion rules and a different tolerance. |
| 7 | Are credit notes, statements, pro-formas and purchase orders sent to the same inbox? | Yes, sometimes. Anything not recognised as an invoice is flagged, never queued as a payment. | May want separate routing per document type. |
| 8 | Do invoices have to match a purchase order or goods receipt (2-way / 3-way match)? | No matching. PO number is extracted but not checked against anything. | PO check is the single most valuable next control. |

## Data protection and procurement

| # | Question | Assumed | If wrong |
|---|---|---|---|
| 9 | Can invoice content go to a third-party AI provider? Is a DPIA needed? Must data stay in the UK/EU? | This is a prototype on synthetic data only. Nothing real should be uploaded. | Real use needs a DPIA, a data-processing agreement, region controls and a retention policy before any real invoice is processed. |
| 10 | Retention and audit requirements for invoices and approval decisions? | Decisions are recorded with timestamp and note, held in a local file. | Needs a proper database, immutable audit log and retention schedule. |
| 11 | Who are the users, how do they sign in, and what accessibility standard applies? | Few clerks, shared demo password. Aim for WCAG 2.2 AA basics (keyboard operable, labelled, not colour-only). | Needs single sign-on and a formal accessibility audit. |
| 12 | Volume and peaks ("hundreds a week")? Latency tolerance? | Roughly 500 a week, handled one at a time in seconds each. | Bulk upload and a queue if there are month-end spikes. |
| 13 | Supplier bank-detail changes: does the council verify these today? | Bank details are extracted and shown but not compared to any master data. | Bank-detail change detection is a classic fraud control worth adding. |

## Design decisions that follow from the assumptions

- **The AI reads; plain code judges.** The model extracts values and a confidence for each. Arithmetic, date, currency and duplicate checks are ordinary code, so they are testable and explainable to an auditor.
- **Three outcomes, not a score:** *Looks safe*, *Needs a human look*, *Do not pay (likely duplicate)*. Each flag says in words what to check.
- **"Safe" never means "paid".** A person always clicks approve. Approving a flagged invoice requires a written note.
- **Report what is printed, never fix it.** If a supplier's total is wrong, the tool shows the wrong total and flags it.
