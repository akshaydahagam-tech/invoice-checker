import fs from "node:fs";
import path from "node:path";

// Deliberately simple: a JSON file. See README "Known limits" for why this is not production storage.
const FILE = process.env.STORE_PATH || path.join(process.cwd(), "data", "store.json");

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return []; }
}
function save(rows) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(rows, null, 2));
}

export const all = () => load();
export const get = (id) => load().find((r) => r.id === id);

export function add(row) {
  const rows = load();
  rows.push(row);
  save(rows);
  return row;
}

export function decide(id, status, by = "clerk", note = "") {
  const rows = load();
  const r = rows.find((x) => x.id === id);
  if (!r) return null;
  r.status = status;
  r.audit = [...(r.audit ?? []), { at: new Date().toISOString(), by, status, note }];
  save(rows);
  return r;
}

export function reset() { save([]); }
