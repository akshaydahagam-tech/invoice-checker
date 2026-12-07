import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, normVendor, normInvoiceNo } from "../lib/validate.js";

const today = new Date("2026-12-08T00:00:00Z");
const F = (value, confidence = 0.95) => ({ value, confidence, evidence: "x" });

function good(over = {}) {
  return {
    document_type: "invoice",
    fields: {
      vendor_name: F("Acme Supplies Ltd"), invoice_number: F("INV-1001"),
      invoice_date: F("2026-11-20"), due_date: F("2026-12-20"), currency: F("GBP"),
      subtotal: F(100), tax_total: F(20), total: F(120),
    },
    line_items: [
      { description: "Widgets", quantity: 4, unit_price: 25, line_total: 100 },
    ],
    concerns: [],
    ...over,
  };
}
const codes = (r) => r.flags.map((f) => f.code);

test("clean invoice is ok", () => {
  const r = validate(good(), { today });
  assert.equal(r.verdict, "ok");
  assert.deepEqual(r.flags, []);
});

test("total that does not add up needs review", () => {
  const d = good(); d.fields.total = F(125);
  const r = validate(d, { today });
  assert.equal(r.verdict, "needs_review");
  assert.ok(codes(r).includes("TOTAL_MISMATCH"));
});

test("lines not matching subtotal flagged", () => {
  const d = good(); d.line_items[0].line_total = 90; d.line_items[0].unit_price = 22.5;
  assert.ok(codes(validate(d, { today })).includes("LINES_VS_SUBTOTAL"));
});

test("qty x price mismatch flagged", () => {
  const d = good(); d.line_items[0].unit_price = 20; // 4 x 20 = 80, line says 100
  assert.ok(codes(validate(d, { today })).includes("LINE_MATH"));
});

test("penny rounding is tolerated", () => {
  const d = good(); d.fields.total = F(120.01);
  assert.equal(validate(d, { today }).verdict, "ok");
});

test("low confidence on a critical field needs review", () => {
  const d = good(); d.fields.invoice_number = F("INV-1001", 0.5);
  assert.ok(codes(validate(d, { today })).includes("LOW_CONFIDENCE"));
});

test("missing invoice number needs review", () => {
  const d = good(); d.fields.invoice_number = F(null, 0.2);
  assert.ok(codes(validate(d, { today })).includes("MISSING_FIELD"));
});

test("future and impossible dates flagged", () => {
  const d = good(); d.fields.invoice_date = F("2027-03-01");
  assert.ok(codes(validate(d, { today })).includes("FUTURE_DATE"));
  const e = good(); e.fields.invoice_date = F("2026-02-31");
  assert.ok(codes(validate(e, { today })).includes("BAD_DATE"));
});

test("due date before invoice date flagged", () => {
  const d = good(); d.fields.due_date = F("2026-11-01");
  assert.ok(codes(validate(d, { today })).includes("DUE_BEFORE_INVOICE"));
});

test("non-GBP currency flagged", () => {
  const d = good(); d.fields.currency = F("USD");
  assert.ok(codes(validate(d, { today })).includes("CURRENCY"));
});

test("credit note is not treated as a normal invoice", () => {
  const d = good({ document_type: "credit_note" });
  assert.ok(codes(validate(d, { today })).includes("NOT_STANDARD_INVOICE"));
});

test("exact duplicate (same supplier + invoice number, different formatting) is blocked", () => {
  const seen = [{ id: "1", label: "a.pdf", vendorKey: normVendor("ACME SUPPLIES LIMITED"), invNoKey: normInvoiceNo("inv 1001"),
                  total: 120, date: "2026-11-20", status: "approved" }];
  const d = good(); d.fields.invoice_number = F("INV-1001");
  const r = validate(d, { today, seen });
  assert.equal(r.verdict, "do_not_pay");
  assert.ok(codes(r).includes("DUPLICATE_INVOICE"));
});

test("leading zeros and punctuation do not defeat duplicate detection", () => {
  assert.equal(normInvoiceNo("00123"), normInvoiceNo("123"));
  assert.equal(normInvoiceNo("NTS-20417"), normInvoiceNo("nts 020417")); // padding after a prefix
  assert.notEqual(normInvoiceNo("100"), normInvoiceNo("1"));            // real zeros are kept
  assert.notEqual(normInvoiceNo("INV-1001"), normInvoiceNo("INV-101"));
  assert.equal(normInvoiceNo("INV-1001"), normInvoiceNo("inv 1001"));
  assert.equal(normVendor("Acme Supplies Ltd."), normVendor("ACME SUPPLIES LIMITED"));
});

test("same file uploaded twice is blocked", () => {
  const seen = [{ id: "1", fileHash: "abc", vendorKey: "x", invNoKey: "y", status: "pending" }];
  const r = validate(good(), { today, seen, fileHash: "abc" });
  assert.equal(r.verdict, "do_not_pay");
});

test("same supplier, same total, different number is a possible duplicate (review, not block)", () => {
  const seen = [{ id: "1", vendorKey: normVendor("Acme Supplies Ltd"), invNoKey: "INV2000", total: 120, date: "2026-11-25", status: "approved" }];
  const r = validate(good(), { today, seen });
  assert.equal(r.verdict, "needs_review");
  assert.ok(codes(r).includes("POSSIBLE_DUPLICATE"));
});

test("rejected earlier invoices do not trigger duplicates", () => {
  const seen = [{ id: "1", vendorKey: normVendor("Acme Supplies Ltd"), invNoKey: normInvoiceNo("INV-1001"), status: "rejected" }];
  assert.equal(validate(good(), { today, seen }).verdict, "ok");
});

test("model concerns surface as review flags", () => {
  const d = good({ concerns: ["Total is partly covered by a stamp"] });
  const r = validate(d, { today });
  assert.equal(r.verdict, "needs_review");
  assert.ok(codes(r).includes("MODEL_CONCERN"));
});

test("ambiguous numeric date on non-GBP invoice is flagged even at high confidence", () => {
  const d = good();
  d.fields.currency = F("USD", 1.0);
  d.fields.invoice_date = { value: "2026-03-11", confidence: 1.0, evidence: "11/03/2026" };
  const r = validate(d, { today });
  assert.equal(r.verdict, "needs_review");
  assert.ok(codes(r).includes("CURRENCY"));
  assert.ok(codes(r).includes("AMBIGUOUS_DATE"));
});

test("UK day-first date on GBP invoice and unambiguous foreign date (>12) do not trigger AMBIGUOUS_DATE", () => {
  const gbp = good();
  gbp.fields.invoice_date = { value: "2026-11-12", confidence: 1.0, evidence: "12/11/2026" };
  assert.equal(validate(gbp, { today }).verdict, "ok");

  const usd = good();
  usd.fields.currency = F("USD", 1.0);
  usd.fields.invoice_date = { value: "2026-03-25", confidence: 1.0, evidence: "25/03/2026" };
  assert.ok(!codes(validate(usd, { today })).includes("AMBIGUOUS_DATE"));
});
