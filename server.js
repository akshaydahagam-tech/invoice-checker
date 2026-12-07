import express from "express";
import multer from "multer";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractInvoice } from "./lib/extract.js";
import { validate, normVendor, normInvoiceNo } from "./lib/validate.js";
import * as store from "./lib/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const MAX_MB = 10;
const ALLOWED = ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024 } });

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Optional shared password so a public demo is not an open proxy to the API key.
app.use("/api", (req, res, next) => {
  const pw = process.env.APP_PASSWORD;
  if (pw && req.get("x-app-password") !== pw) return res.status(401).json({ error: "Wrong or missing password." });
  next();
});

const summary = (r) => ({ id: r.id, label: r.label, status: r.status, verdict: r.verdict, total: r.total, currency: r.currency ?? "GBP", vendor: r.vendor });

app.post("/api/extract", upload.single("invoice"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded." });
    if (!ALLOWED.includes(req.file.mimetype)) {
      return res.status(400).json({ error: "Unsupported file type. Upload a PDF, PNG or JPG." });
    }
    const fileHash = crypto.createHash("sha256").update(req.file.buffer).digest("hex");
    const extracted = await extractInvoice(req.file.buffer, req.file.mimetype);

    const seen = store.all();
    const { verdict, flags } = validate(extracted, { seen, fileHash });

    const f = extracted.fields;
    const row = {
      id: crypto.randomUUID(),
      label: req.file.originalname,
      fileHash,
      vendor: f.vendor_name?.value ?? null,
      vendorKey: normVendor(f.vendor_name?.value ?? ""),
      invNoKey: normInvoiceNo(f.invoice_number?.value ?? ""),
      total: f.total?.value ?? null,
      currency: f.currency?.value ?? "GBP",
      date: f.invoice_date?.value ?? null,
      verdict,
      status: "pending",
      uploadedAt: new Date().toISOString(),
      audit: [],
    };
    store.add(row);
    res.json({ id: row.id, filename: req.file.originalname, verdict, flags, extracted });
  } catch (err) {
    console.error(err);
    const msg = (!process.env.GEMINI_API_KEY || err?.status === 401 || err?.status === 403)
      ? "Server is missing a valid GEMINI_API_KEY."
      : "Could not read this document. Try again, or enter it manually.";
    res.status(500).json({ error: msg });
  }
});

app.post("/api/decision", (req, res) => {
  const { id, status, note } = req.body ?? {};
  if (!["approved", "rejected"].includes(status)) return res.status(400).json({ error: "Bad status." });
  const row = store.get(id);
  if (!row) return res.status(404).json({ error: "Unknown invoice." });
  // A 'do_not_pay' verdict cannot be approved without a written reason.
  if (status === "approved" && row.verdict !== "ok" && !(note && note.trim().length >= 5)) {
    return res.status(400).json({ error: "Approving a flagged invoice needs a note explaining why." });
  }
  res.json(summary(store.decide(id, status, "clerk", note ?? "")));
});

app.get("/api/history", (_req, res) => res.json(store.all().slice().reverse().map(summary)));

const port = process.env.PORT || 3000;
if (process.env.NODE_ENV !== "test") app.listen(port, () => console.log(`Invoice checker on :${port}`));
export default app;
