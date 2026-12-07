// Runs every sample through the real extractor + validator and scores against samples/expected.json.
// Usage: GEMINI_API_KEY=... npm run verify
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { extractInvoice } from "../lib/extract.js";
import { validate, normVendor, normInvoiceNo } from "../lib/validate.js";

if (!process.env.GEMINI_API_KEY) {
  console.error("Set GEMINI_API_KEY to run the live verification.");
  process.exit(1);
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "samples");
const expected = JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
const MIME = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg" };
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

const seen = [];
const results = [];

for (const name of Object.keys(expected).sort()) {
  const exp = expected[name];
  const buf = fs.readFileSync(path.join(dir, name));
  const fileHash = crypto.createHash("sha256").update(buf).digest("hex");
  let row = { file: name, note: exp.note };
  try {
    const ex = await extractInvoice(buf, MIME[path.extname(name)]);
    const { verdict, flags } = validate(ex, { seen, fileHash, today: new Date("2026-12-08T00:00:00Z") });
    const f = ex.fields;
    const checks = {
      vendor: norm(f.vendor_name.value) === norm(exp.vendor) || normVendor(f.vendor_name.value) === normVendor(exp.vendor),
      invoice_number: normInvoiceNo(f.invoice_number.value) === normInvoiceNo(exp.invoice_number),
      invoice_date: exp.invoice_date === "ambiguous" ? null : f.invoice_date.value === exp.invoice_date,
      total: typeof f.total.value === "number" && Math.abs(f.total.value - exp.total) < 0.005,
    };
    const verdictOk = exp.expect_verdict === "ok_or_review"
      ? verdict !== "do_not_pay"
      : verdict === exp.expect_verdict;
    // The worst failure: wrong data with an 'ok' verdict.
    const silentWrong = verdict === "ok" && Object.values(checks).some((v) => v === false);
    row = { ...row, got: { vendor: f.vendor_name.value, number: f.invoice_number.value, date: f.invoice_date.value, total: f.total.value },
            checks, verdict, expectedVerdict: exp.expect_verdict, verdictOk, silentWrong,
            flags: flags.map((x) => `${x.severity}:${x.code}`), concerns: ex.concerns };
    seen.push({ id: name, label: name, status: "approved", fileHash,
      vendorKey: normVendor(f.vendor_name.value ?? ""), invNoKey: normInvoiceNo(f.invoice_number.value ?? ""),
      total: f.total.value, date: f.invoice_date.value });
  } catch (e) {
    row.error = String(e.message ?? e);
  }
  results.push(row);
  console.log(`${row.error ? "ERR " : row.silentWrong ? "BAD " : row.verdictOk ? "PASS" : "MISS"}  ${name}  ->  ${row.verdict ?? row.error}`);
}

fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(results, null, 2));
const bad = results.filter((r) => r.silentWrong).length;
console.log(`\n${results.filter((r) => r.verdictOk).length}/${results.length} verdicts as expected; ${bad} silent-wrong (wrong data marked ok).`);
console.log("Full detail in samples/results.json. Copy findings into VERIFICATION_LOG.md.");
process.exit(bad ? 2 : 0);
