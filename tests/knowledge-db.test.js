"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { matchQuestionInDb, compareDbAndAi } = require("../extension/lib/db-match");

const DB_DIR = path.join(__dirname, "..", "extension", "db");
const load = (id) => JSON.parse(fs.readFileSync(path.join(DB_DIR, `${id}.json`), "utf8"));
const opts = (...texts) => texts.map((text, index) => ({ key: "ABCDE"[index], text }));

for (const id of ["unair", "surabaya", "psikotes"]) {
  test(`DB ${id}: struktur valid, ringkas, dan konsisten`, () => {
    const db = load(id);
    assert.equal(db.id, id);
    assert.equal(db.kind, "knowledge");
    assert.equal(db.count, db.entries.length);
    assert.ok(db.entries.length > 0, "DB tidak boleh kosong");
    const seen = new Set();
    for (const entry of db.entries) {
      assert.equal(typeof entry.q, "string");
      assert.equal(typeof entry.t, "string");
      assert.ok(entry.q.length >= 8 && entry.t.length > 0 && entry.t.length <= 160);
      const key = `${entry.q}|${entry.t}`.toLowerCase();
      assert.ok(!seen.has(key), `duplikat: ${entry.q}`);
      seen.add(key);
      if (entry.alt) assert.ok(Array.isArray(entry.alt) && entry.alt.every((item) => typeof item === "string"));
      if (entry.x) assert.ok(Array.isArray(entry.x) && entry.x.every((item) => typeof item === "string"));
    }
  });
}

test("DB unair & surabaya: setiap pertanyaan baku dan paraphrase menemukan jawabannya di antara pilihan", () => {
  for (const id of ["unair", "surabaya"]) {
    const db = load(id);
    const pool = db.entries.map((entry) => entry.t);
    db.entries.forEach((entry, index) => {
      const distractors = [pool[(index * 7 + 3) % pool.length], pool[(index * 13 + 5) % pool.length], pool[(index * 17 + 11) % pool.length]]
        .filter((text) => text !== entry.t);
      const options = opts(...[...new Set([entry.t, ...distractors])]);
      const correct = options.find((option) => option.text === entry.t).key;
      for (const text of [entry.q, ...(entry.alt || [])]) {
        const match = matchQuestionInDb(db, { text, options });
        assert.ok(match, `${id}: tidak cocok: ${text}`);
        assert.equal(match.answerKey, correct, `${id}: salah: ${text}`);
      }
    });
  }
});

test("DB pengetahuan memahami singkatan dan kata tanya yang berbeda", () => {
  const unair = load("unair");
  const surabaya = load("surabaya");
  const moto = matchQuestionInDb(unair, { text: "Apa moto UNAIR?", options: opts("Excellence with Morality", "Tut Wuri Handayani", "Jer Basuki Mawa Beya") });
  assert.equal(moto && moto.answerKey, "A");
  const kampus = matchQuestionInDb(unair, { text: "Kampus C UNAIR terletak di daerah?", options: opts("Dharmahusada", "Mulyorejo", "Darmo", "Gubeng") });
  assert.equal(kampus && kampus.answerKey, "B");
  const fst = matchQuestionInDb(unair, { text: "FST UNAIR sebelumnya bernama?", options: opts("FKM", "FMIPA", "FEB") });
  assert.equal(fst && fst.answerKey, "B");
  const jembatan = matchQuestionInDb(surabaya, { text: "Jembatan yang menghubungkan Surabaya dan Madura adalah", options: opts("Jembatan Merah", "Suramadu", "Joyoboyo") });
  assert.equal(jembatan && jembatan.answerKey, "B");
  const comparison = compareDbAndAi(jembatan, { keys: ["B"], texts: [] }, { options: opts("a") });
  assert.equal(comparison.status, "match");
});

test("DB pengetahuan tidak menjawab soal di luar topik (fisika); jawaban DB di luar opsi hanya ditampilkan untuk soal persis sama", () => {
  const fisika = load("fisika").entries.slice(0, 150);
  for (const id of ["unair", "surabaya"]) {
    const db = load(id);
    for (const item of fisika) {
      const options = Object.entries(item.o).map(([key, text]) => ({ key, text }));
      assert.equal(matchQuestionInDb(db, { text: item.q, options }), null, `${id} salah cocok: ${item.q}`);
    }
  }
  const unair = load("unair");
  const outside = matchQuestionInDb(unair, { text: "Apa moto Universitas Airlangga?", options: opts("Tut Wuri Handayani", "Bhinneka Tunggal Ika") });
  assert.ok(outside && outside.mappedToLiveOption === false && outside.answerText === "Excellence with Morality");
  // Paraphrase longgar tanpa opsi yang cocok tidak boleh dipaksakan.
  assert.equal(matchQuestionInDb(unair, { text: "Kampus C UNAIR terletak di daerah?", options: opts("Tut Wuri Handayani", "Bhinneka Tunggal Ika") }), null);
});
