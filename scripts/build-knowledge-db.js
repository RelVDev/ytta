#!/usr/bin/env node
"use strict";

// Membangun DB pengetahuan (UNAIR/FST, Surabaya, psikotes) dari sumber kurasi di db-pengetahuan/*.json
// menjadi file ringkas extension/db/<id>.json yang dimuat mode DB.
//
// Format entri sumber:  { q, t, x?, alt?, c?, s? }
//   q   pertanyaan baku           t   jawaban ringkas (dipetakan ke opsi soal lewat kemiripan teks)
//   x   bentuk jawaban lain       alt paraphrase pertanyaan (semua harus memuat angka/tahun yang sama dengan q)
//   c   kategori (mis. sejarah)   s   berkas sumber (hanya untuk atribusi; tidak ikut ke file runtime)
//
// Pakai:  node scripts/build-knowledge-db.js [--check]

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SOURCE_DIR = path.join(ROOT, "db-pengetahuan");
const OUT_DIR = path.join(ROOT, "extension", "db");

const DATABASES = [
  { id: "unair", name: "UNAIR & FST", files: ["unair.json", "fst.json"], series: false },
  { id: "surabaya", name: "Surabaya (sejarah & tempat)", files: ["surabaya-sejarah.json", "surabaya-tempat.json", "surabaya-umum.json"], series: false },
  { id: "psikotes", name: "Psikotes, Penalaran & Pola Bilangan", files: ["psikotes.json"], series: true }
];

function clean(value) {
  return String(value == null ? "" : value).replace(/�/g, " ").replace(/\s+/g, " ").trim();
}

function keyOf(value) {
  return clean(value).normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function numbersOf(value) {
  return (clean(value).normalize("NFKC").replace(/(\d)\.(\d{3})(?!\d)/g, "$1$2").match(/\d+/g) || []).map((n) => String(Number(n))).sort().join(",");
}

function normalizeEntry(raw) {
  const q = clean(raw && raw.q);
  const t = clean(raw && raw.t);
  if (q.length < 8 || !t || t.length > 160) return null;
  // Buang entri yang membocorkan jawaban di dalam pertanyaan (tidak ada nilai ujinya).
  if (keyOf(t).length > 6 && keyOf(q).includes(keyOf(t))) return null;
  const entry = { q, t };
  const x = Array.isArray(raw.x) ? [...new Set(raw.x.map(clean).filter((item) => item && item !== t))] : [];
  if (x.length) entry.x = x;
  // Paraphrase harus memuat angka yang sama dengan q (pencocok menolak angka berbeda) dan tidak membocorkan jawaban.
  const qNumbers = numbersOf(q);
  const alt = Array.isArray(raw.alt)
    ? [...new Set(raw.alt.map(clean).filter((item) => item.length >= 8 && item !== q && numbersOf(item) === qNumbers
      && !(keyOf(t).length > 6 && keyOf(item).includes(keyOf(t)))))]
    : [];
  if (alt.length) entry.alt = alt;
  if (raw.c) entry.c = clean(raw.c);
  return entry;
}

function build(options = {}) {
  const report = [];
  for (const db of DATABASES) {
    const seen = new Set();
    const entries = [];
    const sources = new Set();
    let dropped = 0;
    let duplicates = 0;
    let missing = 0;
    for (const file of db.files) {
      const filePath = path.join(SOURCE_DIR, file);
      if (!fs.existsSync(filePath)) { missing += 1; continue; }
      const rows = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!Array.isArray(rows)) throw new Error(`${file}: harus berupa array`);
      for (const raw of rows) {
        const entry = normalizeEntry(raw);
        if (!entry) { dropped += 1; continue; }
        const key = `${keyOf(entry.q)}|${keyOf(entry.t)}`;
        if (seen.has(key)) { duplicates += 1; continue; }
        seen.add(key);
        entries.push(entry);
        if (raw.s) sources.add(clean(raw.s));
      }
    }
    const output = {
      id: db.id,
      name: db.name,
      kind: "knowledge",
      ...(db.series ? { series: true } : {}),
      count: entries.length,
      sources: [...sources].sort(),
      entries
    };
    if (!options.check) fs.writeFileSync(path.join(OUT_DIR, `${db.id}.json`), JSON.stringify(output));
    report.push({ id: db.id, entries: entries.length, dropped, duplicates, missingFiles: missing, sources: sources.size });
  }
  return report;
}

if (require.main === module) {
  const report = build({ check: process.argv.includes("--check") });
  for (const row of report) {
    console.log(`${row.id}: ${row.entries} entri (dibuang ${row.dropped}, duplikat ${row.duplicates}, berkas hilang ${row.missingFiles}, sumber ${row.sources})`);
  }
}

module.exports = { build, normalizeEntry, DATABASES };
