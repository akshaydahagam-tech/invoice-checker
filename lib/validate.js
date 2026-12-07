// Deterministic checks on extracted invoice data. No AI in here on purpose:
// the model reads the document, plain code decides whether the numbers hold up.

const CRITICAL = ["vendor_name", "invoice_number", "invoice_date", "total"];
const CONF_THRESHOLD = 0.8;
const TOLERANCE = 0.02; // pounds; allows for per-line rounding

const cents = (n) => Math.round(Number(n) * 100);
const isNum = (n) => typeof n === "number" && Number.isFinite(n);

export function normVendor(s = "") {
  return String(s)
    .toLowerCase()
    .replace(/\b(ltd|limited|plc|llp|inc|co|company|the)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function normInvoiceNo(s = "") {
  // Strip punctuation/spaces, then zero-padding at the start of any digit run
  // (so "NTS-20417" and "nts 020417" match, but "100" stays "100").
  return String(s).toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(?<![0-9])0+(?=[0-9])/g, "");
}

function parseDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return d;
}

/**
 * @param extracted  output of extract.js
 * @param ctx        { today: Date, seen: [{id, vendorKey, invNoKey, total, date, status, fileHash}], fileHash, currency }
 * @returns {{ verdict: 'ok'|'needs_review'|'do_not_pay', flags: Array<{code, severity, field?, message}> }}
 */
export function validate(extracted, ctx = {}) {
  const today = ctx.today ?? new Date();
  const expectedCurrency = ctx.currency ?? "GBP";
  const flags = [];
  const add = (severity, code, message, field) => flags.push({ severity, code, message, field });

  const f = extracted.fields ?? {};
  const val = (k) => f[k]?.value;
  const conf = (k) => f[k]?.confidence;

  // 1. Not an invoice / credit note
  const type = extracted.document_type;
  if (type && type !== "invoice") {
    add("review", "NOT_STANDARD_INVOICE",
      type === "credit_note"
        ? "This is a credit note, not an invoice. Do not process it as a payment."
        : `Document looks like a "${type}", not a supplier invoice.`);
  }

  // 2. Missing / unreadable critical fields
  for (const k of CRITICAL) {
    const v = val(k);
    if (v === null || v === undefined || v === "") {
      add("review", "MISSING_FIELD", `Could not find ${k.replace("_", " ")}.`, k);
    } else if (isNum(conf(k)) && conf(k) < CONF_THRESHOLD) {
      add("review", "LOW_CONFIDENCE",
        `Low confidence reading ${k.replace("_", " ")} (${Math.round(conf(k) * 100)}%). Check against the document.`, k);
    }
  }

  // 3. Dates
  const inv = parseDate(val("invoice_date"));
  const due = parseDate(val("due_date"));
  if (val("invoice_date") && !inv) add("review", "BAD_DATE", "Invoice date is not a valid date.", "invoice_date");
  if (val("due_date") && !due) add("review", "BAD_DATE", "Due date is not a valid date.", "due_date");
  if (inv) {
    const days = (today - inv) / 86400000;
    if (days < -1) add("review", "FUTURE_DATE", "Invoice date is in the future.", "invoice_date");
    if (days > 365) add("review", "STALE_INVOICE", "Invoice is more than 12 months old.", "invoice_date");
  }
  if (inv && due && due < inv) add("review", "DUE_BEFORE_INVOICE", "Due date is before the invoice date.", "due_date");

  // 4. Currency (and numeric day/month ambiguity on foreign-currency invoices)
  const cur = val("currency");
  if (cur && cur !== expectedCurrency) {
    add("review", "CURRENCY", `Currency is ${cur}, expected ${expectedCurrency}.`, "currency");
    for (const k of ["invoice_date", "due_date"]) {
      const ev = f[k]?.evidence;
      const m = typeof ev === "string" && ev.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/);
      if (m) {
        const a = Number(m[1]), b = Number(m[2]);
        if (a >= 1 && a <= 12 && b >= 1 && b <= 12 && a !== b) {
          add("review", "AMBIGUOUS_DATE",
            `${k === "invoice_date" ? "Invoice" : "Due"} date "${m[0]}" on a ${cur} document is ambiguous (DD/MM vs MM/DD). Check against the document.`, k);
        }
      }
    }
  }

  // 5. Arithmetic
  const total = val("total");
  const subtotal = val("subtotal");
  const tax = val("tax_total");
  const lines = Array.isArray(extracted.line_items) ? extracted.line_items : [];

  if (isNum(total) && total <= 0) add("review", "NON_POSITIVE_TOTAL", "Total is zero or negative.", "total");

  let lineSum = 0;
  let lineSumOk = lines.length > 0;
  lines.forEach((li, i) => {
    const lt = li.line_total?.value ?? li.line_total;
    const q = li.quantity?.value ?? li.quantity;
    const up = li.unit_price?.value ?? li.unit_price;
    if (!isNum(lt)) { lineSumOk = false; add("review", "LINE_MISSING_TOTAL", `Line ${i + 1} has no readable amount.`); return; }
    lineSum += lt;
    if (isNum(q) && isNum(up) && Math.abs(cents(q * up) - cents(lt)) > TOLERANCE * 100 * Math.max(1, Math.abs(q))) {
      add("review", "LINE_MATH", `Line ${i + 1}: ${q} x ${up} = ${(q * up).toFixed(2)}, but the line says ${lt.toFixed(2)}.`);
    }
  });
  if (lines.length === 0) add("review", "NO_LINE_ITEMS", "No line items were found.");

  if (lineSumOk && isNum(subtotal) && Math.abs(cents(lineSum) - cents(subtotal)) > TOLERANCE * 100) {
    add("review", "LINES_VS_SUBTOTAL",
      `Line items add up to ${lineSum.toFixed(2)} but the subtotal is ${subtotal.toFixed(2)}.`, "subtotal");
  }
  if (isNum(subtotal) && isNum(tax) && isNum(total) &&
      Math.abs(cents(subtotal) + cents(tax) - cents(total)) > TOLERANCE * 100) {
    add("review", "TOTAL_MISMATCH",
      `Subtotal ${subtotal.toFixed(2)} + tax ${tax.toFixed(2)} = ${(subtotal + tax).toFixed(2)}, but the total is ${total.toFixed(2)}.`, "total");
  } else if (lineSumOk && !isNum(subtotal) && isNum(total) && !isNum(tax) &&
             Math.abs(cents(lineSum) - cents(total)) > TOLERANCE * 100) {
    add("review", "LINES_VS_TOTAL", `Line items add up to ${lineSum.toFixed(2)} but the total is ${total.toFixed(2)}.`, "total");
  }

  // 6. Duplicates (the thing that actually cost the council money)
  const vKey = normVendor(val("vendor_name"));
  const nKey = normInvoiceNo(val("invoice_number"));
  for (const s of ctx.seen ?? []) {
    if (s.status === "rejected") continue;
    if (ctx.fileHash && s.fileHash === ctx.fileHash) {
      add("block", "DUPLICATE_FILE", `This exact file was already uploaded (${s.label ?? s.id}, ${s.status}).`);
      continue;
    }
    if (vKey && nKey && s.vendorKey === vKey && s.invNoKey === nKey) {
      add("block", "DUPLICATE_INVOICE",
        `Same supplier and invoice number as ${s.label ?? s.id} (${s.status}). Do not pay twice.`);
    } else if (vKey && s.vendorKey === vKey && isNum(total) && isNum(s.total) &&
               cents(s.total) === cents(total) && inv && s.date &&
               Math.abs((inv - new Date(s.date + "T00:00:00Z")) / 86400000) <= 45) {
      add("review", "POSSIBLE_DUPLICATE",
        `Same supplier, same total (${total.toFixed(2)}) and a similar date as ${s.label ?? s.id} (${s.status}) but a different invoice number.`);
    }
  }

  // 7. Anything the model itself was unsure about
  for (const note of extracted.concerns ?? []) add("review", "MODEL_CONCERN", note);

  const verdict = flags.some((x) => x.severity === "block") ? "do_not_pay"
    : flags.some((x) => x.severity === "review") ? "needs_review" : "ok";
  return { verdict, flags };
}
